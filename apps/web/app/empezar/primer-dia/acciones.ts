'use server';

import { consultarApertura, consultarCotizacionApertura, ErrorOperacion } from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
import { operarEnApp } from '../../operaciones';
import { parsearTasaManual, sumarDiasAFecha, type CotizacionAperturaVista } from './dinero';

export type EstadoFechaArranque = {
  ok?: boolean;
  fechaArranque?: string;
  avisos?: string[];
  errores?: string[];
};

export type EstadoApertura = {
  abierto?: boolean;
  fechaArranque?: string;
  numero?: number;
  avisos?: string[];
  errores?: string[];
  pideConfirmarCondicion?: boolean;
};

function leerClave(campos: FormData): string {
  const clave = campos.get('clave_idempotencia');
  if (typeof clave === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clave.trim())) {
    return clave.trim();
  }
  return randomUUID();
}

export async function fijarFechaArranque(_: EstadoFechaArranque, campos: FormData): Promise<EstadoFechaArranque> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const texto = campos.get('datos');
  let datos: unknown;
  try {
    datos = typeof texto === 'string' ? JSON.parse(texto) : null;
  } catch {
    datos = null;
  }
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) {
    return { errores: ['No pudimos leer la fecha de arranque. Probá de nuevo.'] };
  }

  try {
    const resultado = (await operarEnApp(persona, 'fijar_fecha_arranque', datos, leerClave(campos))) as {
      fecha_arranque?: string;
      avisos?: string[];
    };
    revalidatePath('/empezar/primer-dia');
    return {
      ok: true,
      fechaArranque: resultado.fecha_arranque ?? (datos as { fecha_arranque?: string }).fecha_arranque,
      avisos: resultado.avisos ?? [],
    };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { errores: error.message.split('\n') };
    }
    return { errores: ['No pudimos guardar la fecha de arranque. Probá de nuevo en unos minutos.'] };
  }
}

export async function abrirLibroDesdePrimerDia(_: EstadoApertura, campos: FormData): Promise<EstadoApertura> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const texto = campos.get('datos');
  let datos: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = typeof texto === 'string' ? JSON.parse(texto) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      datos = parsed as Record<string, unknown>;
    }
  } catch {
    datos = null;
  }
  if (!datos || typeof datos.libro_id !== 'string' || !datos.libro_id) {
    return { errores: ['No pudimos leer los saldos de la apertura. Probá de nuevo.'] };
  }

  const libroId = datos.libro_id;
  const clave = leerClave(campos);

  try {
    // Pasos 5 y 6 llegan en una ficha posterior: si faltan, abrir_libro inicializa el mapa por defecto
    // y el stock en «lo cargo después» dentro de su misma transacción. Un rechazo no deja escrituras previas (G3).
    const previa = (await consultarApertura(persona, libroId)) as { abierto: boolean };
    if (previa.abierto) {
      revalidatePath('/');
      revalidatePath('/empezar/resumen');
      revalidatePath('/empezar/primer-dia');
      return { abierto: true };
    }

    const resultado = (await operarEnApp(persona, 'abrir_libro', { ...datos, inicializar_pendientes: true }, clave)) as {
      fecha_arranque?: string;
      numero?: number;
      avisos?: string[];
    };
    revalidatePath('/');
    revalidatePath('/empezar/resumen');
    revalidatePath('/empezar/primer-dia');
    return {
      abierto: true,
      fechaArranque: resultado.fecha_arranque ?? (typeof datos.fecha_arranque === 'string' ? datos.fecha_arranque : undefined),
      numero: resultado.numero,
      avisos: resultado.avisos ?? [],
    };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      const mensaje = error.message;
      const pideConfirmarCondicion = mensaje.includes('¿Tu condición fiscal era la misma');
      return { errores: mensaje.split('\n'), pideConfirmarCondicion };
    }
    return { errores: ['No pudimos abrir el libro. Probá de nuevo en unos minutos.'] };
  }
}

export type ResultadoCotizacionApertura = {
  cotizacion: CotizacionAperturaVista | null;
  desde: string;
  hasta: string;
  errores?: string[];
};

function claveDesdeTexto(valor: string): string {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(valor.trim()) ? valor.trim() : randomUUID();
}

export async function consultarCotizacionParaFecha(
  sujetoId: string,
  fechaArranque: string,
): Promise<ResultadoCotizacionApertura> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  try {
    const resultado = await consultarCotizacionApertura(persona, sujetoId, fechaArranque);
    return { cotizacion: resultado.cotizacion, desde: resultado.desde, hasta: resultado.hasta };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return {
        cotizacion: null,
        desde: sumarDiasAFecha(fechaArranque, -7),
        hasta: sumarDiasAFecha(fechaArranque, -1),
        errores: [error.message],
      };
    }
    return {
      cotizacion: null,
      desde: sumarDiasAFecha(fechaArranque, -7),
      hasta: sumarDiasAFecha(fechaArranque, -1),
      errores: ['No pudimos consultar la cotización. Probá de nuevo en unos minutos.'],
    };
  }
}

export async function cargarCotizacionManual(
  sujetoId: string,
  fechaArranque: string,
  tasaTexto: string,
  claveIdempotencia: string,
): Promise<ResultadoCotizacionApertura & { ok?: boolean }> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const desde = sumarDiasAFecha(fechaArranque, -7);
  const hasta = sumarDiasAFecha(fechaArranque, -1);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaArranque) || parsearTasaManual(tasaTexto) === null) {
    return {
      cotizacion: null, desde, hasta,
      errores: ['Ingresá la cotización BNA vendedor con coma decimal y hasta seis decimales, sin puntos de miles.'],
    };
  }
  try {
    await operarEnApp(persona, 'registrar_cotizacion', {
      sujeto_id: sujetoId,
      fecha: hasta,
      tipo: 'BNA vendedor',
      origen: 'manual',
      valor: tasaTexto.trim(),
    }, claveDesdeTexto(claveIdempotencia));
    const resultado = await consultarCotizacionApertura(persona, sujetoId, fechaArranque);
    return { ok: true, cotizacion: resultado.cotizacion, desde: resultado.desde, hasta: resultado.hasta };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { cotizacion: null, desde, hasta, errores: [error.message] };
    }
    return { cotizacion: null, desde, hasta, errores: ['No pudimos guardar la cotización. Probá de nuevo en unos minutos.'] };
  }
}

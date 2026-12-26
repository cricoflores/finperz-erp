'use server';

import { randomUUID } from 'node:crypto';
import {
  centavosDesdeDecimal, consultarCotizaciones, ejecutarComando, ErrorOperacion, registrarAsiento, tipoCotizacionPredeterminado,
} from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { parsearTasaManual } from '../empezar/primer-dia/dinero';
import { operarEnApp } from '../operaciones';

export type EstadoAccion = {
  error: string | null;
  asientoId?: string;
  numero?: number;
};

export type CotizacionDia = {
  id: string; fecha: string; tipo: string; fuente: string; origen: 'manual' | 'automatica'; valor_millonesimas: string;
};
export type EstadoCotizacion = { cotizacion: CotizacionDia | null; error?: string };

async function cotizacionDelDia(sujetoId: string, fecha: string): Promise<CotizacionDia | null> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const r = await consultarCotizaciones(persona, sujetoId, fecha, null);
  const c = r.cotizaciones.find((x) => x.moneda_origen === 'USD' && x.moneda_destino === 'ARS');
  if (!c) return null;
  return {
    id: c.id, fecha: c.fecha, tipo: c.tipo, fuente: c.fuente,
    origen: c.origen === 'manual' ? 'manual' : 'automatica', valor_millonesimas: c.valor_millonesimas,
  };
}

export async function consultarCotizacionDeFecha(sujetoId: string, fecha: string): Promise<EstadoCotizacion> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { cotizacion: null };
  try {
    return { cotizacion: await cotizacionDelDia(sujetoId, fecha) };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { cotizacion: null, error: error.message };
    }
    return { cotizacion: null, error: 'No pudimos consultar la cotización. Probá de nuevo.' };
  }
}

export async function guardarCotizacionDeFecha(
  sujetoId: string, fecha: string, tasa: string, claveIdempotencia: string,
): Promise<EstadoCotizacion> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const limpio = tasa.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || parsearTasaManual(limpio) === null) {
    return { cotizacion: null, error: 'Ingresá la cotización BNA vendedor con coma decimal y hasta seis decimales, sin puntos de mil.' };
  }
  try {
    await operarEnApp(persona, 'registrar_cotizacion', {
      sujeto_id: sujetoId, fecha, tipo: tipoCotizacionPredeterminado, origen: 'manual', valor: limpio,
    }, claveIdempotencia);
    return { cotizacion: await cotizacionDelDia(sujetoId, fecha) };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { cotizacion: null, error: error.message };
    }
    return { cotizacion: null, error: 'No pudimos guardar la cotización. Probá de nuevo.' };
  }
}

export async function filtrarMovimientos(campos: FormData) {
  const params = new URLSearchParams();
  const libro = String(campos.get('libro') ?? '').trim();
  if (libro) params.set('libro', libro);
  for (const clave of ['desde', 'hasta', 'cuenta_id', 'origen', 'texto', 'sucursal_id', 'turno_id', 'comun_confirmado'] as const) {
    const valor = String(campos.get(clave) ?? '').trim();
    if (valor) params.set(clave, valor);
  }
  redirect(`/movimientos?${params.toString()}`);
}

export async function registrarMovimientoManual(_: EstadoAccion, campos: FormData): Promise<EstadoAccion> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const libro_id = String(campos.get('libro_id') ?? '');
  const fecha = String(campos.get('fecha') ?? '').trim();
  const motivo = String(campos.get('motivo') ?? '').trim();
  const clave = String(campos.get('clave') ?? '') || randomUUID();

  const cuentas = campos.getAll('cuenta_id').map((v) => String(v).trim());
  const debes = campos.getAll('debe').map((v) => String(v).trim());
  const haberes = campos.getAll('haber').map((v) => String(v).trim());
  const cotizaciones = campos.getAll('cotizacion_id').map((v) => String(v).trim());
  const sucursales = campos.getAll('sucursal_id').map((v) => String(v).trim());
  const turnos = campos.getAll('turno_id').map((v) => String(v).trim());
  const motivosComun = campos.getAll('motivo_comun').map((v) => String(v).trim());

  type RenglonManual = { cuenta_id: string; debe?: string; haber?: string; cotizacion_id?: string; sucursal_id?: string | null; turno_id?: string | null; comun_confirmado?: boolean; motivo_comun?: string | null };
  const renglones: RenglonManual[] = [];
  for (let i = 0; i < cuentas.length; i += 1) {
    const cuenta_id = cuentas[i];
    const debe = debes[i] ?? '';
    const haber = haberes[i] ?? '';
    if (!cuenta_id && !debe && !haber) continue;
    if (!cuenta_id) return { error: `Renglón ${i + 1}: elegí una cuenta.` };
    if (debe && haber) return { error: `Renglón ${i + 1}: cargá importe solo en debe o solo en haber.` };
    if (!debe && !haber) return { error: `Renglón ${i + 1}: cargá un importe en debe o en haber.` };
    const sucursal = sucursales[i] ?? '', turno = turnos[i] ?? '', motivo = motivosComun[i] ?? '';
    if (sucursal === '__comun' && !motivo) return { error: `Renglón ${i + 1}: escribí por qué la compra es común a todos los locales.` };
    const dimensiones = sucursal === '__comun'
      ? { sucursal_id: null, turno_id: turno || null, comun_confirmado: true, motivo_comun: motivo }
      : sucursal || turno ? { sucursal_id: sucursal || null, turno_id: turno || null } : {};
    const cotizacionId = cotizaciones[i] ?? '';
    const conCotizacion = cotizacionId ? { cotizacion_id: cotizacionId } : {};
    renglones.push(debe ? { cuenta_id, debe, ...conCotizacion, ...dimensiones } : { cuenta_id, haber, ...conCotizacion, ...dimensiones });
  }

  if (renglones.length < 2) {
    return { error: 'Cargá al menos dos renglones para que el asiento cuadre (debe = haber).' };
  }

  try {
    const respuesta = await registrarAsiento(persona, clave, {
      libro_id,
      ...(fecha ? { fecha } : {}),
      tipo: 'manual',
      motivo,
      renglones,
    });
    revalidatePath('/movimientos');
    revalidatePath('/mayor');
    revalidatePath('/resultado');
    return { error: null, asientoId: String(respuesta.id), numero: Number(respuesta.numero) };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos registrar el movimiento. Probá de nuevo.' };
  }
}

export async function registrarSalidaPersona(_: EstadoAccion, campos: FormData): Promise<EstadoAccion> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const libro_id = String(campos.get('libro_id') ?? '');
  const fecha = String(campos.get('fecha') ?? '').trim();
  const motivo = String(campos.get('motivo') ?? '').trim();
  const clave = String(campos.get('clave') ?? '') || randomUUID();
  const personaClave = String(campos.get('persona') ?? '').trim();
  const clasificacion = String(campos.get('clasificacion') ?? '').trim();
  const cuenta_medio_id = String(campos.get('cuenta_medio_id') ?? '').trim();
  const importe = String(campos.get('importe') ?? '').trim();

  if (!personaClave) return { error: 'Elegí a qué persona se entrega la plata.' };
  if (!cuenta_medio_id) return { error: 'Elegí de qué cuenta sale la plata (Caja o Banco).' };

  let monto_centavos: string;
  try {
    monto_centavos = centavosDesdeDecimal(importe).toString();
  } catch {
    return { error: 'Indicá un importe válido mayor a cero (usá coma decimal, ej. 5000,00).' };
  }

  const [tipoPersona, personaId] = personaClave.split(':');
  const datosPersona = tipoPersona === 'socio'
    ? { socio_id: personaId }
    : tipoPersona === 'beneficiario'
      ? { beneficiario_retiro_id: personaId }
      : null;
  if (!datosPersona || !personaId) return { error: 'La persona elegida no es válida.' };

  try {
    const respuesta = await ejecutarComando(persona, 'registrar_salida_persona', clave, {
      libro_id,
      ...datosPersona,
      ...(clasificacion ? { clasificacion } : {}),
      cuenta_medio_id,
      ...(fecha ? { fecha } : {}),
      monto_centavos,
      ...(motivo ? { motivo } : {}),
    });
    revalidatePath('/movimientos');
    revalidatePath('/mayor');
    revalidatePath('/resultado');
    return { error: null, asientoId: String(respuesta.id), numero: Number(respuesta.numero) };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos registrar la salida. Probá de nuevo.' };
  }
}

export type EstadoDimension = { error: string | null; guardado?: true };

export async function corregirDimensionMovimiento(_: EstadoDimension, campos: FormData): Promise<EstadoDimension> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const libro_id = String(campos.get('libro_id') ?? ''), renglon_id = String(campos.get('renglon_id') ?? '');
  const clave = String(campos.get('clave') ?? '') || randomUUID();
  const sucursal = String(campos.get('sucursal_id') ?? '').trim(), turno = String(campos.get('turno_id') ?? '').trim();
  const motivo = String(campos.get('motivo_comun') ?? '').trim(), comun = sucursal === '__comun';
  if (comun && !motivo) return { error: 'Escribí por qué la compra es común a todos los locales.' };

  try {
    await ejecutarComando(persona, 'reclasificar_dimension_renglon', clave, {
      libro_id, renglon_id, sucursal_id: comun ? null : sucursal || null, turno_id: turno || null,
      comun_confirmado: comun, motivo_comun: comun ? motivo : null,
    });
    for (const ruta of ['/movimientos', '/mayor', '/resultado']) revalidatePath(ruta);
    return { error: null, guardado: true };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos guardar la corrección. Probá de nuevo.' };
  }
}

export async function revertirMovimiento(_: EstadoAccion, campos: FormData): Promise<EstadoAccion> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const asiento_id = String(campos.get('asiento_id') ?? '');
  const fecha = String(campos.get('fecha') ?? '').trim();
  const motivo = String(campos.get('motivo') ?? '').trim();
  const clave = String(campos.get('clave') ?? '') || randomUUID();

  try {
    const respuesta = await ejecutarComando(persona, 'revertir_asiento', clave, {
      asiento_id,
      ...(fecha ? { fecha } : {}),
      ...(motivo ? { motivo } : {}),
    });
    revalidatePath('/movimientos');
    revalidatePath('/mayor');
    revalidatePath('/resultado');
    return { error: null, asientoId: String(respuesta.id), numero: Number(respuesta.numero) };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos registrar la reversa. Probá de nuevo.' };
  }
}

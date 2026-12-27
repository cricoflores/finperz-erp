'use server';

import { consultarCuestionario, ErrorOperacion } from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../auth/sesion';
import { operarEnApp } from '../operaciones';

export type EstadoDePaso = { errores?: string[]; avisos?: string[]; siguiente?: string };

const pasos = {
  vos: { operacion: 'responder_vos', siguiente: '/empezar/finanzas' },
  finanzas: { operacion: 'responder_finanzas', siguiente: '/empezar/negocio' },
  negocio: { operacion: 'responder_negocio', siguiente: '/empezar/estructura' },
  estructura: { operacion: 'guardar_estructura', siguiente: '/empezar/resumen' },
  datos_fiscales: { operacion: 'completar_datos_fiscales', siguiente: '/empezar/resumen' },
} as const;

// Cada paso llama a la misma operación que la API: las reglas y los rechazos son los del motor.
async function responder(paso: keyof typeof pasos, campos: FormData): Promise<EstadoDePaso> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const texto = campos.get('datos');
  let datos: unknown;
  try {
    datos = typeof texto === 'string' ? JSON.parse(texto) : null;
  } catch {
    datos = null;
  }
  if (!datos || typeof datos !== 'object' || Array.isArray(datos)) return { errores: ['No pudimos leer tus respuestas. Probá de nuevo.'] };
  let resultado: unknown;
  try {
    // La clave de idempotencia es de este envío: repetirlo con la misma clave no duplica nada.
    resultado = await operarEnApp(persona, pasos[paso].operacion, datos, randomUUID());
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { errores: error.message.split('\n') };
    }
    return { errores: ['No pudimos guardar tus respuestas. Probá de nuevo en unos minutos.'] };
  }
  if (paso === 'datos_fiscales') {
    const cuestionario = (await consultarCuestionario(persona)) as unknown as { negocio?: unknown };
    const id = (datos as { sujeto_id?: unknown }).sujeto_id;
    const siguiente = !cuestionario.negocio
      ? (typeof id === 'string' && id ? `/?sujeto=${encodeURIComponent(id)}` : '/')
      : pasos[paso].siguiente;
    const avisos = Array.isArray((resultado as { avisos?: unknown } | null)?.avisos)
      ? ((resultado as { avisos: unknown[] }).avisos).filter((aviso): aviso is string => typeof aviso === 'string')
      : [];
    if (avisos.length > 0) return { avisos, siguiente };
    if (!cuestionario.negocio) redirect(siguiente);
  }
  if (paso === 'negocio') {
    const registro = datos as Record<string, unknown>;
    if (registro.lleva_negocio === false) redirect('/empezar/resumen');
    if (typeof registro.sujeto_id === 'string' && registro.sujeto_id) {
      redirect(`/empezar/estructura?sujeto=${encodeURIComponent(registro.sujeto_id)}`);
    }
  }
  redirect(pasos[paso].siguiente);
}

export async function responderVos(_: EstadoDePaso, campos: FormData) {
  return responder('vos', campos);
}
export async function responderFinanzas(_: EstadoDePaso, campos: FormData) {
  return responder('finanzas', campos);
}
export async function responderNegocio(_: EstadoDePaso, campos: FormData) {
  return responder('negocio', campos);
}
export async function guardarEstructura(_: EstadoDePaso, campos: FormData) {
  return responder('estructura', campos);
}
export async function completarDatosFiscales(_: EstadoDePaso, campos: FormData) {
  return responder('datos_fiscales', campos);
}

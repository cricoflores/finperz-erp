'use server';

import { consultarApertura, ErrorOperacion } from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
import { operarEnApp } from '../../operaciones';

export type EstadoStock = { errores?: string[]; confirmarEnMisFinanzas?: boolean };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function guardarStock(_: EstadoStock, campos: FormData): Promise<EstadoStock> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const clave = campos.get('clave_idempotencia');
  let datos: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(String(campos.get('datos') ?? ''));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) datos = parsed as Record<string, unknown>;
  } catch { datos = null; }
  if (!datos || typeof datos.libro_id !== 'string' || !datos.libro_id) return { errores: ['No pudimos leer tu stock inicial. Probá de nuevo.'] };
  try {
    await operarEnApp(persona, 'guardar_stock_inicial', datos, typeof clave === 'string' && uuid.test(clave.trim()) ? clave.trim() : randomUUID());
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { errores: error.message.split('\n'), confirmarEnMisFinanzas: error.confirmarEnMisFinanzas };
    }
    return { errores: ['No pudimos guardar tu stock inicial. Probá de nuevo en unos minutos.'] };
  }
  for (const ruta of ['/empezar/stock', '/empezar/primer-dia', '/empezar/resumen', '/']) revalidatePath(ruta);
  let abierto = false;
  try { abierto = Boolean(((await consultarApertura(persona, datos.libro_id)) as { abierto?: boolean }).abierto); } catch { /* Seguimos al primer día. */ }
  const param = campos.get('sujeto_id');
  const sujetoId = typeof param === 'string' && uuid.test(param.trim()) ? param.trim() : null;
  const query = sujetoId ? `?sujeto=${encodeURIComponent(sujetoId)}` : '';
  redirect(abierto ? `/${query}` : `/empezar/primer-dia${query}`);
}

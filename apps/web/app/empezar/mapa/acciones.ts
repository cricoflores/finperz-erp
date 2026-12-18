'use server';

import { ErrorOperacion } from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
import { operarEnApp } from '../../operaciones';

export type EstadoMapa = { errores?: string[] };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function guardarMapa(_: EstadoMapa, campos: FormData): Promise<EstadoMapa> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  let datos: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(String(campos.get('datos') ?? ''));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) datos = parsed as Record<string, unknown>;
  } catch { datos = null; }
  const destinos = datos?.destinos as Record<string, string> | undefined;
  if (!datos || typeof datos.libro_id !== 'string' || !datos.libro_id || !destinos
    || typeof destinos !== 'object' || Array.isArray(destinos) || Object.values(destinos).some((v) => typeof v !== 'string')) {
    return { errores: ['No pudimos leer tu mapa de cobro. Probá de nuevo.'] };
  }
  const clave = campos.get('clave_idempotencia');
  try {
    await operarEnApp(persona, 'guardar_mapa_cobro', { libro_id: datos.libro_id, destinos },
      typeof clave === 'string' && uuid.test(clave.trim()) ? clave.trim() : randomUUID());
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { errores: error.message.split('\n') };
    }
    return { errores: ['No pudimos guardar tu mapa de cobro. Probá de nuevo en unos minutos.'] };
  }
  for (const ruta of ['/empezar/mapa', '/empezar/stock', '/empezar/resumen', '/empezar/primer-dia', '/']) revalidatePath(ruta);
  const sujetoId = typeof datos.sujeto_id === 'string' && uuid.test(datos.sujeto_id) ? datos.sujeto_id : null;
  const destino = campos.get('servicios') === 'si' ? '/empezar/primer-dia' : '/empezar/stock';
  redirect(sujetoId ? `${destino}?sujeto=${encodeURIComponent(sujetoId)}` : destino);
}

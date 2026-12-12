'use server';

import { randomUUID } from 'node:crypto';
import { ErrorOperacion, guardarTableroInicio, type BloqueInicioConfig } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { esMesValido, mesArgentinoActual } from '../formato-dinero';

export async function elegirMesInicio(formData: FormData) {
  const sujeto = String(formData.get('sujeto') ?? '').trim();
  const mesRaw = String(formData.get('mes') ?? '').trim();
  const mes = esMesValido(mesRaw) ? mesRaw : mesArgentinoActual();
  const params = new URLSearchParams();
  if (sujeto) params.set('sujeto', sujeto);
  params.set('mes', mes);
  redirect(`/?${params.toString()}`);
}

export type ResultadoGuardadoInicio =
  | { ok: true; bloques: BloqueInicioConfig[]; personalizado: boolean }
  | { ok: false; error: string };

export async function guardarPersonalizacionInicio(
  libroId: string,
  bloques: BloqueInicioConfig[],
): Promise<ResultadoGuardadoInicio> {
  const persona = await leerPersona();
  if (!persona) return { ok: false, error: 'Tu sesión venció. Volvé a entrar.' };
  try {
    const respuesta = await guardarTableroInicio(persona, randomUUID(), {
      libro_id: libroId,
      bloques,
    });
    revalidatePath('/');
    return { ok: true, bloques: respuesta.bloques, personalizado: respuesta.personalizado };
  } catch (error) {
    if (error instanceof ErrorOperacion) return { ok: false, error: error.message };
    return { ok: false, error: 'No pudimos guardar tu tablero. Probá de nuevo.' };
  }
}

export async function restablecerPersonalizacionInicio(
  libroId: string,
): Promise<ResultadoGuardadoInicio> {
  const persona = await leerPersona();
  if (!persona) return { ok: false, error: 'Tu sesión venció. Volvé a entrar.' };
  try {
    const respuesta = await guardarTableroInicio(persona, randomUUID(), {
      libro_id: libroId,
      restablecer: true,
    });
    revalidatePath('/');
    return { ok: true, bloques: respuesta.bloques, personalizado: respuesta.personalizado };
  } catch (error) {
    if (error instanceof ErrorOperacion) return { ok: false, error: error.message };
    return { ok: false, error: 'No pudimos restablecer tu tablero. Probá de nuevo.' };
  }
}

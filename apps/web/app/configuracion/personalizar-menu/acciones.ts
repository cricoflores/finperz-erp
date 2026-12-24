'use server';

import { ErrorOperacion, guardarMenuEmpresa } from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';

import { esClaveMenuOcultable } from '../../menu-catalogo';
import { leerPersona } from '../../../auth/sesion';

export type ResultadoGuardarMenu =
  | { ok: true; itemsOcultos: string[] }
  | { ok: false; error: string };

export async function guardarMenuPersonalizado(libroId: string, itemsOcultos: string[]): Promise<ResultadoGuardarMenu> {
  const persona = await leerPersona();
  if (!persona) return { ok: false, error: 'Tu sesión venció. Volvé a entrar.' };
  try {
    const respuesta = await guardarMenuEmpresa(persona, randomUUID(), {
      libro_id: libroId,
      items_ocultos: itemsOcultos.filter(esClaveMenuOcultable),
    });
    revalidatePath('/', 'layout');
    revalidatePath('/configuracion/personalizar-menu');
    return { ok: true, itemsOcultos: respuesta.items_ocultos };
  } catch (error) {
    if (error instanceof ErrorOperacion) return { ok: false, error: error.message };
    return { ok: false, error: 'No pudimos guardar el menú. Probá de nuevo.' };
  }
}

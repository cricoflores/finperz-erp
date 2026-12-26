'use server';
import { configurarPropinas, ErrorOperacion } from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
export type EstadoPropinas = { ok?: true; error?: string; bloqueada?: boolean };
const RUTAS = ['/configuracion/propinas', '/resultado', '/bandeja', '/movimientos', '/configuracion/fudo'];
export async function cambiarPropinas(_: EstadoPropinas, campos: FormData): Promise<EstadoPropinas> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const libro_id = String(campos.get('libro_id') ?? '');
  const opcion = campos.get('activar');
  if (opcion !== 'si' && opcion !== 'no') return { error: 'Elegí «Sí» o «No» para guardar tu respuesta.' };
  const activar = opcion === 'si';
  const clave = String(campos.get('clave') ?? '') || randomUUID();
  try {
    await configurarPropinas(persona, clave, { libro_id, activar });
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      if (error.codigo === 'conflicto' && !activar) return {
        bloqueada: true,
        error: 'No se pueden desactivar las propinas todavía. Primero resolvé el saldo de Propinas a distribuir y las propuestas pendientes.',
      };
      return { error: error.message };
    }
    return { error: 'No pudimos guardar el cambio. Probá de nuevo.' };
  }
  if (campos.get('destino') === 'config') {
    for (const ruta of RUTAS) revalidatePath(ruta);
    redirect(`/configuracion/propinas?libro=${encodeURIComponent(libro_id)}`);
  }
  return { ok: true };
}

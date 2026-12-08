'use server';

import { randomUUID } from 'node:crypto';
import { ejecutarComando, ErrorOperacion } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../auth/sesion';

export async function resolverSugerenciaCombo(_: string | null, campos: FormData): Promise<string | null> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const decision = campos.get('decision');
  if (decision !== 'combo' && decision !== 'producto') return 'Elegí si el producto es un combo.';

  try {
    await ejecutarComando(persona, 'editar_producto', randomUUID(), {
      libro_id: campos.get('libro_id'),
      producto_id: campos.get('producto_id'),
      costo_de_componentes: decision === 'combo',
    });
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return error.message;
    }
    return 'No pudimos guardar tu decisión. Probá de nuevo.';
  }

  revalidatePath('/configuracion/productos');
  return null;
}

'use server';

import { configurarMedioPago, ErrorOperacion } from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';

export type EstadoMedioPago = { error?: string; ok?: string };

export async function guardarMedioPago(_: EstadoMedioPago, campos: FormData): Promise<EstadoMedioPago> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const libroId = String(campos.get('libro_id') ?? '');
  const nombre = String(campos.get('nombre') ?? '').trim();
  const destino = String(campos.get('destino') ?? '');
  const canal = String(campos.get('canal') ?? '');

  if (!nombre) return { error: 'Escribí el nombre del medio de pago.' };
  if (!destino) return { error: 'Elegí un destino para este medio de pago.' };
  if (canal !== 'salon' && canal !== 'delivery') return { error: 'Elegí el canal: salón o delivery.' };

  const esCuentaCorriente = destino === 'cuenta_corriente_clientes';
  try {
    await configurarMedioPago(persona, randomUUID(), {
      libro_id: libroId,
      nombre,
      tipo_destino: esCuentaCorriente ? 'cuenta_corriente_clientes' : 'cuenta',
      cuenta_id: esCuentaCorriente ? null : destino,
      canal,
    });
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos guardar el medio de pago. Probá de nuevo.' };
  }

  revalidatePath('/configuracion/medios-pago');
  return { ok: `Guardado: ${nombre}.` };
}

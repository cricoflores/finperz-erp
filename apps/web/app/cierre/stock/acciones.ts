'use server';

import { ejecutarComando, ErrorOperacion, type StockMes } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../auth/sesion';

export type Conteo = { libro_id: string; mes: string; huella: string; conteos: { cuenta_compras_id: string; contado: string }[] };

// El motor valida, calcula y guarda todo o nada; acá solo se pasa el pedido.
export async function guardarConteo(clave: string, datos: Conteo): Promise<{ stock?: StockMes; error?: string; cambio?: boolean }> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  try {
    const stock = await ejecutarComando(persona, 'registrar_conteo_stock', clave, datos) as unknown as StockMes;
    revalidatePath('/', 'layout');
    return { stock };
  } catch (error) {
    if (!(error instanceof ErrorOperacion)) return { error: 'No pudimos guardar el conteo. Probá de nuevo.' };
    if (error.codigo === 'sin_sesion') redirect('/entrar');
    return { error: error.message, cambio: error.message.includes('cambiaron mientras contabas') };
  }
}

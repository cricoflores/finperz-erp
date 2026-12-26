'use server';
import { consultarCondicionesFiscales, ErrorOperacion, previsualizarCambioInicio, type CondicionFiscalHistorial, type VistaPreviaInicio } from '@finperz/motor';
import { redirect, unstable_rethrow } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
import { operarEnApp } from '../../operaciones';
import { avisosMesPersonalCerrado } from './mes-personal';
export type ResultadoInicio = { ok?: true; vista?: VistaPreviaInicio; respuesta?: Record<string, unknown>; error?: string };
export type ResultadoCondicion = { historia?: CondicionFiscalHistorial[]; error?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function fallo(error: unknown, generico: string): ResultadoInicio {
  unstable_rethrow(error);
  if (error instanceof ErrorOperacion) { if (error.codigo === 'sin_sesion') redirect('/entrar'); return { error: error.message }; }
  return { error: generico };
}
export async function previsualizarInicio(datos: Record<string, unknown>): Promise<ResultadoInicio> {
  const persona = await leerPersona(); if (!persona) redirect('/entrar');
  try {
    const vista = await previsualizarCambioInicio(persona, datos);
    const avisos = await avisosMesPersonalCerrado(persona, vista);
    return { ok: true, vista: { ...vista, avisos: [...vista.avisos, ...avisos] } };
  } catch (error) { return fallo(error, 'No pudimos calcular la vista previa. Probá de nuevo en unos minutos.'); }
}
export async function confirmarCambioInicio(datos: Record<string, unknown>, clavePedido: string): Promise<ResultadoInicio> {
  const persona = await leerPersona(); if (!persona) redirect('/entrar');
  if (!UUID.test(clavePedido)) return { error: 'La clave del pedido no es válida. Recargá la página y probá de nuevo.' };
  try {
    const respuesta = await operarEnApp(persona, 'adelantar_fecha_arranque', datos, clavePedido) as Record<string, unknown>;
    return { ok: true, respuesta };
  } catch (error) { return fallo(error, 'No pudimos guardar el cambio. Probá de nuevo en unos minutos.'); }
}
export async function guardarCondicionAnterior(datos: Record<string, unknown>, clavePedido: string): Promise<ResultadoCondicion> {
  const persona = await leerPersona(); if (!persona) redirect('/entrar');
  if (!UUID.test(clavePedido)) return { error: 'La clave del pedido no es válida. Recargá la página y probá de nuevo.' };
  // Un valor vacío nunca se completa solo: se rechaza y la persona elige.
  if (!datos.condicion) return { error: 'Elegí la condición.' };
  if (datos.condicion === 'monotributo' && !datos.categoria) return { error: 'Elegí la categoría del monotributo, de la A a la K.' };
  if (!datos.desde || !datos.primera_desde) return { error: 'Poné la fecha desde.' };
  const releer = () => consultarCondicionesFiscales(persona, String(datos.sujeto_id));
  try {
    await operarEnApp(persona, 'cargar_condicion_fiscal_anterior', datos, clavePedido);
  } catch (error) {
    const { error: mensaje } = fallo(error, 'No pudimos guardar la condición. Probá de nuevo en unos minutos.');
    // Si la historia cambió en otra pestaña, se devuelve la actual para que «Hasta» quede al día.
    const historia = error instanceof ErrorOperacion && error.codigo === 'conflicto' ? await releer().catch(() => undefined) : undefined;
    return { error: mensaje, historia };
  }
  try { return { historia: await releer() }; }
  catch (error) { unstable_rethrow(error); return { error: 'La condición se guardó, pero no pudimos releer tu historia fiscal. Tocá «Guardar condición anterior» de nuevo: no se duplica.' }; }
}

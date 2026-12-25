'use server';
import { consultarMisFinanzas, ErrorOperacion, listarMesesCerrados, previsualizarCambioInicio, type ActorOperacion, type VistaPreviaInicio } from '@finperz/motor';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
import { fechaEnArgentino } from '../../empezar/primer-dia/dinero';
import { nombreMes } from '../../formato-dinero';
import { operarEnApp } from '../../operaciones';
export type ResultadoInicio = { ok?: true; vista?: VistaPreviaInicio; respuesta?: Record<string, unknown>; error?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function fallo(error: unknown, generico: string): ResultadoInicio {
  if (error instanceof ErrorOperacion) { if (error.codigo === 'sin_sesion') redirect('/entrar'); return { error: error.message }; }
  return { error: generico };
}
async function avisosMesPersonalCerrado(persona: ActorOperacion, vista: VistaPreviaInicio): Promise<string[]> {
  const lineas = vista.mis_finanzas ?? [];
  if (!lineas.some((m) => m.fecha)) return [];
  try {
    const finanzas = await consultarMisFinanzas(persona);
    if (!finanzas.libro_id) return [];
    const cerrados = await listarMesesCerrados(persona, finanzas.libro_id);
    const avisos = new Set<string>();
    for (const m of lineas) {
      if (!m.fecha || !m.fecha.endsWith('-01')) continue;
      const [anio, mes] = m.fecha.split('-').map(Number);
      const previo = mes === 1 ? `${anio - 1}-12` : `${anio}-${String(mes - 1).padStart(2, '0')}`;
      if (cerrados.includes(previo)) avisos.add(`Mis finanzas tiene cerrado ${nombreMes(previo)}. Ese mes queda como está y el ajuste se registra el ${fechaEnArgentino(m.fecha)}.`);
    }
    return [...avisos];
  } catch { return []; }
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

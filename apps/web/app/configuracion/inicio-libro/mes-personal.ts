import { consultarMisFinanzas, listarMesesCerrados, type ActorOperacion, type VistaPreviaInicio } from '@finperz/motor';
import { fechaEnArgentino } from '../../empezar/primer-dia/dinero';
import { nombreMes } from '../../formato-dinero';
export const AVISO_MESES_SIN_REVISAR = 'No pudimos revisar si Mis finanzas tiene meses cerrados. Fijate en la fecha del ajuste antes de confirmar.';
export async function avisosMesPersonalCerrado(persona: ActorOperacion, vista: VistaPreviaInicio): Promise<string[]> {
  const lineas = vista.mis_finanzas ?? [];
  if (!lineas.some((m) => m.fecha)) return [];
  try {
    const finanzas = await consultarMisFinanzas(persona);
    if (!finanzas.libro_id) return [AVISO_MESES_SIN_REVISAR];
    const cerrados = await listarMesesCerrados(persona, finanzas.libro_id);
    const avisos = new Set<string>();
    for (const m of lineas) {
      if (!m.fecha || !m.fecha.endsWith('-01')) continue;
      const [anio, mes] = m.fecha.split('-').map(Number);
      const previo = mes === 1 ? `${anio - 1}-12` : `${anio}-${String(mes - 1).padStart(2, '0')}`;
      if (cerrados.includes(previo)) avisos.add(`Mis finanzas tiene cerrado ${nombreMes(previo)}. Ese mes queda como está y el ajuste se registra el ${fechaEnArgentino(m.fecha)}.`);
    }
    return [...avisos];
  } catch { return [AVISO_MESES_SIN_REVISAR]; }
}

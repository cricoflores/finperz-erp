import type { AlcanceDiasFudo, FrenosFudo } from '@finperz/motor';

import { formatearCentavos } from '../formato-dinero';
import type { MotivoFrenoFudo } from './acciones';

export type DesvioFudo = FrenosFudo['desvios'][number];
export const MOTIVOS: Record<MotivoFrenoFudo, string> = {
  medio_sin_asignar: 'Medio sin asignar',
  propina_sin_revisar: 'Propina sin revisar',
  cliente_sin_elegir: 'Cliente sin elegir',
  venta_en_revision: 'Venta en revisión',
  desvio_mp: 'Desvío de Mercado Pago o posible cruce',
};
/** Lo que hay que resolver antes: con estos motivos no se puede confirmar ni siquiera el resto del día. */
export const queFalta = (motivos: MotivoFrenoFudo[]) => motivos.filter((m) => m !== 'venta_en_revision' && m !== 'desvio_mp').map((m) => MOTIVOS[m]);
export const fechaNum = (fecha: string) => `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)}`;
const formato = (opciones: Intl.DateTimeFormatOptions) => (fecha: string) =>
  new Intl.DateTimeFormat('es-AR', { timeZone: 'UTC', ...opciones }).format(new Date(`${fecha}T00:00:00Z`)).replaceAll(',', '').replaceAll('.', '');
export const fechaCorta = formato({ weekday: 'short', day: '2-digit', month: 'short' });
const larga = formato({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
export const fechaLarga = (fecha: string) => larga(fecha).replace(/^./, (letra) => letra.toUpperCase());
export const textoDias = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`;
export const textoVentas = (n: number) => `${n} ${n === 1 ? 'venta' : 'ventas'}`;
export const textoPropinas = (n: number) => `${n} ${n === 1 ? 'propina' : 'propinas'}`;
export const textoFaltaRevisarPropina = (centavos: string | null | undefined) =>
  centavos && BigInt(centavos) > 0n ? `Falta revisar la propina: ${formatearCentavos(centavos)}` : 'Falta revisar la propina';
export const rutaFudo = (libro: string, mes: string, extra: Record<string, string> = {}) => `/bandeja?${new URLSearchParams({ libro, mes, ...extra })}`;
export const rutaDia = (libro: string, fecha: string) => rutaFudo(libro, fecha.slice(0, 7), { vista: 'dia', dia: fecha });

/** El total de cada medio con su cuenta: en cuenta corriente hay una línea por cliente, y sin la cuenta no se distinguen. */
export function ListaMedios({ medios }: { medios: AlcanceDiasFudo['conjunto']['medios'] }) {
  return (
    <ul className="confirmacion-lista" aria-label="Total por medio de pago">
      {medios.length ? medios.map((m) => (
        <li key={`${m.medio_pago_id ?? m.medio ?? 'sin'}-${m.cuenta_id ?? ''}`}>
          <span><strong>{m.medio ?? 'Sin medio'}</strong><small>{m.cuenta ?? 'Sin cuenta'}</small></span>
          <strong className="monto">{formatearCentavos(m.total_centavos)}</strong>
        </li>
      )) : <li><span>No hay ventas en los días elegidos.</span></li>}
    </ul>
  );
}

/** Lo comparado de un desvío. Todos los importes vienen del motor; acá solo se dice si sobra o falta. */
export function LineasDesvio({ desvio, quedan = true }: { desvio: DesvioFudo; quedan?: boolean }) {
  const sobra = desvio.diferencia_centavos.startsWith('-');
  const donde = desvio.canal === 'delivery' ? desvio.billetera : 'Mercado Pago';
  return (
    <>
      <dl className="fudo-desvio">
        <div><dt>Ventas de Fudo cobradas por {donde} (sin propinas)</dt><dd>{formatearCentavos(desvio.total_fudo_centavos)}</dd></div>
        <div><dt>Cobros de {donde}</dt><dd>{formatearCentavos(desvio.total_mp_centavos)}</dd></div>
        <div><dt>Diferencia</dt><dd><strong>{sobra ? 'Sobra' : 'Falta'} {formatearCentavos(desvio.diferencia_centavos.replace('-', ''))}</strong></dd></div>
        <div><dt>Otras ventas por confirmar (no se comparan)</dt><dd>{formatearCentavos(desvio.otras_centavos)}</dd></div>
      </dl>
      {desvio.posible_cruce && <p className="ayuda">También marca un posible cruce entre efectivo y Mercado Pago del mismo día: esta diferencia coincide con la del arqueo de caja.</p>}
      {desvio.en_revision > 0 && (
        <p className="aviso" role="note">Esta diferencia incluye {textoVentas(desvio.en_revision)} en revisión por {formatearCentavos(desvio.en_revision_centavos)}.
          {quedan && ` Si confirmás el día, ${desvio.en_revision === 1 ? 'esa venta queda' : 'esas ventas quedan'} aparte.`}</p>
      )}
    </>
  );
}

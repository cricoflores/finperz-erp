// Los tres pasos de Importar Fudo y las cuentas que hace la pantalla con lo que respondió el servidor (#310).
import { nombreMes } from '../../formato-dinero';
import type { DiaAnterior, DiaRechazado, FormatoFudo, ResultadoImportacionFudo } from './acciones';

export type Paso = 0 | 1 | 2;
export type Carga = { resultado: ResultadoImportacionFudo; cuando: string; archivo: string };
/** Vive solo en memoria: cada carga del paso queda en la lista, así volver y subir otro archivo suma. */
export type AvancePaso = { cargas: Carga[]; salteado: boolean };
export type EstadoPaso = 'pendiente' | 'hecho' | 'salteado' | 'cerrado' | 'anterior';
export type YaImportado = { formatos_por_mes: Record<string, FormatoFudo[]>; medios_pendientes: string[] } | null;

export const PASOS = [
  {
    formato: 'fudo_ventas', nombre: 'Ventas', corto: 'ventas', hojas: ['Ventas', 'Pagos', 'Propinas'],
    todos: 'Las ventas', quedaron: 'Las ventas quedaron en la bandeja.', acepta: 'no las acepta',
    yaEstaban: 'Todas las ventas de este archivo ya estaban cargadas. No se creó ninguna propuesta nueva.',
    sin: 'Sin Ventas, no entran las ventas del mes y el resultado y el cierre quedan incompletos.',
  },
  {
    formato: 'fudo_gastos', nombre: 'Gastos', corto: 'gastos', hojas: ['Gastos', 'Pagos'],
    todos: 'Los gastos', quedaron: 'Los gastos quedaron en la bandeja.', acepta: 'no los acepta',
    yaEstaban: 'Todos los gastos de este archivo ya estaban cargados. No se creó ninguna propuesta nueva.',
    sin: 'Sin Gastos, la caja y el resultado del mes quedan incompletos y el cierre no lo avisa.',
  },
  {
    formato: 'fudo_movimientos_caja', nombre: 'Movimientos de caja', corto: 'movimientos de caja', hojas: ['Movimientos de caja'],
    todos: 'Los movimientos', quedaron: 'Los movimientos de caja quedaron en la bandeja.', acepta: 'no los acepta',
    yaEstaban: 'Todos los movimientos de este archivo ya estaban cargados. No se creó ninguna propuesta nueva.',
    sin: 'Sin Movimientos de caja, la caja del mes queda incompleta y el cierre no lo avisa.',
  },
] as const satisfies readonly { formato: FormatoFudo; [dato: string]: unknown }[];

export const contar = (n: number, uno: string, varios: string) => (n === 1 ? uno : varios);
export const unir = (nombres: string[]) => new Intl.ListFormat('es-AR').format(nombres);
export const fechaCompleta = (iso: string) => iso.split('-').reverse().join('/');

export const esCargaCerrada = ({ propuestas, ya_importadas, repetida, dias_rechazados }: ResultadoImportacionFudo) =>
  !repetida && propuestas === 0 && ya_importadas === 0 && dias_rechazados.length > 0;

/** Todo el archivo es de antes del inicio del libro: no entra nada y no falta nada. */
export const esCargaAnterior = (r: ResultadoImportacionFudo) => !r.repetida && r.propuestas === 0 && r.ya_importadas === 0
  && r.dias_rechazados.length === 0 && r.dias_anteriores_inicio.length > 0
  && r.pagos_no_coinciden.every(({ cancelado, anterior_inicio }) => cancelado || anterior_inicio);

export function estadoDe({ cargas, salteado }: AvancePaso): EstadoPaso {
  if (cargas.some(({ resultado }) => !esCargaCerrada(resultado) && !esCargaAnterior(resultado))) return 'hecho';
  if (cargas.length > 0) return cargas.some(({ resultado }) => esCargaCerrada(resultado)) ? 'cerrado' : 'anterior';
  return salteado ? 'salteado' : 'pendiente';
}

export const propuestasDe = ({ cargas }: AvancePaso) => cargas.reduce((suma, { resultado }) => suma + resultado.propuestas, 0);

// Un archivo repetido vuelve con las propinas de la primera vez: ya se contaron.
export const propinasDe = (resultado: ResultadoImportacionFudo) => (resultado.repetida ? 0n : BigInt(resultado.total_propinas_centavos || '0'));

export function diasDe(cargas: Carga[], campo: 'dias_rechazados' | 'dias_anteriores_inicio'): DiaRechazado[] {
  const porFecha = new Map(cargas.flatMap(({ resultado }): DiaRechazado[] => resultado[campo]).map((dia) => [dia.fecha, dia]));
  return [...porFecha.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));
}

const mesSolo = (mes: string) => nombreMes(mes).split(' ')[0];
const mesesDe = (dias: DiaRechazado[]) => [...new Set(dias.map(({ fecha }) => fecha.slice(0, 7)))];

export function textoMesCerrado(dias: DiaRechazado[]): string {
  const meses = mesesDe(dias);
  const nombres = unir(meses.map(mesSolo));
  return `${nombres[0].toUpperCase()}${nombres.slice(1)} ${contar(meses.length, 'está cerrado y no acepta', 'están cerrados y no aceptan')} movimientos nuevos. No se importó nada de esos días.`;
}

export const fechasCortas = (dias: DiaRechazado[]) =>
  (dias.length > 3 ? `${dias.length} días` : unir(dias.map(({ fecha }) => fechaCompleta(fecha).slice(0, 5))));

/** «3 filas del 30/10 y 31/10 son anteriores al inicio del libro: quedan cubiertas por los saldos de apertura.» */
export function textoAnteriores(filas: number, dias: DiaRechazado[]): string {
  const cuales = dias.length > 3 ? `de ${dias.length} días` : `del ${fechasCortas(dias)}`;
  return `${filas} ${contar(filas, 'fila', 'filas')} ${cuales} ${contar(filas, 'es anterior', 'son anteriores')} al inicio del libro: ${contar(filas, 'queda cubierta', 'quedan cubiertas')} por los saldos de apertura.`;
}

/** Total en pesos de un día: ventas y gastos, netos; en caja, lo que entró y lo que salió van por separado. */
export function importesAnteriores(paso: Paso, dias: DiaAnterior[]): [string, bigint][] {
  const entradas = dias.reduce((suma, dia) => suma + BigInt(dia.entradas_centavos), 0n);
  const salidas = dias.reduce((suma, dia) => suma + BigInt(dia.salidas_centavos), 0n);
  if (paso === 2) return [['Entradas', entradas], ['Salidas', salidas]];
  return [['Importe', paso === 0 ? entradas - salidas : salidas - entradas]];
}

/** Una línea por mes cerrado: «Los movimientos del 22/11 no están en el libro: noviembre no los acepta.» */
export function lineasFuera(paso: Paso, dias: DiaRechazado[]): string[] {
  return mesesDe(dias).map((mes) => {
    const delMes = dias.filter(({ fecha }) => fecha.startsWith(mes));
    const cuales = delMes.length > 3 ? `de ${delMes.length} días de ${mesSolo(mes)}` : `del ${fechasCortas(delMes)}`;
    return `${PASOS[paso].todos} ${cuales} no están en el libro: ${mesSolo(mes)} ${PASOS[paso].acepta}.`;
  });
}

/** Mes de referencia: el de los archivos de esta sesión; si todavía no hay, el pedido en la dirección o el actual. */
export function mesesDeReferencia(avance: AvancePaso[], mesPedido: string): string[] {
  const resultados = avance.flatMap(({ cargas }) => cargas).map(({ resultado }) => resultado);
  const deArchivos = resultados.flatMap(({ meses_archivo }) => meses_archivo);
  // Los días rechazados cuentan solo si ningún archivo informó su mes.
  const meses = deArchivos.length > 0 ? deArchivos : mesesDe(resultados.flatMap(({ dias_rechazados }) => dias_rechazados));
  return meses.length > 0 ? [...new Set(meses)].sort() : [mesPedido];
}

/** «Sin …» de los pasos salteados, salvo que ese archivo ya se haya importado para el mes. */
export function avisosDeSalteo(avance: AvancePaso[], hasta: number, meses: string[], yaImportado: YaImportado): string[] {
  return PASOS.filter(({ formato }, i) => i < hasta && estadoDe(avance[i]) === 'salteado'
    && !meses.every((mes) => yaImportado?.formatos_por_mes[mes]?.includes(formato))).map(({ sin }) => sin);
}

export function bajadaDeSubida(paso: Paso, avance: AvancePaso[]): string {
  if (paso === 0) return 'Primero, las ventas del mes.';
  const [ventas, gastos] = avance.map(estadoDe);
  const comoQuedo = (nombre: string, estado: EstadoPaso) => (estado === 'cerrado' ? `${nombre} no entró por mes cerrado.`
    : estado === 'anterior' ? `${nombre} no entró por ser anterior al inicio del libro.` : `${nombre} quedó salteado.`);
  if (paso === 1) return `${ventas === 'hecho' ? 'Ya importaste las ventas.' : comoQuedo('Ventas', ventas)} Ahora, los gastos del mes.`;
  if (ventas === 'hecho' && gastos === 'hecho') return 'Ya importaste Ventas y Gastos. Falta Movimientos de caja.';
  const antes = gastos === 'hecho' ? 'Gastos hecho.'
    : ventas === 'salteado' && gastos === 'salteado' ? 'Ventas y Gastos quedaron salteados.' : comoQuedo('Gastos', gastos);
  return `${antes} Seguí con Movimientos de caja.`;
}

/** A qué paso vuelve el resumen: el último si no falta ninguno; si no, el primero salteado. */
export function pasoParaVolver(avance: AvancePaso[]): Paso {
  const salteados = avance.map((paso) => estadoDe(paso) === 'salteado');
  if (salteados[0] && salteados[2] && !salteados[1]) return 1;
  const primero = salteados.indexOf(true);
  return (primero === -1 ? 2 : primero) as Paso;
}

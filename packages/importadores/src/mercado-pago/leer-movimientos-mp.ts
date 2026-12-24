import { ErrorDeFormato } from '../csv-generico';
import {
  celdaDe, centavosMp, ErrorSaldoMp, fechaMp, identificadorMp, leerFilasMp, MAXIMO_FILAS_MP,
  normalizarCabecera, textoDe, type EntradaMp, type EstadoDecimal, type FilaMp,
} from './comun';

export { ErrorArchivoFudoMp, ErrorSaldoMp } from './comun';
export type { EntradaMp } from './comun';

export type MovimientoMpLeido = Readonly<{
  linea: number;
  fecha: string;
  tipoTransaccion: string;
  operacionMpId: string;
  contraparte: string | null;
  montoNetoCentavos: bigint;
  saldoCentavos: bigint | null;
}>;

export type ResumenSaldosMp = Readonly<{
  saldoInicialCentavos: bigint;
  creditosCentavos: bigint;
  debitosCentavos: bigint;
  saldoFinalCentavos: bigint;
}>;

export type ReporteMovimientosMp = Readonly<{
  resumen: ResumenSaldosMp | null;
  movimientos: MovimientoMpLeido[];
}>;

const ALIAS_MOV = {
  fecha: ['fecha', 'release_date'],
  tipo: ['tipo transaccion', 'tipo de transaccion', 'transaction_type'],
  id: ['id', 'id operacion', 'reference_id'],
  monto: ['monto neto', 'monto', 'transaction_net_amount'],
  saldo: ['saldo', 'partial_balance'],
} as const;

const ALIAS_RESUMEN = {
  inicial: ['initial_balance', 'saldo inicial'],
  creditos: ['credits', 'creditos'],
  debitos: ['debits', 'debitos'],
  final: ['final_balance', 'saldo final'],
} as const;

function indiceDe(normalizadas: readonly string[], alias: readonly string[]): number {
  return normalizadas.findIndex((cabecera) => alias.includes(cabecera));
}

function extraerContraparte(tipoTransaccion: string): string | null {
  const match = /^transferencia\s+(?:recibida|enviada)\s+(.+)$/i.exec(tipoTransaccion.trim());
  return match ? match[1].trim() : null;
}

function importeDe(fila: FilaMp, indice: number, campo: string, estado: EstadoDecimal): bigint {
  const celda = celdaDe(fila, indice);
  return centavosMp(celda?.texto ?? '', fila.linea, campo, estado, { celdaNumerica: celda?.clase === 'numero' });
}

export function leerReporteMovimientosMp(contenido: EntradaMp): ReporteMovimientosMp {
  const filas = leerFilasMp(contenido);
  let idxResumen = -1;
  let colsResumen: { inicial: number; creditos: number; debitos: number; final: number } | null = null;
  let idxMov = -1;
  let colsMov: Record<'fecha' | 'tipo' | 'id' | 'monto' | 'saldo', number> | null = null;

  for (let i = 0; i < filas.length; i += 1) {
    const norm = filas[i].celdas.map((c) => normalizarCabecera(c?.texto ?? ''));
    if (idxResumen === -1) {
      const resumen = {
        inicial: indiceDe(norm, ALIAS_RESUMEN.inicial),
        creditos: indiceDe(norm, ALIAS_RESUMEN.creditos),
        debitos: indiceDe(norm, ALIAS_RESUMEN.debitos),
        final: indiceDe(norm, ALIAS_RESUMEN.final),
      };
      if (resumen.inicial >= 0 && resumen.creditos >= 0 && resumen.debitos >= 0 && resumen.final >= 0) {
        idxResumen = i;
        colsResumen = resumen;
        continue;
      }
    }
    if (idxMov === -1) {
      const mov = {
        fecha: indiceDe(norm, ALIAS_MOV.fecha),
        tipo: indiceDe(norm, ALIAS_MOV.tipo),
        id: indiceDe(norm, ALIAS_MOV.id),
        monto: indiceDe(norm, ALIAS_MOV.monto),
        saldo: indiceDe(norm, ALIAS_MOV.saldo),
      };
      if (mov.fecha >= 0 && mov.tipo >= 0 && mov.id >= 0 && mov.monto >= 0) {
        idxMov = i;
        colsMov = mov;
        break;
      }
    }
  }

  if (idxMov === -1 || !colsMov) {
    throw new ErrorDeFormato(null, 'Faltan columnas obligatorias en el reporte de Mercado Pago (FECHA, TIPO TRANSACCIÓN, ID, MONTO NETO).');
  }
  const cabeceraMov = filas[idxMov].celdas.map((c) => normalizarCabecera(c?.texto ?? ''));
  const esIngles = cabeceraMov.includes('release_date') || cabeceraMov.includes('transaction_net_amount');
  if (esIngles && (idxResumen === -1 || !colsResumen)) {
    throw new ErrorDeFormato(null, 'Falta el bloque de saldos del reporte de Mercado Pago (INITIAL_BALANCE, CREDITS, DEBITS, FINAL_BALANCE).');
  }

  const estado: EstadoDecimal = { convencion: null };
  let resumen: ResumenSaldosMp | null = null;
  let esperado: bigint | null = null;
  if (idxResumen >= 0 && colsResumen) {
    const filaValores = filas[idxResumen + 1];
    if (!filaValores) throw new ErrorDeFormato(null, 'Faltan los importes del bloque de saldos del reporte de Mercado Pago.');
    const saldoInicialCentavos = importeDe(filaValores, colsResumen.inicial, 'INITIAL_BALANCE', estado);
    const creditosCentavos = importeDe(filaValores, colsResumen.creditos, 'CREDITS', estado);
    const debitosCentavos = importeDe(filaValores, colsResumen.debitos, 'DEBITS', estado);
    const saldoFinalCentavos = importeDe(filaValores, colsResumen.final, 'FINAL_BALANCE', estado);
    resumen = { saldoInicialCentavos, creditosCentavos, debitosCentavos, saldoFinalCentavos };
    esperado = saldoInicialCentavos;
  }

  const movimientos: MovimientoMpLeido[] = [];
  for (let i = idxMov + 1; i < filas.length; i += 1) {
    const fila = filas[i];
    const linea = fila.linea;
    const fecha = fechaMp(textoDe(fila, colsMov.fecha), linea, esIngles ? 'RELEASE_DATE' : 'FECHA');
    const tipoTransaccion = textoDe(fila, colsMov.tipo);
    if (!tipoTransaccion) throw new ErrorDeFormato(linea, esIngles ? 'falta TRANSACTION_TYPE.' : 'falta TIPO TRANSACCIÓN.');
    const operacionMpId = identificadorMp(textoDe(fila, colsMov.id), linea, esIngles ? 'REFERENCE_ID' : 'ID');
    const montoNetoCentavos = importeDe(fila, colsMov.monto, esIngles ? 'TRANSACTION_NET_AMOUNT' : 'MONTO NETO', estado);
    const saldoRaw = textoDe(fila, colsMov.saldo);
    const saldoCentavos = saldoRaw
      ? importeDe(fila, colsMov.saldo, esIngles ? 'PARTIAL_BALANCE' : 'SALDO', estado)
      : null;
    if (movimientos.length >= MAXIMO_FILAS_MP) {
      throw new ErrorDeFormato(linea, 'El reporte de movimientos de Mercado Pago admite hasta 5000 movimientos.');
    }
    if (esperado !== null) esperado += montoNetoCentavos;
    movimientos.push({
      linea,
      fecha,
      tipoTransaccion,
      operacionMpId,
      contraparte: extraerContraparte(tipoTransaccion),
      montoNetoCentavos,
      saldoCentavos,
    });
  }

  if (idxResumen === -1 && movimientos.length === 0) {
    throw new ErrorDeFormato(null, 'El reporte de movimientos de Mercado Pago tiene que traer encabezado y al menos una fila.');
  }
  if (esperado !== null && resumen !== null && esperado !== resumen.saldoFinalCentavos) {
    throw new ErrorSaldoMp(esperado, resumen.saldoFinalCentavos, esperado - resumen.saldoFinalCentavos);
  }
  return { resumen, movimientos };
}

export function leerMovimientosMp(contenido: EntradaMp): MovimientoMpLeido[] {
  return leerReporteMovimientosMp(contenido).movimientos;
}

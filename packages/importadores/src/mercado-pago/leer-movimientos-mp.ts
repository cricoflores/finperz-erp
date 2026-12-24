import { ErrorDeFormato } from '../csv-generico';
import {
  centavosMp, ErrorSaldoMp, fechaMp, identificadorMp, leerFilasMp, MAXIMO_FILAS_MP,
  normalizarCabecera, type EntradaMp, type EstadoDecimal,
} from './comun';

export { ErrorArchivoFudoMp, ErrorSaldoMp } from './comun';

export type MovimientoMpLeido = Readonly<{
  linea: number;
  fecha: string;
  tipoTransaccion: string;
  operacionMpId: string;
  contraparte: string | null;
  montoNetoCentavos: bigint;
  saldoCentavos: bigint | null;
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

export function leerMovimientosMp(contenido: EntradaMp): MovimientoMpLeido[] {
  const filas = leerFilasMp(contenido);
  let idxResumen = -1;
  let colsResumen: { inicial: number; creditos: number; debitos: number; final: number } | null = null;
  let idxMov = -1;
  let colsMov: Record<'fecha' | 'tipo' | 'id' | 'monto' | 'saldo', number> | null = null;

  for (let i = 0; i < filas.length; i += 1) {
    const norm = filas[i].celdas.map((c) => normalizarCabecera(c ?? ''));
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
      }
    }
  }

  if (idxMov === -1 || !colsMov) {
    throw new ErrorDeFormato(null, 'Faltan columnas obligatorias en el reporte de Mercado Pago (FECHA, TIPO TRANSACCIÓN, ID, MONTO NETO).');
  }
  const cabeceraMov = filas[idxMov].celdas.map((c) => normalizarCabecera(c ?? ''));
  const esIngles = cabeceraMov.includes('release_date') || cabeceraMov.includes('transaction_net_amount');
  if (esIngles && (idxResumen === -1 || !colsResumen)) {
    throw new ErrorDeFormato(null, 'Falta el bloque de saldos del reporte de Mercado Pago (INITIAL_BALANCE, CREDITS, DEBITS, FINAL_BALANCE).');
  }

  const estado: EstadoDecimal = { convencion: null };
  let esperado: bigint | null = null;
  let informado: bigint | null = null;
  if (idxResumen >= 0 && colsResumen) {
    const filaValores = filas[idxResumen + 1];
    if (!filaValores) throw new ErrorDeFormato(null, 'Faltan los importes del bloque de saldos del reporte de Mercado Pago.');
    const valor = (indice: number, campo: string) => centavosMp(filaValores.celdas[indice] ?? '', filaValores.linea, campo, estado);
    const inicial = valor(colsResumen.inicial, 'INITIAL_BALANCE');
    valor(colsResumen.creditos, 'CREDITS');
    valor(colsResumen.debitos, 'DEBITS');
    informado = valor(colsResumen.final, 'FINAL_BALANCE');
    esperado = inicial;
  }

  const resultados: MovimientoMpLeido[] = [];
  for (let i = idxMov + 1; i < filas.length; i += 1) {
    const fila = filas[i];
    const linea = fila.linea;
    const celda = (indice: number) => (indice < 0 ? '' : (fila.celdas[indice] ?? '').trim());
    const fecha = fechaMp(celda(colsMov.fecha), linea, esIngles ? 'RELEASE_DATE' : 'FECHA');
    const tipoTransaccion = celda(colsMov.tipo);
    if (!tipoTransaccion) throw new ErrorDeFormato(linea, esIngles ? 'falta TRANSACTION_TYPE.' : 'falta TIPO TRANSACCIÓN.');
    const operacionMpId = identificadorMp(celda(colsMov.id), linea, esIngles ? 'REFERENCE_ID' : 'ID');
    const montoNetoCentavos = centavosMp(celda(colsMov.monto), linea, esIngles ? 'TRANSACTION_NET_AMOUNT' : 'MONTO NETO', estado);
    const saldoRaw = celda(colsMov.saldo);
    const saldoCentavos = saldoRaw
      ? centavosMp(saldoRaw, linea, esIngles ? 'PARTIAL_BALANCE' : 'SALDO', estado)
      : null;
    if (resultados.length >= MAXIMO_FILAS_MP) {
      throw new ErrorDeFormato(linea, 'El reporte de movimientos de Mercado Pago admite hasta 5000 movimientos.');
    }
    if (esperado !== null) esperado += montoNetoCentavos;
    resultados.push({
      linea,
      fecha,
      tipoTransaccion,
      operacionMpId,
      contraparte: extraerContraparte(tipoTransaccion),
      montoNetoCentavos,
      saldoCentavos,
    });
  }

  if (esperado !== null && informado !== null && esperado !== informado) {
    throw new ErrorSaldoMp(esperado, informado, esperado - informado);
  }
  return resultados;
}

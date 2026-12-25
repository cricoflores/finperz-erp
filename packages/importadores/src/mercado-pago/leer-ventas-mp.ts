// R1-B2 (#84): reporte de ventas de Mercado Pago en su rol de gestor de cobros.
//
// MP cambia las etiquetas y el orden de las columnas, así que cada columna se reconoce por la clave
// entre paréntesis del encabezado: «Valor del producto (transaction_amount)» y «Monto (transaction_amount)»
// son la misma columna. Las columnas sin clave (por ejemplo «Validación») y las claves que B2 no usa se
// ignoran. Los datos personales de la contraparte nunca se leen: no salen de este archivo.
//
// Acepta CSV y .xlsx en una sola convención decimal por archivo (issue #339). En los cobros
// aprobados marca si bruto + cargos = neto, al centavo; si no da, no frena el archivo.
import { ErrorDeFormato } from '../csv-generico';
import { centavosMp, identificadorMp, leerFilasMp, type EntradaMp, type EstadoDecimal } from './comun';

export { ErrorArchivoFudoMp } from './comun';

export type VentaMpLeida = Readonly<{
  linea: number;
  operacionId: string;
  creadaEn: string;
  aprobadaEn: string | null;
  liberadaEn: string | null;
  estado: string;
  tipoOperacion: string | null;
  brutoCentavos: bigint;
  comisionMpCentavos: bigint | null;
  comisionMarketplaceCentavos: bigint | null;
  envioCentavos: bigint | null;
  cuponCentavos: bigint | null;
  financiacionCentavos: bigint | null;
  netoCentavos: bigint | null;
  devueltoCentavos: bigint | null;
  contracargoId: string | null;
  tipoPago: string | null;
  subUnidad: string | null;
  localId: string | null;
  cajaId: string | null;
  /** null: celda vacía (no es Delivery); undefined: el archivo no trae la columna (#354). */
  marketplace: string | null | undefined;
  cuadraIdentidad: boolean | null;
}>;

export const CLAVES_OBLIGATORIAS_VENTAS_MP = ['transaction_amount', 'date_created', 'operation_id', 'status'] as const;

// Las únicas claves que se leen del archivo. Ninguna es un dato personal (ver CLAVES_PERSONALES_MP).
export const CLAVES_LEIDAS_VENTAS_MP = [
  ...CLAVES_OBLIGATORIAS_VENTAS_MP,
  'date_approved', 'date_released', 'operation_type', 'mercadopago_fee', 'marketplace_fee', 'shipping_cost',
  'coupon_fee', 'financing_fee', 'net_received_amount', 'amount_refunded', 'chargeback_id', 'payment_type',
  'sub_unit', 'store_id', 'pos_id', 'marketplace',
] as const;

export const CLAVES_PERSONALES_MP = [
  'counterpart_name', 'counterpart_nickname', 'counterpart_email', 'counterpart_phone_number',
  'buyer_document', 'buyer_address', 'bin', 'last_four_digits',
] as const;

type Clave = (typeof CLAVES_LEIDAS_VENTAS_MP)[number];

const maximoPagos = 5000;
const husoArgentina = '-03:00';

function claveDeEncabezado(texto: string) {
  return /\(\s*([A-Za-z0-9_]+)\s*\)\s*$/.exec(texto)?.[1].toLowerCase() ?? null;
}

function diasDelMes(anio: number, mes: number) {
  const bisiesto = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
  return [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
}

function momento(valor: string, linea: number, clave: string): string {
  const texto = valor.trim();
  let partes = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(texto);
  let anio: string; let mes: string; let dia: string;
  let hora = '00'; let minuto = '00'; let segundo = '00'; let fraccion = ''; let huso = husoArgentina;
  if (partes) {
    [anio, mes, dia] = [partes[1], partes[2], partes[3]];
    hora = partes[4] ?? hora; minuto = partes[5] ?? minuto; segundo = partes[6] ?? segundo; fraccion = partes[7] ?? '';
    if (partes[8] === 'Z') huso = '+00:00';
    else if (partes[8]) huso = partes[8].includes(':') ? partes[8] : `${partes[8].slice(0, 3)}:${partes[8].slice(3)}`;
  } else if ((partes = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(texto))) {
    [dia, mes, anio] = [partes[1].padStart(2, '0'), partes[2].padStart(2, '0'), partes[3]];
    hora = (partes[4] ?? hora).padStart(2, '0'); minuto = partes[5] ?? minuto; segundo = partes[6] ?? segundo;
  } else {
    throw new ErrorDeFormato(linea, `la fecha «${valor}» de ${clave} no tiene un formato reconocido.`);
  }
  const [a, m, d, h, mi, s] = [anio, mes, dia, hora, minuto, segundo].map((p) => parseInt(p, 10));
  if (m < 1 || m > 12 || d < 1 || d > diasDelMes(a, m) || h > 23 || mi > 59 || s > 59) {
    throw new ErrorDeFormato(linea, `la fecha «${valor}» de ${clave} no existe.`);
  }
  return `${anio}-${mes}-${dia}T${hora}:${minuto}:${segundo}${fraccion}${huso}`;
}

function texto(valor: string | undefined, linea: number, clave: string, maximo = 120) {
  const limpio = (valor ?? '').trim();
  if (limpio.length > maximo) throw new ErrorDeFormato(linea, `${clave} supera los ${maximo} caracteres.`);
  return limpio.length === 0 ? null : limpio;
}

// `exigirUnaConvencionDecimal: false` solo existe para el control negativo de la prueba (issue #114).
export function leerVentasMp(
  contenido: EntradaMp,
  opciones: { exigirUnaConvencionDecimal?: boolean } = {},
): VentaMpLeida[] {
  const filas = leerFilasMp(contenido);
  if (filas.length < 2) {
    throw new ErrorDeFormato(null, 'El reporte de ventas de Mercado Pago tiene que traer encabezado y al menos un pago.');
  }
  if (filas.length - 1 > maximoPagos) {
    throw new ErrorDeFormato(null, `El reporte de ventas de Mercado Pago admite hasta ${maximoPagos} pagos.`);
  }

  const columnas = new Map<Clave, number>();
  filas[0].celdas.forEach((encabezado, indice) => {
    const clave = claveDeEncabezado(encabezado?.texto ?? '');
    if (!clave || !(CLAVES_LEIDAS_VENTAS_MP as readonly string[]).includes(clave)) return;
    if (columnas.has(clave as Clave)) {
      throw new ErrorDeFormato(null, `La clave ${clave} aparece en más de una columna del reporte de ventas de Mercado Pago.`);
    }
    columnas.set(clave as Clave, indice);
  });
  const faltantes = CLAVES_OBLIGATORIAS_VENTAS_MP.filter((clave) => !columnas.has(clave));
  if (faltantes.length > 0) {
    throw new ErrorDeFormato(null,
      `Al reporte de ventas de Mercado Pago le falta la columna ${faltantes.join(', ')}: se reconoce por la clave entre paréntesis del encabezado.`);
  }

  const vistos = new Map<string, number>();
  const estadoConvencion: EstadoDecimal = { convencion: null };
  return filas.slice(1).map(({ linea, celdas }) => {
    const celdaLeida = (clave: Clave) => {
      const indice = columnas.get(clave);
      return indice === undefined ? undefined : celdas[indice];
    };
    const celda = (clave: Clave) => (celdaLeida(clave)?.texto ?? '').trim();
    const importe = (clave: Clave) => {
      const valor = celda(clave);
      if (valor === '') return null;
      return centavosMp(valor, linea, clave, estadoConvencion, {
        ...opciones, celdaNumerica: celdaLeida(clave)?.clase === 'numero',
      });
    };
    const fecha = (clave: Clave) => celda(clave) === '' ? null : momento(celda(clave), linea, clave);

    const operacionId = identificadorMp(celda('operation_id'), linea, 'operation_id');
    const anterior = vistos.get(operacionId);
    if (anterior !== undefined) {
      throw new ErrorDeFormato(linea, `la operación ${operacionId} ya aparece en la línea ${anterior}.`);
    }
    vistos.set(operacionId, linea);
    const estado = texto(celda('status'), linea, 'status', 60);
    if (!estado) throw new ErrorDeFormato(linea, 'falta status.');
    const creadaEn = fecha('date_created');
    if (!creadaEn) throw new ErrorDeFormato(linea, 'falta date_created.');
    const brutoCentavos = importe('transaction_amount');
    if (brutoCentavos === null) throw new ErrorDeFormato(linea, 'falta transaction_amount.');
    // Columna presente con la celda vacía es cero; sin la columna no se sabe, y queda en null (#354).
    const cargo = (clave: Clave) => importe(clave) ?? (columnas.has(clave) ? 0n : null);
    const comisionMpCentavos = cargo('mercadopago_fee');
    const comisionMarketplaceCentavos = cargo('marketplace_fee');
    const envioCentavos = cargo('shipping_cost');
    const cuponCentavos = cargo('coupon_fee');
    const financiacionCentavos = cargo('financing_fee');
    const netoCentavos = importe('net_received_amount');
    const cuadraIdentidad = estado.toLowerCase() === 'approved'
      ? netoCentavos !== null
        && brutoCentavos + (comisionMpCentavos ?? 0n) + (comisionMarketplaceCentavos ?? 0n)
          + (envioCentavos ?? 0n) + (cuponCentavos ?? 0n) + (financiacionCentavos ?? 0n) === netoCentavos
      : null;

    return {
      linea,
      operacionId,
      creadaEn,
      aprobadaEn: fecha('date_approved'),
      liberadaEn: fecha('date_released'),
      estado,
      tipoOperacion: texto(celda('operation_type'), linea, 'operation_type', 60),
      brutoCentavos,
      comisionMpCentavos,
      comisionMarketplaceCentavos,
      envioCentavos,
      cuponCentavos,
      financiacionCentavos,
      netoCentavos,
      devueltoCentavos: importe('amount_refunded'),
      contracargoId: texto(celda('chargeback_id'), linea, 'chargeback_id'),
      tipoPago: texto(celda('payment_type'), linea, 'payment_type', 60),
      subUnidad: texto(celda('sub_unit'), linea, 'sub_unit'),
      localId: texto(celda('store_id'), linea, 'store_id'),
      cajaId: texto(celda('pos_id'), linea, 'pos_id'),
      marketplace: columnas.has('marketplace') ? texto(celda('marketplace'), linea, 'marketplace', 60) : undefined,
      cuadraIdentidad,
    };
  });
}

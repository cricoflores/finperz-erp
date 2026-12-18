// R1-B2 (#84): reporte de ventas de Mercado Pago en su rol de gestor de cobros.
//
// MP cambia las etiquetas y el orden de las columnas, así que cada columna se reconoce por la clave
// entre paréntesis del encabezado: «Valor del producto (transaction_amount)» y «Monto (transaction_amount)»
// son la misma columna. Las columnas sin clave (por ejemplo «Validación») y las claves que B2 no usa se
// ignoran. Los datos personales de la contraparte nunca se leen: no salen de este archivo.
//
// A validar con un archivo armado con los encabezados reales: el formato exacto de fechas e importes del
// export. Se aceptan fechas ISO con o sin huso (sin huso se toman en hora argentina) y DD/MM/AAAA [hh:mm[:ss]],
// e importes «1.234,56» o «1234,56» (coma decimal, con punto de miles) o «1234.56» (punto decimal, sin miles).
// Todo el archivo usa una sola convención decimal: un monto que la contradiga se rechaza (issue #114).
import { ErrorDeFormato } from '../csv-generico';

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
  financiacionCentavos: bigint | null;
  netoCentavos: bigint | null;
  devueltoCentavos: bigint | null;
  contracargoId: string | null;
  tipoPago: string | null;
  subUnidad: string | null;
  localId: string | null;
  cajaId: string | null;
}>;

export const CLAVES_OBLIGATORIAS_VENTAS_MP = ['transaction_amount', 'date_created', 'operation_id', 'status'] as const;

// Las únicas claves que se leen del archivo. Ninguna es un dato personal (ver CLAVES_PERSONALES_MP).
export const CLAVES_LEIDAS_VENTAS_MP = [
  ...CLAVES_OBLIGATORIAS_VENTAS_MP,
  'date_approved', 'date_released', 'operation_type', 'mercadopago_fee', 'financing_fee', 'net_received_amount',
  'amount_refunded', 'chargeback_id', 'payment_type', 'sub_unit', 'store_id', 'pos_id',
] as const;

export const CLAVES_PERSONALES_MP = [
  'counterpart_name', 'counterpart_nickname', 'counterpart_email', 'counterpart_phone_number',
  'buyer_document', 'buyer_address', 'bin', 'last_four_digits',
] as const;

type Clave = (typeof CLAVES_LEIDAS_VENTAS_MP)[number];

const maximoPagos = 5000;
const husoArgentina = '-03:00';

// CSV con comillas dobles (admite separadores y saltos de línea dentro de comillas).
function filasCsv(contenido: string, separador: string): string[][] {
  const filas: string[][] = [];
  let fila: string[] = [];
  let celda = '';
  let enComillas = false;
  for (let i = 0; i < contenido.length; i += 1) {
    const ch = contenido[i];
    if (enComillas) {
      if (ch === '"' && contenido[i + 1] === '"') {
        celda += '"';
        i += 1;
      } else if (ch === '"') {
        enComillas = false;
      } else {
        celda += ch;
      }
    } else if (ch === '"') {
      enComillas = true;
    } else if (ch === separador) {
      fila.push(celda.trim());
      celda = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && contenido[i + 1] === '\n') i += 1;
      fila.push(celda.trim());
      filas.push(fila);
      fila = [];
      celda = '';
    } else {
      celda += ch;
    }
  }
  if (enComillas) throw new ErrorDeFormato(null, 'El archivo tiene comillas sin cerrar.');
  fila.push(celda.trim());
  filas.push(fila);
  return filas.filter((f) => f.some((c) => c.length > 0));
}

function elegirSeparador(encabezado: string) {
  const cuenta = (s: string) => encabezado.split(s).length - 1;
  const opciones = [';', '\t', ','].map((s) => ({ s, n: cuenta(s) })).sort((a, b) => b.n - a.n);
  return opciones[0].n > 0 ? opciones[0].s : ';';
}

function claveDeEncabezado(texto: string) {
  return /\(\s*([A-Za-z0-9_]+)\s*\)\s*$/.exec(texto)?.[1].toLowerCase() ?? null;
}

type ConvencionDecimal = 'coma' | 'punto';

function nombreConvencion(convencion: ConvencionDecimal) {
  return convencion === 'coma'
    ? 'coma decimal (con punto de miles)'
    : 'punto decimal (sin separador de miles)';
}

function centavos(
  valor: string,
  linea: number,
  clave: string,
  estado: { convencion: ConvencionDecimal | null },
  opciones: { exigirUnaConvencionDecimal?: boolean },
): bigint {
  let limpio = valor.replace(/[\s\u00a0$]/g, '');
  const negativo = limpio.startsWith('-');
  if (negativo || limpio.startsWith('+')) limpio = limpio.slice(1);

  let partes: RegExpExecArray | null;
  let enteros: string;
  let decimales: string;
  let convencion: ConvencionDecimal | null = null;
  if ((partes = /^([1-9]\d{0,2}(?:\.\d{3})+)(?:,(\d{1,2}))?$/.exec(limpio))) {
    enteros = partes[1].replace(/\./g, '');
    decimales = partes[2] ?? '';
    convencion = 'coma';
  } else if ((partes = /^(\d+)(?:,(\d{1,2}))?$/.exec(limpio))) {
    enteros = partes[1];
    decimales = partes[2] ?? '';
    if (partes[2] !== undefined) convencion = 'coma';
  } else if ((partes = /^(\d+)\.(\d{1,2})$/.exec(limpio))) {
    enteros = partes[1];
    decimales = partes[2];
    convencion = 'punto';
  } else {
    throw new ErrorDeFormato(linea,
      `el importe «${valor}» de ${clave} es ambiguo o inválido. Usá «1.234,56» (coma decimal) o «1234.56» (punto decimal, sin miles).`);
  }
  if (convencion && opciones.exigirUnaConvencionDecimal !== false) {
    if (estado.convencion && estado.convencion !== convencion) {
      throw new ErrorDeFormato(linea,
        `el importe «${valor}» de ${clave} usa ${nombreConvencion(convencion)} y contradice la convención decimal del archivo, que usa ${nombreConvencion(estado.convencion)}. Usá una sola convención decimal por archivo.`);
    }
    estado.convencion = convencion;
  }
  if (enteros.replace(/^0+(?=\d)/, '').length > 16) {
    throw new ErrorDeFormato(linea, `el importe de ${clave} es demasiado grande.`);
  }
  const magnitud = BigInt(enteros) * 100n + BigInt(decimales.padEnd(2, '0'));
  return negativo ? -magnitud : magnitud;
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
  } else if ((partes = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(texto))) {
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
  contenido: string,
  opciones: { exigirUnaConvencionDecimal?: boolean } = {},
): VentaMpLeida[] {
  const limpio = contenido.replace(/^\uFEFF/, '');
  const primeraLinea = limpio.split(/\r?\n/, 1)[0] ?? '';
  const filas = filasCsv(limpio, elegirSeparador(primeraLinea));
  if (filas.length < 2) {
    throw new ErrorDeFormato(null, 'El reporte de ventas de Mercado Pago tiene que traer encabezado y al menos un pago.');
  }
  if (filas.length - 1 > maximoPagos) {
    throw new ErrorDeFormato(null, `El reporte de ventas de Mercado Pago admite hasta ${maximoPagos} pagos.`);
  }

  const columnas = new Map<Clave, number>();
  filas[0].forEach((encabezado, indice) => {
    const clave = claveDeEncabezado(encabezado);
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
  const estadoConvencion: { convencion: ConvencionDecimal | null } = { convencion: null };
  return filas.slice(1).map((celdas, i) => {
    const linea = i + 2;
    const celda = (clave: Clave) => {
      const indice = columnas.get(clave);
      return indice === undefined ? '' : (celdas[indice] ?? '').trim();
    };
    const importe = (clave: Clave) => celda(clave) === '' ? null
      : centavos(celda(clave), linea, clave, estadoConvencion, opciones);
    const fecha = (clave: Clave) => celda(clave) === '' ? null : momento(celda(clave), linea, clave);

    const operacionId = texto(celda('operation_id'), linea, 'operation_id');
    if (!operacionId) throw new ErrorDeFormato(linea, 'falta operation_id.');
    if (/^\d+(?:[.,]\d+)?e\+?\d+$/i.test(operacionId)) {
      throw new ErrorDeFormato(linea, `operation_id «${operacionId}» está en notación científica: exportá la columna como texto.`);
    }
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

    return {
      linea,
      operacionId,
      creadaEn,
      aprobadaEn: fecha('date_approved'),
      liberadaEn: fecha('date_released'),
      estado,
      tipoOperacion: texto(celda('operation_type'), linea, 'operation_type', 60),
      brutoCentavos,
      comisionMpCentavos: importe('mercadopago_fee'),
      financiacionCentavos: importe('financing_fee'),
      netoCentavos: importe('net_received_amount'),
      devueltoCentavos: importe('amount_refunded'),
      contracargoId: texto(celda('chargeback_id'), linea, 'chargeback_id'),
      tipoPago: texto(celda('payment_type'), linea, 'payment_type', 60),
      subUnidad: texto(celda('sub_unit'), linea, 'sub_unit'),
      localId: texto(celda('store_id'), linea, 'store_id'),
      cajaId: texto(celda('pos_id'), linea, 'pos_id'),
    };
  });
}

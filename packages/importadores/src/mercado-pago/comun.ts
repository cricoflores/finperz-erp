// Piezas comunes de los reportes de Mercado Pago: entrada CSV/.xlsx, importes en centavos,
// fechas de calendario reales, identificadores y errores estructurados (issue #339).
import { ErrorDeFormato } from '../csv-generico';
import type { TipoArchivoFudo } from '../fudo/tipos';
import type { Celda } from '../planilla-generica/filas';
import { leerXlsx } from '../planilla-generica/leer-xlsx';
import { centavosDeNumeroExcel } from '../planilla-generica/valores';
import { archivoDaniado } from '../planilla-generica/zip';

export type EntradaMp = string | Uint8Array;
export type FilaMp = Readonly<{ linea: number; celdas: readonly (Celda | undefined)[] }>;
export type ConvencionDecimal = 'coma' | 'punto';
export type EstadoDecimal = { convencion: ConvencionDecimal | null };

export const MAXIMO_BYTES_MP = 5_000_000;
export const MAXIMO_FILAS_MP = 5000;

export function normalizarCabecera(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function celdaDe(fila: FilaMp, indice: number): Celda | undefined {
  return indice < 0 ? undefined : fila.celdas[indice];
}

export function textoDe(fila: FilaMp, indice: number): string {
  return (celdaDe(fila, indice)?.texto ?? '').trim();
}

function formatearPesos(centavos: bigint): string {
  const negativo = centavos < 0n;
  const texto = (negativo ? -centavos : centavos).toString().padStart(3, '0');
  const enteros = texto.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}${enteros},${texto.slice(-2)}`;
}

export class ErrorSaldoMp extends ErrorDeFormato {
  readonly motivo = 'saldo_no_cierra' as const;

  constructor(
    readonly esperado: bigint,
    readonly informado: bigint,
    readonly diferencia: bigint,
  ) {
    super(null, `El saldo de Mercado Pago no cierra: esperado $ ${formatearPesos(esperado)} contra informado $ ${formatearPesos(informado)} (diferencia $ ${formatearPesos(diferencia)}). No se importó nada.`);
  }
}

export class ErrorArchivoFudoMp extends ErrorDeFormato {
  readonly motivo = 'archivo_fudo' as const;

  constructor(formato: TipoArchivoFudo) {
    super(null, 'Este archivo es de Fudo. Subilo por Importadores › Puntos de venta › Fudo.', formato);
  }
}

export function centavosMp(
  valor: string,
  linea: number,
  clave: string,
  estado: EstadoDecimal,
  opciones: { exigirUnaConvencionDecimal?: boolean; celdaNumerica?: boolean } = {},
): bigint {
  if (opciones.celdaNumerica) {
    const importe = centavosDeNumeroExcel(valor.trim());
    if (importe === null) {
      throw new ErrorDeFormato(linea,
        `el importe «${valor}» de ${clave} es ambiguo o inválido. Usá «1.234,56» (coma decimal) o «1234.56» (punto decimal, sin miles).`);
    }
    const magnitud = importe < 0n ? -importe : importe;
    if (magnitud >= 10n ** 18n) throw new ErrorDeFormato(linea, `el importe de ${clave} es demasiado grande.`);
    return importe;
  }

  let limpio = valor.replace(/[\s\u00a0$]/g, '').replace(/−/g, '-');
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
      const actual = convencion === 'coma' ? 'coma decimal (con punto de miles)' : 'punto decimal (sin separador de miles)';
      const archivo = estado.convencion === 'coma' ? 'coma decimal (con punto de miles)' : 'punto decimal (sin separador de miles)';
      throw new ErrorDeFormato(linea,
        `el importe «${valor}» de ${clave} usa ${actual} y contradice la convención decimal del archivo, que usa ${archivo}. Usá una sola convención decimal por archivo.`);
    }
    estado.convencion = convencion;
  }
  if (enteros.replace(/^0+(?=\d)/, '').length > 16) {
    throw new ErrorDeFormato(linea, `el importe de ${clave} es demasiado grande.`);
  }
  const magnitud = BigInt(enteros) * 100n + BigInt(decimales.padEnd(2, '0'));
  return negativo ? -magnitud : magnitud;
}

function validarDia(anio: string, mes: string, dia: string, valor: string, linea: number, campo: string): void {
  const a = parseInt(anio, 10);
  const m = parseInt(mes, 10);
  const d = parseInt(dia, 10);
  const bisiesto = (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
  const dias = [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  if (a < 1900 || !dias || d < 1 || d > dias) {
    throw new ErrorDeFormato(linea, `la fecha «${valor}» de ${campo} no existe.`);
  }
}

export function fechaMp(valor: string, linea: number, campo: string): string {
  const texto = valor.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/.exec(texto);
  let anio: string;
  let mes: string;
  let dia: string;
  if (iso) {
    [, anio, mes, dia] = iso;
    validarDia(anio, mes, dia, valor, linea, campo);
    const huso = iso[7];
    if (huso) {
      let offsetMin = 0;
      if (huso !== 'Z') {
        const signo = huso[0] === '-' ? -1 : 1;
        const horas = parseInt(huso.slice(1, 3), 10);
        const minutos = parseInt(huso.includes(':') ? huso.slice(4, 6) : huso.slice(3, 5), 10);
        offsetMin = signo * (horas * 60 + minutos);
      }
      const utc = Date.UTC(parseInt(anio, 10), parseInt(mes, 10) - 1, parseInt(dia, 10),
        parseInt(iso[4] ?? '0', 10), parseInt(iso[5] ?? '0', 10), parseInt(iso[6] ?? '0', 10)) - offsetMin * 60_000;
      const arg = new Date(utc - 3 * 3_600_000);
      anio = String(arg.getUTCFullYear()).padStart(4, '0');
      mes = String(arg.getUTCMonth() + 1).padStart(2, '0');
      dia = String(arg.getUTCDate()).padStart(2, '0');
    }
  } else {
    const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?$/.exec(texto);
    if (!dmy) throw new ErrorDeFormato(linea, `la fecha «${valor}» de ${campo} no tiene un formato reconocido.`);
    [dia, mes, anio] = [dmy[1].padStart(2, '0'), dmy[2].padStart(2, '0'), dmy[3]];
    validarDia(anio, mes, dia, valor, linea, campo);
  }
  return `${anio}-${mes}-${dia}`;
}

export function identificadorMp(valor: string, linea: number, campo: string): string {
  const id = valor.trim();
  if (!id) throw new ErrorDeFormato(linea, `falta ${campo}.`);
  if (/^\d+(?:[.,]\d+)?e[+-]?\d+$/i.test(id)) {
    throw new ErrorDeFormato(linea, `${campo} «${id}» está en notación científica: exportá la columna como texto.`);
  }
  if (/…|\.{3}$/.test(id)) {
    throw new ErrorDeFormato(linea, `${campo} «${id}» está cortado: exportá la columna completa como texto.`);
  }
  if (id.length > 120) throw new ErrorDeFormato(linea, `${campo} supera los 120 caracteres.`);
  return id;
}

function separadorDe(texto: string): string {
  const primera = texto.split(/\r\n|\r|\n/).find((linea) => linea.trim().length > 0) ?? '';
  const cuenta = new Map<string, number>([[';', 0], [',', 0], ['\t', 0], ['|', 0]]);
  let entreComillas = false;
  for (const letra of primera) {
    if (letra === '"') entreComillas = !entreComillas;
    else if (!entreComillas && cuenta.has(letra)) cuenta.set(letra, cuenta.get(letra)! + 1);
  }
  let mejor = ';';
  let maximo = 0;
  for (const [separador, veces] of cuenta) {
    if (veces > maximo) {
      mejor = separador;
      maximo = veces;
    }
  }
  return mejor;
}

function filasCsv(texto: string): FilaMp[] {
  const limpio = texto.replace(/^\uFEFF/, '');
  const separador = separadorDe(limpio);
  const filas: FilaMp[] = [];
  let celdas: Celda[] = [];
  let celda = '';
  let entreComillas = false;
  let linea = 1;
  let inicio = 1;
  const cerrar = () => {
    celdas.push({ clase: 'texto', texto: celda.trim() });
    if (celdas.some((c) => c.texto.length > 0)) filas.push({ linea: inicio, celdas });
    celdas = [];
    celda = '';
  };
  for (let i = 0; i < limpio.length; i += 1) {
    const ch = limpio[i];
    if (entreComillas) {
      if (ch === '"' && limpio[i + 1] === '"') {
        celda += '"';
        i += 1;
      } else if (ch === '"') entreComillas = false;
      else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && limpio[i + 1] === '\n') i += 1;
        linea += 1;
        celda += '\n';
      } else celda += ch;
    } else if (ch === '"') entreComillas = true;
    else if (ch === separador) {
      celdas.push({ clase: 'texto', texto: celda.trim() });
      celda = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && limpio[i + 1] === '\n') i += 1;
      cerrar();
      linea += 1;
      inicio = linea;
    } else celda += ch;
  }
  if (entreComillas) throw new ErrorDeFormato(null, 'El archivo tiene comillas sin cerrar.');
  if (celda.length > 0 || celdas.length > 0) cerrar();
  return filas;
}

function rechazarHojasFudo(hojas: readonly string[]): void {
  const nombres = new Set(hojas.map(normalizarCabecera));
  if (nombres.has('ventas') && nombres.has('pagos')) throw new ErrorArchivoFudoMp('fudo_ventas');
  if (nombres.has('gastos') && nombres.has('pagos')) throw new ErrorArchivoFudoMp('fudo_gastos');
  if (nombres.has('movimientos de caja')) throw new ErrorArchivoFudoMp('fudo_movimientos_caja');
}

function rechazarSiFudo(hojas: string[], filas: FilaMp[]): void {
  if (hojas.length > 0) rechazarHojasFudo(hojas);
  for (const fila of filas.slice(0, 10)) {
    const cabeceras = new Set(fila.celdas.map((c) => normalizarCabecera(c?.texto ?? '')));
    if (cabeceras.has('id. venta') || (cabeceras.has('id') && cabeceras.has('total') && cabeceras.has('tipo de venta'))) {
      throw new ErrorArchivoFudoMp('fudo_ventas');
    }
    if (cabeceras.has('id. gasto') || cabeceras.has('estado del pago') || (cabeceras.has('proveedor') && cabeceras.has('importe'))) {
      throw new ErrorArchivoFudoMp('fudo_gastos');
    }
    if (cabeceras.has('tipo') && cabeceras.has('monto') && cabeceras.has('caja') && cabeceras.has('comentario')) {
      throw new ErrorArchivoFudoMp('fudo_movimientos_caja');
    }
  }
}

export function leerFilasMp(contenido: EntradaMp): FilaMp[] {
  if (typeof contenido === 'string') {
    if (contenido.length === 0) throw new ErrorDeFormato(null, 'El archivo está vacío.');
    if (new TextEncoder().encode(contenido).length > MAXIMO_BYTES_MP) throw new ErrorDeFormato(null, 'El archivo supera el límite de 5 MB.');
    const filas = filasCsv(contenido);
    if (filas.length === 0) throw new ErrorDeFormato(null, 'El archivo está vacío.');
    rechazarSiFudo([], filas);
    return filas;
  }
  if (!(contenido instanceof Uint8Array) || contenido.length === 0) throw new ErrorDeFormato(null, 'El archivo está vacío.');
  if (contenido.length > MAXIMO_BYTES_MP) throw new ErrorDeFormato(null, 'El archivo supera el límite de 5 MB.');
  if (contenido[0] === 0x50 && contenido[1] === 0x4b && contenido[2] === 0x03 && contenido[3] === 0x04) {
    let leido: ReturnType<typeof leerXlsx>;
    try {
      leido = leerXlsx(contenido, undefined, false, {
        maximoFilas: 5005, maximoColumnas: 150, conservarHora: true, alDeterminarHojas: rechazarHojasFudo,
      });
    } catch (error) {
      if (error instanceof ErrorDeFormato) throw error;
      throw archivoDaniado();
    }
    rechazarSiFudo(leido.hojas, leido.filas);
    return leido.filas;
  }
  let texto: string;
  try {
    texto = new TextDecoder('utf-8', { fatal: true }).decode(contenido);
  } catch {
    throw new ErrorDeFormato(null, 'No pudimos leer el archivo como CSV. Guardalo como «CSV UTF-8» o como Excel (.xlsx).');
  }
  if (texto.includes('\0')) throw new ErrorDeFormato(null, 'El archivo no es un CSV: trae datos que no son texto.');
  const filas = filasCsv(texto);
  if (filas.length === 0) throw new ErrorDeFormato(null, 'El archivo está vacío.');
  rechazarSiFudo([], filas);
  return filas;
}

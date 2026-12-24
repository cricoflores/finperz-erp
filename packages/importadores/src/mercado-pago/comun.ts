// Piezas comunes de los reportes de Mercado Pago: entrada CSV/.xlsx, importes en centavos,
// fechas de calendario reales, identificadores y errores estructurados (issue #339).
import { ErrorDeFormato } from '../csv-generico';
import type { TipoArchivoFudo } from '../fudo/tipos';
import { fechaDeSerial } from '../planilla-generica/valores';
import { abrirZip, archivoDaniado } from '../planilla-generica/zip';

export type EntradaMp = string | Uint8Array;
export type FilaMp = Readonly<{ linea: number; celdas: readonly (string | undefined)[] }>;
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
  opciones: { exigirUnaConvencionDecimal?: boolean } = {},
): bigint {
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

export function fechaMp(valor: string, linea: number, campo: string): string {
  const limpio = valor.trim().split(/[ T]/)[0] ?? '';
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(limpio);
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(limpio);
  let anio: string;
  let mes: string;
  let dia: string;
  if (iso) [, anio, mes, dia] = iso;
  else if (dmy) [dia, mes, anio] = [dmy[1].padStart(2, '0'), dmy[2].padStart(2, '0'), dmy[3]];
  else throw new ErrorDeFormato(linea, `la fecha «${valor}» de ${campo} no tiene un formato reconocido.`);
  const a = parseInt(anio, 10);
  const m = parseInt(mes, 10);
  const d = parseInt(dia, 10);
  const bisiesto = (a % 4 === 0 && a % 100 !== 0) || a % 400 === 0;
  const dias = [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  if (a < 1900 || !dias || d < 1 || d > dias) {
    throw new ErrorDeFormato(linea, `la fecha «${valor}» de ${campo} no existe.`);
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

function decodificarXml(texto: string): string {
  const entidades: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
  return texto.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,4}));/gi, (todo, decimal, hexa, nombre) => (
    nombre ? entidades[nombre] ?? todo : String.fromCodePoint(parseInt(decimal ?? hexa, decimal ? 10 : 16))
  )).replace(/_x([\dA-F]{4})_/g, (_, hexa: string) => String.fromCharCode(parseInt(hexa, 16)));
}

function atributosXml(texto: string): Record<string, string> {
  const salida: Record<string, string> = {};
  for (const m of texto.matchAll(/([:\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) salida[m[1]] = decodificarXml(m[2] ?? m[3] ?? '');
  return salida;
}

function rutaZip(destino: string): string {
  const partes: string[] = [];
  for (const parte of (destino.startsWith('/') ? destino.slice(1) : `xl/${destino}`).replace(/\\/g, '/').split('/')) {
    if (parte === '..') partes.pop();
    else if (parte && parte !== '.') partes.push(parte);
  }
  return partes.join('/');
}

function letraAColumna(letras: string): number {
  return [...letras.toUpperCase()].reduce((n, letra) => n * 26 + letra.charCodeAt(0) - 64, 0) - 1;
}

// Lector mínimo de .xlsx sobre el ZIP seguro del repo. No usa red ni dependencias nuevas.
function leerXlsxMp(bytes: Uint8Array): { filas: FilaMp[]; hojas: string[] } {
  const zip = abrirZip(bytes);
  if (zip.nombres.some((n) => /vbaProject/i.test(n) || (/\.bin$/i.test(n) && !/^xl\/printerSettings\//i.test(n)))) {
    throw new ErrorDeFormato(null, 'No aceptamos Excel con macros ni binarios (.xlsm, .xlsb). Guardalo como .xlsx y volvé a subirlo.');
  }
  const leer = (nombre: string) => zip.leer(nombre);
  const rels = new Map<string, string>();
  for (const m of leer('xl/_rels/workbook.xml.rels').matchAll(/<(?:[\w.-]+:)?Relationship\b([^>]*?)\/?>/g)) {
    const a = atributosXml(m[1]);
    if (a.Id && a.Target) rels.set(a.Id, rutaZip(a.Target));
  }
  const libro = leer('xl/workbook.xml');
  const hojas: { nombre: string; ruta: string }[] = [];
  let desde1904 = false;
  const wbPr = /<(?:[\w.-]+:)?workbookPr\b([^>]*)/.exec(libro);
  if (wbPr && /^(1|true)$/.test(atributosXml(wbPr[1]).date1904 ?? '')) desde1904 = true;
  for (const m of libro.matchAll(/<(?:[\w.-]+:)?sheet\b([^>]*?)\/?>/g)) {
    const a = atributosXml(m[1]);
    const ruta = rels.get(a['r:id'] ?? a.id ?? '');
    if (ruta && a.state !== 'hidden' && a.state !== 'veryHidden') hojas.push({ nombre: a.name ?? '', ruta });
  }
  if (hojas.length === 0) throw new ErrorDeFormato(null, 'El Excel no tiene hojas visibles para leer.');

  const textos: string[] = [];
  if (zip.nombres.includes('xl/sharedStrings.xml')) {
    for (const m of leer('xl/sharedStrings.xml').matchAll(/<(?:[\w.-]+:)?si\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?si>/g)) {
      textos.push([...m[1].matchAll(/<(?:[\w.-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?t>/g)]
        .map((t) => decodificarXml(t[1])).join(''));
    }
  }
  const esFecha: boolean[] = [];
  if (zip.nombres.includes('xl/styles.xml')) {
    const estilos = leer('xl/styles.xml');
    const propios = new Map<number, boolean>();
    for (const m of estilos.matchAll(/<(?:[\w.-]+:)?numFmt\b([^>]*?)\/?>/g)) {
      const a = atributosXml(m[1]);
      propios.set(parseInt(a.numFmtId ?? '0', 10),
        /[dy]/i.test((a.formatCode ?? '').slice(0, 255).replace(/"[^"]*"|\[[^\]]*\]|[\\_*]./g, '')));
    }
    const xfs = /<(?:[\w.-]+:)?cellXfs\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?cellXfs>/.exec(estilos)?.[1] ?? '';
    for (const m of xfs.matchAll(/<(?:[\w.-]+:)?xf\b([^>]*?)\/?>/g)) {
      const id = parseInt(atributosXml(m[1]).numFmtId ?? '0', 10);
      esFecha.push(propios.get(id) ?? ((id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)));
    }
  }

  const filas: FilaMp[] = [];
  for (const hoja of hojas) {
    let linea = 0;
    for (const m of leer(hoja.ruta).matchAll(/<(?:[\w.-]+:)?row\b([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?row>/g)) {
      const a = atributosXml(m[1]);
      linea = parseInt(a.r ?? `${linea + 1}`, 10);
      const celdas: (string | undefined)[] = [];
      let hay = false;
      for (const c of m[2].matchAll(/<(?:[\w.-]+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:[\w.-]+:)?c>)/g)) {
        const ca = atributosXml(c[1]);
        const ref = /^([A-Z]+)/i.exec(ca.r ?? '')?.[1];
        const columna = ref ? letraAColumna(ref) : celdas.length;
        const dentro = c[2] ?? '';
        const v = /<(?:[\w.-]+:)?v\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?v>/.exec(dentro)?.[1];
        let valor = '';
        if (ca.t === 'inlineStr') {
          valor = [...dentro.matchAll(/<(?:[\w.-]+:)?t\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?t>/g)]
            .map((t) => decodificarXml(t[1])).join('');
        } else if (v !== undefined) {
          const crudo = decodificarXml(v);
          if (ca.t === 's') valor = textos[parseInt(crudo, 10)] ?? '';
          else if (ca.t === 'b') valor = crudo === '1' ? 'VERDADERO' : 'FALSO';
          else if (ca.t === 'str' || ca.t === 'd' || ca.t === 'e') valor = crudo;
          else if (esFecha[parseInt(ca.s ?? '0', 10)]) valor = fechaDeSerial(crudo.trim(), desde1904) ?? crudo;
          else valor = crudo;
        }
        const limpio = valor.trim();
        if (limpio) {
          celdas[columna] = limpio;
          hay = true;
        }
      }
      if (hay) filas.push({ linea, celdas });
    }
    if (filas.length > 0) break;
  }
  if (filas.length === 0) throw new ErrorDeFormato(null, 'La planilla está vacía.');
  return { filas, hojas: hojas.map((h) => h.nombre) };
}

function separadorDe(texto: string): string {
  const cuenta = new Map<string, number>([[';', 0], [',', 0], ['\t', 0], ['|', 0]]);
  let entreComillas = false;
  for (const letra of texto) {
    if (letra === '"') entreComillas = !entreComillas;
    else if (!entreComillas && (letra === '\n' || letra === '\r')) break;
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
  let celdas: string[] = [];
  let celda = '';
  let entreComillas = false;
  let linea = 1;
  let inicio = 1;
  const cerrar = () => {
    celdas.push(celda.trim());
    if (celdas.some((c) => c.length > 0)) filas.push({ linea: inicio, celdas });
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
      celdas.push(celda.trim());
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

function rechazarSiFudo(hojas: string[], filas: FilaMp[]): void {
  if (hojas.length > 0) {
    const nombres = new Set(hojas.map(normalizarCabecera));
    if (nombres.has('ventas') && nombres.has('pagos')) throw new ErrorArchivoFudoMp('fudo_ventas');
    if (nombres.has('gastos') && nombres.has('pagos')) throw new ErrorArchivoFudoMp('fudo_gastos');
    if (nombres.has('movimientos de caja')) throw new ErrorArchivoFudoMp('fudo_movimientos_caja');
  }
  for (const fila of filas.slice(0, 10)) {
    const cabeceras = new Set(fila.celdas.map((c) => normalizarCabecera(c ?? '')));
    if (cabeceras.has('id. venta')) throw new ErrorArchivoFudoMp('fudo_ventas');
    if (cabeceras.has('id. gasto')) throw new ErrorArchivoFudoMp('fudo_gastos');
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
    let leido: ReturnType<typeof leerXlsxMp>;
    try {
      leido = leerXlsxMp(contenido);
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

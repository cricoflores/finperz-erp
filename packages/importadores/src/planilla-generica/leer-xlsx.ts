import { ErrorDeFormato } from '../csv-generico';
import { celdaDeTexto, type Celda, type Fila } from './filas';
import { fechaDeSerial, fechaHoraDeSerial } from './valores';
import { abrirZip, archivoDaniado, demasiadoGrande } from './zip';

// Topes de lo que queda en memoria: una celda por texto en la planilla más grande, y los estilos que admite Excel.
const MAXIMO_TEXTOS = 260_000;
const MAXIMO_ESTILOS = 65_536;
const MAXIMO_PARTES = 200;
const MAXIMO_FILAS = 5000;
const MAXIMO_COLUMNAS = 50;

export type OpcionesXlsx = Readonly<{
  maximoFilas?: number;
  maximoColumnas?: number;
  conservarHora?: boolean;
  alDeterminarHojas?: (hojas: readonly string[]) => void;
}>;

function juntarFilasConLimites(primeraFilaSonDatos: boolean, maximoFilas: number, maximoColumnas: number) {
  const filas: Fila[] = [];
  let celdas: (Celda | undefined)[] = [];
  return {
    filas,
    poner(columna: number, celda: Celda) {
      if (celda.texto === '') return;
      if (columna >= maximoColumnas) throw new ErrorDeFormato(null, `La planilla admite hasta ${maximoColumnas} columnas.`);
      celdas[columna] = celda;
    },
    cerrar(linea: number) {
      if (celdas.length === 0) return;
      if (filas.length === maximoFilas + (primeraFilaSonDatos ? 0 : 1)) {
        throw new ErrorDeFormato(null, `La planilla admite hasta ${maximoFilas} movimientos. Partila en archivos más chicos.`);
      }
      filas.push({ linea, celdas });
      celdas = [];
    },
  };
}

function topear(cantidad: number, maximo: number) {
  if (cantidad > maximo) throw demasiadoGrande();
}

const ENTIDADES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodificar(texto: string): string {
  return texto.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w{2,4}));/gi, (todo, decimal, hexa, nombre) => (
    nombre ? ENTIDADES[nombre] ?? todo : String.fromCodePoint(parseInt(decimal ?? hexa, decimal ? 10 : 16))
  )).replace(/_x([\dA-F]{4})_/g, (_, hexa) => String.fromCharCode(parseInt(hexa, 16)));
}

type Atributos = Readonly<Record<string, string | undefined>>;

function leerAtributos(texto: string): Atributos {
  const atributos = Object.create(null) as Record<string, string>;
  for (const [, nombre, valor] of texto.matchAll(/(?<=\s)(?:[\w.-]+:)?([\w.-]+)\s*=\s*("[^"]*"|'[^']*')/g)) {
    atributos[nombre] = decodificar(valor.slice(1, -1));
  }
  return atributos;
}

/** Recorre el XML de a una etiqueta, sin armar árbol. No admite DOCTYPE, así que no hay entidades propias ni externas. */
function recorrer(xml: string, abrir: (nombre: string, atributos: () => Atributos) => void, cerrar?: (nombre: string, texto: string) => void) {
  const etiqueta = /<(\/?)(?:[\w.-]+:)?([\w.-]+)(?=[\s/>])((?:[^"'>]|"[^"]*"|'[^']*')*)>/y;
  const saltear = (desde: number, marca: string) => {
    const hasta = xml.indexOf(marca, desde);
    if (hasta < 0) throw archivoDaniado();
    return hasta + marca.length;
  };
  let texto = '';
  let i = 0;
  while (i < xml.length) {
    const menor = xml.indexOf('<', i);
    if (menor < 0) break;
    texto += decodificar(xml.slice(i, menor));
    if (xml.startsWith('<?', menor)) i = saltear(menor, '?>');
    else if (xml.startsWith('<!--', menor)) i = saltear(menor, '-->');
    else if (xml.startsWith('<![CDATA[', menor)) {
      i = saltear(menor, ']]>');
      texto += xml.slice(menor + 9, i - 3);
    } else {
      etiqueta.lastIndex = menor;
      const partes = etiqueta.exec(xml);
      if (!partes) throw archivoDaniado();
      const [, cierra, nombre, resto] = partes;
      if (!cierra) abrir(nombre, () => leerAtributos(resto));
      if (cierra || resto.endsWith('/')) cerrar?.(nombre, cierra ? texto : '');
      texto = '';
      i = etiqueta.lastIndex;
    }
  }
}

function leerTextos(xml: string): Celda[] {
  const textos: Celda[] = [];
  let texto = '';
  let fonetico = false; // <rPh> es la guía de pronunciación, no parte del texto
  recorrer(xml, (nombre) => {
    if (nombre === 'si') texto = '';
    if (nombre === 'rPh') fonetico = true;
  }, (nombre, contenido) => {
    if (nombre === 'rPh') fonetico = false;
    if (nombre === 't' && !fonetico) texto += contenido;
    if (nombre === 'si') topear(textos.push(celdaDeTexto(texto)), MAXIMO_TEXTOS);
  });
  return textos;
}

/** Para cada estilo de celda, si muestra una fecha. */
function leerEstilosDeFecha(xml: string): boolean[] {
  const propios = new Map<number, boolean>();
  const estilos: boolean[] = [];
  let enCeldas = false;
  recorrer(xml, (nombre, atributos) => {
    if (nombre === 'cellXfs') enCeldas = true;
    if (nombre === 'numFmt') {
      const { numFmtId = '', formatCode = '' } = atributos();
      propios.set(parseInt(numFmtId, 10), /[dy]/i.test(formatCode.slice(0, 255).replace(/"[^"]*"|\[[^\]]*\]|[\\_*]./g, '')));
      topear(propios.size, MAXIMO_ESTILOS);
    }
    if (nombre === 'xf' && enCeldas) {
      const id = parseInt(atributos().numFmtId ?? '0', 10);
      topear(estilos.push(
        propios.get(id) ?? ((id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)),
      ), MAXIMO_ESTILOS);
    }
  }, (nombre) => { if (nombre === 'cellXfs') enCeldas = false; });
  return estilos;
}

function numeroDeColumna(referencia: string): number {
  const letras = /^[A-Z]{1,3}(?=\d+$)/.exec(referencia)?.[0];
  if (!letras) throw archivoDaniado();
  return [...letras].reduce((numero, letra) => numero * 26 + letra.charCodeAt(0) - 64, 0) - 1;
}

function leerHoja(
  xml: string, textos: Celda[], esFecha: boolean[], desde1904: boolean, primeraFilaSonDatos: boolean,
  opciones: { maximoFilas: number; maximoColumnas: number; conservarHora: boolean },
): Fila[] {
  const { filas, poner, cerrar } = juntarFilasConLimites(primeraFilaSonDatos, opciones.maximoFilas, opciones.maximoColumnas);
  let linea = 0;
  let columna = -1;
  let celda: Atributos = {};
  let valor: string | null = null;
  let enLinea = '';
  let formula = false;
  let fonetico = false;

  const armarCelda = (): Celda => {
    if (celda.t === 'inlineStr') return celdaDeTexto(enLinea);
    // Una fórmula que da texto vacío (t="str") es una celda en blanco; en las demás, falta el resultado.
    if (valor === null || (formula && celda.t !== 'str' && valor.trim() === '')) return formula ? { clase: 'error', texto: 'fórmula sin resultado guardado' } : celdaDeTexto('');
    if (celda.t === 's') {
      const texto = /^\d+$/.test(valor.trim()) ? textos[parseInt(valor, 10)] : undefined;
      if (!texto) throw archivoDaniado();
      return texto;
    }
    if (celda.t === 'e') return { clase: 'error', texto: valor.trim() || 'error' };
    if (celda.t === 'b') return celdaDeTexto(valor.trim() === '1' ? 'VERDADERO' : 'FALSO');
    if (celda.t === 'str' || celda.t === 'd') return celdaDeTexto(valor);
    const fecha = esFecha[parseInt(celda.s ?? '0', 10)]
      ? (opciones.conservarHora ? fechaHoraDeSerial(valor.trim(), desde1904) : fechaDeSerial(valor.trim(), desde1904))
      : null;
    return fecha ? celdaDeTexto(fecha) : { ...celdaDeTexto(valor), clase: 'numero' };
  };

  recorrer(xml, (nombre, atributos) => {
    if (nombre === 'row') {
      const siguiente = parseInt(atributos().r ?? `${linea + 1}`, 10);
      if (!(siguiente > linea)) throw archivoDaniado();
      linea = siguiente;
      columna = -1;
    } else if (nombre === 'c') {
      celda = atributos();
      columna = celda.r === undefined ? columna + 1 : numeroDeColumna(celda.r);
      valor = null;
      enLinea = '';
      formula = false;
    } else if (nombre === 'f') formula = true;
    else if (nombre === 'rPh') fonetico = true;
  }, (nombre, texto) => {
    if (nombre === 'v') valor = texto;
    else if (nombre === 't' && !fonetico) enLinea += texto;
    else if (nombre === 'rPh') fonetico = false;
    else if (nombre === 'c') poner(columna, armarCelda());
    else if (nombre === 'row') cerrar(linea);
  });
  return filas;
}

/** Ruta dentro del ZIP: absoluta o relativa a `xl/`, también con `./`, `../` o barras invertidas. */
function resolverRuta(destino: string): string {
  const ruta = destino.replace(/\\/g, '/');
  const partes: string[] = [];
  for (const parte of (ruta.startsWith('/') ? ruta : `xl/${ruta}`).split('/')) {
    if (parte === '..') partes.pop();
    else if (parte !== '' && parte !== '.') partes.push(parte);
  }
  return partes.join('/');
}

export function leerXlsx(
  bytes: Uint8Array, hojaPedida: string | undefined, primeraFilaSonDatos: boolean, opciones: OpcionesXlsx = {},
) {
  const { maximoFilas = MAXIMO_FILAS, maximoColumnas = MAXIMO_COLUMNAS, conservarHora = false } = opciones;
  const zip = abrirZip(bytes);
  const usadas = new Set<string>();
  const leer = (ruta: string) => { // cada parte cumple un solo papel
    if (usadas.has(ruta)) throw archivoDaniado();
    usadas.add(ruta);
    return zip.leer(ruta);
  };
  if (zip.nombres.some((nombre) => /vbaProject/i.test(nombre))
    || zip.nombres.some((nombre) => /\.bin$/i.test(nombre) && !/^xl\/printerSettings\/[^/]+$/i.test(nombre))
    || /macroEnabled|sheet\.binary/i.test(leer('[Content_Types].xml'))) {
    throw new ErrorDeFormato(null, 'No aceptamos Excel con macros ni binarios (.xlsm, .xlsb). Guardalo como .xlsx y volvé a subirlo.');
  }
  const destinos = new Map<string, string>();
  const unicos = new Map<string, string>();
  recorrer(leer('xl/_rels/workbook.xml.rels'), (nombre, atributos) => {
    if (nombre !== 'Relationship') return;
    const { Id = '', Type = '', Target = '' } = atributos();
    const destino = resolverRuta(Target);
    const tipo = Type.slice(Type.lastIndexOf('/') + 1);
    if (tipo === 'worksheet') destinos.set(Id, destino);
    else unicos.set(tipo, destino);
    topear(destinos.size + unicos.size, MAXIMO_PARTES);
  });
  const hojas = new Map<string, string>();
  let desde1904 = false;
  recorrer(leer('xl/workbook.xml'), (nombre, atributos) => {
    if (nombre === 'workbookPr') desde1904 = /^(?:1|true)$/.test(atributos().date1904 ?? '');
    if (nombre !== 'sheet') return;
    const { name = '', id = '', state = 'visible' } = atributos();
    const destino = destinos.get(id);
    if (destino && state === 'visible') hojas.set(name, destino);
    topear(hojas.size, MAXIMO_PARTES);
  });
  if (hojas.size === 0) throw new ErrorDeFormato(null, 'El Excel no tiene hojas visibles para leer.');
  opciones.alDeterminarHojas?.([...hojas.keys()]);
  if (hojaPedida !== undefined && !hojas.has(hojaPedida)) throw new ErrorDeFormato(null, `El Excel no tiene una hoja visible llamada «${hojaPedida}».`);
  const rutaTextos = unicos.get('sharedStrings');
  const rutaEstilos = unicos.get('styles');
  const textos = rutaTextos ? leerTextos(leer(rutaTextos)) : [];
  const esFecha = rutaEstilos ? leerEstilosDeFecha(leer(rutaEstilos)) : [];
  // Sin hoja elegida va la primera que tenga algo.
  for (const [hoja, destino] of hojas) {
    if (hojaPedida !== undefined && hoja !== hojaPedida) continue;
    const filas = leerHoja(leer(destino), textos, esFecha, desde1904, primeraFilaSonDatos, { maximoFilas, maximoColumnas, conservarHora });
    if (filas.length > 0) return { hojas: [...hojas.keys()], hoja, filas };
  }
  throw new ErrorDeFormato(null, hojaPedida === undefined
    ? 'Todas las hojas visibles del Excel están vacías. Si los movimientos están en una hoja oculta, mostrala y volvé a subirlo.'
    : `La hoja «${hojaPedida}» está vacía. Elegí otra.`);
}

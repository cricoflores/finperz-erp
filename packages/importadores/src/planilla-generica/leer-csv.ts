import { ErrorDeFormato } from '../csv-generico';
import { celdaDeTexto, juntarFilas, type Fila } from './filas';

function textoUtf8(bytes: Uint8Array): string {
  let texto: string;
  try {
    texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes); // también saca el BOM
  } catch {
    throw new ErrorDeFormato(null, 'No pudimos leer el archivo como CSV. Guardalo como «CSV UTF-8» o como Excel (.xlsx).');
  }
  if (texto.includes('\0')) throw new ErrorDeFormato(null, 'El archivo no es un CSV: trae datos que no son texto.');
  return texto;
}

/** El separador más repetido, fuera de comillas, en la primera fila con contenido. */
function detectarSeparador(texto: string): string {
  const veces = new Map([[';', 0], [',', 0], ['\t', 0]]);
  let entreComillas = false;
  let hayContenido = false;
  for (const letra of texto) {
    if (letra === '"') entreComillas = !entreComillas;
    else if (!entreComillas && (letra === '\n' || letra === '\r')) {
      if (hayContenido) break;
      veces.forEach((_, separador) => veces.set(separador, 0));
    } else if (!entreComillas && veces.has(letra)) veces.set(letra, veces.get(letra)! + 1);
    else if (letra.trim()) hayContenido = true;
  }
  return [...veces].reduce((mejor, actual) => (actual[1] > mejor[1] ? actual : mejor))[0];
}

/** CSV según RFC 4180. Un salto dentro de comillas no cuenta como fila, igual que al abrirlo en Excel. */
export function leerCsv(bytes: Uint8Array, primeraFilaSonDatos: boolean): Fila[] {
  const texto = textoUtf8(bytes);
  const separador = detectarSeparador(texto);
  const { filas, poner, cerrar } = juntarFilas(primeraFilaSonDatos);
  let linea = 1;
  let columna = 0;
  let i = 0;
  while (i < texto.length) {
    let campo = '';
    if (texto[i] === '"') {
      for (i += 1; ; i += 2) {
        const cierre = texto.indexOf('"', i);
        if (cierre < 0) throw new ErrorDeFormato(linea, 'hay comillas que se abren y no se cierran.');
        campo += texto.slice(i, cierre);
        i = cierre;
        if (texto[i + 1] !== '"') break;
        campo += '"';
      }
      i += 1;
      if (i < texto.length && ![separador, '\n', '\r'].includes(texto[i])) {
        throw new ErrorDeFormato(linea, 'hay texto pegado después de cerrar comillas.');
      }
    } else {
      const inicio = i;
      while (i < texto.length && texto[i] !== separador && texto[i] !== '\n' && texto[i] !== '\r') i += 1;
      campo = texto.slice(inicio, i);
    }
    poner(columna, celdaDeTexto(campo));
    if (texto[i] === separador) columna += 1;
    else {
      cerrar(linea);
      linea += 1;
      columna = 0;
      if (texto[i] === '\r' && texto[i + 1] === '\n') i += 1;
    }
    i += 1;
  }
  cerrar(linea);
  return filas;
}

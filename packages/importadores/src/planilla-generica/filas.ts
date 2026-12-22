import { ErrorDeFormato } from '../csv-generico';

const MAXIMO_FILAS = 5000;
const MAXIMO_COLUMNAS = 50;
const MAXIMO_TEXTO = 32_767; // el tope de una celda de Excel

/** `numero` conserva la cadena decimal del Excel; `error` es un valor que Excel no pudo calcular. */
export type Celda = Readonly<{ clase: 'texto' | 'numero' | 'error'; texto: string }>;
export type Fila = Readonly<{ linea: number; celdas: readonly (Celda | undefined)[] }>;

export function celdaDeTexto(texto: string): Celda {
  if (texto.length > MAXIMO_TEXTO) throw new ErrorDeFormato(null, 'La planilla tiene una celda con demasiado texto.');
  return { clase: 'texto', texto: texto.trim() };
}

/** Junta las filas con contenido y corta apenas se pasa un tope, antes de ocupar más memoria. */
export function juntarFilas(primeraFilaSonDatos: boolean) {
  const filas: Fila[] = [];
  let celdas: (Celda | undefined)[] = [];
  return {
    filas,
    poner(columna: number, celda: Celda) {
      if (celda.texto === '') return;
      if (columna >= MAXIMO_COLUMNAS) throw new ErrorDeFormato(null, `La planilla admite hasta ${MAXIMO_COLUMNAS} columnas.`);
      celdas[columna] = celda;
    },
    cerrar(linea: number) {
      if (celdas.length === 0) return;
      if (filas.length === MAXIMO_FILAS + (primeraFilaSonDatos ? 0 : 1)) {
        throw new ErrorDeFormato(null, `La planilla admite hasta ${MAXIMO_FILAS} movimientos. Partila en archivos más chicos.`);
      }
      filas.push({ linea, celdas });
      celdas = [];
    },
  };
}

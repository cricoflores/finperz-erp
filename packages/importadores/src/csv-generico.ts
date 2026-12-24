// Formato CSV genérico inventado para probar la bandeja (los formatos reales llegan en la fase 2).
//
//   fecha;concepto;importe
//   02/03/2026;Venta salón;15000,50
//   03/03/2026;Compra de insumos;-3200
//   fin;2;11800,50
//
// Separador ";", fecha DD/MM/AAAA, importe en pesos con coma decimal (hasta dos decimales, sin
// separador de miles): positivo entra a la cuenta de origen, negativo sale. La última línea es de
// control, con la cantidad de movimientos y su suma: si falta o no coincide, el archivo está cortado.

import type { TipoArchivoFudo } from './fudo/tipos';

export class ErrorDeFormato extends Error {
  constructor(
    readonly linea: number | null,
    mensaje: string,
    readonly formatoSugerido?: TipoArchivoFudo,
  ) {
    super(linea === null ? mensaje : `Línea ${linea}: ${mensaje}`);
  }
}

export type MovimientoCsv = Readonly<{
  linea: number;
  fecha: string;
  concepto: string;
  sentido: 'entrada' | 'salida';
  importe: bigint;
}>;

const encabezado = 'fecha;concepto;importe';
const maximoMovimientos = 5000;

function centavosConSigno(texto: string, linea: number, permiteCero: boolean) {
  const partes = /^(-?)(\d{1,16})(?:,(\d{1,2}))?$/.exec(texto);
  if (!partes) throw new ErrorDeFormato(linea, 'el importe va con coma decimal, hasta dos decimales y sin puntos de miles.');
  const centavos = BigInt(partes[2]) * 100n + BigInt((partes[3] ?? '').padEnd(2, '0'));
  if (centavos === 0n && !permiteCero) throw new ErrorDeFormato(linea, 'el importe no puede ser cero.');
  return partes[1] === '-' ? -centavos : centavos;
}

function fechaIso(texto: string, linea: number) {
  const partes = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(texto);
  const [dia, mes, anio] = partes ? [partes[1], partes[2], partes[3]].map((parte) => parseInt(parte, 10)) : [0, 0, 0];
  const bisiesto = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
  const diasDelMes = [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
  if (!partes || anio < 1900 || !diasDelMes || dia < 1 || dia > diasDelMes) {
    throw new ErrorDeFormato(linea, 'la fecha va como DD/MM/AAAA y tiene que existir.');
  }
  return `${partes[3]}-${partes[2]}-${partes[1]}`;
}

export function leerCsvGenerico(contenido: string): MovimientoCsv[] {
  if (typeof contenido !== 'string') throw new ErrorDeFormato(null, 'El archivo tiene que ser texto.');
  const lineas = contenido.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lineas.at(-1) === '') lineas.pop();
  if (lineas[0]?.trim().toLowerCase() !== encabezado) {
    throw new ErrorDeFormato(1, `el encabezado tiene que ser "${encabezado}".`);
  }

  const movimientos: MovimientoCsv[] = [];
  let suma = 0n;
  for (let indice = 1; indice < lineas.length; indice += 1) {
    const linea = indice + 1;
    const campos = lineas[indice].split(';').map((campo) => campo.trim());
    if (campos[0].toLowerCase() === 'fin') {
      if (indice !== lineas.length - 1) throw new ErrorDeFormato(linea + 1, 'no puede haber líneas después de la línea de control.');
      if (campos.length !== 3 || !/^\d{1,4}$/.test(campos[1]) || parseInt(campos[1], 10) !== movimientos.length
        || centavosConSigno(campos[2], linea, true) !== suma) {
        throw new ErrorDeFormato(linea, 'la línea de control no coincide con la cantidad o la suma de los movimientos: el archivo está incompleto o alterado.');
      }
      if (movimientos.length === 0) throw new ErrorDeFormato(linea, 'el archivo no trae movimientos.');
      return movimientos;
    }
    if (movimientos.length === maximoMovimientos) throw new ErrorDeFormato(linea, `el archivo admite hasta ${maximoMovimientos} movimientos.`);
    if (campos.length !== 3) throw new ErrorDeFormato(linea, 'cada movimiento lleva fecha, concepto e importe separados por ";".');
    const [fecha, concepto, importe] = campos;
    if (concepto.length < 1 || concepto.length > 200) throw new ErrorDeFormato(linea, 'el concepto lleva entre 1 y 200 caracteres.');
    const centavos = centavosConSigno(importe, linea, false);
    suma += centavos;
    movimientos.push(Object.freeze({
      linea, fecha: fechaIso(fecha, linea), concepto,
      sentido: centavos > 0n ? 'entrada' : 'salida', importe: centavos > 0n ? centavos : -centavos,
    }));
  }
  throw new ErrorDeFormato(null, 'El archivo está incompleto: falta la línea de control "fin;cantidad;suma".');
}

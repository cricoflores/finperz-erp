import { crc32, inflateRawSync } from 'node:zlib';

import { ErrorDeFormato } from '../csv-generico';

const MAXIMO_ENTRADAS = 200;
const MAXIMO_POR_ENTRADA = 10_000_000;
const MAXIMO_TOTAL = 20_000_000;
const MAXIMA_COMPRESION = 100;

export const archivoDaniado = () => new ErrorDeFormato(null, 'El Excel está dañado o incompleto. Abrilo, guardalo de nuevo como .xlsx y volvé a subirlo.');
const demasiadoGrande = () => new ErrorDeFormato(null, 'El Excel ocupa demasiado al descomprimirse. Dejá solo la hoja con los movimientos y volvé a subirlo.');

type Entrada = Readonly<{ metodo: number; crc: number; comprimido: number; tamanio: number; inicio: number }>;

/**
 * Abre un ZIP sin descomprimir nada: primero controla los topes con lo que declara el índice.
 * `leer` descomprime de a una entrada y nunca escribe más de lo declarado, por si el índice miente.
 */
export function abrirZip(bytes: Uint8Array) {
  const zip = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const fin = zip.lastIndexOf('PK\x05\x06', undefined, 'latin1');
  if (fin < 0 || fin + 22 + zip.readUInt16LE(fin + 20) !== zip.length) throw archivoDaniado();
  const cantidad = zip.readUInt16LE(fin + 10);
  if (cantidad > MAXIMO_ENTRADAS) throw demasiadoGrande();

  const entradas = new Map<string, Entrada>();
  let total = 0;
  let i = zip.readUInt32LE(fin + 16);
  for (let n = 0; n < cantidad; n += 1) {
    if (zip.readUInt32LE(i) !== 0x02014b50) throw archivoDaniado();
    if (zip.readUInt16LE(i + 8) & 1) throw new ErrorDeFormato(null, 'El Excel tiene contraseña. Guardalo sin contraseña y volvé a subirlo.');
    const largoNombre = zip.readUInt16LE(i + 28);
    const nombre = zip.toString('utf8', i + 46, i + 46 + largoNombre);
    const entrada = {
      metodo: zip.readUInt16LE(i + 10), crc: zip.readUInt32LE(i + 16),
      comprimido: zip.readUInt32LE(i + 20), tamanio: zip.readUInt32LE(i + 24), inicio: zip.readUInt32LE(i + 42),
    };
    total += entrada.tamanio;
    if (entrada.tamanio > MAXIMO_POR_ENTRADA || total > MAXIMO_TOTAL
      || entrada.tamanio > entrada.comprimido * MAXIMA_COMPRESION) throw demasiadoGrande();
    if (entradas.has(nombre)) throw archivoDaniado();
    entradas.set(nombre, entrada);
    i += 46 + largoNombre + zip.readUInt16LE(i + 30) + zip.readUInt16LE(i + 32);
  }

  return {
    nombres: [...entradas.keys()],
    leer(nombre: string): string {
      const entrada = entradas.get(nombre);
      if (!entrada || zip.readUInt32LE(entrada.inicio) !== 0x04034b50) throw archivoDaniado();
      const inicio = entrada.inicio + 30 + zip.readUInt16LE(entrada.inicio + 26) + zip.readUInt16LE(entrada.inicio + 28);
      let datos = zip.subarray(inicio, inicio + entrada.comprimido);
      if (entrada.metodo === 8) {
        try {
          datos = inflateRawSync(datos, { maxOutputLength: entrada.tamanio || 1 });
        } catch (error) {
          throw (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? demasiadoGrande() : archivoDaniado();
        }
      } else if (entrada.metodo !== 0) throw archivoDaniado();
      if (datos.length !== entrada.tamanio || crc32(datos) !== entrada.crc) throw archivoDaniado();
      return new TextDecoder('utf-8', { fatal: true }).decode(datos);
    },
  };
}

import type { Celda } from './filas';

/** Un valor leído o el motivo por el que no se pudo leer. */
export type Lectura<T> = Readonly<{ valor: T } | { motivo: string }>;

const MAXIMO_CENTAVOS = 10n ** 18n; // entra con margen en el bigint de Postgres
const citar = (texto: string) => `«${recortar(texto, 60)}»`;

export function recortar(texto: string, largo = 300): string {
  return texto.length > largo ? `${texto.slice(0, largo)}…` : texto;
}

function existeFecha(anio: number, mes: number, dia: number): boolean {
  const bisiesto = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
  const dias = [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
  return dias !== undefined && dia >= 1 && dia <= dias;
}

export function leerFecha({ texto }: Celda): Lectura<string> {
  if (texto === '') return { motivo: 'Falta la fecha. Completala en tu planilla.' };
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.exec(texto);
  const local = /^(\d{1,2})([/-])(\d{1,2})\2(\d{4})$/.exec(texto);
  if (!iso && !local) {
    return { motivo: /^\d{1,2}([/-])\d{1,2}\1\d{2}$/.test(texto)
      ? `La fecha ${citar(texto)} tiene el año con dos cifras. Escribilo con cuatro, por ejemplo 05/11/2026.`
      : `No se entiende la fecha ${citar(texto)}. Escribila como día/mes/año, por ejemplo 05/11/2026.` };
  }
  const [anio, mes, dia] = iso ? [iso[1], iso[2], iso[3]] : [local![4], local![3].padStart(2, '0'), local![1].padStart(2, '0')];
  const [a, m, d] = [anio, mes, dia].map((parte) => parseInt(parte, 10));
  if (local && m > 12 && existeFecha(a, d, m)) {
    return { motivo: `La fecha ${citar(texto)} parece estar como mes/día/año. Escribila como día/mes/año.` };
  }
  if (!existeFecha(a, m, d)) return { motivo: `La fecha ${citar(texto)} no existe. Revisá el día en tu planilla.` };
  if (a < 1900) return { motivo: `La fecha ${citar(texto)} es anterior a 1900. Revisá el año en tu planilla.` };
  return { valor: `${anio}-${mes}-${dia}` };
}

/** Cadena decimal del Excel, también con exponente, como entero y cantidad de decimales. Sin flotantes. */
function leerDecimal(texto: string) {
  const partes = /^([+-]?)(\d{1,40})(?:\.(\d{0,40}))?(?:e([+-]?\d{1,3}))?$/i.exec(texto);
  if (!partes) return null;
  const [, signo, enteros, decimales = '', exponente = '0'] = partes;
  return { negativo: signo === '-', digitos: BigInt(enteros + decimales), decimales: decimales.length - parseInt(exponente, 10) };
}

/** Serial de Excel a AAAA-MM-DD, en UTC. Null si no corresponde a un día real. */
export function fechaDeSerial(texto: string, desde1904: boolean): string | null {
  const numero = leerDecimal(texto);
  if (!numero || numero.negativo) return null;
  const { digitos, decimales } = numero;
  const serial = decimales > 0 ? digitos / 10n ** BigInt(decimales) : digitos * 10n ** BigInt(-decimales);
  // En el calendario 1900, Excel inventó el 29/02/1900 (serial 60): desde ahí todo corre un día.
  if (serial > 2_958_465n || (!desde1904 && (serial === 0n || serial === 60n))) return null;
  const base = desde1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, serial < 60n ? 31 : 30);
  const fecha = new Date(base + parseInt(serial.toString(), 10) * 86_400_000).toISOString();
  return fecha.startsWith('+') ? null : fecha.slice(0, 10);
}

/** Centavos exactos de un número nativo de Excel, o null si tiene más de dos decimales. */
function centavosDeNumero(digitos: bigint, decimales: number): bigint | null {
  if (decimales <= 2) return digitos * 10n ** BigInt(2 - decimales);
  const divisor = 10n ** BigInt(decimales - 2);
  const resto = digitos % divisor;
  if (resto === 0n) return digitos / divisor;
  // Excel guarda 4,36 como 4.3600000000000003: 17 cifras, con ruido de hasta 11 unidades en la última.
  // Solo se descarta ese ruido, y con al menos seis decimales, para no confundirlo con milésimos escritos a propósito.
  if (digitos.toString().length !== 17 || divisor < 10_000n) return null;
  if (resto <= 11n) return digitos / divisor;
  return divisor - resto <= 11n ? digitos / divisor + 1n : null;
}

/** Centavos exactos de la cadena de un número nativo de Excel, con el descarte de ruido IEEE-754 del repo. */
export function centavosDeNumeroExcel(texto: string): bigint | null {
  const numero = leerDecimal(texto);
  if (!numero) return null;
  const centavos = centavosDeNumero(numero.digitos, numero.decimales);
  if (centavos === null) return null;
  return numero.negativo ? -centavos : centavos;
}

/** Serial de Excel con su hora, en hora argentina. No cambia `fechaDeSerial` de las planillas. */
export function fechaHoraDeSerial(texto: string, desde1904: boolean): string | null {
  const numero = leerDecimal(texto);
  if (!numero || numero.negativo) return null;
  let dia: bigint;
  let resto: bigint;
  let denominador: bigint;
  if (numero.decimales >= 0) {
    denominador = 10n ** BigInt(numero.decimales);
    dia = numero.digitos / denominador;
    resto = numero.digitos % denominador;
  } else {
    dia = numero.digitos * 10n ** BigInt(-numero.decimales);
    resto = 0n;
    denominador = 1n;
  }
  let segundos = denominador > 1n ? (resto * 86_400n + denominador / 2n) / denominador : 0n;
  if (segundos >= 86_400n) {
    dia += 1n;
    segundos -= 86_400n;
  }
  if (dia > 2_958_465n || (!desde1904 && (dia === 0n || dia === 60n))) return null;
  const base = desde1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, dia < 60n ? 31 : 30);
  const fecha = new Date(base + parseInt(dia.toString(), 10) * 86_400_000 + parseInt(segundos.toString(), 10) * 1000).toISOString();
  if (fecha.startsWith('+')) return null;
  return `${fecha.slice(0, 19)}-03:00`;
}

/** Centavos con signo. Los textos van en formato argentino estricto: punto de miles y coma decimal. */
export function leerImporte({ clase, texto }: Celda): Lectura<bigint> {
  if (texto === '') return { motivo: 'Falta el importe. Completalo en tu planilla.' };
  const demasiadosDecimales = { motivo: `El importe ${citar(texto)} tiene más de dos decimales. Redondealo en tu planilla.` };
  let negativo: boolean;
  let centavos: bigint | null;
  const numero = clase === 'numero' ? leerDecimal(texto) : null;
  if (numero) {
    negativo = numero.negativo;
    centavos = centavosDeNumero(numero.digitos, numero.decimales);
    if (centavos === null) return demasiadosDecimales;
  } else {
    const partes = /^([-−+]?) ?(?:ARS ?)?(?:\$ ?)?([-−+]?) ?([1-9]\d{0,2}(?:\.\d{3})+|\d+)(?:,(\d+))?$/i.exec(texto.replace(/\s+/g, ' '));
    if (!partes || (partes[1] && partes[2])) {
      return { motivo: texto.startsWith('=')
        ? `El importe ${citar(texto)} es una fórmula. Poné el resultado en tu planilla.`
        : `No se entiende el importe ${citar(texto)}. Usá punto para los miles y coma para los decimales, por ejemplo 12.500,50.` };
    }
    const [, antes, despues, enteros, decimales = ''] = partes;
    if (decimales.length > 2) return demasiadosDecimales;
    negativo = /[-−]/.test(antes + despues);
    centavos = BigInt(enteros.replace(/\./g, '') + decimales.padEnd(2, '0'));
  }
  if (centavos === 0n) return { motivo: 'El importe es cero. Poné un número distinto de cero.' };
  if (centavos >= MAXIMO_CENTAVOS) return { motivo: `El importe ${citar(texto)} es demasiado grande. Revisalo en tu planilla.` };
  return { valor: negativo ? -centavos : centavos };
}

/** Texto en un solo renglón, sin caracteres de control. */
export function leerTexto({ texto }: Celda, falta: string, largo: string): Lectura<string> {
  const limpio = texto.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
  if (limpio === '') return { motivo: falta };
  return limpio.length > 200 ? { motivo: largo } : { valor: limpio };
}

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

/** Centavos con signo. Los textos van en formato argentino estricto: punto de miles y coma decimal. */
export function leerImporte({ texto }: Celda): Lectura<bigint> {
  if (texto === '') return { motivo: 'Falta el importe. Completalo en tu planilla.' };
  const partes = /^([-−+]?) ?(?:ARS ?)?(?:\$ ?)?([-−+]?) ?([1-9]\d{0,2}(?:\.\d{3})+|\d+)(?:,(\d+))?$/i.exec(texto.replace(/\s+/g, ' '));
  if (!partes || (partes[1] && partes[2])) {
    return { motivo: texto.startsWith('=')
      ? `El importe ${citar(texto)} es una fórmula. Poné el resultado en tu planilla.`
      : `No se entiende el importe ${citar(texto)}. Usá punto para los miles y coma para los decimales, por ejemplo 12.500,50.` };
  }
  const [, antes, despues, enteros, decimales = ''] = partes;
  if (decimales.length > 2) return { motivo: `El importe ${citar(texto)} tiene más de dos decimales. Redondealo en tu planilla.` };
  const negativo = /[-−]/.test(antes + despues);
  const centavos = BigInt(enteros.replace(/\./g, '') + decimales.padEnd(2, '0'));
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

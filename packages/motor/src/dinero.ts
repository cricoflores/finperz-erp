export type Moneda = 'ARS' | 'USD';

const maximoPostgres = 9_223_372_036_854_775_807n;
const minimoPostgres = -maximoPostgres - 1n;
const millon = 1_000_000n;

export class Dinero {
  private constructor(readonly centavos: bigint, readonly moneda: Moneda) {
    if (typeof centavos !== 'bigint' || centavos < minimoPostgres || centavos > maximoPostgres) {
      throw new RangeError('El importe tiene que ser un entero bigint en centavos.');
    }
    if (moneda !== 'ARS' && moneda !== 'USD') throw new RangeError('La moneda tiene que ser ARS o USD.');
    Object.freeze(this);
  }

  static desdeCentavos(centavos: bigint, moneda: Moneda) {
    return new Dinero(centavos, moneda);
  }

  sumar(otro: Dinero) {
    if (otro.moneda !== this.moneda) throw new RangeError('Solo se pueden sumar importes de la misma moneda.');
    return Dinero.desdeCentavos(this.centavos + otro.centavos, this.moneda);
  }

  aPesos(valorMillonesimas: bigint) {
    if (this.moneda !== 'USD' || !tasaValida(valorMillonesimas)) {
      throw new RangeError('La conversión requiere un importe en USD y una cotización entera positiva.');
    }
    const producto = this.centavos * valorMillonesimas;
    const absoluto = producto < 0n ? -producto : producto;
    const centavos = (absoluto + millon / 2n) / millon;
    return Dinero.desdeCentavos(producto < 0n ? -centavos : centavos, 'ARS');
  }
}

export function tasaValida(valor: unknown): valor is bigint {
  return typeof valor === 'bigint' && valor > 0n && valor <= maximoPostgres;
}

// Importe escrito con coma decimal y hasta dos decimales: "1234,5" → 123450n centavos.
// Por defecto exige monto positivo; con permiteCero también admite "0,00" (p. ej. caja vaciada).
export function centavosDesdeDecimal(texto: string, opciones?: { permiteCero?: boolean }) {
  if (typeof texto === 'string' && texto.includes('.')) {
    throw new RangeError('Usá coma para los decimales, sin puntos de miles');
  }
  const partes = typeof texto === 'string' && /^(\d{1,16})(?:,(\d{1,2}))?$/.exec(texto);
  if (!partes) throw new RangeError('Ingresá el importe con hasta dos decimales.');
  const centavos = BigInt(partes[1]) * 100n + BigInt((partes[2] ?? '').padEnd(2, '0'));
  if (centavos === 0n && !opciones?.permiteCero) throw new RangeError('El importe tiene que ser mayor que cero.');
  return centavos;
}

export function tasaDesdeDecimal(texto: string) {
  if (typeof texto === 'string' && texto.includes('.')) {
    throw new RangeError('Usá coma para los decimales, sin puntos de miles');
  }
  const partes = typeof texto === 'string' && /^(\d{1,13})(?:,(\d{1,6}))?$/.exec(texto);
  if (!partes) throw new RangeError('Ingresá la cotización con hasta seis decimales.');
  const tasa = BigInt(partes[1]) * millon + BigInt((partes[2] ?? '').padEnd(6, '0'));
  if (!tasaValida(tasa)) throw new RangeError('La cotización tiene que ser positiva y entrar en bigint.');
  return tasa;
}

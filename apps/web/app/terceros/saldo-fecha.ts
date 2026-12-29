// Cómo queda la cuenta con un movimiento nuevo. Todo en centavos enteros (BigInt), nunca decimales (G6).
export type TipoMovimiento = 'cobro' | 'pago' | 'compra_sin_pagar';
export type CuentaDeTercero = {
  id: string; rol: 'cliente' | 'proveedor'; nombre: string; saldo_centavos: string;
  movimientos: readonly { fecha: string; importe_centavos: string }[];
};

/** El motor da debe − haber. Acá, positivo es deuda y negativo es saldo a favor, en los dos roles. */
const comoDeuda = (rol: CuentaDeTercero['rol'], centavos: string) => (rol === 'cliente' ? BigInt(centavos) : -BigInt(centavos));

export function proyectarCuenta({ rol, saldo_centavos: saldo }: CuentaDeTercero, tipo: TipoMovimiento, importe: bigint) {
  const actual = comoDeuda(rol, saldo);
  const debe = actual > 0n ? actual : 0n;
  if (tipo === 'compra_sin_pagar') return { actual, queda: actual + importe, excedente: 0n };
  return { actual, queda: actual - importe, excedente: importe > debe ? importe - debe : 0n };
}

/**
 * Pone el cobro o pago al final de los movimientos de su fecha y recorre el saldo desde ahí.
 * Mira el cierre de cada día, no cada movimiento. Devuelve la primera fecha en que la cuenta queda a favor, si todavía hay movimientos después: si no, ya lo dice el excedente.
 */
export function aFavorPorFecha({ rol, movimientos }: CuentaDeTercero, fecha: string, importe: bigint): { fecha: string; monto: bigint } | null {
  if (importe <= 0n || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return null;
  const corte = movimientos.filter((m) => m.fecha <= fecha).length;
  const ultima = movimientos.at(-1)?.fecha ?? '';
  let deuda = movimientos.slice(0, corte).reduce((suma, m) => suma + comoDeuda(rol, m.importe_centavos), -importe);
  const puntos = [{ fecha, importe_centavos: '0' }, ...movimientos.slice(corte)];
  for (const [i, punto] of puntos.entries()) {
    deuda += comoDeuda(rol, punto.importe_centavos);
    const cierraElDia = puntos[i + 1]?.fecha !== punto.fecha;
    if (cierraElDia && deuda < 0n) return punto.fecha < ultima ? { fecha: punto.fecha, monto: -deuda } : null;
  }
  return null;
}

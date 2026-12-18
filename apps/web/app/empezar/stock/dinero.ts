// Aritmética del stock inicial en centavos y milésimas enteras (BigInt). Nunca usa flotantes (G6).
export type UnidadStock = 'u' | 'kg' | 'g' | 'l' | 'ml';
export const UNIDADES_STOCK: UnidadStock[] = ['u', 'kg', 'g', 'l', 'ml'];

// Cantidad no negativa con coma decimal y hasta 3 decimales; sin puntos de miles ni signo.
export function parsearCantidadStock(texto: string): { cantidadMilesimas: bigint; texto: string } | null {
  const partes = /^(\d{1,12})(?:,(\d{1,3}))?$/.exec(texto.trim());
  if (!partes) return null;
  const entero = partes[1].replace(/^0+(?=\d)/, ''), decimales = partes[2] ?? '';
  return { cantidadMilesimas: BigInt(entero) * 1000n + BigInt(decimales.padEnd(3, '0')), texto: decimales ? `${entero},${decimales}` : entero };
}

export function formatearCantidadStock(milesimas: string | bigint): string {
  let valor: bigint;
  try { valor = typeof milesimas === 'bigint' ? milesimas : BigInt(milesimas); } catch { return ''; }
  if (valor < 0n) return '';
  const resto = valor % 1000n;
  return resto === 0n ? (valor / 1000n).toString() : `${valor / 1000n},${resto.toString().padStart(3, '0').replace(/0+$/, '')}`;
}

// Misma fórmula entera que guardar_stock_inicial: div(cantidad * costo + 500, 1000), empate .5 hacia arriba.
export function subtotalStockCentavos(cantidadMilesimas: bigint, costoUnitarioCentavos: bigint): bigint {
  return (cantidadMilesimas * costoUnitarioCentavos + 500n) / 1000n;
}

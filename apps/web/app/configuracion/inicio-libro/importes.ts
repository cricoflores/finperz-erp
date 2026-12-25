// Los importes fijos que llegan de la base ya están en centavos enteros (no se parsean como pesos).
export function centavosFijo(fijoCentavos?: string): bigint | null {
  try { return BigInt(fijoCentavos ?? '0'); } catch { return null; }
}

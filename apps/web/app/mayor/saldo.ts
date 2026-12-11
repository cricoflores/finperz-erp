export function presentarSaldoMayor(centavos: string | bigint, naturaleza: string) {
  const saldo = BigInt(centavos);
  const segunNaturaleza = naturaleza === 'acreedora' ? -saldo : saldo;

  return {
    centavos: segunNaturaleza < 0n ? -segunNaturaleza : segunNaturaleza,
    leyenda: segunNaturaleza < 0n
      ? (naturaleza === 'acreedora' ? 'saldo deudor' : 'saldo acreedor')
      : null,
  };
}

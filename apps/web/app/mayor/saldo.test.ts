import { expect, test } from 'vitest';
import { presentarSaldoMayor } from './saldo';

test.each([
  { naturaleza: 'deudora', saldo: '1234', centavos: 1234n, leyenda: null },
  { naturaleza: 'deudora', saldo: '-1234', centavos: 1234n, leyenda: 'saldo acreedor' },
  { naturaleza: 'deudora', saldo: '0', centavos: 0n, leyenda: null },
  { naturaleza: 'acreedora', saldo: '-1234', centavos: 1234n, leyenda: null },
  { naturaleza: 'acreedora', saldo: '1234', centavos: 1234n, leyenda: 'saldo deudor' },
  { naturaleza: 'acreedora', saldo: '0', centavos: 0n, leyenda: null },
])('presenta $saldo en una cuenta $naturaleza', ({ naturaleza, saldo, centavos, leyenda }) => {
  expect(presentarSaldoMayor(saldo, naturaleza)).toEqual({ centavos, leyenda });
});

test('Amortización acumulada muestra su saldo acreedor habitual aunque sea activo', () => {
  const cuenta = { tipo: 'activo', naturaleza: 'acreedora' };
  expect(presentarSaldoMayor('-50000', cuenta.naturaleza)).toEqual({ centavos: 50000n, leyenda: null });
});

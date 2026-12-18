import { expect, test } from 'vitest';
import { formatearCantidadStock, parsearCantidadStock, subtotalStockCentavos } from './dinero';

test('parsea cantidades con coma y hasta 3 decimales; rechaza negativas, puntos y 4 decimales', () => {
  expect(parsearCantidadStock('2,5')).toEqual({ cantidadMilesimas: 2500n, texto: '2,5' });
  expect(parsearCantidadStock(' 40 ')).toEqual({ cantidadMilesimas: 40000n, texto: '40' });
  expect(parsearCantidadStock('0,125')).toEqual({ cantidadMilesimas: 125n, texto: '0,125' });
  expect(parsearCantidadStock('0002,50')).toEqual({ cantidadMilesimas: 2500n, texto: '2,50' });
  for (const invalida of ['-1', '−1', '1,2345', '1.5', '1.234', '', '1,', ',5', '1,2,3', '1234567890123']) {
    expect(parsearCantidadStock(invalida), invalida).toBeNull();
  }
});

test('formatea milésimas guardadas a texto editable', () => {
  expect(formatearCantidadStock('2500')).toBe('2,5');
  expect(formatearCantidadStock('40000')).toBe('40');
  expect(formatearCantidadStock('125')).toBe('0,125');
  expect(formatearCantidadStock(25n)).toBe('0,025');
  expect(formatearCantidadStock('abc')).toBe('');
});

test('subtotal por renglón redondea al centavo con empate .5 hacia arriba, igual que SQL', () => {
  // 2,5 kg × $ 18.000,00 = $ 45.000,00; 40 u × $ 1.500,00 = $ 60.000,00.
  expect(subtotalStockCentavos(2500n, 1_800_000n)).toBe(4_500_000n);
  expect(subtotalStockCentavos(40000n, 150_000n)).toBe(6_000_000n);
  // 0,125 kg × $ 33,32: 125 × 3332 = 416500 → (416500 + 500) / 1000 = 417 centavos ($ 4,17).
  expect(subtotalStockCentavos(125n, 3332n)).toBe(417n);
  // Total de los 3 renglones = $ 105.004,17.
  expect(4_500_000n + 6_000_000n + 417n).toBe(10_500_417n);
});

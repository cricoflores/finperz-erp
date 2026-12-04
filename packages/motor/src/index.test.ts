import { expect, test } from 'vitest';

test('se puede cargar la entrada pública de motor', async () => {
  await expect(import('@finperz/motor')).resolves.toBeDefined();
});

test('el porcentaje de un socio pasa a centésimos enteros sin flotantes', async () => {
  const { centesimosDePorcentaje } = await import('@finperz/motor');
  expect(centesimosDePorcentaje('60')).toBe(6000n);
  expect(centesimosDePorcentaje('33,33')).toBe(3333n);
  expect(centesimosDePorcentaje('33,5')).toBe(3350n);
  expect(centesimosDePorcentaje('0,01')).toBe(1n);
  expect(centesimosDePorcentaje('100')).toBe(10000n);
});

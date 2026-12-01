import { expect, test, vi } from 'vitest';

import { consultarFuente } from '../../packages/motor/src/cotizaciones';
import { Dinero, tasaDesdeDecimal } from '../../packages/motor/src/dinero';

test('USD 1.000 a la tasa ficticia 1.234,567890 da el centavo exacto', () => {
  const dolares = Dinero.desdeCentavos(100_000n, 'USD');
  const pesos = dolares.aPesos(tasaDesdeDecimal('1234,567890'));
  expect(pesos).toMatchObject({ moneda: 'ARS', centavos: 123_456_789n });
  expect(pesos.sumar(Dinero.desdeCentavos(1n, 'ARS')).centavos).toBe(123_456_790n);
  expect(() => pesos.sumar(dolares)).toThrow('misma moneda');
});

test('redondea una vez al centavo más cercano y los empates se alejan de cero', () => {
  expect(Dinero.desdeCentavos(1n, 'USD').aPesos(1_499_999n).centavos).toBe(1n);
  expect(Dinero.desdeCentavos(1n, 'USD').aPesos(1_500_000n).centavos).toBe(2n);
  expect(Dinero.desdeCentavos(-1n, 'USD').aPesos(1_500_000n).centavos).toBe(-2n);
  expect(Dinero.desdeCentavos(-1n, 'USD').aPesos(499_999n).centavos).toBe(0n);
});

test('Dinero rechaza importes flotantes en tipos y ejecución y controla el rango de Postgres', () => {
  // @ts-expect-error Un number no puede representar centavos.
  expect(() => Dinero.desdeCentavos(1.5, 'USD')).toThrow('bigint');
  expect(() => Dinero.desdeCentavos(9_223_372_036_854_775_808n, 'ARS')).toThrow('bigint');
  expect(() => tasaDesdeDecimal('1.1234567')).toThrow('seis decimales');
  expect(() => tasaDesdeDecimal('0')).toThrow('positiva');
});

test('la fuente simulada que deja de responder ofrece carga manual al agotar el plazo', async () => {
  vi.useFakeTimers();
  try {
    let signal: AbortSignal | undefined;
    const consulta = consultarFuente({
      consultar: (_pedido, s) => {
        signal = s;
        return new Promise(() => {});
      },
    }, { fecha: '2026-03-03', tipo: 'BNA vendedor' });
    await vi.advanceTimersByTimeAsync(3000);
    await expect(consulta).resolves.toBeNull();
    expect(signal?.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
  }
});

import { ESLint } from 'eslint';
import { expect, test, vi } from 'vitest';

import { consultarFuente } from '../../packages/motor/src/cotizaciones';
import { centavosDesdeDecimal, Dinero, tasaDesdeDecimal } from '../../packages/motor/src/dinero';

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
  expect(() => tasaDesdeDecimal('1,1234567')).toThrow('seis decimales');
  expect(() => tasaDesdeDecimal('0')).toThrow('positiva');
});

test('la cotización manual usa coma decimal y rechaza el punto', () => {
  for (const valor of ['1.450', '1.450,50']) {
    expect(() => tasaDesdeDecimal(valor)).toThrow('Usá coma para los decimales, sin puntos de miles');
  }
  expect(tasaDesdeDecimal('1450,5')).toBe(1_450_500_000n);
});

test('los importes de un asiento pasan de texto con coma a centavos enteros sin flotantes', () => {
  expect(centavosDesdeDecimal('1734932,36')).toBe(173_493_236n);
  expect(centavosDesdeDecimal('820000,5')).toBe(82_000_050n);
  expect(centavosDesdeDecimal('0,01')).toBe(1n);
  expect(centavosDesdeDecimal('9999999999999999,99')).toBe(999_999_999_999_999_999n);
  expect(() => centavosDesdeDecimal('1.500,00')).toThrow('Usá coma para los decimales, sin puntos de miles');
  for (const valor of ['15,005', '-15', '1e3', '', '99999999999999999']) {
    expect(() => centavosDesdeDecimal(valor), valor).toThrow('hasta dos decimales');
  }
  expect(() => centavosDesdeDecimal('0,00')).toThrow('mayor que cero');
  expect(centavosDesdeDecimal('0,00', { permiteCero: true })).toBe(0n);
  expect(centavosDesdeDecimal('0', { permiteCero: true })).toBe(0n);
  // @ts-expect-error Un number no representa centavos.
  expect(() => centavosDesdeDecimal(15.5)).toThrow('hasta dos decimales');
});

const conversionesFlotantes = `
export const convertir = (texto: string) => [
  parseFloat(texto), Number.parseFloat(texto), Number(texto), +texto, Math.round(1.5),
  globalThis.parseFloat(texto), globalThis.Number(texto), globalThis.Math.abs(1.5),
];
`;

async function comprobarLintDeImportes(eslint: ESLint) {
  for (const paquete of ['motor', 'importadores', 'db']) {
    const filePath = `packages/${paquete}/src/ejemplo/nuevo.ts`;
    const [archivo] = await eslint.lintText(conversionesFlotantes, { filePath });
    expect(archivo.messages.map(({ ruleId, severity }) => [ruleId, severity]), filePath).toEqual([
      ['no-restricted-globals', 2], ['no-restricted-globals', 2],
      ['no-restricted-globals', 2], ['no-restricted-syntax', 2], ['no-restricted-globals', 2],
      ['no-restricted-properties', 2], ['no-restricted-properties', 2], ['no-restricted-properties', 2],
    ]);
    const [prueba] = await eslint.lintText(conversionesFlotantes, { filePath: filePath.replace('.ts', '.test.ts') });
    expect(prueba.messages).toEqual([]);
  }
}

test('ESLint rechaza conversiones flotantes en archivos nuevos, salvo en *.test.ts', async () => {
  await comprobarLintDeImportes(new ESLint());
});

test('control negativo de ESLint: sin las reglas, el mismo chequeo de importes falla', async () => {
  const sinProteccion = new ESLint({ overrideConfig: { rules: {
    'no-restricted-globals': 'off',
    'no-restricted-properties': 'off',
    'no-restricted-syntax': 'off',
  } } });
  await expect(comprobarLintDeImportes(sinProteccion)).rejects.toThrow('packages/motor/src/ejemplo/nuevo.ts');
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

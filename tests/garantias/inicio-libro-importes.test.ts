// #389: fijo_centavos de las filas fijas viene en centavos enteros, no en pesos para parsear.
import { expect, test } from 'vitest';
import { centavosFijo } from '../../apps/web/app/configuracion/inicio-libro/importes';

test('fijo_centavos se lee como centavos enteros y no como pesos', () => {
  expect(centavosFijo('100')).toBe(100n);
  expect(centavosFijo('123456')).toBe(123456n);
  expect(centavosFijo(undefined)).toBe(0n);
  expect(centavosFijo('no-es-numero')).toBeNull();
});

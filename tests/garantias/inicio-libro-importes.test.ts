// #389: fijo_centavos de las filas fijas viene en centavos enteros, no en pesos para parsear.
import { expect, test } from 'vitest';
import { codigoPorRol } from '../../apps/web/app/configuracion/inicio-libro/cuentas-plan';
import { centavosFijo } from '../../apps/web/app/configuracion/inicio-libro/importes';

test('fijo_centavos se lee como centavos enteros y no como pesos', () => {
  expect(centavosFijo('100')).toBe(100n);
  expect(centavosFijo('123456')).toBe(123456n);
  expect(centavosFijo(undefined)).toBe(0n);
  expect(centavosFijo('no-es-numero')).toBeNull();
});

test('capital y resultados se identifican por rol aunque el plan use otros códigos', () => {
  const plan = [
    { codigo: '3.9.99', rol: 'resultados_acumulados' },
    { codigo: '3.1.99', rol: 'capital' },
    { codigo: '1.1.01.01', rol: 'caja' },
  ];
  expect(codigoPorRol(plan, 'capital')).toBe('3.1.99');
  expect(codigoPorRol(plan, 'resultados_acumulados')).toBe('3.9.99');
  expect(codigoPorRol(plan, 'resultados_acumulados')).not.toBe('3.2.01');
  expect(codigoPorRol(plan, 'inexistente')).toBeNull();
});

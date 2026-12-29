import { expect, test } from 'vitest';
import { textoFaltaRevisarPropina } from './fudo-textos';

test('falta revisar la propina: muestra el importe disponible y no un número inventado', () => {
  expect(textoFaltaRevisarPropina('15000')).toBe('Falta revisar la propina: $ 150,00');
  expect(textoFaltaRevisarPropina(null)).toBe('Falta revisar la propina');
  expect(textoFaltaRevisarPropina('0')).toBe('Falta revisar la propina');
});

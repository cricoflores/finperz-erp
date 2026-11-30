import { expect, test } from 'vitest';

import cafe from './cafe-ejemplo.json';

test('el archivo de ejemplo contiene el nombre inventado', () => {
  expect(cafe).toEqual({ nombre: 'Café Ejemplo' });
});

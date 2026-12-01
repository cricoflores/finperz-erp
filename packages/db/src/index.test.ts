import { expect, test } from 'vitest';

import cafe from '../../../fixtures/cafe-ejemplo.json';
import { conPostgres } from '../test/postgres';

test('se puede cargar la entrada pública de db', async () => {
  await expect(import('@finperz/db')).resolves.toBeDefined();
});

test('el cliente ejecuta consultas parametrizadas contra Postgres', async () => {
  await conPostgres(async (cliente) => {
    const resultado = await cliente.query('select $1::text as nombre', [cafe.nombre]);

    expect(resultado.rows).toEqual([cafe]);
  });
});

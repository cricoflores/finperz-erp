import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

import cafe from '../../fixtures/cafe-ejemplo.json';
import { conPostgres } from '../../packages/db/test/postgres';

test('el SQL de ejemplo devuelve el nombre inventado en Postgres', async () => {
  const sql = readFileSync(new URL('./ejemplo.sql', import.meta.url), 'utf8');

  await conPostgres(async (cliente) => {
    const filas = await cliente.unsafe(sql);
    expect([...filas]).toEqual([cafe]);
  });
});

import { expect, test } from 'vitest';

import { GET } from './route';

test('el adaptador web responde con un estado técnico en JSON', async () => {
  const respuesta = GET();

  expect(respuesta.status).toBe(200);
  expect(respuesta.headers.get('content-type')).toContain('application/json');
  await expect(respuesta.json()).resolves.toEqual({ estado: 'ok' });
});

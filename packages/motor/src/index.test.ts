import { expect, test } from 'vitest';

test('se puede cargar la entrada pública de motor', async () => {
  await expect(import('@finperz/motor')).resolves.toBeDefined();
});

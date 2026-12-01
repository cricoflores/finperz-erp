import { expect, test } from 'vitest';

test('se puede cargar la entrada pública de importadores', async () => {
  await expect(import('@finperz/importadores')).resolves.toBeDefined();
});

import { expect, test } from 'vitest';

test('se puede cargar la entrada pública de ui', async () => {
  await expect(import('@finperz/ui')).resolves.toBeDefined();
});

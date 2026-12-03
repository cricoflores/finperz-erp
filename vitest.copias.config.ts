import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/garantias/copias.test.ts'], fileParallelism: false },
});

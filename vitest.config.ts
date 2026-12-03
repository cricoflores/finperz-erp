import { configDefaults, defineConfig } from 'vitest/config';

// Las pruebas de garantías habilitan por turno el rol finperz_motor de la base de prueba.
// Por eso los archivos corren de a uno.
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, 'tests/garantias/copias.test.ts'],
    fileParallelism: false,
  },
});

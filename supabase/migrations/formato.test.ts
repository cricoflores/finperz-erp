import { readdirSync } from 'node:fs';
import { expect, test } from 'vitest';

test('las migraciones SQL usan versiones únicas de la CLI de Supabase', () => {
  const archivos = readdirSync(new URL('.', import.meta.url)).filter((archivo) => archivo.endsWith('.sql'));
  const versiones = archivos.map((archivo) => {
    expect(archivo).toMatch(/^\d{14}_.+\.sql$/);
    return archivo.slice(0, 14);
  });

  expect(new Set(versiones).size).toBe(versiones.length);
});

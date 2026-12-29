import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

function archivos(dir: string): string[] {
  return readdirSync(dir).flatMap((entrada) => {
    const ruta = join(dir, entrada);
    if (statSync(ruta).isDirectory()) return entrada === '.next' || entrada === 'node_modules' ? [] : archivos(ruta);
    return /\.(tsx?|css)$/.test(entrada) && !/\.test\./.test(entrada) ? [ruta] : [];
  });
}

test('#506 · las pantallas no muestran PLACEHOLDER, R1 ni R2', () => {
  const base = join(process.cwd(), 'apps/web/app');
  const hallazgos: string[] = [];
  for (const ruta of archivos(base)) {
    const contenido = readFileSync(ruta, 'utf8');
    const visible = contenido.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
    for (const [i, linea] of visible.split('\n').entries()) {
      if (/PLACEHOLDER|\bR1\b|\bR2\b|FOTO B&N|Desde R|llega en R/.test(linea)) hallazgos.push(`${ruta.slice(base.length + 1)}:${i + 1}`);
    }
  }
  expect(hallazgos).toEqual([]);
});

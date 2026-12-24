// #327 · La versión visible en la app y el panel «Qué cambió» salen de una sola fuente en el código.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { ULTIMAS_VERSIONES, VERSION_ACTUAL } from '../../apps/web/app/version';

const versiones = readFileSync(new URL('../../docs/versiones.md', import.meta.url), 'utf8');
const publicadas = [...versiones.matchAll(/^## (\d+\.\d+\.\d+) — (\d{2}\/\d{2}\/\d{4})$/gm)].map(([, version, fecha]) => ({
  version,
  fecha,
}));

describe('versión visible en la app', () => {
  test('la versión vigente del código coincide con la primera de docs/versiones.md', () => {
    expect(publicadas[0], 'docs/versiones.md tiene una primera versión publicada.').toBeDefined();
    expect(VERSION_ACTUAL, 'La versión vigente tiene que coincidir con la primera de docs/versiones.md.').toBe(publicadas[0].version);
  });

  test('el panel «Qué cambió» trae las últimas cuatro versiones, en palabras simples, sin fichas, PR ni tiempos prometidos', () => {
    expect(ULTIMAS_VERSIONES).toHaveLength(4);
    expect(ULTIMAS_VERSIONES.map((item) => item.version)).toEqual(publicadas.slice(0, 4).map((item) => item.version));
    expect(ULTIMAS_VERSIONES.map((item) => item.fecha)).toEqual(publicadas.slice(0, 4).map((item) => item.fecha));
    expect(ULTIMAS_VERSIONES[0].version).toBe(VERSION_ACTUAL);
    for (const item of ULTIMAS_VERSIONES) {
      expect(item.cambios.length, `La versión ${item.version} tiene cambios.`).toBeGreaterThan(0);
      for (const cambio of item.cambios) {
        expect(cambio).not.toMatch(/#\s*\d+|PR\s*#?\d+|ficha\s*#?\d+/i);
        expect(cambio).not.toMatch(/\b\d+\s*(?:segundos?|minutos?)\b/i);
      }
    }
  });
});

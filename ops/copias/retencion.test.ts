import { expect, test } from 'vitest';

import { clavesVencidas, fechaArgentina } from './retencion.ts';
import { secretosFaltantes, secretosPorTarea } from './secretos.ts';

test('se quedan las 30 diarias y las 12 mensuales más recientes', () => {
  const dia = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);
  const diarias = Array.from({ length: 40 }, (_, n) => [`diarias/${dia(n)}/finperz.dump.age`, `diarias/${dia(n)}/manifiesto.json.age`]).flat();
  const mensuales = Array.from({ length: 15 }, (_, n) => `mensuales/${2025 + Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}/finperz.dump.age`);
  const vencidas = clavesVencidas([...diarias, ...mensuales, 'otra-cosa.txt']);
  expect(vencidas.filter((clave) => clave.startsWith('diarias/'))).toEqual(diarias.slice(0, 20));
  expect(vencidas.filter((clave) => clave.startsWith('mensuales/'))).toEqual(mensuales.slice(0, 3));
  expect(vencidas).not.toContain('otra-cosa.txt');
  expect(clavesVencidas(diarias.slice(0, 10))).toEqual([]);
});

test('la fecha de la copia es el día en Argentina', () => {
  expect(fechaArgentina(new Date('2026-12-02T02:30:00Z'))).toBe('2026-12-01');
  expect(fechaArgentina(new Date('2026-12-02T03:00:00Z'))).toBe('2026-12-02');
});

test('cada tarea dice qué secretos le faltan', () => {
  expect(secretosFaltantes('copia', {})).toEqual([...secretosPorTarea.copia]);
  expect(secretosFaltantes('restauracion', { FINPERZ_COPIAS_DATABASE_URL: ' ' }, true))
    .toEqual(['FINPERZ_COPIAS_DATABASE_URL', 'FINPERZ_COPIAS_AGE_IDENTITY']);
});

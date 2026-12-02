import { expect, test } from 'vitest';

import { clavesVencidas, fechaArgentina } from './retencion.ts';
import { configuracionS3, secretosFaltantes, secretosPorTarea } from './secretos.ts';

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
  expect(secretosFaltantes('restauracion', { FINPERZ_RESTAURACION_DATABASE_URL: ' ' }, true))
    .toEqual(['FINPERZ_RESTAURACION_DATABASE_URL', 'FINPERZ_RESTAURACION_AGE_IDENTITY']);
});

test('la restauración usa solo la llave de lectura: no lee las variables de la llave de escritura', () => {
  const escritura = {
    FINPERZ_COPIAS_S3_ENDPOINT: 'https://cuenta-inventada.r2.example', FINPERZ_COPIAS_S3_REGION: 'auto',
    FINPERZ_COPIAS_S3_BUCKET: 'copias-inventadas', FINPERZ_COPIAS_S3_ACCESS_KEY_ID: 'ESCRITURA',
    FINPERZ_COPIAS_S3_SECRET_ACCESS_KEY: 'secreto-de-escritura',
  };
  expect(() => configuracionS3('restauracion', escritura)).toThrow('FINPERZ_RESTAURACION_S3_ENDPOINT');
  expect(secretosFaltantes('restauracion', { ...escritura, FINPERZ_COPIAS_DATABASE_URL: 'x', FINPERZ_COPIAS_AGE_RECIPIENT: 'x' }))
    .toEqual([...secretosPorTarea.restauracion]);
  const lectura = Object.fromEntries(Object.entries(escritura).map(([nombre, valor]) => [
    nombre.replace('FINPERZ_COPIAS_', 'FINPERZ_RESTAURACION_'), valor.replace('ESCRITURA', 'LECTURA').replace('de-escritura', 'de-lectura'),
  ]));
  expect(configuracionS3('restauracion', { ...escritura, ...lectura })).toMatchObject({
    credenciales: { accesoId: 'LECTURA', secreto: 'secreto-de-lectura' },
  });
  expect(configuracionS3('copia', { ...escritura, ...lectura }).credenciales.accesoId).toBe('ESCRITURA');
  expect(secretosPorTarea.restauracion.some((nombre) => nombre.startsWith('FINPERZ_COPIAS_'))).toBe(false);
  expect(secretosPorTarea.copia.some((nombre) => nombre.includes('AGE_IDENTITY'))).toBe(false);
});

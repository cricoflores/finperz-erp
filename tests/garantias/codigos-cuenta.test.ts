// R1-A3 (#99): ninguna función vigente de la base ni archivo de packages/apps fija un código de cuenta.
// Todas las búsquedas pasan por roles (cuenta_por_rol) o por finperz_privado.plan_base.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { enTransaccionDePrueba } from './entorno';

const raiz = fileURLToPath(new URL('../../', import.meta.url));
// Un código del plan va entre comillas simples: '1.1', '1.1.01.01', y en patrones '1.1.01.' o '1.1.01.%'.
// Entre comillas dobles o acentos graves se exigen tres niveles ("1.1.01"), para no confundir números como "1.6".
const codigoCitado = /'([1-9]\.[1-9](?:\.[0-9]{2,3})*)(?:\.?%|\.)?'|(["`])([1-9]\.[1-9](?:\.[0-9]{2,3})+)(?:\.?%|\.)?\2/g;
const carpetasExcluidas = new Set(['node_modules', '.next', 'dist', 'coverage', 'test', 'tests', '__tests__']);
const esPrueba = /\.(test|spec)\.tsx?$/;

function archivosFuente(carpeta: string): string[] {
  return readdirSync(carpeta, { withFileTypes: true }).flatMap((entrada) => {
    const ruta = join(carpeta, entrada.name);
    if (entrada.isDirectory()) return carpetasExcluidas.has(entrada.name) ? [] : archivosFuente(ruta);
    return /\.tsx?$/.test(entrada.name) && !esPrueba.test(entrada.name) ? [ruta] : [];
  });
}

function codigosEn(texto: string) {
  return [...texto.matchAll(codigoCitado)].map(([, simple, , otra]) => simple ?? otra);
}

async function codigosFijosEnFuentes(tx: TransaccionPrueba) {
  const fuentes = await tx<{ nombre: string; texto: string }[]>`
    select p.oid::regprocedure::text as nombre, p.prosrc as texto
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'finperz_privado')
    union all
    select schemaname || '.' || viewname, definition from pg_views where schemaname in ('public', 'finperz_privado')`;
  const archivos = ['apps', 'packages'].flatMap((grupo) => archivosFuente(join(raiz, grupo)))
    .map((ruta) => ({ nombre: relative(raiz, ruta), texto: readFileSync(ruta, 'utf8') }));
  return [...fuentes, ...archivos].flatMap(({ nombre, texto }) =>
    codigosEn(texto).map((codigo) => `${nombre}: ${codigo}`));
}

test('el patrón reconoce códigos sueltos y en prefijos, y deja afuera números que no son cuentas', () => {
  expect(codigosEn(`codigo = '1.1.01.01' or codigo = '1.1.03.01.050' or codigo like '1.1.01.06.%' or starts_with(c, '1.1.01.03.') or version = '1.0.0'`))
    .toEqual(['1.1.01.01', '1.1.03.01.050', '1.1.01.06', '1.1.01.03']);
  expect(codigosEn('const a = "1.1.01.06.50"; const b = `2.1.01.01.999`; <path strokeWidth="1.6" /> // "6.5"'))
    .toEqual(['1.1.01.06.50', '2.1.01.01.999']);
});

test('ninguna función vigente de la base ni archivo de packages/apps usa un código fijo; si una función fija uno, falla', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    expect(await codigosFijosEnFuentes(tx), 'códigos fijos en funciones o código fuente').toEqual([]);
  };
  await conPostgres((bd) => bd.begin(comprobar));
  // Control negativo: una función que fija un código (de 2 o 3 dígitos en segmentos) pone la prueba en rojo.
  await enTransaccionDePrueba(async (tx) => {
    await tx.unsafe(`create function finperz_privado.cuenta_fija_de_prueba() returns text language sql
      set search_path = '' as $$ select '1.1.03.01.050'::text $$`);
    expect(await codigosFijosEnFuentes(tx)).toEqual(['finperz_privado.cuenta_fija_de_prueba(): 1.1.03.01.050']);
    await expect(comprobar(tx)).rejects.toMatchObject({ name: 'AssertionError' });
  });
});

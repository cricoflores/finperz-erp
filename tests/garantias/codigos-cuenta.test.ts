// R1-A2 (#95): todo código de cuenta escrito en las funciones vigentes de la base y en packages/apps existe en el plan base.
// Así una cuenta propia (que cambia de libro en libro) nunca queda fija en el código.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { enTransaccionDePrueba } from './entorno';

const raiz = fileURLToPath(new URL('../../', import.meta.url));
// Un código del plan va entre comillas simples: '1.1', '1.2.02', y en patrones '1.2.05.' o '1.2.02.%'.
// Entre comillas dobles o acentos graves se exigen tres niveles ("1.2.02"), para no confundir números como "1.6".
const codigoCitado = /'([1-9]\.[1-9](?:\.[0-9]{2})*)(?:\.?%|\.)?'|(["`])([1-9]\.[1-9](?:\.[0-9]{2})+)(?:\.?%|\.)?\2/g;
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

async function codigosFueraDelPlan(tx: TransaccionPrueba) {
  const plan = new Set((await tx<{ codigo: string }[]>`select codigo from finperz_privado.plan_base`).map(({ codigo }) => codigo));
  const fuentes = await tx<{ nombre: string; texto: string }[]>`
    select p.oid::regprocedure::text as nombre, p.prosrc as texto
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'finperz_privado')
    union all
    select schemaname || '.' || viewname, definition from pg_views where schemaname in ('public', 'finperz_privado')`;
  const archivos = ['apps', 'packages'].flatMap((grupo) => archivosFuente(join(raiz, grupo)))
    .map((ruta) => ({ nombre: relative(raiz, ruta), texto: readFileSync(ruta, 'utf8') }));
  return [...fuentes, ...archivos].flatMap(({ nombre, texto }) =>
    codigosEn(texto).filter((codigo) => !plan.has(codigo)).map((codigo) => `${nombre}: ${codigo}`));
}

test('el patrón reconoce códigos sueltos y en prefijos, y deja afuera números que no son cuentas', () => {
  expect(codigosEn(`codigo = '1.2.02' or codigo like '1.2.05.%' or starts_with(c, '1.1.03.') or version = '1.0.0'`))
    .toEqual(['1.2.02', '1.2.05', '1.1.03']);
  expect(codigosEn('const a = "1.2.02.01"; const b = `1.1.03.`; <path strokeWidth="1.6" /> // "6.5"'))
    .toEqual(['1.2.02.01', '1.1.03']);
});

test('los códigos de cuenta de las funciones y de packages/apps existen en el plan base; con 1.2.02.01 fijo en una función, falla', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    expect(await codigosFueraDelPlan(tx), 'códigos fuera del plan base').toEqual([]);
  };
  await conPostgres((bd) => bd.begin(comprobar));
  // Control negativo: una función que fija una subcuenta propia pone la prueba en rojo.
  await enTransaccionDePrueba(async (tx) => {
    await tx.unsafe(`create function finperz_privado.cuenta_fija_de_prueba() returns text language sql
      set search_path = '' as $$ select '1.2.02.01'::text $$`);
    expect(await codigosFueraDelPlan(tx)).toEqual(['finperz_privado.cuenta_fija_de_prueba(): 1.2.02.01']);
    await expect(comprobar(tx)).rejects.toMatchObject({ name: 'AssertionError' });
  });
});

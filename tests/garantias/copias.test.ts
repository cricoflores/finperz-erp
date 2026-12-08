// F1-08: copias de seguridad probadas (D-004). Todo en localhost: la base de prueba hace de "base real",
// cada restauración va a una base nueva y desechable del mismo servidor y el destino es una carpeta local.
// Requiere pg_dump/pg_restore/psql 17 (FINPERZ_PG_BIN) y age en el PATH.
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { archivoCopia, archivoManifiesto, crearCopia, huellaDe, type Manifiesto } from '../../ops/copias/copia';
import { DestinoArchivos } from '../../ops/copias/destino';
import { restaurarYVerificar, chequeos, type Chequeo } from '../../ops/copias/restauracion';
import { saldosDeBaseReal, saldosPorCuenta } from '../../ops/copias/datos';
import { fechaArgentina } from '../../ops/copias/retencion';
import { rutaPostgres } from '../../ops/copias/herramientas';
import { conPostgres, urlPostgresDePrueba } from '../../packages/db/test/postgres';
import { POST as crearSubcuenta } from '../../apps/web/app/api/v1/cuentas/[id]/subcuentas/route';
import { POST as registrar } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as plan, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as guardarCotizacion } from '../../apps/web/app/api/v1/sujetos/[id]/cotizaciones/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conEstado, contexto, entrar, liberarMotor, prepararMotor, solicitud } from './entorno';

const baseReal = urlPostgresDePrueba().href;
// La restauración compara contra la base real con el rol de solo lectura de saldos (contraseña temporal de la prueba).
let baseRealLectura: string;
let lecturaPreparada = false;
const ayer = new Date(Date.now() - 24 * 60 * 60 * 1000);
const fechaAyer = fechaArgentina(ayer);
let carpeta: string;
let identidad: string;
let destinatario: string;
let copiaDeAyer: string;
let libroId: string;
let cajaId: string;
const basesCreadas: string[] = [];

async function baseVacia() {
  const nombre = `finperz_restauracion_${randomBytes(6).toString('hex')}`;
  await conPostgres((bd) => bd.unsafe(`create database ${nombre}`));
  basesCreadas.push(nombre);
  const url = urlPostgresDePrueba();
  url.pathname = `/${nombre}`;
  return url.href;
}

async function copiaDeTrabajo() {
  const destino = await mkdtemp(join(carpeta, 'destino-'));
  await cp(copiaDeAyer, destino, { recursive: true });
  return destino;
}

function age(...argumentos: string[]) {
  execFileSync('age', argumentos, { stdio: ['ignore', 'ignore', 'pipe'] });
}

// Reemplaza la copia por otra válidamente cifrada y reescribe el manifiesto para que la huella coincida.
async function reemplazarCopia(destino: string, cambiar: (contenido: Buffer) => Buffer, sinCifrar = false) {
  const base = join(destino, 'diarias', fechaAyer);
  const plano = join(carpeta, `plano-${randomUUID()}`);
  age('--decrypt', '--identity', identidad, '--output', plano, join(base, archivoCopia));
  await writeFile(plano, cambiar(await readFile(plano)));
  if (sinCifrar) await writeFile(join(base, archivoCopia), cambiar(await readFile(join(base, archivoCopia))));
  else age('--encrypt', '--recipient', destinatario, '--output', join(base, archivoCopia), plano);
  const manifiesto = join(carpeta, `manifiesto-${randomUUID()}.json`);
  age('--decrypt', '--identity', identidad, '--output', manifiesto, join(base, archivoManifiesto));
  const datos: Manifiesto = JSON.parse(await readFile(manifiesto, 'utf8'));
  await writeFile(manifiesto, JSON.stringify({ ...datos, huella: await huellaDe(join(base, archivoCopia)) }));
  age('--encrypt', '--recipient', destinatario, '--output', join(base, archivoManifiesto), manifiesto);
}

async function restaurar(destino: string, opciones: {
  chequeos?: readonly Chequeo[]; antesDeComparar?: (sql: Sql) => Promise<void>;
} = {}) {
  const vacia = await baseVacia();
  const resultado = await restaurarYVerificar({
    destino: new DestinoArchivos(destino), identidad: await readFile(identidad, 'utf8'), baseVacia: vacia, baseReal: baseRealLectura, ...opciones,
  });
  return { ...resultado, vacia };
}

beforeAll(async () => {
  const faltantes: string[] = [];
  for (const programa of ['pg_dump', 'pg_restore', 'psql'] as const) {
    const version = spawnSync(rutaPostgres(programa), ['--version'], { encoding: 'utf8' });
    const mayor = /\(PostgreSQL\) (\d+)\./.exec(version.stdout ?? '')?.[1];
    if (version.status !== 0 || !mayor || parseInt(mayor, 10) < 17) faltantes.push(`${programa} 17 o posterior`);
  }
  for (const programa of ['age', 'age-keygen']) {
    if (spawnSync(programa, ['--version']).status !== 0) faltantes.push(programa);
  }
  if (faltantes.length) {
    throw new Error(`Faltan herramientas para probar copias. Instalá ${faltantes.join(', ')}. `
      + 'Agregá age y age-keygen al PATH. Si el cliente de PostgreSQL está en otra carpeta, indicá FINPERZ_PG_BIN. '
      + 'Seguí «Pruebas de copias» en el README.');
  }

  const contraseña = randomBytes(24).toString('hex');
  await conPostgres(async (bd) => {
    const [rol] = await bd<{ rolcanlogin: boolean }[]>`select rolcanlogin from pg_roles where rolname = 'finperz_lectura_saldos'`;
    if (!rol || rol.rolcanlogin) throw new Error('Usá una instancia de prueba sin login para finperz_lectura_saldos.');
    await bd.unsafe(`alter role finperz_lectura_saldos login password '${contraseña}'`);
    lecturaPreparada = true;
  });
  const url = urlPostgresDePrueba();
  url.username = 'finperz_lectura_saldos';
  url.password = contraseña;
  baseRealLectura = url.href;

  carpeta = await mkdtemp(join(tmpdir(), 'finperz-copias-'));
  // Llave efímera solo para esta prueba: se borra al terminar. La llave real la genera y guarda Cristian.
  identidad = join(carpeta, 'identidad-de-prueba.txt');
  execFileSync('age-keygen', ['-o', identidad], { stdio: 'ignore' });
  destinatario = execFileSync('age-keygen', ['-y', identidad], { encoding: 'utf8' }).trim();

  // Café Ejemplo con un balance de apertura inventado, con un renglón en USD.
  await prepararMotor();
  const dueno = await entrar(`dueno-${randomUUID()}@example.com`, true);
  const { id: sujetoId } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'A de prueba', desde: '2026-01-01',
  })), 201);
  const detalle = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujetoId}`), contexto(sujetoId)), 200);
  libroId = detalle.libros.find(({ nombre }: { nombre: string }) => nombre === 'Negocio').id;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libroId}/cuentas`, 'POST'), contexto(libroId)), 201);
  const cuentas = new Map<string, string>((await conEstado(plan(solicitud(dueno.token, `/libros/${libroId}/cuentas`), contexto(libroId)), 200))
    .map(({ codigo, id }: { codigo: string; id: string }) => [codigo, id]));
  cajaId = cuentas.get('1.1.01.01')!;
  const { id: prestamoUsd } = await conEstado(crearSubcuenta(solicitud(dueno.token, `/cuentas/${cuentas.get('2.1.05')}/subcuentas`, 'POST', {
    nombre: 'Préstamo en USD inventado', moneda: 'USD',
  }), contexto(cuentas.get('2.1.05')!)), 201);
  const { id: cotizacion } = await conEstado(guardarCotizacion(solicitud(dueno.token, `/sujetos/${sujetoId}/cotizaciones`, 'POST', {
    origen: 'manual', fecha: '2026-01-01', valor: '1234,56789',
  }), contexto(sujetoId)), 200);
  await conEstado(registrar(solicitud(dueno.token, `/libros/${libroId}/asientos`, 'POST', {
    fecha: '2026-01-01', tipo: 'apertura', motivo: 'Balance de apertura (saldos inventados)',
    renglones: [
      { cuenta_id: cajaId, debe: '150000' }, { cuenta_id: cuentas.get('1.1.06.01'), debe: '2000000' },
      { cuenta_id: prestamoUsd, haber: '1000', cotizacion_id: cotizacion },
      { cuenta_id: cuentas.get('3.1.01'), haber: '915432,11' },
    ],
  }), contexto(libroId)), 201);
  await liberarMotor();

  copiaDeAyer = await mkdtemp(join(carpeta, 'ayer-'));
  await crearCopia({ baseUrl: baseReal, destino: new DestinoArchivos(copiaDeAyer), destinatario, ahora: ayer });
}, 90_000);

afterAll(async () => {
  if (lecturaPreparada || basesCreadas.length) {
    await conPostgres(async (bd) => {
      if (lecturaPreparada) await bd`alter role finperz_lectura_saldos nologin password null`;
      for (const nombre of basesCreadas) await bd.unsafe(`drop database if exists ${nombre} with (force)`);
    });
  }
  if (carpeta) await rm(carpeta, { recursive: true, force: true });
}, 120_000);

test('Cristian restaura la copia de ayer en una base vacía y los saldos de Café Ejemplo dan igual', async () => {
  const destino = new DestinoArchivos(copiaDeAyer);
  expect(await destino.listar('')).toEqual([
    `diarias/${fechaAyer}/${archivoCopia}`, `diarias/${fechaAyer}/${archivoManifiesto}`,
    `mensuales/${fechaAyer.slice(0, 7)}/${archivoCopia}`, `mensuales/${fechaAyer.slice(0, 7)}/${archivoManifiesto}`,
  ]);
  const cifrada = await readFile(join(copiaDeAyer, 'diarias', fechaAyer, archivoCopia));
  expect(cifrada.subarray(0, 21).toString()).toBe('age-encryption.org/v1');
  expect(cifrada.includes('Café Ejemplo')).toBe(false);
  expect(cifrada.includes('Balance de apertura')).toBe(false);

  const resultado = await restaurar(copiaDeAyer);
  expect(resultado).toMatchObject({ fecha: fechaAyer, ok: true, avisos: [] });

  const saldoDeCaja = async (url: string) => {
    const sql = postgres(url, { max: 1, onnotice: () => undefined });
    try {
      return await sql`select sum(r.debe)::text as debe, sum(r.haber)::text as haber, count(*)::int as renglones
        from public.renglones r join public.asientos a on a.id = r.asiento_id where r.cuenta_id = ${cajaId}`;
    } finally {
      await sql.end();
    }
  };
  const real = await saldoDeCaja(baseReal);
  expect([...real]).toEqual([{ debe: '15000000', haber: '0', renglones: 1 }]);
  expect([...await saldoDeCaja(resultado.vacia)]).toEqual([...real]);
}, 60_000);

test('una copia nueva respeta la retención: 30 diarias y 12 mensuales', async () => {
  const destino = await mkdtemp(join(carpeta, 'retencion-'));
  const dia = (n: number) => new Date(Date.UTC(2025, 0, 1 + n)).toISOString().slice(0, 10);
  for (let n = 0; n < 35; n += 1) await cp(join(copiaDeAyer, 'diarias', fechaAyer), join(destino, 'diarias', dia(n)), { recursive: true });
  for (let mes = 1; mes <= 12; mes += 1) {
    await cp(join(copiaDeAyer, 'diarias', fechaAyer), join(destino, 'mensuales', `2025-${String(mes).padStart(2, '0')}`), { recursive: true });
  }
  const { borradas } = await crearCopia({ baseUrl: baseReal, destino: new DestinoArchivos(destino), destinatario });
  const quedan = await new DestinoArchivos(destino).listar('');
  const grupos = (tipo: string) => new Set(quedan.filter((clave) => clave.startsWith(tipo)).map((clave) => clave.split('/')[1]));
  expect(grupos('diarias/').size).toBe(30);
  expect(grupos('mensuales/').size).toBe(12);
  expect(grupos('mensuales/').has('2025-01')).toBe(false);
  expect(borradas).toHaveLength((6 + 1) * 2);
}, 60_000);

test('sin secretos, las tareas programadas quedan inactivas, avisan y no se conectan', async () => {
  const destino = join(carpeta, 'no-se-crea');
  for (const tarea of ['copia', 'restauracion']) {
    const resultado = spawnSync(process.execPath, ['ops/copias/cli.ts', tarea], {
      encoding: 'utf8', env: { NODE_ENV: 'test', PATH: '/nonexistent', GITHUB_STEP_SUMMARY: join(carpeta, `resumen-${tarea}.md`) },
    });
    expect(resultado.status, resultado.stderr).toBe(0);
    expect(resultado.stdout).toMatch(/^::notice title=Copias inactivas::La tarea de .* está inactiva: faltan los secretos FINPERZ_(COPIAS|RESTAURACION)_DATABASE_URL, /);
    expect(resultado.stdout).toContain('No se conectó a ninguna base ni destino.');
    expect(await readFile(join(carpeta, `resumen-${tarea}.md`), 'utf8')).toContain('está inactiva');
  }
  const salida = join(carpeta, 'github-output.txt');
  spawnSync(process.execPath, ['ops/copias/secretos.ts', 'copia'], { env: { NODE_ENV: 'test', PATH: '/nonexistent', GITHUB_OUTPUT: salida } });
  expect(await readFile(salida, 'utf8')).toBe('activo=false\n');
  await expect(readFile(destino)).rejects.toThrow();
});

// Contraejemplos: cada uno daña la copia o la restauración y espera el aviso de su chequeo. El control
// negativo corre lo mismo sin ese chequeo y verifica que la prueba falla.
const contraejemplos: {
  chequeo: Chequeo; nombre: string; preparar?: (destino: string) => Promise<void>;
  antesDeComparar?: (sql: Sql) => Promise<void>; sinRestaurar?: boolean;
}[] = [
  {
    chequeo: 'huella', nombre: 'una copia corrupta a propósito no se restaura', sinRestaurar: true,
    preparar: async (destino) => {
      const archivo = join(destino, 'diarias', fechaAyer, archivoCopia);
      const bytes = await readFile(archivo);
      bytes[bytes.length >> 1] ^= 0xff;
      await writeFile(archivo, bytes);
    },
  },
  {
    chequeo: 'descifrado', nombre: 'una copia dañada con su manifiesto rehecho no se descifra', sinRestaurar: true,
    preparar: (destino) => reemplazarCopia(destino, (bytes) => {
      bytes[bytes.length >> 1] ^= 0xff;
      return bytes;
    }, true),
  },
  {
    chequeo: 'restauracion', nombre: 'una copia cortada a la mitad y bien cifrada no se restaura',
    preparar: (destino) => reemplazarCopia(destino, (bytes) => bytes.subarray(0, bytes.length >> 1)),
  },
  {
    chequeo: 'conteos', nombre: 'falta una fila en la base restaurada',
    antesDeComparar: async (sql) => {
      await sql`alter table public.auditoria disable trigger user`;
      await sql`delete from public.auditoria where id = (select max(id) from public.auditoria)`;
    },
  },
  {
    chequeo: 'cuadre', nombre: 'un asiento restaurado que no cuadra',
    antesDeComparar: async (sql) => {
      await sql`alter table public.renglones disable trigger user`;
      await sql`update public.renglones set debe = debe + 1
        where id = (select id from public.renglones where debe > 0 and moneda = 'ARS' limit 1)`;
    },
  },
  ...(['saldos_copia', 'saldos_base_real'] as const).map((chequeo) => ({
    chequeo, nombre: 'una diferencia de saldo inyectada que igual cuadra',
    antesDeComparar: async (sql: Sql) => {
      await sql`alter table public.renglones disable trigger user`;
      // Suma $1 al debe de Caja y $1 al haber de Capital del mismo asiento: cuadra, pero los saldos cambian.
      await sql`update public.renglones
        set debe = debe + case when debe > 0 then 100 else 0 end, haber = haber + case when haber > 0 then 100 else 0 end
        where asiento_id = (select a.id from public.asientos a where a.libro_id = ${libroId} and a.tipo = 'apertura')
          and orden in (1, 4)`;
    },
  })),
];

async function comprobar({ chequeo, preparar, antesDeComparar, sinRestaurar }: (typeof contraejemplos)[number], activos: readonly Chequeo[]) {
  const destino = await copiaDeTrabajo();
  await preparar?.(destino);
  const resultado = await restaurar(destino, { chequeos: activos, antesDeComparar });
  // Si el chequeo falta y nada más lo nota, la copia dañada pasa como buena: el mensaje nombra el chequeo.
  expect(resultado.avisos.map(({ chequeo: nombre }) => nombre), `sin aviso de ${chequeo}: ${JSON.stringify(resultado.avisos)}`).toContain(chequeo);
  expect(resultado.ok).toBe(false);
  if (sinRestaurar) {
    const sql = postgres(resultado.vacia, { max: 1, onnotice: () => undefined });
    try {
      expect(await sql`select 1 from pg_catalog.pg_tables where schemaname = 'public'`).toHaveLength(0);
    } finally {
      await sql.end();
    }
  }
}

test.each(contraejemplos)('$chequeo: $nombre → la restauración de prueba avisa', async (caso) => {
  await comprobar(caso, chequeos);
}, 60_000);

test.each(contraejemplos)('control negativo de $chequeo: sin ese chequeo, la prueba se pone roja', async (caso) => {
  await expect(comprobar(caso, chequeos.filter((nombre) => nombre !== caso.chequeo)), 'sin el chequeo, la prueba tiene que fallar')
    .rejects.toThrow(caso.chequeo);
  await comprobar(caso, chequeos);
}, 60_000);

// Secretos de copias: viven en el environment copias-piloto (solo main) y cada tarea ve solo los suyos.
const environmentDeCopias = 'copias-piloto';
const tareasDeCopias = { 'copia-diaria.yml': 'FINPERZ_COPIAS_', 'restauracion-semanal.yml': 'FINPERZ_RESTAURACION_' } as const;
// En GitHub Actions los nombres de secretos, funciones y environments no distinguen mayúsculas: todo va con /i.
const usaSecretoDeCopias = /secrets\s*(?:\.\s*|\[\s*['"])(FINPERZ_(?:COPIAS|RESTAURACION)_[A-Z0-9_]+)/gi;
const heredaSecretos = /^\s*secrets:\s*['"]?inherit['"]?\s*$/im;
const declaraEnvironmentDeCopias = /environment:\s*(?:\n\s*name:\s*)?['"]?copias-piloto['"]?\s*$/im;

function jobs(texto: string) {
  const bloque = texto.split(/^jobs:\s*$/m)[1] ?? '';
  return [...bloque.matchAll(/^ {2}([\w-]+):\s*$([\s\S]*?)(?=^ {2}[\w-]+:\s*$|(?![\s\S]))/gm)]
    .map(([, nombre, cuerpo]) => ({ nombre, cuerpo }));
}

export function revisarWorkflows(archivos: Record<string, string>) {
  const problemas: string[] = [];
  for (const [archivo, texto] of Object.entries(archivos)) {
    if (/toJSON\(\s*secrets\s*\)/i.test(texto)) problemas.push(`${archivo} expone todos los secretos con toJSON(secrets)`);
    if (heredaSecretos.test(texto)) problemas.push(`${archivo} pasa todos los secretos con secrets: inherit`);
    const prefijo = tareasDeCopias[archivo as keyof typeof tareasDeCopias];
    if (!prefijo) {
      for (const [, nombre] of texto.matchAll(usaSecretoDeCopias)) problemas.push(`${archivo} usa secrets.${nombre.toUpperCase()}`);
      if (declaraEnvironmentDeCopias.test(texto)) {
        problemas.push(`${archivo} declara environment: ${environmentDeCopias}, que es solo para las copias`);
      }
      continue;
    }
    const lista = jobs(texto);
    if (!lista.length) problemas.push(`${archivo} no tiene jobs`);
    for (const { nombre, cuerpo } of lista) {
      const environment = new RegExp(`^ {4}environment:\\s*(?:${environmentDeCopias}|\\n {6}name:\\s*${environmentDeCopias})\\s*$`, 'm');
      if (!environment.test(cuerpo)) problemas.push(`${archivo}: el job ${nombre} no declara environment: ${environmentDeCopias}`);
    }
    const ajeno = prefijo === 'FINPERZ_COPIAS_' ? 'FINPERZ_RESTAURACION_' : 'FINPERZ_COPIAS_';
    for (const [nombre] of texto.matchAll(new RegExp(`${ajeno}[A-Z0-9_]+`, 'gi'))) {
      problemas.push(`${archivo} usa ${nombre.toUpperCase()}, que es de la otra tarea`);
    }
    if (prefijo === 'FINPERZ_COPIAS_' && /AGE_IDENTITY/i.test(texto)) problemas.push(`${archivo} recibe la llave privada de age`);
  }
  for (const archivo of Object.keys(tareasDeCopias)) if (!(archivo in archivos)) problemas.push(`falta ${archivo}`);
  return problemas;
}

const carpetaWorkflows = new URL('../../.github/workflows/', import.meta.url);
const workflows = Object.fromEntries(readdirSync(carpetaWorkflows).filter((nombre) => /\.ya?ml$/.test(nombre))
  .map((nombre) => [nombre, readFileSync(new URL(nombre, carpetaWorkflows), 'utf8')]));

test('los secretos de copias están en el environment copias-piloto y cada tarea ve solo los suyos', () => {
  expect(Object.keys(workflows)).toEqual(expect.arrayContaining(['ci.yml', 'copia-diaria.yml', 'restauracion-semanal.yml']));
  expect(revisarWorkflows(workflows)).toEqual([]);
  expect(workflows['copia-diaria.yml']).toContain('secrets.FINPERZ_COPIAS_S3_SECRET_ACCESS_KEY');
  expect(workflows['restauracion-semanal.yml']).toContain('secrets.FINPERZ_RESTAURACION_AGE_IDENTITY');
});

const reemplazar = (archivo: string, de: string | RegExp, a: string) => {
  const original = workflows[archivo];
  const cambiado = original.replace(de, a);
  if (cambiado === original) throw new Error(`El ejemplo no cambió ${archivo}.`);
  return { ...workflows, [archivo]: cambiado };
};
const workflowsRotos: [string, () => Record<string, string>, string][] = [
  ['ci.yml con el secreto de la base de copias', () => reemplazar('ci.yml', 'run: pnpm test',
    'run: pnpm test\n        env:\n          FINPERZ_COPIAS_DATABASE_URL: ${{ secrets.FINPERZ_COPIAS_DATABASE_URL }}'),
  'ci.yml usa secrets.FINPERZ_COPIAS_DATABASE_URL'],
  ['ci.yml con la llave privada de la restauración', () => reemplazar('ci.yml', 'run: pnpm test',
    "run: pnpm test\n        env:\n          LLAVE: ${{ secrets['FINPERZ_RESTAURACION_AGE_IDENTITY'] }}"),
  'ci.yml usa secrets.FINPERZ_RESTAURACION_AGE_IDENTITY'],
  ['un workflow nuevo que vuelca todos los secretos', () => ({ ...workflows, 'otro.yml': 'jobs:\n  x:\n    steps:\n      - run: echo "${{ toJSON(secrets) }}"\n' }),
    'otro.yml expone todos los secretos con toJSON(secrets)'],
  ['la copia diaria sin environment', () => reemplazar('copia-diaria.yml', /^ {4}environment: copias-piloto\n/m, ''),
    'copia-diaria.yml: el job copia no declara environment: copias-piloto'],
  ['la restauración semanal sin environment', () => reemplazar('restauracion-semanal.yml', /^ {4}environment: copias-piloto\n/m, ''),
    'restauracion-semanal.yml: el job restauracion no declara environment: copias-piloto'],
  ['la copia diaria con la llave privada de age', () => reemplazar('copia-diaria.yml', 'FINPERZ_COPIAS_AGE_RECIPIENT: ${{ secrets.FINPERZ_COPIAS_AGE_RECIPIENT }}',
    'FINPERZ_COPIAS_AGE_IDENTITY: ${{ secrets.FINPERZ_COPIAS_AGE_IDENTITY }}'),
  'copia-diaria.yml recibe la llave privada de age'],
  ['la restauración con la llave S3 de escritura', () => reemplazar('restauracion-semanal.yml',
    'FINPERZ_RESTAURACION_S3_SECRET_ACCESS_KEY: ${{ secrets.FINPERZ_RESTAURACION_S3_SECRET_ACCESS_KEY }}',
    'FINPERZ_RESTAURACION_S3_SECRET_ACCESS_KEY: ${{ secrets.FINPERZ_COPIAS_S3_SECRET_ACCESS_KEY }}'),
  'restauracion-semanal.yml usa FINPERZ_COPIAS_S3_SECRET_ACCESS_KEY, que es de la otra tarea'],
  ['la restauración con la base de la copia', () => reemplazar('restauracion-semanal.yml',
    'FINPERZ_RESTAURACION_DATABASE_URL: ${{ secrets.FINPERZ_RESTAURACION_DATABASE_URL }}',
    'FINPERZ_RESTAURACION_DATABASE_URL: ${{ secrets.FINPERZ_COPIAS_DATABASE_URL }}'),
  'restauracion-semanal.yml usa FINPERZ_COPIAS_DATABASE_URL, que es de la otra tarea'],
];

// Mejoras de la revisión de Gemini: mayúsculas indistintas, secrets: inherit y el environment reservado.
const llamadaReutilizable = (archivo: string, extra: string) => reemplazar(archivo, /^jobs:\s*$/m,
  `jobs:\n  reutilizado:\n    uses: ./.github/workflows/otro.yml\n${extra}`);
workflowsRotos.push(
  ['ci.yml con el secreto de la base de copias en minúsculas', () => reemplazar('ci.yml', 'run: pnpm test',
    'run: pnpm test\n        env:\n          BASE: ${{ secrets.finperz_copias_database_url }}'),
  'ci.yml usa secrets.FINPERZ_COPIAS_DATABASE_URL'],
  ['un workflow nuevo que vuelca todos los secretos con toJson', () => ({ ...workflows, 'otro.yml': 'jobs:\n  x:\n    steps:\n      - run: echo "${{ toJson(secrets) }}"\n' }),
    'otro.yml expone todos los secretos con toJSON(secrets)'],
  ['la copia diaria con la llave privada de age en minúsculas', () => reemplazar('copia-diaria.yml',
    'FINPERZ_COPIAS_AGE_RECIPIENT: ${{ secrets.FINPERZ_COPIAS_AGE_RECIPIENT }}',
    'FINPERZ_COPIAS_AGE_RECIPIENT: ${{ secrets.finperz_copias_age_identity }}'),
  'copia-diaria.yml recibe la llave privada de age'],
  ['la restauración con la llave S3 de escritura en minúsculas', () => reemplazar('restauracion-semanal.yml',
    'FINPERZ_RESTAURACION_S3_SECRET_ACCESS_KEY: ${{ secrets.FINPERZ_RESTAURACION_S3_SECRET_ACCESS_KEY }}',
    'FINPERZ_RESTAURACION_S3_SECRET_ACCESS_KEY: ${{ secrets.finperz_copias_s3_secret_access_key }}'),
  'restauracion-semanal.yml usa FINPERZ_COPIAS_S3_SECRET_ACCESS_KEY, que es de la otra tarea'],
  ['ci.yml con secrets: inherit', () => llamadaReutilizable('ci.yml', '    secrets: inherit\n'),
    'ci.yml pasa todos los secretos con secrets: inherit'],
  ['la restauración semanal con secrets: inherit', () => llamadaReutilizable('restauracion-semanal.yml', '    secrets: INHERIT\n'),
    'restauracion-semanal.yml pasa todos los secretos con secrets: inherit'],
  ['ci.yml con environment: copias-piloto', () => reemplazar('ci.yml', /^( {4})runs-on:/m, '$1environment: copias-piloto\n$1runs-on:'),
    'ci.yml declara environment: copias-piloto, que es solo para las copias'],
  ['un workflow nuevo con el environment de copias en mayúsculas y con name', () => ({
    ...workflows, 'otro.yml': 'jobs:\n  x:\n    environment:\n      name: Copias-Piloto\n    runs-on: ubuntu-latest\n',
  }), 'otro.yml declara environment: copias-piloto, que es solo para las copias'],
);

test.each(workflowsRotos)('control negativo de los workflows: %s → la revisión falla', (_, romper, problema) => {
  expect(revisarWorkflows(romper())).toContain(problema);
});

// Rol de la restauración en la base real: sin bypassrls ni lectura de tablas, solo la función de saldos.
async function conLectura<T>(probar: (sql: Sql) => Promise<T>) {
  const sql = postgres(baseRealLectura, { max: 1, onnotice: () => undefined });
  try {
    return await probar(sql);
  } finally {
    await sql.end();
  }
}

test('el rol de lectura de saldos ejecuta la función y obtiene los mismos saldos que el dueño de las tablas', async () => {
  const [{ instante }] = await conPostgres((bd) => bd<{ instante: string }[]>`select pg_catalog.pg_current_snapshot()::text as instante`);
  const propios = await conPostgres((bd) => saldosPorCuenta(bd, instante));
  expect(propios.length).toBeGreaterThan(0);
  await conLectura(async (sql) => {
    expect(await saldosDeBaseReal(sql, instante)).toEqual(propios);
    const [{ solo_lectura }] = await sql<{ solo_lectura: string }[]>`select current_setting('default_transaction_read_only') as solo_lectura`;
    expect(solo_lectura).toBe('on');
  });
  await conPostgres(async (bd) => {
    expect(await bd`select rolsuper, rolbypassrls, rolinherit, rolcreaterole, rolcreatedb, rolreplication
      from pg_roles where rolname = 'finperz_lectura_saldos'`).toEqual([{
      rolsuper: false, rolbypassrls: false, rolinherit: false, rolcreaterole: false, rolcreatedb: false, rolreplication: false,
    }]);
  });
});

async function comprobarSinAccesoDirecto() {
  await conLectura(async (sql) => {
    for (const consulta of [
      sql`select count(*) from public.renglones`,
      sql`select count(*) from public.asientos`,
      sql`select finperz_privado.hoy_en_argentina()`,
      sql`select finperz_privado.auditar(${randomUUID()}::uuid, 'intento', '{}'::jsonb)`,
    ]) {
      await expect(consulta, 'el rol de lectura de saldos no tiene acceso directo').rejects.toMatchObject({ code: '42501' });
    }
    for (const escritura of [
      sql`update public.cuentas set nombre = nombre where false`,
      sql`begin read write; delete from public.renglones where false; commit`.simple(),
    ]) {
      await expect(escritura, 'el rol de lectura de saldos no escribe').rejects.toMatchObject({ code: expect.stringMatching(/^(42501|25006)$/) });
    }
  });
}

test('el rol de lectura de saldos no lee tablas, no escribe y no ejecuta otras funciones privadas', async () => {
  await comprobarSinAccesoDirecto();
});

test('control negativo: con select sobre renglones, la prueba de sin acceso directo se pone roja', async () => {
  await conPostgres((bd) => bd`grant select on public.renglones to finperz_lectura_saldos`);
  try {
    // Con select, la consulta a renglones deja de rechazarse: la comprobación falla.
    await expect(comprobarSinAccesoDirecto()).rejects.toThrow('promise resolved');
  } finally {
    await conPostgres((bd) => bd`revoke select on public.renglones from finperz_lectura_saldos`);
  }
  await comprobarSinAccesoDirecto();
});

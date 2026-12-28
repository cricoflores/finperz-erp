// #229: libros_visibles_ids() devuelve lo mismo que tiene_permiso(…, 'ver') libro por libro, sin evaluar libros ajenos.
// Datos inventados, siempre dentro de una transacción que se deshace. Nada mide milisegundos: se cuentan
// llamadas a las funciones de permiso, que no dependen del plan que elija Postgres.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

import type { TransaccionPrueba } from '../../packages/db/test/postgres';
import { enTransaccionDePrueba } from './entorno';

type Claims = Record<string, string>;
type Perfil = { nombre: string; claims: Claims | null; libros: string[] | '22P02' };

const hex = () => randomUUID().replaceAll('-', '').repeat(2);
const TODOS = ['ver', 'confirmar_propuestas', 'aprobar_cierre'];
const app = (sub: string, extra: Claims = {}): Claims => ({ sub, aal: 'aal2', actor_tipo: 'persona', canal: 'app', ...extra });
const mcp = (sub: string, credencial_id: string, extra: Claims = {}): Claims =>
  ({ sub, aal: 'aal2', actor_tipo: 'ia', canal: 'mcp', credencial_id, ...extra });
const sin = (claims: Claims, clave: string) => Object.fromEntries(Object.entries(claims).filter(([k]) => k !== clave));

async function enPrueba<T>(probar: (tx: TransaccionPrueba) => Promise<T>) {
  let resultado: T | undefined;
  await enTransaccionDePrueba(async (tx) => {
    // Permite cargar personas inventadas sin pasar por Auth; todo se deshace al final.
    await tx`set local session_replication_role = replica`;
    await tx`set local track_functions = 'all'`;
    // Otras suites dejan libros inventados y la referencia los recorre uno por uno: acá solo cuentan los propios.
    await tx`delete from public.membresias`;
    await tx`delete from public.libros`;
    resultado = await probar(tx);
  });
  return resultado as T;
}

async function crearLibro(tx: TransaccionPrueba, dueno: string) {
  const sujeto = randomUUID();
  await tx`insert into public.contribuyentes (id, tipo) values (${sujeto}, 'persona_humana')`;
  await tx`insert into public.sujetos (id, nombre, tipo, clase, contribuyente_id)
    values (${sujeto}, 'Café inventado', 'persona_humana', 'negocio', ${sujeto})`;
  const [libro] = await tx<{ id: string }[]>`insert into public.libros (sujeto_id, nombre, fecha_arranque)
    values (${sujeto}, 'Negocio', '2026-11-01') returning id`;
  await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${sujeto}, ${dueno}, 'dueño', ${TODOS})`;
  return { sujeto, libro: libro.id };
}

async function crearAgente(tx: TransaccionPrueba, sujeto: string, persona: string, baja = false) {
  const id = randomUUID();
  await tx`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por, baja_en, baja_por)
    values (${id}, ${sujeto}, ${persona}, 'Asistente inventado', ${persona}, ${baja ? new Date() : null}, ${baja ? persona : null})`;
  return id;
}

async function crearCredencial(
  tx: TransaccionPrueba, sujeto: string, creador: string, agente: string, estado: 'vigente' | 'vencida' | 'revocada' = 'vigente',
) {
  const id = randomUUID();
  await tx`insert into finperz_privado.credenciales_mcp (id, sujeto_id, creador_id, nombre, hash, creada_en, vence_en, revocada_en, agente_id)
    values (${id}, ${sujeto}, ${creador}, 'Credencial inventada', ${hex()}, now() - interval '2 days',
      now() + ${estado === 'vencida' ? '-1 day' : '1 day'}::text::interval, ${estado === 'revocada' ? new Date() : null}, ${agente})`;
  return id;
}

async function crearPerfiles(tx: TransaccionPrueba): Promise<Perfil[]> {
  const [dueno, lectura, contador, sinVer, exmiembro, ajeno, nadie] = Array.from({ length: 7 }, () => randomUUID());
  const uno = await crearLibro(tx, dueno);
  const dos = await crearLibro(tx, dueno);
  const tres = await crearLibro(tx, ajeno);
  await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad) values
    (${uno.sujeto}, ${lectura}, 'lectura', array['ver'], null),
    (${uno.sujeto}, ${contador}, 'profesional', array['ver'], 'contador'),
    (${uno.sujeto}, ${sinVer}, 'profesional', '{}', 'contador'),
    (${uno.sujeto}, ${exmiembro}, 'lectura', array['ver'], null)`;
  await tx`delete from public.membresias where usuario_id = ${exmiembro}`;

  const agente = await crearAgente(tx, uno.sujeto, dueno);
  const otroAgente = await crearAgente(tx, uno.sujeto, dueno);
  const agenteDeBaja = await crearAgente(tx, uno.sujeto, dueno, true);
  const credencial = await crearCredencial(tx, uno.sujeto, dueno, agente);
  const delContador = await crearCredencial(tx, uno.sujeto, contador, agente);
  const delSinVer = await crearCredencial(tx, uno.sujeto, sinVer, agente);
  const vencida = await crearCredencial(tx, uno.sujeto, dueno, agente, 'vencida');
  const revocada = await crearCredencial(tx, uno.sujeto, dueno, agente, 'revocada');
  const deBaja = await crearCredencial(tx, uno.sujeto, dueno, agenteDeBaja);
  const sinMembresia = await crearCredencial(tx, tres.sujeto, dueno, agente);

  const propios = [uno.libro, dos.libro].sort();
  const p = (nombre: string, claims: Claims | null, libros: Perfil['libros'] = []): Perfil => ({ nombre, claims, libros });
  return [
    p('dueño', app(dueno), propios),
    p('dueño sin canal', { sub: dueno, aal: 'aal2' }, propios),
    p('lectura', app(lectura), [uno.libro]),
    p('contador con ver', app(contador), [uno.libro]),
    p('contador sin ver', app(sinVer)),
    p('exmiembro', app(exmiembro)),
    p('ajeno', app(ajeno), [tres.libro]),
    p('aal1', app(dueno, { aal: 'aal1' })),
    p('sin aal', sin(app(dueno), 'aal')),
    p('sin sub', sin(app(dueno), 'sub')),
    p('sub vacío', app(''), '22P02'),
    p('sub mal formado', app('no-es-uuid'), '22P02'),
    p('sin identidad', null),
    p('app con credencial', app(dueno, { credencial_id: credencial })),
    p('api con credencial', app(dueno, { canal: 'api', credencial_id: credencial })),
    p('app con credencial vacía', app(dueno, { credencial_id: '' })),
    p('app con agente', app(dueno, { agente_id: agente })),
    p('app con credencial mal formada', app(dueno, { credencial_id: 'no-es-uuid' }), '22P02'),
    p('app con agente mal formado', app(dueno, { agente_id: 'no-es-uuid' }), '22P02'),
    p('MCP sin agente', mcp(dueno, credencial), [uno.libro]),
    p('MCP con agente', mcp(dueno, credencial, { agente_id: agente }), [uno.libro]),
    p('MCP del contador', mcp(contador, delContador), [uno.libro]),
    p('MCP de contador sin ver', mcp(sinVer, delSinVer)),
    p('MCP que no es IA', mcp(dueno, credencial, { actor_tipo: 'persona' })),
    p('MCP con agente vacío', mcp(dueno, credencial, { agente_id: '' })),
    p('MCP con otro agente', mcp(dueno, credencial, { agente_id: otroAgente })),
    p('MCP con credencial de otra persona', mcp(dueno, delContador)),
    p('MCP sin credencial', sin(mcp(dueno, credencial), 'credencial_id')),
    p('MCP con credencial vacía', mcp(dueno, '')),
    p('MCP vencida', mcp(dueno, vencida)),
    p('MCP revocada', mcp(dueno, revocada)),
    p('MCP con agente de baja', mcp(dueno, deBaja)),
    p('MCP sin membresía', mcp(dueno, sinMembresia)),
    p('MCP aal1', mcp(dueno, credencial, { aal: 'aal1' })),
    p('MCP con credencial mal formada', mcp(dueno, 'no-es-uuid'), '22P02'),
    p('MCP con agente mal formado', mcp(dueno, credencial, { agente_id: 'no-es-uuid' }), '22P02'),
    p('MCP que no es IA, mal formada', mcp(dueno, 'no-es-uuid', { actor_tipo: 'persona' }), '22P02'),
    p('MCP aal1 mal formada', mcp(dueno, 'no-es-uuid', { aal: 'aal1' })),
    p('sin aal con credencial mal formada', sin(app(dueno, { credencial_id: 'no-es-uuid' }), 'aal'), '22P02'),
    p('sin aal con agente mal formado', sin(app(dueno, { agente_id: 'no-es-uuid' }), 'aal'), '22P02'),
    p('aal1 con sub mal formado', app('no-es-uuid', { aal: 'aal1' }), '22P02'),
    // Sin membresías: con identificadores válidos o ausentes, vacío; mal formados, siempre error (excepción de #229).
    p('sin membresías', app(nadie)),
    p('sin membresías ni canal', { sub: nadie, aal: 'aal2' }),
    p('sin membresías, aal1', app(nadie, { aal: 'aal1' })),
    p('sin membresías ni aal', sin(app(nadie), 'aal')),
    p('sin membresías, con credencial', app(nadie, { credencial_id: credencial })),
    p('sin membresías, con agente', app(nadie, { agente_id: agente })),
    p('sin membresías, credencial y agente vacíos', app(nadie, { credencial_id: '', agente_id: '' })),
    p('sin membresías, MCP', mcp(nadie, credencial, { agente_id: agente })),
    p('sin membresías, MCP con credencial vacía', mcp(nadie, '')),
    p('exmiembro, MCP', mcp(exmiembro, credencial)),
    p('sin membresías, credencial mal formada', app(nadie, { credencial_id: 'no-es-uuid' }), '22P02'),
    p('sin membresías ni aal, agente mal formado', sin(app(nadie, { agente_id: 'no-es-uuid' }), 'aal'), '22P02'),
    p('sin sub, agente mal formado', sin(app(dueno, { agente_id: 'no-es-uuid' }), 'sub'), '22P02'),
    p('sin membresías, MCP con credencial mal formada', mcp(nadie, 'no-es-uuid'), '22P02'),
  ];
}

const identificar = (tx: TransaccionPrueba, claims: Claims | null) =>
  tx`select set_config('request.jwt.claims', ${claims ? JSON.stringify({ role: 'authenticated', ...claims }) : ''}, true)`;

// Devuelve los libros o el código de error, sin cortar la transacción.
async function leer(tx: TransaccionPrueba, consulta: (sp: TransaccionPrueba) => Promise<{ ids: string[] }[]>) {
  try {
    return (await tx.savepoint((sp) => consulta(sp)) as { ids: string[] }[])[0].ids;
  } catch (error) {
    return String((error as { code?: string }).code);
  }
}

async function medirMatriz(tx: TransaccionPrueba, perfiles?: Perfil[]) {
  const filas = [];
  for (const { nombre, claims, libros } of perfiles ?? await crearPerfiles(tx)) {
    await tx`reset role`;
    await identificar(tx, claims);
    const referencia = await leer(tx, (sp) => sp`select coalesce(array_agg(l.id order by l.id), '{}'::uuid[]) as ids
      from public.libros l where public.tiene_permiso(l.sujeto_id, 'ver')`);
    await tx`set local role authenticated`;
    const funcion = await leer(tx, (sp) => sp`select public.libros_visibles_ids() as ids`);
    const politica = await leer(tx, (sp) => sp`select array(select id from public.libros order by id) as ids`);
    filas.push({ nombre, esperado: libros, referencia, funcion, politica });
  }
  await tx`reset role`;
  return filas;
}

async function restaurarCuerpoAnterior(tx: TransaccionPrueba) {
  const anterior = readFileSync(new URL('../../supabase/migrations/20261220100000_rendimiento_rls_indices.sql', import.meta.url), 'utf8')
    .match(/create function (public\.libros_visibles_ids\(\)[\s\S]*?\n\$\$;)/)![1];
  await tx.unsafe(`create or replace function ${anterior}`);
}

const distintos = (filas: Awaited<ReturnType<typeof medirMatriz>>) => filas
  .filter((f) => [f.referencia, f.funcion, f.politica].some((x) => JSON.stringify(x) !== JSON.stringify(f.esperado)))
  .map((f) => f.nombre);

async function agregarAjenos(tx: TransaccionPrueba, cantidad: number) {
  await tx`with ajenos as (
      insert into public.libros (sujeto_id, nombre, fecha_arranque)
      select gen_random_uuid(), 'Negocio', '2026-11-01' from generate_series(1, ${cantidad}::int) returning sujeto_id)
    insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    select sujeto_id, gen_random_uuid(), 'dueño', ${TODOS} from ajenos`;
}

const actualizarEstadisticas = async (tx: TransaccionPrueba) => {
  for (const tabla of ['libros', 'membresias']) await tx.unsafe(`analyze public.${tabla}`);
};

async function contarLlamadas(tx: TransaccionPrueba, consulta: () => Promise<unknown>) {
  const leerContadores = async () => {
    const filas = await tx<{ nombre: string; llamadas: number }[]>`select funcname as nombre, sum(calls)::int as llamadas
      from pg_stat_xact_user_functions group by funcname`;
    const [{ leidos }] = await tx<{ leidos: number }[]>`select (coalesce(seq_tup_read, 0) + coalesce(idx_tup_fetch, 0))::int as leidos
      from pg_stat_xact_user_tables where relid = 'public.libros'::regclass`;
    const de = (nombre: string) => filas.find((f) => f.nombre === nombre)?.llamadas ?? 0;
    return { funcion: de('libros_visibles_ids'), permiso: de('tiene_permiso'), ambito: de('en_ambito_mcp'), leidos };
  };
  const antes = await leerContadores();
  await consulta();
  const despues = await leerContadores();
  return {
    funcion: despues.funcion - antes.funcion, permiso: despues.permiso - antes.permiso,
    ambito: despues.ambito - antes.ambito, leidos: despues.leidos - antes.leidos,
  };
}

const visibles = async (tx: TransaccionPrueba) =>
  (await tx<{ ids: string[] }[]>`select public.libros_visibles_ids() as ids`)[0].ids;

const VOLUMENES = [
  { nombre: '20 ajenos', conEstadisticas: 20, despues: 0 },
  { nombre: '40 ajenos', conEstadisticas: 40, despues: 0 },
  { nombre: '200 ajenos', conEstadisticas: 200, despues: 0 },
  { nombre: '2.000 ajenos', conEstadisticas: 2000, despues: 0 },
  { nombre: 'de 22 a 202 con estadísticas atrasadas', conEstadisticas: 20, despues: 180 },
];

// Una persona con dos libros: la función sola, repetida hasta usar el plan genérico, y una lectura de cinco tablas.
async function medirVolumen(tx: TransaccionPrueba, { conEstadisticas, despues }: { conEstadisticas: number; despues: number }) {
  const dueno = randomUUID();
  const libros = [await crearLibro(tx, dueno), await crearLibro(tx, dueno)].map((x) => x.libro).sort();
  await identificar(tx, app(dueno));
  await tx`insert into public.usuarios (id) values (${dueno})`;
  // El plan de cuentas necesita sus disparadores.
  await tx`set local session_replication_role = origin`;
  await tx`select finperz_privado.cargar_plan_gastronomia(${libros[0]}::uuid)`;
  await tx`set local session_replication_role = replica`;
  await agregarAjenos(tx, conEstadisticas);
  await actualizarEstadisticas(tx);
  await agregarAjenos(tx, despues);
  await identificar(tx, app(dueno));
  await tx`set local role authenticated`;
  const conjuntos: string[][] = [];
  const repetida = await contarLlamadas(tx, async () => {
    for (let i = 0; i < 12; i += 1) conjuntos.push(await visibles(tx));
  });
  const multitabla = await contarLlamadas(tx, () => tx`select
    (select count(*) from public.cuentas), (select count(*) from public.asientos), (select count(*) from public.renglones),
    (select count(*) from public.propuestas), (select count(*) from public.importaciones)`);
  return {
    correctos: conjuntos.every((ids) => JSON.stringify(ids) === JSON.stringify(libros)),
    repetida: { funcion: repetida.funcion, permiso: repetida.permiso, ambito: repetida.ambito },
    multitabla: { usaLaFuncion: multitabla.funcion > 0, permiso: multitabla.permiso, ambito: multitabla.ambito },
  };
}

const volumenAcotado = {
  correctos: true,
  repetida: { funcion: 12, permiso: 0, ambito: 0 },
  multitabla: { usaLaFuncion: true, permiso: 0, ambito: 0 },
};

test('#229 · matriz: función, tiene_permiso() por libro y política de libros coinciden en cada perfil', async () => {
  const filas = await enPrueba(medirMatriz);
  expect(filas).toHaveLength(55);
  for (const { nombre, esperado, referencia, funcion, politica } of filas) {
    expect({ referencia, funcion, politica }, nombre).toEqual({ referencia: esperado, funcion: esperado, politica: esperado });
  }
});

test('#229 · con identificadores válidos o ausentes devuelve lo mismo que el cuerpo anterior, también sin membresías', async () => {
  const { nueva, anterior } = await enPrueba(async (tx) => {
    // Los mal formados quedan afuera: ahí el cuerpo anterior daba vacío o error según el plan.
    const perfiles = (await crearPerfiles(tx)).filter((x) => x.libros !== '22P02');
    const conNueva = await medirMatriz(tx, perfiles);
    await restaurarCuerpoAnterior(tx);
    return { nueva: conNueva, anterior: await medirMatriz(tx, perfiles) };
  });
  expect(nueva.filter((x) => /^(sin membresías|exmiembro|sin sub)/.test(x.nombre))).toHaveLength(12);
  expect(nueva).toEqual(anterior);
});

test('#229 · la función conserva firma, resguardos y las políticas que la usan', async () => {
  const forma = await enPrueba(async (tx) => {
    const [funcion] = await tx`select prosecdef, provolatile, proconfig, prorettype::regtype::text as devuelve,
        array(select r from unnest(array['anon', 'authenticated', 'service_role', 'finperz_mcp']) r
          where has_function_privilege(r, oid, 'execute')) as ejecutan
      from pg_proc where oid = 'public.libros_visibles_ids()'::regprocedure`;
    const politicas = await tx<{ tablename: string }[]>`select tablename from pg_policies
      where schemaname = 'public' and qual like '%libros_visibles_ids()%' order by tablename`;
    return { funcion: { ...funcion }, politicas: politicas.map((x) => x.tablename) };
  });
  expect(forma).toEqual({
    funcion: { prosecdef: true, provolatile: 's', proconfig: ['search_path=""'], devuelve: 'uuid[]', ejecutan: ['authenticated'] },
    politicas: [
      'asientos', 'conteos_stock', 'correcciones_propina', 'cuentas', 'desvios_aceptados', 'importaciones', 'libros', 'mapeo_cajas_fudo', 'menu_empresa', 'pares_stock', 'propuestas', 'reglas',
      'renglones', 'renglones_dimensiones', 'respuestas_propina_fudo', 'sucursales', 'tandas_propinas_mp', 'terceros', 'turnos',
    ],
  });
});

test.each(VOLUMENES)('#229 · cota: con $nombre no evalúa permisos libro por libro', async (volumen) => {
  expect(await enPrueba((tx) => medirVolumen(tx, volumen))).toEqual(volumenAcotado);
});

test('#229 · con 2.000 ajenos llega a los libros propios por índice y lee solo dos', async () => {
  const medido = await enPrueba(async (tx) => {
    const dueno = randomUUID();
    await crearLibro(tx, dueno);
    await crearLibro(tx, dueno);
    await agregarAjenos(tx, 2000);
    await actualizarEstadisticas(tx);
    // El plan queda fijado: se comprueba que el camino por sujeto_id existe, no cuál prefiere Postgres.
    for (const camino of ['seqscan', 'bitmapscan', 'hashjoin', 'mergejoin']) await tx.unsafe(`set local enable_${camino} = off`);
    await identificar(tx, app(dueno));
    await tx`set local role authenticated`;
    return contarLlamadas(tx, () => visibles(tx));
  });
  expect(medido).toEqual({ funcion: 1, permiso: 0, ambito: 0, leidos: 2 });
});

test('#229 · contador con 20 clientes entre 2.020 libros: 20 por la app y solo el de la credencial por MCP', async () => {
  const medido = await enPrueba(async (tx) => {
    const contador = randomUUID();
    const clientes = [];
    for (let i = 0; i < 20; i += 1) {
      const cliente = await crearLibro(tx, randomUUID());
      await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
        values (${cliente.sujeto}, ${contador}, 'profesional', array['ver'], 'contador')`;
      clientes.push(cliente);
    }
    const credencial = await crearCredencial(tx, clientes[7].sujeto, contador, await crearAgente(tx, clientes[7].sujeto, contador));
    await agregarAjenos(tx, 2000);
    await actualizarEstadisticas(tx);
    await tx`set local role authenticated`;
    const medir = async (claims: Claims) => {
      await identificar(tx, claims);
      let ids: string[] = [];
      const { permiso, ambito } = await contarLlamadas(tx, async () => { ids = await visibles(tx); });
      return { ids, permiso, ambito };
    };
    return {
      app: await medir(app(contador)), mcp: await medir(mcp(contador, credencial)),
      todos: clientes.map((x) => x.libro).sort(), elegido: clientes[7].libro,
    };
  });
  expect(medido.app).toEqual({ ids: medido.todos, permiso: 0, ambito: 0 });
  // Uno solo: el sujeto de la credencial. Recorrer la cartera daría 20.
  expect(medido.mcp).toEqual({ ids: [medido.elegido], permiso: 0, ambito: 1 });
});

describe('#229 · controles negativos: sin cada defensa la suite se pone roja', () => {
  async function quitar(tx: TransaccionPrueba, defensa: RegExp, reemplazo = '') {
    const [{ cuerpo }] = await tx<{ cuerpo: string }[]>`select pg_get_functiondef('public.libros_visibles_ids()'::regprocedure) as cuerpo`;
    expect(cuerpo, 'la defensa a quitar está en la función').toMatch(defensa);
    await tx.unsafe(cuerpo.replace(defensa, reemplazo));
  }

  test.each([
    { control: 'segundo factor', defensa: /if v_jwt->>'aal' <> 'aal2' then[^\n]*|or coalesce\(v_jwt->>'aal' = 'aal2', false\) is not true/g, rojos: ['aal1', 'sin aal', 'MCP aal1', 'MCP aal1 mal formada'] },
    { control: 'permiso ver', defensa: /and 'ver' = any\(m\.permisos\)/g, rojos: ['contador sin ver', 'MCP de contador sin ver'] },
    {
      control: 'ámbito de la credencial', defensa: /and finperz_privado\.en_ambito_mcp\(c\.sujeto_id\)/g,
      rojos: ['MCP que no es IA', 'MCP con agente vacío', 'MCP con otro agente', 'MCP vencida', 'MCP revocada', 'MCP con agente de baja'],
    },
    {
      control: 'credencial o agente fuera de MCP', defensa: /(?<=elsif )v_jwt->>'credencial_id' is null and v_jwt->>'agente_id' is null/g, reemplazo: 'true',
      rojos: ['app con credencial', 'api con credencial', 'app con credencial vacía', 'app con agente'],
    },
  ])('$control', async ({ defensa, reemplazo, rojos }) => {
    const filas = await enPrueba(async (tx) => {
      await quitar(tx, defensa, reemplazo);
      return medirMatriz(tx);
    });
    expect(distintos(filas)).toEqual(expect.arrayContaining(rojos));
  });

  test.each([VOLUMENES[1], VOLUMENES[4]])('cuerpo anterior, $nombre', async (volumen) => {
    const medido = await enPrueba(async (tx) => {
      await restaurarCuerpoAnterior(tx);
      return medirVolumen(tx, volumen);
    });
    expect(medido.correctos).toBe(true);
    // Aun con el mejor plan evalúa el permiso en cada libro propio; con el peor, en todos los de la base.
    expect(medido.repetida.permiso).toBeGreaterThanOrEqual(24);
    expect(medido.multitabla.permiso).toBeGreaterThan(0);
  });
});

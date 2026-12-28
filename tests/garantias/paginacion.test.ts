// R1.2c (#216): paginación de /movimientos y /bandeja. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import {
  consultarAlcanceLoteFudo, consultarBandeja, listarAsientos, listarAsientosPagina, TAMANO_PAGINA, type ActorOperacion, type FiltrosAsientos,
} from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

// Espía de la capa de datos: guarda la consulta exacta que manda el motor, para medirla y repetirla como otra persona.
const espia = vi.hoisted(() => ({
  consultas: null as { sql: string; parameters: readonly unknown[]; plan?: Nodo }[] | null, medir: false,
}));
vi.mock('../../packages/db/src/index', async (original) => {
  const db = await original<typeof import('../../packages/db/src/index')>();
  const comoUsuario: typeof db.comoUsuario = (usuario, operacion) => db.comoUsuario(usuario, async (tx) => {
    type Plugin = Parameters<typeof tx.withPlugin>[0];
    const vistas: Parameters<Plugin['transformQuery']>[0]['node'][] = [];
    const plugin: Plugin = {
      transformQuery: ({ node }) => { vistas.push(node); return node; },
      transformResult: async ({ result }) => result,
    };
    const respuesta = await operacion(espia.consultas ? tx.withPlugin(plugin) as typeof tx : tx);
    for (const nodo of vistas) {
      const compilada = tx.getExecutor().compileQuery(nodo, { queryId: randomUUID() });
      const { sql, parameters } = compilada;
      const consulta: NonNullable<typeof espia.consultas>[number] = { sql, parameters };
      if (espia.medir) {
        const { rows } = await tx.executeQuery({ ...compilada, sql: `explain (analyze, buffers, format json) ${sql}` });
        consulta.plan = (rows[0] as FilaPlan)['QUERY PLAN'][0].Plan;
      }
      espia.consultas!.push(consulta);
    }
    return respuesta;
  });
  return { ...db, comoUsuario };
});

type Nodo = {
  'Node Type': string; 'Subplan Name'?: string; 'Relation Name'?: string; 'Actual Rows': number; 'Actual Loops': number; 'Parent Relationship'?: string;
  'Shared Hit Blocks': number; 'Shared Read Blocks': number; Plans?: Nodo[];
};
type FilaPlan = { 'QUERY PLAN': { Plan: Nodo }[] };
const nodos = (n: Nodo): Nodo[] => [n, ...(n.Plans ?? []).flatMap(nodos)];

async function capturar<T>(medir: boolean, leer: () => Promise<T>) {
  espia.consultas = [];
  espia.medir = medir;
  try {
    const respuesta = await leer();
    return { respuesta, consultas: espia.consultas };
  } finally {
    espia.consultas = null;
    espia.medir = false;
  }
}

const ASIENTOS = 323;
const PENDIENTES = 123;
const CONFIRMADAS = 57;
const DE_OTRO_LIBRO = 3000;
const actor = (id: string): ActorOperacion => ({
  id, contexto: { actor_tipo: 'persona', canal: 'app' }, confirmarSegundoFactor: async () => {},
});
const hex = () => randomUUID().replaceAll('-', '').repeat(2);

let dueno: Sesion;
let ajeno: Sesion;
let sinVer: Sesion;
let libro: string;
let vacio: string;
let caja: string;
let gasto: string;
const sujetosPropios: string[] = [];

async function crearLibro(tx: TransaccionPrueba, nombre: string) {
  await tx`insert into public.usuarios (id) values (${dueno.id}) on conflict do nothing`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({
    sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app',
  })}, true)`;
  const [contrib] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo) values ('persona_humana') returning id`;
  const [sujeto] = await tx<{ id: string }[]>`
    insert into public.sujetos (nombre, tipo, clase, contribuyente_id)
    values (${nombre}, 'persona_humana', 'negocio', ${contrib.id}) returning id`;
  const [nuevo] = await tx<{ id: string }[]>`
    insert into public.libros (sujeto_id, nombre, fecha_arranque) values (${sujeto.id}, 'Negocio', '2026-10-01') returning id`;
  await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (${sujeto.id}, ${dueno.id}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
  await tx`select finperz_privado.cargar_plan_gastronomia(${nuevo.id}::uuid)`;
  return { sujeto: sujeto.id, libro: nuevo.id };
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`pag-dueno-${randomUUID()}@example.com`, true);
  ajeno = await entrar(`pag-ajeno-${randomUUID()}@example.com`, true);
  sinVer = await entrar(`pag-sin-ver-${randomUUID()}@example.com`, true);
  await conPostgres((bd) => bd.begin(async (tx) => {
    const lleno = await crearLibro(tx, 'Café Paginado');
    libro = lleno.libro;
    const sinMovimientos = await crearLibro(tx, 'Café Sin Movimientos');
    vacio = sinMovimientos.libro;
    sujetosPropios.push(lleno.sujeto, sinMovimientos.sujeto);
    await tx`insert into public.usuarios (id) values (${sinVer.id}), (${ajeno.id}) on conflict do nothing`;
    const cuentas = await tx<{ id: string; rol: string | null; tipo: string; imputable: boolean }[]>`
      select id, rol, tipo, imputable from public.cuentas where libro_id = ${libro} order by codigo`;
    caja = cuentas.find((c) => c.rol === 'caja')!.id;
    gasto = cuentas.find((c) => c.tipo === 'egreso' && c.imputable)!.id;
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
      values (${lleno.sujeto}, ${sinVer.id}, 'profesional', array[]::text[], 'contador')`;

    // Diez asientos por fecha (empates) y una fecha que no sigue al número: el último asiento es de octubre.
    await tx`insert into public.asientos (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      select ${libro}::uuid, g, case when g = ${ASIENTOS}::int then date '2026-10-31' else date '2026-11-01' + (g / 10) end,
        case when g % 2 = 0 then 'manual' else 'automatico' end,
        case when g % 3 = 0 then 'Compra de verdura ' else 'Venta del turno ' end || g, ${dueno.id}::uuid, 'persona', 'app'
      from generate_series(1, ${ASIENTOS}::int) g order by g desc`;
    await tx`insert into public.renglones (cuenta_id, asiento_id, orden, debe, haber, moneda)
      select case when r.orden = 1 then ${gasto}::uuid else ${caja}::uuid end, a.id, r.orden,
        case when r.orden = 1 then 100 + a.numero else 0 end, case when r.orden = 2 then 100 + a.numero else 0 end, 'ARS'
      from public.asientos a cross join (values (1), (2)) r(orden) where a.libro_id = ${libro}::uuid`;
    const [importacion] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libro}, 'fudo_gastos', ${hex()}, 'gastos-inventados.xlsx', ${caja}, 200, ${dueno.id}, 'persona', 'app') returning id`;
    const [persona] = await tx<{ id: string }[]>`
      insert into public.beneficiarios_retiros (sujeto_id, orden, nombre) values (${lleno.sujeto}, 1, 'Persona Inventada') returning id`;
    // Pendientes: 63 sin importación, con la misma fecha y línea (solo las desempata el id), y 60 de un archivo.
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, beneficiario_retiro_id)
      select ${libro}::uuid, case when g > 63 then ${importacion.id}::uuid end, case when g > 63 then g else 2 end,
        case when g > 63 then date '2026-11-01' + (g / 20) else date '2026-11-10' end,
        'Pendiente inventada ' || g, 'salida', 1000 + g, ${caja}::uuid, ${gasto}::uuid,
        case when g <= 63 then ${persona.id}::uuid end
      from generate_series(1, ${PENDIENTES}::int) g`;
    // Confirmadas y descartadas; una descartada es la fecha más alta y no debe mover el mes por defecto.
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, asiento_id)
      select ${libro}::uuid, ${importacion.id}::uuid, 1000 + a.numero, a.fecha, 'Confirmada inventada ' || a.numero, 'salida', 100 + a.numero,
        ${caja}::uuid, ${gasto}::uuid, a.id
      from public.asientos a where a.libro_id = ${libro}::uuid and a.numero <= ${CONFIRMADAS}::int`;
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, descartada, motivo_descarte)
      select ${libro}::uuid, ${importacion.id}::uuid, 2000 + g, date '2027-01-15', 'Descartada inventada ' || g, 'salida', 500,
        ${caja}::uuid, ${gasto}::uuid, true, 'Duplicada inventada'
      from generate_series(1, 9) g`;
    // Con estadísticas de tablas vacías, Postgres elige planes varias veces más lentos.
    await tx`analyze public.membresias, public.libros, public.cuentas, public.importaciones, public.asientos, public.renglones, public.propuestas`;
  }));
}, 60_000);

// El motor lee con su propia conexión, así que estos libros se guardan de verdad. Se borran siempre, también si algo falla:
// `libros_visibles_ids()` puede revisar todos los libros de la base y cada corrida haría más lenta a la siguiente (#227).
async function borrarLibrosPropios() {
  await conPostgres((bd) => bd.begin(async (tx) => {
    // Solo en esta transacción y solo lo creado acá: sin esto, los asientos no se pueden borrar.
    await tx`set local session_replication_role = replica`;
    const libros = tx`select id from public.libros where sujeto_id = any(${sujetosPropios}::uuid[])`;
    await tx`delete from public.propuestas where libro_id in (${libros})`;
    await tx`delete from public.renglones where asiento_id in (select id from public.asientos where libro_id in (${libros}))`;
    for (const tabla of ['conteos_stock', 'asientos', 'importaciones', 'pares_stock', 'terceros', 'cuentas']) {
      await tx`delete from ${tx(`public.${tabla}`)} where libro_id in (${libros})`;
    }
    for (const tabla of ['libros', 'beneficiarios_retiros', 'membresias', 'auditoria']) {
      await tx`delete from ${tx(`public.${tabla}`)} where sujeto_id = any(${sujetosPropios}::uuid[])`;
    }
    await tx`with borrados as (delete from public.sujetos where id = any(${sujetosPropios}::uuid[]) returning contribuyente_id)
      delete from public.contribuyentes where id in (select contribuyente_id from borrados)`;
  }));
}
afterAll(async () => {
  try {
    await borrarLibrosPropios();
  } finally {
    await liberarMotor();
  }
}, 30_000);

async function recorrerAsientos(filtros: object) {
  const primera = await listarAsientosPagina(actor(dueno.id), libro, filtros, undefined);
  const paginas = [primera];
  for (let p = 2; p <= primera.total_paginas; p += 1) paginas.push(await listarAsientosPagina(actor(dueno.id), libro, filtros, String(p)));
  return paginas;
}

test('Movimientos · las páginas concatenadas son el listado completo, con y sin filtros', async () => {
  const casos = [
    {}, { origen: 'manual' }, { cuenta_id: caja }, { texto: 'verdura' }, { desde: '2026-11-03', hasta: '2026-11-27' },
    { origen: 'automatico', texto: 'verdura', desde: '2026-11-02', cuenta_id: gasto }, { texto: 'nada que coincida' },
  ];
  for (const filtros of casos) {
    const completo = await listarAsientos(actor(dueno.id), libro, filtros);
    const paginas = await recorrerAsientos(filtros);
    const nombre = JSON.stringify(filtros);
    expect(paginas.flatMap((p) => p.asientos), nombre).toEqual(completo);
    expect(new Set(paginas.map((p) => p.total)), nombre).toEqual(new Set([completo.length]));
    expect(paginas, nombre).toHaveLength(Math.max(1, Math.ceil(completo.length / TAMANO_PAGINA)));
    // El mes del menú sale del último asiento del libro: ni de la página ni de los filtros.
    expect(new Set(paginas.map((p) => p.ultimo_mes)), nombre).toEqual(new Set(['2026-10']));
    for (const p of paginas.slice(0, -1)) expect(p.asientos, nombre).toHaveLength(TAMANO_PAGINA);
  }
  expect((await recorrerAsientos({}))[0]).toMatchObject({ total: ASIENTOS, total_paginas: 7, pagina: 1 });
});

test('Bandeja · las páginas concatenadas son el listado completo, también con empates sin importación', async () => {
  for (const [estado, total] of [['pendiente', PENDIENTES], ['confirmada', CONFIRMADAS]] as const) {
    const completo = await consultarBandeja(actor(dueno.id), libro, estado);
    expect(Object.keys(completo).sort()).toEqual(['pendientes_total', 'propuestas', 'ultimo_mes']);
    expect(completo.propuestas).toHaveLength(total);
    const paginas = [];
    for (let p = 1; p <= Math.ceil(total / TAMANO_PAGINA); p += 1) {
      paginas.push(await consultarBandeja(actor(dueno.id), libro, estado, { pagina: String(p) }));
    }
    expect(paginas.flatMap((p) => p.propuestas)).toEqual(completo.propuestas);
    for (const [i, p] of paginas.entries()) {
      expect(p).toMatchObject({
        pagina: i + 1, total, total_paginas: paginas.length, pendientes_total: PENDIENTES, ultimo_mes: '2026-11',
      });
    }
  }
  // Los empates totales (fecha, sin importación, línea) quedan ordenados por id.
  const { propuestas } = await consultarBandeja(actor(dueno.id), libro, 'pendiente');
  const empatadas = propuestas.filter((p) => p.importacion_id === null).map((p) => p.id);
  expect(empatadas).toHaveLength(63);
  expect(empatadas).toEqual([...empatadas].sort());
});

test('Páginas inválidas van a la 1 y las que se pasan, a la última con filas', async () => {
  const leer = async (pagina: unknown) => [
    (await listarAsientosPagina(actor(dueno.id), libro, {}, pagina)).pagina,
    (await consultarBandeja(actor(dueno.id), libro, 'pendiente', { pagina })).pagina,
  ];
  for (const mala of ['0', '-1', 'texto', '', '1.5', '2 or 1=1', undefined, null, ['2', '3'], 0, -4, NaN]) {
    expect(await leer(mala), String(mala)).toEqual([1, 1]);
  }
  // #222: con 200.000 cifras tampoco falla la base; se acota antes de mandarlo.
  for (const lejos of ['8', '2147483648', '99999999999999999999', '9'.repeat(200_000), 5000]) {
    expect(await leer(lejos), String(lejos).slice(0, 25)).toEqual([7, 3]);
  }
  expect(await leer(`${'0'.repeat(200_000)}2`)).toEqual([2, 2]);
  // @ts-expect-error #222: la página no es parte del tipo público de filtros (lo controla `pnpm typecheck`).
  const conPagina: FiltrosAsientos = { pagina: '2' };
  expect(() => listarAsientos(actor(dueno.id), libro, conPagina)).toThrow('pagina: no se admite este campo.');
  const ultima = await listarAsientosPagina(actor(dueno.id), libro, {}, '999');
  expect(ultima.asientos).toHaveLength(ASIENTOS % TAMANO_PAGINA);
  expect(ultima.total).toBe(ASIENTOS);
  expect((await consultarBandeja(actor(dueno.id), libro, 'pendiente', { pagina: '999' })).propuestas).toHaveLength(23);
  expect(await listarAsientosPagina(actor(dueno.id), vacio, {}, '3'))
    .toEqual({ asientos: [], total: 0, pagina: 1, total_paginas: 1, ultimo_mes: null });
  expect(await consultarBandeja(actor(dueno.id), vacio, 'pendiente', { pagina: '3' }))
    .toEqual({ propuestas: [], pendientes_total: 0, ultimo_mes: null, total: 0, pagina: 1, total_paginas: 1 });
});

// #227: con tablas chicas, Postgres elige leer `propuestas` entera o buscar por índice según el tamaño y las estadísticas
// del momento. Por eso no se mide lo que lee ese plan, sino lo que la consulta arma (igual con cualquier plan) y,
// aparte y con volumen, que alcance con buscar por índice los asientos de la página.
test('Con 323 asientos, renglones y propuestas se arman solo para los 50 de la página', async () => {
  const resumir = (plan: Nodo) => {
    const nodoCte = (nombre: string) => nodos(plan).find((n) => n['Subplan Name'] === `CTE ${nombre}`)!;
    return {
      cte: (nombre: string) => nodoCte(nombre)?.['Actual Rows'],
      // Filas que llegan a agruparse en cada lista: es resultado de la consulta, no del plan.
      armadas: (nombre: string) => nodoCte(nombre).Plans!.find((n) => n['Parent Relationship'] === 'Outer')!['Actual Rows'],
      leidas: (tabla: string) => nodos(plan).filter((n) => n['Relation Name'] === tabla)
        .reduce((suma, n) => suma + n['Actual Rows'] * n['Actual Loops'], 0),
      bloques: plan['Shared Hit Blocks'] + plan['Shared Read Blocks'],
    };
  };
  const medir = async (leer: () => Promise<unknown>) => {
    const { consultas } = await capturar(true, leer);
    const consulta = consultas.find((c) => c.sql.includes('origen_propuestas'))!;
    return { ...resumir(consulta.plan!), consulta };
  };
  // Los 50 asientos de la página 1 tienen propuesta confirmada; en total hay 57.
  const leerTodo = () => listarAsientos(actor(dueno.id), libro);
  const leerPagina = () => listarAsientosPagina(actor(dueno.id), libro, {}, '1');
  const completo = await medir(leerTodo);
  const pagina = await medir(leerPagina);
  expect(completo.cte('base')).toBe(ASIENTOS);
  expect(completo.armadas('rens')).toBe(ASIENTOS * 2);
  expect(completo.armadas('props')).toBe(CONFIRMADAS);
  expect(pagina.cte('filtrados')).toBe(ASIENTOS);
  expect(pagina.cte('base')).toBe(TAMANO_PAGINA);
  expect(pagina.armadas('rens')).toBe(TAMANO_PAGINA * 2);
  expect(pagina.armadas('props')).toBe(TAMANO_PAGINA);

  // El volumen, sus estadísticas y los caminos apagados viven en una transacción que siempre se deshace, también si algo falla.
  // Adentro solo se mide; se compara afuera para que una falla muestre su valor.
  const planes: Nodo[] = [];
  await enTransaccionDePrueba(async (tx) => {
    const otro = (await crearLibro(tx, 'Café Con Volumen')).libro;
    const [cuenta] = await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${otro} and rol = 'caja'`;
    await tx`set local session_replication_role = replica`;
    const [importacion] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${otro}, 'fudo_gastos', ${hex()}, 'volumen-inventado.xlsx', ${cuenta.id}, ${DE_OTRO_LIBRO}, ${dueno.id}, 'persona', 'app') returning id`;
    await tx`insert into public.asientos (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      select ${otro}::uuid, g, date '2026-11-01', 'manual', 'Volumen inventado', ${dueno.id}::uuid, 'persona', 'app'
      from generate_series(1, ${DE_OTRO_LIBRO}::int) g`;
    await tx`insert into public.renglones (cuenta_id, asiento_id, orden, debe, haber, moneda)
      select ${cuenta.id}::uuid, a.id, orden, 100 * (2 - orden), 100 * (orden - 1), 'ARS'
      from public.asientos a cross join generate_series(1, 2) orden where a.libro_id = ${otro}::uuid`;
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, asiento_id)
      select ${otro}::uuid, ${importacion.id}::uuid, a.numero + 1, a.fecha, 'Volumen inventado', 'salida', 100, ${cuenta.id}::uuid, ${cuenta.id}::uuid, a.id
      from public.asientos a where a.libro_id = ${otro}::uuid`;
    await tx`set local session_replication_role = origin`;
    await tx`analyze public.libros, public.cuentas, public.importaciones, public.asientos, public.renglones, public.propuestas`;
    // Se ve hasta dónde puede acotar la consulta, no qué le sale más barato al planificador.
    for (const forma of ['seqscan', 'hashjoin', 'mergejoin']) await tx.unsafe(`set local enable_${forma} = off`);
    // La consulta exacta del motor, con el mismo usuario y con RLS.
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    for (const { sql, parameters } of [completo.consulta, pagina.consulta]) {
      const [fila] = await tx.unsafe<FilaPlan[]>(`explain (analyze, buffers, format json) ${sql}`, parameters as never[]);
      planes.push(fila['QUERY PLAN'][0].Plan);
    }
  });
  const [acotado, acotada] = planes.map(resumir);
  expect(acotado.cte('base')).toBe(ASIENTOS);
  console.info(`EXPLAIN #216 · bloques leídos por índice: ${acotado.bloques} sin paginar, ${acotada.bloques} una página`);
  expect(acotada.leidas('renglones')).toBe(TAMANO_PAGINA * 2);
  expect(acotada.leidas('propuestas')).toBe(TAMANO_PAGINA);
  expect(acotada.bloques).toBeLessThan(acotado.bloques);
}, 30_000);

test('RLS · quien no puede ver el libro no recibe filas, totales, páginas ni mes', async () => {
  for (const persona of [ajeno, sinVer]) {
    for (const leer of [
      () => listarAsientosPagina(actor(persona.id), libro, {}, '2'),
      () => consultarBandeja(actor(persona.id), libro, 'pendiente', { pagina: '2' }),
      () => consultarAlcanceLoteFudo(actor(persona.id), libro, '2026-11'),
    ]) await expect(leer()).rejects.toMatchObject({ codigo: 'no_encontrado' });
  }

  // La consulta exacta de cada pantalla, repetida como otra persona: sin el chequeo del motor también da vacío.
  const { consultas } = await capturar(false, async () => {
    await listarAsientosPagina(actor(dueno.id), libro, {}, '2');
    await consultarBandeja(actor(dueno.id), libro, 'pendiente', { pagina: '2' });
  });
  const [mes, asientos, ...resto] = consultas;
  const bandeja = resto.at(-1)!;
  type Fila = { ultimo_mes?: string | null; ubicacion?: { total: number }; pendientes_total?: number; propuestas?: unknown[] };
  const repetir = (tx: TransaccionPrueba, c: { sql: string; parameters: readonly unknown[] }) =>
    tx.unsafe<Fila[]>(c.sql, c.parameters as never[]);
  await enTransaccionDePrueba(async (tx) => {
    for (const [persona, aal] of [[ajeno, 'aal2'], [sinVer, 'aal2'], [dueno, 'aal1']] as const) {
      await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'app' }, aal);
      expect(await repetir(tx, mes)).toHaveLength(0);
      expect(await repetir(tx, asientos)).toHaveLength(0);
      const filas = await repetir(tx, bandeja);
      if (filas.length > 0) expect(filas[0]).toMatchObject({ propuestas: [], pendientes_total: 0, ubicacion: { total: 0 }, ultimo_mes: null });
      await tx`reset role`;
    }
  });

  // Control negativo, revertido: sin RLS la misma consulta le entrega las filas y los totales a otra persona.
  await enTransaccionDePrueba(async (tx) => {
    for (const tabla of ['libros', 'asientos', 'renglones', 'propuestas', 'importaciones', 'cuentas']) {
      await tx.unsafe(`alter table public.${tabla} disable row level security`);
    }
    await comoUsuarioSQL(tx, ajeno.id, { actor_tipo: 'persona', canal: 'app' });
    expect((await repetir(tx, mes))[0].ultimo_mes).toBe('2026-10');
    const filas = await repetir(tx, asientos);
    expect(filas).toHaveLength(TAMANO_PAGINA);
    expect(filas[0].ubicacion?.total).toBe(ASIENTOS);
    expect((await repetir(tx, bandeja))[0]).toMatchObject({ pendientes_total: PENDIENTES, ubicacion: { total: PENDIENTES }, ultimo_mes: '2026-11' });
  });
});

// EERR 6c (#271): regla de falta asignar y ventas sin turno en Resultado, lectura, filtros, API/MCP y paginación.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const espia = vi.hoisted(() => ({ consultas: null as { sql: string; parameters: readonly unknown[] }[] | null }));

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
      espia.consultas!.push({ sql: compilada.sql, parameters: compilada.parameters });
    }
    return respuesta;
  });
  return { ...db, comoUsuario };
});

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { GET as listarAsientosApi } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarEstadoResultados, crearCredencialAsistente, ejecutarComando, esVentaSinTurno, faltaAsignarSucursal,
  listarAsientos, listarAsientosPagina, prepararCierre, UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import { conEstado, contexto, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

vi.setConfig({ testTimeout: 30_000 });
type Comando = Parameters<typeof ejecutarComando>[1];
type Sucursal = { id: string; nombre: string; activa: boolean };
type Turno = { id: string; nombre: string; activa: boolean };
type Dim = { sucursal_id?: string | null; turno_id?: string | null; comun_confirmado?: boolean; motivo_comun?: string };

let dueno: Sesion;
let actorDueno: UsuarioAutenticado;
const op = <T = Record<string, unknown>>(actor: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) =>
  ejecutarComando(actor, comando, clave, datos) as Promise<T>;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`falta-dueno-${randomUUID()}@example.com`, true);
  actorDueno = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
}, 60_000);
afterAll(liberarMotor);

async function crearLibro() {
  const { id: sujeto } = await op<{ id: string }>(actorDueno, 'crear_sujeto', {
    nombre: `Café Falta ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await op(actorDueno, 'cargar_plan_gastronomia', { libro_id: fila.id });
  const cuentas = Object.fromEntries((await conPostgres((bd) => bd<{ codigo: string; id: string }[]>`
    select codigo, id from public.cuentas where libro_id = ${fila.id}`)).map((c) => [c.codigo, c.id]));
  const centro = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: fila.id, nombre: 'Centro' });
  const norte = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: fila.id, nombre: 'Norte' });
  const manana = await op<Turno>(actorDueno, 'crear_turno', { libro_id: fila.id, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14 });
  const tarde = await op<Turno>(actorDueno, 'crear_turno', { libro_id: fila.id, nombre: 'Tarde', hora_desde: 14, hora_hasta: 22 });
  return { libro: fila.id, sujeto, cuentas, centro, norte, manana, tarde };
}
type Escenario = Awaited<ReturnType<typeof crearLibro>>;

async function mov(e: Escenario, fecha: string, motivo: string, codigo: string, dim?: Dim) {
  const alDebe = codigo.startsWith('5.') || codigo === '4.1.03';
  const renglones = alDebe
    ? [{ cuenta_id: e.cuentas[codigo], debe: '100000', ...dim }, { cuenta_id: e.cuentas['1.1.01.01'], haber: '100000' }]
    : [{ cuenta_id: e.cuentas['1.1.01.01'], debe: '100000' }, { cuenta_id: e.cuentas[codigo], haber: '100000', ...dim }];
  const asiento = await op<{ id: string; numero: number }>(actorDueno, 'registrar_asiento', {
    libro_id: e.libro, fecha, tipo: 'manual', motivo, renglones,
  });
  const [renglon] = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asiento.id} and c.codigo = ${codigo}`);
  return { ...asiento, renglonId: renglon.id };
}

async function capturar<T>(leer: () => Promise<T>) {
  espia.consultas = [];
  try { return { respuesta: await leer(), consultas: espia.consultas }; } finally { espia.consultas = null; }
}

test('una regla: Resultado, marcas, filtros sin asignar/sin turno, API y MCP', async () => {
  const e = await crearLibro();
  const ventaSin = await mov(e, '2026-11-02', 'Venta sin local ni turno', '4.1.01');
  const ventaCentro = await mov(e, '2026-11-03', 'Venta en Centro sin turno', '4.1.01', { sucursal_id: e.centro.id });
  const comun = await mov(e, '2026-11-04', 'Compra común inventada', '5.1.01', {
    comun_confirmado: true, motivo_comun: 'Compra común inventada',
  });
  const compraSin = await mov(e, '2026-11-05', 'Compra sin local', '5.1.01');
  await mov(e, '2026-11-06', 'Descartables sin local', '5.1.02');
  const comisiones = await mov(e, '2026-11-07', 'Comisiones sin local', '5.3.05');
  await mov(e, '2026-11-08', 'Administrativo sin local', '5.3.11');
  await mov(e, '2026-11-09', 'Venta asignada', '4.1.01', { sucursal_id: e.norte.id, turno_id: e.tarde.id });
  await mov(e, '2026-11-10', 'Compra asignada', '5.1.01', { sucursal_id: e.centro.id, turno_id: e.manana.id });

  const rango = { desde: '2026-11-01', hasta: '2026-11-30' };
  const lista = await listarAsientos(actorDueno, e.libro, rango);
  const porMotivo = (motivo: string) => lista.find((a) => a.motivo === motivo)!;
  const resultadoDe = (motivo: string) => porMotivo(motivo).renglones.find((r) => r.tipo_cuenta === 'ingreso' || r.tipo_cuenta === 'egreso')!;
  for (const asiento of lista) {
    for (const r of asiento.renglones) {
      expect(typeof r.falta_asignar_sucursal, `${asiento.motivo} ${r.codigo}`).toBe('boolean');
      expect(typeof r.venta_sin_turno, `${asiento.motivo} ${r.codigo}`).toBe('boolean');
      expect(r.falta_asignar_sucursal, `${asiento.motivo} ${r.codigo}`).toBe(faltaAsignarSucursal(r.renglon_resultado, r.sucursal_id, r.comun_confirmado, 2));
      expect(r.venta_sin_turno, `${asiento.motivo} ${r.codigo}`).toBe(esVentaSinTurno(r.renglon_resultado, r.turno_id, true));
    }
  }
  expect(resultadoDe('Venta sin local ni turno')).toMatchObject({ falta_asignar_sucursal: true, venta_sin_turno: true });
  expect(resultadoDe('Venta en Centro sin turno')).toMatchObject({ falta_asignar_sucursal: false, venta_sin_turno: true });
  expect(resultadoDe('Compra común inventada')).toMatchObject({ falta_asignar_sucursal: false, venta_sin_turno: false });
  expect(resultadoDe('Compra sin local')).toMatchObject({ falta_asignar_sucursal: true, venta_sin_turno: false });
  expect(resultadoDe('Descartables sin local')).toMatchObject({ falta_asignar_sucursal: false, venta_sin_turno: false });
  expect(resultadoDe('Comisiones sin local')).toMatchObject({ falta_asignar_sucursal: true, venta_sin_turno: false });
  expect(resultadoDe('Administrativo sin local')).toMatchObject({ falta_asignar_sucursal: false, venta_sin_turno: false });
  expect(resultadoDe('Venta asignada')).toMatchObject({ falta_asignar_sucursal: false, venta_sin_turno: false });
  expect(resultadoDe('Compra asignada')).toMatchObject({ falta_asignar_sucursal: false, venta_sin_turno: false });

  const col = (await consultarEstadoResultados(actorDueno, e.libro, { meses: ['2026-11'] })).meses[0];
  expect(col.avisos_codigos).toEqual(expect.arrayContaining(['falta_asignar_sucursal', 'ventas_sin_turno']));
  expect(col.avisos.find((a) => a.codigo === 'falta_asignar_sucursal')!.renglones)
    .toEqual(['4.1.01', '5.1.01', '5.3.05']);
  const avisoTurno = col.avisos.find((a) => a.codigo === 'ventas_sin_turno')!;
  expect(avisoTurno.importe_centavos).toBe('200000');

  const ids = (asientos: { id: string }[]) => asientos.map((a) => a.id).sort();
  const faltaIds = ids(await listarAsientos(actorDueno, e.libro, { ...rango, sucursal_id: 'sin_asignar' }));
  expect(faltaIds).toEqual(ids([ventaSin, compraSin, comisiones]));
  expect(faltaIds).not.toContain(comun.id);
  const turnoIds = ids(await listarAsientos(actorDueno, e.libro, { ...rango, turno_id: 'sin_turno' }));
  expect(turnoIds).toEqual(ids([ventaSin, ventaCentro]));
  expect(turnoIds).not.toContain(comun.id);
  expect(ids(await listarAsientos(actorDueno, e.libro, { ...rango, sucursal_id: 'sin_asignar', turno_id: 'sin_turno' })))
    .toEqual([ventaSin.id]);

  const apiFalta = await conEstado(listarAsientosApi(solicitud(dueno.token,
    `/libros/${e.libro}/asientos?desde=2026-11-01&hasta=2026-11-30&sucursal_id=sin_asignar`), contexto(e.libro)), 200) as { id: string }[];
  expect(ids(apiFalta)).toEqual(faltaIds);
  const apiTurno = await conEstado(listarAsientosApi(solicitud(dueno.token,
    `/libros/${e.libro}/asientos?desde=2026-11-01&hasta=2026-11-30&turno_id=sin_turno`), contexto(e.libro)), 200) as { id: string }[];
  expect(ids(apiTurno)).toEqual(turnoIds);

  const cred = await crearCredencialAsistente(actorDueno, randomUUID(), {
    sujeto_id: e.sujeto, nombre: 'Asistente Falta', dias: 7, segundo_factor: dueno.segundoFactor(),
  });
  if (!('token' in cred)) throw new Error('Se esperaba el token MCP.');
  const llamarMcp = async (filtro: object) => (await mcp(new Request('http://127.0.0.1:3000/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${cred.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'listar_asientos', arguments: { datos: { libro_id: e.libro, ...rango, ...filtro } },
    } }),
  }))).json();
  const mcpFalta = await llamarMcp({ sucursal_id: 'sin_asignar' });
  expect(mcpFalta.result.isError).not.toBe(true);
  expect(ids(mcpFalta.result.structuredContent.resultado as { id: string }[])).toEqual(faltaIds);
  const mcpTurno = await llamarMcp({ turno_id: 'sin_turno' });
  expect(mcpTurno.result.isError).not.toBe(true);
  expect(ids(mcpTurno.result.structuredContent.resultado as { id: string }[])).toEqual(turnoIds);
});

test('mes cerrado usa la foto y un solo local activo no marca falta asignar', async () => {
  const e = await crearLibro();
  const ventaEne = await mov(e, '2026-01-05', 'Venta enero sin local', '4.1.01');
  const preparado = await prepararCierre(actorDueno, randomUUID(), {
    libro_id: e.libro, mes: '2026-01', resultado_control: 'ok',
  }) as { id: string };
  await aprobarCierre(actorDueno, randomUUID(), preparado.id, { segundo_factor: dueno.segundoFactor() });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: e.norte.id, activa: false });
  const ventaFeb = await mov(e, '2026-02-05', 'Venta febrero sin local', '4.1.01');

  const resultado = (motivo: string, desde: string, hasta: string) => listarAsientos(actorDueno, e.libro, { desde, hasta })
    .then((asientos) => asientos.find((a) => a.motivo === motivo)!.renglones.find((r) => r.tipo_cuenta === 'ingreso')!);
  expect((await resultado('Venta enero sin local', '2026-01-01', '2026-01-31')).falta_asignar_sucursal).toBe(true);
  expect((await resultado('Venta febrero sin local', '2026-02-01', '2026-02-28')).falta_asignar_sucursal).toBe(false);
  expect((await resultado('Venta febrero sin local', '2026-02-01', '2026-02-28')).venta_sin_turno).toBe(true);

  expect((await listarAsientos(actorDueno, e.libro, { desde: '2026-01-01', hasta: '2026-01-31', sucursal_id: 'sin_asignar' })).map((a) => a.id))
    .toEqual([ventaEne.id]);
  expect(await listarAsientos(actorDueno, e.libro, { desde: '2026-02-01', hasta: '2026-02-28', sucursal_id: 'sin_asignar' })).toEqual([]);
  expect((await listarAsientos(actorDueno, e.libro, { desde: '2026-02-01', hasta: '2026-02-28', turno_id: 'sin_turno' })).map((a) => a.id))
    .toEqual([ventaFeb.id]);

  const oct = (await consultarEstadoResultados(actorDueno, e.libro, { meses: ['2026-01'] })).meses[0];
  const nov = (await consultarEstadoResultados(actorDueno, e.libro, { meses: ['2026-02'] })).meses[0];
  expect(oct.avisos_codigos).toContain('falta_asignar_sucursal');
  expect(nov.avisos_codigos).not.toContain('falta_asignar_sucursal');
  expect(nov.avisos_codigos).toContain('ventas_sin_turno');
});

async function comprobarMes(libro: string, mes: string) {
  const [anio, numero] = mes.split('-').map(Number);
  const ultimo = new Date(Date.UTC(anio, numero, 0)).getUTCDate();
  const rango = { desde: `${mes}-01`, hasta: `${mes}-${String(ultimo).padStart(2, '0')}` };
  const col = (await consultarEstadoResultados(actorDueno, libro, { meses: [mes] })).meses[0];
  const todos = await listarAsientos(actorDueno, libro, rango);
  for (const asiento of todos) for (const r of asiento.renglones) {
    expect(typeof r.falta_asignar_sucursal, `${mes} ${asiento.motivo} ${r.codigo}`).toBe('boolean');
    expect(typeof r.venta_sin_turno, `${mes} ${asiento.motivo} ${r.codigo}`).toBe('boolean');
  }
  const porFalta = await listarAsientos(actorDueno, libro, { ...rango, sucursal_id: 'sin_asignar' });
  const porTurno = await listarAsientos(actorDueno, libro, { ...rango, turno_id: 'sin_turno' });
  const ids = (asientos: { id: string }[]) => asientos.map((a) => a.id).sort();
  expect(ids(porFalta), `${mes} filtro contra marcas`).toEqual(
    ids(todos.filter((a) => a.renglones.some((r) => r.falta_asignar_sucursal))),
  );
  expect(ids(porTurno), `${mes} filtro contra marcas`).toEqual(
    ids(todos.filter((a) => a.renglones.some((r) => r.venta_sin_turno))),
  );
  const avisoFalta = col.avisos.find((a) => a.codigo === 'falta_asignar_sucursal');
  const cuentasFalta = [...new Set(porFalta.flatMap((a) => a.renglones
    .filter((r) => r.falta_asignar_sucursal).map((r) => r.codigo)))].sort();
  expect(cuentasFalta, `${mes} cuentas contra aviso`).toEqual(avisoFalta ? avisoFalta.renglones : []);
  const avisoTurno = col.avisos.find((a) => a.codigo === 'ventas_sin_turno');
  const importeTurno = porTurno.flatMap((a) => a.renglones.filter((r) => r.venta_sin_turno))
    .reduce((suma, r) => suma + BigInt(r.haber_centavos) - BigInt(r.debe_centavos), 0n);
  expect(importeTurno.toString(), `${mes} importe contra aviso`).toBe(avisoTurno ? avisoTurno.importe_centavos : '0');
  return { col, todos, porFalta, porTurno };
}

test('reversas: el par del mismo mes no marca ni filtra; en otro mes aparecen los dos', async () => {
  const e = await crearLibro();
  const ventaPar = await mov(e, '2026-03-02', 'Venta sin local ni turno con reversa del mismo mes', '4.1.01');
  const reversaPar = await op<{ id: string }>(actorDueno, 'revertir_asiento', {
    asiento_id: ventaPar.id, fecha: '2026-03-03', motivo: 'Reversa del mismo mes',
  });
  const marzo = await comprobarMes(e.libro, '2026-03');
  expect(marzo.col.avisos_codigos).not.toContain('falta_asignar_sucursal');
  expect(marzo.col.avisos_codigos).not.toContain('ventas_sin_turno');
  expect(marzo.todos.map((a) => a.id).sort()).toEqual([ventaPar.id, reversaPar.id].sort());
  expect(marzo.porFalta).toEqual([]);
  expect(marzo.porTurno).toEqual([]);
  for (const a of marzo.todos) for (const r of a.renglones) {
    expect(r.falta_asignar_sucursal, `${a.motivo} ${r.codigo}`).toBe(false);
    expect(r.venta_sin_turno, `${a.motivo} ${r.codigo}`).toBe(false);
  }

  const ventaOtroMes = await mov(e, '2026-04-02', 'Venta sin local ni turno con reversa en mayo', '4.1.01');
  const reversaOtroMes = await op<{ id: string }>(actorDueno, 'revertir_asiento', {
    asiento_id: ventaOtroMes.id, fecha: '2026-05-03', motivo: 'Reversa en otro mes',
  });
  const abril = await comprobarMes(e.libro, '2026-04');
  expect(abril.col.avisos_codigos).toEqual(expect.arrayContaining(['falta_asignar_sucursal', 'ventas_sin_turno']));
  expect(abril.porFalta.map((a) => a.id)).toEqual([ventaOtroMes.id]);
  expect(abril.porTurno.map((a) => a.id)).toEqual([ventaOtroMes.id]);
  expect(abril.porFalta[0].renglones.find((r) => r.codigo === '4.1.01'))
    .toMatchObject({ falta_asignar_sucursal: true, venta_sin_turno: true });
  const mayo = await comprobarMes(e.libro, '2026-05');
  expect(mayo.col.avisos_codigos).toEqual(expect.arrayContaining(['falta_asignar_sucursal', 'ventas_sin_turno']));
  expect(mayo.porFalta.map((a) => a.id)).toEqual([reversaOtroMes.id]);
  expect(mayo.porTurno.map((a) => a.id)).toEqual([reversaOtroMes.id]);
  expect(mayo.porFalta[0].renglones.find((r) => r.codigo === '4.1.01'))
    .toMatchObject({ falta_asignar_sucursal: true, venta_sin_turno: true });
});

test('deducción, asiento mixto y todos los renglones booleanos, Caja y cuenta sin renglón', async () => {
  const e = await crearLibro();
  const [propia] = await conPostgres(async (bd) => {
    const [creada] = await bd<{ id: string }[]>`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
      select ${e.libro}::uuid, id, '5.3.99', 'Cuenta sin renglón inventada', 'egreso', 'deudora', 'ARS', true
      from public.cuentas where libro_id = ${e.libro}::uuid and codigo = '5.3'
      returning id`;
    const [actualizada] = await bd<{ id: string; renglon_resultado: string | null }[]>`
      update public.cuentas set renglon_resultado = null where id = ${creada.id}
      returning id, renglon_resultado`;
    return [actualizada];
  });
  expect(propia.renglon_resultado).toBeNull();
  e.cuentas['5.3.99'] = propia.id;

  const deduccion = await mov(e, '2026-07-04', 'Deducción de apps sin local ni turno', '4.1.03');
  const julio = await comprobarMes(e.libro, '2026-07');
  expect(julio.col.avisos.find((a) => a.codigo === 'falta_asignar_sucursal')!.renglones).toEqual(['4.1.03']);
  expect(julio.col.avisos.find((a) => a.codigo === 'ventas_sin_turno')!.importe_centavos).toBe('-100000');
  expect(julio.porFalta.map((a) => a.id)).toEqual([deduccion.id]);
  expect(julio.porTurno.map((a) => a.id)).toEqual([deduccion.id]);
  expect(julio.porFalta[0].renglones.find((r) => r.codigo === '4.1.03'))
    .toMatchObject({ falta_asignar_sucursal: true, venta_sin_turno: true });

  const mixto = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: e.libro, fecha: '2026-08-05', tipo: 'manual', motivo: 'Venta asignada y mercadería sin local',
    renglones: [
      { cuenta_id: e.cuentas['5.1.01'], debe: '100000' },
      { cuenta_id: e.cuentas['4.1.01'], haber: '100000', sucursal_id: e.centro.id, turno_id: e.manana.id },
    ],
  });
  const agosto = await comprobarMes(e.libro, '2026-08');
  expect(agosto.col.avisos.find((a) => a.codigo === 'falta_asignar_sucursal')!.renglones).toEqual(['5.1.01']);
  expect(agosto.col.avisos_codigos).not.toContain('ventas_sin_turno');
  expect(agosto.porFalta.map((a) => a.id)).toEqual([mixto.id]);
  expect(agosto.porTurno).toEqual([]);
  expect(agosto.porFalta[0].renglones.find((r) => r.codigo === '5.1.01'))
    .toMatchObject({ falta_asignar_sucursal: true, venta_sin_turno: false });
  expect(agosto.porFalta[0].renglones.find((r) => r.codigo === '4.1.01'))
    .toMatchObject({ falta_asignar_sucursal: false, venta_sin_turno: false });

  const sinRenglon = await mov(e, '2026-10-04', 'Cuenta sin renglón sin local', '5.3.99');
  const octubre = await comprobarMes(e.libro, '2026-10');
  expect(octubre.porFalta).toEqual([]);
  expect(octubre.porTurno).toEqual([]);
  const filaSinRenglon = octubre.todos.find((a) => a.id === sinRenglon.id)!;
  for (const r of filaSinRenglon.renglones) {
    expect(r.falta_asignar_sucursal, r.codigo).toBe(false);
    expect(r.venta_sin_turno, r.codigo).toBe(false);
  }
  expect(filaSinRenglon.renglones.find((r) => r.codigo === '1.1.01.01')).toMatchObject({
    renglon_resultado: null, falta_asignar_sucursal: false, venta_sin_turno: false,
  });
  expect(filaSinRenglon.renglones.find((r) => r.codigo === '5.3.99')).toMatchObject({
    renglon_resultado: null, falta_asignar_sucursal: false, venta_sin_turno: false,
  });
});

test('paginación y totales del filtro en dos consultas fijas', async () => {
  const e = await crearLibro();
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.asientos (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      select ${e.libro}::uuid, 1000 + g, '2026-11-10'::date, 'manual', 'Venta filtrada ' || g,
        ${actorDueno.id}::uuid, 'persona', 'app' from generate_series(1, 52) g`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      select a.id, 1, ${e.cuentas['1.1.01.01']}::uuid, 1000, 0, 'ARS' from public.asientos a
        where a.libro_id = ${e.libro}::uuid and a.motivo like 'Venta filtrada %'
      union all
      select a.id, 2, ${e.cuentas['4.1.01']}::uuid, 0, 1000, 'ARS' from public.asientos a
        where a.libro_id = ${e.libro}::uuid and a.motivo like 'Venta filtrada %'`;
  }));
  const rango = { desde: '2026-11-01', hasta: '2026-11-30' };
  const porFalta = await capturar(() => listarAsientosPagina(actorDueno, e.libro, { ...rango, sucursal_id: 'sin_asignar' }, undefined));
  expect(porFalta.consultas).toHaveLength(2);
  expect(porFalta.respuesta).toMatchObject({ total: 52, pagina: 1, total_paginas: 2 });
  expect(porFalta.respuesta.asientos).toHaveLength(50);
  const segunda = await capturar(() => listarAsientosPagina(actorDueno, e.libro, { ...rango, sucursal_id: 'sin_asignar' }, '2'));
  expect(segunda.consultas).toHaveLength(2);
  expect(segunda.respuesta.asientos).toHaveLength(2);
  const completo = await listarAsientos(actorDueno, e.libro, { ...rango, sucursal_id: 'sin_asignar' });
  expect([...porFalta.respuesta.asientos, ...segunda.respuesta.asientos].map((a) => a.id)).toEqual(completo.map((a) => a.id));
  const porTurno = await capturar(() => listarAsientosPagina(actorDueno, e.libro, { ...rango, turno_id: 'sin_turno' }, undefined));
  expect(porTurno.consultas).toHaveLength(2);
  expect(porTurno.respuesta).toMatchObject({ total: 52, total_paginas: 2 });
});

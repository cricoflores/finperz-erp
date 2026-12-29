// #296 · Plan de cuentas A: cuentas mínimas protegidas, reactivar y desactivar cuentas de resultado.
// Datos 100% inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { GET as listarCuentasApi, POST as cargarPlanApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { DELETE as borrarCuentaApi, GET as detalleCuentaApi, PATCH as desactivarCuentaApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/route';
import { POST as reactivarCuentaApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/reactivar/route';
import { PUT as renombrarCuentaApi } from '../../apps/web/app/api/v1/cuentas/[id]/nombre/route';
import { POST as credencialApi } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { operarEnApp, herramientasMcp } from '../../apps/web/app/operaciones';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarCuenta, consultarEstadoResultados, consultarPlanCuentas, consultarResultadoMes, ejecutarComando,
  prepararCierre, registrarAsiento, registrarCotizacion, UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor,
  solicitud, type Sesion,
} from './entorno';

type Comando = Parameters<typeof ejecutarComando>[1];
const enRojo = { name: 'AssertionError' };
const MINIMAS = [
  '1.1.01.01', '1.1.01.06', '1.1.01.07', '1.1.05.02', '1.1.06.01', '2.1.02', '2.1.03.01',
  '2.1.06.01', '3.1.01', '3.1.02', '3.1.02.01', '3.2.01', '5.1.01', '5.5.03', '5.6.01', '5.6.02',
];
const ROLES_PROTEGIDAS = [
  '1.1.01.03', '1.1.03.01', '1.1.04', '1.1.05', '1.1.05.01', '1.1.05.07', '1.2.02',
  '2.1.01.01', '2.1.06.03', '2.1.06.04', '4.1.01', '4.1.02', '4.1.03', '5.2.01', '5.3.09',
];
let dueno: Sesion;
let lector: Sesion;
let tercero: Sesion;
let actorDueno: UsuarioAutenticado;
let actorLector: UsuarioAutenticado;
let actorTercero: UsuarioAutenticado;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`pc-dueno-${randomUUID()}@example.com`, true);
  lector = await entrar(`pc-lector-${randomUUID()}@example.com`, true);
  tercero = await entrar(`pc-tercero-${randomUUID()}@example.com`, true);
  actorDueno = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorLector = await UsuarioAutenticado.desdeToken(lector.token, 'app');
  actorTercero = await UsuarioAutenticado.desdeToken(tercero.token, 'app');
}, 90_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(actor: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) {
  return ejecutarComando(actor, comando, clave, datos) as Promise<T>;
}

async function crearLibro(nombre = `Empresa ${randomUUID().slice(0, 8)}`, desde = '2026-01-01') {
  const { id: sujeto } = await op<{ id: string }>(actorDueno, 'crear_sujeto', {
    nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde,
  });
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await conEstado(cargarPlanApi(solicitud(dueno.token, `/libros/${fila.id}/cuentas`, 'POST'), contexto(fila.id)), 201);
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${fila.id}`);
  return { sujeto, libro: fila.id, cuentas: Object.fromEntries(filas.map((c) => [c.codigo, c.id])) as Record<string, string> };
}

async function agregarMiembro(sujeto: string, usuarioId: string) {
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${usuarioId}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${sujeto}, ${usuarioId}, 'lectura', array['ver'])`;
  });
}

async function crearGasto(libro: string, padre: string, nombre: string) {
  return op<{ id: string; codigo: string; nombre: string }>(actorDueno, 'crear_cuenta', { cuenta_id: padre, nombre });
}

async function asiento(libro: string, fecha: string, renglones: object[]) {
  return op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo: 'Asiento inventado #296', renglones,
  });
}

function desactivarApi(sesion: Sesion, libro: string, cuenta: string, clave = randomUUID()) {
  return desactivarCuentaApi(solicitud(sesion.token, `/libros/${libro}/cuentas/${cuenta}`, 'PATCH', undefined, clave),
    { params: Promise.resolve({ id: libro, cuentaId: cuenta }) });
}

function reactivarApi(sesion: Sesion, libro: string, cuenta: string, clave = randomUUID()) {
  return reactivarCuentaApi(solicitud(sesion.token, `/libros/${libro}/cuentas/${cuenta}/reactivar`, 'POST', undefined, clave),
    { params: Promise.resolve({ id: libro, cuentaId: cuenta }) });
}

function renombrarApi(sesion: Sesion, cuenta: string, nombre: string) {
  return renombrarCuentaApi(solicitud(sesion.token, `/cuentas/${cuenta}/nombre`, 'PUT', { nombre }), contexto(cuenta));
}

function borrarApi(sesion: Sesion, libro: string, cuenta: string) {
  return borrarCuentaApi(solicitud(sesion.token, `/libros/${libro}/cuentas/${cuenta}`, 'DELETE'),
    { params: Promise.resolve({ id: libro, cuentaId: cuenta }) });
}

async function cambiarFuncion(tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0], firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

async function enSql(tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0], comando: string, datos: object) {
  return tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
}

async function cerrarMes(libro: string, mes: string) {
  const { id } = await prepararCierre(actorDueno, randomUUID(), { libro_id: libro, mes, resultado_control: 'ok' }) as { id: string };
  await aprobarCierre(actorDueno, randomUUID(), id, { segundo_factor: dueno.segundoFactor() });
}

async function crearPersonal() {
  const persona = await entrar(`pc-personal-${randomUUID()}@example.com`, true);
  const actor = await UsuarioAutenticado.desdeToken(persona.token, 'app');
  await op(actor, 'responder_vos', { nombre: 'Persona Inventada' });
  await op(actor, 'responder_finanzas', {
    lleva_finanzas_personales: true,
    cuentas_personales: [{ tipo: 'banco', nombre: 'Banco Personal Inventado' }],
    uso_mixto: [],
  });
  const init = await op<{ libro_id: string }>(actor, 'inicializar_mis_finanzas', {});
  await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${init.libro_id}`);
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${init.libro_id}`);
  return { persona, actor, libro: init.libro_id, cuentas: Object.fromEntries(filas.map((c) => [c.codigo, c.id])) as Record<string, string> };
}

async function esperarBloqueo(pid: number) {
  await expect.poll(async () => conPostgres(async (bd) => {
    const [{ n }] = await bd<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity a where ${pid} = any(pg_blocking_pids(a.pid))`;
    return n;
  }), { timeout: 10_000 }).toBeGreaterThan(0);
}

type TxSql = Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0];
type Cruce = { libro: string; importacion: string; propuesta: string; gasto2: string; huella: string };

async function prepararCruce(): Promise<Cruce> {
  const { libro, cuentas } = await crearLibro();
  const caja = cuentas['1.1.01.01'];
  const gasto1 = await crearGasto(libro, cuentas['5.3'], 'Gasto inicial cruce inventado');
  const gasto2 = await crearGasto(libro, cuentas['5.3'], 'Gasto final cruce inventado');
  const datos = await conPostgres((bd) => bd.begin(async (tx) => {
    const [{ id: importacion }] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, filas, importado_por, actor_tipo, canal)
      values (${libro}, 'planilla_generica', ${randomUUID().replaceAll('-', '').repeat(2)}, 'cruce.csv', 1,
        ${dueno.id}, 'persona', 'app') returning id`;
    const [{ id: propuesta }] = await tx<{ id: string }[]>`
      insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
      values (${libro}, ${importacion}, 2, '2026-02-10', 'Cruce de lotes inventado', 'salida', 1000, ${caja}, ${gasto1.id})
      returning id`;
    const [{ huella }] = await tx<{ huella: string }[]>`
      select md5(jsonb_agg(jsonb_build_array(p.id, ${gasto2.id}::uuid, p.sucursal_id, p.turno_id,
        p.comun_confirmado, p.motivo_comun) order by p.id)::text) as huella
      from public.propuestas p join public.importaciones i on i.id = p.importacion_id
      where p.libro_id = ${libro} and p.importacion_id = ${importacion}
        and p.estado = 'pendiente' and not p.descartada and i.libro_id = ${libro} and i.formato = 'planilla_generica'`;
    return { importacion, propuesta, huella };
  }));
  return { libro, ...datos, gasto2: gasto2.id };
}

async function correrCruce(datos: Cruce) {
  let soltarA!: () => void;
  const esperaA = new Promise<void>((r) => { soltarA = r; });
  let listaA!: () => void;
  const esperaListaA = new Promise<void>((r) => { listaA = r; });
  let pidA = 0;
  const tareaA = conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    pidA = pid;
    await tx`select 1 from public.propuestas where id = ${datos.propuesta} for update`;
    await comoUsuarioSQL(tx as TxSql, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    listaA(); await esperaA;
    await enSql(tx as TxSql, 'corregir_propuesta', { propuesta_id: datos.propuesta, contrapartida_id: datos.gasto2 });
  }));
  await esperaListaA;

  let pidB = 0;
  const tareaB = conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    pidB = pid;
    await comoUsuarioSQL(tx as TxSql, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx as TxSql, 'guardar_y_confirmar_lote_planilla', {
      libro_id: datos.libro, importacion_id: datos.importacion, huella: datos.huella, asignaciones: [],
    });
  }));
  const resultados = Promise.allSettled([tareaA, tareaB]);
  let errorEspera: unknown;
  try {
    await expect.poll(async () => conPostgres(async (bd) => {
      const [{ n }] = await bd<{ n: number }[]>`
        select count(*)::int as n from pg_stat_activity a
        where a.pid = ${pidB} and ${pidA} = any(pg_blocking_pids(a.pid))`;
      return n;
    }), { timeout: 10_000 }).toBeGreaterThan(0);
  } catch (error) {
    errorEspera = error;
  }
  soltarA();
  const [a, b] = await resultados;
  if (errorEspera) throw errorEspera;
  return { a, b };
}

test('mínimas: plan base de negocio, backfill sin revertir estados y R1b intacto', async () => {
  const { sujeto, libro, cuentas } = await crearLibro();
  const datos = await conPostgres(async (bd) => {
    const minimas = await bd<{ codigo: string }[]>`
      select codigo from finperz_privado.plan_base where plan = 'negocio' and es_minima order by codigo`;
    const personal = await bd<{ n: number }[]>`
      select count(*)::int as n from finperz_privado.plan_base where plan = 'personal' and es_minima`;
    const cuentasMin = await bd<{ codigo: string }[]>`
      select codigo from public.cuentas where libro_id = ${libro} and es_minima order by codigo`;
    return { minimas: minimas.map((m) => m.codigo), personal: personal[0].n, cuentasMin: cuentasMin.map((c) => c.codigo) };
  });
  expect(datos.minimas).toEqual(MINIMAS);
  expect(datos.personal).toBe(0);
  expect(datos.cuentasMin).toEqual(MINIMAS);

  const lista = await conEstado(listarCuentasApi(solicitud(dueno.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as {
    id: string; codigo: string; es_base: boolean; nombre_original: string | null; subcuentas: string | null; es_minima: boolean;
  }[];
  expect(lista.find((c) => c.codigo === '1.1.01.01')).toMatchObject({
    es_base: true, nombre_original: 'Efectivo en poder (caja)', subcuentas: 'no', es_minima: true,
  });
  expect(lista.find((c) => c.codigo === '5.3.01')).toMatchObject({ es_base: true, es_minima: false });
  const detalle = await conEstado(detalleCuentaApi(solicitud(dueno.token, `/libros/${libro}/cuentas/${cuentas['1.1.01.01']}`),
    { params: Promise.resolve({ id: libro, cuentaId: cuentas['1.1.01.01'] }) }), 200);
  expect(detalle).toMatchObject({ codigo: '1.1.01.01', es_minima: true, es_base: true, subcuentas: 'no' });
  expect(await consultarCuenta(actorDueno, libro, cuentas['1.1.01.01'])).toMatchObject({ es_minima: true });

  // Backfill sobre un libro previo: marca las mínimas y conserva nombre y estado actuales.
  const migracion = readFileSync(new URL('../../supabase/migrations/20261224180000_plan_cuentas_minimas_reactivar.sql', import.meta.url), 'utf8');
  const backfill = /update public\.cuentas c set es_minima = true[\s\S]*?;/.exec(migracion)?.[0];
  expect(backfill, 'backfill en la migración').toBeDefined();
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set es_minima = false where libro_id = ${libro}`;
    await tx`update public.cuentas set nombre = 'Caja renombrada antes' where libro_id = ${libro} and codigo = '1.1.01.01'`;
    await tx`update public.cuentas set activa = false where libro_id = ${libro} and codigo = '5.3.01'`;
    await tx.unsafe(backfill!);
    const filas = await tx`select codigo, es_minima, nombre, activa from public.cuentas
      where libro_id = ${libro} and codigo in ('1.1.01.01', '1.1.01.06', '5.3.01') order by codigo`;
    expect(filas).toEqual([
      { codigo: '1.1.01.01', es_minima: true, nombre: 'Caja renombrada antes', activa: true },
      { codigo: '1.1.01.06', es_minima: true, nombre: 'Saldos a liquidar', activa: true },
      { codigo: '5.3.01', es_minima: false, nombre: 'Alquiler', activa: false },
    ]);
  });

  // R1b: el libro personal no recibe marcas mínimas y crear_cuenta_personal sigue funcionando.
  const persona = await entrar(`pc-personal-${randomUUID()}@example.com`, true);
  const actorPersonal = await UsuarioAutenticado.desdeToken(persona.token, 'app');
  await op(actorPersonal, 'responder_vos', { nombre: 'Persona Inventada' });
  await op(actorPersonal, 'responder_finanzas', {
    lleva_finanzas_personales: true,
    cuentas_personales: [{ tipo: 'banco', nombre: 'Banco Personal Inventado' }, { tipo: 'billetera', nombre: 'Billetera Personal Inventada' }],
    uso_mixto: [],
  });
  const init = await op<{ libro_id: string }>(actorPersonal, 'inicializar_mis_finanzas', {});
  const nueva = await op<{ id: string; nombre: string }>(actorPersonal, 'crear_cuenta_personal', {
    libro_id: init.libro_id, tipo_cuenta: 'bancos', nombre: 'Banco Nuevo Inventado', moneda: 'ARS',
  });
  expect(nueva.nombre).toBe('Banco Nuevo Inventado');
  const [personal] = await conPostgres((bd) => bd<{ minimas: number; total: number }[]>`
    select count(*) filter (where es_minima)::int as minimas, count(*)::int as total
    from public.cuentas where libro_id = ${init.libro_id}`);
  expect(personal.minimas).toBe(0);
  expect(personal.total).toBeGreaterThan(0);
  expect(sujeto).toBeTruthy();
});

test('plan personal intacto: desactiva mínima, cuenta con rol y egreso compensado; con saldo da 23514', async () => {
  const { persona, actor, libro, cuentas } = await crearPersonal();
  const estaActiva = async (cuenta: string) => (await conPostgres((bd) => bd<{ activa: boolean }[]>`
    select activa from public.cuentas where id = ${cuenta}`))[0].activa;

  await op(actor, 'desactivar_cuenta', { libro_id: libro, cuenta_id: cuentas['5.1.01'] });
  expect(await estaActiva(cuentas['5.1.01'])).toBe(false);
  await op(actor, 'desactivar_cuenta', { libro_id: libro, cuenta_id: cuentas['4.1.01'] });
  expect(await estaActiva(cuentas['4.1.01'])).toBe(false);

  const efectivo = cuentas['1.1.01.01'];
  const vivienda = cuentas['5.1.02'];
  await op(actor, 'registrar_asiento', {
    libro_id: libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Gasto personal inventado',
    renglones: [{ cuenta_id: vivienda, debe: '1000' }, { cuenta_id: efectivo, haber: '1000' }],
  });
  await op(actor, 'registrar_asiento', {
    libro_id: libro, fecha: '2026-02-11', tipo: 'manual', motivo: 'Compensación personal inventada',
    renglones: [{ cuenta_id: efectivo, debe: '1000' }, { cuenta_id: vivienda, haber: '1000' }],
  });
  await op(actor, 'desactivar_cuenta', { libro_id: libro, cuenta_id: vivienda });
  expect(await estaActiva(vivienda)).toBe(false);

  const servicios = cuentas['5.1.03'];
  await op(actor, 'registrar_asiento', {
    libro_id: libro, fecha: '2026-02-12', tipo: 'manual', motivo: 'Servicio personal inventado',
    renglones: [{ cuenta_id: servicios, debe: '500' }, { cuenta_id: efectivo, haber: '500' }],
  });
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'desactivar_cuenta', { libro_id: libro, cuenta_id: servicios })))
      .rejects.toMatchObject({ code: '23514', constraint_name: 'cuentas_saldo_cero_al_desactivar' });
  });
  expect(await estaActiva(servicios)).toBe(true);
});

test('mínimas y cuentas base con rol: base y comandos bloquean, con controles negativos', async () => {
  const { libro, cuentas } = await crearLibro();
  const caja = cuentas['1.1.01.01'];
  const ventas = cuentas['4.1.01'];
  const deudasSocios = cuentas['2.1.06.03'];

  const conRol = await conPostgres((bd) => bd<{ codigo: string }[]>`
    select codigo from finperz_privado.plan_base
    where plan = 'negocio' and semilla and rol is not null and not es_minima order by codigo`);
  expect(conRol.map((c) => c.codigo)).toEqual(ROLES_PROTEGIDAS);

  expect((await conEstado(renombrarApi(dueno, caja, 'Caja cambiada'), 409)).error).toContain('mínima');
  expect((await conEstado(desactivarApi(dueno, libro, caja), 409)).error).toContain('mínima');
  expect((await conEstado(borrarApi(dueno, libro, caja), 409)).error).toContain('mínima');

  const renombrada = await conEstado(renombrarApi(dueno, ventas, 'Ventas inventadas'), 200);
  expect(renombrada).toMatchObject({ codigo: '4.1.01', nombre: 'Ventas inventadas', nombre_original: 'Ventas de salón' });
  expect((await conEstado(desactivarApi(dueno, libro, ventas), 409)).error)
    .toBe('La app necesita la cuenta 4.1.01 para funcionar: no se puede desactivar.');
  expect((await conEstado(borrarApi(dueno, libro, ventas), 409)).error)
    .toBe('La app necesita la cuenta 4.1.01 para funcionar: no se puede desactivar ni borrar.');
  expect((await conEstado(desactivarApi(dueno, libro, deudasSocios), 409)).error)
    .toBe('La app necesita la cuenta 2.1.06.03 para funcionar: no se puede desactivar.');

  const renombrarMin = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await expect(tx.savepoint((sp) => sp`update public.cuentas set nombre = 'Otra caja' where id = ${caja}`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_minimas_protegidas' });
  };
  const desactivarMin = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await expect(tx.savepoint((sp) => sp`update public.cuentas set activa = false where id = ${caja}`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_minimas_protegidas' });
  };
  const desactivarConRol = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await expect(tx.savepoint((sp) => sp`update public.cuentas set activa = false where id = ${ventas}`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_base_con_rol_protegidas' });
  };
  await enTransaccionDePrueba(async (tx) => {
    await renombrarMin(tx);
    await desactivarMin(tx);
    await expect(tx.savepoint((sp) => sp`update public.cuentas set es_minima = false where id = ${caja}`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_minimas_protegidas' });
    await expect(tx.savepoint((sp) => sp`delete from public.cuentas where id = ${caja}`))
      .rejects.toMatchObject({ code: 'FZ409' });
    await desactivarConRol(tx);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.proteger_cuenta_base()', 'if old.es_minima then', 'if false then');
    await expect(renombrarMin(tx)).rejects.toMatchObject(enRojo);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.proteger_cuenta_base()', 'if old.es_minima then', 'if false then');
    await expect(desactivarMin(tx)).rejects.toMatchObject(enRojo);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.proteger_cuenta_base()',
      'if old.es_base and not old.es_minima and old.rol is not null', 'if false and not old.es_minima and old.rol is not null');
    await expect(desactivarConRol(tx)).rejects.toMatchObject(enRojo);
  });

  // El comando también rechaza aunque se apague el trigger, y sin el chequeo del comando la prueba se pone roja.
  const renombrarComando = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'renombrar_cuenta', { cuenta_id: caja, nombre: 'Caja por comando' })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_minimas_protegidas' });
  };
  await enTransaccionDePrueba(renombrarComando);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.renombrar_cuenta(uuid,text)', 'if v_cuenta.es_minima then', 'if false then');
    await expect(renombrarComando(tx)).rejects.toMatchObject(enRojo);
  });
  const desactivarComando = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'desactivar_cuenta', { libro_id: libro, cuenta_id: caja })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_minimas_protegidas' });
  };
  await enTransaccionDePrueba(desactivarComando);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.modificar_cuenta(uuid,uuid,boolean)', 'if v_cuenta.es_minima then', 'if false then');
    await expect(desactivarComando(tx)).rejects.toMatchObject(enRojo);
  });
  const desactivarRolComando = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'desactivar_cuenta', { libro_id: libro, cuenta_id: ventas })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuentas_base_con_rol_protegidas' });
  };
  await enTransaccionDePrueba(desactivarRolComando);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.modificar_cuenta(uuid,uuid,boolean)',
      'if v_cuenta.es_base and not v_cuenta.es_minima and v_cuenta.rol is not null',
      'if false and not v_cuenta.es_minima and v_cuenta.rol is not null');
    await expect(desactivarRolComando(tx)).rejects.toMatchObject(enRojo);
  });
});

test('desactivar cuentas de ingreso o egreso: meses abiertos, propuestas, reglas y cerrado conserva Resultado', async () => {
  const { libro, cuentas } = await crearLibro();
  const caja = cuentas['1.1.01.01'];
  const padre = cuentas['5.3'];

  const abierto = await crearGasto(libro, padre, 'Gasto abierto inventado');
  await asiento(libro, '2026-02-10', [{ cuenta_id: abierto.id, debe: '1000' }, { cuenta_id: caja, haber: '1000' }]);
  const errorAbierto = (await conEstado(desactivarApi(dueno, libro, abierto.id), 409)).error as string;
  expect(errorAbierto).toContain('La cuenta tiene movimientos en meses abiertos. Cerrá esos meses antes de desactivarla.');
  expect(errorAbierto).not.toContain('revertí');
  const comprobarAbierto = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'desactivar_cuenta', { libro_id: libro, cuenta_id: abierto.id })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_en_movimientos_abiertos' });
  };
  await enTransaccionDePrueba(comprobarAbierto);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_saldo_al_desactivar()',
      "if new.tipo in ('ingreso', 'egreso') and finperz_privado.plan_de_libro(new.libro_id) = 'negocio' then", 'if false then');
    await expect(comprobarAbierto(tx)).rejects.toMatchObject(enRojo);
  });

  const conPropuesta = await crearGasto(libro, padre, 'Gasto con propuesta inventada');
  await conPostgres((bd) => bd.begin(async (tx) => {
    const [imp] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libro}, 'csv_generico', ${randomUUID().replaceAll('-', '').repeat(2)}, 'inventado.csv', ${caja}, 1,
        ${dueno.id}, 'persona', 'app') returning id`;
    await tx`
      insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
      values (${libro}, ${imp.id}, 2, '2026-02-10', 'Propuesta inventada', 'salida', 1000, ${caja}, ${conPropuesta.id})`;
  }));
  expect((await conEstado(desactivarApi(dueno, libro, conPropuesta.id), 409)).error).toContain('propuestas pendientes');
  const comprobarPropuesta = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'desactivar_cuenta', { libro_id: libro, cuenta_id: conPropuesta.id })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_en_propuestas_pendientes' });
  };
  await enTransaccionDePrueba(comprobarPropuesta);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_saldo_al_desactivar()',
      "and p.estado = 'pendiente' and not p.descartada", 'and false');
    await expect(comprobarPropuesta(tx)).rejects.toMatchObject(enRojo);
  });

  const conRegla = await crearGasto(libro, padre, 'Gasto con regla inventada');
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`reset role`;
    await tx`insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por)
      values (${libro}, 'concepto', 'regla inventada', ${conRegla.id}, ${dueno.id})`;
  }));
  expect((await conEstado(desactivarApi(dueno, libro, conRegla.id), 409)).error).toContain('regla activa');
  const comprobarRegla = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'desactivar_cuenta', { libro_id: libro, cuenta_id: conRegla.id })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_en_reglas_activas' });
  };
  await enTransaccionDePrueba(comprobarRegla);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_saldo_al_desactivar()', 'and r.activa', 'and false');
    await expect(comprobarRegla(tx)).rejects.toMatchObject(enRojo);
  });

  const cerrado = await crearGasto(libro, padre, 'Gasto cerrado inventado');
  const original = await asiento(libro, '2026-01-10', [{ cuenta_id: cerrado.id, debe: '25000' }, { cuenta_id: caja, haber: '25000' }]);
  await cerrarMes(libro, '2026-01');
  const resultadoAntes = await consultarResultadoMes(actorDueno, libro, '2026-01');
  const estadoAntes = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-01'] });
  expect(resultadoAntes.egresos.some((e) => e.cuenta_id === cerrado.id)).toBe(true);
  await conEstado(desactivarApi(dueno, libro, cerrado.id), 200);
  expect(await consultarResultadoMes(actorDueno, libro, '2026-01')).toEqual(resultadoAntes);
  expect(await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-01'] })).toEqual(estadoAntes);
  expect((await conPostgres((bd) => bd`select activa from public.cuentas where id = ${cerrado.id}`))[0].activa).toBe(false);

  // Una cuenta inactiva no acepta reversas: primero se reactiva.
  expect((await op(actorDueno, 'revertir_asiento', {
    asiento_id: original.id, fecha: '2026-02-10', motivo: 'Reversa inventada #296',
  }).catch((e) => e) as { message?: string }).message).toContain('desactivada');
  await conEstado(reactivarApi(dueno, libro, cerrado.id), 200);
  await op(actorDueno, 'revertir_asiento', {
    asiento_id: original.id, fecha: '2026-02-10', motivo: 'Reversa inventada #296',
  });
});

test('propuestas pendientes y reglas activas se serializan con la desactivación en ambos órdenes', async () => {
  type Tx = Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0];
  const insertar = async (tx: Tx, tipo: 'propuesta' | 'regla', libro: string, cuenta: string, caja: string) => {
    if (tipo === 'propuesta') {
      const [{ id: importacion }] = await tx<{ id: string }[]>`
        insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
        values (${libro}, 'csv_generico', ${randomUUID().replaceAll('-', '').repeat(2)}, 'carrera.csv', ${caja}, 1,
          ${dueno.id}, 'persona', 'app') returning id`;
      await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
        values (${libro}, ${importacion}, 2, '2026-02-10', 'Carrera inventada', 'salida', 1000, ${caja}, ${cuenta})`;
      return;
    }
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`reset role`;
    await tx`insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por)
      values (${libro}, 'concepto', 'carrera inventada', ${cuenta}, ${dueno.id})`;
  };
  const desactivar = async (tx: Tx, libro: string, cuenta: string) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'desactivar_cuenta', { libro_id: libro, cuenta_id: cuenta });
  };
  const estaActiva = async (cuenta: string) => (await conPostgres((bd) => bd<{ activa: boolean }[]>`
    select activa from public.cuentas where id = ${cuenta}`))[0].activa;

  for (const tipo of ['propuesta', 'regla'] as const) {
    for (const orden of ['guardar_primero', 'desactivar_primero'] as const) {
      const { libro, cuentas } = await crearLibro();
      const caja = cuentas['1.1.01.01'];
      const cuenta = (await crearGasto(libro, cuentas['5.3'], `Carrera ${tipo} ${orden} inventada`)).id;
      let soltar!: () => void;
      const espera = new Promise<void>((r) => { soltar = r; });
      let lista!: () => void;
      const esperaLista = new Promise<void>((r) => { lista = r; });
      let pid = 0;
      if (orden === 'guardar_primero') {
        const tareaA = conPostgres((bd) => bd.begin(async (tx) => {
          const [{ pid: propio }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
          pid = propio;
          await insertar(tx as Tx, tipo, libro, cuenta, caja);
          lista(); await espera;
        }));
        await esperaLista;
        const tareaB = conPostgres((bd) => bd.begin((tx) => desactivar(tx as Tx, libro, cuenta)));
        const rechazoB = expect(tareaB).rejects.toMatchObject({
          code: 'FZ409', constraint_name: tipo === 'propuesta' ? 'cuenta_en_propuestas_pendientes' : 'cuenta_en_reglas_activas',
        });
        await esperarBloqueo(pid);
        soltar();
        await tareaA;
        await rechazoB;
        expect(await estaActiva(cuenta)).toBe(true);
      } else {
        const tareaC = conPostgres((bd) => bd.begin(async (tx) => {
          const [{ pid: propio }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
          pid = propio;
          await desactivar(tx as Tx, libro, cuenta);
          lista(); await espera;
        }));
        await esperaLista;
        const tareaD = conPostgres((bd) => bd.begin((tx) => insertar(tx as Tx, tipo, libro, cuenta, caja)));
        const rechazoD = expect(tareaD).rejects.toMatchObject({
          code: 'FZ409', constraint_name: tipo === 'propuesta' ? 'cuenta_inactiva_en_propuesta' : 'cuenta_inactiva_en_regla',
        });
        await esperarBloqueo(pid);
        soltar();
        await tareaC;
        await rechazoD;
        expect(await estaActiva(cuenta)).toBe(false);
      }
    }
  }

  // Control negativo: sin la comprobación del trigger, la cuenta inactiva acepta la propuesta o la regla.
  for (const tipo of ['propuesta', 'regla'] as const) {
    const { libro, cuentas } = await crearLibro();
    const caja = cuentas['1.1.01.01'];
    const cuenta = (await crearGasto(libro, cuentas['5.3'], `Control ${tipo} inventado`)).id;
    await conEstado(desactivarApi(dueno, libro, cuenta), 200);
    const comprobar = async (tx: Tx) => {
      await expect(tx.savepoint(async (sp) => insertar(sp as Tx, tipo, libro, cuenta, caja)))
        .rejects.toMatchObject({
          code: 'FZ409', constraint_name: tipo === 'propuesta' ? 'cuenta_inactiva_en_propuesta' : 'cuenta_inactiva_en_regla',
        });
    };
    await enTransaccionDePrueba(comprobar);
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, 'finperz_privado.validar_cuenta_resultado_en_uso()', 'if not v_cuenta.activa then', 'if false then');
      await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
    });
  }
});

test('cruce de corrección individual con el lote de planilla no da 40P01; con el bloqueo viejo falla', async () => {
  const datos = await prepararCruce();
  const resultado = await correrCruce(datos);
  for (const r of [resultado.a, resultado.b]) {
    if (r.status === 'rejected') throw r.reason;
  }
  expect(resultado.a.status).toBe('fulfilled');
  expect(resultado.b.status).toBe('fulfilled');
  const [fila] = await conPostgres((bd) => bd<{ contrapartida_id: string; asiento_id: string | null }[]>`
    select contrapartida_id, asiento_id from public.propuestas where id = ${datos.propuesta}`);
  expect(fila).toEqual({ contrapartida_id: datos.gasto2, asiento_id: expect.any(String) });

  // Control negativo: si el trigger vuelve a pedir el libro con for no key update, el mismo cruce da 40P01.
  const [{ def }] = await conPostgres((bd) => bd<{ def: string }[]>`
    select pg_get_functiondef('finperz_privado.validar_cuenta_resultado_en_uso()'::regprocedure) as def`);
  const vieja = def.replace(
    'select l.plan into v_plan from public.libros l where l.id = new.libro_id;',
    'select l.plan into v_plan from public.libros l where l.id = new.libro_id for no key update;');
  expect(vieja).not.toBe(def);
  try {
    await conPostgres((bd) => bd.unsafe(vieja));
    const datosViejos = await prepararCruce();
    const conBloqueoLibro = await correrCruce(datosViejos);
    const codigos = [conBloqueoLibro.a, conBloqueoLibro.b].flatMap((r) => {
      if (r.status !== 'rejected') return [];
      return [(r.reason as { code?: string }).code ?? 'sin_codigo'];
    });
    expect(codigos).toContain('40P01');
  } finally {
    await conPostgres((bd) => bd.unsafe(def));
  }
}, 30_000);

test('una propuesta nueva sin confirmar no deja tomado el libro para otra sesión', async () => {
  const { libro, cuentas } = await crearLibro();
  const caja = cuentas['1.1.01.01'];
  const gasto = (await crearGasto(libro, cuentas['5.3'], 'Gasto pendiente sin libro inventado')).id;
  let soltar!: () => void;
  const espera = new Promise<void>((r) => { soltar = r; });
  let lista!: () => void;
  const esperaLista = new Promise<void>((r) => { lista = r; });
  let errorTarea: unknown;
  const tarea = conPostgres((bd) => bd.begin(async (tx) => {
    const [{ id: importacion }] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libro}, 'csv_generico', ${randomUUID().replaceAll('-', '').repeat(2)}, 'pendiente.csv', ${caja}, 1,
        ${dueno.id}, 'persona', 'app') returning id`;
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
      values (${libro}, ${importacion}, 2, '2026-02-10', 'Pendiente sin libro tomado', 'salida', 1000, ${caja}, ${gasto})`;
    lista(); await espera;
  })).catch((error: unknown) => { errorTarea = error; lista(); });
  await esperaLista;
  try {
    if (errorTarea) throw errorTarea;
    await conPostgres(async (bd) => {
      const filas = await bd<{ id: string }[]>`select id from public.libros where id = ${libro} for no key update nowait`;
      expect(filas).toHaveLength(1);
    });
  } finally {
    soltar();
    await tarea;
  }
  if (errorTarea) throw errorTarea;
}, 20_000);

test('reactivar_cuenta: dueño, idempotencia, auditoría, permisos y reglas con controles negativos', async () => {
  const { sujeto, libro, cuentas } = await crearLibro();
  const padre = cuentas['5.3'];
  const cuenta = await crearGasto(libro, padre, 'Gasto a reactivar inventado');
  await conEstado(desactivarApi(dueno, libro, cuenta.id), 200);

  // Adaptador MCP: la IA recibe rechazo y la cuenta sigue inactiva.
  const credencial = await conEstado(credencialApi(solicitud(dueno.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Reactivar Inventado', segundo_factor: dueno.segundoFactor(),
  }), contexto(sujeto)), 201) as { token: string };
  const rechazoIa = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${credencial.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: {
        name: 'reactivar_cuenta',
        arguments: { sujeto_id: sujeto, datos: { libro_id: libro, cuenta_id: cuenta.id }, clave_idempotencia: randomUUID() },
      },
    }),
  }));
  const cuerpoIa = await rechazoIa.json();
  expect(cuerpoIa.result?.structuredContent, JSON.stringify(cuerpoIa)).toMatchObject({ estado: 403 });
  expect((await conPostgres((bd) => bd<{ activa: boolean }[]>`select activa from public.cuentas where id = ${cuenta.id}`))[0].activa).toBe(false);

  const antes = (await conPostgres((bd) => bd`select codigo, nombre, rol, renglon_resultado from public.cuentas where id = ${cuenta.id}`))[0];
  const clave = randomUUID();
  const primera = await conEstado(reactivarApi(dueno, libro, cuenta.id, clave), 200);
  expect(primera).toEqual({ id: cuenta.id, codigo: cuenta.codigo, nombre: cuenta.nombre, activa: true });
  expect(await conEstado(reactivarApi(dueno, libro, cuenta.id, clave), 200)).toEqual(primera);
  const despues = (await conPostgres((bd) => bd`select codigo, nombre, rol, renglon_resultado, activa from public.cuentas where id = ${cuenta.id}`))[0];
  expect(despues).toEqual({ ...antes, activa: true });
  expect(despues.renglon_resultado).toBe('administrativos');
  await conPostgres(async (bd) => {
    const auditoria = await bd`select detalle from public.auditoria where sujeto_id = ${sujeto} and accion = 'reactivar_cuenta'`;
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0].detalle).toMatchObject({ libro_id: libro, cuenta_id: cuenta.id, codigo: cuenta.codigo });
  });
  expect((await conEstado(reactivarApi(dueno, libro, cuenta.id), 409)).error).toContain('ya está activa');
  expect(Object.hasOwn(herramientasMcp, 'reactivar_cuenta')).toBe(true);
  await expect(operarEnApp(actorDueno, 'reactivar_cuenta', { libro_id: libro, cuenta_id: cuenta.id }, randomUUID()))
    .rejects.toMatchObject({ message: expect.stringContaining('ya está activa') });

  await conEstado(desactivarApi(dueno, libro, cuenta.id), 200);
  await agregarMiembro(sujeto, lector.id);
  expect((await conEstado(reactivarApi(lector, libro, cuenta.id), 403)).error).toBeDefined();
  expect((await conEstado(reactivarApi(tercero, libro, cuenta.id), 403)).error).toBeDefined();
  const otro = await crearLibro();
  expect((await conEstado(reactivarApi(dueno, otro.libro, cuenta.id), 404)).error).toContain('No se encontró la cuenta');
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'ia', canal: 'mcp' });
    await expect(tx.savepoint((sp) => enSql(sp, 'reactivar_cuenta', { libro_id: libro, cuenta_id: cuenta.id })))
      .rejects.toMatchObject({ code: '42501' });
  });
  // Control negativo: sin es_dueno, una lectura podría reactivar.
  const reactivarLectura = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'reactivar_cuenta', { libro_id: libro, cuenta_id: cuenta.id })))
      .rejects.toMatchObject({ code: '42501' });
  };
  await enTransaccionDePrueba(reactivarLectura);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.reactivar_cuenta(uuid,uuid)',
      'where l.id = p_libro and public.es_dueno(l.sujeto_id) for no key update', 'where l.id = p_libro for no key update');
    await expect(reactivarLectura(tx)).rejects.toMatchObject(enRojo);
  });

  // Padre inactivo: primero se reactiva el padre.
  const padrePropio = await crearGasto(libro, padre, 'Padre reactivable inventado');
  const hijo = await crearGasto(libro, padrePropio.id, 'Hijo reactivable inventado');
  await conEstado(desactivarApi(dueno, libro, hijo.id), 200);
  await conEstado(desactivarApi(dueno, libro, padrePropio.id), 200);
  expect((await conEstado(reactivarApi(dueno, libro, hijo.id), 409)).error).toContain('cuenta de arriba');
  await conEstado(reactivarApi(dueno, libro, padrePropio.id), 200);
  await conEstado(reactivarApi(dueno, libro, hijo.id), 200);
  await conEstado(desactivarApi(dueno, libro, hijo.id), 200);
  await conEstado(desactivarApi(dueno, libro, padrePropio.id), 200);
  const reactivarHijo = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'reactivar_cuenta', { libro_id: libro, cuenta_id: hijo.id })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_padre_inactiva' });
  };
  await enTransaccionDePrueba(reactivarHijo);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.reactivar_cuenta(uuid,uuid)', 'if not v_padre.activa then', 'if false then');
    await expect(reactivarHijo(tx)).rejects.toMatchObject(enRojo);
  });

  // IVA en monotributo.
  const iva = cuentas['1.1.05.04'];
  expect((await conEstado(reactivarApi(dueno, libro, iva), 409)).error).toContain('IVA');
  const reactivarIva = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'reactivar_cuenta', { libro_id: libro, cuenta_id: iva })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_iva_en_monotributo' });
  };
  await enTransaccionDePrueba(reactivarIva);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.reactivar_cuenta(uuid,uuid)',
      "cf.condicion = 'responsable_inscripto'", "cf.condicion = 'monotributo'");
    await expect(reactivarIva(tx)).rejects.toMatchObject(enRojo);
  });

  // Cuenta particular archivada por una sociedad (activa = false, rol = null): va por su flujo.
  const particulares = ['3.1.02', '3.1.02.01'];
  expect(cuentas[particulares[0]] && cuentas[particulares[1]], 'cuentas particulares del titular').toBeTruthy();
  const reactivarParticular = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    for (const codigo of [...particulares].reverse()) {
      await tx`update public.cuentas set activa = false, rol = null where id = ${cuentas[codigo]}`;
    }
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    for (const codigo of particulares) {
      await expect(tx.savepoint((sp) => enSql(sp, 'reactivar_cuenta', { libro_id: libro, cuenta_id: cuentas[codigo] })))
        .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_particular_por_flujo' });
    }
  };
  await enTransaccionDePrueba(reactivarParticular);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.reactivar_cuenta(uuid,uuid)',
      "where pb.plan = v_plan and pb.rol = 'cuentas_particulares'", "where false and pb.rol = 'cuentas_particulares'");
    await expect(reactivarParticular(tx)).rejects.toMatchObject(enRojo);
  });
  // Una mínima inactiva de un libro previo sí se puede reactivar y conserva código, nombre, rol y renglón.
  await enTransaccionDePrueba(async (tx) => {
    const caja = cuentas['1.1.01.01'];
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set activa = false where id = ${caja}`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'reactivar_cuenta', { libro_id: libro, cuenta_id: caja })))
      .resolves.toBeDefined();
    await tx`reset role`;
    const [fila] = await tx`select codigo, nombre, rol, renglon_resultado, activa from public.cuentas where id = ${caja}`;
    expect(fila).toMatchObject({
      codigo: '1.1.01.01', nombre: 'Efectivo en poder (caja)', rol: 'caja', renglon_resultado: null, activa: true,
    });
  });
});

test('consultarPlanCuentas: una consulta con saldos, mapa, alta libre, próximo código y permisos', async () => {
  const { sujeto, libro, cuentas } = await crearLibro();
  const caja = cuentas['1.1.01.01'];
  const ventas = cuentas['4.1.01'];
  const bancos = cuentas['1.1.01.03'];
  const credito = await crearGasto(libro, cuentas['5.3'], 'Gasto inventado #296');
  expect(credito.codigo).toBe('5.3.50');

  await asiento(libro, '2026-02-10', [{ cuenta_id: caja, debe: '12345' }, { cuenta_id: ventas, haber: '12345' }]);
  await asiento(libro, '2026-02-11', [{ cuenta_id: cuentas['1.1.06.01'], debe: '5000' }, { cuenta_id: caja, haber: '5000' }]);
  const usd = await op<{ id: string; codigo: string }>(actorDueno, 'crear_cuenta', {
    cuenta_id: cuentas['1.1.01.02'], nombre: 'Caja dólares inventada', moneda: 'USD',
  });
  const cot = await registrarCotizacion(actorDueno, randomUUID(), {
    sujeto_id: sujeto, fecha: '2026-02-10', origen: 'manual', valor: '1000,00',
  }) as { id: string };
  await registrarAsiento(actorDueno, randomUUID(), {
    libro_id: libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Movimiento USD inventado',
    renglones: [
      { cuenta_id: usd.id, debe: '100', cotizacion_id: cot.id },
      { cuenta_id: bancos, haber: '100000,00' },
    ],
  });
  await conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      await tx`insert into public.mapas_cobro (libro_id, caminos) values (${libro}, '[]'::jsonb)`;
      await tx`insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id)
        values (${libro}, 'mercado_pago', 1, 'Nodo inventado', ${credito.id})`;
    });
    await bd`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      values (${libro}, ${cuentas['1.1.01.06']}, '1.1.01.06.01', 'Payway inventado', 'activo', 'deudora', 'ARS')`;
  });
  await agregarMiembro(sujeto, lector.id);

  const plan = await consultarPlanCuentas(actorDueno, libro);
  expect(plan.libro_id).toBe(libro);
  expect(plan.moneda_base).toBe('ARS');
  expect(plan.es_dueno).toBe(true);
  const porCodigo = Object.fromEntries(plan.cuentas.map((c) => [c.codigo, c]));
  expect(plan.cuentas).toHaveLength(Object.keys(cuentas).length + 3); // gasto, caja USD y cobro nuevas
  expect(porCodigo['1.1.01.01']).toMatchObject({
    es_minima: true, proteccion: 'minima', saldo_centavos: '7345', saldo_original_centavos: '7345',
    en_mapa_cobro: false, admite_alta_libre: false,
  });
  expect(porCodigo['4.1.01']).toMatchObject({ saldo_centavos: '-12345', proteccion: 'rol' });
  expect(porCodigo['2.1.06.03'].proteccion).toBe('rol');
  expect(porCodigo['1.1.01.06.01']).toMatchObject({ es_minima: false, proteccion: null });
  expect(porCodigo['5.3'].proteccion).toBeNull();
  expect(porCodigo['1.1.06.01']).toMatchObject({ saldo_centavos: '5000', admite_alta_libre: false, siguiente_codigo: null });
  expect(porCodigo[usd.codigo]).toMatchObject({
    moneda: 'USD', saldo_centavos: '10000000', saldo_original_centavos: '10000', admite_alta_libre: false,
  });
  expect(porCodigo['5.3']).toMatchObject({ admite_alta_libre: true, siguiente_codigo: '5.3.51' });
  expect(porCodigo[credito.codigo]).toMatchObject({ es_minima: false, en_mapa_cobro: true, admite_alta_libre: false });
  expect(porCodigo[usd.codigo].es_minima).toBe(false);
  for (const codigo of ['1.1.01.06', '1.1.01.03', '1.1.04', '3.1', '3.2', '5.3.01', '3.1.01']) {
    expect(porCodigo[codigo], codigo).toMatchObject({ admite_alta_libre: false, siguiente_codigo: null });
  }

  const comoLector = await consultarPlanCuentas(actorLector, libro);
  expect(comoLector.es_dueno).toBe(false);
  expect(comoLector.cuentas).toEqual(plan.cuentas);
  await expect(consultarPlanCuentas(actorTercero, libro)).rejects.toMatchObject({ codigo: 'no_encontrado' });

  // La lectura directa de la protección también respeta el permiso ver.
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    const filas = await tx<{ cuenta_id: string; proteccion: string | null }[]>`
      select cuenta_id, proteccion from public.proteccion_cuentas_plan(${libro}::uuid)`;
    expect(filas.length).toBeGreaterThan(0);
    expect(filas.some((f) => f.proteccion === 'minima')).toBe(true);
    expect(filas.some((f) => f.proteccion === 'rol')).toBe(true);
  });
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'api' });
    const [{ n }] = await tx<{ n: number }[]>`
      select count(*)::int as n from public.proteccion_cuentas_plan(${libro}::uuid)`;
    expect(n).toBe(0);
  });

  // Sin códigos libres bajo el rubro, el próximo código sugerido es null (igual que siguiente_codigo).
  await conPostgres((bd) => bd`
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    select ${libro}, ${cuentas['5.3']}, '5.3.' || n, 'Gasto inventado ' || n, 'egreso', 'deudora', 'ARS'
    from generate_series(51, 99) as n`);
  const lleno = await consultarPlanCuentas(actorDueno, libro);
  expect(lleno.cuentas.find((c) => c.codigo === '5.3')).toMatchObject({ admite_alta_libre: true, siguiente_codigo: null });
});

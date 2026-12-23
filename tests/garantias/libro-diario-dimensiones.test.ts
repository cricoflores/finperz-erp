// EERR 6a (#267): lectura con dimensiones/filtros, paginación, consultas fijas y acción directa con permisos.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ persona: null as unknown }));
const espia = vi.hoisted(() => ({ consultas: null as { sql: string; parameters: readonly unknown[] }[] | null }));

vi.mock('../../apps/web/auth/sesion', () => ({ leerPersona: async () => mocks.persona }));
vi.mock('../../apps/web/node_modules/next/cache.js', () => ({ revalidatePath: () => undefined }));
vi.mock('../../apps/web/node_modules/next/navigation.js', () => ({
  redirect: (ruta: string) => { throw new Error(`redirección inesperada a ${ruta}`); },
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
      espia.consultas!.push({ sql: compilada.sql, parameters: compilada.parameters });
    }
    return respuesta;
  });
  return { ...db, comoUsuario };
});

import { corregirDimensionMovimiento } from '../../apps/web/app/movimientos/acciones';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  ejecutarComando, listarAsientos, listarAsientosPagina, listarMesesCerrados, UsuarioAutenticado,
  type ActorOperacion,
} from '../../packages/motor/src';
import { entrar, liberarMotor, prepararMotor } from './entorno';

vi.setConfig({ testTimeout: 30_000 });
type Comando = Parameters<typeof ejecutarComando>[1];
type Sucursal = { id: string; nombre: string; activa: boolean };
type Turno = { id: string; nombre: string; activa: boolean };

let actorDueno: UsuarioAutenticado;
let actorContador: UsuarioAutenticado;
let actorLector: UsuarioAutenticado;

const op = <T = Record<string, unknown>>(actor: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) =>
  ejecutarComando(actor, comando, clave, datos) as Promise<T>;

beforeAll(async () => {
  await prepararMotor();
  const sDueno = await entrar(`diario-dueno-${randomUUID()}@example.com`, true);
  const sContador = await entrar(`diario-contador-${randomUUID()}@example.com`, true);
  const sLector = await entrar(`diario-lector-${randomUUID()}@example.com`, true);
  actorDueno = await UsuarioAutenticado.desdeToken(sDueno.token, 'app');
  actorContador = await UsuarioAutenticado.desdeToken(sContador.token, 'app');
  actorLector = await UsuarioAutenticado.desdeToken(sLector.token, 'app');
  await conPostgres((bd) => bd`insert into public.usuarios (id) values (${actorContador.id}), (${actorLector.id}) on conflict do nothing`);
}, 60_000);
afterAll(liberarMotor);

async function crearLibro() {
  const { id: sujeto } = await op<{ id: string }>(actorDueno, 'crear_sujeto', {
    nombre: `Café Diario ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await op(actorDueno, 'cargar_plan_gastronomia', { libro_id: fila.id });
  await conPostgres((bd) => bd`
    insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
    values (${sujeto}, ${actorContador.id}, 'profesional', array['ver', 'confirmar_propuestas']::text[], 'contador'),
      (${sujeto}, ${actorLector.id}, 'lectura', array['ver']::text[], null) on conflict do nothing`);
  const cuentas = Object.fromEntries((await conPostgres((bd) => bd<{ codigo: string; id: string }[]>`
    select codigo, id from public.cuentas where libro_id = ${fila.id}`)).map((c) => [c.codigo, c.id]));
  const centro = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: fila.id, nombre: 'Centro' });
  const norte = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: fila.id, nombre: 'Norte' });
  const manana = await op<Turno>(actorDueno, 'crear_turno', { libro_id: fila.id, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14 });
  const tarde = await op<Turno>(actorDueno, 'crear_turno', { libro_id: fila.id, nombre: 'Tarde', hora_desde: 14, hora_hasta: 22 });
  return { libro: fila.id, sujeto, cuentas, centro, norte, manana, tarde };
}

type Escenario = Awaited<ReturnType<typeof crearLibro>>;
async function asientoManual(e: Escenario, fecha: string, motivo: string, codigo: string, extra: object = {}) {
  const esEgreso = codigo.startsWith('5.');
  const renglones = esEgreso
    ? [{ cuenta_id: e.cuentas[codigo], debe: '1000', ...extra }, { cuenta_id: e.cuentas['1.1.01.01'], haber: '1000' }]
    : [{ cuenta_id: e.cuentas['1.1.01.01'], debe: '1000' }, { cuenta_id: e.cuentas[codigo], haber: '1000', ...extra }];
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

const form = (datos: Record<string, string>) => {
  const datosForm = new FormData();
  for (const [k, v] of Object.entries(datos)) datosForm.set(k, v);
  return datosForm;
};
const dimensionDe = async (renglonId: string) => (await conPostgres((bd) => bd<{
  sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean; motivo_comun: string | null;
}[]>`select sucursal_id, turno_id, comun_confirmado, motivo_comun from public.renglones_dimensiones where renglon_id = ${renglonId}`))[0] ?? null;

test('lectura: dimensiones, filtros, totales/paginación del filtro y consultas fijas', async () => {
  const e = await crearLibro();
  const compra = await asientoManual(e, '2026-01-10', 'Compra Centro mañana', '5.1.01', {
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  const venta = await asientoManual(e, '2026-01-11', 'Venta Norte tarde', '4.1.01', {
    sucursal_id: e.norte.id, turno_id: e.tarde.id,
  });
  const comun = await asientoManual(e, '2026-01-12', 'Compra común', '5.1.01', {
    comun_confirmado: true, motivo_comun: 'Compra común inventada',
  });
  const gastoTotal = await asientoManual(e, '2026-01-13', 'Gasto total', '5.3.01');
  const doble = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: e.libro, fecha: '2026-01-14', tipo: 'manual', motivo: 'Doble renglón inventado', renglones: [
      { cuenta_id: e.cuentas['5.1.01'], debe: '1000', sucursal_id: e.centro.id, turno_id: e.manana.id },
      { cuenta_id: e.cuentas['5.3.01'], debe: '2000', sucursal_id: e.norte.id, turno_id: e.tarde.id },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '3000' },
    ],
  });
  const cruzado = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: e.libro, fecha: '2026-01-14', tipo: 'manual', motivo: 'Común y sucursal inventados', renglones: [
      { cuenta_id: e.cuentas['5.1.01'], debe: '1000', comun_confirmado: true, motivo_comun: 'Compra común cruzada inventada' },
      { cuenta_id: e.cuentas['5.3.01'], debe: '500', sucursal_id: e.centro.id, turno_id: e.manana.id },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '1500' },
    ],
  });

  // 55 movimientos extra con Centro/Mañana para que el filtro tenga dos páginas.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.asientos (libro_id, numero, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      select ${e.libro}::uuid, 10 + g, '2026-01-15'::date, 'manual', 'Filtro inventado ' || g,
        ${actorDueno.id}::uuid, 'persona', 'app' from generate_series(1, 55) g`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      select a.id, 1, ${e.cuentas['5.1.01']}::uuid, 1000, 0, 'ARS' from public.asientos a
        where a.libro_id = ${e.libro}::uuid and a.motivo like 'Filtro inventado %'
      union all
      select a.id, 2, ${e.cuentas['1.1.01.01']}::uuid, 0, 1000, 'ARS' from public.asientos a
        where a.libro_id = ${e.libro}::uuid and a.motivo like 'Filtro inventado %'`;
    await tx`insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, turno_id, actualizado_por)
      select r.id, ${e.libro}::uuid, ${e.centro.id}::uuid, ${e.manana.id}::uuid, ${actorDueno.id}::uuid
      from public.renglones r join public.asientos a on a.id = r.asiento_id
      where a.libro_id = ${e.libro}::uuid and a.motivo like 'Filtro inventado %' and r.orden = 1`;
  }));

  const porCentro = await capturar(() => listarAsientosPagina(actorDueno, e.libro, {
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  }, undefined));
  expect(porCentro.consultas).toHaveLength(2);
  expect(porCentro.respuesta.total).toBe(58);
  expect(porCentro.respuesta.total_paginas).toBe(2);
  expect(porCentro.respuesta.asientos).toHaveLength(50);
  const leidoCompra = porCentro.respuesta.asientos.find((a) => a.id === compra.id)!;
  expect(leidoCompra.renglones[0]).toMatchObject({
    id: compra.renglonId, tipo_cuenta: 'egreso', renglon_resultado: 'cmv_mercaderia',
    sucursal_id: e.centro.id, sucursal: 'Centro', turno_id: e.manana.id, turno: 'Mañana',
    comun_confirmado: false, motivo_comun: null,
  });
  expect(leidoCompra.renglones[1]).toMatchObject({ tipo_cuenta: 'activo', sucursal_id: null, sucursal: null, turno_id: null, turno: null });
  const segunda = await capturar(() => listarAsientosPagina(actorDueno, e.libro, { sucursal_id: e.centro.id }, '2'));
  expect(segunda.consultas).toHaveLength(2);
  expect(segunda.respuesta.asientos).toHaveLength(8);
  const completo = await listarAsientos(actorDueno, e.libro, { sucursal_id: e.centro.id, turno_id: e.manana.id });
  expect([...porCentro.respuesta.asientos, ...segunda.respuesta.asientos].map((a) => a.id)).toEqual(completo.map((a) => a.id));

  const porTarde = await listarAsientosPagina(actorDueno, e.libro, { turno_id: e.tarde.id }, undefined);
  expect(porTarde.total).toBe(2);
  expect(porTarde.asientos[0].id).toBe(venta.id);
  expect(porTarde.asientos[0].renglones[1]).toMatchObject({ sucursal: 'Norte', turno: 'Tarde' });
  expect(porTarde.asientos.some((a) => a.id === doble.id)).toBe(true);
  const porComun = await listarAsientosPagina(actorDueno, e.libro, { comun_confirmado: true }, undefined);
  expect(porComun.total).toBe(2);
  expect(porComun.asientos.find((a) => a.id === comun.id)!.renglones[0]).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Compra común inventada',
  });
  expect(porComun.asientos.some((a) => a.id === cruzado.id)).toBe(true);

  // Filtros de dimensión en el mismo renglón; comun_confirmado=false incluye los asientos sin fila de dimensiones.
  expect(await listarAsientos(actorDueno, e.libro, { sucursal_id: e.centro.id, turno_id: e.tarde.id })).toEqual([]);
  expect(await listarAsientos(actorDueno, e.libro, { sucursal_id: e.centro.id, comun_confirmado: true })).toEqual([]);
  expect((await listarAsientos(actorDueno, e.libro, { sucursal_id: e.centro.id, turno_id: e.manana.id }))
    .some((a) => a.id === doble.id)).toBe(true);
  const sinComunes = await listarAsientos(actorDueno, e.libro, { comun_confirmado: false });
  expect(sinComunes.some((a) => a.id === gastoTotal.id)).toBe(true);
  expect(sinComunes.some((a) => a.id === comun.id || a.id === cruzado.id)).toBe(false);

  // Al desactivar después, la lectura sigue mostrando el nombre ya asignado y el filtro lo encuentra.
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: e.centro.id, activa: false });
  const inactiva = await listarAsientosPagina(actorDueno, e.libro, { sucursal_id: e.centro.id }, '1');
  expect(inactiva.asientos.find((a) => a.id === compra.id)!.renglones[0]).toMatchObject({ sucursal: 'Centro' });
  expect(await listarMesesCerrados(actorDueno, e.libro)).toEqual([]);
});

test('acción directa: permisos, idempotencia, compra común, mes cerrado, reversa e inactivos', async () => {
  const e = await crearLibro();
  const compra = await asientoManual(e, '2026-01-10', 'Compra acción directa', '5.1.01', {
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  const datosBase = {
    libro_id: e.libro, renglon_id: compra.renglonId, sucursal_id: e.norte.id, turno_id: e.tarde.id, motivo_comun: '',
  };
  mocks.persona = actorLector;
  expect((await corregirDimensionMovimiento({ error: null }, form({ ...datosBase, clave: randomUUID() }))).error)
    .toMatch(/permiso/i);
  expect((await listarAsientos(actorDueno, e.libro)).find((a) => a.id === compra.id)!.renglones[0]).toMatchObject({ sucursal: 'Centro' });

  mocks.persona = actorContador;
  const clave = randomUUID();
  expect(await corregirDimensionMovimiento({ error: null }, form({ ...datosBase, clave }))).toEqual({ error: null, guardado: true });
  expect(await corregirDimensionMovimiento({ error: null }, form({ ...datosBase, clave }))).toEqual({ error: null, guardado: true });
  expect((await listarAsientos(actorDueno, e.libro)).find((a) => a.id === compra.id)!.renglones[0])
    .toMatchObject({ sucursal: 'Norte', turno: 'Tarde', comun_confirmado: false, motivo_comun: null });

  const comun = form({
    libro_id: e.libro, renglon_id: compra.renglonId, sucursal_id: '__comun', turno_id: '', motivo_comun: 'Motivo común inventado', clave: randomUUID(),
  });
  expect(await corregirDimensionMovimiento({ error: null }, comun)).toEqual({ error: null, guardado: true });
  expect((await listarAsientos(actorDueno, e.libro)).find((a) => a.id === compra.id)!.renglones[0])
    .toMatchObject({ sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Motivo común inventado' });
  expect((await corregirDimensionMovimiento({ error: null }, form({
    libro_id: e.libro, renglon_id: compra.renglonId, sucursal_id: '__comun', turno_id: '', motivo_comun: '   ', clave: randomUUID(),
  }))).error).toMatch(/por qué/i);

  // Inactiva: conservar la asignación inactiva se permite y se sigue viendo el nombre.
  const conInactiva = await asientoManual(e, '2026-01-14', 'Compra sucursal luego inactiva', '5.1.01', {
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: e.centro.id, activa: false });
  expect(await corregirDimensionMovimiento({ error: null }, form({
    libro_id: e.libro, renglon_id: conInactiva.renglonId, sucursal_id: e.centro.id, turno_id: e.manana.id, motivo_comun: '', clave: randomUUID(),
  }))).toEqual({ error: null, guardado: true });

  // Reversa: el servidor rechaza y no cambia la dimensión congelada.
  const reversa = await op<{ id: string }>(actorDueno, 'revertir_asiento', {
    asiento_id: compra.id, fecha: '2026-01-20', motivo: 'Reversa dimensión',
  });
  const errorReversa = (await corregirDimensionMovimiento({ error: null }, form({ ...datosBase, clave: randomUUID() }))).error;
  expect(errorReversa).toMatch(/revertido|congeladas/i);
  expect((await listarAsientos(actorDueno, e.libro)).find((a) => a.id === compra.id)!.renglones[0])
    .toMatchObject({ comun_confirmado: true, motivo_comun: 'Motivo común inventado' });
  expect(reversa.id).toBeTruthy();

  // Rechazo directo sobre un renglón de la reversa misma, con dimensiones intactas.
  const [renglonReversa] = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${reversa.id} and c.codigo = '5.1.01'`);
  const antesReversa = await dimensionDe(renglonReversa.id);
  const errorRenglonReversa = (await corregirDimensionMovimiento({ error: null }, form({
    libro_id: e.libro, renglon_id: renglonReversa.id, sucursal_id: e.centro.id, turno_id: '', motivo_comun: '', clave: randomUUID(),
  }))).error;
  expect(errorRenglonReversa).toMatch(/reversa|congeladas/i);
  expect(await dimensionDe(renglonReversa.id)).toEqual(antesReversa);

  // Rechazo directo sobre un renglón de otro libro, con dimensiones intactas.
  const otro = await crearLibro();
  const ajeno = await asientoManual(otro, '2026-01-10', 'Compra de otro libro inventada', '5.1.01', {
    sucursal_id: otro.centro.id, turno_id: otro.manana.id,
  });
  const antesAjeno = await dimensionDe(ajeno.renglonId);
  const errorAjeno = (await corregirDimensionMovimiento({ error: null }, form({
    libro_id: e.libro, renglon_id: ajeno.renglonId, sucursal_id: otro.norte.id, turno_id: '', motivo_comun: '', clave: randomUUID(),
  }))).error;
  expect(errorAjeno).toBeTruthy();
  expect(await dimensionDe(ajeno.renglonId)).toEqual(antesAjeno);

  // Mes cerrado: listarMesesCerrados lo informa y la acción directa rechaza sin cambios.
  await conPostgres((bd) => bd`
    insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    values (${e.libro}, '2026-01-01'::date, 'ok', ${actorDueno.id}, 'persona', 'app', ${actorDueno.id}, 'Dueño Inventado', now())`);
  expect(await listarMesesCerrados(actorDueno, e.libro)).toEqual(['2026-01']);
  const errorCerrado = (await corregirDimensionMovimiento({ error: null }, form({
    libro_id: e.libro, renglon_id: conInactiva.renglonId, sucursal_id: e.norte.id, turno_id: '', motivo_comun: '', clave: randomUUID(),
  }))).error;
  expect(errorCerrado).toMatch(/cerrado/i);
  expect((await listarAsientos(actorDueno, e.libro)).find((a) => a.id === conInactiva.id)!.renglones[0])
    .toMatchObject({ sucursal: 'Centro', turno: 'Mañana' });
});

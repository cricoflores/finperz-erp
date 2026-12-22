// EERR 2a (#254): sucursales, turnos, mapeo de cajas Fudo y foto al cerrar el mes. Datos inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  aprobarCierre, ejecutarComando, listarCatalogosDimensiones, listarMapeoCajasFudo, listarSucursales, listarTurnos,
  prepararCierre, UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion,
} from './entorno';

type Comando = Parameters<typeof ejecutarComando>[1];
type Libro = { sujeto: string; libro: string };
type Sucursal = { id: string; libro_id: string; nombre: string; orden: number; activa: boolean };
type Turno = {
  id: string; libro_id: string; nombre: string; hora_desde: number | null; hora_hasta: number | null;
  orden: number; activa: boolean;
};
type Mapeo = { id: string; libro_id: string; caja_fudo: string; sucursal_id: string; turno_id: string | null };
type Foto = { sucursales: { id: string; orden: number; activa: boolean }[]; turnos: { id: string; orden: number; activa: boolean }[] };

let dueno: Sesion;
let contador: Sesion;
let lectura: Sesion;
let tercero: Sesion;
let actorDueno: UsuarioAutenticado;
let actorContador: UsuarioAutenticado;
let actorLectura: UsuarioAutenticado;
let actorTercero: UsuarioAutenticado;
let actorIa: ActorOperacion;

const MIGRACION = readFileSync(
  new URL('../../supabase/migrations/20261224120000_sucursales_turnos.sql', import.meta.url), 'utf8',
);
const MIGRACION_SIN_TRANSACCION = MIGRACION.replace(/^\s*begin;\s*$/m, '').replace(/^\s*commit;\s*$/m, '');

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`sucursales-dueno-${randomUUID()}@example.com`, true);
  contador = await entrar(`sucursales-contador-${randomUUID()}@example.com`, true);
  lectura = await entrar(`sucursales-lectura-${randomUUID()}@example.com`, true);
  tercero = await entrar(`sucursales-tercero-${randomUUID()}@example.com`, true);
  actorDueno = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorContador = await UsuarioAutenticado.desdeToken(contador.token, 'app');
  actorLectura = await UsuarioAutenticado.desdeToken(lectura.token, 'app');
  actorTercero = await UsuarioAutenticado.desdeToken(tercero.token, 'app');
  actorIa = { id: dueno.id, contexto: { actor_tipo: 'ia', canal: 'mcp' }, confirmarSegundoFactor: async () => {} };
  await conPostgres((bd) => bd`insert into public.usuarios (id) values (${contador.id}), (${lectura.id})
    on conflict do nothing`);
}, 60_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(
  actor: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID(),
) {
  return ejecutarComando(actor, comando, clave, datos) as Promise<T>;
}

async function crearLibro(actor = actorDueno, cuit = '20123456786', nombre = `Empresa ${randomUUID().slice(0, 8)}`): Promise<Libro> {
  const { id: sujeto } = await op<{ id: string }>(actor, 'crear_sujeto', {
    nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await op(actor, 'cargar_plan_gastronomia', { libro_id: fila.id });
  return { sujeto, libro: fila.id };
}

async function compartirConProfesionalYLectura(sujeto: string) {
  await conPostgres(async (bd) => {
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
      values (${sujeto}, ${contador.id}, 'profesional', array['ver', 'confirmar_propuestas', 'aprobar_cierre'], 'contador')
      on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${sujeto}, ${lectura.id}, 'lectura', array['ver']) on conflict do nothing`;
  });
}

const enCatalogoSucursal = ({ id, nombre, orden, activa }: Sucursal) => ({ id, nombre, orden, activa });
const enCatalogoTurno = ({ id, nombre, hora_desde, hora_hasta, orden, activa }: Turno) => ({
  id, nombre, hora_desde, hora_hasta, orden, activa,
});
const enCatalogoMapeo = ({ id, caja_fudo, sucursal_id, turno_id }: Mapeo) => ({ id, caja_fudo, sucursal_id, turno_id });

async function comoActorSql(
  tx: TransaccionPrueba, actorId: string, contexto: { actor_tipo: string; canal: string }, aal = 'aal2',
) {
  await comoUsuarioSQL(tx, actorId, contexto, aal);
}

async function ejecutarEnSql(tx: TransaccionPrueba, operacion: string, datos: object) {
  return tx`select * from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
}

test('sucursales: dueño crea, renombra, reordena con intercambio, desactiva y reactiva; unicidad normalizada por libro', async () => {
  const { sujeto, libro } = await crearLibro();
  const centro = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Centro' });
  expect(centro).toEqual({ id: expect.any(String), libro_id: libro, nombre: 'Centro', orden: 1, activa: true });
  const norte = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Norte' });
  const cafeSur = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Café Sur' });
  expect([norte.orden, cafeSur.orden]).toEqual([2, 3]);

  await expect(op(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: '  CAFE   sur  ' }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(op(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'cafe sur' }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  const otro = await crearLibro();
  await expect(op(actorDueno, 'crear_sucursal', { libro_id: otro.libro, nombre: 'Cafe Sur' }))
    .resolves.toMatchObject({ nombre: 'Cafe Sur', orden: 1 });

  const renombrada = await op<Sucursal>(actorDueno, 'actualizar_sucursal', {
    libro_id: libro, sucursal_id: centro.id, nombre: 'Centro Renombrado',
  });
  expect(renombrada).toMatchObject({ id: centro.id, nombre: 'Centro Renombrado', orden: 1, activa: true });
  await expect(op(actorDueno, 'actualizar_sucursal', {
    libro_id: libro, sucursal_id: norte.id, nombre: '  cafe SUR ',
  })).rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await listarSucursales(actorDueno, libro)).toEqual([renombrada, norte, cafeSur].map(enCatalogoSucursal));

  // Intercambio de orden 3 -> 1 con la que ocupa el 1.
  const movida = await op<Sucursal>(actorDueno, 'actualizar_sucursal', {
    libro_id: libro, sucursal_id: cafeSur.id, orden: 1,
  });
  expect(movida.orden).toBe(1);
  expect(await listarSucursales(actorDueno, libro)).toEqual([
    { ...cafeSur, orden: 1 },
    norte,
    { ...renombrada, orden: 3 },
  ].map(enCatalogoSucursal));
  const auditoria = await conPostgres((bd) => bd<{
    sucursal_id: string; antes: { orden: number; nombre: string } | null; despues: { orden: number; nombre: string };
  }[]>`
    select detalle->>'sucursal_id' as sucursal_id, detalle->'antes' as antes, detalle->'despues' as despues
    from public.auditoria where sujeto_id = ${sujeto}
      and accion = 'actualizar_sucursal' order by id desc limit 2`);
  expect(auditoria.map((a) => a.sucursal_id).sort()).toEqual([centro.id, cafeSur.id].sort());
  expect(auditoria.find((a) => a.sucursal_id === cafeSur.id)).toMatchObject({
    antes: { orden: 3 }, despues: { orden: 1 },
  });
  expect(auditoria.find((a) => a.sucursal_id === centro.id)).toMatchObject({
    antes: { orden: 1 }, despues: { orden: 3 },
  });

  const desactivada = await op<Sucursal>(actorDueno, 'actualizar_sucursal', {
    libro_id: libro, sucursal_id: norte.id, activa: false,
  });
  expect(desactivada.activa).toBe(false);
  expect(await listarSucursales(actorDueno, libro)).toHaveLength(3);
  const reactivada = await op<Sucursal>(actorDueno, 'actualizar_sucursal', {
    libro_id: libro, sucursal_id: norte.id, activa: true,
  });
  expect(reactivada).toEqual(norte);

  // Idempotencia: repetir devuelve lo mismo y no duplica fila ni auditoría.
  const clave = randomUUID();
  const datos = { libro_id: libro, nombre: 'Idempotente' };
  const primera = await op<Sucursal>(actorDueno, 'crear_sucursal', datos, clave);
  expect(await op(actorDueno, 'crear_sucursal', datos, clave)).toEqual(primera);
  expect((await listarSucursales(actorDueno, libro)).filter((s) => s.nombre === 'Idempotente')).toHaveLength(1);
  await expect(op(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Otro' }, clave))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  const [aud] = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.auditoria
    where accion = 'crear_sucursal' and detalle->>'sucursal_id' = ${primera.id}`);
  expect(aud.n).toBe(1);
});

test('turnos: horario opcional, hora final no incluida, solapamiento incluso cruzando medianoche y reordenamiento', async () => {
  const { libro } = await crearLibro();
  const manana = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Mañana' });
  expect(manana).toMatchObject({ nombre: 'Mañana', hora_desde: null, hora_hasta: null, orden: 1, activa: true });
  const tarde = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Tarde', hora_desde: 14, hora_hasta: 22 });
  const noche = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Noche', hora_desde: 22, hora_hasta: 2 });
  const madrugada = await op<Turno>(actorDueno, 'crear_turno', {
    libro_id: libro, nombre: 'Madrugada', hora_desde: 2, hora_hasta: 6,
  });
  expect([tarde.orden, noche.orden, madrugada.orden]).toEqual([2, 3, 4]);

  // [14,22), [22,2) y [2,6) se tocan en los bordes sin superponerse.
  await expect(op(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Choque', hora_desde: 21, hora_hasta: 23 }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(op(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Choque', hora_desde: 1, hora_hasta: 3 }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(op(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Igual', hora_desde: 5, hora_hasta: 5 }))
    .rejects.toMatchObject({ codigo: 'entrada' });
  await expect(op(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Uno', hora_desde: 5 }))
    .rejects.toMatchObject({ codigo: 'entrada' });
  await expect(op(actorDueno, 'crear_turno', { libro_id: libro, nombre: '  MAÑANA  ' }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  const otro = await crearLibro();
  await expect(op(actorDueno, 'crear_turno', { libro_id: otro.libro, nombre: 'manana' }))
    .resolves.toMatchObject({ nombre: 'manana', orden: 1 });

  const [comentario] = await conPostgres((bd) => bd<{ texto: string | null }[]>`
    select col_description('public.turnos'::regclass, attnum) as texto from pg_attribute
    where attrelid = 'public.turnos'::regclass and attname = 'hora_hasta'`);
  expect(comentario.texto).toMatch(/NO incluida/i);

  // Un turno inactivo no cuenta para el solapamiento; al reactivarlo sí se controla.
  await op(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: tarde.id, activa: false });
  const extra = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Extra', hora_desde: 15, hora_hasta: 16 });
  await expect(op(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: tarde.id, activa: true }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  await op(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: extra.id, activa: false });
  const tardeActiva = await op<Turno>(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: tarde.id, activa: true });
  expect(tardeActiva).toMatchObject({ activa: true, hora_desde: 14, hora_hasta: 22 });
  const extraSinHorario = await op<Turno>(actorDueno, 'actualizar_turno', {
    libro_id: libro, turno_id: extra.id, hora_desde: null, hora_hasta: null,
  });
  expect(extraSinHorario).toMatchObject({ hora_desde: null, hora_hasta: null, activa: false });

  const invertido = await op<Turno>(actorDueno, 'actualizar_turno', {
    libro_id: libro, turno_id: madrugada.id, orden: 1, nombre: 'Madrugada renombrada',
  });
  expect(invertido).toMatchObject({ id: madrugada.id, nombre: 'Madrugada renombrada', orden: 1, activa: true });
  expect((await listarTurnos(actorDueno, libro)).map((t) => [t.nombre, t.orden])).toEqual([
    ['Madrugada renombrada', 1], ['Tarde', 2], ['Noche', 3], ['Mañana', 4], ['Extra', 5],
  ]);
  await expect(op(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: noche.id, nombre: 'tarde' }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
});

test('permisos: otro rol, otra empresa, aal1 e IA rechazados sin cambios', async () => {
  const { sujeto, libro } = await crearLibro();
  await compartirConProfesionalYLectura(sujeto);
  const { libro: libroTercero } = await crearLibro(actorTercero, '20111111112', 'Empresa Ajena');
  const sucursal = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Propia' });
  const turno = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Turno propio' });
  const mapa = await op<Mapeo>(actorContador, 'configurar_mapeo_caja_fudo', {
    libro_id: libro, caja_fudo: 'Caja Propia', sucursal_id: sucursal.id, turno_id: turno.id,
  });
  const antes = await listarCatalogosDimensiones(actorDueno, libro);
  const auditoriaAntes = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.auditoria where sujeto_id = ${sujeto}`);

  for (const actor of [actorContador, actorLectura]) {
    await expect(op(actor, 'crear_sucursal', { libro_id: libro, nombre: 'No autorizada' }))
      .rejects.toMatchObject({ codigo: 'prohibido' });
    await expect(op(actor, 'actualizar_sucursal', { libro_id: libro, sucursal_id: sucursal.id, nombre: 'Cambio' }))
      .rejects.toMatchObject({ codigo: 'prohibido' });
    await expect(op(actor, 'crear_turno', { libro_id: libro, nombre: 'Turno no autorizado' }))
      .rejects.toMatchObject({ codigo: 'prohibido' });
    await expect(op(actor, 'actualizar_turno', { libro_id: libro, turno_id: turno.id, activa: false }))
      .rejects.toMatchObject({ codigo: 'prohibido' });
  }
  await expect(op(actorLectura, 'configurar_mapeo_caja_fudo', {
    libro_id: libro, caja_fudo: 'Caja sin permiso', sucursal_id: sucursal.id,
  })).rejects.toMatchObject({ codigo: 'prohibido' });

  await expect(op(actorTercero, 'crear_sucursal', { libro_id: libro, nombre: 'Intrusa' }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(op(actorTercero, 'actualizar_sucursal', { libro_id: libro, sucursal_id: sucursal.id, activa: false }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(op(actorTercero, 'actualizar_sucursal', {
    libro_id: libroTercero, sucursal_id: sucursal.id, activa: false,
  })).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(op(actorTercero, 'crear_turno', { libro_id: libro, nombre: 'Turno intruso' }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(op(actorTercero, 'actualizar_turno', {
    libro_id: libroTercero, turno_id: turno.id, activa: false,
  })).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(op(actorTercero, 'configurar_mapeo_caja_fudo', {
    libro_id: libro, caja_fudo: 'Caja intrusa', sucursal_id: sucursal.id,
  })).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(op(actorDueno, 'actualizar_sucursal', {
    libro_id: libro, sucursal_id: randomUUID(), activa: false,
  })).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(op(actorDueno, 'actualizar_turno', {
    libro_id: libro, turno_id: randomUUID(), activa: false,
  })).rejects.toMatchObject({ codigo: 'no_encontrado' });

  // AAL1 por SQL: el JWT sin segundo factor no pasa las comprobaciones de permiso.
  for (const [comando, datos] of [
    ['crear_sucursal', { libro_id: libro, nombre: 'Sin factor' }],
    ['actualizar_sucursal', { libro_id: libro, sucursal_id: sucursal.id, activa: false }],
    ['crear_turno', { libro_id: libro, nombre: 'Turno sin factor' }],
    ['actualizar_turno', { libro_id: libro, turno_id: turno.id, activa: false }],
    ['configurar_mapeo_caja_fudo', { libro_id: libro, caja_fudo: 'Caja sin factor', sucursal_id: sucursal.id }],
  ] as const) {
    await enTransaccionDePrueba(async (tx) => {
      await comoActorSql(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' }, 'aal1');
      await expect(ejecutarEnSql(tx, comando, datos)).rejects.toMatchObject({ code: '42501' });
    });
  }
  // IA: el motor y la base rechazan los comandos nuevos sin ejecutarlos.
  for (const [comando, datos] of [
    ['crear_sucursal', { libro_id: libro, nombre: 'Sucursal IA' }],
    ['actualizar_sucursal', { libro_id: libro, sucursal_id: sucursal.id, activa: false }],
    ['crear_turno', { libro_id: libro, nombre: 'Turno IA' }],
    ['actualizar_turno', { libro_id: libro, turno_id: turno.id, activa: false }],
    ['configurar_mapeo_caja_fudo', { libro_id: libro, caja_fudo: 'Caja IA', sucursal_id: sucursal.id }],
  ] as const) {
    await expect(op(actorIa, comando, datos)).rejects.toMatchObject({ codigo: 'prohibido' });
    await enTransaccionDePrueba(async (tx) => {
      await comoActorSql(tx, dueno.id, { actor_tipo: 'ia', canal: 'mcp' });
      await expect(ejecutarEnSql(tx, comando, datos)).rejects.toMatchObject({ code: '42501' });
    });
  }

  expect(await listarCatalogosDimensiones(actorDueno, libro)).toEqual(antes);
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.auditoria where sujeto_id = ${sujeto}`)).toEqual(auditoriaAntes);
  expect(await listarMapeoCajasFudo(actorDueno, libro)).toEqual([{
    id: mapa.id, caja_fudo: 'Caja Propia', sucursal_id: sucursal.id, turno_id: turno.id,
  }]);
});

test('mapeo de cajas Fudo: permiso confirmar_propuestas, upsert normalizado, opcional turno y sin cruzar empresas', async () => {
  const { sujeto, libro } = await crearLibro();
  await compartirConProfesionalYLectura(sujeto);
  const otro = await crearLibro(actorTercero, '20111111112', 'Otra Empresa');
  const { libro: otroPropio } = await crearLibro();
  const centro = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Casa Centro' });
  const norte = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Casa Norte' });
  const manana = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14 });
  const ajeno = await op<Sucursal>(actorTercero, 'crear_sucursal', { libro_id: otro.libro, nombre: 'Casa Ajena' });
  const turnoAjeno = await op<Turno>(actorTercero, 'crear_turno', { libro_id: otro.libro, nombre: 'Turno Ajeno' });

  const creado = await op<Mapeo>(actorContador, 'configurar_mapeo_caja_fudo', {
    libro_id: libro, caja_fudo: 'Caja  Salón', sucursal_id: centro.id, turno_id: manana.id,
  });
  expect(creado).toEqual({
    id: expect.any(String), libro_id: libro, caja_fudo: 'Caja  Salón', sucursal_id: centro.id, turno_id: manana.id,
  });
  const actualizado = await op<Mapeo>(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: libro, caja_fudo: 'caja salon', sucursal_id: norte.id, turno_id: null,
  });
  expect(actualizado).toEqual({
    id: creado.id, libro_id: libro, caja_fudo: 'caja salon', sucursal_id: norte.id, turno_id: null,
  });
  expect(await listarMapeoCajasFudo(actorDueno, libro)).toEqual([enCatalogoMapeo(actualizado)]);
  expect((await listarCatalogosDimensiones(actorContador, libro)).mapeo_cajas_fudo)
    .toEqual([enCatalogoMapeo(actualizado)]);
  const auditoria = await conPostgres((bd) => bd<{
    antes: Record<string, unknown> | null; despues: Record<string, unknown>;
  }[]>`
    select detalle->'antes' as antes, detalle->'despues' as despues from public.auditoria
    where sujeto_id = ${sujeto} and accion = 'configurar_mapeo_caja_fudo' and detalle->>'mapeo_id' = ${creado.id}
    order by id`);
  expect(auditoria).toHaveLength(2);
  expect(auditoria[0].antes).toBeNull();
  expect(auditoria[0].despues).toMatchObject({ caja_fudo: 'Caja  Salón', sucursal_id: centro.id, turno_id: manana.id });
  expect(auditoria[1]).toMatchObject({
    antes: { caja_fudo: 'Caja  Salón', sucursal_id: centro.id, turno_id: manana.id },
    despues: { caja_fudo: 'caja salon', sucursal_id: norte.id, turno_id: null },
  });

  // Idempotencia del mapeo.
  const clave = randomUUID();
  const datos = { libro_id: libro, caja_fudo: 'Caja Idempotente', sucursal_id: centro.id, turno_id: manana.id };
  const primera = await op<Mapeo>(actorDueno, 'configurar_mapeo_caja_fudo', datos, clave);
  expect(await op(actorDueno, 'configurar_mapeo_caja_fudo', datos, clave)).toEqual(primera);
  await expect(op(actorDueno, 'configurar_mapeo_caja_fudo', { ...datos, caja_fudo: 'Otra' }, clave))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  expect((await listarMapeoCajasFudo(actorDueno, libro)).filter((m) => m.caja_fudo.startsWith('Caja Idempotente')))
    .toHaveLength(1);

  // Cruzar empresas se rechaza en el comando y en las claves foráneas compuestas.
  for (const datosCruzados of [
    { libro_id: libro, caja_fudo: 'Cruzada', sucursal_id: ajeno.id },
    { libro_id: libro, caja_fudo: 'Cruzada', sucursal_id: centro.id, turno_id: turnoAjeno.id },
    { libro_id: otroPropio, caja_fudo: 'Cruzada', sucursal_id: centro.id },
  ]) {
    await expect(op(actorDueno, 'configurar_mapeo_caja_fudo', datosCruzados))
      .rejects.toMatchObject({ codigo: 'entrada' });
  }
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`insert into public.mapeo_cajas_fudo (libro_id, caja_fudo, sucursal_id)
      values (${libro}, 'Cruzada FK', ${ajeno.id})`)).rejects.toMatchObject({
      code: '23503', constraint_name: 'mapeo_cajas_sucursal_fk',
    });
    await expect(tx.savepoint((sp) => sp`insert into public.mapeo_cajas_fudo (libro_id, caja_fudo, sucursal_id, turno_id)
      values (${libro}, 'Cruzada FK turno', ${centro.id}, ${turnoAjeno.id})`)).rejects.toMatchObject({
      code: '23503', constraint_name: 'mapeo_cajas_turno_fk',
    });
  });
  // Sin confirmar_propuestas no se mapea.
  await expect(op(actorLectura, 'configurar_mapeo_caja_fudo', {
    libro_id: libro, caja_fudo: 'Sin permiso', sucursal_id: centro.id,
  })).rejects.toMatchObject({ codigo: 'prohibido' });
  // Sucursal inactiva no se usa para mapear.
  const apagada = await op<Sucursal>(actorDueno, 'actualizar_sucursal', {
    libro_id: libro, sucursal_id: norte.id, activa: false,
  });
  await expect(op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: libro, caja_fudo: 'A sucursal inactiva', sucursal_id: apagada.id,
  })).rejects.toMatchObject({ codigo: 'conflicto' });
});

test('al aprobar el cierre guarda la foto {id, orden, activa}; cambios posteriores no la mueven y editarla se rechaza', async () => {
  const { libro } = await crearLibro();
  const centro = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Centro' });
  const norte = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Norte' });
  await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Sur' });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: libro, sucursal_id: norte.id, activa: false });
  const manana = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Mañana' });
  const tarde = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Tarde', hora_desde: 12, hora_hasta: 18 });
  await op(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: tarde.id, activa: false });

  const preparado = await prepararCierre(actorDueno, randomUUID(), {
    libro_id: libro, mes: '2026-01', resultado_control: 'ok',
  }) as { id: string };
  const periodoAbierto = await conPostgres((bd) => bd<{ estado: string; dimensiones_cierre: unknown }[]>`
    select estado, dimensiones_cierre from public.periodos where id = ${preparado.id}`);
  expect(periodoAbierto).toEqual([{ estado: 'listo_para_cerrar', dimensiones_cierre: null }]);

  // Cambios entre listo_para_cerrar y aprobar_cierre entran en la foto.
  await op(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Tarde' });
  const ultimoTurno = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Noche', hora_desde: 22, hora_hasta: 2 });
  const catalogo = await listarCatalogosDimensiones(actorDueno, libro);
  const fotoEsperada: Foto = {
    sucursales: [...catalogo.sucursales].sort((a, b) => a.orden - b.orden || a.id.localeCompare(b.id))
      .map(({ id, orden, activa }) => ({ id, orden, activa })),
    turnos: [...catalogo.turnos].sort((a, b) => a.orden - b.orden || a.id.localeCompare(b.id))
      .map(({ id, orden, activa }) => ({ id, orden, activa })),
  };
  await aprobarCierre(actorDueno, randomUUID(), preparado.id, { segundo_factor: dueno.segundoFactor() });
  const [cerrado] = await conPostgres((bd) => bd<{ estado: string; dimensiones_cierre: Foto }[]>`
    select estado, dimensiones_cierre from public.periodos where id = ${preparado.id}`);
  expect(cerrado.estado).toBe('cerrado');
  expect(cerrado.dimensiones_cierre).toEqual(fotoEsperada);
  expect(Object.keys(cerrado.dimensiones_cierre.sucursales[0]).sort()).toEqual(['activa', 'id', 'orden']);
  expect(Object.keys(cerrado.dimensiones_cierre.turnos[0]).sort()).toEqual(['activa', 'id', 'orden']);

  // Después de cerrar: alta, baja/reactivación y reordenamiento de catálogos.
  const nueva = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Posterior' });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: libro, sucursal_id: centro.id, activa: false });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: libro, sucursal_id: nueva.id, orden: 1 });
  await op(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: manana.id, activa: false });
  await op(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Extra posterior' });
  const [trasCambios] = await conPostgres((bd) => bd<{ dimensiones_cierre: Foto }[]>`
    select dimensiones_cierre from public.periodos where id = ${preparado.id}`);
  expect(trasCambios.dimensiones_cierre).toEqual(fotoEsperada);
  expect(cerrado.dimensiones_cierre.turnos.some((t) => t.id === ultimoTurno.id)).toBe(true);

  // La foto de un mes cerrado no se edita (el período cerrado es inmutable).
  await expect(conPostgres((bd) => bd`update public.periodos
    set dimensiones_cierre = '{"sucursales":[],"turnos":[]}'::jsonb where id = ${preparado.id}`))
    .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodos_cerrados_inmutables' });
  expect(await conPostgres((bd) => bd<{ dimensiones_cierre: Foto }[]>`
    select dimensiones_cierre from public.periodos where id = ${preparado.id}`)).toEqual([{ dimensiones_cierre: fotoEsperada }]);
});

test('CHECK de mes cerrado: un período abierto/listo no admite foto; controles negativos en rojo sin trigger de foto y sin CHECK', async () => {
  const { libro } = await crearLibro();
  const sucursal = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Centro' });

  const comprobarFoto = async (tx: TransaccionPrueba) => {
    const [periodo] = await tx<{ id: string }[]>`
      insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
      values (${libro}, '2026-01-01', 'ok', ${dueno.id}, 'persona', 'app') returning id`;
    await tx`update public.periodos set aprobado_por = ${dueno.id}, nombre_aprobador = 'Dueña de Ejemplo',
      aprobado_en = now() where id = ${periodo.id}`;
    const [fila] = await tx<{ dimensiones_cierre: Foto }[]>`
      select dimensiones_cierre from public.periodos where id = ${periodo.id}`;
    expect(fila.dimensiones_cierre).toEqual({
      sucursales: [{ id: sucursal.id, orden: 1, activa: true }], turnos: [],
    });
  };
  await enTransaccionDePrueba(comprobarFoto);
  await enTransaccionDePrueba(async (tx) => {
    await tx`drop trigger periodos_fijar_dimensiones_cierre on public.periodos`;
    await expect(comprobarFoto(tx)).rejects.toMatchObject({ name: 'AssertionError' });
  });

  const comprobarCheck = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`insert into public.periodos
      (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, dimensiones_cierre)
      values (${libro}, '2026-02-01', 'ok', ${dueno.id}, 'persona', 'app',
        '{"sucursales":[],"turnos":[]}'::jsonb)`)).rejects.toMatchObject({
      code: '23514', constraint_name: 'periodos_dimensiones_solo_cerrado',
    });
  };
  await enTransaccionDePrueba(comprobarCheck);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.periodos drop constraint periodos_dimensiones_solo_cerrado`;
    await expect(comprobarCheck(tx)).rejects.toMatchObject({ name: 'AssertionError' });
  });
  // La forma de la foto también se valida en la base.
  await enTransaccionDePrueba(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await expect(tx.savepoint((sp) => sp`insert into public.periodos
      (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
       aprobado_por, nombre_aprobador, aprobado_en, dimensiones_cierre)
      values (${libro}, '2026-03-01', 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueña', now(),
        '{"sucursales":{},"turnos":[]}'::jsonb)`)).rejects.toMatchObject({
      code: '23514', constraint_name: 'periodos_dimensiones_forma',
    });
  });
});

test('RLS de sucursales, turnos y mapeo: miembro lee, ajeno no ve ni escribe y sin RLS el control queda en rojo', async () => {
  const { sujeto, libro } = await crearLibro();
  await compartirConProfesionalYLectura(sujeto);
  const sucursal = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Centro RLS' });
  const turno = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Turno RLS', hora_desde: 8, hora_hasta: 12 });
  await op<Mapeo>(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: libro, caja_fudo: 'Caja RLS', sucursal_id: sucursal.id, turno_id: turno.id,
  });
  for (const tabla of ['sucursales', 'turnos', 'mapeo_cajas_fudo']) {
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, lectura.id, { actor_tipo: 'persona', canal: 'app' });
      expect(await tx`select 1 from public.${tx(tabla)} where libro_id = ${libro}`).toHaveLength(1);
    });
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'app' });
      expect(await tx`select 1 from public.${tx(tabla)} where libro_id = ${libro}`).toHaveLength(0);
    });
    // Control negativo: al apagar RLS, el ajeno ve la fila (la prueba de aislamiento se pondría en rojo).
    await enTransaccionDePrueba(async (tx) => {
      await tx`alter table public.${tx(tabla)} disable row level security`;
      await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'app' });
      expect(await tx`select 1 from public.${tx(tabla)} where libro_id = ${libro}`).toHaveLength(1);
    });
  }
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(tx.savepoint((sp) => sp`insert into public.sucursales (libro_id, nombre, orden)
      values (${libro}, 'Intrusa', 9)`)).rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint((sp) => sp`update public.turnos set nombre = 'Intruso' where id = ${turno.id}`))
      .rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint((sp) => sp`delete from public.mapeo_cajas_fudo where libro_id = ${libro}`))
      .rejects.toMatchObject({ code: '42501' });
  });
  await expect(listarCatalogosDimensiones(actorTercero, libro)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  expect(await listarSucursales(actorDueno, libro)).toHaveLength(1);
  expect(await listarTurnos(actorDueno, libro)).toHaveLength(1);
  expect(await listarMapeoCajasFudo(actorDueno, libro)).toHaveLength(1);
});

test('sucursales y turnos no se borran: el trigger rechaza DELETE directo', async () => {
  const { libro } = await crearLibro();
  const sucursal = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'No borrar' });
  const turno = await op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Turno no borrar' });
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`delete from public.sucursales where id = ${sucursal.id}`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'catalogo_no_se_borra' });
    await expect(tx.savepoint((sp) => sp`delete from public.turnos where id = ${turno.id}`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'catalogo_no_se_borra' });
  });
  expect(await listarSucursales(actorDueno, libro)).toEqual([enCatalogoSucursal(sucursal)]);
  expect(await listarTurnos(actorDueno, libro)).toEqual([enCatalogoTurno(turno)]);
});

test('concurrencia: cambiar una sucursal mientras se aprueba el cierre espera el bloqueo real, no hay deadlock y la foto es coherente', async () => {
  const { libro } = await crearLibro();
  const centro = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Centro Concurrente' });
  const preparado = await prepararCierre(actorDueno, randomUUID(), {
    libro_id: libro, mes: '2026-01', resultado_control: 'ok',
  }) as { id: string };
  await conPostgres((bd) => bd.unsafe(`
    create or replace function public.barrera_cierre_254() returns trigger language plpgsql as $$
    begin
      perform pg_advisory_xact_lock(254254::bigint);
      return new;
    end $$;
    drop trigger if exists barrera_cierre_254 on public.periodos;
    create trigger barrera_cierre_254 before update of aprobado_por on public.periodos
      for each row execute function public.barrera_cierre_254();`));

  let aprobacion!: Promise<unknown>;
  let catalogo!: Promise<unknown>;
  try {
    const resultados = await conPostgres(async (control) => {
      await control`select pg_advisory_lock(254254::bigint)`;
      type Estado = 'pendiente' | 'cumplida' | 'rechazada';
      let estadoAprobacion: Estado = 'pendiente';
      let estadoCatalogo: Estado = 'pendiente';
      const lanzadas: Promise<unknown>[] = [];
      const esperarFrenada = async (
        estado: () => Estado, mensaje: string, consulta: () => Promise<{ pid: number }[]>,
      ) => {
        for (let intento = 0; intento < 300; intento += 1) {
          if (estado() !== 'pendiente') throw new Error(`${mensaje} Terminó ${estado()}.`);
          const [fila] = await consulta();
          if (fila) return fila.pid;
          await new Promise((r) => setTimeout(r, 20));
        }
        throw new Error(mensaje);
      };
      let errorEspera: unknown;
      try {
        aprobacion = aprobarCierre(actorDueno, randomUUID(), preparado.id, { segundo_factor: dueno.segundoFactor() });
        lanzadas.push(aprobacion);
        void aprobacion.then(() => { estadoAprobacion = 'cumplida'; }, () => { estadoAprobacion = 'rechazada'; });
        const pidAprobacion = await esperarFrenada(
          () => estadoAprobacion,
          'La aprobación del cierre no quedó frenada en la barrera advisory.',
          async () => (await control<{ pid: number }[]>`
            select a.pid from pg_stat_activity a
            join pg_locks l on l.pid = a.pid
            where a.datname = current_database() and a.usename = 'finperz_motor'
              and a.query ilike '%aprobar_cierre%' and a.state = 'active'
              and a.wait_event_type = 'Lock' and a.wait_event = 'advisory'
              and l.locktype = 'advisory' and not l.granted
              and l.classid = 0 and l.objid = '254254'::oid and l.objsubid = 1`),
        );
        catalogo = op(actorDueno, 'actualizar_sucursal', { libro_id: libro, sucursal_id: centro.id, activa: false });
        lanzadas.push(catalogo);
        void catalogo.then(() => { estadoCatalogo = 'cumplida'; }, () => { estadoCatalogo = 'rechazada'; });
        await esperarFrenada(
          () => estadoCatalogo,
          'El cambio de sucursal no quedó esperando el bloqueo del libro que tiene la aprobación.',
          async () => (await control<{ pid: number }[]>`
            select a.pid from pg_stat_activity a
            where a.datname = current_database() and a.usename = 'finperz_motor'
              and a.query ilike '%ejecutar_comando%' and a.state = 'active'
              and a.pid <> ${pidAprobacion} and a.wait_event_type = 'Lock' and a.wait_event <> 'advisory'
              and ${pidAprobacion}::int = any(pg_blocking_pids(a.pid))
              and not (a.pid = any(pg_blocking_pids(${pidAprobacion})))`),
        );
      } catch (error) {
        errorEspera = error;
      } finally {
        await control`select pg_advisory_unlock(254254::bigint)`;
      }
      const resultados = await Promise.allSettled(lanzadas);
      if (errorEspera) throw errorEspera;
      return resultados;
    });
    expect(resultados.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await listarSucursales(actorDueno, libro)).toEqual([{ ...centro, activa: false }].map(enCatalogoSucursal));
    const [periodo] = await conPostgres((bd) => bd<{ estado: string; dimensiones_cierre: Foto }[]>`
      select estado, dimensiones_cierre from public.periodos where id = ${preparado.id}`);
    expect(periodo.estado).toBe('cerrado');
    expect(periodo.dimensiones_cierre).toEqual({
      sucursales: [{ id: centro.id, orden: 1, activa: true }], turnos: [],
    });
  } finally {
    await conPostgres((bd) => bd.unsafe(
      'drop trigger if exists barrera_cierre_254 on public.periodos; drop function if exists public.barrera_cierre_254();'));
  }
}, 20_000);

async function quitarMigracion254(tx: TransaccionPrueba) {
  await tx`drop function if exists finperz_privado.configurar_mapeo_caja_fudo(uuid,jsonb) cascade`;
  await tx`drop function if exists finperz_privado.guardar_turno(uuid,jsonb) cascade`;
  await tx`drop function if exists finperz_privado.guardar_sucursal(uuid,jsonb) cascade`;
  await tx`drop function if exists finperz_privado.fijar_dimensiones_cierre() cascade`;
  await tx`drop function if exists finperz_privado.verificar_turno_activo() cascade`;
  await tx`drop function if exists finperz_privado.turnos_se_superponen(uuid,uuid,integer,integer) cascade`;
  await tx`drop function if exists finperz_privado.rechazar_borrado_catalogo() cascade`;
  await tx`drop table if exists public.mapeo_cajas_fudo, public.turnos, public.sucursales cascade`;
  await tx`alter table public.periodos drop column if exists dimensiones_cierre cascade`;
  const [fila] = await tx<{ def: string }[]>`
    select pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure) as def`;
  const marca = `    when 'guardar_y_confirmar_lote_planilla' then
      respuesta := finperz_privado.guardar_y_confirmar_lote_planilla((p_datos->>'libro_id')::uuid, p_datos);
`;
  const inicio = fila.def.indexOf(marca);
  const fin = fila.def.indexOf('    else', inicio);
  expect(inicio).toBeGreaterThan(0);
  expect(fin).toBeGreaterThan(inicio);
  const anterior = `${fila.def.slice(0, inicio + marca.length)}${fila.def.slice(fin)}`;
  expect(anterior).not.toContain("when 'crear_sucursal'");
  await tx.unsafe(anterior);
}

test('migración #254: es posterior a 20261224110000, corre en base vacía y con datos y conserva los comandos previos', async () => {
  expect('20261224120000_sucursales_turnos.sql' > '20261224110000_lote_planilla_atomico.sql').toBe(true);
  const versiones = await conPostgres((bd) => bd<{ version: string }[]>`
    select version from supabase_migrations.schema_migrations
    where version in ('20261224100000', '20261224110000', '20261224120000') order by version`);
  expect(versiones.map((v) => v.version)).toEqual(['20261224100000', '20261224110000', '20261224120000']);

  // Base vacía: se deshace la migración dentro de una transacción y se vuelve a aplicar sin libros.
  await enTransaccionDePrueba(async (tx) => {
    await quitarMigracion254(tx);
    await tx`set local session_replication_role = replica`;
    await tx`truncate public.libros cascade`;
    await tx`set local session_replication_role = origin`;
    await tx.unsafe(MIGRACION_SIN_TRANSACCION);
    const tablas = await tx<{ tabla: string }[]>`
      select table_name as tabla from information_schema.tables
      where table_schema = 'public' and table_name in ('sucursales', 'turnos', 'mapeo_cajas_fudo') order by 1`;
    expect(tablas.map((t) => t.tabla)).toEqual(['mapeo_cajas_fudo', 'sucursales', 'turnos']);
    const [columna] = await tx<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns
      where table_schema = 'public' and table_name = 'periodos' and column_name = 'dimensiones_cierre'`;
    expect(columna.n).toBe(1);
    const [def] = await tx<{ def: string }[]>`
      select pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure) as def`;
    expect(def.def).toContain("when 'guardar_menu_empresa' then");
    expect(def.def).toContain("when 'guardar_y_confirmar_lote_planilla' then");
    expect(def.def).toContain("when 'crear_sucursal', 'actualizar_sucursal' then");
    expect(await tx`select count(*)::int as n from public.sucursales`).toEqual([{ n: 0 }]);
  });

  // Base con datos previos: un período ya cerrado antes de la migración conserva la foto NULL.
  const { libro } = await crearLibro();
  await enTransaccionDePrueba(async (tx) => {
    await quitarMigracion254(tx);
    const [cerradoPrevio] = await tx<{ id: string }[]>`
      insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
        aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}, '2026-01-01', 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueña', now()) returning id`;
    const [abiertoPrevio] = await tx<{ id: string }[]>`
      insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
      values (${libro}, '2026-02-01', 'ok', ${dueno.id}, 'persona', 'app') returning id`;
    const antes = await tx`select * from public.periodos where libro_id = ${libro} order by mes`;
    await tx.unsafe(MIGRACION_SIN_TRANSACCION);
    const despues = await tx<{ id: string; mes: string; aprobado_por: string | null; dimensiones_cierre: unknown }[]>`
      select id, to_char(mes, 'YYYY-MM') as mes, aprobado_por, dimensiones_cierre
      from public.periodos where libro_id = ${libro} order by mes`;
    expect(despues).toEqual([
      { id: cerradoPrevio.id, mes: '2026-01', aprobado_por: dueno.id, dimensiones_cierre: null },
      { id: abiertoPrevio.id, mes: '2026-02', aprobado_por: null, dimensiones_cierre: null },
    ]);
    expect(await tx`select count(*)::int as n from public.periodos where libro_id = ${libro}`).toEqual([{ n: antes.length }]);
    // Crear una sucursal nueva después de la migración no inventa foto retroactiva.
    await tx`insert into public.sucursales (libro_id, nombre, orden) values (${libro}, 'Sucursal nueva', 1)`;
    expect(await tx`select dimensiones_cierre from public.periodos where id = ${cerradoPrevio.id}`)
      .toEqual([{ dimensiones_cierre: null }]);
  });

  // Los comandos previos siguen despachándose (no caen en invalid_parameter_value).
  const menu = await op(actorDueno, 'guardar_menu_empresa', { libro_id: libro, items_ocultos: ['ia'] });
  expect(menu).toEqual({ libro_id: libro, items_ocultos: ['ia'] });
  const lote = await conPostgres(async (bd) => bd.begin(async (tx) => {
    await comoActorSql(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    return tx`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'guardar_y_confirmar_lote_planilla',
      ${JSON.stringify({ libro_id: libro, importacion_id: randomUUID(), huella: '0'.repeat(32) })}::text::jsonb)`;
  })).catch((error: unknown) => error);
  expect(lote).toMatchObject({ code: 'FZ409' });
});

test('migración #254 aborta si el ancla del despachador falta', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await quitarMigracion254(tx);
    const [fila] = await tx<{ def: string }[]>`
      select pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure) as def`;
    const sinAncla = fila.def.replace("when 'guardar_y_confirmar_lote_planilla' then", "when 'lote_renombrado' then");
    expect(sinAncla).not.toBe(fila.def);
    await tx.savepoint((sp) => sp.unsafe(sinAncla));
    await expect(tx.savepoint((sp) => sp.unsafe(MIGRACION_SIN_TRANSACCION)))
      .rejects.toThrow(/No se encontró el ancla única del despachador/);
  });
});

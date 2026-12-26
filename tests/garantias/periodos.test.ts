// F1-05: cierre y reversa con datos inventados. Garantías G2 y G5.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import { POST as revertir } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { GET as verPedido, POST as aprobar } from '../../apps/web/app/api/v1/cierres/[id]/route';
import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as registrar } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as listarCuentas, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { GET as verMes } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/route';
import { POST as preparar } from '../../apps/web/app/api/v1/libros/[id]/periodos/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { GET as sujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crear } from '../../apps/web/app/api/v1/sujetos/route';
import { POST as responderFinanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as responderVos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { registrarAsiento, UsuarioAutenticado } from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

let dueno: Sesion;
let contador: Sesion;
let lector: Sesion;
let ajeno: Sesion;
let sujetoId: string;
let libroId: string;
let libroPersonal: string;
let cajaId: string;
let ventasId: string;
let asientoOctubre: string;
let asientoOctubreSinReversa: string;
let asientoAbierto: string;
let octubreId: string;
let noviembreId: string;
let pendienteId: string;
let pendienteOrdenId: string;

const nombreDueno = 'Dueña de Ejemplo';
const nombreContador = 'Contador de Ejemplo';
const motivoAceptado = 'Diferencia inventada explicada al revisar el control.';
const mensajeAdvertencia = 'Hay un control con advertencia. Aceptá la diferencia con un motivo para cerrar.';
const mensajeOctubre = 'El período 10/2026 está cerrado. Para corregir, registrá una reversa en un mes abierto.';
const mensajeActor = 'Solo una persona puede aprobar el cierre.';
const cierreSoloPersona = { code: '42501', constraint_name: 'cierre_actor_persona', message: mensajeActor };
const mensajeOrden = (mes: string) => `Cerrá primero el período ${mes} de este libro.`;

function asiento(fecha: string) {
  return {
    fecha, tipo: 'manual', motivo: 'Venta de prueba',
    renglones: [{ cuenta_id: cajaId, debe: '100' }, { cuenta_id: ventasId, haber: '100' }],
  };
}

function registrarComo(fecha: string) {
  return registrar(solicitud(dueno.token, `/libros/${libroId}/asientos`, 'POST', asiento(fecha)), contexto(libroId));
}

function prepararMes(mes: string, resultado_control: string, clave = randomUUID(), actor = dueno, libro = libroId) {
  return preparar(solicitud(actor.token, `/libros/${libro}/periodos`, 'POST', { mes, resultado_control }, clave), contexto(libro));
}

function verPeriodo(mes: string, actor = dueno, libro = libroId) {
  return verMes(solicitud(actor.token, `/libros/${libro}/periodos/${mes}`), { params: Promise.resolve({ id: libro, mes }) });
}

function solicitarAprobacion(token: string, id: string, cuerpo: object, clave = randomUUID()) {
  return aprobar(solicitud(token, `/cierres/${id}`, 'POST', cuerpo, clave), contexto(id));
}

function cambiarPermisoContador(permisos: string[]) {
  return cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujetoId}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos,
  }), contexto(sujetoId));
}

beforeAll(async () => {
  await prepararMotor();
  const correo = (rol: string) => `${rol}-${randomUUID()}@example.com`;
  dueno = await entrar(correo('dueno'), true);
  lector = await entrar(correo('lector'), true);
  ajeno = await entrar(correo('ajeno'), true);
  ({ id: sujetoId } = await conEstado(crear(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-10-01',
  })), 201));
  const { libros } = await conEstado(sujeto(solicitud(dueno.token, `/sujetos/${sujetoId}`), contexto(sujetoId)), 200);
  libroId = libros.find(({ nombre }: { nombre: string }) => nombre === 'Negocio').id;
  // Un libro por sujeto: el segundo libro de la dueña es el de su sujeto personal (cuestionario, paso 2).
  await conEstado(responderVos(solicitud(dueno.token, '/cuestionario/vos', 'POST', { nombre: nombreDueno })), 200);
  ({ personal_id: libroPersonal } = await conEstado(responderFinanzas(solicitud(dueno.token, '/cuestionario/finanzas', 'POST', {
    lleva_finanzas_personales: true,
  })), 200));
  [{ id: libroPersonal }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.libros where sujeto_id = ${libroPersonal}`);

  const correoContador = correo('contador');
  const { id: invitacion } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujetoId}/invitaciones`, 'POST', {
    correo: correoContador,
  }), contexto(sujetoId)), 201);
  contador = await entrar(correoContador, false);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);

  await conPostgres(async (bd) => {
    await bd`update public.libros set fecha_arranque = '2026-10-15' where id = ${libroPersonal}`;
    await bd`insert into public.usuarios (id) values (${lector.id})`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${sujetoId}, ${lector.id}, 'lectura', array['ver'])`;
    for (const [id, nombre] of [[dueno.id, nombreDueno], [contador.id, nombreContador]]) {
      await bd`update auth.users set raw_user_meta_data = raw_user_meta_data || jsonb_build_object('nombre', ${nombre}::text)
        where id = ${id}`;
    }
  });
  const ruta = `/libros/${libroId}/cuentas`;
  await conEstado(cargarPlan(solicitud(dueno.token, ruta, 'POST'), contexto(libroId)), 201);
  const cuentas = await conEstado(listarCuentas(solicitud(dueno.token, ruta), contexto(libroId)), 200);
  cajaId = cuentas.find(({ codigo }: { codigo: string }) => codigo === '1.1.01.01').id;
  ventasId = cuentas.find(({ codigo }: { codigo: string }) => codigo === '4.1.01').id;
  ({ id: asientoOctubre } = await conEstado(registrarComo('2026-10-02'), 201));
  ({ id: asientoOctubreSinReversa } = await conEstado(registrarComo('2026-10-31'), 201));
  await conEstado(registrarComo('2026-11-01'), 201);
  ({ id: asientoAbierto } = await conEstado(registrarComo('2026-12-01'), 201));
  ({ id: noviembreId } = await conEstado(prepararMes('2026-11', 'ok'), 201));
  ({ id: pendienteId } = await conEstado(prepararMes('2026-12', 'advertencia'), 201));
}, 60_000);

afterAll(liberarMotor);

test('noviembre queda pendiente mientras octubre está abierto, por API y SQL con el rol de aprobación', async () => {
  expect(await conEstado(solicitarAprobacion(dueno.token, noviembreId, { segundo_factor: dueno.segundoFactor() }), 409))
    .toEqual({ error: mensajeOrden('10/2026') });
  await enTransaccionDePrueba(async (tx) => {
    await comoAprobadorSQL(tx);
    await rechaza(tx, (sp) => aprobarPorSQL(sp, noviembreId, null), {
      code: 'FZ409', constraint_name: 'periodos_cierre_en_orden', message: mensajeOrden('10/2026'),
    });
  });
  expect(await conEstado(verPeriodo('2026-11'), 200)).toMatchObject({ estado: 'listo_para_cerrar', aprobado_por: null });
});

test('el pedido deja octubre listo, protege el enlace y guarda quién aprobó la diferencia', async () => {
  expect(await conEstado(verPeriodo('2026-10'), 200)).toMatchObject({ mes: '2026-10', estado: 'abierto' });
  const clavePedido = randomUUID();
  const pedido = await conEstado(prepararMes('2026-10', 'advertencia', clavePedido), 201);
  octubreId = pedido.id;
  expect(pedido.enlace_aprobacion).toBe(`/api/v1/cierres/${octubreId}`);
  expect(await conEstado(prepararMes('2026-10', 'advertencia', clavePedido), 201)).toEqual(pedido);
  await conEstado(prepararMes('2026-10', 'ok'), 409);
  const consultar = (token: string) => verPedido(solicitud(token, pedido.enlace_aprobacion.slice('/api/v1'.length)), contexto(octubreId));
  await conEstado(consultar(''), 401);
  await conEstado(consultar(dueno.aal1), 403);
  await conEstado(consultar(ajeno.token), 404);
  await conEstado(verPeriodo('2026-10', ajeno), 404);
  for (const actor of [dueno, contador, lector]) {
    expect(await conEstado(consultar(actor.token), 200)).toMatchObject({
      estado: 'listo_para_cerrar', resultado_control: 'advertencia', preparado_por: dueno.id, aprobado_por: null,
    });
  }
  const motivo = { motivo_diferencia: motivoAceptado };
  await conEstado(solicitarAprobacion(ajeno.token, octubreId, motivo), 404);
  await conEstado(solicitarAprobacion(dueno.aal1, octubreId, motivo), 403);
  await conEstado(solicitarAprobacion(contador.token, octubreId, motivo), 403);
  await conEstado(solicitarAprobacion(lector.token, octubreId, motivo), 403);
  await conEstado(prepararMes('2027-01', 'ok', randomUUID(), lector), 403);
  expect(await conEstado(solicitarAprobacion(dueno.token, octubreId, {}), 409)).toEqual({ error: mensajeAdvertencia });
  expect(await conEstado(solicitarAprobacion(dueno.token, octubreId, motivo), 403)).toEqual({
    error: 'Confirmá la aprobación con el código de tu autenticador.',
  });
  await conEstado(solicitarAprobacion(dueno.token, octubreId, { ...motivo, actor_tipo: 'ia', aprobado_por: dueno.id }), 400);

  const clave = randomUUID();
  const cierre = await conEstado(solicitarAprobacion(dueno.token, octubreId, { ...motivo, segundo_factor: dueno.segundoFactor() }, clave), 200);
  expect(cierre).toEqual({ id: octubreId, estado: 'cerrado', aprobado_por: dueno.id, nombre_aprobador: nombreDueno });
  expect(await conEstado(solicitarAprobacion(dueno.token, octubreId, motivo, clave), 200)).toEqual(cierre);
  await conEstado(solicitarAprobacion(dueno.token, octubreId, { motivo_diferencia: 'Motivo diferente' }, clave), 409);
  await conEstado(solicitarAprobacion(dueno.token, octubreId, motivo), 409);
  expect(await conEstado(verPeriodo('2026-10', lector), 200)).toMatchObject({
    ...cierre, motivo_diferencia: motivoAceptado, aprobado_en: expect.any(String),
  });

  await conPostgres(async (bd) => {
    expect(await bd`select actor_id, actor_tipo, canal, detalle->>'nombre_aprobador' as nombre,
      detalle->>'motivo_diferencia' as motivo from public.auditoria
      where sujeto_id = ${sujetoId} and accion = 'aprobar_cierre' and detalle->>'periodo_id' = ${octubreId}`)
      .toEqual([{ actor_id: dueno.id, actor_tipo: 'persona', canal: 'api', nombre: nombreDueno, motivo: motivoAceptado }]);
    expect(await bd`select datos from finperz_privado.claves_idempotencia where usuario_id = ${dueno.id} and clave = ${clave}`)
      .toEqual([{ datos: { periodo_id: octubreId, motivo_diferencia: motivoAceptado } }]);
  });
});

test('octubre cerrado bloquea cargas y reversas por el motor y la API, pero la reversa entra en noviembre', async () => {
  expect(await conEstado(verPeriodo('2026-10', dueno, libroPersonal), 200)).toMatchObject({ estado: 'abierto' });
  const actor = await UsuarioAutenticado.desdeToken(dueno.token, 'api');
  for (const fecha of ['2026-10-01', '2026-10-31']) {
    expect(await conEstado(registrarComo(fecha), 409)).toEqual({ error: mensajeOctubre });
    await expect(registrarAsiento(actor, randomUUID(), { ...asiento(fecha), libro_id: libroId }))
      .rejects.toMatchObject({ codigo: 'conflicto', message: mensajeOctubre });
  }
  const reversa = (fecha: string) => revertir(
    solicitud(dueno.token, `/asientos/${asientoOctubre}/reversa`, 'POST', { fecha }), contexto(asientoOctubre),
  );
  expect(await conEstado(reversa('2026-10-02'), 409)).toEqual({ error: mensajeOctubre });
  const { id } = await conEstado(reversa('2026-11-01'), 201);
  await conPostgres(async (bd) => {
    expect(await bd`select fecha::text, tipo, revierte_a from public.asientos where id = ${id}`)
      .toEqual([{ fecha: '2026-11-01', tipo: 'reversa', revierte_a: asientoOctubre }]);
    expect(await bd`select fecha::text, tipo from public.asientos where id = ${asientoOctubre}`)
      .toEqual([{ fecha: '2026-10-02', tipo: 'manual' }]);
  });
});

test('el contador habilitado aprueba y la revocación se aplica con la misma sesión', async () => {
  const id = noviembreId;
  await enTransaccionDePrueba(async (tx) => {
    await comoAprobadorSQL(tx);
    expect(await aprobarPorSQL(tx, id, null)).toEqual([{ cierre: {
      id, estado: 'cerrado', aprobado_por: dueno.id, nombre_aprobador: nombreDueno,
    } }]);
  });
  await conEstado(cambiarPermisoContador(['ver', 'aprobar_cierre']), 200);
  await conEstado(cambiarPermisoContador(['ver']), 200);
  await conEstado(solicitarAprobacion(contador.token, id, { segundo_factor: contador.segundoFactor() }), 403);
  await conEstado(cambiarPermisoContador(['ver', 'aprobar_cierre']), 200);
  const cierre = await conEstado(solicitarAprobacion(contador.token, id, { segundo_factor: contador.segundoFactor() }), 200);
  expect(cierre).toEqual({ id, estado: 'cerrado', aprobado_por: contador.id, nombre_aprobador: nombreContador });
  await conEstado(cambiarPermisoContador(['ver']), 200);
});

test('la IA con una sesión firmada a nombre de la dueña puede preparar, pero Postgres le rechaza la aprobación por API', async () => {
  // Auth local emite la sesión del mismo dueño con el tipo de actor en metadatos administrados.
  const tokenIa = await conPostgres(async (bd) => {
    await bd`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"actor_tipo":"ia"}'::jsonb where id = ${dueno.id}`;
    try {
      return await dueno.renovarToken();
    } finally {
      await bd`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"actor_tipo":"persona"}'::jsonb where id = ${dueno.id}`;
    }
  });
  const sesionIa = { ...dueno, token: tokenIa };
  const { id } = await conEstado(prepararMes('2027-01', 'ok', randomUUID(), sesionIa), 201);
  expect(await conEstado(solicitarAprobacion(tokenIa, id, { segundo_factor: dueno.segundoFactor() }), 403))
    .toEqual({ error: mensajeActor });
  await conEstado(registrar(
    solicitud(tokenIa, `/libros/${libroId}/asientos`, 'POST', asiento('2027-01-01')), contexto(libroId),
  ), 403);
  expect(await conEstado(verPeriodo('2027-01'), 200)).toMatchObject({
    id, estado: 'listo_para_cerrar', preparado_por: dueno.id, preparado_actor_tipo: 'ia', preparado_canal: 'api',
    aprobado_por: null,
  });
  await conPostgres(async (bd) => {
    expect(await bd`select accion, actor_id, actor_tipo, canal from public.auditoria
      where sujeto_id = ${sujetoId} and detalle->>'periodo_id' = ${id}`)
      .toEqual([{ accion: 'preparar_cierre', actor_id: dueno.id, actor_tipo: 'ia', canal: 'api' }]);
  });
});

async function comprobarSegundoFactor(id: string) {
  const segundo_factor = { ...dueno.segundoFactor(), codigo: dueno.codigoIncorrecto() };
  await conEstado(solicitarAprobacion(dueno.token, id, { segundo_factor }), 403);
}

test('control negativo de MFA: una sesión AAL2 con código inválido solo cierra si se omite la verificación', async () => {
  const { id } = await conEstado(prepararMes('2026-10', 'ok', randomUUID(), dueno, libroPersonal), 201);
  await comprobarSegundoFactor(id);
  expect(await conEstado(verPeriodo('2026-10', dueno, libroPersonal), 200)).toMatchObject({ estado: 'listo_para_cerrar' });
  const sinVerificar = vi.spyOn(UsuarioAutenticado.prototype, 'confirmarSegundoFactor').mockResolvedValue(undefined);
  try {
    await expect(comprobarSegundoFactor(id)).rejects.toThrow('expected 200 to be 403');
    expect(sinVerificar).toHaveBeenCalledOnce();
  } finally {
    sinVerificar.mockRestore();
  }
  expect(await conEstado(verPeriodo('2026-10', dueno, libroPersonal), 200)).toMatchObject({ estado: 'cerrado' });
  const { id: otroPedido } = await conEstado(prepararMes('2026-11', 'ok', randomUUID(), dueno, libroPersonal), 201);
  await comprobarSegundoFactor(otroPedido);
});

const rechaza = async (tx: TransaccionPrueba, consulta: (sp: TransaccionPrueba) => Promise<unknown>, error: object) => {
  await expect(tx.savepoint(consulta)).rejects.toMatchObject(error);
};
const quitarTrigger = (tabla: string, trigger: string) => (tx: TransaccionPrueba) =>
  tx`alter table ${tx(`public.${tabla}`)} disable trigger ${tx(trigger)}`;
const quitarRestriccion = (tabla: string, restriccion: string) => (tx: TransaccionPrueba) =>
  tx`alter table ${tx(`public.${tabla}`)} drop constraint ${tx(restriccion)}`;
const octubreCerrado = { code: 'FZ409', constraint_name: 'periodo_cerrado', message: mensajeOctubre };

function cargarPorSQL(tx: TransaccionPrueba, fecha: string, libro = libroId) {
  return tx`insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (${libro}, ${fecha}, 'manual', 'Asiento directo de prueba', ${dueno.id}, 'persona', 'api')`;
}

function aprobarPorSQL(tx: TransaccionPrueba, id: string, motivo: string | null) {
  return tx`select public.aprobar_cierre(${randomUUID()}::uuid, ${id}::uuid, ${motivo}) as cierre`;
}

async function comoAprobadorSQL(
  tx: TransaccionPrueba, actor = dueno, contexto: { aal?: string; actor_tipo?: string; canal?: string } = {
    actor_tipo: 'persona', canal: 'api',
  },
) {
  await tx`reset role`;
  // Postgres local nativo administra el rol, pero no puede asumirlo hasta esta concesión temporal.
  const [rol] = await tx<{ puede: boolean }[]>`select pg_has_role(current_user, 'finperz_aprobador', 'SET') as puede`;
  if (!rol.puede) await tx`grant finperz_aprobador to current_user with inherit false, set true`;
  const { aal, ...contextoActor } = contexto;
  await comoUsuarioSQL(tx, actor.id, contextoActor, aal);
  await tx`set local role finperz_aprobador`;
}

test('Postgres requiere un actor humano explícito y AAL2 incluso con el rol de aprobación', async () => {
  await enTransaccionDePrueba(async (tx) => {
    for (const actor_tipo of ['proceso', undefined]) {
      await comoAprobadorSQL(tx, dueno, { actor_tipo, canal: 'api' });
      await rechaza(tx, (sp) => aprobarPorSQL(sp, pendienteId, motivoAceptado), cierreSoloPersona);
    }
    await comoAprobadorSQL(tx, dueno, { actor_tipo: 'persona', canal: 'api', aal: 'aal1' });
    await rechaza(tx, (sp) => aprobarPorSQL(sp, pendienteId, motivoAceptado), { code: '42501', constraint_name: 'cierre_aal2' });
  });
});

test('una transacción con una instantánea anterior debe reintentar después del cierre', async () => {
  const { id } = await conEstado(verPeriodo('2026-11', dueno, libroPersonal), 200);
  await conPostgres(async (bd) => {
    await expect(bd.begin('isolation level repeatable read', async (tx) => {
      await tx`select revision_periodos from public.libros where id = ${libroPersonal}`;
      await conEstado(solicitarAprobacion(dueno.token, id, { segundo_factor: dueno.segundoFactor() }), 200);
      await cargarPorSQL(tx, '2026-11-05', libroPersonal);
    })).rejects.toMatchObject({ code: '40001' });
  });
  await enTransaccionDePrueba((tx) => rechaza(tx, (sp) => cargarPorSQL(sp, '2026-11-05', libroPersonal), {
    code: 'FZ409', constraint_name: 'periodo_cerrado', message: expect.stringContaining('El período 11/2026 está cerrado.'),
  }));
  ({ id: pendienteOrdenId } = await conEstado(prepararMes('2027-01', 'ok', randomUUID(), dueno, libroPersonal), 201));
});

test('el comando general tampoco admite aprobar y authenticated no puede asumir el rol', async () => {
  await enTransaccionDePrueba(async (tx) => {
    expect(await tx`select rolcanlogin, pg_has_role('authenticated', 'finperz_aprobador', 'SET') as authenticated,
      pg_has_role('finperz_motor', 'finperz_aprobador', 'SET') as motor
      from pg_roles where rolname = 'finperz_aprobador'`).toEqual([{ rolcanlogin: false, authenticated: false, motor: true }]);
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const datos = { periodo_id: pendienteId, motivo_diferencia: motivoAceptado };
    await rechaza(tx, (sp) => sp`select * from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'aprobar_cierre', ${JSON.stringify(datos)}::text::jsonb)`, { code: '22023' });
    await rechaza(tx, (sp) => sp`insert into public.periodos
      (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
      values (${libroId}, '2027-02-01', 'ok', ${dueno.id}, 'persona', 'api')`, { code: '42501' });
    await rechaza(tx, (sp) => sp`update public.periodos set resultado_control = 'ok' where id = ${pendienteId}`, { code: '42501' });
    await rechaza(tx, (sp) => sp`delete from public.periodos where id = ${pendienteId}`, { code: '42501' });
  });
});

function prepararPorSQL(tx: TransaccionPrueba) {
  const datos = { libro_id: libroId, mes: '2027-03-01', resultado_control: 'ok' };
  return tx<{ respuesta: { id: string } }[]>`select * from public.ejecutar_comando(
    ${randomUUID()}::uuid, 'preparar_cierre', ${JSON.stringify(datos)}::text::jsonb)`;
}

test('el comando conserva el actor y canal explícitos en el pedido y la auditoría', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    const [{ respuesta: { id } }] = await prepararPorSQL(tx);
    expect(await tx`select preparado_actor_tipo, preparado_canal from public.periodos where id = ${id}`)
      .toEqual([{ preparado_actor_tipo: 'persona', preparado_canal: 'app' }]);
    expect(await tx`select actor_tipo, canal from public.auditoria where detalle->>'periodo_id' = ${id}`)
      .toEqual([{ actor_tipo: 'persona', canal: 'app' }]);
  });
});

test('el motor rechaza una sesión real sin el tipo de actor firmado por Auth', async () => {
  const token = await conPostgres(async (bd) => {
    await bd`update auth.users set raw_app_meta_data = raw_app_meta_data - 'actor_tipo' where id = ${dueno.id}`;
    try {
      return await dueno.renovarToken();
    } finally {
      await bd`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"actor_tipo":"persona"}'::jsonb where id = ${dueno.id}`;
    }
  });
  expect(await conEstado(prepararMes('2027-03', 'ok', randomUUID(), { ...dueno, token }), 403))
    .toEqual({ error: 'El tipo de actor de la sesión no es válido.' });
});

// Si G1 rechaza antes, se la suspende en ambas corridas para comprobar G2 de forma independiente.
const protecciones: {
  nombre: string;
  quitar: (tx: TransaccionPrueba) => Promise<unknown>;
  comprobar: (tx: TransaccionPrueba) => Promise<unknown>;
  aislar?: (tx: TransaccionPrueba) => Promise<unknown>;
  errorSinProteccion?: string;
}[] = [
  {
    nombre: 'G2 · alta de asiento en un mes cerrado',
    quitar: quitarTrigger('asientos', 'asientos_fecha_periodo_abierto'),
    comprobar: (tx) => rechaza(tx, (sp) => cargarPorSQL(sp, '2026-10-31'), octubreCerrado),
  },
  {
    nombre: 'G2 · cambio de un asiento cerrado',
    aislar: quitarTrigger('asientos', 'asientos_inmutables'),
    quitar: quitarTrigger('asientos', 'asientos_fecha_periodo_abierto'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`update public.asientos set motivo = 'Cambio inventado'
      where id = ${asientoOctubreSinReversa}`, octubreCerrado),
  },
  {
    nombre: 'G2 · mover un asiento abierto a un mes cerrado',
    aislar: quitarTrigger('asientos', 'asientos_inmutables'),
    quitar: quitarTrigger('asientos', 'asientos_fecha_periodo_abierto'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`update public.asientos set fecha = '2026-10-31'
      where id = ${asientoAbierto}`, octubreCerrado),
  },
  {
    nombre: 'G2 · baja de un asiento en un mes cerrado',
    aislar: async (tx) => {
      await quitarTrigger('asientos', 'asientos_inmutables')(tx);
      await quitarRestriccion('renglones', 'renglones_asiento_id_fkey')(tx);
    },
    quitar: quitarTrigger('asientos', 'asientos_fecha_periodo_abierto'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`delete from public.asientos where id = ${asientoOctubreSinReversa}`, octubreCerrado),
  },
  {
    nombre: 'G2 · alta de renglón en un mes cerrado',
    aislar: quitarTrigger('renglones', 'renglones_preparar'),
    quitar: quitarTrigger('renglones', 'renglones_fecha_periodo_abierto'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`insert into public.renglones (asiento_id, orden, cuenta_id, debe, moneda)
      values (${asientoOctubreSinReversa}, 50, ${cajaId}, 10, 'ARS')`, octubreCerrado),
  },
  {
    nombre: 'G2 · cambio de un renglón cerrado',
    aislar: quitarTrigger('renglones', 'renglones_inmutables'),
    quitar: quitarTrigger('renglones', 'renglones_fecha_periodo_abierto'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`update public.renglones set debe = debe + 1
      where asiento_id = ${asientoOctubreSinReversa} and orden = 1`, octubreCerrado),
  },
  {
    nombre: 'G2 · mover un renglón abierto a un mes cerrado',
    aislar: quitarTrigger('renglones', 'renglones_inmutables'),
    quitar: quitarTrigger('renglones', 'renglones_fecha_periodo_abierto'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`update public.renglones set asiento_id = ${asientoOctubreSinReversa}, orden = 50
      where asiento_id = ${asientoAbierto} and orden = 1`, octubreCerrado),
  },
  {
    nombre: 'G2 · baja de renglón en un mes cerrado',
    aislar: quitarTrigger('renglones', 'renglones_inmutables'),
    quitar: quitarTrigger('renglones', 'renglones_fecha_periodo_abierto'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`delete from public.renglones
      where asiento_id = ${asientoOctubreSinReversa}`, octubreCerrado),
  },
  {
    nombre: 'G2 · el período cerrado no se reabre',
    quitar: quitarTrigger('periodos', 'periodos_cerrados_inmutables'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`update public.periodos
      set aprobado_por = null, nombre_aprobador = null, aprobado_en = null, motivo_diferencia = null,
        dimensiones_cierre = null
      where id = ${octubreId}`, { code: 'FZ409', constraint_name: 'periodos_cerrados_inmutables' }),
  },
  {
    nombre: 'G2 · el período cerrado no se borra',
    quitar: quitarTrigger('periodos', 'periodos_cerrados_inmutables'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`delete from public.periodos where id = ${octubreId}`,
      { code: 'FZ409', constraint_name: 'periodos_cerrados_inmutables' }),
  },
  {
    nombre: 'G2 · no se vacía la tabla de períodos cerrados',
    quitar: quitarTrigger('periodos', 'periodos_cerrados_truncate'),
    comprobar: (tx) => rechaza(tx, (sp) => sp`truncate public.periodos`,
      { code: 'FZ409', constraint_name: 'periodos_cerrados_inmutables' }),
  },
  {
    nombre: 'G2 · una advertencia requiere que se acepte la diferencia con motivo',
    quitar: quitarRestriccion('periodos', 'periodos_advertencia_con_motivo'),
    comprobar: async (tx) => {
      await comoAprobadorSQL(tx);
      await rechaza(tx, (sp) => aprobarPorSQL(sp, pendienteId, '  '),
        { code: '23514', constraint_name: 'periodos_advertencia_con_motivo' });
    },
  },
  {
    nombre: 'G2 · authenticated no puede invocar la aprobación reservada al rol del motor',
    quitar: (tx) => tx`grant execute on function public.aprobar_cierre(uuid, uuid, text) to authenticated`,
    comprobar: async (tx) => {
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      await rechaza(tx, (sp) => aprobarPorSQL(sp, pendienteId, motivoAceptado),
        { code: '42501', message: expect.stringContaining('permission denied for function aprobar_cierre') });
    },
  },
  {
    nombre: 'G2 · la IA que actúa con la identidad del dueño no puede aprobar el cierre',
    quitar: (tx) => tx`create or replace function finperz_privado.exigir_actor_cierre()
      returns void language plpgsql set search_path = '' as $$
      begin
        if auth.jwt()->>'aal' is distinct from 'aal2' then
          raise insufficient_privilege using constraint = 'cierre_aal2';
        end if;
      end;
      $$`,
    comprobar: async (tx) => {
      await comoAprobadorSQL(tx, dueno, { actor_tipo: 'ia', canal: 'api' });
      await rechaza(tx, (sp) => aprobarPorSQL(sp, pendienteId, motivoAceptado), cierreSoloPersona);
    },
  },
  {
    nombre: 'G2 · el rol de aprobación no saltea un mes sin cerrar',
    quitar: (tx) => tx`create or replace function finperz_privado.exigir_cierres_anteriores(
      p_libro uuid, p_arranque date, p_mes date
    ) returns void language plpgsql set search_path = '' as $$ begin return; end; $$`,
    comprobar: async (tx) => {
      await comoAprobadorSQL(tx);
      await rechaza(tx, (sp) => aprobarPorSQL(sp, pendienteOrdenId, null), {
        code: 'FZ409', constraint_name: 'periodos_cierre_en_orden', message: mensajeOrden('12/2026'),
      });
    },
  },
  ...(['actor_tipo', 'canal'] as const).map((campo) => ({
    nombre: `el comando exige ${campo} en el JWT de Postgres`,
    quitar: (tx: TransaccionPrueba) => tx`create or replace function finperz_privado.contexto_actor()
      returns table (actor_tipo text, canal text) language sql stable set search_path = '' as $$
        select coalesce(auth.jwt()->>'actor_tipo', 'persona'), coalesce(auth.jwt()->>'canal', 'api');
      $$`,
    comprobar: async (tx: TransaccionPrueba) => {
      const incompleto = campo === 'actor_tipo' ? { canal: 'api' } : { actor_tipo: 'persona' };
      await comoUsuarioSQL(tx, dueno.id, incompleto);
      await rechaza(tx, prepararPorSQL, { code: '42501', constraint_name: 'contexto_actor_requerido' });
    },
  })),
  {
    nombre: 'G2 · la base comprueba aprobar_cierre aunque la llamada venga del rol del motor',
    quitar: (tx) => tx`create or replace function finperz_privado.exigir_permiso_cierre(p_sujeto uuid)
      returns void language plpgsql set search_path = '' as $$ begin return; end; $$`,
    comprobar: async (tx) => {
      for (const persona of [contador, lector]) {
        await comoAprobadorSQL(tx, persona);
        await rechaza(tx, (sp) => aprobarPorSQL(sp, pendienteId, motivoAceptado), { code: '42501' });
      }
    },
  },
  {
    nombre: 'G5 · authenticated carece de escritura directa sobre períodos',
    quitar: (tx) => tx`grant insert, update, delete on public.periodos to authenticated`,
    errorSinProteccion: 'to deeply equal',
    comprobar: async (tx) => {
      expect(await tx`select has_table_privilege('authenticated', 'public.periodos', 'INSERT') as alta,
        has_table_privilege('authenticated', 'public.periodos', 'UPDATE') as cambio,
        has_table_privilege('authenticated', 'public.periodos', 'DELETE') as baja`)
        .toEqual([{ alta: false, cambio: false, baja: false }]);
    },
  },
];

test.each(protecciones)('$nombre', ({ comprobar, aislar }) => enTransaccionDePrueba(async (tx) => {
  await aislar?.(tx);
  await comprobar(tx);
}));

test.each(protecciones)('control negativo: $nombre', async ({ comprobar, aislar, quitar, errorSinProteccion }) => {
  await enTransaccionDePrueba(async (tx) => {
    await aislar?.(tx);
    await quitar(tx);
    await expect(comprobar(tx), 'sin la protección, la comprobación tiene que fallar')
      .rejects.toThrow(errorSinProteccion ?? 'promise resolved');
  });
  await enTransaccionDePrueba(async (tx) => {
    await aislar?.(tx);
    await comprobar(tx);
  });
});

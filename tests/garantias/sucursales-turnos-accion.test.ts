// #257: las acciones del servidor de Sucursales y turnos rechazan rol o empresa ajena aunque se llamen directo.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ persona: null as unknown }));

vi.mock('../../apps/web/auth/sesion', () => ({ leerPersona: async () => mocks.persona }));
vi.mock('../../apps/web/node_modules/next/cache.js', () => ({ revalidatePath: () => undefined }));
vi.mock('../../apps/web/node_modules/next/navigation.js', () => ({
  redirect: (ruta: string) => { throw new Error(`redirección inesperada a ${ruta}`); },
}));

import { guardarCaja, guardarCatalogo } from '../../apps/web/app/configuracion/sucursales-turnos/acciones';
import { conPostgres } from '../../packages/db/test/postgres';
import { ejecutarComando, listarCatalogosDimensiones, UsuarioAutenticado } from '../../packages/motor/src';
import { entrar, liberarMotor, prepararMotor } from './entorno';

let dueno: UsuarioAutenticado;
let contador: UsuarioAutenticado;
let lector: UsuarioAutenticado;
let tercero: UsuarioAutenticado;
let sujeto: string;
let libro: string;

const operar = (actor: UsuarioAutenticado, operacion: string, datos: object) =>
  ejecutarComando(actor, operacion as Parameters<typeof ejecutarComando>[1], randomUUID(), datos);

beforeAll(async () => {
  await prepararMotor();
  const sDueno = await entrar(`suc-accion-dueno-${randomUUID()}@example.com`, true);
  const sContador = await entrar(`suc-accion-contador-${randomUUID()}@example.com`, true);
  const sLector = await entrar(`suc-accion-lector-${randomUUID()}@example.com`, true);
  const sTercero = await entrar(`suc-accion-tercero-${randomUUID()}@example.com`, true);
  dueno = await UsuarioAutenticado.desdeToken(sDueno.token, 'app');
  contador = await UsuarioAutenticado.desdeToken(sContador.token, 'app');
  lector = await UsuarioAutenticado.desdeToken(sLector.token, 'app');
  tercero = await UsuarioAutenticado.desdeToken(sTercero.token, 'app');
  await conPostgres(async (bd) => {
    for (const actor of [dueno, contador, lector, tercero]) {
      await bd`insert into public.usuarios (id) values (${actor.id}) on conflict do nothing`;
    }
  });
  await operar(dueno, 'responder_vos', { nombre: 'Titular Acciones Inventado', profesionales: [] });
  await operar(dueno, 'responder_finanzas', { lleva_finanzas_personales: false });
  const negocio = await operar(dueno, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo',
    forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string; libro_id: string };
  sujeto = negocio.sujeto_id;
  libro = negocio.libro_id;
  await conPostgres(async (bd) => {
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
      values (${sujeto}, ${contador.id}, 'profesional', array['ver', 'confirmar_propuestas']::text[], 'contador'),
        (${sujeto}, ${lector.id}, 'lectura', array['ver']::text[], null) on conflict do nothing`;
  });
}, 60_000);

afterAll(liberarMotor);

test('guardarCatalogo crea con idempotencia y rechaza a no dueño o empresa ajena sin cambios', async () => {
  mocks.persona = dueno;
  const claveSucursal = randomUUID();
  const datosSucursal = { libro_id: libro, tipo: 'sucursal' as const, nombre: 'Centro', clave: claveSucursal };
  expect(await guardarCatalogo(datosSucursal)).toEqual({ ok: true });
  expect(await guardarCatalogo(datosSucursal)).toEqual({ ok: true });
  const claveTurno = randomUUID();
  const datosTurno = {
    libro_id: libro, tipo: 'turno' as const, nombre: 'Mañana', hora_desde: 7, hora_hasta: 14, clave: claveTurno,
  };
  expect(await guardarCatalogo(datosTurno)).toEqual({ ok: true });
  expect(await guardarCatalogo(datosTurno)).toEqual({ ok: true });
  const catalogo = await listarCatalogosDimensiones(dueno, libro);
  expect(catalogo.sucursales.map((s) => s.nombre)).toEqual(['Centro']);
  expect(catalogo.turnos.map((t) => [t.nombre, t.hora_desde, t.hora_hasta])).toEqual([['Mañana', 7, 14]]);

  for (const actor of [contador, lector]) {
    mocks.persona = actor;
    const rechazo = await guardarCatalogo({ libro_id: libro, tipo: 'sucursal', nombre: 'No autorizada', clave: randomUUID() });
    expect(rechazo.ok).toBeUndefined();
    expect(rechazo.error).toMatch(/permiso/i);
    const rechazoTurno = await guardarCatalogo({
      libro_id: libro, tipo: 'turno', nombre: 'No autorizado', hora_desde: 15, hora_hasta: 18, clave: randomUUID(),
    });
    expect(rechazoTurno.ok).toBeUndefined();
    expect(rechazoTurno.error).toMatch(/permiso/i);
  }
  mocks.persona = tercero;
  expect((await guardarCatalogo({ libro_id: libro, tipo: 'sucursal', nombre: 'Intrusa', clave: randomUUID() })).error)
    .toMatch(/No se encontró/i);
  const despues = await listarCatalogosDimensiones(dueno, libro);
  expect(despues.sucursales.map((s) => s.nombre)).toEqual(['Centro']);
  expect(despues.turnos.map((t) => t.nombre)).toEqual(['Mañana']);
});

test('guardarCaja permite confirmar propuestas y rechaza solo ver o empresa ajena sin cambios', async () => {
  const [sucursal] = (await listarCatalogosDimensiones(dueno, libro)).sucursales;
  const [turno] = (await listarCatalogosDimensiones(dueno, libro)).turnos;
  mocks.persona = contador;
  expect(await guardarCaja({
    libro_id: libro, caja_fudo: 'Caja Acción', sucursal_id: sucursal.id, turno_id: turno.id, clave: randomUUID(),
  })).toEqual({ ok: true });
  expect((await listarCatalogosDimensiones(dueno, libro)).mapeo_cajas_fudo).toEqual([{
    id: expect.any(String), caja_fudo: 'Caja Acción', sucursal_id: sucursal.id, turno_id: turno.id,
  }]);

  for (const actor of [lector, tercero]) {
    mocks.persona = actor;
    const rechazo = await guardarCaja({
      libro_id: libro, caja_fudo: 'Caja sin permiso', sucursal_id: sucursal.id, turno_id: null, clave: randomUUID(),
    });
    expect(rechazo.ok).toBeUndefined();
    expect(rechazo.error).toMatch(actor === lector ? /permiso/i : /No se encontró/i);
  }
  mocks.persona = dueno;
  expect((await guardarCaja({
    libro_id: libro, caja_fudo: 'Caja sin sucursal', sucursal_id: null, turno_id: turno.id, clave: randomUUID(),
  })).error).toMatch(/Sin sucursal/i);
  expect((await listarCatalogosDimensiones(dueno, libro)).mapeo_cajas_fudo.map((m) => m.caja_fudo))
    .toEqual(['Caja Acción']);
  expect(await guardarCaja({
    libro_id: libro, caja_fudo: 'Caja Acción', sucursal_id: null, turno_id: null, clave: randomUUID(),
  })).toEqual({ ok: true });
  expect((await listarCatalogosDimensiones(dueno, libro)).mapeo_cajas_fudo).toEqual([]);
});

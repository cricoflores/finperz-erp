// #370 (363-A) · Efectivo en otras monedas (1.1.01.02) en USD. Datos 100% inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { conPostgres } from '../../packages/db/test/postgres';
import {
  consultarEstadoEfectivoOtrasMonedas, consultarPlanCuentas, ejecutarComando, registrarAsiento, registrarCotizacion,
  UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion,
} from './entorno';

type Comando = Parameters<typeof ejecutarComando>[1];
const enRojo = { name: 'AssertionError' };
let dueno: Sesion;
let actor: UsuarioAutenticado;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`efectivo-${randomUUID()}@example.com`, true);
  actor = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
}, 90_000);
afterAll(liberarMotor);

const op = <T = Record<string, unknown>>(a: ActorOperacion, comando: Comando, datos: object, clave = randomUUID()) =>
  ejecutarComando(a, comando, clave, datos) as Promise<T>;

async function crearLibro() {
  const { id: sujeto } = await op<{ id: string }>(actor, 'crear_sujeto', {
    nombre: `Efectivo ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await op(actor, 'cargar_plan_gastronomia', { libro_id: fila.id });
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${fila.id}`);
  return { sujeto, libro: fila.id, cuentas: Object.fromEntries(cuentas.map((c) => [c.codigo, c.id])) as Record<string, string> };
}

async function crearLibroPersonal() {
  const persona = await entrar(`efectivo-p-${randomUUID()}@example.com`, true);
  const actorPersonal = await UsuarioAutenticado.desdeToken(persona.token, 'app');
  await op(actorPersonal, 'responder_vos', { nombre: 'Persona Inventada' });
  await op(actorPersonal, 'responder_finanzas', {
    lleva_finanzas_personales: true, cuentas_personales: [], uso_mixto: [],
  });
  const init = await op<{ libro_id: string }>(actorPersonal, 'inicializar_mis_finanzas', {});
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${init.libro_id}`);
  return { persona, libro: init.libro_id, cuentas: Object.fromEntries(cuentas.map((c) => [c.codigo, c.id])) as Record<string, string> };
}

async function cambiarFuncion(tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0], firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

async function comandoEnTx(tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0], operacion: string, datos: object) {
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}

test('1 · libro nuevo de negocio y de Mis finanzas: 1.1.01.02 nace en dólares', async () => {
  const negocio = await crearLibro();
  const personal = await crearLibroPersonal();
  const filas = await conPostgres((bd) => bd<{ plan: string; moneda: string | null }[]>`
    select plan, moneda from finperz_privado.plan_base where codigo = '1.1.01.02' order by plan`);
  expect(filas).toEqual([{ plan: 'negocio', moneda: 'USD' }, { plan: 'personal', moneda: 'USD' }]);
  const moneda = async (libro: string) => (await conPostgres((bd) => bd<{ moneda: string }[]>`
    select moneda from public.cuentas where libro_id = ${libro} and codigo = '1.1.01.02'`))[0].moneda;
  expect(await moneda(negocio.libro)).toBe('USD');
  expect(await moneda(personal.libro)).toBe('USD');
  expect(await consultarEstadoEfectivoOtrasMonedas(actor, negocio.libro)).toMatchObject({
    moneda: 'USD', quedo_en_pesos: false, motivos: [], motivo: null,
  });
});

test('4 y 5 · subcuentas de 1.1.01.02: USD por defecto, ARS se rechaza, también la segunda', async () => {
  const { libro, cuentas } = await crearLibro();
  const padre = cuentas['1.1.01.02'];
  await expect(op(actor, 'crear_cuenta', { cuenta_id: padre, nombre: 'No va en pesos inventada', moneda: 'ARS' }))
    .rejects.toThrow(/van en USD/);
  const una = await op<{ codigo: string; moneda: string }>(actor, 'crear_cuenta', {
    cuenta_id: padre, nombre: 'Efectivo en dólares inventado',
  });
  expect(una).toMatchObject({ codigo: '1.1.01.02.50', moneda: 'USD' });
  const dos = await op<{ codigo: string; moneda: string }>(actor, 'crear_cuenta', {
    cuenta_id: padre, nombre: 'Efectivo en dólares dos inventado',
  });
  expect(dos).toMatchObject({ codigo: '1.1.01.02.51', moneda: 'USD' });
  await expect(op(actor, 'crear_cuenta', {
    cuenta_id: padre, nombre: 'Tampoco va en pesos inventada', moneda: 'ARS',
  })).rejects.toThrow(/van en USD/);
  expect(await consultarEstadoEfectivoOtrasMonedas(actor, libro)).toMatchObject({
    moneda: null, quedo_en_pesos: false, motivos: [], motivo: null,
  });
  const otra = await crearLibro();
  const convertida = await op<{ asiento_id: string | null; subcuentas: { codigo: string }[] }>(actor, 'convertir_en_agrupadora', {
    cuenta_id: otra.cuentas['1.1.01.02'], fecha: '2026-02-10', motivo: 'Primera subcuenta en dólares inventada',
    subcuentas: [{ nombre: 'Caja chica en dólares inventada', importe: '0' }],
  });
  expect(convertida).toMatchObject({ asiento_id: null, subcuentas: [{ codigo: '1.1.01.02.50' }] });
  const [hija] = await conPostgres((bd) => bd<{ moneda: string }[]>`
    select moneda from public.cuentas where libro_id = ${otra.libro} and codigo = '1.1.01.02.50'`);
  expect(hija.moneda).toBe('USD');
});

test('3 y 11 · libro viejo con $ 100 o con renglones en cero: queda en pesos, activo, sin subcuentas; la consulta dice por qué', async () => {
  const conCien = await crearLibro();
  const conCero = await crearLibro();
  const conMedio = await crearLibro();
  const otrasCien = conCien.cuentas['1.1.01.02'];
  const otrasCero = conCero.cuentas['1.1.01.02'];
  const otrasMedio = conMedio.cuentas['1.1.01.02'];
  await conPostgres(async (bd) => {
    await bd`update public.cuentas set moneda = 'ARS' where id in (${otrasCien}, ${otrasCero}, ${otrasMedio})`;
  });
  const cien = await registrarAsiento(actor, randomUUID(), {
    libro_id: conCien.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Cien pesos inventados',
    renglones: [{ cuenta_id: otrasCien, debe: '100' }, { cuenta_id: conCien.cuentas['3.1.01'], haber: '100' }],
  }) as { id: string };
  const cero = await registrarAsiento(actor, randomUUID(), {
    libro_id: conCero.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Cien y reversa inventados',
    renglones: [{ cuenta_id: otrasCero, debe: '100' }, { cuenta_id: conCero.cuentas['3.1.01'], haber: '100' }],
  }) as { id: string };
  await op(actor, 'revertir_asiento', { asiento_id: cero.id, fecha: '2026-02-10' });
  await conPostgres(async (bd) => {
    await bd`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal)
      values (${conMedio.libro}, 'Medio inventado', 'cuenta', ${otrasMedio}, 'salon')`;
  });
  for (const [libro, motivo] of [[conCien.libro, 'tiene renglones'], [conMedio.libro, 'es destino de un medio de pago']] as const) {
    const estado = await consultarEstadoEfectivoOtrasMonedas(actor, libro);
    expect(estado).toMatchObject({ moneda: 'ARS', quedo_en_pesos: true });
    expect(estado.motivos).toContain(motivo);
    expect(estado.motivo).toContain(motivo);
  }
  const ceroEstado = await consultarEstadoEfectivoOtrasMonedas(actor, conCero.libro);
  expect(ceroEstado).toMatchObject({ moneda: 'ARS', quedo_en_pesos: true });
  expect(ceroEstado.motivos).toEqual(['tiene renglones']);
  await expect(op(actor, 'crear_cuenta', { cuenta_id: otrasCero, nombre: 'Subcuenta prohibida inventada' }))
    .rejects.toThrow(/quedó en pesos.*1\.1\.01/);
  await expect(op(actor, 'crear_cuenta', { cuenta_id: otrasMedio, nombre: 'Subcuenta con uso prohibida' }))
    .rejects.toThrow(/quedó en pesos.*1\.1\.01/);
  // La cuenta vieja sigue activa, imputable y recibiendo movimientos en pesos; su reversa entra.
  await op(actor, 'revertir_asiento', { asiento_id: cien.id, fecha: '2026-02-11' });
  await registrarAsiento(actor, randomUUID(), {
    libro_id: conCien.libro, fecha: '2026-02-12', tipo: 'manual', motivo: 'Sigue recibiendo en pesos inventado',
    renglones: [{ cuenta_id: otrasCien, debe: '500' }, { cuenta_id: conCien.cuentas['1.1.01.01'], haber: '500' }],
  });
  const [cuenta] = await conPostgres((bd) => bd<{ moneda: string; activa: boolean; imputable: boolean; saldo: string }[]>`
    select c.moneda, c.activa, c.imputable,
      (select coalesce(sum(r.debe - r.haber), 0)::text from public.renglones r where r.cuenta_id = c.id) as saldo
    from public.cuentas c where c.id = ${otrasCien}`);
  expect(cuenta).toEqual({ moneda: 'ARS', activa: true, imputable: true, saldo: '50000' });
});

test('4 y 6 · ejemplo de $ 100 a Caja y USD 100 a 1.040; cotización nueva no mueve el saldo; sin cotización o de otro sujeto se rechaza', async () => {
  const b = await crearLibro();
  const otras = b.cuentas['1.1.01.02'];
  const caja = b.cuentas['1.1.01.01'];
  await conPostgres((bd) => bd`update public.cuentas set moneda = 'ARS' where id = ${otras}`);
  const viejo = await registrarAsiento(actor, randomUUID(), {
    libro_id: b.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Efectivo viejo en pesos inventado',
    renglones: [{ cuenta_id: otras, debe: '100' }, { cuenta_id: b.cuentas['3.1.01'], haber: '100' }],
  }) as { id: string };
  const traspaso = await registrarAsiento(actor, randomUUID(), {
    libro_id: b.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Paso los pesos a caja inventado',
    renglones: [{ cuenta_id: caja, debe: '100' }, { cuenta_id: otras, haber: '100' }],
  }) as { id: string };
  const dolares = await op<{ id: string; codigo: string; moneda: string }>(actor, 'crear_cuenta', {
    cuenta_id: b.cuentas['1.1.01'], nombre: 'Efectivo en dólares inventado', moneda: 'USD',
  });
  expect(dolares).toMatchObject({ codigo: '1.1.01.50', moneda: 'USD' });
  const cot = await registrarCotizacion(actor, randomUUID(), {
    sujeto_id: b.sujeto, fecha: '2026-02-10', origen: 'manual', valor: '1040,00',
  }) as { id: string };
  const compra = await registrarAsiento(actor, randomUUID(), {
    libro_id: b.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Dólares a 1.040 inventados',
    renglones: [{ cuenta_id: dolares.id, debe: '100', cotizacion_id: cot.id }, { cuenta_id: caja, haber: '104000' }],
  }) as { id: string };
  const [renglon] = await conPostgres((bd) => bd<Record<string, string>[]>`
    select r.debe::text as debe, r.haber::text as haber, r.moneda, r.importe_original::text as original,
      r.cotizacion_millonesimas::text as cotizacion
    from public.renglones r join public.asientos a on a.id = r.asiento_id
    where a.id = ${compra.id} and r.cuenta_id = ${dolares.id}`);
  expect(renglon).toEqual({ debe: '10400000', haber: '0', moneda: 'USD', original: '10000', cotizacion: '1040000000' });
  const saldoPesos = async () => (await conPostgres((bd) => bd<{ s: string }[]>`
    select coalesce(sum(debe - haber), 0)::text as s from public.renglones where cuenta_id = ${dolares.id}`))[0].s;
  expect(await saldoPesos()).toBe('10400000');
  const cotNueva = await registrarCotizacion(actor, randomUUID(), {
    sujeto_id: b.sujeto, fecha: '2026-02-11', origen: 'manual', valor: '1100,00',
  }) as { id: string };
  expect(cotNueva.id).toBeTruthy();
  expect(await saldoPesos()).toBe('10400000');
  const plan = await consultarPlanCuentas(actor, b.libro);
  expect(plan.cuentas.find((c) => c.id === dolares.id)).toMatchObject({
    moneda: 'USD', saldo_centavos: '10400000', saldo_original_centavos: '10000',
  });
  // Sin cotización y con cotización de otro sujeto se rechaza también por el motor y por la base.
  await expect(op(actor, 'registrar_asiento', {
    libro_id: b.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Sin cotización inventado',
    renglones: [{ cuenta_id: dolares.id, debe: '100' }, { cuenta_id: caja, haber: '104000' }],
  })).rejects.toThrow(/lleva la cotización/);
  const otro = await entrar(`efectivo-otro-${randomUUID()}@example.com`, true);
  const actorOtro = await UsuarioAutenticado.desdeToken(otro.token, 'app');
  const { id: sujetoOtro } = await op<{ id: string }>(actorOtro, 'crear_sujeto', {
    nombre: `Otro ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const cotAjena = await registrarCotizacion(actorOtro, randomUUID(), {
    sujeto_id: sujetoOtro, fecha: '2026-02-10', origen: 'manual', valor: '1040,00',
  }) as { id: string };
  const renglones = (cotizacion?: string) => JSON.stringify([
    { cuenta_id: dolares.id, debe: '10000', ...(cotizacion ? { cotizacion_id: cotizacion } : {}) },
    { cuenta_id: caja, haber: '10400000' },
  ]);
  await enTransaccionDePrueba(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({
      sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api',
    })}, true)`;
    for (const [motivo, json] of [
      ['sin cotización directa', renglones()],
      ['cotización ajena directa', renglones(cotAjena.id)],
    ] as const) {
      await expect(tx.savepoint((sp) => sp`select finperz_privado.registrar_asiento(
        ${b.libro}::uuid, '2026-02-10'::date, 'manual', ${motivo}, ${json}::text::jsonb, 'persona', 'api')`))
        .rejects.toMatchObject({ code: 'FZ400' });
    }
  });
  // Después se revierten el traspaso y el asiento viejo: los dos entran y la cuenta vieja sigue en pesos.
  await op(actor, 'revertir_asiento', { asiento_id: traspaso.id, fecha: '2026-02-11' });
  await op(actor, 'revertir_asiento', { asiento_id: viejo.id, fecha: '2026-02-12' });
  expect(await saldoPesos()).toBe('10400000');
  const [vieja] = await conPostgres((bd) => bd<{ moneda: string; activa: boolean }[]>`
    select moneda, activa from public.cuentas where id = ${otras}`);
  expect(vieja).toEqual({ moneda: 'ARS', activa: true });
});

test('7 · la migración sobre los cuatro casos no cambia ningún renglón ni saldo', async () => {
  const libros = {
    limpio: await crearLibro(), conCien: await crearLibro(), conReversa: await crearLibro(),
    medio: await crearLibro(), subcuenta: await crearLibro(), usos: await crearLibro(),
  };
  const migracion = readFileSync(new URL('../../supabase/migrations/20270107120000_efectivo_otras_monedas_usd.sql', import.meta.url), 'utf8');
  const bloque = /-- MIGRACION_CUENTAS_INICIO\s+([\s\S]+?)\s+-- MIGRACION_CUENTAS_FIN/.exec(migracion)?.[1];
  expect(bloque).toBeDefined();
  await enTransaccionDePrueba(async (tx) => {
    const otras = (l: (typeof libros)[keyof typeof libros]) => l.cuentas['1.1.01.02'];
    const ids = Object.values(libros).map((l) => otras(l));
    await tx`update public.cuentas set moneda = 'ARS' where id = any(${ids}::uuid[])`;
    const cien = await comandoEnTx(tx, 'registrar_asiento', {
      libro_id: libros.conCien.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Cien inventado',
      renglones: [{ cuenta_id: otras(libros.conCien), debe: '100' }, { cuenta_id: libros.conCien.cuentas['3.1.01'], haber: '100' }],
    }) as { id: string };
    const rev = await comandoEnTx(tx, 'registrar_asiento', {
      libro_id: libros.conReversa.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Cien inventado',
      renglones: [{ cuenta_id: otras(libros.conReversa), debe: '100' }, { cuenta_id: libros.conReversa.cuentas['3.1.01'], haber: '100' }],
    }) as { id: string };
    await comandoEnTx(tx, 'revertir_asiento', { asiento_id: rev.id, fecha: '2026-02-10' });
    await tx`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal)
      values (${libros.medio.libro}, 'Medio inventado', 'cuenta', ${otras(libros.medio)}, 'salon')`;
    await tx`update finperz_privado.plan_base set moneda = null where codigo = '1.1.01.02'`;
    await tx`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      values (${libros.subcuenta.libro}, ${otras(libros.subcuenta)}, '1.1.01.02.50', 'Subcuenta vieja inventada', 'activo', 'deudora', 'ARS')`;
    await tx`update finperz_privado.plan_base set moneda = 'USD' where codigo = '1.1.01.02'`;
    await tx`insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por)
      values (${libros.usos.libro}, 'regla inventada', ${otras(libros.usos)}, ${dueno.id})`;
    await tx`insert into public.mapas_cobro (libro_id, caminos) values (${libros.usos.libro}, '[]'::jsonb)`;
    await tx`insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id)
      values (${libros.usos.libro}, 'mercado_pago', 1, 'Nodo inventado', ${otras(libros.usos)})`;
    const [imp] = await tx<{ id: string }[]>`
      insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${libros.usos.libro}, 'csv_generico', ${'a'.repeat(64)}, 'inventado.csv', ${libros.usos.cuentas['1.1.01.01']}, 1,
        ${dueno.id}, 'persona', 'api') returning id`;
    await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
      values (${libros.usos.libro}, ${imp.id}, 2, '2026-02-10', 'Propuesta inventada', 'salida', 100,
        ${libros.usos.cuentas['1.1.01.01']}, ${otras(libros.usos)})`;
    const libroIds = Object.values(libros).map((l) => l.libro);
    const foto = () => tx`select r.asiento_id, r.orden, r.cuenta_id, r.debe::text, r.haber::text, r.moneda,
      r.importe_original::text, r.cotizacion_id::text from public.renglones r
      join public.cuentas c on c.id = r.cuenta_id where c.libro_id = any(${libroIds}::uuid[])
      order by r.asiento_id, r.orden`;
    const antes = await foto();
    await tx.unsafe(bloque!);
    expect(await foto()).toEqual(antes);
    const estado = async (l: (typeof libros)[keyof typeof libros]) => (await tx<{ moneda: string | null; activa: boolean; imputable: boolean }[]>`
      select moneda, activa, imputable from public.cuentas where id = ${otras(l)}`)[0];
    expect(await estado(libros.limpio)).toEqual({ moneda: 'USD', activa: true, imputable: true });
    expect(await estado(libros.conCien)).toEqual({ moneda: 'ARS', activa: true, imputable: true });
    expect(await estado(libros.conReversa)).toEqual({ moneda: 'ARS', activa: true, imputable: true });
    expect(await estado(libros.medio)).toEqual({ moneda: 'ARS', activa: true, imputable: true });
    expect(await estado(libros.usos)).toEqual({ moneda: 'ARS', activa: true, imputable: true });
    expect((await estado(libros.subcuenta)).moneda).toBeNull();
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const consulta = async (l: (typeof libros)[keyof typeof libros]) => (await tx<{
      moneda: string; quedo_en_pesos: boolean; motivos: string[]; motivo: string | null;
    }[]>`select moneda, quedo_en_pesos, motivos, motivo from public.estado_efectivo_otras_monedas(${l.libro}::uuid)`)[0];
    expect(await consulta(libros.limpio)).toEqual({ moneda: 'USD', quedo_en_pesos: false, motivos: [], motivo: null });
    expect(await consulta(libros.conCien)).toMatchObject({ moneda: 'ARS', quedo_en_pesos: true, motivos: ['tiene renglones'] });
    expect((await consulta(libros.medio)).motivos).toEqual(['es destino de un medio de pago']);
    expect(await consulta(libros.subcuenta)).toMatchObject({ moneda: null, quedo_en_pesos: true, motivos: ['tiene subcuentas'] });
    expect((await consulta(libros.usos)).motivos).toEqual(expect.arrayContaining([
      'es contrapartida de una regla', 'se usa en el mapa de cobros', 'tiene propuestas pendientes',
    ]));
    await tx`reset role`;
    const reversa = await comandoEnTx(tx, 'revertir_asiento', { asiento_id: cien.id, fecha: '2026-02-10' });
    expect(reversa).toMatchObject({ id: expect.any(String) });
  });
});


test('1 · crear_cuenta ordena la cadena por nivel: con enable_nestloop = off ARS se rechaza y sin moneda nace USD; sin order by se pone en rojo', async () => {
  const { cuentas } = await crearLibro();
  const padre = cuentas['1.1.01.02'];
  const comprobar = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await tx`set local enable_nestloop = off`;
    await tx`set local enable_hashjoin = off`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const datosArs = JSON.stringify({ cuenta_id: padre, nombre: 'ARS con nestloop off inventada', moneda: 'ARS' });
    await expect(tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'crear_cuenta', ${datosArs}::text::jsonb)`))
      .rejects.toMatchObject({ code: 'FZ400' });
    const datosUsd = JSON.stringify({ cuenta_id: padre, nombre: 'USD con nestloop off inventada' });
    const [{ respuesta }] = await tx<{ respuesta: { moneda: string } }[]>`
      select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'crear_cuenta', ${datosUsd}::text::jsonb)`;
    expect(respuesta).toMatchObject({ moneda: 'USD' });
    await tx`reset role`;
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.crear_cuenta(uuid,text,text)', 'order by x.nivel', '');
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('3b · libro viejo con subcuenta en pesos: rechaza nuevas subcuentas bajo madre e hija con el mensaje de cuenta nueva', async () => {
  const b = await crearLibro();
  const base = b.cuentas['1.1.01.02'];
  await conPostgres(async (bd) => {
    await bd`update public.cuentas set moneda = 'ARS' where id = ${base}`;
    try {
      await bd`update finperz_privado.plan_base set moneda = null where codigo = '1.1.01.02'`;
      await bd`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
        values (${b.libro}, ${base}, '1.1.01.02.50', 'Subcuenta vieja en pesos inventada', 'activo', 'deudora', 'ARS')`;
    } finally {
      await bd`update finperz_privado.plan_base set moneda = 'USD' where codigo = '1.1.01.02'`;
    }
  });
  const [hija] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.cuentas where libro_id = ${b.libro} and codigo = '1.1.01.02.50'`);
  for (const padre of [base, hija.id]) {
    await expect(op(actor, 'crear_cuenta', { cuenta_id: padre, nombre: 'No mezclar monedas inventada' }))
      .rejects.toThrow(/quedó en pesos.*1\.1\.01/);
  }
  expect(await consultarEstadoEfectivoOtrasMonedas(actor, b.libro)).toMatchObject({
    moneda: null, quedo_en_pesos: true, motivos: ['tiene subcuentas'],
  });
  const [vieja] = await conPostgres((bd) => bd<{ moneda: string; activa: boolean }[]>`
    select moneda, activa from public.cuentas where id = ${hija.id}`);
  expect(vieja).toEqual({ moneda: 'ARS', activa: true });
});

test('5b · convertir_en_agrupadora: 1.1.01.02 en pesos con $ 100 da conflicto y saldo intacto; en USD con renglones rechaza; sin el parche se pone en rojo', async () => {
  const enPesos = await crearLibro();
  const cuentaPesos = enPesos.cuentas['1.1.01.02'];
  await conPostgres((bd) => bd`update public.cuentas set moneda = 'ARS' where id = ${cuentaPesos}`);
  const entrada = await registrarAsiento(actor, randomUUID(), {
    libro_id: enPesos.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Cien pesos para convertir inventado',
    renglones: [{ cuenta_id: cuentaPesos, debe: '100' }, { cuenta_id: enPesos.cuentas['3.1.01'], haber: '100' }],
  }) as { id: string };
  const pedido = { cuenta_id: cuentaPesos, fecha: '2026-02-10', motivo: 'Reparto inventado',
    subcuentas: [{ nombre: 'Reparto inventado', importe: '10000' }] };
  await expect(op(actor, 'convertir_en_agrupadora', pedido)).rejects.toThrow(/quedó en pesos.*1\.1\.01/);
  const saldo = async () => (await conPostgres((bd) => bd<{ s: string; moneda: string; activa: boolean; hijas: number }[]>`
    select (select coalesce(sum(debe - haber), 0)::text from public.renglones where cuenta_id = c.id) as s,
      c.moneda, c.activa, (select count(*)::int from public.cuentas h where h.padre_id = c.id) as hijas
    from public.cuentas c where c.id = ${cuentaPesos}`))[0];
  expect(await saldo()).toEqual({ s: '10000', moneda: 'ARS', activa: true, hijas: 0 });
  const intentar = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'convertir_en_agrupadora', ${JSON.stringify(pedido)}::text::jsonb)`))
      .rejects.toThrow(/quedó en pesos.*1\.1\.01/);
    await tx`reset role`;
  };
  await enTransaccionDePrueba(intentar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.convertir_en_agrupadora(uuid,date,text,jsonb)',
      'if exists (select 1 from finperz_privado.plan_base pb', 'if false and exists (select 1 from finperz_privado.plan_base pb');
    await expect(intentar(tx)).rejects.toMatchObject(enRojo);
  });
  const enDolares = await crearLibro();
  const cuentaUsd = enDolares.cuentas['1.1.01.02'];
  const cot = await registrarCotizacion(actor, randomUUID(), {
    sujeto_id: enDolares.sujeto, fecha: '2026-02-10', origen: 'manual', valor: '1040,00',
  }) as { id: string };
  await registrarAsiento(actor, randomUUID(), {
    libro_id: enDolares.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Dólares con renglones inventados',
    renglones: [{ cuenta_id: cuentaUsd, debe: '100', cotizacion_id: cot.id }, { cuenta_id: enDolares.cuentas['1.1.01.01'], haber: '104000' }],
  });
  await expect(op(actor, 'convertir_en_agrupadora', {
    cuenta_id: cuentaUsd, fecha: '2026-02-10', motivo: 'Reparto sobre USD con renglones inventado',
    subcuentas: [{ nombre: 'Reparto USD inventado', importe: '10400000' }],
  })).rejects.toThrow(/tiene renglones/);
  expect(entrada.id).toBeTruthy();
});

async function asientoDolares100(b: Awaited<ReturnType<typeof crearLibro>>, cuenta: string) {
  const cot = await registrarCotizacion(actor, randomUUID(), {
    sujeto_id: b.sujeto, fecha: '2026-02-10', origen: 'manual', valor: '1040,00',
  }) as { id: string };
  return registrarAsiento(actor, randomUUID(), {
    libro_id: b.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Cien dólares inventados',
    renglones: [
      { cuenta_id: cuenta, debe: '100', cotizacion_id: cot.id },
      { cuenta_id: b.cuentas['1.1.01.01'], haber: '104000' },
    ],
  }) as Promise<{ id: string }>;
}

test('8a · 1.1.01.02 en USD con USD 100 y su reversa: crear_cuenta rechaza subcuenta por renglones; control negativo de crear_cuenta', async () => {
  const b = await crearLibro();
  const padre = b.cuentas['1.1.01.02'];
  const entrada = await asientoDolares100(b, padre);
  await op(actor, 'revertir_asiento', { asiento_id: entrada.id, fecha: '2026-02-11' });
  const [foto] = await conPostgres((bd) => bd<{ renglones: number; saldo: string }[]>`
    select count(*)::int as renglones, coalesce(sum(debe - haber), 0)::text as saldo
    from public.renglones where cuenta_id = ${padre}`);
  expect(foto).toEqual({ renglones: 2, saldo: '0' });

  await expect(op(actor, 'crear_cuenta', { cuenta_id: padre, nombre: 'Subcuenta tras reversa inventada' }))
    .rejects.toThrow('La cuenta 1.1.01.02 tiene renglones: no admite subcuentas.');
  const hijas = async () => (await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.cuentas where padre_id = ${padre}`))[0].n;
  expect(await hijas()).toBe(0);

  const ejecutarCrear = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const datos = JSON.stringify({ cuenta_id: padre, nombre: 'Control negativo inventado' });
    return tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'crear_cuenta', ${datos}::text::jsonb)`);
  };
  const rechazarPorCrearCuenta = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await expect(ejecutarCrear(tx)).rejects.toMatchObject({
      code: 'FZ409', constraint_name: 'efectivo_otras_monedas_con_renglones',
      message: 'La cuenta 1.1.01.02 tiene renglones: no admite subcuentas.',
    });
  };
  await enTransaccionDePrueba(rechazarPorCrearCuenta);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.crear_cuenta(uuid,text,text)',
      'if exists (select 1 from public.renglones where cuenta_id = v_padre.id) then',
      'if false and exists (select 1 from public.renglones where cuenta_id = v_padre.id) then');
    // Sin el chequeo de crear_cuenta, el trigger rechaza con otra restricción: la aserción se pone en rojo.
    await expect(rechazarPorCrearCuenta(tx)).rejects.toMatchObject(enRojo);
  });
  expect(await hijas()).toBe(0);
});

test('8b · primera subcuenta con movimientos: crear la segunda bajo la madre sin renglones propios entra', async () => {
  const b = await crearLibro();
  const padre = b.cuentas['1.1.01.02'];
  const primera = await op<{ id: string; codigo: string }>(actor, 'crear_cuenta', {
    cuenta_id: padre, nombre: 'Primera caja en dólares inventada',
  });
  expect(primera.codigo).toBe('1.1.01.02.50');
  await asientoDolares100(b, primera.id);
  const segunda = await op<{ codigo: string; moneda: string }>(actor, 'crear_cuenta', {
    cuenta_id: padre, nombre: 'Segunda caja en dólares inventada',
  });
  expect(segunda).toMatchObject({ codigo: '1.1.01.02.51', moneda: 'USD' });
  const [renglones] = await conPostgres((bd) => bd<{ madre: number; hija: number }[]>`
    select (select count(*)::int from public.renglones where cuenta_id = ${padre}) as madre,
      (select count(*)::int from public.renglones where cuenta_id = ${primera.id}) as hija`);
  expect(renglones).toEqual({ madre: 0, hija: 1 });
});

test('8c · trigger directo: alta de subcuenta bajo 1.1.01.02 en USD con renglones se rechaza; control negativo del trigger', async () => {
  const b = await crearLibro();
  const padre = b.cuentas['1.1.01.02'];
  await asientoDolares100(b, padre);
  const insertar = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => tx.savepoint((sp) => sp`
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    values (${b.libro}, ${padre}, '1.1.01.02.90', 'Trigger directo inventada', 'activo', 'deudora', 'USD')
    returning id`);
  const rechazarPorTrigger = async (tx: Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0]) => {
    await expect(insertar(tx)).rejects.toMatchObject({
      code: 'FZ409', constraint_name: 'cuentas_moneda_al_agrupar_con_renglones',
      message: 'La cuenta 1.1.01.02 tiene renglones: no admite subcuentas.',
    });
  };
  await enTransaccionDePrueba(rechazarPorTrigger);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_moneda_al_agrupar()',
      'if exists (select 1 from public.renglones where cuenta_id = old.id) then',
      'if false and exists (select 1 from public.renglones where cuenta_id = old.id) then');
    // Sin el chequeo del trigger, el alta directa entra: la aserción se pone en rojo.
    await expect(rechazarPorTrigger(tx)).rejects.toMatchObject(enRojo);
  });
});

function bloqueMigracion() {
  const migracion = readFileSync(new URL('../../supabase/migrations/20270107120000_efectivo_otras_monedas_usd.sql', import.meta.url), 'utf8');
  const bloque = /-- MIGRACION_CUENTAS_INICIO\s+([\s\S]+?)\s+-- MIGRACION_CUENTAS_FIN/.exec(migracion)?.[1];
  expect(bloque).toBeDefined();
  return bloque!;
}

async function cruzarRenglonEnPesos(bloque: string) {
  const b = await crearLibro();
  const otras = b.cuentas['1.1.01.02'];
  const caja = b.cuentas['1.1.01.01'];
  await conPostgres((bd) => bd`update public.cuentas set moneda = 'ARS' where id = ${otras}`);
  let listoA!: () => void;
  const aLista = new Promise<void>((resolve) => { listoA = resolve; });
  let soltarA!: () => void;
  const aPuedeSeguir = new Promise<void>((resolve) => { soltarA = resolve; });
  let listoB!: () => void;
  const bLista = new Promise<void>((resolve) => { listoB = resolve; });
  let pidB = 0;
  let bTermino = false;
  let bError: unknown;
  const sesionA = conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      const [{ id: asiento }] = await tx<{ id: string }[]>`
        insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
        values (${b.libro}, '2026-02-10', 'manual', 'Cruce inventado', ${dueno.id}, 'persona', 'api') returning id`;
      await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda) values
        (${asiento}, 1, ${otras}, 10000, 0, 'ARS'), (${asiento}, 2, ${caja}, 0, 10000, 'ARS')`;
      listoA();
      await aPuedeSeguir;
    });
  });
  await aLista;
  const sesionB = conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      pidB = pid;
      listoB();
      await tx.unsafe(bloque);
    });
  }).then(() => { bTermino = true; }).catch((error) => { bError = error; bTermino = true; });
  await bLista;
  await expect.poll(async () => bTermino || conPostgres(async (bd) => {
    const [{ n }] = await bd<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity
      where pid = ${pidB} and wait_event_type = 'Lock'`;
    return n > 0;
  }), { timeout: 10_000 }).toBe(true);
  soltarA();
  await Promise.all([sesionA, sesionB]);
  if (bError) throw bError;
  const [fila] = await conPostgres((bd) => bd<{ moneda: string; renglones: number }[]>`
    select c.moneda, (select count(*)::int from public.renglones r where r.cuenta_id = c.id) as renglones
    from public.cuentas c where c.id = ${otras}`);
  return fila;
}

test('2 · la migración bloquea las tablas de uso y las cuentas antes de evaluar motivos: cruce de dos sesiones; sin los bloqueos se pone en rojo', async () => {
  const bloque = bloqueMigracion();
  const comprobar = async (sql: string) => expect(await cruzarRenglonEnPesos(sql)).toEqual({ moneda: 'ARS', renglones: 1 });
  await comprobar(bloque);
  const sinBloqueos = bloque.replace(/lock table[\s\S]*?in share mode;/, '').replace(/for update of c/g, '');
  expect(sinBloqueos).not.toContain('lock table');
  expect(sinBloqueos).not.toContain('for update of c');
  await expect(comprobar(sinBloqueos), 'sin las dos barreras la cuenta queda en USD con un renglón en ARS').rejects.toMatchObject(enRojo);
});

test('9 · cuenta en USD con propuesta personal pendiente: el rechazo dice el estado real y no «quedó en pesos»', async () => {
  const p = await crearLibroPersonal();
  const actorP = await UsuarioAutenticado.desdeToken(p.persona.token, 'app');
  const cuenta = p.cuentas['1.1.01.02'];
  const [{ fecha }] = await conPostgres((bd) => bd<{ fecha: string }[]>`
    select fecha_arranque::text as fecha from public.libros where id = ${p.libro}`);
  expect(await consultarEstadoEfectivoOtrasMonedas(actorP, p.libro)).toMatchObject({
    moneda: 'USD', quedo_en_pesos: false, motivos: [], motivo: null,
  });
  await op(actorP, 'proponer_movimiento_personal', {
    libro_id: p.libro, tipo_movimiento: 'gasto', fecha, monto_centavos: '1000',
    texto_original: 'Propuesta personal inventada', cuenta_origen_id: cuenta,
  });
  expect(await consultarEstadoEfectivoOtrasMonedas(actorP, p.libro)).toMatchObject({
    moneda: 'USD', quedo_en_pesos: false, motivos: [], motivo: null,
  });
  const mensaje = 'La cuenta 1.1.01.02 está en USD y tiene usos o movimientos pendientes: no admite subcuentas nuevas hasta resolverlos. Los dólares van en una cuenta nueva bajo 1.1.01.';
  await expect(op(actorP, 'crear_cuenta', { cuenta_id: cuenta, nombre: 'Subcuenta con propuesta inventada' }))
    .rejects.toThrow(mensaje);
  await expect(op(actorP, 'convertir_en_agrupadora', {
    cuenta_id: cuenta, fecha, motivo: 'Reparto con propuesta inventado',
    subcuentas: [{ nombre: 'Reparto con propuesta inventado', importe: '0' }],
  })).rejects.toThrow(mensaje);
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      values (${p.libro}, ${cuenta}, '1.1.01.02.90', 'Trigger con propuesta inventada', 'activo', 'deudora', 'USD')
      returning id`)).rejects.toMatchObject({
      code: 'FZ409', constraint_name: 'efectivo_otras_monedas_con_usos', message: mensaje,
    });
  });
});

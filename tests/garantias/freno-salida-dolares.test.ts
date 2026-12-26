// #370 (363-A) · Freno temporal de salida de dólares en efectivo. Datos 100% inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as registrarApi } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  consultarCuenta, consultarPlanCuentas, ejecutarComando, listarCuentas, registrarAsiento, registrarCotizacion,
  UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import {
  contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Comando = Parameters<typeof ejecutarComando>[1];
const enRojo = { name: 'AssertionError' };
let dueno: Sesion;
let actor: UsuarioAutenticado;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`freno-${randomUUID()}@example.com`, true);
  actor = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
}, 90_000);
afterAll(liberarMotor);

const op = <T = Record<string, unknown>>(a: ActorOperacion, comando: Comando, datos: object, clave = randomUUID()) =>
  ejecutarComando(a, comando, clave, datos) as Promise<T>;

async function crearLibro() {
  const { id: sujeto } = await op<{ id: string }>(actor, 'crear_sujeto', {
    nombre: `Freno ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await op(actor, 'cargar_plan_gastronomia', { libro_id: fila.id });
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${fila.id}`);
  return { sujeto, libro: fila.id, cuentas: Object.fromEntries(filas.map((c) => [c.codigo, c.id])) as Record<string, string> };
}

async function crearLibroPersonal() {
  const persona = await entrar(`freno-p-${randomUUID()}@example.com`, true);
  const actorPersonal = await UsuarioAutenticado.desdeToken(persona.token, 'app');
  await op(actorPersonal, 'responder_vos', { nombre: 'Persona Inventada' });
  await op(actorPersonal, 'responder_finanzas', { lleva_finanzas_personales: true, cuentas_personales: [], uso_mixto: [] });
  const init = await op<{ libro_id: string }>(actorPersonal, 'inicializar_mis_finanzas', {});
  await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${init.libro_id}`);
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${init.libro_id}`);
  return {
    persona, actor: actorPersonal, libro: init.libro_id,
    cuentas: Object.fromEntries(filas.map((c) => [c.codigo, c.id])) as Record<string, string>,
  };
}

async function cotizar(a: ActorOperacion, sujeto: string, valor: string) {
  return registrarCotizacion(a, randomUUID(), { sujeto_id: sujeto, fecha: '2026-02-10', origen: 'manual', valor }) as Promise<{ id: string }>;
}

async function saldosDe(cuenta: string) {
  const [fila] = await conPostgres((bd) => bd<{ usd: string; pesos: string }[]>`
    select coalesce(sum(case when debe > 0 then coalesce(importe_original, debe) else -coalesce(importe_original, haber) end), 0)::text as usd,
      coalesce(sum(debe - haber), 0)::text as pesos
    from public.renglones where cuenta_id = ${cuenta}`);
  return fila;
}

async function datosEntrada(a: ActorOperacion, libro: string, sujeto: string, cuentaUsd: string, caja: string) {
  const [cot1040, cot1100] = [await cotizar(a, sujeto, '1040,00'), await cotizar(a, sujeto, '1100,00')];
  const entrada = await registrarAsiento(a, randomUUID(), {
    libro_id: libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Entrada de dólares inventada',
    renglones: [{ cuenta_id: cuentaUsd, debe: '100', cotizacion_id: cot1040.id }, { cuenta_id: caja, haber: '104000' }],
  }) as { id: string };
  return { entrada: entrada.id, cot1040, cot1100 };
}

function pedidoSalida(cuentaUsd: string, caja: string, cotizacionId: string, tipo = 'manual', fecha = '2026-02-10') {
  return {
    fecha, tipo, motivo: 'Salida de dólares inventada',
    renglones: [
      { cuenta_id: cuentaUsd, haber: '100', cotizacion_id: cotizacionId },
      { cuenta_id: caja, debe: '110000' },
    ],
  };
}

async function intentarSalidaApi(sesion: Sesion, libro: string, cuentaUsd: string, caja: string, cotizacionId: string, tipo = 'manual', fecha = '2026-02-10') {
  const respuesta = await registrarApi(solicitud(sesion.token, `/libros/${libro}/asientos`, 'POST', pedidoSalida(cuentaUsd, caja, cotizacionId, tipo, fecha)), contexto(libro));
  return { status: respuesta.status, body: await respuesta.json() as { error: string } };
}

async function comoDuenoTx(tx: TransaccionPrueba) {
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({
    sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api',
  })}, true)`;
}

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

function renglonesSalidaJson(cuentaUsd: string, caja: string, cotizacionId: string) {
  return JSON.stringify([
    { cuenta_id: cuentaUsd, haber: '10000', cotizacion_id: cotizacionId },
    { cuenta_id: caja, debe: '11000000' },
  ]);
}

test('1 y 9a · salida de dólares rechazada por la API y por la base; sin trigger deja USD 0 y -$ 6.000', async () => {
  const b = await crearLibro();
  const usd = b.cuentas['1.1.01.02'];
  const caja = b.cuentas['1.1.01.01'];
  const { cot1100 } = await datosEntrada(actor, b.libro, b.sujeto, usd, caja);
  const antes = await conPostgres((bd) => bd<{ a: number; r: number }[]>`
    select (select count(*)::int from public.asientos where libro_id = ${b.libro}) as a,
      (select count(*)::int from public.renglones r join public.asientos x on x.id = r.asiento_id where x.libro_id = ${b.libro}) as r`);
  const respuesta = await intentarSalidaApi(dueno, b.libro, usd, caja, cot1100.id);
  expect(respuesta).toEqual({
    status: 400,
    body: { error: 'Renglón 1: todavía no se puede registrar la salida de dólares de la cuenta 1.1.01.02. No la cargues como si fueran pesos.' },
  });
  expect(await conPostgres((bd) => bd<{ a: number; r: number }[]>`
    select (select count(*)::int from public.asientos where libro_id = ${b.libro}) as a,
      (select count(*)::int from public.renglones r join public.asientos x on x.id = r.asiento_id where x.libro_id = ${b.libro}) as r`)).toEqual(antes);
  expect(await saldosDe(usd)).toEqual({ usd: '10000', pesos: '10400000' });
  const plan = await consultarPlanCuentas(actor, b.libro);
  expect(plan.cuentas.find((c) => c.id === usd)?.bloquea_salida_dolares).toBe(true);
  expect((await consultarCuenta(actor, b.libro, usd) as { bloquea_salida_dolares: boolean }).bloquea_salida_dolares).toBe(true);
  expect((await listarCuentas(actor, b.libro)).find((c) => c.id === usd)).toMatchObject({ bloquea_salida_dolares: true });
  await enTransaccionDePrueba(async (tx) => {
    await comoDuenoTx(tx);
    await expect(tx.savepoint((sp) => sp`select finperz_privado.registrar_asiento(
      ${b.libro}::uuid, '2026-02-10'::date, 'manual', 'Salida directa inventada',
      ${renglonesSalidaJson(usd, caja, cot1100.id)}::text::jsonb, 'persona', 'api')`))
      .rejects.toMatchObject({ code: 'FZ400', message: expect.stringContaining('salida de dólares') });
  });
  await enTransaccionDePrueba(async (tx) => {
    await comoDuenoTx(tx);
    await tx`drop trigger renglones_salida_moneda_extranjera on public.renglones`;
    await tx`select finperz_privado.registrar_asiento(
      ${b.libro}::uuid, '2026-02-10'::date, 'manual', 'Sin trigger inventado',
      ${renglonesSalidaJson(usd, caja, cot1100.id)}::text::jsonb, 'persona', 'api')`;
    const [fila] = await tx<{ usd: string; pesos: string }[]>`
      select coalesce(sum(case when debe > 0 then coalesce(importe_original, debe) else -coalesce(importe_original, haber) end), 0)::text as usd,
        coalesce(sum(debe - haber), 0)::text as pesos from public.renglones where cuenta_id = ${usd}`;
    expect(fila).toEqual({ usd: '0', pesos: '-600000' });
  });
});

test('2 y 9c · la salida con tipo apertura también se rechaza; si se exceptúa apertura, la prueba se pone en rojo', async () => {
  const b = await crearLibro();
  const usd = b.cuentas['1.1.01.02'];
  const caja = b.cuentas['1.1.01.01'];
  const { cot1100 } = await datosEntrada(actor, b.libro, b.sujeto, usd, caja);
  const respuesta = await intentarSalidaApi(dueno, b.libro, usd, caja, cot1100.id, 'apertura', '2026-01-01');
  expect(respuesta.status).toBe(400);
  expect(respuesta.body.error).toMatch(/salida de dólares/);
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoDuenoTx(tx);
    await expect(tx.savepoint((sp) => sp`select finperz_privado.registrar_asiento(
      ${b.libro}::uuid, '2026-01-01'::date, 'apertura', 'Apertura inventada',
      ${renglonesSalidaJson(usd, caja, cot1100.id)}::text::jsonb, 'persona', 'api')`))
      .rejects.toMatchObject({ code: 'FZ400' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.rechazar_salida_dolares_efectivo()',
      "if v_tipo = 'reversa' then return new; end if;", "if v_tipo in ('reversa', 'apertura') then return new; end if;");
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('3 · se rechaza en 1.1.01.02, en una subcuenta, en una cuenta hermana con cualquier nombre y en Mis finanzas', async () => {
  const b1 = await crearLibro();
  const hermana = await op<{ id: string; moneda: string }>(actor, 'crear_cuenta', {
    cuenta_id: b1.cuentas['1.1.01'], nombre: 'Nombre elegido por la persona inventado', moneda: 'USD',
  });
  expect(hermana.moneda).toBe('USD');
  const datos1 = await datosEntrada(actor, b1.libro, b1.sujeto, b1.cuentas['1.1.01.02'], b1.cuentas['1.1.01.01']);
  const cotHermana = await cotizar(actor, b1.sujeto, '1040,00');
  await registrarAsiento(actor, randomUUID(), {
    libro_id: b1.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Entrada hermana inventada',
    renglones: [{ cuenta_id: hermana.id, debe: '100', cotizacion_id: cotHermana.id }, { cuenta_id: b1.cuentas['1.1.01.01'], haber: '104000' }],
  });
  for (const cuenta of [b1.cuentas['1.1.01.02'], hermana.id]) {
    const r = await intentarSalidaApi(dueno, b1.libro, cuenta, b1.cuentas['1.1.01.01'], datos1.cot1100.id);
    expect(r.status, cuenta).toBe(400);
    expect(r.body.error).toMatch(/salida de dólares/);
  }
  const b2 = await crearLibro();
  const subcuenta = await op<{ id: string; codigo: string; moneda: string }>(actor, 'crear_cuenta', {
    cuenta_id: b2.cuentas['1.1.01.02'], nombre: 'Caja chica en dólares inventada',
  });
  expect(subcuenta).toMatchObject({ codigo: '1.1.01.02.50', moneda: 'USD' });
  const datos2 = await datosEntrada(actor, b2.libro, b2.sujeto, subcuenta.id, b2.cuentas['1.1.01.01']);
  const rSub = await intentarSalidaApi(dueno, b2.libro, subcuenta.id, b2.cuentas['1.1.01.01'], datos2.cot1100.id);
  expect(rSub.status).toBe(400);
  expect(rSub.body.error).toContain('la cuenta 1.1.01.02.50');
  const personal = await crearLibroPersonal();
  const pUsd = personal.cuentas['1.1.01.02'];
  const pCaja = personal.cuentas['1.1.01.01'];
  expect((await conPostgres((bd) => bd<{ moneda: string }[]>`select moneda from public.cuentas where id = ${pUsd}`))[0].moneda).toBe('USD');
  const datosP = await datosEntrada(personal.actor, personal.libro, (await conPostgres((bd) => bd<{ sujeto_id: string }[]>`
    select sujeto_id from public.libros where id = ${personal.libro}`))[0].sujeto_id, pUsd, pCaja);
  const rP = await intentarSalidaApi(personal.persona, personal.libro, pUsd, pCaja, datosP.cot1100.id);
  expect(rP.status).toBe(400);
  expect(rP.body.error).toContain('la cuenta 1.1.01.02');
});

test('4 y 9b · corrige revirtiendo la entrada (USD 0 y $ 0) y la carga nueva entra; sin excepción de reversa se pone en rojo', async () => {
  const b = await crearLibro();
  const usd = b.cuentas['1.1.01.02'];
  const caja = b.cuentas['1.1.01.01'];
  const { entrada, cot1100 } = await datosEntrada(actor, b.libro, b.sujeto, usd, caja);
  await op(actor, 'revertir_asiento', { asiento_id: entrada, fecha: '2026-02-10' });
  expect(await saldosDe(usd)).toEqual({ usd: '0', pesos: '0' });
  const cotNueva = await cotizar(actor, b.sujeto, '1050,00');
  await registrarAsiento(actor, randomUUID(), {
    libro_id: b.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Entrada nueva inventada',
    renglones: [{ cuenta_id: usd, debe: '50', cotizacion_id: cotNueva.id }, { cuenta_id: caja, haber: '52500' }],
  });
  expect(await saldosDe(usd)).toEqual({ usd: '5000', pesos: '5250000' });
  const control = await crearLibro();
  const controlUsd = control.cuentas['1.1.01.02'];
  const { entrada: entradaControl } = await datosEntrada(actor, control.libro, control.sujeto, controlUsd, control.cuentas['1.1.01.01']);
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoDuenoTx(tx);
    await expect(tx.savepoint((sp) => sp`select finperz_privado.revertir_asiento(
      ${entradaControl}::uuid, '2026-02-11'::date, 'Reversa inventada', 'persona', 'api')`)).resolves.toBeDefined();
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.rechazar_salida_dolares_efectivo()',
      "if v_tipo = 'reversa' then return new; end if;", "if false then return new; end if;");
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
  expect(cot1100.id).toBeTruthy();
});

test('5 · una salida anterior al freno se puede revertir', async () => {
  const b = await crearLibro();
  const usd = b.cuentas['1.1.01.02'];
  const caja = b.cuentas['1.1.01.01'];
  const { cot1100 } = await datosEntrada(actor, b.libro, b.sujeto, usd, caja);
  await enTransaccionDePrueba(async (tx) => {
    await comoDuenoTx(tx);
    const [{ definicion }] = await tx<{ definicion: string }[]>`
      select pg_get_functiondef('finperz_privado.rechazar_salida_dolares_efectivo()'::regprocedure) as definicion`;
    await cambiarFuncion(tx, 'finperz_privado.rechazar_salida_dolares_efectivo()',
      "if coalesce(new.haber, 0) = 0 then return new; end if;", "if true then return new; end if;");
    const [{ respuesta }] = await tx<{ respuesta: { id: string } }[]>`
      select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'registrar_asiento',
        ${JSON.stringify({ libro_id: b.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Salida vieja inventada',
          renglones: [{ cuenta_id: usd, haber: '10000', cotizacion_id: cot1100.id }, { cuenta_id: caja, debe: '11000000' }] })}::text::jsonb)`;
    await tx.unsafe(definicion);
    await expect(tx.savepoint((sp) => sp`select finperz_privado.revertir_asiento(
      ${respuesta.id}::uuid, '2026-02-11'::date, 'Reversa de salida vieja', 'persona', 'api')`)).resolves.toBeDefined();
  });
  expect(await saldosDe(usd)).toEqual({ usd: '10000', pesos: '10400000' });
});

test('7 y 9d · siguen entrando préstamo USD al Haber, salida de banco USD y salida de 1.1.01.02 en pesos; sin excluir bancos se pone en rojo', async () => {
  const b = await crearLibro();
  const cot = await cotizar(actor, b.sujeto, '1040,00');
  const prestamo = await op<{ id: string }>(actor, 'crear_cuenta', {
    cuenta_id: b.cuentas['2.1.05'], nombre: 'Préstamo en dólares inventado', moneda: 'USD',
  });
  await registrarAsiento(actor, randomUUID(), {
    libro_id: b.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Préstamo en dólares inventado',
    renglones: [{ cuenta_id: b.cuentas['1.1.01.01'], debe: '104000' }, { cuenta_id: prestamo.id, haber: '100', cotizacion_id: cot.id }],
  });
  const banco = await op<{ id: string; moneda: string }>(actor, 'crear_cuenta', {
    libro_id: b.libro, tipo_cuenta: 'bancos', nombre: 'Banco en dólares inventado', moneda: 'USD',
  });
  expect(banco.moneda).toBe('USD');
  const cotSalida = await cotizar(actor, b.sujeto, '1100,00');
  await registrarAsiento(actor, randomUUID(), {
    libro_id: b.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Entrada banco USD inventada',
    renglones: [{ cuenta_id: banco.id, debe: '100', cotizacion_id: cot.id }, { cuenta_id: b.cuentas['1.1.01.01'], haber: '104000' }],
  });
  const salidaBanco = await intentarSalidaApi(dueno, b.libro, banco.id, b.cuentas['1.1.01.01'], cotSalida.id);
  expect(salidaBanco.status).toBe(201);
  const plan = await consultarPlanCuentas(actor, b.libro);
  expect(plan.cuentas.find((c) => c.id === prestamo.id)?.bloquea_salida_dolares).toBe(false);
  expect(plan.cuentas.find((c) => c.id === banco.id)?.bloquea_salida_dolares).toBe(false);
  const enPesos = await crearLibro();
  await conPostgres((bd) => bd`update public.cuentas set moneda = 'ARS' where id = ${enPesos.cuentas['1.1.01.02']}`);
  await registrarAsiento(actor, randomUUID(), {
    libro_id: enPesos.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Entrada en pesos inventada',
    renglones: [{ cuenta_id: enPesos.cuentas['1.1.01.02'], debe: '100' }, { cuenta_id: enPesos.cuentas['3.1.01'], haber: '100' }],
  });
  await registrarAsiento(actor, randomUUID(), {
    libro_id: enPesos.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Salida en pesos inventada',
    renglones: [{ cuenta_id: enPesos.cuentas['1.1.01.01'], debe: '50' }, { cuenta_id: enPesos.cuentas['1.1.01.02'], haber: '50' }],
  });
  const fuentesBanco = await crearLibro();
  const bancoControl = await op<{ id: string }>(actor, 'crear_cuenta', {
    libro_id: fuentesBanco.libro, tipo_cuenta: 'bancos', nombre: 'Banco control inventado', moneda: 'USD',
  });
  const cotControl = await cotizar(actor, fuentesBanco.sujeto, '1040,00');
  await registrarAsiento(actor, randomUUID(), {
    libro_id: fuentesBanco.libro, fecha: '2026-02-10', tipo: 'manual', motivo: 'Entrada banco control inventada',
    renglones: [{ cuenta_id: bancoControl.id, debe: '100', cotizacion_id: cotControl.id }, { cuenta_id: fuentesBanco.cuentas['1.1.01.01'], haber: '104000' }],
  });
  const cotControlSalida = await cotizar(actor, fuentesBanco.sujeto, '1100,00');
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoDuenoTx(tx);
    await expect(tx.savepoint((sp) => sp`select finperz_privado.registrar_asiento(
      ${fuentesBanco.libro}::uuid, '2026-02-10'::date, 'manual', 'Salida banco control',
      ${renglonesSalidaJson(bancoControl.id, fuentesBanco.cuentas['1.1.01.01'], cotControlSalida.id)}::text::jsonb,
      'persona', 'api')`)).resolves.toBeDefined();
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.cuenta_bloquea_salida_dolares(uuid)',
      "and not finperz_privado.pertenece_a_rubro(c.id, c.libro_id, 'bancos_plataformas')", 'and true');
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
});

test('8 · segunda barrera: renglón al Haber insertado directo en asiento automático se rechaza; la planilla sigue rechazando USD', async () => {
  const b = await crearLibro();
  const usd = b.cuentas['1.1.01.02'];
  const cot = await cotizar(actor, b.sujeto, '1040,00');
  await enTransaccionDePrueba(async (tx) => {
    const [{ id }] = await tx<{ id: string }[]>`
      insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      values (${b.libro}, '2026-02-10', 'automatico', 'Automático inventado', ${dueno.id}, 'proceso', 'api') returning id`;
    await expect(tx.savepoint((sp) => sp`insert into public.renglones
      (asiento_id, orden, cuenta_id, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
      values (${id}, 1, ${usd}, 0, 10400000, 'USD', 10000, ${cot.id}, 1040000000)`))
      .rejects.toMatchObject({ code: 'FZ400', message: expect.stringContaining('salida de dólares') });
  });
  await enTransaccionDePrueba(async (tx) => {
    await comoDuenoTx(tx);
    const filas = await tx<{ motivo: string }[]>`
      select motivo from public.analizar_planilla(${b.libro}::uuid, ${JSON.stringify([{
        linea: 2, fecha: '2026-02-10', concepto: 'Prueba inventada', sentido: 'salida', importe: 100,
        cuenta: '1.1.01.02', motivo: null, sucursal: null, turno: null, comun: false, motivo_comun: null,
      }])}::text::jsonb, null)`;
    expect(filas[0].motivo).toContain('está en USD y la planilla se importa en ARS');
  });
});

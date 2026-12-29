// #478 · Cobros, pagos y compras sin pagar sobre clientes y proveedores (base y motor). Datos inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { GET as listarCuentasApi, POST as cargarPlanApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as crearCredencialApi } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  consultarEstadoResultados, consultarStockMes, consultarTercero, ejecutarComando, listarTerceros, UsuarioAutenticado,
  type ActorOperacion, type StockMes,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Tx = Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0];
type Comando = Parameters<typeof ejecutarComando>[1];
type Cuenta = { id: string; codigo: string; nombre: string };
type Ficha = {
  id: string; cuenta_id: string; cuenta_codigo: string; nombre: string; rol: string; activa: boolean;
  cuit: string | null; contacto: string | null; cuenta_compra_habitual_id: string | null;
};
type Movimiento = {
  id: string; numero: number; tercero_id: string; tipo_movimiento: string; cuenta_id: string;
  cuenta_tercero_id: string; fecha: string; importe_centavos: string; saldo_centavos: string;
};
const enRojo = { name: 'AssertionError' };
let dueno: Sesion; let lector: Sesion; let tercero: Sesion;
let actor: UsuarioAutenticado; let actorLector: UsuarioAutenticado; let actorTercero: UsuarioAutenticado;

beforeAll(async () => {
  await prepararMotor();
  [dueno, lector, tercero] = [
    await entrar(`t478-dueno-${randomUUID()}@example.com`, true),
    await entrar(`t478-lector-${randomUUID()}@example.com`, true),
    await entrar(`t478-tercero-${randomUUID()}@example.com`, true),
  ];
  actor = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorLector = await UsuarioAutenticado.desdeToken(lector.token, 'app');
  actorTercero = await UsuarioAutenticado.desdeToken(tercero.token, 'app');
  await conPostgres((bd) => bd`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`);
}, 90_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(quien: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) {
  return ejecutarComando(quien, comando, clave, datos) as Promise<T>;
}

async function crearLibro() {
  const { id: sujeto } = await op<{ id: string }>(actor, 'crear_sujeto', {
    nombre: `Empresa ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await conEstado(cargarPlanApi(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const filas = await conEstado(listarCuentasApi(solicitud(dueno.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as { id: string; codigo: string }[];
  const c = Object.fromEntries(filas.map((f) => [f.codigo, f.id])) as Record<string, string>;
  return { sujeto, libro, c };
}

const alta = (libro: string, rol: 'cliente' | 'proveedor', nombre: string, extra: object = {}) =>
  op<Ficha>(actor, 'crear_tercero', { libro_id: libro, rol, nombre, ...extra });

function asiento(libro: string, fecha: string, debe: string, haber: string, importe: string) {
  return op<{ id: string }>(actor, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo: 'Asiento inventado #478',
    renglones: [{ cuenta_id: debe, debe: importe }, { cuenta_id: haber, haber: importe }],
  });
}

const movimiento = (libro: string, datos: object, clave: unknown = randomUUID(), quien: ActorOperacion = actor) =>
  op<Movimiento>(quien, 'registrar_movimiento_tercero', { libro_id: libro, ...datos }, clave);

async function rechazo(promesa: Promise<unknown>) {
  try {
    await promesa;
  } catch (error) {
    return error as { codigo?: string; message?: string; code?: string; constraint_name?: string };
  }
  throw new Error('La operación debía rechazarse.');
}

async function enSql(tx: Tx, comando: string, datos: object, usuario = dueno.id, ctx = { actor_tipo: 'persona', canal: 'api' }) {
  await comoUsuarioSQL(tx, usuario, ctx);
  return tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
}

async function cambiarFuncion(tx: Tx, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

async function foto(libro: string) {
  return conPostgres(async (bd) => (await bd`
    select
      (select count(*)::int from public.asientos where libro_id = ${libro}) as asientos,
      (select count(*)::int from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = ${libro}) as renglones,
      (select count(*)::int from public.cuentas where libro_id = ${libro}) as cuentas,
      (select count(*)::int from public.terceros where libro_id = ${libro}) as terceros`)[0]);
}

async function saldo(cuenta: string) {
  const [{ s }] = await conPostgres((bd) => bd<{ s: string }[]>`
    select coalesce(sum(debe) - sum(haber), 0)::text as s from public.renglones where cuenta_id = ${cuenta}`);
  return s;
}

test('criterios 1, 2, 3, 4, 5, 10 y G6: cobros, pagos, compra sin pagar y servicio con saldos, Resultado y ficha', async () => {
  const { libro, c } = await crearLibro();
  const banco = await op<Cuenta>(actor, 'crear_cuenta', {
    libro_id: libro, tipo_cuenta: 'bancos', nombre: 'Banco Norte Inventado', moneda: 'ARS',
  });
  const mp = await op<{ cuenta_disponible: { id: string; codigo: string }; cuenta_acreditar: { id: string } }>(actor, 'crear_cuenta', {
    libro_id: libro, tipo_cuenta: 'billetera_mp', nombre: 'MP Cobros Inventado', moneda: 'ARS', cobra_qr_point: true,
  });
  const servicio = await op<Cuenta>(actor, 'crear_cuenta_compra', {
    libro_id: libro, nombre: 'Servicio Inventado', tipo_gasto: 'administrativo',
  });
  const coworking = await alta(libro, 'cliente', 'Coworking Ejemplo');
  const tostadero = await alta(libro, 'proveedor', 'Tostadero Ejemplo', { cuenta_compra_habitual_id: servicio.id });
  const estudio = await alta(libro, 'proveedor', 'Estudio Ejemplo', { cuenta_compra_habitual_id: servicio.id });
  expect(await consultarTercero(actor, libro, tostadero.id)).toMatchObject({ cuenta_compra_habitual_id: servicio.id });

  await asiento(libro, '2026-11-02', coworking.cuenta_id, c['4.1.01'], '1000000');
  const resultadoAntesCobros = await consultarEstadoResultados(actor, libro, { meses: ['2026-11'] });
  expect(await listarTerceros(actor, libro, 'cliente')).toMatchObject({
    personas: [expect.objectContaining({ id: coworking.id, saldo_centavos: '1000000', sentido: 'debe', desde: '2026-11-02' })],
  });

  const cobro1 = await movimiento(libro, {
    tercero_id: coworking.id, tipo_movimiento: 'cobro', cuenta_id: c['1.1.01.01'],
    fecha: '2026-11-10', importe_centavos: '400000',
  });
  expect(cobro1).toMatchObject({
    tercero_id: coworking.id, tipo_movimiento: 'cobro', cuenta_id: c['1.1.01.01'], cuenta_tercero_id: coworking.cuenta_id,
    fecha: '2026-11-10', importe_centavos: '400000', saldo_centavos: '600000',
  });
  expect(await consultarTercero(actor, libro, coworking.id)).toMatchObject({ saldo_centavos: '600000', sentido: 'debe' });
  const cobro2 = await movimiento(libro, {
    tercero_id: coworking.id, tipo_movimiento: 'cobro', cuenta_id: mp.cuenta_disponible.id,
    fecha: '2026-11-11', importe_centavos: '600000',
  });
  expect(cobro2).toMatchObject({ saldo_centavos: '0' });
  expect(await listarTerceros(actor, libro, 'cliente')).toMatchObject({
    total_centavos: '0', total_a_favor_centavos: '0',
    personas: [expect.objectContaining({ id: coworking.id, saldo_centavos: '0', sentido: 'al_dia', desde: null })],
  });
  expect(await consultarEstadoResultados(actor, libro, { meses: ['2026-11'] })).toEqual(resultadoAntesCobros);

  const renglonesCobro = (id: string) => conPostgres((bd) => bd<{ fecha: string; codigo: string; debe: string; haber: string }[]>`
    select a.fecha::text as fecha, c.codigo, r.debe::text, r.haber::text
    from public.asientos a join public.renglones r on r.asiento_id = a.id join public.cuentas c on c.id = r.cuenta_id
    where a.id = ${id} order by r.orden`);
  expect(await renglonesCobro(cobro1.id)).toEqual([
    { fecha: '2026-11-10', codigo: '1.1.01.01', debe: '400000', haber: '0' },
    { fecha: '2026-11-10', codigo: coworking.cuenta_codigo, debe: '0', haber: '400000' },
  ]);
  expect(await renglonesCobro(cobro2.id)).toEqual([
    { fecha: '2026-11-11', codigo: mp.cuenta_disponible.codigo, debe: '600000', haber: '0' },
    { fecha: '2026-11-11', codigo: coworking.cuenta_codigo, debe: '0', haber: '600000' },
  ]);

  // Compra sin pagar: cuenta de compras de stock / a Proveedor, con la fecha de la compra.
  const compra = await movimiento(libro, {
    tercero_id: tostadero.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: c['5.1.01'],
    fecha: '2026-11-03', importe_centavos: '800000',
  });
  expect(compra).toMatchObject({ saldo_centavos: '-800000' });
  expect(await renglonesCobro(compra.id)).toEqual([
    { fecha: '2026-11-03', codigo: '5.1.01', debe: '800000', haber: '0' },
    { fecha: '2026-11-03', codigo: tostadero.cuenta_codigo, debe: '0', haber: '800000' },
  ]);
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.renglones where asiento_id = ${compra.id} and cuenta_id = ${c['1.1.06.01']}`)).toEqual([{ n: 0 }]);
  expect(await conPostgres((bd) => bd<{ compras: string }[]>`
    select coalesce(sum(r.debe - r.haber), 0)::text as compras from public.renglones r join public.asientos a on a.id = r.asiento_id
    where r.cuenta_id = ${c['5.1.01']} and a.fecha >= '2026-11-01' and a.fecha < '2026-12-01'`)).toEqual([{ compras: '800000' }]);
  expect(await conPostgres((bd) => bd`select 1 from public.pares_stock where libro_id = ${libro} and cuenta_compras_id = ${c['5.1.01']} and cuenta_stock_id = ${c['1.1.06.01']}`))
    .toHaveLength(1);
  expect((await listarTerceros(actor, libro, 'proveedor')).personas.find((p) => p.id === tostadero.id))
    .toMatchObject({ saldo_centavos: '-800000', sentido: 'le_debemos', desde: '2026-11-03' });
  const resultadoConCompra = await consultarEstadoResultados(actor, libro, { meses: ['2026-11'] });
  expect(resultadoConCompra).not.toEqual(resultadoAntesCobros);

  const pago1 = await movimiento(libro, {
    tercero_id: tostadero.id, tipo_movimiento: 'pago', cuenta_id: banco.id,
    fecha: '2026-11-04', importe_centavos: '300000',
  });
  expect(pago1).toMatchObject({ saldo_centavos: '-500000' });
  expect(await listarTerceros(actor, libro, 'proveedor')).toMatchObject({
    personas: expect.arrayContaining([expect.objectContaining({ id: tostadero.id, saldo_centavos: '-500000', sentido: 'le_debemos' })]),
  });
  const pago2 = await movimiento(libro, {
    tercero_id: tostadero.id, tipo_movimiento: 'pago', cuenta_id: c['1.1.01.01'],
    fecha: '2026-11-05', importe_centavos: '500000',
  });
  expect(pago2).toMatchObject({ saldo_centavos: '0' });
  expect(await consultarTercero(actor, libro, tostadero.id)).toMatchObject({
    saldo_centavos: '0', sentido: 'al_dia', desde: null,
    movimientos: [
      expect.objectContaining({ asiento_id: compra.id, fecha: '2026-11-03', importe_centavos: '-800000', saldo_centavos: '-800000', sentido: 'le_debemos' }),
      expect.objectContaining({ asiento_id: pago1.id, fecha: '2026-11-04', importe_centavos: '300000', saldo_centavos: '-500000', sentido: 'le_debemos' }),
      expect.objectContaining({ asiento_id: pago2.id, fecha: '2026-11-05', importe_centavos: '500000', saldo_centavos: '0', sentido: 'al_dia' }),
    ],
  });
  expect(await consultarEstadoResultados(actor, libro, { meses: ['2026-11'] })).toEqual(resultadoConCompra);

  // Un servicio sin pagar de un proveedor con ficha va a su cuenta de gasto, aunque la habitual sea otra.
  const servicioSinPagar = await movimiento(libro, {
    tercero_id: estudio.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: servicio.id,
    fecha: '2026-11-06', importe_centavos: '50000',
  });
  expect(await renglonesCobro(servicioSinPagar.id)).toEqual([
    { fecha: '2026-11-06', codigo: servicio.codigo, debe: '50000', haber: '0' },
    { fecha: '2026-11-06', codigo: estudio.cuenta_codigo, debe: '0', haber: '50000' },
  ]);
  expect(await consultarTercero(actor, libro, estudio.id)).toMatchObject({
    cuenta_compra_habitual_id: servicio.id, saldo_centavos: '-50000', sentido: 'le_debemos', desde: '2026-11-06',
  });

  const fichaCliente = await consultarTercero(actor, libro, coworking.id);
  expect(fichaCliente.movimientos.map((m) => [m.fecha, m.importe_centavos, m.saldo_centavos, m.sentido])).toEqual([
    ['2026-11-02', '1000000', '1000000', 'debe'],
    ['2026-11-10', '-400000', '600000', 'debe'],
    ['2026-11-11', '-600000', '0', 'al_dia'],
  ]);
  expect(fichaCliente.movimientos.slice(1).map((m) => [m.asiento_id, m.fecha, m.importe_centavos])).toEqual([
    [cobro1.id, '2026-11-10', '-400000'], [cobro2.id, '2026-11-11', '-600000'],
  ]);

  // G6: importes grandes en centavos enteros, sin pasar por Number.
  const grande = await alta(libro, 'proveedor', 'Proveedor Grande Ejemplo');
  const gigante = await movimiento(libro, {
    tercero_id: grande.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: servicio.id,
    fecha: '2026-11-07', importe_centavos: '9007199254740993',
  });
  expect(gigante).toMatchObject({ importe_centavos: '9007199254740993', saldo_centavos: '-9007199254740993' });
  expect((await listarTerceros(actor, libro, 'proveedor')).personas.find((p) => p.id === grande.id))
    .toMatchObject({ saldo_centavos: '-9007199254740993', sentido: 'le_debemos', desde: '2026-11-07' });
  // Dos compras gigantes superan bigint: deuda y saldo quedan en numeric y vuelven como texto exacto.
  const gigante2 = await movimiento(libro, {
    tercero_id: grande.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: servicio.id,
    fecha: '2026-11-08', importe_centavos: '9007199254740993',
  });
  expect(gigante2).toMatchObject({ importe_centavos: '9007199254740993', saldo_centavos: '-18014398509481986' });
  const errorGrande = await rechazo(movimiento(libro, {
    tercero_id: grande.id, tipo_movimiento: 'pago', cuenta_id: c['1.1.01.01'],
    fecha: '2026-11-09', importe_centavos: '18014398509481987',
  }));
  expect(errorGrande).toMatchObject({ codigo: 'conflicto' });
  expect(errorGrande.message).toContain('la deuda es de $ 180.143.985.094.819,86');
  expect(errorGrande.message).toContain('el excedente es de $ 0,01');
});

test('criterios 6, 7, 8, G3 y G4: exceso con confirmación, saldo a favor, dos conexiones y clave repetida', async () => {
  const { libro, c } = await crearLibro();
  const inmobiliaria = await alta(libro, 'cliente', 'Inmobiliaria Ejemplo');
  const tostadero = await alta(libro, 'proveedor', 'Tostadero Ejemplo');
  await asiento(libro, '2026-11-03', inmobiliaria.cuenta_id, c['4.1.01'], '600000');
  await movimiento(libro, {
    tercero_id: tostadero.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: c['5.3.01'],
    fecha: '2026-11-03', importe_centavos: '500000',
  });
  const resultado = await consultarEstadoResultados(actor, libro, { meses: ['2026-11'] });

  // Exceso de cobro: sin confirmar no registra nada e informa deuda y excedente.
  const antes = await foto(libro);
  const claveExceso = randomUUID();
  const pedidoExceso = {
    tercero_id: inmobiliaria.id, tipo_movimiento: 'cobro', cuenta_id: c['1.1.01.01'],
    fecha: '2026-11-10', importe_centavos: '700000',
  };
  const errorCobro = await rechazo(op(actor, 'registrar_movimiento_tercero', { libro_id: libro, ...pedidoExceso }, claveExceso));
  expect(errorCobro).toMatchObject({
    codigo: 'conflicto', message: expect.stringContaining('El cobro supera lo que debe Inmobiliaria Ejemplo'),
  });
  expect(errorCobro.message).toContain('la deuda es de $ 6.000,00');
  expect(errorCobro.message).toContain('el excedente es de $ 1.000,00');
  expect(await foto(libro)).toEqual(antes);
  expect(await saldo(inmobiliaria.cuenta_id)).toBe('600000');

  // La misma clave sirve después del rechazo (la transacción fallida no la guardó); con confirmación entra entero.
  const cobroExceso = await movimiento(libro, { ...pedidoExceso, confirmar_exceso: true }, claveExceso);
  expect(cobroExceso).toMatchObject({ saldo_centavos: '-100000' });
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.renglones where asiento_id = ${cobroExceso.id} and cuenta_id = ${inmobiliaria.cuenta_id}`))
    .toEqual([{ n: 1 }]);
  expect(await conPostgres((bd) => bd<{ debe: string; haber: string }[]>`
    select r.debe::text as debe, r.haber::text as haber from public.renglones r
    where r.asiento_id = ${cobroExceso.id} and r.cuenta_id = ${inmobiliaria.cuenta_id}`)).toEqual([{ debe: '0', haber: '700000' }]);
  expect(await consultarEstadoResultados(actor, libro, { meses: ['2026-11'] })).toEqual(resultado);
  expect(await listarTerceros(actor, libro, 'cliente')).toMatchObject({
    total_centavos: '0', total_a_favor_centavos: '100000',
    personas: [expect.objectContaining({ id: inmobiliaria.id, saldo_centavos: '-100000', sentido: 'saldo_a_favor', desde: '2026-11-10' })],
  });

  // Criterio 8: la próxima venta a cuenta descuenta el saldo a favor sola, sin asiento aparte.
  const asientosAntesVenta = (await foto(libro)).asientos;
  await asiento(libro, '2026-11-11', inmobiliaria.cuenta_id, c['4.1.01'], '150000');
  expect((await foto(libro)).asientos).toBe((asientosAntesVenta as number) + 1);
  expect(await consultarTercero(actor, libro, inmobiliaria.id)).toMatchObject({
    saldo_centavos: '50000', sentido: 'debe',
    movimientos: [
      expect.objectContaining({ fecha: '2026-11-03', saldo_centavos: '600000', sentido: 'debe' }),
      expect.objectContaining({ fecha: '2026-11-10', importe_centavos: '-700000', saldo_centavos: '-100000', sentido: 'saldo_a_favor' }),
      expect.objectContaining({ fecha: '2026-11-11', importe_centavos: '150000', saldo_centavos: '50000', sentido: 'debe' }),
    ],
  });

  // Exceso de pago: mismo aviso, confirmación y saldo a favor nuestro.
  const pedidoPago = {
    tercero_id: tostadero.id, tipo_movimiento: 'pago', cuenta_id: c['1.1.01.01'],
    fecha: '2026-11-12', importe_centavos: '600000',
  };
  const errorPago = await rechazo(movimiento(libro, pedidoPago));
  expect(errorPago).toMatchObject({ codigo: 'conflicto' });
  expect(errorPago.message).toContain('El pago supera lo que le debemos a Tostadero Ejemplo');
  expect(errorPago.message).toContain('la deuda es de $ 5.000,00');
  expect(errorPago.message).toContain('el excedente es de $ 1.000,00');
  const pagoExceso = await movimiento(libro, { ...pedidoPago, confirmar_exceso: true });
  expect(pagoExceso).toMatchObject({ saldo_centavos: '100000' });
  expect(await listarTerceros(actor, libro, 'proveedor')).toMatchObject({
    total_centavos: '0', total_a_favor_centavos: '100000',
    personas: expect.arrayContaining([expect.objectContaining({ id: tostadero.id, saldo_centavos: '100000', sentido: 'saldo_a_favor' })]),
  });
  const asientosAntesCompra = (await foto(libro)).asientos;
  await movimiento(libro, {
    tercero_id: tostadero.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: c['5.3.01'],
    fecha: '2026-11-13', importe_centavos: '150000',
  });
  expect((await foto(libro)).asientos).toBe((asientosAntesCompra as number) + 1);
  expect(await consultarTercero(actor, libro, tostadero.id)).toMatchObject({ saldo_centavos: '-50000', sentido: 'le_debemos' });

  // G4: repetir la clave devuelve lo mismo sin duplicar; con otros datos da conflicto.
  const clave = randomUUID();
  const datosIdem = {
    tercero_id: inmobiliaria.id, tipo_movimiento: 'cobro', cuenta_id: c['1.1.01.01'],
    fecha: '2026-11-14', importe_centavos: '10000',
  };
  const antesIdem = await foto(libro);
  const idem1 = await op<Movimiento>(actor, 'registrar_movimiento_tercero', { libro_id: libro, ...datosIdem }, clave);
  const idem2 = await op<Movimiento>(actor, 'registrar_movimiento_tercero', { libro_id: libro, ...datosIdem }, clave);
  expect(idem2).toEqual(idem1);
  expect((await foto(libro)).asientos).toBe((antesIdem.asientos as number) + 1);
  await expect(op(actor, 'registrar_movimiento_tercero', {
    libro_id: libro, ...datosIdem, importe_centavos: '10001',
  }, clave)).rejects.toMatchObject({ codigo: 'conflicto' });
  expect((await foto(libro)).asientos).toBe((antesIdem.asientos as number) + 1);

  // Criterio 7: dos conexiones reales cobran a la vez; la segunda espera el libro y no pasa sin aviso.
  const simultaneo = await alta(libro, 'cliente', 'Cobros Simultaneos Ejemplo');
  await asiento(libro, '2026-11-15', simultaneo.cuenta_id, c['4.1.01'], '600000');
  const asientosAntesCarrera = (await foto(libro)).asientos as number;
  const claveA = randomUUID(); const claveB = randomUUID();
  const datosA = {
    libro_id: libro, tercero_id: simultaneo.id, tipo_movimiento: 'cobro', cuenta_id: c['1.1.01.01'],
    fecha: '2026-11-16', importe_centavos: '400000',
  };
  const datosB = { ...datosA };
  let avisarPid!: (pid: number) => void;
  const pidB = new Promise<number>((resolve) => { avisarPid = resolve; });
  let segunda!: Promise<{ ok: boolean; error?: { code?: string; constraint_name?: string } }>;
  const respuestaA = await conPostgres((bd) => bd.begin(async (txA) => {
    const [{ pid: pidA }] = await txA<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await comoUsuarioSQL(txA, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const [{ respuesta }] = await txA<{ respuesta: Movimiento }[]>`
      select respuesta from public.ejecutar_comando(${claveA}::uuid, 'registrar_movimiento_tercero', ${JSON.stringify(datosA)}::text::jsonb)`;
    segunda = conPostgres((otra) => otra.begin(async (txB) => {
      const [{ pid }] = await txB<{ pid: number }[]>`select pg_backend_pid() as pid`;
      avisarPid(pid);
      await comoUsuarioSQL(txB, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      await txB`select respuesta from public.ejecutar_comando(${claveB}::uuid, 'registrar_movimiento_tercero', ${JSON.stringify(datosB)}::text::jsonb)`;
      return true;
    })).then(() => ({ ok: true })).catch((error) => ({ ok: false, error }));
    const pid = await pidB;
    await expect.poll(async () => (await txA<{ espera: boolean }[]>`
      select ${pidA} = any(pg_blocking_pids(${pid})) as espera`)[0].espera,
    { timeout: 8000, message: 'El segundo cobro espera el bloqueo del libro' }).toBe(true);
    return respuesta;
  }));
  const resultadoB = await segunda!;
  expect(respuestaA).toMatchObject({ saldo_centavos: '200000' });
  expect(resultadoB).toMatchObject({
    ok: false, error: { code: 'FZ409', constraint_name: 'tercero_exceso_sin_confirmar' },
  });
  expect(await saldo(simultaneo.cuenta_id)).toBe('200000');
  expect((await foto(libro)).asientos).toBe(asientosAntesCarrera + 1);

  // Control negativo: con la guarda de exceso rechaza; sin ella, el cobro sin confirmar pasaría.
  const probarExceso = async (tx: Tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'registrar_movimiento_tercero', ${JSON.stringify({
        libro_id: libro, tercero_id: inmobiliaria.id, tipo_movimiento: 'cobro', cuenta_id: c['1.1.01.01'],
        fecha: '2026-11-17', importe_centavos: '100000',
      })}::text::jsonb)`)).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'tercero_exceso_sin_confirmar' });
  };
  await enTransaccionDePrueba(probarExceso);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.registrar_movimiento_tercero(jsonb)',
      'if v_importe > v_deuda and not v_confirmar then', 'if false then');
    await expect(probarExceso(tx)).rejects.toMatchObject(enRojo);
  });
});

test('criterio 9: rechazos sin cambiar nada', async () => {
  const { libro, c } = await crearLibro();
  const otro = await crearLibro();
  const cliente = await alta(libro, 'cliente', 'Cliente Con Rechazos Ejemplo');
  const proveedor = await alta(libro, 'proveedor', 'Proveedor Con Rechazos Ejemplo');
  const clienteInactivo = await alta(libro, 'cliente', 'Cliente Inactivo Ejemplo');
  const clienteOtro = await alta(otro.libro, 'cliente', 'Cliente De Otro Ejemplo');
  const banco = await op<Cuenta>(actor, 'crear_cuenta', {
    libro_id: libro, tipo_cuenta: 'bancos', nombre: 'Banco Inactivo Inventado', moneda: 'ARS',
  });
  await op(actor, 'desactivar_cuenta', { libro_id: libro, cuenta_id: banco.id });
  const mp = await op<{ cuenta_disponible: { id: string }; cuenta_acreditar: { id: string } }>(actor, 'crear_cuenta', {
    libro_id: libro, tipo_cuenta: 'billetera_mp', nombre: 'MP Rechazos Inventado', moneda: 'ARS', cobra_qr_point: true,
  });
  const servicio = await op<Cuenta>(actor, 'crear_cuenta_compra', {
    libro_id: libro, nombre: 'Servicio Rechazos Inventado', tipo_gasto: 'administrativo',
  });
  await op(actor, 'desactivar_tercero', { libro_id: libro, tercero_id: clienteInactivo.id });
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en) values (${libro}, '2026-12-01', 'ok', ${dueno.id}, 'persona', 'api',
      ${dueno.id}, 'Dueña Inventada', now())`;
  }));

  const antes = await foto(libro);
  const antesOtro = await foto(otro.libro);
  const base = { tercero_id: cliente.id, tipo_movimiento: 'cobro', cuenta_id: c['1.1.01.01'], fecha: '2026-11-10' };
  const malos: [string, object, string, string?][] = [
    ['cero', { ...base, importe_centavos: '0' }, 'entrada'],
    ['negativo', { ...base, importe_centavos: '-100' }, 'entrada'],
    ['mes cerrado', { ...base, importe_centavos: '100', fecha: '2026-12-10' }, 'conflicto', 'está cerrado'],
    ['ficha desactivada', { ...base, tercero_id: clienteInactivo.id, importe_centavos: '100' }, 'conflicto', 'está desactivado'],
    ['ficha de otro negocio', { ...base, tercero_id: clienteOtro.id, importe_centavos: '100' }, 'no_encontrado'],
    ['cobrar a proveedor', { ...base, tercero_id: proveedor.id, importe_centavos: '100' }, 'conflicto', 'es proveedor'],
    ['pagar a cliente', { ...base, tipo_movimiento: 'pago', importe_centavos: '100' }, 'conflicto', 'es cliente'],
    ['compra sin pagar a cliente', { ...base, tipo_movimiento: 'compra_sin_pagar', importe_centavos: '100' }, 'conflicto', 'es cliente'],
    ['cuenta de otro negocio', { ...base, cuenta_id: otro.c['1.1.01.01'], importe_centavos: '100' }, 'entrada', 'la cuenta no es de este negocio'],
    ['cuenta desactivada', { ...base, cuenta_id: banco.id, importe_centavos: '100' }, 'entrada', 'cuenta activa e imputable en pesos'],
    ['cuenta de gasto para cobro', { ...base, cuenta_id: servicio.id, importe_centavos: '100' }, 'entrada', 'elegí Caja, una caja de local, un banco o Mercado Pago disponible'],
    ['cuenta de stock para cobro', { ...base, cuenta_id: c['1.1.06.01'], importe_centavos: '100' }, 'entrada', 'elegí Caja, una caja de local, un banco o Mercado Pago disponible'],
    ['cuenta a acreditar de MP', { ...base, cuenta_id: mp.cuenta_acreditar.id, importe_centavos: '100' }, 'entrada', 'elegí Caja, una caja de local, un banco o Mercado Pago disponible'],
    ['cobro contra ventas', { ...base, cuenta_id: c['4.1.01'], importe_centavos: '100' }, 'entrada', 'elegí Caja, una caja de local, un banco o Mercado Pago disponible'],
    ['compra sin pagar contra caja', { ...base, tercero_id: proveedor.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: c['1.1.01.01'], importe_centavos: '100' }, 'entrada', 'elegí una cuenta de compras o de gasto'],
    ['compra sin pagar contra stock', { ...base, tercero_id: proveedor.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: c['1.1.06.01'], importe_centavos: '100' }, 'conflicto', 'Es una cuenta de stock'],
  ];
  for (const [nombre, datos, codigo, mensaje] of malos) {
    const error = await rechazo(movimiento(libro, datos));
    expect(error.codigo, nombre).toBe(codigo);
    if (mensaje) expect(error.message, nombre).toContain(mensaje);
  }
  expect(await foto(libro)).toEqual(antes);
  expect(await foto(otro.libro)).toEqual(antesOtro);

  // Control negativo: al sacar el filtro de libro de la ficha, el cobro ajeno deja de dar P0002.
  const probarFichaAjena = async (tx: Tx) => {
    await expect(tx.savepoint((sp) => enSql(sp, 'registrar_movimiento_tercero', {
      libro_id: libro, tercero_id: clienteOtro.id, tipo_movimiento: 'cobro',
      cuenta_id: c['1.1.01.01'], fecha: '2026-11-10', importe_centavos: '100',
    }))).rejects.toMatchObject({ code: 'P0002' });
  };
  await enTransaccionDePrueba(probarFichaAjena);
  await enTransaccionDePrueba(async (tx) => {
    for (const [original, nuevo] of [
      ['select cuenta_id into v_cuenta_tercero_id from public.terceros where id = v_tercero_id and libro_id = v_libro.id;',
        'select cuenta_id into v_cuenta_tercero_id from public.terceros where id = v_tercero_id;'],
      ['select * into strict v_cuenta_tercero from public.cuentas where id = v_cuenta_tercero_id and libro_id = v_libro.id;',
        'select * into strict v_cuenta_tercero from public.cuentas where id = v_cuenta_tercero_id;'],
      ['select * into v_tercero from public.terceros where id = v_tercero_id and libro_id = v_libro.id for update;',
        'select * into v_tercero from public.terceros where id = v_tercero_id for update;'],
    ]) await cambiarFuncion(tx, 'finperz_privado.registrar_movimiento_tercero(jsonb)', original, nuevo);
    await expect(probarFichaAjena(tx)).rejects.toMatchObject(enRojo);
  });
});

test('G4 y G5: permisos humanos, agente y repetición de clave tras perder acceso', async () => {
  const { sujeto, libro } = await crearLibro();
  const credencial = await conEstado(crearCredencialApi(solicitud(dueno.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Movimientos Ejemplo', segundo_factor: dueno.segundoFactor(),
  }), contexto(sujeto)), 201) as { id: string };
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`);
  const proveedor = await alta(libro, 'proveedor', 'Proveedor Permisos Ejemplo');
  const servicio = await op<Cuenta>(actor, 'crear_cuenta_compra', {
    libro_id: libro, nombre: 'Servicio Permisos Inventado', tipo_gasto: 'administrativo',
  });
  const valido = {
    tercero_id: proveedor.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: servicio.id,
    fecha: '2026-11-10', importe_centavos: '100',
  };
  const antes = await foto(libro);
  await expect(movimiento(libro, valido, randomUUID(), actorLector)).rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(movimiento(libro, valido, randomUUID(), actorTercero)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await enTransaccionDePrueba(async (tx) => {
    for (const ctx of [
      { actor_tipo: 'ia', canal: 'mcp', credencial_id: credencial.id },
      { actor_tipo: 'ia', canal: 'api' }, { actor_tipo: 'persona', canal: 'mcp' },
    ]) {
      await expect(tx.savepoint((sp) => enSql(sp, 'registrar_movimiento_tercero', { libro_id: libro, ...valido }, dueno.id, ctx)))
        .rejects.toMatchObject({ code: '42501' });
    }
  });
  expect(await foto(libro)).toEqual(antes);

  await conPostgres((bd) => bd`update public.membresias set rol = 'profesional', especialidad = 'contador',
    permisos = array['ver', 'confirmar_propuestas'] where sujeto_id = ${sujeto} and usuario_id = ${lector.id}`);
  const claveAcceso = randomUUID();
  const datosAcceso = { libro_id: libro, ...valido };
  const porContador = await op<Movimiento>(actorLector, 'registrar_movimiento_tercero', datosAcceso, claveAcceso);
  expect(porContador.saldo_centavos).toBe('-100');
  const asientosConMov = (await foto(libro)).asientos;

  await conPostgres((bd) => bd`update public.membresias set rol = 'lectura', especialidad = null,
    permisos = array['ver'] where sujeto_id = ${sujeto} and usuario_id = ${lector.id}`);
  await expect(op(actorLector, 'registrar_movimiento_tercero', datosAcceso, claveAcceso)).rejects.toMatchObject({ codigo: 'prohibido' });
  await conPostgres((bd) => bd`delete from public.membresias where sujeto_id = ${sujeto} and usuario_id = ${lector.id}`);
  await expect(op(actorLector, 'registrar_movimiento_tercero', datosAcceso, claveAcceso)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  expect((await foto(libro)).asientos).toBe(asientosConMov);

  const repetirSinPermiso = async (tx: Tx) => {
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${sujeto}, ${lector.id}, 'lectura', null, array['ver'])`;
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(
      ${claveAcceso}::uuid, 'registrar_movimiento_tercero', ${JSON.stringify(datosAcceso)}::text::jsonb)`))
      .rejects.toMatchObject({ code: '42501' });
  };
  await enTransaccionDePrueba(repetirSinPermiso);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
      "perform finperz_privado.libro_para_movimiento_tercero((p_datos->>'libro_id')::uuid);", 'null;');
    await expect(repetirSinPermiso(tx)).rejects.toMatchObject(enRojo);
  });
});

test('controles negativos: cuenta que toca Resultado y mes cerrado', async () => {
  const { libro, c } = await crearLibro();
  const cliente = await alta(libro, 'cliente', 'Cliente Controles Ejemplo');
  await asiento(libro, '2026-11-02', cliente.cuenta_id, c['4.1.01'], '1000');
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en) values (${libro}, '2026-12-01', 'ok', ${dueno.id}, 'persona', 'api',
      ${dueno.id}, 'Dueña Inventada', now())`;
  }));
  const probarCobroContraResultado = async (tx: Tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'registrar_movimiento_tercero', ${JSON.stringify({
        libro_id: libro, tercero_id: cliente.id, tipo_movimiento: 'cobro', cuenta_id: c['4.1.01'],
        fecha: '2026-11-10', importe_centavos: '100',
      })}::text::jsonb)`)).rejects.toMatchObject({ code: 'FZ400', constraint_name: 'cuenta_movimiento_invalida' });
  };
  await enTransaccionDePrueba(probarCobroContraResultado);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.registrar_movimiento_tercero(jsonb)',
      'if not finperz_privado.es_medio_pago_disponible(v_cuenta.id, v_libro.id) then', 'if false then');
    await expect(probarCobroContraResultado(tx)).rejects.toMatchObject(enRojo);
  });
  const probarMesCerrado = async (tx: Tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => sp`select respuesta from public.ejecutar_comando(
      ${randomUUID()}::uuid, 'registrar_movimiento_tercero', ${JSON.stringify({
        libro_id: libro, tercero_id: cliente.id, tipo_movimiento: 'cobro', cuenta_id: c['1.1.01.01'],
        fecha: '2026-12-10', importe_centavos: '100',
      })}::text::jsonb)`)).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
  };
  await enTransaccionDePrueba(probarMesCerrado);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.exigir_periodo_abierto(uuid,date)',
      'if exists (\n    select 1 from public.periodos', 'if false and exists (\n    select 1 from public.periodos');
    await expect(probarMesCerrado(tx)).rejects.toMatchObject(enRojo);
  });
});

test('#478 · caja de locales: cobro y pago directos, subcuenta propia y control negativo de la rama del plan base', async () => {
  const { libro, c } = await crearLibro();
  const cajaLocal = c['1.1.01.04'];
  const cliente = await alta(libro, 'cliente', 'Cliente Caja Local Ejemplo');
  const proveedor = await alta(libro, 'proveedor', 'Proveedor Caja Local Ejemplo');
  const servicio = await op<Cuenta>(actor, 'crear_cuenta_compra', {
    libro_id: libro, nombre: 'Servicio Caja Local Inventado', tipo_gasto: 'administrativo',
  });
  await asiento(libro, '2026-11-02', cliente.cuenta_id, c['4.1.01'], '1000000');
  await movimiento(libro, {
    tercero_id: proveedor.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: servicio.id,
    fecha: '2026-11-03', importe_centavos: '500000',
  });
  const resultado = await consultarEstadoResultados(actor, libro, { meses: ['2026-11'] });

  const cobro = await movimiento(libro, {
    tercero_id: cliente.id, tipo_movimiento: 'cobro', cuenta_id: cajaLocal,
    fecha: '2026-11-10', importe_centavos: '400000',
  });
  expect(cobro).toMatchObject({ cuenta_id: cajaLocal, saldo_centavos: '600000' });
  const pago = await movimiento(libro, {
    tercero_id: proveedor.id, tipo_movimiento: 'pago', cuenta_id: cajaLocal,
    fecha: '2026-11-11', importe_centavos: '200000',
  });
  expect(pago).toMatchObject({ cuenta_id: cajaLocal, saldo_centavos: '-300000' });
  expect(await consultarEstadoResultados(actor, libro, { meses: ['2026-11'] })).toEqual(resultado);

  // Subcuenta propia: la madre agrupadora ya no se acepta y la subcuenta sí, para cobro y pago.
  const conSub = await crearLibro();
  const clienteSub = await alta(conSub.libro, 'cliente', 'Cliente Caja Subcuenta Ejemplo');
  const proveedorSub = await alta(conSub.libro, 'proveedor', 'Proveedor Caja Subcuenta Ejemplo');
  await asiento(conSub.libro, '2026-11-02', clienteSub.cuenta_id, conSub.c['4.1.01'], '100000');
  await movimiento(conSub.libro, {
    tercero_id: proveedorSub.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: conSub.c['5.3.01'],
    fecha: '2026-11-03', importe_centavos: '100000',
  });
  const resultadoSub = await consultarEstadoResultados(actor, conSub.libro, { meses: ['2026-11'] });
  const sub = await op<Cuenta>(actor, 'crear_cuenta', {
    cuenta_id: conSub.c['1.1.01.04'], nombre: 'Caja Local Centro Inventada',
  });
  const madreRechazada = await rechazo(movimiento(conSub.libro, {
    tercero_id: clienteSub.id, tipo_movimiento: 'cobro', cuenta_id: conSub.c['1.1.01.04'],
    fecha: '2026-11-12', importe_centavos: '100',
  }));
  expect(madreRechazada).toMatchObject({ codigo: 'entrada', message: expect.stringContaining('activa e imputable en pesos') });
  const cobroSub = await movimiento(conSub.libro, {
    tercero_id: clienteSub.id, tipo_movimiento: 'cobro', cuenta_id: sub.id,
    fecha: '2026-11-12', importe_centavos: '40000',
  });
  expect(cobroSub).toMatchObject({ cuenta_id: sub.id, saldo_centavos: '60000' });
  const pagoSub = await movimiento(conSub.libro, {
    tercero_id: proveedorSub.id, tipo_movimiento: 'pago', cuenta_id: sub.id,
    fecha: '2026-11-12', importe_centavos: '40000',
  });
  expect(pagoSub).toMatchObject({ cuenta_id: sub.id, saldo_centavos: '-60000' });
  expect(await consultarEstadoResultados(actor, conSub.libro, { meses: ['2026-11'] })).toEqual(resultadoSub);

  // Independencia de nombre y código: se renombra y cambia el código dentro de una transacción de prueba.
  const aparte = await crearLibro();
  const cliente2 = await alta(aparte.libro, 'cliente', 'Cliente Caja Sin Codigo Ejemplo');
  await asiento(aparte.libro, '2026-11-02', cliente2.cuenta_id, aparte.c['4.1.01'], '100000');
  const probarCajaLocal = async (tx: Tx) => {
    const filas = await tx.savepoint((sp) => enSql(sp, 'registrar_movimiento_tercero', {
      libro_id: aparte.libro, tercero_id: cliente2.id, tipo_movimiento: 'cobro',
      cuenta_id: aparte.c['1.1.01.04'], fecha: '2026-11-10', importe_centavos: '40000',
    })).catch(() => null);
    expect(filas, 'la caja de local tiene que servir sin mirar nombre ni código').toMatchObject([
      { respuesta: expect.objectContaining({ cuenta_id: aparte.c['1.1.01.04'], saldo_centavos: '60000' }) },
    ]);
  };
  await enTransaccionDePrueba(probarCajaLocal);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set nombre = 'Locales centro inventados', codigo = '1.1.01.99'
      where id = ${aparte.c['1.1.01.04']}`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
    const [cuenta] = await tx<{ nombre: string; codigo: string; nombre_original: string; es_base: boolean }[]>`
      select nombre, codigo, nombre_original, es_base from public.cuentas where id = ${aparte.c['1.1.01.04']}`;
    expect(cuenta).toEqual({ nombre: 'Locales centro inventados', codigo: '1.1.01.99', nombre_original: 'Cajas de locales', es_base: true });
    await probarCajaLocal(tx);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.es_medio_pago_disponible(uuid,uuid)',
      "or (a.es_base and a.nombre_original = 'Cajas de locales'))", 'or false)');
    await expect(probarCajaLocal(tx)).rejects.toMatchObject(enRojo);
  });
});

test('#478 · caja de locales: exclusiones que rechazan con FZ400', async () => {
  const ex = await crearLibro();
  const cliente = await alta(ex.libro, 'cliente', 'Cliente Caja Exclusion Ejemplo');
  await asiento(ex.libro, '2026-11-02', cliente.cuenta_id, ex.c['4.1.01'], '100000');
  const usd = await op<Cuenta & { moneda: string }>(actor, 'crear_cuenta', {
    cuenta_id: ex.c['1.1.01.04'], nombre: 'Caja Local Dolares Inventada', moneda: 'USD',
  });
  expect(usd).toMatchObject({ moneda: 'USD' });
  await conPostgres((bd) => bd`update public.cuentas set moneda = 'ARS' where id = ${ex.c['1.1.01.02']}`);
  const intentar = async (nombre: string, libro: string, terceroId: string, cuenta: string, mensaje: string) => {
    const error = await rechazo(movimiento(libro, {
      tercero_id: terceroId, tipo_movimiento: 'cobro', cuenta_id: cuenta,
      fecha: '2026-11-10', importe_centavos: '100',
    }));
    expect(error, nombre).toMatchObject({ codigo: 'entrada', message: expect.stringContaining(mensaje) });
  };
  const caja = 'elegí Caja, una caja de local, un banco o Mercado Pago disponible';
  await intentar('subcuenta en USD de cajas de locales', ex.libro, cliente.id, usd.id, 'activa e imputable en pesos');
  await intentar('efectivo en otras monedas en pesos', ex.libro, cliente.id, ex.c['1.1.01.02'], caja);
  await intentar('cheques al dia', ex.libro, cliente.id, ex.c['1.1.01.05'], caja);
  await intentar('saldos a liquidar', ex.libro, cliente.id, ex.c['1.1.01.06'], caja);
  const mp = await op<{ cuenta_acreditar: { id: string } }>(actor, 'crear_cuenta', {
    libro_id: ex.libro, tipo_cuenta: 'billetera_mp', nombre: 'MP Caja Local Inventado', moneda: 'ARS', cobra_qr_point: true,
  });
  await intentar('cuenta a acreditar de Mercado Pago', ex.libro, cliente.id, mp.cuenta_acreditar.id, caja);
  const apagada = await crearLibro();
  const clienteB = await alta(apagada.libro, 'cliente', 'Cliente Caja Apagada Ejemplo');
  await asiento(apagada.libro, '2026-11-02', clienteB.cuenta_id, apagada.c['4.1.01'], '100000');
  await op(actor, 'desactivar_cuenta', { libro_id: apagada.libro, cuenta_id: apagada.c['1.1.01.04'] });
  await intentar('caja de local desactivada', apagada.libro, clienteB.id, apagada.c['1.1.01.04'], 'activa e imputable en pesos');
});

test('#475: una compra de stock sin pagar aparece en las compras del mes que usa el conteo de stock', async () => {
  const { libro } = await crearLibro();
  const proveedor = await alta(libro, 'proveedor', 'Proveedor Stock Sin Pagar Ejemplo');
  const [{ mes, dia10 }] = await conPostgres((bd) => bd<{ mes: string; dia10: string }[]>`
    select to_char(d, 'YYYY-MM') as mes, (d + 9)::text as dia10
    from (select (date_trunc('month', finperz_privado.hoy_en_argentina()) - interval '1 month')::date as d) x`);
  const mercaderia = await op<{ id: string; cuenta_stock: { id: string } }>(actor, 'crear_cuenta_compra', {
    libro_id: libro, nombre: 'Mercaderia Sin Pagar Inventada', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0',
  });
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.pares_stock set creado_en = ${`${mes}-01 12:00-03`}::timestamptz, mes_inicio = ${`${mes}-01`} where cuenta_compras_id = ${mercaderia.id}`;
  }));
  const compra = await movimiento(libro, {
    tercero_id: proveedor.id, tipo_movimiento: 'compra_sin_pagar', cuenta_id: mercaderia.id,
    fecha: dia10, importe_centavos: '800000',
  });
  expect(compra).toMatchObject({ saldo_centavos: '-800000' });
  const stock = await consultarStockMes(actor, libro, mes);
  expect(stock.cuentas.find((x) => x.cuenta_compras_id === mercaderia.id))
    .toMatchObject({ inicial_centavos: '0', compras_centavos: '800000', situacion: 'falta' });
  expect(stock.total.compras_centavos).toBe('800000');
  const contado = await op<StockMes>(actor, 'registrar_conteo_stock', {
    libro_id: libro, mes, huella: stock.huella,
    conteos: [{ cuenta_compras_id: mercaderia.id, contado: '200000' }],
  });
  expect(contado.cuentas.find((x) => x.cuenta_compras_id === mercaderia.id))
    .toMatchObject({ compras_centavos: '800000', contado_centavos: '200000', costo_centavos: '600000', situacion: 'contado' });
});

test('#477: en una empresa archivada, repetir la clave de un movimiento no devuelve lo guardado', async () => {
  const { sujeto, libro } = await crearLibro();
  const proveedor = await alta(libro, 'proveedor', 'Proveedor Empresa Archivada Ejemplo');
  const servicio = await op<Cuenta>(actor, 'crear_cuenta_compra', {
    libro_id: libro, nombre: 'Servicio Empresa Archivada Inventado', tipo_gasto: 'administrativo',
  });
  const [{ nombre }] = await conPostgres((bd) => bd<{ nombre: string }[]>`select nombre from public.sujetos where id = ${sujeto}`);
  await enTransaccionDePrueba(async (tx) => {
    await tx`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = true`;
    const clave = randomUUID();
    const datos = {
      libro_id: libro, tercero_id: proveedor.id, tipo_movimiento: 'compra_sin_pagar',
      cuenta_id: servicio.id, fecha: '2026-11-10', importe_centavos: '100',
    };
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const [{ respuesta }] = await tx<{ respuesta: Movimiento }[]>`
      select respuesta from public.ejecutar_comando(${clave}::uuid, 'registrar_movimiento_tercero', ${JSON.stringify(datos)}::text::jsonb)`;
    expect(respuesta).toMatchObject({ importe_centavos: '100', saldo_centavos: '-100' });
    const ctxApp = {
      sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app',
      segundo_factor_en: Math.floor(Date.now() / 1000),
    };
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    await tx`select set_config('request.jwt.claims', ${JSON.stringify(ctxApp)}, true)`;
    await tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'reiniciar_empresa',
      ${JSON.stringify({ sujeto_id: sujeto, nombre, modo: 'todo' })}::text::jsonb)`;
    await tx`reset role`;
    const asientos = async () => (await tx<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${libro}`)[0].n;
    const antes = await asientos();
    const repetir = (clavePedido: string) => tx.savepoint(async (sp) => {
      await comoUsuarioSQL(sp, dueno.id, { actor_tipo: 'persona', canal: 'app' });
      await sp`select respuesta from public.ejecutar_comando(${clavePedido}::uuid, 'registrar_movimiento_tercero', ${JSON.stringify(datos)}::text::jsonb)`;
    });
    await expect(repetir(clave)).rejects.toMatchObject({ code: '42501' });
    await expect(repetir(randomUUID())).rejects.toMatchObject({ code: 'P0002' });
    expect(await asientos()).toBe(antes);
  });
});

test('criterio 11 y G1: corregir con la reversa de asiento existente y el saldo de la ficha acompaña', async () => {
  const { libro, c } = await crearLibro();
  const cliente = await alta(libro, 'cliente', 'Cliente Reversa Ejemplo');
  await asiento(libro, '2026-11-02', cliente.cuenta_id, c['4.1.01'], '1000000');
  const cobro = await movimiento(libro, {
    tercero_id: cliente.id, tipo_movimiento: 'cobro', cuenta_id: c['1.1.01.01'],
    fecha: '2026-11-10', importe_centavos: '400000',
  });
  expect(await consultarTercero(actor, libro, cliente.id)).toMatchObject({ saldo_centavos: '600000', sentido: 'debe' });
  await expect(conPostgres((bd) => bd`update public.asientos set motivo = 'Cambio inventado' where id = ${cobro.id}`))
    .rejects.toMatchObject({ code: '23001', constraint_name: 'asientos_inmutables' });
  await expect(conPostgres((bd) => bd`delete from public.renglones where asiento_id = ${cobro.id}`))
    .rejects.toMatchObject({ code: '23001', constraint_name: 'asientos_inmutables' });

  const reversa = await op<{ id: string; numero: number }>(actor, 'revertir_asiento', {
    asiento_id: cobro.id, fecha: '2026-11-10', motivo: 'Cobro cargado por error inventado',
  });
  expect(await consultarTercero(actor, libro, cliente.id)).toMatchObject({
    saldo_centavos: '1000000', sentido: 'debe', desde: '2026-11-02',
    movimientos: [
      expect.objectContaining({ fecha: '2026-11-02', importe_centavos: '1000000', saldo_centavos: '1000000', sentido: 'debe' }),
      expect.objectContaining({ asiento_id: cobro.id, fecha: '2026-11-10', importe_centavos: '-400000', saldo_centavos: '600000', sentido: 'debe' }),
      expect.objectContaining({ asiento_id: reversa.id, fecha: '2026-11-10', importe_centavos: '400000', saldo_centavos: '1000000', sentido: 'debe' }),
    ],
  });
  expect(await listarTerceros(actor, libro, 'cliente')).toMatchObject({
    personas: [expect.objectContaining({ id: cliente.id, saldo_centavos: '1000000', sentido: 'debe' })],
  });
  expect(await conPostgres((bd) => bd<{ tipo: string; revierte_a: string }[]>`
    select tipo, revierte_a::text from public.asientos where id = ${reversa.id}`))
    .toEqual([{ tipo: 'reversa', revierte_a: cobro.id }]);
  await expect(op(actor, 'revertir_asiento', { asiento_id: cobro.id, fecha: '2026-11-10' }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
});

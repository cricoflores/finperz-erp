// #490 · Lectura de clientes y proveedores: cuenta general, reparto, saldos a favor y degradación. Datos inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { GET as listarCuentasApi, POST as cargarPlanApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  consultarInicioNegocio, consultarResumenTercerosInicio, consultarTercero, ejecutarComando, ErrorOperacion,
  esErrorObjetoFaltanteDb, listarTerceros, UsuarioAutenticado,
} from '../../packages/motor/src';
import { conEstado, contexto, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

type Comando = Parameters<typeof ejecutarComando>[1];
let dueno: Sesion;
let actor: UsuarioAutenticado;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`t490-dueno-${randomUUID()}@example.com`, true);
  actor = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
}, 90_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(comando: Comando, datos: object) {
  return ejecutarComando(actor, comando, randomUUID(), datos) as Promise<T>;
}

async function crearLibro() {
  const { id: sujeto } = await op<{ id: string }>('crear_sujeto', {
    nombre: `Café Ejemplo ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await conEstado(cargarPlanApi(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const filas = await conEstado(listarCuentasApi(solicitud(dueno.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as { id: string; codigo: string }[];
  return { libro, c: Object.fromEntries(filas.map((f) => [f.codigo, f.id])) as Record<string, string> };
}

const alta = (libro: string, rol: 'cliente' | 'proveedor', nombre: string, extra: object = {}) =>
  op<{ id: string; cuenta_id: string }>('crear_tercero', { libro_id: libro, rol, nombre, ...extra });

const asiento = (libro: string, fecha: string, debe: string, haber: string, importe: string) =>
  op('registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo: 'Asiento inventado #490',
    renglones: [{ cuenta_id: debe, debe: importe }, { cuenta_id: haber, haber: importe }],
  });

test('esErrorObjetoFaltanteDb: solo 42P01 y 42883, directo o en la cadena de causas', () => {
  const conCodigo = (code: string) => Object.assign(new Error('inventado'), { code });
  for (const code of ['42P01', '42883']) {
    expect(esErrorObjetoFaltanteDb(conCodigo(code)), code).toBe(true);
    expect(esErrorObjetoFaltanteDb(new Error('a', { cause: new Error('b', { cause: conCodigo(code) }) })), `${code} anidado`).toBe(true);
  }
  for (const code of ['42501', '53300', '22P02', 'ETIMEDOUT', 'FZ400', 'FZ409']) {
    expect(esErrorObjetoFaltanteDb(conCodigo(code)), code).toBe(false);
    expect(esErrorObjetoFaltanteDb(new Error('a', { cause: conCodigo(code) })), `${code} anidado`).toBe(false);
  }
  for (const otro of [new Error('42P01'), new ErrorOperacion('no_encontrado', 'x'), null, undefined, '42P01']) {
    expect(esErrorObjetoFaltanteDb(otro)).toBe(false);
  }
  const circular = new Error('vuelta'); circular.cause = circular;
  expect(esErrorObjetoFaltanteDb(circular)).toBe(false);
});

test('cuenta general: saldo normal y contrario por rol, sin sumar en los totales, y en cero no avisa', async () => {
  const { libro, c } = await crearLibro();
  const vacio = { total: 0, con_deuda: 0, a_favor: 0, al_dia: 0 };
  expect(await listarTerceros(actor, libro, 'cliente')).toMatchObject({
    personas: [], activos: vacio, cuenta_general: { id: c['1.1.03.01'], saldo_centavos: '0', sentido: 'al_dia' },
  });
  await asiento(libro, '2026-11-02', c['1.1.03.01'], c['4.1.01'], '10040000');
  await asiento(libro, '2026-11-02', c['5.1.01'], c['2.1.01.01'], '9360000');
  expect(await listarTerceros(actor, libro, 'cliente')).toMatchObject({
    total_centavos: '0', total_a_favor_centavos: '0', personas: [], activos: vacio,
    cuenta_general: { id: c['1.1.03.01'], codigo: '1.1.03.01', saldo_centavos: '10040000', sentido: 'debe' },
  });
  expect(await listarTerceros(actor, libro, 'proveedor')).toMatchObject({
    total_centavos: '0', total_a_favor_centavos: '0', personas: [], activos: vacio,
    cuenta_general: { id: c['2.1.01.01'], codigo: '2.1.01.01', saldo_centavos: '-9360000', sentido: 'le_debemos' },
  });

  const contrario = await crearLibro();
  await asiento(contrario.libro, '2026-11-02', contrario.c['1.1.01.01'], contrario.c['1.1.03.01'], '150000');
  await asiento(contrario.libro, '2026-11-02', contrario.c['2.1.01.01'], contrario.c['1.1.01.01'], '70000');
  expect((await listarTerceros(actor, contrario.libro, 'cliente')).cuenta_general).toMatchObject({ saldo_centavos: '-150000', sentido: 'saldo_a_favor' });
  expect((await listarTerceros(actor, contrario.libro, 'proveedor')).cuenta_general).toMatchObject({ saldo_centavos: '70000', sentido: 'saldo_a_favor' });
});

test('saldos a favor sin netear, conteo de activos y el mismo resumen en Inicio', async () => {
  const { libro, c } = await crearLibro();
  const coworking = await alta(libro, 'cliente', 'Coworking Ejemplo', { contacto: 'Ana Ejemplo' });
  const inmobiliaria = await alta(libro, 'cliente', 'Inmobiliaria Ejemplo');
  await alta(libro, 'cliente', 'Academia Ejemplo');
  const baja = await alta(libro, 'cliente', 'Kiosco Ejemplo');
  await op('desactivar_tercero', { libro_id: libro, tercero_id: baja.id });
  await asiento(libro, '2026-11-12', coworking.cuenta_id, c['4.1.01'], '10040000');
  await asiento(libro, '2026-11-18', c['1.1.01.01'], inmobiliaria.cuenta_id, '1960000');

  const lista = await listarTerceros(actor, libro, 'cliente');
  expect(lista).toMatchObject({
    total_centavos: '10040000', total_a_favor_centavos: '1960000', activos: { total: 3, con_deuda: 1, a_favor: 1, al_dia: 1 },
  });
  expect(lista.personas).toHaveLength(4);
  expect(lista.personas.find((p) => p.id === coworking.id)).toMatchObject({ desde: '2026-11-12', desde_tipo: 'manual', sentido: 'debe' });
  expect(lista.personas.find((p) => p.nombre === 'Academia Ejemplo')).toMatchObject({ desde: null, desde_tipo: null, sentido: 'al_dia' });

  const resumen = await consultarResumenTercerosInicio(actor, libro);
  expect(resumen?.clientes).toEqual({
    libro_id: libro, rol: 'cliente', total_centavos: lista.total_centavos, total_a_favor_centavos: lista.total_a_favor_centavos,
    activos: lista.activos, cuenta_general: lista.cuenta_general,
  });
  expect(resumen?.proveedores.activos.total).toBe(0);
  expect((await consultarInicioNegocio(actor, libro, '2026-11')).terceros).toEqual(resumen);
});

test('después de repartir, la lista y la ficha dicen «reclasificacion»; una deuda nueva después de saldar, no', async () => {
  const { libro, c } = await crearLibro();
  await asiento(libro, '2026-11-02', c['1.1.03.01'], c['4.1.01'], '1000000');
  await op('convertir_en_agrupadora', {
    cuenta_id: c['1.1.03.01'], fecha: '2026-11-15', motivo: 'Reparto inventado',
    subcuentas: [
      { nombre: 'Coworking Ejemplo', importe: '700000', tipo_cuenta: 'cc_clientes' },
      { nombre: 'Inmobiliaria Ejemplo', importe: '300000', tipo_cuenta: 'cc_clientes' },
    ],
  });
  const lista = await listarTerceros(actor, libro, 'cliente');
  expect(lista).toMatchObject({ total_centavos: '1000000', cuenta_general: { id: c['1.1.03.01'], saldo_centavos: '0', sentido: 'al_dia' } });
  expect(lista.personas.map((p) => [p.nombre, p.desde, p.desde_tipo])).toEqual([
    ['Coworking Ejemplo', '2026-11-15', 'reclasificacion'], ['Inmobiliaria Ejemplo', '2026-11-15', 'reclasificacion'],
  ]);
  const coworking = lista.personas[0];
  expect(await consultarTercero(actor, libro, coworking.id)).toMatchObject({
    desde: '2026-11-15', desde_tipo: 'reclasificacion', cuenta_madre_codigo: '1.1.03.01', cuenta_madre_nombre: expect.any(String),
  });
  await asiento(libro, '2026-11-20', c['1.1.01.01'], coworking.cuenta_id, '700000');
  await asiento(libro, '2026-11-25', coworking.cuenta_id, c['4.1.01'], '50000');
  expect(await consultarTercero(actor, libro, coworking.id)).toMatchObject({ desde: '2026-11-25', desde_tipo: 'manual' });
});

test('la ficha del proveedor trae el nombre y el código de lo que se le compra', async () => {
  const { libro } = await crearLibro();
  const servicio = await op<{ id: string; codigo: string }>('crear_cuenta_compra', { libro_id: libro, nombre: 'Café en grano', tipo_gasto: 'administrativo' });
  const tostadero = await alta(libro, 'proveedor', 'Tostadero Ejemplo', { cuenta_compra_habitual_id: servicio.id });
  const habitual = { cuenta_compra_habitual_nombre: 'Café en grano', cuenta_compra_habitual_codigo: servicio.codigo };
  expect(await consultarTercero(actor, libro, tostadero.id)).toMatchObject(habitual);
  expect((await listarTerceros(actor, libro, 'proveedor')).personas).toEqual([expect.objectContaining(habitual)]);
});

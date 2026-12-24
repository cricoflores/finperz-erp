// #311 · Fudo por pasos A: archivo equivocado, meses_archivo y consulta de estado bajo RLS.
// Todos los datos son inventados (Café Ejemplo, noviembre/diciembre 2026 y 2027).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as aprobar } from '../../apps/web/app/api/v1/cierres/[id]/route';
import { POST as cargarPlan, GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarFudoRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as preparar } from '../../apps/web/app/api/v1/libros/[id]/periodos/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import {
  consultarEstadoImportacionFudo,
  UsuarioAutenticado,
  type ActorOperacion,
} from '../../packages/motor/src';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud,
  type Sesion,
} from './entorno';

type FormatoFudo = 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja';
const FIXTURES = path.join(process.cwd(), 'fixtures', 'fudo-mes-ejemplo');
const fixture = (nombre: string) => new Uint8Array(readFileSync(path.join(FIXTURES, nombre)));

let dueno: Sesion;
let tercero: Sesion;
let actorDueno: ActorOperacion;
let actorTercero: ActorOperacion;
let libroId: string;
let libroTercero: string;
const cuentas = new Map<string, string>();

async function crearNegocio(sesion: Sesion, nombre: string, cuit: string, desde = '2026-01-01') {
  const { id: sujetoId } = await conEstado(crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'A de prueba', desde,
  })), 201);
  const detalle = await conEstado(verSujeto(solicitud(sesion.token, `/sujetos/${sujetoId}`), contexto(sujetoId)), 200) as {
    libros: { id: string; nombre: string }[];
  };
  const libro = detalle.libros.find((item) => item.nombre === 'Negocio')!.id;
  await conEstado(cargarPlan(solicitud(sesion.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const plan = await conEstado(listarCuentas(solicitud(sesion.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as {
    codigo: string; id: string;
  }[];
  return { libro, plan };
}

async function xlsx(hojas: Record<string, (string | number)[][]>) {
  const libro = new ExcelJS.Workbook();
  for (const [nombre, filas] of Object.entries(hojas)) {
    const hoja = libro.addWorksheet(nombre);
    for (const fila of filas) hoja.addRow(fila);
  }
  return new Uint8Array(await libro.xlsx.writeBuffer());
}

function subir(
  sesion: Sesion, libro: string, formato: FormatoFudo, nombre: string, bytes: Uint8Array, clave = randomUUID(),
) {
  return importarFudoRuta(solicitud(sesion.token, `/libros/${libro}/importaciones/fudo`, 'POST', {
    formato, nombre_archivo: nombre, contenido_base64: Buffer.from(bytes).toString('base64'),
  }, clave), contexto(libro));
}

async function contar(libro: string) {
  return conPostgres(async (bd) => {
    const [fila] = await bd<{ importaciones: number; propuestas: number; medios: number }[]>`
      select
        (select count(*)::int from public.importaciones where libro_id = ${libro}) as importaciones,
        (select count(*)::int from public.propuestas where libro_id = ${libro}) as propuestas,
        (select count(*)::int from public.medios_pago where libro_id = ${libro}) as medios`;
    return fila;
  });
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-311-${randomUUID()}@example.com`, true);
  tercero = await entrar(`tercero-311-${randomUUID()}@example.com`, true);
  const cafe = await crearNegocio(dueno, 'Café Ejemplo', '20123456786');
  libroId = cafe.libro;
  for (const item of cafe.plan) cuentas.set(item.codigo, item.id);
  libroTercero = (await crearNegocio(tercero, 'Otro Negocio de Prueba', '20111111112')).libro;
  actorDueno = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorTercero = await UsuarioAutenticado.desdeToken(tercero.token, 'app');
}, 60_000);

afterAll(liberarMotor);

test('archivo equivocado en los tres pasos y archivo ajeno: pista correcta, 0 propuestas y 0 importaciones nuevas', async () => {
  const ventas = fixture('ventas-noviembre-ejemplo.xlsx');
  const gastos = fixture('gastos-noviembre-ejemplo.xlsx');
  const movimientos = fixture('movimientos-caja-noviembre-ejemplo.xlsx');
  const ajeno = await xlsx({
    Datos: [['Nombre', 'Valor'], ['Ejemplo', '1']],
    // Una hoja llamada Ventas sin los encabezados de Fudo no tiene que generar una pista falsa.
    Ventas: [['Producto', 'Cantidad'], ['Ejemplo', '2']],
  });
  const antes = await contar(libroId);
  const mensajeVentas = 'El archivo de Ventas de Fudo debe incluir la hoja "Ventas".';
  const mensajeGastos = 'El archivo de Gastos de Fudo debe incluir la hoja "Gastos".';
  const mensajeMovimientos = 'El archivo de Movimientos de caja de Fudo debe incluir la hoja "Movimientos de caja".';
  const casos: [FormatoFudo, Uint8Array, string, string, FormatoFudo][] = [
    ['fudo_ventas', gastos, 'gastos-noviembre-ejemplo.xlsx', mensajeVentas, 'fudo_gastos'],
    ['fudo_ventas', movimientos, 'movimientos-caja-noviembre-ejemplo.xlsx', mensajeVentas, 'fudo_movimientos_caja'],
    ['fudo_gastos', ventas, 'ventas-noviembre-ejemplo.xlsx', mensajeGastos, 'fudo_ventas'],
    ['fudo_gastos', movimientos, 'movimientos-caja-noviembre-ejemplo.xlsx', mensajeGastos, 'fudo_movimientos_caja'],
    ['fudo_movimientos_caja', ventas, 'ventas-noviembre-ejemplo.xlsx', mensajeMovimientos, 'fudo_ventas'],
    ['fudo_movimientos_caja', gastos, 'gastos-noviembre-ejemplo.xlsx', mensajeMovimientos, 'fudo_gastos'],
  ];
  for (const [formato, bytes, nombre, error, sugerido] of casos) {
    const respuesta = await conEstado(subir(dueno, libroId, formato, nombre, bytes), 400);
    expect(respuesta).toEqual({ error, formatoSugerido: sugerido });
  }
  for (const formato of ['fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja'] as const) {
    const respuesta = await conEstado(subir(dueno, libroId, formato, 'ajeno.xlsx', ajeno), 400);
    expect(respuesta).toEqual({ error: expect.stringMatching(/debe incluir la hoja/) });
  }
  expect(await contar(libroId)).toEqual(antes);
});

test('meses_archivo devuelve uno o varios meses únicos y el reintento con la misma clave devuelve la respuesta original', async () => {
  const movimientos = fixture('movimientos-caja-noviembre-ejemplo.xlsx');
  const clave = randomUUID();
  const primera = await conEstado(subir(dueno, libroId, 'fudo_movimientos_caja', 'movimientos-caja-noviembre-ejemplo.xlsx', movimientos, clave), 201);
  expect(primera).toMatchObject({ propuestas: 1, repetida: false, meses_archivo: ['2026-11'] });
  const antesDelReintento = await contar(libroId);
  const reintento = await conEstado(subir(dueno, libroId, 'fudo_movimientos_caja', 'movimientos-caja-noviembre-ejemplo.xlsx', movimientos, clave), 201);
  expect(reintento).toEqual(primera);
  expect(await contar(libroId)).toEqual(antesDelReintento);

  const dosMeses = await xlsx({
    Ventas: [
      ['Id', 'Fecha', 'Total'],
      ['V-NOV-311', '29/11/2026', '1.000,00'],
      ['V-DIC-311', '02/12/2026', '2.000,00'],
    ],
    Pagos: [
      ['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto', 'Cancelado'],
      ['V-NOV-311', '29/11/2026 10:00', 'Efectivo', '1.000,00', 'No'],
      ['V-DIC-311', '02/12/2026 10:00', 'Efectivo', '2.000,00', 'No'],
    ],
  });
  const varios = await conEstado(subir(dueno, libroId, 'fudo_ventas', 'ventas-nov-dic.xlsx', dosMeses), 201);
  expect(varios).toMatchObject({ propuestas: 2, repetida: false, meses_archivo: ['2026-11', '2026-12'] });
});

test('consulta de estado: pendientes y confirmadas cuentan, descartadas no; medios pendientes y aislamiento RLS', async () => {
  expect(await consultarEstadoImportacionFudo(actorDueno, libroId)).toEqual({
    formatos_por_mes: {
      '2026-11': ['fudo_movimientos_caja', 'fudo_ventas'],
      '2026-12': ['fudo_ventas'],
    },
    medios_pendientes: ['Efectivo'],
  });

  const ventas = await conEstado(subir(dueno, libroId, 'fudo_ventas', 'ventas-noviembre-ejemplo.xlsx', fixture('ventas-noviembre-ejemplo.xlsx')), 201);
  expect(ventas.propuestas).toBe(40);
  const gastos = await conEstado(subir(dueno, libroId, 'fudo_gastos', 'gastos-noviembre-ejemplo.xlsx', fixture('gastos-noviembre-ejemplo.xlsx')), 201);
  expect(gastos.propuestas).toBe(8);
  expect(await consultarEstadoImportacionFudo(actorDueno, libroId)).toEqual({
    formatos_por_mes: {
      '2026-11': ['fudo_gastos', 'fudo_movimientos_caja', 'fudo_ventas'],
      '2026-12': ['fudo_ventas'],
    },
    medios_pendientes: ['Billetera Nueva Ejemplo', 'Efectivo', 'Mercado Pago QR', 'PedidosYa'],
  });

  await conEstado(configurarMedio(solicitud(dueno.token, `/libros/${libroId}/medios-pago`, 'PUT', {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuentas.get('1.1.01.01'), canal: 'salon',
  }), contexto(libroId)), 200);
  expect((await consultarEstadoImportacionFudo(actorDueno, libroId)).medios_pendientes)
    .toEqual(['Billetera Nueva Ejemplo', 'Mercado Pago QR', 'PedidosYa']);

  // Una propuesta de Gastos confirmada sigue contando.
  const [gastoPendiente] = await conPostgres((bd) => bd<{ id: string }[]>`
    select p.id from public.propuestas p join public.importaciones i on i.id = p.importacion_id
    where p.libro_id = ${libroId} and i.formato = 'fudo_gastos' and p.asiento_id is null limit 1`);
  await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${gastoPendiente.id}`, 'PATCH', {
    contrapartida_id: cuentas.get('5.3.02'),
  }), contexto(gastoPendiente.id)), 200);
  const confirmada = await conEstado(confirmarPropuestas(solicitud(dueno.token, `/libros/${libroId}/propuestas/confirmacion`, 'POST', {
    propuestas: [gastoPendiente.id],
  }), contexto(libroId)), 201);
  expect(confirmada.asientos).toHaveLength(1);

  // Un mes cuya única propuesta está confirmada sigue apareciendo.
  const enero = await xlsx({
    'Movimientos de caja': [
      ['Fecha', 'Tipo', 'Monto', 'Comentario'],
      ['15/01/2027', 'Egreso', '1.000,00', 'Retiro de prueba'],
    ],
  });
  const importacionEnero = await conEstado(subir(dueno, libroId, 'fudo_movimientos_caja', 'movimientos-enero.xlsx', enero), 201);
  const [movimientoEnero] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.propuestas where importacion_id = ${importacionEnero.id}`);
  await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${movimientoEnero.id}`, 'PATCH', {
    contrapartida_id: cuentas.get('3.1.02.01'),
  }), contexto(movimientoEnero.id)), 200);
  await conEstado(confirmarPropuestas(solicitud(dueno.token, `/libros/${libroId}/propuestas/confirmacion`, 'POST', {
    propuestas: [movimientoEnero.id],
  }), contexto(libroId)), 201);

  // Un mes cuyas propuestas están todas descartadas no cuenta.
  const febrero = await xlsx({
    'Movimientos de caja': [
      ['Fecha', 'Tipo', 'Monto', 'Comentario'],
      ['15/02/2027', 'Egreso', '1.000,00', 'Movimiento descartado'],
    ],
  });
  const importacionFebrero = await conEstado(subir(dueno, libroId, 'fudo_movimientos_caja', 'movimientos-febrero.xlsx', febrero), 201);
  await conPostgres((bd) => bd`
    update public.propuestas set descartada = true, motivo_descarte = 'prueba 311'
    where importacion_id = ${importacionFebrero.id}`);

  const estado = await consultarEstadoImportacionFudo(actorDueno, libroId);
  expect(estado.formatos_por_mes).toEqual({
    '2026-11': ['fudo_gastos', 'fudo_movimientos_caja', 'fudo_ventas'],
    '2026-12': ['fudo_ventas'],
    '2027-01': ['fudo_movimientos_caja'],
  });
  expect(estado.formatos_por_mes['2027-02']).toBeUndefined();

  // Aislamiento entre libros y RLS: un tercero no ve nada del libro ajeno, con control negativo al apagar RLS.
  await expect(consultarEstadoImportacionFudo(actorTercero, libroId)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(consultarEstadoImportacionFudo(actorDueno, libroTercero)).rejects.toMatchObject({ codigo: 'no_encontrado' });

  await enTransaccionDePrueba(async (tx) => {
    const visibles = async () => {
      const [fila] = await tx<{ importaciones: number; propuestas: number; medios: number }[]>`
        select
          (select count(*)::int from public.importaciones where libro_id = ${libroId}) as importaciones,
          (select count(*)::int from public.propuestas where libro_id = ${libroId}) as propuestas,
          (select count(*)::int from public.medios_pago where libro_id = ${libroId}) as medios`;
      return fila;
    };
    await tx`savepoint como_tercero`;
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await visibles()).toEqual({ importaciones: 0, propuestas: 0, medios: 0 });
    await tx`rollback to savepoint como_tercero`;
    await tx`alter table public.importaciones disable row level security`;
    await tx`alter table public.propuestas disable row level security`;
    await tx`alter table public.medios_pago disable row level security`;
    await tx`savepoint como_tercero_sin_rls`;
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'api' });
    const sinRls = await visibles();
    await tx`rollback to savepoint como_tercero_sin_rls`;
    expect(sinRls.importaciones).toBeGreaterThan(0);
    expect(sinRls.propuestas).toBeGreaterThan(0);
    expect(sinRls.medios).toBeGreaterThan(0);
  });
}, 30_000);

test('meses_archivo excluye días de mes cerrado: todo rechazado da [] y mixto deja sólo el mes abierto', async () => {
  const cerradoDueno = await entrar(`dueno-311-cerrado-${randomUUID()}@example.com`, true);
  const { libro: libroCerrado } = await crearNegocio(cerradoDueno, 'Café Cerrado Ejemplo', '20123456786', '2026-11-01');
  const { id: cierreNoviembre } = await conEstado(preparar(
    solicitud(cerradoDueno.token, `/libros/${libroCerrado}/periodos`, 'POST', { mes: '2026-11', resultado_control: 'ok' }),
    contexto(libroCerrado),
  ), 201);
  await conEstado(aprobar(
    solicitud(cerradoDueno.token, `/cierres/${cierreNoviembre}`, 'POST', { segundo_factor: cerradoDueno.segundoFactor() }),
    contexto(cierreNoviembre),
  ), 200);

  const soloCerrado = await xlsx({
    'Movimientos de caja': [
      ['Id', 'Fecha', 'Caja', 'Tipo', 'Monto', 'Comentario'],
      ['M-CERRADO-311', '22/11/2026', 'Caja Principal', 'Egreso', '45.000,00', 'Retiro del titular'],
    ],
  });
  const claveCerrado = randomUUID();
  const rechazado = await conEstado(subir(
    cerradoDueno, libroCerrado, 'fudo_movimientos_caja', 'movimientos-noviembre-cerrado.xlsx', soloCerrado, claveCerrado,
  ), 201);
  expect(rechazado).toMatchObject({
    id: null,
    propuestas: 0,
    meses_archivo: [],
    dias_rechazados: [{ fecha: '2026-11-22', renglones: 1, motivo: 'Período cerrado (11/2026)' }],
  });
  const reintento = await conEstado(subir(
    cerradoDueno, libroCerrado, 'fudo_movimientos_caja', 'movimientos-noviembre-cerrado.xlsx', soloCerrado, claveCerrado,
  ), 201);
  expect(reintento).toEqual(rechazado);

  const mixto = await xlsx({
    'Movimientos de caja': [
      ['Id', 'Fecha', 'Caja', 'Tipo', 'Monto', 'Comentario'],
      ['M-MIXTO-CERRADO', '22/11/2026', 'Caja Principal', 'Egreso', '10.000,00', 'Egreso cerrado'],
      ['M-MIXTO-ABIERTO', '02/12/2026', 'Caja Principal', 'Egreso', '20.000,00', 'Egreso abierto'],
    ],
  });
  const parcial = await conEstado(subir(
    cerradoDueno, libroCerrado, 'fudo_movimientos_caja', 'movimientos-mixto.xlsx', mixto,
  ), 201);
  expect(parcial).toMatchObject({
    propuestas: 1,
    meses_archivo: ['2026-12'],
    dias_rechazados: [{ fecha: '2026-11-22', renglones: 1, motivo: 'Período cerrado (11/2026)' }],
  });
}, 60_000);

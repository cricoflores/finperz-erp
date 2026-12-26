// #369: lo que la pantalla de un día de Fudo y la de lo frenado leen del motor. Datos inventados.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { consultarAlcanceDiasFudo, consultarFrenosFudo, consultarPropinasFudo, consultarVentasDiaFudo, ejecutarComando } from '../../packages/motor/src/index';
import { comoUsuarioSQL, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Tx = TransaccionPrueba;
type Venta = { dia: number; mes?: string; medio: string; importe?: string; propina?: string; id: string; anula?: boolean; revision?: boolean; hora?: string };
let titular: Sesion;
let ajeno: Sesion;
let tercero: Sesion;
let libro: string;
let libroAjeno: string;
let otroLibro: string;
let apagado: Sesion;
let libroApagado: string;
const fecha = (dia: number, mes = '2026-11') => `${mes}-${String(dia).padStart(2, '0')}`;
const actor = (id: string) => ({ id, contexto: { actor_tipo: 'persona', canal: 'app' }, confirmarSegundoFactor: async () => {} } as const);
const comando = async (tx: Tx, operacion: string, datos: object) => (await tx<{ respuesta: Record<string, unknown> }[]>`
  select * from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`)[0].respuesta;

async function preparar(tx: Tx, id: string) {
  await comoUsuarioSQL(tx, id, { actor_tipo: 'persona', canal: 'api' });
  await comando(tx, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await comando(tx, 'responder_finanzas', { lleva_finanzas_personales: false });
  const { libro_id } = await comando(tx, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { libro_id: string };
  await comando(tx, 'fijar_fecha_arranque', { libro_id, fecha_arranque: '2026-11-01' });
  const mp = await comando(tx, 'crear_cuenta', {
    libro_id, tipo_cuenta: 'billetera_mp', nombre: 'MP Ejemplo', moneda: 'ARS', cobra_qr_point: true,
  }) as { cuenta_acreditar: { id: string } };
  const [caja] = await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro_id} and codigo = '1.1.01.01'`;
  for (const [nombre, destino] of [['QR', { tipo_destino: 'cuenta', cuenta_id: mp.cuenta_acreditar.id }],
    ['Efectivo', { tipo_destino: 'cuenta', cuenta_id: caja.id }], ['Fiado', { tipo_destino: 'cuenta_corriente_clientes' }]] as const) {
    await comando(tx, 'configurar_medio_pago', { libro_id, nombre, canal: 'salon', ...destino });
  }
  return libro_id;
}
const importar = (tx: Tx, libro_id: string, ventas: Venta[]) => comando(tx, 'importar_fudo', {
  libro_id, formato: 'fudo_ventas', nombre_archivo: 'ventas-ejemplo.xlsx', huella: randomBytes(32).toString('hex'),
  filas: ventas.map((v, i) => ({
    linea: i + 2, fecha: fecha(v.dia, v.mes), concepto: 'Venta Ejemplo', sentido: v.anula ? 'salida' : 'entrada', importe: v.importe ?? '10000',
    propina: v.propina ?? '0', medio_pago: v.medio, tipo_movimiento: v.anula ? 'anulacion' : 'venta', venta_id: v.id, canal_origen: null,
    detalle: { ...(v.hora ? { hora_venta: v.hora } : {}), ...(v.revision ? { estado_origen: 'Eliminada' } : {}) }, requiere_ia: v.revision ?? false,
  })),
});
const reporteMp = async (tx: Tx, libro_id: string, dia: number, bruto_centavos: string) => {
  const [{ id }] = await tx<{ id: string }[]>`select id from public.billeteras_mp where libro_id = ${libro_id}`;
  await comando(tx, 'importar_ventas_mp', { libro_id, billetera_id: id, nombre_archivo: 'cobros-ejemplo.csv', huella: randomBytes(32).toString('hex'), filas: [{
    linea: 2, operacion_id: `MP-${dia}`, creada_en: `${fecha(dia)}T12:00:00-03:00`, aprobada_en: `${fecha(dia)}T12:00:00-03:00`,
    liberada_en: null, estado: 'approved', tipo_operacion: null, bruto_centavos, comision_centavos: null, financiacion_centavos: null,
    neto_centavos: null, devuelto_centavos: null, contracargo_id: null, tipo_pago: null, sub_unidad: null, local_id: null, caja_id: null,
  }] });
};

beforeAll(async () => {
  await prepararMotor();
  titular = await entrar(`titular-369-${randomUUID()}@example.com`, true);
  ajeno = await entrar(`ajeno-369-${randomUUID()}@example.com`, true);
  tercero = await entrar(`tercero-369-${randomUUID()}@example.com`, true);
  apagado = await entrar(`apagado-369-${randomUUID()}@example.com`, true);
  await conPostgres((bd) => bd.begin(async (tx) => {
    libro = await preparar(tx, titular.id);
    await importar(tx, libro, [
      { dia: 5, medio: 'QR', id: 'TARDE', hora: '21', propina: '700' },
      { dia: 5, medio: 'Efectivo', id: 'SIN-HORA', importe: '4000', propina: '300' },
      { dia: 5, medio: 'QR', id: 'TEMPRANO', hora: '9' },
      { dia: 5, medio: 'QR', id: 'REVISAR', hora: '10', importe: '2500', revision: true },
      { dia: 5, medio: 'Efectivo', id: 'ANULADA', hora: '11', importe: '1000', anula: true },
      { dia: 5, medio: 'Fiado', id: 'FIADO', hora: '12', importe: '6000' },
      { dia: 6, medio: 'QR', id: 'OTRO-DIA' },
      ...Array.from({ length: 53 }, (_, i) => ({ dia: 7, medio: 'QR', id: `MUCHAS-${i}`, hora: '13', propina: '100' })),
    ]);
    await reporteMp(tx, libro, 5, '50000');
    await reporteMp(tx, libro, 6, '10000');
    otroLibro = await preparar(tx, tercero.id);
    await importar(tx, otroLibro, [
      { dia: 5, medio: 'QR', id: 'EN-GRUPO', propina: '700' }, { dia: 5, medio: 'QR', id: 'ANULADA-PROPINA', propina: '200', anula: true },
      { dia: 6, medio: 'QR', id: 'REVISION-PROPINA', propina: '100', revision: true }, { dia: 3, mes: '2026-12', medio: 'QR', id: 'OTRO-MES', propina: '400' },
    ]);
    libroAjeno = await preparar(tx, ajeno.id);
    await importar(tx, libroAjeno, [{ dia: 5, medio: 'QR', id: 'AJENA', propina: '900' }]);
    libroApagado = await preparar(tx, apagado.id);
    await importar(tx, libroApagado, [
      { dia: 5, medio: 'QR', id: 'APAGADA', propina: '700' }, { dia: 5, medio: 'QR', id: 'APAGADA-ANULADA', propina: '200', anula: true },
      { dia: 5, medio: 'Efectivo', id: 'APAGADA-EFECTIVO', propina: '300' }, { dia: 3, mes: '2026-12', medio: 'QR', id: 'APAGADA-OTRO-MES', propina: '400' },
    ]);
    await comando(tx, 'configurar_propinas', { libro_id: libroApagado, activar: false });
  }));
}, 60_000);
afterAll(liberarMotor);

test('1: las ventas del día salen en orden, con signo, hora, propina y lo que falta resolver', async () => {
  const dia = await consultarVentasDiaFudo(actor(titular.id), libro, fecha(5));
  expect(dia.ventas.map((v) => [v.venta, v.hora, v.importe_centavos, v.propina_centavos, v.propina, v.en_revision])).toEqual([
    ['TEMPRANO', 9, '10000', '0', 'sin_propina', false],
    ['REVISAR', 10, '2500', '0', 'sin_propina', true],
    ['ANULADA', 11, '-1000', '0', 'sin_propina', false],
    ['FIADO', 12, '6000', '0', 'sin_propina', false],
    ['TARDE', 21, '10000', '700', 'frena', false],
    ['SIN-HORA', null, '4000', '300', 'informada', false],
  ]);
  expect(dia.a_resolver.map((p) => p.fudo_venta_id).sort()).toEqual(['FIADO', 'REVISAR', 'TARDE']);
  expect(dia).toMatchObject({ por_resolver: 3, total: 6, pagina: 1, total_paginas: 1 });
});

test('2: con más de 50, pagina las ventas y dice cuántas faltan resolver', async () => {
  const primera = await consultarVentasDiaFudo(actor(titular.id), libro, fecha(7));
  const segunda = await consultarVentasDiaFudo(actor(titular.id), libro, fecha(7), '2');
  expect([primera.ventas.length, segunda.ventas.length, primera.total, primera.total_paginas]).toEqual([50, 3, 53, 2]);
  expect(new Set([...primera.ventas, ...segunda.ventas].map((v) => v.id)).size).toBe(53);
  expect([primera.a_resolver.length, primera.por_resolver]).toEqual([50, 53]);
});

test('3: el desvío trae lo comparado, las otras ventas y las que están en revisión, igual que la base', async () => {
  const { desvios, propinas } = await consultarFrenosFudo(actor(titular.id), libro, '2026-11');
  expect(desvios.map((d) => d.fecha), 'El día 6 coincide y no se avisa; el 7 no tiene reporte.').not.toContain(fecha(6));
  const cinco = desvios.filter((d) => d.fecha === fecha(5));
  expect(cinco).toHaveLength(1);
  expect(cinco[0]).toMatchObject({ billetera: 'MP Ejemplo', canal: 'mp', total_mp_centavos: '50000', otras_centavos: '9000', en_revision: 1, en_revision_centavos: '2500' });
  const { dias } = await consultarAlcanceDiasFudo(actor(titular.id), libro, '2026-11', [fecha(5)]);
  expect(dias[0].desvios).toEqual([expect.objectContaining({ billetera_id: cinco[0].billetera_id, diferencia_centavos: cinco[0].diferencia_centavos })]);
  // Lo que se muestra cierra: la diferencia es lo cobrado menos lo vendido, con las ventas en revisión adentro.
  expect(cinco[0].total_fudo_centavos).toBe('22500');
  expect(cinco[0].diferencia_centavos.replace('-', '')).toBe('27500');
  expect([propinas.grupo.length, propinas.grupo_centavos, propinas.aparte]).toEqual([54, '6000', []]);
  expect(propinas.grupo[0]).toMatchObject({ venta: 'TARDE', fecha: fecha(5), hora: 21, medio: 'QR', propina_centavos: '700' });
  expect(propinas.informadas).toEqual([{ medio: 'Efectivo', cantidad: 1, propinas_centavos: '300' }]);
});

test('4: otra persona no lee el día ni lo frenado, y cada libro muestra solo lo suyo', async () => {
  await expect(consultarVentasDiaFudo(actor(ajeno.id), libro, fecha(5))).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(consultarFrenosFudo(actor(ajeno.id), libro, '2026-11')).rejects.toMatchObject({ codigo: 'no_encontrado' });
  const propio = await consultarVentasDiaFudo(actor(ajeno.id), libroAjeno, fecha(5));
  expect(propio.ventas.map((v) => v.venta)).toEqual(['AJENA']);
  const { propinas } = await consultarFrenosFudo(actor(ajeno.id), libroAjeno, '2026-11');
  expect(propinas).toMatchObject({ grupo: [{ venta: 'AJENA' }], grupo_centavos: '900', aparte: [], informadas: [] });
});

test('5: el grupo es solo del mes pedido y la propina de una anulación o de una venta en revisión queda aparte', async () => {
  const mes = async () => (await consultarFrenosFudo(actor(tercero.id), otroLibro, '2026-11')).propinas;
  const { grupo, aparte, informadas } = await mes();
  expect(grupo.map((p) => p.venta)).toEqual(['EN-GRUPO']);
  expect(aparte.map((p) => p.venta).sort()).toEqual(['ANULADA-PROPINA', 'REVISION-PROPINA']);
  expect(aparte.find((p) => p.venta === 'ANULADA-PROPINA')?.propina_centavos, 'La de una anulación lleva su mismo signo.').toMatch(/^-/);
  expect(informadas).toEqual([]);
  expect((await consultarFrenosFudo(actor(tercero.id), otroLibro, '2026-12')).propinas.grupo.map((p) => p.venta)).toEqual(['OTRO-MES']);
  // Responder «sí» la saca del grupo; las de aparte y las del otro mes siguen.
  const { huella } = await consultarPropinasFudo(actor(tercero.id), otroLibro, [grupo[0].id]);
  await ejecutarComando(actor(tercero.id), 'resolver_propinas_mp', randomUUID(), { libro_id: otroLibro, ventas: [grupo[0].id], respuesta: 'si', huella_esperada: huella });
  const despues = await mes();
  expect([despues.grupo.length, despues.grupo_centavos, despues.aparte.length]).toEqual([0, '0', 2]);
});

test('6: con más de 500 ventas con propina se cuentan todas, en más de una tanda', async () => {
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'api' });
    await importar(tx, libro, [
      ...Array.from({ length: 501 }, (_, i) => ({ dia: 3, mes: '2026-12', medio: 'QR', id: `TANDA-${i}`, propina: '100' })),
      { dia: 3, mes: '2026-12', medio: 'Efectivo', id: 'TANDA-EFECTIVO', propina: '100' },
    ]);
  }));
  const { propinas } = await consultarFrenosFudo(actor(titular.id), libro, '2026-12');
  expect([propinas.grupo.length, propinas.grupo_centavos, propinas.aparte.length]).toEqual([501, '50100', 0]);
  expect(propinas.informadas).toEqual([{ medio: 'Efectivo', cantidad: 1, propinas_centavos: '100' }]);
  expect(await consultarVentasDiaFudo(actor(titular.id), libro, fecha(3, '2026-12'))).toMatchObject({ total: 502, por_resolver: 501 });
}, 30_000);

test('7: con las propinas apagadas la de Mercado Pago solo se informa, y la de una anulación resta', async () => {
  const { propinas } = await consultarFrenosFudo(actor(apagado.id), libroApagado, '2026-11');
  expect(propinas).toEqual({ grupo: [], grupo_centavos: '0', aparte: [], informadas: [
    { medio: 'Efectivo', cantidad: 1, propinas_centavos: '300' }, { medio: 'QR', cantidad: 2, propinas_centavos: '500' },
  ] });
});

test('8: con las propinas apagadas, las de otro mes no aparecen', async () => {
  const mes = async (cual: string) => (await consultarFrenosFudo(actor(apagado.id), libroApagado, cual)).propinas;
  expect(await mes('2026-12')).toEqual({ grupo: [], grupo_centavos: '0', aparte: [], informadas: [{ medio: 'QR', cantidad: 1, propinas_centavos: '400' }] });
  expect(await mes('2026-10')).toEqual({ grupo: [], grupo_centavos: '0', aparte: [], informadas: [] });
});

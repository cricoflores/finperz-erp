// R1.4b (#219): planilla de movimientos a la bandeja. G1 a G8, repetidas por fila y lote parcial.
// Datos inventados (Café Ejemplo, noviembre 2026). Los controles negativos corren en transacciones revertidas.
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as previsualizarApi } from '../../apps/web/app/api/v1/libros/[id]/importaciones/planilla/previsualizacion/route';
import { POST as importarApi } from '../../apps/web/app/api/v1/libros/[id]/importaciones/planilla/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  consultarBandeja, crearCredencialAsistente, ejecutarComando, guardarYConfirmarLotePlanilla, importarPlanilla,
  previsualizarImportacionPlanilla, UsuarioAutenticado,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';
import { cambiarFuncion, herramienta, servidorMcp } from './mcp-agentes';

type Operacion = Parameters<typeof ejecutarComando>[1];
type Fila = [fecha: string, concepto: string, importe: string, cuenta: string];

const MAPEO = { fecha: 0, motivo: 1, importe: 2, cuenta: 3 };
const EJEMPLO = readFileSync(new URL('../../docs/diseno/importar-movimientos/movimientos-cafe-ejemplo-noviembre.csv', import.meta.url), 'utf8');
const CORREGIDO = EJEMPLO.replace('31/11/2026', '2026-11-30').replace('facturas;;', 'facturas;-9.800,00;').replace('Caja chica', 'Caja')
  .replace('03/11/2026;Alquiler del local;-45000;', '2026-11-03; alquiler   DEL local;-45.000,00;');
const ANALIZAR = 'public.analizar_planilla(uuid,jsonb,integer[])';
const IMPORTAR = 'finperz_privado.importar_planilla(uuid,jsonb)';
const LOTE = 'finperz_privado.confirmar_lote_planilla(uuid,uuid,jsonb)';
const MISMA_CUENTA = 'La cuenta contable no puede ser la misma cuenta o medio de pago de origen.';
const MES_CERRADO = 'Ese mes ya está cerrado; la corrección va como reversa en un mes abierto.';

let sesion: Sesion;
let sesionContador: Sesion;
let sesionTercero: Sesion;
let dueno: UsuarioAutenticado;
let contador: UsuarioAutenticado;
let tercero: UsuarioAutenticado;
let sujeto: string;
let libro: string;
const cuentas: Record<string, string> = {};

const pedido = (contenido: string, extra: object = {}) => ({
  libro_id: libro, nombre_archivo: 'movimientos.csv', contenido_base64: Buffer.from(contenido).toString('base64'), mapeo: MAPEO, ...extra,
});
const csv = (...filas: Fila[]) => ['Día;Concepto;Monto;Medio', ...filas.map((f) => f.join(';'))].join('\n');
const ver = async (contenido: string, extra: object = {}, persona = dueno) =>
  (await previsualizarImportacionPlanilla(persona, pedido(contenido, extra))).detalle!;
const subir = (contenido: string, extra: object = {}, clave = randomUUID(), persona = dueno) =>
  importarPlanilla(persona, clave, pedido(contenido, extra));
const operar = (op: Operacion, datos: object, clave = randomUUID(), persona = dueno) =>
  ejecutarComando(persona, op, clave, datos) as Promise<Record<string, unknown>>;
const lineas = (filas: readonly { linea: number }[]) => filas.map(({ linea }) => linea);

async function conteos() {
  const [fila] = await conPostgres((bd) => bd<{ importaciones: number; propuestas: number; asientos: number }[]>`select
    (select count(*)::int from public.importaciones where libro_id = ${libro}) as importaciones,
    (select count(*)::int from public.propuestas where libro_id = ${libro}) as propuestas,
    (select count(*)::int from public.asientos where libro_id = ${libro}) as asientos`);
  return fila;
}

type Guardada = {
  id: string; linea: number; fecha: string; sentido: string; importe: string; origen: string; contrapartida_id: string | null;
  regla_id: string | null; asiento_id: string | null; descartada: boolean;
};
const guardadas = (importacion: string | null) => conPostgres((bd) => bd<Guardada[]>`
  select id, linea, fecha::text, sentido, importe::text, cuenta_origen_id as origen, contrapartida_id, regla_id, asiento_id, descartada
  from public.propuestas where importacion_id = ${importacion} order by linea`);

async function cerrarMes(tx: TransaccionPrueba, mes: string) {
  await tx`alter table public.periodos disable trigger user`;
  await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
    aprobado_por, nombre_aprobador, aprobado_en)
    values (${libro}, ${mes}, 'ok', ${sesion.id}, 'persona', 'app', ${sesion.id}, 'Dueño de Ejemplo', now())`;
  await tx`alter table public.periodos enable trigger user`;
}

// Lo mismo que manda el motor, para probar la base dentro de una transacción que se deshace.
const filaSql = (linea: number, fecha: string, concepto: string, sentido: string, importe: string, cuenta = 'Caja') =>
  ({ linea, fecha, concepto, sentido, importe, cuenta, motivo: null });
const datosSql = (...filas: object[]) => ({
  libro_id: libro, nombre_archivo: 'movimientos.csv', huella: randomBytes(32).toString('hex'),
  lectura: { mapeo: MAPEO, primera_fila_son_datos: false }, incluir_lineas: [], filas,
});
async function enSql(tx: TransaccionPrueba, operacion: string, datos: object) {
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return respuesta;
}
const comoPersona = (tx: TransaccionPrueba, id = sesion.id, aal = 'aal2') => comoUsuarioSQL(tx, id, { actor_tipo: 'persona', canal: 'api' }, aal);
const propuestasSql = (tx: TransaccionPrueba, importacion: unknown) => tx<{ id: string; linea: number }[]>`
  select id, linea from public.propuestas where importacion_id = ${String(importacion)} order by linea`;

beforeAll(async () => {
  await prepararMotor();
  sesion = await entrar(`duena-planilla-${randomUUID()}@example.com`, true);
  sesionTercero = await entrar(`tercero-planilla-${randomUUID()}@example.com`, true);
  dueno = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  tercero = await UsuarioAutenticado.desdeToken(sesionTercero.token, 'app');
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false });
  const negocio = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  [sujeto, libro] = [String(negocio.sujeto_id), String(negocio.libro_id)];
  await operar('fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-10-01' });
  for (const [nombre, moneda] of [['Banco Norte', 'ARS'], ['Banco Sur Dólares', 'USD'], ['Banco Gemelo', 'ARS'], ['Báncó  gemelo', 'ARS'], ['Banco Viejo', 'ARS']]) {
    await operar('crear_cuenta', { libro_id: libro, tipo_cuenta: 'bancos', nombre, moneda });
  }
  const mp = await operar('crear_cuenta', {
    libro_id: libro, tipo_cuenta: 'billetera_mp', nombre: 'Billetera Ejemplo', moneda: 'ARS', cobra_qr_point: true,
  }) as unknown as { cuenta_acreditar: { id: string } };
  cuentas.mp = mp.cuenta_acreditar.id;
  await operar('configurar_medio_pago', { libro_id: libro, nombre: 'Mercado Pago', tipo_destino: 'cuenta', cuenta_id: cuentas.mp, canal: 'salon' });
  // El plan base llama «Efectivo en poder (caja)» a la 1.1.01.01: «Caja» se reconoce por su medio de pago.
  const plan = await conPostgres((bd) => bd<{ id: string; codigo: string; nombre: string }[]>`
    select id, codigo, nombre from public.cuentas where libro_id = ${libro}`);
  const buscar = (dato: string) => plan.find((c) => c.codigo === dato || c.nombre === dato)!.id;
  Object.assign(cuentas, { caja: buscar('1.1.01.01'), banco: buscar('Banco Norte'), ventas: buscar('4.1.01'), gastos: buscar('5.3.02') });
  await operar('configurar_medio_pago', { libro_id: libro, nombre: 'Caja', tipo_destino: 'cuenta', cuenta_id: cuentas.caja, canal: 'salon' });
  await operar('desactivar_cuenta', { libro_id: libro, cuenta_id: buscar('Banco Viejo') });

  const correo = `contador-planilla-${randomUUID()}@example.com`;
  const { id: invitacion } = await conEstado(invitar(solicitud(sesion.token, `/sujetos/${sujeto}/invitaciones`, 'POST', { correo }), contexto(sujeto)), 201);
  sesionContador = await entrar(correo, false);
  await conEstado(aceptar(solicitud(sesionContador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);
  contador = await UsuarioAutenticado.desdeToken(sesionContador.token, 'app');
}, 90_000);
afterAll(liberarMotor);

test('importación parcial, vuelta a subir el archivo corregido e «Incluir igual»', async () => {
  // Una regla ya aprobada, para que la planilla la use.
  const { id: previa } = await subir(csv(['01/11/2026', 'Internet del local', '-100', 'Caja']));
  await operar('corregir_propuesta', {
    propuesta_id: (await guardadas(previa))[0].id, contrapartida_id: cuentas.gastos, ensenar_regla: 'internet',
  });

  const antes = await conteos();
  const estructura = await previsualizarImportacionPlanilla(dueno, pedido(EJEMPLO, { mapeo: undefined }));
  expect(estructura.detalle).toBeNull();
  expect(estructura.estructura).toMatchObject({ totalFilas: 9, columnas: [{ titulo: 'Día' }, {}, {}, { titulo: 'Medio' }, {}] });
  const vista = await ver(EJEMPLO);
  expect(lineas(vista.listas)).toEqual([2, 3, 5, 7, 9, 10]);
  expect(vista.repetidas).toEqual([]);
  expect(vista.con_problemas.map(({ linea, motivo }) => [linea, motivo])).toEqual([
    [4, 'La fecha «31/11/2026» no existe. Revisá el día en tu planilla.'],
    [6, 'Falta el importe. Completalo en tu planilla.'],
    [8, 'No existe una cuenta de dinero ni un medio de pago con cuenta asignada que se llame «Caja chica».'],
  ]);
  expect(vista.totales).toEqual({
    entran: { entradas: '12200000', salidas: '7675000', neto: '4525000' },
    quedan_afuera: { entradas: '0', salidas: '5650000', neto: '-5650000' },
  });
  expect(await conteos()).toEqual(antes);

  // G4: la misma clave devuelve lo mismo; con otros datos, conflicto.
  const clave = randomUUID();
  const primera = await conEstado(importarApi(solicitud(sesion.token, `/libros/${libro}/importaciones/planilla`, 'POST',
    { ...pedido(EJEMPLO), libro_id: undefined }, clave), contexto(libro)), 201);
  expect(primera).toEqual({ id: expect.any(String), importadas: 6, detalle: vista });
  expect(await subir(EJEMPLO, {}, clave)).toEqual(primera);
  await expect(subir(EJEMPLO, { incluir_lineas: [2] }, clave)).rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await conteos()).toEqual({ ...antes, importaciones: antes.importaciones + 1, propuestas: antes.propuestas + 6 });
  expect((await guardadas(primera.id)).map((p) => [p.linea, p.fecha, p.sentido, p.importe, p.origen, p.contrapartida_id, p.asiento_id])).toEqual([
    [2, '2026-11-03', 'salida', '4500000', cuentas.banco, null, null],
    [3, '2026-11-04', 'salida', '1285000', cuentas.caja, null, null],
    [5, '2026-11-05', 'entrada', '8500000', cuentas.mp, null, null],
    [7, '2026-11-07', 'entrada', '3200000', cuentas.mp, null, null],
    [9, '2026-11-10', 'entrada', '500000', cuentas.caja, null, null],
    [10, '2026-11-11', 'salida', '1890000', cuentas.banco, cuentas.gastos, null],
  ]);
  const [cabecera] = await conPostgres((bd) => bd`select i.filas, i.cuenta_origen_id, a.actor_tipo, a.canal, a.detalle->'importadas' as importadas,
      a.detalle->'con_problema' as con_problema, a.detalle ? 'filas' as con_archivo
    from public.importaciones i join public.auditoria a on a.detalle->>'importacion_id' = i.id::text where i.id = ${primera.id}`);
  expect(cabecera).toEqual({ filas: 6, cuenta_origen_id: null, actor_tipo: 'persona', canal: 'api', importadas: 6, con_problema: 3, con_archivo: false });

  // El mismo archivo otra vez: 0 filas y ninguna importación vacía.
  const vacia = await subir(EJEMPLO);
  expect(vacia).toMatchObject({ id: null, importadas: 0, detalle: { totales: { entran: { entradas: '0', salidas: '0', neto: '0' } } } });
  expect(await conteos()).toEqual({ ...antes, importaciones: antes.importaciones + 1, propuestas: antes.propuestas + 6 });

  // Corregido (y con otro formato de fecha, importe y espacios): entran solo las tres nuevas.
  const corregida = await subir(CORREGIDO);
  expect(corregida.importadas).toBe(3);
  expect(lineas(corregida.detalle.listas)).toEqual([4, 6, 8]);
  expect(corregida.detalle.repetidas.map(({ linea, motivo }) => [linea, motivo])).toEqual([2, 3, 5, 7, 9, 10].map((l) => [l, 'Ya importada']));

  const claveIgual = randomUUID();
  const igual = await subir(CORREGIDO, { incluir_lineas: [2] }, claveIgual);
  expect(igual.importadas).toBe(1);
  expect(await subir(CORREGIDO, { incluir_lineas: [2] }, claveIgual)).toEqual(igual);
  expect((await guardadas(igual.id)).map(({ linea }) => linea)).toEqual([2]);
  // Otra copia legítima más, con el mismo archivo y la misma selección, tampoco queda frenada.
  expect((await subir(CORREGIDO, { incluir_lineas: [2] })).importadas).toBe(1);
}, 30_000);

test('filas iguales en el mismo archivo: la segunda queda afuera salvo «Incluir igual»', async () => {
  const cafe: Fila = ['12/11/2026', 'Café molido', '-10', 'caja'];
  const archivo = csv(cafe, cafe, cafe);
  const vista = await ver(archivo);
  expect(lineas(vista.listas)).toEqual([2]);
  expect(vista.repetidas.map((r) => [r.linea, r.estado, r.motivo, r.entra])).toEqual([
    [3, 'repetida_en_archivo', 'Repetida en este archivo (igual a la fila 2)', false],
    [4, 'repetida_en_archivo', 'Repetida en este archivo (igual a la fila 2)', false],
  ]);
  expect((await subir(archivo, { incluir_lineas: [3] })).importadas).toBe(2);
  // Ya hay dos: las dos primeras son «Ya importada» y la tercera sigue siendo repetida del archivo.
  expect((await ver(archivo)).repetidas.map(({ estado }) => estado)).toEqual(['ya_importada', 'ya_importada', 'repetida_en_archivo']);
  // Sin títulos la primera fila es la 1 y también entra.
  const sinTitulos = await subir('13/11/2026;Té en hebras;-20;Caja', { primera_fila_son_datos: true });
  expect((await guardadas(sinTitulos.id)).map(({ linea }) => linea)).toEqual([1]);
});

test('una descartada o con asiento revertido no bloquea; una pendiente o confirmada, sí', async () => {
  const nombres = ['Pendiente', 'Confirmada', 'Descartada', 'Revertida'];
  const archivo = csv(...nombres.map((n): Fila => ['14/11/2026', `Estado ${n}`, '-30', 'Caja']));
  const filas = await guardadas((await subir(archivo)).id);
  const [, confirmada, descartada, revertida] = filas;
  for (const f of [confirmada, revertida]) await operar('corregir_propuesta', { propuesta_id: f.id, contrapartida_id: cuentas.gastos });
  await operar('confirmar_propuestas', { libro_id: libro, propuestas: [confirmada.id, revertida.id] });
  expect(await operar('descartar_propuesta_planilla', { libro_id: libro, propuesta_id: descartada.id })).toEqual({ id: descartada.id, descartada: true });
  for (const f of [descartada, confirmada]) {
    await expect(operar('descartar_propuesta_planilla', { libro_id: libro, propuesta_id: f.id })).rejects.toMatchObject({ codigo: 'conflicto' });
  }
  const { asiento_id } = (await guardadas((await conPostgres((bd) => bd`select importacion_id as i from public.propuestas where id = ${revertida.id}`))[0].i))[3];
  await operar('revertir_asiento', { asiento_id, fecha: '2026-11-15', motivo: 'Prueba de reversa' });

  const vista = await ver(archivo);
  expect(lineas(vista.repetidas)).toEqual([2, 3]);
  expect(lineas(vista.listas)).toEqual([4, 5]);
  expect((await subir(archivo)).importadas).toBe(2);
  expect(await conPostgres((bd) => bd`select count(*)::int as n from public.auditoria where sujeto_id = ${sujeto}
    and accion = 'descartar_propuesta_planilla' and detalle->>'propuesta_id' = ${descartada.id}`)).toEqual([{ n: 1 }]);
});

test('la cuenta de cada fila: por nombre, código o medio de pago, y un motivo distinto para cada rechazo', async () => {
  const [{ codigo }] = await conPostgres((bd) => bd`select codigo from public.cuentas where id = ${cuentas.banco}`);
  const casos: [string, string | RegExp][] = [
    ['  bánco   NORTE ', 'banco'], [String(codigo), 'banco'], ['MERCADO PAGO', 'mp'],
    ['1.1.01', /agrupa varias cuentas/], ['Banco Viejo', /está desactivada/], ['Banco Sur Dólares', /está en USD/],
    ['5.3.02', /no es una cuenta de dinero/], ['Caja chica', /No existe una cuenta/], ['Banco Gemelo', /Hay más de una cuenta/],
  ];
  const vista = await ver(csv(...casos.map(([texto], i): Fila => ['16/11/2026', `Cuenta ${i}`, '-1', texto])));
  const porLinea = new Map([...vista.listas, ...vista.con_problemas].map((f) => [f.linea, f]));
  casos.forEach(([, esperado], i) => {
    const fila = porLinea.get(i + 2)!;
    if (typeof esperado === 'string') expect(fila).toMatchObject({ estado: 'lista', cuenta_id: cuentas[esperado] });
    else expect(fila).toMatchObject({ estado: 'con_problema', cuenta_id: null, motivo: expect.stringMatching(esperado) });
  });
});

test('G2: mes cerrado y fecha anterior al inicio, en la vista previa y otra vez al importar', async () => {
  const archivo = csv(['30/09/2026', 'Antes del inicio', '-1', 'Caja'], ['20/10/2026', 'Gasto de octubre', '-2', 'Caja'],
    ['17/11/2026', 'Gasto de noviembre', '-3', 'Caja']);
  const vista = await ver(archivo);
  expect(lineas(vista.listas)).toEqual([3, 4]);
  expect(vista.con_problemas[0].motivo)
    .toBe('La fecha es anterior al inicio del libro (01/10/2026): queda cubierta por los saldos de apertura.');

  // El mes se cierra entre la vista previa y la importación.
  await conPostgres((bd) => bd.begin((tx) => cerrarMes(tx, '2026-10-01')));
  try {
    const importada = await subir(archivo);
    expect(importada.importadas).toBe(1);
    expect(importada.detalle.con_problemas.map(({ linea, motivo }) => [linea, motivo])).toContainEqual([3, MES_CERRADO]);
    expect(lineas((await ver(archivo)).con_problemas)).toEqual([2, 3]);
    await enTransaccionDePrueba(async (tx) => {
      const comprobar = async () => {
        await comoPersona(tx);
        return (await enSql(tx, 'importar_planilla', datosSql(filaSql(2, '2026-10-21', 'Mes cerrado', 'salida', '100')))).importadas;
      };
      expect(await comprobar()).toBe(0);
      // Control negativo 1: sin mirar los meses cerrados, la fila entra.
      await tx`reset role`;
      await cambiarFuncion(tx, ANALIZAR, 'pe.aprobado_por IS NOT NULL'.toLowerCase(), 'false');
      expect(await comprobar()).toBe(1);
    });
  } finally {
    await conPostgres((bd) => bd.begin(async (tx) => {
      await tx`alter table public.periodos disable trigger user`;
      await tx`delete from public.periodos where libro_id = ${libro}`;
      await tx`alter table public.periodos enable trigger user`;
    }));
  }
});

test('pases entre cuentas propias: contra otra cuenta cuadra, contra sí misma se rechaza', async () => {
  const [fila] = await guardadas((await subir(csv(['18/11/2026', 'Pase del banco', '700', 'Caja']))).id);
  await expect(operar('corregir_propuesta', { propuesta_id: fila.id, contrapartida_id: cuentas.caja }))
    .rejects.toMatchObject({ codigo: 'entrada', message: MISMA_CUENTA });
  await operar('corregir_propuesta', { propuesta_id: fila.id, contrapartida_id: cuentas.banco });
  await operar('confirmar_propuestas', { libro_id: libro, propuestas: [fila.id] });
  expect(await conPostgres((bd) => bd`select r.cuenta_id, r.debe::text, r.haber::text from public.renglones r
    join public.propuestas p on p.asiento_id = r.asiento_id where p.id = ${fila.id} order by r.debe desc`)).toEqual([
    { cuenta_id: cuentas.caja, debe: '70000', haber: '0' }, { cuenta_id: cuentas.banco, debe: '0', haber: '70000' },
  ]);

  await enTransaccionDePrueba(async (tx) => {
    await comoPersona(tx);
    const { id } = await enSql(tx, 'importar_planilla', datosSql(filaSql(2, '2026-11-18', 'Contra sí misma', 'entrada', '100')));
    const [{ id: propuesta }] = await propuestasSql(tx, id);
    const corregir = () => tx.savepoint((sp) => enSql(sp, 'corregir_propuesta', { propuesta_id: propuesta, contrapartida_id: cuentas.caja }));
    const confirmar = () => tx.savepoint((sp) => enSql(sp, 'confirmar_propuestas', { libro_id: libro, propuestas: [propuesta] }));
    await expect(corregir()).rejects.toMatchObject({ code: 'FZ400', message: MISMA_CUENTA });
    // Control negativo 2: sin la guarda de la corrección pasa, y la de la confirmación la frena igual.
    await tx`reset role`;
    await cambiarFuncion(tx, 'finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)',
      'if p_cuenta = v_propuesta.cuenta_origen_id then', 'if false then');
    await comoPersona(tx);
    await corregir();
    await expect(confirmar()).rejects.toMatchObject({ code: 'FZ400', message: `Línea 2: ${MISMA_CUENTA}` });
    await tx`reset role`;
    await cambiarFuncion(tx, 'finperz_privado.confirmar_propuestas(uuid,jsonb)',
      'if v_propuesta.contrapartida_id = v_propuesta.cuenta_origen_id then', 'if false then');
    await comoPersona(tx);
    await confirmar();
  });
});

test('el lote confirma solo las filas con cuenta contable y es idempotente', async () => {
  const { id: importacion } = await subir(csv(...[1, 2, 3, 4, 5, 6].map((n): Fila => ['19/11/2026', `Lote ${n}`, n % 2 ? `${n}00` : `-${n}00`, 'Banco Norte'])));
  const filas = await guardadas(importacion);
  for (const [i, f] of filas.slice(0, 4).entries()) {
    await operar('corregir_propuesta', { propuesta_id: f.id, contrapartida_id: i % 2 ? cuentas.gastos : cuentas.ventas });
  }
  const antes = await conteos();
  const clave = randomUUID();
  const lote = { libro_id: libro, importacion_id: importacion };
  const respuesta = await operar('confirmar_lote_planilla', lote, clave);
  expect(respuesta).toMatchObject({ confirmadas: 4, sin_cuenta: 2 });
  expect(respuesta.asientos).toHaveLength(4);
  expect(await operar('confirmar_lote_planilla', lote, clave)).toEqual(respuesta);
  await expect(operar('confirmar_lote_planilla', { ...lote, propuestas: [filas[4].id] }, clave)).rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await conteos()).toEqual({ ...antes, asientos: antes.asientos + 4 });
  expect((await guardadas(importacion)).map((f) => f.asiento_id !== null)).toEqual([true, true, true, true, false, false]);
  expect(await conPostgres((bd) => bd`select count(*)::int as n from (select r.asiento_id from public.renglones r
    join public.propuestas p on p.asiento_id = r.asiento_id where p.importacion_id = ${importacion}
    group by r.asiento_id having sum(r.debe) = sum(r.haber) and sum(r.debe) > 0) x`)).toEqual([{ n: 4 }]);

  expect(await operar('confirmar_lote_planilla', lote)).toEqual({ confirmadas: 0, asientos: [], sin_cuenta: 2 });
  await expect(operar('confirmar_lote_planilla', { libro_id: libro, propuestas: [filas[0].id] })).rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(operar('confirmar_lote_planilla', { libro_id: libro })).rejects.toMatchObject({ codigo: 'entrada' });
  await operar('corregir_propuesta', { propuesta_id: filas[4].id, contrapartida_id: cuentas.ventas });
  expect(await operar('confirmar_lote_planilla', { libro_id: libro, propuestas: [filas[4].id] })).toMatchObject({ confirmadas: 1, sin_cuenta: 0 });

  // Control negativo 4: si el lote incluyera las filas sin cuenta, una sola frenaría a todas.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, LOTE, ' filter (where p.contrapartida_id is not null)', '');
    await comoPersona(tx);
    await expect(enSql(tx, 'confirmar_lote_planilla', lote)).rejects.toMatchObject({ code: 'FZ400' });
  });
});

test('un lote de más de 500 filas se confirma entero en una sola transacción', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await comoPersona(tx);
    const { id } = await enSql(tx, 'importar_planilla', datosSql(...Array.from({ length: 501 }, (_, i) =>
      filaSql(i + 2, '2026-11-20', `internet fila ${i}`, 'salida', '100'))));
    expect(await enSql(tx, 'confirmar_lote_planilla', { libro_id: libro, importacion_id: id })).toMatchObject({ confirmadas: 501, sin_cuenta: 0 });
  });
}, 30_000);

test('G3: un error a mitad de la importación no deja ninguna fila', async () => {
  const antes = await conteos();
  await conPostgres((bd) => bd.unsafe(`
    create function public.cortar_planilla_prueba() returns trigger language plpgsql as $$
    begin if new.concepto = 'Corte forzado' then raise exception 'corte de prueba'; end if; return new; end $$;
    create trigger cortar_planilla_prueba before insert on public.propuestas for each row execute function public.cortar_planilla_prueba()`));
  try {
    await expect(subir(csv(['21/11/2026', 'Entra primero', '-1', 'Caja'], ['21/11/2026', 'Corte forzado', '-2', 'Caja']))).rejects.toThrow('corte de prueba');
  } finally {
    await conPostgres((bd) => bd.unsafe('drop trigger cortar_planilla_prueba on public.propuestas; drop function public.cortar_planilla_prueba()'));
  }
  expect(await conteos()).toEqual(antes);
});

test('dos subidas simultáneas del mismo archivo no duplican', async () => {
  const archivo = csv(['22/11/2026', 'Subida doble', '-5', 'Caja']);
  const respuestas = await Promise.all([subir(archivo), subir(archivo)]);
  expect(respuestas.map(({ importadas }) => importadas).sort()).toEqual([0, 1]);
});

test('control negativo 3: sin mirar lo ya importado, volver a subir duplica', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const fila = filaSql(2, '2026-11-23', 'Huella de fila', 'salida', '100');
    const importar = async () => {
      await comoPersona(tx);
      return (await enSql(tx, 'importar_planilla', datosSql(fila))).importadas;
    };
    expect(await importar()).toBe(1);
    expect(await importar()).toBe(0);
    await tx`reset role`;
    await cambiarFuncion(tx, ANALIZAR, 'when n.k <= n.vigentes then', 'when false then');
    expect(await importar()).toBe(1);
  });
});

test('G5, G7 y G8: quién puede previsualizar, importar, confirmar y descartar', async () => {
  const archivo = csv(['24/11/2026', 'Permisos', '-7', 'Caja']);
  const { id: importacion } = await subir(archivo);
  const [fila] = await guardadas(importacion);
  const nuevo = csv(['24/11/2026', 'Intento', '-8', 'Caja']);
  const intentos = (persona: UsuarioAutenticado) => [
    () => subir(nuevo, {}, randomUUID(), persona),
    () => operar('confirmar_lote_planilla', { libro_id: libro, importacion_id: importacion }, randomUUID(), persona),
    () => operar('descartar_propuesta_planilla', { libro_id: libro, propuesta_id: fila.id }, randomUUID(), persona),
  ];
  const permisos = (lista: string[]) => operar('cambiar_permisos_contador', { sujeto_id: sujeto, usuario_id: sesionContador.id, permisos: lista });
  const antes = await conteos();

  // Con solo «ver» mira la vista previa de su libro; no escribe.
  await permisos(['ver']);
  expect(lineas((await ver(nuevo, {}, contador)).listas)).toEqual([2]);
  for (const intentar of intentos(contador)) await expect(intentar()).rejects.toMatchObject({ codigo: 'prohibido' });
  // El tercero ni se entera de que el libro existe, tampoco para ver solo la estructura.
  await expect(ver(nuevo, {}, tercero)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(ver(nuevo, { mapeo: undefined }, tercero)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  for (const intentar of intentos(tercero)) await expect(intentar()).rejects.toMatchObject({ codigo: 'no_encontrado' });
  // Por la API: sin segundo factor, nada; el tercero, 404.
  const cuerpo = { ...pedido(nuevo), libro_id: undefined };
  for (const ruta of [previsualizarApi, importarApi]) {
    const llamar = (token: string) => ruta(solicitud(token, `/libros/${libro}/importaciones/planilla`, 'POST', cuerpo), contexto(libro));
    expect([401, 403]).toContain((await llamar(sesion.aal1)).status);
    await conEstado(llamar(sesionTercero.token), 404);
  }

  // La IA por MCP recibe el rechazo en los tres comandos.
  const servidor = await servidorMcp();
  try {
    const { token } = await crearCredencialAsistente(dueno, randomUUID(), {
      sujeto_id: sujeto, nombre: 'Asistente', segundo_factor: sesion.segundoFactor(),
    }) as { token: string };
    for (const [nombre, datos] of [
      ['importar_planilla', pedido(nuevo)], ['confirmar_lote_planilla', { libro_id: libro, importacion_id: importacion }],
      ['descartar_propuesta_planilla', { libro_id: libro, propuesta_id: fila.id }],
    ] as const) expect(await herramienta(servidor.url, token, nombre, datos), nombre).toMatchObject({ estado: 403 });
  } finally {
    await servidor.cerrar();
  }
  expect(await conteos()).toEqual(antes);

  await enTransaccionDePrueba(async (tx) => {
    const datos = datosSql(filaSql(2, '2026-11-25', 'Solo ver', 'salida', '100'));
    const importar = () => tx.savepoint((sp) => enSql(sp, 'importar_planilla', datos));
    await comoPersona(tx, sesion.id, 'aal1');
    await expect(importar()).rejects.toMatchObject({ code: expect.stringMatching(/^(42501|P0002)$/) });
    await comoPersona(tx, sesionContador.id);
    await expect(importar()).rejects.toMatchObject({ code: '42501' });
    // Control negativo 6: sin el permiso, el contador que solo mira logra importar.
    await tx`reset role`;
    await cambiarFuncion(tx, IMPORTAR, 'perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);', '');
    await comoPersona(tx, sesionContador.id);
    expect(await importar()).toMatchObject({ importadas: 1 });
  });

  // Control negativo 5: sin RLS en propuestas, un tercero ve las filas ajenas.
  await enTransaccionDePrueba(async (tx) => {
    const vistas = async () => {
      await comoPersona(tx, sesionTercero.id);
      return (await propuestasSql(tx, importacion)).length;
    };
    expect(await vistas()).toBe(0);
    await tx`reset role`;
    await tx`alter table public.propuestas disable row level security`;
    expect(await vistas()).toBe(1);
  });

  await permisos(['ver', 'confirmar_propuestas']);
  expect((await subir(nuevo, {}, randomUUID(), contador)).importadas).toBe(1);
  await operar('descartar_propuesta_planilla', { libro_id: libro, propuesta_id: fila.id }, randomUUID(), contador);
  // Quien deja de ser miembro pierde todo acceso.
  await permisos([]);
  await expect(ver(nuevo, {}, contador)).rejects.toMatchObject({ codigo: 'no_encontrado' });
}, 30_000);

test('guardar y confirmar el lote revierte todo si una contrapartida confirmada no es la esperada', async () => {
  const { id: importacion } = await subir(csv(
    ['26/11/2026', 'Lote atómico 1', '-100', 'Banco Norte'],
    ['26/11/2026', 'Lote atómico 2', '-200', 'Banco Norte'],
  ));
  const [filaA, filaB] = await guardadas(importacion);
  await operar('corregir_propuesta', { propuesta_id: filaA.id, contrapartida_id: cuentas.gastos });
  const pendientes = await consultarBandeja(dueno, libro, 'pendiente');
  const huella = pendientes.lotes_planilla?.find((lote) => lote.importacion_id === importacion)?.huella;
  expect(huella).toMatch(/^[0-9a-f]{32}$/);
  const antes = await conteos();
  const pedido = {
    libro_id: libro, importacion_id: importacion, huella: huella!,
    asignaciones: [{ id: filaB.id, cuenta: cuentas.ventas }],
    propuestas: [filaA.id, filaB.id].sort(),
  };
  await conPostgres((bd) => bd.unsafe(`
    create function public.cambiar_contrapartida_prueba() returns trigger language plpgsql as $$
    begin
      if new.asiento_id is not null and old.asiento_id is null and new.id = '${filaA.id}'::uuid then
        new.contrapartida_id := '${cuentas.ventas}'::uuid;
      end if;
      return new;
    end $$;
    create trigger cambiar_contrapartida_prueba before update on public.propuestas
      for each row execute function public.cambiar_contrapartida_prueba()`));
  try {
    await expect(guardarYConfirmarLotePlanilla(dueno, randomUUID(), pedido)).rejects.toMatchObject({ codigo: 'conflicto' });
    const trasFallo = await guardadas(importacion);
    expect(trasFallo.find((fila) => fila.id === filaA.id))
      .toMatchObject({ contrapartida_id: cuentas.gastos, asiento_id: null });
    expect(trasFallo.find((fila) => fila.id === filaB.id))
      .toMatchObject({ contrapartida_id: null, asiento_id: null });
    expect(await conteos()).toEqual(antes);
  } finally {
    await conPostgres((bd) => bd.unsafe(
      'drop trigger cambiar_contrapartida_prueba on public.propuestas; drop function public.cambiar_contrapartida_prueba()'));
  }
  expect(await guardarYConfirmarLotePlanilla(dueno, randomUUID(), pedido)).toEqual({ confirmadas: 2 });
  const trasExito = await guardadas(importacion);
  expect(trasExito.map((fila) => ({
    id: fila.id, contrapartida_id: fila.contrapartida_id, confirmada: fila.asiento_id !== null,
  }))).toEqual([
    { id: filaA.id, contrapartida_id: cuentas.gastos, confirmada: true },
    { id: filaB.id, contrapartida_id: cuentas.ventas, confirmada: true },
  ]);
});

test('la migración #236 conserva guardar_menu_empresa', async () => {
  expect(await operar('guardar_menu_empresa', { libro_id: libro, items_ocultos: ['ia'] }))
    .toEqual({ libro_id: libro, items_ocultos: ['ia'] });
});

test('reintento post-COMMIT del lote devuelve lo hecho; misma clave con otros datos, conflicto', async () => {
  const { id: importacion } = await subir(csv(
    ['27/11/2026', 'Lote reintento 1', '-100', 'Banco Norte'],
    ['27/11/2026', 'Lote reintento 2', '-200', 'Banco Norte'],
  ));
  const [filaA, filaB] = await guardadas(importacion);
  const huella = (await consultarBandeja(dueno, libro, 'pendiente')).lotes_planilla
    ?.find((lote) => lote.importacion_id === importacion)?.huella;
  expect(huella).toMatch(/^[0-9a-f]{32}$/);
  const pedido = {
    libro_id: libro, importacion_id: importacion, huella: huella!,
    asignaciones: [
      { id: filaB.id, cuenta: cuentas.ventas },
      { id: filaA.id, cuenta: cuentas.gastos },
    ],
    propuestas: [filaB.id, filaA.id],
  };
  const auditoria = async () => (await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.auditoria
    where sujeto_id = ${sujeto} and accion in ('confirmar_lote_planilla', 'corregir_propuesta')`))[0].n;
  const antes = await conteos();
  const clave = randomUUID();
  const primera = await guardarYConfirmarLotePlanilla(dueno, clave, pedido);
  expect(primera).toEqual({ confirmadas: 2 });
  const despues = await conteos();
  expect(despues).toEqual({ ...antes, asientos: antes.asientos + 2 });
  const auditoriaTras = await auditoria();

  // Mismo pedido canónico, otra vez tras el COMMIT: devuelve lo hecho sin escribir de nuevo.
  expect(await guardarYConfirmarLotePlanilla(dueno, clave, {
    ...pedido,
    asignaciones: [...pedido.asignaciones].reverse(),
    propuestas: [...pedido.propuestas].reverse(),
  })).toEqual(primera);
  expect(await conteos()).toEqual(despues);
  expect(await auditoria()).toBe(auditoriaTras);
  const ordenados = [filaA.id, filaB.id].sort();
  const [idem] = await conPostgres((bd) => bd<{ datos: { asignaciones: { id: string }[]; propuestas: string[] } }[]>`
    select datos from finperz_privado.claves_idempotencia where usuario_id = ${sesion.id} and clave = ${clave}`);
  expect(idem.datos.asignaciones.map((a) => a.id)).toEqual(ordenados);
  expect(idem.datos.propuestas).toEqual(ordenados);

  // Misma clave con huella, cuenta o propuestas distintas: conflicto y nada nuevo.
  await expect(guardarYConfirmarLotePlanilla(dueno, clave, { ...pedido, huella: '0'.repeat(32) }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(guardarYConfirmarLotePlanilla(dueno, clave, {
    ...pedido,
    asignaciones: [{ id: filaA.id, cuenta: cuentas.ventas }, { id: filaB.id, cuenta: cuentas.gastos }],
  })).rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(guardarYConfirmarLotePlanilla(dueno, clave, { ...pedido, propuestas: [filaA.id] }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await conteos()).toEqual(despues);
});

test('dos confirmaciones simultáneas, con y sin cambio de cuenta, no terminan en 40P01', async () => {
  const { id: importacion } = await subir(csv(['27/11/2026', 'Lote concurrente', '-300', 'Banco Norte']));
  const [fila] = await guardadas(importacion);
  await operar('corregir_propuesta', { propuesta_id: fila.id, contrapartida_id: cuentas.gastos });
  const huella = (await consultarBandeja(dueno, libro, 'pendiente')).lotes_planilla
    ?.find((lote) => lote.importacion_id === importacion)?.huella;
  expect(huella).toMatch(/^[0-9a-f]{32}$/);
  const conCambio = {
    libro_id: libro, importacion_id: importacion, huella: huella!,
    asignaciones: [{ id: fila.id, cuenta: cuentas.ventas }], propuestas: [fila.id],
  };
  const sinCambio = {
    libro_id: libro, importacion_id: importacion, huella: huella!, asignaciones: [], propuestas: [fila.id],
  };
  const antes = await conteos();
  // La barrera frena a la primera confirmación dentro del UPDATE de propuestas.
  // Se espera a que la primera figure esperando el advisory y a que la segunda
  // figure bloqueada por la primera; recién ahí se suelta la barrera. Con el orden
  // viejo (propuestas -> libros) esa segunda tiene libros y se produce 40P01.
  await conPostgres((bd) => bd.unsafe(`
    create function public.barrera_lote_236() returns trigger language plpgsql as $$
    begin
      if old.contrapartida_id is distinct from new.contrapartida_id and new.asiento_id is null then
        perform pg_advisory_xact_lock(236236::bigint);
      end if;
      return new;
    end $$;
    create trigger barrera_lote_236 after update on public.propuestas
      for each row execute function public.barrera_lote_236();`));
  try {
    const resultados = await conPostgres(async (control) => {
      await control`select pg_advisory_lock(236236::bigint)`;
      type Estado = 'pendiente' | 'cumplida' | 'rechazada';
      let estadoPrimera: Estado = 'pendiente';
      let estadoSegunda: Estado = 'pendiente';
      const lanzadas: Promise<{ confirmadas: number }>[] = [];
      const esperarFrenada = async (
        estado: () => Estado, mensaje: string, consulta: () => Promise<{ pid: number }[]>,
      ) => {
        for (let intento = 0; intento < 300; intento += 1) {
          if (estado() !== 'pendiente') throw new Error(`${mensaje} La confirmación terminó ${estado()}.`);
          const [fila] = await consulta();
          if (fila) return fila.pid;
          await new Promise((r) => setTimeout(r, 20));
        }
        throw new Error(mensaje);
      };
      let errorEspera: unknown;
      try {
        const primera = guardarYConfirmarLotePlanilla(dueno, randomUUID(), conCambio);
        lanzadas.push(primera);
        void primera.then(() => { estadoPrimera = 'cumplida'; }, () => { estadoPrimera = 'rechazada'; });
        const pidPrimera = await esperarFrenada(
          () => estadoPrimera,
          'La primera confirmación no se frenó en la barrera advisory (Lock/advisory).',
          async () => (await control<{ pid: number }[]>`
            select a.pid
            from pg_stat_activity a
            join pg_locks l on l.pid = a.pid
            where a.datname = current_database()
              and a.usename = 'finperz_motor'
              and a.query ilike '%ejecutar_comando%'
              and a.state = 'active'
              and a.wait_event_type = 'Lock'
              and a.wait_event = 'advisory'
              and l.locktype = 'advisory'
              and not l.granted
              and l.classid = 0
              and l.objid = '236236'::oid
              and l.objsubid = 1`),
        );
        const segunda = guardarYConfirmarLotePlanilla(dueno, randomUUID(), sinCambio);
        lanzadas.push(segunda);
        void segunda.then(() => { estadoSegunda = 'cumplida'; }, () => { estadoSegunda = 'rechazada'; });
        await esperarFrenada(
          () => estadoSegunda,
          'La segunda confirmación no quedó frenada por un bloqueo de la primera (Lock distinto de advisory).',
          async () => (await control<{ pid: number }[]>`
            select a.pid
            from pg_stat_activity a
            where a.datname = current_database()
              and a.usename = 'finperz_motor'
              and a.query ilike '%ejecutar_comando%'
              and a.state = 'active'
              and a.pid <> ${pidPrimera}
              and a.wait_event_type = 'Lock'
              and a.wait_event <> 'advisory'
              and ${pidPrimera}::int = any(pg_blocking_pids(a.pid))`),
        );
      } catch (error) {
        errorEspera = error;
      } finally {
        await control`select pg_advisory_unlock(236236::bigint)`;
      }
      const resultados = await Promise.allSettled(lanzadas);
      if (errorEspera) throw errorEspera;
      return resultados;
    });
    expect(resultados.filter((resultado) => resultado.status === 'fulfilled')).toHaveLength(1);
    const rechazo = resultados.find((resultado) => resultado.status === 'rejected');
    expect(rechazo?.status).toBe('rejected');
    if (rechazo?.status === 'rejected') {
      expect(rechazo.reason).toMatchObject({ codigo: 'conflicto' });
      expect(String(rechazo.reason)).not.toContain('40P01');
    }
    expect(await conPostgres((bd) => bd<{ contrapartida_id: string | null; asiento_id: string | null }[]>`
      select contrapartida_id, asiento_id from public.propuestas where id = ${fila.id}`)).toEqual([
      { contrapartida_id: cuentas.ventas, asiento_id: expect.any(String) },
    ]);
    expect(await conteos()).toEqual({ ...antes, asientos: antes.asientos + 1 });
  } finally {
    await conPostgres((bd) => bd.unsafe(
      'drop trigger barrera_lote_236 on public.propuestas; drop function public.barrera_lote_236()'));
  }
}, 20_000);

test('G5 y G8: guardar_y_confirmar_lote_planilla rechaza solo ver, tercero, aal1 e IA por MCP', async () => {
  const { id: importacion } = await subir(csv(['28/11/2026', 'Lote permisos atómico', '-400', 'Banco Norte']));
  const [fila] = await guardadas(importacion);
  const huella = (await consultarBandeja(dueno, libro, 'pendiente')).lotes_planilla
    ?.find((lote) => lote.importacion_id === importacion)?.huella;
  expect(huella).toMatch(/^[0-9a-f]{32}$/);
  const pedido = {
    libro_id: libro, importacion_id: importacion, huella: huella!, asignaciones: [], propuestas: [fila.id],
  };
  const antes = await conteos();
  await operar('cambiar_permisos_contador', { sujeto_id: sujeto, usuario_id: sesionContador.id, permisos: ['ver'] });
  await expect(guardarYConfirmarLotePlanilla(contador, randomUUID(), pedido))
    .rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(guardarYConfirmarLotePlanilla(tercero, randomUUID(), pedido))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  await enTransaccionDePrueba(async (tx) => {
    await comoPersona(tx, sesion.id, 'aal1');
    await expect(enSql(tx, 'guardar_y_confirmar_lote_planilla', pedido))
      .rejects.toMatchObject({ code: expect.stringMatching(/^(42501|P0002)$/) });
  });
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'ia', canal: 'mcp' });
    await expect(enSql(tx, 'guardar_y_confirmar_lote_planilla', pedido))
      .rejects.toMatchObject({ code: '42501' });
  });
  expect(await conteos()).toEqual(antes);
});

// #354 · El reporte de cobros de Mercado Pago propone comisiones y devoluciones, sin crear ventas ni asentar nada solo.
// Todos los datos son inventados (Café Ejemplo, billetera Sur Ejemplo, noviembre de 2026). Los números de fila son los de los criterios contables de #326.
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as revertir } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarMovimientos } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/movimientos/route';
import { GET as listarVentas, POST as importarVentas } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/ventas/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { GET as listarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { POST as confirmarResumenFudo } from '../../apps/web/app/api/v1/libros/[id]/ventas-fudo/resumen/route';
import { PUT as fijarArranque } from '../../apps/web/app/api/v1/libros/[id]/fecha-arranque/route';
import { PUT as guardarMapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { PUT as guardarEstructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Billetera = { id: string; disponible: string; acreditar: string };
type Libro = { libro: string; sujeto: string; a: Billetera; b: Billetera; delivery: string };
/** [fecha, tipo, operación, pesos] */
type Renglon = [string, string, string, number];
/** En pesos; los cargos vienen negativos, como en el reporte. El neto sale de la suma salvo que se indique; devuelto null es la celda vacía. */
type Cobro = {
  op: string; bruto: number; mp?: number; mk?: number; envio?: number; cupon?: number; fin?: number; neto?: number; devuelto?: number | null;
  estado?: string; tipo?: string; meli?: boolean; fecha?: string; hora?: string;
};
type Venta = [fecha: string, venta: string, pesos: number, medio: 'QR' | 'Delivery', tipo?: 'venta' | 'anulacion'];

const LIQ = 'Liquidación de dinero';
const DEV = 'Devolución de dinero';
const PROPONER = 'finperz_privado.proponer_cobros_mp(uuid)';
const IMPORTAR = 'finperz_privado.importar_ventas_mp(uuid,jsonb)';
const DEVUELTO = 'coalesce(v_nueva.devuelto_centavos, case when v_nueva.estado = v_actual.estado then v_actual.devuelto_centavos end)';
const FUDO = 'Fudo no la anuló: resta de tus ventas.';
const SIN_SALIDA = 'Lleva la fecha del cobro: todavía no figura la salida.';
let dueno: Sesion;

/** Como si el reporte no trajera la columna: la clave no viaja. */
const sinMarketplaceEn = <T extends object>(fila: T) => Object.fromEntries(Object.entries(fila).filter(([clave]) => clave !== 'marketplace'));
const pesos = (n: number) => n.toFixed(2).replace('.', ',');
const sha = (texto: string) => createHash('sha256').update(texto).digest('hex');
const fechaMov = (f: string) => f.split('-').reverse().join('-');

function csvMovimientos(filas: Renglon[], inicial: number) {
  let saldo = inicial;
  const total = filas.reduce((t, [, , , i]) => t + i, 0);
  const creditos = filas.reduce((t, [, , , i]) => t + Math.max(i, 0), 0);
  return ['INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE', [inicial, creditos, total - creditos, inicial + total].map(pesos).join(';'), '',
    'RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE',
    ...filas.map(([f, tipo, op, i]) => [fechaMov(f), tipo, op, pesos(i), pesos(saldo += i)].join(';'))].join('\n');
}

const COLUMNAS = ['date_created', 'date_approved', 'operation_id', 'status', 'operation_type', 'transaction_amount', 'mercadopago_fee',
  'marketplace_fee', 'shipping_cost', 'coupon_fee', 'financing_fee', 'net_received_amount', 'amount_refunded', 'marketplace'];
function csvCobros(cobros: Cobro[], sin: string[] = []) {
  const filas = cobros.map((c) => {
    const creada = `${c.fecha ?? '2026-11-02'}T${c.hora ?? '10:00:00'}-03:00`;
    const estado = c.estado ?? 'approved';
    const cargos = [c.mp, c.mk, c.envio, c.cupon, c.fin].reduce<number>((t, x) => t + (x ?? 0), 0);
    return [creada, ['approved', 'refunded', 'charged_back'].includes(estado) ? creada : '', c.op, estado, c.tipo ?? 'regular_payment', pesos(c.bruto),
      ...[c.mp, c.mk, c.envio, c.cupon, c.fin].map((x) => x === undefined ? '' : pesos(x)), pesos(c.neto ?? c.bruto + cargos), c.devuelto === null ? '' : pesos(c.devuelto ?? 0), c.meli ? 'MELI' : ''];
  });
  const quedan = COLUMNAS.map((_, i) => i).filter((i) => !sin.includes(COLUMNAS[i]));
  return [COLUMNAS.map((c) => `Columna (${c})`), ...filas].map((f) => quedan.map((i) => f[i]).join(';')).join('\n');
}

async function crearLibro(): Promise<Libro> {
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: `Café Ejemplo 354 ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'A de prueba', desde: '2026-10-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
  const libro = libros.find((l: { nombre: string }) => l.nombre === 'Negocio').id as string;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  return conCuentas(libro, sujeto);
}
async function conCuentas(libro: string, sujeto: string, dueno_ = dueno): Promise<Libro> {
  const billetera = async (nombre: string): Promise<Billetera> => {
    const par = await conEstado(altaPorTipo(solicitud(dueno_.token, `/libros/${libro}/cuentas/alta`, 'POST', {
      tipo_cuenta: 'billetera_mp', nombre, moneda: 'ARS', cobra_qr_point: true }), contexto(libro)), 201);
    return { id: par.billetera_mp.id, disponible: par.cuenta_disponible.id, acreditar: par.cuenta_acreditar.id };
  };
  const [a, b] = [await billetera('Sur Ejemplo'), await billetera('Norte Ejemplo')];
  const delivery = await conPostgres(async (bd) => {
    await bd`select finperz_privado.asegurar_cuenta_cobro(${libro}::uuid, 'mercado_pago_delivery')`;
    return (await bd<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro} and rol = 'mp_delivery_a_acreditar'`)[0].id;
  });
  for (const [nombre, cuenta, canal] of [['QR', a.acreditar, 'salon'], ['Delivery', delivery, 'delivery']]) {
    await conEstado(configurarMedio(solicitud(dueno_.token, `/libros/${libro}/medios-pago`, 'PUT', {
      nombre, tipo_destino: 'cuenta', cuenta_id: cuenta, canal }), contexto(libro)), 200);
  }
  return { libro, sujeto, a, b, delivery };
}

const pedirCobros = (n: Libro, contenido: string, sesion = dueno, b = n.a) => importarVentas(
  solicitud(sesion.token, `/libros/${n.libro}/importaciones/mercado-pago/ventas`, 'POST', { billetera_id: b.id, nombre_archivo: 'cobros-354.csv', contenido }), contexto(n.libro));
const subirCobros = (n: Libro, cobros: Cobro[], b = n.a) => conEstado(pedirCobros(n, csvCobros(cobros), dueno, b), 201);
const subirMovimientos = (n: Libro, filas: Renglon[], inicial = 0) => conEstado(importarMovimientos(
  solicitud(dueno.token, `/libros/${n.libro}/importaciones/mercado-pago/movimientos`, 'POST', {
    billetera_id: n.a.id, nombre_archivo: 'movimientos-354.csv', contenido: csvMovimientos(filas, inicial) }), contexto(n.libro)), 201);

async function enSql(tx: TransaccionPrueba, n: Libro, operacion: string, datos: object) {
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify({ libro_id: n.libro, ...datos })}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}
const subirFudo = (n: Libro, ventas: Venta[]) => conPostgres((bd) => bd.begin((tx) => enSql(tx, n, 'importar_fudo', {
  formato: 'fudo_ventas', nombre_archivo: 'ventas-354.xlsx', huella: sha(randomUUID()),
  filas: ventas.map(([fecha, venta, importe, medio, tipo = 'venta'], i) => ({
    linea: i + 2, fecha, concepto: `Venta ${venta}`, sentido: tipo === 'venta' ? 'entrada' : 'salida', importe: String(importe * 100), propina: '0',
    medio_pago: medio, tipo_movimiento: tipo, venta_id: venta, canal_origen: null, detalle: {}, requiere_ia: false })),
})));

type Efecto = { id: string; debe: string; haber: string; pesos: number; fecha: string; condicion: string; aviso: string | null; viva: boolean; asiento: string | null };
/** Las propuestas nacidas de los cobros, por clave. Las cuentas van por nombre corto. */
async function efectos(n: Libro, tx?: TransaccionPrueba): Promise<Record<string, Efecto>> {
  const leer = (bd: TransaccionPrueba) => bd<(Efecto & { clave: string })[]>`
    with c as (select id, case when id = ${n.a.acreditar} then 'QR' when id = ${n.b.acreditar} then 'QR B' when id = ${n.delivery} then 'Delivery' else codigo end as nombre
      from public.cuentas where libro_id = ${n.libro})
    select p.mp_cobro_clave as clave, p.id, case p.sentido when 'entrada' then o.nombre else h.nombre end as debe, case p.sentido when 'entrada' then h.nombre else o.nombre end as haber,
      (p.importe / 100.0)::float as pesos, p.fecha::text, p.mp_condicion as condicion, p.mp_aviso as aviso, not p.descartada as viva, p.asiento_id as asiento
    from public.propuestas p join c o on o.id = p.cuenta_origen_id join c h on h.id = p.contrapartida_id
    where p.libro_id = ${n.libro} and p.mp_cobro_clave is not null`;
  const filas = tx ? await leer(tx) : await conPostgres((bd) => bd.begin((t) => leer(t)));
  return Object.fromEntries(filas.map(({ clave, ...resto }) => [clave, resto]));
}
const vivas = async (n: Libro, tx?: TransaccionPrueba) => Object.fromEntries(Object.entries(await efectos(n, tx)).filter(([, e]) => e.viva)
  .sort(([a], [b]) => a.localeCompare(b)).map(([clave, e]) => [clave, [e.debe, e.haber, e.pesos, e.fecha, e.condicion, e.aviso]]));

type Movimiento = { op: string; propuesta: string; contra: string; condicion: string; pendiente: boolean };
const movimientos = (n: Libro) => conPostgres(async (bd) => [...await bd<Movimiento[]>`
  select m.operacion_mp_id as op, m.propuesta_id as propuesta, m.condicion, p.asiento_id is null as pendiente,
    case p.contrapartida_id when ${n.a.acreditar} then 'QR' when ${n.delivery} then 'Delivery' else 'otra' end as contra
  from public.movimientos_mp m left join public.propuestas p on p.id = m.propuesta_id where m.libro_id = ${n.libro} order by m.linea`]);

const confirmar = (n: Libro, propuestas: string[], sesion = dueno) => confirmarPropuestas(
  solicitud(sesion.token, `/libros/${n.libro}/propuestas/confirmacion`, 'POST', { propuestas }), contexto(n.libro));
/** Una persona confirma todo lo pendiente que nació de Mercado Pago. */
async function confirmarTodo(n: Libro) {
  const ids = await conPostgres(async (bd) => (await bd<{ id: string }[]>`select p.id from public.propuestas p join public.importaciones i on i.id = p.importacion_id
    where p.libro_id = ${n.libro} and i.formato like 'mercado_pago%' and p.asiento_id is null and not p.descartada`).map(({ id }) => id));
  for (const id of ids) await conEstado(confirmar(n, [id]), 201);
}
/** Debe menos haber de lo asentado, en pesos. */
const saldos = (n: Libro, tx?: TransaccionPrueba) => {
  const leer = async (bd: TransaccionPrueba) => {
    const filas = await bd<{ id: string; codigo: string; saldo: number }[]>`select c.id, c.codigo, (sum(r.debe - r.haber) / 100.0)::float as saldo
      from public.renglones r join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id where a.libro_id = ${n.libro} group by 1, 2`;
    const de = (mira: (f: { id: string; codigo: string }) => boolean) => filas.filter(mira).reduce((t, f) => t + f.saldo, 0);
    return { qr: de((f) => f.id === n.a.acreditar), delivery: de((f) => f.id === n.delivery), disponible: de((f) => f.id === n.a.disponible),
      ventas: 0 - de((f) => f.codigo.startsWith('4.1')), comisiones: de((f) => f.codigo === '5.3.05') };
  };
  return tx ? leer(tx) : conPostgres((bd) => bd.begin(leer));
};
const contar = (n: Libro) => conPostgres(async (bd) => (await bd<Record<string, number>[]>`select
  (select count(*)::int from public.propuestas where libro_id = ${n.libro}) as propuestas, (select count(*)::int from public.asientos where libro_id = ${n.libro}) as asientos,
  (select count(*)::int from public.propuestas where libro_id = ${n.libro} and fudo_tipo = 'venta') as ventas,
  (select count(*)::int from public.ventas_pasarela where libro_id = ${n.libro}) as cobros`)[0]);

async function cerrar(tx: TransaccionPrueba, n: Libro, mes: string) {
  await tx`alter table public.periodos disable trigger user`;
  await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
    values (${n.libro}, ${mes}, 'ok', ${dueno.id}, 'persona', 'api', ${dueno.id}, 'Dueño de Ejemplo', now())`;
  await tx`set constraints all immediate`;
  await tx`alter table public.periodos enable trigger user`;
}
async function cambiar(tx: TransaccionPrueba, funcion: string, ...pares: [string, string][]) {
  let [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${funcion}::regprocedure) as def`;
  for (const [de, a] of pares) {
    expect(def.split(de), de).toHaveLength(2);
    def = def.replace(de, () => a);
  }
  await tx.unsafe(def);
}
async function proponer(tx: TransaccionPrueba, n: Libro) {
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
  await tx`reset role`;
  await tx`select finperz_privado.reevaluar_movimientos_mp(${n.libro}::uuid)`;
}
/** Control negativo: con la regla quitada, lo que la prueba exige deja de darse. */
const sinRegla = (n: Libro, cambios: [string, string][], mirar: (v: Awaited<ReturnType<typeof vivas>>) => void) => enTransaccionDePrueba(async (tx) => {
  await cambiar(tx, PROPONER, ...cambios);
  await proponer(tx, n);
  mirar(await vivas(n, tx));
});

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-354-${randomUUID()}@example.com`, true);
}, 60_000);
afterAll(liberarMotor);

const COBROS: Cobro[] = [
  { op: 'f19', bruto: 40_000, mp: -726 },
  { op: 'f20', bruto: 20_000, mk: -5_000, meli: true },
  { op: 'f21', bruto: 10_000, mp: -300, envio: -500, cupon: -200 },
  { op: 'f22', bruto: 5_000, mp: 120 },
  { op: 'f23', bruto: 10_000, mp: -200, estado: 'refunded', devuelto: 10_000 },
  { op: 'f24', bruto: 9_000, mp: -100, estado: 'refunded', devuelto: 9_000 },
  { op: 'f25', bruto: 8_000, devuelto: 3_000 },
  { op: 'f26', bruto: 6_000, estado: 'charged_back' },
  { op: 'f27', bruto: 5_000, estado: 'refunded', devuelto: 5_000, fecha: '2026-11-04' },
  { op: 'f28a', bruto: 3_000, estado: 'rejected' }, { op: 'f28b', bruto: 3_000, estado: 'cancelled' },
  { op: 'f29', bruto: 7_000, mp: -70, tipo: 'account_fund' },
  { op: 'f30', bruto: 12_000, mp: -3_000 },
  { op: 'f31', bruto: 1_000, mp: -50, neto: 900 },
  { op: 'pend', bruto: 2_500, estado: 'pending' },
];

test('filas 19 a 31 · cada cobro propone lo que corresponde, con importe exacto, y nada se asienta ni crea ventas', async () => {
  const n = await crearLibro();
  await subirFudo(n, [['2026-11-02', 'V-24', 9_000, 'QR'], ['2026-11-02', 'V-24', 9_000, 'QR', 'anulacion']]);
  await subirMovimientos(n, [['2026-11-03', LIQ, 'f19', 39_274], ['2026-11-03', LIQ, 'f20', 15_000], ['2026-11-03', LIQ, 'f23', 9_800], ['2026-11-05', DEV, 'f23', -9_800],
    ['2026-11-05', LIQ, 'f26', 6_000], ['2026-11-06', 'Contracargo', 'f26', -6_000]]);
  const respuesta = await subirCobros(n, COBROS);
  const lista = (debe: string, haber: string, importe: number) => [debe, haber, importe, '2026-11-02', 'lista', null];
  const esperado = {
    'comision:f19': lista('5.3.05', 'QR', 726),
    'comision:f20': lista('5.3.05', 'Delivery', 5_000),
    'comision:f21': lista('5.3.05', 'QR', 1_000),
    'comision:f22': lista('QR', '5.3.05', 120),
    'comision:f30': lista('5.3.05', 'QR', 3_000),
    'devolucion:f23': ['4.1.01', 'QR', 10_000, '2026-11-05', 'de_a_una', FUDO],
    'devolucion:f25': ['4.1.01', 'QR', 3_000, '2026-11-02', 'de_a_una', `${FUDO} ${SIN_SALIDA}`],
    'devolucion:f26': ['4.1.01', 'QR', 6_000, '2026-11-06', 'de_a_una', FUDO],
    'devolucion:f27': ['4.1.01', 'QR', 5_000, '2026-11-04', 'de_a_una', `${FUDO} ${SIN_SALIDA}`],
  };
  expect(await vivas(n)).toEqual(esperado);
  expect(await contar(n)).toMatchObject({ ventas: 1, asientos: 0, cobros: COBROS.length });

  // Conteos de la maqueta (estados 7, 8 y 10).
  expect(respuesta.resumen).toEqual({
    vigentes: 7, cruzados: 2, a_acreditar: 5, a_acreditar_qr_centavos: '3202000', a_acreditar_delivery_centavos: '0',
    comision_qr_centavos: '460600', comision_delivery_centavos: '500000', no_cuadran: 1, operaciones_no_cuadran: ['f31'],
    fondeos: 1, rechazados: 1, cancelados: 1, devueltos: 4, otros: 1, sin_detalle: 0,
    comisiones: 5, comisiones_mes_cerrado: 0, devoluciones: 4, devolucion_centavos: '2400000', reclasificaciones: 0,
  });
  // La API muestra qué se guardó y con qué condición quedó cada propuesta.
  const guardados = await conEstado(listarVentas(solicitud(dueno.token, `/libros/${n.libro}/importaciones/mercado-pago/ventas`), contexto(n.libro)), 200) as Record<string, unknown>[];
  const guardado = (op: string) => guardados.find((g) => g.operacion_id === op);
  expect(guardado('f20')).toMatchObject({ marketplace: 'MELI', marketplace_fee_centavos: '-500000', cuadra_identidad: true });
  expect(guardado('f21')).toMatchObject({ marketplace: null, shipping_cost_centavos: '-50000', coupon_fee_centavos: '-20000', cuadra_identidad: true });
  expect(guardado('f31')).toMatchObject({ cuadra_identidad: false });
  const pagina = JSON.stringify(await conEstado(listarPropuestas(solicitud(dueno.token, `/libros/${n.libro}/propuestas`), contexto(n.libro)), 200));
  expect(pagina).toContain('"mp_condicion":"de_a_una"');
  expect(pagina).toContain(FUDO);

  // Al confirmar, cada comisión es un asiento de dos líneas.
  const e = await efectos(n);
  await conEstado(confirmar(n, Object.values(e).filter((x) => x.condicion === 'lista').map((x) => x.id)), 201);
  const lineas = await conPostgres((bd) => bd`select count(*)::int as lineas from public.renglones r join public.asientos a on a.id = r.asiento_id
    where a.libro_id = ${n.libro} group by a.id`);
  expect(lineas.map((l) => l.lineas)).toEqual([2, 2, 2, 2, 2]);

  // Controles negativos, uno por regla.
  await sinRegla(n, [["and cuadra_identidad and neto_centavos <> bruto_centavos", 'and neto_centavos <> bruto_centavos']],
    (v) => expect(v, 'fila 31').toHaveProperty(['comision:f31']));
  await sinRegla(n, [['and d.orden > coalesce(a.cuantas, 0)', '']], (v) => expect(v, 'fila 24').toHaveProperty(['devolucion:f24']));
  await sinRegla(n, [["v.tipo_operacion is distinct from 'account_fund'", 'true']], (v) => expect(v, 'fila 29').toHaveProperty(['comision:f29']));
  await sinRegla(n, [["and v.estado in ('approved', 'refunded', 'charged_back')", '']], (v) => expect(v, 'fila 28').toHaveProperty(['devolucion:f28a']));
  await sinRegla(n, [['least(v.bruto_centavos, case', 'greatest(v.bruto_centavos, case']],
    (v) => expect(v['devolucion:f25'], 'fila 25').not.toEqual(esperado['devolucion:f25']));
}, 90_000);

test('la suma de cargos usa lo informado y la base calcula si cuadra: no se puede mandar ni pisar', async () => {
  const n = await crearLibro();
  await subirCobros(n, [{ op: 'fin', bruto: 10_000, mp: -300, fin: -200 }]);
  expect(await vivas(n)).toEqual({ 'comision:fin': ['5.3.05', 'QR', 500, '2026-11-02', 'lista', null] });
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`update public.ventas_pasarela set cuadra_identidad = false where libro_id = ${n.libro}`)).rejects.toMatchObject({ code: '428C9' });
  });
});

test('sin las columnas de marketplace no se sabe si es Delivery: no se propone, se cuenta, y el archivo completo lo resuelve', async () => {
  const n = await crearLibro();
  const cobros: Cobro[] = [{ op: 'x1', bruto: 20_000, mk: -5_000, meli: true }];
  const incompleto = await conEstado(pedirCobros(n, csvCobros(cobros, ['marketplace', 'marketplace_fee', 'shipping_cost', 'coupon_fee'])), 201);
  expect(incompleto.resumen).toMatchObject({ sin_detalle: 1, comisiones: 0 });
  expect(await vivas(n)).toEqual({});
  await sinRegla(n, [['and v.marketplace_fee_centavos is not null', ''], ['and cuadra_identidad and', 'and']],
    (v) => expect(v['comision:x1'], 'iría a la cuenta equivocada').toEqual(['5.3.05', 'QR', 5_000, '2026-11-02', 'lista', null]));
  expect((await subirCobros(n, cobros)).resumen).toMatchObject({ sin_detalle: 0, comisiones: 1 });
  expect(await vivas(n)).toEqual({ 'comision:x1': ['5.3.05', 'Delivery', 5_000, '2026-11-02', 'lista', null] });
});

test('volver a subir el mismo reporte completa el marketplace de lo importado antes, sin duplicar ni cambiar lo guardado', async () => {
  const n = await crearLibro();
  const cobros: Cobro[] = [{ op: 'viejo', bruto: 20_000, mk: -5_000, meli: true }, { op: 'luego', bruto: 10_000, mp: -200 }];
  await subirCobros(n, cobros);
  // Como quedó lo importado antes de esta versión; además, uno ya figura devuelto por un reporte posterior.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`update public.ventas_pasarela set marketplace = null, marketplace_fee_centavos = null, shipping_cost_centavos = null, coupon_fee_centavos = null where libro_id = ${n.libro}`;
    await tx`update public.ventas_pasarela set estado = 'refunded', devuelto_centavos = 1000000 where libro_id = ${n.libro} and operacion_id = 'luego'`;
    await proponer(tx, n);
  }));
  expect(await vivas(n)).toEqual({});
  const guardado = () => conPostgres(async (bd) => [...await bd<Record<string, unknown>[]>`select to_jsonb(v) - array['marketplace', 'marketplace_fee_centavos',
    'shipping_cost_centavos', 'coupon_fee_centavos', 'cuadra_identidad', 'actualizado_en', 'actualizada_por_importacion_id'] as fila
    from public.ventas_pasarela v where libro_id = ${n.libro} order by operacion_id`]);
  const antes = await guardado();
  expect(await subirCobros(n, cobros)).toMatchObject({ repetida: true, insertadas: 0, actualizadas: 2, resumen: { sin_detalle: 0, comisiones: 1, devoluciones: 1 } });
  expect(await guardado(), 'ni el estado ni los importes').toEqual(antes);
  expect(Object.fromEntries(Object.entries(await vivas(n)).map(([k, v]) => [k, v.slice(0, 3)]))).toEqual({
    'comision:viejo': ['5.3.05', 'Delivery', 5_000], 'devolucion:luego': ['4.1.01', 'QR', 10_000] });
  expect(await subirCobros(n, cobros), 'la segunda vez no hay nada que completar').toMatchObject({ repetida: true, actualizadas: 0 });
  // Un reporte posterior sin esas columnas no borra lo que ya se sabe.
  await conEstado(pedirCobros(n, csvCobros(cobros.slice(0, 1), ['marketplace', 'marketplace_fee', 'shipping_cost', 'coupon_fee'])), 201);
  expect(await vivas(n)).toHaveProperty(['comision:viejo']);
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, IMPORTAR, ['if v_nueva.marketplace_fee_centavos is null then', 'if false then']);
    await enSql(tx, n, 'importar_ventas_mp', { ...datosSql(n), filas: datosSql(n, cobros.slice(0, 1)).filas.map((f) => ({ ...f, marketplace_fee_centavos: null })) });
    expect(await vivas(n, tx), 'sin la guarda se pierde').not.toHaveProperty(['comision:viejo']);
  });
  // Control negativo: sin mirar que esté vacío, repetir pisa lo guardado.
  await enTransaccionDePrueba(async (tx) => {
    const repetido = datosSql(n, [{ ...cobros[0], meli: false }]);
    await enSql(tx, n, 'importar_ventas_mp', { ...repetido, filas: datosSql(n, cobros.slice(0, 1)).filas });
    expect(await enSql(tx, n, 'importar_ventas_mp', repetido)).toMatchObject({ actualizadas: 0 });
    await cambiar(tx, IMPORTAR, ['and v.marketplace_fee_centavos is null and', 'and']);
    expect(await enSql(tx, n, 'importar_ventas_mp', repetido)).toMatchObject({ actualizadas: 1 });
  });
}, 60_000);

const DETALLE = ['marketplace', 'marketplace_fee', 'shipping_cost', 'coupon_fee'];
const subirSin = (n: Libro, cobros: Cobro[], sin: string[]) => conEstado(pedirCobros(n, csvCobros(cobros, sin)), 201);
/** El detalle guardado de cada cobro y sus importes. */
const detalles = (n: Libro) => conPostgres(async (bd) => [...await bd`select operacion_id, marketplace, marketplace_fee_centavos::text, shipping_cost_centavos::text,
  coupon_fee_centavos::text, comision_centavos::text, financiacion_centavos::text, neto_centavos::text, devuelto_centavos::text
  from public.ventas_pasarela where libro_id = ${n.libro} order by operacion_id`]);

test('reporte incompleto · en la primera subida, si falta cualquiera de las cuatro columnas no se propone nada y se cuenta', async () => {
  const n = await crearLibro();
  const cobros: Cobro[] = [{ op: 'x1', bruto: 20_000, mk: -5_000, meli: true }, { op: 'x2', bruto: 1_000, estado: 'refunded', devuelto: 1_000 }];
  for (const columna of DETALLE) {
    expect((await subirSin(n, cobros, [columna])).resumen, columna).toMatchObject({ sin_detalle: 2, comisiones: 0, devoluciones: 0 });
    expect(await vivas(n), columna).toEqual({});
  }
  // Lo mismo llamando a la base sin el lector. Control negativo: si no se exige todo el detalle, sale contra QR.
  const incompleto = () => datosSql(n, [{ op: 'x1', bruto: 20_000, mk: -5_000, meli: true }]);
  const sinMarketplace = () => { const d = incompleto(); return { ...d, filas: d.filas.map(sinMarketplaceEn) }; };
  await enTransaccionDePrueba(async (tx) => {
    expect((await enSql(tx, n, 'importar_ventas_mp', sinMarketplace())).resumen).toMatchObject({ sin_detalle: 1, comisiones: 0 });
    for (const cargo of ['marketplace_fee_centavos', 'shipping_cost_centavos', 'coupon_fee_centavos']) {
      const d = incompleto();
      expect((await enSql(tx, n, 'importar_ventas_mp', { ...d, filas: d.filas.map((f) => ({ ...f, [cargo]: null })) })).resumen, cargo).toMatchObject({ sin_detalle: 1, comisiones: 0 });
    }
    await cambiar(tx, IMPORTAR, ['if finperz_privado.trae_detalle_mp(v_raw) then', 'if true then']);
    await enSql(tx, n, 'importar_ventas_mp', sinMarketplace());
    expect((await vivas(n, tx))['comision:x1'].slice(0, 3)).toEqual(['5.3.05', 'QR', 5_000]);
  });
  // Con las columnas presentes, la celda vacía de marketplace es QR y la de un cargo es cero.
  expect((await subirCobros(n, [{ op: 'vacias', bruto: 1_000, mp: -10 }])).resumen).toMatchObject({ sin_detalle: 0, comisiones: 1 });
  expect((await vivas(n))['comision:vacias'].slice(0, 3)).toEqual(['5.3.05', 'QR', 10]);
}, 60_000);

test('reporte incompleto · el mismo archivo sin marketplace, subido dos veces, no completa ni propone nada', async () => {
  const n = await crearLibro();
  const cobros: Cobro[] = [{ op: 'x1', bruto: 20_000, mk: -5_000, meli: true }];
  await subirSin(n, cobros, ['marketplace']);
  expect(await subirSin(n, cobros, ['marketplace'])).toMatchObject({ repetida: true, actualizadas: 0, resumen: { sin_detalle: 1, comisiones: 0 } });
  expect(await vivas(n)).toEqual({});
  // Control negativo, directo a la base: mirando solo el cargo de marketplace, propone 5.000 contra QR.
  await enTransaccionDePrueba(async (tx) => {
    const d = datosSql(n, cobros);
    const repetido = { ...d, filas: d.filas.map(sinMarketplaceEn) };
    await enSql(tx, n, 'importar_ventas_mp', repetido);
    expect(await enSql(tx, n, 'importar_ventas_mp', repetido)).toMatchObject({ repetida: true, actualizadas: 0 });
    await cambiar(tx, IMPORTAR, ['finperz_privado.trae_detalle_mp(f) and', "f->>'marketplace_fee_centavos' is not null and"]);
    expect(await enSql(tx, n, 'importar_ventas_mp', repetido)).toMatchObject({ repetida: true, actualizadas: 1 });
    expect((await vivas(n, tx))['comision:x1'].slice(0, 3)).toEqual(['5.3.05', 'QR', 5_000]);
  });
});

test('reporte incompleto · en un mes cerrado, el cobro que no estaba se rechaza y figura en los días rechazados', async () => {
  const n = await crearLibro();
  await conPostgres((bd) => bd.begin((tx) => cerrar(tx, n, '2026-10-01')));
  const cobros: Cobro[] = [{ op: 'x1', bruto: 20_000, mk: -5_000, meli: true, fecha: '2026-10-30' }];
  const rechazo = { insertadas: 0, dias_rechazados: [{ renglones: 1 }] };
  // Control negativo: sin exigir el detalle, entra al mes cerrado un cobro que no propone nada.
  await enTransaccionDePrueba(async (tx) => {
    const incompleto = () => { const d = datosSql(n, cobros); return { ...d, filas: d.filas.map(sinMarketplaceEn) }; };
    expect(await enSql(tx, n, 'importar_ventas_mp', incompleto())).toMatchObject(rechazo);
    await cambiar(tx, IMPORTAR, ['finperz_privado.trae_detalle_mp(v_raw) and (v_raw', 'true and (v_raw']);
    expect(await enSql(tx, n, 'importar_ventas_mp', incompleto())).toMatchObject({ insertadas: 1, dias_rechazados: [] });
    expect(await vivas(n, tx)).toEqual({});
  });
  expect(await subirSin(n, cobros, ['marketplace'])).toMatchObject(rechazo);
  expect(await contar(n)).toMatchObject({ cobros: 0, propuestas: 0 });
});

test('un cargo que no es un entero de centavos, mandado directo a la base, da 400 con su línea', async () => {
  const n = await crearLibro();
  const cargos = ['marketplace_fee_centavos', 'shipping_cost_centavos', 'coupon_fee_centavos'];
  const con = (cargo: string, valor: string | null) => {
    const d = datosSql(n, [{ op: 'bien', bruto: 1_000 }, { op: 'mal', bruto: 1_000, mp: -10 }]);
    return { ...d, filas: d.filas.map((f, i) => i === 1 ? { ...f, [cargo]: valor } : f) };
  };
  await enTransaccionDePrueba(async (tx) => {
    const pedir = (cargo: string) => tx.savepoint((sp) => enSql(sp, n, 'importar_ventas_mp', con(cargo, '1.5')));
    for (const cargo of cargos) {
      await expect(pedir(cargo), cargo).rejects.toMatchObject({ code: 'FZ400', message: expect.stringMatching(new RegExp(`3.*${cargo.replace('_centavos', '')}`, 'i')) });
    }
    // Un cargo en null no es un error: es «sin detalle».
    await expect(tx.savepoint(async (sp) => {
      expect((await enSql(sp, n, 'importar_ventas_mp', con(cargos[0], null))).resumen).toMatchObject({ sin_detalle: 1 });
      throw new Error('deshacer');
    })).rejects.toThrow('deshacer');
    // Control negativo: con los paréntesis mal puestos no se valida y sale el error crudo de la base.
    await cambiar(tx, IMPORTAR, ["v_raw->>(k || '_centavos')", "v_raw->>k || '_centavos'"]);
    await expect(pedir(cargos[0]), 'sin la regla').rejects.toMatchObject({ code: '22P02' });
  });
});

test('reporte incompleto · casos A y B: no cambia el detalle guardado ni las propuestas, y se cuenta; tampoco si falta otro importe', async () => {
  const n = await crearLibro();
  const cobros: Cobro[] = [{ op: 'a', bruto: 20_000, mk: -5_000, meli: true }, { op: 'b', bruto: 10_000, mp: -200, envio: -500, cupon: -100 },
    { op: 'c', bruto: 6_000, mp: -100, fin: -300 }, { op: 'd', bruto: 8_000, devuelto: 3_000 }];
  await subirCobros(n, cobros);
  const [propuestas, guardado] = [await vivas(n), await detalles(n)];
  expect(Object.fromEntries(Object.entries(propuestas).map(([k, v]) => [k, v.slice(0, 3)]))).toEqual({ 'comision:a': ['5.3.05', 'Delivery', 5_000],
    'comision:b': ['5.3.05', 'QR', 800], 'comision:c': ['5.3.05', 'QR', 400], 'devolucion:d': ['4.1.01', 'QR', 3_000] });
  for (const sin of [['marketplace'], ['shipping_cost', 'coupon_fee'], ['marketplace_fee'], DETALLE]) {
    expect((await subirSin(n, cobros, sin)).resumen, sin.join()).toMatchObject({ sin_detalle: 4, no_cuadran: 0 });
    expect(await vivas(n), sin.join()).toEqual(propuestas);
    expect(await detalles(n), sin.join()).toEqual(guardado);
  }
  // Los otros importes pueden faltar sin ocultar si es Delivery: se conserva lo sabido y no cuentan como «sin detalle».
  for (const columna of ['financing_fee', 'mercadopago_fee', 'net_received_amount', 'amount_refunded']) {
    expect((await subirSin(n, cobros, [columna])).resumen, columna).toMatchObject({ sin_detalle: 0, no_cuadran: 0 });
    expect(await vivas(n), columna).toEqual(propuestas);
    expect(await detalles(n), columna).toEqual(guardado);
  }
  // Controles negativos: cada regla quitada cambia lo que ya estaba bien.
  const conCambio = (par: [string, string], quitar: string, mirar: (v: Awaited<ReturnType<typeof vivas>>) => void) => enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, IMPORTAR, par);
    const d = datosSql(n, cobros);
    const filas = d.filas.map((f, i) => Object.fromEntries(Object.entries({ ...f, financiacion_centavos: String((cobros[i].fin ?? 0) * 100),
      shipping_cost_centavos: String((cobros[i].envio ?? 0) * 100), coupon_fee_centavos: String((cobros[i].cupon ?? 0) * 100),
      neto_centavos: guardado[i].neto_centavos }).filter(([k]) => k !== quitar)));
    await enSql(tx, n, 'importar_ventas_mp', { ...d, filas });
    mirar(await vivas(n, tx));
  });
  await conCambio(['if finperz_privado.trae_detalle_mp(v_raw) then', 'if true then'], 'marketplace', (v) => expect(v['comision:a'][1], 'caso A').toBe('QR'));
  await conCambio(['if v_nueva.marketplace_fee_centavos is null then', 'if false then'], 'shipping_cost_centavos', (v) => expect(v, 'caso B').not.toHaveProperty(['comision:b']));
  for (const [campo, clave] of [['comision', 'comision:b'], ['financiacion', 'comision:c'], ['neto', 'comision:a'], ['devuelto', 'devolucion:d']]) {
    await conCambio([campo === 'devuelto' ? DEVUELTO : `coalesce(v_nueva.${campo}_centavos, v_actual.${campo}_centavos)`, `v_nueva.${campo}_centavos`], `${campo}_centavos`,
      (v) => expect(v, campo).not.toHaveProperty([clave]));
  }
}, 90_000);

test('reporte incompleto · la devolución posterior se registra y sale contra la cuenta ya conocida, Delivery', async () => {
  const n = await crearLibro();
  const cobro: Cobro = { op: 'deli', bruto: 20_000, mk: -5_000, meli: true };
  await subirCobros(n, [cobro]);
  await conEstado(confirmar(n, [(await efectos(n))['comision:deli'].id]), 201);
  await subirSin(n, [{ ...cobro, estado: 'refunded', devuelto: 20_000 }], ['marketplace']);
  const delivery = await conPostgres(async (bd) => (await bd<{ codigo: string }[]>`select codigo from public.cuentas where libro_id = ${n.libro} and rol = 'ventas_delivery'`)[0].codigo);
  expect((await vivas(n))['devolucion:deli'].slice(0, 3)).toEqual([delivery, 'Delivery', 20_000]);
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, IMPORTAR, ['if finperz_privado.trae_detalle_mp(v_raw) then', 'if true then']);
    const d = datosSql(n, [{ ...cobro, estado: 'refunded', devuelto: 20_000 }]);
    await enSql(tx, n, 'importar_ventas_mp', { ...d, filas: d.filas.map(sinMarketplaceEn) });
    expect((await vivas(n, tx))['devolucion:deli'].slice(0, 2), 'sin la regla, contra QR').toEqual(['4.1.01', 'QR']);
  });
}, 60_000);

test.each(['refunded', 'charged_back'])('una devolución parcial guardada no tapa la total que llega después en %s sin el importe devuelto', async (estado) => {
  const parcial: Cobro = { op: 'p', bruto: 8_000, mp: -100, devuelto: 3_000 };
  const importes = async (n: Libro, tx?: TransaccionPrueba) => Object.fromEntries(Object.entries(await vivas(n, tx)).map(([k, v]) => [k, v[2]]));
  const guardado = (n: Libro) => conPostgres(async (bd) => (await bd<{ estado: string; devuelto: string | null; neto: string }[]>`
    select estado, devuelto_centavos::text as devuelto, neto_centavos::text as neto from public.ventas_pasarela where libro_id = ${n.libro}`)[0]);
  const [pendiente, confirmada] = [await crearLibro(), await crearLibro()];
  for (const n of [pendiente, confirmada]) {
    await subirCobros(n, [parcial]);
    // Mismo estado, sin la columna o con la celda vacía: sigue igual.
    await subirSin(n, [parcial], ['amount_refunded']);
    await subirCobros(n, [{ ...parcial, devuelto: null }]);
    expect(await importes(n)).toEqual({ 'comision:p': 100, 'devolucion:p': 3_000 });
    expect(await guardado(n)).toEqual({ estado: 'approved', devuelto: '300000', neto: '790000' });
  }
  await conEstado(confirmar(confirmada, [(await efectos(confirmada))['devolucion:p'].id]), 201);

  // Control negativo: conservando siempre lo guardado, la total queda en 3.000 y no avisa nada.
  const total: Cobro = { ...parcial, estado, devuelto: null };
  for (const n of [pendiente, confirmada]) {
    await enTransaccionDePrueba(async (tx) => {
      await cambiar(tx, IMPORTAR, [DEVUELTO, 'coalesce(v_nueva.devuelto_centavos, v_actual.devuelto_centavos)']);
      await enSql(tx, n, 'importar_ventas_mp', datosSql(n, [total]));
      expect(await importes(n, tx), 'sin la regla').toEqual({ 'devolucion:p': 3_000 });
    });
  }
  // El reporte trae el neto y no el importe devuelto: se toma el bruto, no el neto. Primero sin la columna, después con la celda vacía.
  for (const subir of [(n: Libro) => subirSin(n, [total], ['amount_refunded']), (n: Libro) => subirCobros(n, [total])]) {
    for (const n of [pendiente, confirmada]) await subir(n);
    expect(await guardado(pendiente)).toEqual({ estado, devuelto: null, neto: '790000' });
    expect(await importes(pendiente)).toEqual({ 'devolucion:p': 8_000 });
    expect(await importes(confirmada)).toEqual({ 'devolucion:p': 3_000, 'devolucion.2:p': 5_000 });
  }
  // Lo mismo si el pase a devuelto llega directo con la celda vacía.
  const directo = await crearLibro();
  await subirCobros(directo, [parcial]);
  await subirCobros(directo, [total]);
  expect(await importes(directo)).toEqual({ 'devolucion:p': 8_000 });
}, 90_000);

test('una comisión corregida por una persona no se pisa con la subida siguiente', async () => {
  const n = await crearLibro();
  await subirCobros(n, [{ op: 'corr', bruto: 10_000, mp: -200 }]);
  const { id } = (await efectos(n))['comision:corr'];
  const [{ id: otra }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.cuentas where libro_id = ${n.libro} and codigo = '4.1.01'`);
  await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${id}`, 'PATCH', { contrapartida_id: otra }), contexto(id)), 200);
  await subirCobros(n, [{ op: 'corr', bruto: 10_000, mp: -200 }, { op: 'otro', bruto: 1_000 }]);
  expect((await efectos(n))['comision:corr']).toMatchObject({ id, debe: '4.1.01', haber: 'QR', pesos: 200, viva: true });
  await sinRegla(n, [['and asiento_id is null and corregida_por is null', 'and asiento_id is null']], (v) => expect(v['comision:corr'][0], 'sin la regla se pisa').toBe('5.3.05'));
});

test('mes cerrado · el cobro que ya estaba se actualiza y retira su comisión; la devolución parcial de uno aprobado entra', async () => {
  const n = await crearLibro();
  await subirCobros(n, [{ op: 'estaba', bruto: 10_000, mp: -200, fecha: '2026-10-30' }]);
  await conPostgres((bd) => bd.begin((tx) => cerrar(tx, n, '2026-10-01')));
  const sinCargos: Cobro[] = [{ op: 'estaba', bruto: 10_000, fecha: '2026-10-30' }];
  const parcial: Cobro[] = [{ op: 'parcial', bruto: 8_000, devuelto: 3_000, fecha: '2026-10-30' }];
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, IMPORTAR, ["or exists (select 1 from public.ventas_pasarela v where v.libro_id = p_libro and v.pasarela = 'mercado_pago' and v.operacion_id = v_op)", '']);
    expect(await enSql(tx, n, 'importar_ventas_mp', datosSql(n, sinCargos))).toMatchObject({ actualizadas: 0, dias_rechazados: [{ renglones: 1 }] });
    expect(await vivas(n, tx), 'sin la regla queda viva una comisión que ya no existe').toHaveProperty(['comision:estaba']);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, IMPORTAR, ["or coalesce((v_raw->>'devuelto_centavos')::bigint, 0) <> 0", '']);
    expect(await enSql(tx, n, 'importar_ventas_mp', datosSql(n, parcial))).toMatchObject({ insertadas: 0, dias_rechazados: [{ renglones: 1 }] });
    expect(await vivas(n, tx), 'sin la regla la devolución se pierde').not.toHaveProperty(['devolucion:parcial']);
  });
  expect(await subirCobros(n, sinCargos)).toMatchObject({ actualizadas: 1, dias_rechazados: [] });
  expect(await vivas(n)).toEqual({});
  expect(await subirCobros(n, parcial)).toMatchObject({ insertadas: 1, dias_rechazados: [] });
  expect((await vivas(n))['devolucion:parcial'].slice(0, 5)).toEqual(['4.1.01', 'QR', 3_000, '2026-11-01', 'de_a_una']);
}, 60_000);

test('si alguien está justo con una propuesta, la subida no la espera ni la pisa', async () => {
  const n = await crearLibro();
  await subirCobros(n, [{ op: 'tomada', bruto: 10_000, mp: -200 }]);
  const previa = (await efectos(n))['comision:tomada'];
  await conPostgres((otro) => otro.begin(async (tomada) => {
    await tomada`select 1 from public.propuestas where id = ${previa.id} for update`;
    const nuevo = () => datosSql(n, [{ op: 'tomada', bruto: 10_000, mp: -300 }, { op: 'nuevo', bruto: 100, mp: -1 }]);
    await enTransaccionDePrueba(async (tx) => {
      await tx`set local lock_timeout = '1s'`;
      expect(await enSql(tx, n, 'importar_ventas_mp', nuevo())).toMatchObject({ insertadas: 1, actualizadas: 1 });
      expect((await efectos(n, tx))['comision:tomada']).toEqual(previa);
    });
    await enTransaccionDePrueba(async (tx) => {
      await tx`set local lock_timeout = '1s'`;
      await cambiar(tx, PROPONER, ['for no key update skip locked', 'for no key update']);
      await expect(tx.savepoint((sp) => enSql(sp, n, 'importar_ventas_mp', nuevo())), 'sin la regla queda esperando').rejects.toMatchObject({ code: '55P03' });
    });
  }));
}, 60_000);

test('fila 24 · la anulación de Fudo cuyo asiento se revirtió ya no cuenta: la devolución se propone', async () => {
  const n = await crearLibro();
  await subirFudo(n, [['2026-11-02', 'V-otra', 5_000, 'QR'], ['2026-11-02', 'V-24', 9_000, 'QR'], ['2026-11-02', 'V-24', 9_000, 'QR', 'anulacion']]);
  await subirCobros(n, [{ op: 'rev', bruto: 9_000, estado: 'refunded', devuelto: 9_000 }]);
  expect(await vivas(n)).toEqual({});
  const anulacion = () => conPostgres(async (bd) => (await bd<{ asiento_id: string }[]>`select asiento_id from public.propuestas
    where libro_id = ${n.libro} and fudo_tipo = 'anulacion'`)[0]);
  await conEstado(confirmarResumenFudo(solicitud(dueno.token, `/libros/${n.libro}/ventas-fudo/resumen`, 'POST', {
    fecha: '2026-11-02', desvios_aceptados: [{ billetera_id: n.a.id, diferencia_centavos: '-400000' }], // Fudo 5.000, cobrado 9.000: va con el sí (#367)
  }), contexto(n.libro)), 200);
  await subirCobros(n, [{ op: 'rev', bruto: 9_000, estado: 'refunded', devuelto: 9_000 }, { op: 'z1', bruto: 1 }]);
  expect(await vivas(n), 'asentada, sigue contando').toEqual({});
  const { asiento_id: asiento } = await anulacion();
  await conEstado(revertir(solicitud(dueno.token, `/asientos/${asiento}/reversa`, 'POST', { motivo: 'Anulación equivocada de ejemplo' }), contexto(asiento)), 409);
  // Desde #367 un resumen de Fudo no se revierte por el camino común. La regla queda para los que se revirtieron antes: se arma ese estado.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`insert into finperz_privado.resumenes_deshechos (asiento_id, deshecho_por, transaccion) values (${asiento}, ${dueno.id}, pg_current_xact_id())`;
    await enSql(tx, n, 'revertir_asiento', { asiento_id: asiento, motivo: 'Anulación equivocada de ejemplo' });
  }));
  await subirCobros(n, [{ op: 'rev', bruto: 9_000, estado: 'refunded', devuelto: 9_000 }, { op: 'z2', bruto: 1 }]);
  expect((await vivas(n))['devolucion:rev'].slice(0, 3)).toEqual(['4.1.01', 'QR', 9_000]);
  await sinRegla(n, [['r.revierte_a = a.asiento_id)', 'false)']], (v) => expect(v, 'sin la regla no se propone').not.toHaveProperty(['devolucion:rev']));
}, 60_000);

test('fila 24 · si la venta y su anulación dan cero en el día, confirmar el resumen no hace proponer la devolución', async () => {
  const n = await crearLibro();
  await subirFudo(n, [['2026-11-02', 'V-24', 9_000, 'QR'], ['2026-11-02', 'V-24', 9_000, 'QR', 'anulacion']]);
  await conEstado(confirmarResumenFudo(solicitud(dueno.token, `/libros/${n.libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-02' }), contexto(n.libro)), 200);
  expect(await contar(n)).toMatchObject({ asientos: 0 });
  await subirCobros(n, [{ op: 'cero', bruto: 9_000, estado: 'refunded', devuelto: 9_000 }]);
  expect(await vivas(n)).toEqual({});
  await sinRegla(n, [["(not a.descartada or a.motivo_descarte = 'neto_cero_del_dia')", 'not a.descartada']],
    (v) => expect(v, 'restaría una venta que nunca se asentó').toHaveProperty(['devolucion:cero']));
});

test('fila 24 en el otro orden · si Fudo trae la anulación después del cobro, la devolución pendiente se retira', async () => {
  const n = await crearLibro();
  await subirCobros(n, [{ op: 'orden', bruto: 9_000, estado: 'refunded', devuelto: 9_000 }]);
  await subirFudo(n, [['2026-11-02', 'V-24', 9_000, 'QR']]);
  expect(await vivas(n)).toHaveProperty(['devolucion:orden']);
  await subirFudo(n, [['2026-11-02', 'V-24', 9_000, 'QR'], ['2026-11-02', 'V-24', 9_000, 'QR', 'anulacion']]);
  expect(await vivas(n)).toEqual({});
  await sinRegla(n, [['and d.orden > coalesce(a.cuantas, 0)', '']], (v) => expect(v).toHaveProperty(['devolucion:orden']));
});

test('fecha · la comisión lleva el día de aprobación en hora argentina', async () => {
  const n = await crearLibro();
  await subirCobros(n, [{ op: 'noche', bruto: 1_000, mp: -10, fecha: '2026-11-15', hora: '22:30:00' }]);
  expect((await vivas(n))['comision:noche'][3]).toBe('2026-11-15');
  await sinRegla(n, [["at time zone 'America/Argentina/Buenos_Aires'", "at time zone 'UTC'"]], (v) => expect(v['comision:noche'][3]).toBe('2026-11-16'));
});

test('fila 32 · un cobro de un mes cerrado lleva su comisión al primer día abierto, con aviso; el que no propone nada se rechaza', async () => {
  const n = await crearLibro();
  await conPostgres((bd) => bd.begin((tx) => cerrar(tx, n, '2026-10-01')));
  const r = await subirCobros(n, [{ op: 'oct', bruto: 20_000, mp: -1_210, fecha: '2026-10-30' }, { op: 'dev', bruto: 4_000, estado: 'refunded', fecha: '2026-10-31' },
    { op: 'solo', bruto: 900, fecha: '2026-10-30' }]);
  expect(r).toMatchObject({ insertadas: 2, dias_rechazados: [{ fecha: '2026-10-30', renglones: 1 }], resumen: { comisiones: 1, comisiones_mes_cerrado: 1, devoluciones: 1 } });
  const cerrado = (dia: string) => `Es del ${dia}/10/2026, un mes cerrado: va al primer día abierto.`;
  expect(await vivas(n)).toEqual({
    'comision:oct': ['5.3.05', 'QR', 1_210, '2026-11-01', 'lista', cerrado('30')],
    'devolucion:dev': ['4.1.01', 'QR', 4_000, '2026-11-01', 'de_a_una', `${FUDO} ${SIN_SALIDA} ${cerrado('31')}`],
  });
  await enTransaccionDePrueba(async (tx) => {
    await cerrar(tx, n, '2026-11-01');
    await proponer(tx, n);
    expect((await vivas(n, tx))['comision:oct'][3], 'con noviembre también cerrado').toBe('2026-12-01');
  });
  await conEstado(confirmar(n, [(await efectos(n))['comision:oct'].id]), 201);
  // Control negativo: con la fecha del cobro, el mes cerrado no la deja confirmar.
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, PROPONER, ['finperz_privado.primer_dia_abierto(p_libro, fecha) as abierta', 'fecha as abierta']);
    await proponer(tx, n);
    const { id, fecha } = (await efectos(n, tx))['devolucion:dev'];
    expect(fecha).toBe('2026-10-31');
    await expect(tx.savepoint((sp) => enSql(sp, n, 'confirmar_propuestas', { propuestas: [id] }))).rejects.toMatchObject({ code: expect.stringMatching(/^FZ4/) });
  });
}, 60_000);

test('fila 33 · de aprobado a devuelto se agrega solo la devolución; repetir o superponer no duplica ni revive lo tocado', async () => {
  const n = await crearLibro();
  const cobros: Cobro[] = [{ op: 'conf', bruto: 10_000, mp: -200 }, { op: 'desc', bruto: 7_000, mp: -70 }, { op: 'libre', bruto: 5_000, mp: -50 }];
  await subirCobros(n, cobros);
  let e = await efectos(n);
  await conEstado(confirmar(n, [e['comision:conf'].id]), 201);
  await conPostgres((bd) => bd.begin((tx) => descartar(tx, n, e['comision:desc'].id)));
  const antes = await contar(n);
  expect(await subirCobros(n, cobros)).toMatchObject({ repetida: true, resumen: { comisiones: 2 } });
  await subirCobros(n, [...cobros, { op: 'nuevo', bruto: 1_000 }]);
  expect(await contar(n)).toEqual({ ...antes, cobros: 4 });
  expect((await efectos(n))['comision:desc'].viva, 'lo descartado sigue descartado').toBe(false);
  await sinRegla(n, [['where not exists (select 1 from fijas k where k.clave = e.clave)', '']], (v) => expect(v, 'sin mirarlo, revive').toHaveProperty(['comision:desc']));

  await subirCobros(n, cobros.map((c) => ({ ...c, estado: 'refunded', devuelto: c.bruto })));
  e = await efectos(n);
  expect(Object.keys(e).sort()).toEqual(['comision:conf', 'comision:desc', 'comision:libre', 'devolucion:conf', 'devolucion:desc', 'devolucion:libre']);
  expect(e['comision:conf']).toMatchObject({ viva: true, asiento: expect.any(String) });
  expect(e['devolucion:conf'].aviso).toContain('La comisión ya estaba confirmada: si te la devolvieron, revertila.');
  expect(e['devolucion:libre'].aviso).toBe(`${FUDO} ${SIN_SALIDA}`);
  expect(e['comision:libre'].viva, 'la comisión que nadie tocó se retira').toBe(false);
  const foto = await contar(n);
  await enTransaccionDePrueba(async (tx) => {
    const huella = async () => (await tx`select md5(string_agg(p::text, '' order by id)) as p, (select count(*) from public.auditoria) as a from public.propuestas p where libro_id = ${n.libro}`)[0];
    const previa = await huella();
    await proponer(tx, n);
    expect(await huella(), 'volver a calcular no escribe nada').toEqual(previa);
  });
  // Control negativo: sin la marca única por efecto, repetir duplica.
  await enTransaccionDePrueba(async (tx) => {
    await tx`drop index public.propuestas_mp_cobro_unica`;
    await cambiar(tx, PROPONER, ['where not exists (select 1 from fijas k where k.clave = e.clave)', '']);
    await expect(tx.savepoint((sp) => proponer(sp, n))).rejects.toMatchObject({ code: '42P10' });
  });
  expect(await contar(n)).toEqual(foto);
}, 60_000);

test('la devolución que crece después de confirmada propone solo lo que falta', async () => {
  const n = await crearLibro();
  await subirCobros(n, [{ op: 'p', bruto: 8_000, devuelto: 3_000 }]);
  await conEstado(confirmar(n, [(await efectos(n))['devolucion:p'].id]), 201);
  await subirCobros(n, [{ op: 'p', bruto: 8_000, estado: 'refunded', devuelto: 8_000 }]);
  expect(Object.fromEntries(Object.entries(await vivas(n)).map(([k, v]) => [k, v[2]]))).toEqual({ 'devolucion:p': 3_000, 'devolucion.2:p': 5_000 });
});

test('fila 34 · Delivery usa su cuenta: pendiente se corrige; confirmado contra QR se propone reclasificar, de a una', async () => {
  const n = await crearLibro();
  await subirMovimientos(n, [['2026-11-03', LIQ, 'pendiente', 15_000], ['2026-11-04', LIQ, 'confirmado', 15_000]]);
  const previos = await movimientos(n);
  expect(previos.map((m) => m.contra)).toEqual(['QR', 'QR']);
  await conEstado(confirmar(n, [previos[1].propuesta]), 201);
  const cobros = ['pendiente', 'confirmado'].map((op): Cobro => ({ op, bruto: 20_000, mk: -5_000, meli: true }));
  expect((await subirCobros(n, cobros)).resumen).toMatchObject({ reclasificaciones: 1, cruzados: 2, comision_delivery_centavos: '1000000' });
  expect(await movimientos(n)).toMatchObject([{ propuesta: previos[0].propuesta, contra: 'Delivery', pendiente: true }, { contra: 'QR', pendiente: false }]);
  const [reclasificar, ...otras] = Object.entries(await vivas(n)).filter(([k]) => k.startsWith('reclasif'));
  expect(otras).toEqual([]);
  expect(reclasificar[1]).toEqual(['QR', 'Delivery', 15_000, '2026-11-04', 'de_a_una', 'El movimiento se había confirmado contra la cuenta de QR.']);
  await sinRegla(n, [["'mp_delivery_a_acreditar')::uuid else b.cuenta_acreditar_id end as liq", "'nada')::uuid else b.cuenta_acreditar_id end as liq"]],
    (v) => expect(v).not.toHaveProperty(['comision:pendiente']));
  await confirmarTodo(n);
  // Fudo no se cargó: las dos cuentas quedan con lo que entró y la comisión; en QR no queda nada de Delivery.
  expect(await saldos(n)).toMatchObject({ qr: 0, delivery: -40_000, disponible: 30_000, comisiones: 10_000 });
  await subirCobros(n, [...cobros, { op: 'otro', bruto: 10 }]);
  expect(Object.values(await vivas(n)).filter((v) => v[0] === 'QR'), 'no se propone dos veces').toHaveLength(1);
}, 60_000);

test('fila 34 · si el movimiento confirmado se revierte, ya no hay nada para reclasificar', async () => {
  const n = await crearLibro();
  await subirMovimientos(n, [['2026-11-04', LIQ, 'm', 15_000]]);
  await conEstado(confirmar(n, [(await movimientos(n))[0].propuesta]), 201);
  const asiento = (await conPostgres((bd) => bd<{ id: string }[]>`select id from public.asientos where libro_id = ${n.libro}`))[0].id;
  await conEstado(revertir(solicitud(dueno.token, `/asientos/${asiento}/reversa`, 'POST', { motivo: 'Cuenta equivocada de ejemplo' }), contexto(asiento)), 201);
  await subirCobros(n, [{ op: 'm', bruto: 20_000, mk: -5_000, meli: true }]);
  expect(Object.keys(await vivas(n))).toEqual(['comision:m']);
  await sinRegla(n, [['p_libro and r.revierte_a = p.asiento_id)', 'p_libro and false)']], (v) => expect(Object.keys(v)).toHaveLength(2));
});

const MOVS_35: Renglon[] = [['2026-11-03', LIQ, 'q1', 39_274], ['2026-11-03', LIQ, 'd1', 15_000], ['2026-11-03', LIQ, 'q2', 9_800], ['2026-11-05', DEV, 'q2', -9_800]];
const COBROS_35: Cobro[] = [{ op: 'q1', bruto: 40_000, mp: -726 }, { op: 'd1', bruto: 20_000, mk: -5_000, meli: true },
  { op: 'q2', bruto: 10_000, mp: -200, estado: 'refunded', devuelto: 10_000 }];
async function ventas35(n: Libro) {
  await subirFudo(n, [['2026-11-02', 'V1', 40_000, 'QR'], ['2026-11-02', 'V2', 10_000, 'QR'], ['2026-11-02', 'V3', 20_000, 'Delivery']]);
  await conEstado(confirmarResumenFudo(solicitud(dueno.token, `/libros/${n.libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-02' }), contexto(n.libro)), 200);
}

test('filas 35 y 36 · el caso completo deja en cero las dos cuentas a liquidar, en los dos órdenes, y los controles negativos lo rompen', async () => {
  const esperado = { qr: 0, delivery: 0, disponible: 54_274, ventas: 60_000, comisiones: 5_726 };
  const resultados = [];
  for (const orden of ['1→2', '2→1', '1→2 con el cobro aprobado antes']) {
    const n = await crearLibro();
    await ventas35(n);
    expect(await saldos(n)).toMatchObject({ qr: 50_000, delivery: 20_000, ventas: 70_000 });
    if (orden === '2→1') await subirCobros(n, COBROS_35);
    if (orden.startsWith('1→2 con')) await subirCobros(n, COBROS_35.map((c) => ({ ...c, estado: 'approved', devuelto: 0 })));
    await subirMovimientos(n, MOVS_35);
    if (orden !== '2→1') await subirCobros(n, COBROS_35);
    expect(await contar(n), orden).toMatchObject({ ventas: 3, asientos: 1 });
    resultados.push({ propuestas: await vivas(n), movimientos: (await movimientos(n)).map(({ op, contra, condicion }) => [op, contra, condicion]) });
    await confirmarTodo(n);
    expect(await saldos(n), orden).toEqual(esperado);
  }
  for (const r of resultados) expect(r).toEqual(resultados[0]);

  // Antes del paso 2, con los movimientos confirmados, entre las dos quedan 15.726 sin explicar.
  const n = await crearLibro();
  await ventas35(n);
  await subirMovimientos(n, MOVS_35.slice(0, 3));
  await confirmarTodo(n);
  await subirMovimientos(n, MOVS_35.slice(3), 64_074);
  const previo = await saldos(n);
  // La devolución (−9.800) espera conocer el cobro: sin ella, faltan 15.726 menos lo que todavía no volvió.
  expect(previo.qr + previo.delivery + 9_800).toBe(15_726);

  // Fila 36: si el paso 2 creara ventas serían 130.000; si la comisión saliera del disponible, 48.548.
  await enTransaccionDePrueba(async (tx) => {
    await enSql(tx, n, 'importar_ventas_mp', datosSql(n));
    const comisiones = Object.entries(await efectos(n, tx)).filter(([k, x]) => k.startsWith('comision') && x.viva).map(([, x]) => x.id);
    await tx`alter table public.propuestas disable trigger user`;
    await tx`update public.propuestas set cuenta_origen_id = ${n.a.disponible} where id = any(${comisiones})`;
    await tx`alter table public.propuestas enable trigger user`;
    await enSql(tx, n, 'confirmar_propuestas', { propuestas: comisiones });
    const mal = await saldos(n, tx);
    expect(mal.disponible - 9_800, 'la comisión sale del disponible').toBe(48_548);
    expect({ ...mal }).not.toMatchObject({ qr: 0, delivery: 0 });
  });
  await enTransaccionDePrueba(async (tx) => {
    // Como si cada cobro aprobado creara además su venta: 70.000 de Fudo más 60.000.
    await cambiar(tx, PROPONER, ["neto_centavos - bruto_centavos as monto, liq as origen, (v_cuentas->>'comisiones_venta')::uuid as contra",
      "bruto_centavos as monto, liq as origen, (v_cuentas->>'ventas_salon')::uuid as contra"]);
    await enSql(tx, n, 'importar_ventas_mp', datosSql(n));
    const ids = Object.entries(await efectos(n, tx)).filter(([k, x]) => k.startsWith('comision') && x.viva).map(([, x]) => x.id);
    await enSql(tx, n, 'confirmar_propuestas', { propuestas: ids });
    expect((await saldos(n, tx)).ventas).toBe(130_000);
  });
}, 120_000);

test('los cobros nuevos reevalúan los movimientos pendientes que nadie tocó, también las propinas', async () => {
  const n = await crearLibro();
  await subirMovimientos(n, [['2026-11-03', LIQ, 'c3', 9_900], ['2026-11-03', 'Transferencia recibida Café Propio Ejemplo', 'p3', 1_000], ['2026-11-04', LIQ, 'tocado', 15_000]]);
  await conPostgres((bd) => bd`update public.billeteras_mp set alias_propios = array['Café Propio Ejemplo'] where libro_id = ${n.libro}`);
  const tocado = (await movimientos(n))[2].propuesta;
  const [{ id: otra }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.cuentas where libro_id = ${n.libro} and codigo = '4.1.01'`);
  await conEstado(corregirPropuesta(solicitud(dueno.token, `/propuestas/${tocado}`, 'PATCH', { contrapartida_id: otra }), contexto(tocado)), 200);
  await subirCobros(n, [{ op: 'c3', bruto: 10_000, mp: -100, fecha: '2026-11-03' }, { op: 'tocado', bruto: 20_000, mk: -5_000, meli: true }]);
  expect(await movimientos(n)).toMatchObject([{ op: 'c3', contra: 'QR' }, { op: 'p3', condicion: 'de_a_una', propuesta: expect.any(String) }, { op: 'tocado', propuesta: tocado, contra: 'otra' }]);
  expect(await contar(n)).toMatchObject({ asientos: 0 });
});

async function descartar(tx: TransaccionPrueba, n: Libro, id: string) {
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
  await tx`reset role`;
  await tx`update public.propuestas set descartada = true, motivo_descarte = 'otro_motivo_de_ejemplo' where id = ${id} and libro_id = ${n.libro}`;
}
const datosSql = (n: Libro, cobros = COBROS_35, b = n.a) => ({
  billetera_id: b.id, nombre_archivo: 'cobros-354.csv', huella: sha(randomUUID()),
  filas: cobros.map((c, i) => {
    const creada = `${c.fecha ?? '2026-11-02'}T10:00:00-03:00`;
    const centavos = (x = 0) => String(x * 100);
    return { linea: i + 2, operacion_id: c.op, creada_en: creada, aprobada_en: creada, estado: c.estado ?? 'approved', tipo_operacion: 'regular_payment',
      bruto_centavos: centavos(c.bruto), comision_centavos: centavos(c.mp), marketplace_fee_centavos: centavos(c.mk), shipping_cost_centavos: '0', coupon_fee_centavos: '0', marketplace: c.meli ? 'MELI' : null,
      neto_centavos: centavos(c.bruto + (c.mp ?? 0) + (c.mk ?? 0)), devuelto_centavos: c.devuelto === null ? null : centavos(c.devuelto) };
  }),
});

test('una propuesta retirada por una subida nueva no se confirma, corrige ni descarta', async () => {
  const n = await crearLibro();
  await subirCobros(n, [{ op: 'r', bruto: 10_000, mp: -200 }]);
  const { id } = (await efectos(n))['comision:r'];
  await subirCobros(n, [{ op: 'r', bruto: 10_000, mp: -200, estado: 'refunded', devuelto: 10_000 }]);
  expect((await efectos(n))['comision:r'].viva).toBe(false);
  expect((await confirmar(n, [id])).status).toBe(409);
  const corregir = () => corregirPropuesta(solicitud(dueno.token, `/propuestas/${id}`, 'PATCH', { contrapartida_id: n.delivery }), contexto(id));
  expect((await corregir()).status).toBe(409);
  const mensaje = 'Esta propuesta cambió con la última subida.';
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => descartar(sp, n, id))).rejects.toMatchObject({ message: expect.stringContaining(mensaje) });
    // Control negativo: sin la guarda de #344, se toca.
    await tx`alter table public.propuestas disable trigger propuestas_reclasificada_no_se_toca`;
    await descartar(tx, n, id);
  });
  // Si el cobro vuelve a estar aprobado, es la misma propuesta.
  await subirCobros(n, [{ op: 'r', bruto: 10_000, mp: -200 }, { op: 'z', bruto: 1 }]);
  expect((await efectos(n))['comision:r']).toMatchObject({ id, viva: true });
});

test('permisos · 403 con solo lectura, 404 en libro ajeno, 400 con billetera de otro libro, la IA no importa y las funciones no se llaman directo', async () => {
  const [n, ajeno] = [await crearLibro(), await crearLibro()];
  const lector = await entrar(`lector-354-${randomUUID()}@example.com`, true);
  const contenido = csvCobros([{ op: 'x', bruto: 1_000, mp: -10 }]);
  expect((await pedirCobros(n, contenido, lector)).status, 'libro ajeno').toBe(404);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lector.id}) on conflict (id) do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${n.sujeto}, ${lector.id}, 'lectura', array['ver'])`;
  });
  expect((await pedirCobros(n, contenido, lector)).status, 'solo lectura').toBe(403);
  expect((await pedirCobros(n, contenido, dueno, ajeno.a)).status, 'billetera de otro libro').toBe(400);
  expect(await contar(n)).toMatchObject({ cobros: 0, propuestas: 0 });
  await subirCobros(ajeno, COBROS_35);
  const antes = await efectos(ajeno);
  await subirCobros(n, [{ op: 'q1', bruto: 40_000, mp: -900 }]);
  const { id } = (await efectos(n))['comision:q1'];
  expect((await confirmar(n, [id], lector)).status, 'solo lectura no confirma').toBe(403);
  expect(await efectos(ajeno), 'la misma operación en otro libro no se mezcla').toEqual(antes);
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint(async (sp) => {
      await comoUsuarioSQL(sp, dueno.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: randomUUID() });
      await sp`select public.ejecutar_comando(${randomUUID()}::uuid, 'importar_ventas_mp', ${JSON.stringify({ libro_id: n.libro, ...datosSql(n) })}::text::jsonb)`;
    })).rejects.toMatchObject({ code: '42501' });
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    for (const llamada of [`proponer_cobros_mp('${n.libro}')`, `primer_dia_abierto('${n.libro}', '2026-11-01')`, `conteos_cobros_mp('${n.libro}', '${n.a.id}', '[]')`, `trae_detalle_mp('{}')`]) {
      await expect(tx.savepoint((sp) => sp.unsafe(`select finperz_privado.${llamada}`)), llamada).rejects.toMatchObject({ code: '42501' });
    }
  });
}, 60_000);

test('el libro se toma desde el principio y dos subidas a la vez no duplican', async () => {
  const n = await crearLibro();
  await Promise.all([subirCobros(n, COBROS_35), subirCobros(n, COBROS_35.slice(0, 2)), subirMovimientos(n, MOVS_35)]);
  expect(Object.keys(await vivas(n))).toEqual(['comision:d1', 'comision:q1', 'devolucion:q2']);
  await conPostgres((otro) => otro.begin(async (tomado) => {
    await tomado`select 1 from public.libros where id = ${n.libro} for no key update`;
    await enTransaccionDePrueba(async (tx) => {
      await tx`set local lock_timeout = '1s'`;
      const nuevo = datosSql(n, [{ op: 'nuevo', bruto: 100, mp: -1 }]);
      await expect(tx.savepoint((sp) => enSql(sp, n, 'importar_ventas_mp', nuevo))).rejects.toMatchObject({ code: '55P03' });
      await cambiar(tx, IMPORTAR, ["public.tiene_permiso(sujeto_id, 'ver') for no key update;", "public.tiene_permiso(sujeto_id, 'ver');"]);
      expect(await enSql(tx, n, 'importar_ventas_mp', nuevo), 'sin tomarlo pasa de largo').toMatchObject({ insertadas: 1 });
    });
  }));
}, 60_000);

test('un cobro relacionado con un movimiento no cambia de id, libro ni billetera', async () => {
  const n = await crearLibro();
  await subirCobros(n, [{ op: 'c3', bruto: 10_000, fecha: '2026-11-03' }]);
  await conPostgres((bd) => bd`update public.billeteras_mp set alias_propios = array['Café Propio Ejemplo'] where libro_id = ${n.libro}`);
  await subirMovimientos(n, [['2026-11-03', 'Transferencia recibida Café Propio Ejemplo', 'p3', 1_000]]);
  await enTransaccionDePrueba(async (tx) => {
    for (const cambio of [`id = gen_random_uuid()`, `billetera_mp_id = '${n.b.id}'`, `libro_id = gen_random_uuid()`]) {
      const editar = (sp: TransaccionPrueba) => sp.unsafe(`update public.ventas_pasarela set ${cambio} where libro_id = '${n.libro}'`);
      await expect(tx.savepoint(editar), cambio).rejects.toMatchObject({ message: expect.stringContaining('no se puede borrar ni cambiar de libro o billetera') });
    }
    // Lo demás se sigue actualizando, y sin la guarda el cambio de billetera entra.
    await tx`update public.ventas_pasarela set estado = 'refunded' where libro_id = ${n.libro}`;
    await tx`alter table public.ventas_pasarela disable trigger ventas_pasarela_relacionada_fija`;
    await tx`update public.ventas_pasarela set billetera_mp_id = ${n.b.id} where libro_id = ${n.libro}`;
  });
});

test('un socio sin lugar en el plan no deja sin cuenta a los demás', async () => {
  const persona = await entrar(`socia-354-${randomUUID()}@example.com`, true);
  await conEstado(vos(solicitud(persona.token, '/cuestionario/vos', 'POST', { nombre: 'Persona Ejemplo' })), 200);
  await conEstado(finanzas(solicitud(persona.token, '/cuestionario/finanzas', 'POST', { lleva_finanzas_personales: false, uso_mixto: [] })), 200);
  const { libro_id: libro, sujeto_id: sujeto } = await conEstado(negocio(solicitud(persona.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Café Inventado', tipo_negocio: 'servicios', lleva_negocio: true, datos_fiscales: 'despues', forma: 'srl',
    socios: [{ nombre: 'Socia Ejemplo', cuit: '20-12345678-6', porcentaje: '60' }, { nombre: 'Otro Socio Ejemplo', cuit: '20-11111111-2', porcentaje: '40' }],
  })), 200);
  await conEstado(guardarEstructura(solicitud(persona.token, `/sujetos/${sujeto}/estructura`, 'PUT', { estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } }), contexto(sujeto)), 200);
  await conEstado(guardarMapa(solicitud(persona.token, `/libros/${libro}/mapa`, 'PUT', {}), contexto(libro)), 200);
  await conEstado(fijarArranque(solicitud(persona.token, `/libros/${libro}/fecha-arranque`, 'PUT', { fecha_arranque: '2026-11-01' }), contexto(libro)), 200);
  await conPostgres((bd) => bd`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    select libro_id, id, codigo || '.50', 'Préstamo inventado', tipo, naturaleza, 'ARS' from public.cuentas where libro_id = ${libro} and rol = 'socios'`);
  const par = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'Sur Ejemplo', moneda: 'ARS', cobra_qr_point: true }), contexto(libro)), 201);
  const filas = ['Socia Ejemplo', 'Otro Socio Ejemplo'].map((nombre, i) => ({ linea: 5 + i, fecha: '2026-11-03',
    tipo_transaccion: `Transferencia enviada ${nombre}`, operacion_mp_id: `s${i}`, monto_neto_centavos: '-100' }));
  const probar = (corte: boolean) => enTransaccionDePrueba(async (tx) => {
    // El código de la primera ya está ocupado y no se le busca otro.
    await cambiar(tx, 'finperz_privado.asegurar_subcuenta_persona(uuid,text,uuid,uuid)',
      ["if p_rol_padre = 'socios' and exists (select 1 from public.cuentas where libro_id = p_libro and codigo = v_codigo) then", 'if false then']);
    // Control negativo: si el error de un socio corta el resto, el segundo también queda a revisar.
    if (corte) await cambiar(tx, 'finperz_privado.reevaluar_movimientos_mp(uuid)', ['null; -- Rubro lleno', 'exit; -- Rubro lleno']);
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`select public.ejecutar_comando(${randomUUID()}::uuid, 'importar_movimientos_mp', ${JSON.stringify({ libro_id: libro, billetera_id: par.billetera_mp.id,
      nombre_archivo: 'x.csv', huella: sha('354'), filas, resumen: { saldo_inicial_centavos: '200', creditos_centavos: '0', debitos_centavos: '-200', saldo_final_centavos: '0' },
    })}::text::jsonb)`;
    await tx`reset role`;
    const estados = await tx`select condicion from public.movimientos_mp where libro_id = ${libro} order by linea`;
    expect(estados.map((e) => e.condicion)).toEqual(['revisar', corte ? 'revisar' : 'lista']);
  });
  await probar(false);
  await probar(true);
}, 60_000);

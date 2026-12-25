// #344 · Relaciona los movimientos de Mercado Pago con lo que el libro ya conoce.
// Todos los datos son inventados (Café Ejemplo, billeteras Sur A y Sur B, noviembre de 2026).
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as revertir } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarMovimientos } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/movimientos/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as noEsPropina } from '../../apps/web/app/api/v1/libros/[id]/propuestas/[propuestaId]/no-es-propina/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { PUT as guardarMapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { PUT as fijarArranque } from '../../apps/web/app/api/v1/libros/[id]/fecha-arranque/route';
import { PUT as guardarEstructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

/** [día de noviembre (31 es el 1/12), tipo, operación, importe en centavos] */
type Renglon = [number, string, string, number];
type Billetera = { id: string; disponible: string; acreditar: string };
type Libro = { libro: string; a: Billetera; b: Billetera; persona: Sesion };
type Cobro = [op: string, bruto: number, datos?: { estado?: string; tipo?: string; dia?: number; hora?: string; aprobada?: string }];
type Fudo = [dia: number, importe: number, medio: string];

const LIQ = 'Liquidación de dinero';
const RECIBIDA = 'Transferencia recibida Café Propio Ejemplo';
const ENVIADA = 'Transferencia enviada Café Propio Ejemplo';
const MOTOR = 'finperz_privado.reevaluar_movimientos_mp(uuid)';
const SIN_ACREDITAR = 'El cobro todavía no figura acreditado.';
let dueno: Sesion;

const pesos = (centavos: number) => (centavos / 100).toFixed(2).replace('.', ',');
const suma = (filas: Renglon[]) => filas.reduce((total, [, , , importe]) => total + importe, 0);
const dia = (n: number) => String(n).padStart(2, '0');
const fechaCsv = (n: number) => n > 30 ? `${dia(n - 30)}-12-2026` : `${dia(n)}-11-2026`;
const sha = (texto: string) => createHash('sha256').update(texto).digest('hex');

function csv(filas: Renglon[], inicial = 0) {
  let saldo = inicial;
  const creditos = suma(filas.filter(([, , , i]) => i > 0));
  return ['INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
    [inicial, creditos, suma(filas) - creditos, inicial + suma(filas)].map(pesos).join(';'), '',
    'RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE',
    ...filas.map(([d, tipo, op, importe]) => [fechaCsv(d), tipo, op, pesos(importe), pesos(saldo += importe)].join(';'))].join('\n');
}

const alta = (persona: Sesion, libro: string, tipo_cuenta: string, nombre: string, mas: object = {}) => conEstado(altaPorTipo(
  solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', { tipo_cuenta, nombre, moneda: 'ARS', ...mas }), contexto(libro)), 201);

/** Subcuenta de Proveedores: su alta por la pantalla todavía no está habilitada. */
const proveedor = (n: Libro, nombre: string) => conPostgres((bd) => bd`
  insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
  select libro_id, id, codigo || '.' || (50 + (select count(*) from public.cuentas h where h.padre_id = c.id)), ${nombre}, tipo, naturaleza, 'ARS'
  from public.cuentas c where libro_id = ${n.libro} and rol = 'proveedores'`);

async function conBilleteras(persona: Sesion, libro: string): Promise<Libro> {
  const billetera = async (nombre: string) => {
    const par = await alta(persona, libro, 'billetera_mp', nombre, { cobra_qr_point: true });
    return { id: par.billetera_mp.id, disponible: par.cuenta_disponible.id, acreditar: par.cuenta_acreditar.id } as Billetera;
  };
  const n = { libro, persona, a: await billetera('Sur A Ejemplo'), b: await billetera('Sur B Ejemplo') };
  await conPostgres((bd) => bd`update public.billeteras_mp set alias_propios = array['CAFÉ  propio ejemplo'] where libro_id = ${libro}`);
  for (const [nombre, cuenta] of [['Transferencia A', n.a.disponible], ['Transferencia B', n.b.disponible]]) {
    await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
      nombre, tipo_destino: 'cuenta', cuenta_id: cuenta, canal: 'salon',
    }), contexto(libro)), 200);
  }
  return n;
}

async function crearLibro(nombre = `Café Ejemplo 344 ${randomUUID().slice(0, 8)}`): Promise<Libro> {
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'A de prueba', desde: '2026-11-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
  const libro = libros.find((l: { nombre: string }) => l.nombre === 'Negocio').id as string;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  return conBilleteras(dueno, libro);
}

const pedir = (n: Libro, b: Billetera, filas: Renglon[], inicial = 0, sesion = n.persona) => importarMovimientos(
  solicitud(sesion.token, `/libros/${n.libro}/importaciones/mercado-pago/movimientos`, 'POST', {
    billetera_id: b.id, nombre_archivo: 'movimientos-344.csv', contenido: csv(filas, inicial),
  }), contexto(n.libro));
const importar = (n: Libro, b: Billetera, filas: Renglon[], inicial = 0) => conEstado(pedir(n, b, filas, inicial), 201);

async function enSql(tx: TransaccionPrueba, n: Libro, operacion: string, datos: object) {
  await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify({ libro_id: n.libro, ...datos })}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}
const guardar = (n: Libro, operacion: string, datos: object) => conPostgres((bd) => bd.begin((tx) => enSql(tx, n, operacion, datos)));

const datosCobros = (b: Billetera, cobros: Cobro[]) => ({
  billetera_id: b.id, nombre_archivo: 'cobros-344.csv', huella: sha(randomUUID()),
  filas: cobros.map(([op, bruto, d = {}], i) => {
    const creada = `2026-11-${dia(d.dia ?? 2)}T${d.hora ?? '10:00:00'}-03:00`;
    return {
      linea: i + 2, operacion_id: op, creada_en: creada, aprobada_en: d.aprobada ?? (d.estado ? null : creada), liberada_en: null,
      estado: d.estado ?? 'approved', tipo_operacion: d.tipo ?? 'regular_payment', bruto_centavos: String(bruto), comision_centavos: '0',
      neto_centavos: String(bruto), devuelto_centavos: '0',
    };
  }),
});
const subirCobros = (n: Libro, b: Billetera, cobros: Cobro[]) => guardar(n, 'importar_ventas_mp', datosCobros(b, cobros));

const datosFudo = (filas: Fudo[]) => ({
  formato: 'fudo_gastos', nombre_archivo: 'gastos-344.xlsx', huella: sha(randomUUID()),
  filas: filas.map(([d, importe, medio], i) => ({
    linea: i + 2, fecha: `2026-11-${dia(d)}`, concepto: `Gasto de ejemplo ${i}`, sentido: 'salida', importe: String(importe), propina: '0',
    medio_pago: medio, tipo_movimiento: 'gasto', venta_id: `G-${randomUUID().slice(0, 8)}`, canal_origen: null, detalle: {}, requiere_ia: false,
  })),
});
const subirFudo = (n: Libro, filas: Fudo[]) => guardar(n, 'importar_fudo', datosFudo(filas));

type Estado = {
  condicion: string; aviso: string | null; propuesta: string | null; debe: string | null; haber: string | null; importe: string | null;
  cobro: string | null; par: string | null; estado_r1: string; tipo: string | null;
};
/** Cómo quedó cada movimiento, por operación, con las cuentas que mueve su propuesta. */
async function estado(n: Libro, tx?: TransaccionPrueba): Promise<Record<string, Estado>> {
  const leer = (bd: TransaccionPrueba) => bd<(Estado & { op: string })[]>`
    select m.operacion_mp_id as op, m.condicion, m.aviso, m.propuesta_id as propuesta, m.estado_r1, p.importe::text, p.fudo_tipo as tipo,
      case p.sentido when 'entrada' then p.cuenta_origen_id else p.contrapartida_id end as debe,
      case p.sentido when 'entrada' then p.contrapartida_id else p.cuenta_origen_id end as haber,
      v.operacion_id as cobro, o.operacion_mp_id as par
    from public.movimientos_mp m left join public.propuestas p on p.id = m.propuesta_id
    left join public.ventas_pasarela v on v.id = m.venta_pasarela_id left join public.movimientos_mp o on o.id = m.par_traspaso_id
    where m.libro_id = ${n.libro}`;
  const filas = tx ? await leer(tx) : await conPostgres((bd) => bd.begin((t) => leer(t)));
  return Object.fromEntries(filas.map(({ op, ...resto }) => [op, resto]));
}

const contar = (n: Libro) => conPostgres(async (bd) => (await bd<Record<string, number>[]>`
  select (select count(*)::int from public.propuestas where libro_id = ${n.libro} and importacion_id in
      (select id from public.importaciones where formato = 'mercado_pago_movimientos') and not descartada) as propuestas,
    (select count(*)::int from public.ventas_pasarela where libro_id = ${n.libro}) as cobros,
    (select count(*)::int from public.propuestas where libro_id = ${n.libro} and fudo_tipo = 'venta') as ventas,
    (select count(*)::int from public.asientos where libro_id = ${n.libro}) as asientos`)[0]);

const cuenta = async (n: Libro, codigo: string) => conPostgres(async (bd) => (await bd<{ id: string }[]>`
  select id from public.cuentas where libro_id = ${n.libro} and codigo = ${codigo}`)[0]?.id);

const noEs = (n: Libro, propuesta: string, respuesta: 'era_venta' | 'era_otra_cosa' | 'no_se' = 'no_se', cuenta_id?: string) => noEsPropina(
  solicitud(n.persona.token, `/libros/${n.libro}/propuestas/${propuesta}/no-es-propina`, 'POST',
    { respuesta, ...(cuenta_id ? { cuenta_id } : {}) }),
  { params: Promise.resolve({ id: n.libro, propuestaId: propuesta }) });
const corregir = (n: Libro, propuesta: string, datos: object) => corregirPropuesta(
  solicitud(n.persona.token, `/propuestas/${propuesta}`, 'PATCH', datos), contexto(propuesta));
/** Noviembre queda aprobado sin pasar por el recorrido del cierre, que no es lo que se prueba acá. */
async function aprobarNoviembre(tx: TransaccionPrueba, n: Libro) {
  await tx`alter table public.periodos disable trigger user`;
  await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
    values (${n.libro}, '2026-11-01', 'ok', ${n.persona.id}, 'persona', 'api', ${n.persona.id}, 'Dueño de Ejemplo', now())`;
  await tx`set constraints all immediate`;
  await tx`alter table public.periodos enable trigger user`;
}

const confirmar = (n: Libro, ...propuestas: (string | null)[]) => confirmarPropuestas(
  solicitud(n.persona.token, `/libros/${n.libro}/propuestas/confirmacion`, 'POST', { propuestas }), contexto(n.libro));

async function cambiar(tx: TransaccionPrueba, de: string, a: string, funcion = MOTOR) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${funcion}::regprocedure) as def`;
  expect(def.split(de), de).toHaveLength(2);
  await tx.unsafe(def.replace(de, a));
}
async function reevaluar(tx: TransaccionPrueba, n: Libro) {
  await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
  await tx`reset role`;
  await tx`select finperz_privado.reevaluar_movimientos_mp(${n.libro}::uuid)`;
}
/** Control negativo: con la guarda cambiada, el resultado que la prueba exige deja de darse. */
const sinGuarda = (n: Libro, de: string, a: string, mirar: (e: Record<string, Estado>) => void) => enTransaccionDePrueba(async (tx) => {
  await cambiar(tx, de, a);
  await reevaluar(tx, n);
  mirar(await estado(n, tx));
});

const revisar = { condicion: 'revisar', propuesta: null };

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-344-${randomUUID()}@example.com`, true);
}, 60_000);
afterAll(liberarMotor);

test('Fudo · lo ya cargado queda cruzado sin propuesta; con más de un candidato, de a una y con aviso', async () => {
  const n = await crearLibro();
  await subirFudo(n, [[3, 800_000, 'Transferencia A'], [4, 500_000, 'Transferencia A'], [5, 700_000, 'Transferencia A'], [5, 700_000, 'Transferencia A'],
    [6, 900_000, 'Transferencia B'], [7, 300_000, 'Transferencia A']]);
  await proveedor(n, 'Distribuidora Ejemplo');
  const r = await importar(n, n.a, [
    [3, 'Transferencia enviada Distribuidora Ejemplo', '101', -800_000], // uno y uno
    [4, 'Pago inventado', '102', -500_000], [4, 'Pago inventado', '103', -500_000], // dos movimientos para un gasto
    [5, 'Transferencia enviada Distribuidora Ejemplo', '104', -700_000], // dos gastos para un movimiento
    [6, 'Pago inventado', '105', -900_000], // el gasto salió de la otra billetera
    [8, 'Pago inventado', '106', -300_000], // otro día
    [7, 'Pago inventado', '107', -300_001], // otro importe
    [7, LIQ, '108', 300_000], // otro sentido
  ]);
  const e = await estado(n);
  expect(e['101']).toMatchObject({ condicion: 'cruzada', propuesta: null, aviso: 'Ya estaba cargado por Fudo.' });
  for (const op of ['102', '103', '104']) {
    expect(e[op], op).toMatchObject({ condicion: 'de_a_una', aviso: expect.stringContaining('Posible duplicado'), propuesta: expect.any(String) });
  }
  expect((await confirmar(n, e['102'].propuesta)).status, 'sin cuenta elegida no se confirma').toBe(400);
  for (const op of ['105', '106', '107']) expect(e[op], op).toMatchObject(revisar);
  expect(e['108']).toMatchObject({ condicion: 'lista' });
  expect(r).toMatchObject({ ya_en_fudo: 1, propuestas: 4, resumen: { propuestas: 4, a_revisar: 3 } });

  // Al revés, primero Mercado Pago y después Fudo: la propuesta que ya estaba se retira.
  const m = await crearLibro();
  await importar(m, m.a, [[3, LIQ, '101', 800_000], [3, 'Retención IIBB Ejemplo', '109', -800_000]]);
  expect((await estado(m))['109'].condicion).toBe('de_a_una');
  await subirFudo(m, [[3, 800_000, 'Transferencia A']]);
  expect((await estado(m))['109']).toMatchObject({ condicion: 'cruzada', propuesta: null });
  expect(await contar(m)).toMatchObject({ propuestas: 1, asientos: 0 });

  // Controles negativos: sin el cruce se propone lo que Fudo ya cargó; sin exigir uno y uno, se da por cargado lo dudoso.
  await sinGuarda(n, "p.fudo_tipo <> 'propina_mp'", 'false', (x) => expect(x['101'].condicion).toBe('lista'));
  await sinGuarda(n, 'count(*) = 1 and (select count(*) from public.movimientos_mp o where o.libro_id = p_libro', 'true or (select count(*) from public.movimientos_mp o where o.libro_id = p_libro',
    (x) => expect([x['102'].condicion, x['104'].condicion]).toEqual(['cruzada', 'cruzada']));
}, 60_000);

test('Fudo · un gasto confirmado y revertido ya no da por cargado el movimiento', async () => {
  const n = await crearLibro();
  await subirFudo(n, [[3, 800_000, 'Transferencia A']]);
  const [gasto] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.propuestas where libro_id = ${n.libro}`);
  await conEstado(corregir(n, gasto.id, { contrapartida_id: await conPostgres(async (bd) => (await bd<{ id: string }[]>`select id from public.cuentas
    where libro_id = ${n.libro} and tipo = 'egreso' and imputable and activa and rol is null order by codigo limit 1`)[0].id) }), 200);
  await conEstado(confirmar(n, gasto.id), 201);
  await importar(n, n.a, [[3, 'Retención IIBB Ejemplo', '111', -800_000]], 5_000_000);
  expect((await estado(n))['111'], 'confirmado sigue contando').toMatchObject({ condicion: 'cruzada', propuesta: null });
  const [{ asiento }] = await conPostgres((bd) => bd<{ asiento: string }[]>`select asiento_id as asiento from public.propuestas where id = ${gasto.id}`);
  await conEstado(revertir(solicitud(n.persona.token, `/asientos/${asiento}/reversa`, 'POST', {}), contexto(asiento)), 201);
  await importar(n, n.a, [[9, LIQ, '112', 100]]);
  expect((await estado(n))['111']).toMatchObject({ condicion: 'de_a_una', propuesta: expect.any(String), importe: '800000' });
  await sinGuarda(n, 'r.revierte_a = p.asiento_id', 'false', (x) => expect(x['111'], 'sin mirar la reversa, el gasto falta sin aviso')
    .toMatchObject({ condicion: 'cruzada', propuesta: null }));
}, 60_000);

test('pase · con el mes de una punta aprobado, otra subida no lo rompe y se puede confirmar', async () => {
  const n = await crearLibro();
  await importar(n, n.b, [[30, ENVIADA, '321', -1_000_000]], 5_000_000);
  await importar(n, n.a, [[31, RECIBIDA, '221', 1_000_000]]);
  const antes = await estado(n);
  expect(antes['221']).toMatchObject({ condicion: 'lista', par: '321', propuesta: expect.any(String) });
  expect(antes['321']).toMatchObject({ condicion: 'lista', par: '221', propuesta: antes['221'].propuesta });
  await conPostgres((bd) => bd.begin((tx) => aprobarNoviembre(tx, n)));
  await importar(n, n.a, [[32, LIQ, '222', 100]], 1_000_000);
  const { 221: entrada, 321: salida } = await estado(n);
  expect({ 221: entrada, 321: salida }).toEqual(antes);
  await sinGuarda(n, 'y.id in (m.id, m.par_traspaso_id)', 'y.id = m.id', (x) => expect(x['221'], 'mirando solo su mes').toMatchObject(revisar));
  await conEstado(confirmar(n, antes['221'].propuesta), 201);
}, 60_000);

test('pase · una sola propuesta por par; sin el otro extracto o con varios pares, a revisar', async () => {
  const n = await crearLibro();
  await importar(n, n.a, [[3, RECIBIDA, '201', 1_000_000], [5, RECIBIDA, '202', 400_000], [9, RECIBIDA, '203', 600_000], [12, RECIBIDA, '204', 50_000]]);
  expect((await estado(n))['201'], 'falta el otro extracto').toMatchObject(revisar);
  const r = await importar(n, n.b, [[4, ENVIADA, '301', -1_000_000], [5, ENVIADA, '302', -400_000], [5, 'Transferencia enviada', '303', -400_000],
    [11, ENVIADA, '304', -600_000], [12, 'Transferencia enviada Persona Ejemplo', '305', -50_000]], 9_000_000);
  const e = await estado(n);
  expect(e['201']).toMatchObject({ condicion: 'lista', debe: n.a.disponible, haber: n.b.disponible, importe: '1000000', par: '301' });
  expect(e['301']).toMatchObject({ condicion: 'lista', propuesta: e['201'].propuesta, par: '201' });
  for (const op of ['202', '302', '303']) expect(e[op], op).toMatchObject({ ...revisar, aviso: 'Hay más de un pase posible entre tus cuentas.', par: null });
  for (const op of ['203', '304', '204', '305']) expect(e[op], `${op}: dos días de diferencia o un tercero`).toMatchObject(revisar);
  expect(r).toMatchObject({ traspasos: 1 });
  expect(await contar(n)).toMatchObject({ propuestas: 1, asientos: 0 });
  await conEstado(confirmar(n, e['201'].propuesta), 201);
  expect(await contar(n)).toMatchObject({ asientos: 1 });

  await sinGuarda(n, 'count(*) over (partition by e.id) = 1 and count(*) over (partition by s.id) = 1 as unico', 'true as unico',
    (x) => expect(x['202'].condicion, 'sin exigir par único').toBe('lista'));
  await sinGuarda(n, 'and (s.propio or s.nombre = \'\')', '', (x) => expect(x['204'].condicion, 'sin mirar a quién fue').toBe('lista'));
}, 60_000);

test('propina · el renglón anterior o el único cobro sin acreditar del día; ante la duda, a revisar', async () => {
  // Cada caso va en su día: el cobro, los renglones y qué se espera de la transferencia.
  const n = await crearLibro();
  await subirCobros(n, n.a, [
    ['c2', 1_200_000, { dia: 2 }], ['c3', 1_200_000, { dia: 3 }], ['c4a', 1_200_000, { dia: 4 }], ['c4b', 1_000_000, { dia: 4 }],
    ['c5', 1_200_000, { dia: 5 }], ['c6', 4_000_000, { dia: 6 }], ['c9', 1_200_000, { dia: 9 }],
    ['c10', 1_200_000, { dia: 10, estado: 'refunded' }], ['c11', 1_200_000, { dia: 11, tipo: 'account_fund' }],
    ['c12', 1_200_000, { dia: 12 }], ['c13', 1_200_000, { dia: 13 }], ['c14', 1_200_000, { dia: 14 }], ['c14b', 1_500_000, { dia: 14 }],
    ['c15', 1_200_000, { dia: 15, hora: '23:30:00' }], ['c16', 1_200_000, { dia: 16 }], ['t17', 120_000, { dia: 17 }], ['c17', 1_200_000, { dia: 17 }],
    ['c18', 1_200_000, { dia: 18 }], ['c19', 1_200_000, { dia: 19 }], ['c20', 1_200_005, { dia: 20 }], ['c21', 1_200_006, { dia: 21 }],
  ]);
  await importar(n, n.a, [
    [2, LIQ, 'c2', 1_200_000], [2, RECIBIDA, 'p2', 120_000], // justo después del cobro
    [3, RECIBIDA, 'p3', 120_000], // cobro sin acreditar
    [4, RECIBIDA, 'p4', 120_000], // dos cobros posibles (10 % y 12 %)
    [5, LIQ, 'c5', 1_200_000], [5, 'Rendimientos', 'r5', 100], [5, RECIBIDA, 'p5', 120_000], // con un renglón en el medio
    [8, 'Propina', 'p8', 400_000], // dos días después
    [9, RECIBIDA, 'p9', 120_000], [9, RECIBIDA, 'q9', 144_000], // dos transferencias para el mismo cobro
    [10, RECIBIDA, 'p10', 120_000], [11, RECIBIDA, 'p11', 120_000], // devuelto y carga de saldo
    [12, 'Transferencia recibida Persona Ejemplo', 'p12', 120_000], // un tercero, sin la palabra «Propina»
    [13, 'Transferencia recibida Propina', 'p13', 96_000], // con la palabra y el 8 %
    [14, LIQ, 'c14', 1_200_000], [14, RECIBIDA, 'p14', 120_000], // manda el anterior, aunque haya otro que cumpla (8 %)
    [15, RECIBIDA, 'p15', 120_000], // 23:30 de acá es el mismo día
    [16, RECIBIDA, 'p16', 120_001], // un centavo de más
    [20, RECIBIDA, 'p20', 120_000], [21, RECIBIDA, 'p21', 120_000], // el borde: medio centavo sí, un poco más no
    [17, RECIBIDA, 't17', 120_000], // su operación está en Cobros
    [18, 'Propina', 'p18', -120_000], // plata que sale
    [19, LIQ, 'c19', 1_200_000], [19, 'Devolución de dinero', 'c19', -1_200_000], [19, RECIBIDA, 'p19', 120_000], // el anterior es la devolución
  ]);
  const e = await estado(n);
  const propinas = await cuenta(n, '2.1.06.01');
  const propuesta = (op: string, cobro: string, aviso: string | null, importe = '120000') => expect(e[op], op).toMatchObject({
    condicion: 'de_a_una', aviso, cobro, tipo: 'propina_mp', importe, debe: n.a.disponible, haber: propinas });
  propuesta('p2', 'c2', null);
  propuesta('p3', 'c3', SIN_ACREDITAR);
  propuesta('p13', 'c13', SIN_ACREDITAR, '96000');
  propuesta('p14', 'c14', null);
  propuesta('p15', 'c15', SIN_ACREDITAR);
  propuesta('p20', 'c20', SIN_ACREDITAR);
  for (const op of ['p4', 'p5', 'p8', 'p9', 'q9', 'p10', 'p11', 'p12', 'p16', 't17', 'p18', 'p19', 'p21']) expect(e[op], op).toMatchObject(revisar);
  expect(await contar(n)).toMatchObject({ asientos: 0, ventas: 0 });

  // Una vez confirmada, el cobro ya tiene su propina: otra transferencia igual queda a revisar.
  await conEstado(confirmar(n, e.p3.propuesta), 201);
  expect((await confirmar(n, e.p3.propuesta)).status, 'se confirma una sola vez').toBe(409);
  await importar(n, n.a, [[3, RECIBIDA, 'otra3', 144_000]], 77);
  expect((await estado(n)).otra3).toMatchObject(revisar);

  await sinGuarda(n, 'count(*) over (partition by id) = 1 and count(*) over (partition by cobro) = 1 as unica', 'true as unica',
    (x) => expect([x.p4.condicion, x.p9.condicion, x.q9.condicion]).toEqual(['de_a_una', 'de_a_una', 'de_a_una']));
  await sinGuarda(n, 'not acreditado and not exists', 'not exists', (x) => expect(x.p5.condicion, 'sin mirar si ya se acreditó').toBe('de_a_una'));
  await sinGuarda(n, "and v.estado = 'approved'", '', (x) => expect(x.p10.condicion).toBe('de_a_una'));
  await sinGuarda(n, "and v.tipo_operacion is distinct from 'account_fund'", '', (x) => expect(x.p11.condicion).toBe('de_a_una'));
}, 60_000);

test('nombres conocidos · nombre completo idéntico y único entre banco, titular y proveedor', async () => {
  const n = await crearLibro('Café Propio Ejemplo');
  await conPostgres((bd) => bd`insert into public.beneficiarios_retiros (sujeto_id, orden, nombre)
    select sujeto_id, 0, 'Titular Ejemplo' from public.libros where id = ${n.libro}
    on conflict (sujeto_id, orden) do update set nombre = excluded.nombre`);
  const particular = await conPostgres(async (bd) => (await bd<{ id: string }[]>`
    select (finperz_privado.asegurar_subcuenta_persona(${n.libro}, 'cuentas_particulares', null, b.id)).id from public.beneficiarios_retiros b
    join public.libros l on l.sujeto_id = b.sujeto_id where l.id = ${n.libro} and b.orden = 0`)[0].id);
  await proveedor(n, 'Distribuidora Ejemplo');
  await proveedor(n, 'Banco Ejemplo');
  await proveedor(n, 'Café Propio Ejemplo');
  await alta(dueno, n.libro, 'bancos', 'Banco Ejemplo');
  await alta(dueno, n.libro, 'bancos', 'Banco Único Ejemplo');
  const id = async (nombre: string) => conPostgres(async (bd) => (await bd<{ id: string }[]>`
    select id from public.cuentas where libro_id = ${n.libro} and nombre = ${nombre}`)[0].id);
  const enviada = (nombre: string) => `Transferencia enviada ${nombre}`;
  await importar(n, n.a, [
    [3, enviada('DISTRIBUIDORA   ejemplo'), '401', -2_500_000], [3, enviada('Distribuidora'), '402', -100],
    [3, enviada('Distribuidora Ejemplo SA'), '403', -100], [3, enviada('Banco Ejemplo'), '404', -3_000_000],
    [3, enviada('Banco Unico Ejemplo'), '405', -4_000_000], [3, enviada('Titular Ejemplo'), '406', -2_000_000],
    [3, enviada('Café Propio Ejemplo'), '407', -100], [3, 'Transferencia recibida Distribuidora Ejemplo', '408', 100],
    [3, 'Pago Distribuidora Ejemplo', '409', -100], [3, enviada('Sur B Ejemplo'), '410', -100], [3, enviada('Persona Ejemplo'), '411', -100],
  ], 90_000_000);
  const e = await estado(n);
  const esperadas = { 401: await id('Distribuidora Ejemplo'), 405: await id('Banco Único Ejemplo'), 406: particular };
  for (const [op, debe] of Object.entries(esperadas)) expect(e[op], op).toMatchObject({ condicion: 'lista', debe, haber: n.a.disponible, aviso: null });
  for (const op of ['402', '403', '404', '407', '408', '409', '410', '411']) expect(e[op], op).toMatchObject(revisar);

  await sinGuarda(n, 'group by n.nombre having count(*) = 1', 'group by n.nombre', (x) => expect(x['404'].condicion).toBe('lista'));
  await sinGuarda(n, 'and not l.propio', '', (x) => expect(x['407'].condicion, 'el propio negocio').toBe('lista'));
  // Una cuenta que se desactiva deja de proponerse.
  await enTransaccionDePrueba(async (tx) => {
    await tx`update public.cuentas set activa = false where id = ${esperadas[401]}`;
    await reevaluar(tx, n);
    expect((await estado(n, tx))['401']).toMatchObject(revisar);
  });
}, 60_000);

async function crearSociedad(): Promise<Libro> {
  const persona = await entrar(`socia-344-${randomUUID()}@example.com`, true);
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
  return conBilleteras(persona, libro);
}

test('socio de una sociedad · va a su cuenta particular, aunque todavía no exista', async () => {
  const n = await crearSociedad();
  await importar(n, n.a, [[3, 'Transferencia enviada Socia Ejemplo', '501', -2_000_000]], 5_000_000);
  const e = (await estado(n))['501'];
  expect(e).toMatchObject({ condicion: 'lista', haber: n.a.disponible, importe: '2000000' });
  const [destino] = await conPostgres((bd) => bd`select c.nombre, r.rol from public.cuentas c join public.cuentas r on r.id = c.padre_id where c.id = ${e.debe}`);
  expect(destino).toEqual({ nombre: 'Cuenta particular – Socia Ejemplo', rol: 'socios' });
  // Si además hay un proveedor con ese nombre, no se elige.
  await proveedor(n, 'Socia Ejemplo');
  await importar(n, n.a, [[4, LIQ, '502', 100]]);
  expect((await estado(n))['501']).toMatchObject(revisar);
}, 60_000);

test('socio de una sociedad · con su código ocupado por una cuenta creada a mano, usa el próximo libre', async () => {
  const n = await crearSociedad();
  const rubro = await conPostgres(async (bd) => (await bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${n.libro} and rol = 'socios'`)[0]);
  await guardar(n, 'crear_cuenta', { cuenta_id: rubro.id, nombre: 'Préstamo inventado' });
  const hijas = () => conPostgres(async (bd) => [...await bd<{ codigo: string; nombre: string; con_socio: boolean }[]>`
    select replace(codigo, ${rubro.codigo}, '') as codigo, nombre, socio_id is not null as con_socio from public.cuentas where padre_id = ${rubro.id} order by codigo`]);
  const manual = { codigo: '.50', nombre: 'Préstamo inventado', con_socio: false };
  expect(await hijas()).toEqual([manual]);

  // Control negativo: con el código fijo de antes, el archivo entero no entra.
  const filas = [{ linea: 5, fecha: '2026-11-03', tipo_transaccion: 'Transferencia enviada Socia Ejemplo', operacion_mp_id: '501', monto_neto_centavos: '-100' }];
  const saldos = { saldo_inicial_centavos: '100', creditos_centavos: '0', debitos_centavos: '-100', saldo_final_centavos: '0' };
  const subir = (tx: TransaccionPrueba) => enSql(tx, n, 'importar_movimientos_mp', { billetera_id: n.a.id, nombre_archivo: 'x.csv', huella: sha('socia'), filas, resumen: saldos });
  const codigoFijo = (tx: TransaccionPrueba) => cambiar(tx, "if p_rol_padre = 'socios' and exists (select 1 from public.cuentas where libro_id = p_libro and codigo = v_codigo) then", 'if false then',
      'finperz_privado.asegurar_subcuenta_persona(uuid,text,uuid,uuid)');
  await enTransaccionDePrueba(async (tx) => {
    await codigoFijo(tx);
    await subir(tx);
    expect((await estado(n, tx))['501'], 'sin otro código, a revisar').toMatchObject(revisar);
  });
  await enTransaccionDePrueba(async (tx) => {
    await codigoFijo(tx);
    await cambiar(tx, "'FZ409' or unique_violation", "'FZ409'");
    await expect(tx.savepoint((sp) => subir(sp))).rejects.toMatchObject({ code: '23505', constraint_name: 'cuentas_libro_id_codigo_key' });
  });
  // Con el rubro lleno el archivo entra igual y el renglón queda a revisar.
  await enTransaccionDePrueba(async (tx) => {
    await tx`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      select libro_id, id, codigo || '.' || n, 'Cuenta inventada ' || n, tipo, naturaleza, 'ARS' from public.cuentas, generate_series(51, 99) n where id = ${rubro.id}`;
    await subir(tx);
    expect((await estado(n, tx))['501']).toMatchObject(revisar);
  });

  await importar(n, n.a, [[3, 'Transferencia enviada Socia Ejemplo', '501', -2_000_000]], 5_000_000);
  const esperadas = [manual, { codigo: '.52', nombre: 'Cuenta particular – Socia Ejemplo', con_socio: true }];
  expect(await hijas(), 'el .51 es el número del otro socio').toEqual(esperadas);
  const primera = (await estado(n))['501'];
  expect(primera).toMatchObject({ condicion: 'lista', haber: n.a.disponible });
  await importar(n, n.a, [[4, 'Transferencia enviada Socia Ejemplo', '502', -100]], 3_000_000);
  expect(await hijas(), 'la segunda subida no crea otra').toEqual(esperadas);
  expect((await estado(n))['502']).toMatchObject({ condicion: 'lista', debe: primera.debe });
  // El otro socio conserva su número; y con el número libre no se acepta otro código.
  await importar(n, n.a, [[5, 'Transferencia enviada Otro Socio Ejemplo', '503', -100]], 2_000_000);
  expect((await hijas()).map((h) => h.codigo)).toEqual(['.50', '.51', '.52']);
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`update public.cuentas set codigo = ${`${rubro.codigo}.60`} where padre_id = ${rubro.id} and codigo = ${`${rubro.codigo}.51`}`))
      .rejects.toMatchObject({ code: '23514', constraint_name: 'cuentas_socio_de_persona_juridica' });
  });
}, 60_000);

test('el orden de subida no cambia el resultado, y lo que llega después corrige lo pendiente', async () => {
  const a: Renglon[] = [[2, LIQ, 'c2', 1_200_000], [2, RECIBIDA, 'p2', 120_000], [3, RECIBIDA, 'p3', 120_000],
    [4, RECIBIDA, 'x4', 1_000_000], [5, LIQ, 'c5', 300_000], [5, 'Pago inventado', 'g5', -800_000]];
  const b: Renglon[] = [[4, ENVIADA, 'y4', -1_000_000], [5, 'Transferencia enviada Persona Ejemplo', 'z5', -100]];
  const pasos = {
    a: (n: Libro) => importar(n, n.a, a), b: (n: Libro) => importar(n, n.b, b, 5_000_000),
    // El mismo mes en dos archivos: el renglón anterior a la propina quedó en el primero.
    a1: (n: Libro) => importar(n, n.a, a.slice(0, 1)), a2: (n: Libro) => importar(n, n.a, a.slice(1), a[0][3]),
    c: (n: Libro) => subirCobros(n, n.a, [['c2', 1_200_000], ['c3', 1_200_000, { dia: 3 }], ['c5', 300_000, { dia: 5 }]]),
    f: (n: Libro) => subirFudo(n, [[5, 800_000, 'Transferencia A']]),
  };
  const ordenes: (keyof typeof pasos)[][] = [['a', 'b', 'c', 'f'], ['f', 'c', 'b', 'a'], ['c', 'a', 'f', 'b'], ['a1', 'a2', 'c', 'b', 'f'], ['a2', 'f', 'b', 'c', 'a1']];
  const resultados = await Promise.all(ordenes.map(async (orden) => {
    const n = await crearLibro();
    for (const paso of orden) await pasos[paso](n);
    const nombres = new Map([[n.a.disponible, 'A'], [n.b.disponible, 'B'], [n.a.acreditar, 'QR'], [await cuenta(n, '2.1.06.01'), 'propinas']]);
    return Object.fromEntries(Object.entries(await estado(n)).sort().map(([op, m]) => [op, {
      ...m, propuesta: m.propuesta !== null, debe: m.debe && nombres.get(m.debe), haber: m.haber && nombres.get(m.haber) }]));
  }));
  expect(resultados[0]).toMatchObject({
    p2: { condicion: 'de_a_una', aviso: null, cobro: 'c2', debe: 'A', haber: 'propinas' }, p3: { condicion: 'de_a_una', aviso: SIN_ACREDITAR, cobro: 'c3' },
    x4: { condicion: 'lista', par: 'y4', debe: 'A', haber: 'B' }, y4: { par: 'x4' }, g5: { condicion: 'cruzada' }, z5: { condicion: 'revisar' },
  });
  for (const [i, r] of resultados.entries()) expect(r, ordenes[i].join(' → ')).toEqual(resultados[0]);

  // Sin Cobros no se propone; con uno solo, sí; con un segundo candidato, vuelve a revisar y la propuesta se retira.
  const n = await crearLibro();
  await importar(n, n.a, [[3, RECIBIDA, 'p3', 120_000]]);
  expect((await estado(n)).p3).toMatchObject(revisar);
  await subirCobros(n, n.a, [['c3', 1_200_000, { dia: 3 }]]);
  const primera = (await estado(n)).p3.propuesta;
  expect(primera).toBeTruthy();
  await subirCobros(n, n.a, [['d3', 1_000_000, { dia: 3 }]]);
  expect((await estado(n)).p3).toMatchObject({ ...revisar, cobro: null });
  expect((await confirmar(n, primera)).status, 'la retirada no se confirma').toBe(409);
  await importar(n, n.a, [[3, LIQ, 'd3', 1_000_000]], 55);
  expect((await estado(n)).p3, 'el otro ya se acreditó: vuelve la misma').toMatchObject({ propuesta: primera, cobro: 'c3', condicion: 'de_a_una' });
  expect(await contar(n)).toMatchObject({ propuestas: 2, asientos: 0 });
  // La respuesta de repetir el archivo cuenta lo de hoy.
  expect(await importar(n, n.a, [[3, RECIBIDA, 'p3', 120_000]])).toMatchObject({ repetida: true, resumen: { propuestas: 1, a_revisar: 0 } });
}, 90_000);

test('lo confirmado, descartado o corregido no cambia, y volver a clasificar no duplica', async () => {
  const n = await crearLibro();
  await subirCobros(n, n.a, [['c2', 1_200_000], ['c3', 1_200_000, { dia: 3 }]]);
  await importar(n, n.a, [[2, RECIBIDA, 'descartada', 120_000], [3, RECIBIDA, 'confirmada', 120_000],
    [4, 'Rendimientos', 'corregida', 5_000], [5, 'Retención IIBB Ejemplo', 'libre', -7_000], [6, 'Rendimientos', 'cerrada', 9_000]]);
  const e = await estado(n);
  await conEstado(noEs(n, e.descartada.propuesta!), 200);
  await conEstado(confirmar(n, e.confirmada.propuesta), 201);
  await conEstado(corregir(n, e.corregida.propuesta!, { contrapartida_id: await cuenta(n, '4.1.01') }), 200);
  const foto = () => conPostgres((bd) => bd`select m.*, to_jsonb(p) as propuesta from public.movimientos_mp m left join public.propuestas p on p.id = m.propuesta_id
    where m.libro_id = ${n.libro} and m.operacion_mp_id in ('descartada', 'confirmada', 'corregida') order by m.operacion_mp_id`);
  const antes = [...await foto()];
  // Fudo trae los mismos importes y Cobros agrega más candidatos: solo cambia lo que nadie tocó.
  await subirFudo(n, [[5, 7_000, 'Transferencia A']]);
  await subirCobros(n, n.a, [['d2', 1_000_000], ['d3', 1_000_000, { dia: 3 }]]);
  expect([...await foto()]).toEqual(antes);
  expect((await estado(n)).libre.condicion).toBe('cruzada');

  // Repetir sin novedades no escribe nada, ni siquiera en la auditoría.
  await enTransaccionDePrueba(async (tx) => {
    const huella = async () => (await tx`select (select md5(string_agg(m::text, '' order by id)) from public.movimientos_mp m where libro_id = ${n.libro}) as m,
      (select md5(string_agg(p::text, '' order by id)) from public.propuestas p where libro_id = ${n.libro}) as p, (select count(*) from public.auditoria) as a`)[0];
    const previa = await huella();
    await reevaluar(tx, n);
    expect(await huella()).toEqual(previa);
  });
  // Controles negativos: sin mirar qué corrigió una persona, se pisa; sin mirar el cierre, cambia un mes aprobado.
  await enTransaccionDePrueba(async (tx) => {
    const def = (await tx<{ def: string }[]>`select pg_get_functiondef(${MOTOR}::regprocedure) as def`)[0].def;
    expect(def.split('and p.corregida_por is null')).toHaveLength(3);
    await tx.unsafe(def.replaceAll('and p.corregida_por is null', ''));
    await reevaluar(tx, n);
    expect((await estado(n, tx)).corregida.haber, 'vuelve a la cuenta de antes').toBe(e.corregida.haber);
  });
  await enTransaccionDePrueba(async (tx) => {
    await aprobarNoviembre(tx, n);
    await tx`alter table public.cuentas disable trigger user`;
    await tx`update public.cuentas set activa = false where libro_id = ${n.libro} and es_base and renglon_resultado = 'intereses_ganados'`;
    await reevaluar(tx, n);
    expect((await estado(n, tx)).cerrada.condicion, 'mes aprobado').toBe('lista');
    await cambiar(tx, 'and c.aprobado_por is not null', 'and false');
    await reevaluar(tx, n);
    expect((await estado(n, tx)).cerrada.condicion).toBe('revisar');
  });
}, 60_000);

test('propuesta retirada · «no es propina» y corregir se rechazan, y la subida siguiente la reactiva', async () => {
  const mensaje = 'Esta propuesta cambió con la última subida. Actualizá la pantalla para ver cómo quedó.';
  const acciones: [string, (n: Libro, propuesta: string) => Promise<Response>][] = [
    ['no es propina', noEs],
    ['corregir la cuenta', async (n, propuesta) => corregir(n, propuesta, { contrapartida_id: await cuenta(n, '2.1.06.01') })],
    ['corregir la sucursal o el turno', (n, propuesta) => corregir(n, propuesta, { turno_id: null })],
  ];
  for (const [nombre, accion] of acciones) {
    const n = await crearLibro();
    await subirCobros(n, n.a, [['c3', 1_200_000, { dia: 3 }]]);
    await importar(n, n.a, [[3, RECIBIDA, 'p3', 120_000]]);
    const propuesta = (await estado(n)).p3.propuesta!;
    await subirCobros(n, n.a, [['d3', 1_000_000, { dia: 3 }]]);
    const foto = async () => [...await conPostgres((bd) => bd`select p.*, m.estado_r1 from public.propuestas p, public.movimientos_mp m
      where p.id = ${propuesta} and m.libro_id = ${n.libro}`)];
    const retirada = await foto();
    expect(retirada, nombre).toMatchObject([{ descartada: true, motivo_descarte: 'reclasificada_mp' }]);
    const respuesta = await accion(n, propuesta);
    expect(respuesta.status, nombre).toBe(409);
    expect(JSON.stringify(await respuesta.json()), nombre).toContain(mensaje);
    expect(await foto(), nombre).toEqual(retirada);
    // Control negativo: sin la guarda, la acción entra y la propuesta queda tocada.
    await enTransaccionDePrueba(async (tx) => {
      await tx`alter table public.propuestas disable trigger propuestas_reclasificada_no_se_toca`;
      const pedido = nombre === 'no es propina' ? { operacion: 'descartar_propina_mp', datos: { respuesta: 'no_se' } }
        : { operacion: 'corregir_propuesta',
        datos: nombre === 'corregir la cuenta' ? { contrapartida_id: await cuenta(n, '2.1.06.01') } : { turno_id: null } };
      await enSql(tx, n, pedido.operacion, { propuesta_id: propuesta, ...pedido.datos });
      const [tocada] = await tx`select motivo_descarte, corregida_por from public.propuestas where id = ${propuesta}`;
      expect(tocada.motivo_descarte === 'no_es_propina' || tocada.corregida_por === n.persona.id, nombre).toBe(true);
    });
    await importar(n, n.a, [[3, LIQ, 'd3', 1_000_000]], 55);
    expect((await estado(n)).p3, nombre).toMatchObject({ propuesta, condicion: 'de_a_una', cobro: 'c3', estado_r1: 'para_r2' });
    await conEstado(confirmar(n, propuesta), 201);
  }
}, 60_000);

test('aislamiento y permisos · otra empresa no cruza nada, los cobros se buscan por libro y las funciones no se llaman directo', async () => {
  const [n, ajeno] = [await crearLibro(), await crearLibro()];
  await subirCobros(ajeno, ajeno.a, [['c3', 1_200_000, { dia: 3 }]]);
  await subirFudo(ajeno, [[4, 800_000, 'Transferencia A']]);
  await proveedor(ajeno, 'Distribuidora Ejemplo');
  await importar(ajeno, ajeno.b, [[5, ENVIADA, 'y5', -1_000_000]], 5_000_000);
  // Foto completa del otro libro: todas las tablas que dependen de un libro.
  const foto = () => conPostgres(async (bd) => {
    const tablas = await bd<{ tabla: string }[]>`select c.table_name as tabla from information_schema.columns c join information_schema.tables t
      using (table_schema, table_name) where c.table_schema = 'public' and c.column_name = 'libro_id' and t.table_type = 'BASE TABLE' order by 1`;
    const filas: Record<string, unknown> = {};
    for (const { tabla } of tablas) filas[tabla] = (await bd`select to_jsonb(t) as fila from ${bd(`public.${tabla}`)} t
      where libro_id = ${ajeno.libro} order by to_jsonb(t)::text`).map(({ fila }) => fila);
    return filas;
  });
  const antes = await foto();
  for (const tabla of ['movimientos_mp', 'propuestas', 'ventas_pasarela', 'importaciones', 'cuentas']) expect(antes[tabla], tabla).not.toHaveLength(0);
  await importar(n, n.a, [[3, RECIBIDA, 'p3', 120_000], [4, 'Pago inventado', 'g4', -800_000], [5, RECIBIDA, 'x5', 1_000_000],
    [6, 'Transferencia enviada Distribuidora Ejemplo', 'd6', -100]], 5_000_000);
  for (const [op, m] of Object.entries(await estado(n))) expect(m, op).toMatchObject({ ...revisar, cobro: null, par: null });
  // Control negativo: si se buscaran cobros de cualquier libro, aparecería el ajeno y lo frena la base.
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'from libres x join public.ventas_pasarela v on v.libro_id = p_libro and v.billetera_mp_id = x.billetera_mp_id',
      `from libres x join public.ventas_pasarela v on v.libro_id in (p_libro, '${ajeno.libro}')`);
    await expect(tx.savepoint((sp) => reevaluar(sp, n))).rejects.toMatchObject({ code: '23503', constraint_name: 'movimientos_mp_venta_pasarela_fk' });
  });
  // El cobro del propio libro, pero de la otra billetera, tampoco sirve.
  await subirCobros(n, n.b, [['c3', 1_200_000, { dia: 3 }]]);
  expect((await estado(n)).p3).toMatchObject(revisar);

  const extranio = await entrar(`extranio-344-${randomUUID()}@example.com`, true);
  expect((await pedir(n, n.a, [[7, LIQ, 'z', 1]], 0, extranio)).status).toBe(404);
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    for (const funcion of ['reevaluar_movimientos_mp', 'conteos_movimientos_mp']) {
      await expect(tx.savepoint((sp) => sp.unsafe(`select finperz_privado.${funcion}('${n.libro}')`)), funcion).rejects.toMatchObject({ code: '42501' });
    }
  });
  expect(await foto(), 'el otro libro quedó idéntico').toEqual(antes);
}, 60_000);

test('pedidos simultáneos · Movimientos, Cobros y Fudo a la vez terminan igual y sin duplicar', async () => {
  const n = await crearLibro();
  const filasA: Renglon[] = [[3, RECIBIDA, 'p3', 120_000], [4, RECIBIDA, 'x4', 1_000_000], [5, 'Pago inventado', 'g5', -800_000]];
  await Promise.all([
    importar(n, n.a, filasA), importar(n, n.a, filasA), importar(n, n.b, [[4, ENVIADA, 'y4', -1_000_000]], 5_000_000),
    subirCobros(n, n.a, [['c3', 1_200_000, { dia: 3 }]]), subirFudo(n, [[5, 800_000, 'Transferencia A']]),
  ]);
  const e = await estado(n);
  expect(e).toMatchObject({ p3: { condicion: 'de_a_una', cobro: 'c3' }, x4: { condicion: 'lista', par: 'y4' }, g5: { condicion: 'cruzada' } });
  expect(await contar(n)).toMatchObject({ propuestas: 2, asientos: 0, cobros: 1 });

  // Mientras alguien tiene tomada una propuesta, la subida ni espera ni la pisa.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`select 1 from public.propuestas where id = ${e.p3.propuesta} for update`;
    await subirCobros(n, n.a, [['d3', 1_000_000, { dia: 3 }]]);
    expect((await estado(n)).p3).toMatchObject({ propuesta: e.p3.propuesta, condicion: 'de_a_una' });
  }));
}, 60_000);

test('Cobros toma el libro desde el principio y espera a quien lo tenga', async () => {
  const n = await crearLibro();
  await conPostgres((otro) => otro.begin(async (tomado) => {
    await tomado`select 1 from public.libros where id = ${n.libro} for no key update`;
    const subir = (tx: TransaccionPrueba) => enSql(tx, n, 'importar_ventas_mp', datosCobros(n.a, [['c3', 1_200_000]]));
    await enTransaccionDePrueba(async (tx) => {
      await tx`set local lock_timeout = '1s'`;
      await expect(tx.savepoint((sp) => subir(sp))).rejects.toMatchObject({ code: '55P03' });
      // Control negativo: sin tomarlo, pasa de largo.
      await cambiar(tx, "public.tiene_permiso(sujeto_id, 'ver') for no key update;", "public.tiene_permiso(sujeto_id, 'ver');", 'finperz_privado.importar_ventas_mp(uuid,jsonb)');
      expect(await subir(tx)).toMatchObject({ insertadas: 1 });
    });
  }));
}, 60_000);

test('heredados de #343 · el permiso se mira antes que las líneas y el archivo repetido ignora lo reemplazado', async () => {
  const n = await crearLibro();
  const extranio = await entrar(`sin-permiso-344-${randomUUID()}@example.com`, true);
  const fila = { linea: 5, fecha: '2026-11-03', tipo_transaccion: LIQ, operacion_mp_id: '1', monto_neto_centavos: '100' };
  const saldos = { saldo_inicial_centavos: '0', creditos_centavos: '200', debitos_centavos: '0', saldo_final_centavos: '200' };
  const datos = { billetera_id: n.a.id, nombre_archivo: 'x.csv', huella: sha('x'), filas: [fila, fila] };
  for (const pedido of [datos, { ...datos, resumen: saldos }]) {
    await enTransaccionDePrueba(async (tx) => {
      await expect(tx.savepoint((sp) => enSql(sp, { ...n, persona: extranio }, 'importar_movimientos_mp', pedido))).rejects.toMatchObject({ code: 'P0002' });
      await expect(tx.savepoint((sp) => enSql(sp, n, 'importar_movimientos_mp', pedido))).rejects.toMatchObject({ code: 'FZ400', message: expect.stringContaining('línea repetida') });
    });
  }
  const uno = { ...datos, filas: [fila], resumen: { ...saldos, creditos_centavos: '100', saldo_final_centavos: '100' } };
  await enTransaccionDePrueba(async (tx) => {
    const primera = await enSql(tx, n, 'importar_movimientos_mp', uno);
    expect(await enSql(tx, n, 'importar_movimientos_mp', uno)).toMatchObject({ repetida: true, id: primera.id });
    // Hoy solo Fudo reemplaza archivos: se quita ese límite en la transacción para armar el caso.
    const otra = randomUUID();
    await tx`set constraints all immediate`;
    await tx`alter table public.importaciones disable trigger user, drop constraint importaciones_reemplazo_solo_fudo`;
    await tx`set constraints all deferred`;
    await tx`update public.importaciones set reemplazada_por = ${otra} where id = ${primera.id as string}`;
    await tx`insert into public.importaciones (id, libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
      values (${otra}, ${n.libro}, 'mercado_pago_movimientos', ${uno.huella}, 'otra.csv', ${n.a.disponible}, 1, ${dueno.id}, 'persona', 'api')`;
    expect(await enSql(tx, n, 'importar_movimientos_mp', uno), 'la vigente, no la reemplazada').toMatchObject({ repetida: true, id: otra });
    await cambiar(tx, "and huella = p_datos->>'huella' and reemplazada_por is null;", "and huella = p_datos->>'huella' order by reemplazada_por;",
      'finperz_privado.importar_reporte_movimientos_mp(uuid,jsonb)');
    expect(await enSql(tx, n, 'importar_movimientos_mp', uno), 'sin el filtro').toMatchObject({ id: primera.id });
  });
}, 60_000);

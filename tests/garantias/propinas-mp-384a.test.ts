// #384-A (parte de #384): estados de propinas MP, guardas de respuesta, correcciones_propina y venta Fudo.
// Todos los datos son inventados (Café Ejemplo, Billetera Sur, noviembre de 2026).
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ persona: null as unknown }));
vi.mock('../../apps/web/auth/sesion', () => ({ leerPersona: async () => mocks.persona }));
vi.mock('../../apps/web/node_modules/next/cache.js', () => ({ revalidatePath: () => undefined }));
vi.mock('../../apps/web/node_modules/next/navigation.js', () => ({
  redirect: (ruta: string) => { throw new Error(`redirección inesperada a ${ruta}`); },
}));

import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarMovimientos } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/movimientos/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as noEsPropina } from '../../apps/web/app/api/v1/libros/[id]/propuestas/[propuestaId]/no-es-propina/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { conPostgres, urlPostgresDePrueba, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Renglon = [dia: number, tipo: string, op: string, importe: number];
type Billetera = { id: string; disponible: string; acreditar: string };
type Libro = { libro: string; sujeto: string; a: Billetera; b: Billetera; persona: Sesion };
type Cobro = { op: string; bruto: number; dia: number; estado?: string; devuelto?: number; hora?: string };
type Propuesta = {
  id: string; fudo_tipo: string | null; contrapartida_id: string; descartada: boolean; motivo_descarte: string | null;
  corregida_por: string | null; corregida_en: string | null; asiento_id: string | null; tanda_propina_id: string | null;
};
type Movimiento = {
  id: string; condicion: string | null; aviso: string | null; propuesta_id: string | null; estado_r1: string;
  venta_pasarela_id: string | null; no_es_propina_por: string | null; no_es_propina_en: string | null;
  revisar_manual_en: string | null; importe_centavos: string; propuesta: Propuesta | null;
};

const LIQ = 'Liquidación de dinero';
const BRUTO = 1_200_000;
const AVISO_RESCATE = 'Fijate si ya lo cargaste a mano';
let dueno: Sesion;

const pesos = (centavos: number) => (centavos / 100).toFixed(2).replace('.', ',');
const dia = (n: number) => String(n).padStart(2, '0');
const netoDe = (bruto: number) => Math.floor((bruto * 10 + 50) / 100);
const sha = (texto: string) => createHash('sha256').update(texto).digest('hex');

function csv(filas: Renglon[], inicial = 0) {
  let saldo = inicial;
  const creditos = filas.filter(([, , , i]) => i > 0).reduce((t, [, , , i]) => t + i, 0);
  const debitos = filas.reduce((t, [, , , i]) => t + i, 0) - creditos;
  return ['INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
    [inicial, creditos, debitos, inicial + creditos + debitos].map(pesos).join(';'), '',
    'RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE',
    ...filas.map(([d, tipo, op, importe]) => [`${dia(d)}-11-2026`, tipo, op, pesos(importe), pesos(saldo += importe)].join(';'))].join('\n');
}

const alta = (persona: Sesion, libro: string, tipo_cuenta: string, nombre: string, mas: object = {}) => conEstado(altaPorTipo(
  solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', { tipo_cuenta, nombre, moneda: 'ARS', ...mas }), contexto(libro)), 201);

async function conBilleteras(persona: Sesion, libro: string): Promise<Omit<Libro, 'libro' | 'sujeto' | 'persona'>> {
  const billetera = async (nombre: string) => {
    const par = await alta(persona, libro, 'billetera_mp', nombre, { cobra_qr_point: true });
    return { id: par.billetera_mp.id, disponible: par.cuenta_disponible.id, acreditar: par.cuenta_acreditar.id } as Billetera;
  };
  const n = { a: await billetera('Sur A Ejemplo'), b: await billetera('Sur B Ejemplo') };
  await conPostgres((bd) => bd`update public.billeteras_mp set alias_propios = array['VIEJA PROPIA']
    where libro_id = ${libro}`);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Transferencia A', tipo_destino: 'cuenta', cuenta_id: n.a.disponible, canal: 'salon',
  }), contexto(libro)), 200);
  return n;
}

async function crearLibro(nombre = `Café Ejemplo 384 ${randomUUID().slice(0, 8)}`): Promise<Libro> {
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'A', desde: '2026-11-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
  const libro = libros.find((l: { nombre: string }) => l.nombre === 'Negocio').id as string;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  return { libro, sujeto, persona: dueno, ...await conBilleteras(dueno, libro) };
}

const pedir = (n: Libro, b: Billetera, filas: Renglon[], inicial = 0) => importarMovimientos(
  solicitud(n.persona.token, `/libros/${n.libro}/importaciones/mercado-pago/movimientos`, 'POST', {
    billetera_id: b.id, nombre_archivo: 'movimientos-384.csv', contenido: csv(filas, inicial),
  }), contexto(n.libro));
const importar = async (n: Libro, b: Billetera, filas: Renglon[], inicial = 0) =>
  conEstado(pedir(n, b, filas, inicial), 201);

const datosCobros = (b: Billetera, cobros: Cobro[]) => ({
  billetera_id: b.id, nombre_archivo: 'cobros-384.csv', huella: sha(randomUUID()),
  filas: cobros.map((c, i) => {
    const creada = `2026-11-${dia(c.dia)}T${c.hora ?? '10:00:00'}-03:00`;
    return {
      linea: i + 2, operacion_id: c.op, creada_en: creada,
      aprobada_en: c.estado && c.estado !== 'approved' ? null : creada, liberada_en: null,
      estado: c.estado ?? 'approved', tipo_operacion: 'regular_payment', bruto_centavos: String(c.bruto),
      comision_centavos: '0', neto_centavos: String(c.bruto), devuelto_centavos: String(c.devuelto ?? 0),
    };
  }),
});
const subirCobros = (n: Libro, b: Billetera, cobros: Cobro[]) => guardar(n, 'importar_ventas_mp', datosCobros(b, cobros));

async function enSql(tx: TransaccionPrueba, n: Libro, operacion: string, datos: object) {
  await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify({ libro_id: n.libro, ...datos })}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}
const guardar = (n: Libro, operacion: string, datos: object) => conPostgres((bd) => bd.begin((tx) => enSql(tx as unknown as TransaccionPrueba, n, operacion, datos)));

const cuenta = async (n: Libro, codigo: string) => conPostgres(async (bd) => (await bd<{ id: string }[]>`
  select id from public.cuentas where libro_id = ${n.libro} and codigo = ${codigo}`)[0]?.id);

const leer = (n: Libro, op: string) => conPostgres(async (bd) => (await bd<Movimiento[]>`
  select m.id, m.condicion, m.aviso, m.propuesta_id, m.estado_r1, m.venta_pasarela_id,
    m.no_es_propina_por, m.no_es_propina_en::text, m.revisar_manual_en::text,
    m.monto_neto_centavos::text as importe_centavos,
    case when p.id is null then null else jsonb_build_object(
      'id', p.id, 'fudo_tipo', p.fudo_tipo, 'contrapartida_id', p.contrapartida_id, 'descartada', p.descartada,
      'motivo_descarte', p.motivo_descarte, 'corregida_por', p.corregida_por, 'corregida_en', p.corregida_en::text,
      'asiento_id', p.asiento_id, 'tanda_propina_id', p.tanda_propina_id) end as propuesta
  from public.movimientos_mp m left join public.propuestas p on p.id = m.propuesta_id
  where m.libro_id = ${n.libro} and m.operacion_mp_id = ${op}`)[0]);

const noEs = (n: Libro, propuesta: string, respuesta: 'era_venta' | 'era_otra_cosa' | 'no_se', cuenta_id?: string) =>
  noEsPropina(solicitud(n.persona.token, `/libros/${n.libro}/propuestas/${propuesta}/no-es-propina`, 'POST',
    { respuesta, ...(cuenta_id ? { cuenta_id } : {}) }),
  { params: Promise.resolve({ id: n.libro, propuestaId: propuesta }) });
const confirmarUna = (n: Libro, propuesta: string) => confirmarPropuestas(
  solicitud(n.persona.token, `/libros/${n.libro}/propuestas/confirmacion`, 'POST', { propuestas: [propuesta] }), contexto(n.libro));

async function crearPropina(n: Libro, op: string, d = 10, bruto = BRUTO) {
  await subirCobros(n, n.a, [{ op: `c-${op}`, bruto, dia: d }]);
  await importar(n, n.a, [[d, LIQ, `c-${op}`, bruto], [d, 'Transferencia recibida Propina', `p-${op}`, netoDe(bruto)]]);
  const [mov] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.movimientos_mp
    where libro_id = ${n.libro} and operacion_mp_id = ${`p-${op}`}`);
  const [cobro] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.ventas_pasarela
    where libro_id = ${n.libro} and operacion_id = ${`c-${op}`}`);
  await conPostgres((bd) => bd`update public.movimientos_mp set venta_pasarela_id = ${cobro.id} where id = ${mov.id}`);
  return leer(n, `p-${op}`);
}

async function cambiar(tx: TransaccionPrueba, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), de).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-384-${randomUUID()}@example.com`, true);
}, 60_000);
afterAll(liberarMotor);

test('criterio 1 · «Era una venta» y «Era otra cosa» confirman como confirmada_otra_cuenta y la reevaluación no los toca; control negativo', async () => {
  const n = await crearLibro();
  const venta = await crearPropina(n, 'venta', 10);
  const otra = await crearPropina(n, 'otra', 11);
  const elegida = await cuenta(n, '4.1.01');
  expect(venta.estado_r1).toBe('para_r2');
  expect(otra.estado_r1).toBe('para_r2');

  await conEstado(noEs(n, venta.propuesta!.id, 'era_venta'), 200);
  await conEstado(noEs(n, otra.propuesta!.id, 'era_otra_cosa', elegida), 200);
  await conEstado(confirmarUna(n, venta.propuesta!.id), 201);
  await conEstado(confirmarUna(n, otra.propuesta!.id), 201);

  expect(await leer(n, 'p-venta')).toMatchObject({ estado_r1: 'confirmada_otra_cuenta', no_es_propina_por: n.persona.id });
  expect(await leer(n, 'p-otra')).toMatchObject({ estado_r1: 'confirmada_otra_cuenta', no_es_propina_por: n.persona.id });
  const foto = () => conPostgres(async (bd) => ({
    asientos: await bd`select to_jsonb(a) as a from public.asientos a where libro_id = ${n.libro} order by a.id`,
    movimientos: await bd`select id, estado_r1, condicion, aviso, propuesta_id, venta_pasarela_id from public.movimientos_mp
      where libro_id = ${n.libro} order by id`,
  }));
  const antes = await foto();
  await conPostgres((bd) => bd`select finperz_privado.reevaluar_movimientos_mp(${n.libro}::uuid)`);
  expect(await foto(), 'la reevaluación no toca los confirmada_otra_cuenta').toEqual(antes);

  const m = await crearLibro();
  const ctrl = await crearPropina(m, 'ctrl', 10);
  await conEstado(noEs(m, ctrl.propuesta!.id, 'era_venta'), 200);
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'finperz_privado.confirmar_propuestas(uuid,jsonb)',
      "update public.movimientos_mp set estado_r1 = 'confirmada_otra_cuenta'",
      'update public.movimientos_mp set estado_r1 = estado_r1');
    await enSql(tx, m, 'confirmar_propuestas', { propuestas: [ctrl.propuesta!.id] });
    const [fila] = await tx<{ estado_r1: string }[]>`select estado_r1 from public.movimientos_mp where id = ${ctrl.id}`;
    expect(fila.estado_r1, 'sin el parche sigue en el estado viejo').toBe('para_r2');
  });
}, 60_000);

test('criterio 1b · confirmar movimientos comunes de MP (venta, comisión, rendimiento y pase) no los marca confirmada_otra_cuenta; control negativo sin la condición', async () => {
  const n = await crearLibro();
  await conPostgres((bd) => bd`update public.billeteras_mp set alias_propios = array['ALIAS PROPIO EJEMPLO'] where libro_id = ${n.libro}`);
  await subirCobros(n, n.a, [{ op: 'c-venta', bruto: BRUTO, dia: 20 }]);
  await importar(n, n.a, [[20, LIQ, 'c-venta', BRUTO], [22, 'Rendimientos', 'rend-384', 5_000],
    [23, 'Transferencia enviada Alias Propio Ejemplo', 'pase-sale', -1_000_000]], 5_000_000);
  await importar(n, n.b, [[23, 'Transferencia recibida Alias Propio Ejemplo', 'pase-entra', 1_000_000]]);
  await guardar(n, 'importar_ventas_mp', {
    billetera_id: n.b.id, nombre_archivo: 'cobros-comision-384.csv', huella: sha(randomUUID()),
    filas: [{ linea: 2, operacion_id: 'com-b-384', creada_en: '2026-11-24T10:00:00-03:00',
      aprobada_en: '2026-11-24T10:00:00-03:00', liberada_en: null, estado: 'approved', tipo_operacion: 'regular_payment',
      bruto_centavos: '100000', comision_centavos: '-5000', marketplace_fee_centavos: '0', shipping_cost_centavos: '0',
      coupon_fee_centavos: '0', marketplace: null, neto_centavos: '95000', devuelto_centavos: '0' }],
  });
  const venta = await leer(n, 'c-venta');
  const rendimiento = await leer(n, 'rend-384');
  const pase = await leer(n, 'pase-entra');
  const [comision] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.propuestas where libro_id = ${n.libro} and mp_cobro_clave = 'comision:com-b-384'`);
  expect(venta).toMatchObject({ estado_r1: 'para_r2', condicion: 'lista' });
  expect(rendimiento).toMatchObject({ estado_r1: 'para_r2', condicion: 'lista' });
  expect(pase).toMatchObject({ estado_r1: 'para_r2', condicion: 'lista' });
  expect(comision, 'la comisión nace del reporte de cobros').toBeDefined();
  for (const propuesta of [venta.propuesta!.id, rendimiento.propuesta!.id, pase.propuesta!.id, comision.id]) {
    await conEstado(confirmarUna(n, propuesta), 201);
  }
  expect(await leer(n, 'c-venta')).toMatchObject({ estado_r1: 'para_r2' });
  expect(await leer(n, 'rend-384')).toMatchObject({ estado_r1: 'para_r2' });
  expect(await leer(n, 'pase-entra')).toMatchObject({ estado_r1: 'para_r2' });
  expect(await leer(n, 'pase-sale')).toMatchObject({ estado_r1: 'para_r2' });
  const [asientoComision] = await conPostgres((bd) => bd<{ asiento_id: string | null }[]>`
    select asiento_id from public.propuestas where id = ${comision.id}`);
  expect(asientoComision.asiento_id).not.toBeNull();

  const m = await crearLibro();
  await conPostgres((bd) => bd`update public.billeteras_mp set alias_propios = array['ALIAS PROPIO EJEMPLO'] where libro_id = ${m.libro}`);
  await importar(m, m.a, [[20, 'Rendimientos', 'rend-ctrl', 5_000],
    [21, 'Transferencia enviada Alias Propio Ejemplo', 'pase-ctrl-sale', -1_000_000]], 5_000_000);
  await importar(m, m.b, [[21, 'Transferencia recibida Alias Propio Ejemplo', 'pase-ctrl-entra', 1_000_000]]);
  const rendCtrl = await leer(m, 'rend-ctrl');
  const paseCtrl = await leer(m, 'pase-ctrl-entra');
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'finperz_privado.confirmar_propuestas(uuid,jsonb)', 'and no_es_propina_en is not null', '');
    await enSql(tx, m, 'confirmar_propuestas', { propuestas: [rendCtrl.propuesta!.id, paseCtrl.propuesta!.id] });
    const filas = await tx<{ operacion_mp_id: string; estado_r1: string }[]>`
      select operacion_mp_id, estado_r1 from public.movimientos_mp
      where libro_id = ${m.libro} and operacion_mp_id in ('rend-ctrl', 'pase-ctrl-sale', 'pase-ctrl-entra') order by operacion_mp_id`;
    expect(filas, 'sin la condición se marcaría cualquier movimiento de MP').toEqual([
      { operacion_mp_id: 'pase-ctrl-entra', estado_r1: 'confirmada_otra_cuenta' },
      { operacion_mp_id: 'pase-ctrl-sale', estado_r1: 'confirmada_otra_cuenta' },
      { operacion_mp_id: 'rend-ctrl', estado_r1: 'confirmada_otra_cuenta' },
    ]);
  });
}, 60_000);

test('criterio 2 · después de «Era una venta» o «Era otra cosa», corregir_propuesta a Propinas se rechaza sin tocar nada; control negativo', async () => {
  const n = await crearLibro();
  const venta = await crearPropina(n, 'guard-v', 10);
  const otra = await crearPropina(n, 'guard-o', 11);
  const elegida = await cuenta(n, '4.1.01');
  const propinas = await cuenta(n, '2.1.06.01');
  await conEstado(noEs(n, venta.propuesta!.id, 'era_venta'), 200);
  await conEstado(noEs(n, otra.propuesta!.id, 'era_otra_cosa', elegida), 200);

  await enTransaccionDePrueba(async (tx) => {
    for (const [propuesta, esperada] of [[venta.propuesta!.id, n.a.acreditar], [otra.propuesta!.id, elegida]] as const) {
      await expect(tx.savepoint((sp) => enSql(sp, n, 'corregir_propuesta', {
        propuesta_id: propuesta, contrapartida_id: propinas,
      }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propina_mp_descartada_no_vuelve_por_corregir_propuesta' });
      const [p] = await tx<{ contrapartida_id: string }[]>`select contrapartida_id from public.propuestas where id = ${propuesta}`;
      expect(p.contrapartida_id).toBe(esperada);
    }
  });

  const m = await crearLibro();
  const ctrl = await crearPropina(m, 'guard-ctrl', 10);
  const propinasM = await cuenta(m, '2.1.06.01');
  await conEstado(noEs(m, ctrl.propuesta!.id, 'era_venta'), 200);
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)',
      'if exists (select 1 from public.movimientos_mp m where m.libro_id = v_libro.id and m.propuesta_id = p_propuesta and m.no_es_propina_en is not null) then',
      'if false then');
    await enSql(tx, m, 'corregir_propuesta', { propuesta_id: ctrl.propuesta!.id, contrapartida_id: propinasM });
    const conf = await enSql(tx, m, 'confirmar_propuestas', { propuestas: [ctrl.propuesta!.id] });
    const asiento = (conf.asientos as { asiento_id: string }[])[0].asiento_id;
    const renglones = await tx<{ cuenta_id: string; haber: string }[]>`
      select cuenta_id, haber::text from public.renglones where asiento_id = ${asiento} order by orden`;
    expect(renglones).toEqual(expect.arrayContaining([
      { cuenta_id: propinasM, haber: netoDe(BRUTO).toString() },
    ]));
    const [mov] = await tx<{ no_es_propina_en: string | null }[]>`
      select no_es_propina_en::text from public.movimientos_mp where id = ${ctrl.id}`;
    expect(mov.no_es_propina_en).not.toBeNull();
  });
}, 60_000);

test('criterio 3 · correcciones_propina es append-only, RLS por libro, y correcciones_en_curso sin permisos; controles negativos', async () => {
  const n1 = await crearLibro();
  const n2 = await crearLibro();
  const mov1 = await crearPropina(n1, 'corr1', 10);
  const mov2 = await crearPropina(n2, 'corr2', 10);
  const otro = await entrar(`lector-384-${randomUUID()}@example.com`, true);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${otro.id}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${n1.sujeto}, ${otro.id}, 'profesional', 'contador', array['ver'])`;
    await bd`insert into public.correcciones_propina (libro_id, origen, movimiento_mp_id, destino, importe_centavos, motivo, corregida_por)
      values (${n1.libro}, 'mp', ${mov1.id}, 'revisar', 120000, 'Corrección inventada', ${dueno.id}),
        (${n2.libro}, 'mp', ${mov2.id}, 'revisar', 120000, 'Corrección inventada', ${dueno.id})`;
  });

  await enTransaccionDePrueba(async (tx) => {
    const [fila] = await tx<{ id: string }[]>`select id from public.correcciones_propina where libro_id = ${n1.libro}`;
    await expect(tx.savepoint((sp) => sp`update public.correcciones_propina set motivo = 'Cambio' where id = ${fila.id}`))
      .rejects.toMatchObject({ code: '23001', constraint_name: 'correcciones_propina_inmutables' });
    await expect(tx.savepoint((sp) => sp`delete from public.correcciones_propina where id = ${fila.id}`))
      .rejects.toMatchObject({ code: '23001', constraint_name: 'correcciones_propina_inmutables' });
    await expect(tx.savepoint((sp) => sp`truncate public.correcciones_propina`))
      .rejects.toMatchObject({ code: '23001' });
    await tx.savepoint(async (sp) => {
      await sp`alter table public.correcciones_propina disable trigger correcciones_propina_inmutables`;
      await sp`update public.correcciones_propina set motivo = 'Cambio' where id = ${fila.id}`;
      expect((await sp<{ motivo: string }[]>`select motivo from public.correcciones_propina where id = ${fila.id}`)[0].motivo).toBe('Cambio');
      await sp`delete from public.correcciones_propina where id = ${fila.id}`;
      expect(await sp`select 1 from public.correcciones_propina where id = ${fila.id}`).toHaveLength(0);
    });
  });

  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, otro.id, { actor_tipo: 'persona', canal: 'api' });
    const visibles = await tx<{ libro_id: string }[]>`
      select libro_id from public.correcciones_propina where libro_id in (${n1.libro}, ${n2.libro}) order by libro_id`;
    expect(visibles).toEqual([{ libro_id: n1.libro }]);
    await expect(tx.savepoint((sp) => sp`insert into public.correcciones_propina
      (libro_id, origen, movimiento_mp_id, destino, importe_centavos, motivo, corregida_por)
      values (${n2.libro}, 'mp', ${mov2.id}, 'revisar', 1000, 'No debe entrar', ${otro.id})`))
      .rejects.toMatchObject({ code: '42501' });
  });

  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.correcciones_propina disable row level security`;
    await comoUsuarioSQL(tx, otro.id, { actor_tipo: 'persona', canal: 'api' });
    const visibles = await tx<{ libro_id: string }[]>`
      select libro_id from public.correcciones_propina where libro_id in (${n1.libro}, ${n2.libro}) order by libro_id`;
    expect(visibles.map((v) => v.libro_id).sort()).toEqual([n1.libro, n2.libro].sort());
  });

  const permisos = await conPostgres(async (bd) => {
    const out: Record<string, boolean> = {};
    for (const rol of ['anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp', 'finperz_correos']) {
      const [r] = await bd<{ p: boolean }[]>`select has_table_privilege(${rol}, 'finperz_privado.correcciones_en_curso',
        'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') as p`;
      out[rol] = r.p;
    }
    const [{ publico }] = await bd<{ publico: number }[]>`select count(*)::int as publico from information_schema.role_table_grants
      where table_schema = 'finperz_privado' and table_name = 'correcciones_en_curso' and grantee = 'PUBLIC'`;
    out.publico = publico > 0;
    return out;
  });
  expect(permisos).toEqual({ anon: false, authenticated: false, service_role: false, finperz_motor: false, finperz_mcp: false,
    finperz_correos: false, publico: false });
});

test('criterio 3b · integridad referencial y mismo libro en correcciones_propina; controles negativos', async () => {
  const n1 = await crearLibro();
  const n2 = await crearLibro();
  const propina1 = await crearPropina(n1, 'ref1', 10);
  const propina2 = await crearPropina(n2, 'ref2', 10);
  const conf2 = await conEstado(confirmarUna(n2, propina2.propuesta!.id), 201);
  const [asiento2] = conf2.asientos as { asiento_id: string }[];
  const [anterior2] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.correcciones_propina (libro_id, origen, movimiento_mp_id, destino, importe_centavos, motivo, corregida_por)
    values (${n2.libro}, 'mp', ${propina2.id}, 'revisar', 120000, 'Corrección anterior inventada', ${dueno.id}) returning id`);
  const cuenta2 = await cuenta(n2, '4.1.01');
  const [cobro2] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.ventas_pasarela where libro_id = ${n2.libro} limit 1`);
  const refsDj: Record<string, string> = {
    movimiento_mp_id: propina2.id,
    propuesta_id: propina2.propuesta!.id,
    anterior_id: anterior2.id,
    venta_pasarela_id: cobro2.id,
    asiento_billetera_id: asiento2.asiento_id,
    asiento_corregido_id: asiento2.asiento_id,
    reversa_id: asiento2.asiento_id,
    asiento_nuevo_id: asiento2.asiento_id,
    asiento_vigente_id: asiento2.asiento_id,
    cuenta_anterior_id: cuenta2!,
    cuenta_nueva_id: cuenta2!,
  };
  const insertar = (sp: TransaccionPrueba, libro: string, columna: string, valor: string) => {
    const base = libro === n1.libro ? propina1.id : propina2.id;
    const cols = columna === 'movimiento_mp_id' ? 'movimiento_mp_id' : `movimiento_mp_id, ${columna}`;
    const vals = columna === 'movimiento_mp_id' ? `'${valor}'` : `'${base}', '${valor}'`;
    return sp.unsafe(
      `insert into public.correcciones_propina (libro_id, origen, destino, importe_centavos, motivo, corregida_por, ${cols})
       values ('${libro}', 'mp', 'revisar', 1000, 'Prueba inventada', '${dueno.id}', ${vals})`);
  };

  await enTransaccionDePrueba(async (tx) => {
    for (const [columna, valor] of Object.entries(refsDj)) {
      await expect(tx.savepoint((sp) => insertar(sp, n1.libro, columna, valor)), `otro libro: ${columna}`)
        .rejects.toMatchObject({ code: '23503', constraint_name: `correcciones_propina_${columna}_fk` });
    }
    for (const columna of ['movimiento_mp_id', 'venta_pasarela_id']) {
      await expect(tx.savepoint((sp) => insertar(sp, n1.libro, columna, randomUUID())), `inexistente: ${columna}`)
        .rejects.toMatchObject({ code: '23503', constraint_name: `correcciones_propina_${columna}_fk` });
    }
    await tx.savepoint(async (sp) => {
      await sp`alter table public.correcciones_propina disable trigger correcciones_propina_referencias`;
      await insertar(sp, n1.libro, 'movimiento_mp_id', randomUUID());
      await insertar(sp, n1.libro, 'propuesta_id', propina2.propuesta!.id);
      const [n] = await sp<{ n: number }[]>`select count(*)::int as n from public.correcciones_propina where libro_id = ${n1.libro}`;
      expect(n.n, 'sin el trigger entran las referencias inválidas').toBe(2);
    });
  });

  await subirCobros(n1, n1.a, [{ op: 'suelto', bruto: 1000, dia: 20 }]);
  const cobroSuelto = await conPostgres(async (bd) => (await bd<{ id: string }[]>`
    select id from public.ventas_pasarela where libro_id = ${n1.libro} and operacion_id = 'suelto'`)[0]);
  const [raizCobro] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.correcciones_propina (libro_id, origen, destino, importe_centavos, motivo, corregida_por, movimiento_mp_id)
    values (${n1.libro}, 'mp', 'revisar', 1000, 'Corrección de movimiento inventada', ${dueno.id}, ${propina1.id}) returning id`);
  await conPostgres(async (bd) => {
    await bd`insert into public.correcciones_propina (libro_id, origen, destino, importe_centavos, motivo, corregida_por, movimiento_mp_id, anterior_id, venta_pasarela_id)
      values (${n1.libro}, 'mp', 'revisar', 1000, 'Corrección de cobro inventada', ${dueno.id}, ${propina1.id}, ${raizCobro.id}, ${cobroSuelto.id})`;
  });
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`delete from public.movimientos_mp where id = ${propina1.id}`))
      .rejects.toMatchObject({ code: '23503', constraint_name: 'correcciones_propina_movimiento_mp_id_fk' });
    await expect(tx.savepoint((sp) => sp`delete from public.ventas_pasarela where id = ${cobroSuelto.id}`))
      .rejects.toMatchObject({ code: '23503', constraint_name: 'correcciones_propina_venta_pasarela_id_fk' });
    await tx.savepoint(async (sp) => {
      await sp`alter table public.movimientos_mp disable trigger movimientos_mp_correccion_propina`;
      const borradas = await sp<{ id: string }[]>`delete from public.movimientos_mp where id = ${propina1.id} returning id`;
      expect(borradas, 'sin el trigger se puede borrar el movimiento referenciado').toHaveLength(1);
    });
    await tx.savepoint(async (sp) => {
      await sp`alter table public.ventas_pasarela disable trigger ventas_pasarela_correccion_propina`;
      const borradas = await sp<{ id: string }[]>`delete from public.ventas_pasarela where id = ${cobroSuelto.id} returning id`;
      expect(borradas, 'sin el trigger se puede borrar el cobro referenciado').toHaveLength(1);
    });
  });

  const funciones = await conPostgres(async (bd) => {
    const out: Record<string, boolean> = {};
    const firmas = ['finperz_privado.rechazar_cambio_correccion_propina()',
      'finperz_privado.exigir_referencias_correccion_propina()',
      'finperz_privado.proteger_movimiento_relacionado_mp()',
      'finperz_privado.proteger_venta_relacionada_correccion()',
      'finperz_privado.venta_fudo_de_movimiento_mp(uuid)'];
    for (const rol of ['public', 'anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp', 'finperz_correos',
      'finperz_lectura_saldos', 'finperz_cotizador', 'finperz_aprobador']) {
      for (const firma of firmas) {
        const [r] = await bd<{ p: boolean }[]>`
          select has_function_privilege(${rol}, ${firma}, 'EXECUTE') as p`;
        out[`${rol} ${firma}`] = r.p;
      }
    }
    return out;
  });
  expect(Object.entries(funciones).filter(([, p]) => p), 'ninguna de las cinco funciones se ejecuta directo').toEqual([]);
}, 60_000);

test('criterio 4 · venta_fudo_de_movimiento_mp cubre los cuatro casos del comentario contable', async () => {
  const n = await crearLibro();
  const [medio] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal)
    values (${n.libro}, ${`MP Fudo 384 ${randomUUID().slice(0, 6)}`}, 'cuenta', ${n.a.acreditar}, 'salon') returning id`);
  const m1 = await crearPropina(n, 'f1', 10);
  const [imp] = await conPostgres((bd) => bd<{ importacion_id: string }[]>`
    select importacion_id from public.movimientos_mp where id = ${m1.id}`);
  const vender = async (venta: string, fecha: string, importe: number, propina: number, linea: number,
    extra: { medio?: string; tipo?: string; estado?: string } = {}) => {
    const [p] = await conPostgres((bd) => bd<{ id: string }[]>`
      insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id,
        contrapartida_id, medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id, fudo_detalle)
      values (${n.libro}, ${imp.importacion_id}, ${linea}, ${fecha}::date, 'Venta Fudo inventada',
        ${extra.tipo === 'anulacion' ? 'salida' : 'entrada'}, ${importe}, ${n.a.disponible}, ${n.a.acreditar},
        ${extra.medio ?? medio.id}, ${extra.tipo ?? 'venta'}, ${propina}, ${venta},
        ${extra.estado ? JSON.stringify({ estado_origen: extra.estado }) : null}::text::jsonb) returning id`);
    return p.id;
  };
  const ver = async (movimiento: string) => conPostgres(async (bd) => (await bd<{
    identificada: boolean; numero: string | null; propuesta_id: string | null; propina_marcada_centavos: string | null;
  }[]>`select identificada, numero, propuesta_id, propina_marcada_centavos::text as propina_marcada_centavos
    from finperz_privado.venta_fudo_de_movimiento_mp(${movimiento}::uuid)`)[0]);

  const propuestaIgual = await vender('1042', '2026-11-10', BRUTO, 120000, 100);
  expect(await ver(m1.id)).toEqual({ identificada: true, numero: '1042', propuesta_id: propuestaIgual, propina_marcada_centavos: '120000' });

  const m2 = await crearPropina(n, 'f2', 11);
  const propuesta2 = await vender('1043', '2026-11-11', BRUTO, 100000, 101);
  expect(await ver(m2.id)).toEqual({ identificada: true, numero: '1043', propuesta_id: propuesta2, propina_marcada_centavos: '100000' });

  const m3 = await crearPropina(n, 'f3', 12);
  const propuesta3 = await vender('1044', '2026-11-12', BRUTO, 0, 102);
  expect(await ver(m3.id)).toEqual({ identificada: true, numero: '1044', propuesta_id: propuesta3, propina_marcada_centavos: '0' });

  const m4 = await crearPropina(n, 'f4', 13);
  expect(await ver(m4.id)).toEqual({ identificada: false, numero: null, propuesta_id: null, propina_marcada_centavos: null });

  const m5 = await crearPropina(n, 'f5', 14);
  await vender('1045-A', '2026-11-14', BRUTO, 0, 103);
  await vender('1045-B', '2026-11-14', BRUTO, 0, 104);
  expect(await ver(m5.id)).toEqual({ identificada: false, numero: null, propuesta_id: null, propina_marcada_centavos: null });

  const m6 = await crearPropina(n, 'f6', 15);
  const propuesta6 = await vender('1046', '2026-11-15', BRUTO - 200000, 200000, 105);
  expect(await ver(m6.id)).toEqual({ identificada: true, numero: '1046', propuesta_id: propuesta6, propina_marcada_centavos: '200000' });

  // Pago dividido: 17.000 = 5.000 en efectivo (con 1.200 de propina) + 12.000 por MP; la propina entera queda en el efectivo.
  const [efectivo] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal)
    values (${n.libro}, ${`Efectivo Fudo 384 ${randomUUID().slice(0, 6)}`}, 'cuenta', ${n.a.disponible}, 'salon') returning id`);
  const m7 = await crearPropina(n, 'f7', 16);
  await vender('1047', '2026-11-16', 500000, 120000, 106, { medio: efectivo.id });
  const propuesta7 = await vender('1047', '2026-11-16', 1200000, 0, 107);
  expect(await ver(m7.id)).toEqual({ identificada: true, numero: '1047', propuesta_id: propuesta7, propina_marcada_centavos: '120000' });
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'finperz_privado.venta_fudo_de_movimiento_mp(uuid)',
      '(v.propina_marcada - v.propina_corregida)::bigint as propina_vigente',
      '(sum(coalesce(g.fudo_propina, 0)) - v.propina_corregida)::bigint as propina_vigente');
    const [viejo] = await tx<{ propina_marcada_centavos: string }[]>`
      select propina_marcada_centavos::text as propina_marcada_centavos
      from finperz_privado.venta_fudo_de_movimiento_mp(${m7.id}::uuid)`;
    expect(viejo.propina_marcada_centavos, 'control negativo: con la suma vieja daba 0').toBe('0');
  });

  // El total con propina es solo lo de la cuenta de acreditación más la propina de toda la venta.
  const m8 = await crearPropina(n, 'f8', 17, 1320000);
  await vender('1048', '2026-11-17', 500000, 120000, 108, { medio: efectivo.id });
  const propuesta8 = await vender('1048', '2026-11-17', 1200000, 0, 109);
  expect(await ver(m8.id)).toEqual({ identificada: true, numero: '1048', propuesta_id: propuesta8, propina_marcada_centavos: '120000' });

  const m9 = await crearPropina(n, 'f9', 18, 1820000);
  await vender('1049', '2026-11-18', 500000, 120000, 110, { medio: efectivo.id });
  await vender('1049', '2026-11-18', 1200000, 0, 111);
  expect(await ver(m9.id)).toEqual({ identificada: false, numero: null, propuesta_id: null, propina_marcada_centavos: null });
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'finperz_privado.venta_fudo_de_movimiento_mp(uuid)',
      '(sum(g.importe) + v.propina_marcada)::bigint as total_con_propina',
      `((select sum(x.importe) from public.propuestas x where x.libro_id = g.libro_id and x.fudo_venta_id = g.fudo_venta_id
        and x.fudo_tipo = 'venta' and not x.descartada) + v.propina_marcada)::bigint as total_con_propina`);
    const [viejo] = await tx<{ identificada: boolean }[]>`
      select identificada from finperz_privado.venta_fudo_de_movimiento_mp(${m8.id}::uuid)`;
    expect(viejo.identificada, 'control negativo: con el total viejo la de 13.200 no se identifica').toBe(false);
  });
}, 60_000);

test('criterio 4b · venta_fudo_de_movimiento_mp exige un único cobro aprobado y no identifica ventas anuladas o eliminadas', async () => {
  const n = await crearLibro();
  const [medio] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal)
    values (${n.libro}, ${`MP Fudo 384b ${randomUUID().slice(0, 6)}`}, 'cuenta', ${n.a.acreditar}, 'salon') returning id`);
  const m1 = await crearPropina(n, 'u1', 20);
  const [imp] = await conPostgres((bd) => bd<{ importacion_id: string }[]>`
    select importacion_id from public.movimientos_mp where id = ${m1.id}`);
  const vender = async (venta: string, fecha: string, importe: number, propina: number, linea: number,
    extra: { tipo?: string; estado?: string } = {}) => {
    const [p] = await conPostgres((bd) => bd<{ id: string }[]>`
      insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id,
        contrapartida_id, medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id, fudo_detalle)
      values (${n.libro}, ${imp.importacion_id}, ${linea}, ${fecha}::date, 'Venta Fudo inventada',
        ${extra.tipo === 'anulacion' ? 'salida' : 'entrada'}, ${importe}, ${n.a.disponible}, ${n.a.acreditar},
        ${medio.id}, ${extra.tipo ?? 'venta'}, ${propina}, ${venta},
        ${extra.estado ? JSON.stringify({ estado_origen: extra.estado }) : null}::text::jsonb) returning id`);
    return p.id;
  };
  const ver = async (movimiento: string) => conPostgres(async (bd) => (await bd<{
    identificada: boolean; numero: string | null; propuesta_id: string | null; propina_marcada_centavos: string | null;
  }[]>`select identificada, numero, propuesta_id, propina_marcada_centavos::text as propina_marcada_centavos
    from finperz_privado.venta_fudo_de_movimiento_mp(${movimiento}::uuid)`)[0]);
  const sinVenta = { identificada: false, numero: null, propuesta_id: null, propina_marcada_centavos: null };

  const propuestaUnica = await vender('1050', '2026-11-20', BRUTO, 0, 110);
  expect(await ver(m1.id)).toEqual({ identificada: true, numero: '1050', propuesta_id: propuestaUnica, propina_marcada_centavos: '0' });
  await subirCobros(n, n.a, [{ op: 'u1-dup', bruto: BRUTO, dia: 20 }]);
  expect(await ver(m1.id), 'dos cobros aprobados iguales no identifican').toEqual(sinVenta);

  const m2 = await crearPropina(n, 'u2', 21);
  await vender('1051', '2026-11-21', BRUTO, 0, 111, { estado: 'Eliminada' });
  expect(await ver(m2.id), 'venta eliminada en Fudo').toEqual(sinVenta);

  const m3 = await crearPropina(n, 'u3', 22);
  await vender('1052', '2026-11-22', BRUTO, 0, 112, { estado: 'Anulada' });
  expect(await ver(m3.id), 'venta anulada en Fudo').toEqual(sinVenta);

  const m4 = await crearPropina(n, 'u4', 23);
  await vender('1053', '2026-11-23', BRUTO, 0, 113);
  await vender('1053', '2026-11-23', BRUTO, 0, 114, { tipo: 'anulacion' });
  expect(await ver(m4.id), 'venta con anulación en otro renglón').toEqual(sinVenta);
}, 60_000);

test('puesta al día y rescate histórico · filas anteriores a la migración, conteo informado, sin tocar asientos ni importes e idempotencia', async () => {
  const MIGRACION = readFileSync(new URL('../../supabase/migrations/20270120120000_propinas_mp_estados_y_guardas.sql', import.meta.url), 'utf8');
  const puesta = /-- PUESTA_AL_DIA_PROPINAS_MP_INICIO\s+([\s\S]+?)\s+-- PUESTA_AL_DIA_PROPINAS_MP_FIN/.exec(MIGRACION)?.[1];
  expect(puesta, 'bloque de puesta al día en la migración').toBeDefined();

  const n1 = await crearLibro();
  const confirmada = await crearPropina(n1, 'puesta', 10);
  await conEstado(noEs(n1, confirmada.propuesta!.id, 'era_venta'), 200);
  await conEstado(confirmarUna(n1, confirmada.propuesta!.id), 201);
  await conPostgres((bd) => bd`update public.movimientos_mp set estado_r1 = 'para_r2' where id = ${confirmada.id}`);

  const n2 = await crearLibro();
  const rescatada = await crearPropina(n2, 'rescate', 10);
  await conEstado(noEs(n2, rescatada.propuesta!.id, 'era_venta'), 200);
  const conf = await conEstado(confirmarUna(n2, rescatada.propuesta!.id), 201);
  const asiento = conf.asientos[0].asiento_id as string;
  // Estado histórico anterior a #384-B: la reversa común de una propina MP hoy se rechaza.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.asientos disable trigger asientos_frenar_reversa_propina`;
    await enSql(tx as unknown as TransaccionPrueba, n2, 'revertir_asiento', {
      asiento_id: asiento, fecha: '2026-11-20', motivo: 'Reversa inventada',
    });
    await tx`set constraints all immediate`;
    await tx`alter table public.asientos enable trigger asientos_frenar_reversa_propina`;
  }));
  await conPostgres((bd) => bd`update public.movimientos_mp set estado_r1 = 'para_r2' where id = ${rescatada.id}`);

  const foto = () => conPostgres(async (bd) => (await bd<{ foto: object }[]>`select jsonb_build_object(
    'asientos', (select jsonb_agg(to_jsonb(a) order by a.id) from public.asientos a where a.libro_id in (${n1.libro}, ${n2.libro})),
    'renglones', (select jsonb_agg(to_jsonb(r) order by r.id) from public.renglones r
      join public.asientos a on a.id = r.asiento_id where a.libro_id in (${n1.libro}, ${n2.libro}))
  ) as foto`)[0].foto);
  const antes = await foto();
  const avisos: string[] = [];
  let confirmadasEsperadas = 0;
  let rescatadasEsperadas = 0;
  const cliente = postgres(urlPostgresDePrueba().href, { max: 1, onnotice: (aviso) => avisos.push(aviso.message ?? '') });
  const deshacer = new Error('revertir prueba de puesta al día');
  try {
    await expect(cliente.begin(async (tx) => {
      const [esperadas] = await tx<{ confirmadas: number; rescatadas: number }[]>`
        select (select count(*)::int from public.movimientos_mp m join public.propuestas p on p.id = m.propuesta_id and p.libro_id = m.libro_id
          where m.no_es_propina_en is not null and p.asiento_id is not null
            and not exists (select 1 from public.asientos r where r.libro_id = p.libro_id and r.revierte_a = p.asiento_id)
            and m.estado_r1 is distinct from 'confirmada_otra_cuenta') as confirmadas,
        (select count(*)::int from public.movimientos_mp m join public.propuestas p on p.id = m.propuesta_id and p.libro_id = m.libro_id
          where m.no_es_propina_en is not null and p.asiento_id is not null
            and m.estado_r1 is distinct from 'corregida'
            and exists (select 1 from public.asientos r where r.libro_id = p.libro_id and r.revierte_a = p.asiento_id)) as rescatadas`;
      confirmadasEsperadas = esperadas.confirmadas;
      rescatadasEsperadas = esperadas.rescatadas;
      await tx.unsafe(puesta!);
      const [c1] = await tx<{ estado_r1: string; importe: string }[]>`
        select estado_r1, monto_neto_centavos::text as importe from public.movimientos_mp where id = ${confirmada.id}`;
      expect(c1).toEqual({ estado_r1: 'confirmada_otra_cuenta', importe: netoDe(BRUTO).toString() });
      const [r1] = await tx<{ estado_r1: string; condicion: string; propuesta_id: string | null; venta_pasarela_id: string | null;
        aviso: string | null; revisar_manual_en: string | null; no_es_propina_en: string | null; importe: string }[]>`
        select estado_r1, condicion, propuesta_id, venta_pasarela_id, aviso, revisar_manual_en::text, no_es_propina_en::text,
          monto_neto_centavos::text as importe from public.movimientos_mp where id = ${rescatada.id}`;
      expect(r1).toMatchObject({ estado_r1: 'para_r2', condicion: 'revisar', propuesta_id: null, venta_pasarela_id: null,
        aviso: AVISO_RESCATE, importe: netoDe(BRUTO).toString() });
      expect(r1.revisar_manual_en).not.toBeNull();
      expect(r1.no_es_propina_en).not.toBeNull();
      const [{ foto: despues }] = await tx<{ foto: object }[]>`select jsonb_build_object(
        'asientos', (select jsonb_agg(to_jsonb(a) order by a.id) from public.asientos a where a.libro_id in (${n1.libro}, ${n2.libro})),
        'renglones', (select jsonb_agg(to_jsonb(r) order by r.id) from public.renglones r
          join public.asientos a on a.id = r.asiento_id where a.libro_id in (${n1.libro}, ${n2.libro}))
      ) as foto`;
      expect(despues).toEqual(antes);
      await tx.unsafe(puesta!);
      throw deshacer;
    })).rejects.toBe(deshacer);
  } finally {
    await cliente.end();
  }
  expect(confirmadasEsperadas).toBeGreaterThanOrEqual(1);
  expect(rescatadasEsperadas).toBeGreaterThanOrEqual(1);
  expect(avisos.some((a) => a.includes(`puesta al día de ${confirmadasEsperadas} fila(s)`)
    && a.includes(`rescate de ${rescatadasEsperadas} fila(s)`))).toBe(true);
  expect(avisos.some((a) => a.includes('puesta al día de 0 fila(s)') && a.includes('rescate de 0 fila(s)'))).toBe(true);
  expect(await foto()).toEqual(antes);
});

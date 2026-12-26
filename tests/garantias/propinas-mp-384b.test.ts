// #384-B (parte de #384): corregir una propina de Mercado Pago confirmada.
// Todos los datos son inventados (Café Ejemplo, Billetera Sur, noviembre y diciembre de 2026).
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ persona: null as unknown }));
vi.mock('../../apps/web/auth/sesion', () => ({ leerPersona: async () => mocks.persona }));
vi.mock('../../apps/web/node_modules/next/cache.js', () => ({ revalidatePath: () => undefined }));
vi.mock('../../apps/web/node_modules/next/navigation.js', () => ({
  redirect: (ruta: string) => { throw new Error(`redirección inesperada a ${ruta}`); },
}));

import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as revertirAsiento } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { PUT as configurarPropinas } from '../../apps/web/app/api/v1/libros/[id]/propinas/route';
import { POST as importarMovimientos } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/movimientos/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as noEsPropina } from '../../apps/web/app/api/v1/libros/[id]/propuestas/[propuestaId]/no-es-propina/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Renglon = [dia: number, tipo: string, op: string, importe: number];
type Billetera = { id: string; disponible: string; acreditar: string };
type Libro = { libro: string; sujeto: string; a: Billetera; b: Billetera; persona: Sesion };
type Cobro = { op: string; bruto: number; dia: number; estado?: string; devuelto?: number; hora?: string };
type Movimiento = {
  id: string; condicion: string | null; aviso: string | null; propuesta_id: string | null; estado_r1: string;
  venta_pasarela_id: string | null; no_es_propina_por: string | null; no_es_propina_en: string | null;
  revisar_manual_en: string | null; par_traspaso_id: string | null; linea: number | null;
  propuesta: { id: string; fudo_tipo: string | null; contrapartida_id: string; asiento_id: string | null } | null;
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

async function crearLibro(nombre = `Café Ejemplo 384B ${randomUUID().slice(0, 8)}`, persona = dueno): Promise<Libro> {
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(persona.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'A', desde: '2026-11-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(persona.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
  const libro = libros.find((l: { nombre: string }) => l.nombre === 'Negocio').id as string;
  await conEstado(cargarPlan(solicitud(persona.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  return { libro, sujeto, persona, ...await conBilleteras(persona, libro) };
}

const pedir = (n: Libro, b: Billetera, filas: Renglon[], inicial = 0) => importarMovimientos(
  solicitud(n.persona.token, `/libros/${n.libro}/importaciones/mercado-pago/movimientos`, 'POST', {
    billetera_id: b.id, nombre_archivo: 'movimientos-384b.csv', contenido: csv(filas, inicial),
  }), contexto(n.libro));
const importar = async (n: Libro, b: Billetera, filas: Renglon[], inicial = 0) =>
  conEstado(pedir(n, b, filas, inicial), 201);

const datosCobros = (b: Billetera, cobros: Cobro[]) => ({
  billetera_id: b.id, nombre_archivo: 'cobros-384b.csv', huella: sha(randomUUID()),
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

async function enSql(tx: TransaccionPrueba, n: Libro, operacion: string, datos: object, clave = randomUUID()) {
  await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify({ libro_id: n.libro, ...datos })}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}
const guardar = (n: Libro, operacion: string, datos: object, clave = randomUUID()) =>
  conPostgres((bd) => bd.begin((tx) => enSql(tx as unknown as TransaccionPrueba, n, operacion, datos, clave)));
const subirCobros = (n: Libro, b: Billetera, cobros: Cobro[]) => guardar(n, 'importar_ventas_mp', datosCobros(b, cobros));

const cuentaRol = async (n: Libro, rol: string) => conPostgres(async (bd) => (await bd<{ id: string }[]>`
  select id from public.cuentas where libro_id = ${n.libro} and rol = ${rol} limit 1`)[0]?.id);
const saldo = async (n: Libro, cuentaId: string) => conPostgres(async (bd) => {
  const [r] = await bd<{ s: string }[]>`select coalesce(sum(r.haber - r.debe), 0)::bigint::text as s
    from public.renglones r where r.cuenta_id = ${cuentaId}`;
  return Number(r.s);
});
const saldosDe = (cuentas: Record<string, string>) => conPostgres(async (bd) => {
  const ids = Object.values(cuentas);
  const filas = await bd<{ id: string; s: string }[]>`
    select c.id::text as id, coalesce((select sum(r.haber - r.debe) from public.renglones r where r.cuenta_id = c.id), 0)::bigint::text as s
    from public.cuentas c where c.id = any(${ids}::uuid[])`;
  return Object.fromEntries(Object.entries(cuentas).map(([clave, id]) => [clave, Number(filas.find((f) => f.id === id)?.s ?? 0)]));
});
type AsientoPrevisto = { tipo: string; fecha: string; debe_cuenta_id: string; haber_cuenta_id: string; importe_centavos: string };
const cuentasPrevistas = (pv: Record<string, unknown>) => (pv.asientos_previstos as AsientoPrevisto[])
  .map((a) => [a.tipo, a.debe_cuenta_id, a.haber_cuenta_id]);
async function verificarPrevistos(n: Libro, pv: Record<string, unknown>, resp: Record<string, unknown>) {
  const previstos = (pv.asientos_previstos as AsientoPrevisto[]).map((a) => ({
    tipo: a.tipo, fecha: a.fecha, debe_cuenta_id: a.debe_cuenta_id, haber_cuenta_id: a.haber_cuenta_id,
    importe_centavos: a.importe_centavos,
  }));
  const lista: { tipo: string; id: string }[] = [];
  if (resp.reversa_id) lista.push({ tipo: 'reversa', id: String(resp.reversa_id) });
  if (resp.asiento_nuevo_id) lista.push({ tipo: resp.es_pase_entre_cuentas ? 'pase' : 'nuevo', id: String(resp.asiento_nuevo_id) });
  const escritos: AsientoPrevisto[] = [];
  for (const item of lista) {
    const [a] = await conPostgres((bd) => bd<Omit<AsientoPrevisto, 'tipo'>[]>`
      select a.fecha::text as fecha,
        (select r.cuenta_id::text from public.renglones r where r.asiento_id = a.id and r.debe > 0 order by r.orden limit 1) as debe_cuenta_id,
        (select r.cuenta_id::text from public.renglones r where r.asiento_id = a.id and r.haber > 0 order by r.orden limit 1) as haber_cuenta_id,
        (select (r.debe + r.haber)::text from public.renglones r where r.asiento_id = a.id and r.debe > 0 order by r.orden limit 1) as importe_centavos
      from public.asientos a where a.id = ${item.id} and a.libro_id = ${n.libro}`);
    escritos.push({ tipo: item.tipo, ...a });
  }
  expect(escritos).toEqual(previstos);
}
const leer = async (n: Libro, op: string) => conPostgres(async (bd) => (await bd<Movimiento[]>`
  select m.id, m.condicion, m.aviso, m.propuesta_id, m.estado_r1, m.venta_pasarela_id, m.no_es_propina_por,
    m.no_es_propina_en::text, m.revisar_manual_en::text, m.par_traspaso_id, m.linea,
    case when p.id is null then null else jsonb_build_object('id', p.id, 'fudo_tipo', p.fudo_tipo,
      'contrapartida_id', p.contrapartida_id, 'asiento_id', p.asiento_id) end as propuesta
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
async function propinaConfirmada(n: Libro, op: string, d = 10) {
  const p = await crearPropina(n, op, d);
  const r = await conEstado(confirmarUna(n, p.propuesta!.id), 201);
  return { ...p, estado_r1: 'confirmada_propina', asiento_id: r.asientos[0].asiento_id as string };
}

async function preview(n: Libro, movimiento: string, destino: string, cuenta_id?: string) {
  return conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [r] = await tx<{ v: Record<string, unknown> }[]>`
      select public.previsualizar_correccion_propina_mp(${n.libro}::uuid, ${movimiento}::uuid, ${destino}, ${cuenta_id ?? null}::uuid) as v`;
    await tx`reset role`;
    return r.v;
  }));
}
const corregir = (n: Libro, movimiento: string, destino: string, huella: unknown, extra: object = {}, clave = randomUUID()) =>
  guardar(n, 'corregir_propina_mp', {
    movimiento_id: movimiento, destino, huella: String(huella), motivo: 'Corrección inventada', ...extra,
  }, clave);

async function cerrarMes(n: Libro, mes: string) {
  await conPostgres((bd) => bd`
    insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    values (${n.libro}, ${`${mes}-01`}::date, 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueño de Ejemplo', now())`);
}
async function prepararCierre(n: Libro, mes: string) {
  const r = await guardar(n, 'preparar_cierre', { mes: `${mes}-01`, resultado_control: 'ok' });
  return r.id as string;
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-384b-${randomUUID()}@example.com`, true);
}, 60_000);
afterAll(liberarMotor);

test('criterio 13 y saldo · corregir la tercera de cinco a venta deja las demás, mueve solo su parte y no se re-propone', async () => {
  const n = await crearLibro();
  const propinas = (await cuentaRol(n, 'propinas'))!;
  const confirmadas: Awaited<ReturnType<typeof propinaConfirmada>>[] = [];
  for (let i = 0; i < 5; i++) confirmadas.push(await propinaConfirmada(n, `trece-${i}`, 10 + i));
  const antesBilletera = await saldo(n, n.a.disponible);
  expect(await saldo(n, propinas)).toBe(600000);
  const tercera = confirmadas[2];
  expect(tercera.estado_r1).toBe('confirmada_propina');
  const pv = await preview(n, tercera.id, 'venta');
  expect(pv).toMatchObject({
    puede_confirmar: true, bloqueo: null, modo_mes: 'abierto', fecha_asiento: '2026-11-12',
    billetera_descalce_centavos: '0',
    saldo_propinas: { antes: '600000', despues: '480000', queda_deudor: false },
  });
  expect(pv.asientos_previstos).toHaveLength(2);
  expect((pv.asientos_previstos as { tipo: string }[]).map((a) => a.tipo)).toEqual(['reversa', 'nuevo']);
  const ant = await conPostgres((bd) => bd`select to_jsonb(a) as a from public.asientos a
    where a.id in (${confirmadas[0].asiento_id}, ${confirmadas[1].asiento_id}, ${confirmadas[3].asiento_id}, ${confirmadas[4].asiento_id}) order by a.id`);
  const resp = await corregir(n, tercera.id, 'venta', pv.huella);
  expect(resp).toMatchObject({ estado_r1: 'corregida', destino: 'venta', cuenta_nueva_id: n.a.acreditar,
    importe_centavos: '120000', modo_mes: 'abierto', fecha_asiento: '2026-11-12', es_pase_entre_cuentas: false });
  expect(await saldo(n, propinas)).toBe(480000);
  expect(await saldo(n, n.a.acreditar)).toBe(120000);
  expect(await saldo(n, n.a.disponible)).toBe(antesBilletera);
  for (const otra of [confirmadas[0], confirmadas[1], confirmadas[3], confirmadas[4]]) {
    expect(await leer(n, `p-trece-${[0, 1, 2, 3, 4][confirmadas.indexOf(otra)]}`)).toMatchObject({ estado_r1: 'confirmada_propina', propuesta_id: otra.propuesta!.id });
  }
  expect(await conPostgres((bd) => bd`select to_jsonb(a) as a from public.asientos a
    where a.id in (${confirmadas[0].asiento_id}, ${confirmadas[1].asiento_id}, ${confirmadas[3].asiento_id}, ${confirmadas[4].asiento_id}) order by a.id`)).toEqual(ant);
  const mov = await leer(n, 'p-trece-2');
  expect(mov).toMatchObject({ estado_r1: 'corregida', propuesta_id: tercera.propuesta!.id, condicion: 'de_a_una',
    venta_pasarela_id: null, aviso: null });
  const [cor] = await conPostgres((bd) => bd<{ id: string; destino: string; asiento_billetera_id: string; asiento_corregido_id: string;
    reversa_id: string; asiento_nuevo_id: string; asiento_vigente_id: string; es_pase_entre_cuentas: boolean;
    cuenta_anterior_id: string; cuenta_nueva_id: string; importe_centavos: string; movimiento_mp_id: string; propuesta_id: string;
    venta_pasarela_id: string; anterior_id: string | null }[]>`
    select id, destino, asiento_billetera_id, asiento_corregido_id, reversa_id, asiento_nuevo_id, asiento_vigente_id,
      es_pase_entre_cuentas, cuenta_anterior_id, cuenta_nueva_id, importe_centavos::text, movimiento_mp_id, propuesta_id,
      venta_pasarela_id, anterior_id
    from public.correcciones_propina where libro_id = ${n.libro} and movimiento_mp_id = ${tercera.id}`);
  expect(cor).toMatchObject({ destino: 'venta', asiento_billetera_id: resp.asiento_nuevo_id,
    asiento_corregido_id: tercera.asiento_id, asiento_vigente_id: resp.asiento_nuevo_id, es_pase_entre_cuentas: false,
    cuenta_anterior_id: propinas, cuenta_nueva_id: n.a.acreditar, importe_centavos: '120000',
    movimiento_mp_id: tercera.id, propuesta_id: tercera.propuesta!.id, venta_pasarela_id: tercera.venta_pasarela_id,
    anterior_id: null });
  expect(cor.asiento_nuevo_id).toBe(resp.asiento_nuevo_id);
  expect(cor.reversa_id).toBe(resp.reversa_id);
  // Reimportar/reevaluar no crea nada ni lo vuelve a proponer.
  const asientosAntes = await conPostgres(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${n.libro}`)[0].n);
  const propuestasAntes = await conPostgres(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.propuestas where libro_id = ${n.libro}`)[0].n);
  await conPostgres((bd) => bd`select finperz_privado.reevaluar_movimientos_mp(${n.libro}::uuid)`);
  const s = await conPostgres(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.correcciones_propina where libro_id = ${n.libro}`)[0].n);
  expect(s).toBe(1);
  expect(await conPostgres(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${n.libro}`)[0].n)).toBe(asientosAntes);
  expect(await conPostgres(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.propuestas where libro_id = ${n.libro}`)[0].n)).toBe(propuestasAntes);
  expect(await leer(n, 'p-trece-2')).toMatchObject({ estado_r1: 'corregida', propuesta_id: tercera.propuesta!.id });
  // El desvío de MP deja de contar la propina corregida fuera de Propinas.
  const desvio = await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const [r] = await tx<{ d: { avisos: { fecha: string; detalle: { propinas_mp_centavos: string } }[]; sin_aviso: { fecha: string; detalle: { propinas_mp_centavos: string } }[] } }[]>`
      select public.consultar_desvio_mp(${n.libro}::uuid, '2026-11-01'::date, null) as d`;
    await tx`reset role`;
    return r.d;
  }));
  const delDia = [...desvio.avisos, ...desvio.sin_aviso].find((x) => x.fecha === '2026-11-12');
  expect(delDia?.detalle.propinas_mp_centavos, 'la corregida ya no suma como propina MP').toBe('0');
}, 120_000);

test('criterio 14 · cierre preparado rechaza y al descartarlo entra', async () => {
  const n = await crearLibro();
  const p = await propinaConfirmada(n, 'cierre-14', 10);
  const pedido = await prepararCierre(n, '2026-11');
  const pv = await preview(n, p.id, 'venta');
  expect(pv).toMatchObject({ puede_confirmar: false, bloqueo: 'El período tiene un cierre preparado. Descartá el cierre antes de corregir.' });
  await expect(conPostgres((bd) => bd.begin((tx) => enSql(tx as unknown as TransaccionPrueba, n, 'corregir_propina_mp', {
    movimiento_id: p.id, destino: 'venta', huella: String(pv.huella), motivo: 'Corrección inventada',
  })))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_con_cierre_preparado' });
  expect(await conPostgres(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.correcciones_propina where libro_id = ${n.libro}`)[0].n)).toBe(0);
  await guardar(n, 'descartar_cierre_preparado', { mes: '2026-11-01', pedido_id: pedido });
  const pv2 = await preview(n, p.id, 'venta');
  expect(pv2).toMatchObject({ puede_confirmar: true, bloqueo: null });
  expect((await corregir(n, p.id, 'venta', pv2.huella)).estado_r1).toBe('corregida');
  // Mes destino con cierre preparado en el mes siguiente: también rechaza.
  const m = await crearLibro();
  const q = await propinaConfirmada(m, 'cierre-dest', 10);
  await cerrarMes(m, '2026-11');
  const pedidoDic = await prepararCierre(m, '2026-12');
  const pvDic = await preview(m, q.id, 'venta');
  expect(pvDic).toMatchObject({ puede_confirmar: false, modo_mes: 'cerrado', fecha_asiento: '2026-12-01' });
  await expect(conPostgres((bd) => bd.begin((tx) => enSql(tx as unknown as TransaccionPrueba, m, 'corregir_propina_mp', {
    movimiento_id: q.id, destino: 'venta', huella: String(pvDic.huella), motivo: 'Corrección inventada',
  })))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_con_cierre_preparado' });
  await guardar(m, 'descartar_cierre_preparado', { mes: '2026-12-01', pedido_id: pedidoDic });
  const pvDic2 = await preview(m, q.id, 'venta');
  expect(pvDic2.puede_confirmar).toBe(true);
  expect((await corregir(m, q.id, 'venta', pvDic2.huella)).estado_r1).toBe('corregida');
}, 120_000);

test('cadenas · caso A: abierto a venta, cerrado a Señas y abierto a propina deja Propinas y A liquidar en su lugar', async () => {
  const n = await crearLibro();
  const propinas = (await cuentaRol(n, 'propinas'))!;
  const senas = (await cuentaRol(n, 'ventas_salon'))!;
  const p = await propinaConfirmada(n, 'cadena-a', 10);
  const billetera = await saldo(n, n.a.disponible);
  const cuentas = { billetera: n.a.disponible, propinas, acreditar: n.a.acreditar, senas };
  expect(await saldosDe(cuentas)).toEqual({ billetera, propinas: 120000, acreditar: 0, senas: 0 });
  // En mes abierto, corregir hacia la misma cuenta vigente también se frena.
  const misma = await preview(n, p.id, 'propina');
  expect(misma).toMatchObject({ puede_confirmar: false, bloqueo: 'La cuenta nueva es la misma que la vigente.' });
  await expect(conPostgres((bd) => bd.begin((tx) => enSql(tx as unknown as TransaccionPrueba, n, 'corregir_propina_mp', {
    movimiento_id: p.id, destino: 'propina', huella: String(misma.huella), motivo: 'Misma cuenta inventada',
  })))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propina_mp_misma_cuenta' });
  expect(await saldosDe(cuentas)).toEqual({ billetera, propinas: 120000, acreditar: 0, senas: 0 });

  const pv1 = await preview(n, p.id, 'venta');
  expect(pv1).toMatchObject({ puede_confirmar: true, modo_mes: 'abierto', es_pase_entre_cuentas: false });
  expect(cuentasPrevistas(pv1)).toEqual([
    ['reversa', propinas, n.a.disponible],
    ['nuevo', n.a.disponible, n.a.acreditar],
  ]);
  const r1 = await corregir(n, p.id, 'venta', pv1.huella);
  await verificarPrevistos(n, pv1, r1);
  expect(r1.asiento_billetera_id).toBe(r1.asiento_nuevo_id);
  expect(await saldosDe(cuentas)).toEqual({ billetera, propinas: 0, acreditar: 120000, senas: 0 });

  await cerrarMes(n, '2026-11');
  const pv2 = await preview(n, p.id, 'cuenta', senas);
  expect(pv2).toMatchObject({ puede_confirmar: true, modo_mes: 'cerrado', fecha_asiento: '2026-12-01', es_pase_entre_cuentas: true });
  expect(cuentasPrevistas(pv2)).toEqual([['pase', n.a.acreditar, senas]]);
  const r2 = await corregir(n, p.id, 'cuenta', pv2.huella, { cuenta_id: senas });
  await verificarPrevistos(n, pv2, r2);
  expect(r2.asiento_billetera_id).toBe(r1.asiento_nuevo_id);
  expect(await saldosDe(cuentas)).toEqual({ billetera, propinas: 0, acreditar: 0, senas: 120000 });

  const pv3 = await preview(n, p.id, 'propina');
  expect(pv3).toMatchObject({ puede_confirmar: true, modo_mes: 'abierto', es_pase_entre_cuentas: true,
    cuenta_vigente_id: senas, cuenta_nueva_id: propinas });
  expect(cuentasPrevistas(pv3)).toEqual([
    ['reversa', senas, n.a.acreditar],
    ['pase', n.a.acreditar, propinas],
  ]);
  const r3 = await corregir(n, p.id, 'propina', pv3.huella);
  await verificarPrevistos(n, pv3, r3);
  expect(r3.asiento_billetera_id).toBe(r1.asiento_nuevo_id);
  expect(await saldosDe(cuentas)).toEqual({ billetera, propinas: 120000, acreditar: 0, senas: 0 });
}, 120_000);

test('cadenas · caso B: dos pases cerrados, otra cuenta en enero y volver a la base con una corrección más', async () => {
  const n = await crearLibro();
  const propinas = (await cuentaRol(n, 'propinas'))!;
  const senas = (await cuentaRol(n, 'ventas_salon'))!;
  const otra = n.b.acreditar;
  const p = await propinaConfirmada(n, 'cadena-b', 10);
  const billetera = await saldo(n, n.a.disponible);
  const cuentas = { billetera: n.a.disponible, propinas, acreditar: n.a.acreditar, senas, otra };
  expect(await saldosDe(cuentas)).toEqual({ billetera, propinas: 120000, acreditar: 0, senas: 0, otra: 0 });

  await cerrarMes(n, '2026-11');
  const pv1 = await preview(n, p.id, 'venta');
  expect(pv1).toMatchObject({ puede_confirmar: true, modo_mes: 'cerrado', fecha_asiento: '2026-12-01', es_pase_entre_cuentas: true });
  expect(cuentasPrevistas(pv1)).toEqual([['pase', propinas, n.a.acreditar]]);
  const r1 = await corregir(n, p.id, 'venta', pv1.huella);
  await verificarPrevistos(n, pv1, r1);
  expect(r1.asiento_billetera_id).toBe(p.asiento_id);
  expect(await saldosDe(cuentas)).toEqual({ billetera, propinas: 0, acreditar: 120000, senas: 0, otra: 0 });

  await cerrarMes(n, '2026-12');
  const pv2 = await preview(n, p.id, 'cuenta', senas);
  expect(pv2).toMatchObject({ puede_confirmar: true, modo_mes: 'cerrado', fecha_asiento: '2027-01-01', es_pase_entre_cuentas: true });
  expect(cuentasPrevistas(pv2)).toEqual([['pase', n.a.acreditar, senas]]);
  const r2 = await corregir(n, p.id, 'cuenta', pv2.huella, { cuenta_id: senas });
  await verificarPrevistos(n, pv2, r2);
  expect(r2.asiento_billetera_id).toBe(p.asiento_id);
  expect(await saldosDe(cuentas)).toEqual({ billetera, propinas: 0, acreditar: 0, senas: 120000, otra: 0 });

  const pv3 = await preview(n, p.id, 'cuenta', otra);
  expect(pv3).toMatchObject({ puede_confirmar: true, modo_mes: 'abierto', es_pase_entre_cuentas: true,
    cuenta_vigente_id: senas, cuenta_nueva_id: otra });
  expect(cuentasPrevistas(pv3)).toEqual([
    ['reversa', senas, n.a.acreditar],
    ['pase', n.a.acreditar, otra],
  ]);
  const r3 = await corregir(n, p.id, 'cuenta', pv3.huella, { cuenta_id: otra });
  await verificarPrevistos(n, pv3, r3);
  expect(r3.asiento_billetera_id).toBe(p.asiento_id);
  expect(await saldosDe(cuentas)).toEqual({ billetera, propinas: 0, acreditar: 0, senas: 0, otra: 120000 });

  // Segunda cadena B: volver a la cuenta base deja vigente el pase anterior y una corrección más sale de A liquidar.
  const m = await crearLibro();
  const mPropinas = (await cuentaRol(m, 'propinas'))!;
  const mSenas = (await cuentaRol(m, 'ventas_salon'))!;
  const mOtra = m.b.acreditar;
  const mp = await propinaConfirmada(m, 'cadena-b-vuelta', 10);
  const mBilletera = await saldo(m, m.a.disponible);
  const mCuentas = { billetera: m.a.disponible, propinas: mPropinas, acreditar: m.a.acreditar, senas: mSenas, otra: mOtra };
  expect(await saldosDe(mCuentas)).toEqual({ billetera: mBilletera, propinas: 120000, acreditar: 0, senas: 0, otra: 0 });
  await cerrarMes(m, '2026-11');
  const mpv1 = await preview(m, mp.id, 'venta');
  const mr1 = await corregir(m, mp.id, 'venta', mpv1.huella);
  await verificarPrevistos(m, mpv1, mr1);
  await cerrarMes(m, '2026-12');
  const mpv2 = await preview(m, mp.id, 'cuenta', mSenas);
  const mr2 = await corregir(m, mp.id, 'cuenta', mpv2.huella, { cuenta_id: mSenas });
  await verificarPrevistos(m, mpv2, mr2);
  expect(await saldosDe(mCuentas)).toEqual({ billetera: mBilletera, propinas: 0, acreditar: 0, senas: 120000, otra: 0 });

  const mpv3 = await preview(m, mp.id, 'cuenta', m.a.acreditar);
  expect(mpv3).toMatchObject({ puede_confirmar: true, modo_mes: 'abierto', es_pase_entre_cuentas: false,
    cuenta_vigente_id: mSenas, cuenta_nueva_id: m.a.acreditar });
  expect(cuentasPrevistas(mpv3)).toEqual([['reversa', mSenas, m.a.acreditar]]);
  const mr3 = await corregir(m, mp.id, 'cuenta', mpv3.huella, { cuenta_id: m.a.acreditar });
  await verificarPrevistos(m, mpv3, mr3);
  expect(mr3).toMatchObject({ asiento_nuevo_id: null, asiento_vigente_id: mr1.asiento_nuevo_id, asiento_billetera_id: mp.asiento_id });
  expect(await saldosDe(mCuentas)).toEqual({ billetera: mBilletera, propinas: 0, acreditar: 120000, senas: 0, otra: 0 });

  const mpv4 = await preview(m, mp.id, 'cuenta', mSenas);
  expect(mpv4).toMatchObject({ puede_confirmar: true, modo_mes: 'cerrado', fecha_asiento: '2027-01-01',
    es_pase_entre_cuentas: true, cuenta_vigente_id: m.a.acreditar });
  expect(cuentasPrevistas(mpv4)).toEqual([['pase', m.a.acreditar, mSenas]]);
  const mr4 = await corregir(m, mp.id, 'cuenta', mpv4.huella, { cuenta_id: mSenas });
  await verificarPrevistos(m, mpv4, mr4);
  expect(await saldosDe(mCuentas)).toEqual({ billetera: mBilletera, propinas: 0, acreditar: 0, senas: 120000, otra: 0 });
}, 180_000);

test('criterio 15 y 16 · mes cerrado, pase único, volver a propina y tercera corrección a Señas', async () => {
  const n = await crearLibro();
  const propinas = (await cuentaRol(n, 'propinas'))!;
  const senas = (await cuentaRol(n, 'ventas_salon'))!;
  const p = await propinaConfirmada(n, 'cerrado-15', 10);
  const billeteraAntes = await saldo(n, n.a.disponible);
  await cerrarMes(n, '2026-11');
  const fotoNov = await conPostgres((bd) => bd`select to_jsonb(a) as a from public.asientos a
    where a.libro_id = ${n.libro} and a.fecha < '2026-12-01' order by a.id`);
  const pv = await preview(n, p.id, 'venta');
  expect(pv).toMatchObject({ puede_confirmar: true, modo_mes: 'cerrado', fecha_asiento: '2026-12-01',
    es_pase_entre_cuentas: true, saldo_propinas: { antes: '120000', despues: '0', queda_deudor: false } });
  expect((pv.asientos_previstos as { tipo: string; fecha: string }[])).toEqual([
    expect.objectContaining({ tipo: 'pase', fecha: '2026-12-01' }),
  ]);
  const r1 = await corregir(n, p.id, 'venta', pv.huella);
  expect(r1).toMatchObject({ estado_r1: 'corregida', modo_mes: 'cerrado', fecha_asiento: '2026-12-01', es_pase_entre_cuentas: true });
  expect(await conPostgres((bd) => bd`select to_jsonb(a) as a from public.asientos a
    where a.libro_id = ${n.libro} and a.fecha < '2026-12-01' order by a.id`)).toEqual(fotoNov);
  const pase = await conPostgres(async (bd) => (await bd<{ id: string; numero: number; motivo: string }[]>`
    select id, numero, motivo from public.asientos where id = ${r1.asiento_nuevo_id as string}`)[0]);
  expect(pase.motivo).toContain(String((await conPostgres(async (bd) => (await bd<{ numero: number }[]>`
    select numero from public.asientos where id = ${p.asiento_id}`)[0].numero))));
  expect(await conPostgres(async (bd) => (await bd<{ c: string }[]>`
    select cuenta_id::text as c from public.renglones where asiento_id = ${pase.id} order by orden`).map((x) => x.c)))
    .toEqual([propinas, n.a.acreditar]);
  expect(await saldo(n, n.a.disponible)).toBe(billeteraAntes);
  expect(await saldo(n, propinas)).toBe(0);
  expect(await saldo(n, n.a.acreditar)).toBe(120000);
  // Con el asiento de billetera en mes cerrado, «No sé» se rechaza aunque el pase vigente sea de mes abierto.
  await expect(conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [r] = await tx<{ v: Record<string, unknown> }[]>`
      select public.previsualizar_correccion_propina_mp(${n.libro}::uuid, ${p.id}::uuid, 'revisar', null) as v`;
    await tx`reset role`;
    expect(r.v.puede_confirmar).toBe(false);
    const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
      select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'corregir_propina_mp',
        ${JSON.stringify({ libro_id: n.libro, movimiento_id: p.id, destino: 'revisar', huella: String(r.v.huella), motivo: 'No sé inventado' })}::text::jsonb)`;
    return respuesta;
  }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
  // Con el pase vigente en mes abierto, volver a propina revierte solo el pase (sin mover la billetera).
  const pv2 = await preview(n, p.id, 'propina');
  expect(pv2).toMatchObject({ puede_confirmar: true, modo_mes: 'abierto', fecha_asiento: '2026-12-01',
    es_pase_entre_cuentas: false, saldo_propinas: { antes: '0', despues: '120000', queda_deudor: false } });
  expect(pv2.asientos_previstos).toHaveLength(1);
  expect((pv2.asientos_previstos as { tipo: string }[])[0].tipo).toBe('reversa');
  const r2 = await corregir(n, p.id, 'propina', pv2.huella);
  expect(r2).toMatchObject({ estado_r1: 'corregida', es_pase_entre_cuentas: false, asiento_nuevo_id: null });
  expect(await saldo(n, n.a.disponible)).toBe(billeteraAntes);
  expect(await saldo(n, propinas)).toBe(120000);
  expect(await saldo(n, n.a.acreditar)).toBe(0);
  const cor2 = await conPostgres(async (bd) => (await bd<{ asiento_vigente_id: string; asiento_nuevo_id: string | null; reversa_id: string; es_pase_entre_cuentas: boolean }[]>`
    select asiento_vigente_id, asiento_nuevo_id, reversa_id, es_pase_entre_cuentas from public.correcciones_propina
    where libro_id = ${n.libro} and movimiento_mp_id = ${p.id} order by corregida_en desc, id desc limit 1`)[0]);
  expect(cor2).toMatchObject({ asiento_vigente_id: p.asiento_id, asiento_nuevo_id: null, es_pase_entre_cuentas: false });
  // Tercera corrección sobre A0 (mes cerrado) a Señas: un pase nuevo, nunca mueve la billetera.
  const pv3 = await preview(n, p.id, 'cuenta', senas);
  expect(pv3).toMatchObject({ puede_confirmar: true, modo_mes: 'cerrado', fecha_asiento: '2026-12-01',
    es_pase_entre_cuentas: true });
  expect((pv3.asientos_previstos as { debe_cuenta_id: string; haber_cuenta_id: string }[])[0]).toMatchObject({
    debe_cuenta_id: propinas, haber_cuenta_id: senas,
  });
  const r3 = await corregir(n, p.id, 'cuenta', pv3.huella, { cuenta_id: senas });
  expect(r3).toMatchObject({ estado_r1: 'corregida', es_pase_entre_cuentas: true });
  expect(await saldo(n, n.a.disponible)).toBe(billeteraAntes);
  expect(await saldo(n, propinas)).toBe(0);
  expect(await saldo(n, senas)).toBe(120000);
  expect(await conPostgres(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.renglones r join public.asientos a on a.id = r.asiento_id
    where a.libro_id = ${n.libro} and r.cuenta_id = ${senas}`)[0].n)).toBeGreaterThan(0);
}, 120_000);

test('criterio 16 · pase vigente en mes abierto corregido a Señas y vuelta a propina sin mover la billetera', async () => {
  const n = await crearLibro();
  const propinas = (await cuentaRol(n, 'propinas'))!;
  const senas = (await cuentaRol(n, 'ventas_salon'))!;
  const p = await propinaConfirmada(n, 'pase-abierto', 10);
  const billeteraAntes = await saldo(n, n.a.disponible);
  await cerrarMes(n, '2026-11');
  const pv1 = await preview(n, p.id, 'venta');
  await corregir(n, p.id, 'venta', pv1.huella);
  const pv2 = await preview(n, p.id, 'cuenta', senas);
  expect(pv2).toMatchObject({ puede_confirmar: true, modo_mes: 'abierto', es_pase_entre_cuentas: true });
  expect((pv2.asientos_previstos as { tipo: string; debe_cuenta_id: string; haber_cuenta_id: string }[]).map((a) => [a.tipo, a.debe_cuenta_id, a.haber_cuenta_id]))
    .toEqual([['reversa', n.a.acreditar, propinas], ['pase', propinas, senas]]);
  await corregir(n, p.id, 'cuenta', pv2.huella, { cuenta_id: senas });
  expect(await saldo(n, n.a.disponible)).toBe(billeteraAntes);
  expect(await saldo(n, propinas)).toBe(0);
  expect(await saldo(n, n.a.acreditar)).toBe(0);
  expect(await saldo(n, senas)).toBe(120000);
  // Volver a propina desde el pase vigente: solo reversa del último pase.
  const pv3 = await preview(n, p.id, 'propina');
  expect(pv3).toMatchObject({ puede_confirmar: true, es_pase_entre_cuentas: false });
  expect(pv3.asientos_previstos).toHaveLength(1);
  const r3 = await corregir(n, p.id, 'propina', pv3.huella);
  expect(r3.asiento_nuevo_id).toBeNull();
  expect(await saldo(n, propinas)).toBe(120000);
  expect(await saldo(n, senas)).toBe(0);
  expect(await saldo(n, n.a.disponible)).toBe(billeteraAntes);
}, 120_000);

test('criterio 16 · «No sé» en mes abierto deja solo la reversa y el movimiento vuelve a Revisar sin re-proponerse', async () => {
  const n = await crearLibro();
  const propinas = (await cuentaRol(n, 'propinas'))!;
  const p = await propinaConfirmada(n, 'nose-16', 10);
  const pv = await preview(n, p.id, 'revisar');
  expect(pv).toMatchObject({ puede_confirmar: true, billetera_descalce_centavos: '120000',
    saldo_propinas: { antes: '120000', despues: '0', queda_deudor: false } });
  expect((pv.asientos_previstos as { tipo: string }[]).map((a) => a.tipo)).toEqual(['reversa']);
  const r = await corregir(n, p.id, 'revisar', pv.huella);
  expect(r).toMatchObject({ estado_r1: 'para_r2', destino: 'revisar', reversa_id: expect.any(String), asiento_nuevo_id: null, asiento_vigente_id: null });
  const mov = await leer(n, 'p-nose-16');
  expect(mov).toMatchObject({ estado_r1: 'para_r2', condicion: 'revisar', propuesta_id: null, venta_pasarela_id: null,
    aviso: null, no_es_propina_por: dueno.id });
  expect(mov.no_es_propina_en).not.toBeNull();
  expect(mov.revisar_manual_en).not.toBeNull();
  expect(await saldo(n, propinas)).toBe(0);
  await conPostgres((bd) => bd`select finperz_privado.reevaluar_movimientos_mp(${n.libro}::uuid)`);
  expect(await leer(n, 'p-nose-16')).toMatchObject({ estado_r1: 'para_r2', condicion: 'revisar', propuesta_id: null, no_es_propina_en: mov.no_es_propina_en });
}, 120_000);

test('criterio 17 · reversa común rechazada en propina, en «no es propina» confirmada y en corrección; control negativo', async () => {
  const n = await crearLibro();
  const propina = await propinaConfirmada(n, 'rev-propina', 10);
  const rev = (n_: Libro, asiento: string) => revertirAsiento(
    solicitud(n_.persona.token, `/asientos/${asiento}/reversa`, 'POST', { motivo: 'Reversa inventada', fecha: '2026-11-20' }), contexto(asiento));
  await expect(conEstado(rev(n, propina.asiento_id), 409)).resolves.toBeDefined();
  expect((await leer(n, 'p-rev-propina')).estado_r1).toBe('confirmada_propina');
  // «Era una venta» confirmada.
  const pVenta = await crearPropina(n, 'rev-otra', 11);
  await conEstado(noEs(n, pVenta.propuesta!.id, 'era_venta'), 200);
  const conf = await conEstado(confirmarUna(n, pVenta.propuesta!.id), 201);
  const asientoVenta = conf.asientos[0].asiento_id as string;
  await expect(conEstado(rev(n, asientoVenta), 409)).resolves.toBeDefined();
  expect((await leer(n, 'p-rev-otra')).estado_r1).toBe('confirmada_otra_cuenta');
  // Asiento nuevo de una corrección.
  const pCorr = await propinaConfirmada(n, 'rev-corr', 12);
  const pv = await preview(n, pCorr.id, 'venta');
  const r = await corregir(n, pCorr.id, 'venta', pv.huella);
  await expect(conEstado(rev(n, String(r.asiento_nuevo_id)), 409)).resolves.toBeDefined();
  // Control negativo: sin el trigger, la reversa común de la propina pasa.
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.asientos disable trigger asientos_frenar_reversa_propina`;
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`select public.ejecutar_comando(${randomUUID()}::uuid, 'revertir_asiento',
      ${JSON.stringify({ asiento_id: propina.asiento_id, motivo: 'Reversa inventada', fecha: '2026-11-20' })}::text::jsonb)`;
    expect(await tx`select 1 from public.asientos where libro_id = ${n.libro} and revierte_a = ${propina.asiento_id}`).toHaveLength(1);
  });
  expect((await leer(n, 'p-rev-propina')).estado_r1).toBe('confirmada_propina');
}, 120_000);

test('criterio 2 · saldo deudor avisa, permite corregir, impide apagar y la próxima propina lo compensa', async () => {
  const n = await crearLibro();
  const propinas = (await cuentaRol(n, 'propinas'))!;
  const uno = await propinaConfirmada(n, 'deudor-1', 10);
  const dos = await propinaConfirmada(n, 'deudor-2', 11);
  await guardar(n, 'registrar_asiento', { fecha: '2026-11-15', tipo: 'manual', motivo: 'Reparto inventado',
    renglones: [{ cuenta_id: propinas, debe: '200000' }, { cuenta_id: n.a.disponible, haber: '200000' }] });
  expect(await saldo(n, propinas)).toBe(40000);
  const pv = await preview(n, uno.id, 'venta');
  expect(pv).toMatchObject({ puede_confirmar: true, saldo_propinas: { antes: '40000', despues: '-80000', queda_deudor: true } });
  const r = await corregir(n, uno.id, 'venta', pv.huella);
  expect(r.saldo_propinas).toMatchObject({ despues: '-80000', queda_deudor: true });
  const intento = await configurarPropinas(solicitud(n.persona.token, `/libros/${n.libro}/propinas`, 'PUT', { activar: false }), contexto(n.libro));
  expect(intento.status).toBe(409);
  expect(await intento.text()).toContain('saldo deudor');
  // Otra propina confirmada (1.200) compensa el saldo deudor sin otro asiento.
  const tres = await propinaConfirmada(n, 'deudor-3', 12);
  expect(await saldo(n, propinas)).toBe(40000);
  const r2 = await preview(n, dos.id, 'venta');
  expect(r2.saldo_propinas).toMatchObject({ antes: '40000', despues: '-80000', queda_deudor: true });
  expect(tres.estado_r1).toBe('confirmada_propina');
}, 120_000);

test('sentido inverso y propinas apagadas · confirmada como otra cosa vuelve a propina; apagada frena solo lo que toca Propinas', async () => {
  const n = await crearLibro();
  const propinas = (await cuentaRol(n, 'propinas'))!;
  const p = await crearPropina(n, 'inverso', 10);
  await conEstado(noEs(n, p.propuesta!.id, 'era_venta'), 200);
  await conEstado(confirmarUna(n, p.propuesta!.id), 201);
  expect((await leer(n, 'p-inverso')).estado_r1).toBe('confirmada_otra_cuenta');
  const pv = await preview(n, p.id, 'propina');
  expect(pv).toMatchObject({ puede_confirmar: true, es_pase_entre_cuentas: false,
    saldo_propinas: { antes: '0', despues: '120000', queda_deudor: false } });
  const r = await corregir(n, p.id, 'propina', pv.huella);
  expect(r).toMatchObject({ estado_r1: 'corregida', destino: 'propina', cuenta_nueva_id: propinas });
  expect(await saldo(n, propinas)).toBe(120000);
  expect(await saldo(n, n.a.acreditar)).toBe(0);
  expect(await leer(n, 'p-inverso')).toMatchObject({ estado_r1: 'corregida', propuesta_id: p.propuesta!.id, condicion: 'de_a_una' });

  const m = await crearLibro();
  const q = await crearPropina(m, 'apagada', 10);
  await conEstado(noEs(m, q.propuesta!.id, 'era_venta'), 200);
  await conEstado(confirmarUna(m, q.propuesta!.id), 201);
  expect(await conEstado(configurarPropinas(solicitud(m.persona.token, `/libros/${m.libro}/propinas`, 'PUT', { activar: false }),
    contexto(m.libro)), 200)).toMatchObject({ activadas: false });
  const pvOff = await preview(m, q.id, 'propina');
  expect(pvOff).toMatchObject({ puede_confirmar: false,
    bloqueo: 'Las propinas están desactivadas en este libro: activalas antes de corregir una propina.' });
  await expect(conPostgres((bd) => bd.begin((tx) => enSql(tx as unknown as TransaccionPrueba, m, 'corregir_propina_mp', {
    movimiento_id: q.id, destino: 'propina', huella: String(pvOff.huella), motivo: 'Corrección inventada',
  })))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propinas_desactivadas' });
  const senas = (await cuentaRol(m, 'ventas_salon'))!;
  const pvOtra = await preview(m, q.id, 'cuenta', senas);
  expect(pvOtra.puede_confirmar).toBe(true);
  expect((await corregir(m, q.id, 'cuenta', pvOtra.huella, { cuenta_id: senas })).estado_r1).toBe('corregida');
  expect(await saldo(m, senas)).toBe(120000);
  // Apagada después de corregir a A liquidar: pasar de A liquidar a Señas no toca Propinas y pasa.
  const x = await crearLibro();
  const xp = await propinaConfirmada(x, 'apagada-open', 10);
  const pvX = await preview(x, xp.id, 'venta');
  await corregir(x, xp.id, 'venta', pvX.huella);
  await conEstado(configurarPropinas(solicitud(x.persona.token, `/libros/${x.libro}/propinas`, 'PUT', { activar: false }),
    contexto(x.libro)), 200);
  const xOtra = (await cuentaRol(x, 'ventas_salon'))!;
  const pvXOtra = await preview(x, xp.id, 'cuenta', xOtra);
  expect(pvXOtra.puede_confirmar).toBe(true);
  expect((await corregir(x, xp.id, 'cuenta', pvXOtra.huella, { cuenta_id: xOtra })).estado_r1).toBe('corregida');
  expect(await saldo(x, xOtra)).toBe(120000);
  // El pase de un mes cerrado sí toca Propinas al revertirse: con la opción apagada se frena.
  const y = await crearLibro();
  const yp = await propinaConfirmada(y, 'apagada-cerrada', 10);
  await cerrarMes(y, '2026-11');
  const pvY = await preview(y, yp.id, 'venta');
  await corregir(y, yp.id, 'venta', pvY.huella);
  await conEstado(configurarPropinas(solicitud(y.persona.token, `/libros/${y.libro}/propinas`, 'PUT', { activar: false }),
    contexto(y.libro)), 200);
  const yOtra = (await cuentaRol(y, 'ventas_salon'))!;
  expect(await preview(y, yp.id, 'cuenta', yOtra)).toMatchObject({ puede_confirmar: false,
    bloqueo: 'Las propinas están desactivadas en este libro: activalas antes de corregir una propina.' });
}, 120_000);

test('permisos y contrato · RLS, funciones nuevas, IA/MCP/credencial, huella e idempotencia; pase rechazado', async () => {
  const n = await crearLibro();
  const p = await propinaConfirmada(n, 'perm-1', 10);
  const lector = await entrar(`lector-384b-${randomUUID()}@example.com`, true);
  await conPostgres((bd) => bd`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`);
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
    values (${n.sujeto}, ${lector.id}, 'profesional', 'contador', array['ver'])`);
  const pv = await preview(n, p.id, 'venta');
  // Usuario sin permiso de confirmar.
  await expect(conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await tx.savepoint((sp) => sp`select public.previsualizar_correccion_propina_mp(${n.libro}::uuid, ${p.id}::uuid, 'venta', null)`);
  }))).rejects.toMatchObject({ code: '42501' });
  // IA / MCP / credencial rechazados.
  for (const contextoActor of [
    { actor_tipo: 'ia', canal: 'mcp', credencial_id: randomUUID() },
    { actor_tipo: 'persona', canal: 'mcp' },
    { actor_tipo: 'persona', canal: 'api', credencial_id: randomUUID() },
  ]) {
    await expect(conPostgres((bd) => bd.begin(async (tx) => {
      await comoUsuarioSQL(tx, dueno.id, contextoActor);
      await tx.savepoint((sp) => sp`select public.previsualizar_correccion_propina_mp(${n.libro}::uuid, ${p.id}::uuid, 'venta', null)`);
    }))).rejects.toMatchObject({ code: '42501' });
    await expect(conPostgres((bd) => bd.begin(async (tx) => {
      await comoUsuarioSQL(tx, dueno.id, contextoActor);
      await tx`select public.ejecutar_comando(${randomUUID()}::uuid, 'corregir_propina_mp',
        ${JSON.stringify({ libro_id: n.libro, movimiento_id: p.id, destino: 'venta', huella: pv.huella, motivo: 'Corrección inventada' })}::text::jsonb)`;
    }))).rejects.toMatchObject({ code: '42501' });
  }
  // Permisos de tabla y de las diez funciones nuevas (cinco de #384-B y cinco de #384-A).
  const privilegios = await conPostgres(async (bd) => {
    const roles = ['public', 'anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp', 'finperz_correos',
      'finperz_lectura_saldos', 'finperz_cotizador', 'finperz_aprobador'];
    const out: Record<string, boolean> = {};
    for (const rol of roles) {
      for (const privilegio of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) {
        const [r] = await bd<{ p: boolean }[]>`select has_table_privilege(${rol}, 'public.correcciones_propina', ${privilegio}) as p`;
        out[`tabla:${rol}:${privilegio}`] = r.p;
      }
    }
    const firmas = ['finperz_privado.datos_correccion_propina_mp(uuid,uuid,text,uuid)',
      'finperz_privado.corregir_propina_mp(uuid,jsonb)', 'finperz_privado.exigir_cadena_correccion_propina()',
      'finperz_privado.frenar_reversa_propina_mp()', 'public.previsualizar_correccion_propina_mp(uuid,uuid,text,uuid)',
      'finperz_privado.rechazar_cambio_correccion_propina()', 'finperz_privado.exigir_referencias_correccion_propina()',
      'finperz_privado.proteger_movimiento_relacionado_mp()', 'finperz_privado.proteger_venta_relacionada_correccion()',
      'finperz_privado.venta_fudo_de_movimiento_mp(uuid)'];
    for (const rol of roles) for (const firma of firmas) {
      const [r] = await bd<{ p: boolean }[]>`select has_function_privilege(${rol}, ${firma}, 'EXECUTE') as p`;
      out[`fn:${rol}:${firma}`] = r.p;
    }
    return out;
  });
  expect(Object.entries(privilegios).filter(([k, v]) => k.startsWith('tabla:') && v).map(([k]) => k))
    .toEqual(['tabla:authenticated:SELECT']);
  expect(Object.entries(privilegios).filter(([k, v]) => k.startsWith('fn:') && v).map(([k]) => k))
    .toEqual(['fn:authenticated:public.previsualizar_correccion_propina_mp(uuid,uuid,text,uuid)']);
  // Huella: un cambio posterior en el saldo de Propinas invalida la vista previa.
  const otro = await crearPropina(n, 'perm-otro', 11);
  await conEstado(confirmarUna(n, otro.propuesta!.id), 201);
  await expect(conPostgres((bd) => bd.begin((tx) => enSql(tx as unknown as TransaccionPrueba, n, 'corregir_propina_mp', {
    movimiento_id: p.id, destino: 'venta', huella: pv.huella, motivo: 'Corrección inventada',
  })))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'correccion_propina_cambio' });
  const pv2 = await preview(n, p.id, 'venta');
  // Idempotencia: misma clave devuelve lo mismo y una sola fila.
  const clave = randomUUID();
  const r1 = await corregir(n, p.id, 'venta', pv2.huella, {}, clave);
  const r2 = await corregir(n, p.id, 'venta', pv2.huella, {}, clave);
  expect(r2).toEqual(r1);
  expect(await conPostgres(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.correcciones_propina where libro_id = ${n.libro} and movimiento_mp_id = ${p.id}`)[0].n)).toBe(1);
  // Pase entre billeteras: se rechaza.
  const q = await crearPropina(n, 'perm-pase', 12);
  await conPostgres((bd) => bd`update public.movimientos_mp set par_traspaso_id = ${otro.id} where id = ${q.id}`);
  expect(await preview(n, q.id, 'venta')).toMatchObject({ puede_confirmar: false,
    bloqueo: 'Un pase entre billeteras no se corrige como propina.' });
  await expect(conPostgres((bd) => bd.begin((tx) => enSql(tx as unknown as TransaccionPrueba, n, 'corregir_propina_mp', {
    movimiento_id: q.id, destino: 'venta', huella: '00000000000000000000000000000000', motivo: 'Corrección inventada',
  })))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propina_mp_corregir_pase' });
  // «Cuenta» rechaza Propinas y la propia billetera.
  const propinas = (await cuentaRol(n, 'propinas'))!;
  await expect(conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`select public.previsualizar_correccion_propina_mp(${n.libro}::uuid, ${otro.id}::uuid, 'cuenta', ${propinas}::uuid)`;
  }))).rejects.toMatchObject({ code: 'FZ400' });
  await expect(conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`select public.previsualizar_correccion_propina_mp(${n.libro}::uuid, ${otro.id}::uuid, 'cuenta', ${n.a.disponible}::uuid)`;
  }))).rejects.toMatchObject({ code: 'FZ400' });
}, 120_000);

test('idempotencia · el reintento de corregir_propina_mp exige libro visible y permiso para confirmar', async () => {
  // Dueño propio: esta prueba le baja el rol y le revoca la membresía, sin tocar los demás negocios del mismo CUIT.
  const duena = await entrar(`duena-reintento-384b-${randomUUID()}@example.com`, true);
  const n = await crearLibro(undefined, duena);
  const p = await propinaConfirmada(n, 'reintento-384b', 10);
  const pv = await preview(n, p.id, 'venta');
  const clave = randomUUID();
  const datos = { libro_id: n.libro, movimiento_id: p.id, destino: 'venta', huella: String(pv.huella), motivo: 'Corrección inventada' };
  const contarAsientos = () => conPostgres(async (bd) => (await bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${n.libro}`)[0].n);
  const reintentar = (usuarioId: string) => conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, usuarioId, { actor_tipo: 'persona', canal: 'api' });
    const [r] = await tx<{ respuesta: Record<string, unknown>; repetido: boolean }[]>`
      select respuesta, repetido from public.ejecutar_comando(${clave}::uuid, 'corregir_propina_mp', ${JSON.stringify(datos)}::text::jsonb)`;
    await tx`reset role`;
    return r;
  }));
  const r1 = await reintentar(n.persona.id);
  expect(r1.repetido).toBe(false);
  const asientos = await contarAsientos();
  const r2 = await reintentar(n.persona.id);
  expect(r2).toEqual({ respuesta: r1.respuesta, repetido: true });
  expect(await contarAsientos()).toBe(asientos);
  // Baja a solo lectura: ya no puede confirmar y el reintento no devuelve la respuesta guardada.
  await conPostgres((bd) => bd`update public.membresias set rol = 'lectura', especialidad = null, permisos = array['ver']
    where sujeto_id = ${n.sujeto} and usuario_id = ${n.persona.id}`);
  await expect(reintentar(n.persona.id)).rejects.toMatchObject({ code: '42501', constraint_name: 'propuestas_permiso_confirmar' });
  // Sin membresía: el libro deja de ser visible.
  await conPostgres((bd) => bd`delete from public.membresias where sujeto_id = ${n.sujeto} and usuario_id = ${n.persona.id}`);
  await expect(reintentar(n.persona.id)).rejects.toMatchObject({ code: 'P0002' });
  expect(await contarAsientos()).toBe(asientos);
}, 120_000);

test('desvío MP · propina vieja sin contrapartida cuenta; corregir a otra cuenta la descuenta y volver a Propinas la suma', async () => {
  const propinasMpDelDia = (n: Libro, fecha: string) => conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [r] = await tx<{ d: { avisos: { fecha: string; detalle: { propinas_mp_centavos: string } }[];
      sin_aviso: { fecha: string; detalle: { propinas_mp_centavos: string } }[] } }[]>`
      select public.consultar_desvio_mp(${n.libro}::uuid, '2026-11-01'::date, null) as d`;
    await tx`reset role`;
    return [...r.d.avisos, ...r.d.sin_aviso].find((x) => x.fecha === fecha)?.detalle.propinas_mp_centavos;
  }));
  // Ruta vieja: propuesta propina_mp sin contrapartida.
  const viejo = await crearLibro();
  const pViejo = await crearPropina(viejo, 'desvio-viejo', 10);
  await conPostgres((bd) => bd`update public.propuestas set contrapartida_id = null where id = ${pViejo.propuesta!.id}`);
  expect(await propinasMpDelDia(viejo, '2026-11-10')).toBe('120000');
  // Corregir a otra cuenta la descuenta del desvío y volver a Propinas la vuelve a sumar.
  const n = await crearLibro();
  const senas = (await cuentaRol(n, 'ventas_salon'))!;
  const p = await propinaConfirmada(n, 'desvio-vuelta', 11);
  expect(await propinasMpDelDia(n, '2026-11-11')).toBe('120000');
  const pv1 = await preview(n, p.id, 'cuenta', senas);
  await corregir(n, p.id, 'cuenta', pv1.huella, { cuenta_id: senas });
  expect(await propinasMpDelDia(n, '2026-11-11')).toBe('0');
  const pv2 = await preview(n, p.id, 'propina');
  expect((await corregir(n, p.id, 'propina', pv2.huella)).estado_r1).toBe('corregida');
  expect(await propinasMpDelDia(n, '2026-11-11')).toBe('120000');
}, 120_000);

test('obligatorios · cadena mismo movimiento, origen mp exige movimiento, rescate histórico y venta Fudo antes de responder', async () => {
  // origen = mp exige movimiento_mp_id.
  const n = await crearLibro();
  await expect(conPostgres(async (bd) => bd.begin((tx) => tx`
    insert into public.correcciones_propina (libro_id, origen, destino, importe_centavos, motivo, corregida_por)
    values (${n.libro}, 'mp', 'revisar', 1000, 'Sin movimiento', ${dueno.id})`)))
    .rejects.toMatchObject({ code: '23514', constraint_name: 'correcciones_propina_mp_movimiento' });
  // Cadena de otro movimiento rechazada.
  const p1 = await propinaConfirmada(n, 'cad-1', 10);
  const p2 = await propinaConfirmada(n, 'cad-2', 11);
  const [raiz] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.correcciones_propina (libro_id, origen, movimiento_mp_id, propuesta_id, asiento_billetera_id,
      destino, cuenta_anterior_id, cuenta_nueva_id, importe_centavos, motivo, corregida_por)
    values (${n.libro}, 'mp', ${p1.id}, ${p1.propuesta!.id}, ${p1.asiento_id}, 'revisar',
      (select id from public.cuentas where libro_id = ${n.libro} and rol = 'propinas'), ${n.a.acreditar}, 120000, 'Raíz', ${dueno.id}) returning id`);
  await expect(conPostgres(async (bd) => bd.begin((tx) => tx`
    insert into public.correcciones_propina (libro_id, origen, movimiento_mp_id, propuesta_id, anterior_id, asiento_billetera_id,
      destino, cuenta_nueva_id, importe_centavos, motivo, corregida_por)
    values (${n.libro}, 'mp', ${p2.id}, ${p2.propuesta!.id}, ${raiz.id}, ${p2.asiento_id}, 'revisar',
      ${n.a.acreditar}, 120000, 'Encadenada de otro', ${dueno.id})`)))
    .rejects.toMatchObject({ code: 'FZ400', constraint_name: 'correcciones_propina_cadena_mismo_movimiento' });
  // Rescate histórico del bloque de la migración.
  const r = await crearLibro();
  const h = await crearPropina(r, 'rescate-b', 10);
  await conEstado(noEs(r, h.propuesta!.id, 'era_venta'), 200);
  const conf = await conEstado(confirmarUna(r, h.propuesta!.id), 201);
  const asiento = conf.asientos[0].asiento_id as string;
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.asientos disable trigger asientos_frenar_reversa_propina`;
    await tx`insert into public.asientos (libro_id, fecha, tipo, motivo, revierte_a, registrado_por, actor_tipo, canal)
      values (${r.libro}, '2026-11-20', 'reversa', 'Reversa histórica inventada', ${asiento}, ${dueno.id}, 'persona', 'api') returning id`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      select a.id, rr.orden, rr.cuenta_id, rr.haber, rr.debe, rr.moneda from public.asientos a
      join public.renglones rr on rr.asiento_id = ${asiento}
      where a.libro_id = ${r.libro} and a.revierte_a = ${asiento}`;
    await tx`set constraints all immediate`;
    await tx`alter table public.asientos enable trigger asientos_frenar_reversa_propina`;
  }));
  const [trigger] = await conPostgres((bd) => bd<{ tgenabled: string }[]>`
    select tgenabled::text as tgenabled from pg_trigger
    where tgrelid = 'public.asientos'::regclass and tgname = 'asientos_frenar_reversa_propina'`);
  expect(trigger.tgenabled).toBe('O');
  // Otra propina confirmada sigue rechazando la reversa común tras el rescate.
  const otraPropina = await propinaConfirmada(r, 'rescate-freno', 11);
  const reversaComun = await revertirAsiento(
    solicitud(r.persona.token, `/asientos/${otraPropina.asiento_id}/reversa`, 'POST',
      { motivo: 'Reversa inventada', fecha: '2026-11-20' }), contexto(otraPropina.asiento_id));
  expect(reversaComun.status).toBe(409);
  expect((await leer(r, 'p-rescate-b')).estado_r1).toBe('confirmada_otra_cuenta');
  // Una corrección ya hecha no se toca por el rescate.
  const c = await crearLibro();
  const corregida = await crearPropina(c, 'rescate-corr', 10);
  await conEstado(noEs(c, corregida.propuesta!.id, 'era_venta'), 200);
  await conEstado(confirmarUna(c, corregida.propuesta!.id), 201);
  const pvCorr = await preview(c, corregida.id, 'propina');
  await corregir(c, corregida.id, 'propina', pvCorr.huella);
  const snapshot = (movId: string) => conPostgres(async (bd) => (await bd<{ fila: object }[]>`
    select to_jsonb(m) as fila from public.movimientos_mp m where id = ${movId}`)[0].fila);
  const antesCorregida = await snapshot(corregida.id);
  const antesRescatada = await snapshot(h.id);
  const { readFileSync } = await import('node:fs');
  const mig = readFileSync(new URL('../../supabase/migrations/20270121120000_propinas_mp_corregir.sql', import.meta.url), 'utf8');
  const bloque = /-- RESCATE_PROPINAS_MP_INICIO\s+([\s\S]+?)\s+-- RESCATE_PROPINAS_MP_FIN/.exec(mig)?.[1];
  expect(bloque).toBeDefined();
  await conPostgres(async (bd) => bd.begin(async (tx) => {
    await tx.unsafe(bloque!);
    const [mov] = await tx<{ estado_r1: string; condicion: string; propuesta_id: string | null; venta_pasarela_id: string | null; aviso: string; revisar_manual_en: string | null }[]>`
      select estado_r1, condicion, propuesta_id, venta_pasarela_id, aviso, revisar_manual_en::text from public.movimientos_mp where id = ${h.id}`;
    expect(mov).toMatchObject({ estado_r1: 'para_r2', condicion: 'revisar', propuesta_id: null, venta_pasarela_id: null,
      aviso: AVISO_RESCATE });
    expect(mov.revisar_manual_en).not.toBeNull();
    const foto = async () => (await tx<{ rescatada: object; corregida: object }[]>`
      select (select to_jsonb(m) from public.movimientos_mp m where m.id = ${h.id}) as rescatada,
        (select to_jsonb(m) from public.movimientos_mp m where m.id = ${corregida.id}) as corregida`)[0];
    const trasPrimera = await foto();
    expect(trasPrimera.corregida).toEqual(antesCorregida);
    expect(trasPrimera.rescatada).toEqual({ ...antesRescatada, estado_r1: 'para_r2', condicion: 'revisar',
      propuesta_id: null, venta_pasarela_id: null, aviso: AVISO_RESCATE, revisar_manual_en: expect.any(String) });
    await tx.unsafe(bloque!);
    expect(await foto()).toEqual(trasPrimera);
  }));
  // «No es propina» consulta la venta de Fudo antes de soltar el cobro.
  const v = await crearLibro();
  const [medio] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal)
    values (${v.libro}, ${`MP Fudo 384B ${randomUUID().slice(0, 6)}`}, 'cuenta', ${v.a.acreditar}, 'salon') returning id`);
  const mov = await crearPropina(v, 'fudo-antes', 10);
  const [imp] = await conPostgres((bd) => bd<{ importacion_id: string }[]>`
    select importacion_id from public.movimientos_mp where id = ${mov.id}`);
  const [venta] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id,
      contrapartida_id, medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id)
    values (${v.libro}, ${imp.importacion_id}, 100, '2026-11-10'::date, 'Venta Fudo inventada', 'entrada', ${BRUTO},
      ${v.a.disponible}, ${v.a.acreditar}, ${medio.id}, 'venta', 120000, '1042') returning id`);
  const resp = await noEs(v, mov.propuesta!.id, 'era_venta');
  expect(resp.status).toBe(200);
  expect(await resp.json()).toMatchObject({ respuesta: 'era_venta', venta_fudo: {
    identificada: true, numero: '1042', propuesta_id: venta.id, propina_marcada_centavos: '120000' } });
  expect((await leer(v, 'p-fudo-antes')).venta_pasarela_id).toBeNull();
  // El mensaje de propuesta ya confirmada dirige a Corregir.
  const otra = await propinaConfirmada(v, 'descartar-texto', 11);
  const rechazo = await noEs(v, otra.propuesta!.id, 'era_venta');
  expect(rechazo.status).toBe(409);
  expect(await rechazo.text()).toContain('Para cambiarla, usá Corregir.');
}, 120_000);

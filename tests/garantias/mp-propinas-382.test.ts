// #382 · Propinas de Mercado Pago: «no es propina» con tres respuestas y confirmación en grupo.
// Todos los datos son inventados (Café Ejemplo, billeteras Sur A y Sur B, noviembre de 2026).
import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ persona: null as unknown }));
vi.mock('../../apps/web/auth/sesion', () => ({ leerPersona: async () => mocks.persona }));
vi.mock('../../apps/web/node_modules/next/cache.js', () => ({ revalidatePath: () => undefined }));
vi.mock('../../apps/web/node_modules/next/navigation.js', () => ({
  redirect: (ruta: string) => { throw new Error(`redirección inesperada a ${ruta}`); },
}));

import { revisar } from '../../apps/web/app/bandeja/acciones';
import { POST as revertir } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarMovimientos } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/movimientos/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as noEsPropina } from '../../apps/web/app/api/v1/libros/[id]/propuestas/[propuestaId]/no-es-propina/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { GET as consultarLote, POST as confirmarLote } from '../../apps/web/app/api/v1/libros/[id]/propuestas/propinas-mp/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src';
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
  revisar_manual_en: string | null; propuesta: Propuesta | null;
};
type Lote = {
  elegibles: { propuesta_id: string; movimiento_id: string; operacion_mp_id: string; fecha: string; importe_centavos: string }[];
  cantidad: number; total_centavos: string;
  fuera: { propuesta_id: string | null; movimiento_id: string; operacion_mp_id: string; motivo: string }[];
  huella: string;
};

const LIQ = 'Liquidación de dinero';
const BRUTOS = [1_000_003, 1_370_011, 1_810_019, 2_330_027, 2_950_033];
const AVISO_RESCATE = 'Fijate si ya lo cargaste a mano';
let dueno: Sesion;

const sha = (texto: string) => createHash('sha256').update(texto).digest('hex');
const pesos = (centavos: number) => (centavos / 100).toFixed(2).replace('.', ',');
const dia = (n: number) => String(n).padStart(2, '0');
const netoDe = (bruto: number) => Math.floor((bruto * 10 + 50) / 100);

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

async function crearLibro(nombre = `Café Ejemplo 382 ${randomUUID().slice(0, 8)}`): Promise<Libro> {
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
    billetera_id: b.id, nombre_archivo: 'movimientos-382.csv', contenido: csv(filas, inicial),
  }), contexto(n.libro));
const importar = async (n: Libro, b: Billetera, filas: Renglon[], inicial = 0) =>
  conEstado(pedir(n, b, filas, inicial), 201);

const datosCobros = (b: Billetera, cobros: Cobro[]) => ({
  billetera_id: b.id, nombre_archivo: 'cobros-382.csv', huella: sha(randomUUID()),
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

const datosFudo = (filas: [dia: number, importe: number, medio: string][]) => ({
  formato: 'fudo_gastos', nombre_archivo: 'gastos-382.xlsx', huella: sha(randomUUID()),
  filas: filas.map(([d, importe, medio], i) => ({
    linea: i + 2, fecha: `2026-11-${dia(d)}`, concepto: `Gasto de ejemplo ${i}`, sentido: 'salida', importe: String(importe),
    propina: '0', medio_pago: medio, tipo_movimiento: 'gasto', venta_id: `G-${randomUUID().slice(0, 8)}`,
    canal_origen: null, detalle: {}, requiere_ia: false,
  })),
});
const subirFudo = (n: Libro, filas: [dia: number, importe: number, medio: string][]) =>
  guardar(n, 'importar_fudo', datosFudo(filas));

async function enSql(tx: TransaccionPrueba, n: Libro, operacion: string, datos: object) {
  await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify({ libro_id: n.libro, ...datos })}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}
const guardar = (n: Libro, operacion: string, datos: object) => conPostgres((bd) => bd.begin((tx) => enSql(tx, n, operacion, datos)));

const cuenta = async (n: Libro, codigo: string) => conPostgres(async (bd) => (await bd<{ id: string }[]>`
  select id from public.cuentas where libro_id = ${n.libro} and codigo = ${codigo}`)[0]?.id);

const leer = (n: Libro, op: string) => conPostgres(async (bd) => (await bd<Movimiento[]>`
  select m.id, m.condicion, m.aviso, m.propuesta_id, m.estado_r1, m.venta_pasarela_id,
    m.no_es_propina_por, m.no_es_propina_en::text, m.revisar_manual_en::text,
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
const corregir = (n: Libro, propuesta: string, datos: object) => corregirPropuesta(
  solicitud(n.persona.token, `/propuestas/${propuesta}`, 'PATCH', datos), contexto(propuesta));

const verLote = (n: Libro, sesion = n.persona) => consultarLote(
  solicitud(sesion.token, `/libros/${n.libro}/propuestas/propinas-mp`), { params: Promise.resolve({ id: n.libro }) });
const confirmarGrupo = (n: Libro, movimientos: string[], huella: string, clave = randomUUID(), sesion = n.persona) =>
  confirmarLote(solicitud(sesion.token, `/libros/${n.libro}/propuestas/propinas-mp`, 'POST', { movimientos, huella }, clave),
    { params: Promise.resolve({ id: n.libro }) });
const confirmarUna = (n: Libro, propuesta: string) => confirmarPropuestas(
  solicitud(n.persona.token, `/libros/${n.libro}/propuestas/confirmacion`, 'POST', { propuestas: [propuesta] }), contexto(n.libro));

async function aprobarNoviembre(tx: TransaccionPrueba, n: Libro) {
  await tx`alter table public.periodos disable trigger user`;
  await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
    values (${n.libro}, '2026-11-01', 'ok', ${n.persona.id}, 'persona', 'api', ${n.persona.id}, 'Dueño de Ejemplo', now())`;
  await tx`set constraints all immediate`;
  await tx`alter table public.periodos enable trigger user`;
}

async function cambiar(tx: TransaccionPrueba, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), de).toHaveLength(2);
  await tx.unsafe(def.replace(de, a));
}

async function reevaluar(tx: TransaccionPrueba, n: Libro) {
  await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
  await tx`reset role`;
  await tx`select finperz_privado.reevaluar_movimientos_mp(${n.libro}::uuid)`;
}

async function crearUna(n: Libro, op: string, d = 10) {
  const bruto = BRUTOS[0];
  await subirCobros(n, n.a, [{ op: `c-${op}`, bruto, dia: d }]);
  await importar(n, n.a, [[d, LIQ, `c-${op}`, bruto], [d, 'Transferencia recibida Propina', `p-${op}`, netoDe(bruto)]]);
  return leer(n, `p-${op}`);
}

async function crearCinco(n: Libro, d = 10) {
  await subirCobros(n, n.a, BRUTOS.map((bruto, i) => ({ op: `c-${d}-${i}`, bruto, dia: d })));
  const filas: Renglon[] = [];
  BRUTOS.forEach((bruto, i) => {
    filas.push([d, LIQ, `c-${d}-${i}`, bruto]);
    filas.push([d, `Transferencia recibida Propina ${i}`, `p-${d}-${i}`, netoDe(bruto)]);
  });
  await importar(n, n.a, filas);
  return filas;
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-382-${randomUUID()}@example.com`, true);
}, 60_000);
afterAll(liberarMotor);

test('criterio 1 y 6 · cinco propinas elegibles, una tanda, cinco asientos y solo una persona gana la carrera', async () => {
  const n = await crearLibro();
  const filas = await crearCinco(n);
  const total = BRUTOS.reduce((t, b) => t + netoDe(b), 0).toString();
  const vista = await conEstado(verLote(n), 200) as Lote;
  expect(vista).toMatchObject({ cantidad: 5, total_centavos: total });
  expect(vista.elegibles).toHaveLength(5);
  expect(vista.huella).toMatch(/^[0-9a-f]{32}$/);
  expect(vista.elegibles.map((e) => e.operacion_mp_id).sort()).toEqual([0, 1, 2, 3, 4].map((i) => `p-10-${i}`).sort());
  const movimientos = vista.elegibles.map((e) => e.movimiento_id);

  // La IA no puede confirmar el grupo ni siquiera desde SQL directo.
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'ia', canal: 'api' });
    await expect(tx.savepoint((sp) => sp`
      select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'confirmar_lote_propinas_mp',
        ${JSON.stringify({ libro_id: n.libro, movimientos, huella: vista.huella })}::text::jsonb)`))
      .rejects.toMatchObject({ code: '42501' });
  });
  // Control negativo de la guarda propia del lote: sin ella (y las demás de IA), la IA confirma.
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'ia', canal: 'api' });
    await tx`reset role`;
    const llamada = (sp: TransaccionPrueba) => sp`select finperz_privado.confirmar_lote_propinas_mp(${n.libro}::uuid,
      ${JSON.stringify(movimientos)}::text::jsonb, ${vista.huella}) as r`;
    await expect(tx.savepoint((sp) => llamada(sp)))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propinas_mp_lote_solo_persona' });
    await cambiar(tx, 'finperz_privado.confirmar_lote_propinas_mp(uuid,jsonb,text)',
      "  if v_contexto.actor_tipo <> 'persona' then", '  if false then');
    await cambiar(tx, 'finperz_privado.confirmar_propuestas(uuid,jsonb)',
      `    if v_propuesta.fudo_tipo = 'propina_mp' then\n      if v_contexto.actor_tipo <> 'persona' then`,
      `    if v_propuesta.fudo_tipo = 'propina_mp' then\n      if false then`);
    await tx.unsafe(`create or replace function finperz_privado.exigir_confirmacion(p_propuesta public.propuestas)
      returns void language plpgsql set search_path = '' as $$ begin return; end; $$`);
    const [{ id: regla }] = await (async () => {
      await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
      await tx`reset role`;
      const fila = await tx<{ id: string }[]>`
        insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por)
        select ${n.libro}, 'propina mp', contrapartida_id, ${n.persona.id} from public.propuestas
        where id = ${vista.elegibles[0].propuesta_id} returning id`;
      await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'ia', canal: 'api' });
      await tx`reset role`;
      return fila;
    })();
    for (const e of vista.elegibles) {
      await tx`update public.propuestas set regla_id = ${regla} where id = ${e.propuesta_id}`;
    }
    const [r] = await llamada(tx);
    expect((r.r as { asientos: unknown[] }).asientos).toHaveLength(5);
  });

  // Dos personas confirman a la vez: una gana y la otra recibe conflicto.
  const contador = await entrar(`contador-382-${randomUUID()}@example.com`, true);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${contador.id}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${n.sujeto}, ${contador.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])`;
  });
  const claveA = randomUUID();
  const claveB = randomUUID();
  const [rA, rB] = await Promise.all([
    confirmarGrupo(n, movimientos, vista.huella, claveA),
    confirmarGrupo(n, movimientos, vista.huella, claveB, contador),
  ]);
  expect([rA.status, rB.status].sort()).toEqual([201, 409]);
  const ganador = rA.status === 201 ? { r: rA, clave: claveA, sesion: n.persona } : { r: rB, clave: claveB, sesion: contador };
  const cuerpo = await ganador.r.json();
  expect(cuerpo).toMatchObject({ cantidad: 5, total_centavos: total });
  expect(cuerpo.asientos).toHaveLength(5);
  expect(cuerpo.tanda_id).toBeTruthy();

  // Repetir con la misma clave devuelve lo mismo; con otra, rechaza porque ya están confirmadas.
  const repetida = await confirmarGrupo(n, movimientos, vista.huella, ganador.clave, ganador.sesion);
  expect(repetida.status).toBe(201);
  expect(await repetida.json()).toEqual(cuerpo);
  expect((await confirmarGrupo(n, movimientos, vista.huella)).status).toBe(409);

  // La tanda es inmutable: no se cambia ni se borra; con su control negativo.
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`update public.tandas_propinas_mp set cantidad = 1 where libro_id = ${n.libro}`))
      .rejects.toMatchObject({ code: '23001', constraint_name: 'tandas_propinas_mp_inmutables' });
    await expect(tx.savepoint((sp) => sp`delete from public.tandas_propinas_mp where libro_id = ${n.libro}`))
      .rejects.toMatchObject({ code: '23001', constraint_name: 'tandas_propinas_mp_inmutables' });
    await tx`alter table public.tandas_propinas_mp disable trigger tandas_propinas_mp_inmutables`;
    await tx`update public.tandas_propinas_mp set cantidad = 1 where libro_id = ${n.libro}`;
    expect((await tx<{ cantidad: number }[]>`select cantidad from public.tandas_propinas_mp where libro_id = ${n.libro}`)[0].cantidad).toBe(1);
  });

  // Un asiento por propina, con su número de operación, y una sola tanda.
  const datos = await conPostgres(async (bd) => ({
    tandas: await bd<{ cantidad: number; total_centavos: string; huella: string; creada_por: string }[]>`
      select cantidad, total_centavos::text, huella, creada_por from public.tandas_propinas_mp where libro_id = ${n.libro}`,
    asientos: await bd<{ motivo: string; propuesta_id: string; tanda_propina_id: string; cuenta_id: string; debe: string; haber: string }[]>`
      select a.motivo, p.id as propuesta_id, p.tanda_propina_id, r.cuenta_id, r.debe::text, r.haber::text
      from public.asientos a join public.propuestas p on p.asiento_id = a.id join public.renglones r on r.asiento_id = a.id
      where a.libro_id = ${n.libro} order by a.id, r.orden`,
    movimientos: await bd<{ operacion_mp_id: string; estado_r1: string }[]>`
      select operacion_mp_id, estado_r1 from public.movimientos_mp where libro_id = ${n.libro} and operacion_mp_id like 'p-10-%' order by 1`,
    auditoria: await bd<{ n: number }[]>`select count(*)::int as n from public.auditoria
      where sujeto_id = ${n.sujeto} and accion = 'confirmar_lote_propinas_mp' and detalle->>'tanda_id' = ${cuerpo.tanda_id}`,
  }));
  expect(datos.tandas).toEqual([{ cantidad: 5, total_centavos: total, huella: vista.huella, creada_por: ganador.sesion.id }]);
  expect(datos.asientos).toHaveLength(10);
  expect(new Set(datos.asientos.map((a) => a.propuesta_id)).size).toBe(5);
  for (const a of datos.asientos) {
    expect(a.tanda_propina_id).toBe(cuerpo.tanda_id);
    expect(a.motivo).toMatch(/MP p-10-[0-4] · Transferencia recibida Propina/);
    expect(a.debe === a.haber || a.debe === '0' || a.haber === '0').toBe(true);
  }
  expect(datos.movimientos.every((m) => m.estado_r1 === 'confirmada_propina')).toBe(true);
  expect(datos.auditoria).toEqual([{ n: 1 }]);

  // Reimportar el archivo no crea nada.
  const respetida = await importar(n, n.a, filas);
  expect(respetida).toMatchObject({ repetida: true });
  const conteos = await conPostgres(async (bd) => (await bd<{ a: number; t: number }[]>`
    select (select count(*)::int from public.asientos where libro_id = ${n.libro}) as a,
      (select count(*)::int from public.tandas_propinas_mp where libro_id = ${n.libro}) as t`)[0]);
  expect(conteos).toEqual({ a: 5, t: 1 });
}, 90_000);

test('lote · confirmar solo 3 de 5 deja las otras dos pendientes', async () => {
  const n = await crearLibro();
  await crearCinco(n);
  const vista = await conEstado(verLote(n), 200) as Lote;
  const tres = vista.elegibles.slice(0, 3);
  const totalTres = tres.reduce((t, e) => t + BigInt(e.importe_centavos), BigInt(0)).toString();
  const res = await conEstado(confirmarGrupo(n, tres.map((e) => e.movimiento_id), vista.huella), 201);
  expect(res).toMatchObject({ cantidad: 3, total_centavos: totalTres });
  expect(res.asientos).toHaveLength(3);
  const restante = await conEstado(verLote(n), 200) as Lote;
  expect(restante.cantidad).toBe(2);
  expect(restante.huella).not.toBe(vista.huella);
  const db = await conPostgres(async (bd) => ({
    asientos: (await bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${n.libro}`)[0].n,
    pendientes: (await bd<{ n: number }[]>`select count(*)::int as n from public.propuestas
      where libro_id = ${n.libro} and fudo_tipo = 'propina_mp' and asiento_id is null and not descartada`)[0].n,
    tandas: await bd<{ cantidad: number; total_centavos: string }[]>`
      select cantidad, total_centavos::text from public.tandas_propinas_mp where libro_id = ${n.libro}`,
  }));
  expect(db).toEqual({ asientos: 3, pendientes: 2, tandas: [{ cantidad: 3, total_centavos: totalTres }] });
}, 60_000);

test('criterio 2 · si una de las cinco cambia después de la vista previa no se confirma ninguna; sin huella se confirma lo no visto', async () => {
  const n = await crearLibro();
  await crearCinco(n);
  const vista = await conEstado(verLote(n), 200) as Lote;
  const movimientos = vista.elegibles.map((e) => e.movimiento_id);
  const primera = vista.elegibles[0];
  await conEstado(noEs(n, primera.propuesta_id, 'no_se'), 200);
  const rechazo = await confirmarGrupo(n, movimientos, vista.huella);
  expect(rechazo.status).toBe(409);
  const sinAsientos = await conPostgres(async (bd) => (await bd<{ a: number; t: number; p: number }[]>`
    select (select count(*)::int from public.asientos where libro_id = ${n.libro}) as a,
      (select count(*)::int from public.tandas_propinas_mp where libro_id = ${n.libro}) as t,
      (select count(*)::int from public.propuestas where libro_id = ${n.libro} and asiento_id is not null) as p`)[0]);
  expect(sinAsientos).toEqual({ a: 0, t: 0, p: 0 });

  // Control negativo: sin el control de la huella, una confirmación con huella vieja entra igual.
  const m = await crearLibro();
  await crearCinco(m);
  const vistaM = await conEstado(verLote(m), 200) as Lote;
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'finperz_privado.confirmar_lote_propinas_mp(uuid,jsonb,text)',
      `  if v_lote->>'huella' is distinct from p_huella then`, '  if false then');
    const respuesta = await enSql(tx, m, 'confirmar_lote_propinas_mp', {
      movimientos: vistaM.elegibles.map((e) => e.movimiento_id), huella: '0'.repeat(32),
    });
    expect((respuesta.asientos as unknown[]).length, 'sin huella, confirma con una huella distinta').toBe(5);
  });
}, 60_000);

test('criterio 3 · cobro sin acreditar, dos cobros, devolución y formato viejo quedan afuera con su motivo; mes cerrado también', async () => {
  const n = await crearLibro();
  const b = BRUTOS[1];
  // Día 10: cobro sin acreditar (no hay liquidación del cobro).
  await subirCobros(n, n.a, [{ op: 'c-sin', bruto: b, dia: 10 }]);
  await importar(n, n.a, [[10, 'Transferencia recibida Propina Sin', 'p-sin', netoDe(b)]]);
  // Día 11: dos cobros posibles para el mismo movimiento.
  await subirCobros(n, n.a, [{ op: 'c-dos-a', bruto: b, dia: 11 }, { op: 'c-dos-b', bruto: b, dia: 11 }]);
  await importar(n, n.a, [[11, 'Transferencia recibida Propina Dos', 'p-dos', netoDe(b)]]);
  // Día 12: cobro aprobado con devolución; la liquidación previa lo acredita y genera propuesta.
  await subirCobros(n, n.a, [{ op: 'c-dev', bruto: b, dia: 12, devuelto: 5000 }]);
  await importar(n, n.a, [[12, LIQ, 'c-dev', b], [12, 'Transferencia recibida Propina Dev', 'p-dev', netoDe(b)]]);
  // Día 13: formato viejo sin cobro. La otra billetera ya tiene un movimiento cerca para que el importador viejo no espere su reporte.
  await importar(n, n.b, [[13, LIQ, `liq-b-${randomUUID().slice(0, 6)}`, 1000]], 100_000);
  const estadoViejo = await conEstado(importarMovimientos(solicitud(n.persona.token,
    `/libros/${n.libro}/importaciones/mercado-pago/movimientos`, 'POST', {
      billetera_id: n.a.id, nombre_archivo: 'viejo-382.csv',
      contenido: ['FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
        '13/11/2026;Transferencia recibida VIEJA PROPIA;P-OLD;1234,56;5000,00'].join('\n'),
    }), contexto(n.libro)), 201);
  expect(estadoViejo).toMatchObject({ propuestas: 1 });

  const vista = await conEstado(verLote(n), 200) as Lote;
  expect(vista.elegibles, 'ninguna de las cuatro entra').toEqual([]);
  expect(vista.cantidad).toBe(0);
  const motivo = (op: string) => vista.fuera.find((f) => f.operacion_mp_id === op)?.motivo;
  expect(motivo('p-sin')).toMatch(/sin acreditar/i);
  expect(motivo('p-dos')).toMatch(/dos cobros/i);
  expect(motivo('p-dev')).toMatch(/devoluci/i);
  expect(motivo('P-OLD')).toMatch(/formato viejo/i);

  // Control negativo: sin el control de acreditación, la dudosa entra en el grupo.
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'finperz_privado.lote_propinas_mp(uuid)',
      "when not r.acreditado then 'Cobro sin acreditar'", "when false then 'Cobro sin acreditar'");
    await comoUsuarioSQL(tx, n.persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [r] = await tx<{ lote: Lote }[]>`select public.consultar_lote_propinas_mp(${n.libro}::uuid) as lote`;
    expect(r.lote.elegibles.some((e) => e.operacion_mp_id === 'p-sin')).toBe(true);
  });

  // Mes cerrado: la propina pendiente queda fuera con su motivo.
  const cerrado = await crearLibro();
  const f = await crearUna(cerrado, 'cerrado', 15);
  await conPostgres((bd) => bd.begin((tx) => aprobarNoviembre(tx, cerrado)));
  const vistaCerrado = await conEstado(verLote(cerrado), 200) as Lote;
  expect(vistaCerrado.elegibles).toEqual([]);
  expect(vistaCerrado.fuera.find((x) => x.movimiento_id === f.id)?.motivo).toMatch(/mes cerrado/i);
}, 90_000);

test('criterio 4 · «No sé» vuelve a Revisar y las subidas siguientes no lo proponen; sin la marca, sí', async () => {
  const n = await crearLibro();
  const antes = await crearUna(n, 'ns', 10);
  const propuesta = antes.propuesta!.id;
  await conEstado(noEs(n, propuesta, 'no_se'), 200);
  const [aud] = await conPostgres((bd) => bd<{ detalle: Record<string, unknown> }[]>`
    select detalle from public.auditoria where sujeto_id = ${n.sujeto} and accion = 'descartar_propina_mp'
      and detalle->>'propuesta_id' = ${propuesta}`);
  expect(aud.detalle).toMatchObject({ respuesta: 'no_se', cuenta_id: null });
  expect((await noEs(n, propuesta, 'era_venta')).status, 'segunda respuesta rechazada').toBe(409);
  const despues = await leer(n, 'p-ns');
  expect(despues).toMatchObject({
    condicion: 'revisar', aviso: null, propuesta_id: null, estado_r1: 'para_r2', venta_pasarela_id: null,
    no_es_propina_por: n.persona.id,
  });
  expect(despues.no_es_propina_en).not.toBeNull();
  expect(despues.propuesta).toBeNull();
  const [prop] = await conPostgres((bd) => bd<{ descartada: boolean; motivo_descarte: string; corregida_por: string }[]>`
    select descartada, motivo_descarte, corregida_por from public.propuestas where id = ${propuesta}`);
  expect(prop).toEqual({ descartada: true, motivo_descarte: 'no_es_propina', corregida_por: n.persona.id });

  // Subir después Movimientos, Cobros y Fudo no lo vuelve a proponer.
  await importar(n, n.a, [[11, 'Pago inventado', `z-${randomUUID().slice(0, 8)}`, -1000]], 500_000);
  expect(await leer(n, 'p-ns')).toMatchObject({ condicion: 'revisar', propuesta_id: null });
  await subirCobros(n, n.a, [{ op: `c-extra-${randomUUID().slice(0, 8)}`, bruto: 9_999_991, dia: 12 }]);
  expect(await leer(n, 'p-ns')).toMatchObject({ condicion: 'revisar', propuesta_id: null });
  await subirFudo(n, [[13, 5555, 'Transferencia A']]);
  expect(await leer(n, 'p-ns')).toMatchObject({ condicion: 'revisar', propuesta_id: null });

  // Control negativo: sin la marca de la persona, la reevaluación siguiente vuelve a proponer la propina.
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'finperz_privado.reevaluar_movimientos_mp(uuid)',
      'and m.no_es_propina_en is null and m.revisar_manual_en is null', '');
    await reevaluar(tx, n);
    const [reaparece] = await tx<{ condicion: string | null; propuesta_id: string | null }[]>`
      select condicion, propuesta_id from public.movimientos_mp where libro_id = ${n.libro} and operacion_mp_id = 'p-ns'`;
    expect(reaparece.condicion, 'sin la marca vuelve a proponerse').not.toBe('revisar');
    expect(reaparece.propuesta_id).not.toBeNull();
  });
}, 60_000);

test('bandeja · el botón «No es propina» manda no_se, el caso de anulación no recibe respuesta y sin campo falla', async () => {
  const n = await crearLibro();
  const p = await crearUna(n, 'bandeja', 10);
  mocks.persona = await UsuarioAutenticado.desdeToken(n.persona.token, 'app');
  const form = new FormData();
  form.set('libro_id', n.libro); form.set('propuesta_id', p.propuesta!.id); form.set('accion', 'descartar_propina_mp');
  expect(await revisar(null, form)).toBeNull();
  expect(await leer(n, 'p-bandeja')).toMatchObject({
    condicion: 'revisar', propuesta_id: null, estado_r1: 'para_r2', no_es_propina_por: n.persona.id,
  });

  const n2 = await crearLibro();
  mocks.persona = await UsuarioAutenticado.desdeToken(n2.persona.token, 'app');
  const formAnulacion = new FormData();
  formAnulacion.set('libro_id', n2.libro); formAnulacion.set('propuesta_id', randomUUID());
  formAnulacion.set('accion', 'descartar_anulacion_consumo_interno');
  const errorAnulacion = await revisar(null, formAnulacion);
  expect(errorAnulacion).not.toMatch(/respuesta/i);
  expect(errorAnulacion).toMatch(/No se encontró/);

  const p2 = await crearUna(n2, 'sin-respuesta', 10);
  const actor = await UsuarioAutenticado.desdeToken(n2.persona.token, 'app');
  await expect(ejecutarComando(actor, 'descartar_propina_mp', randomUUID(), {
    libro_id: n2.libro, propuesta_id: p2.propuesta!.id,
  })).rejects.toMatchObject({ codigo: 'entrada' });
  expect((await leer(n2, 'p-sin-respuesta')).propuesta).toMatchObject({
    fudo_tipo: 'propina_mp', descartada: false, corregida_por: null,
  });
}, 60_000);

test('criterio 5 · «Era otra cosa» y «Era una venta» dejan de ser propina y confirman por el camino común', async () => {
  const n = await crearLibro();
  const otra = await crearUna(n, 'otra', 10);
  const venta = await crearUna(n, 'venta', 11);
  const elegida = await cuenta(n, '4.1.01');
  const propinas = await cuenta(n, '2.1.06.01');
  expect(elegida).toBeTruthy();

  await conEstado(noEs(n, otra.propuesta!.id, 'era_otra_cosa', elegida), 200);
  expect((await noEs(n, otra.propuesta!.id, 'era_venta')).status, 'segunda respuesta rechazada').toBe(409);
  const movOtra = await leer(n, 'p-otra');
  expect(movOtra).toMatchObject({ condicion: 'de_a_una', venta_pasarela_id: null, no_es_propina_por: n.persona.id });
  expect(movOtra.no_es_propina_en).not.toBeNull();
  expect(movOtra.propuesta).toMatchObject({
    fudo_tipo: null, contrapartida_id: elegida, descartada: false, corregida_por: n.persona.id,
  });
  const confOtra = await conEstado(confirmarUna(n, otra.propuesta!.id), 201);
  const renglonesOtra = await conPostgres((bd) => bd<{ cuenta_id: string; debe: string; haber: string }[]>`
    select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${confOtra.asientos[0].asiento_id} order by orden`);
  expect(renglonesOtra).toEqual([
    { cuenta_id: n.a.disponible, debe: netoDe(BRUTOS[0]).toString(), haber: '0' },
    { cuenta_id: elegida, debe: '0', haber: netoDe(BRUTOS[0]).toString() },
  ]);
  expect(renglonesOtra.some((r) => r.cuenta_id === propinas)).toBe(false);

  await conEstado(noEs(n, venta.propuesta!.id, 'era_venta'), 200);
  const movVenta = await leer(n, 'p-venta');
  expect(movVenta.propuesta).toMatchObject({ fudo_tipo: null, contrapartida_id: n.a.acreditar, corregida_por: n.persona.id });
  expect(movVenta).toMatchObject({ condicion: 'de_a_una', venta_pasarela_id: null });
  const confVenta = await conEstado(confirmarUna(n, venta.propuesta!.id), 201);
  const renglonesVenta = await conPostgres((bd) => bd<{ cuenta_id: string; debe: string; haber: string }[]>`
    select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${confVenta.asientos[0].asiento_id} order by orden`);
  expect(renglonesVenta).toEqual([
    { cuenta_id: n.a.disponible, debe: netoDe(BRUTOS[0]).toString(), haber: '0' },
    { cuenta_id: n.a.acreditar, debe: '0', haber: netoDe(BRUTOS[0]).toString() },
  ]);
  expect(renglonesVenta.some((r) => r.cuenta_id === propinas)).toBe(false);
  const auditoria = await conPostgres((bd) => bd<{ detalle: Record<string, unknown> }[]>`
    select detalle from public.auditoria where sujeto_id = ${n.sujeto} and accion = 'descartar_propina_mp'`);
  expect(auditoria.map((a) => a.detalle)).toEqual(expect.arrayContaining([
    expect.objectContaining({ propuesta_id: otra.propuesta!.id, respuesta: 'era_otra_cosa', cuenta_id: elegida }),
    expect.objectContaining({ propuesta_id: venta.propuesta!.id, respuesta: 'era_venta', cuenta_id: n.a.acreditar }),
  ]));

  // Sin cuenta elegida, «era otra cosa» se rechaza antes de tocar nada.
  const tercera = await crearUna(n, 'sin-cuenta', 12);
  const falta = await noEsPropina(solicitud(n.persona.token,
    `/libros/${n.libro}/propuestas/${tercera.propuesta!.id}/no-es-propina`, 'POST', { respuesta: 'era_otra_cosa' }),
  { params: Promise.resolve({ id: n.libro, propuestaId: tercera.propuesta!.id }) });
  expect(falta.status).toBe(400);
  // La cuenta de Propinas tampoco se acepta como «otra cosa», y no toca nada.
  const conPropinas = await noEs(n, tercera.propuesta!.id, 'era_otra_cosa', propinas);
  expect(conPropinas.status).toBe(400);
  expect(await conPropinas.text()).toContain('si era propina, confirmala como propina');
  expect(await leer(n, 'p-sin-cuenta')).toMatchObject({ no_es_propina_por: null, propuesta: {
    fudo_tipo: 'propina_mp', contrapartida_id: propinas, descartada: false, corregida_por: null,
  } });
  // Control negativo: sin la guarda de la cuenta de Propinas, la acepta.
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'finperz_privado.descartar_propina_mp(uuid,uuid,text,uuid)',
      "    if exists (select 1 from public.cuentas c where c.id = v_cuenta and c.libro_id = p_libro and c.rol = 'propinas') then",
      '    if false then');
    const r = await enSql(tx, n, 'descartar_propina_mp', {
      propuesta_id: tercera.propuesta!.id, respuesta: 'era_otra_cosa', cuenta_id: propinas,
    });
    expect(r.contrapartida_id).toBe(propinas);
    const [p] = await tx<{ fudo_tipo: string | null; contrapartida_id: string }[]>`
      select fudo_tipo, contrapartida_id from public.propuestas where id = ${tercera.propuesta!.id}`;
    expect(p).toEqual({ fudo_tipo: null, contrapartida_id: propinas });
  });

  // Formato viejo: el resultado devuelve el estado real del movimiento, no un «para_r2» fijo.
  const vieja = await crearUna(n, 'fmt-viejo', 13);
  await conPostgres((bd) => bd`update public.movimientos_mp
    set estado_r1 = 'propina_sugerida', condicion = null, venta_pasarela_id = null where id = ${vieja.id}`);
  const respuestaVieja = await conEstado(noEs(n, vieja.propuesta!.id, 'era_otra_cosa', elegida), 200);
  expect(respuestaVieja).toMatchObject({ respuesta: 'era_otra_cosa', estado_r1: 'propina_sugerida' });
}, 60_000);

test('opcional Seguridad · propina corregida por API admite «No sé» una vez y después sigue 409', async () => {
  for (const caso of ['misma-cuenta', 'sucursal-null'] as const) {
    const n = await crearLibro();
    const p = await crearUna(n, `corr-${caso}`, 10);
    const prop = p.propuesta!.id;
    const propinas = await cuenta(n, '2.1.06.01');
    await conEstado(corregir(n, prop, caso === 'misma-cuenta'
      ? { contrapartida_id: propinas } : { sucursal_id: null }), 200);
    expect((await leer(n, `p-corr-${caso}`)).propuesta).toMatchObject({
      fudo_tipo: 'propina_mp', corregida_por: n.persona.id,
    });
    await conEstado(noEs(n, prop, 'no_se'), 200);
    expect(await leer(n, `p-corr-${caso}`)).toMatchObject({
      condicion: 'revisar', no_es_propina_por: n.persona.id,
    });
    expect((await noEs(n, prop, 'no_se')).status, `${caso}: segunda respuesta`).toBe(409);
  }
}, 60_000);

test('rescate · lo descartado viejo y la propina confirmada revertida vuelven a Revisar con aviso y fuera de todo grupo', async () => {
  // Viejo descarte como «no es propina», en formato viejo (condición vacía).
  const n = await crearLibro();
  const vieja = await crearUna(n, 'vieja', 10);
  const movId = vieja.id;
  await conPostgres(async (bd) => {
    await bd`update public.propuestas set descartada = true, motivo_descarte = 'no_es_propina' where id = ${vieja.propuesta!.id}`;
    await bd`update public.movimientos_mp set estado_r1 = 'descartada_r2', condicion = null, venta_pasarela_id = null
      where id = ${movId}`;
  });
  await conPostgres((bd) => bd`select finperz_privado.rescatar_propinas_mp(${n.libro}::uuid)`);
  const rescatada = await leer(n, 'p-vieja');
  expect(rescatada).toMatchObject({
    condicion: 'revisar', propuesta_id: null, venta_pasarela_id: null, estado_r1: 'para_r2', aviso: AVISO_RESCATE,
  });
  expect(rescatada.no_es_propina_en).not.toBeNull();
  expect(rescatada.propuesta).toBeNull();
  const vistaVieja = await conEstado(verLote(n), 200) as Lote;
  expect(vistaVieja.elegibles).toEqual([]);
  expect(vistaVieja.fuera.some((f) => f.movimiento_id === movId)).toBe(false);

  // Propina confirmada: #384-B frena la reversa común; el rescate histórico se prueba simulando una reversa anterior.
  const m = await crearLibro();
  const conf = await crearUna(m, 'rev', 10);
  const confirma = await conEstado(confirmarUna(m, conf.propuesta!.id), 201);
  const asiento = confirma.asientos[0].asiento_id as string;
  const freno = await revertir(solicitud(m.persona.token, `/asientos/${asiento}/reversa`, 'POST', {
    motivo: 'Reversa de prueba', fecha: '2026-11-20',
  }), contexto(asiento));
  expect(freno.status).toBe(409);
  expect(await freno.text()).toContain('Este asiento de Mercado Pago no se revierte aparte: usá Corregir.');
  expect(await leer(m, 'p-rev')).toMatchObject({ estado_r1: 'confirmada_propina', propuesta_id: conf.propuesta!.id, aviso: null });
  // Estado histórico anterior a #384-B: la reversa ya existente deja el movimiento en Revisar con aviso.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.asientos disable trigger asientos_frenar_reversa_propina`;
    await enSql(tx as unknown as TransaccionPrueba, m, 'revertir_asiento', {
      asiento_id: asiento, fecha: '2026-11-20', motivo: 'Reversa histórica inventada',
    });
    await tx`set constraints all immediate`;
    await tx`alter table public.asientos enable trigger asientos_frenar_reversa_propina`;
  }));
  const revertida = await leer(m, 'p-rev');
  expect(revertida).toMatchObject({
    condicion: 'revisar', propuesta_id: null, venta_pasarela_id: null, estado_r1: 'para_r2', aviso: AVISO_RESCATE,
  });
  expect(revertida.revisar_manual_en).not.toBeNull();
  expect(revertida.propuesta).toBeNull();
  const [propHistoria] = await conPostgres((bd) => bd<{ asiento_id: string }[]>`
    select asiento_id from public.propuestas where id = ${conf.propuesta!.id}`);
  expect(propHistoria.asiento_id).toBe(asiento);
  const vista = await conEstado(verLote(m), 200) as Lote;
  expect(vista.elegibles).toEqual([]);
  expect(vista.fuera.some((f) => f.movimiento_id === revertida.id)).toBe(false);
  // Subidas siguientes tampoco lo re-proponen.
  await importar(m, m.a, [[14, 'Pago inventado', `z-${randomUUID().slice(0, 8)}`, -2000]], 900_000);
  expect(await leer(m, 'p-rev')).toMatchObject({ condicion: 'revisar', aviso: AVISO_RESCATE, propuesta_id: null });

  // Control negativo del trigger de reversa: sin él, la reversa no devuelve el movimiento a Revisar.
  const r = await crearLibro();
  const c2 = await crearUna(r, 'rev-ctrl', 10);
  const asiento2 = (await conEstado(confirmarUna(r, c2.propuesta!.id), 201)).asientos[0].asiento_id as string;
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.asientos disable trigger asientos_frenar_reversa_propina`;
    await tx`alter table public.asientos disable trigger asientos_rescatan_propina_revertida`;
    await enSql(tx, r, 'revertir_asiento', { asiento_id: asiento2, fecha: '2026-11-20', motivo: 'Control negativo' });
    const [m2] = await tx<{ estado_r1: string; condicion: string; aviso: string | null }[]>`
      select estado_r1, condicion, aviso from public.movimientos_mp where libro_id = ${r.libro} and operacion_mp_id = 'p-rev-ctrl'`;
    expect(m2).toMatchObject({ estado_r1: 'confirmada_propina', condicion: 'de_a_una', aviso: null });
  });
}, 60_000);

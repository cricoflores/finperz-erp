// #383 (Propinas B): activación por empresa, rechazos al apagar, guarda de renglones y reevaluación al encender.
// Todos los datos son inventados (Café Ejemplo, billeteras Sur A/B, noviembre y diciembre de 2026).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as registrarAsiento } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { POST as revertirAsiento } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as importarMovimientos } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/movimientos/route';
import { POST as noEsPropina } from '../../apps/web/app/api/v1/libros/[id]/propuestas/[propuestaId]/no-es-propina/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { PUT as configurarPropinas } from '../../apps/web/app/api/v1/libros/[id]/propinas/route';
import { POST as responderNegocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as responderFinanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as responderVos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  configurarPropinas as configurarPropinasMotor, consultarAlcanceDiasFudo, UsuarioAutenticado,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Billetera = { id: string; disponible: string; acreditar: string };
type Libro = { libro: string; sujeto: string; persona: Sesion; a: Billetera; b: Billetera };
type Renglon = [dia: number, tipo: string, op: string, importe: number];

const LIQ = 'Liquidación de dinero';
const BRUTO = 1_000_003;
const NETO = Math.floor((BRUTO * 10 + 50) / 100);
let dueno: Sesion;

const sha = (texto: string) => createHash('sha256').update(texto).digest('hex');
const pesos = (centavos: number) => (centavos / 100).toFixed(2).replace('.', ',');
const dia = (n: number) => String(n).padStart(2, '0');

async function enSql(tx: TransaccionPrueba, n: Libro, operacion: string, datos: object, sesion = n.persona) {
  await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'api' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify({ libro_id: n.libro, ...datos })}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}

const comando = (n: Libro, operacion: string, datos: object, sesion = n.persona) =>
  conPostgres((bd) => bd.begin((tx) => enSql(tx, n, operacion, datos, sesion)));

const cuenta = async (n: Libro, codigo: string) => conPostgres(async (bd) => (await bd<{ id: string }[]>`
  select id from public.cuentas where libro_id = ${n.libro} and codigo = ${codigo}`)[0]?.id);

function csv(filas: Renglon[], inicial = 0, mes = 11) {
  let saldo = inicial;
  const creditos = filas.filter(([, , , i]) => i > 0).reduce((t, [, , , i]) => t + i, 0);
  const debitos = filas.reduce((t, [, , , i]) => t + i, 0) - creditos;
  return ['INITIAL_BALANCE;CREDITS;DEBITS;FINAL_BALANCE',
    [inicial, creditos, debitos, inicial + creditos + debitos].map(pesos).join(';'), '',
    'RELEASE_DATE;TRANSACTION_TYPE;REFERENCE_ID;TRANSACTION_NET_AMOUNT;PARTIAL_BALANCE',
    ...filas.map(([d, tipo, op, importe]) => [`${dia(d)}-${String(mes).padStart(2, '0')}-2026`, tipo, op, pesos(importe), pesos(saldo += importe)].join(';'))].join('\n');
}

const alta = (persona: Sesion, libro: string, tipo_cuenta: string, nombre: string, mas: object = {}) => conEstado(altaPorTipo(
  solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', { tipo_cuenta, nombre, moneda: 'ARS', ...mas }), contexto(libro)), 201);

async function conBilleteras(persona: Sesion, libro: string): Promise<Omit<Libro, 'libro' | 'sujeto' | 'persona'>> {
  const billetera = async (nombre: string) => {
    const par = await alta(persona, libro, 'billetera_mp', nombre, { cobra_qr_point: true });
    return { id: par.billetera_mp.id, disponible: par.cuenta_disponible.id, acreditar: par.cuenta_acreditar.id } as Billetera;
  };
  const n = { a: await billetera('Sur A Ejemplo'), b: await billetera('Sur B Ejemplo') };
  await conPostgres((bd) => bd`update public.billeteras_mp set alias_propios = array['VIEJA PROPIA'] where libro_id = ${libro}`);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Transferencia A', tipo_destino: 'cuenta', cuenta_id: n.a.disponible, canal: 'salon',
  }), contexto(libro)), 200);
  // Efectivo apunta a Caja, como en un plan recién cargado.
  const caja = await conPostgres(async (bd) => (await bd<{ id: string }[]>`
    select id from public.cuentas where libro_id = ${libro} and codigo = '1.1.01.01'`)[0].id);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: caja, canal: 'salon',
  }), contexto(libro)), 200);
  return n;
}

async function crearLibro(nombre = `Café Ejemplo 383 ${randomUUID().slice(0, 8)}`): Promise<Libro> {
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'A de prueba', desde: '2026-11-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
  const libro = libros.find((l: { nombre: string }) => l.nombre === 'Negocio').id as string;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const base = { libro, sujeto, persona: dueno };
  return { ...base, ...await conBilleteras(dueno, libro) };
}

async function apagar(n: Libro) {
  return conEstado(configurarPropinas(solicitud(n.persona.token, `/libros/${n.libro}/propinas`, 'PUT', { activar: false }),
    contexto(n.libro)), 200);
}

async function encender(n: Libro) {
  return conEstado(configurarPropinas(solicitud(n.persona.token, `/libros/${n.libro}/propinas`, 'PUT', { activar: true }),
    contexto(n.libro)), 200);
}

const pedir = (n: Libro, b: Billetera, filas: Renglon[], inicial = 0, mes = 11) => importarMovimientos(
  solicitud(n.persona.token, `/libros/${n.libro}/importaciones/mercado-pago/movimientos`, 'POST', {
    billetera_id: b.id, nombre_archivo: 'movimientos-383.csv', contenido: csv(filas, inicial, mes),
  }), contexto(n.libro));
const importar = async (n: Libro, b: Billetera, filas: Renglon[], inicial = 0, mes = 11) =>
  conEstado(pedir(n, b, filas, inicial, mes), 201);

const subirCobros = async (n: Libro, b: Billetera, op: string, bruto: number, d: number, mes = 11) => {
  const creada = `2026-${String(mes).padStart(2, '0')}-${dia(d)}T10:00:00-03:00`;
  return comando(n, 'importar_ventas_mp', {
    billetera_id: b.id, nombre_archivo: 'cobros-383.csv', huella: sha(randomUUID()),
    filas: [{
      linea: 2, operacion_id: op, creada_en: creada, aprobada_en: creada, liberada_en: null, estado: 'approved',
      tipo_operacion: 'regular_payment', bruto_centavos: String(bruto), comision_centavos: '0', neto_centavos: String(bruto),
      devuelto_centavos: '0',
    }],
  });
};

async function crearMpPendiente(n: Libro, op: string, d = 10, mes = 11) {
  await subirCobros(n, n.a, `c-${op}`, BRUTO, d, mes);
  await importar(n, n.a, [[d, LIQ, `c-${op}`, BRUTO], [d, 'Transferencia recibida Propina', `p-${op}`, NETO]], 0, mes);
  return conPostgres(async (bd) => (await bd<{
    id: string; condicion: string | null; aviso: string | null; propuesta_id: string | null;
  }[]>`select id, condicion, aviso, propuesta_id from public.movimientos_mp
    where libro_id = ${n.libro} and operacion_mp_id = ${`p-${op}`}`)[0]);
}

const importarFudo = (n: Libro, formato: string, filas: object[]) => comando(n, 'importar_fudo', {
  formato, nombre_archivo: 'fudo-383.xlsx', huella: randomBytes(32).toString('hex'), filas,
});

const filaVenta = (diaFecha: string, importe: string, propina: string) => ({
  linea: 2, fecha: diaFecha, concepto: 'Venta con propina inventada', sentido: 'entrada', importe, propina,
  medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: `V-${randomUUID().slice(0, 8)}`, canal_origen: 'salon',
  detalle: {}, requiere_ia: false,
});

async function aprobarPeriodo(tx: TransaccionPrueba, n: Libro, mes: string) {
  await tx`alter table public.periodos disable trigger user`;
  await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
    values (${n.libro}, ${`${mes}-01`}::date, 'ok', ${n.persona.id}, 'persona', 'api', ${n.persona.id}, 'Dueño de Ejemplo', now())`;
  await tx`set constraints all immediate`;
  await tx`alter table public.periodos enable trigger user`;
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-383-${randomUUID()}@example.com`, true);
}, 60_000);
afterAll(liberarMotor);

test('criterio 9 · apagar rechaza con cuatro mensajes distintos: saldo a favor, saldo deudor, propina pendiente y salida de caja pendiente', async () => {
  const n = await crearLibro();
  const propinas = await cuenta(n, '2.1.06.01');
  const caja = await cuenta(n, '1.1.01.01');
  expect(propinas && caja).toBeTruthy();
  const asiento = (renglones: object[], motivo: string) => conEstado(registrarAsiento(
    solicitud(n.persona.token, `/libros/${n.libro}/asientos`, 'POST', { fecha: '2026-11-05', tipo: 'manual', motivo, renglones }),
    contexto(n.libro)), 201);

  // Saldo a favor (acreedor): Propinas cobradas sin repartir.
  await asiento([{ cuenta_id: caja, debe: '1200' }, { cuenta_id: propinas, haber: '1200' }], 'Propina inventada a favor');
  const aFavor = await configurarPropinas(solicitud(n.persona.token, `/libros/${n.libro}/propinas`, 'PUT', { activar: false }), contexto(n.libro));
  const cuerpoA = await aFavor.json();
  expect(aFavor.status).toBe(409);
  expect(cuerpoA.error).toMatch(/1\.200,00/);
  expect(cuerpoA.error).toMatch(/Propinas/i);

  // Saldo deudor: se repartió más de lo cobrado.
  const n2 = await crearLibro();
  const prop2 = await cuenta(n2, '2.1.06.01');
  const caja2 = await cuenta(n2, '1.1.01.01');
  await conEstado(registrarAsiento(solicitud(n2.persona.token, `/libros/${n2.libro}/asientos`, 'POST', {
    fecha: '2026-11-05', tipo: 'manual', motivo: 'Reparto inventado en exceso',
    renglones: [{ cuenta_id: prop2, debe: '500' }, { cuenta_id: caja2, haber: '500' }],
  }), contexto(n2.libro)), 201);
  const deudor = await configurarPropinas(solicitud(n2.persona.token, `/libros/${n2.libro}/propinas`, 'PUT', { activar: false }), contexto(n2.libro));
  const cuerpoD = await deudor.json();
  expect(deudor.status).toBe(409);
  expect(cuerpoD.error).toMatch(/500,00/);
  expect(cuerpoD.error).toMatch(/deudor/i);
  expect(cuerpoD.error).not.toBe(cuerpoA.error);

  // Propina de MP pendiente de confirmar.
  const n3 = await crearLibro();
  await crearMpPendiente(n3, 'pendiente-383');
  const pendiente = await configurarPropinas(solicitud(n3.persona.token, `/libros/${n3.libro}/propinas`, 'PUT', { activar: false }), contexto(n3.libro));
  const cuerpoP = await pendiente.json();
  expect(pendiente.status).toBe(409);
  expect(cuerpoP.error).toMatch(/Mercado Pago/i);
  expect(cuerpoP.error).toMatch(/pendiente/i);

  // Salida de caja de Fudo con propina pendiente contra Propinas.
  const n4 = await crearLibro();
  await importarFudo(n4, 'fudo_movimientos_caja', [{
    linea: 2, fecha: '2026-11-06', concepto: 'Salida con propina inventada', sentido: 'salida', importe: '120000',
    propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'MOV-1', canal_origen: null,
    detalle: { comentario: 'Propina inventada' }, requiere_ia: false,
  }]);
  const salida = await configurarPropinas(solicitud(n4.persona.token, `/libros/${n4.libro}/propinas`, 'PUT', { activar: false }), contexto(n4.libro));
  const cuerpoS = await salida.json();
  expect(salida.status).toBe(409);
  expect(cuerpoS.error).toMatch(/salida/i);
  expect(new Set([cuerpoA.error, cuerpoD.error, cuerpoP.error, cuerpoS.error]).size).toBe(4);

  // Sin saldo ni pendientes, apagar funciona y deja la auditoría con anterior, nuevo, quién y cuándo.
  const n5 = await crearLibro();
  const apagado = await apagar(n5);
  expect(apagado).toMatchObject({ estado: 'desactivadas', origen: 'dueno', activadas: false, cambiado: true });
  const [aud] = await conPostgres((bd) => bd<{ detalle: Record<string, unknown> }[]>`
    select detalle from public.auditoria where sujeto_id = ${n5.sujeto} and accion = 'configurar_propinas' order by id desc limit 1`);
  expect(aud.detalle).toMatchObject({
    libro_id: n5.libro, nuevo: 'desactivadas', por: dueno.id,
    anterior: { estado: 'sin_responder', origen: null, por: null, en: null },
  });
  expect(String(aud.detalle.en)).not.toBe('');
  // Repetir el mismo valor ya respondido no escribe otra auditoría.
  const repetido = await apagar(n5);
  expect(repetido).toMatchObject({ estado: 'desactivadas', activadas: false, cambiado: false });
  const [{ n: nAuditoria }] = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.auditoria where sujeto_id = ${n5.sujeto} and accion = 'configurar_propinas'`);
  expect(nAuditoria).toBe(1);
}, 90_000);

test('criterio 7 · apagada, Fudo 12.000 + 1.200 asienta 12.000, no frena y 2.1.06.01 no se mueve', async () => {
  const n = await crearLibro();
  const propinas = await cuenta(n, '2.1.06.01');
  await apagar(n);
  const res = await importarFudo(n, 'fudo_ventas', [filaVenta('2026-11-10', '1200000', '120000')]);
  expect(res).toMatchObject({ propuestas: 1 });
  const [prop] = await conPostgres((bd) => bd<{ id: string; fudo_propina: string; frena: boolean }[]>`
    select p.id, p.fudo_propina::text, finperz_privado.propina_fudo_frena(p) as frena
    from public.propuestas p where p.libro_id = ${n.libro} and p.fudo_tipo = 'venta'`);
  expect(prop.fudo_propina).toBe('120000');
  expect(prop.frena).toBe(false);
  const actor = await UsuarioAutenticado.desdeToken(n.persona.token, 'app');
  const dia = await consultarAlcanceDiasFudo(actor, n.libro, '2026-11', ['2026-11-10']);
  expect(dia.dias[0]).toMatchObject({ listo: true, motivos: [], genera_asiento: true, propinas_centavos: '120000' });
  await comando(n, 'confirmar_resumen_ventas_fudo', { fecha: '2026-11-10' });
  const datos = await conPostgres(async (bd) => ({
    propinas: (await bd<{ n: number }[]>`select count(*)::int as n from public.renglones r
      join public.cuentas c on c.id = r.cuenta_id where c.libro_id = ${n.libro} and c.id = ${propinas}`)[0].n,
    ventas: (await bd<{ total: string }[]>`select coalesce(sum(r.haber - r.debe), 0)::text as total from public.renglones r
      join public.cuentas c on c.id = r.cuenta_id join public.asientos a on a.id = r.asiento_id
      where a.libro_id = ${n.libro} and c.rol = 'ventas_salon'`)[0].total,
    asientos: (await bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${n.libro}`)[0].n,
  }));
  expect(datos).toEqual({ propinas: 0, ventas: '1200000', asientos: 1 });
});

test('criterio 8 · apagada, movimiento de MP que parece propina queda en Revisar sin propuesta; formato viejo no propone ni exige la cuenta', async () => {
  const n = await crearLibro();
  await apagar(n);
  const mov = await crearMpPendiente(n, 'revisar-383');
  expect(mov).toMatchObject({ condicion: 'revisar', propuesta_id: null });
  expect(mov.aviso).toMatch(/desactivadas/i);
  const [prop] = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.propuestas where libro_id = ${n.libro} and fudo_tipo = 'propina_mp'`);
  expect(prop.n).toBe(0);

  // El formato viejo no exige la cuenta de Propinas: se prueba con la cuenta inactiva y sin crear propuestas.
  const n2 = await crearLibro();
  const propinas2 = await cuenta(n2, '2.1.06.01');
  await apagar(n2);
  await conPostgres(async (bd) => {
    await bd`alter table public.cuentas disable trigger user`;
    await bd`update public.cuentas set activa = false where id = ${propinas2}`;
  });
  try {
    await importar(n2, n2.b, [[13, LIQ, `liq-b-383-${randomUUID().slice(0, 6)}`, 1000]], 100_000);
    await conPostgres((bd) => bd`update public.billeteras_mp set alias_propios = array['VIEJA PROPIA'] where libro_id = ${n2.libro}`);
    const res = await conEstado(importarMovimientos(solicitud(n2.persona.token,
      `/libros/${n2.libro}/importaciones/mercado-pago/movimientos`, 'POST', {
        billetera_id: n2.a.id, nombre_archivo: 'viejo-383.csv',
        contenido: ['FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
          '13/11/2026;Transferencia recibida VIEJA PROPIA;P-OLD-383;1234,56;5000,00'].join('\n'),
      }), contexto(n2.libro)), 201);
    expect(res).toMatchObject({ propuestas: 0 });
  } finally {
    await conPostgres(async (bd) => {
      await bd`update public.cuentas set activa = true where id = ${propinas2}`;
      await bd`alter table public.cuentas enable trigger user`;
    });
  }
}, 90_000);

test('criterio 10 · apagar y confirmar en los dos órdenes nunca deja apagada con saldo', async () => {
  const n = await crearLibro();
  const pendiente = await crearMpPendiente(n, 'orden-383');
  const propuesta = pendiente.propuesta_id!;
  expect(propuesta).toBeTruthy();
  // Orden 1: confirmar primero deja saldo; apagar se rechaza.
  const confirmada = await conEstado(confirmarPropuestas(
    solicitud(n.persona.token, `/libros/${n.libro}/propuestas/confirmacion`, 'POST', { propuestas: [propuesta] }),
    contexto(n.libro)), 201);
  expect(confirmada.asientos).toHaveLength(1);
  const rechazo = await configurarPropinas(solicitud(n.persona.token, `/libros/${n.libro}/propinas`, 'PUT', { activar: false }), contexto(n.libro));
  expect(rechazo.status).toBe(409);
  const [estado1] = await conPostgres((bd) => bd<{ propinas_estado: string }[]>`
    select propinas_estado from public.libros where id = ${n.libro}`);
  expect(estado1.propinas_estado).not.toBe('desactivadas');

  // Orden 2: apagar primero con la propina todavía pendiente: se rechaza; luego confirmar deja el saldo
  // y el libro sigue activo. La invariante es que nunca queda apagado con saldo.
  const m = await crearLibro();
  const pm = await crearMpPendiente(m, 'orden-383-b');
  const pM = pm.propuesta_id!;
  const rechazo2 = await configurarPropinas(solicitud(m.persona.token, `/libros/${m.libro}/propinas`, 'PUT', { activar: false }), contexto(m.libro));
  expect(rechazo2.status).toBe(409);
  const res = await confirmarPropuestas(solicitud(m.persona.token, `/libros/${m.libro}/propuestas/confirmacion`, 'POST', {
    propuestas: [pM],
  }), contexto(m.libro));
  expect(res.status).toBe(201);
  const datos = await conPostgres(async (bd) => ({
    propinas: (await bd<{ n: number }[]>`select count(*)::int as n from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where c.libro_id = ${m.libro} and c.rol = 'propinas'`)[0].n,
    estado: (await bd<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${m.libro}`)[0].propinas_estado,
  }));
  expect(datos).toEqual({ propinas: 1, estado: 'sin_responder' });

  // Ambos caminos a la vez: confirmar y apagar nunca dejan apagada una empresa con saldo.
  const c = await crearLibro();
  const pc = await crearMpPendiente(c, 'orden-383-c');
  const [rC, rP] = await Promise.all([
    confirmarPropuestas(solicitud(c.persona.token, `/libros/${c.libro}/propuestas/confirmacion`, 'POST', {
      propuestas: [pc.propuesta_id!],
    }), contexto(c.libro)),
    configurarPropinas(solicitud(c.persona.token, `/libros/${c.libro}/propinas`, 'PUT', { activar: false }), contexto(c.libro)),
  ]);
  expect(rC.status).toBe(201);
  expect(rP.status).toBe(409);
  const final = await conPostgres(async (bd) => ({
    estado: (await bd<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${c.libro}`)[0].propinas_estado,
    saldo: (await bd<{ saldo: string }[]>`select coalesce(sum(r.haber - r.debe), 0)::text as saldo from public.renglones r
      join public.cuentas c on c.id = r.cuenta_id where c.libro_id = ${c.libro} and c.rol = 'propinas'`)[0].saldo,
  }));
  expect(final.estado === 'desactivadas' && final.saldo !== '0').toBe(false);

  // Prueba determinista de la carrera: la confirmación inserta el asiento y mantiene la transacción
  // abierta con el libro bloqueado; apagar arranca mientras tanto, queda esperando el mismo libro
  // y recién al confirmarse ve el saldo acreedor (no la propuesta pendiente).
  const s = await crearLibro();
  const ps = await crearMpPendiente(s, 'orden-383-simul');
  let listoConfirmar!: () => void;
  let liberarConfirmar!: () => void;
  const confirmarListo = new Promise<void>((r) => { listoConfirmar = r; });
  const confirmarLibre = new Promise<void>((r) => { liberarConfirmar = r; });
  let pidConfirmar = 0;
  const confirmacionSimultanea = conPostgres(async (bd1) => {
    await bd1.begin(async (tx1) => {
      const [{ pid }] = await tx1<{ pid: number }[]>`select pg_backend_pid() as pid`;
      pidConfirmar = pid;
      await comoUsuarioSQL(tx1, s.persona.id, { actor_tipo: 'persona', canal: 'api' });
      await tx1`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'confirmar_propuestas',
        ${JSON.stringify({ libro_id: s.libro, propuestas: [ps.propuesta_id] })}::text::jsonb)`;
      await tx1`reset role`;
      listoConfirmar();
      await confirmarLibre;
    });
  });
  try {
    await Promise.race([confirmarListo, confirmacionSimultanea]);
    let pidApagar = 0;
    let avisoApagar!: (pid: number) => void;
    const apagarListo = new Promise<number>((r) => { avisoApagar = r; });
    let errorApagar: unknown;
    const apagarSimultaneo = conPostgres(async (bd2) => {
      try {
        await bd2.begin(async (tx2) => {
          const [{ pid }] = await tx2<{ pid: number }[]>`select pg_backend_pid() as pid`;
          pidApagar = pid;
          avisoApagar(pid);
          await comoUsuarioSQL(tx2, s.persona.id, { actor_tipo: 'persona', canal: 'api' });
          await tx2`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'configurar_propinas',
            ${JSON.stringify({ libro_id: s.libro, activar: false })}::text::jsonb)`;
          await tx2`reset role`;
        });
      } catch (error) { errorApagar = error; }
    });
    await apagarListo;
    await conPostgres(async (bd) => {
      const limite = Date.now() + 8000;
      let espera = false;
      while (Date.now() < limite && !espera) {
        const [fila] = await bd<{ espera: boolean }[]>`
          select exists (select 1 from pg_stat_activity a
            where a.pid = ${pidApagar} and a.wait_event_type = 'Lock'
              and ${pidConfirmar}::int = any(pg_blocking_pids(a.pid))) as espera`;
        espera = fila?.espera ?? false;
        if (!espera) await new Promise((r) => setTimeout(r, 20));
      }
      expect(espera).toBe(true);
    });
    liberarConfirmar();
    await Promise.all([confirmacionSimultanea, apagarSimultaneo]);
    expect(errorApagar).toMatchObject({ code: 'FZ409', constraint_name: 'propinas_saldo_a_favor' });
  } finally {
    liberarConfirmar();
  }
}, 90_000);

test('criterio 12 · encender reevalúa Revisar no tocado, respeta marcas y no propone ni asienta en meses cerrados', async () => {
  const n = await crearLibro();
  // Marca de #398: una propina respondida «No sé» no vuelve a proponerse.
  const p1 = await crearMpPendiente(n, 'marca-383', 10);
  expect(p1.propuesta_id).toBeTruthy();
  await conEstado(noEsPropina(solicitud(n.persona.token, `/libros/${n.libro}/propuestas/${p1.propuesta_id}/no-es-propina`, 'POST', {
    respuesta: 'no_se',
  }), { params: Promise.resolve({ id: n.libro, propuestaId: p1.propuesta_id! }) }), 200);
  await apagar(n);
  // Diciembre queda abierto; noviembre se cierra con una propina pendiente sin proponer.
  const p2 = await crearMpPendiente(n, 'abierta-383', 10, 12);
  const p3 = await crearMpPendiente(n, 'cerrada-383', 11);
  expect(p2).toMatchObject({ condicion: 'revisar', propuesta_id: null });
  expect(p3).toMatchObject({ condicion: 'revisar', propuesta_id: null });
  await conPostgres((bd) => bd.begin((tx) => aprobarPeriodo(tx, n, '2026-11')));
  const antes = await conPostgres(async (bd) => ({
    asientos: (await bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${n.libro}`)[0].n,
    propinas: (await bd<{ n: number }[]>`select count(*)::int as n from public.propuestas where libro_id = ${n.libro} and fudo_tipo = 'propina_mp'`)[0].n,
  }));
  await encender(n);
  const despues = await conPostgres(async (bd) => ({
    asientos: (await bd<{ n: number }[]>`select count(*)::int as n from public.asientos where libro_id = ${n.libro}`)[0].n,
    propinas: await bd<{ operacion_mp_id: string }[]>`select m.operacion_mp_id from public.propuestas p join public.movimientos_mp m
      on m.propuesta_id = p.id where p.libro_id = ${n.libro} and p.fudo_tipo = 'propina_mp' order by 1`,
    movs: await bd<{ operacion_mp_id: string; condicion: string | null; propuesta_id: string | null }[]>`
      select operacion_mp_id, condicion, propuesta_id from public.movimientos_mp
      where libro_id = ${n.libro} and operacion_mp_id in ('p-marca-383', 'p-abierta-383', 'p-cerrada-383') order by 1`,
  }));
  expect(despues.asientos).toBe(antes.asientos);
  expect(despues.propinas.map((x) => x.operacion_mp_id)).toEqual(['p-abierta-383']);
  expect(despues.movs.find((x) => x.operacion_mp_id === 'p-marca-383')).toMatchObject({ condicion: 'revisar', propuesta_id: null });
  expect(despues.movs.find((x) => x.operacion_mp_id === 'p-cerrada-383')).toMatchObject({ condicion: 'revisar', propuesta_id: null });
}, 120_000);

test('guarda de dueño y guarda de renglones: contador, IA, MCP y procesos no apagan; apagada no entran renglones ni reversas', async () => {
  const n = await crearLibro();
  const contador = await entrar(`contador-383-${randomUUID()}@example.com`, true);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${contador.id}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${n.sujeto}, ${contador.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])`;
  });
  const actorContador = await UsuarioAutenticado.desdeToken(contador.token, 'app');
  await expect(configurarPropinasMotor(actorContador, randomUUID(), { libro_id: n.libro, activar: false }))
    .rejects.toMatchObject({ codigo: 'prohibido' });
  const actorIa = { id: contador.id, contexto: { actor_tipo: 'ia' as const, canal: 'api' as const },
    confirmarSegundoFactor: async () => undefined };
  await expect(configurarPropinasMotor(actorIa, randomUUID(), { libro_id: n.libro, activar: false }))
    .rejects.toMatchObject({ codigo: 'prohibido' });
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'ia', canal: 'mcp' });
    await expect(tx.savepoint((sp) => sp`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'configurar_propinas',
      ${JSON.stringify({ libro_id: n.libro, activar: false })}::text::jsonb)`))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propinas_solo_dueno' });
  });
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'proceso', canal: 'tarea_programada' });
    await expect(tx.savepoint((sp) => sp`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'configurar_propinas',
      ${JSON.stringify({ libro_id: n.libro, activar: false })}::text::jsonb)`))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propinas_solo_dueno' });
  });

  // Asientos manuales con saldo neto cero en Propinas: permiten apagar, después la reversa no entra.
  const propinas = await cuenta(n, '2.1.06.01');
  const caja = await cuenta(n, '1.1.01.01');
  const asiento = (renglones: object[]) => conEstado(registrarAsiento(
    solicitud(n.persona.token, `/libros/${n.libro}/asientos`, 'POST', { fecha: '2026-11-07', tipo: 'manual', motivo: 'Prueba de guarda', renglones }),
    contexto(n.libro)), 201) as Promise<{ id: string }>;
  const a1 = await asiento([{ cuenta_id: caja, debe: '1000' }, { cuenta_id: propinas, haber: '1000' }]);
  await asiento([{ cuenta_id: propinas, debe: '1000' }, { cuenta_id: caja, haber: '1000' }]);
  await apagar(n);
  const negado = await conEstado(registrarAsiento(solicitud(n.persona.token, `/libros/${n.libro}/asientos`, 'POST', {
    fecha: '2026-11-08', tipo: 'manual', motivo: 'Asiento con Propinas apagada',
    renglones: [{ cuenta_id: caja, debe: '500' }, { cuenta_id: propinas, haber: '500' }],
  }), contexto(n.libro)), 409);
  expect(negado.error).toMatch(/desactivadas/i);
  const reversa = await revertirAsiento(solicitud(n.persona.token, `/asientos/${a1.id}/reversa`, 'POST', { fecha: '2026-11-08' }), contexto(a1.id));
  expect(reversa.status).toBe(409);
  expect((await reversa.json()).error).toMatch(/desactivadas/i);
}, 90_000);

test('alta de empresa nueva: pide la respuesta sin premarcar; sin respuesta vieja queda sin_responder y elige el dueño', async () => {
  const crearPersona = async () => {
    const sesion = await entrar(`alta-383-${randomUUID()}@example.com`, true);
    await conEstado(responderVos(solicitud(sesion.token, '/cuestionario/vos', 'POST', { nombre: 'Titular Inventado', profesionales: [] })), 200);
    await conEstado(responderFinanzas(solicitud(sesion.token, '/cuestionario/finanzas', 'POST', { lleva_finanzas_personales: false })), 200);
    return sesion;
  };
  const nueva = async (extra: object) => {
    const sesion = await crearPersona();
    const r = await conEstado(responderNegocio(solicitud(sesion.token, '/cuestionario/negocio', 'POST', {
      lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Empresa Inventada 383', forma: 'persona_humana',
      datos_fiscales: 'despues', ...extra,
    })), 200);
    const [libro] = await conPostgres((bd) => bd<{
      propinas_estado: string; propinas_origen: string | null; propinas_por: string | null; propinas_en: string | null;
    }[]>`select propinas_estado, propinas_origen, propinas_por, propinas_en::text from public.libros where id = ${r.libro_id}`);
    return { sesion, libro, respuesta: r };
  };
  const vieja = await nueva({});
  expect(vieja.libro).toEqual({ propinas_estado: 'sin_responder', propinas_origen: null, propinas_por: null, propinas_en: null });
  const activa = await nueva({ propinas_activadas: true });
  expect(activa.libro).toMatchObject({ propinas_estado: 'activadas', propinas_origen: 'dueno', propinas_por: activa.sesion.id });
  expect(activa.libro.propinas_en).not.toBeNull();
  const apagada = await nueva({ propinas_activadas: false });
  expect(apagada.libro).toMatchObject({ propinas_estado: 'desactivadas', propinas_origen: 'dueno', propinas_por: apagada.sesion.id });

  const n = await crearLibro();
  await apagar(n);
  const actor = await UsuarioAutenticado.desdeToken(n.persona.token, 'app');
  const visibles = await (async () => {
    const { listarLibrosVisibles } = await import('../../packages/motor/src');
    return (await listarLibrosVisibles(actor)).find((x) => x.libroId === n.libro)!;
  })();
  expect(visibles).toMatchObject({ propinasActivadas: false, propinasEstado: 'desactivadas', propinasOrigen: 'dueno' });
}, 120_000);

test('control negativo · sin la guarda del dueño el contador apaga por SQL; sin la guarda de renglón entra un renglón en Propinas', async () => {
  const n = await crearLibro();
  const contador = await entrar(`negativo-383-${randomUUID()}@example.com`, true);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${contador.id}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${n.sujeto}, ${contador.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])`;
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: contador.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api' })}, true)`;
    await expect(tx.savepoint((sp) => sp`update public.libros set propinas_estado = 'desactivadas', propinas_origen = 'dueno',
      propinas_por = ${contador.id}, propinas_en = now() where id = ${n.libro}`))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propinas_solo_dueno' });
    await tx`alter table public.libros disable trigger libros_propinas_solo_dueno`;
    await tx`update public.libros set propinas_estado = 'desactivadas', propinas_origen = 'dueno',
      propinas_por = ${contador.id}, propinas_en = now() where id = ${n.libro}`;
    expect((await tx<{ propinas_estado: string }[]>`select propinas_estado from public.libros where id = ${n.libro}`)[0].propinas_estado).toBe('desactivadas');
  });

  const apagada = await crearLibro();
  await apagar(apagada);
  const propinas = await cuenta(apagada, '2.1.06.01');
  await enTransaccionDePrueba(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api' })}, true)`;
    const asientoId = (await tx<{ id: string }[]>`insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      values (${apagada.libro}, '2026-11-09', 'manual', 'Renglon inventado', ${dueno.id}, 'persona', 'api') returning id`)[0].id;
    await expect(tx.savepoint((sp) => sp`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      values (${asientoId}, 1, ${propinas}, 500, 0, 'ARS')`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propinas_desactivadas' });
    await tx`alter table public.renglones disable trigger renglones_propinas_activas`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      values (${asientoId}, 1, ${propinas}, 500, 0, 'ARS')`;
    expect((await tx<{ n: number }[]>`select count(*)::int as n from public.renglones where asiento_id = ${asientoId} and cuenta_id = ${propinas}`)[0].n).toBe(1);
  });
}, 90_000);

test('criterio 11 · la migración solo escribe las columnas de libros: el backfill no toca asientos, renglones, propuestas ni movimientos', async () => {
  const n = await crearLibro();
  const propinas = await cuenta(n, '2.1.06.01');
  const caja = await cuenta(n, '1.1.01.01');
  await conEstado(registrarAsiento(
    solicitud(n.persona.token, `/libros/${n.libro}/asientos`, 'POST', {
      fecha: '2026-11-04', tipo: 'manual', motivo: 'Dato para backfill inventado',
      renglones: [{ cuenta_id: caja, debe: '1000' }, { cuenta_id: propinas, haber: '1000' }],
    }), contexto(n.libro)), 201);
  await enTransaccionDePrueba(async (tx) => {
    const foto = async () => {
      const [{ a, r, p, m }] = await tx<{ a: string; r: string; p: string; m: string }[]>`
        select (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]'::jsonb)::text from public.asientos x where libro_id = ${n.libro}) as a,
          (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]'::jsonb)::text from public.renglones x
            join public.asientos y on y.id = x.asiento_id where y.libro_id = ${n.libro}) as r,
          (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]'::jsonb)::text from public.propuestas x where libro_id = ${n.libro}) as p,
          (select coalesce(jsonb_agg(to_jsonb(x) order by x.id), '[]'::jsonb)::text from public.movimientos_mp x where libro_id = ${n.libro}) as m`;
      return { a, r, p, m };
    };
    const antes = await foto();
    await tx`alter table public.libros disable trigger libros_propinas_solo_dueno`;
    await tx`update public.libros set propinas_estado = 'sin_responder', propinas_origen = null, propinas_por = null, propinas_en = null where id = ${n.libro}`;
    await tx`update public.libros l set propinas_estado = 'activadas', propinas_origen = 'detectada'
      where l.id = ${n.libro} and l.plan = 'negocio' and exists (select 1 from public.renglones r join public.cuentas c on c.id = r.cuenta_id
        where c.libro_id = l.id and c.rol = 'propinas')`;
    expect(await foto()).toEqual(antes);
    expect((await tx<{ propinas_estado: string; propinas_origen: string }[]>`
      select propinas_estado, propinas_origen from public.libros where id = ${n.libro}`)[0]).toEqual({ propinas_estado: 'activadas', propinas_origen: 'detectada' });
  });
}, 60_000);

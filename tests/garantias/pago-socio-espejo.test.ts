// #517 · «Un socio puso plata» y su espejo en «Mis finanzas» (base y motor). Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { consultarTercero, ejecutarComando, listarOpcionesPagoSocio, registrarPagoSocio, UsuarioAutenticado } from '../../packages/motor/src';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Bd = TransaccionPrueba;
type Fila = Record<string, unknown>;
type Pago = Record<string, string | null> & { id: string };
type Negocio = { libro: string; sujeto: string; c: Record<string, string>; personas: string[]; proveedor: string; cliente: string };
type Personal = { libro: string; efectivo: string; banco: string; dolares: string; ajenas: Record<string, string> };

const DISPONIBLE = 'finperz_privado.es_disponibilidad_personal_ars(uuid,uuid)';
const PAGO = 'finperz_privado.registrar_pago_socio(jsonb)';
const GUARDA = 'finperz_privado.libro_para_pago_socio(uuid)';
const OPCIONES = 'public.opciones_personales_pago_socio(uuid)';
const ASEGURAR = "      v_inversion_id := finperz_privado.asegurar_inversion_espejo(v_personal.id, v_libro.id);\n";
const FECHA_PERSONAL = 'finperz_privado.primera_fecha_abierta_personal(v_personal.id, v_personal.fecha_arranque)';
const GUARDA_OPCIONES = 'if not finperz_privado.es_persona_titular(p_libro) then return null; end if;';
const FINAL = '  if v_opera_titular and v_op_id is not null then\n';
const PERSONALES = ['operacion_id', 'estado_espejo', 'asiento_personal_id', 'propuesta_personal_id'];
const NADA = { asientos: 0, operaciones: 0, propuestas: 0 };
const D = '2026-12-01', ANTES = '2026-11-30', DESPUES = '2026-12-10';
const enRojo = { name: 'AssertionError' };

let ana: Sesion; let contadora: Sesion; let lector: Sesion; let ajeno: Sesion;
let actorAna: UsuarioAutenticado; let actorContadora: UsuarioAutenticado; let actorAjeno: UsuarioAutenticado;
let cafe: Negocio; let srl: Negocio;

const operar = <T = Record<string, string>>(quien: UsuarioAutenticado, comando: Parameters<typeof ejecutarComando>[1], datos: object) =>
  ejecutarComando(quien, comando, randomUUID(), datos) as Promise<T>;

async function negocio(actor: UsuarioAutenticado, sujeto: string, libro: string): Promise<Negocio> {
  await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01' where id = ${libro}`);
  const proveedor = await operar(actor, 'crear_tercero', { libro_id: libro, rol: 'proveedor', nombre: 'Lácteos Inventados' });
  const cliente = await operar(actor, 'crear_tercero', { libro_id: libro, rol: 'cliente', nombre: 'Cliente Inventado' });
  return conPostgres(async (bd) => {
    const cuentas = await bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro}`;
    const personas = await bd<{ id: string }[]>`
      select b.id from (select id, orden from public.beneficiarios_retiros where sujeto_id = ${sujeto}
        union all select x.id, x.orden from public.socios x join public.sujetos s using (contribuyente_id) where s.id = ${sujeto}) b order by b.orden`;
    return { libro, sujeto, proveedor: proveedor.id, cliente: cliente.id, personas: personas.map((p) => p.id),
      c: { ...Object.fromEntries(cuentas.map((x) => [x.codigo, x.id])), proveedor: proveedor.cuenta_id } };
  });
}

beforeAll(async () => {
  await prepararMotor();
  const nueva = async (quien: string) => entrar(`t517-${quien}-${randomUUID()}@example.com`, true);
  [ana, contadora, lector, ajeno] = [await nueva('ana'), await nueva('contadora'), await nueva('lector'), await nueva('ajeno')];
  [actorAna, actorContadora, actorAjeno] = await Promise.all([ana, contadora, ajeno].map((s) => UsuarioAutenticado.desdeToken(s.token, 'app')));
  await conPostgres((bd) => bd`insert into public.usuarios (id) select unnest(${[contadora.id, lector.id]}::uuid[]) on conflict do nothing`);

  const { id: sujeto } = await operar(actorAna, 'crear_sujeto', {
    nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.libros where sujeto_id = ${sujeto} and plan = 'negocio'`);
  await operar(actorAna, 'cargar_plan_gastronomia', { libro_id: libro });
  await conPostgres((bd) => bd`insert into public.beneficiarios_retiros (sujeto_id, orden, nombre) values (${sujeto}, 1, 'Carla Ejemplo')`);
  cafe = await negocio(actorAna, sujeto, libro);

  await operar(actorAjeno, 'responder_vos', { nombre: 'Beto Ejemplo', profesionales: [] });
  await operar(actorAjeno, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const s = await operar(actorAjeno, 'responder_negocio', {
    nombre: 'Sociedad Inventada SRL', lleva_negocio: true, tipo_negocio: 'servicios', forma: 'srl', datos_fiscales: 'despues',
    socios: [{ nombre: 'Beto Ejemplo', cuit: '20123456786', porcentaje_centesimos: 6000 }, { nombre: 'Dora Ejemplo', cuit: '20111111112', porcentaje_centesimos: 4000 }],
  });
  await operar(actorAjeno, 'guardar_estructura', { sujeto_id: s.sujeto_id, estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } });
  await operar(actorAjeno, 'guardar_mapa_cobro', { libro_id: s.libro_id });
  srl = await negocio(actorAjeno, s.sujeto_id, s.libro_id);
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos) values
    (${cafe.sujeto}, ${contadora.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas']),
    (${cafe.sujeto}, ${lector.id}, 'profesional', 'contador', array['ver'])`);
}, 120_000);
afterAll(liberarMotor);

/** El comando directo en la base, en la transacción que se deshace, con los controles que Postgres deja para el final. */
async function comando<T = Pago>(tx: Bd, quien: Sesion, nombre: string, datos: object, clave: string = randomUUID(), ctx: object = {}) {
  await comoUsuarioSQL(tx, quien.id, { actor_tipo: 'persona', canal: 'app', ...ctx });
  const [{ respuesta }] = await tx<{ respuesta: T }[]>`
    select respuesta from public.ejecutar_comando(${clave}::uuid, ${nombre}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
const revertir = (tx: Bd, quien: Sesion, asiento: string, fecha: string) =>
  comando(tx, quien, 'revertir_asiento', { asiento_id: asiento, fecha, motivo: 'Reversa inventada #517' });

const aporte = (datos: object = {}) => ({
  libro_id: cafe.libro, destino_tipo: 'gasto', cuenta_id: cafe.c['5.3.04'], beneficiario_retiro_id: cafe.personas[0],
  importe_centavos: '5200000', fecha: DESPUES, ...datos,
});
const aProveedor = (datos: object = {}) => ({ ...aporte({ destino_tipo: 'proveedor', tercero_id: cafe.proveedor, importe_centavos: '3000000', ...datos }), cuenta_id: undefined });
const aCaja = (datos: object = {}) => ({ ...aporte({ destino_tipo: 'efectivo', importe_centavos: '5000000', ...datos }), cuenta_id: undefined });
const pagar = (tx: Bd, quien: Sesion, datos: object, clave?: string, ctx?: object) => comando(tx, quien, 'registrar_pago_socio', datos, clave, ctx);

async function rechaza(tx: Bd, intento: (sp: Bd) => Promise<unknown>) {
  const error = await tx.savepoint(async (sp) => { await intento(sp as unknown as Bd); }).then(() => null, (e: Fila) => e);
  return { code: error?.code, constraint_name: error?.constraint_name, message: error?.message };
}

/** Activa «Mis finanzas» de Ana con inicio D y una cuenta de cada clase. */
async function activar(tx: Bd, inicio = D): Promise<Personal> {
  const { libro_id: libro } = await comando(tx, ana, 'inicializar_mis_finanzas', { nombre: 'Ana Ejemplo' }) as { libro_id: string } & Pago;
  await tx`update public.libros set fecha_arranque = ${inicio} where id = ${libro}`;
  const banco = await comando(tx, ana, 'crear_cuenta_personal', { libro_id: libro, tipo_cuenta: 'bancos', nombre: 'Banco Sur Inventado' });
  const filas = await tx<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro}`;
  const c = Object.fromEntries(filas.map((x) => [x.codigo, x.id]));
  return { libro, efectivo: c['1.1.01.01'], banco: banco.id, dolares: c['1.1.01.02'],
    ajenas: { dolares: c['1.1.01.02'], tarjeta: c['2.1.02'], corto: c['1.1.02'], largo: c['1.2.03'], prestamo: c['2.1.05'] } };
}
const cerrarMes = (tx: Bd, libro: string, mes: string) => tx`
  insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
  values (${libro}, ${mes}, 'ok', ${ana.id}, 'persona', 'app', ${ana.id}, 'Ana Ejemplo', now())`;
const asiento = (tx: Bd, debe: string, haber: string, importe: string, fecha = '2026-11-02', quien = ana, libro = cafe.libro) =>
  comando(tx, quien, 'registrar_asiento', { libro_id: libro, fecha, tipo: 'manual', motivo: 'Asiento inventado #517',
    renglones: [{ cuenta_id: debe, debe: importe }, { cuenta_id: haber, haber: importe }] });
/** Debemos $ 44.400 a Lácteos Inventados. */
const conDeuda = (tx: Bd) => asiento(tx, cafe.c['5.3.04'], cafe.c.proveedor, '4440000');

const saldo = async (tx: Bd, cuenta: string) => (await tx<{ s: string }[]>`
  select coalesce(sum(debe) - sum(haber), 0)::text as s from public.renglones where cuenta_id = ${cuenta}`)[0].s;
const detalle = async (tx: Bd, id: string | null) => (await tx<{ libro: string; fecha: string; motivo: string; operacion: string | null; renglones: string[] }[]>`
  select a.libro_id as libro, a.fecha::text, a.motivo, a.operacion_id as operacion,
    (select array_agg(c.nombre || '|' || r.debe || '|' || r.haber order by r.orden) from public.renglones r join public.cuentas c on c.id = r.cuenta_id where r.asiento_id = a.id) as renglones
  from public.asientos a where a.id = ${id}`)[0];
const operacion = async (tx: Bd, asientoNegocio: string) => (await tx<Fila[]>`
  select id, tipo, estado_espejo, asiento_personal_id, monto_total_centavos::text as monto from public.operaciones_vinculadas where asiento_negocio_id = ${asientoNegocio}`)[0];
/** Diferencias entre el negocio y «Mis finanzas». Exige que la cuenta espejo exista: sin ella no habría nada que comparar. */
async function descalces(tx: Bd, conEspejo = true) {
  const [{ n, cuentas }] = await tx<{ n: number; cuentas: unknown[] }[]>`
    select (select count(*)::int from public.cuentas c join public.sujetos s on s.id = c.negocio_id where s.id = ${cafe.sujeto} and c.nombre like 'Inversión en %') as n,
      finperz_privado.descalces_del_titular(${cafe.libro}) -> 'cuentas' as cuentas`;
  expect(n, 'cuentas espejo').toBe(conEspejo ? 1 : 0);
  return cuentas;
}
const total = async (tx: Bd) => (await tx<typeof NADA[]>`select (select count(*)::int from public.asientos) as asientos,
  (select count(*)::int from public.operaciones_vinculadas) as operaciones, (select count(*)::int from public.propuestas_personales) as propuestas`)[0];
async function creado(tx: Bd, hacer: () => Promise<unknown>) {
  const antes = await total(tx);
  await hacer();
  const despues = await total(tx);
  return { asientos: despues.asientos - antes.asientos, operaciones: despues.operaciones - antes.operaciones, propuestas: despues.propuestas - antes.propuestas };
}
/** La cuenta espejo todavía no existe: el negocio nació después de activar «Mis finanzas» y ya tenía Capital. */
async function sinEspejo(tx: Bd, capital = true) {
  if (capital) await asiento(tx, cafe.c['1.1.01.07'], cafe.c['3.1.01'], '1000000', '2026-06-01');
  await tx`set local session_replication_role = replica`;
  await tx`delete from public.renglones where cuenta_id in (select id from public.cuentas where negocio_id = ${cafe.sujeto})
    or asiento_id in (select asiento_id from public.renglones where cuenta_id in (select id from public.cuentas where negocio_id = ${cafe.sujeto}))`;
  await tx`delete from public.cuentas where negocio_id = ${cafe.sujeto}`;
  await tx`set local session_replication_role = origin`;
}

async function cambiar(tx: Bd, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), firma).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}
/** La comprobación pasa con la protección y falla, por su propia aserción, sin ella. */
async function falsoSinProteccion(comprobar: (tx: Bd) => Promise<unknown>, quitar: (tx: Bd) => Promise<unknown>, falla: RegExp) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    const error = await comprobar(tx).then(() => null, (e: Error) => e);
    expect(error, 'la comprobación siguió verde sin la protección').toMatchObject(enRojo);
    expect(error!.message).toMatch(falla);
  });
}

describe('criterio 1 · la persona titular con «Mis finanzas»', () => {
  test('gasto: Capital en el negocio y el espejo desde el banco personal', () => enTransaccionDePrueba(async (tx) => {
    const per = await activar(tx);
    const cajas = [await saldo(tx, cafe.c['1.1.01.01']), await saldo(tx, cafe.c['1.1.01.07'])];
    const r = await pagar(tx, ana, aporte({ cuenta_personal_id: per.banco }));
    expect(r).toMatchObject({ destino_tipo: 'gasto', cuenta_id: cafe.c['5.3.04'], cuenta_persona_id: cafe.c['3.1.01'], importe_centavos: '5200000',
      fecha: DESPUES, estado_espejo: 'completo', propuesta_personal_id: null });
    expect(await detalle(tx, r.id)).toMatchObject({ libro: cafe.libro, fecha: DESPUES, operacion: r.operacion_id,
      renglones: [expect.stringMatching(/\|5200000\|0$/), 'Capital|0|5200000'] });
    expect(await detalle(tx, r.asiento_personal_id)).toMatchObject({ libro: per.libro, fecha: DESPUES, operacion: r.operacion_id,
      renglones: ['Inversión en Café Ejemplo|5200000|0', 'Banco Sur Inventado|0|5200000'] });
    expect([await saldo(tx, cafe.c['1.1.01.01']), await saldo(tx, cafe.c['1.1.01.07'])]).toEqual(cajas);
    expect(await descalces(tx)).toEqual([]);
  }));

  test('gasto con dos sucursales y dos turnos: guarda dónde se usó', () => enTransaccionDePrueba(async (tx) => {
    const per = await activar(tx);
    const crear = (que: string, datos: object) => comando(tx, ana, que, { libro_id: cafe.libro, ...datos });
    await crear('crear_sucursal', { nombre: 'Centro' });
    const norte = await crear('crear_sucursal', { nombre: 'Norte' });
    await crear('crear_turno', { nombre: 'Mañana', hora_desde: 8, hora_hasta: 14 });
    const tarde = await crear('crear_turno', { nombre: 'Tarde', hora_desde: 14, hora_hasta: 22 });
    const r = await pagar(tx, ana, aporte({ cuenta_personal_id: per.banco, sucursal_id: norte.id, turno_id: tarde.id }));
    expect(await tx`select d.sucursal_id, d.turno_id from public.renglones r join public.renglones_dimensiones d on d.renglon_id = r.id where r.asiento_id = ${r.id}`)
      .toEqual([{ sucursal_id: norte.id, turno_id: tarde.id }]);
  }));

  test('proveedor: baja la deuda sin gasto nuevo, y el exceso se confirma', () => enTransaccionDePrueba(async (tx) => {
    const per = await activar(tx);
    await conDeuda(tx);
    const gasto = await saldo(tx, cafe.c['5.3.04']);
    expect(await creado(tx, async () => expect(await rechaza(tx, (sp) => pagar(sp, ana, aProveedor({ importe_centavos: '5000000', cuenta_personal_id: per.banco }))))
      .toMatchObject({ code: 'FZ409', constraint_name: 'tercero_exceso_sin_confirmar', message: expect.stringContaining('5.600,00') }))).toEqual(NADA);
    const r = await pagar(tx, ana, aProveedor({ cuenta_personal_id: per.banco }));
    expect(r).toMatchObject({ tercero_id: cafe.proveedor, saldo_centavos: '-1440000', estado_espejo: 'completo' });
    expect(await saldo(tx, cafe.c['5.3.04'])).toBe(gasto);
    const x = await pagar(tx, ana, aProveedor({ importe_centavos: '2000000', confirmar_exceso: true, cuenta_personal_id: per.banco }));
    expect(x).toMatchObject({ saldo_centavos: '560000' });
    expect(await descalces(tx)).toEqual([]);
    expect(await rechaza(tx, (sp) => pagar(sp, ana, aProveedor({ tercero_id: cafe.cliente, cuenta_personal_id: per.banco }))))
      .toMatchObject({ code: 'FZ409', constraint_name: 'tercero_rol_movimiento' });
  }));

  test('efectivo: sube la Caja administración y no toca la Caja local', () => enTransaccionDePrueba(async (tx) => {
    const per = await activar(tx);
    await asiento(tx, cafe.c['1.1.01.07'], cafe.c['4.1.01'], '1820000');
    const local = await saldo(tx, cafe.c['1.1.01.01']);
    const r = await pagar(tx, ana, aCaja({ cuenta_personal_id: per.efectivo }));
    expect(await saldo(tx, cafe.c['1.1.01.07'])).toBe('6820000');
    expect(await saldo(tx, cafe.c['1.1.01.01'])).toBe(local);
    expect((await detalle(tx, r.asiento_personal_id)).renglones).toEqual(['Inversión en Café Ejemplo|5000000|0', 'Efectivo|0|5000000']);
    expect(await descalces(tx)).toEqual([]);
  }));
});

test('criterio 3: sin «Mis finanzas» queda anotado y al activarla se concilia sin descalce', () => enTransaccionDePrueba(async (tx) => {
  const r = await pagar(tx, ana, aporte());
  expect(r).toMatchObject({ estado_espejo: 'sin_libro_personal', asiento_personal_id: null, propuesta_personal_id: null });
  expect(await operacion(tx, r.id)).toMatchObject({ tipo: 'aporte', estado_espejo: 'sin_libro_personal', monto: '5200000' });
  await comando(tx, ana, 'inicializar_mis_finanzas', { nombre: 'Ana Ejemplo' });
  expect(await descalces(tx)).toEqual([]);
}));

const previo = { importe_centavos: '4000000', fecha: ANTES };

describe('criterio 4 · aporte anterior al inicio de «Mis finanzas»', () => {
  for (const [quien, sesion] of [['la persona titular', () => ana], ['otra persona', () => contadora]] as const) {
    for (const espejo of ['con la cuenta espejo', 'sin la cuenta espejo']) {
      for (const cerrado of [false, true]) {
        for (const orden of ['negocio primero', 'personal primero']) {
          test(`${quien}, ${espejo}, inicio ${cerrado ? 'cerrado' : 'abierto'}, reversa ${orden}`, () => enTransaccionDePrueba(async (tx) => {
            const per = await activar(tx);
            if (espejo.startsWith('sin')) await sinEspejo(tx);
            if (cerrado) await cerrarMes(tx, per.libro, D);
            const abierta = cerrado ? '2027-01-01' : D;
            const r = await pagar(tx, sesion(), aporte(previo));
            const op = await operacion(tx, r.id);
            expect(op).toMatchObject({ estado_espejo: 'completo', monto: '4000000' });
            expect(await detalle(tx, r.id)).toMatchObject({ fecha: ANTES });
            const personal = op.asiento_personal_id as string;
            expect(await detalle(tx, personal)).toMatchObject({ libro: per.libro, fecha: abierta,
              motivo: 'Aporte a Café Ejemplo del 30/11/2026, anterior al inicio de Mis finanzas',
              renglones: ['Inversión en Café Ejemplo|4000000|0', 'Patrimonio inicial|0|4000000'] });
            expect([await saldo(tx, per.banco), await saldo(tx, per.efectivo)]).toEqual(['0', '0']);
            expect(await descalces(tx), 'descalce después del aporte').toEqual([]);

            const pasos = [() => revertir(tx, ana, r.id, ANTES), () => revertir(tx, ana, personal, abierta)];
            for (const paso of orden.startsWith('negocio') ? pasos : pasos.reverse()) await paso();
            expect(await descalces(tx), 'descalce después de las dos reversas').toEqual([]);
            expect((await detalle(tx, personal)).renglones).toEqual(['Inversión en Café Ejemplo|4000000|0', 'Patrimonio inicial|0|4000000']);
          }));
        }
      }
    }
  }

  test('sin capital previo tampoco se duplica', () => enTransaccionDePrueba(async (tx) => {
    await activar(tx);
    await sinEspejo(tx, false);
    await pagar(tx, contadora, aporte(previo));
    expect(await descalces(tx)).toEqual([]);
  }));

  test('con el mes en curso aprobado, el espejo va a la primera fecha abierta, futura, y se puede revertir', () => enTransaccionDePrueba(async (tx) => {
    const [{ mes, siguiente, ayer }] = await tx<{ mes: string; siguiente: string; ayer: string }[]>`
      select m::date::text as mes, (m + interval '1 month')::date::text as siguiente, (m - interval '1 day')::date::text as ayer
      from date_trunc('month', finperz_privado.hoy_en_argentina()::timestamp) m`;
    const per = await activar(tx, mes);
    await cerrarMes(tx, per.libro, mes);
    const r = await pagar(tx, ana, aporte({ ...previo, fecha: ayer }));
    expect(await detalle(tx, r.asiento_personal_id)).toMatchObject({ fecha: siguiente });
    expect(await rechaza(tx, (sp) => revertir(sp, ana, r.asiento_personal_id!, ayer))).toMatchObject({ code: 'FZ400' });
    await revertir(tx, ana, r.asiento_personal_id!, siguiente);
    await revertir(tx, ana, r.id, ayer);
    expect(await descalces(tx)).toEqual([]);
  }));
});

/** Lo que ve quien no es titular: la respuesta sin los datos propios de cada intento y la auditoría del negocio. */
async function loQueVe(tx: Bd, datos: object) {
  const r = await pagar(tx, contadora, datos);
  expect(Object.keys(r).filter((k) => PERSONALES.includes(k)), 'nada personal en la respuesta').toEqual([]);
  const auditoria = await tx<{ detalle: Fila }[]>`select detalle from public.auditoria
    where sujeto_id = ${cafe.sujeto} and detalle ->> 'asiento_id' = ${r.id} and accion = 'registrar_pago_socio'`;
  expect(auditoria).toHaveLength(1);
  expect(Object.keys(auditoria[0].detalle).filter((k) => PERSONALES.includes(k)), 'nada personal en la auditoría').toEqual([]);
  const { id, ...resto } = r;
  return { ...resto, auditoria: { ...auditoria[0].detalle, asiento_id: null }, conId: typeof id };
}

describe('criterio 5 · carga otra persona', () => {
  test('desde el inicio: propuesta pendiente para la titular y se descarta sola al revertir', () => enTransaccionDePrueba(async (tx) => {
    const per = await activar(tx);
    await conDeuda(tx);
    const r = await pagar(tx, contadora, aProveedor());
    expect(Object.keys(r).filter((k) => PERSONALES.includes(k))).toEqual([]);
    const op = await operacion(tx, r.id);
    expect(op).toMatchObject({ estado_espejo: 'pendiente_personal', asiento_personal_id: null });
    const propuesta = () => tx`select libro_id, tipo_movimiento, estado, monto_centavos::text as monto, texto_original as texto
      from public.propuestas_personales where operacion_vinculada_id = ${op.id as string}`;
    expect(await propuesta()).toEqual([{ libro_id: per.libro, tipo_movimiento: 'aporte_espejo', estado: 'pendiente', monto: '3000000',
      texto: 'Pusiste $ 30.000,00 en Café Ejemplo (Lácteos Inventados). ¿De qué cuenta salió?' }]);
    await revertir(tx, contadora, r.id, DESPUES);
    expect(await propuesta()).toMatchObject([{ estado: 'descartada' }]);
  }));

  test('recibe lo mismo en todos los estados de «Mis finanzas»', async () => {
    const vistas: Fila[] = [];
    const preparar: ((tx: Bd) => Promise<unknown>)[] = [
      async () => {}, (tx) => activar(tx), async (tx) => { await activar(tx); await sinEspejo(tx, false); },
      async (tx) => cerrarMes(tx, (await activar(tx)).libro, D), (tx) => activar(tx, '2026-06-01'),
    ];
    for (const armar of preparar) await enTransaccionDePrueba(async (tx) => { await armar(tx); vistas.push(await loQueVe(tx, aporte(previo))); });
    for (const vista of vistas) expect(vista).toEqual(vistas[0]);
  });

  test('si falla el lado personal, recibe un aviso genérico y no queda nada', () => enTransaccionDePrueba(async (tx) => {
    const per = await activar(tx);
    await tx`update public.cuentas set activa = false where libro_id = ${per.libro} and negocio_id = ${cafe.sujeto}`;
    expect(await creado(tx, async () => expect(await rechaza(tx, (sp) => pagar(sp, contadora, aporte(previo)))).toEqual({
      code: 'FZ409', constraint_name: 'pago_socio_no_completado', message: 'No se pudo completar la operación. Avisale al titular del negocio.',
    }))).toEqual(NADA);
    expect(await rechaza(tx, (sp) => pagar(sp, ana, aporte(previo)))).toMatchObject({ code: 'FZ409', constraint_name: 'pago_socio_espejo_no_disponible' });
  }));
});

test('criterio 6: en una sociedad va a la cuenta del socio, solo en el negocio', () => enTransaccionDePrueba(async (tx) => {
  const beto = { libro_id: srl.libro, beneficiario_retiro_id: undefined, socio_id: srl.personas[0], importe_centavos: '4500000' };
  await asiento(tx, srl.c['5.3.04'], srl.c.proveedor, '4500000', '2026-11-02', ajeno, srl.libro);
  await comando(tx, ajeno, 'inicializar_mis_finanzas', { nombre: 'Beto Ejemplo' });
  for (const datos of [aporte({ ...beto, cuenta_id: srl.c['5.3.04'] }), aProveedor({ ...beto, tercero_id: srl.proveedor }), aCaja(beto)]) {
    let r!: Pago;
    expect(await creado(tx, async () => { r = await pagar(tx, ajeno, datos); })).toEqual({ asientos: 1, operaciones: 0, propuestas: 0 });
    expect(Object.keys(r).filter((k) => PERSONALES.includes(k))).toEqual([]);
    expect(await tx`select c.codigo ~ '^1[.]1[.]04[.]' as rubro, c.socio_id from public.cuentas c where c.id = ${r.cuenta_persona_id}`)
      .toEqual([{ rubro: true, socio_id: srl.personas[0] }]);
    expect((await detalle(tx, r.id)).renglones[1]).toMatch(/Beto Ejemplo\|0\|4500000$/);
  }
  for (const mal of [{ socio_id: randomUUID() }, { socio_id: undefined }, { beneficiario_retiro_id: cafe.personas[0] }]) {
    expect(await rechaza(tx, (sp) => pagar(sp, ajeno, aCaja({ ...beto, ...mal })))).toMatchObject({ code: 'FZ400', constraint_name: 'pago_socio_persona_invalida' });
  }
}));

test('criterio 6: otra persona de un negocio a nombre propio va a su cuenta particular', () => enTransaccionDePrueba(async (tx) => {
  await activar(tx);
  let r!: Pago;
  expect(await creado(tx, async () => { r = await pagar(tx, ana, aporte({ beneficiario_retiro_id: cafe.personas[1] })); }))
    .toEqual({ asientos: 1, operaciones: 0, propuestas: 0 });
  expect(await tx`select c.codigo ~ '^3[.]1[.]02[.]' as rubro, c.beneficiario_retiro_id as persona from public.cuentas c where c.id = ${r.cuenta_persona_id}`)
    .toEqual([{ rubro: true, persona: cafe.personas[1] }]);
  expect(await descalces(tx)).toEqual([]);
}));

test('negocio propio sin titular con usuario: solo el asiento, y al asignarlo se concilia sin descalce', () => enTransaccionDePrueba(async (tx) => {
  await tx`update public.sujetos set titular_id = null where id = ${cafe.sujeto}`;
  let r!: Pago;
  expect(await creado(tx, async () => { r = await pagar(tx, ana, aporte()); })).toEqual({ asientos: 1, operaciones: 0, propuestas: 0 });
  expect(Object.keys(r).filter((k) => PERSONALES.includes(k))).toEqual([]);
  expect(r.cuenta_persona_id).toBe(cafe.c['3.1.01']);
  const { renglones, operacion: vinculada } = await detalle(tx, r.id);
  expect({ haber: renglones[1], vinculada }).toEqual({ haber: expect.stringMatching(/\|0\|5200000$/), vinculada: null });
  await tx`update public.sujetos set titular_id = ${ana.id} where id = ${cafe.sujeto}`;
  await comando(tx, ana, 'inicializar_mis_finanzas', { nombre: 'Ana Ejemplo' });
  expect(await descalces(tx)).toEqual([]);
}));

test('un negocio de nombre largo: la cuenta espejo se crea con el nombre recortado', () => enTransaccionDePrueba(async (tx) => {
  await activar(tx);
  await sinEspejo(tx, false);
  await tx`update public.sujetos set nombre = ${'Café Inventado '.repeat(11).slice(0, 159) + 'x'} where id = ${cafe.sujeto}`;
  await pagar(tx, ana, aporte(previo));
  expect(await tx`select length(nombre) as largo from public.cuentas where negocio_id = ${cafe.sujeto}`).toEqual([{ largo: 120 }]);
  expect(await descalces(tx)).toEqual([]);
}));

describe('criterio 7 · repetición, meses y permisos', () => {
  test('repetir la clave no duplica, y sin permiso no devuelve nada', () => enTransaccionDePrueba(async (tx) => {
    await activar(tx);
    const clave = randomUUID();
    const r = await pagar(tx, contadora, aporte(), clave);
    expect(await creado(tx, async () => expect(await pagar(tx, contadora, aporte(), clave)).toEqual(r))).toEqual(NADA);
    await tx`update public.membresias set permisos = array['ver'] where sujeto_id = ${cafe.sujeto} and usuario_id = ${contadora.id}`;
    expect(await rechaza(tx, (sp) => pagar(sp, contadora, aporte(), clave))).toMatchObject({ code: '42501' });
  }));

  test('mes cerrado del negocio, antes de su inicio y datos cruzados: no crea nada', () => enTransaccionDePrueba(async (tx) => {
    const per = await activar(tx);
    await sinEspejo(tx, false);
    await cerrarMes(tx, cafe.libro, '2026-11-01');
    const cuenta_personal_id = per.banco;
    expect(await creado(tx, async () => {
      expect((await rechaza(tx, (sp) => pagar(sp, ana, aporte(previo)))).code).toMatch(/^FZ/);
      for (const mal of [{ fecha: '2025-12-31' }, { importe_centavos: '0' }, { cuenta_id: cafe.c['1.1.01.07'] }, { cuenta_id: srl.c['5.3.04'] },
        { tercero_id: cafe.proveedor }, { destino_tipo: 'otro' }]) {
        expect(await rechaza(tx, (sp) => pagar(sp, ana, aporte({ cuenta_personal_id, ...mal }))), JSON.stringify(mal)).toMatchObject({ code: 'FZ400' });
      }
    })).toEqual(NADA);
    expect(await descalces(tx, false)).toEqual([]);
  }));

  test('solo ver, otro negocio, asistente y MCP no pueden', () => enTransaccionDePrueba(async (tx) => {
    expect(await creado(tx, async () => {
      expect(await rechaza(tx, (sp) => pagar(sp, lector, aporte()))).toMatchObject({ code: '42501' });
      expect(await rechaza(tx, (sp) => pagar(sp, ajeno, aporte()))).toMatchObject({ code: 'P0002' });
      await soloPersona(tx);
    })).toEqual(NADA);
  }));

  test('las funciones privadas no se pueden llamar y la pública, solo con sesión', () => conPostgres(async (bd) => {
    expect(await bd`select p.proname, r.rol from pg_proc p join pg_namespace n on n.oid = p.pronamespace,
        unnest(array['anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp']) r(rol)
      where p.proname in ('es_disponibilidad_personal_ars', 'libro_para_pago_socio', 'asentar_espejo_pago_socio', 'asegurar_inversion_espejo',
        'registrar_pago_socio', 'opciones_personales_pago_socio') and has_function_privilege(r.rol, p.oid, 'execute')`)
      .toEqual([{ proname: 'opciones_personales_pago_socio', rol: 'authenticated' }]);
  }));
});

/** `ejecutar_comando` ya rechaza a los asistentes; la guarda propia se prueba además sola, para que su control no quede tapado. */
async function soloPersona(tx: Bd) {
  for (const ctx of [{ actor_tipo: 'ia', canal: 'app' }, { actor_tipo: 'proceso', canal: 'tarea_programada' }, { canal: 'mcp' },
    { actor_tipo: 'ia', canal: 'mcp', credencial_id: randomUUID() }, { credencial_id: randomUUID() }]) {
    expect((await rechaza(tx, (sp) => pagar(sp, ana, aporte(), undefined, ctx))).code, `solo una persona: ${JSON.stringify(ctx)}`).toBe('42501');
    expect((await rechaza(tx, async (sp) => {
      await comoUsuarioSQL(sp, ana.id, { actor_tipo: 'persona', canal: 'app', ...ctx });
      await sp`reset role`;
      await sp`select finperz_privado.libro_para_pago_socio(${cafe.libro})`;
    })).constraint_name, `solo una persona, guarda propia: ${JSON.stringify(ctx)}`).toBe('pago_socio_solo_persona');
  }
}
async function soloPesosDisponibles(tx: Bd) {
  const per = await activar(tx);
  for (const [clase, cuenta] of Object.entries(per.ajenas)) {
    expect(await creado(tx, async () => {
      expect((await rechaza(tx, (sp) => pagar(sp, ana, aporte({ cuenta_personal_id: cuenta })))).constraint_name, `no sirve: ${clase}`).toBe('pago_socio_cuenta_personal');
    }), `no sirve: ${clase}`).toEqual(NADA);
  }
  await comoUsuarioSQL(tx, ana.id, { actor_tipo: 'persona', canal: 'app' });
  const [{ o }] = await tx<{ o: { cuentas: { id: string }[] } }[]>`select public.opciones_personales_pago_socio(${cafe.libro}) as o`;
  await tx`reset role`;
  expect(o.cuentas.map((x) => x.id).sort(), 'se ofrecen solo pesos').toEqual((await tx<{ id: string }[]>`
    select id from public.cuentas where libro_id = ${per.libro} and imputable and codigo like '1.1.01.%' and moneda = 'ARS'`).map((x) => x.id).sort());
}
async function titularEligeCuenta(tx: Bd) {
  await activar(tx);
  expect(await creado(tx, async () => {
    expect(await rechaza(tx, (sp) => pagar(sp, ana, aporte())), 'tiene que elegir la cuenta').toMatchObject({ code: 'FZ400', constraint_name: 'pago_socio_cuenta_personal' });
  })).toEqual(NADA);
}
async function previoSinDescalce(tx: Bd) {
  const per = await activar(tx);
  await sinEspejo(tx);
  await cerrarMes(tx, per.libro, D);
  const salida = await rechaza(tx, async (sp) => {
    const r = await pagar(sp, contadora, aporte(previo));
    expect(await operacion(sp, r.id), 'espejo completo').toMatchObject({ estado_espejo: 'completo', asiento_personal_id: expect.any(String) });
    expect(await descalces(sp), 'sin descalce').toEqual([]);
  });
  expect(salida.message ?? 'bien', 'aporte previo').toBe('bien');
}
const nadaPersonal = (datos: () => object) => async (tx: Bd) => { await activar(tx); await loQueVe(tx, datos()); };
async function opcionesSinDatos(tx: Bd) {
  await activar(tx);
  await comoUsuarioSQL(tx, contadora.id, { actor_tipo: 'persona', canal: 'app' });
  expect(await tx`select public.opciones_personales_pago_socio(${cafe.libro}) as o`, 'nada personal en las opciones').toEqual([{ o: null }]);
}
/** Si no es la persona titular, ni siquiera mira si hay «Mis finanzas»: acá, mirarlo da error. */
async function opcionesSinConsultar(tx: Bd) {
  await activar(tx);
  await cambiar(tx, 'finperz_privado.mis_finanzas_del_titular(uuid)', 'where l.id = p_libro', 'where l.id = p_libro and 1 / (length(lp.id::text) - 36) = 0');
  for (const [quien, falla] of [[contadora, undefined], [ana, '22012']] as const) {
    expect((await rechaza(tx, async (sp) => {
      await comoUsuarioSQL(sp, quien.id, { actor_tipo: 'persona', canal: 'app' });
      await sp`select public.opciones_personales_pago_socio(${cafe.libro})`;
    })).code, 'no consulta lo personal').toBe(falla);
  }
}
/** Otro dueño ve los números de la auditoría del negocio. Entre dos pagos seguidos tienen que saltar igual, haya o no «Mis finanzas». */
async function numeracionPareja(tx: Bd) {
  const casos: [string, (sp: Bd) => Promise<Personal | void>, string][] = [
    ['sin libro personal', async () => {}, DESPUES], ['sin libro personal, anterior', async () => {}, ANTES],
    ['libro activo', (sp) => activar(sp), DESPUES], ['anterior, con cuenta espejo', (sp) => activar(sp), ANTES],
    ['anterior, sin cuenta espejo', async (sp) => { const per = await activar(sp); await sinEspejo(sp); return per; }, ANTES],
  ];
  await tx`update public.membresias set rol = 'dueño', especialidad = null, permisos = array['ver', 'confirmar_propuestas', 'aprobar_cierre']
    where sujeto_id = ${cafe.sujeto} and usuario_id = ${contadora.id}`;
  const vistos: Record<string, number[]> = {};
  for (const [caso, armar, fecha] of casos) {
    for (const [quien, sesion] of [['titular', ana], ['otro dueño', contadora]] as const) {
      const deshacer = new Error('deshacer');
      await expect(tx.savepoint(async (crudo) => {
        const sp = crudo as unknown as Bd;
        const per = await armar(sp);
        const datos = aporte({ fecha, cuenta_personal_id: per?.banco });
        const pagos = [(await pagar(sp, sesion, datos)).id, (await pagar(sp, sesion, datos)).id];
        await comoUsuarioSQL(sp, contadora.id, { actor_tipo: 'persona', canal: 'app' });
        const filas = await sp<{ id: string }[]>`select id::text from public.auditoria where sujeto_id = ${cafe.sujeto}
          and coalesce(detalle ->> 'asiento_id', detalle ->> 'id') = any(${pagos}) order by id`;
        await sp`reset role`;
        const ids = filas.map((f) => Number(f.id));
        vistos[`${caso}, carga ${quien}`] = ids.slice(1).map((id, i) => id - ids[i]);
        throw deshacer;
      })).rejects.toBe(deshacer);
    }
  }
  expect(Object.keys(vistos)).toHaveLength(10);
  for (const [caso, saltos] of Object.entries(vistos)) {
    expect(saltos, caso).toHaveLength(3);
    expect([saltos[0], saltos[2]], `auditorías del negocio seguidas: ${caso}`).toEqual([1, 1]);
  }
  expect(new Set(Object.values(vistos).map(String)).size, `misma numeración en todos los casos: ${JSON.stringify(vistos)}`).toBe(1);
}
async function excesoConfirmado(tx: Bd) {
  await conDeuda(tx);
  expect((await rechaza(tx, (sp) => pagar(sp, ana, aProveedor({ importe_centavos: '5000000' })))).constraint_name, 'exceso').toBe('tercero_exceso_sin_confirmar');
}
async function sinStock(tx: Bd) {
  expect((await rechaza(tx, (sp) => pagar(sp, ana, aporte({ cuenta_id: cafe.c['1.1.06.01'] })))).constraint_name, 'cuenta de stock').toBe('cuenta_stock_no_es_destino');
}

describe('controles negativos', () => {
  test.each([['dolares', '1.1.01.02'], ['tarjeta', '2.1.02'], ['corto', '1.1.02'], ['largo', '1.2.03'], ['prestamo', '2.1.05']])('1 · permitir %s', (clase, codigo) =>
    falsoSinProteccion(soloPesosDisponibles, (tx) => cambiar(tx, DISPONIBLE, 'where c.id = p_cuenta', `where c.id = p_cuenta and c.codigo = '${codigo}' or c.id = p_cuenta`),
      new RegExp(`no sirve: ${clase}`)));
  test('2 · la titular omite la cuenta personal', () => falsoSinProteccion(titularEligeCuenta,
    (tx) => cambiar(tx, PAGO, 'if not v_previo and finperz_privado', 'if not v_previo and v_cuenta_personal_id is not null and finperz_privado'), /tiene que elegir la cuenta/));
  test('3 · omitir el asiento personal', () => falsoSinProteccion(previoSinDescalce,
    (tx) => cambiar(tx, PAGO, 'v_previo or v_opera_titular)', 'v_opera_titular)'), /espejo completo|aporte previo/));
  test('3 · asegurar el espejo después del negocio', () => falsoSinProteccion(previoSinDescalce, async (tx) => {
    await cambiar(tx, PAGO, ASEGURAR, '      null;\n');
    await cambiar(tx, PAGO, '  v_op_id := gen_random_uuid();\n', `  v_op_id := gen_random_uuid();\n${ASEGURAR}`);
  }, /sin descalce/));
  test('3 · fecha de inicio fija con ese mes cerrado', () => falsoSinProteccion(previoSinDescalce,
    (tx) => cambiar(tx, PAGO, FECHA_PERSONAL, 'v_personal.fecha_arranque'), /No se pudo completar/));
  test.each([['D', () => aporte()], ['D−1', () => aporte(previo)]])('4 · mostrar datos personales a otra persona en %s', (_n, datos) => falsoSinProteccion(nadaPersonal(datos),
    (tx) => cambiar(tx, PAGO, 'if v_opera_titular and v_op_id is not null then', 'if v_op_id is not null then'), /nada personal en la respuesta/));
  test('4 · mostrar las cuentas personales a otra persona', () => falsoSinProteccion(opcionesSinDatos,
    async (tx) => { await cambiar(tx, OPCIONES, GUARDA_OPCIONES, ''); await cambiar(tx, OPCIONES, 'where m.propio', ''); }, /nada personal en las opciones/));
  test('4 · consultar el libro personal antes de saber si es la persona titular', () => falsoSinProteccion(opcionesSinConsultar,
    (tx) => cambiar(tx, OPCIONES, GUARDA_OPCIONES, ''), /no consulta lo personal/));
  test('4 · auditar el pago después del lado personal', () => falsoSinProteccion(numeracionPareja, async (tx) => {
    const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${PAGO}::regprocedure) as def`;
    const auditar = def.match(/ {2}perform finperz_privado\.auditar\(v_sujeto\.id[^;]+;\n/)![0];
    await cambiar(tx, PAGO, auditar, '');
    await cambiar(tx, PAGO, FINAL, `${auditar}${FINAL}`);
  }, /auditorías del negocio seguidas/));
  test('4 · gastar un número menos sin libro personal', () => falsoSinProteccion(numeracionPareja,
    (tx) => cambiar(tx, PAGO, "perform nextval('public.auditoria_id_seq');", 'null;'), /misma numeración en todos los casos/));
  test('5 · pagar de más sin confirmar', () => falsoSinProteccion(excesoConfirmado,
    (tx) => cambiar(tx, PAGO, 'if v_importe > v_deuda and', 'if false and'), /exceso/));
  test('6 · gastar en una cuenta de stock', () => falsoSinProteccion(sinStock,
    (tx) => cambiar(tx, PAGO, 'if finperz_privado.es_cuenta_stock(v_debe.id) then', 'if false then'), /cuenta de stock/));
  test('6 · sin la guarda de solo persona', () => falsoSinProteccion(soloPersona, async (tx) => {
    await cambiar(tx, GUARDA, "actor_tipo <> 'persona' or canal not in ('app', 'api')", 'false');
    await cambiar(tx, GUARDA, "auth.jwt()->>'credencial_id' is not null", 'false');
  }, /solo una persona, guarda propia/));
});

test('motor: opciones, pago por la app y ficha del proveedor', async () => {
  const antes = await listarOpcionesPagoSocio(actorAna, cafe.libro);
  expect(antes).toMatchObject({ tipo_sujeto: 'persona_humana', es_titular_con_mis_finanzas: false, fecha_arranque_personal: null, cuentas_personales_ars: [],
    personas: [{ id: cafe.personas[0], es_titular: true }, { id: cafe.personas[1], nombre: 'Carla Ejemplo', es_titular: false }],
    caja_admin: { id: cafe.c['1.1.01.07'], codigo: '1.1.01.07' }, sucursales: [], turnos: [],
    proveedores: [{ id: cafe.proveedor, nombre: 'Lácteos Inventados', saldo_centavos: '0' }] });
  expect(antes.cuentas_gasto.map((x) => x.id)).toContain(cafe.c['5.3.04']);
  expect(antes.cuentas_gasto.map((x) => x.id)).not.toContain(cafe.c['1.1.06.01']);
  await operar(actorAna, 'registrar_asiento', { libro_id: cafe.libro, fecha: '2026-11-02', tipo: 'manual', motivo: 'Compra inventada',
    renglones: [{ cuenta_id: cafe.c['5.3.04'], debe: '4440000' }, { cuenta_id: cafe.c.proveedor, haber: '4440000' }] });
  const { libro_id: personal } = await operar(actorAna, 'inicializar_mis_finanzas', { nombre: 'Ana Ejemplo' });
  await conPostgres((bd) => bd`update public.libros set fecha_arranque = ${D} where id = ${personal}`);
  const banco = await operar(actorAna, 'crear_cuenta_personal', { libro_id: personal, tipo_cuenta: 'bancos', nombre: 'Banco Sur Inventado' });

  const deAna = await listarOpcionesPagoSocio(actorAna, cafe.libro);
  expect(deAna).toMatchObject({ es_titular_con_mis_finanzas: true, fecha_arranque_personal: D, proveedores: [{ saldo_centavos: '-4440000' }] });
  expect(deAna.cuentas_personales_ars).toContainEqual({ id: banco.id, codigo: expect.any(String), nombre: 'Banco Sur Inventado' });
  expect(await listarOpcionesPagoSocio(actorContadora, cafe.libro)).toEqual({ ...deAna, es_titular_con_mis_finanzas: false, fecha_arranque_personal: null, cuentas_personales_ars: [] });
  await expect(listarOpcionesPagoSocio(actorAjeno, cafe.libro)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(listarOpcionesPagoSocio(actorAna, personal)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  expect(await listarOpcionesPagoSocio(actorAjeno, srl.libro)).toMatchObject({ tipo_sujeto: 'persona_juridica', es_titular_con_mis_finanzas: false, cuentas_personales_ars: [],
    personas: [{ id: srl.personas[0], nombre: 'Beto Ejemplo', es_titular: false }, { id: srl.personas[1], nombre: 'Dora Ejemplo', es_titular: false }] });

  const datos = aProveedor({ cuenta_personal_id: banco.id });
  expect(await registrarPagoSocio(actorAna, randomUUID(), datos)).toMatchObject({ saldo_centavos: '-1440000', estado_espejo: 'completo' });
  const ficha = await consultarTercero(actorAna, cafe.libro, cafe.proveedor);
  expect(ficha).toMatchObject({ saldo_centavos: '-1440000' });
  await expect(registrarPagoSocio(actorAjeno, randomUUID(), datos)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(registrarPagoSocio(actorAna, randomUUID(), { ...datos, de_mas: 1 })).rejects.toThrow('de_mas: no se admite este campo.');
}, 60_000);

test('dos pagos a la vez que juntos superan la deuda: entra uno y el otro pide confirmar', async () => {
  const eva = await entrar(`t517-eva-${randomUUID()}@example.com`, true);
  const actor = await UsuarioAutenticado.desdeToken(eva.token, 'app');
  const nuevo = async (nombre: string, cuit: string) => {
    const { id: sujeto } = await operar(actor, 'crear_sujeto', { nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'D', desde: '2026-01-01' });
    const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.libros where sujeto_id = ${sujeto} and plan = 'negocio'`);
    await operar(actor, 'cargar_plan_gastronomia', { libro_id: libro });
    return negocio(actor, sujeto, libro);
  };
  const bar = await nuevo('Bar Inventado', '20123456786');
  await operar(actor, 'registrar_asiento', { libro_id: bar.libro, fecha: '2026-11-02', tipo: 'manual', motivo: 'Compra inventada',
    renglones: [{ cuenta_id: bar.c['5.3.04'], debe: '4440000' }, { cuenta_id: bar.c.proveedor, haber: '4440000' }] });
  const { libro_id: personal } = await operar(actor, 'inicializar_mis_finanzas', { nombre: 'Eva Ejemplo' });
  await conPostgres((bd) => bd`update public.libros set fecha_arranque = ${D} where id = ${personal}`);
  const banco = await operar(actor, 'crear_cuenta_personal', { libro_id: personal, tipo_cuenta: 'bancos', nombre: 'Banco Sur Inventado' });
  const pago = { libro_id: bar.libro, destino_tipo: 'proveedor', tercero_id: bar.proveedor, beneficiario_retiro_id: bar.personas[0],
    importe_centavos: '3000000', fecha: DESPUES, cuenta_personal_id: banco.id };

  // Se retiene el libro del negocio hasta que los dos pagos estén esperando: así se cruzan siempre.
  const salidas = await conPostgres(async (bd) => {
    let pagos!: Promise<PromiseSettledResult<unknown>[]>;
    await bd.begin(async (tx) => {
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid from public.libros where id = ${bar.libro} for update`;
      pagos = Promise.allSettled([1, 2].map(() => registrarPagoSocio(actor, randomUUID(), pago)));
      await conPostgres((otra) => expect.poll(async () => (await otra<{ n: number }[]>`
        with recursive espera(pid) as (select ${pid}::int union select a.pid from pg_stat_activity a join espera e on e.pid = any(pg_blocking_pids(a.pid)))
        select count(*)::int - 1 as n from espera`)[0].n, { timeout: 4000, message: 'los dos pagos tienen que esperar' }).toBe(2));
    });
    return pagos;
  });
  expect(salidas.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
  const { reason } = salidas.find((x) => x.status === 'rejected') as PromiseRejectedResult;
  expect(reason).toMatchObject({ message: expect.stringContaining('la deuda es de $ 14.400,00 y el excedente es de $ 15.600,00') });
  expect((await consultarTercero(actor, bar.libro, bar.proveedor)).saldo_centavos).toBe('-1440000');
  await conPostgres(async (bd) => {
    expect(await bd`select estado_espejo from public.operaciones_vinculadas where negocio_libro_id = ${bar.libro}`).toEqual([{ estado_espejo: 'completo' }]);
    expect(await bd`select finperz_privado.descalces_del_titular(${bar.libro}) -> 'cuentas' as cuentas`).toEqual([{ cuentas: [] }]);
  });
}, 60_000);

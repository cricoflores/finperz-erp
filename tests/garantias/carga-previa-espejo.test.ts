// #396 (358-B2) · Salida para quien cargó a mano la inversión en «Mis finanzas» antes de abrir el negocio. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Bd = TransaccionPrueba;
type Operacion = Parameters<typeof ejecutarComando>[1];
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
type Respuesta = { id: string; libro_id: string; mis_finanzas: { asiento_id: string; fecha: string }[] };

const INICIO = '2026-09-16', CARGA = '2026-08-10';
const CAJA = '1.1.01.01', BANCO = '1.1.01.03', PRESTADO = '1.1.04', DEUDA = '2.1.06.03', VENTAS = '4.1.01';
const $ = (pesos: number) => String(pesos * 100);
/** Capital inicial 359.000, con 40.000 que el negocio le debe al titular y 15.000 que él le debe. */
const apertura = { fecha_arranque: INICIO, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: $(80_000) }],
  otras: [{ cuenta_codigo: BANCO, centavos: $(304_000) }, { cuenta_codigo: DEUDA, centavos: $(40_000) }, { cuenta_codigo: PRESTADO, centavos: $(15_000) }] };

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-396-${randomUUID()}@example.com`, true);
  return { sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
}
const operar = (p: Persona, op: Operacion, datos: object) => ejecutarComando(p.actor, op, randomUUID(), datos) as Promise<Record<string, string>>;

/** Negocio con el stock para después y el libro sin abrir. */
async function negocio() {
  const p = await nueva('dueno');
  await operar(p, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(p, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { libro_id, sujeto_id } = await operar(p, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
      actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba' },
  });
  await operar(p, 'guardar_estructura', { sujeto_id, estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } });
  await operar(p, 'guardar_mapa_cobro', { libro_id });
  await conPostgres((bd) => bd`update public.condiciones_fiscales f set desde = '2026-09-10' from public.sujetos s
    where s.id = ${sujeto_id} and f.contribuyente_id = s.contribuyente_id`);
  await operar(p, 'guardar_stock_inicial', { libro_id, modo: 'despues' });
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro_id}`);
  return { ...p, libro: libro_id, sujeto: sujeto_id, cuenta: (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id };
}
type Negocio = Awaited<ReturnType<typeof negocio>>;

/** El comando directo en la base, con los controles del final de la transacción incluidos, como si se confirmara. */
async function pedir(tx: Bd, n: Persona, operacion: string, datos: object, clave: string = randomUUID(), contexto: object = { actor_tipo: 'persona', canal: 'app' }) {
  await comoUsuarioSQL(tx, n.sesion.id, contexto);
  const [{ respuesta }] = await tx<{ respuesta: Respuesta }[]>`
    select respuesta from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
const asentar = (tx: Bd, n: Persona, libro: string, debe: string, haber: string, pesos: number, motivo = 'Movimiento inventado', fecha = CARGA) =>
  pedir(tx, n, 'registrar_asiento', { libro_id: libro, fecha, tipo: 'manual', motivo, renglones: [{ cuenta_id: debe, debe: $(pesos) }, { cuenta_id: haber, haber: $(pesos) }] });
const fijarHoy = (tx: Bd, fecha: string) => tx.unsafe(`create or replace function finperz_privado.hoy_en_argentina() returns date
  language sql stable set search_path = '' as $f$ select date '${fecha}' $f$`);

/** «Mis finanzas» desde el 01/08 con 100.000 en efectivo y 200.000 en el banco; el negocio pasa a ser suyo el 20/09.
 *  Con `tarde`, la activa recién el 20/09 y lo anterior del negocio entra en la inversión inicial. */
async function personal(tx: Bd, n: Negocio, tarde = false) {
  const pasar = async (de: string, a: string) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.membresias set usuario_id = ${a} where sujeto_id = ${n.sujeto} and usuario_id = ${de}`;
    await tx`set local session_replication_role = origin`;
  };
  const nadie = randomUUID();
  if (!tarde) await pasar(n.sesion.id, nadie);
  await fijarHoy(tx, tarde ? '2026-09-20' : '2026-08-01'); // El negocio todavía no es suyo: la inversión no entra.
  const { libro_id: libro } = await pedir(tx, n, 'inicializar_mis_finanzas', {});
  const { id: banco } = await pedir(tx, n, 'crear_cuenta_personal', { libro_id: libro, tipo_cuenta: 'bancos', nombre: 'Banco Ejemplo', moneda: 'ARS' });
  const cuenta = async (rol: string) => (await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro} and rol = ${rol}`)[0].id;
  const efectivo = await cuenta('efectivo_personal');
  await pedir(tx, n, 'registrar_saldos_iniciales_personales', { libro_id: libro,
    saldos: [{ cuenta_id: efectivo, monto_centavos: $(100_000) }, { cuenta_id: banco, monto_centavos: $(200_000) }] });
  if (!tarde) {
    await pasar(nadie, n.sesion.id);
    await fijarHoy(tx, '2026-09-20');
    await pedir(tx, n, 'inicializar_mis_finanzas', {});
  }
  const espejo = async (rol: string) => (await tx<{ id: string }[]>`select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id
    where c.libro_id = ${libro} and c.negocio_id = ${n.sujeto} and p.rol = ${rol}`)[0].id;
  return {
    libro, efectivo, banco, patrimonio: await cuenta('patrimonio_inicial'), ganancias: await cuenta('ganancias_negocios'),
    inversion: await espejo('inversion_negocios'), prestamo: await espejo('prestamos_a_negocios'), deuda: await espejo('deudas_con_negocios'),
  };
}
type Personal = Awaited<ReturnType<typeof personal>>;

const saldo = async (tx: Bd, cuenta: string, al = '2027-12-31') => Number((await tx<{ s: string }[]>`
  select coalesce(sum(case c.naturaleza when 'deudora' then r.debe - r.haber else r.haber - r.debe end), 0)::text as s
  from public.renglones r join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id
  where c.id = ${cuenta} and a.fecha <= ${al}`)[0].s) / 100;
/** Todo lo escrito en los dos libros: sirve para probar «no escribió nada». */
const foto = async (tx: Bd, n: Negocio) => (await tx<{ todo: object }[]>`select jsonb_build_object(
  'libros', (select jsonb_agg(to_jsonb(l) order by l.id) from public.libros l where l.sujeto_id = any(s.ids)),
  'asientos', (select jsonb_agg(to_jsonb(a) order by a.id) from public.asientos a join public.libros l on l.id = a.libro_id where l.sujeto_id = any(s.ids)),
  'renglones', (select count(*) from public.renglones r join public.cuentas c on c.id = r.cuenta_id join public.libros l on l.id = c.libro_id where l.sujeto_id = any(s.ids)),
  'cuentas', (select count(*) from public.cuentas c join public.libros l on l.id = c.libro_id where l.sujeto_id = any(s.ids)),
  'auditoria', (select count(*) from public.auditoria x where x.sujeto_id = any(s.ids))) as todo
  from (select array_agg(sujeto_id) as ids from public.membresias where usuario_id = ${n.sesion.id}) s`)[0].todo;
async function cambiar(tx: Bd, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), firma).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}
/** La comprobación pasa con la protección y falla sin ella (control negativo). */
async function falsoSinProteccion(comprobar: (tx: Bd) => Promise<unknown>, quitar: (tx: Bd) => Promise<unknown>, falla: RegExp) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => { await quitar(tx); await expect(comprobar(tx)).rejects.toThrow(falla); });
}
const cerrarMes = (tx: Bd, n: Persona, libro: string, mes: string) => tx`
  insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
  values (${libro}, ${mes}, 'ok', ${n.sesion.id}, 'persona', 'app', ${n.sesion.id}, 'Titular Ejemplo', now())`;


const PROTEGER = 'finperz_privado.proteger_reversa_saldo_espejo()';
const PERIODO = 'finperz_privado.verificar_periodo_asiento()';
const ES_CARGA = 'finperz_privado.es_carga_previa_espejo(uuid)';
const FECHA = 'finperz_privado.fecha_reversa_carga_previa(uuid,uuid)';
const PREPARAR = 'finperz_privado.preparar_apertura_espejo(uuid)';
const SIN_ASIENTOS = 'and not exists (select 1 from public.asientos n where n.libro_id = l.id)';
const NO = { code: 'FZ409', constraint_name: 'reversa_espejo_personal_no_permitida' };
const CON_CARGA = { code: 'FZ409', constraint_name: 'espejo_con_carga_previa', message: 'Antes de abrir, en «Mis finanzas» se cargó a mano un movimiento en la cuenta de este negocio. Si la plata salió de tu caja o banco (o entró, si es una deuda) antes del inicio del negocio, cargá un asiento que pase ese importe a Patrimonio inicial. Si no, revertí la carga con su misma fecha y volvé a abrir el libro; si la plata se movió desde el inicio, cargala después como aporte o préstamo.' };
const PASA = /instead of rejecting/;

const abrir = (tx: Bd, n: Negocio = base) => pedir(tx, n, 'abrir_libro', { libro_id: n.libro, ...apertura });
const revertir = (tx: Bd, id: string, fecha = CARGA, quien: Persona = base, contexto?: object, clave?: string) =>
  pedir(tx, quien, 'revertir_asiento', { asiento_id: id, fecha, motivo: 'Carga equivocada' }, clave, contexto);
const cargar = async (tx: Bd, m: Personal, fecha = CARGA) => (await asentar(tx, base, m.libro, m.inversion, m.patrimonio, 5_000, 'Carga inventada', fecha)).id;
/** Rechaza con ese error y no escribe nada. */
async function rechaza(tx: Bd, hacer: (sp: Bd) => Promise<unknown>, error: object) {
  const antes = await foto(tx, base);
  await expect(tx.savepoint(hacer)).rejects.toMatchObject(error);
  expect(await foto(tx, base)).toEqual(antes);
}
/** Cambia datos de prueba que ninguna operación deja cambiar. */
async function forzar(tx: Bd, hacer: () => Promise<unknown>) {
  await tx`set local session_replication_role = replica`;
  await hacer();
  await tx`set local session_replication_role = origin`;
}
const dia = async (tx: Bd, id: string) => (await tx<{ fecha: string }[]>`select fecha::text from public.asientos where id = ${id}`)[0].fecha;

let base: Negocio, otro: Negocio, otra: Persona;
beforeAll(async () => {
  await prepararMotor();
  [base, otro, otra] = await Promise.all([negocio(), negocio(), nueva('otra')]);
  await operar(otra, 'responder_vos', { nombre: 'Otra Persona', profesionales: [] });
}, 60_000);
afterAll(liberarMotor);

const CUENTAS = [['inversion', 359_000], ['prestamo', 40_000], ['deuda', 15_000]] as const;
const lados = (m: Personal, cual: (typeof CUENTAS)[number][0], contra: string) => cual === 'deuda' ? [contra, m.deuda] as const : [m[cual], contra] as const;

test('cargar 5.000 a mano frena la apertura con las dos salidas; se revierte y abre con el saldo justo', async () => {
  for (const [cual, esperado] of CUENTAS) {
    const comprobar = async (tx: Bd) => {
      const m = await personal(tx, base);
      const { id } = await asentar(tx, base, m.libro, ...lados(m, cual, m.patrimonio), 5_000);
      await rechaza(tx, abrir, CON_CARGA);
      const clave = randomUUID();
      const reversa = await revertir(tx, id, CARGA, base, undefined, clave);
      expect(await revertir(tx, id, CARGA, base, undefined, clave)).toEqual(reversa);
      expect(await tx`select 1 from public.asientos where revierte_a = ${id}`).toHaveLength(1);
      await abrir(tx);
      expect(await saldo(tx, m[cual])).toBe(esperado);
    };
    await falsoSinProteccion(comprobar, (tx) => cambiar(tx, PROTEGER, 'if v_fecha is null then', 'if true then'), /No se puede revertir/);
    await falsoSinProteccion(comprobar, (tx) => cambiar(tx, PREPARAR, "= 'espejo_descalzado' and", "= 'nunca' and"), /to match object/);
  }
}, 120_000);

test('si la plata salió del banco, el asiento contrario a Patrimonio inicial deja abrir y el banco sigue 5.000 abajo', async () => {
  for (const [cual, esperado] of CUENTAS) {
    await falsoSinProteccion(async (tx) => {
      const m = await personal(tx, base);
      await asentar(tx, base, m.libro, ...lados(m, cual, m.banco), 5_000);
      await rechaza(tx, abrir, CON_CARGA);
      const [debe, haber] = lados(m, cual, m.patrimonio);
      await asentar(tx, base, m.libro, haber, debe, 5_000);
      await abrir(tx);
      expect([await saldo(tx, m[cual]), await saldo(tx, m.banco)]).toEqual([esperado, cual === 'deuda' ? 205_000 : 195_000]);
    }, async (tx) => {
      await cambiar(tx, PREPARAR, "v_bloqueo->>'codigo' = 'espejo_descalzado' and", '');
      await cambiar(tx, PREPARAR, 'e.saldo <> e.esperado and', '');
    }, /Antes de abrir, en/);
  }
}, 120_000);

test('un descalce sin carga a mano conserva su mensaje, y un asiento automático o vinculado no es una carga a mano', async () => {
  for (const [columna, valor, regla] of [['tipo', 'automatico', "and a.tipo = 'manual'"], ['actor_tipo', 'proceso', "and a.actor_tipo = 'persona'"], ['operacion_id', randomUUID(), 'and a.operacion_id is null']] as const) {
    await falsoSinProteccion(async (tx) => {
      const m = await personal(tx, base);
      const id = await cargar(tx, m);
      await forzar(tx, () => tx`update public.asientos set ${tx({ [columna]: valor })} where id = ${id}`);
      await rechaza(tx, abrir, { constraint_name: 'espejo_descalzado' });
      await rechaza(tx, (sp) => revertir(sp, id), NO);
    }, (tx) => cambiar(tx, ES_CARGA, regla, ''), /to match object/);
  }
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await abrir(tx);
    await pedir(tx, base, 'registrar_operacion_vinculada', { tipo: 'aporte', negocio_libro_id: base.libro, cuenta_negocio_id: base.cuenta(CAJA),
      cuenta_personal_id: m.efectivo, fecha: '2026-09-17', monto_centavos: $(1_000) });
    const [{ id }] = await tx<{ id: string }[]>`select asiento_personal_id as id from public.operaciones_vinculadas where negocio_libro_id = ${base.libro}`;
    await forzar(tx, () => tx`update public.asientos set tipo = 'manual', actor_tipo = 'persona', operacion_id = null where id = ${id}`);
    expect(await tx`select finperz_privado.es_carga_previa_espejo(${id}) as es`).toEqual([{ es: false }]);
  }, (tx) => cambiar(tx, ES_CARGA, 'a.id in (ov.asiento_personal_id, ov.asiento_negocio_id)', 'false'), /to deeply equal/);
}, 90_000);

test('con el libro del negocio abierto, o con todos sus asientos revertidos, la reversa se sigue rechazando', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await abrir(tx);
    const id = await cargar(tx, m);
    await rechaza(tx, (sp) => revertir(sp, id), NO);
  }, (tx) => cambiar(tx, FECHA, SIN_ASIENTOS, ''), PASA);
  // «Inversión inicial en…», creada al activar «Mis finanzas» con el negocio ya abierto, se guardaba hasta #409 como manual de una persona.
  await falsoSinProteccion(async (tx) => {
    await cambiar(tx, 'finperz_privado.asegurar_cuentas_espejo_negocio(uuid,uuid)', "'proceso',", "'persona',");
    await fijarHoy(tx, '2026-09-20');
    await abrir(tx);
    const m = await personal(tx, base, true);
    const [a] = await tx<{ id: string; tipo: string; actor_tipo: string }[]>`select id, tipo, actor_tipo from public.asientos where libro_id = ${m.libro} and motivo like 'Inversión inicial en %'`;
    expect(a).toMatchObject({ tipo: 'manual', actor_tipo: 'persona' });
    const fecha = await dia(tx, a.id);
    await rechaza(tx, (sp) => revertir(sp, a.id, fecha), NO);
  }, (tx) => cambiar(tx, FECHA, SIN_ASIENTOS, ''), PASA);
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    const id = await cargar(tx, m);
    await asentar(tx, base, m.libro, m.patrimonio, m.inversion, 5_000);
    await abrir(tx);
    const venta = await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(VENTAS), 1_000, 'Venta inventada', INICIO);
    await revertir(tx, venta.id, INICIO);
    await forzar(tx, () => tx`delete from public.asientos where libro_id = ${base.libro} and tipo = 'apertura'`);
    await rechaza(tx, (sp) => revertir(sp, id), NO);
  }, (tx) => cambiar(tx, FECHA, SIN_ASIENTOS, `and not exists (select 1 from public.asientos n where n.libro_id = l.id and n.revierte_a is null
    and not exists (select 1 from public.asientos rv where rv.revierte_a = n.id))`), PASA);
}, 90_000);

test('una carga que toca dos negocios no se revierte si uno ya abrió', async () => {
  await falsoSinProteccion(async (tx) => {
    await forzar(tx, async () => {
      await tx`update public.membresias set usuario_id = ${base.sesion.id} where sujeto_id = ${otro.sujeto}`;
      await tx`update public.sujetos set titular_id = ${base.sesion.id} where id = ${otro.sujeto}`;
    });
    const m = await personal(tx, base);
    const [{ id: espejo }] = await tx<{ id: string }[]>`select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id
      where c.libro_id = ${m.libro} and c.negocio_id = ${otro.sujeto} and p.rol = 'inversion_negocios'`;
    const { id } = await asentar(tx, base, m.libro, m.inversion, espejo, 5_000);
    await tx.savepoint(async (sp) => { await revertir(sp, id); throw new Error('deshacer'); }).catch((e: Error) => { if (e.message !== 'deshacer') throw e; });
    await asentar(tx, base, m.libro, espejo, m.inversion, 5_000);
    await abrir(tx, { ...otro, sesion: base.sesion, actor: base.actor });
    await rechaza(tx, (sp) => revertir(sp, id), NO);
  }, async (tx) => { // «Alguno» en lugar de «todos».
    await cambiar(tx, FECHA, 'and not exists (\n      select 1 from public.renglones r', 'and exists (\n      select 1 from public.renglones r');
    await cambiar(tx, FECHA, 'and not exists (\n          select 1 from public.libros l', 'and exists (\n          select 1 from public.libros l');
  }, PASA);
}, 60_000);

test('solo revierte la persona titular: ni un invitado con permiso, ni un ajeno, ni un asistente, ni si el negocio es de otra persona', async () => {
  const app = { actor_tipo: 'persona', canal: 'app' };
  for (const [quien, contexto, regla] of [
    [() => otra, app, 'and t.propio'],
    [() => base, { actor_tipo: 'ia', canal: 'app' }, "and auth.jwt()->>'actor_tipo' = 'persona'"],
    [() => base, { actor_tipo: 'persona', canal: 'mcp' }, "and auth.jwt()->>'canal' <> 'mcp'"],
    [() => base, { ...app, credencial_id: randomUUID() }, "and auth.jwt()->>'credencial_id' is null"],
    [() => base, { ...app, agente_id: randomUUID() }, "and auth.jwt()->>'agente_id' is null"],
  ] as const) {
    // El comando ya frena antes a algunos de estos: la función se prueba también sola, y como si la credencial alcanzara al libro personal.
    await falsoSinProteccion(async (tx) => {
      await cambiar(tx, 'public.es_dueno(uuid)', 'and finperz_privado.en_ambito_mcp(p_sujeto)', '');
      const m = await personal(tx, base);
      const id = await cargar(tx, m);
      await tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
        select sujeto_id, ${otra.sesion.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas'] from public.libros where id = ${m.libro}`;
      await expect(tx.savepoint((sp) => revertir(sp, id, CARGA, quien(), contexto))).rejects.toThrow();
      await comoUsuarioSQL(tx, quien().sesion.id, contexto);
      await tx`reset role`;
      expect(await tx`select finperz_privado.fecha_reversa_carga_previa(${m.libro}, ${id}) as fecha`).toEqual([{ fecha: null }]);
    }, (tx) => cambiar(tx, FECHA, regla, ''), /to deeply equal|instead of rejecting/);
  }
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, base);
    const id = await cargar(tx, m);
    await rechaza(tx, (sp) => revertir(sp, id, CARGA, otra), { code: 'P0002' });
  });
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    const id = await cargar(tx, m);
    await forzar(tx, () => tx`update public.sujetos set titular_id = ${otra.sesion.id} where id = ${base.sujeto}`);
    await rechaza(tx, (sp) => revertir(sp, id), NO);
  }, (tx) => cambiar(tx, FECHA, 'finperz_privado.mis_finanzas_del_titular(l.id) t', '(select p_libro as personal_libro_id, true as propio) t'), PASA);
}, 90_000);

test('otro dueño que abre se rechaza antes de crear cuentas y sin enterarse de la carga', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await cargar(tx, m);
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${base.sujeto}, ${otra.sesion.id}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
    await cambiar(tx, 'finperz_privado.asegurar_cuentas_espejo_negocio(uuid,uuid)', '\nbegin\n', "\nbegin\n  raise 'creó cuentas';\n");
    await rechaza(tx, (sp) => abrir(sp, { ...base, ...otra }), { code: 'FZ409', constraint_name: 'solo_otro_titular',
      message: 'Con tu usuario no se pueden cambiar los saldos iniciales de este negocio. Pedíselo a la otra persona titular.' });
  }, (tx) => cambiar(tx, PREPARAR, 'where not propio', 'where false'), /to match object/);
}, 60_000);

test('la reversa va con la fecha de la carga: con otra se rechaza y el mensaje dice cuál', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    const id = await cargar(tx, m);
    await rechaza(tx, (sp) => revertir(sp, id, '2026-08-11'), { code: 'FZ409', constraint_name: 'reversa_carga_previa_fecha',
      message: 'La reversa de esta carga va con fecha 10/08/2026. Cambiá la fecha y volvé a intentar.' });
  }, (tx) => cambiar(tx, PROTEGER, 'if new.fecha is distinct from v_fecha then', 'if false then'), PASA);
}, 60_000);

const cerrado = (mes: string) => ({ code: 'FZ409', constraint_name: 'periodo_cerrado', message: `El período ${mes} está cerrado. Para corregir, registrá una reversa en un mes abierto.` });

test('con el mes cerrado, el rechazo dice la fecha que después acepta: el primer día abierto, también con dos meses cerrados', async () => {
  for (const [meses, fecha, texto] of [[['2026-08-01'], '2026-09-01', '01/09/2026'], [['2026-08-01', '2026-09-01'], '2026-10-01', '01/10/2026']] as const) {
    const comprobar = async (tx: Bd) => {
      const m = await personal(tx, base);
      const id = await cargar(tx, m);
      for (const mes of meses) await cerrarMes(tx, base, m.libro, mes);
      const agosto = await saldo(tx, m.inversion, '2026-08-31');
      for (const [pedida, mes] of [[CARGA, '08/2026'], ...(meses.length > 1 ? [['2026-09-01', '09/2026']] : [])]) {
        await rechaza(tx, (sp) => revertir(sp, id, pedida), { code: 'FZ409', constraint_name: 'periodo_cerrado',
          message: `El período ${mes} está cerrado. La reversa de esta carga va con fecha ${texto}.` });
      }
      await revertir(tx, id, fecha);
      await abrir(tx);
      expect([await saldo(tx, m.inversion, '2026-08-31'), await saldo(tx, m.inversion)]).toEqual([agosto, 359_000]);
    };
    await falsoSinProteccion(comprobar, (tx) => cambiar(tx, PERIODO, 'if v_fecha is null then raise; end if;', 'raise;'), /to match object/);
    if (meses.length > 1) await falsoSinProteccion(comprobar, (tx) => cambiar(tx, PERIODO, "to_char(v_fecha, 'DD/MM/YYYY')", "to_char(date_trunc('month', new.fecha) + interval '1 month', 'DD/MM/YYYY')"), /to match object/);
  }
}, 90_000);

test('en cualquier otro asiento el texto del mes cerrado es el de siempre', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    const comun = await asentar(tx, base, m.libro, m.banco, m.efectivo, 1_000);
    const id = await cargar(tx, m);
    await asentar(tx, base, m.libro, m.patrimonio, m.inversion, 5_000);
    await cerrarMes(tx, base, m.libro, '2026-08-01');
    await rechaza(tx, (sp) => revertir(sp, comun.id), cerrado('08/2026'));
    await rechaza(tx, (sp) => asentar(sp, base, m.libro, m.banco, m.efectivo, 1_000), cerrado('08/2026'));
    await rechaza(tx, (sp) => asentar(sp, base, m.libro, m.inversion, m.patrimonio, 1_000), cerrado('08/2026'));
    // Con el negocio abierto esa carga ya no se puede revertir: no se le ofrece una fecha.
    await abrir(tx);
    await rechaza(tx, (sp) => revertir(sp, id), cerrado('08/2026'));
  }, (tx) => cambiar(tx, PERIODO, 'if v_fecha is null then raise; end if;', ''), /to match object/);
}, 60_000);

const AJUSTE = 'finperz_privado.fecha_ajuste_espejo(public.cuentas,text)';

test('una carga a mano anterior a la apertura, compensada o revertida, no le pone su fecha a la inversión, diga lo que diga su motivo', async () => {
  for (const motivo of ['Ajuste de la inversión cargada de más', 'Inversión inicial en Café Ejemplo', 'revertida']) {
    await falsoSinProteccion(async (tx) => {
      const m = await personal(tx, base);
      const { id } = await asentar(tx, base, m.libro, m.inversion, m.banco, 5_000, 'Inversión inicial en Café Ejemplo');
      if (motivo === 'revertida') await revertir(tx, id);
      else await asentar(tx, base, m.libro, m.patrimonio, m.inversion, 5_000, motivo);
      const { mis_finanzas } = await abrir(tx);
      expect(mis_finanzas.map((x) => x.fecha)).toEqual([INICIO, INICIO, INICIO]);
      expect(await Promise.all([m.inversion, m.prestamo, m.deuda].map((c) => saldo(tx, c, '2026-08-31')))).toEqual([0, 0, 0]);
      expect([await saldo(tx, m.inversion), await saldo(tx, m.prestamo), await saldo(tx, m.deuda)]).toEqual([359_000, 40_000, 15_000]);
    }, (tx) => cambiar(tx, AJUSTE, 'and finperz_privado.es_asiento_sistema_espejo(a, p_cuenta.negocio_id, p.rol)', ''), /2026-08-10/);
  }
}, 90_000);

test('después de abrir, un «Ajuste de…» escrito a mano tampoco fija la fecha', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await asentar(tx, base, m.libro, m.inversion, m.banco, 5_000);
    const { id } = await asentar(tx, base, m.libro, m.patrimonio, m.inversion, 5_000, 'Ajuste de la inversión cargada de más');
    await abrir(tx);
    await forzar(tx, () => tx`update public.asientos set registrado_en = now() + interval '1 minute' where id = ${id}`);
    expect(await tx`select finperz_privado.fecha_ajuste_espejo(c, 'inversion_negocios')::text as fecha from public.cuentas c where id = ${m.inversion}`).toEqual([{ fecha: INICIO }]);
  }, (tx) => cambiar(tx, AJUSTE, 'and finperz_privado.es_asiento_sistema_espejo(a, p_cuenta.negocio_id, p.rol)', ''), /to deeply equal/);
}, 60_000);

test('si el control del mes rechaza por otra regla, ese rechazo sale sin cambios', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    const id = await cargar(tx, m);
    await cambiar(tx, 'finperz_privado.exigir_periodo_abierto(uuid,date)', '\nbegin\n', "\nbegin\n  raise sqlstate 'FZ409' using constraint = 'otra_regla', message = 'Otro rechazo.';\n");
    await rechaza(tx, (sp) => revertir(sp, id), { code: 'FZ409', constraint_name: 'otra_regla', message: 'Otro rechazo.' });
  }, (tx) => cambiar(tx, PERIODO, "if v_regla is distinct from 'periodo_cerrado' then raise; end if;", ''), /to match object/);
}, 60_000);

/** Corre `primero` con su transacción abierta, lanza `segundo`, comprueba que lo espera y recién ahí suelta al primero. */
async function cruzar(primero: (tx: Bd) => Promise<unknown>, segundo: (tx: Bd) => Promise<unknown>) {
  let resultado: Promise<unknown>;
  await conPostgres((bd) => bd.begin(async (conexion) => {
    const tx = conexion as unknown as Bd;
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await primero(tx);
    resultado = conPostgres((b) => b.begin((c) => segundo(c as unknown as Bd))).then(() => 'hecho', (error: unknown) => error);
    await conPostgres((b) => expect.poll(async () => (await b<{ espera: boolean }[]>`
      select exists (select 1 from pg_stat_activity a where ${pid} = any(pg_blocking_pids(a.pid))) as espera`)[0].espera, { timeout: 8000, message: 'el segundo tiene que esperar' }).toBe(true));
  }));
  return resultado!;
}

test('reversa y apertura a la vez, con dos conexiones: una espera a la otra y los saldos quedan iguales', async () => {
  for (const caso of ['reversa primero', 'apertura primero', 'apertura primero, sin mirar después del bloqueo'] as const) {
    const n = await negocio();
    const { libro_id: libro } = await operar(n, 'inicializar_mis_finanzas', {});
    const [{ inversion, patrimonio, hoy }] = await conPostgres((bd) => bd<{ inversion: string; patrimonio: string; hoy: string }[]>`
      select c.id as inversion, (select id from public.cuentas where libro_id = ${libro} and rol = 'patrimonio_inicial') as patrimonio, finperz_privado.hoy_en_argentina()::text as hoy
      from public.cuentas c join public.cuentas p on p.id = c.padre_id where c.libro_id = ${libro} and c.negocio_id = ${n.sujeto} and p.rol = 'inversion_negocios'`);
    const asiento = (debe: string, haber: string) => conPostgres((bd) => bd.begin((tx) => asentar(tx as unknown as Bd, n, libro, debe, haber, 5_000, 'Carga inventada', hoy)));
    const { id } = await asiento(inversion, patrimonio) as Respuesta;
    if (caso === 'reversa primero') {
      expect(await cruzar((tx) => revertir(tx, id, hoy, n), (tx) => abrir(tx, n))).toBe('hecho');
    } else {
      await asiento(patrimonio, inversion); // Compensada: la apertura no frena.
      const resultado = await cruzar((tx) => abrir(tx, n), async (tx) => {
        if (caso !== 'apertura primero') await cambiar(tx, PROTEGER, 'v_fecha := finperz_privado.fecha_reversa_carga_previa(new.libro_id, new.revierte_a);', `v_fecha := '${hoy}';`);
        await revertir(tx, id, hoy, n);
        if (caso !== 'apertura primero') throw new Error('revirtió con el libro abierto');
      });
      expect(resultado).toMatchObject(caso === 'apertura primero' ? NO : { message: 'revirtió con el libro abierto' });
    }
    await conPostgres(async (bd) => expect(await saldo(bd as unknown as Bd, inversion)).toBe(359_000));
  }
}, 120_000);

test('las funciones nuevas no se pueden llamar desde afuera', async () => {
  await conPostgres(async (bd) => expect(await bd`select p.proname, r.rolname from pg_proc p, pg_roles r
    where r.rolname in ('anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp')
      and p.proname in ('es_carga_previa_espejo', 'fecha_reversa_carga_previa', 'preparar_apertura_espejo') and has_function_privilege(r.oid, p.oid, 'execute')`).toEqual([]));
}, 30_000);

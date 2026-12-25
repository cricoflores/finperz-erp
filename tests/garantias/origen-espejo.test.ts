// #409 · El saldo inicial y los ajustes de «Mis finanzas» se reconocen por quién los creó, no por el motivo. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Bd = TransaccionPrueba;
type Operacion = Parameters<typeof ejecutarComando>[1];
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
type Respuesta = { id: string; libro_id: string; mis_finanzas: { asiento_id: string; fecha: string }[] };

const INICIO = '2026-09-16', CARGA = '2026-08-05', ACTIVADA = '2026-09-20';
const CAJA = '1.1.01.01', PROVEEDORES = '2.1.01.01', CAPITAL = '3.1.01';
const $ = (pesos: number) => String(pesos * 100);
/** Caja y proveedores del inicio: el capital es la diferencia. */
const apertura = (caja: number, proveedores: number) => ({ fecha_arranque: INICIO, confirma_condicion_desde_arranque: true,
  saldos: [{ fila: 'caja', centavos: $(caja) }], otras: [{ cuenta_codigo: PROVEEDORES, centavos: $(proveedores) }] });

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-409-${randomUUID()}@example.com`, true);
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

const ORIGEN = 'finperz_privado.es_asiento_sistema_espejo(public.asientos,uuid,text)';
const FECHA = 'finperz_privado.fecha_ajuste_espejo(public.cuentas,text)';
const DESCALCES = 'finperz_privado.descalces_del_titular(uuid)';
const ASEGURAR = 'finperz_privado.asegurar_cuentas_espejo_negocio(uuid,uuid)';
const TITULO = 'Inversión inicial en Café Ejemplo';
/** Control negativo: la fecha vuelve a salir del texto del motivo. */
const porMotivo = (tx: Bd) => cambiar(tx, FECHA, 'finperz_privado.es_asiento_sistema_espejo(a, p_cuenta.negocio_id, p.rol)',
  "a.motivo like any (array['Inversión inicial en %', 'Préstamo inicial a %', 'Deuda inicial con %'])");

const abrir = (tx: Bd, caja: number, proveedores: number) => pedir(tx, base, 'abrir_libro', { libro_id: base.libro, ...apertura(caja, proveedores) });
/** Cambia datos de prueba que ninguna operación deja cambiar. */
async function forzar(tx: Bd, hacer: () => Promise<unknown>) {
  await tx`set local session_replication_role = replica`;
  await hacer();
  await tx`set local session_replication_role = origin`;
}
/** Carga a mano. La prueba entera es una sola transacción y en la app cada carga tiene la suya: por eso lleva otra hora. */
async function aMano(tx: Bd, m: Personal, debe: string, haber: string, motivo = TITULO, fecha = CARGA) {
  const { id } = await asentar(tx, base, m.libro, debe, haber, 5_000, motivo, fecha);
  await forzar(tx, () => tx`update public.asientos set registrado_en = now() + interval '1 minute' where id = ${id}`);
  return id;
}
const fecha = async (tx: Bd, cuenta: string) => (await tx<{ f: string }[]>`select finperz_privado.fecha_ajuste_espejo(c, p.rol)::text as f
  from public.cuentas c join public.cuentas p on p.id = c.padre_id where c.id = ${cuenta}`)[0].f;
const cargarStock = async (tx: Bd) => {
  await pedir(tx, base, 'guardar_stock_inicial', { libro_id: base.libro, modo: 'total', total_centavos: $(35_000) });
  return (await tx<{ f: string }[]>`select a.fecha::text as f from public.asientos a join public.libros l on l.id = a.libro_id
    join public.sujetos s on s.id = l.sujeto_id where l.plan = 'personal' and a.motivo like 'Ajuste de inversión%'
      and exists (select 1 from public.membresias m where m.sujeto_id = s.id and m.usuario_id = ${base.sesion.id})`).map((x) => x.f);
};
/** El negocio abre con 30.000 de capital y después pasa a ser suyo: ahí entra el saldo inicial del sistema, el 20/09. */
async function conSaldoPrevio(tx: Bd) {
  await fijarHoy(tx, ACTIVADA);
  await abrir(tx, 100_000, 70_000);
  return personal(tx, base);
}
const inicial = (tx: Bd, m: Personal) => tx<{ actor_tipo: string; fecha: string }[]>`select a.actor_tipo, a.fecha::text from public.asientos a
  join public.renglones r on r.asiento_id = a.id where r.cuenta_id = ${m.inversion} order by a.numero limit 1`;

/** Queda siempre sin abrir: las pruebas deshacen todo. */
let base: Negocio;
beforeAll(async () => { await prepararMotor(); base = await negocio(); }, 60_000);
afterAll(liberarMotor);

test('1, 2 y 7 · una «Inversión inicial en…» a mano después de abrir no fija la fecha: ni vigente, ni compensada, ni revertida, ni con el mes cerrado', async () => {
  for (const [caso, esperada] of [['vigente', INICIO], ['compensada', INICIO], ['revertida', INICIO], ['mes cerrado', '2026-10-01']]) {
    await falsoSinProteccion(async (tx) => {
      const m = await personal(tx, base);
      await abrir(tx, 100_000, 100_000); // Capital cero: el sistema no registra ninguna inversión.
      const id = await aMano(tx, m, m.inversion, m.patrimonio);
      if (caso === 'mes cerrado') { await cerrarMes(tx, base, m.libro, '2026-08-01'); await cerrarMes(tx, base, m.libro, '2026-09-01'); }
      if (caso !== 'compensada' && caso !== 'revertida') return expect(await fecha(tx, m.inversion)).toBe(esperada);
      const contraria = await aMano(tx, m, m.patrimonio, m.inversion);
      if (caso === 'revertida') await forzar(tx, () => tx`update public.asientos set tipo = 'reversa', revierte_a = ${id} where id = ${contraria}`);
      expect(await fecha(tx, m.inversion)).toBe(esperada);
      expect(await cargarStock(tx)).toEqual([esperada]); // El ajuste de verdad.
    }, async (tx) => {
      await porMotivo(tx);
      // Sin esta otra condición, la revertida también contaría.
      if (caso === 'revertida') await cambiar(tx, FECHA, 'and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)', '');
      if (caso === 'mes cerrado') await cambiar(tx, FECHA, 'finperz_privado.primera_fecha_abierta_personal(p_cuenta.libro_id, coalesce(', '(select coalesce(');
    }, /2026-08-05/);
  }
}, 90_000);

test('3 · un «Préstamo inicial a…» o una «Deuda inicial con…» a mano tampoco', async () => {
  for (const [cual, motivo] of [['prestamo', 'Préstamo inicial a Café Ejemplo'], ['deuda', 'Deuda inicial con Café Ejemplo']] as const) {
    await falsoSinProteccion(async (tx) => {
      const m = await personal(tx, base);
      await abrir(tx, 100_000, 100_000);
      await (cual === 'deuda' ? aMano(tx, m, m.patrimonio, m.deuda, motivo) : aMano(tx, m, m.prestamo, m.patrimonio, motivo));
      expect(await fecha(tx, m[cual])).toBe(INICIO);
    }, porMotivo, /2026-08-05/);
  }
}, 60_000);

test('4 y 6 · un saldo inicial del sistema conserva su fecha, también si quedó a nombre de la persona', async () => {
  const comprobar = (actor: string) => async (tx: Bd) => {
    // Hasta #409 lo creaba esta misma función, a nombre de la persona.
    if (actor === 'persona') await cambiar(tx, ASEGURAR, "'proceso',", "'persona',");
    const m = await conSaldoPrevio(tx);
    expect(await inicial(tx, m)).toEqual([{ actor_tipo: actor, fecha: ACTIVADA }]);
    expect(await tx`select a.registrado_en = ae.creada_en as juntos from public.asientos a join finperz_privado.aperturas_espejo ae
      on ae.personal_libro_id = a.libro_id and ae.rol_espejo = 'inversion_negocios' where a.libro_id = ${m.libro} and a.motivo = ${TITULO}`).toEqual([{ juntos: true }]);
    expect(await Promise.all([m.inversion, m.prestamo, m.deuda].map((c) => fecha(tx, c)))).toEqual([ACTIVADA, ACTIVADA, ACTIVADA]);
    expect(new Set(await cargarStock(tx))).toEqual(new Set([ACTIVADA]));
  };
  await falsoSinProteccion(comprobar('proceso'), (tx) => cambiar(tx, ORIGEN, "p_asiento.actor_tipo = 'proceso' or", 'false and'), /2026-09-16/);
  await falsoSinProteccion(comprobar('persona'), (tx) => cambiar(tx, ORIGEN, 'ae.creada_en = p_asiento.registrado_en', 'false'), /2026-09-16/);
}, 60_000);

test('5 · con uno del sistema y otro a mano más viejo, con el mismo título, vale el del sistema', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await aMano(tx, m, m.inversion, m.patrimonio);
    await aMano(tx, m, m.patrimonio, m.inversion);
    await cerrarMes(tx, base, m.libro, '2026-09-01');
    await abrir(tx, 100_000, 60_000); // Con septiembre cerrado, la del sistema va el 01/10.
    await forzar(tx, () => tx`delete from public.periodos where libro_id = ${m.libro}`);
    expect(await fecha(tx, m.inversion)).toBe('2026-10-01');
  }, porMotivo, /2026-08-05/);
}, 60_000);

test('una carga a mano no pasa por saldo del sistema: ni con su título, ni como primer asiento de una cuenta con corte', async () => {
  await falsoSinProteccion(async (tx) => {
    await fijarHoy(tx, ACTIVADA);
    await abrir(tx, 100_000, 100_000);
    await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(CAPITAL), 5_000, 'Capital inventado', ACTIVADA);
    await asentar(tx, base, base.libro, base.cuenta(CAPITAL), base.cuenta(CAJA), 5_000, 'Capital inventado', ACTIVADA);
    const m = await personal(tx, base, true); // El capital tuvo movimientos y vale cero: hay corte, sin saldo inicial.
    expect(await tx`select 1 from finperz_privado.aperturas_espejo where personal_libro_id = ${m.libro} and rol_espejo = 'inversion_negocios'`).toHaveLength(1);
    const id = await aMano(tx, m, m.inversion, m.patrimonio, TITULO, ACTIVADA);
    expect(await tx`select finperz_privado.es_asiento_sistema_espejo(a, ${base.sujeto}, 'inversion_negocios') as sistema from public.asientos a where id = ${id}`)
      .toEqual([{ sistema: false }]);
  }, (tx) => cambiar(tx, ORIGEN, 'ae.creada_en = p_asiento.registrado_en', 'true'), /to deeply equal/);
}, 60_000);

test('descalces · una «Inversión inicial en…» a mano cuenta como carga a mano, aunque sea el primer asiento de la cuenta', async () => {
  const vinculada = (tx: Bd, pesos: number, m?: Personal) => pedir(tx, base, 'registrar_operacion_vinculada', { tipo: 'aporte', negocio_libro_id: base.libro,
    cuenta_negocio_id: base.cuenta(CAJA), ...(m && { cuenta_personal_id: m.efectivo }), fecha: m ? ACTIVADA : '2026-09-17', monto_centavos: $(pesos) });
  const causas = async (tx: Bd) => (await tx<{ d: { cuentas: { causa: string }[] } }[]>`select finperz_privado.descalces_del_titular(${base.libro}) as d`)[0].d.cuentas.map((c) => c.causa);
  // El de la ficha: apertura −70.000 y 5.000 a mano.
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, base);
    await abrir(tx, 200_000, 270_000);
    await aMano(tx, m, m.inversion, m.patrimonio);
    expect(await causas(tx)).toEqual(['C']);
  });
  // Acá el título cambiaba la causa: lo que falta es justo 70.000, pero 5.000 son de una baja a mano. Con el motivo se ofrecía corregirlo (B).
  await falsoSinProteccion(async (tx) => {
    await fijarHoy(tx, ACTIVADA);
    await abrir(tx, 200_000, 270_000);
    await vinculada(tx, 65_000);
    const esperado = 'finperz_privado.saldo_espejo_esperado(uuid,text)', piso = 'greatest(-finperz_privado.capital_de_apertura(p_negocio_libro_id), 0)';
    const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${esperado}::regprocedure) as def`;
    await cambiar(tx, esperado, piso, '0'); // Activada antes de #372: no entró nada.
    const m = await personal(tx, base, true);
    await tx.unsafe(def);
    await vinculada(tx, 10_000, m);
    await aMano(tx, m, m.patrimonio, m.inversion, TITULO, ACTIVADA);
    expect(await causas(tx)).toEqual(['C']);
  }, async (tx) => {
    await cambiar(tx, DESCALCES, 'finperz_privado.es_asiento_sistema_espejo(a, (e.cuenta).negocio_id, e.rol)',
      "(a.motivo like 'Inversión inicial en %' and row_number() over (order by a.numero) = 1)");
  }, /to deeply equal/);
}, 60_000);

test('la función nueva no se puede llamar desde afuera', async () => {
  await conPostgres(async (bd) => expect(await bd`select p.proname, r.rolname from pg_proc p, pg_roles r
    where r.rolname in ('anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp')
      and p.proname in ('es_asiento_sistema_espejo', 'fecha_ajuste_espejo', 'descalces_del_titular') and has_function_privilege(r.oid, p.oid, 'execute')`).toEqual([]));
}, 30_000);

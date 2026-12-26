// #373 (358-B1) · La persona titular ve por qué «Mis finanzas» no coincide con el negocio y confirma la corrección. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { consultarDescalceEspejo, ejecutarComando, notaDescalce, verificarDetalleDescalce, UsuarioAutenticado, type DescalceEspejo } from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { operacionMcp, operarEnApp } from '../../apps/web/app/operaciones';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Bd = TransaccionPrueba;
type Operacion = Parameters<typeof ejecutarComando>[1];
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
type Respuesta = { id: string; estado: string; mensaje: string; huella: string; libro_id: string; cuentas: DescalceEspejo['cuentas']; mis_finanzas: Record<string, string | null>[] };

const INICIO = '2026-09-16';
const CAJA = '1.1.01.01', BANCO = '1.1.01.03', PRESTADO = '1.1.04', PROVEEDORES = '2.1.01.01', DEUDA = '2.1.06.03', CAPITAL = '3.1.01', VENTAS = '4.1.01';
const $ = (pesos: number) => String(pesos * 100);
const APERTURA = { fecha_arranque: INICIO, confirma_condicion_desde_arranque: true };
/** Capital inicial 384.000. */
const con384 = { ...APERTURA, saldos: [{ fila: 'caja', centavos: $(80_000) }], otras: [{ cuenta_codigo: BANCO, centavos: $(304_000) }] };
/** Capital inicial 359.000, con 40.000 que el negocio le debe al titular y 15.000 que él le debe. */
const conPrestamos = { ...con384, otras: [...con384.otras, { cuenta_codigo: DEUDA, centavos: $(40_000) }, { cuenta_codigo: PRESTADO, centavos: $(15_000) }] };
const capitalNegativo = { ...APERTURA, saldos: [{ fila: 'caja', centavos: $(200_000) }], otras: [{ cuenta_codigo: PROVEEDORES, centavos: $(270_000) }] };

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-373-${randomUUID()}@example.com`, true);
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
async function ver(tx: Bd, n: { libro: string } & Persona, quien: Persona = n, contexto: object = { actor_tipo: 'persona', canal: 'app' }) {
  await comoUsuarioSQL(tx, quien.sesion.id, contexto);
  const [{ vista }] = await tx<{ vista: DescalceEspejo }[]>`select public.consultar_descalce_espejo(${n.libro}::uuid) as vista`;
  await tx`reset role`;
  return vista;
}
const corregir = (tx: Bd, n: Negocio, huella: string, clave?: string) => pedir(tx, n, 'corregir_descalce_espejo', { libro_id: n.libro, huella }, clave);
const asentar = (tx: Bd, n: Persona, libro: string, debe: string, haber: string, pesos: number, motivo = 'Movimiento inventado', fecha = '2026-09-20') =>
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

const ABRIR = 'finperz_privado.abrir_libro(uuid,jsonb,text)';
const VERIFICAR = 'finperz_privado.verificar_espejo_ajustado()';
const ESPERADO = 'finperz_privado.saldo_espejo_esperado(uuid,text)';
const DESCALCES = 'finperz_privado.descalces_del_titular(uuid)';
const EXIGIR = 'finperz_privado.exigir_titular_descalce(uuid)';
const CORREGIR = 'finperz_privado.corregir_descalce_espejo(uuid,text,text)';

/** Hace algo con una función como estaba antes de #372 y la deja como está hoy. */
async function comoAntes(tx: Bd, cambios: [string, string, string][], hacer: () => Promise<unknown>) {
  const actuales: string[] = [];
  for (const [firma, de, a] of cambios) {
    actuales.push((await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`)[0].def);
    await cambiar(tx, firma, de, a);
  }
  await hacer();
  for (const def of actuales) await tx.unsafe(def);
}
/** Abre el libro sin que «Mis finanzas» se entere. */
const abrirSinAjuste = (tx: Bd, n: Negocio, datos: object) => comoAntes(tx, [
  [ABRIR, "v_mis_finanzas := finperz_privado.ajustar_mis_finanzas(p_libro, array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios'], null, p_canal);", ''],
  [VERIFICAR, 'if v_espejo.saldo <> v_espejo.esperado then', 'if false then'],
], () => pedir(tx, n, 'abrir_libro', { libro_id: n.libro, ...datos }));
const vinculada = (tx: Bd, n: Negocio, m: Personal | null, tipo: string, pesos: number, extra = {}) => pedir(tx, n, 'registrar_operacion_vinculada', {
  tipo, negocio_libro_id: n.libro, cuenta_negocio_id: n.cuenta(CAJA), ...(m ? { cuenta_personal_id: m.efectivo } : {}), fecha: '2026-09-17', monto_centavos: $(pesos), ...extra });

/** Caso 1: la apertura de 384.000 no entró y después hubo un aporte de 30.000 y un retiro de ganancias de 20.000. */
async function sinApertura(tx: Bd, datos: object = con384) {
  const m = await personal(tx, base);
  await abrirSinAjuste(tx, base, datos);
  await vinculada(tx, base, m, 'aporte', 30_000);
  await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(VENTAS), 20_000, 'Venta inventada', INICIO);
  await vinculada(tx, base, m, 'retiro', 20_000, { monto_ganancia_centavos: $(20_000), monto_devolucion_centavos: '0' });
  return m;
}
/** Caso 4: apertura −70.000 y aporte 100.000 antes de activar «Mis finanzas». Con `vieja`, la inversión entró por 30.000, como antes de #372. */
async function conAperturaNegativa(tx: Bd, vieja = true, aporte = 100_000) {
  await fijarHoy(tx, '2026-09-20');
  await pedir(tx, base, 'abrir_libro', { libro_id: base.libro, ...capitalNegativo });
  await vinculada(tx, base, null, 'aporte', aporte);
  let m: Personal;
  await comoAntes(tx, vieja ? [[ESPERADO, 'greatest(-finperz_privado.capital_de_apertura(p_negocio_libro_id), 0)', '0']] : [], async () => { m = await personal(tx, base, true); });
  // La activación fue antes, en otra transacción: lo que se cargue después no puede llevar su misma hora.
  await tx`set local session_replication_role = replica`;
  await tx`update finperz_privado.aperturas_espejo set creada_en = creada_en - interval '1 hour' where personal_libro_id = ${m!.libro}`;
  await tx`update public.asientos set registrado_en = registrado_en - interval '1 hour' where libro_id = ${m!.libro}`;
  await tx`set local session_replication_role = origin`;
  return m!;
}
/** Se informa sin poder corregir, y la llamada directa se rechaza con el mismo mensaje sin escribir nada. */
async function soloInforma(tx: Bd, causas: string[], mensaje: string) {
  const antes = await foto(tx, base);
  const vista = await ver(tx, base);
  expect(vista.cuentas.map((c) => c.causa), 'causas').toEqual(causas);
  expect(vista).toMatchObject({ puede_corregir: false, mensaje });
  await expect(tx.savepoint((sp) => corregir(sp, base, vista.huella))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'descalce_sin_explicacion', message: mensaje });
  expect(await foto(tx, base)).toEqual(antes);
}
const sinExplicar = (...cuentas: string[]) => `No se puede corregir desde acá: hay una diferencia sin explicación. ${cuentas.join(' ')} Revisá los movimientos de esas cuentas en los dos libros.`;

/** Queda siempre sin abrir: las pruebas que lo usan deshacen todo. */
let base: Negocio;
beforeAll(async () => { await prepararMotor(); base = await negocio(); }, 60_000);
afterAll(liberarMotor);

test('1 · la apertura nunca entró: muestra 30.000 → 414.000 al 16/09 y al confirmar los dos libros cruzan', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await sinApertura(tx);
    const vista = await ver(tx, base);
    expect(vista.cuentas).toEqual([{ rol: 'inversion_negocios', concepto: 'inversión', cuenta: 'Inversión en Café Ejemplo', antes_centavos: $(30_000), despues_centavos: $(414_000),
      diferencia_centavos: $(384_000), fecha: INICIO, causa: 'A', se_puede_corregir: true,
      detalle: { apertura_centavos: $(384_000), entradas_centavos: $(30_000), devoluciones_centavos: '0', pendientes_centavos: '0',
        manual_negocio_centavos: '0', manual_negocio_cantidad: 0, manual_personal_centavos: '0', manual_personal_cantidad: 0 } }]);
    expect(vista.puede_corregir).toBe(true);
    const delNegocio = async () => (await foto(tx, base) as { asientos: { libro_id: string }[] }).asientos.filter((a) => a.libro_id === base.libro);
    const auditado = async () => (await tx`select 1 from public.auditoria where sujeto_id = ${base.sujeto}`).length;
    const antes = [await delNegocio(), await auditado()];

    const hecho = await corregir(tx, base, vista.huella);
    expect(hecho).toMatchObject({ estado: 'corregido', mis_finanzas: [{ antes_centavos: $(30_000), despues_centavos: $(414_000), fecha: INICIO }] });
    // 90.000 + 200.000 + 414.000 = 704.000 = 684.000 + 20.000.
    expect(await Promise.all([m.efectivo, m.banco, m.inversion, m.patrimonio, m.ganancias].map((c) => saldo(tx, c)))).toEqual([90_000, 200_000, 414_000, 684_000, 20_000]);
    const asiento = hecho.mis_finanzas[0].asiento_id!;
    expect(await tx`select cuenta_id, (debe / 100)::int as debe, (haber / 100)::int as haber from public.renglones where asiento_id = ${asiento} order by orden`)
      .toEqual([{ cuenta_id: m.inversion, debe: 384_000, haber: 0 }, { cuenta_id: m.patrimonio, debe: 0, haber: 384_000 }]);
    // Quién y por qué queda en el libro personal; en el negocio no se escribe nada.
    expect([await delNegocio(), await auditado()]).toEqual(antes);
    expect(await tx`select x.actor_id, x.actor_tipo, x.detalle from public.auditoria x join public.libros l on l.sujeto_id = x.sujeto_id
      where l.id = ${m.libro} and x.accion = 'corregir_descalce_espejo'`).toEqual([{ actor_id: base.sesion.id, actor_tipo: 'persona',
      detalle: { libro_id: m.libro, negocio_libro_id: base.libro, correcciones: [{ rol: 'inversion_negocios', causa: 'A', asiento_id: asiento }] } }]);
    // Confirmar de nuevo, con otra clave, no escribe.
    const despues = await foto(tx, base);
    expect(await corregir(tx, base, vista.huella)).toMatchObject({ estado: 'ya_coincide', cuentas: [], mensaje: '«Mis finanzas» ya coincide con este negocio.' });
    expect(await foto(tx, base)).toEqual(despues);
  }, (tx) => cambiar(tx, DESCALCES, 'e.diferencia = e.abierto and', 'e.diferencia = e.esperado and'), /to deeply equal/);
}, 60_000);

test('los préstamos y las deudas que tampoco entraron se corrigen con la misma regla, un asiento por cuenta', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const m = await sinApertura(tx, conPrestamos);
    const vista = await ver(tx, base);
    expect(vista.cuentas.map((c) => [c.concepto, c.antes_centavos, c.despues_centavos, c.fecha, c.causa])).toEqual([
      ['inversión', $(30_000), $(389_000), INICIO, 'A'], ['préstamo', '0', $(40_000), INICIO, 'A'], ['deuda', '0', $(15_000), INICIO, 'A']]);
    const hecho = await corregir(tx, base, vista.huella);
    expect(new Set(hecho.mis_finanzas.map((x) => x.asiento_id)).size).toBe(3);
    expect(await Promise.all([m.inversion, m.prestamo, m.deuda, m.patrimonio].map((c) => saldo(tx, c)))).toEqual([389_000, 40_000, 15_000, 684_000]);
  });
}, 60_000);

test('2 · con 5.000 cargados a mano en Capital informa y rechaza la llamada directa', async () => {
  const comprobar = async (tx: Bd) => {
    await sinApertura(tx);
    await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(CAPITAL), 5_000);
    await soloInforma(tx, ['C'], sinExplicar('«Inversión en Café Ejemplo»: hoy $ 30.000,00, se esperaba $ 419.000,00 (sin explicación).'));
  };
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, DESCALCES, 'e.diferencia = e.abierto and', ''), /causas/);
  // El comando no confía en lo que mostró la consulta: también comprueba.
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, CORREGIR, "if not (v_descalce->>'puede_corregir')::boolean then", 'if false then'), /instead of rejecting/);
}, 60_000);

test('3 · si la apertura ya entró y alguien bajó a mano justo ese importe, no se confunde con una apertura faltante', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await pedir(tx, base, 'abrir_libro', { libro_id: base.libro, ...con384 });
    await asentar(tx, base, m.libro, m.patrimonio, m.inversion, 384_000);
    await soloInforma(tx, ['C'], sinExplicar('«Inversión en Café Ejemplo»: hoy $ 0,00, se esperaba $ 384.000,00 (sin explicación).'));
  }, (tx) => cambiar(tx, DESCALCES, 'and e.iniciales = 0', ''), /causas/);
  // Con apertura negativa, una carga a mano por ese importe tampoco es una apertura faltante.
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await pedir(tx, base, 'abrir_libro', { libro_id: base.libro, ...capitalNegativo });
    await asentar(tx, base, m.libro, m.inversion, m.patrimonio, 70_000);
    await soloInforma(tx, ['C'], sinExplicar('«Inversión en Café Ejemplo»: hoy $ 70.000,00, se esperaba $ 0,00 (sin explicación).'));
  }, (tx) => cambiar(tx, DESCALCES, 'e.abierto > 0 and', ''), /causas/);
}, 60_000);

test('4 · apertura negativa anterior a #372: muestra 30.000 → 100.000 con la fecha de la inversión inicial, y después se puede cargar el stock', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await conAperturaNegativa(tx);
    const cargarStock = (sp: Bd) => pedir(sp, base, 'guardar_stock_inicial', { libro_id: base.libro, modo: 'total', total_centavos: $(35_000) });
    await expect(tx.savepoint(cargarStock)).rejects.toMatchObject({ constraint_name: 'espejo_pendiente_confirmar' });
    const patrimonio = await saldo(tx, m.patrimonio);
    const vista = await ver(tx, base);
    expect(vista.cuentas).toMatchObject([{ antes_centavos: $(30_000), despues_centavos: $(100_000), fecha: '2026-09-20', causa: 'B', se_puede_corregir: true }]);
    const { mis_finanzas: [{ asiento_id }] } = await corregir(tx, base, vista.huella);
    expect([await saldo(tx, m.inversion), await saldo(tx, m.patrimonio) - patrimonio]).toEqual([100_000, 70_000]);
    expect(await tx`select fecha::text, motivo from public.asientos where id = ${asiento_id}`)
      .toEqual([{ fecha: '2026-09-20', motivo: 'Ajuste de inversión por la apertura con capital negativo de Café Ejemplo' }]);
    await cargarStock(tx);
    expect((await ver(tx, base)).cuentas).toEqual([]);
  }, (tx) => cambiar(tx, DESCALCES, "then 'B'", "then 'C'"), /to match object/);
}, 60_000);

test('4 bis · si la inversión tiene un movimiento a mano no es una apertura negativa vieja, diga lo que diga su motivo', async () => {
  for (const motivo of ['Movimiento inventado', 'Ajuste de inversión inventado', 'Inversión inicial en Café Ejemplo']) {
    await falsoSinProteccion(async (tx) => {
      const m = await conAperturaNegativa(tx, false);
      expect((await ver(tx, base)).cuentas).toEqual([]);
      await asentar(tx, base, m.libro, m.patrimonio, m.inversion, 70_000, motivo);
      await soloInforma(tx, ['C'], sinExplicar('«Inversión en Café Ejemplo»: hoy $ 30.000,00, se esperaba $ 100.000,00 (sin explicación).'));
    }, (tx) => cambiar(tx, DESCALCES, 'and e.a_mano = 0', ''), /causas/);
  }
  // Las operaciones vinculadas no son movimientos a mano.
  await enTransaccionDePrueba(async (tx) => {
    const m = await conAperturaNegativa(tx);
    await vinculada(tx, base, m, 'aporte', 10_000, { fecha: '2026-09-20' });
    expect((await ver(tx, base)).cuentas).toMatchObject([{ antes_centavos: $(40_000), despues_centavos: $(110_000), causa: 'B' }]);
  });
}, 90_000);

test('4 ter · apertura −70.000 con un aporte menor antes de activar «Mis finanzas»: la inversión no entró y se corrige igual', async () => {
  const SIN_RAMA = (tx: Bd) => cambiar(tx, DESCALCES, 'or (e.iniciales = 0 and e.diferencia > 0 and e.diferencia < -e.abierto)', '');
  await falsoSinProteccion(async (tx) => {
    const m = await conAperturaNegativa(tx, true, 40_000);
    const vista = await ver(tx, base);
    expect(vista).toMatchObject({ puede_corregir: true, cuentas: [{ antes_centavos: '0', despues_centavos: $(40_000), diferencia_centavos: $(40_000), causa: 'B' }] });
    expect(await corregir(tx, base, vista.huella)).toMatchObject({ estado: 'corregido', mis_finanzas: [{ antes_centavos: '0', despues_centavos: $(40_000) }] });
    expect([await saldo(tx, m.inversion), (await ver(tx, base)).cuentas]).toEqual([40_000, []]);
  }, SIN_RAMA, /to match object/);
  // Otro aporte, ya con «Mis finanzas» activada, entra solo: sigue faltando lo anterior.
  await falsoSinProteccion(async (tx) => {
    const m = await conAperturaNegativa(tx, true, 40_000);
    await vinculada(tx, base, m, 'aporte', 10_000, { fecha: '2026-09-20' });
    const vista = await ver(tx, base);
    expect(vista.cuentas).toMatchObject([{ antes_centavos: $(10_000), despues_centavos: $(50_000), causa: 'B' }]);
    await corregir(tx, base, vista.huella);
    expect([await saldo(tx, m.inversion), (await ver(tx, base)).cuentas]).toEqual([50_000, []]);
  }, SIN_RAMA, /to match object/);
  // Con un movimiento a mano en la inversión ya no se sabe de dónde sale la diferencia.
  await falsoSinProteccion(async (tx) => {
    const m = await conAperturaNegativa(tx, true, 40_000);
    await asentar(tx, base, m.libro, m.inversion, m.patrimonio, 1_000);
    await soloInforma(tx, ['C'], sinExplicar('«Inversión en Café Ejemplo»: hoy $ 1.000,00, se esperaba $ 40.000,00 (sin explicación).'));
  }, (tx) => cambiar(tx, DESCALCES, 'and e.a_mano = 0', ''), /causas/);
}, 90_000);

test('4 quater · lo cargado a mano en el Capital del negocio no es una apertura negativa vieja; ya revertido, no cuenta', async () => {
  const aMano = (tx: Bd, pesos: number) => asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(CAPITAL), pesos);
  const bienAbierto = async (tx: Bd) => {
    await personal(tx, base);
    await pedir(tx, base, 'abrir_libro', { libro_id: base.libro, ...capitalNegativo });
    expect((await ver(tx, base)).cuentas).toEqual([]);
  };
  const sinEntrar = (tx: Bd) => conAperturaNegativa(tx, true, 40_000);
  const compensado = async (tx: Bd) => {
    await conAperturaNegativa(tx);
    await asentar(tx, base, base.libro, base.cuenta(CAPITAL), base.cuenta(CAJA), 5_000);
  };
  for (const [preparar, pesos, hoy, esperado] of [
    [bienAbierto, 5_000, '0', '5.000'], [bienAbierto, 70_000, '0', '70.000'], [sinEntrar, 5_000, '0', '45.000'],
    // Dos cargas a mano que se compensan sin reversa siguen vigentes.
    [compensado, 5_000, '30.000', '100.000'],
  ] as const) {
    await falsoSinProteccion(async (tx) => {
      await preparar(tx);
      await aMano(tx, pesos);
      await soloInforma(tx, ['C'], sinExplicar(`«Inversión en Café Ejemplo»: hoy $ ${hoy},00, se esperaba $ ${esperado},00 (sin explicación).`));
    }, (tx) => cambiar(tx, DESCALCES, 'and e.capital_limpio', ''), /causas/);
  }
  await enTransaccionDePrueba(async (tx) => {
    await conAperturaNegativa(tx);
    const { id } = await aMano(tx, 5_000);
    expect((await ver(tx, base)).cuentas).toMatchObject([{ causa: 'C' }]);
    await pedir(tx, base, 'revertir_asiento', { asiento_id: id, fecha: '2026-09-20', motivo: 'Carga equivocada' });
    expect((await ver(tx, base)).cuentas).toMatchObject([{ antes_centavos: $(30_000), despues_centavos: $(100_000), causa: 'B' }]);
  });
}, 90_000);

test('5 · todo o nada: con la inversión explicada y el préstamo no, no se corrige ninguno y se listan los dos', async () => {
  await falsoSinProteccion(async (tx) => {
    await sinApertura(tx, conPrestamos);
    // 1.000 más de deuda con el titular, cargados a mano en el negocio.
    await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(DEUDA), 1_000);
    await soloInforma(tx, ['A', 'C', 'A'], sinExplicar('«Inversión en Café Ejemplo»: hoy $ 30.000,00, se esperaba $ 389.000,00.',
      '«Préstamo a Café Ejemplo»: hoy $ 0,00, se esperaba $ 41.000,00 (sin explicación).', '«Deuda con Café Ejemplo»: hoy $ 0,00, se esperaba $ 15.000,00.'));
  }, (tx) => cambiar(tx, DESCALCES, "coalesce(bool_and(causa <> 'C'), false)", "bool_or(causa <> 'C')"), /to match object/);
}, 60_000);

test('6 y 7 · si entra un aporte o se cierra el mes personal entre mirar y confirmar, no escribe y devuelve lo nuevo', async () => {
  const casos: [(tx: Bd, m: Personal) => Promise<unknown>, object, string, string][] = [
    [(tx, m) => vinculada(tx, base, m, 'aporte', 10_000), { antes_centavos: $(40_000), despues_centavos: $(424_000), fecha: INICIO }, CORREGIR, "v_descalce->>'huella' is distinct from p_huella"],
    [(tx, m) => cerrarMes(tx, base, m.libro, '2026-09-01'), { antes_centavos: $(30_000), despues_centavos: $(414_000), fecha: '2026-10-01' }, DESCALCES, 'saldo, esperado, fecha, causa'],
  ];
  for (const [cambio, nuevo, firma, proteccion] of casos) {
    await falsoSinProteccion(async (tx) => {
      const m = await sinApertura(tx);
      const { huella } = await ver(tx, base);
      await cambio(tx, m);
      const antes = await foto(tx, base);
      const clave = randomUUID();
      const respuesta = await corregir(tx, base, huella, clave);
      expect(respuesta).toMatchObject({ estado: 'cambio', cuentas: [nuevo] });
      expect(await foto(tx, base)).toEqual(antes);
      // Con lo nuevo a la vista se confirma con otra clave: la anterior ya tiene su respuesta.
      await expect(tx.savepoint((sp) => corregir(sp, base, respuesta.huella, clave))).rejects.toThrow();
      expect(await corregir(tx, base, respuesta.huella)).toMatchObject({ estado: 'corregido', mis_finanzas: [nuevo] });
    }, (tx) => cambiar(tx, firma, proteccion, firma === CORREGIR ? 'false' : 'saldo, esperado, causa'), /to match object/);
  }
}, 90_000);

test('6 bis · si entre mirar y confirmar se reemplaza la apertura por otra con los mismos importes, la huella vieja no sirve', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await sinApertura(tx);
    // Con septiembre cerrado en «Mis finanzas» la corrección va al 01/10 antes y después: solo cambia cuál es la apertura.
    await cerrarMes(tx, base, m.libro, '2026-09-01');
    const vista = await ver(tx, base);
    await comoAntes(tx, [
      ['finperz_privado.revisar_espejo(uuid,text[])', 'bool_or(e.saldo <> e.esperado)', 'false'],
      ['finperz_privado.ajustar_mis_finanzas(uuid,text[],text,text)', 'v_dif := v_espejo.esperado - v_espejo.saldo;', 'v_dif := 0;'],
      [VERIFICAR, 'if v_espejo.saldo <> v_espejo.esperado then', 'if false then'],
    ], () => pedir(tx, base, 'adelantar_fecha_arranque', { libro_id: base.libro, ...con384, fecha_arranque: '2026-09-15', stock: { modo: 'despues' } }));
    const ahora = await ver(tx, base);
    expect(ahora.cuentas).toEqual(vista.cuentas);
    const antes = await foto(tx, base);
    expect(await corregir(tx, base, vista.huella)).toMatchObject({ estado: 'cambio', huella: ahora.huella });
    expect(await foto(tx, base)).toEqual(antes);
  }, (tx) => cambiar(tx, DESCALCES, '(select jsonb_agg(id order by id) from apertura),', ''), /to match object/);
}, 60_000);

test('9 y 10 · la misma clave repetida deja un asiento y la misma respuesta; consultar no escribe nada', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await sinApertura(tx);
    const antes = await foto(tx, base);
    const { huella } = await ver(tx, base);
    expect(await foto(tx, base)).toEqual(antes);
    const clave = randomUUID();
    const primera = await corregir(tx, base, huella, clave);
    const despues = await foto(tx, base);
    expect(await corregir(tx, base, huella, clave)).toEqual(primera);
    expect(await foto(tx, base)).toEqual(despues);
  });
}, 60_000);

test('11 · otro dueño, contador, asistente, credencial y persona sin correo verificado: no ven ni confirman', async () => {
  const otra = await nueva('otra');
  await operar(otra, 'responder_vos', { nombre: 'Otra Persona', profesionales: [] });
  const sumar = (tx: Bd, rol: 'dueño' | 'profesional') => tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
    values (${base.sujeto}, ${otra.sesion.id}, ${rol}, ${rol === 'dueño' ? null : 'contador'}, ${rol === 'dueño' ? ['ver', 'confirmar_propuestas', 'aprobar_cierre'] : ['ver', 'confirmar_propuestas']})`;
  const app = { actor_tipo: 'persona', canal: 'app' };
  const noPuede = async (tx: Bd, quien: Persona, contexto: object, rechazo: object) => {
    const antes = await foto(tx, base);
    const { huella } = await ver(tx, base);
    await expect(tx.savepoint((sp) => ver(sp, base, quien, contexto)), 'consulta').rejects.toMatchObject(rechazo);
    await expect(tx.savepoint((sp) => pedir(sp, quien, 'corregir_descalce_espejo', { libro_id: base.libro, huella }, randomUUID(), contexto)), 'comando').rejects.toMatchObject(rechazo);
    expect(await foto(tx, base)).toEqual(antes);
  };
  const NO = { code: '42501' };
  const quitar = (regla: string) => (tx: Bd) => cambiar(tx, EXIGIR, `if ${regla} then`, 'if false then');
  // Sin su control, cada uno pasa o recibe otro rechazo.
  const PASA = /instead of rejecting/, OTRO = /consulta: expected PostgresError: no_/, SIN_TITULAR = /consulta: expected PostgresError: Esto lo /;
  for (const [quien, contexto, regla, falla] of [
    [base, { actor_tipo: 'ia', canal: 'app' }, "v_actor.actor_tipo is distinct from 'persona'", PASA],
    [base, { actor_tipo: 'persona', canal: 'mcp' }, "v_actor.canal is not distinct from 'mcp'", OTRO],
    [base, { ...app, credencial_id: randomUUID() }, "auth.jwt()->>'credencial_id' is not null", OTRO],
    [otra, app, 'not public.es_dueno(v_sujeto)', SIN_TITULAR],
  ] as const) {
    await falsoSinProteccion(async (tx) => { await sinApertura(tx); await sumar(tx, 'profesional'); await noPuede(tx, quien, contexto, NO); }, quitar(regla), falla);
  }
  await falsoSinProteccion(async (tx) => {
    await sinApertura(tx);
    await tx`update auth.users set email_confirmed_at = null where id = ${base.sesion.id}`;
    await comoUsuarioSQL(tx, base.sesion.id, app);
    await expect(tx.savepoint((sp) => sp`select public.consultar_descalce_espejo(${base.libro}::uuid)`), 'consulta').rejects.toMatchObject(NO);
    await expect(tx.savepoint((sp) => sp`select public.ejecutar_comando(${randomUUID()}::uuid, 'corregir_descalce_espejo', '{}')`), 'comando').rejects.toMatchObject(NO);
  }, quitar('public.correo_verificado() is null'), PASA);

  // Otro dueño recibe lo mismo con descalce, sin descalce y sin «Mis finanzas» activada: no puede deducir nada.
  const TITULAR = { code: 'FZ409', constraint_name: 'descalce_solo_titular', message: 'Esto lo ve y lo confirma solamente la persona titular del negocio, con «Mis finanzas» activada.' };
  await falsoSinProteccion(async (tx) => { await sinApertura(tx); await sumar(tx, 'dueño'); await noPuede(tx, otra, app, TITULAR); },
    (tx) => cambiar(tx, EXIGIR, 'where propio', ''), /instead of rejecting/);
  await enTransaccionDePrueba(async (tx) => {
    await sumar(tx, 'dueño');
    const intentar = () => expect(tx.savepoint((sp) => ver(sp, base, otra))).rejects.toMatchObject(TITULAR);
    await intentar();
    await personal(tx, base);
    await pedir(tx, base, 'abrir_libro', { libro_id: base.libro, ...con384 });
    await noPuede(tx, otra, app, TITULAR);
  });
}, 120_000);

test('8 · dos confirmaciones simultáneas con claves distintas dejan un solo asiento', async () => {
  for (const protegido of [true, false]) {
    const n = await negocio();
    const { libro_id: libro } = await operar(n, 'inicializar_mis_finanzas', {});
    await operar(n, 'abrir_libro', { libro_id: n.libro, ...con384 });
    // La apertura no entró: se saca el asiento que hoy la registra.
    await conPostgres((bd) => bd.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`delete from public.renglones where asiento_id in (select id from public.asientos where libro_id = ${libro})`;
      await tx`delete from public.asientos where libro_id = ${libro}`;
    }));
    const { huella, cuentas } = await consultarDescalceEspejo(n.actor, n.libro);
    expect(cuentas).toMatchObject([{ antes_centavos: '0', despues_centavos: $(384_000), causa: 'A' }]);
    let segundo: Promise<{ datos: Respuesta } | { error: unknown }>;
    await conPostgres((bd) => bd.begin(async (conexion) => {
      const tx = conexion as unknown as Bd;
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      expect(await corregir(tx, n, huella)).toMatchObject({ estado: 'corregido' });
      segundo = conPostgres((otra) => otra.begin(async (c) => {
        const sp = c as unknown as Bd;
        if (!protegido) {
          await cambiar(sp, CORREGIR, 'perform 1 from public.libros where id = p_libro for update;', '');
          await cambiar(sp, CORREGIR, 'perform finperz_privado.bloquear_mis_finanzas(p_libro);', '');
        }
        const datos = await corregir(sp, n, huella);
        // La función sin bloqueos no puede quedar en la base aunque el pedido salga bien.
        if (!protegido) throw new Error('confirmó dos veces');
        return datos;
      })).then((datos) => ({ datos: datos as Respuesta }), (error: unknown) => ({ error }));
      await conPostgres((otra) => expect.poll(async () => (await otra<{ espera: boolean }[]>`
        select exists (select 1 from pg_stat_activity a where ${pid} = any(pg_blocking_pids(a.pid))) as espera`)[0].espera, { timeout: 8000, message: 'el segundo tiene que esperar' }).toBe(true));
    }));
    if (protegido) expect(await segundo!).toMatchObject({ datos: { estado: 'ya_coincide' } });
    // Sin los bloqueos calcula con lo viejo y corrige de nuevo: lo frena recién la comparación final.
    else expect(await segundo!).toMatchObject({ error: { constraint_name: 'espejo_no_ajustado' } });
    // Por la entrada de la app y por la del asistente se llega al mismo comando.
    const datos = { libro_id: n.libro, huella };
    expect(await operarEnApp(n.actor, 'consultar_descalce_espejo', { libro_id: n.libro }, undefined)).toMatchObject({ cuentas: [] });
    expect(await operarEnApp(n.actor, 'corregir_descalce_espejo', datos, randomUUID())).toMatchObject({ estado: 'ya_coincide' });
    const asistente = { id: n.sesion.id, contexto: { actor_tipo: 'ia' as const, canal: 'mcp' as const, credencial_id: randomUUID() }, confirmarSegundoFactor: async () => {} };
    await expect(operacionMcp('consultar_descalce_espejo').ejecutar(asistente, { libro_id: n.libro }, undefined)).rejects.toMatchObject({ codigo: 'prohibido' });
    await expect(operacionMcp('corregir_descalce_espejo').ejecutar(asistente, datos, randomUUID())).rejects.toMatchObject({ codigo: 'prohibido' });
    expect(await conPostgres((bd) => bd`select 1 from public.asientos where libro_id = ${libro}`)).toHaveLength(1);
    expect((await consultarDescalceEspejo(n.actor, n.libro)).cuentas).toEqual([]);
  }
}, 120_000);

test('si un saldo no queda igual al esperado se deshace todo', async () => {
  await falsoSinProteccion(async (tx) => {
    await sinApertura(tx);
    const { huella } = await ver(tx, base);
    const antes = await foto(tx, base);
    await expect(tx.savepoint(async (sp) => {
      await cambiar(sp, 'finperz_privado.ajustar_mis_finanzas(uuid,text[],text,text)', 'v_dif := v_espejo.esperado - v_espejo.saldo;', 'v_dif := v_espejo.esperado - v_espejo.saldo + 1;');
      await corregir(sp, base, huella);
    })).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'espejo_no_ajustado' });
    expect(await foto(tx, base)).toEqual(antes);
  }, (tx) => cambiar(tx, CORREGIR, "if finperz_privado.descalces_del_titular(p_libro)->'cuentas' <> '[]' then", 'if false then'), /instead of rejecting/);
}, 60_000);

test('14 · aplicar la migración sobre libros con los casos 1 y 4 no los cambia', async () => {
  const migracion = readFileSync('supabase/migrations/20270110120000_corregir_descalce.sql', 'utf8');
  for (const preparar of [sinApertura, conAperturaNegativa]) {
    await enTransaccionDePrueba(async (tx) => {
      await preparar(tx);
      const { huella } = await ver(tx, base);
      await cambiar(tx, 'public.ejecutar_comando(uuid,text,jsonb)', `    when 'corregir_descalce_espejo' then
      respuesta := finperz_privado.corregir_descalce_espejo((p_datos->>'libro_id')::uuid, p_datos->>'huella', v_canal);
`, '');
      await tx.unsafe(`drop function public.consultar_descalce_espejo(uuid), ${CORREGIR}, ${DESCALCES}, ${EXIGIR}`);
      const antes = await foto(tx, base);
      await tx.unsafe(migracion);
      expect(await foto(tx, base)).toEqual(antes);
      expect((await ver(tx, base)).huella).toBe(huella);
    });
  }
}, 60_000);

test('por el motor: errores en palabras y funciones internas fuera del alcance de usuarios y servicios', async () => {
  const ajena = await nueva('ajena');
  await expect(consultarDescalceEspejo(ajena.actor, base.libro)).rejects.toMatchObject({ codigo: 'no_encontrado', message: 'No se encontró el libro.' });
  await expect(consultarDescalceEspejo(base.actor, base.libro)).rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(operar(base, 'corregir_descalce_espejo', { libro_id: base.libro, huella: 'corta' })).rejects.toMatchObject({ codigo: 'entrada' });
  await conPostgres(async (bd) => expect(await bd`select p.proname, r.rolname from pg_proc p, pg_roles r
    where r.rolname in ('anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp')
      and p.proname in ('exigir_titular_descalce', 'descalces_del_titular', 'corregir_descalce_espejo', 'consultar_descalce_espejo')
      and has_function_privilege(r.oid, p.oid, 'execute')`).toEqual([{ proname: 'consultar_descalce_espejo', rolname: 'authenticated' }]));
}, 30_000);

test('detalle · maqueta: 384.000 + 40.000 − 10.000 + 5.000 = 419.000 y motivo real', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const m = await sinApertura(tx);
    await vinculada(tx, base, m, 'aporte', 10_000);
    await vinculada(tx, base, m, 'retiro', 10_000, { monto_ganancia_centavos: '0', monto_devolucion_centavos: $(10_000) });
    await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(CAPITAL), 5_000);
    const vista = await ver(tx, base);
    expect(vista.cuentas).toMatchObject([{ antes_centavos: $(30_000), despues_centavos: $(419_000), diferencia_centavos: $(389_000), causa: 'C',
      detalle: { apertura_centavos: $(384_000), entradas_centavos: $(40_000), devoluciones_centavos: $(10_000), pendientes_centavos: '0',
        manual_negocio_centavos: $(5_000), manual_negocio_cantidad: 1, manual_personal_centavos: '0', manual_personal_cantidad: 0 } }]);
    expect(verificarDetalleDescalce(vista.cuentas[0]!)).toEqual({
      texto: 'apertura $ 384.000,00 + aportes $ 40.000,00 − devoluciones $ 10.000,00 + cargado a mano en Capital $ 5.000,00 = $ 419.000,00',
      motivo: 'No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital. Revisá esos movimientos.',
    });
  });
}, 60_000);

test('detalle · apertura negativa: 0 + 40.000 − 0 + 5.000 = 45.000', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await conAperturaNegativa(tx, true, 40_000);
    await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(CAPITAL), 5_000);
    const vista = await ver(tx, base);
    expect(vista.cuentas).toMatchObject([{ antes_centavos: '0', despues_centavos: $(45_000), causa: 'C',
      detalle: { apertura_centavos: '0', entradas_centavos: $(40_000), devoluciones_centavos: '0', pendientes_centavos: '0',
        manual_negocio_centavos: $(5_000), manual_negocio_cantidad: 1, manual_personal_centavos: '0', manual_personal_cantidad: 0 } }]);
    expect(verificarDetalleDescalce(vista.cuentas[0]!)?.texto).toBe(
      'apertura $ 0,00 + aportes $ 40.000,00 − devoluciones $ 0,00 + cargado a mano en Capital $ 5.000,00 = $ 45.000,00');
  });
}, 60_000);

test('detalle · par compensado a mano en Capital suma cero y el motivo lo nombra', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await sinApertura(tx);
    await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(CAPITAL), 5_000);
    await asentar(tx, base, base.libro, base.cuenta(CAPITAL), base.cuenta(CAJA), 5_000);
    const vista = await ver(tx, base);
    expect(vista.cuentas[0]!.detalle).toMatchObject({ manual_negocio_centavos: '0', manual_negocio_cantidad: 2 });
    const det = verificarDetalleDescalce(vista.cuentas[0]!);
    expect(det?.motivo).toBe('No se corrige sola porque hay cargas a mano en Capital que se compensan. Revisá esos movimientos.');
    expect(det?.texto).toContain('cargado a mano en Capital $ 0,00');
  });
}, 60_000);

test('detalle · carga a mano en Mis finanzas no se atribuye a Capital', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const m = await sinApertura(tx);
    await asentar(tx, base, m.libro, m.inversion, m.patrimonio, 5_000);
    const vista = await ver(tx, base);
    expect(vista.cuentas[0]!.detalle).toMatchObject({ manual_negocio_centavos: '0', manual_negocio_cantidad: 0,
      manual_personal_centavos: $(5_000), manual_personal_cantidad: 1 });
    const det = verificarDetalleDescalce(vista.cuentas[0]!);
    expect(det?.motivo).toBe('No se corrige sola porque hay $ 5.000,00 cargados a mano en «Mis finanzas». Revisá esos movimientos.');
    expect(det?.motivo).not.toContain('Capital');
  });
}, 60_000);

test('detalle · pendiente no anotado se muestra solo si no es cero', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await sinApertura(tx);
    await vinculada(tx, base, null, 'aporte', 10_000);
    const vista = await ver(tx, base);
    expect(vista.cuentas[0]!.detalle).toMatchObject({ apertura_centavos: $(384_000), entradas_centavos: $(40_000),
      devoluciones_centavos: '0', pendientes_centavos: $(10_000), manual_negocio_cantidad: 0 });
    expect(verificarDetalleDescalce(vista.cuentas[0]!)?.texto).toBe(
      'apertura $ 384.000,00 + aportes $ 40.000,00 − devoluciones $ 0,00 − aportes todavía no anotados en «Mis finanzas» $ 10.000,00 = $ 414.000,00');
  });
}, 60_000);

test('detalle · control negativo: si no cierra contra el esperado, la función no entrega detalle', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await sinApertura(tx);
    const vista = await ver(tx, base);
    expect(verificarDetalleDescalce(vista.cuentas[0]!)).not.toBeNull();
    expect(verificarDetalleDescalce({ ...vista.cuentas[0]!, despues_centavos: $(414_001) })).toBeNull();
  });
}, 60_000);

test('detalle · caso mixto A + C: el motivo sale solo de la C y nombra su cuenta', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await sinApertura(tx, conPrestamos);
    await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(DEUDA), 1_000);
    const vista = await ver(tx, base);
    expect(vista.cuentas.map((c) => c.causa)).toEqual(['A', 'C', 'A']);
    expect(vista.puede_corregir).toBe(false);
    expect(vista.cuentas.map((c) => verificarDetalleDescalce(c) !== null)).toEqual([true, true, true]);
    const nota = notaDescalce(vista.cuentas, vista.mensaje);
    expect(nota).toBe('«Préstamo a Café Ejemplo»: No se corrige sola porque hay $ 1.000,00 cargados a mano en Deudas con socios. Revisá esos movimientos.');
    expect(nota).not.toContain('Inversión en Café Ejemplo');
    expect(nota).not.toContain('Deuda con Café Ejemplo');
    expect(nota).not.toContain('no tiene una explicación conocida');
  });
}, 60_000);

test('detalle · dos cuentas C: cada motivo nombra la suya', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await sinApertura(tx, conPrestamos);
    await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(CAPITAL), 5_000);
    await asentar(tx, base, base.libro, base.cuenta(CAJA), base.cuenta(DEUDA), 1_000);
    const vista = await ver(tx, base);
    expect(vista.cuentas.map((c) => c.causa)).toEqual(['C', 'C', 'A']);
    const nota = notaDescalce(vista.cuentas, vista.mensaje);
    expect(nota).toBe('«Inversión en Café Ejemplo»: No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital. Revisá esos movimientos. '
      + '«Préstamo a Café Ejemplo»: No se corrige sola porque hay $ 1.000,00 cargados a mano en Deudas con socios. Revisá esos movimientos.');
    expect(nota).not.toContain('Deuda con Café Ejemplo');
  });
}, 60_000);

test('detalle · aporte_a_saldo suma todos los renglones de la cuenta en el asiento', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const m = await sinApertura(tx);
    await pedir(tx, base, 'registrar_asiento', { libro_id: m.libro, fecha: '2026-09-20', tipo: 'manual', motivo: 'Carga partida inventada',
      renglones: [{ cuenta_id: m.inversion, debe: $(3_000) }, { cuenta_id: m.inversion, debe: $(2_000) }, { cuenta_id: m.patrimonio, haber: $(5_000) }] });
    const vista = await ver(tx, base);
    expect(vista.cuentas[0]!.detalle).toMatchObject({ manual_negocio_centavos: '0', manual_negocio_cantidad: 0,
      manual_personal_centavos: $(5_000), manual_personal_cantidad: 1 });
    expect(verificarDetalleDescalce(vista.cuentas[0]!)?.motivo)
      .toBe('No se corrige sola porque hay $ 5.000,00 cargados a mano en «Mis finanzas». Revisá esos movimientos.');
  });
}, 60_000);

test('detalle · manual_negocio_cantidad cuenta asientos distintos, no renglones', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await sinApertura(tx);
    await pedir(tx, base, 'registrar_asiento', { libro_id: base.libro, fecha: '2026-09-20', tipo: 'manual', motivo: 'Carga partida inventada',
      renglones: [{ cuenta_id: base.cuenta(CAJA), debe: $(5_000) }, { cuenta_id: base.cuenta(CAPITAL), haber: $(3_000) }, { cuenta_id: base.cuenta(CAPITAL), haber: $(2_000) }] });
    const vista = await ver(tx, base);
    expect(vista.cuentas[0]!.detalle).toMatchObject({ manual_negocio_centavos: $(5_000), manual_negocio_cantidad: 1 });
    expect(verificarDetalleDescalce(vista.cuentas[0]!)?.motivo)
      .toBe('No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital. Revisá esos movimientos.');
  });
}, 60_000);

// #385: corregir una propina de Fudo. Datos inventados (Café Ejemplo, noviembre y diciembre de 2026).
/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as dormir } from 'node:timers/promises';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';
import { comoAprobadorSQL } from './mcp-agentes';

type Tx = TransaccionPrueba;
type Venta = { fecha?: string; dia?: number; medio?: string; importe?: string; propina?: string; id?: string; anula?: boolean; revision?: boolean; caja?: string; hora?: string; cliente?: string; linea?: number };
let titular: Sesion;
const FECHA = (dia: number, mes = '11') => `2026-${mes}-${String(dia).padStart(2, '0')}`;
function cuitEjemplo() {
  const pesos = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  for (;;) {
    const base = `20${String(30000000 + Math.floor(Math.random() * 10000000)).padStart(8, '0')}`;
    const digito = (11 - (pesos.reduce((s, p, i) => s + p * Number(base[i]), 0) % 11)) % 11;
    if (digito <= 9) return base + digito;
  }
}
const persona = (tx: Tx, id = titular.id) => comoUsuarioSQL(tx, id, { actor_tipo: 'persona', canal: 'api' });
const ACTOR = { actor_tipo: 'persona', canal: 'api' };

async function comando(tx: Tx, operacion: string, datos: object, clave: string = randomUUID(), quien = titular.id, ctx: object = ACTOR) {
  await comoUsuarioSQL(tx, quien, ctx);
  const [fila] = await tx<{ respuesta: Record<string, any>; repetido: boolean }[]>`
    select respuesta, repetido from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return fila;
}
async function mutar(tx: Tx, firma: string, original: string, cambio: string) {
  const [{ d }] = await tx<{ d: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as d`;
  expect(d.split(original), firma).toHaveLength(2);
  await tx.unsafe(d.replace(original, () => cambio));
}
async function conControl(probar: (tx: Tx) => Promise<void>, firma: string, original: string, cambio: string) {
  await enTransaccionDePrueba(probar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, firma, original, cambio);
    await expect(probar(tx)).rejects.toMatchObject({ name: 'AssertionError' });
  });
}
const rolDe = async (tx: Tx, libro: string, rol: string) =>
  (await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro} and rol = ${rol} limit 1`)[0]?.id;
async function medio(tx: Tx, libro: string, nombre: string, cuenta_id: string | null, canal = 'salon', cc = false, quien = titular.id) {
  return (await comando(tx, 'configurar_medio_pago', {
    libro_id: libro, nombre, canal, ...(cc ? { tipo_destino: 'cuenta_corriente_clientes' } : { tipo_destino: 'cuenta', cuenta_id }),
  }, randomUUID(), quien)).respuesta;
}
async function preparar(tx: Tx, quien = titular.id) {
  const resp = (await comando(tx, 'crear_sujeto', {
    nombre: `Negocio Ejemplo ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: cuitEjemplo(), condicion: 'monotributo', categoria: 'A', desde: '2026-11-01',
  }, randomUUID(), quien)).respuesta;
  const sujeto = String(resp.id);
  const libro = (await tx<{ id: string }[]>`select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio' limit 1`)[0].id;
  await comando(tx, 'cargar_plan_gastronomia', { libro_id: libro }, randomUUID(), quien);
  await comando(tx, 'fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-11-01' }, randomUUID(), quien);
  const caja = (await rolDe(tx, libro, 'caja'))!;
  const mp = (await comando(tx, 'crear_cuenta', { libro_id: libro, tipo_cuenta: 'billetera_mp', nombre: 'MP Ejemplo', moneda: 'ARS', cobra_qr_point: true }, randomUUID(), quien)).respuesta as { cuenta_acreditar: { id: string } };
  const tarjeta = (await comando(tx, 'crear_cuenta', { libro_id: libro, tipo_cuenta: 'pasarela_cobro', nombre: 'Tarjeta Ejemplo', moneda: 'ARS' }, randomUUID(), quien)).respuesta as { id: string };
  const otra = (await comando(tx, 'crear_cuenta', { libro_id: libro, tipo_cuenta: 'pasarela_cobro', nombre: 'Tarjeta Dos Ejemplo', moneda: 'ARS' }, randomUUID(), quien)).respuesta as { id: string };
  await medio(tx, libro, 'QR', mp.cuenta_acreditar.id, 'salon', false, quien);
  await medio(tx, libro, 'Efectivo', caja, 'salon', false, quien);
  await medio(tx, libro, 'Tarjeta', tarjeta.id, 'salon', false, quien);
  await medio(tx, libro, 'Delivery', otra.id, 'delivery', false, quien);
  await comando(tx, 'crear_cuenta', { libro_id: libro, tipo_cuenta: 'cc_clientes', nombre: 'Cliente Ejemplo', moneda: 'ARS' }, randomUUID(), quien);
  await medio(tx, libro, 'Fiado', null, 'salon', true, quien);
  const billetera = (await tx<{ id: string }[]>`select id from public.billeteras_mp where libro_id = ${libro} limit 1`)[0].id;
  return { libro, sujeto, persona: quien, billetera, mp, tarjeta: tarjeta.id, otra: otra.id };
}
type Libro = Awaited<ReturnType<typeof preparar>>;
const importar = (tx: Tx, libro: string, ventas: Venta[], quien = titular.id) => comando(tx, 'importar_fudo', {
  libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'ventas-385.xlsx', huella: randomBytes(32).toString('hex'),
  filas: ventas.map((v, i) => ({
    linea: i + 2, fecha: v.fecha ?? FECHA(v.dia ?? 2), concepto: 'Venta Ejemplo', sentido: v.anula ? 'salida' : 'entrada',
    importe: v.importe ?? '1200000', propina: v.propina ?? '0', medio_pago: v.medio ?? 'QR',
    tipo_movimiento: v.anula ? 'anulacion' : 'venta', venta_id: v.id ?? `V-${v.fecha ?? FECHA(v.dia ?? 2)}-${i}`,
    canal_origen: null, detalle: { ...(v.cliente ? { cliente: v.cliente } : {}), ...(v.revision ? { estado_origen: 'Eliminada' } : {}), ...(v.caja ? { caja: v.caja } : {}) },
    requiere_ia: v.revision ?? false,
  })),
}, randomUUID(), quien);
const propuesta = async (tx: Tx, libro: string, ventaId: string) =>
  (await tx<Record<string, any>[]>`select * from public.propuestas p where p.libro_id = ${libro} and p.fudo_venta_id = ${ventaId}
    and p.fudo_tipo in ('venta','anulacion') order by p.linea limit 1`)[0];
async function revisar(tx: Tx, ids: string[]) {
  if (!ids.length) return;
  await tx`reset role`;
  await tx`update public.propuestas set fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || '{"propina_fudo_revisada":true}'::jsonb where id = any(${`{${ids.join(',')}}`}::uuid[])`;
  await persona(tx);
}
const confirmar = async (tx: Tx, n: Libro, fecha: string, extra: object = {}) =>
  (await comando(tx, 'confirmar_resumen_ventas_fudo', { libro_id: n.libro, fecha, ...extra }, randomUUID(), n.persona)).respuesta;
async function preview(tx: Tx, n: Libro, propuesta_id: string, caso: string, opts: { importe?: string | number; correccion?: string; cuenta?: string } = {}, quien = n.persona, ctx: object = ACTOR) {
  await comoUsuarioSQL(tx, quien, ctx);
  const imp = opts.importe === undefined ? null : String(opts.importe);
  const [r] = await tx<{ v: Record<string, any> }[]>`select public.previsualizar_correccion_propina_fudo(
    ${n.libro}::uuid, ${propuesta_id}::uuid, ${caso}, ${imp}::bigint, ${opts.correccion ?? null}::uuid, ${opts.cuenta ?? null}::uuid) as v`;
  return r.v;
}
const datosCorreccion = (n: Libro, propuesta_id: string, caso: string, huella: unknown, extra: object = {}) => ({
  libro_id: n.libro, propuesta_id, caso, huella: String(huella), motivo: 'Corrección inventada 385', ...extra,
});
async function corregir(tx: Tx, n: Libro, propuesta_id: string, caso: string, huella: unknown, extra: object = {}, clave = randomUUID(), quien = n.persona) {
  return (await comando(tx, 'corregir_propina_fudo', datosCorreccion(n, propuesta_id, caso, huella, extra), clave, quien)).respuesta;
}
const rechaza = (tx: Tx, hacer: (sp: Tx) => Promise<unknown>, error: object) =>
  expect(tx.savepoint((sp) => hacer(sp as Tx))).rejects.toMatchObject(error);
const renglones = (tx: Tx, asiento: string) => tx<{ orden: number; cuenta_id: string; debe: string; haber: string }[]>`
  select orden, cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${asiento} order by orden`;
const saldo = async (tx: Tx, cuenta: string) =>
  Number((await tx<{ s: string }[]>`select coalesce(sum(r.haber - r.debe), 0)::text as s from public.renglones r where r.cuenta_id = ${cuenta}`)[0].s);
async function periodo(tx: Tx, n: Libro, mes: string, estado: 'cerrado' | 'preparado') {
  await tx`reset role`;
  if (estado === 'cerrado') {
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${n.libro}, ${`${mes}-01`}::date, 'ok', ${n.persona}, 'persona', 'app', ${n.persona}, 'Titular Ejemplo', now())`;
  } else {
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
      values (${n.libro}, ${`${mes}-01`}::date, 'ok', ${n.persona}, 'persona', 'app')`;
  }
  await persona(tx);
}
async function propinaMpDeVenta(tx: Tx, n: Libro, ventaId: string, op: string) {
  await tx`reset role`;
  const [p] = await tx<{ importacion_id: string; fecha: string; importe: string; fudo_propina: string }[]>`
    select importacion_id, fecha::text as fecha, importe::text as importe, fudo_propina::text as fudo_propina
    from public.propuestas where libro_id = ${n.libro} and fudo_venta_id = ${ventaId} and fudo_tipo = 'venta' order by linea limit 1`;
  const [cobro] = await tx<{ id: string }[]>`insert into public.ventas_pasarela (libro_id, pasarela, billetera_mp_id, cuenta_acreditar_id, importacion_id, operacion_id,
    creada_en, aprobada_en, estado, tipo_operacion, bruto_centavos, neto_centavos, devuelto_centavos)
    values (${n.libro}, 'mercado_pago', ${n.billetera}, ${n.mp.cuenta_acreditar.id}, ${p.importacion_id}, ${op},
      ${`${p.fecha}T12:00:00-03:00`}::timestamptz, ${`${p.fecha}T12:00:00-03:00`}::timestamptz, 'approved', 'regular_payment', ${p.importe}, ${p.importe}, 0) returning id`;
  const [mov] = await tx<{ id: string }[]>`insert into public.movimientos_mp (libro_id, billetera_mp_id, importacion_id, operacion_mp_id, fecha, tipo_transaccion,
    monto_neto_centavos, estado_r1, mp_clave, venta_pasarela_id)
    values (${n.libro}, ${n.billetera}, ${p.importacion_id}, ${`p-${op}`}, ${p.fecha}::date, 'Transferencia recibida Propina', ${p.fudo_propina},
      'confirmada_propina', ${randomBytes(32).toString('hex')}, ${cobro.id}) returning id`;
  await persona(tx);
  return mov.id;
}
async function enBase<T>(hacer: (tx: Tx) => Promise<T>) {
  return conPostgres((bd) => bd.begin(async (tx) => hacer(tx as unknown as Tx)));
}

beforeAll(async () => {
  await prepararMotor();
  titular = await entrar(`titular-385-${randomUUID()}@example.com`, true);
}, 60_000);
afterAll(liberarMotor);

test('criterio 18 · A y B dan su asiento, usan cuentas del resumen, no tocan el día y cuadran los saldos', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [
      { fecha: FECHA(25), id: '1042', medio: 'QR', importe: '1200000', propina: '120000' },
      { fecha: FECHA(25), id: '1080', medio: 'QR', importe: '1320000', propina: '0' },
    ]);
    await revisar(tx, [(await propuesta(tx, n.libro, '1042')).id]);
    const resumen = await confirmar(tx, n, FECHA(25));
    expect(resumen.asiento_id).toBeTruthy();
    const resumenFoto = await tx`select to_jsonb(a) as a from public.asientos a where a.id = ${resumen.asiento_id}`;
    const resumenRenglones = await renglones(tx, resumen.asiento_id);
    const ventasSalon = (await rolDe(tx, n.libro, 'ventas_salon'))!; const propinas = (await rolDe(tx, n.libro, 'propinas'))!;
    const vA = await propuesta(tx, n.libro, '1042'); const vB = await propuesta(tx, n.libro, '1080');
    expect([vA.cuenta_cobro_resumen_id, vA.cuenta_venta_resumen_id]).toEqual([n.mp.cuenta_acreditar.id, ventasSalon]);
    expect([vB.cuenta_cobro_resumen_id, vB.cuenta_venta_resumen_id]).toEqual([n.mp.cuenta_acreditar.id, ventasSalon]);
    const pvA = await preview(tx, n, vA.id, 'era_consumo');
    expect(pvA).toMatchObject({ puede_confirmar: true, bloqueo: null, modo_mes: 'abierto', fecha_asiento: FECHA(25),
      importe_centavos: '120000', cuenta_cobro_id: n.mp.cuenta_acreditar.id, cuenta_venta_id: ventasSalon,
      saldo_propinas: { antes: '0', despues: '0', queda_deudor: false } });
    expect(pvA.asientos_previstos).toEqual([expect.objectContaining({ fecha: FECHA(25), debe_cuenta_id: n.mp.cuenta_acreditar.id,
      haber_cuenta_id: ventasSalon, importe_centavos: '120000' })]);
    const rA = await corregir(tx, n, vA.id, 'era_consumo', pvA.huella);
    expect(rA).toMatchObject({ caso: 'era_consumo', destino: 'venta', modo_mes: 'abierto', fecha_asiento: FECHA(25), importe_centavos: '120000',
      cuentas: { debe: n.mp.cuenta_acreditar.id, haber: ventasSalon } });
    expect(await renglones(tx, rA.asiento_nuevo_id)).toEqual([
      { orden: 1, cuenta_id: n.mp.cuenta_acreditar.id, debe: '120000', haber: '0' },
      { orden: 2, cuenta_id: ventasSalon, debe: '0', haber: '120000' },
    ]);
    const pvB = await preview(tx, n, vB.id, 'incluia_propina', { importe: '120000' });
    expect(pvB).toMatchObject({ puede_confirmar: true, modo_mes: 'abierto', fecha_asiento: FECHA(25), importe_centavos: '120000',
      cuenta_cobro_id: n.mp.cuenta_acreditar.id, cuenta_venta_id: ventasSalon,
      saldo_propinas: { antes: '0', despues: '120000', queda_deudor: false } });
    const rB = await corregir(tx, n, vB.id, 'incluia_propina', pvB.huella, { importe_centavos: '120000' });
    expect(rB).toMatchObject({ caso: 'incluia_propina', destino: 'propina', fecha_asiento: FECHA(25), importe_centavos: '120000',
      cuentas: { debe: ventasSalon, haber: propinas } });
    expect(await renglones(tx, rB.asiento_nuevo_id)).toEqual([
      { orden: 1, cuenta_id: ventasSalon, debe: '120000', haber: '0' },
      { orden: 2, cuenta_id: propinas, debe: '0', haber: '120000' },
    ]);
    expect(await saldo(tx, propinas)).toBe(120000);
    expect(await tx`select to_jsonb(a) as a from public.asientos a where a.id = ${resumen.asiento_id}`).toEqual(resumenFoto);
    expect(await renglones(tx, resumen.asiento_id)).toEqual(resumenRenglones);
    const [corA] = await tx`select * from public.correcciones_propina where id = ${rA.id}`;
    expect(corA).toMatchObject({ origen: 'fudo', caso_fudo: 'era_consumo', destino: 'venta', fudo_venta_id: '1042',
      propuesta_id: vA.id, asiento_nuevo_id: rA.asiento_nuevo_id, asiento_vigente_id: rA.asiento_nuevo_id, reversa_id: null, asiento_corregido_id: null });
    await rechaza(tx, (sp) => comando(sp, 'revertir_asiento', { asiento_id: rA.asiento_nuevo_id, fecha: FECHA(25), motivo: 'Prueba' }),
      { constraint_name: 'asiento_propina_fudo_usar_deshacer', message: expect.stringContaining('usá Deshacer') });
  });
});

test('tope de B sin sumar A, una sola B activa, deshacer y volver a cargar; control negativo del tope', async () => {
  const probar = async (tx: Tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [{ fecha: FECHA(2), id: 'TOPE', medio: 'QR', importe: '100000', propina: '120000' }]);
    const v = await propuesta(tx, n.libro, 'TOPE'); await revisar(tx, [v.id]); await confirmar(tx, n, FECHA(2));
    const pvA = await preview(tx, n, v.id, 'era_consumo');
    const rA = await corregir(tx, n, v.id, 'era_consumo', pvA.huella);
    expect(rA.importe_centavos).toBe('120000');
    expect((await preview(tx, n, v.id, 'incluia_propina', { importe: '100001' })).bloqueo_codigo).toBe('propina_fudo_tope');
    const pvB = await preview(tx, n, v.id, 'incluia_propina', { importe: '100000' });
    expect(pvB.puede_confirmar).toBe(true);
    const rB = await corregir(tx, n, v.id, 'incluia_propina', pvB.huella, { importe_centavos: '100000' });
    expect((await preview(tx, n, v.id, 'incluia_propina', { importe: '1' })).bloqueo_codigo).toBe('propina_fudo_caso_ya_corregido');
    const pvU = await preview(tx, n, v.id, 'deshacer', { correccion: rB.id });
    expect(pvU).toMatchObject({ puede_confirmar: true, importe_centavos: '100000', modo_mes: 'abierto', fecha_asiento: FECHA(2) });
    const rU = await corregir(tx, n, v.id, 'deshacer', pvU.huella, { correccion_id: rB.id });
    expect(rU).toMatchObject({ caso: 'deshacer', destino: 'deshacer', anterior_id: rB.id, importe_centavos: '100000' });
    expect(await renglones(tx, rU.asiento_nuevo_id)).toEqual([
      { orden: 1, cuenta_id: (await rolDe(tx, n.libro, 'propinas'))!, debe: '100000', haber: '0' },
      { orden: 2, cuenta_id: (await rolDe(tx, n.libro, 'ventas_salon'))!, debe: '0', haber: '100000' },
    ]);
    const pvB2 = await preview(tx, n, v.id, 'incluia_propina', { importe: '50000' });
    expect(pvB2.puede_confirmar).toBe(true);
    await corregir(tx, n, v.id, 'incluia_propina', pvB2.huella, { importe_centavos: '50000' });
    // Deshacer A no depende de B: con la B nueva vigente se puede deshacer A.
    const pvUA = await preview(tx, n, v.id, 'deshacer', { correccion: rA.id });
    expect(pvUA.puede_confirmar).toBe(true);
    await corregir(tx, n, v.id, 'deshacer', pvUA.huella, { correccion_id: rA.id });
  };
  await conControl(probar, 'finperz_privado.datos_correccion_propina_fudo(uuid,uuid,text,bigint,uuid,uuid)',
    'v_tope := greatest(0, v_prop.importe - v_tot_b);', 'v_tope := greatest(0, v_prop.importe + v_tot_a - v_tot_b);');
});

test('snapshot · cambiar cuenta y canal después de confirmar no cambia la corrección; día con salón, delivery y varios medios', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [
      { fecha: FECHA(3), id: 'T1', medio: 'Tarjeta', importe: '1200000' },
      { fecha: FECHA(3), id: 'D1', medio: 'Delivery', importe: '500000' },
      { fecha: FECHA(3), id: 'E1', medio: 'Efectivo', importe: '300000' },
    ]);
    await confirmar(tx, n, FECHA(3));
    const t1 = await propuesta(tx, n.libro, 'T1'); const d1 = await propuesta(tx, n.libro, 'D1'); const e1 = await propuesta(tx, n.libro, 'E1');
    const res = (await tx`select id from public.asientos where libro_id = ${n.libro} and fecha = ${FECHA(3)}::date limit 1`)[0];
    const ventasSalon = (await rolDe(tx, n.libro, 'ventas_salon'))!; const ventasDelivery = (await rolDe(tx, n.libro, 'ventas_delivery'))!;
    const caja = (await rolDe(tx, n.libro, 'caja'))!;
    expect([t1.cuenta_cobro_resumen_id, t1.cuenta_venta_resumen_id]).toEqual([n.tarjeta, ventasSalon]);
    expect([d1.cuenta_cobro_resumen_id, d1.cuenta_venta_resumen_id]).toEqual([n.otra, ventasDelivery]);
    expect([e1.cuenta_cobro_resumen_id, e1.cuenta_venta_resumen_id]).toEqual([caja, ventasSalon]);
    const rs = await renglones(tx, res.id);
    const sum = (cuenta: string, lado: 'debe' | 'haber') => rs.filter((r) => r.cuenta_id === cuenta).reduce((s, r) => s + Number(r[lado]), 0);
    expect(sum(n.tarjeta, 'debe')).toBe(1200000); expect(sum(n.otra, 'debe')).toBe(500000); expect(sum(caja, 'debe')).toBe(300000);
    expect(sum(ventasSalon, 'haber')).toBe(1500000); expect(sum(ventasDelivery, 'haber')).toBe(500000);
    // Cambiar las cuentas y canales de los medios después de confirmar.
    await medio(tx, n.libro, 'Tarjeta', n.otra, 'delivery');
    await medio(tx, n.libro, 'Delivery', n.tarjeta, 'salon');
    const pv = await preview(tx, n, t1.id, 'incluia_propina', { importe: '100000' });
    expect(pv).toMatchObject({ puede_confirmar: true, cuenta_cobro_id: n.tarjeta, cuenta_venta_id: ventasSalon,
      asientos_previstos: [expect.objectContaining({ debe_cuenta_id: ventasSalon, haber_cuenta_id: (await rolDe(tx, n.libro, 'propinas'))!, importe_centavos: '100000' })] });
    const r = await corregir(tx, n, t1.id, 'incluia_propina', pv.huella, { importe_centavos: '100000' });
    expect(await renglones(tx, r.asiento_nuevo_id)).toEqual([
      { orden: 1, cuenta_id: ventasSalon, debe: '100000', haber: '0' },
      { orden: 2, cuenta_id: (await rolDe(tx, n.libro, 'propinas'))!, debe: '0', haber: '100000' },
    ]);
  });
});

test('snapshot · revertir resumen (persona y agente) vacía cuentas, reconfirmar las llena de nuevo; inmutable mientras sigue confirmada', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [{ fecha: FECHA(4), id: 'REV', medio: 'Tarjeta', importe: '200000' }]);
    const v = await propuesta(tx, n.libro, 'REV');
    const res = await confirmar(tx, n, FECHA(4));
    const ventasDelivery = (await rolDe(tx, n.libro, 'ventas_delivery'))!;
    // Control negativo de inmutabilidad: con la venta confirmada no se cambia ninguna de las dos columnas.
    await tx`reset role`;
    await rechaza(tx, (sp) => sp`update public.propuestas set cuenta_venta_resumen_id = ${ventasDelivery} where id = ${v.id}`,
      { constraint_name: 'propuestas_confirmadas_inmutables' });
    await persona(tx);
    // Reversión hecha por persona.
    await comoAprobadorSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'app' });
    await tx`select public.revertir_resumen_ventas_fudo(${randomUUID()}::uuid, ${res.asiento_id}::uuid, ${FECHA(4)}::date, null)`;
    await persona(tx);
    const despues = await tx`select asiento_id, cuenta_cobro_resumen_id, cuenta_venta_resumen_id from public.propuestas where id = ${v.id}`;
    expect(despues[0]).toEqual({ asiento_id: null, cuenta_cobro_resumen_id: null, cuenta_venta_resumen_id: null });
    await medio(tx, n.libro, 'Tarjeta', n.otra, 'delivery');
    await confirmar(tx, n, FECHA(4));
    const reconf = await tx`select asiento_id, cuenta_cobro_resumen_id, cuenta_venta_resumen_id from public.propuestas where id = ${v.id}`;
    expect(reconf[0]).toMatchObject({ asiento_id: expect.any(String), cuenta_cobro_resumen_id: n.otra, cuenta_venta_resumen_id: ventasDelivery });
    // Reversión de un resumen confirmado por agente (otra rama de rechazar_cambio_propuesta).
    const m = await preparar(tx);
    await comando(tx, 'cambiar_llave_ia', { libro_id: m.libro, modo: 'reglas_aprobadas' });
    const agente = randomUUID(); const cred = randomUUID();
    await tx`reset role`;
    await tx`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por) values (${agente}, ${m.sujeto}, ${m.persona}, 'Agente de prueba', ${m.persona})`;
    await tx`insert into public.permisos_agente (sujeto_id, agente_id, libro_id, tarea, otorgado_por)
      values (${m.sujeto}, ${agente}, ${m.libro}, 'confirmar_resumen_ventas_fudo', ${m.persona})`;
    await tx`insert into finperz_privado.credenciales_mcp (id, sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${cred}, ${m.sujeto}, ${m.persona}, 'Agente de prueba', ${randomBytes(32).toString('hex')}, now() + interval '1 day', ${agente})`;
    await persona(tx);
    await importar(tx, m.libro, [{ fecha: FECHA(5), id: 'AG', medio: 'Tarjeta', importe: '400000' }]);
    const mv = await propuesta(tx, m.libro, 'AG');
    const actorIa = { actor_tipo: 'ia', canal: 'mcp', credencial_id: cred, agente_id: agente };
    const resAg = (await comando(tx, 'confirmar_resumen_ventas_fudo', { libro_id: m.libro, fecha: FECHA(5) }, randomUUID(), m.persona, actorIa)).respuesta;
    expect(resAg.asiento_id).toBeTruthy();
    expect((await tx`select count(*)::int as n from public.propuestas where id = ${mv.id} and cuenta_cobro_resumen_id is not null and cuenta_venta_resumen_id is not null`)[0].n).toBe(1);
    await comoAprobadorSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'app' });
    await tx`select public.revertir_resumen_ventas_fudo(${randomUUID()}::uuid, ${String(resAg.asiento_id)}::uuid, ${FECHA(5)}::date, null)`;
    await persona(tx);
    expect((await tx`select asiento_id, cuenta_cobro_resumen_id, cuenta_venta_resumen_id from public.propuestas where id = ${mv.id}`)[0])
      .toEqual({ asiento_id: null, cuenta_cobro_resumen_id: null, cuenta_venta_resumen_id: null });
    // Día con neto cero: las ventas quedan descartadas y las dos columnas vacías.
    const z = await preparar(tx);
    await importar(tx, z.libro, [{ fecha: FECHA(6), id: 'CERO', medio: 'Efectivo', importe: '100000' }, { fecha: FECHA(6), id: 'CERO', medio: 'Efectivo', importe: '100000', anula: true }]);
    expect((await confirmar(tx, z, FECHA(6))).propuestas).toBe(2);
    expect((await tx`select bool_and(descartada) as descartada, bool_and(cuenta_cobro_resumen_id is null and cuenta_venta_resumen_id is null) as vacias
      from public.propuestas where libro_id = ${z.libro} and fudo_venta_id = 'CERO'`)[0]).toEqual({ descartada: true, vacias: true });
  });
});

test('regla única de días anteriores: permite una sola cuenta de Ventas; rechaza dos, anulación o medio tocado; control negativo', async () => {
  const probarLegacy = async (tx: Tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [{ fecha: FECHA(7), id: 'VIEJA', medio: 'QR', importe: '100000' }]);
    const v = await propuesta(tx, n.libro, 'VIEJA');
    const res = await confirmar(tx, n, FECHA(7));
    await tx`reset role`;
    await tx`alter table public.propuestas disable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.propuestas set cuenta_cobro_resumen_id = null, cuenta_venta_resumen_id = null where id = ${v.id}`;
    await tx`alter table public.propuestas enable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.medios_pago set actualizado_en = (select registrado_en - interval '1 second' from public.asientos where id = ${res.asiento_id})
      where libro_id = ${n.libro} and nombre_normalizado = 'qr'`;
    await persona(tx);
    const pv = await preview(tx, n, v.id, 'incluia_propina', { importe: '10000' });
    expect(pv).toMatchObject({ puede_confirmar: true, cuenta_cobro_id: n.mp.cuenta_acreditar.id });
    await corregir(tx, n, v.id, 'incluia_propina', pv.huella, { importe_centavos: '10000' });
    // Dos cuentas de Ventas en el resumen: rechaza con el mensaje exacto.
    const d = await preparar(tx);
    await importar(tx, d.libro, [{ fecha: FECHA(8), id: 'S1', medio: 'Efectivo', importe: '100000' }, { fecha: FECHA(8), id: 'D1', medio: 'Delivery', importe: '100000' }]);
    const s1 = await propuesta(tx, d.libro, 'S1'); const d1 = await propuesta(tx, d.libro, 'D1');
    const resD = await confirmar(tx, d, FECHA(8));
    const msg = 'Este día se confirmó antes de que la app guardara cómo se registró cada venta. No podemos corregir su propina automáticamente: revisalo con tu contador.';
    await tx`reset role`;
    await tx`alter table public.propuestas disable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.propuestas set cuenta_cobro_resumen_id = null, cuenta_venta_resumen_id = null where id in (${s1.id}, ${d1.id})`;
    await tx`alter table public.propuestas enable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.medios_pago set actualizado_en = (select registrado_en - interval '1 second' from public.asientos where id = ${resD.asiento_id})
      where libro_id = ${d.libro} and nombre_normalizado in ('efectivo','delivery')`;
    await persona(tx);
    const pvD = await preview(tx, d, s1.id, 'incluia_propina', { importe: '10000' });
    expect(pvD).toMatchObject({ puede_confirmar: false, bloqueo_codigo: 'propina_fudo_dia_anterior', bloqueo: msg });
    await rechaza(tx, (sp) => corregir(sp, d, s1.id, 'incluia_propina', pvD.huella, { importe_centavos: '10000' }), { constraint_name: 'propina_fudo_dia_anterior', message: msg });
    // Movimiento de salida en el mismo asiento: también rechaza.
    const s = await preparar(tx);
    await importar(tx, s.libro, [{ fecha: FECHA(9), id: 'SA', medio: 'Efectivo', importe: '100000' }, { fecha: FECHA(9), id: 'SB', medio: 'Efectivo', importe: '30000', anula: true }]);
    const sa = await propuesta(tx, s.libro, 'SA'); const resS = await confirmar(tx, s, FECHA(9));
    await tx`reset role`;
    await tx`alter table public.propuestas disable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.propuestas set cuenta_cobro_resumen_id = null, cuenta_venta_resumen_id = null where id = ${sa.id}`;
    await tx`alter table public.propuestas enable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.medios_pago set actualizado_en = (select registrado_en - interval '1 second' from public.asientos where id = ${resS.asiento_id}) where libro_id = ${s.libro} and nombre_normalizado = 'efectivo'`;
    await persona(tx);
    expect((await preview(tx, s, sa.id, 'incluia_propina', { importe: '10000' })).bloqueo_codigo).toBe('propina_fudo_dia_anterior');
    // El medio cambió (igual o posterior al resumen): rechaza aunque la cuenta de cobro vieja siga en el asiento.
    const x = await preparar(tx);
    await importar(tx, x.libro, [{ fecha: FECHA(10), id: 'X', medio: 'Tarjeta', importe: '100000' }]);
    const xv = await propuesta(tx, x.libro, 'X'); const resX = await confirmar(tx, x, FECHA(10));
    await tx`reset role`;
    await tx`alter table public.propuestas disable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.propuestas set cuenta_cobro_resumen_id = null, cuenta_venta_resumen_id = null where id = ${xv.id}`;
    await tx`alter table public.propuestas enable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.medios_pago set actualizado_en = (select registrado_en from public.asientos where id = ${resX.asiento_id})
      where libro_id = ${x.libro} and nombre_normalizado = 'tarjeta'`;
    await persona(tx);
    expect((await preview(tx, x, xv.id, 'incluia_propina', { importe: '10000' })).bloqueo_codigo).toBe('propina_fudo_dia_anterior');
    // Una sola cuenta de Ventas con dos renglones por turno: permite.
    const t = await preparar(tx);
    await importar(tx, t.libro, [{ fecha: FECHA(11), id: 'TUR1', medio: 'Efectivo', importe: '100000' }, { fecha: FECHA(11), id: 'TUR2', medio: 'Efectivo', importe: '100000' }]);
    const t1 = await propuesta(tx, t.libro, 'TUR1'); const t2 = await propuesta(tx, t.libro, 'TUR2');
    await tx`reset role`;
    const [tur1] = await tx<{ id: string }[]>`insert into public.turnos (libro_id, nombre, orden) values (${t.libro}, 'Turno Uno', 1) returning id`;
    const [tur2] = await tx<{ id: string }[]>`insert into public.turnos (libro_id, nombre, orden) values (${t.libro}, 'Turno Dos', 2) returning id`;
    await tx`update public.propuestas set turno_id = ${tur1.id} where id = ${t1.id}`;
    await tx`update public.propuestas set turno_id = ${tur2.id} where id = ${t2.id}`;
    await persona(tx);
    const resT = await confirmar(tx, t, FECHA(11));
    expect((await renglones(tx, resT.asiento_id)).length).toBeGreaterThan(2);
    await tx`reset role`;
    await tx`alter table public.propuestas disable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.propuestas set cuenta_cobro_resumen_id = null, cuenta_venta_resumen_id = null where id = ${t1.id}`;
    await tx`alter table public.propuestas enable trigger propuestas_confirmadas_inmutables`;
    await tx`update public.medios_pago set actualizado_en = (select registrado_en - interval '1 second' from public.asientos where id = ${resT.asiento_id}) where libro_id = ${t.libro} and nombre_normalizado = 'efectivo'`;
    await persona(tx);
    expect((await preview(tx, t, t1.id, 'incluia_propina', { importe: '10000' })).puede_confirmar).toBe(true);
  };
  await conControl(probarLegacy, 'finperz_privado.cuentas_resumen_fudo(uuid,public.propuestas)',
    'v_medio.actualizado_en >= a.registrado_en', 'false');
});

test('mes cerrado, cierre preparado, deshacer con fecha del asiento y propinas apagadas', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [{ fecha: FECHA(25), id: '1042', medio: 'QR', importe: '1200000', propina: '120000' }]);
    const v = await propuesta(tx, n.libro, '1042'); await revisar(tx, [v.id]); await confirmar(tx, n, FECHA(25));
    await periodo(tx, n, '2026-11', 'cerrado');
    const fotoNov = await tx`select to_jsonb(a) as a from public.asientos a where a.libro_id = ${n.libro} and a.fecha < '2026-12-01' order by a.id`;
    const pv = await preview(tx, n, v.id, 'era_consumo');
    expect(pv).toMatchObject({ puede_confirmar: true, modo_mes: 'cerrado', fecha_asiento: '2026-12-01' });
    const r = await corregir(tx, n, v.id, 'era_consumo', pv.huella);
    expect(r).toMatchObject({ fecha_asiento: '2026-12-01' });
    expect((await tx<{ motivo: string }[]>`select motivo from public.asientos where id = ${r.asiento_nuevo_id}`)[0].motivo).toContain('1042');
    expect(await tx`select to_jsonb(a) as a from public.asientos a where a.libro_id = ${n.libro} and a.fecha < '2026-12-01' order by a.id`).toEqual(fotoNov);
    await periodo(tx, n, '2026-12', 'cerrado');
    const pvU = await preview(tx, n, v.id, 'deshacer', { correccion: r.id });
    expect(pvU).toMatchObject({ puede_confirmar: true, modo_mes: 'cerrado', fecha_asiento: '2027-01-01', importe_centavos: '120000' });
    const ru = await corregir(tx, n, v.id, 'deshacer', pvU.huella, { correccion_id: r.id });
    const motivo = (await tx<{ motivo: string }[]>`select motivo from public.asientos where id = ${ru.asiento_nuevo_id}`)[0].motivo;
    const numCorr = (await tx<{ numero: number }[]>`select numero from public.asientos where id = ${r.asiento_nuevo_id}`)[0].numero;
    expect(motivo).toContain(String(numCorr));
    expect(ru.fecha_asiento).toBe('2027-01-01');
    // Cierre preparado en el mes del asiento y en el mes destino.
    const p = await preparar(tx);
    await importar(tx, p.libro, [{ fecha: FECHA(12), id: 'PREP', medio: 'QR', importe: '500000', propina: '50000' }]);
    const pvProp = await propuesta(tx, p.libro, 'PREP'); await revisar(tx, [pvProp.id]); await confirmar(tx, p, FECHA(12));
    await periodo(tx, p, '2026-11', 'preparado');
    const pp = await preview(tx, p, pvProp.id, 'era_consumo');
    expect(pp).toMatchObject({ puede_confirmar: false, bloqueo_codigo: 'periodo_con_cierre_preparado' });
    await rechaza(tx, (sp) => corregir(sp, p, pvProp.id, 'era_consumo', pp.huella), { constraint_name: 'periodo_con_cierre_preparado' });
    expect((await tx`select count(*)::int as n from public.correcciones_propina where libro_id = ${p.libro}`)[0].n).toBe(0);
    // Propinas apagadas rechazan A/B, deshacer y la respuesta de día sin asiento.
    const a = await preparar(tx);
    await importar(tx, a.libro, [{ fecha: FECHA(13), id: 'OFF', medio: 'QR', importe: '500000', propina: '50000' }, { fecha: FECHA(14), id: 'OFF2', medio: 'QR', importe: '500000' }]);
    const off = await propuesta(tx, a.libro, 'OFF'); await revisar(tx, [off.id]); await confirmar(tx, a, FECHA(13));
    const pvA = await preview(tx, a, off.id, 'era_consumo');
    const rA = await corregir(tx, a, off.id, 'era_consumo', pvA.huella);
    await comando(tx, 'configurar_propinas', { libro_id: a.libro, activar: false });
    const pvOff = await preview(tx, a, off.id, 'deshacer', { correccion: rA.id });
    expect(pvOff).toMatchObject({ puede_confirmar: false, bloqueo_codigo: 'propinas_desactivadas' });
    await rechaza(tx, (sp) => corregir(sp, a, off.id, 'deshacer', pvOff.huella, { correccion_id: rA.id }), { constraint_name: 'propinas_desactivadas' });
    const off2 = await propuesta(tx, a.libro, 'OFF2');
    const pvOff2 = await preview(tx, a, off2.id, 'incluia_propina', { importe: '10000' });
    expect(pvOff2.bloqueo_codigo).toBe('propinas_desactivadas');
    await rechaza(tx, (sp) => corregir(sp, a, off2.id, 'incluia_propina', pvOff2.huella, { importe_centavos: '10000' }), { constraint_name: 'propinas_desactivadas' });
    expect((await tx`select count(*)::int as n from public.correcciones_propina where libro_id = ${a.libro}`)[0].n).toBe(1);
  });
});

test('día sin confirmar guarda respuesta sin asiento, conserva la anterior, no toca revisada y después de confirmar se corrige', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [{ fecha: FECHA(15), id: 'SIN-AS', medio: 'QR', importe: '1200000', propina: '120000' }]);
    const v = await propuesta(tx, n.libro, 'SIN-AS');
    const pv = await preview(tx, n, v.id, 'era_consumo');
    expect(pv).toMatchObject({ puede_confirmar: true, sin_asiento: true, modo_mes: 'sin_asiento', asientos_previstos: [] });
    const r = await corregir(tx, n, v.id, 'era_consumo', pv.huella);
    expect(r).toMatchObject({ id: null, sin_asiento: true, caso: 'era_consumo', importe_centavos: '120000' });
    expect(r.aviso).toContain('después de confirmarlo');
    expect((await tx`select count(*)::int as n from public.correcciones_propina where libro_id = ${n.libro}`)[0].n).toBe(0);
    const filas = await tx`select respuesta, motivo, tanda_id, propina_centavos::text as propina, respondida_por from public.respuestas_propina_fudo where libro_id = ${n.libro} order by respondida_en`;
    expect(filas).toEqual([{ respuesta: 'era_consumo', motivo: 'Corrección inventada 385', tanda_id: null, propina: '120000', respondida_por: titular.id }]);
    const [despues] = await tx`select fudo_detalle->>'propina_fudo_revisada' as revisada from public.propuestas where id = ${v.id}`;
    expect(despues.revisada).toBeNull();
    // El día confirma los 12.000 y no aplica la corrección sola.
    const res = await confirmar(tx, n, FECHA(15));
    expect(res.asiento_id).toBeTruthy();
    const rs = await renglones(tx, res.asiento_id);
    const ventasSalon = (await rolDe(tx, n.libro, 'ventas_salon'))!;
    expect(Number(rs.filter((x) => x.cuenta_id === ventasSalon).reduce((s, x) => s + Number(x.haber), 0))).toBe(1200000);
    // Ahora sí se corrige con un asiento nuevo.
    const pv2 = await preview(tx, n, v.id, 'era_consumo');
    expect(pv2.modo_mes).toBe('abierto');
    const r2 = await corregir(tx, n, v.id, 'era_consumo', pv2.huella);
    expect(r2.fecha_asiento).toBe(FECHA(15));
  });
});

test('varios pagos y anulación: rechaza venta con dos pagos, no corrige venta anulada, anulación posterior queda pendiente y deshacer sigue disponible', async () => {
  await enTransaccionDePrueba(async (tx) => {
    // Venta con dos pagos.
    const a = await preparar(tx);
    await importar(tx, a.libro, [{ fecha: FECHA(16), id: 'PAGOS', medio: 'Efectivo', importe: '100000', propina: '0', linea: 2 },
      { fecha: FECHA(16), id: 'PAGOS', medio: 'QR', importe: '200000', propina: '0', linea: 3 }]);
    // Forzar distinta línea en el segundo renglón del mismo importe: el importador ya usa línea secuencial; importamos aparte.
    const ventasPago = (await tx`select * from public.propuestas where libro_id = ${a.libro} and fudo_venta_id = 'PAGOS' order by linea`).length;
    expect(ventasPago).toBeGreaterThan(0);
    // Si el importador deduplicó el segundo pago, lo insertamos como segunda propuesta del mismo día para probar el rechazo.
    if (ventasPago < 2) {
      const imp = (await tx`select importacion_id from public.propuestas where libro_id = ${a.libro} limit 1`)[0].importacion_id;
      await tx`reset role`;
      const caja = (await rolDe(tx, a.libro, 'caja'))!;
      await tx`insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id)
        values (${a.libro}, ${imp}, 3, ${FECHA(16)}::date, 'Venta Ejemplo', 'entrada', 200000, ${caja}, (select id from public.medios_pago where libro_id = ${a.libro} and nombre_normalizado = 'qr'), 'venta', 0, 'PAGOS')`;
    }
    const p1 = await propuesta(tx, a.libro, 'PAGOS');
    await confirmar(tx, a, FECHA(16));
    const pvP = await preview(tx, a, p1.id, 'incluia_propina', { importe: '10000' });
    expect(pvP).toMatchObject({ puede_confirmar: false, bloqueo_codigo: 'propina_fudo_venta_varios_pagos',
      bloqueo: expect.stringContaining('varios pagos') });
    await rechaza(tx, (sp) => corregir(sp, a, p1.id, 'incluia_propina', pvP.huella, { importe_centavos: '10000' }), { constraint_name: 'propina_fudo_venta_varios_pagos' });
    // Anulación existente: no se corrige.
    const b = await preparar(tx);
    await importar(tx, b.libro, [{ fecha: FECHA(17), id: 'ANUL', medio: 'QR', importe: '500000', propina: '50000' }, { fecha: FECHA(17), id: 'ANUL', medio: 'QR', importe: '500000', anula: true }]);
    const vAnul = await propuesta(tx, b.libro, 'ANUL');
    expect(vAnul).toBeTruthy();
    expect((await preview(tx, b, vAnul.id, 'era_consumo')).bloqueo_codigo).toBe('propina_fudo_venta_anulada');
    // Anulación posterior después de corregir: no traba el resto del día, queda pendiente y deshacer sigue disponible.
    const c = await preparar(tx);
    await importar(tx, c.libro, [{ fecha: FECHA(18), id: 'CORR', medio: 'QR', importe: '500000', propina: '0' }]);
    const vc = await propuesta(tx, c.libro, 'CORR'); await confirmar(tx, c, FECHA(18));
    const pvc = await preview(tx, c, vc.id, 'incluia_propina', { importe: '50000' });
    const rc = await corregir(tx, c, vc.id, 'incluia_propina', pvc.huella, { importe_centavos: '50000' });
    await importar(tx, c.libro, [{ fecha: FECHA(19), id: 'CORR', medio: 'QR', importe: '500000', anula: true, linea: 2 },
      { fecha: FECHA(19), id: 'OTRA', medio: 'QR', importe: '300000', linea: 3 }]);
    const alcance19 = (await tx<{ a: { dias: Record<string, any>[] } }[]>`select public.consultar_alcance_lote_fudo(
      ${c.libro}::uuid, '2026-11-01'::date, ${`{${FECHA(19)}}`}::date[]) as a`)[0].a;
    const dia19 = alcance19.dias.find((d) => d.fecha === FECHA(19))!;
    expect(dia19).toMatchObject({ ventas: 1, en_revision: 1, total_centavos: '300000', listo: false, motivos: ['venta_en_revision'] });
    const res19 = await confirmar(tx, c, FECHA(19));
    expect(res19.propuestas).toBe(1);
    expect((await tx<{ t: string }[]>`select coalesce(sum(debe), 0)::text as t from public.renglones where asiento_id = ${res19.asiento_id}`)[0].t)
      .toBe(dia19.total_centavos);
    const anulPend = (await tx`select asiento_id, fudo_tipo from public.propuestas where libro_id = ${c.libro} and fecha = ${FECHA(19)}::date and fudo_venta_id = 'CORR' and fudo_tipo = 'anulacion'`)[0];
    expect(anulPend.asiento_id).toBeNull();
    await rechaza(tx, (sp) => confirmar(sp, c, FECHA(19)), { constraint_name: 'propuestas_fudo_requiere_revision', message: expect.stringContaining('Deshacé primero la corrección de la venta') });
    await importar(tx, c.libro, [{ fecha: FECHA(20), id: 'SANO', medio: 'QR', importe: '200000' }]);
    const lote = (await comando(tx, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: c.libro, mes: '2026-11' })).respuesta;
    expect(lote).toMatchObject({ confirmados: 1, fechas: [FECHA(20)], observados: [FECHA(19)] });
    const pvU = await preview(tx, c, vc.id, 'deshacer', { correccion: rc.id });
    expect(pvU.puede_confirmar).toBe(true);
    await corregir(tx, c, vc.id, 'deshacer', pvU.huella, { correccion_id: rc.id });
  });
});

test('p_cuenta reservado rechaza vista y comando; venta sin fudo_venta_id se frena en la vista', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [{ fecha: FECHA(23), id: 'RES', medio: 'QR', importe: '100000' }]);
    const v = await propuesta(tx, n.libro, 'RES'); await confirmar(tx, n, FECHA(23));
    const msg = 'cuenta_id: todavía no se permite elegir una cuenta al corregir una propina de Fudo.';
    await rechaza(tx, (sp) => preview(sp, n, v.id, 'incluia_propina', { importe: '10000', cuenta: n.mp.cuenta_acreditar.id }),
      { code: 'FZ400', message: msg });
    await rechaza(tx, (sp) => corregir(sp, n, v.id, 'incluia_propina', '0'.repeat(32), { importe_centavos: '10000', cuenta_id: n.mp.cuenta_acreditar.id }),
      { code: 'FZ400', message: msg });
    const w = await preparar(tx);
    await importar(tx, w.libro, [{ fecha: FECHA(24), id: 'SIN-ID', medio: 'QR', importe: '100000' }]);
    const vw = await propuesta(tx, w.libro, 'SIN-ID');
    await tx`reset role`;
    await tx`update public.propuestas set fudo_venta_id = null where id = ${vw.id}`;
    await persona(tx);
    await confirmar(tx, w, FECHA(24));
    expect(await preview(tx, w, vw.id, 'era_consumo')).toMatchObject({ puede_confirmar: false, bloqueo_codigo: 'propina_fudo_venta_no_corresponde' });
  });
});

test('reintento con la misma clave, permisos exactos, MCP/credenciales rechazados y preview igual a escritura en tres correcciones', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const duena = await entrar(`duena-385-${randomUUID()}@example.com`, true);
    const n = await preparar(tx, duena.id);
    await importar(tx, n.libro, [{ fecha: FECHA(20), id: 'RET', medio: 'QR', importe: '100000' }], duena.id);
    const v = await propuesta(tx, n.libro, 'RET'); await confirmar(tx, n, FECHA(20));
    const pv = await preview(tx, n, v.id, 'incluia_propina', { importe: '30000' }, duena.id);
    const clave = randomUUID(); const datos = datosCorreccion(n, v.id, 'incluia_propina', pv.huella, { importe_centavos: '30000' });
    const r1 = await comando(tx, 'corregir_propina_fudo', datos, clave, duena.id);
    expect(r1.repetido).toBe(false);
    const asientosAntes = (await tx`select count(*)::int as n from public.asientos where libro_id = ${n.libro}`)[0].n;
    expect(await comando(tx, 'corregir_propina_fudo', datos, clave, duena.id)).toEqual({ ...r1, repetido: true });
    expect((await tx`select count(*)::int as n from public.asientos where libro_id = ${n.libro}`)[0].n).toBe(asientosAntes);
    await tx`reset role`;
    await tx`update public.membresias set rol = 'lectura', especialidad = null, permisos = array['ver'] where sujeto_id = ${n.sujeto} and usuario_id = ${duena.id}`;
    await rechaza(tx, (sp) => comando(sp, 'corregir_propina_fudo', datos, clave, duena.id), { code: '42501', constraint_name: 'propuestas_permiso_confirmar' });
    await tx`delete from public.membresias where sujeto_id = ${n.sujeto} and usuario_id = ${duena.id}`;
    await rechaza(tx, (sp) => comando(sp, 'corregir_propina_fudo', datos, clave, duena.id), { code: 'P0002' });
    // Preview en tres correcciones: B, deshacer B y B nueva; el preview coincide con el asiento y el saldo escritos.
    const m = await preparar(tx);
    await importar(tx, m.libro, [{ fecha: FECHA(21), id: 'CAD', medio: 'QR', importe: '100000' }]);
    const mv = await propuesta(tx, m.libro, 'CAD'); await confirmar(tx, m, FECHA(21));
    const ventasSalon = (await rolDe(tx, m.libro, 'ventas_salon'))!; const propinas = (await rolDe(tx, m.libro, 'propinas'))!;
    const pasos: { caso: string; extra: { importe?: string }; debe: string; haber: string; importe: number; saldo: number }[] = [
      { caso: 'incluia_propina', extra: { importe: '30000' }, debe: ventasSalon, haber: propinas, importe: 30000, saldo: 30000 },
      { caso: 'deshacer', extra: {}, debe: propinas, haber: ventasSalon, importe: 30000, saldo: 0 },
      { caso: 'incluia_propina', extra: { importe: '40000' }, debe: ventasSalon, haber: propinas, importe: 40000, saldo: 40000 },
    ];
    let anterior: string | null = null; let saldoActual = 0;
    for (const paso of pasos) {
      const opts = paso.caso === 'deshacer' ? { correccion: anterior! } : { importe: paso.extra.importe };
      const p = await preview(tx, m, mv.id, paso.caso, opts);
      expect(p.puede_confirmar).toBe(true);
      expect(p.asientos_previstos).toEqual([expect.objectContaining({ fecha: FECHA(21), debe_cuenta_id: paso.debe, haber_cuenta_id: paso.haber,
        importe_centavos: String(paso.importe) })]);
      expect(p.saldo_propinas).toMatchObject({ antes: String(saldoActual), despues: String(paso.saldo), queda_deudor: false });
      const extra = paso.caso === 'deshacer' ? { correccion_id: anterior! } : { importe_centavos: String(paso.importe) };
      const r = await corregir(tx, m, mv.id, paso.caso, p.huella, extra);
      const rows = await renglones(tx, r.asiento_nuevo_id);
      expect(rows.map((x) => [x.cuenta_id, Number(x.debe), Number(x.haber)])).toEqual([[paso.debe, paso.importe, 0], [paso.haber, 0, paso.importe]]);
      expect(await saldo(tx, propinas)).toBe(paso.saldo);
      saldoActual = paso.saldo;
      expect(r.fecha_asiento).toBe(FECHA(21));
      anterior = r.id;
    }
  });
  // Permisos de funciones nuevas y rechazo de IA/MCP/credencial.
  await enTransaccionDePrueba(async (tx) => {
    const m = await preparar(tx);
    await importar(tx, m.libro, [{ fecha: FECHA(22), id: 'PERM', medio: 'QR', importe: '100000' }]);
    const v = await propuesta(tx, m.libro, 'PERM'); await confirmar(tx, m, FECHA(22));
    for (const ctx of [{ actor_tipo: 'ia', canal: 'mcp', credencial_id: randomUUID() }, { actor_tipo: 'persona', canal: 'mcp' }, { actor_tipo: 'persona', canal: 'api', credencial_id: randomUUID() }]) {
      await rechaza(tx, (sp) => preview(sp, m, v.id, 'incluia_propina', { importe: '1000' }, m.persona, ctx), { code: '42501' });
      await rechaza(tx, (sp) => comando(sp, 'corregir_propina_fudo', { libro_id: m.libro, propuesta_id: v.id, caso: 'incluia_propina', importe_centavos: '1000', huella: '0'.repeat(32), motivo: 'Prueba' }, randomUUID(), m.persona, ctx), { code: '42501' });
    }
    await tx`reset role`;
    const roles = ['public', 'anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp', 'finperz_correos', 'finperz_lectura_saldos', 'finperz_cotizador', 'finperz_aprobador'];
    const firmas = ['public.previsualizar_correccion_propina_fudo(uuid,uuid,text,bigint,uuid,uuid)', 'finperz_privado.corregir_propina_fudo(uuid,jsonb)',
      'finperz_privado.datos_correccion_propina_fudo(uuid,uuid,text,bigint,uuid,uuid)', 'finperz_privado.cuentas_resumen_fudo(uuid,public.propuestas)',
      'finperz_privado.exigir_fudo_correccion_unica()', 'finperz_privado.exigir_cadena_correccion_propina()', 'finperz_privado.bloqueo_fudo(text,text,text,public.propuestas,text,boolean)',
      'finperz_privado.anulacion_fudo_espera_deshacer(public.propuestas)'];
    for (const rol of roles) for (const firma of firmas) {
      const [r] = await tx<{ p: boolean }[]>`select has_function_privilege(${rol}, ${firma}, 'EXECUTE') as p`;
      expect(r.p, `${rol} ${firma}`).toBe(rol === 'authenticated' && firma.startsWith('public.previsualizar'));
    }
  });
});

test('campo de vista previa de Mercado Pago, venta_fudo_de_movimiento_mp y control negativo de anulación', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [{ fecha: FECHA(23), id: '1042', medio: 'QR', importe: '1200000', propina: '120000' }]);
    const v = await propuesta(tx, n.libro, '1042');
    const mov = await propinaMpDeVenta(tx, n, '1042', '884102');
    const helper = async () => {
      await tx`reset role`;
      const [r] = await tx<{ identificada: boolean; propuesta_id: string | null; propina_marcada_centavos: string | null }[]>`
        select identificada, propuesta_id, propina_marcada_centavos::text from finperz_privado.venta_fudo_de_movimiento_mp(${mov}::uuid)`;
      await persona(tx);
      return r;
    };
    expect(await helper()).toMatchObject({ identificada: true, propuesta_id: v.id, propina_marcada_centavos: '120000' });
    const pv = await preview(tx, n, v.id, 'era_consumo');
    expect(pv.aviso_mp).toContain('Propinas por Mercado Pago');
    expect(pv.aviso_mp).toContain('Corregí también ese movimiento');
    await revisar(tx, [v.id]); await confirmar(tx, n, FECHA(23));
    const pv2 = await preview(tx, n, v.id, 'era_consumo');
    const rA = await corregir(tx, n, v.id, 'era_consumo', pv2.huella);
    expect(rA.asiento_nuevo_id).toBeTruthy();
    expect((await helper()).propina_marcada_centavos).toBe('0');
    const pvU = await preview(tx, n, v.id, 'deshacer', { correccion: rA.id });
    await corregir(tx, n, v.id, 'deshacer', pvU.huella, { correccion_id: rA.id });
    expect((await helper()).propina_marcada_centavos).toBe('120000');
  });
  // Control negativo: la guarda de venta anulada tiene que estar (si se saca, la prueba se pone en rojo).
  const probarAnul = async (t: Tx) => {
    const m = await preparar(t);
    await importar(t, m.libro, [{ fecha: FECHA(24), id: 'AN', medio: 'QR', importe: '100000', propina: '120000' }, { fecha: FECHA(24), id: 'AN', medio: 'QR', importe: '100000', anula: true }]);
    const p = await propuesta(t, m.libro, 'AN');
    expect((await preview(t, m, p.id, 'era_consumo')).puede_confirmar).toBe(false);
  };
  await conControl(probarAnul, 'finperz_privado.datos_correccion_propina_fudo(uuid,uuid,text,bigint,uuid,uuid)',
    "if v_anul then return finperz_privado.bloqueo_fudo('propina_fudo_venta_anulada'",
    "if false then return finperz_privado.bloqueo_fudo('propina_fudo_venta_anulada'");
});

test('concurrencia · dos correcciones y dos deshacer simultáneos: gana uno; corrección contra reversa del resumen sin deadlock', async () => {
  // Ayudante: arma un caso confirmado y devuelve ids y huellas en transacciones separadas.
  const crear = async (conPropina: boolean) => enBase(async (tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [{ fecha: FECHA(26), id: conPropina ? 'CONC-A' : 'CONC-B', medio: 'QR', importe: '500000', propina: conPropina ? '50000' : '0' }]);
    const v = await propuesta(tx, n.libro, conPropina ? 'CONC-A' : 'CONC-B');
    if (conPropina) await revisar(tx, [v.id]);
    const res = await confirmar(tx, n, FECHA(26));
    return { n, v, res };
  });
  // Dos correcciones simultáneas del mismo caso.
  {
    const { n, v } = await crear(true);
    const pv = await enBase((tx) => preview(tx, n, v.id, 'era_consumo'));
    const datos = datosCorreccion(n, v.id, 'era_consumo', pv.huella);
    let soltar!: () => void; const listo = new Promise<void>((r) => { soltar = r; });
    const p1 = enBase(async (tx) => {
      await persona(tx); const r = await comando(tx, 'corregir_propina_fudo', datos, randomUUID()); soltar(); await dormir(250); return r;
    });
    await listo;
    const p2 = enBase((tx) => comando(tx, 'corregir_propina_fudo', datos, randomUUID()));
    const resultados = await Promise.allSettled([p1, p2]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rechazo = resultados.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rechazo.reason).toMatchObject({ code: 'FZ409', constraint_name: 'propina_fudo_caso_ya_corregido' });
    expect((await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.correcciones_propina where libro_id = ${n.libro}`))[0].n).toBe(1);
  }
  // Dos deshacer simultáneos de la misma corrección.
  {
    const { n, v } = await crear(false);
    const pv = await enBase((tx) => preview(tx, n, v.id, 'incluia_propina', { importe: '20000' }));
    const r = await enBase((tx) => corregir(tx, n, v.id, 'incluia_propina', pv.huella, { importe_centavos: '20000' }));
    const pvU = await enBase((tx) => preview(tx, n, v.id, 'deshacer', { correccion: r.id }));
    const datos = datosCorreccion(n, v.id, 'deshacer', pvU.huella, { correccion_id: r.id });
    let soltar!: () => void; const listo = new Promise<void>((res) => { soltar = res; });
    const p1 = enBase(async (tx) => { await persona(tx); const x = await comando(tx, 'corregir_propina_fudo', datos, randomUUID()); soltar(); await dormir(250); return x; });
    await listo;
    const p2 = enBase((tx) => comando(tx, 'corregir_propina_fudo', datos, randomUUID()));
    const resultados = await Promise.allSettled([p1, p2]);
    expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rechazo = resultados.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rechazo.reason).toMatchObject({ code: 'FZ409', constraint_name: 'propina_fudo_ya_deshecha' });
    expect((await conPostgres((bd) => bd<{ n: number }[]>`select count(*)::int as n from public.correcciones_propina where libro_id = ${n.libro} and anterior_id = ${r.id}`))[0].n).toBe(1);
  }
  // Corrección contra reversa del resumen, en paralelo: la corrección gana y la reversa queda rechazada sin deadlock.
  {
    const { n, v, res } = await crear(false);
    const pv = await enBase((tx) => preview(tx, n, v.id, 'incluia_propina', { importe: '20000' }));
    const datos = datosCorreccion(n, v.id, 'incluia_propina', pv.huella, { importe_centavos: '20000' });
    let soltar!: () => void; const listo = new Promise<void>((r) => { soltar = r; });
    const p1 = enBase(async (tx) => { await persona(tx); const r = await comando(tx, 'corregir_propina_fudo', datos, randomUUID()); soltar(); await dormir(250); return r; });
    await listo;
    const p2 = enBase(async (tx) => {
      await comoAprobadorSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'app' });
      return tx`select public.revertir_resumen_ventas_fudo(${randomUUID()}::uuid, ${res.asiento_id}::uuid, ${FECHA(26)}::date, null)`;
    });
    const resultados = await Promise.allSettled([p1, p2]);
    expect(resultados[0].status).toBe('fulfilled');
    const rechazo = resultados[1] as PromiseRejectedResult;
    expect(rechazo.status).toBe('rejected');
    expect(rechazo.reason).toMatchObject({ constraint_name: 'resumen_fudo_con_correccion_propina' });
  }
  // Control negativo de la revalidación del reintento: sin libro visible no devuelve la respuesta guardada.
  await enTransaccionDePrueba(async (tx) => {
    const duena = await entrar(`duena-ctrl-385-${randomUUID()}@example.com`, true);
    const n = await preparar(tx, duena.id);
    await importar(tx, n.libro, [{ fecha: FECHA(27), id: 'CTRL', medio: 'QR', importe: '100000' }], duena.id);
    const v = await propuesta(tx, n.libro, 'CTRL'); await confirmar(tx, n, FECHA(27));
    const pv = await preview(tx, n, v.id, 'incluia_propina', { importe: '10000' }, duena.id);
    const clave = randomUUID(); const datos = datosCorreccion(n, v.id, 'incluia_propina', pv.huella, { importe_centavos: '10000' });
    await comando(tx, 'corregir_propina_fudo', datos, clave, duena.id);
    await tx`reset role`;
    await tx`delete from public.membresias where sujeto_id = ${n.sujeto} and usuario_id = ${duena.id}`;
    await rechaza(tx, (sp) => comando(sp, 'corregir_propina_fudo', datos, clave, duena.id), { code: 'P0002' });
  });
});

test('control negativo · el resumen con corrección vigente no se revierte si se saca el bloqueo', async () => {
  const probar = async (tx: Tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [{ fecha: FECHA(28), id: 'REVC', medio: 'QR', importe: '100000' }]);
    const v = await propuesta(tx, n.libro, 'REVC');
    const res = await confirmar(tx, n, FECHA(28));
    const pv = await preview(tx, n, v.id, 'incluia_propina', { importe: '10000' });
    await corregir(tx, n, v.id, 'incluia_propina', pv.huella, { importe_centavos: '10000' });
    await comoAprobadorSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'app' });
    await rechaza(tx, (sp) => sp`select public.revertir_resumen_ventas_fudo(${randomUUID()}::uuid, ${res.asiento_id}::uuid, ${FECHA(28)}::date, null)`,
      { constraint_name: 'resumen_fudo_con_correccion_propina' });
  };
  await conControl(probar, 'public.revertir_resumen_ventas_fudo(uuid,uuid,date,text)',
    "raise sqlstate 'FZ409' using constraint = 'resumen_fudo_con_correccion_propina',\n      message = 'El resumen tiene una corrección de propina vigente: deshacela antes de revertir el resumen.';", 'null;');
});

test('control negativo · el reintento de corregir_propina_fudo revalida libro y permiso', async () => {
  const probar = async (tx: Tx) => {
    const n = await preparar(tx);
    await importar(tx, n.libro, [{ fecha: FECHA(29), id: 'REINT-CTRL', medio: 'QR', importe: '100000' }]);
    const v = await propuesta(tx, n.libro, 'REINT-CTRL'); await confirmar(tx, n, FECHA(29));
    const pv = await preview(tx, n, v.id, 'incluia_propina', { importe: '10000' });
    const clave = randomUUID(); const datos = datosCorreccion(n, v.id, 'incluia_propina', pv.huella, { importe_centavos: '10000' });
    await comando(tx, 'corregir_propina_fudo', datos, clave, n.persona);
    await tx`reset role`;
    await tx`update public.membresias set rol = 'lectura', especialidad = null, permisos = array['ver'] where sujeto_id = ${n.sujeto} and usuario_id = ${titular.id}`;
    await rechaza(tx, (sp) => comando(sp, 'corregir_propina_fudo', datos, clave, n.persona), { code: '42501', constraint_name: 'propuestas_permiso_confirmar' });
  };
  await conControl(probar, 'public.ejecutar_comando(uuid,text,jsonb)',
    "if p_operacion in ('corregir_propina_mp', 'corregir_propina_fudo') then", "if p_operacion = 'corregir_propina_mp' then");
});

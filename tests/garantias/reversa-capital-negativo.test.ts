// #401-A · Con apertura negativa se puede revertir lo que se cargó en Capital, sin habilitar ninguna devolución. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { consultarMisFinanzas, ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Bd = TransaccionPrueba;
type Operacion = Parameters<typeof ejecutarComando>[1];
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
type Respuesta = { id: string; libro_id: string; asiento_negocio_id: string; asiento_personal_id: string };

const HOY = '2026-09-20';
const CAJA = '1.1.01.01', PROVEEDORES = '2.1.01.01', CAPITAL = '3.1.01', VENTAS = '4.1.01';
const $ = (pesos: number) => String(pesos * 100);
/** Caja 200.000: con proveedores por 270.000 el capital del inicio es −70.000. */
const apertura = (proveedores = 270_000) => ({ fecha_arranque: '2026-09-16', confirma_condicion_desde_arranque: true,
  saldos: [{ fila: 'caja', centavos: $(200_000) }], otras: [{ cuenta_codigo: PROVEEDORES, centavos: $(proveedores) }] });

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-401-${randomUUID()}@example.com`, true);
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

const DISPONIBLES = 'finperz_privado.disponibles_negocio_para_retiro(uuid,uuid,uuid)';
const PARA_REVERSA = 'finperz_privado.disponibles_para_reversa(uuid)';
const PROTEGER = 'finperz_privado.proteger_reversa_saldo_espejo()';
const REGISTRAR = 'finperz_privado.registrar_operacion_vinculada(jsonb,text,text)';
const CONFIRMAR = 'finperz_privado.confirmar_propuesta_personal(uuid,jsonb,text,text)';
const EXPLICAR = 'finperz_privado.explicar_tope_devolucion(uuid,bigint,bigint,bigint,uuid)';
const TITULAR = 'finperz_privado.es_persona_titular(uuid)';
const ESPERADO = 'finperz_privado.saldo_espejo_esperado(uuid,text)';
const PISO = 'greatest(-finperz_privado.capital_de_apertura(p_negocio_libro_id), 0)';
/** Control negativo 1: la reversa se vuelve a controlar con lo disponible para devolver. */
const comoAntes = (libro: string) => (tx: Bd) =>
  cambiar(tx, PROTEGER, `disponibles_para_reversa(${libro})`, `disponibles_negocio_para_retiro(${libro}, null, null)`);
const DEPENDEN = { code: 'FZ409', constraint_name: 'reversa_deja_inversion_negativa' };
const PASA = /instead of rejecting/;

const abrir = (tx: Bd, proveedores?: number) => pedir(tx, base, 'abrir_libro', { libro_id: base.libro, ...apertura(proveedores) });
const enCapital = (tx: Bd, pesos: number) => pedir(tx, base, 'registrar_asiento', { libro_id: base.libro, fecha: HOY, tipo: 'manual', motivo: 'Carga inventada',
  renglones: [{ cuenta_id: base.cuenta(pesos > 0 ? CAJA : CAPITAL), debe: $(Math.abs(pesos)) }, { cuenta_id: base.cuenta(pesos > 0 ? CAPITAL : CAJA), haber: $(Math.abs(pesos)) }] });
const vinculada = (tx: Bd, tipo: 'aporte' | 'retiro', pesos: number, m: Personal | null = null, quien: Persona = base, fecha = HOY) => pedir(tx, quien, 'registrar_operacion_vinculada', {
  tipo, negocio_libro_id: base.libro, cuenta_negocio_id: base.cuenta(CAJA), ...(m ? { cuenta_personal_id: m.efectivo } : {}), fecha, monto_centavos: $(pesos) });
const revertir = (tx: Bd, id: string) => pedir(tx, base, 'revertir_asiento', { asiento_id: id, fecha: HOY, motivo: 'Carga equivocada' });
const rechaza = (tx: Bd, hacer: (sp: Bd) => Promise<unknown>, error: object) => expect(tx.savepoint(hacer)).rejects.toMatchObject(error);
const demas = (message: string) => ({ code: 'FZ409', constraint_name: 'retiro_supera_inversion_disponible', message });
const saldo = async (tx: Bd, cuenta: string) => Number((await tx<{ s: string }[]>`
  select coalesce(sum(case c.naturaleza when 'deudora' then r.debe - r.haber else r.haber - r.debe end), 0)::text as s
  from public.renglones r join public.cuentas c on c.id = r.cuenta_id where c.id = ${cuenta}`)[0].s) / 100;
const disponible = async (tx: Bd) => Number((await tx<{ d: string }[]>`
  select inversion_disponible::text as d from finperz_privado.disponibles_negocio_para_retiro(${base.libro}, null, null)`)[0].d) / 100;
const sumarContador = (tx: Bd) => tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
  values (${base.sujeto}, ${contador.sesion.id}, 'profesional', 'contador', ${['ver', 'confirmar_propuestas']})`;
const puesta = async (tx: Bd, quien: Persona, contexto: Parameters<typeof comoUsuarioSQL>[2] = { actor_tipo: 'persona', canal: 'app' }, aal?: string) => {
  await comoUsuarioSQL(tx, quien.sesion.id, contexto, aal);
  const [{ p }] = await tx<{ p: string | null }[]>`select public.inversion_puesta_personal(${base.libro}::uuid)::text as p`;
  await tx`reset role`;
  return p;
};
const causas = async (tx: Bd) => {
  await comoUsuarioSQL(tx, base.sesion.id, { actor_tipo: 'persona', canal: 'app' });
  const [{ vista }] = await tx<{ vista: { cuentas: object[] } }[]>`select public.consultar_descalce_espejo(${base.libro}::uuid) as vista`;
  await tx`reset role`;
  return vista.cuentas;
};

/** Queda siempre sin abrir: las pruebas que lo usan deshacen todo. */
let base: Negocio, ajeno: Negocio, contador: Persona;
beforeAll(async () => {
  await prepararMotor();
  base = await negocio();
  ajeno = await negocio();
  contador = await nueva('contador');
  await operar(contador, 'responder_vos', { nombre: 'Profesional Ejemplo', profesionales: [] });
}, 60_000);
afterAll(liberarMotor);

test('caso 1 · apertura −70.000 y 5.000 cargados a mano en Capital: se revierte y los dos libros vuelven a cruzar', async () => {
  await falsoSinProteccion(async (tx) => {
    await personal(tx, base);
    await abrir(tx);
    const { id } = await enCapital(tx, 5_000);
    expect(await causas(tx)).toMatchObject([{ causa: 'C' }]);
    await revertir(tx, id);
    expect([await saldo(tx, base.cuenta(CAPITAL)), await causas(tx)]).toEqual([-70_000, []]);
  }, comoAntes('new.libro_id'), /hay retiros o devoluciones posteriores/);
}, 60_000);

test('caso 2 · con un aporte anterior de 40.000 que no entró, la reversa deja solo esa diferencia para corregir', async () => {
  await falsoSinProteccion(async (tx) => {
    await fijarHoy(tx, HOY);
    await abrir(tx);
    await vinculada(tx, 'aporte', 40_000, null, base, '2026-09-17');
    // «Mis finanzas» se activó antes de #372, cuando la apertura negativa se comía el aporte.
    const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${ESPERADO}::regprocedure) as def`;
    await cambiar(tx, ESPERADO, PISO, '0');
    const m = await personal(tx, base, true);
    await tx.unsafe(def);
    const { id } = await enCapital(tx, 5_000);
    expect(await causas(tx)).toMatchObject([{ causa: 'C' }]);
    await revertir(tx, id);
    expect(await saldo(tx, m.inversion)).toBe(0);
    expect(await causas(tx)).toMatchObject([{ antes_centavos: '0', despues_centavos: $(40_000), causa: 'B', se_puede_corregir: true }]);
  }, comoAntes('new.libro_id'), /hay retiros o devoluciones posteriores/);
}, 60_000);

test('casos 3 y 4 · el aporte vinculado de 40.000 sin devoluciones se revierte en los dos libros, y antes no se puede devolver nada', async () => {
  const comprobar = async (tx: Bd) => {
    const m = await personal(tx, base);
    await abrir(tx);
    const aporte = await vinculada(tx, 'aporte', 40_000, m);
    expect([await disponible(tx), await saldo(tx, m.inversion)], 'disponible para devolver').toEqual([0, 40_000]);
    await rechaza(tx, (sp) => vinculada(sp, 'retiro', 40_000, m), demas('Te quedan puestos $ 40.000,00. Hoy no podés pedir devolución porque el negocio arrancó debiendo más de lo que tenía.'));
    await revertir(tx, aporte.asiento_negocio_id);
    await revertir(tx, aporte.asiento_personal_id);
    expect(await Promise.all([base.cuenta(CAPITAL), m.inversion, m.efectivo].map((c) => saldo(tx, c)))).toEqual([-70_000, 0, 100_000]);
    expect(await causas(tx)).toEqual([]);
  };
  await falsoSinProteccion(comprobar, comoAntes('v_op.negocio_libro_id'), /hay retiros o devoluciones posteriores/);
  // Control negativo 4: con el piso en lo disponible se habilitaría devolver los 40.000.
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, DISPONIBLES, 'inversion_negocio_disponible := greatest(v_inv_neg, 0);',
    `inversion_negocio_disponible := greatest(v_inv_neg + ${PISO}, 0);`), /disponible para devolver/);
}, 60_000);

test('caso 5 · con 30.000 ya devueltos, el aporte de 40.000 no se revierte hasta revertir la devolución', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await abrir(tx);
    await vinculada(tx, 'aporte', 60_000, m);
    const segundo = await vinculada(tx, 'aporte', 40_000, m);
    const retiro = await vinculada(tx, 'retiro', 30_000, m);
    await rechaza(tx, (sp) => revertir(sp, segundo.asiento_negocio_id), DEPENDEN);
    await revertir(tx, retiro.asiento_negocio_id);
    await revertir(tx, segundo.asiento_negocio_id);
    expect(await saldo(tx, base.cuenta(CAPITAL))).toBe(-10_000);
  }, (tx) => cambiar(tx, PARA_REVERSA, 'ov.monto_devolucion_centavos > 0', 'false'), PASA);
}, 60_000);

test('caso 6 · con apertura positiva la reversa y el rechazo del retiro quedan como estaban', async () => {
  await falsoSinProteccion(async (tx) => {
    await fijarHoy(tx, HOY);
    await abrir(tx, 190_000);
    const aporte = await vinculada(tx, 'aporte', 40_000);
    const baja = await enCapital(tx, -20_000);
    const [iguales] = await tx`select (select to_jsonb(d) from finperz_privado.disponibles_negocio_para_retiro(${base.libro}, null, null) d)
      = (select to_jsonb(d) from finperz_privado.disponibles_para_reversa(${base.libro}) d) as si`;
    expect([iguales.si, await disponible(tx)]).toEqual([true, 30_000]);
    await rechaza(tx, (sp) => revertir(sp, aporte.asiento_negocio_id), DEPENDEN);
    await rechaza(tx, (sp) => vinculada(sp, 'retiro', 40_000), demas('La devolución supera tu inversión disponible ($ 30.000,00): la inversión no puede quedar negativa.'));
    await revertir(tx, baja.id);
    await revertir(tx, aporte.asiento_negocio_id);
    expect(await disponible(tx)).toBe(10_000);
  }, (tx) => cambiar(tx, EXPLICAR, 'or finperz_privado.capital_de_apertura(p_negocio_libro_id) >= 0', ''), /to match object/);
}, 60_000);

test('caso 7 · con 5.000 menos cargados a mano, revertir el aporte de 40.000 dejaría la inversión bajo cero: rechaza', async () => {
  const comprobar = async (tx: Bd, m: Personal | null) => {
    await abrir(tx);
    const aporte = await vinculada(tx, 'aporte', 40_000, m);
    await enCapital(tx, -5_000);
    await rechaza(tx, (sp) => revertir(sp, aporte.asiento_negocio_id), DEPENDEN);
  };
  // Sin «Mis finanzas» este es el único control. Control negativo 3: el piso sobre lo ya recortado en cero.
  await falsoSinProteccion(async (tx) => { await fijarHoy(tx, HOY); await comprobar(tx, null); }, (tx) => cambiar(tx, PARA_REVERSA,
    'greatest(finperz_privado.inversion_puesta(p_negocio_libro_id), 0)', `d.inversion_negocio_disponible + ${PISO}`), PASA);
  await enTransaccionDePrueba(async (tx) => comprobar(tx, await personal(tx, base)));
}, 60_000);

test('caso 8 · la carga que ya entró en el saldo inicial de «Mis finanzas» sigue sin reversa', async () => {
  await falsoSinProteccion(async (tx) => {
    await fijarHoy(tx, HOY);
    await abrir(tx);
    const { id } = await enCapital(tx, 5_000);
    const m = await personal(tx, base, true);
    expect(await saldo(tx, m.inversion)).toBe(5_000);
    await rechaza(tx, (sp) => revertir(sp, id), { code: 'FZ409', constraint_name: 'capital_manual_en_apertura_sin_reversa' });
  }, (tx) => cambiar(tx, PROTEGER, "ae.rol_espejo = 'inversion_negocios'", 'false'), PASA);
}, 60_000);

test('devolución en parte: dice cuánto puso y hasta cuánto puede pedir, y solo se lo cuenta a la persona titular', async () => {
  const comprobar = async (tx: Bd) => {
    await fijarHoy(tx, HOY);
    await abrir(tx);
    await vinculada(tx, 'aporte', 100_000);
    await sumarContador(tx);
    expect([await puesta(tx, base), await puesta(tx, contador), await puesta(tx, ajeno)], 'lectura').toEqual([$(100_000), null, null]);
    await rechaza(tx, (sp) => vinculada(sp, 'retiro', 40_000), demas('Te quedan puestos $ 100.000,00. Hoy podés pedir hasta $ 30.000,00 porque el negocio arrancó debiendo más de lo que tenía.'));
    await rechaza(tx, (sp) => vinculada(sp, 'retiro', 40_000, null, contador), demas('La devolución supera tu inversión disponible ($ 30.000,00): la inversión no puede quedar negativa.'));
    // Lo permitido se sigue aceptando; después cuenta lo que le queda puesto.
    await vinculada(tx, 'retiro', 30_000);
    await rechaza(tx, (sp) => vinculada(sp, 'retiro', 1), demas('Te quedan puestos $ 70.000,00. Hoy no podés pedir devolución porque el negocio arrancó debiendo más de lo que tenía.'));
    // Una baja a mano mayor que lo puesto no se informa en negativo.
    await enCapital(tx, -80_000);
    expect(await puesta(tx, base), 'piso').toBe('0');
  };
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, EXPLICAR, 'or not finperz_privado.es_persona_titular(p_negocio_libro_id)', ''), /to match object/);
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, 'public.inversion_puesta_personal(uuid)', 'and finperz_privado.es_persona_titular(l.id)', ''), /lectura/);
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, 'public.inversion_puesta_personal(uuid)',
    'greatest(finperz_privado.inversion_puesta(l.id), 0)', 'finperz_privado.inversion_puesta(l.id)'), /piso/);
}, 60_000);

const tope = (puesto: string, hasta: string) => demas(`Te quedan puestos $ ${puesto}. Hoy podés pedir hasta $ ${hasta} porque el negocio arrancó debiendo más de lo que tenía.`);
const FALTA_GANANCIA = { code: 'FZ409', constraint_name: 'retiro_supera_ganancia_disponible' };
const retiro = (tx: Bd, ganancia: number, devolucion: number, m: Personal | null = null, quien: Persona = base) => pedir(tx, quien, 'registrar_operacion_vinculada', {
  tipo: 'retiro', negocio_libro_id: base.libro, cuenta_negocio_id: base.cuenta(CAJA), ...(m ? { cuenta_personal_id: m.efectivo } : {}), fecha: HOY,
  monto_centavos: $(ganancia + devolucion), monto_ganancia_centavos: $(ganancia), monto_devolucion_centavos: $(devolucion) });
const vender = (tx: Bd, pesos: number) => pedir(tx, base, 'registrar_asiento', { libro_id: base.libro, fecha: HOY, tipo: 'manual', motivo: 'Venta inventada',
  renglones: [{ cuenta_id: base.cuenta(CAJA), debe: $(pesos) }, { cuenta_id: base.cuenta(VENTAS), haber: $(pesos) }] });
/** Un retiro que cargó el contador y espera a la persona titular; devuelve cómo confirmarlo con otro reparto. */
async function pendiente(tx: Bd, m: Personal, ganancia: number, devolucion: number) {
  await retiro(tx, ganancia, devolucion, null, contador);
  const [{ id }] = await tx<{ id: string }[]>`select id from public.propuestas_personales where libro_id = ${m.libro}
    and tipo_movimiento = 'retiro_espejo' and estado = 'pendiente'`;
  return (sp: Bd, g = ganancia, d = devolucion) => pedir(sp, base, 'confirmar_propuesta_personal', { libro_id: m.libro, propuesta_id: id,
    cuenta_personal_id: m.efectivo, monto_ganancia_centavos: $(g), monto_devolucion_centavos: $(d) });
}

test('los importes son solo para la persona titular: ni la IA, ni un proceso, ni otro dueño, ni sin segundo factor', async () => {
  const preparar = async (tx: Bd) => { await fijarHoy(tx, HOY); await abrir(tx); await vinculada(tx, 'aporte', 100_000); };
  const deIA = async (tx: Bd) => {
    // Una credencial vigente del negocio, creada como la crea la app.
    await comoUsuarioSQL(tx, base.sesion.id, { actor_tipo: 'persona', canal: 'app' });
    await tx`reset role`;
    const [{ respuesta }] = await tx<{ respuesta: { id: string; agente_id: string } }[]>`select respuesta from public.crear_credencial_mcp(
      ${randomUUID()}::uuid, ${base.sujeto}::uuid, 'Asistente Ejemplo', 1, ${(randomUUID() + randomUUID()).replaceAll('-', '')})`;
    return puesta(tx, base, { actor_tipo: 'ia', canal: 'mcp', credencial_id: respuesta.id, agente_id: respuesta.agente_id });
  };
  const otroDueno = async (tx: Bd) => {
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${base.sujeto}, ${ajeno.sesion.id}, 'dueño', ${['ver', 'confirmar_propuestas', 'aprobar_cierre']})`;
    await rechaza(tx, (sp) => vinculada(sp, 'retiro', 40_000, null, ajeno), demas('La devolución supera tu inversión disponible ($ 30.000,00): la inversión no puede quedar negativa.'));
    return puesta(tx, ajeno);
  };
  const sociedad = async (tx: Bd) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.sujetos set tipo = 'persona_juridica', cuit = '30712345671' where id = ${base.sujeto}`;
    await tx`set local session_replication_role = origin`;
    return puesta(tx, base);
  };
  const ACTOR = "coalesce(auth.jwt()->>'actor_tipo' = 'persona', false)";
  for (const [leer, regla, otra] of [
    [deIA, ACTOR, 'true'],
    [(tx: Bd) => puesta(tx, base, { actor_tipo: 'proceso', canal: 'tarea_programada' }), ACTOR, 'true'],
    [otroDueno, 'and s.titular_id = auth.uid()', ''],
    [sociedad, "and s.tipo = 'persona_humana'", ''],
    [(tx: Bd) => puesta(tx, base, undefined, 'aal1'), 'and public.es_dueno(s.id)', ''],
  ] as const) await falsoSinProteccion(async (tx) => {
    await preparar(tx);
    expect(await puesta(tx, base)).toBe($(100_000));
    expect(await leer(tx), 'solo titular').toBeNull();
  }, (tx) => cambiar(tx, TITULAR, regla, otra), /solo titular|to match object/);
}, 90_000);

test('confirmar un retiro pendiente: el rechazo explica lo mismo y no cuenta como devuelto lo que se está confirmando', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await abrir(tx);
    await sumarContador(tx);
    await vinculada(tx, 'aporte', 100_000, m);
    const confirmar = await pendiente(tx, m, 0, 30_000);
    // Los dos importes del mensaje dejan afuera el retiro que se confirma: 100.000 puestos y 30.000 de tope.
    const [importes] = await tx`select finperz_privado.inversion_puesta(${base.libro}, ov.id)::text as puesto,
        (finperz_privado.disponibles_negocio_para_retiro(${base.libro}, ${m.libro}, ov.id)).inversion_disponible::text as tope
      from public.operaciones_vinculadas ov where ov.negocio_libro_id = ${base.libro} and ov.tipo = 'retiro'`;
    expect(importes).toEqual({ puesto: $(100_000), tope: $(30_000) });
    await enCapital(tx, -5_000);
    await rechaza(tx, confirmar, tope('95.000,00', '25.000,00'));
    // Con 5.000 de ganancia el resto entra justo, y se confirma.
    await vender(tx, 5_000);
    await confirmar(tx, 5_000, 25_000);
    expect(await disponible(tx)).toBe(0);
  }, (tx) => cambiar(tx, CONFIRMAR, 'v_disp.inversion_negocio_disponible, v_op.id)', 'v_disp.inversion_negocio_disponible)'), /to match object/);
}, 60_000);

test('si lo que sobra es ganancia, contesta el control de la ganancia, al registrar y al confirmar', async () => {
  const comprobar = async (tx: Bd) => {
    const m = await personal(tx, base);
    await abrir(tx);
    await sumarContador(tx);
    await vinculada(tx, 'aporte', 100_000, m);
    await vender(tx, 20_000);
    // Las dos partes se pasan: 20.000 de ganancia y 30.000 de devolución disponibles.
    await rechaza(tx, (sp) => retiro(sp, 20_001, 30_001, m), FALTA_GANANCIA);
    const confirmar = await pendiente(tx, m, 20_000, 30_000);
    await enCapital(tx, -25_000);
    await rechaza(tx, (sp) => confirmar(sp, 25_000, 25_000), FALTA_GANANCIA);
  };
  for (const firma of [REGISTRAR, CONFIRMAR])
    await falsoSinProteccion(comprobar, (tx) => cambiar(tx, firma, 'if v_ganancia <= v_disp.ganancia_disponible then', 'if true then'), /to match object/);
}, 60_000);

test('si lo que limita es el saldo de «Mis finanzas», el rechazo es el de siempre, al registrar y al confirmar', async () => {
  const DE_SIEMPRE = demas('La devolución supera tu inversión disponible ($ 0,00): la inversión no puede quedar negativa.');
  const caminos: ((tx: Bd, m: Personal) => Promise<unknown>)[] = [
    (tx, m) => rechaza(tx, (sp) => retiro(sp, 0, 10_000, m), DE_SIEMPRE),
    async (tx, m) => rechaza(tx, await pendiente(tx, m, 0, 10_000), DE_SIEMPRE),
  ];
  for (const camino of caminos) await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await abrir(tx);
    await sumarContador(tx);
    // El aporte que cargó el contador todavía no se confirmó: el negocio lo tiene, «Mis finanzas» no.
    await vinculada(tx, 'aporte', 100_000, null, contador);
    await camino(tx, m);
  }, (tx) => cambiar(tx, EXPLICAR, 'or p_disponible <> p_disponible_negocio', ''), /to match object/);
}, 60_000);

test('«Mis finanzas» informa lo puesto solo si el negocio arrancó en negativo', async () => {
  for (const [proveedores, puesta] of [[270_000, $(40_000)], [190_000, null]] as const) {
    const n = await negocio();
    await operar(n, 'abrir_libro', { libro_id: n.libro, ...apertura(proveedores) });
    await operar(n, 'registrar_operacion_vinculada', { tipo: 'aporte', negocio_libro_id: n.libro, cuenta_negocio_id: n.cuenta(CAJA), fecha: HOY, monto_centavos: $(40_000) });
    await operar(n, 'inicializar_mis_finanzas', {});
    expect((await consultarMisFinanzas(n.actor)).negocios_vinculados).toMatchObject([{ libro_id: n.libro, inversion_puesta_centavos: puesta }]);
  }
}, 60_000);

// #351 (parte 3 de #329) · «Mis finanzas» se ajusta en la misma operación que cambia los saldos iniciales. Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as cotizar } from '../../apps/web/app/api/v1/sujetos/[id]/cotizaciones/route';
import { consultarInicioNegocio, consultarMenuEmpresa, ejecutarComando, previsualizarCambioInicio, UsuarioAutenticado } from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Bd = TransaccionPrueba;
type Operacion = Parameters<typeof ejecutarComando>[1];
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
type Vista = Awaited<ReturnType<typeof previsualizarCambioInicio>>;

const VIEJA = '2026-09-16', NUEVA = '2026-09-01', FIN = '2027-12-31';
const CAJA = '1.1.01.01', BANCO = '1.1.01.03', USD = '1.1.01.50', STOCK = '1.1.06.01', PRESTADO = '1.1.04';
const PROVEEDORES = '2.1.01.01', DEUDA = '2.1.06.03', CAPITAL = '3.1.01', RETIROS = '3.1.02.01', VENTAS = '4.1.01', GASTO = '5.3.02';
const $ = (pesos: number) => String(pesos * 100);
const stockDe = (pesos: number) => ({ modo: 'total', total_centavos: $(pesos) });
const DESPUES = { modo: 'despues' };

// Ejemplo 20 del Experto Contable.
const aperturaVieja = {
  fecha_arranque: VIEJA, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: $(80_000) }],
  otras: [{ cuenta_codigo: BANCO, centavos: $(200_000) }, { cuenta_codigo: USD, centavos: $(100) }],
};
const cambio = {
  fecha_arranque: NUEVA, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: $(30_000) }],
  otras: [{ cuenta_codigo: BANCO, centavos: $(260_000) }, { cuenta_codigo: USD, centavos: $(100) }, { cuenta_codigo: PROVEEDORES, centavos: $(60_000) }],
  stock: stockDe(35_000) as object,
};
/** El mismo cambio con otra caja: el capital nuevo es 337.000 + caja. */
const conCaja = (pesos: number) => ({ ...cambio, saldos: [{ fila: 'caja', centavos: $(pesos) }] });
/** Capital nuevo chico: solo caja. */
const soloCaja = (pesos: number) => ({ ...conCaja(pesos), stock: stockDe(0), otras: [{ cuenta_codigo: BANCO, centavos: '0' }, { cuenta_codigo: USD, centavos: '0' }] });

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-351-${randomUUID()}@example.com`, true);
  return { sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
}
const operar = (p: Persona, op: Operacion, datos: object) => ejecutarComando(p.actor, op, randomUUID(), datos) as Promise<Record<string, string>>;

/** Negocio con el libro abierto el 16/09, sin «Mis finanzas». */
async function negocio({ stock = stockDe(30_000) as object, apertura = aperturaVieja as object | null } = {}) {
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
  const [{ id }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro_id} and codigo = '1.1.01'`);
  expect(await operar(p, 'crear_cuenta', { cuenta_id: id, nombre: 'Dólares en efectivo', moneda: 'USD' })).toMatchObject({ codigo: USD });
  await conPostgres((bd) => bd`update public.condiciones_fiscales f set desde = '2026-09-10' from public.sujetos s
    where s.id = ${sujeto_id} and f.contribuyente_id = s.contribuyente_id`);
  for (const [fecha, valor] of [['2026-09-15', '1040'], ['2026-08-31', '1020']]) {
    await conEstado(cotizar(solicitud(p.sesion.token, `/sujetos/${sujeto_id}/cotizaciones`, 'POST', { origen: 'manual', valor, fecha }), contexto(sujeto_id)), 200);
  }
  await operar(p, 'guardar_stock_inicial', { libro_id, ...stock });
  if (apertura) await operar(p, 'abrir_libro', { libro_id, ...apertura });
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro_id}`);
  return { ...p, libro: libro_id, sujeto: sujeto_id, cuenta: (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id };
}
type Negocio = Awaited<ReturnType<typeof negocio>>;

/** Abre el libro como antes de #372: «Mis finanzas» no se entera. */
async function abrirSinAjuste(tx: Bd, n: Negocio, datos: object) {
  const actuales = await tx<{ def: string }[]>`select pg_get_functiondef(f::regprocedure) as def from unnest(array[${ABRIR}, ${VERIFICAR}]) f`;
  await cambiar(tx, ABRIR, AJUSTE_ABRIR, '');
  await cambiar(tx, VERIFICAR, 'if v_espejo.saldo <> v_espejo.esperado then', 'if false then');
  await abrir(tx, n, datos);
  for (const { def } of actuales) await tx.unsafe(def);
}
/** El comando directo en la base, con los controles del final de la transacción incluidos, como si se confirmara. */
async function pedir(tx: Bd, n: Persona, operacion: string, datos: object, clave: string = randomUUID()) {
  await comoUsuarioSQL(tx, n.sesion.id, { actor_tipo: 'persona', canal: 'app' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, string> & { mis_finanzas: Record<string, string | null>[] } }[]>`
    select respuesta from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
const adelantar = (tx: Bd, n: Negocio, datos: object = cambio, clave?: string) => pedir(tx, n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...datos }, clave);
const abrir = (tx: Bd, n: Negocio, datos: object, quien: Persona = n) => pedir(tx, quien, 'abrir_libro', { libro_id: n.libro, ...datos });
const cargarStock = (tx: Bd, n: Negocio, pesos = 35_000) => pedir(tx, n, 'guardar_stock_inicial', { libro_id: n.libro, ...stockDe(pesos) });
async function ver(tx: Bd, n: Persona & { libro: string }, datos: object = cambio, quien: Persona = n) {
  await comoUsuarioSQL(tx, quien.sesion.id, { actor_tipo: 'persona', canal: 'app' });
  const [{ vista }] = await tx<{ vista: Vista }[]>`select public.previsualizar_cambio_inicio(${n.libro}::uuid, ${JSON.stringify(datos)}::text::jsonb) as vista`;
  await tx`reset role`;
  return vista;
}
const fijarHoy = (tx: Bd, fecha: string) => tx.unsafe(`create or replace function finperz_privado.hoy_en_argentina() returns date
  language sql stable set search_path = '' as $f$ select date '${fecha}' $f$`);

/** «Mis finanzas» del ejemplo: inicia el 01/08 con efectivo y banco, y la inversión en el negocio entra el 20/09. */
async function personal(tx: Bd, n: Negocio) {
  const pasar = async (de: string, a: string) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.membresias set usuario_id = ${a} where sujeto_id = ${n.sujeto} and usuario_id = ${de}`;
    await tx`set local session_replication_role = origin`;
  };
  const nadie = randomUUID();
  await pasar(n.sesion.id, nadie);
  await fijarHoy(tx, '2026-08-01'); // El negocio todavía no es suyo: la inversión no entra.
  const { libro_id: libro } = await pedir(tx, n, 'inicializar_mis_finanzas', {});
  const { id: banco } = await pedir(tx, n, 'crear_cuenta_personal', { libro_id: libro, tipo_cuenta: 'bancos', nombre: 'Banco Ejemplo', moneda: 'ARS' });
  const cuenta = async (rol: string) => (await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro} and rol = ${rol}`)[0].id;
  const efectivo = await cuenta('efectivo_personal');
  await pedir(tx, n, 'registrar_saldos_iniciales_personales', { libro_id: libro,
    saldos: [{ cuenta_id: efectivo, monto_centavos: $(100_000) }, { cuenta_id: banco, monto_centavos: $(80_000) }] });
  await pasar(nadie, n.sesion.id);
  await fijarHoy(tx, '2026-09-20');
  await pedir(tx, n, 'inicializar_mis_finanzas', {});
  const espejo = async (rol: string) => (await tx<{ id: string }[]>`select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id
    where c.libro_id = ${libro} and c.negocio_id = ${n.sujeto} and p.rol = ${rol}`)[0].id;
  return {
    libro, efectivo, banco, patrimonio: await cuenta('patrimonio_inicial'), ganancias: await cuenta('ganancias_negocios'),
    inversion: await espejo('inversion_negocios'), prestamo: await espejo('prestamos_a_negocios'), deuda: await espejo('deudas_con_negocios'),
  };
}
type Personal = Awaited<ReturnType<typeof personal>>;

const saldo = async (tx: Bd, cuenta: string, al = FIN) => Number((await tx<{ s: string }[]>`
  select coalesce(sum(case c.naturaleza when 'deudora' then r.debe - r.haber else r.haber - r.debe end), 0)::text as s
  from public.renglones r join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id
  where c.id = ${cuenta} and a.fecha <= ${al}`)[0].s) / 100;
const ajustes = (tx: Bd, m: Personal) => tx<{ id: string; fecha: string; tipo: string; actor_tipo: string; aprobado_por: string | null; motivo: string; renglones: unknown }[]>`
  select a.id, a.fecha::text, a.tipo, a.actor_tipo, a.aprobado_por, a.motivo,
    (select jsonb_agg(jsonb_build_array(r.cuenta_id, (r.debe / 100)::int, (r.haber / 100)::int) order by r.orden) from public.renglones r where r.asiento_id = a.id) as renglones
  from public.asientos a where a.libro_id = ${m.libro} and a.motivo like 'Ajuste de %' order by a.numero`;
/** Todo lo escrito en los dos libros: sirve para probar «no escribió nada». */
const foto = async (tx: Bd, n: Negocio) => (await tx<{ todo: object }[]>`select jsonb_build_object(
  'libros', (select jsonb_agg(to_jsonb(l) order by l.id) from public.libros l where l.sujeto_id = any(s.ids)),
  'asientos', (select jsonb_agg(to_jsonb(a) order by a.id) from public.asientos a join public.libros l on l.id = a.libro_id where l.sujeto_id = any(s.ids)),
  'renglones', (select count(*) from public.renglones r join public.cuentas c on c.id = r.cuenta_id join public.libros l on l.id = c.libro_id where l.sujeto_id = any(s.ids)),
  'cuentas', (select count(*) from public.cuentas c join public.libros l on l.id = c.libro_id where l.sujeto_id = any(s.ids)),
  'stock', (select to_jsonb(x) from public.stock_inicial x where x.libro_id = ${n.libro}),
  'apertura', (select to_jsonb(x) from public.aperturas x where x.libro_id = ${n.libro}),
  'auditoria', (select count(*) from public.auditoria x where x.sujeto_id = any(s.ids))) as todo
  from (select array_agg(sujeto_id) as ids from public.membresias where usuario_id = ${n.sesion.id}) s`)[0].todo;
/** Rechaza el pedido y la vista previa con el mismo mensaje, sin escribir nada en ninguno de los dos libros. */
async function rechaza(tx: Bd, n: Negocio, datos: object, codigo: string, mensaje: string) {
  const antes = await foto(tx, n);
  await expect(tx.savepoint((sp) => adelantar(sp, n, datos))).rejects.toMatchObject({ code: 'FZ409', constraint_name: codigo, message: mensaje });
  expect(await ver(tx, n, datos)).toMatchObject({ puede_confirmar: false, mis_finanzas: [], bloqueos: [{ codigo, mensaje }] });
  expect(await foto(tx, n)).toEqual(antes);
}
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
const COMANDO = 'finperz_privado.adelantar_fecha_arranque(uuid,jsonb,text)';
const GUARDAR_STOCK = 'finperz_privado.guardar_stock_inicial(uuid,jsonb,text)';
const ABRIR = 'finperz_privado.abrir_libro(uuid,jsonb,text)';
const AJUSTAR = 'finperz_privado.ajustar_mis_finanzas(uuid,text[],text,text)';
const AJUSTE_ABRIR = "v_mis_finanzas := finperz_privado.ajustar_mis_finanzas(p_libro, array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios'], null, p_canal);";
const VERIFICAR = 'finperz_privado.verificar_espejo_ajustado()';
const REVISAR = 'finperz_privado.revisar_espejo(uuid,text[])';
const DESCALCES = 'finperz_privado.descalces_del_titular(uuid)';
const ESPERADO = 'finperz_privado.saldo_espejo_esperado(uuid,text)';
const PISO = 'finperz_privado.exigir_piso_del_titular(uuid)';
const AJUSTE_STOCK = "perform finperz_privado.ajustar_mis_finanzas(p_libro, array['inversion_negocios'], 'el stock inicial', p_canal);";
const AJUSTE = /'mis_finanzas', finperz_privado\.ajustar_mis_finanzas\([\s\S]*?p_canal\)/;
/** Saca el ajuste y el control final: queda como si la parte 3 no existiera. */
async function sinAjuste(tx: Bd) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${COMANDO}::regprocedure) as def`;
  expect(def).toMatch(AJUSTE);
  await tx.unsafe(def.replace(AJUSTE, "'mis_finanzas', '[]'::jsonb"));
  await cambiar(tx, VERIFICAR, 'if v_espejo.saldo <> v_espejo.esperado then', 'if false then');
}
const vinculada = (tx: Bd, n: Negocio, m: Personal, tipo: string, fecha: string, pesos: number, extra = {}) => pedir(tx, n, 'registrar_operacion_vinculada', {
  tipo, negocio_libro_id: n.libro, cuenta_negocio_id: n.cuenta(CAJA), cuenta_personal_id: m.efectivo, fecha, monto_centavos: $(pesos), ...extra });
const devolucion = (pesos: number) => ({ monto_ganancia_centavos: '0', monto_devolucion_centavos: $(pesos) });
const cerrarMes = (tx: Bd, n: Persona, libro: string, mes: string) => tx`
  insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
  values (${libro}, ${mes}, 'ok', ${n.sesion.id}, 'persona', 'app', ${n.sesion.id}, 'Titular Ejemplo', now())`;

const vender = (tx: Bd, n: Negocio, fecha: string, pesos: number) => pedir(tx, n, 'registrar_asiento', { libro_id: n.libro, fecha, tipo: 'manual', motivo: 'Venta inventada',
  renglones: [{ cuenta_id: n.cuenta(CAJA), debe: $(pesos) }, { cuenta_id: n.cuenta(VENTAS), haber: $(pesos) }] });

/** Queda siempre como recién abierto: las pruebas que lo usan deshacen todo. */
let base: Negocio;
let contador: Persona;
beforeAll(async () => { await prepararMotor(); [base, contador] = [await negocio(), await nueva('contador')]; await operar(contador, 'responder_vos', { nombre: 'Contador Ejemplo', profesionales: [] }); }, 60_000);
afterAll(liberarMotor);

test('ejemplo 20 completo: la inversión pasa de 414.000 a 367.000, los días 1 a 15 llegan a 407.000 y los dos libros cruzan', async () => {
  const comprobar = async (tx: Bd) => {
    const m = await personal(tx, base);
    const [efectivo, banco, inversion, patrimonio, ganancias] = [m.efectivo, m.banco, m.inversion, m.patrimonio, m.ganancias];
    const mios = async () => Promise.all([efectivo, banco, inversion, patrimonio, ganancias].map((c) => saldo(tx, c)));
    expect(await mios()).toEqual([100_000, 80_000, 414_000, 594_000, 0]);

    const antes = await foto(tx, base);
    const vista = await ver(tx, base);
    const esperado = { concepto: 'inversión', cuenta: 'Inversión en Café Ejemplo', antes_centavos: $(414_000), despues_centavos: $(367_000), fecha: '2026-09-20' };
    if (vista.mis_finanzas.length) expect(vista).toMatchObject({ puede_confirmar: true, bloqueos: [] });
    if (vista.mis_finanzas.length) expect(vista.mis_finanzas).toEqual([esperado]);
    expect(await foto(tx, base)).toEqual(antes);

    const hecho = await adelantar(tx, base);
    if (hecho.mis_finanzas.length) {
      expect(hecho.mis_finanzas).toMatchObject([esperado]);
      expect(await mios()).toEqual([100_000, 80_000, 367_000, 547_000, 0]);
      expect(await ajustes(tx, m)).toEqual([{ id: hecho.mis_finanzas[0].asiento_id, fecha: '2026-09-20', tipo: 'manual', actor_tipo: 'proceso', aprobado_por: null,
        motivo: 'Ajuste de inversión por cambio de fecha de inicio de Café Ejemplo', renglones: [[patrimonio, 47_000, 0], [inversion, 0, 47_000]] }]);
    }

    const asentar = (fecha: string, debe: string, haber: string, pesos: number) => pedir(tx, base, 'registrar_asiento', {
      libro_id: base.libro, fecha, tipo: 'manual', motivo: 'Movimiento inventado',
      renglones: [{ cuenta_id: base.cuenta(debe), debe: $(pesos) }, { cuenta_id: base.cuenta(haber), haber: $(pesos) }] });
    await asentar('2026-09-02', CAJA, VENTAS, 50_000);
    await asentar('2026-09-03', GASTO, CAJA, 20_000);
    await asentar('2026-09-04', PROVEEDORES, BANCO, 60_000);
    await vinculada(tx, base, m, 'aporte', '2026-09-05', 40_000);
    await vinculada(tx, base, m, 'retiro', '2026-09-10', 20_000, { monto_ganancia_centavos: $(20_000), monto_devolucion_centavos: '0' });
    const delNegocio = await Promise.all([CAJA, BANCO, PROVEEDORES, USD, STOCK, CAPITAL, RETIROS].map((c) => saldo(tx, base.cuenta(c), '2026-09-15')));
    expect(delNegocio.map(Math.abs)).toEqual([80_000, 200_000, 0, 102_000, 35_000, 407_000, 20_000]);
    expect(await mios()).toEqual([80_000, 80_000, 407_000, 547_000, 20_000]);
  };
  // Control negativo: sin el ajuste, la inversión queda en 454.000.
  await falsoSinProteccion(comprobar, sinAjuste, /454000/);
}, 60_000);

test('ejemplo 20 con el stock para después: el cambio ajusta 82.000 y cargar el stock lleva la inversión a 367.000', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    expect((await adelantar(tx, base, { ...cambio, stock: DESPUES })).mis_finanzas).toMatchObject([{ despues_centavos: $(332_000), fecha: '2026-09-20' }]);
    expect(await saldo(tx, m.inversion)).toBe(332_000);
    await cargarStock(tx, base);
    expect([await saldo(tx, m.inversion), await saldo(tx, m.patrimonio), await saldo(tx, m.efectivo), await saldo(tx, m.banco)]).toEqual([367_000, 547_000, 100_000, 80_000]);
    expect((await ajustes(tx, m)).map((a) => [a.fecha, a.motivo, a.renglones])).toEqual([
      ['2026-09-20', 'Ajuste de inversión por cambio de fecha de inicio de Café Ejemplo', [[m.patrimonio, 82_000, 0], [m.inversion, 0, 82_000]]],
      ['2026-09-20', 'Ajuste de inversión por el stock inicial de Café Ejemplo', [[m.inversion, 35_000, 0], [m.patrimonio, 0, 35_000]]],
    ]);
    // Volver a guardar el stock no se puede, y no deja otro ajuste.
    await expect(tx.savepoint((sp) => cargarStock(sp, base))).rejects.toThrow();
    expect(await ajustes(tx, m)).toHaveLength(2);
  }, (tx) => cambiar(tx, GUARDAR_STOCK, AJUSTE_STOCK, ''),
  /no quedaron iguales/);
}, 60_000);

test('el stock que quedó para después en la primera apertura también ajusta la inversión, todo o nada', async () => {
  const n = await negocio({ stock: DESPUES });
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, n);
    expect(await saldo(tx, m.inversion)).toBe(384_000);
    // Con la inversión descalzada no se escribe nada en ninguno de los dos libros.
    await tx.savepoint(async (sp) => {
      await descalzar(sp, n, m);
      const antes = await foto(sp, n);
      await expect(sp.savepoint((s) => cargarStock(s, n))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'espejo_descalzado' });
      expect(await foto(sp, n)).toEqual(antes);
      throw new Error('deshacer');
    }).catch((e: Error) => { if (e.message !== 'deshacer') throw e; });
    // Si falla el ajuste personal, el stock tampoco queda.
    const antes = await foto(tx, n);
    await expect(tx.savepoint(async (sp) => {
      await apagar(sp, m.patrimonio);
      await cargarStock(sp, n);
    })).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'espejo_sin_cuenta' });
    expect(await foto(tx, n)).toEqual(antes);
    await cargarStock(tx, n);
    expect([await saldo(tx, m.inversion), await saldo(tx, n.cuenta(CAPITAL))]).toEqual([419_000, 419_000]);
  }, (tx) => cambiar(tx, GUARDAR_STOCK, 'if v_bloqueo is not null then', 'if false then'), /instead of rejecting/);
}, 60_000);

async function apagar(tx: Bd, cuenta: string) {
  await tx`set local session_replication_role = replica`;
  await tx`update public.cuentas set activa = false where id = ${cuenta}`;
  await tx`set local session_replication_role = origin`;
}
/** Un asiento viejo que tocó la inversión sin pasar por el negocio. */
async function descalzar(tx: Bd, n: Negocio, m: Personal, alReves = false) {
  const [{ id }] = await tx<{ id: string }[]>`insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (${m.libro}, '2026-09-20', 'manual', 'Descalce inventado', ${n.sesion.id}, 'proceso', 'app') returning id`;
  await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values (${id}, 1, ${alReves ? m.patrimonio : m.inversion}, 100, 0, 'ARS'), (${id}, 2, ${alReves ? m.inversion : m.patrimonio}, 0, 100, 'ARS')`;
}

test('fecha: con septiembre personal cerrado va al 01/10; sin «Inversión inicial» va el inicio del negocio; el inicio personal no se mueve', async () => {
  const inicio = async (tx: Bd, libro: string) => (await tx<{ f: string }[]>`select fecha_arranque::text as f from public.libros where id = ${libro}`)[0].f;
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await cerrarMes(tx, base, m.libro, NUEVA);
    expect((await ver(tx, base)).mis_finanzas).toMatchObject([{ antes_centavos: $(414_000), despues_centavos: $(367_000), fecha: '2026-10-01' }]);
    await adelantar(tx, base);
    expect((await ajustes(tx, m)).map((a) => a.fecha)).toEqual(['2026-10-01']);
    expect([await saldo(tx, m.inversion, '2026-09-30'), await saldo(tx, m.inversion)]).toEqual([414_000, 367_000]);
    expect(await inicio(tx, m.libro)).toBe('2026-08-01');
  }, (tx) => cambiar(tx, 'finperz_privado.primera_fecha_abierta_personal(uuid,date)', 'and p.aprobado_por is not null', 'and false'), /expected \[\] to match object/);

  // Capital en cero al activar: no hubo asiento de «Inversión inicial».
  const vacio = await negocio({ stock: stockDe(0), apertura: { ...aperturaVieja, otras: [{ cuenta_codigo: PROVEEDORES, centavos: $(80_000) }] } });
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, vacio);
    expect(await saldo(tx, m.inversion)).toBe(0);
    await fijarHoy(tx, '2026-10-07');
    expect((await adelantar(tx, vacio)).mis_finanzas).toMatchObject([{ antes_centavos: '0', despues_centavos: $(367_000), fecha: NUEVA }]);
    expect(await inicio(tx, m.libro)).toBe('2026-08-01');
  });
}, 90_000);

test('sin diferencia no hay asiento; el préstamo se ajusta solo si cambió su saldo de apertura', async () => {
  const con = (b: typeof aperturaVieja | typeof cambio, deuda: number, prestado: number) => ({
    ...b, otras: [...b.otras, { cuenta_codigo: DEUDA, centavos: $(deuda) }, { cuenta_codigo: PRESTADO, centavos: $(prestado) }] });
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, base);
    // 337.000 + 77.000 de caja = los mismos 414.000 de antes.
    expect((await adelantar(tx, base, conCaja(77_000))).mis_finanzas).toEqual([
      { concepto: 'inversión', cuenta: 'Inversión en Café Ejemplo', antes_centavos: $(414_000), despues_centavos: $(414_000), fecha: null, asiento_id: null }]);
    expect(await ajustes(tx, m)).toEqual([]);
  });
  const n = await negocio({ apertura: con(aperturaVieja, 40_000, 25_000) });
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, n);
    const saldos = () => Promise.all([m.inversion, m.prestamo, m.deuda, m.efectivo, m.banco].map((c) => saldo(tx, c)));
    expect(await saldos()).toEqual([399_000, 40_000, 25_000, 100_000, 80_000]);
    await tx.savepoint(async (sp) => {
      // Solo cambia la inversión.
      expect((await adelantar(sp, n, con(cambio, 40_000, 25_000))).mis_finanzas.map((x) => x.concepto)).toEqual(['inversión']);
      throw new Error('deshacer');
    }).catch((e: Error) => { if (e.message !== 'deshacer') throw e; });
    expect((await adelantar(tx, n, con(cambio, 50_000, 10_000))).mis_finanzas).toMatchObject([
      { concepto: 'inversión', antes_centavos: $(399_000), despues_centavos: $(327_000), fecha: '2026-09-20' },
      { concepto: 'préstamo', antes_centavos: $(40_000), despues_centavos: $(50_000), fecha: '2026-09-20' },
      { concepto: 'deuda', antes_centavos: $(25_000), despues_centavos: $(10_000), fecha: '2026-09-20' }]);
    expect(await saldos()).toEqual([327_000, 50_000, 10_000, 100_000, 80_000]);
    expect((await ajustes(tx, m)).map((a) => a.renglones)).toEqual([
      [[m.patrimonio, 72_000, 0], [m.inversion, 0, 72_000]], [[m.prestamo, 10_000, 0], [m.patrimonio, 0, 10_000]], [[m.deuda, 15_000, 0], [m.patrimonio, 0, 15_000]]]);
  });
}, 90_000);

test('todo o nada: si falla el ajuste personal, el negocio tampoco cambia; con el control del final también en la vista previa', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, base);
    await apagar(tx, m.patrimonio);
    await rechaza(tx, base, cambio, 'espejo_sin_cuenta', 'No se puede actualizar «Mis finanzas» porque falta una cuenta activa de este negocio o Patrimonio inicial.');
  });
  // Si el ajuste saliera por otro importe, lo frena el control del final, y la vista previa lo dice antes.
  const final = async (tx: Bd) => {
    await personal(tx, base);
    await cambiar(tx, 'finperz_privado.ajustar_mis_finanzas(uuid,text[],text,text)', 'v_dif := v_espejo.esperado - v_espejo.saldo;', 'v_dif := v_espejo.esperado - v_espejo.saldo + 1;');
    await rechaza(tx, base, cambio, 'espejo_no_ajustado', 'No se pudo completar el cambio: los saldos iniciales no quedaron iguales en los dos libros.');
  };
  await falsoSinProteccion(final, (tx) => cambiar(tx, VERIFICAR, 'if v_espejo.saldo <> v_espejo.esperado then', 'if false then'), /instead of rejecting/);
  await falsoSinProteccion(final, (tx) => cambiar(tx, 'public.previsualizar_cambio_inicio(uuid,jsonb)', 'set constraints all immediate;', ''), /to match object \{ puede_confirmar: false/);
}, 60_000);

test('bloquea sin escribir nada si la inversión ya no coincidía antes', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await descalzar(tx, base, m);
    await rechaza(tx, base, cambio, 'espejo_descalzado',
      'Lo que figura en «Mis finanzas» ya no coincidía con este negocio. Revisá la inversión y los préstamos entre los dos antes de cambiar los saldos iniciales.');
  }, (tx) => cambiar(tx, REVISAR, 'when bool_or(e.saldo <> e.esperado) then', 'when false then'), /instead of rejecting/);
}, 60_000);

test('«Mis finanzas» activada antes de abrir: lo que nunca entró se confirma primero y después sigue; con algún movimiento sin coincidir, bloquea', async () => {
  const mensaje = 'Lo que figura en «Mis finanzas» ya no coincidía con este negocio. Revisá la inversión y los préstamos entre los dos antes de cambiar los saldos iniciales.';
  const n = await negocio({ apertura: null, stock: DESPUES });
  const con = (b: typeof aperturaVieja | typeof cambio) => ({ ...b, otras: [...b.otras, { cuenta_codigo: DEUDA, centavos: $(40_000) }] });
  /** Activa, abre y deja la inversión y el préstamo en cero, sin ningún asiento. */
  const preparar = async (tx: Bd) => {
    const m = await personal(tx, n);
    await abrirSinAjuste(tx, n, con(aperturaVieja));
    expect(await tx`select 1 from public.renglones where cuenta_id in (${m.inversion}, ${m.prestamo}, ${m.deuda})`).toEqual([]);
    return m;
  };
  const confirmar = async (tx: Bd) => {
    await comoUsuarioSQL(tx, n.sesion.id, { actor_tipo: 'persona', canal: 'app' });
    const [{ huella }] = await tx<{ huella: string }[]>`select public.consultar_descalce_espejo(${n.libro}::uuid)->>'huella' as huella`;
    await tx`reset role`;
    expect(await pedir(tx, n, 'corregir_descalce_espejo', { libro_id: n.libro, huella })).toMatchObject({ estado: 'corregido' });
  };
  const PENDIENTE = 'espejo_pendiente_confirmar', pendientes = 'Antes de cambiar el inicio, confirmá tu inversión y tu préstamo pendientes en Mis finanzas.';
  // Adelantar el inicio: primero frena; con la inversión y el préstamo confirmados, entra solo lo que cambia.
  const adelanta = async (tx: Bd) => {
    const m = await preparar(tx);
    await rechaza(tx, n, con(cambio), PENDIENTE, pendientes);
    await confirmar(tx);
    expect([await saldo(tx, m.inversion), await saldo(tx, m.prestamo)]).toEqual([344_000, 40_000]);
    const esperado = [{ concepto: 'inversión', antes_centavos: $(344_000), despues_centavos: $(327_000), fecha: VIEJA }];
    expect(await ver(tx, n, con(cambio))).toMatchObject({ puede_confirmar: true, bloqueos: [], mis_finanzas: esperado });
    expect((await adelantar(tx, n, con(cambio))).mis_finanzas).toMatchObject(esperado);
    expect(await Promise.all([m.inversion, m.prestamo, m.efectivo, m.banco].map((c) => saldo(tx, c)))).toEqual([327_000, 40_000, 100_000, 80_000]);
  };
  const literal = (tx: Bd) => cambiar(tx, REVISAR, "(d.v->>'puede_corregir')::boolean", 'false');
  await falsoSinProteccion(adelanta, literal, /to match object/);
  // Cargar el stock que quedó para después.
  await falsoSinProteccion(async (tx) => {
    const m = await preparar(tx);
    await expect(tx.savepoint((sp) => cargarStock(sp, n))).rejects.toMatchObject({ code: 'FZ409', constraint_name: PENDIENTE });
    await confirmar(tx);
    await cargarStock(tx, n);
    expect(await saldo(tx, m.inversion)).toBe(379_000);
    expect(await saldo(tx, n.cuenta(CAPITAL))).toBe(379_000);
  }, literal, /to match object/);

  const bloquea = async (tx: Bd) => {
    await rechaza(tx, n, con(cambio), 'espejo_descalzado', mensaje);
    await expect(tx.savepoint((sp) => cargarStock(sp, n))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'espejo_descalzado' });
  };
  const sinImporte = (tx: Bd) => cambiar(tx, DESCALCES, 'e.diferencia = e.abierto and', '');
  // Un movimiento en la cuenta, aunque esté compensado y el saldo sea cero.
  await falsoSinProteccion(async (tx) => {
    const m = await preparar(tx);
    await descalzar(tx, n, m);
    await bloquea(tx);
    await descalzar(tx, n, m, true);
    expect(await saldo(tx, m.inversion)).toBe(0);
    await bloquea(tx);
  }, (tx) => cambiar(tx, DESCALCES, "e.diferencia = e.abierto and e.iniciales = 0 then 'A'", "e.diferencia = e.abierto then 'A'"), /to match object/);
  // Un aporte asentado a mano en el negocio, que nunca pasó por el libro personal: el ajuste lo taparía.
  const aMano = (tx: Bd, debe: string, haber: string) => pedir(tx, n, 'registrar_asiento', { libro_id: n.libro, fecha: '2026-09-18', tipo: 'manual', motivo: 'Aporte a mano inventado',
    renglones: [{ cuenta_id: n.cuenta(debe), debe: $(10_000) }, { cuenta_id: n.cuenta(haber), haber: $(10_000) }] });
  for (const rol of [CAPITAL, DEUDA]) {
    await falsoSinProteccion(async (tx) => {
      await preparar(tx);
      const { id } = await aMano(tx, CAJA, rol);
      await rechaza(tx, n, con(cambio), 'espejo_descalzado', mensaje);
      // Revertido, solo falta confirmar la apertura.
      await pedir(tx, n, 'revertir_asiento', { asiento_id: id, motivo: 'Reversa inventada' });
      await rechaza(tx, n, con(cambio), PENDIENTE, pendientes);
    }, sinImporte, /to match object/);
  }
  const prestamos = (b: typeof aperturaVieja | typeof cambio) => ({ ...con(b), otras: [...con(b).otras, { cuenta_codigo: PRESTADO, centavos: $(15_000) }] });
  // Lo mismo del otro lado: un préstamo del negocio al titular asentado a mano, con la deuda todavía sin entrar.
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, n);
    await abrirSinAjuste(tx, n, prestamos(aperturaVieja));
    await aMano(tx, PRESTADO, CAJA);
    expect([await saldo(tx, n.cuenta(PRESTADO)), await saldo(tx, m.deuda)]).toEqual([25_000, 0]);
    await rechaza(tx, n, prestamos(cambio), 'espejo_descalzado', mensaje);
  }, sinImporte, /to match object/);
  // El stock cargado antes de que existiera el ajuste es parte de los saldos iniciales, no un movimiento que falte.
  await falsoSinProteccion(async (tx) => {
    const m = await preparar(tx);
    const actuales = await tx<{ def: string }[]>`select pg_get_functiondef(f::regprocedure) as def from unnest(array[${GUARDAR_STOCK}, ${VERIFICAR}, ${REVISAR}]) f`;
    await cambiar(tx, REVISAR, 'when bool_or(e.saldo <> e.esperado) then', 'when false then');
    await cambiar(tx, GUARDAR_STOCK, AJUSTE_STOCK, '');
    await cambiar(tx, VERIFICAR, 'if v_espejo.saldo <> v_espejo.esperado then', 'if false then');
    await cargarStock(tx, n);
    for (const { def } of actuales) await tx.unsafe(def);
    expect(await saldo(tx, n.cuenta(CAPITAL))).toBe(379_000);
    expect(await tx`select 1 from public.renglones where cuenta_id = ${m.inversion}`).toEqual([]);
    await rechaza(tx, n, con(cambio), PENDIENTE, pendientes);
    await confirmar(tx);
    expect(await saldo(tx, m.inversion)).toBe(379_000);
    await adelantar(tx, n, con(cambio));
    expect(await saldo(tx, m.inversion)).toBe(327_000);
  }, (tx) => cambiar(tx, DESCALCES, "a.tipo in ('apertura', 'complemento_apertura')", "a.tipo = 'apertura'"), /to match object/);
  // Cuenta por cuenta: los dos préstamos entran al confirmar, cada uno de su lado contra Patrimonio inicial, y el cambio no los repite.
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, n);
    await abrirSinAjuste(tx, n, prestamos(aperturaVieja));
    await confirmar(tx);
    expect(await Promise.all([m.inversion, m.prestamo, m.deuda].map((c) => saldo(tx, c)))).toEqual([359_000, 40_000, 15_000]);
    await adelantar(tx, n, prestamos(cambio));
    expect((await ajustes(tx, m)).map((a) => a.renglones)).toEqual([[[m.patrimonio, 17_000, 0], [m.inversion, 0, 17_000]]]);
  });
  // Si el capital nuevo es negativo, la inversión queda en cero y no bloquea.
  await enTransaccionDePrueba(async (tx) => {
    const m = await preparar(tx);
    await confirmar(tx);
    await adelantar(tx, n, con({ ...cambio, otras: [...cambio.otras.slice(0, 2), { cuenta_codigo: PROVEEDORES, centavos: $(900_000) }] }));
    expect([await saldo(tx, m.inversion), await saldo(tx, m.prestamo)]).toEqual([0, 40_000]);
  });
  // Un aporte y un retiro que cargó el contador esperan la confirmación del titular: el ajuste no los da por hechos.
  await falsoSinProteccion(async (tx) => {
    const m = await preparar(tx);
    const cargar = (tipo: string, pesos: number, extra = {}) => pedir(tx, contador, 'registrar_operacion_vinculada', {
      tipo, negocio_libro_id: n.libro, cuenta_negocio_id: n.cuenta(CAJA), fecha: '2026-09-20', monto_centavos: $(pesos), ...extra });
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
      values (${n.sujeto}, ${contador.sesion.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])`;
    await cargar('aporte', 25_000);
    await cargar('retiro', 5_000, devolucion(5_000));
    await confirmar(tx);
    expect(await saldo(tx, m.inversion)).toBe(344_000);
    await adelantar(tx, n, con(cambio));
    expect(await saldo(tx, m.inversion)).toBe(327_000);
    const pendientes = await tx<{ id: string }[]>`select id from public.propuestas_personales where libro_id = ${m.libro} and estado = 'pendiente' order by monto_centavos desc`;
    expect(pendientes).toHaveLength(2);
    for (const [i, { id }] of pendientes.entries()) await pedir(tx, n, 'confirmar_propuesta_personal', { libro_id: m.libro, propuesta_id: id,
      cuenta_personal_id: m.efectivo, ...(i === 1 ? { monto_ganancia_centavos: '0', monto_devolucion_centavos: $(5_000) } : {}) });
    // 327.000 + 25.000 − 5.000, y el efectivo se mueve una sola vez por cada uno.
    expect([await saldo(tx, m.inversion), await saldo(tx, m.efectivo)]).toEqual([347_000, 80_000]);
  }, (tx) => cambiar(tx, ESPERADO, "and ov.tipo = 'aporte'", 'and false'), /sin explicación/);
}, 90_000);

test('bloquea si la inversión queda negativa en total o en alguna fecha: un aporte posterior no la tapa', async () => {
  const LIMITE = 'cambio_inicio_deja_negativo';
  const total = 'Con estos saldos, lo ya devuelto supera el capital. Revisá los saldos iniciales.';
  const intermedio = 'Con estos saldos, lo ya devuelto supera el capital el 25/09/2026. Revisá los saldos iniciales.';
  // Los números del Experto: capital 367.000 contra 390.000 ya devueltos.
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, base);
    await vender(tx, base, '2026-09-21', 320_000);
    await fijarHoy(tx, '2026-10-05');
    await vinculada(tx, base, m, 'retiro', '2026-09-25', 390_000, devolucion(390_000));
    await rechaza(tx, base, cambio, LIMITE, total);
    await vinculada(tx, base, m, 'aporte', '2026-10-01', 40_000);
    await falsoSinProteccionEn(tx, (sp) => rechaza(sp, base, cambio, LIMITE, intermedio),
      (sp) => cambiar(sp, PISO, 'having min(saldo) < 0', 'having (array_agg(saldo order by fecha desc))[1] < 0'), /Con estos saldos, tu inver/);
  });
  // Un negocio sin «Mis finanzas» tiene la misma regla.
  await enTransaccionDePrueba(async (tx) => {
    await pedir(tx, base, 'registrar_operacion_vinculada', { tipo: 'retiro', negocio_libro_id: base.libro, cuenta_negocio_id: base.cuenta(CAJA),
      fecha: '2026-09-25', monto_centavos: $(50_000), ...devolucion(50_000) });
    await pedir(tx, base, 'registrar_operacion_vinculada', { tipo: 'aporte', negocio_libro_id: base.libro, cuenta_negocio_id: base.cuenta(CAJA),
      fecha: '2026-10-01', monto_centavos: $(40_000) });
    await rechaza(tx, base, soloCaja(20_000), LIMITE, intermedio);
  });
  // En el libro personal: el aporte ya estaba dentro de la inversión inicial, y al ajustar la fecha de la devolución queda en rojo.
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    await fijarHoy(tx, '2026-10-05');
    await vinculada(tx, base, m, 'retiro', '2026-09-25', 50_000, devolucion(50_000));
    await cambiar(tx, PISO, 'if v_que is not null then', 'if false then');
    await vinculada(tx, base, m, 'aporte', '2026-10-01', 40_000);
    await rechaza(tx, base, soloCaja(20_000), 'espejo_negativo',
      'Con estos saldos, tu inversión o un préstamo con el negocio quedaría negativo en «Mis finanzas» el 25/09/2026. Revisá los saldos iniciales.');
  }, (tx) => cambiar(tx, AJUSTAR, 'if v_traba is not null then', 'if false then'), /instead of rejecting/);
}, 90_000);

async function falsoSinProteccionEn(tx: Bd, comprobar: (sp: Bd) => Promise<unknown>, quitar: (sp: Bd) => Promise<unknown>, falla: RegExp) {
  await comprobar(tx);
  await expect(tx.savepoint(async (sp) => { await quitar(sp); await comprobar(sp); })).rejects.toThrow(falla);
}

test('una fecha que ya estaba bajo cero solo frena el cambio si empeora, y se nombra', async () => {
  const n = await negocio({ stock: stockDe(0), apertura: { ...aperturaVieja, saldos: [{ fila: 'caja', centavos: $(10_000) }], otras: [] } });
  const preparar = async (tx: Bd) => {
    const m = await personal(tx, n);
    await fijarHoy(tx, '2026-09-25');
    await vender(tx, n, '2026-09-20', 5_000);
    await vinculada(tx, n, m, 'aporte', '2026-09-25', 20_000);
    await vinculada(tx, n, m, 'retiro', '2026-09-20', 15_000, devolucion(15_000));
    return m;
  };
  await falsoSinProteccion(async (tx) => {
    const m = await preparar(tx);
    expect(await saldo(tx, m.inversion, '2026-09-20')).toBe(-5_000);
    await rechaza(tx, n, soloCaja(8_000), 'cambio_inicio_deja_negativo', 'Con estos saldos, lo ya devuelto supera el capital el 20/09/2026. Revisá los saldos iniciales.');
    await adelantar(tx, n, soloCaja(12_000));
    expect([await saldo(tx, m.inversion, '2026-09-20'), await saldo(tx, m.inversion)]).toEqual([-3_000, 17_000]);
  }, (tx) => cambiar(tx, PISO, 'case when despues < antes then despues else greatest(despues, 0) end', 'despues'), /supera el capital/);
  // El libro personal tiene la misma regla, aunque el control del negocio no estuviera.
  await falsoSinProteccion(async (tx) => {
    await preparar(tx);
    await cambiar(tx, PISO, 'if v_que is not null then', 'if false then');
    await rechaza(tx, n, soloCaja(8_000), 'espejo_negativo',
      'Con estos saldos, tu inversión o un préstamo con el negocio quedaría negativo en «Mis finanzas» el 20/09/2026. Revisá los saldos iniciales.');
    await adelantar(tx, n, soloCaja(12_000));
  }, (tx) => cambiar(tx, AJUSTAR, 'where v_dif < 0 and', 'where'), /quedaría negativo/);
}, 60_000);

test('una devolución anterior a la fecha del ajuste no frena una baja: el saldo se controla desde esa fecha', async () => {
  const n = await negocio({ stock: stockDe(0), apertura: { ...aperturaVieja, saldos: [{ fila: 'caja', centavos: $(10_000) }], otras: [] } });
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, n);
    await vinculada(tx, n, m, 'retiro', '2026-09-19', 5_000, devolucion(5_000));
    expect([await saldo(tx, m.inversion, '2026-09-19'), await saldo(tx, m.inversion)]).toEqual([-5_000, 5_000]);
    expect((await adelantar(tx, n, soloCaja(9_000))).mis_finanzas).toMatchObject([{ antes_centavos: $(5_000), despues_centavos: $(4_000), fecha: '2026-09-20' }]);
    expect([await saldo(tx, m.inversion, '2026-09-19'), await saldo(tx, m.inversion)]).toEqual([-5_000, 4_000]);
  }, (tx) => cambiar(tx, AJUSTAR, ' and dia.fecha >= v_fecha', ''),
  /^Con estos saldos, tu inversión o un préstamo con el negocio quedaría negativo en «Mis finanzas» el 19\/09\/2026\. Revisá los saldos iniciales\.$/);
}, 60_000);

test('un retiro revertido no cuenta como devuelto, con y sin «Mis finanzas»', async () => {
  for (const conPersonal of [false, true]) {
    await falsoSinProteccion(async (tx) => {
      const m = conPersonal ? await personal(tx, base) : null;
      await fijarHoy(tx, '2026-09-20');
      await vender(tx, base, '2026-09-18', 50_000);
      const ids = await pedir(tx, base, 'registrar_operacion_vinculada', { tipo: 'retiro', negocio_libro_id: base.libro, cuenta_negocio_id: base.cuenta(CAJA),
        ...(m && { cuenta_personal_id: m.efectivo }), fecha: '2026-09-20', monto_centavos: $(90_000), ...devolucion(90_000) });
      // Vigente, supera el capital de 60.000.
      expect((await ver(tx, base, soloCaja(60_000))).bloqueos).toMatchObject([{ codigo: 'cambio_inicio_deja_negativo' }]);
      for (const id of [ids.asiento_negocio_id, ...(m ? [ids.asiento_personal_id] : [])]) await pedir(tx, base, 'revertir_asiento', { asiento_id: id, motivo: 'Reversa inventada' });
      await adelantar(tx, base, soloCaja(60_000));
      expect(await saldo(tx, base.cuenta(CAPITAL))).toBe(60_000);
      if (m) expect(await saldo(tx, m.inversion)).toBe(60_000);
    }, (tx) => cambiar(tx, PISO, 'and not exists (select 1 from public.asientos r where r.revierte_a = ov.asiento_negocio_id)', ''), /lo ya devuelto supera el capital/);
  }
}, 60_000);

test('fecha del préstamo y de la deuda: la de su saldo inicial o, si no lo tuvo, la de la inversión', async () => {
  const FECHA = 'finperz_privado.fecha_ajuste_espejo(public.cuentas,text)';
  const otras = (...saldos: [string, number][]) => saldos.map(([cuenta_codigo, pesos]) => ({ cuenta_codigo, centavos: $(pesos) }));
  // Capital en cero antes y después: no hay «Inversión inicial» y cada cuenta depende de su propio asiento.
  const prestamo = await negocio({ stock: stockDe(0), apertura: { ...aperturaVieja, otras: otras([DEUDA, 80_000]) } });
  const deuda = await negocio({ stock: stockDe(0), apertura: { ...aperturaVieja, otras: otras([PRESTADO, 80_000], [PROVEEDORES, 160_000]) } });
  // Sin su asiento inicial, la baja iría al 01/09, antes de que el saldo entrara.
  const antes = /^Con estos saldos, tu inversión o un préstamo con el negocio quedaría negativo en «Mis finanzas» el 01\/09\/2026\. Revisá los saldos iniciales\.$/;
  const casos = [
    { n: prestamo, datos: { ...conCaja(20_000), stock: stockDe(0), otras: otras([DEUDA, 20_000]) },
      inversion: [0, 0], ajuste: ['préstamo', 80_000, 20_000], de: 'c.id = p_cuenta.id or ', a: '', falla: antes },
    { n: deuda, datos: { ...conCaja(80_000), stock: stockDe(0), otras: otras([PRESTADO, 20_000], [PROVEEDORES, 100_000]) },
      inversion: [0, 0], ajuste: ['deuda', 80_000, 20_000], de: 'c.id = p_cuenta.id or ', a: '', falla: antes },
    // Un préstamo nuevo toma la fecha de la inversión.
    { n: base, datos: { ...cambio, otras: [...cambio.otras, ...otras([DEUDA, 20_000])] },
      inversion: [414_000, 347_000], ajuste: ['préstamo', 0, 20_000],
      de: " or p.rol = 'inversion_negocios'", a: '', falla: /^expected '2026-09-01' to be '2026-09-20'/ },
  ] as const;
  for (const { n, datos, inversion, ajuste, de, a, falla } of casos) {
    await falsoSinProteccion(async (tx) => {
      const m = await personal(tx, n);
      await fijarHoy(tx, '2026-10-07');
      const { mis_finanzas } = await adelantar(tx, n, datos);
      expect(mis_finanzas).toMatchObject([
        { concepto: 'inversión', antes_centavos: $(inversion[0]), despues_centavos: $(inversion[1]) },
        { concepto: ajuste[0], antes_centavos: $(ajuste[1]), despues_centavos: $(ajuste[2]) }]);
      expect((await ajustes(tx, m)).find((x) => x.motivo.startsWith(`Ajuste de ${ajuste[0]} `))?.fecha).toBe('2026-09-20');
    }, (tx) => cambiar(tx, FECHA, de, a), falla);
  }
}, 90_000);

test('a quien no es titular del libro personal se lo frena sin contarle nada de ese libro', async () => {
  const otra = await nueva('otra');
  await operar(otra, 'responder_vos', { nombre: 'Otra Titular', profesionales: [] });
  const mensaje = 'Con tu usuario no se pueden cambiar los saldos iniciales de este negocio. Pedíselo a la otra persona titular.';
  // Negocios propios: con dos titulares, `base` ya no serviría para las otras pruebas.
  const [comun, pendiente] = [await negocio(), await negocio({ stock: DESPUES })];
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    select s, ${otra.sesion.id}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'] from unnest(array[${comun.sujeto}, ${pendiente.sujeto}]::uuid[]) s`);
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, comun);
    // Aunque además esté descalzado, solo ve que no puede: ni importes, ni «Mis finanzas», ni el motivo.
    for (const descalzado of [false, true]) {
      if (descalzado) await descalzar(tx, comun, m);
      const antes = await foto(tx, comun);
      const vista = await ver(tx, comun, cambio, otra);
      expect(vista).toMatchObject({ puede_confirmar: false, bloqueos: [{ codigo: 'solo_otro_titular', mensaje }], mis_finanzas: [] });
      expect(JSON.stringify(vista)).not.toMatch(/Mis finanzas|nversi|personal/);
      for (const id of Object.values(m)) expect(JSON.stringify(vista)).not.toContain(id);
      await expect(tx.savepoint((sp) => pedir(sp, otra, 'adelantar_fecha_arranque', { libro_id: comun.libro, ...cambio })))
        .rejects.toMatchObject({ code: 'FZ409', message: mensaje });
      expect(await foto(tx, comun)).toEqual(antes);
    }
  }, (tx) => cambiar(tx, REVISAR, 'when not bool_and(e.titular) then', 'when false then'), /to match object \{ puede_confirmar: false/);
  await enTransaccionDePrueba(async (tx) => {
    await personal(tx, pendiente);
    const antes = await foto(tx, pendiente);
    await expect(tx.savepoint((sp) => pedir(sp, otra, 'guardar_stock_inicial', { libro_id: pendiente.libro, ...stockDe(35_000) })))
      .rejects.toMatchObject({ code: 'FZ409', message: mensaje });
    expect(await foto(tx, pendiente)).toEqual(antes);
  });
  // Lo que queda en la auditoría del negocio, que ven otras personas, no nombra el libro personal ni sus importes.
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, comun);
    const { mis_finanzas: [{ asiento_id }] } = await adelantar(tx, comun);
    const auditoria = await tx<{ sujeto: string; accion: string; detalle: object }[]>`select sujeto_id as sujeto, accion, detalle from public.auditoria
      where accion in ('adelantar_fecha_arranque', 'ajustar_espejo_cambio_inicio') and sujeto_id in (select sujeto_id from public.membresias where usuario_id = ${comun.sesion.id})`;
    const delNegocio = auditoria.filter((a) => a.sujeto === comun.sujeto);
    expect(delNegocio.map((a) => a.accion)).toEqual(['adelantar_fecha_arranque']);
    expect(JSON.stringify(delNegocio)).not.toMatch(new RegExp(`mis_finanzas|${m.libro}|${asiento_id}`));
    expect(auditoria.filter((a) => a.sujeto !== comun.sujeto)).toEqual([{ sujeto: expect.any(String), accion: 'ajustar_espejo_cambio_inicio',
      detalle: { libro_id: m.libro, negocio_libro_id: comun.libro, asiento_id } }]);
  });
}, 90_000);

test('con retiros registrados, la vista previa avisa que conservan su reparto, también sin «Mis finanzas»', async () => {
  const aviso = 'Ya hay retiros registrados: conservan su reparto entre ganancia y devolución de inversión.';
  const reparto = (tx: Bd) => tx`select id, monto_total_centavos, monto_ganancia_centavos, monto_devolucion_centavos from public.operaciones_vinculadas where negocio_libro_id = ${base.libro}`;
  for (const conPersonal of [false, true]) {
    await enTransaccionDePrueba(async (tx) => {
      const m = conPersonal ? await personal(tx, base) : null;
      expect((await ver(tx, base)).avisos).not.toContain(aviso);
      await vender(tx, base, '2026-09-18', 4_000);
      const datos = { monto_ganancia_centavos: $(4_000), monto_devolucion_centavos: $(6_000) };
      const { asiento_negocio_id } = await pedir(tx, base, 'registrar_operacion_vinculada', { tipo: 'retiro', negocio_libro_id: base.libro,
        cuenta_negocio_id: base.cuenta(CAJA), ...(m && { cuenta_personal_id: m.efectivo }), fecha: '2026-09-20', monto_centavos: $(10_000), ...datos });
      const antes = await reparto(tx);
      expect(await ver(tx, base)).toMatchObject({ puede_confirmar: true, avisos: expect.arrayContaining([aviso]) });
      await tx.savepoint(async (sp) => {
        await adelantar(sp, base);
        expect(await reparto(sp)).toEqual(antes);
        if (m) expect(await saldo(sp, m.inversion)).toBe(361_000);
        throw new Error('deshacer');
      }).catch((e: Error) => { if (e.message !== 'deshacer') throw e; });
      // Un retiro revertido ya no cuenta.
      if (!m) {
        await pedir(tx, base, 'revertir_asiento', { asiento_id: asiento_negocio_id, motivo: 'Reversa inventada' });
        expect((await ver(tx, base)).avisos).not.toContain(aviso);
      }
    });
  }
}, 60_000);

test('el ajuste personal no se revierte a mano y repetir el pedido no duplica nada', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, base);
    const clave = randomUUID();
    const hecho = await adelantar(tx, base, cambio, clave);
    const antes = await foto(tx, base);
    expect(await adelantar(tx, base, cambio, clave)).toEqual(hecho);
    expect(await foto(tx, base)).toEqual(antes);
    await expect(tx.savepoint((sp) => pedir(sp, base, 'revertir_asiento', { asiento_id: hecho.mis_finanzas[0].asiento_id, motivo: 'Intento inventado' })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'reversa_espejo_personal_no_permitida' });
    expect(await ajustes(tx, m)).toHaveLength(1);
  }, (tx) => tx`do $d$ declare t record; begin
    for t in select tgname from pg_trigger where tgrelid = 'public.asientos'::regclass and tgfoid = 'finperz_privado.proteger_reversa_saldo_espejo()'::regprocedure loop
      execute format('alter table public.asientos disable trigger %I', t.tgname); end loop; end $d$`, /instead of rejecting/);
}, 60_000);

test('adelantar el inicio no hace figurar con actividad a un libro sin operaciones', async () => {
  const n = await negocio();
  const activo = async () => (await consultarInicioNegocio(n.actor, n.libro, '2026-10')).tiene_actividad;
  const enElMenu = async () => (await consultarMenuEmpresa(n.actor, n.libro)).uso_por_item.diario;
  await operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio });
  expect(await activo()).toBe(false);
  expect(await enElMenu()).toMatchObject({ cantidad_movimientos: 0, tiene_datos: false });
  await operar(n, 'registrar_asiento', { libro_id: n.libro, fecha: '2026-10-01', tipo: 'manual', motivo: 'Gasto inventado',
    renglones: [{ cuenta_id: n.cuenta(GASTO), debe: $(1_000) }, { cuenta_id: n.cuenta(CAJA), haber: $(1_000) }] });
  expect(await activo()).toBe(true);
  expect(await enElMenu()).toMatchObject({ cantidad_movimientos: 1, tiene_datos: true });
}, 30_000);

test('ninguna función nueva queda al alcance de los usuarios ni de los servicios', async () => {
  await conPostgres(async (bd) => expect(await bd`select p.proname, r.rolname from pg_proc p, pg_roles r
    where p.pronamespace = 'finperz_privado'::regnamespace and r.rolname in ('anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp')
      and p.proname in ('espejos_del_negocio', 'bloquear_mis_finanzas', 'espejo_sin_entrar', 'revisar_espejo', 'fecha_ajuste_espejo', 'ajustar_mis_finanzas', 'verificar_espejo_ajustado',
        'mis_finanzas_del_titular', 'capital_de_apertura', 'aviso_sin_inversion', 'preparar_apertura_espejo')
      and has_function_privilege(r.oid, p.oid, 'execute')`).toEqual([]));
});

/** Corre `primero` con su transacción abierta, lanza `segundo`, comprueba que espera y recién ahí suelta al primero. */
async function cruzar(primero: (tx: Bd) => Promise<unknown>, segundo: () => Promise<unknown>) {
  let resultado: Promise<{ datos: unknown } | { error: unknown }>;
  await conPostgres((bd) => bd.begin(async (conexion) => {
    const tx = conexion as unknown as Bd;
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await primero(tx);
    resultado = segundo().then((datos) => ({ datos }), (error: unknown) => ({ error }));
    await conPostgres((otra) => expect.poll(async () => (await otra<{ espera: boolean }[]>`
      select exists (select 1 from pg_stat_activity a where ${pid} = any(pg_blocking_pids(a.pid))) as espera`)[0].espera, { timeout: 8000, message: 'el segundo tiene que esperar' }).toBe(true));
  }));
  return resultado!;
}

test('cruzado con un aporte o con la carga del stock, uno espera al otro: sin bloqueo mutuo ni datos a medias', async () => {
  for (const caso of ['cambio primero', 'aporte primero', 'stock primero'] as const) {
    const n = await negocio(caso === 'stock primero' ? { stock: DESPUES } : {});
    const { libro_id: libro } = await operar(n, 'inicializar_mis_finanzas', {});
    const leer = <T,>(hacer: (tx: Bd) => Promise<T>) => conPostgres((bd) => hacer(bd as unknown as Bd));
    const [{ inversion, efectivo, hoy }] = await leer((tx) => tx<{ inversion: string; efectivo: string; hoy: string }[]>`select
      (select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id where c.libro_id = ${libro} and p.rol = 'inversion_negocios') as inversion,
      (select id from public.cuentas where libro_id = ${libro} and rol = 'efectivo_personal') as efectivo, finperz_privado.hoy_en_argentina()::text as hoy`);
    const aporte = { tipo: 'aporte', negocio_libro_id: n.libro, cuenta_negocio_id: n.cuenta(CAJA), cuenta_personal_id: efectivo, fecha: hoy, monto_centavos: $(40_000) };
    const cambiarInicio = () => operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio });
    const resultado = caso === 'cambio primero' ? await cruzar((tx) => adelantar(tx, n), () => operar(n, 'registrar_operacion_vinculada', aporte))
      : caso === 'aporte primero' ? await cruzar((tx) => pedir(tx, n, 'registrar_operacion_vinculada', aporte), cambiarInicio)
        : await cruzar((tx) => cargarStock(tx, n), cambiarInicio);
    expect(resultado, caso).toHaveProperty('datos');
    const esperado = caso === 'stock primero' ? 367_000 : 407_000;
    expect(await leer(async (tx) => [await saldo(tx, inversion), await saldo(tx, n.cuenta(CAPITAL))]), caso).toEqual([esperado, esperado]);
  }
}, 120_000);

test('cruzado con el cierre del mes personal, el cambio y la carga del stock esperan y ajustan el primer día abierto', async () => {
  const ESPERA = 'perform finperz_privado.bloquear_mis_finanzas(p_libro);';
  for (const [firma, stock, pedido] of [
    [COMANDO, stockDe(30_000), (tx: Bd, n: Negocio) => adelantar(tx, n)],
    [GUARDAR_STOCK, DESPUES, (tx: Bd, n: Negocio) => cargarStock(tx, n)],
  ] as const) {
    for (const protegido of [true, false]) {
      const n = await negocio({ stock });
      const { libro_id: libro } = await operar(n, 'inicializar_mis_finanzas', {});
      // El mes sale de la fecha con la que entró la inversión, no del día en que corre la prueba.
      const [{ mes, siguiente, periodo }] = await conPostgres((bd) => bd<{ mes: string; siguiente: string; periodo: string }[]>`select
        to_char(fecha, 'MM/YYYY') as periodo, date_trunc('month', fecha::timestamp)::date::text as mes,
        (date_trunc('month', fecha::timestamp) + interval '1 month')::date::text as siguiente
        from public.asientos where libro_id = ${libro} and motivo like 'Inversión inicial en %'`);
      const { id } = await operar(n, 'preparar_cierre', { libro_id: libro, mes, resultado_control: 'ok' });
      // El cierre real toma solo el libro personal: al del negocio no lo espera nadie.
      const cerrar = async (tx: Bd) => {
        await comoUsuarioSQL(tx, n.sesion.id, { actor_tipo: 'persona', canal: 'app' });
        await tx`reset role`; // La identidad queda en la sesión; `aprobar_cierre` corre con la de esta persona.
        await tx`select public.aprobar_cierre(${randomUUID()}::uuid, ${id}::uuid, null)`;
      };
      let fechas: string[] = [];
      const resultado = await cruzar(cerrar, () => conPostgres((bd) => bd.begin(async (conexion) => {
        const tx = conexion as unknown as Bd;
        if (!protegido) await cambiar(tx, firma, ESPERA, ''); // Control negativo; el error deshace también este cambio.
        await pedido(tx, n);
        fechas = (await tx<{ f: string }[]>`select fecha::text as f from public.asientos where libro_id = ${libro} and motivo like 'Ajuste de %'`).map((x) => x.f);
        if (!protegido) throw new Error('sin la espera tenía que fallar');
      })));
      if (protegido) {
        expect(resultado, firma).toHaveProperty('datos');
        expect(fechas, firma).toEqual([siguiente]);
      } else {
        expect(resultado, firma).toMatchObject({ error: { constraint_name: 'periodo_cerrado', message: expect.stringContaining(`El período ${periodo} está cerrado`) } });
      }
    }
  }
}, 120_000);

// #372 (358-A) · Abrir el libro o cargar el stock con «Mis finanzas» ya activada.
const AVISO = 'El capital inicial del negocio es cero o negativo: en «Mis finanzas» tu inversión inicial queda en $ 0.';
const SOLO_TITULAR = 'Con tu usuario no se pueden cambiar los saldos iniciales de este negocio. Pedíselo a la otra persona titular.';
const con384 = { ...aperturaVieja, otras: [{ cuenta_codigo: BANCO, centavos: $(304_000) }] };
/** Capital inicial igual a `pesos`, también negativo. */
const capitalDe = (pesos: number, fecha = VIEJA) => ({ ...aperturaVieja, fecha_arranque: fecha, saldos: [{ fila: 'caja', centavos: $(200_000) }],
  otras: [{ cuenta_codigo: PROVEEDORES, centavos: $(200_000 - pesos) }] });
let cerrado: Negocio;
beforeAll(async () => { cerrado = await negocio({ apertura: null, stock: DESPUES }); }, 60_000);

test('abrir con «Mis finanzas» activada registra la inversión y los préstamos el día del inicio, una sola vez', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, cerrado);
    const hecho = await abrir(tx, cerrado, con384);
    expect(hecho.mis_finanzas).toMatchObject([{ concepto: 'inversión', antes_centavos: '0', despues_centavos: $(384_000), fecha: VIEJA }]);
    expect(await Promise.all([m.inversion, m.efectivo, m.banco, m.patrimonio].map((c) => saldo(tx, c)))).toEqual([384_000, 100_000, 80_000, 564_000]);
    // La auditoría del negocio no guarda nada del libro personal.
    const auditoria = await tx`select detalle from public.auditoria where sujeto_id = ${cerrado.sujeto}`;
    expect(JSON.stringify(auditoria)).not.toMatch(new RegExp(`mis_finanzas|${m.libro}|${hecho.mis_finanzas[0].asiento_id}`));
    await expect(tx.savepoint((sp) => pedir(sp, cerrado, 'revertir_asiento', { asiento_id: hecho.mis_finanzas[0].asiento_id, motivo: 'Intento inventado' })))
      .rejects.toMatchObject({ constraint_name: 'reversa_espejo_personal_no_permitida' });
  }, async (tx) => { await cambiar(tx, ABRIR, AJUSTE_ABRIR, ''); await cambiar(tx, VERIFICAR, 'if v_espejo.saldo <> v_espejo.esperado then', 'if false then'); }, /to match object/);
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, cerrado);
    await abrir(tx, cerrado, { ...con384, otras: [...con384.otras, { cuenta_codigo: DEUDA, centavos: $(40_000) }, { cuenta_codigo: PRESTADO, centavos: $(15_000) }] });
    expect(await Promise.all([m.inversion, m.prestamo, m.deuda].map((c) => saldo(tx, c, VIEJA)))).toEqual([359_000, 40_000, 15_000]);
    // Un segundo intento no escribe nada en ninguno de los dos libros.
    const antes = await foto(tx, cerrado);
    await expect(tx.savepoint((sp) => abrir(sp, cerrado, con384))).rejects.toMatchObject({ code: 'FZ409', message: 'El libro ya está abierto.' });
    expect(await foto(tx, cerrado)).toEqual(antes);
    expect(await tx`select 1 from public.renglones where cuenta_id = ${m.inversion}`).toHaveLength(1);
  });
}, 60_000);

test('capital negativo: se acepta con aviso y sin asiento; el stock registra solo lo que supera cero', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, cerrado);
    const hecho = await abrir(tx, cerrado, capitalDe(-70_000));
    expect(hecho.avisos).toContain(AVISO);
    expect(await tx`select 1 from public.renglones where cuenta_id = ${m.inversion}`).toEqual([]);
    await tx.savepoint(async (sp) => {
      expect((await cargarStock(sp, cerrado, 35_000)).avisos).toEqual([AVISO]);
      expect(await sp`select 1 from public.renglones where cuenta_id = ${m.inversion}`).toEqual([]);
      throw new Error('deshacer');
    }).catch((e: Error) => { if (e.message !== 'deshacer') throw e; });
    expect(await cargarStock(tx, cerrado, 80_000)).not.toHaveProperty('avisos');
    expect([await saldo(tx, m.inversion, VIEJA), await saldo(tx, cerrado.cuenta(CAPITAL))]).toEqual([10_000, 10_000]);
  }, (tx) => cambiar(tx, 'finperz_privado.saldo_espejo_esperado(uuid,text)', 'greatest(-finperz_privado.capital_de_apertura(p_negocio_libro_id), 0)', '0'),
  /^Con estos saldos, tu inversión o un préstamo con el negocio quedaría negativo en «Mis finanzas» el 16\/09\/2026\. Revisá los saldos iniciales\.$/);
  // De 10.000 a −5.000: baja 10.000 y queda en cero; con una devolución en el medio, frena y dice el día.
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, cerrado);
    await abrir(tx, cerrado, capitalDe(10_000));
    await tx.savepoint(async (sp) => {
      expect((await adelantar(sp, cerrado, { ...capitalDe(-5_000, NUEVA), stock: DESPUES })).mis_finanzas).toMatchObject([{ antes_centavos: $(10_000), despues_centavos: '0' }]);
      expect((await ajustes(sp, m)).map((a) => a.renglones)).toEqual([[[m.patrimonio, 10_000, 0], [m.inversion, 0, 10_000]]]);
      throw new Error('deshacer');
    }).catch((e: Error) => { if (e.message !== 'deshacer') throw e; });
    await vinculada(tx, cerrado, m, 'retiro', '2026-09-20', 4_000, devolucion(4_000));
    await expect(tx.savepoint((sp) => adelantar(sp, cerrado, { ...capitalDe(-5_000, NUEVA), stock: DESPUES }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cambio_inicio_deja_negativo' });
  });
}, 60_000);

test('con el mes personal cerrado entra el primer día abierto; si falla el ajuste personal no se abre ni se carga nada', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, cerrado);
    await cerrarMes(tx, cerrado, m.libro, '2026-09-01');
    await fijarHoy(tx, '2026-10-07');
    expect((await abrir(tx, cerrado, con384)).mis_finanzas).toMatchObject([{ fecha: '2026-10-01' }]);
    expect([await saldo(tx, m.inversion, '2026-09-30'), await saldo(tx, m.inversion)]).toEqual([0, 384_000]);
  }, (tx) => cambiar(tx, 'finperz_privado.primera_fecha_abierta_personal(uuid,date)', 'and p.aprobado_por is not null', 'and false'), /está cerrado/);
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, cerrado);
    const falla = async (hacer: (sp: Bd) => Promise<unknown>) => {
      const antes = await foto(tx, cerrado);
      await expect(tx.savepoint(async (sp) => { await cambiar(sp, AJUSTAR, 'v_dif := v_espejo.esperado - v_espejo.saldo;', 'v_dif := v_espejo.esperado - v_espejo.saldo + 1;'); await hacer(sp); }))
        .rejects.toMatchObject({ constraint_name: 'espejo_no_ajustado' });
      await expect(tx.savepoint(async (sp) => { await apagar(sp, m.patrimonio); await hacer(sp); })).rejects.toMatchObject({ constraint_name: 'espejo_sin_cuenta' });
      expect(await foto(tx, cerrado)).toEqual(antes);
    };
    await falla((sp) => abrir(sp, cerrado, con384));
    await abrir(tx, cerrado, con384);
    await falla((sp) => cargarStock(sp, cerrado));
  }, (tx) => cambiar(tx, VERIFICAR, 'if v_espejo.saldo <> v_espejo.esperado then', 'if false then'), /instead of rejecting/);
}, 60_000);

/** El negocio queda en manos de `usuario`, con ese titular y ese tipo. */
async function pasar(tx: Bd, n: Negocio, usuario: string, titular: string | null, tipo = 'persona_humana') {
  await tx`set local session_replication_role = replica`;
  await tx`update public.membresias set usuario_id = ${usuario} where sujeto_id = ${n.sujeto}`;
  await tx`update public.sujetos set titular_id = ${titular}, tipo = ${tipo}, cuit = null where id = ${n.sujeto}`;
  await tx`set local session_replication_role = origin`;
}

test('solo el titular a nombre propio: otro dueño y una sociedad no reciben asiento, y cada negocio va a su cuenta', async () => {
  const segundo = await negocio({ apertura: null, stock: DESPUES });
  const TITULAR = 'finperz_privado.mis_finanzas_del_titular(uuid)';
  // Un control por regla. La sociedad conserva el titular para que solo la frene su tipo; el tercer caso es la sociedad real, sin titular.
  for (const [titular, tipo, regla, sinRegla] of [
    [randomUUID(), 'persona_humana', 'sp.titular_id = n.titular_id', "sp.titular_id in (select usuario_id from public.membresias where sujeto_id = n.id and rol = 'dueño')"],
    [cerrado.sesion.id, 'persona_juridica', "n.tipo = 'persona_humana'", 'true'],
    [null, 'persona_juridica', null, ''],
  ] as const) {
    const comprobar = async (tx: Bd) => {
      const m = await personal(tx, cerrado);
      await pasar(tx, cerrado, cerrado.sesion.id, titular, tipo);
      expect(Object.keys(await abrir(tx, cerrado, con384))).not.toContain('mis_finanzas');
      await cargarStock(tx, cerrado);
      expect(await tx`select 1 from public.renglones where cuenta_id = ${m.inversion}`).toEqual([]);
    };
    if (regla) await falsoSinProteccion(comprobar, (tx) => cambiar(tx, TITULAR, regla, sinRegla), /^expected \[.*\] to not include 'mis_finanzas'$/);
    else await enTransaccionDePrueba(comprobar);
  }
  await enTransaccionDePrueba(async (tx) => {
    const m = await personal(tx, cerrado);
    // El segundo negocio aparece después de activar: su cuenta se crea al abrirlo.
    await pasar(tx, segundo, cerrado.sesion.id, cerrado.sesion.id);
    await abrir(tx, cerrado, con384);
    await abrir(tx, segundo, capitalDe(50_000), cerrado);
    const cuentas = await tx<{ id: string }[]>`select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id
      where c.libro_id = ${m.libro} and p.rol = 'inversion_negocios' order by c.negocio_id = ${segundo.sujeto}`;
    expect(cuentas[0].id).toBe(m.inversion);
    expect(await Promise.all(cuentas.map((c) => saldo(tx, c.id)))).toEqual([384_000, 50_000]);
  });
}, 90_000);

test('el ajuste comprueba la titularidad antes de escribir; quien no es titular no recibe importes ni fechas', async () => {
  const otra = await nueva('otra');
  await operar(otra, 'responder_vos', { nombre: 'Otra Titular', profesionales: [] });
  const sumar = (tx: Bd) => tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (${cerrado.sujeto}, ${otra.sesion.id}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
  // Llamado directo, sin pasar por los controles de quien lo usa.
  await falsoSinProteccion(async (tx) => {
    await personal(tx, cerrado);
    await sumar(tx);
    await abrirSinAjuste(tx, cerrado, con384);
    await comoUsuarioSQL(tx, otra.sesion.id, { actor_tipo: 'persona', canal: 'app' });
    await tx`reset role`;
    const antes = await foto(tx, cerrado);
    await expect(tx.savepoint((sp) => sp`select finperz_privado.ajustar_mis_finanzas(${cerrado.libro}, array['inversion_negocios'], null, 'app')`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'solo_otro_titular', message: SOLO_TITULAR });
    expect(await foto(tx, cerrado)).toEqual(antes);
  }, (tx) => cambiar(tx, AJUSTAR, "->>'codigo' = 'solo_otro_titular' then", "->>'codigo' = 'nunca' then"), /instead of rejecting/);
  await enTransaccionDePrueba(async (tx) => {
    await personal(tx, cerrado);
    await sumar(tx);
    const frena = async (hacer: (sp: Bd) => Promise<unknown>) => {
      const antes = await foto(tx, cerrado);
      const error = await tx.savepoint(hacer).then(() => null, (e: Error & { detail?: string; hint?: string }) => e);
      expect(error).toMatchObject({ code: 'FZ409', message: SOLO_TITULAR });
      expect([error!.detail, error!.hint]).toEqual([undefined, undefined]);
      expect(await foto(tx, cerrado)).toEqual(antes);
    };
    await frena((sp) => abrir(sp, cerrado, con384, otra));
    await abrir(tx, cerrado, capitalDe(-70_000));
    await frena((sp) => pedir(sp, otra, 'guardar_stock_inicial', { libro_id: cerrado.libro, ...stockDe(35_000) }));
  });
}, 60_000);

test('abrir se frena si la cuenta del negocio en «Mis finanzas» ya tenía una carga a mano, sin escribir nada', async () => {
  await falsoSinProteccion(async (tx) => {
    const m = await personal(tx, cerrado);
    await pedir(tx, cerrado, 'registrar_asiento', { libro_id: m.libro, fecha: '2026-09-20', tipo: 'manual', motivo: 'Inversión cargada a mano inventada',
      renglones: [{ cuenta_id: m.inversion, debe: $(1_000) }, { cuenta_id: m.patrimonio, haber: $(1_000) }] });
    const antes = await foto(tx, cerrado);
    await expect(tx.savepoint((sp) => abrir(sp, cerrado, con384))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'espejo_con_carga_previa' });
    expect(await foto(tx, cerrado)).toEqual(antes);
  }, (tx) => cambiar(tx, REVISAR, 'when bool_or(e.saldo <> e.esperado) then', 'when false then'), /^promise resolved .* instead of rejecting$/);
}, 60_000);

test('dos negocios del mismo titular abiertos a la vez: uno espera al otro, abren los dos y cada saldo coincide', async () => {
  const [uno, otro] = [await negocio({ apertura: null, stock: DESPUES }), await negocio({ apertura: null, stock: DESPUES })];
  await conPostgres((bd) => bd.begin((tx) => pasar(tx as unknown as Bd, otro, uno.sesion.id, uno.sesion.id)));
  const { libro_id: libro } = await operar(uno, 'inicializar_mis_finanzas', {});
  const resultado = await cruzar((tx) => abrir(tx, uno, con384), () => operar(uno, 'abrir_libro', { libro_id: otro.libro, ...capitalDe(50_000) }));
  expect(resultado).toHaveProperty('datos');
  await conPostgres(async (bd) => {
    const tx = bd as unknown as Bd;
    for (const [n, capital] of [[uno, 384_000], [otro, 50_000]] as const) {
      const cuentas = await tx<{ id: string }[]>`select c.id from public.cuentas c join public.cuentas p on p.id = c.padre_id
        where c.libro_id = ${libro} and c.negocio_id = ${n.sujeto} and p.rol = 'inversion_negocios'`;
      expect(cuentas).toHaveLength(1);
      expect([await saldo(tx, cuentas[0].id), await saldo(tx, n.cuenta(CAPITAL))]).toEqual([capital, capital]);
      expect(await tx`select 1 from public.renglones where cuenta_id = ${cuentas[0].id}`).toHaveLength(1);
    }
  });
}, 60_000);

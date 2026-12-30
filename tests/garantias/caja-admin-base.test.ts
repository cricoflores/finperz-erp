// #514 · Caja administración: cuenta base, gastos de Fudo que no salen de la caja, Terceros y control de cierre.
// Todos los datos son inventados (Café Ejemplo, noviembre de 2026).
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarControlCierreFudo, consultarPeriodo, crearCredencialAsistente, ejecutarComando, importarFudo, listarPropuestas, prepararCierre, UsuarioAutenticado,
} from '../../packages/motor/src';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';
import { archivoFudo, cambiarFuncion, comoAprobadorSQL, herramienta, servidorMcp } from './mcp-agentes';

type Tx = TransaccionPrueba;
type Comando = Parameters<typeof ejecutarComando>[1];
type Negocio = { sujeto: string; libro: string; c: Record<string, string>; admin: string; caja: string };
const enRojo = { name: 'AssertionError' };
const MES = '2026-11';
const PREPARAR = 'finperz_privado.preparar_cierre(uuid,date,text,text,text)';
const VALIDAR = 'finperz_privado.validar_bloqueo_cierre_fudo()';
const EXIGIR = 'finperz_privado.exigir_controles_cierre_fudo(uuid,date)';
const MEDIO = 'finperz_privado.configurar_medio_pago(uuid,jsonb)';
const IMPORTAR = 'finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)';
const CIERRE = 'finperz_privado.caja_admin_cierre(uuid,date)';
const DISPONIBLE = 'finperz_privado.es_medio_pago_disponible(uuid,uuid)';
const AVISO = (dia: string) => `Caja administración quedó en negativo el ${dia}. Revisá los movimientos de ese día en el Libro diario y anotá la plata que entró o revertí el pago mal cargado.`;
/** Un tramo de la migración, tal como está escrito, para correrlo sobre datos que ya existían. */
function tramo(desde: string, hasta: string) {
  const sql = readFileSync(new URL('../../supabase/migrations/20270212120000_caja_administracion_base.sql', import.meta.url), 'utf8');
  expect([sql.split(desde).length, sql.split(hasta).length], 'el tramo está una sola vez').toEqual([2, 2]);
  return sql.slice(sql.indexOf(desde), sql.indexOf(hasta) + hasta.length);
}
let dueno: Sesion; let ajeno: Sesion;
let app: UsuarioAutenticado; let api: UsuarioAutenticado; let actorAjeno: UsuarioAutenticado;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`ca-dueno-${randomUUID()}@example.com`, true);
  ajeno = await entrar(`ca-ajeno-${randomUUID()}@example.com`, true);
  app = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  api = await UsuarioAutenticado.desdeToken(dueno.token, 'api');
  actorAjeno = await UsuarioAutenticado.desdeToken(ajeno.token, 'app');
}, 90_000);
afterAll(liberarMotor);

const op = <T = { id: string }>(comando: Comando, datos: object, quien = app) => ejecutarComando(quien, comando, randomUUID(), datos) as Promise<T>;

async function negocio(desde = `${MES}-01`): Promise<Negocio> {
  const { id: sujeto } = await op('crear_sujeto', {
    nombre: `Café Ejemplo ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde,
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await op('cargar_plan_gastronomia', { libro_id: libro });
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro}`);
  const c = Object.fromEntries(filas.map((f) => [f.codigo, f.id]));
  return { sujeto, libro, c, admin: c['1.1.01.07'], caja: c['1.1.01.01'] };
}

/** Importe en centavos: positivo entra a la cuenta, negativo sale. */
const mover = (n: Negocio, fecha: string, importe: number, cuenta = n.admin) => op('registrar_asiento', {
  libro_id: n.libro, fecha, tipo: 'manual', motivo: 'Movimiento inventado',
  renglones: importe > 0
    ? [{ cuenta_id: cuenta, debe: String(importe) }, { cuenta_id: n.c['3.1.01'], haber: String(importe) }]
    : [{ cuenta_id: n.c['5.3.02'], debe: String(-importe) }, { cuenta_id: cuenta, haber: String(-importe) }],
});
const NOVIEMBRE: [string, number][] = [
  ['2026-11-05', 10_000_000], ['2026-11-13', -3_680_000], ['2026-11-26', -4_500_000], ['2026-11-28', 6_000_000], ['2026-11-29', -1_500_000],
];
async function conNoviembre(extra: [string, number][] = []) {
  const n = await negocio();
  for (const [fecha, importe] of [...NOVIEMBRE, ...extra]) await mover(n, fecha, importe);
  return n;
}
const control = (n: Negocio, quien = app) => consultarControlCierreFudo(quien, n.libro, MES, 'caja_admin');
const preparar = (n: Negocio) => prepararCierre(app, randomUUID(), { libro_id: n.libro, mes: MES, resultado_control: 'ok' }) as Promise<{ id: string }>;

function enSql(tx: Tx, comando: string, datos: object) {
  return tx.savepoint(async (sp) => {
    await comoUsuarioSQL(sp as Tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    const [{ respuesta }] = await sp<{ respuesta: { id: string } }[]>`
      select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
    await sp`reset role`;
    return respuesta;
  });
}
const prepararSql = (tx: Tx, n: Negocio) => enSql(tx, 'preparar_cierre', { libro_id: n.libro, mes: `${MES}-01`, resultado_control: 'ok' });
/** Pasa con la protección puesta y se pone en rojo al sacarla. */
async function conControlNegativo(probar: (tx: Tx) => Promise<unknown>, romper: (tx: Tx) => Promise<unknown>) {
  await enTransaccionDePrueba(probar);
  await enTransaccionDePrueba(async (tx) => {
    await romper(tx);
    await expect(probar(tx)).rejects.toMatchObject(enRojo);
  });
}

const gastoSql = (linea: number, importe: string, medio: string, de_caja: boolean) => ({
  linea, fecha: '2026-11-14', concepto: 'Gasto inventado', sentido: 'salida', importe, tipo_movimiento: 'gasto', medio_pago: medio, detalle: { de_caja },
});
const importarSql = (tx: Tx, n: Negocio, filas: object[]) => enSql(tx, 'importar_fudo', {
  libro_id: n.libro, formato: 'fudo_gastos', nombre_archivo: 'gastos-inventados.xlsx', huella: randomBytes(32).toString('hex'), filas,
});
const origenes = async (tx: Tx, n: Negocio) => (await tx<{ cuenta: string }[]>`
  select cuenta_origen_id::text as cuenta from public.propuestas where libro_id = ${n.libro} order by linea`).map((f) => f.cuenta);

test('la cuenta viene con el plan de negocio, no está en el personal y no se desactiva, no se borra ni tiene subcuentas', async () => {
  const n = await negocio();
  const [fila] = await conPostgres((bd) => bd`select codigo, nombre, nombre_original, tipo, naturaleza, moneda, rol, es_base, es_minima, subcuentas, activa, imputable
    from public.cuentas where id = ${n.admin}`);
  expect(fila).toEqual({
    codigo: '1.1.01.07', nombre: 'Caja administración', nombre_original: 'Caja administración', tipo: 'activo', naturaleza: 'deudora',
    moneda: 'ARS', rol: 'caja_admin', es_base: true, es_minima: true, subcuentas: 'no', activa: true, imputable: true,
  });
  await op('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await op('inicializar_mis_finanzas', {});
  const [{ personales, con }] = await conPostgres((bd) => bd<{ personales: number; con: number }[]>`
    select count(distinct l.id)::int as personales, count(c.id)::int as con from public.libros l
    join public.membresias m on m.sujeto_id = l.sujeto_id left join public.cuentas c on c.libro_id = l.id and c.rol = 'caja_admin'
    where l.plan = 'personal' and m.usuario_id = ${dueno.id}`);
  expect([personales > 0, con]).toEqual([true, 0]);

  const desactivar = { libro_id: n.libro, cuenta_id: n.admin };
  const hija = { cuenta_id: n.admin, nombre: 'Subcuenta inventada' };
  const protegida = async (tx: Tx) => {
    await expect(enSql(tx, 'desactivar_cuenta', desactivar)).rejects.toMatchObject({ code: 'FZ409' });
    await expect(enSql(tx, 'borrar_cuenta', desactivar)).rejects.toMatchObject({ code: 'FZ409' });
  };
  const sinHijas = (tx: Tx) => expect(enSql(tx, 'crear_cuenta', hija)).rejects.toMatchObject({ code: expect.stringMatching(/^FZ4/) });
  const cambiar = (columna: string, valor: string | boolean) => async (tx: Tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_base_inmutables`;
    await tx`update public.cuentas set ${tx({ [columna]: valor })} where id = ${n.admin}`;
    await tx`alter table public.cuentas enable trigger cuentas_base_inmutables`;
  };
  // Control negativo 5: sin la marca de cuenta mínima o con subcuentas permitidas, se pone en rojo.
  await conControlNegativo(protegida, cambiar('es_minima', false));
  await conControlNegativo(sinHijas, cambiar('subcuentas', 'opcional'));
});

test('un negocio que ya existía recibe la cuenta una sola vez; si el 07 es de una cuenta propia, toma el primer código libre', async () => {
  const [n, ocupado] = [await negocio(), await negocio()];
  const bloque = tramo('alter table public.cuentas disable trigger', 'alter table public.cuentas enable trigger cuentas_base_inmutables;');
  await enTransaccionDePrueba(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`delete from public.cuentas where id in ${tx([n.admin, ocupado.admin])}`;
    const [{ id: propia }] = await tx<{ id: string }[]>`insert into public.cuentas (libro_id, padre_id, codigo_padre, codigo, nombre, tipo, naturaleza, moneda, activa)
      values (${ocupado.libro}, ${ocupado.c['1.1.01']}, '1.1.01', '1.1.01.07', 'Caja propia inventada', 'activo', 'deudora', 'ARS', true) returning id`;
    await tx`set local session_replication_role = origin`;
    for (let vez = 0; vez < 2; vez += 1) await tx.unsafe(bloque);
    const filas = await tx`select libro_id, codigo, es_base, es_minima, subcuentas, imputable, activa from public.cuentas
      where rol = 'caja_admin' and libro_id in ${tx([n.libro, ocupado.libro])} order by codigo`;
    const comun = { es_base: true, es_minima: true, subcuentas: 'no', imputable: true, activa: true };
    expect([...filas]).toEqual([{ libro_id: n.libro, codigo: '1.1.01.07', ...comun }, { libro_id: ocupado.libro, codigo: '1.1.01.08', ...comun }]);
    const [igual] = await tx`select nombre, codigo, rol, es_base from public.cuentas where id = ${propia}`;
    expect(igual).toEqual({ nombre: 'Caja propia inventada', codigo: '1.1.01.07', rol: null, es_base: false });
    // Al empezar de cero, la empresa nueva clasifica por código: la del plan vuelve al 07 y la propia toma el otro.
    const alReiniciar = await tx`select nombre, finperz_privado.codigo_al_reiniciar(c) as codigo from public.cuentas c
      where libro_id = ${ocupado.libro} and codigo in ('1.1.01.07', '1.1.01.08') order by c.codigo`;
    expect([...alReiniciar]).toEqual([{ nombre: 'Caja propia inventada', codigo: '1.1.01.08' }, { nombre: 'Caja administración', codigo: '1.1.01.07' }]);
  });
});

test('Fudo: lo que no sale de la caja va a Caja administración, la caja del local cuadra y el cierre avisa por su nombre', async () => {
  const n = await negocio();
  await op('configurar_medio_pago', { libro_id: n.libro, nombre: 'Efectivo', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: n.caja });
  const archivo = await archivoFudo('fudo_gastos', 'gastos-inventados.xlsx', {
    Gastos: [['Id', 'Fecha', 'Estado del pago', 'Importe', 'Comentario'],
      ['G-1', '14/11/2026', 'Pagado', '12000', 'Alquiler inventado'], ['G-2', '14/11/2026', 'Pagado', '8000', 'Insumos inventados']],
    Pagos: [['Id. Gasto', 'Fecha de pago', 'Importe', 'Medio de pago', 'De Caja'],
      ['G-1', '14/11/2026', '12000', 'Efectivo', 'No'], ['G-2', '14/11/2026', '8000', 'Efectivo', 'Sí']],
  });
  await importarFudo(app, randomUUID(), { libro_id: n.libro, ...archivo });
  const propuestas = await listarPropuestas(app, n.libro, 'pendiente');
  expect(propuestas).toHaveLength(2);
  for (const p of propuestas) await op('corregir_propuesta', { propuesta_id: p.id, contrapartida_id: n.c['5.3.02'] });
  await op('confirmar_propuestas', { libro_id: n.libro, propuestas: propuestas.map((p) => p.id) });
  const saldos = await conPostgres((bd) => bd`select cuenta_id::text as cuenta, sum(debe - haber)::text as saldo from public.renglones
    where cuenta_id in ${bd([n.admin, n.caja])} group by cuenta_id`);
  expect(Object.fromEntries(saldos.map((s) => [s.cuenta, s.saldo]))).toEqual({ [n.admin]: '-1200000', [n.caja]: '-800000' });
  const cajaLocal = await consultarControlCierreFudo(app, n.libro, MES, 'caja');
  expect(cajaLocal).toMatchObject({ estado: 'ok', diferencia_centavos: '0' });

  // Control negativo 4, con Fudo: sin Caja administración entre los controles, el mes se podría cerrar en negativo.
  await conControlNegativo((tx) => expect(prepararSql(tx, n)).rejects.toMatchObject({
    code: 'FZ409', constraint_name: 'cierre_fudo_controles', message: `Todavía no se puede cerrar: revisá caja administración. ${AVISO('14/11/2026')}`,
  }), (tx) => cambiarFuncion(tx, EXIGIR, "'caja', 'caja_admin',", "'caja',"));
  await expect(preparar(n), 'el aviso llega entero a la persona').rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining(AVISO('14/11/2026')) });

  await mover(n, '2026-11-14', 1_200_000);
  expect(await consultarControlCierreFudo(app, n.libro, MES, 'caja'), 'no mueve la caja del local').toEqual(cajaLocal);
  expect(await consultarControlCierreFudo(app, n.libro, MES, 'arqueos')).toMatchObject({ estado: 'ok' });
  expect(await control(n)).toMatchObject({ estado: 'ok', saldo_final_centavos: '0' });
  await preparar(n);
});

test('Fudo: un medio pendiente que después se asigna a la caja del local tampoco lleva ahí lo que no sale de la caja', async () => {
  const n = await negocio();
  const banco = await op('crear_cuenta', { libro_id: n.libro, tipo_cuenta: 'bancos', nombre: 'Banco Inventado', moneda: 'ARS' });
  const medio = (tx: Tx, cuenta: string, nombre = 'Efectivo') => enSql(tx, 'configurar_medio_pago', { libro_id: n.libro, nombre, tipo_destino: 'cuenta', canal: 'salon', cuenta_id: cuenta });
  const filas = [gastoSql(2, '1200000', 'Efectivo', false), gastoSql(3, '800000', 'Efectivo', true)];
  const alImportar = async (tx: Tx) => {
    await medio(tx, n.caja);
    await importarSql(tx, n, filas);
    expect(await origenes(tx, n)).toEqual([n.admin, n.caja]);
  };
  const alAsignar = async (tx: Tx) => {
    await importarSql(tx, n, filas);
    await medio(tx, n.caja);
    expect(await origenes(tx, n)).toEqual([n.admin, n.caja]);
  };
  // Un medio de cuenta corriente de clientes vuelve a la caja del local, salvo lo que no sale de la caja.
  const aCuentaCorriente = async (tx: Tx) => {
    await importarSql(tx, n, filas);
    await enSql(tx, 'configurar_medio_pago', { libro_id: n.libro, nombre: 'Efectivo', tipo_destino: 'cuenta_corriente_clientes', canal: 'salon' });
    expect(await origenes(tx, n)).toEqual([n.admin, n.caja]);
  };
  await conControlNegativo(aCuentaCorriente, (tx) => cambiarFuncion(tx, MEDIO,
    'finperz_privado.fuera_de_caja_local(p_libro, coalesce(v_caja_cta.id, cuenta_origen_id))', 'coalesce(v_caja_cta.id, cuenta_origen_id)'));
  // Control negativo 2: si se ignora «no sale de caja» al importar o al asignar el medio, se pone en rojo.
  await conControlNegativo(alImportar, (tx) => cambiarFuncion(tx, IMPORTAR, "b.detalle->>'de_caja' = 'false'", 'false'));
  await conControlNegativo(alAsignar, (tx) => cambiarFuncion(tx, MEDIO,
    "finperz_privado.fuera_de_caja_local(p_libro, v_cuenta)", 'v_cuenta'));
  await enTransaccionDePrueba(async (tx) => {
    await medio(tx, banco.id, 'Transferencia');
    await importarSql(tx, n, [gastoSql(2, '100', 'Transferencia', false)]);
    expect(await origenes(tx, n), 'un gasto pagado por el banco sigue saliendo del banco').toEqual([banco.id]);
  });
});

test.each([['abierto', false], ['cerrado', true]])('Fudo: lo ya importado y pendiente pasa a Caja administración en la migración, con el mes %s', async (_, cerrado) => {
  const n = await negocio();
  const banco = await op('crear_cuenta', { libro_id: n.libro, tipo_cuenta: 'bancos', nombre: 'Banco Inventado', moneda: 'ARS' });
  const apagada = await op('crear_cuenta', { cuenta_id: n.c['5.3'], nombre: 'Gasto que ya no se usa' });
  const desde = 'alter table public.propuestas disable trigger propuestas_cuenta_resultado_activa;';
  const hasta = 'alter table public.propuestas enable trigger propuestas_cuenta_resultado_activa;';
  const bloque = tramo(desde, hasta);
  const comprobar = (sql: string) => async (tx: Tx) => {
    for (const [nombre, cuenta_id] of [['Efectivo', n.caja], ['Transferencia', banco.id]]) {
      await enSql(tx, 'configurar_medio_pago', { libro_id: n.libro, nombre, tipo_destino: 'cuenta', canal: 'salon', cuenta_id });
    }
    await importarSql(tx, n, [
      gastoSql(2, '1200000', 'Efectivo', false), gastoSql(3, '1300000', '', false), gastoSql(4, '800000', 'Efectivo', true),
      gastoSql(5, '500000', 'Transferencia', false), gastoSql(6, '400000', 'Efectivo', false), gastoSql(7, '300000', 'Efectivo', false),
      gastoSql(8, '200000', 'Medio sin asignar', false),
    ]);
    // Como quedaba antes de #514: todo lo que no tenía banco salía de la caja del local.
    await tx`set local session_replication_role = replica`;
    await tx`update public.propuestas set cuenta_origen_id = ${n.caja} where libro_id = ${n.libro} and linea <> 5`;
    await tx`set local session_replication_role = origin`;
    const [{ id: confirmada }] = await tx<{ id: string }[]>`select id from public.propuestas where libro_id = ${n.libro} and linea = 7`;
    await enSql(tx, 'corregir_propuesta', { propuesta_id: confirmada, contrapartida_id: n.c['5.3.02'] });
    await enSql(tx, 'confirmar_propuestas', { libro_id: n.libro, propuestas: [confirmada] });
    await tx`set local session_replication_role = replica`;
    await tx`update public.propuestas set descartada = true, motivo_descarte = 'Repetida' where libro_id = ${n.libro} and linea = 6`;
    // Una propuesta vieja puede apuntar a una cuenta de gasto que ya está desactivada.
    await tx`update public.cuentas set activa = false where id = ${apagada.id}`;
    await tx`update public.propuestas set contrapartida_id = ${apagada.id} where libro_id = ${n.libro} and linea = 8`;
    if (cerrado) {
      await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
        values (${n.libro}, ${`${MES}-01`}, 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Titular Ejemplo', now())`;
    }
    await tx`set local session_replication_role = origin`;
    const foto = async () => ({
      propuestas: [...await tx<{ linea: number; resto: object }[]>`select linea, to_jsonb(p) - 'cuenta_origen_id' as resto from public.propuestas p where libro_id = ${n.libro} order by linea`],
      asientos: [...await tx`select to_jsonb(a) as a, to_jsonb(r) as r from public.asientos a join public.renglones r on r.asiento_id = a.id where a.libro_id = ${n.libro} order by a.numero, r.orden`],
    });
    const antes = await foto();
    expect(antes.asientos.length).toBeGreaterThan(0);
    for (let vez = 0; vez < 2; vez += 1) await tx.unsafe(sql);
    // Pasan 2 (con medio asignado), 3 (sin medio) y 8 (medio sin asignar). Quedan igual: sale de caja, banco, descartada y confirmada.
    expect(await origenes(tx, n)).toEqual([n.admin, n.admin, n.caja, banco.id, n.caja, n.caja, n.admin]);
    expect(await foto(), 'solo cambia la cuenta de origen').toEqual(antes);
    const [{ prendido }] = await tx`select tgenabled = 'O' as prendido from pg_trigger where tgrelid = 'public.propuestas'::regclass and tgname = 'propuestas_cuenta_resultado_activa'`;
    expect(prendido).toBe(true);
  };
  const sin = (parte: string, por = '') => {
    expect(bloque.split(parte)).toHaveLength(2);
    return comprobar(bloque.replace(parte, por));
  };
  await enTransaccionDePrueba(comprobar(bloque));
  // Controles negativos: sin el cambio, o si alcanza descartadas, gastos que salen de caja o confirmadas, se pone en rojo.
  await enTransaccionDePrueba((tx) => expect(comprobar('select 1')(tx)).rejects.toMatchObject(enRojo));
  await enTransaccionDePrueba((tx) => expect(sin(' and not p.descartada')(tx)).rejects.toMatchObject(enRojo));
  await enTransaccionDePrueba((tx) => expect(sin(" and p.fudo_detalle->>'de_caja' = 'false'")(tx)).rejects.toMatchObject(enRojo));
  await enTransaccionDePrueba((tx) => expect(sin('p.asiento_id is null and ')(tx)).rejects.toMatchObject({ constraint_name: 'propuestas_confirmadas_inmutables' }));
  await enTransaccionDePrueba((tx) => expect(sin(desde)(tx)).rejects.toMatchObject({ constraint_name: 'cuenta_inactiva_en_propuesta' }));
});

test('Terceros: se paga y se cobra con Caja administración; la plata de los locales se rechaza por app, API y MCP', async () => {
  const n = await negocio();
  const proveedor = await op('crear_tercero', { libro_id: n.libro, rol: 'proveedor', nombre: 'Distribuidora Sur' });
  const cliente = await op('crear_tercero', { libro_id: n.libro, rol: 'cliente', nombre: 'Coworking Ejemplo' });
  await mover(n, '2026-11-05', 10_000_000);
  const pago = { libro_id: n.libro, tercero_id: proveedor.id, tipo_movimiento: 'pago', fecha: '2026-11-26', importe_centavos: '4500000', confirmar_exceso: true };
  const cobro = { libro_id: n.libro, tercero_id: cliente.id, tipo_movimiento: 'cobro', fecha: '2026-11-27', importe_centavos: '3000000', confirmar_exceso: true };
  expect(await op('registrar_movimiento_tercero', { ...pago, cuenta_id: n.admin })).toMatchObject({ cuenta_id: n.admin, importe_centavos: '4500000' });
  expect(await op('registrar_movimiento_tercero', { ...cobro, cuenta_id: n.admin })).toMatchObject({ cuenta_id: n.admin, importe_centavos: '3000000' });
  expect(await control(n)).toMatchObject({ saldo_final_centavos: '8500000' });

  const mensaje = 'elegí Caja administración, un banco o Mercado Pago disponible, activo y en pesos. Para la caja local, cargalo en Fudo y asignalo en la Bandeja.';
  for (const quien of [app, api]) {
    for (const cuenta of [n.caja, n.c['1.1.01.04']]) {
      for (const datos of [pago, cobro]) {
        await expect(op('registrar_movimiento_tercero', { ...datos, cuenta_id: cuenta }, quien))
          .rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining(mensaje) });
      }
    }
  }
  const local = await op('crear_cuenta', { cuenta_id: n.c['1.1.01.04'], nombre: 'Caja Centro Inventada' });
  await expect(op('registrar_movimiento_tercero', { ...cobro, cuenta_id: local.id })).rejects.toMatchObject({ codigo: 'entrada' });
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'ia', canal: 'mcp' });
    await expect(tx.savepoint((sp) => sp`select public.ejecutar_comando(${randomUUID()}::uuid, 'registrar_movimiento_tercero',
      ${JSON.stringify({ ...cobro, cuenta_id: n.caja })}::text::jsonb)`)).rejects.toMatchObject({ code: '42501' });
  });
  // Control negativo 1: si vuelven la caja del local o las Cajas de locales, se pone en rojo.
  for (const [cuenta, rota] of [[n.caja, "a.rol in ('caja', 'caja_admin', 'bancos_plataformas')"],
    [local.id, "(a.rol in ('caja_admin', 'bancos_plataformas') or a.nombre_original = 'Cajas de locales')"]]) {
    await conControlNegativo((tx) => expect(enSql(tx, 'registrar_movimiento_tercero', { ...cobro, cuenta_id: cuenta }))
      .rejects.toMatchObject({ code: 'FZ400', constraint_name: 'cuenta_movimiento_invalida' }),
    (tx) => cambiarFuncion(tx, DISPONIBLE, "a.rol in ('caja_admin', 'bancos_plataformas')", rota));
  }
});

test('cierre en orden: día más bajo, mismo día junto, sin movimientos y permisos', async () => {
  const n = await conNoviembre();
  expect(await control(n)).toMatchObject({
    estado: 'ok', cuenta_id: n.admin, saldo_inicial_centavos: '0', saldo_final_centavos: '6320000', sin_movimientos: false,
    dia_mas_bajo: { fecha: '2026-11-26', saldo_centavos: '1820000' }, primer_dia_negativo: null,
  });
  const { id } = await preparar(n);
  expect(await aprobarCierre(app, randomUUID(), id, { segundo_factor: dueno.segundoFactor() })).toMatchObject({ estado: 'cerrado' });

  // Sale antes de entrar, pero el mismo día: el saldo al terminar el día es cero.
  const junto = await negocio();
  await mover(junto, '2026-11-10', -2_000_000);
  await mover(junto, '2026-11-10', 2_000_000);
  expect(await control(junto)).toMatchObject({ estado: 'ok', primer_dia_negativo: null });
  await preparar(junto);

  const quieto = await negocio();
  expect(await control(quieto)).toMatchObject({ estado: 'ok', sin_movimientos: true, saldo_final_centavos: '0', movimientos: [] });
  await expect(control(quieto, actorAjeno)).rejects.toMatchObject({ codigo: 'no_encontrado' });

  // Un mes que arranca en negativo se avisa el día 1 aunque no tenga movimientos.
  const arrastra = await negocio('2026-10-01');
  await mover(arrastra, '2026-10-20', -100);
  expect(await control(arrastra)).toMatchObject({ estado: 'advertencia', sin_movimientos: true, primer_dia_negativo: { fecha: '2026-11-01', saldo_centavos: '-100' } });
});

test('un solo día en negativo frena preparar y aprobar, también sin Fudo; el arqueo no lo libera y la reversa sí', async () => {
  const n = await conNoviembre();
  const { id: periodo } = await preparar(n);
  const { id: malo } = await mover(n, '2026-11-27', -3_000_000);
  expect(await control(n)).toMatchObject({
    estado: 'advertencia', saldo_final_centavos: '3320000',
    dia_mas_bajo: { fecha: '2026-11-27', saldo_centavos: '-1180000' }, primer_dia_negativo: { fecha: '2026-11-27', saldo_centavos: '-1180000' },
  });
  const rechazo = { code: 'FZ409', constraint_name: 'cierre_caja_admin_negativa', message: `Todavía no se puede cerrar: ${AVISO('27/11/2026')}` };
  await expect(aprobarCierre(app, randomUUID(), periodo, { segundo_factor: dueno.segundoFactor() }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: rechazo.message });
  expect(await consultarPeriodo(app, n.libro, MES)).toMatchObject({ estado: 'listo_para_cerrar', aprobado_por: null });

  const aprobar = (tx: Tx) => expect(tx.savepoint(async (sp) => {
    await comoAprobadorSQL(sp as Tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    await sp`select public.aprobar_cierre(${randomUUID()}::uuid, ${periodo}::uuid, null)`;
  })).rejects.toMatchObject(rechazo);
  await conControlNegativo(aprobar, (tx) => cambiarFuncion(tx, VALIDAR, 'perform finperz_privado.exigir_caja_admin_cierre(new.libro_id, new.mes);', 'null;'));

  const sinPreparar = await conNoviembre([['2026-11-27', -3_000_000]]);
  await op('registrar_arqueo_caja', { libro_id: sinPreparar.libro, fecha: '2026-11-27', saldo_contado_centavos: '0' });
  const frena = (tx: Tx) => expect(prepararSql(tx, sinPreparar)).rejects.toMatchObject(rechazo);
  // Control negativo 3: mirar solo el saldo de fin de mes dejaría pasar el día en negativo.
  await conControlNegativo(frena, (tx) => cambiarFuncion(tx, CIERRE, 'from dias where saldo < 0 order by fecha limit 1',
    'from (select * from dias order by fecha desc limit 1) fin where saldo < 0'));
  // Control negativo 4, sin Fudo.
  await conControlNegativo(frena, (tx) => cambiarFuncion(tx, PREPARAR, 'perform finperz_privado.exigir_caja_admin_cierre(p_libro, p_mes);', 'null;'));

  await op('revertir_asiento', { asiento_id: malo, fecha: '2026-11-27', motivo: 'Cargado por error' });
  expect(await control(n)).toMatchObject({ estado: 'ok', saldo_final_centavos: '6320000', primer_dia_negativo: null });
  expect(await aprobarCierre(app, randomUUID(), periodo, { segundo_factor: dueno.segundoFactor() })).toMatchObject({ estado: 'cerrado' });
});

test('por MCP, declarar «ok» con un día en negativo se rechaza y no crea el pedido de cierre', async () => {
  const n = await conNoviembre([['2026-11-27', -3_000_000]]);
  const periodos = () => conPostgres((bd) => bd`select mes from public.periodos where libro_id = ${n.libro}`);
  const servidor = await servidorMcp();
  try {
    const { token } = await crearCredencialAsistente(app, randomUUID(), {
      sujeto_id: n.sujeto, nombre: 'Asistente inventado', segundo_factor: dueno.segundoFactor(),
    }) as { token: string };
    const pedir = () => herramienta(servidor.url, token, 'preparar_cierre', { libro_id: n.libro, mes: MES, resultado_control: 'ok' });
    expect(await pedir()).toEqual({ estado: 409, error: `Todavía no se puede cerrar: ${AVISO('27/11/2026')}` });
    expect([...await periodos()]).toEqual([]);
    // El mismo asistente sí puede cuando el día deja de estar en negativo: lo que frenaba era el saldo, no el permiso.
    await mover(n, '2026-11-27', 1_180_000);
    expect(await pedir()).toMatchObject({ id: expect.any(String) });
    expect(await periodos()).toHaveLength(1);
  } finally {
    await servidor.cerrar();
  }
});

test('G7: nadie llama por su cuenta a las funciones internas', async () => {
  const filas = await conPostgres((bd) => bd<{ f: string; r: string }[]>`
    select p.oid::regprocedure::text as f, r.rolname as r from pg_proc p cross join pg_roles r
    where p.pronamespace = 'finperz_privado'::regnamespace and r.rolname in ('anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp')
      and p.proname in ('codigo_al_reiniciar', 'fuera_de_caja_local', 'caja_admin_cierre', 'aviso_caja_admin_cierre', 'exigir_caja_admin_cierre')
      and has_function_privilege(r.oid, p.oid, 'execute')`);
  expect([...filas]).toEqual([]);
});

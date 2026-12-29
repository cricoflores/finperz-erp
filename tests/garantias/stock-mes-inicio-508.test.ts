// #508 · Elegir desde qué mes se cuenta el stock. Café Ejemplo, datos 100% inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as cargarPlanApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as crearCompraApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/compras/route';
import { POST as llevarStockApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/stock/route';
import { operarEnApp } from '../../apps/web/app/operaciones';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarControlCierreFudo, consultarInicioStock, consultarResultadoMes, consultarStockMes, ejecutarComando, UsuarioAutenticado, type StockMes,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Tx = Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0];
type Comando = Parameters<typeof ejecutarComando>[1];
type Alta = { id: string; asiento_id: string | null; mes_inicio: string; fecha_inicio: string; cuenta_stock: { id: string } };
const enRojo = { name: 'AssertionError' };
const ABRIR = 'finperz_privado.abrir_stock(public.libros,uuid,text,text,text)';
const SIN_AJUSTES = "and not (y.fecha > p_fin and coalesce(o.tipo, y.tipo) = 'ajuste_stock')";
const CON_COMPRAS = "or (x.cuenta_id = v_compras and y.fecha > p_fin and y.fecha < date_trunc('month', p.fecha::timestamp))";
const PASES = 'finperz_privado.exigir_pases_cubiertos(uuid,date)';
const SIN_CONTAR = 'finperz_privado.mes_anterior_sin_contar(public.libros,uuid,date)';
const DISPONIBLE = 'finperz_privado.disponible_stock_mes(public.libros,uuid,date)';
const migracion = readFileSync(new URL('../../supabase/migrations/20270211120000_stock_mes_inicio.sql', import.meta.url), 'utf8');
let dueno: Sesion; let tercero: Sesion; let actor: UsuarioAutenticado; let actorTercero: UsuarioAutenticado;
// Tres meses seguidos, corra cuando corra la prueba: «actual» es el de hoy; «uno» y «dos» son los anteriores.
type Mes = { mes: string; dia1: string; dia10: string; dia15: string; fin: string; corto: string };
let dos: Mes; let uno: Mes; let actual: Mes; let futuro: Mes;

beforeAll(async () => {
  await prepararMotor();
  [dueno, tercero] = [await entrar(`mi-dueno-${randomUUID()}@example.com`, true), await entrar(`mi-tercero-${randomUUID()}@example.com`, true)];
  actor = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorTercero = await UsuarioAutenticado.desdeToken(tercero.token, 'app');
  [dos, uno, actual, futuro] = await conPostgres((bd) => bd<Mes[]>`
    select to_char(d, 'YYYY-MM') as mes, d::text as dia1, (d + 9)::text as dia10, (d + 14)::text as dia15,
      ((d + interval '1 month')::date - 1)::text as fin, to_char(d, 'FMDD/FMMM') as corto
    from (select (date_trunc('month', finperz_privado.hoy_en_argentina()) + make_interval(months => n))::date as d from generate_series(-2, 1) n) x order by d`);
}, 90_000);
afterAll(liberarMotor);

const op = <T = Record<string, unknown>>(comando: Comando, datos: object, clave: unknown = randomUUID()) =>
  ejecutarComando(actor, comando, clave, datos) as Promise<T>;

/** Un libro que empieza ese día, con lo que ya había en Mercaderías e insumos en su apertura. */
async function crearLibro(arranque = uno.dia1, mercaderias = 20_000_000) {
  const { id: sujeto } = await op<{ id: string }>('crear_sujeto', {
    nombre: `Café Ejemplo ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: arranque,
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await conEstado(cargarPlanApi(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const c = Object.fromEntries((await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro}`))
    .map((x) => [x.codigo, x.id])) as Record<string, string>;
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx as Tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    await tx`reset role`;
    await tx`select finperz_privado.fijar_fecha_arranque(${libro}, ${arranque}, true)`;
    if (!mercaderias) return;
    const [{ id }] = await tx<{ id: string }[]>`insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      values (${libro}, ${arranque}, 'apertura', 'Apertura inventada', ${dueno.id}, 'persona', 'app') returning id`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda) values
      (${id}, 1, ${c['1.1.06.01']}, ${mercaderias}, 0, 'ARS'), (${id}, 2, ${c['3.1.01']}, 0, ${mercaderias}, 'ARS')`;
  }));
  return { sujeto, libro, c, caja: c['1.1.01.01'], compras: c['5.1.01'], stock: c['1.1.06.01'] };
}

const asiento = (libro: string, fecha: string, debe: string, haber: string, importe: string) => op<{ id: string }>('registrar_asiento', {
  libro_id: libro, fecha, tipo: 'manual', motivo: 'Asiento inventado #508', renglones: [{ cuenta_id: debe, debe: importe }, { cuenta_id: haber, haber: importe }],
});
const pedidoAlta = (libro: string, stock_inicial: string, mes_inicio?: string, nombre = 'Cervezas') =>
  ({ libro_id: libro, nombre, tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial, ...(mes_inicio && { mes_inicio }) });
const alta = (libro: string, stock_inicial: string, mes_inicio?: string, nombre?: string, clave?: string) =>
  op<Alta>('crear_cuenta_compra', pedidoAlta(libro, stock_inicial, mes_inicio, nombre), clave);
/** Una cuenta de mercadería sin stock, con compras ya cargadas. */
async function conCompras(libro: string, caja: string, nombre: string, compras: [string, string][]) {
  const { id } = await op<{ id: string }>('crear_cuenta_compra', { libro_id: libro, nombre, tipo_gasto: 'mercaderia', lleva_stock: false });
  for (const [fecha, importe] of compras) await asiento(libro, fecha, id, caja, importe);
  return id;
}
const llevar = (libro: string, cuenta_id: string, stock_inicial: string, mes_inicio?: string) =>
  op<Alta>('llevar_stock_cuenta', { libro_id: libro, cuenta_id, stock_inicial, ...(mes_inicio && { mes_inicio }) });
async function contar(libro: string, mes: string, contados: Record<string, string>) {
  const { huella } = await consultarStockMes(actor, libro, mes);
  return op<StockMes>('registrar_conteo_stock', { libro_id: libro, mes, huella, conteos: Object.entries(contados).map(([cuenta_compras_id, contado]) => ({ cuenta_compras_id, contado })) });
}
const tabla = async (libro: string, mes: string) => (await consultarStockMes(actor, libro, mes)).cuentas
  .map((x) => [x.nombre, x.inicial_centavos, x.compras_centavos, x.costo_centavos, x.situacion]);
async function costoDelResultado(libro: string, mes: string) {
  const { egresos } = await consultarResultadoMes(actor, libro, mes);
  return egresos.filter((x) => x.codigo.startsWith('5.1.')).reduce((s, x) => s + BigInt(x.importe_centavos), 0n).toString();
}
const foto = (libro: string) => conPostgres(async (bd) => ({
  cuentas: (await bd`select id from public.cuentas where libro_id = ${libro} order by codigo`).slice(),
  pares: (await bd`select cuenta_compras_id, cuenta_stock_id, mes_inicio::text from public.pares_stock where libro_id = ${libro} order by 1`).slice(),
  asientos: (await bd`select id from public.asientos where libro_id = ${libro} order by numero`).slice(),
  conteos: (await bd`select id, reemplazado_en from public.conteos_stock where libro_id = ${libro} order by id`).slice(),
}));
const asientoDe = async (id: string) => (await conPostgres((bd) => bd`select a.fecha::text, json_agg(json_build_array(r.cuenta_id, r.debe::text, r.haber::text) order by r.orden) as renglones
  from public.asientos a join public.renglones r on r.asiento_id = a.id where a.id = ${id} group by a.id`))[0];

async function cerrarEnTx(tx: Tx, libro: string, meses: Mes[]) {
  await tx`set local session_replication_role = replica`;
  for (const { dia1 } of meses) {
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en) values (${libro}, ${dia1}, 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueña Inventada', now())`;
  }
  await tx`set local session_replication_role = origin`;
}
const cerrar = (libro: string, ...meses: Mes[]) => conPostgres((bd) => bd.begin((tx) => cerrarEnTx(tx as Tx, libro, meses)));

async function enSql(tx: Tx, comando: string, { mes, mes_inicio, ...datos }: { mes?: string; mes_inicio?: string } & Record<string, unknown>, clave = randomUUID()) {
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
  const pedido = { ...datos, ...(mes && { mes: `${mes}-01` }), ...(mes_inicio && { mes_inicio: `${mes_inicio}-01` }) };
  return tx`select respuesta from public.ejecutar_comando(${clave}::uuid, ${comando}, ${JSON.stringify(pedido)}::text::jsonb)`;
}
async function cambiarFuncion(tx: Tx, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original).length - 1, `${firma}: ${original}`).toBe(1);
  await tx.unsafe(definicion.replace(original, () => nuevo));
}
/** La comprobación pasa con la protección y falla sin ella (control negativo). */
async function rojoSin(comprobar: (tx: Tx) => Promise<unknown>, firma: string, original: string, nuevo: string) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, firma, original, nuevo);
    await expect(comprobar(tx)).rejects.toMatchObject(enRojo);
  });
}
const aceptaConteo = (libro: string, mes: string, contados: Record<string, string>) => async (tx: Tx) => {
  const { huella } = await consultarStockMes(actor, libro, mes);
  const conteos = Object.entries(contados).map(([cuenta_compras_id, contado]) => ({ cuenta_compras_id, contado }));
  const error = await tx.savepoint((sp) => enSql(sp, 'registrar_conteo_stock', { libro_id: libro, mes, huella, conteos })).then(() => null, (e: unknown) => e);
  expect(error).toBeNull();
  await tx`reset role`;
};
const rechazaAlta = (libro: string, inicial: string, mes: string | undefined, constraint_name: string) => async (tx: Tx) => {
  await expect(tx.savepoint((sp) => enSql(sp, 'crear_cuenta_compra', pedidoAlta(libro, inicial, mes)))).rejects.toMatchObject({ constraint_name });
  await tx`reset role`;
};

test('criterio 1: Cervezas empieza en el mes anterior y los dos costos dan el Resultado', async () => {
  const { libro, caja, compras, stock } = await crearLibro();
  const cervezas = await conCompras(libro, caja, 'Cervezas', [[uno.dia10, '12000000']]);
  const nueva = await llevar(libro, cervezas, '5000000', uno.mes);
  expect(nueva).toMatchObject({ mes_inicio: uno.mes, fecha_inicio: uno.dia1 });
  expect(await asientoDe(nueva.asiento_id!)).toEqual({ fecha: uno.dia1, renglones: [[nueva.cuenta_stock.id, '5000000', '0'], [stock, '0', '5000000']] });
  expect(await tabla(libro, uno.mes)).toEqual([['Mercaderías e insumos', '15000000', '0', null, 'falta'], ['Cervezas', '5000000', '12000000', null, 'falta']]);
  await contar(libro, uno.mes, { [cervezas]: '7000000', [compras]: '13000000' });
  expect(await tabla(libro, uno.mes)).toEqual([['Mercaderías e insumos', '15000000', '0', '2000000', 'contado'], ['Cervezas', '5000000', '12000000', '10000000', 'contado']]);
  expect(await costoDelResultado(libro, uno.mes)).toBe('12000000');
  expect((await tabla(libro, actual.mes)).map((x) => x.slice(0, 3))).toEqual([['Mercaderías e insumos', '13000000', '0'], ['Cervezas', '7000000', '0']]);
});

test('criterio 2: se propone el primer mes abierto y uno cerrado se rechaza por la app, la API y SQL (control negativo 1)', async () => {
  const { libro } = await crearLibro(dos.dia1);
  expect(await consultarInicioStock(actor, libro)).toMatchObject({ mes_propuesto: dos.mes, meses: [{ mes: dos.mes }, { mes: uno.mes }, { mes: actual.mes }] });
  await cerrar(libro, dos);
  const inicio = await consultarInicioStock(actor, libro);
  expect(inicio).toEqual({ mes_propuesto: uno.mes, compras_por_cuenta: {}, meses: [
    { mes: uno.mes, fecha_inicio: uno.dia1, disponible_centavos: '20000000', tiene_conteo: false, mes_anterior_sin_contar: null },
    { mes: actual.mes, fecha_inicio: actual.dia1, disponible_centavos: '20000000', tiene_conteo: false, mes_anterior_sin_contar: uno.mes },
  ] });
  const antes = await foto(libro);
  const cerrado = { codigo: 'conflicto', message: expect.stringContaining('está cerrado') };
  await expect(operarEnApp(actor, 'crear_cuenta_compra', pedidoAlta(libro, '0', dos.mes), randomUUID())).rejects.toMatchObject(cerrado);
  const cuerpo = { ...pedidoAlta(libro, '0', dos.mes), libro_id: undefined }; // Va en la ruta.
  await conEstado(crearCompraApi(solicitud(dueno.token, `/libros/${libro}/cuentas/compras`, 'POST', cuerpo), contexto(libro)), 409);
  await rojoSin(rechazaAlta(libro, '0', dos.mes, 'periodo_cerrado'), ABRIR, 'perform finperz_privado.exigir_periodo_abierto(p_libro.id, v_fecha);', '');
  expect(await foto(libro)).toEqual(antes);

  await cerrar(libro, uno, actual);
  expect(await consultarInicioStock(actor, libro)).toEqual({ mes_propuesto: null, meses: [], compras_por_cuenta: {} });
  await expect(alta(libro, '0')).rejects.toMatchObject(cerrado);
});

test('criterio 3: antes del inicio, a futuro o sin llevar stock se rechaza (control negativo 2)', async () => {
  const { libro, caja } = await crearLibro();
  const sinStock = await conCompras(libro, caja, 'Café en grano', []);
  const antes = await foto(libro);
  for (const mes of [dos.mes, futuro.mes]) {
    await expect(alta(libro, '0', mes)).rejects.toMatchObject({ codigo: 'entrada', message: 'mes_inicio: elegí un mes desde el inicio del libro hasta el actual.' });
    await conEstado(llevarStockApi(solicitud(dueno.token, `/libros/${libro}/cuentas/${sinStock}/stock`, 'POST', { stock_inicial: '0', mes_inicio: mes }),
      { params: Promise.resolve({ id: libro, cuentaId: sinStock }) }), 400);
  }
  const rango = "or v_mes < date_trunc('month', p_libro.fecha_arranque::timestamp)::date or v_mes > finperz_privado.hoy_en_argentina() then";
  await rojoSin(rechazaAlta(libro, '0', dos.mes, 'mes_inicio_fuera_de_rango'), ABRIR, rango, 'then');
  await rojoSin(rechazaAlta(libro, '0', futuro.mes, 'mes_inicio_fuera_de_rango'), ABRIR, rango, 'then');
  // Escrito a mano en SQL: ni otro día ni otra forma.
  for (const mes_inicio of [uno.dia10, uno.mes, 'ayer', '0000-01-01']) {
    await enTransaccionDePrueba((tx) => expect(tx.savepoint(async (sp) => {
      await comoUsuarioSQL(sp, dueno.id, { actor_tipo: 'persona', canal: 'app' });
      await sp`select public.ejecutar_comando(${randomUUID()}::uuid, 'crear_cuenta_compra', ${JSON.stringify({ ...pedidoAlta(libro, '0'), mes_inicio })}::text::jsonb)`;
    }), mes_inicio).rejects.toMatchObject({ constraint_name: 'mes_inicio_fuera_de_rango' }));
  }
  for (const datos of [{ tipo_gasto: 'mercaderia', lleva_stock: false }, { tipo_gasto: 'administrativo' }]) {
    await expect(op('crear_cuenta_compra', { libro_id: libro, nombre: 'Hielo', ...datos, mes_inicio: uno.mes }))
      .rejects.toMatchObject({ codigo: 'entrada', message: 'mes_inicio: solo va si la cuenta lleva stock.' });
  }
  expect(await foto(libro)).toEqual(antes);
});

test('criterio 4: en un libro que empieza a mitad de mes, el pase va el día de inicio y es stock inicial', async () => {
  const { libro } = await crearLibro(uno.dia15);
  const nueva = await alta(libro, '5000000', uno.mes);
  expect(nueva).toMatchObject({ mes_inicio: uno.mes, fecha_inicio: uno.dia15 });
  expect((await asientoDe(nueva.asiento_id!)).fecha).toBe(uno.dia15);
  expect((await foto(libro)).pares.map((x) => x.mes_inicio)).toEqual([uno.dia1, uno.dia1]);
  expect((await tabla(libro, uno.mes)).map((x) => x.slice(0, 3))).toEqual([['Mercaderías e insumos', '15000000', '0'], ['Cervezas', '5000000', '0']]);
});

test('criterio 5: no se pasa más de lo que había ese mes ni de lo que queda hoy, y con 0 no hay asiento (control negativo 3)', async () => {
  const { libro, c, stock } = await crearLibro();
  // Lo que entró después del inicio no es de ese mes; lo que ya salió no está más.
  await asiento(libro, uno.dia10, c['5.1.01'], stock, '18000000');
  const antes = await foto(libro);
  expect((await consultarInicioStock(actor, libro))!.meses[0]).toMatchObject({ mes: uno.mes, disponible_centavos: '2000000' });
  await expect(alta(libro, '2000001', uno.mes)).rejects.toMatchObject({ codigo: 'conflicto', message: 'No puede ser más que lo que había en Mercaderías e insumos al empezar el mes.' });
  await rojoSin(rechazaAlta(libro, '2000001', uno.mes, 'stock_inicial_supera_saldo'), DISPONIBLE, 'return least(v_habia, v_hay);', 'return v_habia;');
  expect(await foto(libro)).toEqual(antes);
  await asiento(libro, uno.dia10, stock, c['1.1.01.01'], '30000000');
  await rojoSin(rechazaAlta(libro, '20000001', uno.mes, 'stock_inicial_supera_saldo'), DISPONIBLE, 'return least(v_habia, v_hay);', 'return v_hay;');
  expect((await alta(libro, '0', uno.mes)).asiento_id).toBeNull();
  expect((await alta(libro, '2000000', uno.mes, 'Hielo')).asiento_id).not.toBeNull();
});

test('criterio 6: elegir un mes ya contado pide revisar o contar lo que cambió', async () => {
  const { libro, compras } = await crearLibro();
  await contar(libro, uno.mes, { [compras]: '9000000' });
  expect((await consultarInicioStock(actor, libro))!.meses.map((x) => x.tiene_conteo)).toEqual([true, false]);
  const cervezas = await alta(libro, '5000000', uno.mes);
  expect((await tabla(libro, uno.mes)).map((x) => [x[0], x[1], x[4]])).toEqual([['Mercaderías e insumos', '15000000', 'revisar'], ['Cervezas', '5000000', 'falta']]);
  const viejo = (await foto(libro)).asientos.length;
  await contar(libro, uno.mes, { [compras]: '6000000', [cervezas.id]: '3000000' });
  expect((await foto(libro)).asientos).toHaveLength(viejo + 3); // Una reversa y dos ajustes nuevos.
  expect(await tabla(libro, uno.mes)).toEqual([['Mercaderías e insumos', '15000000', '0', '9000000', 'contado'], ['Cervezas', '5000000', '0', '2000000', 'contado']]);
  expect(await costoDelResultado(libro, uno.mes)).toBe('11000000');

  const otro = await crearLibro();
  await contar(otro.libro, uno.mes, { [otro.compras]: '9000000' });
  const cafe = await conCompras(otro.libro, otro.caja, 'Café en grano', [[uno.dia10, '3000000']]);
  await llevar(otro.libro, cafe, '0', uno.mes);
  expect((await tabla(otro.libro, uno.mes)).map((x) => [x[0], x[4]])).toEqual([['Mercaderías e insumos', 'contado'], ['Café en grano', 'falta']]);
  expect(await consultarControlCierreFudo(actor, otro.libro, uno.mes, 'stock')).toMatchObject({ estado: 'advertencia', falta_contar: ['Café en grano'] });
});

test('criterio 7: las compras de un mes anterior al elegido quedan afuera, y se avisa antes', async () => {
  const { libro, caja } = await crearLibro(dos.dia1);
  const cafe = await conCompras(libro, caja, 'Café en grano', [[dos.dia10, '4000000'], [uno.dia10, '3000000']]);
  expect((await consultarInicioStock(actor, libro))!.compras_por_cuenta).toEqual({ [cafe]: { [dos.mes]: '4000000', [uno.mes]: '3000000' } });
  await llevar(libro, cafe, '0', uno.mes);
  expect((await tabla(libro, dos.mes)).map((x) => x[0])).toEqual(['Mercaderías e insumos']);
  expect((await tabla(libro, uno.mes)).map((x) => x[0])).toEqual(['Mercaderías e insumos', 'Café en grano']);
  expect((await consultarInicioStock(actor, libro))!.compras_por_cuenta).toEqual({});
});

// Una transacción queda abierta mientras la otra espera el mismo libro; al soltarla, la segunda sigue.
async function mientras<T>(primera: (tx: Tx) => Promise<unknown>, segunda: () => Promise<T>) {
  let soltar!: () => void; let lista!: (pid: number) => void;
  const puerta = new Promise<void>((r) => { soltar = r; });
  const tomada = new Promise<number>((r) => { lista = r; });
  const una = conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await primera(tx as Tx);
    lista(pid);
    await puerta;
  }));
  const pid = await Promise.race([tomada, una.then(() => { throw new Error('la primera terminó antes'); })]);
  const otra = segunda().then((valor) => ({ valor }), (error: unknown) => ({ error }));
  try {
    await conPostgres((bd) => expect.poll(async () =>
      (await bd`select 1 from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))`).length, { timeout: 4000 }).toBeGreaterThan(0));
  } finally {
    soltar();
  }
  await una;
  return otra;
}

test('criterio 8: el alta y el cierre del mes a la vez esperan su turno, en los dos órdenes (control negativo 7)', async () => {
  const { libro } = await crearLibro();
  const { id } = await op<{ id: string }>('preparar_cierre', { libro_id: libro, mes: uno.dia1, resultado_control: 'ok' });
  const cierre = await mientras((tx) => enSql(tx, 'crear_cuenta_compra', pedidoAlta(libro, '5000000', uno.mes)),
    () => aprobarCierre(actor, randomUUID(), id, { segundo_factor: dueno.segundoFactor() }));
  expect(cierre).not.toHaveProperty('error');
  expect((await foto(libro)).pares).toHaveLength(2);

  // Al revés: el cierre tiene el libro y el alta espera; cuando sigue, el mes ya está cerrado.
  const otro = (await crearLibro()).libro;
  const antes = await foto(otro);
  // El mismo bloqueo que toma la aprobación del cierre.
  const cerrando = async (tx: Tx) => { await tx`select 1 from public.libros where id = ${otro} for no key update`; await cerrarEnTx(tx, otro, [uno]); };
  const mientrasCierra = async (preparar: (tx: Tx) => Promise<unknown>) => {
    let error: unknown;
    await enTransaccionDePrueba(async (cierre) => {
      await cerrando(cierre);
      await enTransaccionDePrueba(async (tx) => {
        await preparar(tx);
        await tx`set local lock_timeout = '1s'`;
        error = await tx.savepoint((sp) => enSql(sp, 'crear_cuenta_compra', pedidoAlta(otro, '0', uno.mes))).then(() => null, (e: unknown) => e);
      });
    });
    return error;
  };
  expect(await mientrasCierra(async () => undefined)).toMatchObject({ code: '55P03' }); // Espera.
  // Control negativo: sin el bloqueo del libro no espera, y entra en un mes que se está cerrando.
  expect(await mientrasCierra(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.libro_para_compras(uuid)', ' for update;', ';');
    await cambiarFuncion(tx, 'finperz_privado.exigir_periodo_abierto(uuid,date)', 'perform 1 from public.libros where id = p_libro for no key update;', '');
    await cambiarFuncion(tx, 'finperz_privado.crear_cuenta(uuid,text,text)', ' for no key update of l', '');
  })).toBeNull();
  expect(await mientras(cerrando, () => alta(otro, '5000000', uno.mes))).toMatchObject({ error: { codigo: 'conflicto', message: expect.stringContaining('está cerrado') } });
  expect(await foto(otro)).toEqual(antes);
});

test('criterio 8: repetir el pedido no repite nada, y con otro mes es otro pedido', async () => {
  const { libro } = await crearLibro();
  const clave = randomUUID();
  const nueva = await alta(libro, '5000000', uno.mes, 'Cervezas', clave);
  const despues = await foto(libro);
  expect(await alta(libro, '5000000', uno.mes, 'Cervezas', clave)).toEqual(nueva);
  await expect(alta(libro, '5000000', actual.mes, 'Cervezas', clave)).rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(alta(libro, '5000000', uno.mes)).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('Ya tenés una cuenta con ese nombre') });
  await expect(llevar(libro, nueva.id, '0', uno.mes)).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('ya lleva stock') });
  expect(await foto(libro)).toEqual(despues);
});

test('criterio 9: los pares que ya existían conservan su mes, y sin elegir rige el mes en curso', async () => {
  const { libro, compras } = await crearLibro(dos.dia1);
  const nueva = await alta(libro, '0');
  expect(nueva).toMatchObject({ mes_inicio: actual.mes, fecha_inicio: actual.dia1 });
  const pares = (await foto(libro)).pares;
  expect(pares.find((x) => x.cuenta_compras_id === nueva.id)!.mes_inicio).toBe(actual.dia1);
  expect(pares.find((x) => x.cuenta_compras_id === compras)!.mes_inicio).toBe(dos.dia1);
  // El mismo texto de la migración, sobre pares sin mes. Las 22:00 del último día en Argentina ya son el mes siguiente en UTC.
  const completar = /update public\.pares_stock p set mes_inicio[\s\S]*?;/.exec(migracion)![0];
  await enTransaccionDePrueba(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`alter table public.pares_stock alter column mes_inicio drop not null`;
    await tx`update public.pares_stock set mes_inicio = null, creado_en = ${`${uno.fin} 22:00-03`}::timestamptz where libro_id = ${libro}`;
    await tx.unsafe(completar);
    const filas = await tx`select cuenta_compras_id as id, mes_inicio::text as mes from public.pares_stock where libro_id = ${libro}`;
    expect(Object.fromEntries(filas.map((x) => [x.id, x.mes]))).toEqual({ [compras]: dos.dia1, [nueva.id]: uno.dia1 });
  });
});

test('criterio 9: al fijar el inicio de un libro sin abrir, sus cuentas de stock cuentan desde ahí (control negativo 5)', async () => {
  const { libro } = await crearLibro(uno.dia1, 0);
  const fijar = async (tx: Tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    await tx`reset role`;
    await tx`select finperz_privado.fijar_fecha_arranque(${libro}, ${dos.dia10}, true)`;
    expect(await tx`select mes_inicio::text as mes from public.pares_stock where libro_id = ${libro}`).toEqual([{ mes: dos.dia1 }]);
  };
  await rojoSin(fijar, 'finperz_privado.fijar_fecha_arranque(uuid,date,boolean)', "set mes_inicio = date_trunc('month', p_fecha::timestamp)::date", 'set mes_inicio = mes_inicio');
});

test('criterio 11: Café en grano empieza en 0, sus compras del mes entran y el conteo separa costo de stock (control negativo 4)', async () => {
  const { libro, caja } = await crearLibro(uno.dia1, 0);
  const cafe = await conCompras(libro, caja, 'Café en grano', [[uno.dia10, '30000000']]);
  const { asiento_id, cuenta_stock } = await llevar(libro, cafe, '0', uno.mes);
  expect(asiento_id).toBeNull();
  expect(await tabla(libro, uno.mes)).toEqual([['Café en grano', '0', '30000000', null, 'falta']]);
  // Sin pase no hay movimientos en su cuenta de stock: el mes entra solo por el que se eligió.
  await rojoSin(async (tx) => {
    const filas = await tx`select cuenta_compras_id from finperz_privado.stock_del_mes(${libro}, ${uno.dia1})`;
    expect(filas.map((x) => x.cuenta_compras_id)).toContain(cafe);
  }, 'finperz_privado.stock_del_mes(uuid,date)', 'p.mes_inicio <= p_mes', "date_trunc('month', p.creado_en at time zone 'America/Argentina/Buenos_Aires')::date <= p_mes");
  const s = await contar(libro, uno.mes, { [cafe]: '8000000' });
  expect(await asientoDe(s.cuentas[0].asiento_ajuste_id!)).toEqual({ fecha: uno.fin, renglones: [[cuenta_stock.id, '8000000', '0'], [cafe, '0', '8000000']] });
  expect(await tabla(libro, uno.mes)).toEqual([['Café en grano', '0', '30000000', '22000000', 'contado']]);
  expect(await costoDelResultado(libro, uno.mes)).toBe('22000000');
  expect((await tabla(libro, actual.mes))[0].slice(0, 2)).toEqual(['Café en grano', '8000000']);
});

test('criterio 12: con el mes anterior sin contar no se pasa stock desde el siguiente (control negativo 8)', async () => {
  const { libro, compras, caja, stock } = await crearLibro();
  const aviso = async () => (await consultarInicioStock(actor, libro))!.meses.map((x) => x.mes_anterior_sin_contar);
  const frenado = async (mes?: string) => {
    const antes = await foto(libro);
    await expect(alta(libro, '5000000', mes)).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringMatching(/^Para pasar stock desde [a-z]+, primero contá el stock de ([a-z]+)\. O elegí \1\.$/) });
    expect(await foto(libro)).toEqual(antes);
  };
  expect(await aviso()).toEqual([null, uno.mes]);
  await frenado(actual.mes);
  await frenado(); // Sin elegir mes rige el actual, con el mismo freno.
  await rojoSin(rechazaAlta(libro, '5000000', actual.mes, 'stock_inicial_mes_anterior_sin_contar'), ABRIR, 'if v_sin_contar is not null then', 'if false then');
  expect((await alta(libro, '0', actual.mes, 'Hielo')).asiento_id).toBeNull();
  // Contado, pero con una compra posterior al conteo: hay que revisarlo y sigue siendo provisorio.
  await contar(libro, uno.mes, { [compras]: '9000000' });
  await asiento(libro, uno.dia10, compras, caja, '1000000');
  expect((await tabla(libro, uno.mes))[0][4]).toBe('revisar');
  await frenado(actual.mes);
  await contar(libro, uno.mes, { [compras]: '10000000' });
  expect(await aviso()).toEqual([null, null]);
  const nueva = await alta(libro, '5000000', actual.mes);
  expect(await asientoDe(nueva.asiento_id!)).toEqual({ fecha: actual.dia1, renglones: [[nueva.cuenta_stock.id, '5000000', '0'], [stock, '0', '5000000']] });
});

test('criterio 12: el freno rige también sin mes_inicio: con importe da 409 y no deja nada; con cero pasa', async () => {
  const { libro } = await crearLibro();
  const antes = await foto(libro);
  const pedir = (nombre: string, inicial: string) => crearCompraApi(solicitud(dueno.token, `/libros/${libro}/cuentas/compras`, 'POST',
    { nombre, tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: inicial }, randomUUID()), contexto(libro));
  await conEstado(pedir('Cervezas', '1'), 409);
  expect(await foto(libro)).toEqual(antes);
  // En rojo si el freno solo mirara los pedidos que eligen mes.
  await rojoSin(rechazaAlta(libro, '1', undefined, 'stock_inicial_mes_anterior_sin_contar'), ABRIR, 'if v_sin_contar is not null then', 'if v_sin_contar is not null and p_mes is not null then');
  expect(await foto(libro)).toEqual(antes);
  const { asiento_id, mes_inicio } = await conEstado(pedir('Hielo', '0'), 201) as Alta;
  expect([asiento_id, mes_inicio.slice(0, 7)]).toEqual([null, actual.mes]);
  const despues = await foto(libro);
  expect([despues.cuentas.length - antes.cuentas.length, despues.pares.length - antes.pares.length, despues.asientos]).toEqual([2, 1, antes.asientos]);
});

test('criterio 13: corregir un conteo no puede dejar menos que lo que ya se pasó (control negativo 9)', async () => {
  for (const pases of [['5000000'], ['3000000', '2000000']]) {
    const { libro, compras } = await crearLibro();
    await contar(libro, uno.mes, { [compras]: '10000000' });
    for (const [i, importe] of pases.entries()) await alta(libro, importe, actual.mes, `Bebida ${i + 1}`);
    const antes = await foto(libro);
    await expect(contar(libro, uno.mes, { [compras]: '4000000' })).rejects.toMatchObject({ codigo: 'conflicto',
      message: `Ya pasaste $ 50.000,00 a otra cuenta ${pases.length > 1 ? 'hasta el' : 'el'} ${actual.corto}: en Mercaderías e insumos no puede haber quedado menos. Revisá el conteo. Si está bien, el pase se corrige a mano.` });
    const { huella } = await consultarStockMes(actor, libro, uno.mes);
    await rojoSin(async (tx) => {
      await expect(tx.savepoint((sp) => enSql(sp, 'registrar_conteo_stock', { libro_id: libro, mes: uno.mes, huella, conteos: [{ cuenta_compras_id: compras, contado: '4000000' }] })))
        .rejects.toMatchObject({ constraint_name: 'conteo_stock_debajo_de_pase' });
    }, 'finperz_privado.registrar_conteo_stock(jsonb)', 'perform finperz_privado.exigir_pases_cubiertos(v_fila.cuenta_stock_id, v_fin);', 'null;');
    expect(await foto(libro)).toEqual(antes);
    await contar(libro, uno.mes, { [compras]: '5000000' });
    expect((await tabla(libro, uno.mes))[0]).toEqual(['Mercaderías e insumos', '20000000', '0', '15000000', 'contado']);
  }
});

test('criterio 13: con tres meses seguidos, corregir el primero mira los pases y no el conteo del medio (control negativo 9)', async () => {
  const { libro, compras } = await crearLibro(dos.dia1);
  await contar(libro, dos.mes, { [compras]: '10000000' });
  await contar(libro, uno.mes, { [compras]: '6000000' });
  await alta(libro, '5000000', actual.mes);
  // Lo que quedó en el medio, $ 60.000, sigue cubriendo el pase: vale corregir el primero a $ 80.000.
  const corregir = aceptaConteo(libro, dos.mes, { [compras]: '8000000' });
  await enTransaccionDePrueba(corregir);
  // En rojo como estaba antes: el ajuste viejo del mes del medio achicaba lo que había.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, PASES, SIN_AJUSTES, '');
    await cambiarFuncion(tx, PASES, CON_COMPRAS, '');
    await expect(corregir(tx)).rejects.toMatchObject(enRojo);
  });
  await contar(libro, dos.mes, { [compras]: '8000000' });
  expect((await tabla(libro, dos.mes))[0]).toEqual(['Mercaderías e insumos', '20000000', '0', '12000000', 'contado']);
  expect((await tabla(libro, uno.mes))[0].slice(1)).toEqual(['8000000', '0', null, 'revisar']);
  // Lo que no alcanza se sigue rechazando: ni menos que el pase en el primero, ni al recontar el del medio.
  const antes = await foto(libro);
  const mensaje = `Ya pasaste $ 50.000,00 a otra cuenta el ${actual.corto}: en Mercaderías e insumos no puede haber quedado menos. Revisá el conteo. Si está bien, el pase se corrige a mano.`;
  await expect(contar(libro, dos.mes, { [compras]: '4999999' })).rejects.toMatchObject({ codigo: 'conflicto', message: mensaje });
  await expect(contar(libro, uno.mes, { [compras]: '4999999' })).rejects.toMatchObject({ codigo: 'conflicto', message: mensaje });
  expect(await foto(libro)).toEqual(antes);
  await contar(libro, uno.mes, { [compras]: '5000000' });
  expect((await tabla(libro, uno.mes))[0].slice(1)).toEqual(['8000000', '0', '3000000', 'contado']);
});

test('criterio 13: el aviso suma los pases de todos los meses hasta el que no alcanza', async () => {
  const { libro, compras } = await crearLibro(dos.dia1);
  await contar(libro, dos.mes, { [compras]: '10000000' });
  const primera = await alta(libro, '3000000', uno.mes, 'Bebida 1');
  await contar(libro, uno.mes, { [compras]: '7000000', [primera.id]: '3000000' });
  await alta(libro, '2000000', actual.mes, 'Bebida 2');
  const antes = await foto(libro);
  await expect(contar(libro, dos.mes, { [compras]: '4000000' })).rejects.toMatchObject({ codigo: 'conflicto',
    message: `Ya pasaste $ 50.000,00 a otra cuenta hasta el ${actual.corto}: en Mercaderías e insumos no puede haber quedado menos. Revisá el conteo. Si está bien, el pase se corrige a mano.` });
  expect(await foto(libro)).toEqual(antes);
  await contar(libro, dos.mes, { [compras]: '5000000' });
});

test('criterio 13: el ajuste por conteo del mismo día del pase no achica lo que había', async () => {
  const { libro, compras, stock } = await crearLibro(dos.dia1);
  await contar(libro, dos.mes, { [compras]: '10000000' });
  const bebida = await alta(libro, '0', uno.mes, 'Bebida');
  // Un pase a mano el último día, la misma fecha que lleva el ajuste por conteo.
  await asiento(libro, uno.fin, bebida.cuenta_stock.id, stock, '5000000');
  await contar(libro, uno.mes, { [compras]: '1000000', [bebida.id]: '5000000' });
  await rojoSin(aceptaConteo(libro, dos.mes, { [compras]: '8000000' }), PASES, SIN_AJUSTES, '');
  await expect(contar(libro, dos.mes, { [compras]: '4999999' })).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringMatching(/^Ya pasaste \$ 50\.000,00 a otra cuenta el /) });
  await contar(libro, dos.mes, { [compras]: '5000000' });
});

test('criterio 13: las compras del mes del medio también cubren el pase', async () => {
  const { libro, compras, caja } = await crearLibro(dos.dia1);
  await contar(libro, dos.mes, { [compras]: '4000000' });
  await asiento(libro, uno.dia10, compras, caja, '6000000');
  await contar(libro, uno.mes, { [compras]: '10000000' });
  await alta(libro, '5000000', actual.mes);
  // $ 30.000 más $ 60.000 comprados: el mes del medio puede tener lo que se pasó. Lo comprado en el mes del pase no cubre nada.
  await asiento(libro, actual.dia1, compras, caja, '9000000');
  await rojoSin(aceptaConteo(libro, dos.mes, { [compras]: '3000000' }), PASES, CON_COMPRAS, '');
  await contar(libro, dos.mes, { [compras]: '3000000' });
  await expect(contar(libro, uno.mes, { [compras]: '4999999' })).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringMatching(/^Ya pasaste \$ 50\.000,00 /) });
  await contar(libro, uno.mes, { [compras]: '5000000' });
});

test('criterio 12: si el mes anterior no tuvo nada para contar, no frena; con saldo sin contar, sí', async () => {
  const avisos = async (libro: string) => (await consultarInicioStock(actor, libro))!.meses.map((x) => x.mes_anterior_sin_contar);
  // Sin movimientos, y contado en cero dos meses atrás.
  const sinNada = (await crearLibro(uno.dia1, 0)).libro;
  const enCero = await crearLibro(dos.dia1);
  await contar(enCero.libro, dos.mes, { [enCero.compras]: '0' });
  expect([await avisos(sinNada), await avisos(enCero.libro)]).toEqual([[null, null], [null, null, null]]);
  for (const libro of [sinNada, enCero.libro]) {
    // El motivo ya no es contar un mes vacío: lo que falta es stock para pasar.
    await rojoSin(rechazaAlta(libro, '1', actual.mes, 'stock_inicial_supera_saldo'), SIN_CONTAR,
      "and exists (select 1 from finperz_privado.stock_del_mes(p_libro.id, a.mes) s where s.cuenta_stock_id = p_general and s.situacion <> 'contado')",
      "and not exists (select 1 from finperz_privado.stock_del_mes(p_libro.id, a.mes) s where s.cuenta_stock_id = p_general and s.situacion = 'contado')");
    expect((await alta(libro, '0', actual.mes)).asiento_id).toBeNull();
  }
  // Con saldo y sin movimientos ese mes, falta contarlo.
  const conSaldo = await crearLibro(dos.dia1);
  await contar(conSaldo.libro, dos.mes, { [conSaldo.compras]: '10000000' });
  expect(await avisos(conSaldo.libro)).toEqual([null, null, uno.mes]);
  await rojoSin(rechazaAlta(conSaldo.libro, '1', actual.mes, 'stock_inicial_mes_anterior_sin_contar'), ABRIR, 'if v_sin_contar is not null then', 'if false then');
});

test('los meses para elegir solo los ve quien tiene acceso al libro (control negativo 6)', async () => {
  const { libro } = await crearLibro();
  await expect(consultarInicioStock(actorTercero, libro)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await rojoSin(async (tx) => {
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(tx.savepoint((sp) => sp`select public.consultar_inicio_stock(${libro})`)).rejects.toMatchObject({ code: 'P0002' });
  }, 'public.consultar_inicio_stock(uuid)', " and public.tiene_permiso(sujeto_id, 'ver')", '');
  const abiertas = await conPostgres((bd) => bd`select r from unnest(array['anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp']) r
    where has_function_privilege(r, 'public.consultar_inicio_stock(uuid)', 'execute')`);
  expect(abiertas.slice()).toEqual([{ r: 'authenticated' }]);
  // Mientras la base no tenga la consulta, la app no falla.
  await conPostgres((bd) => bd`alter function public.consultar_inicio_stock(uuid) rename to consultar_inicio_stock_guardada`);
  try {
    expect(await consultarInicioStock(actor, libro)).toBeNull();
  } finally {
    await conPostgres((bd) => bd`alter function public.consultar_inicio_stock_guardada(uuid) rename to consultar_inicio_stock`);
  }
});

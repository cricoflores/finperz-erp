// #474 · Conteo de stock de fin de mes. Café Ejemplo, datos 100% inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as cargarPlanApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { GET as stockApi, POST as contarApi } from '../../apps/web/app/api/v1/libros/[id]/stock-mes/route';
import { POST as credencialApi } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { operarEnApp } from '../../apps/web/app/operaciones';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarAvisoStock, consultarControlCierreFudo, consultarInicioNegocio, consultarResultadoMes, consultarStockMes, ejecutarComando, listarAsientos, UsuarioAutenticado,
  type ActorOperacion, type StockMes,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Tx = Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0];
type Comando = Parameters<typeof ejecutarComando>[1];
type Cafe = Awaited<ReturnType<typeof crearCafe>>;
const enRojo = { name: 'AssertionError' };
const registrar = 'finperz_privado.registrar_conteo_stock(jsonb)';
const delMes = 'finperz_privado.stock_del_mes(uuid,date)';
let dueno: Sesion; let lector: Sesion; let tercero: Sesion;
let actor: UsuarioAutenticado; let actorLector: UsuarioAutenticado; let actorTercero: UsuarioAutenticado;
// El mes que se cuenta es el anterior al de hoy: ya terminó y sigue abierto, corra cuando corra la prueba.
let f: { mes: string; dia1: string; dia10: string; fin: string; previo: string; siguiente1: string; siguiente: string; finSiguiente: string };

beforeAll(async () => {
  await prepararMotor();
  [dueno, lector, tercero] = [
    await entrar(`cs-dueno-${randomUUID()}@example.com`, true),
    await entrar(`cs-lector-${randomUUID()}@example.com`, true),
    await entrar(`cs-tercero-${randomUUID()}@example.com`, true),
  ];
  actor = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorLector = await UsuarioAutenticado.desdeToken(lector.token, 'app');
  actorTercero = await UsuarioAutenticado.desdeToken(tercero.token, 'app');
  [f] = await conPostgres((bd) => bd<(typeof f)[]>`
    select to_char(d, 'YYYY-MM') as mes, d::text as dia1, (d + 9)::text as dia10, ((d + interval '1 month')::date - 1)::text as fin,
      (d - 1)::text as previo, (d + interval '1 month')::date::text as siguiente1, to_char(d + interval '1 month', 'YYYY-MM') as siguiente,
      ((d + interval '2 months')::date - 1)::text as "finSiguiente"
    from (select (date_trunc('month', finperz_privado.hoy_en_argentina()) - interval '1 month')::date as d) x`);
}, 90_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(quien: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) {
  return ejecutarComando(quien, comando, clave, datos) as Promise<T>;
}

const asiento = (libro: string, fecha: string, debe: string, haber: string, importe: string) =>
  op<{ id: string }>(actor, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo: 'Asiento inventado #474',
    renglones: [{ cuenta_id: debe, debe: importe }, { cuenta_id: haber, haber: importe }],
  });

async function crearLibro() {
  const { id: sujeto } = await op<{ id: string }>(actor, 'crear_sujeto', {
    nombre: `Café Ejemplo ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await conEstado(cargarPlanApi(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro}`);
  const c = Object.fromEntries(filas.map((x) => [x.codigo, x.id])) as Record<string, string>;
  return { sujeto, libro, c, caja: c['1.1.01.01'], general: { compras: c['5.1.01'], stock: c['1.1.06.01'] } };
}

async function abrirPar(libro: string, nombre: string, desde: string | null = f.dia1) {
  const x = await op<{ id: string; cuenta_stock: { id: string } }>(actor, 'crear_cuenta_compra',
    { libro_id: libro, nombre, tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0' });
  // El par nace en el mes de hoy: se lo corre al mes que se cuenta.
  if (desde) {
    await conPostgres((bd) => bd.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.pares_stock set creado_en = ${`${desde} 12:00-03`}::timestamptz, mes_inicio = date_trunc('month', ${desde}::timestamp)::date where cuenta_compras_id = ${x.id}`;
    }));
  }
  return { compras: x.id, stock: x.cuenta_stock.id };
}

// Los importes de la maqueta, en centavos.
async function crearCafe() {
  const base = await crearLibro();
  const { libro, caja, general } = base;
  const leche = await abrirPar(libro, 'Leche');
  const hielo = await abrirPar(libro, 'Hielo');
  await asiento(libro, f.previo, general.stock, caja, '40000000');
  await asiento(libro, f.dia1, hielo.stock, general.stock, '1000000');
  await asiento(libro, f.dia10, general.compras, caja, '120000000');
  await asiento(libro, f.dia10, leche.compras, caja, '8000000');
  await asiento(libro, f.dia10, hielo.compras, caja, '5000000');
  return { ...base, leche, hielo };
}

const quedo = ({ general, leche, hielo }: Cafe, cambios: Record<string, string> = {}) =>
  [[general.compras, '35000000'], [hielo.compras, '500000'], [leche.compras, '1000000']]
    .map(([cuenta_compras_id, contado]) => ({ cuenta_compras_id, contado: cambios[cuenta_compras_id] ?? contado }));

async function pedido(libro: string, conteos: object[], mes = f.mes) {
  const { huella } = await consultarStockMes(actor, libro, mes);
  return { libro_id: libro, mes, huella, conteos };
}
const contar = async (libro: string, conteos: object[], mes = f.mes) =>
  op<StockMes>(actor, 'registrar_conteo_stock', await pedido(libro, conteos, mes));
const linea = (s: StockMes, compras: string) => s.cuentas.find((x) => x.cuenta_compras_id === compras)!;
const numeros = (x: { inicial_centavos: string; compras_centavos: string; contado_centavos: string | null; costo_centavos: string | null }) =>
  [x.inicial_centavos, x.compras_centavos, x.contado_centavos, x.costo_centavos];

async function saldo(cuenta: string, hasta = f.fin) {
  const [{ s }] = await conPostgres((bd) => bd<{ s: string }[]>`
    select coalesce(sum(r.debe) - sum(r.haber), 0)::text as s from public.renglones r join public.asientos a on a.id = r.asiento_id
    where r.cuenta_id = ${cuenta} and a.fecha <= ${hasta}`);
  return s;
}

async function foto(libro: string) {
  return conPostgres(async (bd) => ({
    asientos: (await bd`select id, tipo, fecha::text, revierte_a from public.asientos where libro_id = ${libro} order by numero`).slice(),
    conteos: (await bd`select id, cuenta_compras_id, final::text, asiento_ajuste_id, reemplazado_en from public.conteos_stock
      where libro_id = ${libro} order by registrado_en, cuenta_compras_id`).slice(),
  }));
}

// Corre la fecha en que se guardó el conteo vigente, en hora de Argentina.
const fechar = (libro: string, dia1: string, cuando: string) => conPostgres((bd) => bd.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await tx`update public.conteos_stock set registrado_en = ${`${cuando}-03`}::timestamptz where libro_id = ${libro} and mes = ${dia1} and reemplazado_en is null`;
}));

async function costoDelResultado(libro: string, mes = f.mes) {
  const { egresos } = await consultarResultadoMes(actor, libro, mes);
  return egresos.filter((x) => x.codigo.startsWith('5.1.')).reduce((s, x) => s + BigInt(x.importe_centavos), 0n).toString();
}

async function enSql(tx: Tx, comando: string, datos: object, clave = randomUUID()) {
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
  return tx`select respuesta from public.ejecutar_comando(${clave}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
}
const conDia = (datos: { mes: string }) => ({ ...datos, mes: `${datos.mes}-01` });

async function cambiarFuncion(tx: Tx, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, () => nuevo));
}

async function enTx(tx: Tx, libro: string, mes = f.dia1) {
  const [{ s }] = await tx<{ s: StockMes }[]>`select finperz_privado.resumen_stock_mes(${libro}, ${mes}) as s`;
  return s;
}

// Los meses anteriores ya están cerrados: el cierre va en orden.
const cerrarAnteriores = (libro: string, hasta = f.previo) => conPostgres((bd) => bd.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    select l.id, m::date, 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueña Inventada', now() from public.libros l,
      generate_series(date_trunc('month', l.fecha_arranque::timestamp), ${hasta}::timestamp, interval '1 month') m where l.id = ${libro}`;
}));

async function cerrarEnTx(tx: Tx, libro: string) {
  await tx`set local session_replication_role = replica`;
  await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en) values (${libro}, ${f.dia1}, 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueña Inventada', now())`;
  await tx`set local session_replication_role = origin`;
}

test('criterios 1, 2 y 8 (G1, G2, G6): la tabla de la maqueta, el ajuste, el Resultado y los saldos coinciden', async () => {
  const cafe = await crearCafe();
  const { libro, general, leche, hielo } = cafe;
  const antes = await consultarStockMes(actor, libro, f.mes);
  expect(antes.cuentas.map((x) => [x.nombre, ...numeros(x), x.situacion])).toEqual([
    ['Mercaderías e insumos', '39000000', '120000000', null, null, 'falta'],
    ['Leche', '0', '8000000', null, null, 'falta'],
    ['Hielo', '1000000', '5000000', null, null, 'falta'],
  ]);
  expect(numeros(antes.total)).toEqual(['40000000', '133000000', null, null]);
  expect(await costoDelResultado(libro)).toBe('133000000');

  const ruta = `/libros/${libro}/stock-mes`;
  const cuerpo = { mes: f.mes, huella: antes.huella, conteos: quedo(cafe) };
  const clave = randomUUID();
  const guardar = () => contarApi(solicitud(dueno.token, ruta, 'POST', cuerpo, clave), contexto(libro));
  const guardado = await conEstado(guardar(), 201) as StockMes;
  expect(guardado.cuentas.map((x) => [x.nombre, ...numeros(x), x.situacion])).toEqual([
    ['Mercaderías e insumos', '39000000', '120000000', '35000000', '124000000', 'contado'],
    ['Leche', '0', '8000000', '1000000', '7000000', 'contado'],
    ['Hielo', '1000000', '5000000', '500000', '5500000', 'contado'],
  ]);
  expect(numeros(guardado.total)).toEqual(['40000000', '133000000', '36500000', '136500000']);
  expect(await conEstado(stockApi(solicitud(dueno.token, `${ruta}?mes=${f.mes}`), contexto(libro)), 200)).toEqual(guardado);
  expect(await costoDelResultado(libro)).toBe(guardado.total.costo_centavos);
  expect([await saldo(general.stock), await saldo(leche.stock), await saldo(hielo.stock)]).toEqual(['35000000', '1000000', '500000']);

  const ajustes = await conPostgres((bd) => bd`select a.fecha::text, r.cuenta_id, r.debe::text, r.haber::text from public.asientos a
    join public.renglones r on r.asiento_id = a.id where a.libro_id = ${libro} and a.tipo = 'ajuste_stock' order by a.numero, r.orden`);
  expect(ajustes.slice()).toEqual([
    [general.compras, '4000000', '0'], [general.stock, '0', '4000000'],
    [leche.stock, '1000000', '0'], [leche.compras, '0', '1000000'],
    [hielo.compras, '500000', '0'], [hielo.stock, '0', '500000'],
  ].map(([cuenta_id, debe, haber]) => ({ fecha: f.fin, cuenta_id, debe, haber })));
  expect((await listarAsientos(actor, libro, { origen: 'ajuste_stock' })) as unknown[]).toHaveLength(3);

  // G4: la misma clave no cuenta dos veces.
  const despues = await foto(libro);
  expect(await conEstado(guardar(), 201)).toEqual(guardado);
  expect(await foto(libro)).toEqual(despues);
});

test('compras sumadas dos veces o el ajuste tomado como compra: la tabla se separa del mayor (control negativo)', async () => {
  const cafe = await crearCafe();
  const { libro, general, leche, hielo } = cafe;
  const datos = conDia(await pedido(libro, quedo(cafe)));
  const cuadra = async (tx: Tx) => {
    await tx.savepoint((sp) => enSql(sp, 'registrar_conteo_stock', datos));
    await tx`reset role`;
    const s = await enTx(tx, libro);
    const [{ costo }] = await tx<{ costo: string }[]>`select sum(debe - haber)::text as costo from public.renglones
      where cuenta_id in ${tx([general.compras, leche.compras, hielo.compras])}`;
    expect([s.total.costo_centavos, s.total.compras_centavos, costo]).toEqual(['136500000', '133000000', '136500000']);
  };
  await enTransaccionDePrueba(cuadra);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, registrar, 'v_final::bigint - coalesce(sum(r.debe) - sum(r.haber), 0)',
      'v_final::bigint - v_fila.compras::bigint - coalesce(sum(r.debe) - sum(r.haber), 0)');
    await expect(cuadra(tx)).rejects.toMatchObject(enRojo);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, delMes, 'not (x.es_stock and x.ya_estaba)', 'not x.es_stock');
    await expect(cuadra(tx)).rejects.toMatchObject(enRojo);
  });
});

test('criterio 3: si quedó lo mismo que había, el conteo se guarda sin asiento', async () => {
  const { libro, caja, general } = await crearLibro();
  await asiento(libro, f.previo, general.stock, caja, '39000000');
  await asiento(libro, f.dia10, general.compras, caja, '120000000');
  const s = await contar(libro, [{ cuenta_compras_id: general.compras, contado: '39000000' }]);
  expect(s.cuentas).toMatchObject([{ costo_centavos: '120000000', situacion: 'contado', asiento_ajuste_id: null }]);
  const { asientos, conteos } = await foto(libro);
  expect(asientos.filter((a) => a.tipo === 'ajuste_stock')).toEqual([]);
  expect(conteos).toHaveLength(1);
});

test('lo cargado directo en stock es una compra y entra al costo una sola vez; una devolución la baja', async () => {
  const { libro, caja, general } = await crearLibro();
  await asiento(libro, f.previo, general.stock, caja, '1000');
  await asiento(libro, f.dia10, general.stock, caja, '500');
  await asiento(libro, f.dia10, general.compras, caja, '300');
  await asiento(libro, f.dia10, caja, general.compras, '100');
  const s = await contar(libro, [{ cuenta_compras_id: general.compras, contado: '400' }]);
  expect(numeros(s.cuentas[0])).toEqual(['1000', '700', '400', '1300']);
  expect([await costoDelResultado(libro), await saldo(general.stock)]).toEqual(['1300', '400']);
});

test('criterio 4: vacío no es cero y una cuenta de menos no guarda ninguna (control negativo)', async () => {
  const cafe = await crearCafe();
  const { libro, leche, general } = cafe;
  const antes = await foto(libro);
  const sinLeche = quedo(cafe).filter((x) => x.cuenta_compras_id !== leche.compras);
  await expect(contar(libro, sinLeche)).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('cuánto quedó en Leche') });
  for (const contado of ['', ' ', '-1', '1.5', null, undefined, 0]) {
    await expect(contar(libro, [...sinLeche, { cuenta_compras_id: leche.compras, contado }]), String(contado)).rejects.toMatchObject({ codigo: 'entrada' });
  }
  await expect(contar(libro, [...quedo(cafe), { cuenta_compras_id: cafe.c['5.3.01'], contado: '0' }])).rejects.toMatchObject({ codigo: 'entrada' });
  await expect(contar(libro, [...quedo(cafe), { cuenta_compras_id: leche.compras, contado: '5' }])).rejects.toMatchObject({ codigo: 'entrada' });
  expect(await foto(libro)).toEqual(antes);
  const datos = conDia(await pedido(libro, [...sinLeche, { cuenta_compras_id: leche.compras, contado: '' }]));
  const rechaza = (tx: Tx) => expect(tx.savepoint((sp) => enSql(sp, 'registrar_conteo_stock', datos))).rejects.toMatchObject({ constraint_name: 'conteo_stock_incompleto' });
  await enTransaccionDePrueba(rechaza);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, registrar, "if v_final is null or v_final !~ '^[0-9]{1,18}$' then", "v_final := coalesce(nullif(v_final, ''), '0'); if false then");
    await expect(rechaza(tx)).rejects.toMatchObject(enRojo);
  });
  // Cero escrito sí vale.
  const s = await contar(libro, quedo(cafe, { [leche.compras]: '0', [general.compras]: '0' }));
  expect(linea(s, leche.compras)).toMatchObject({ contado_centavos: '0', costo_centavos: '8000000', asiento_ajuste_id: null });
});

test('criterios 5 y 6 (G3): de más se rechaza con la cuenta, y si una falla no queda nada (control negativo)', async () => {
  const cafe = await crearCafe();
  const { libro, hielo } = cafe;
  const antes = await foto(libro);
  const deMas = quedo(cafe, { [hielo.compras]: '6000001' });
  await expect(contar(libro, deMas)).rejects.toMatchObject({
    codigo: 'conflicto', message: 'En Hielo quedó más que lo que había más lo comprado. Revisá el conteo o faltan compras.',
  });
  expect(await foto(libro)).toEqual(antes);
  const datos = conDia(await pedido(libro, deMas));
  const rechaza = async (tx: Tx) => {
    await expect(tx.savepoint((sp) => enSql(sp, 'registrar_conteo_stock', datos))).rejects.toMatchObject({ constraint_name: 'conteo_stock_de_mas' });
    await tx`reset role`;
    expect((await tx`select 1 from public.conteos_stock where libro_id = ${libro}`)).toHaveLength(0);
    expect((await tx`select 1 from public.asientos where libro_id = ${libro} and tipo = 'ajuste_stock'`)).toHaveLength(0);
  };
  await enTransaccionDePrueba(rechaza);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, registrar, 'if v_final::numeric > v_fila.inicial + v_fila.compras then', 'if false then');
    await expect(rechaza(tx)).rejects.toMatchObject(enRojo);
  });
  // Conteo a medias: la última cuenta falla en silencio y las otras quedan.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, registrar, "raise sqlstate 'FZ409' using constraint = 'conteo_stock_de_mas',\n        message = format('En %s quedó más que lo que había más lo comprado. Revisá el conteo o faltan compras.', v_fila.nombre);", 'continue;');
    await expect(rechaza(tx)).rejects.toMatchObject(enRojo);
  });
  // El tope exacto entra: no se usó nada.
  expect(linea(await contar(libro, quedo(cafe, { [hielo.compras]: '6000000' })), hielo.compras)).toMatchObject({ costo_centavos: '0' });
});

test('criterio 7 (G2): corregir revierte el ajuste y suma otro; lo que no cambia no se toca', async () => {
  const cafe = await crearCafe();
  const { libro, hielo, general } = cafe;
  await contar(libro, quedo(cafe));
  const antes = await foto(libro);
  const s = await contar(libro, quedo(cafe, { [hielo.compras]: '700000' }));
  const despues = await foto(libro);
  expect(despues.asientos.slice(0, antes.asientos.length)).toEqual(antes.asientos);
  const viejo = antes.conteos.find((x) => x.cuenta_compras_id === hielo.compras)!;
  expect(despues.asientos.slice(antes.asientos.length)).toMatchObject([
    { tipo: 'reversa', fecha: f.fin, revierte_a: viejo.asiento_ajuste_id }, { tipo: 'ajuste_stock', fecha: f.fin },
  ]);
  expect(despues.conteos.filter((x) => x.cuenta_compras_id === hielo.compras).map((x) => [x.final, x.reemplazado_en !== null]))
    .toEqual([['500000', true], ['700000', false]]);
  expect(despues.conteos.filter((x) => x.cuenta_compras_id === general.compras)).toHaveLength(1);
  expect(numeros(linea(s, hielo.compras))).toEqual(['1000000', '5000000', '700000', '5300000']);
  expect([await costoDelResultado(libro), await saldo(hielo.stock)]).toEqual([s.total.costo_centavos, '700000']);
  // Guardar de nuevo lo mismo no agrega nada.
  await contar(libro, quedo(cafe, { [hielo.compras]: '700000' }));
  expect(await foto(libro)).toEqual(despues);
  // Si alguien revirtió el ajuste a mano, el conteo queda para revisar y se puede rehacer.
  await op(actor, 'revertir_asiento', { asiento_id: linea(s, hielo.compras).asiento_ajuste_id, fecha: f.fin, motivo: 'Reversa inventada' });
  expect(linea(await consultarStockMes(actor, libro, f.mes), hielo.compras)).toMatchObject({ situacion: 'revisar', compras_centavos: '5000000', costo_centavos: null });
  expect(linea(await contar(libro, quedo(cafe, { [hielo.compras]: '700000' })), hielo.compras)).toMatchObject({ situacion: 'contado', costo_centavos: '5300000' });
  expect(await saldo(hielo.stock)).toBe('700000');
});

test('criterio 7: con el mes cerrado no se cuenta ni se corrige (control negativo)', async () => {
  const cafe = await crearCafe();
  const { libro, hielo } = cafe;
  await contar(libro, quedo(cafe));
  // Lo mismo que ya está: no hay asiento que lo frene, solo el control del comando.
  const igual = conDia(await pedido(libro, quedo(cafe)));
  const otro = { ...igual, conteos: quedo(cafe, { [hielo.compras]: '0' }) };
  const cerrado = async (tx: Tx) => {
    await cerrarEnTx(tx, libro);
    for (const datos of [igual, otro]) {
      await expect(tx.savepoint((sp) => enSql(sp, 'registrar_conteo_stock', datos))).rejects.toMatchObject({ constraint_name: 'periodo_cerrado' });
    }
    await tx`reset role`;
    expect((await enTx(tx, libro)).total.costo_centavos).toBe('136500000');
  };
  await enTransaccionDePrueba(cerrado);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, registrar, 'perform finperz_privado.exigir_periodo_abierto(v_libro.id, v_mes);', '');
    await expect(cerrado(tx)).rejects.toMatchObject(enRojo);
  });
});

test('criterio 9: sin conteo el control avisa y el mes se cierra igual, con segundo factor', async () => {
  const cafe = await crearCafe();
  const { libro } = cafe;
  expect(await consultarControlCierreFudo(actor, libro, f.mes, 'stock')).toEqual({
    estado: 'advertencia', falta_contar: ['Mercaderías e insumos', 'Leche', 'Hielo'], revisar: [], sin_cuenta_de_compras: [],
  });
  await cerrarAnteriores(libro);
  const { id } = await op<{ id: string }>(actor, 'preparar_cierre', { libro_id: libro, mes: f.dia1, resultado_control: 'ok' });
  await aprobarCierre(actor, randomUUID(), id, { segundo_factor: dueno.segundoFactor() });
  await expect(contar(libro, quedo(cafe))).rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await consultarControlCierreFudo(actor, libro, f.mes, 'stock')).toMatchObject({ estado: 'advertencia' });
});

test('#485: Inicio y Cierre siguen sin el aviso solo si no hay conteo; un error real no queda tapado', async () => {
  const { libro } = await crearCafe();
  const firma = 'finperz_privado.control_cierre_fudo(uuid,date,text)';
  const [{ original }] = await conPostgres((bd) => bd<{ original: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as original`);
  const falla = (codigo: string) => conPostgres(async (bd) => {
    const roto = original.replace(/\bbegin\b/i, `begin if p_control = 'stock' and p_libro = '${libro}' then raise sqlstate '${codigo}'; end if;`);
    expect(roto).not.toBe(original);
    await bd.unsafe(roto);
  });
  expect(await consultarAvisoStock(actor, libro, f.mes)).toMatchObject({ estado: 'advertencia' });
  expect((await consultarInicioNegocio(actor, libro, f.mes)).cierre.stock).toEqual({ falta_contar: 3, revisar: 0 });
  try {
    // Lo que contesta una base sin la rama del control o sin su función.
    for (const codigo of ['22023', '42883']) {
      await falla(codigo);
      expect(await consultarAvisoStock(actor, libro, f.mes), codigo).toBeNull();
      expect((await consultarInicioNegocio(actor, libro, f.mes)).cierre.stock, codigo).toBeNull();
    }
    for (const codigo of ['22012', '57014', '22003']) {
      await falla(codigo);
      const rechazo = codigo === '22003' ? { codigo: 'entrada' } : { code: codigo };
      await expect(consultarAvisoStock(actor, libro, f.mes), codigo).rejects.toMatchObject(rechazo);
      await expect(consultarInicioNegocio(actor, libro, f.mes), codigo).rejects.toMatchObject(rechazo);
    }
  } finally {
    await conPostgres((bd) => bd.unsafe(original));
  }
  // Antes del inicio del libro no hay qué contar; un libro ajeno sigue siendo un error.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.libros set fecha_arranque = ${f.siguiente1} where id = ${libro}`;
  }));
  expect(await consultarAvisoStock(actor, libro, f.mes)).toBeNull();
  await expect(consultarAvisoStock(actorTercero, libro, f.mes)).rejects.toMatchObject({ codigo: 'no_encontrado' });
});

test('criterio 9: los controles que frenan son los de siempre (control negativo)', async () => {
  const firma = 'finperz_privado.exigir_controles_cierre_fudo';
  const [{ definicion }] = await conPostgres((bd) => bd<{ definicion: string }[]>`
    select pg_get_functiondef(p.oid) as definicion from pg_proc p where p.oid::regproc::text = ${firma}`);
  expect(definicion).not.toContain('stock');
  expect(definicion).toMatch(/'caja'[\s\S]*'ventas'[\s\S]*'bandeja'[\s\S]*'arqueos'/);
});

test('criterio 10: una compra posterior o un cambio en lo que había dejan el conteo para revisar (control negativo)', async () => {
  const cafe = await crearCafe();
  const { libro, caja, leche, general } = cafe;
  await contar(libro, quedo(cafe));
  expect(await consultarControlCierreFudo(actor, libro, f.mes, 'stock')).toEqual({ estado: 'ok', falta_contar: [], revisar: [], sin_cuenta_de_compras: [] });
  await asiento(libro, f.dia10, leche.compras, caja, '100000');
  await asiento(libro, f.previo, general.stock, caja, '50000');
  const avisa = async (tx: Tx) => {
    const [{ c }] = await tx`select finperz_privado.control_stock(${libro}, ${f.dia1}) as c`;
    expect(c).toMatchObject({ estado: 'advertencia', falta_contar: [], revisar: ['Mercaderías e insumos', 'Leche'] });
  };
  await enTransaccionDePrueba(avisa);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, delMes, '(k.inicial, k.compras, k.final) is distinct from (m.inicial, m.compras, m.saldo)', 'false');
    await expect(avisa(tx)).rejects.toMatchObject(enRojo);
  });
  const viejo = await consultarStockMes(actor, libro, f.mes);
  expect(viejo.total.costo_centavos).toBeNull();
  const s = await contar(libro, quedo(cafe));
  expect(s.total).toMatchObject({ inicial_centavos: '40050000', compras_centavos: '133100000', costo_centavos: '136650000' });
  expect(await costoDelResultado(libro)).toBe('136650000');
});

test('criterio 11: una cuenta empieza a llevar stock después de contar; el ajuste viejo se revierte y se rehace (control negativo)', async () => {
  const { libro, caja, general } = await crearLibro();
  // Es el mes de hoy: ahí nace el stock propio de la cuenta.
  await asiento(libro, f.fin, general.stock, caja, '40000000');
  await cerrarAnteriores(libro, f.fin);
  const primero = await contar(libro, [{ cuenta_compras_id: general.compras, contado: '500000' }], f.siguiente);
  const datos = { libro_id: libro, nombre: 'Hielo', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '1000000' };
  const empieza = async (tx: Tx) => {
    const error = await tx.savepoint((sp) => enSql(sp, 'crear_cuenta_compra', datos)).then(() => null, (e: unknown) => e);
    expect(error).toBeNull();
  };
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.disponible_stock_mes(public.libros,uuid,date)', "and a.tipo_original = 'ajuste_stock'", 'and false');
    await expect(empieza(tx)).rejects.toMatchObject(enRojo);
  });
  const nueva = await op<{ id: string; cuenta_stock: { id: string } }>(actor, 'crear_cuenta_compra', datos);
  const medio = await consultarStockMes(actor, libro, f.siguiente);
  expect(medio.cuentas.map((x) => [x.nombre, x.inicial_centavos, x.situacion])).toEqual([['Mercaderías e insumos', '39000000', 'revisar'], ['Hielo', '1000000', 'falta']]);
  const s = await contar(libro, [{ cuenta_compras_id: general.compras, contado: '400000' }, { cuenta_compras_id: nueva.id, contado: '100000' }], f.siguiente);
  expect(s.cuentas.map((x) => x.contado_centavos)).toEqual(['400000', '100000']);
  // El mes de hoy todavía no terminó: con el conteo hecho el último día, queda en orden.
  await fechar(libro, f.siguiente1, `${f.finSiguiente} 12:00`);
  expect((await consultarStockMes(actor, libro, f.siguiente)).cuentas.map((x) => [x.costo_centavos, x.situacion])).toEqual([['38600000', 'contado'], ['900000', 'contado']]);
  expect(await costoDelResultado(libro, f.siguiente)).toBe('39500000');
  const { asientos } = await foto(libro);
  expect(asientos.filter((a) => a.revierte_a === primero.cuentas[0].asiento_ajuste_id)).toHaveLength(1);
});

test('criterio 12: lo contado es lo que había al empezar el mes siguiente, y corregirlo avisa en los dos', async () => {
  const cafe = await crearCafe();
  const { libro, hielo } = cafe;
  await contar(libro, quedo(cafe));
  const siguiente = await consultarStockMes(actor, libro, f.siguiente);
  expect(siguiente.cuentas.map((x) => [x.nombre, x.inicial_centavos, x.compras_centavos])).toEqual([
    ['Mercaderías e insumos', '35000000', '0'], ['Leche', '1000000', '0'], ['Hielo', '500000', '0'],
  ]);
  await contar(libro, quedo(cafe, { [cafe.general.compras]: '0', [hielo.compras]: '0', [cafe.leche.compras]: '0' }), f.siguiente);
  await fechar(libro, f.siguiente1, `${f.finSiguiente} 12:00`);
  expect(linea(await consultarStockMes(actor, libro, f.siguiente), hielo.compras)).toMatchObject({ situacion: 'contado' });
  await contar(libro, quedo(cafe, { [hielo.compras]: '600000' }));
  expect(linea(await consultarStockMes(actor, libro, f.siguiente), hielo.compras)).toMatchObject({ inicial_centavos: '600000', situacion: 'revisar' });
});

test('conteo anticipado: antes del último día del mes el control sigue avisando; volver a contar lo deja en orden (control negativo)', async () => {
  const cafe = await crearCafe();
  const { libro } = cafe;
  const nombres = ['Mercaderías e insumos', 'Leche', 'Hielo'];
  const control = () => consultarControlCierreFudo(actor, libro, f.mes, 'stock');
  await contar(libro, quedo(cafe));
  // La noche anterior en Argentina ya es el último día en hora universal: no alcanza.
  await fechar(libro, f.dia1, `${f.fin} 00:00`);
  expect(await control()).toMatchObject({ estado: 'ok', revisar: [] });
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.conteos_stock set registrado_en = registrado_en - interval '1 minute' where libro_id = ${libro}`;
  }));
  expect(await control()).toEqual({ estado: 'advertencia', falta_contar: [], revisar: nombres, sin_cuenta_de_compras: [] });
  const antes = await foto(libro);
  const datos = conDia(await pedido(libro, quedo(cafe)));
  const avisa = async (tx: Tx) => {
    const s = await enTx(tx, libro);
    expect(s.cuentas.map((x) => x.situacion)).toEqual(['revisar', 'revisar', 'revisar']);
    expect(s.total.costo_centavos).toBeNull();
  };
  await enTransaccionDePrueba(avisa);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, delMes, "::date < (p_mes + interval '1 month')::date - 1 then", '::date < p_mes then');
    await expect(avisa(tx)).rejects.toMatchObject(enRojo);
  });
  // Guardar lo mismo, todavía antes del último día, no agrega nada y sigue avisando.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.hoy_en_argentina()', "(now() at time zone 'America/Argentina/Buenos_Aires')::date", `'${f.dia10}'::date`);
    await tx.savepoint((sp) => enSql(sp, 'registrar_conteo_stock', datos));
    await tx`reset role`;
    expect(await tx`select 1 from public.conteos_stock where libro_id = ${libro}`).toHaveLength(3);
    await avisa(tx);
  });
  // Ya terminado el mes, los mismos importes alcanzan: queda otro conteo, con el mismo ajuste y sin asientos nuevos.
  const s = await contar(libro, quedo(cafe));
  expect(s.total.costo_centavos).toBe('136500000');
  expect(await control()).toMatchObject({ estado: 'ok', revisar: [] });
  const despues = await foto(libro);
  expect(despues.asientos).toEqual(antes.asientos);
  expect(despues.conteos).toHaveLength(6);
  const ajustes = (x: typeof antes) => x.conteos.filter((k) => !k.reemplazado_en).map((k) => k.asiento_ajuste_id).sort();
  expect(ajustes(despues)).toEqual(ajustes(antes));
  // Y desde ahí se corrige como siempre.
  await contar(libro, quedo(cafe, { [cafe.hielo.compras]: '0' }));
  expect([await saldo(cafe.hielo.stock), await costoDelResultado(libro)]).toEqual(['0', '137000000']);
});

test('una devolución mayor que lo disponible lo dice con el nombre de la cuenta (control negativo)', async () => {
  const cafe = await crearCafe();
  const { libro, caja, leche } = cafe;
  await asiento(libro, f.dia10, caja, leche.compras, '8000001');
  const enCero = quedo(cafe, { [leche.compras]: '0' });
  await expect(contar(libro, enCero)).rejects.toMatchObject({
    codigo: 'conflicto', message: 'En Leche se devolvió más que lo que había más lo comprado. Revisá esa devolución antes de contar.',
  });
  expect((await foto(libro)).conteos).toEqual([]);
  const datos = conDia(await pedido(libro, enCero));
  const rechaza = (tx: Tx) => expect(tx.savepoint((sp) => enSql(sp, 'registrar_conteo_stock', datos))).rejects.toMatchObject({ constraint_name: 'conteo_stock_negativo' });
  await enTransaccionDePrueba(rechaza);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, registrar, 'if v_fila.inicial + v_fila.compras < 0 then', 'if false then');
    await expect(rechaza(tx)).rejects.toMatchObject(enRojo);
  });
  // Corregida la devolución, se cuenta.
  await asiento(libro, f.dia10, leche.compras, caja, '2');
  expect(linea(await contar(libro, enCero), leche.compras)).toMatchObject({ costo_centavos: '1', situacion: 'contado' });
});

test('G1: los conteos no se borran ni se vacían, tampoco desde la base (control negativo)', async () => {
  const cafe = await crearCafe();
  await contar(cafe.libro, quedo(cafe));
  const ordenes = [
    ['conteos_stock_no_borrar', `delete from public.conteos_stock where libro_id = '${cafe.libro}'`],
    ['conteos_stock_inmutables_truncate', 'truncate public.conteos_stock'],
  ];
  for (const [disparador, orden] of ordenes) {
    const rechaza = (tx: Tx) => expect(tx.savepoint((sp) => sp.unsafe(orden)))
      .rejects.toMatchObject({ code: '23001', constraint_name: 'conteos_stock_inmutables' });
    await enTransaccionDePrueba(rechaza);
    await enTransaccionDePrueba(async (tx) => {
      await tx.unsafe(`drop trigger ${disparador} on public.conteos_stock`);
      await expect(rechaza(tx)).rejects.toMatchObject(enRojo);
    });
  }
});

test('un libro que empieza el último día del mes también puede llevar stock por cuenta después de contar (control negativo)', async () => {
  const { libro, general, c } = await crearLibro();
  const empieza = async (tx: Tx) => {
    await cambiarFuncion(tx, 'finperz_privado.hoy_en_argentina()', "(now() at time zone 'America/Argentina/Buenos_Aires')::date", `'${f.fin}'::date`);
    await tx`update public.libros set fecha_arranque = ${f.fin} where id = ${libro}`;
    const [{ id }] = await tx<{ id: string }[]>`insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      values (${libro}, ${f.fin}, 'apertura', 'Apertura inventada', ${dueno.id}, 'persona', 'app') returning id`;
    await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda) values
      (${id}, 1, ${general.stock}, 1000, 0, 'ARS'), (${id}, 2, ${c['3.1.01']}, 0, 1000, 'ARS')`;
    const correr = async (comando: string, datos: object) => {
      const error = await tx.savepoint((sp) => enSql(sp, comando, datos)).then(() => null, (e: unknown) => e);
      await tx`reset role`;
      expect(error).toBeNull();
    };
    const conteo = async (conteos: object[]) => correr('registrar_conteo_stock',
      { libro_id: libro, mes: f.dia1, huella: (await enTx(tx, libro)).huella, conteos });
    await conteo([{ cuenta_compras_id: general.compras, contado: '300' }]);
    await correr('crear_cuenta_compra', { libro_id: libro, nombre: 'Hielo', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '400' });
    const medio = await enTx(tx, libro);
    expect(medio.cuentas.map((x) => [x.nombre, x.inicial_centavos, x.situacion])).toEqual([['Mercaderías e insumos', '600', 'revisar'], ['Hielo', '400', 'falta']]);
    await conteo(medio.cuentas.map((x) => ({ cuenta_compras_id: x.cuenta_compras_id, contado: '100' })));
    expect((await enTx(tx, libro)).cuentas.map((x) => [x.costo_centavos, x.situacion])).toEqual([['500', 'contado'], ['300', 'contado']]);
  };
  await enTransaccionDePrueba(empieza);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.disponible_stock_mes(public.libros,uuid,date)', " and not (a.fecha = v_fecha and a.tipo = 'ajuste_stock')", '');
    await expect(empieza(tx)).rejects.toMatchObject(enRojo);
  });
});

test('qué cuentas entran: sin movimientos no, un par nuevo no va a meses anteriores y sin par activo se avisa aparte', async () => {
  const { libro, caja, general } = await crearLibro();
  const pan = await abrirPar(libro, 'Pan', null);
  await asiento(libro, f.dia10, pan.compras, caja, '1000');
  expect(await consultarStockMes(actor, libro, f.mes)).toMatchObject({ cuentas: [], sin_contar: [] });
  expect(await consultarControlCierreFudo(actor, libro, f.mes, 'stock')).toMatchObject({ estado: 'ok' });
  await asiento(libro, f.siguiente1, pan.compras, caja, '2000');
  expect((await consultarStockMes(actor, libro, f.siguiente)).cuentas).toMatchObject([{ nombre: 'Pan', compras_centavos: '2000' }]);
  await asiento(libro, f.dia10, general.stock, caja, '5000');
  await enTransaccionDePrueba(async (tx) => {
    await tx`delete from public.pares_stock where libro_id = ${libro} and cuenta_stock_id = ${general.stock}`;
    const s = await enTx(tx, libro);
    expect(s.cuentas).toEqual([]);
    expect(s.sin_contar).toMatchObject([{ nombre: 'Mercaderías e insumos', saldo_centavos: '5000', motivo: 'sin_cuenta_de_compras' }]);
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.cuentas set activa = false where id = ${general.compras}`;
    expect((await enTx(tx, libro)).sin_contar).toMatchObject([{ motivo: 'cuenta_desactivada' }]);
    const [{ c }] = await tx`select finperz_privado.control_stock(${libro}, ${f.dia1}) as c`;
    expect(c).toMatchObject({ estado: 'advertencia', sin_cuenta_de_compras: ['Mercaderías e insumos'] });
  });
});

test('si las compras cambiaron mientras contaba, el conteo no entra (control negativo)', async () => {
  const cafe = await crearCafe();
  const { libro, caja, leche } = cafe;
  const viejo = await pedido(libro, quedo(cafe));
  await asiento(libro, f.dia10, leche.compras, caja, '1');
  await expect(op(actor, 'registrar_conteo_stock', viejo)).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('cambiaron mientras contabas') });
  const cambio = (tx: Tx) => expect(tx.savepoint((sp) => enSql(sp, 'registrar_conteo_stock', conDia(viejo)))).rejects.toMatchObject({ constraint_name: 'conteo_stock_cambio' });
  await enTransaccionDePrueba(cambio);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, registrar, "->>'huella' is distinct from p_datos->>'huella'", "->>'huella' is null");
    await expect(cambio(tx)).rejects.toMatchObject(enRojo);
  });
  expect((await foto(libro)).conteos).toEqual([]);
});

// Una transacción queda abierta mientras la otra espera el mismo libro; al soltarla, la segunda sigue.
async function mientras<T>(primera: (tx: Tx) => Promise<unknown>, segunda: () => Promise<T>) {
  let soltar!: () => void; let lista!: (pid: number) => void;
  const puerta = new Promise<void>((r) => { soltar = r; });
  const tomada = new Promise<number>((r) => { lista = r; });
  const una = conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await primera(tx);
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

test('dos conexiones: contar mientras entra una compra, en los dos órdenes, sin bloqueos cruzados', async () => {
  const cafe = await crearCafe();
  const { libro, caja, leche } = cafe;
  const datos = await pedido(libro, quedo(cafe));
  const compra = {
    libro_id: libro, fecha: f.dia10, tipo: 'manual', motivo: 'Compra inventada',
    renglones: [{ cuenta_id: leche.compras, debe: '100' }, { cuenta_id: caja, haber: '100' }],
  };
  expect(await mientras((tx) => enSql(tx, 'registrar_asiento', compra), () => op(actor, 'registrar_conteo_stock', datos)))
    .toMatchObject({ error: { codigo: 'conflicto', message: expect.stringContaining('cambiaron mientras contabas') } });
  expect((await foto(libro)).conteos).toEqual([]);
  const vigente = conDia(await pedido(libro, quedo(cafe)));
  expect(await mientras((tx) => enSql(tx, 'registrar_conteo_stock', vigente), () => op(actor, 'registrar_asiento', compra)))
    .toMatchObject({ valor: { id: expect.any(String) } });
  expect(await consultarControlCierreFudo(actor, libro, f.mes, 'stock')).toMatchObject({ revisar: ['Leche'] });
  // Dos personas guardan a la vez lo que las dos vieron: entra uno solo.
  const ultimo = await pedido(libro, quedo(cafe));
  const dos = await Promise.allSettled([op(actor, 'registrar_conteo_stock', ultimo), op(actor, 'registrar_conteo_stock', ultimo)]);
  expect(dos.map((x) => x.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(dos.find((x) => x.status === 'rejected')).toMatchObject({ reason: { codigo: 'conflicto' } });
});

test('dos conexiones: contar mientras se cierra el mes, sin bloqueos cruzados', async () => {
  const cafe = await crearCafe();
  const { libro, hielo } = cafe;
  await cerrarAnteriores(libro);
  const { id } = await op<{ id: string }>(actor, 'preparar_cierre', { libro_id: libro, mes: f.dia1, resultado_control: 'ok' });
  const vigente = conDia(await pedido(libro, quedo(cafe)));
  const cierre = await mientras((tx) => enSql(tx, 'registrar_conteo_stock', vigente),
    () => aprobarCierre(actor, randomUUID(), id, { segundo_factor: dueno.segundoFactor() }));
  expect(cierre).not.toHaveProperty('error');
  expect((await consultarStockMes(actor, libro, f.mes)).total.costo_centavos).toBe('136500000');
  await expect(contar(libro, quedo(cafe, { [hielo.compras]: '0' }))).rejects.toMatchObject({ codigo: 'conflicto' });

  // Al revés: el cierre tiene el libro y el conteo espera; cuando sigue, el mes ya está cerrado.
  const otro = await crearCafe();
  const datos = await pedido(otro.libro, quedo(otro));
  const tarde = await mientras(async (tx) => {
    await tx`select 1 from public.libros where id = ${otro.libro} for update`;
    await cerrarEnTx(tx, otro.libro);
  }, () => op(actor, 'registrar_conteo_stock', datos));
  expect(tarde).toMatchObject({ error: { codigo: 'conflicto' } });
  expect((await foto(otro.libro)).conteos).toEqual([]);
});

test('G4 y G5: repetir la clave sin acceso no devuelve lo guardado (control negativo)', async () => {
  const cafe = await crearCafe();
  const { sujeto, libro } = cafe;
  const datos = await pedido(libro, quedo(cafe));
  const clave = randomUUID();
  await op(actor, 'registrar_conteo_stock', datos, clave);
  const repetir = (tx: Tx) => enSql(tx, 'registrar_conteo_stock', conDia(datos), clave);
  const sinAcceso = async (tx: Tx) => {
    await tx`update public.membresias set rol = 'lectura', permisos = array['ver'] where sujeto_id = ${sujeto} and usuario_id = ${dueno.id}`;
    await expect(tx.savepoint(repetir)).rejects.toMatchObject({ code: '42501' });
    await tx`reset role`;
    await tx`delete from public.membresias where sujeto_id = ${sujeto} and usuario_id = ${dueno.id}`;
    await expect(tx.savepoint(repetir)).rejects.toMatchObject({ code: 'P0002' });
  };
  await enTransaccionDePrueba(sinAcceso);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)', "perform finperz_privado.libro_para_conteo((p_datos->>'libro_id')::uuid);", 'null;');
    await expect(sinAcceso(tx)).rejects.toMatchObject(enRojo);
  });
});

test('G5 y G7: cuenta una persona que puede asentar; quien lee consulta; la IA, una credencial y otro usuario no', async () => {
  const cafe = await crearCafe();
  const { sujeto, libro } = cafe;
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`;
  });
  const datos = await pedido(libro, quedo(cafe));
  expect(await consultarStockMes(actorLector, libro, f.mes)).toMatchObject({ huella: datos.huella });
  await expect(op(actorLector, 'registrar_conteo_stock', datos)).rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(consultarStockMes(actorTercero, libro, f.mes)).rejects.toMatchObject({ codigo: 'no_encontrado', message: 'No se encontró el libro.' });
  await expect(op(actorTercero, 'registrar_conteo_stock', datos)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await conEstado(stockApi(solicitud('', `/libros/${libro}/stock-mes?mes=${f.mes}`), contexto(libro)), 401);
  await conEstado(contarApi(solicitud('', `/libros/${libro}/stock-mes`, 'POST', datos), contexto(libro)), 401);
  for (const mes of [null, '2026-13', '0000-01', '2999-01', '2001-01']) await expect((async () => consultarStockMes(actor, libro, mes))(), String(mes)).rejects.toMatchObject({ codigo: 'entrada' });

  const { token } = await conEstado(credencialApi(solicitud(dueno.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Inventado', segundo_factor: dueno.segundoFactor(),
  }), contexto(sujeto)), 201) as { token: string };
  const llamar = async (name: string, argumentos: object) => (await (await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { sujeto_id: sujeto, ...argumentos } } }),
  }))).json()).result?.structuredContent;
  expect(JSON.stringify(await llamar('consultar_stock_mes', { datos: { libro_id: libro, mes: f.mes } }))).toContain(datos.huella);
  expect(await llamar('registrar_conteo_stock', { datos, clave_idempotencia: randomUUID() })).toMatchObject({ estado: 403 });

  const soloPersona = async (tx: Tx) => {
    for (const contextoActor of [{ actor_tipo: 'ia', canal: 'app' }, { actor_tipo: 'persona', canal: 'app', credencial_id: randomUUID() }, { actor_tipo: 'persona', canal: 'tarea_programada' }]) {
      await expect(tx.savepoint(async (sp) => {
        await comoUsuarioSQL(sp, dueno.id, contextoActor);
        await sp`reset role`;
        await sp`select finperz_privado.registrar_conteo_stock(${JSON.stringify(conDia(datos))}::text::jsonb)`;
      })).rejects.toMatchObject({ constraint_name: 'conteo_stock_solo_persona' });
    }
  };
  await enTransaccionDePrueba(soloPersona);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.libro_para_conteo(uuid)', "or auth.jwt()->>'credencial_id' is not null then", 'then');
    await expect(soloPersona(tx)).rejects.toMatchObject(enRojo);
  });

  await operarEnApp(actor, 'registrar_conteo_stock', datos, randomUUID());
  const ver = (sesion: Sesion) => async (tx: Tx) => {
    await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await tx`select 1 from public.conteos_stock where libro_id = ${libro}`).toHaveLength(sesion === tercero ? 0 : 3);
    for (const cambio of ['delete from public.conteos_stock', 'update public.conteos_stock set final = 0']) {
      await expect(tx.savepoint((sp) => sp.unsafe(cambio))).rejects.toMatchObject({ code: '42501' });
    }
  };
  for (const sesion of [dueno, lector, tercero]) await enTransaccionDePrueba(ver(sesion));
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.conteos_stock disable row level security`;
    await expect(ver(tercero)(tx)).rejects.toMatchObject(enRojo);
  });
  const [auditoria] = await conPostgres((bd) => bd`select count(*)::int as n from public.auditoria where sujeto_id = ${sujeto} and accion = 'registrar_conteo_stock'`);
  expect(auditoria.n).toBe(3);
  const abiertas = await conPostgres((bd) => bd`select p.proname, r from pg_proc p, unnest(array['anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp']) r
    where (p.pronamespace = 'finperz_privado'::regnamespace and p.proname in ('stock_del_mes', 'resumen_stock_mes', 'exigir_mes_stock', 'libro_para_conteo',
      'registrar_conteo_stock', 'control_stock') or p.proname = 'consultar_stock_mes') and has_function_privilege(r, p.oid, 'execute')`);
  expect(abiertas.slice()).toEqual([{ proname: 'consultar_stock_mes', r: 'authenticated' }]);
});

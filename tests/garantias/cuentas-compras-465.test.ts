// #465 · Tipo de gasto y cuentas de compras con stock. Datos 100% inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as cargarPlanApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as crearCompraApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/compras/route';
import { POST as llevarStockApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/stock/route';
import { PUT as tipoGastoApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/tipo-gasto/route';
import { POST as credencialApi } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { operarEnApp } from '../../apps/web/app/operaciones';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  consultarEstadoResultados, consultarPlanCuentas, ejecutarComando, listarCuentas, UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Tx = Parameters<Parameters<typeof enTransaccionDePrueba>[0]>[0];
type Comando = Parameters<typeof ejecutarComando>[1];
type Alta = {
  id: string; codigo: string; nombre: string; tipo_gasto: string; asiento_id: string | null;
  cuenta_stock: { id: string; codigo: string; nombre: string } | null;
};
type Libro = Awaited<ReturnType<typeof crearLibro>>;
const enRojo = { name: 'AssertionError' };
const migracion = readFileSync(new URL('../../supabase/migrations/20270131120000_cuentas_compras_base.sql', import.meta.url), 'utf8');
let dueno: Sesion; let lector: Sesion; let tercero: Sesion;
let actor: UsuarioAutenticado; let actorLector: UsuarioAutenticado; let actorTercero: UsuarioAutenticado;
let hoy: string; let primero: string; let mesAnterior: string;

beforeAll(async () => {
  await prepararMotor();
  [dueno, lector, tercero] = [
    await entrar(`cc-dueno-${randomUUID()}@example.com`, true),
    await entrar(`cc-lector-${randomUUID()}@example.com`, true),
    await entrar(`cc-tercero-${randomUUID()}@example.com`, true),
  ];
  actor = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorLector = await UsuarioAutenticado.desdeToken(lector.token, 'app');
  actorTercero = await UsuarioAutenticado.desdeToken(tercero.token, 'app');
  [{ hoy, primero, anterior: mesAnterior }] = await conPostgres((bd) => bd<{ hoy: string; primero: string; anterior: string }[]>`
    select h::text as hoy, date_trunc('month', h)::date::text as primero, (date_trunc('month', h)::date - 1)::text as anterior
    from (select finperz_privado.hoy_en_argentina() as h) x`);
}, 90_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(quien: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) {
  return ejecutarComando(quien, comando, clave, datos) as Promise<T>;
}

async function crearLibro(general = '40000000') {
  const { id: sujeto } = await op<{ id: string }>(actor, 'crear_sujeto', {
    nombre: `Empresa ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await conEstado(cargarPlanApi(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${libro}`);
  const c = Object.fromEntries(filas.map((f) => [f.codigo, f.id])) as Record<string, string>;
  if (general !== '0') {
    await asiento(libro, mesAnterior, c['1.1.06.01'], c['1.1.01.01'], general);
    await cerrarAnteriores(libro);
  }
  return { sujeto, libro, c };
}

// Los meses anteriores ya están cerrados: con lo de Mercaderías sin contar no se puede pasar stock (#508).
const cerrarAnteriores = (libro: string) => conPostgres((bd) => bd.begin(async (tx) => {
  await tx`set local session_replication_role = replica`;
  await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    select l.id, m::date, 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueña Inventada', now() from public.libros l,
      generate_series(date_trunc('month', l.fecha_arranque::timestamp), ${mesAnterior}::timestamp, interval '1 month') m where l.id = ${libro}`;
}));

function asiento(libro: string, fecha: string, debe: string, haber: string, importe: string) {
  return op<{ id: string }>(actor, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo: 'Asiento inventado #465',
    renglones: [{ cuenta_id: debe, debe: importe }, { cuenta_id: haber, haber: importe }],
  });
}

const alta = (libro: string, nombre: string, tipo_gasto: string, extra: object = {}, clave: string = randomUUID()) =>
  op<Alta>(actor, 'crear_cuenta_compra', { libro_id: libro, nombre, tipo_gasto, ...extra }, clave);
const hielo = (libro: string, stock_inicial = '1000000', clave: string = randomUUID()) =>
  alta(libro, 'Hielo', 'mercaderia', { lleva_stock: true, stock_inicial }, clave);

async function foto(libro: string) {
  return conPostgres(async (bd) => ({
    cuentas: (await bd`select id, codigo, nombre, padre_id, renglon_resultado, tipo_gasto, activa from public.cuentas where libro_id = ${libro} order by codigo`).slice(),
    pares: (await bd`select cuenta_compras_id, cuenta_stock_id from public.pares_stock where libro_id = ${libro} order by 1`).slice(),
    asientos: (await bd`select id from public.asientos where libro_id = ${libro} order by numero`).slice(),
  }));
}

async function saldo(cuenta: string) {
  const [{ s }] = await conPostgres((bd) => bd<{ s: string }[]>`
    select coalesce(sum(debe) - sum(haber), 0)::text as s from public.renglones where cuenta_id = ${cuenta}`);
  return s;
}

async function enSql(tx: Tx, comando: string, datos: object) {
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
  return tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
}

async function cambiarFuncion(tx: Tx, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

async function propuesta(tx: Tx, { libro, c }: Libro, contrapartida: string | null) {
  const [imp] = await tx<{ id: string }[]>`
    insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
    values (${libro}, 'csv_generico', ${randomUUID().replaceAll('-', '').repeat(2)}, 'inventado.csv', ${c['1.1.01.01']}, 1,
      ${dueno.id}, 'persona', 'app') returning id`;
  const [p] = await tx<{ id: string }[]>`
    insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
    values (${libro}, ${imp.id}, 2, ${hoy}, 'Compra de hielo inventada', 'salida', 1000, ${c['1.1.01.01']}, ${contrapartida}) returning id`;
  return p.id;
}

test('criterio 1: cada egreso del plan tiene su tipo y cuatro quedan sin clasificar', async () => {
  const { libro } = await crearLibro('0');
  const { cuentas } = await consultarPlanCuentas(actor, libro);
  const egresos = cuentas.filter((c) => c.tipo === 'egreso' && c.imputable);
  const de = (tipo: string | null) => egresos.filter((c) => c.tipo_gasto === tipo).map((c) => c.codigo);
  expect(de('mercaderia')).toEqual(['5.1.01', '5.1.02', '5.1.03']);
  expect(de('sueldos')).toEqual(['5.2.01', '5.2.02', '5.2.03', '5.2.04']);
  expect(de('administrativo')).toEqual(['5.3.01', '5.3.02', '5.3.03', '5.3.04', '5.3.07', '5.3.10', '5.3.11', '5.3.12', '5.3.13', '5.3.14', '5.3.15']);
  expect(de('comercial')).toEqual(['5.3.05', '5.3.09']);
  expect(de('bancario_financiero')).toEqual(['5.3.06', '5.5.01', '5.5.02', '5.5.04']);
  expect(de('impuestos')).toEqual(['5.4.01', '5.4.02', '5.4.03', '5.4.04']);
  expect(de(null)).toEqual(['5.3.08', '5.5.03', '5.6.01', '5.6.02', '5.7.01']);
  expect(cuentas.filter((c) => c.tipo !== 'egreso' && c.tipo_gasto)).toEqual([]);
});

test('criterios 1 y 8: los negocios de hoy quedan clasificados y con el par general, sin tocar nada más', async () => {
  const { libro, c } = await crearLibro('0');
  await op(actor, 'crear_cuenta', { cuenta_id: c['5.1'], nombre: 'Compras propias inventadas' });
  await op(actor, 'crear_cuenta', { cuenta_id: c['5.3'], nombre: 'Gasto propio inventado' });
  const antes = await foto(libro);
  expect(antes.pares).toEqual([{ cuenta_compras_id: c['5.1.01'], cuenta_stock_id: c['1.1.06.01'] }]);
  expect(antes.cuentas.find((x) => x.codigo === '5.1.50')).toMatchObject({ tipo_gasto: 'mercaderia' });
  expect(antes.cuentas.find((x) => x.codigo === '5.3.50')).toMatchObject({ tipo_gasto: null });
  const tipos = /update public\.cuentas c set tipo_gasto = pb[\s\S]*?;/.exec(migracion)![0];
  const pares = /\$\$;\s*create trigger cuentas_par_general[\s\S]*?;\s*(insert into public\.pares_stock[\s\S]*?;)/.exec(migracion)![1];
  await enTransaccionDePrueba(async (tx) => {
    await tx`delete from public.pares_stock`;
    await tx`update public.cuentas set tipo_gasto = null where libro_id = ${libro}`;
    await tx.unsafe(tipos); await tx.unsafe(pares);
    expect((await tx`select id, codigo, nombre, padre_id, renglon_resultado, tipo_gasto, activa from public.cuentas
      where libro_id = ${libro} order by codigo`).slice()).toEqual(antes.cuentas);
    expect((await tx`select cuenta_compras_id, cuenta_stock_id from public.pares_stock where libro_id = ${libro}`).slice()).toEqual(antes.pares);
  });
});

test('criterio 2 (G1, G2, G4, G7): Hielo con stock nace entero, una sola vez y no cambia el total ni el Resultado', async () => {
  const { sujeto, libro, c } = await crearLibro();
  await asiento(libro, primero, c['5.1.01'], c['1.1.01.01'], '700000');
  const mes = primero.slice(0, 7);
  const resultado = await consultarEstadoResultados(actor, libro, { meses: [mes] });
  const clave = randomUUID();
  const pedido = { nombre: 'Hielo', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '1000000' };
  const crear = () => crearCompraApi(solicitud(dueno.token, `/libros/${libro}/cuentas/compras`, 'POST', pedido, clave), contexto(libro));
  const nueva = await conEstado(crear(), 201) as Alta;
  expect(nueva).toMatchObject({
    codigo: '5.1.50', nombre: 'Compras - Hielo', tipo_gasto: 'mercaderia', cuenta_stock: { codigo: '1.1.06.50', nombre: 'Stock - Hielo' },
  });
  const despues = await foto(libro);
  expect(await conEstado(crear(), 201)).toEqual(nueva);
  expect(await foto(libro)).toEqual(despues);
  expect(despues.pares).toContainEqual({ cuenta_compras_id: nueva.id, cuenta_stock_id: nueva.cuenta_stock!.id });
  expect([await saldo(c['1.1.06.01']), await saldo(nueva.cuenta_stock!.id), await saldo(nueva.id)]).toEqual(['39000000', '1000000', '0']);
  expect(await consultarEstadoResultados(actor, libro, { meses: [mes] })).toEqual(resultado);
  await conPostgres(async (bd) => {
    expect((await bd`select a.fecha::text, a.tipo, sum(r.debe)::text as debe, sum(r.haber)::text as haber from public.asientos a
      join public.renglones r on r.asiento_id = a.id where a.id = ${nueva.asiento_id} group by a.id`)[0])
      .toEqual({ fecha: primero, tipo: 'manual', debe: '1000000', haber: '1000000' });
    expect((await bd`select 1 from public.auditoria where sujeto_id = ${sujeto} and accion = 'llevar_stock_cuenta'`)).toHaveLength(1);
  });
  await expect(alta(libro, 'Otra', 'mercaderia', {}, clave)).rejects.toMatchObject({ codigo: 'conflicto' });
  const plan = await consultarPlanCuentas(actor, libro);
  expect(plan.cuentas.find((x) => x.id === nueva.id)).toMatchObject({ cuenta_stock_id: nueva.cuenta_stock!.id, admite_alta_libre: false });
});

test('criterios 3, 4 y 5: sin stock nace una sola cuenta, en su rubro y su renglón', async () => {
  const { libro } = await crearLibro('0');
  const casos: [string, string, string, string, string][] = [
    ['Verdura', 'mercaderia', '5.1.50', 'Compras - Verdura', 'cmv_mercaderia'],
    ['Uniformes', 'sueldos', '5.2.50', 'Uniformes', 'personal'],
    ['Fumigación', 'administrativo', '5.3.50', 'Fumigación', 'administrativos'],
    ['Folletos', 'comercial', '5.3.51', 'Folletos', 'comercializacion'],
    ['Comisión por giros', 'bancario_financiero', '5.5.50', 'Comisión por giros', 'financieros'],
    ['Sellos', 'impuestos', '5.4.50', 'Sellos', 'impuestos'],
  ];
  for (const [nombre, tipo, codigo, final, renglon] of casos) {
    const antes = await foto(libro);
    const nueva = await alta(libro, nombre, tipo);
    expect(nueva).toMatchObject({ codigo, nombre: final, tipo_gasto: tipo, cuenta_stock: null });
    const despues = await foto(libro);
    expect(despues.cuentas).toHaveLength(antes.cuentas.length + 1);
    expect(despues.pares).toEqual(antes.pares);
    expect(despues.cuentas.find((x) => x.id === nueva.id)).toMatchObject({ renglon_resultado: renglon, tipo_gasto: tipo });
  }
  const antes = await foto(libro);
  await expect(alta(libro, 'Desinfección', 'administrativo', { lleva_stock: true }))
    .rejects.toMatchObject({ codigo: 'entrada', message: 'Solo la mercadería puede llevar stock.' });
  await expect(alta(libro, 'Harina', 'mercaderia', { stock_inicial: '100' })).rejects.toMatchObject({ codigo: 'entrada' });
  await expect(alta(libro, 'Compras - ', 'mercaderia')).rejects.toMatchObject({ codigo: 'entrada' });
  // Vacío no es cero: si lleva stock hay que decir cuánto había, aunque sea 0.
  const falta = /indicá en centavos lo que ya había al empezar el mes/;
  await expect(alta(libro, 'Harina', 'mercaderia', { lleva_stock: true })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringMatching(falta) });
  const verdura = antes.cuentas.find((x) => x.codigo === '5.1.50')!.id;
  await expect(op(actor, 'llevar_stock_cuenta', { libro_id: libro, cuenta_id: verdura } as object))
    .rejects.toMatchObject({ codigo: 'entrada', message: expect.stringMatching(falta) });
  await enTransaccionDePrueba(async (tx) => {
    await expect(enSql(tx, 'llevar_stock_cuenta', { libro_id: libro, cuenta_id: verdura })).rejects.toThrow(falta);
  });
  expect(await foto(libro)).toEqual(antes);
});

test('criterio 6: ponerle tipo a una cuenta no cambia nada más de ella ni el Resultado', async () => {
  const { sujeto, libro, c } = await crearLibro('0');
  const propia = await op<{ id: string }>(actor, 'crear_cuenta', { cuenta_id: c['5.3'], nombre: 'Alquiler de depósito inventado' });
  await asiento(libro, primero, propia.id, c['1.1.01.01'], '500000');
  const mes = primero.slice(0, 7);
  const [antes, resultado] = [await foto(libro), await consultarEstadoResultados(actor, libro, { meses: [mes] })];
  await conEstado(tipoGastoApi(solicitud(dueno.token, `/libros/${libro}/cuentas/${propia.id}/tipo-gasto`, 'PUT', { tipo_gasto: 'comercial' }),
    { params: Promise.resolve({ id: libro, cuentaId: propia.id }) }), 200);
  const despues = await foto(libro);
  expect(despues).toEqual({ ...antes, cuentas: antes.cuentas.map((x) => x.id === propia.id ? { ...x, tipo_gasto: 'comercial' } : x) });
  expect(await consultarEstadoResultados(actor, libro, { meses: [mes] })).toEqual(resultado);
  const auditoria = await conPostgres((bd) => bd`select 1 from public.auditoria where sujeto_id = ${sujeto} and accion = 'asignar_tipo_gasto'`);
  expect(auditoria).toHaveLength(1);
  const poner = (cuenta: string, tipo_gasto: string) => op(actor, 'asignar_tipo_gasto', { libro_id: libro, cuenta_id: cuenta, tipo_gasto });
  await expect(poner(c['4.1.01'], 'comercial')).rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(poner(c['5.3'], 'comercial')).rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(poner(c['5.1.01'], 'comercial')).rejects.toThrow('tiene que seguir siendo de mercadería');
});

test('criterio 7: una cuenta que ya existe, también 5.1.02, empieza a llevar stock desde este mes', async () => {
  const { libro, c } = await crearLibro();
  await asiento(libro, primero, c['5.1.02'], c['1.1.01.01'], '300000');
  const antes = (await foto(libro)).cuentas.find((x) => x.codigo === '5.1.02');
  const nueva = await conEstado(llevarStockApi(
    solicitud(dueno.token, `/libros/${libro}/cuentas/${c['5.1.02']}/stock`, 'POST', { stock_inicial: '2000000' }),
    { params: Promise.resolve({ id: libro, cuentaId: c['5.1.02'] }) }), 200) as Alta;
  expect(nueva).toMatchObject({ codigo: '5.1.02', cuenta_stock: { codigo: '1.1.06.50', nombre: 'Stock - Descartables y envases' } });
  expect((await foto(libro)).cuentas.find((x) => x.codigo === '5.1.02')).toEqual(antes);
  expect([await saldo(c['1.1.06.01']), await saldo(nueva.cuenta_stock!.id)]).toEqual(['38000000', '2000000']);

  // «Compras - Verdura» suma stock después sin renombrarse ni repetir el prefijo; no hay nada para pasar.
  const verdura = await alta(libro, 'Verdura', 'mercaderia');
  const llevar = (cuenta: string) => op<Alta>(actor, 'llevar_stock_cuenta', { libro_id: libro, cuenta_id: cuenta, stock_inicial: '0' });
  expect(await llevar(verdura.id)).toMatchObject({ nombre: 'Compras - Verdura', asiento_id: null, cuenta_stock: { nombre: 'Stock - Verdura' } });
  await expect(llevar(verdura.id)).rejects.toThrow('ya lleva stock');
  await expect(llevar(c['5.1.01'])).rejects.toThrow('ya lleva stock');
  await expect(llevar(c['5.3.01'])).rejects.toThrow('Solo una cuenta activa de mercadería');
  await op(actor, 'asignar_tipo_gasto', { libro_id: libro, cuenta_id: verdura.id, tipo_gasto: 'mercaderia' });
  await expect(llevar(c['5.1'])).rejects.toThrow('Solo una cuenta activa de mercadería');
  // Clasificada como mercadería pero fuera del rubro: el par no la admite y no queda la cuenta de stock suelta.
  await op(actor, 'asignar_tipo_gasto', { libro_id: libro, cuenta_id: c['5.3.07'], tipo_gasto: 'mercaderia' });
  const previa = await foto(libro);
  await expect(llevar(c['5.3.07'])).rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await foto(libro)).toEqual(previa);
});

test('criterio 9: un nombre repetido se rechaza sin mirar mayúsculas, acentos ni prefijo, también a la vez', async () => {
  const { libro } = await crearLibro();
  await hielo(libro);
  const antes = await foto(libro);
  for (const nombre of ['hielo', ' HIÉLO ', 'Compras - Hielo', 'stock - hielo']) {
    await expect(alta(libro, nombre, 'mercaderia', { lleva_stock: true, stock_inicial: '0' }))
      .rejects.toMatchObject({ codigo: 'conflicto', message: 'Ya tenés una cuenta con ese nombre: 5.1.50 Compras - Hielo. Usá esa o poné otro nombre.' });
  }
  await expect(alta(libro, 'ALQUILER', 'administrativo')).rejects.toThrow('5.3.01 Alquiler');
  expect(await foto(libro)).toEqual(antes);
  const carrera = await Promise.allSettled([alta(libro, 'Pan', 'mercaderia', { lleva_stock: true, stock_inicial: '0' }), alta(libro, 'pan', 'mercaderia', { lleva_stock: true, stock_inicial: '0' })]);
  expect(carrera.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect((await foto(libro)).pares).toHaveLength(antes.pares.length + 1);
  // En dos rubros distintos no comparten la fila del rubro: los ordena el bloqueo del libro.
  for (const nombre of ['Flete', 'Bolsas', 'Etiquetas']) {
    const dos = await Promise.allSettled([alta(libro, nombre, 'mercaderia'), alta(libro, nombre, 'administrativo')]);
    expect(dos.map((x) => x.status).sort(), nombre).toEqual(['fulfilled', 'rejected']);
    expect(dos.find((x) => x.status === 'rejected')).toMatchObject({ reason: { codigo: 'conflicto', message: expect.stringContaining('Ya tenés una cuenta con ese nombre') } });
  }
});

test('criterio 10: una cuenta de stock no es destino en la Bandeja ni en una regla (control negativo)', async () => {
  const datos = await crearLibro();
  const { libro, c } = datos;
  const { cuenta_stock: stock, id: compras } = await hielo(libro);
  const cuentas = await listarCuentas(actor, libro);
  expect(cuentas.filter((x) => x.solo_stock).map((x) => x.codigo)).toEqual(['1.1.06.01', '1.1.06.50']);
  const pendiente = await conPostgres((bd) => bd.begin((tx) => propuesta(tx as Tx, datos, null)));
  const corregir = (cuenta: string, extra: object = {}) => op(actor, 'corregir_propuesta', { propuesta_id: pendiente, contrapartida_id: cuenta, ...extra });
  const mensaje = 'Es una cuenta de stock: el gasto se carga en su cuenta de compras.';
  for (const cuenta of [stock!.id, c['1.1.06.01']]) {
    await expect(corregir(cuenta)).rejects.toMatchObject({ codigo: 'conflicto', message: mensaje });
    await expect(corregir(cuenta, { ensenar_regla: 'hielo' })).rejects.toMatchObject({ codigo: 'conflicto', message: mensaje });
  }
  const rechazadas = async (tx: Tx) => {
    // Un negocio sin par general también las rechaza: no depende del par.
    await tx`delete from public.pares_stock where libro_id = ${libro}`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`reset role`;
    for (const cuenta of [stock!.id, c['1.1.06.01']]) {
      await expect(tx.savepoint((sp) => sp`insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por)
        values (${libro}, 'concepto', 'hielo', ${cuenta}, ${dueno.id})`)).rejects.toMatchObject({ constraint_name: 'cuenta_stock_no_es_destino' });
      await expect(tx.savepoint((sp) => propuesta(sp, datos, cuenta))).rejects.toMatchObject({ constraint_name: 'cuenta_stock_no_es_destino' });
      expect((await tx`select finperz_privado.cuenta_para_propuestas(l, ${cuenta}::uuid) as sirve from public.libros l where id = ${libro}`)[0].sirve).toBe(false);
    }
  };
  await enTransaccionDePrueba(rechazadas);
  for (const tabla of ['reglas', 'propuestas']) {
    await enTransaccionDePrueba(async (tx) => {
      await tx.unsafe(`alter table public.${tabla} disable trigger ${tabla}_destino_stock`);
      await expect(rechazadas(tx)).rejects.toMatchObject(enRojo);
    });
  }
  // Los asientos manuales contra esas cuentas siguen permitidos.
  await asiento(libro, hoy, stock!.id, c['1.1.06.01'], '1000');
  await corregir(compras, { ensenar_regla: 'hielo' });
});

// Deja una regla activa y dos pendientes (uno de la regla, otro corregido a mano) hacia la cuenta, como antes de esta ficha.
async function dejarViejos(tx: Tx, datos: Libro, cuenta: string) {
  const triggers = ['reglas disable trigger reglas_destino_stock', 'propuestas disable trigger propuestas_destino_stock',
    'propuestas disable trigger propuestas_destino_stock_cambio'];
  for (const t of triggers) await tx.unsafe(`alter table public.${t}`);
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
  await tx`reset role`;
  const [regla] = await tx<{ id: string }[]>`insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por)
    values (${datos.libro}, 'concepto', 'hielo', ${cuenta}, ${dueno.id}) returning id`;
  const [deRegla, aMano, confirmada] = [await propuesta(tx, datos, cuenta), await propuesta(tx, datos, cuenta), await propuesta(tx, datos, cuenta)];
  await tx`update public.propuestas set regla_id = ${regla.id} where id = ${deRegla}`;
  await tx`update public.propuestas set corregida_por = ${dueno.id}, corregida_en = now() where id = ${aMano}`;
  await enSql(tx, 'confirmar_propuestas', { libro_id: datos.libro, propuestas: [confirmada] });
  await tx`reset role`;
  for (const t of triggers) await tx.unsafe(`alter table public.${t.replace('disable', 'enable')}`);
  return { regla: regla.id, deRegla, aMano, confirmada };
}
const pasoViejos = /alter table public\.reglas disable trigger[\s\S]*?alter table public\.reglas enable trigger[^;]*;/.exec(migracion)![0];

test('reglas y pendientes viejos hacia stock pasan a compras; sin cuenta que los reciba, se apagan y quedan sin cuenta', async () => {
  const datos = await crearLibro();
  const { libro, c } = datos;
  const general = c['1.1.06.01'];
  const estado = async (tx: Tx, v: Awaited<ReturnType<typeof dejarViejos>>) => ({
    regla: (await tx`select activa, contrapartida_id from public.reglas where id = ${v.regla}`)[0],
    pendientes: (await tx`select contrapartida_id, regla_id from public.propuestas where id in (${v.deRegla}, ${v.aMano}) order by regla_id nulls last, id`).slice(),
    confirmada: (await tx`select to_jsonb(p) as fila from public.propuestas p where id = ${v.confirmada}`)[0].fila,
    libro: (await tx`select a.id, a.numero, r.cuenta_id, r.debe, r.haber from public.asientos a join public.renglones r on r.asiento_id = a.id
      where a.libro_id = ${libro} order by a.numero, r.orden`).slice(),
  });
  for (const caso of ['con par', 'sin par', 'compras es grupo', 'compras inactiva']) {
    await enTransaccionDePrueba(async (tx) => {
      const viejos = await dejarViejos(tx, datos, general);
      if (caso === 'sin par') await tx`delete from public.pares_stock where libro_id = ${libro}`;
      await tx`set local session_replication_role = replica`;
      if (caso === 'compras es grupo') await tx`update public.cuentas set cantidad_hijas = 1, moneda = null where id = ${c['5.1.01']}`;
      if (caso === 'compras inactiva') await tx`update public.cuentas set activa = false where id = ${c['5.1.01']}`;
      // Compra común marcada en una planilla: tampoco frena el paso si se queda sin cuenta.
      await tx`update public.importaciones set formato = 'planilla_generica' where id = (select importacion_id from public.propuestas where id = ${viejos.aMano})`;
      await tx`update public.propuestas set comun_confirmado = true, motivo_comun = 'Inventado' where id = ${viejos.aMano}`;
      await tx`set local session_replication_role = origin`;
      const antes = await estado(tx, viejos);
      expect(antes.confirmada.contrapartida_id).toBe(general);
      await tx.unsafe(pasoViejos);
      const sirve = caso.endsWith('par');
      const cuenta = sirve ? c['5.1.01'] : null;
      expect(await estado(tx, viejos), caso).toEqual({ ...antes,
        regla: { activa: sirve, contrapartida_id: sirve ? c['5.1.01'] : general },
        pendientes: [{ contrapartida_id: cuenta, regla_id: sirve ? viejos.regla : null }, { contrapartida_id: cuenta, regla_id: null }],
      });
      expect((await tx`select 1 from pg_trigger where tgname in ('reglas_aprobadas_inmutables', 'propuestas_dimensiones_validas') and tgenabled = 'O'`)).toHaveLength(2);
    });
  }
});

test('un pendiente viejo no se confirma hacia stock y una regla vieja no voltea la importación (control negativo)', async () => {
  const datos = await crearLibro();
  const { libro, c } = datos;
  const general = c['1.1.06.01'];
  const confirmar = async (tx: Tx) => {
    const { aMano, deRegla } = await dejarViejos(tx, datos, general);
    for (const id of [aMano, deRegla]) {
      await expect(tx.savepoint((sp) => enSql(sp, 'confirmar_propuestas', { libro_id: libro, propuestas: [id] })))
        .rejects.toMatchObject({ constraint_name: 'cuenta_stock_no_es_destino' });
    }
  };
  await enTransaccionDePrueba(confirmar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`drop trigger propuestas_destino_stock_cambio on public.propuestas`;
    await tx`create trigger propuestas_destino_stock_cambio before update on public.propuestas for each row
      when (new.contrapartida_id is distinct from old.contrapartida_id) execute function finperz_privado.rechazar_destino_stock()`;
    await expect(confirmar(tx)).rejects.toMatchObject(enRojo);
  });
  const importar = async (tx: Tx) => {
    await dejarViejos(tx, datos, general);
    const [{ respuesta }] = await enSql(tx, 'importar_archivo', {
      libro_id: libro, formato: 'csv_generico', huella: 'a'.repeat(64), nombre_archivo: 'inventado.csv', cuenta_id: c['1.1.01.01'],
      filas: [['Compra de hielo', '100'], ['Venta inventada', '200']].map(([concepto, importe], i) => ({ linea: i + 2, fecha: hoy, concepto, sentido: 'salida', importe })),
    });
    await tx`reset role`;
    expect((await tx`select contrapartida_id, regla_id from public.propuestas where importacion_id = ${respuesta.id}`).slice())
      .toEqual([1, 2].map(() => ({ contrapartida_id: null, regla_id: null })));
  };
  await enTransaccionDePrueba(importar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.rechazar_destino_stock()', 'if new.regla_id is not null then', 'if false then');
    await expect(importar(tx)).rejects.toMatchObject({ constraint_name: 'cuenta_stock_no_es_destino' });
  });
});

test('traspaso inicial: ni más de lo que había, ni compras de este mes, ni dos a la vez (control negativo)', async () => {
  const { libro, c } = await crearLibro();
  await asiento(libro, hoy, c['1.1.06.01'], c['1.1.01.01'], '5000000');
  const antes = await foto(libro);
  await expect(hielo(libro, '40000001')).rejects.toMatchObject({
    codigo: 'conflicto', message: 'No puede ser más que lo que había en Mercaderías e insumos al empezar el mes.',
  });
  await expect(hielo(libro, '-1')).rejects.toMatchObject({ codigo: 'entrada' });
  expect(await foto(libro)).toEqual(antes);
  const excedido = async (tx: Tx) => {
    await expect(tx.savepoint((sp) => enSql(sp, 'crear_cuenta_compra', {
      libro_id: libro, nombre: 'Hielo', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '40000001',
    }))).rejects.toMatchObject({ constraint_name: 'stock_inicial_supera_saldo' });
  };
  await enTransaccionDePrueba(excedido);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.abrir_stock(public.libros,uuid,text,text,text)',
      'if v_inicial > finperz_privado.disponible_stock_mes(p_libro, v_general.id, v_mes) then', 'if false then');
    await expect(excedido(tx)).rejects.toMatchObject(enRojo);
  });
  const carrera = await Promise.allSettled(['Leche', 'Queso'].map((n) => alta(libro, n, 'mercaderia', { lleva_stock: true, stock_inicial: '30000000' })));
  expect(carrera.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
  expect(await saldo(c['1.1.06.01'])).toBe('15000000');
});

test('traspaso inicial: un asiento revertido y su reversa no cuentan (control negativo)', async () => {
  const revertir = (id: string, fecha: string) => op(actor, 'revertir_asiento', { asiento_id: id, fecha });
  // Lo que había se revirtió este mes y se volvió a comprar: al empezar el mes no había nada.
  const vaciado = await crearLibro('0');
  const vieja = await asiento(vaciado.libro, mesAnterior, vaciado.c['1.1.06.01'], vaciado.c['1.1.01.01'], '1000000');
  await cerrarAnteriores(vaciado.libro);
  await revertir(vieja.id, hoy);
  await asiento(vaciado.libro, hoy, vaciado.c['1.1.06.01'], vaciado.c['1.1.01.01'], '1000000');
  const noHabia = (tx: Tx) => expect(tx.savepoint((sp) => enSql(sp, 'crear_cuenta_compra', {
    libro_id: vaciado.libro, nombre: 'Hielo', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '1',
  }))).rejects.toMatchObject({ constraint_name: 'stock_inicial_supera_saldo' });
  await enTransaccionDePrueba(noHabia);
  // Con el día 1 no alcanza ese caso: la reversa cae el mismo día que el corte y se descontaría sola.
  await enTransaccionDePrueba(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.asientos set fecha = ${primero}::date + 1 where revierte_a = ${vieja.id}`;
    await tx`set local session_replication_role = origin`;
    await noHabia(tx);
    await cambiarFuncion(tx, 'finperz_privado.disponible_stock_mes(public.libros,uuid,date)',
      'x.revierte_a is null\n        and not exists (select 1 from public.asientos rev where rev.revierte_a = x.id)', 'true');
    await expect(noHabia(tx)).rejects.toMatchObject(enRojo);
  });

  // Traspasar todo el día 1 y revertirlo ese día devuelve el tope entero, ni más ni menos.
  const { libro, c } = await crearLibro('1000000');
  const primera = await hielo(libro, '1000000');
  await expect(alta(libro, 'Leche', 'mercaderia', { lleva_stock: true, stock_inicial: '1' })).rejects.toMatchObject({ codigo: 'conflicto' });
  await revertir(primera.asiento_id!, primero);
  // Una entrada del día 1 revertida ese día no resta ni suma.
  const entrada = await asiento(libro, primero, c['1.1.06.01'], c['1.1.01.01'], '300000');
  await revertir(entrada.id, primero);
  await expect(alta(libro, 'Leche', 'mercaderia', { lleva_stock: true, stock_inicial: '1000001' })).rejects.toMatchObject({ codigo: 'conflicto' });
  await alta(libro, 'Leche', 'mercaderia', { lleva_stock: true, stock_inicial: '1000000' });
  expect(await saldo(c['1.1.06.01'])).toBe('0');
});

test('G3: si algo falla a mitad del alta no queda ninguna de las dos cuentas (control negativo)', async () => {
  const { libro } = await crearLibro();
  const pedido = { libro_id: libro, nombre: 'Hielo', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '1000000' };
  const entero = async (tx: Tx) => {
    const contar = async () => (await tx`select count(*)::int as n from public.cuentas where libro_id = ${libro}`)[0].n;
    const antes = await contar();
    await tx`create function pg_temp.fallar() returns trigger language plpgsql as 'begin raise exception ''falla inventada''; end'`;
    await tx`create trigger falla_inventada before insert on public.asientos for each row execute function pg_temp.fallar()`;
    await tx.savepoint((sp) => enSql(sp, 'crear_cuenta_compra', pedido)).catch(() => undefined);
    await tx`reset role`;
    expect(await contar()).toBe(antes);
  };
  await enTransaccionDePrueba(entero);
  await enTransaccionDePrueba(async (tx) => {
    // Alta a medias: la cuenta de compras se conserva aunque falle lo que sigue.
    await cambiarFuncion(tx, 'finperz_privado.crear_cuenta_compra(jsonb)',
      "v_cuenta := v_cuenta || finperz_privado.abrir_stock(v_libro, (v_cuenta->>'id')::uuid, v_nombre, p_datos->>'stock_inicial', p_datos->>'mes_inicio');",
      "begin v_cuenta := v_cuenta || finperz_privado.abrir_stock(v_libro, (v_cuenta->>'id')::uuid, v_nombre, p_datos->>'stock_inicial', p_datos->>'mes_inicio'); exception when others then null; end;");
    await expect(entero(tx)).rejects.toMatchObject(enRojo);
  });
});

test('mes en curso cerrado: no se empieza a llevar stock (control negativo)', async () => {
  const { libro } = await crearLibro();
  const cerrado = async (tx: Tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
        aprobado_por, nombre_aprobador, aprobado_en) values (${libro}, ${primero}, 'ok', ${dueno.id}, 'persona', 'app',
        ${dueno.id}, 'Dueña Inventada', now())`;
    await tx`set local session_replication_role = origin`;
    await expect(tx.savepoint((sp) => enSql(sp, 'crear_cuenta_compra', { libro_id: libro, nombre: 'Hielo', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0' })))
      .rejects.toMatchObject({ constraint_name: 'periodo_cerrado' });
  };
  await enTransaccionDePrueba(cerrado);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.abrir_stock(public.libros,uuid,text,text,text)',
      'perform finperz_privado.exigir_periodo_abierto(p_libro.id, v_fecha);', '');
    await expect(cerrado(tx)).rejects.toMatchObject(enRojo);
  });
});

test('las dos cuentas de un par se desactivan y se reactivan juntas, o ninguna (control negativo)', async () => {
  const datos = await crearLibro();
  const { sujeto, libro, c } = datos;
  const { id: compras, cuenta_stock } = await hielo(libro);
  const stock = cuenta_stock!.id;
  const activas = async (tx: Tx) => (await tx`select activa from public.cuentas where id in (${compras}, ${stock})`).map((x) => x.activa);
  const cambiar = (comando: 'desactivar_cuenta' | 'reactivar_cuenta' | 'borrar_cuenta', cuenta_id: string) => op(actor, comando, { libro_id: libro, cuenta_id });
  const rechazado = async (tx: Tx, constraint_name: string) => {
    for (const cuenta_id of [compras, stock]) {
      await expect(tx.savepoint((sp) => enSql(sp, 'desactivar_cuenta', { libro_id: libro, cuenta_id }))).rejects.toMatchObject({ constraint_name });
      await tx`reset role`;
      expect(await activas(tx)).toEqual([true, true]);
    }
  };
  await enTransaccionDePrueba((tx) => rechazado(tx, 'cuentas_saldo_cero_al_desactivar'));
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_acompanar_par`;
    await expect(rechazado(tx, 'cuentas_saldo_cero_al_desactivar')).rejects.toMatchObject(enRojo);
  });
  await asiento(libro, hoy, c['1.1.06.01'], stock, '1000000');
  await enTransaccionDePrueba(async (tx) => {
    await propuesta(tx, datos, compras);
    await rechazado(tx, 'cuenta_en_propuestas_pendientes');
  });
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`reset role`;
    await tx`insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por) values (${libro}, 'concepto', 'hielo', ${compras}, ${dueno.id})`;
    await rechazado(tx, 'cuenta_en_reglas_activas');
  });
  for (const cuenta of [compras, stock]) {
    await cambiar('desactivar_cuenta', cuenta);
    await conPostgres(async (bd) => expect(await activas(bd as unknown as Tx)).toEqual([false, false]));
    await cambiar('reactivar_cuenta', cuenta);
    await conPostgres(async (bd) => expect(await activas(bd as unknown as Tx)).toEqual([true, true]));
  }
  // Las dos puntas a la vez: gana una y no se traban entre sí.
  const carrera = await Promise.allSettled([cambiar('desactivar_cuenta', compras), cambiar('desactivar_cuenta', stock)]);
  expect(carrera.some((x) => x.status === 'fulfilled')).toBe(true);
  await conPostgres(async (bd) => {
    expect(await activas(bd as unknown as Tx)).toEqual([false, false]);
    expect(await bd`select 1 from public.auditoria where sujeto_id = ${sujeto} and detalle ? 'por_su_par'`).toHaveLength(5);
  });
  await cambiar('reactivar_cuenta', stock);
  await asiento(libro, hoy, compras, c['1.1.01.01'], '5000');
  await enTransaccionDePrueba((tx) => rechazado(tx, 'cuenta_en_movimientos_abiertos'));
  // El par general es del plan mínimo: no se desactiva por ninguna de las dos puntas.
  for (const cuenta of [c['5.1.01'], c['1.1.06.01']]) await expect(cambiar('desactivar_cuenta', cuenta)).rejects.toThrow('es mínima del plan base');
  for (const cuenta of [compras, stock]) {
    await expect(cambiar('borrar_cuenta', cuenta)).rejects.toMatchObject({
      codigo: 'conflicto', message: 'Esta cuenta lleva stock y no se borra. Podés desactivarla junto con su par.' });
  }
});

test('una cuenta que lleva stock no se convierte en grupo y el par no admite otra ubicación', async () => {
  const { libro, c } = await crearLibro('0');
  const { id: compras, cuenta_stock: stock } = await hielo(libro, '0');
  for (const cuenta of [compras, stock!.id, c['1.1.06.01']]) {
    await expect(op(actor, 'crear_cuenta', { cuenta_id: cuenta, nombre: 'Hija inventada' })).rejects.toThrow('no admite subcuentas');
  }
  const otro = await crearLibro('0');
  await enTransaccionDePrueba(async (tx) => {
    for (const [a, b] of [[c['5.3.01'], stock!.id], [c['5.1.03'], c['1.1.01.01']], [c['5.1.03'], otro.c['1.1.06.01']]]) {
      await expect(tx.savepoint((sp) => sp`insert into public.pares_stock (libro_id, cuenta_compras_id, cuenta_stock_id)
        values (${libro}, ${a}, ${b})`)).rejects.toMatchObject({ constraint_name: 'pares_stock_cuentas_validas' });
    }
  });
});

test('G4 y G5: repetir la clave sin acceso no devuelve lo guardado (control negativo)', async () => {
  const { sujeto, libro, c } = await crearLibro('0');
  const pedidos: [Comando & string, object][] = [
    ['crear_cuenta_compra', { libro_id: libro, nombre: 'Hielo', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0' }],
    ['llevar_stock_cuenta', { libro_id: libro, cuenta_id: c['5.1.02'], stock_inicial: '0' }],
    ['asignar_tipo_gasto', { libro_id: libro, cuenta_id: c['5.7.01'], tipo_gasto: 'administrativo' }],
  ];
  for (const [comando, datos] of pedidos) {
    const clave = randomUUID();
    const repetir = async (tx: Tx) => {
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
      return tx`select respuesta, repetido from public.ejecutar_comando(${clave}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
    };
    const original = await op(actor, comando, datos, clave);
    const antes = await foto(libro);
    expect(await op(actor, comando, datos, clave), comando).toEqual(original);
    const sinAcceso = async (tx: Tx) => {
      await tx`update public.membresias set rol = 'lectura', permisos = array['ver'] where sujeto_id = ${sujeto} and usuario_id = ${dueno.id}`;
      await expect(tx.savepoint(repetir), comando).rejects.toMatchObject({ code: '42501' });
      await tx`reset role`;
      await tx`delete from public.membresias where sujeto_id = ${sujeto} and usuario_id = ${dueno.id}`;
      await expect(tx.savepoint(repetir), comando).rejects.toMatchObject({ code: 'P0002' });
    };
    await enTransaccionDePrueba(sinAcceso);
    await enTransaccionDePrueba(async (tx) => {
      await cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)', "perform finperz_privado.libro_para_compras((p_datos->>'libro_id')::uuid);", 'null;');
      await expect(sinAcceso(tx)).rejects.toMatchObject(enRojo);
    });
    expect(await foto(libro)).toEqual(antes);
  }
});

test('G5: una cuenta de otro libro no sirve y sin sesión no se entra a ninguna de las tres rutas', async () => {
  const [uno, otro] = [await crearLibro('0'), await crearLibro('0')];
  const antes = [await foto(uno.libro), await foto(otro.libro)];
  for (const [comando, extra] of [['llevar_stock_cuenta', { stock_inicial: '0' }], ['asignar_tipo_gasto', { tipo_gasto: 'comercial' }]] as const) {
    await expect(op(actor, comando, { libro_id: uno.libro, cuenta_id: otro.c['5.1.02'], ...extra }), comando).rejects.toMatchObject({ codigo: 'no_encontrado' });
  }
  const cuenta = { params: Promise.resolve({ id: uno.libro, cuentaId: uno.c['5.1.02'] }) };
  const base = `/libros/${uno.libro}/cuentas`;
  await conEstado(crearCompraApi(solicitud('', `${base}/compras`, 'POST', { nombre: 'Hielo', tipo_gasto: 'mercaderia' }), contexto(uno.libro)), 401);
  await conEstado(llevarStockApi(solicitud('', `${base}/${uno.c['5.1.02']}/stock`, 'POST', { stock_inicial: '0' }), cuenta), 401);
  await conEstado(tipoGastoApi(solicitud('', `${base}/${uno.c['5.1.02']}/tipo-gasto`, 'PUT', { tipo_gasto: 'mercaderia' }), cuenta), 401);
  expect([await foto(uno.libro), await foto(otro.libro)]).toEqual(antes);
});

test('G5, G6 y G7: solo la persona dueña; otro usuario no ve el par, el lector y la IA no escriben', async () => {
  const { sujeto, libro, c } = await crearLibro('0');
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${sujeto}, ${lector.id}, 'lectura', array['ver'])`;
  });
  const pedidos: [Comando & string, object][] = [
    ['crear_cuenta_compra', { libro_id: libro, nombre: 'Hielo', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0' }],
    ['llevar_stock_cuenta', { libro_id: libro, cuenta_id: c['5.1.02'], stock_inicial: '0' }],
    ['asignar_tipo_gasto', { libro_id: libro, cuenta_id: c['5.7.01'], tipo_gasto: 'administrativo' }],
  ];
  const { token } = await conEstado(credencialApi(solicitud(dueno.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Inventado', segundo_factor: dueno.segundoFactor(),
  }), contexto(sujeto)), 201) as { token: string };
  const antes = await foto(libro);
  for (const [comando, datos] of pedidos) {
    await expect(op(actorLector, comando, datos), comando).rejects.toMatchObject({ codigo: 'prohibido' });
    await expect(op(actorTercero, comando, datos), comando).rejects.toMatchObject({ codigo: 'no_encontrado' });
    const respuesta = await mcp(new Request('http://127.0.0.1/api/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: comando, arguments: { sujeto_id: sujeto, datos, clave_idempotencia: randomUUID() } } }),
    }));
    expect((await respuesta.json()).result?.structuredContent, comando).toMatchObject({ estado: 403 });
  }
  expect(await foto(libro)).toEqual(antes);
  const ver = (sesion: Sesion) => async (tx: Tx) => {
    await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await tx`select 1 from public.pares_stock where libro_id = ${libro}`).toHaveLength(sesion === tercero ? 0 : 1);
    await expect(tx.savepoint((sp) => sp`delete from public.pares_stock where libro_id = ${libro}`)).rejects.toMatchObject({ code: '42501' });
  };
  for (const sesion of [dueno, lector, tercero]) await enTransaccionDePrueba(ver(sesion));
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.pares_stock disable row level security`;
    await expect(ver(tercero)(tx)).rejects.toMatchObject(enRojo);
  });
  for (const [comando, datos] of pedidos) await operarEnApp(actor, comando, datos, randomUUID());
  expect((await foto(libro)).pares).toHaveLength(3);
  const abiertas = await conPostgres((bd) => bd`select p.proname from pg_proc p, unnest(array['anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp']) r
    where p.pronamespace = 'finperz_privado'::regnamespace and p.proname in ('verificar_par_stock', 'unir_par_general', 'tipo_gasto_cuenta_nueva',
      'acompanar_par_stock', 'bloquear_par_stock', 'es_cuenta_stock', 'rechazar_destino_stock', 'libro_para_compras', 'nombre_sin_prefijo', 'exigir_nombre_libre', 'abrir_stock', 'disponible_stock_mes', 'mes_anterior_sin_contar', 'exigir_pases_cubiertos',
      'crear_cuenta_compra', 'llevar_stock_cuenta', 'asignar_tipo_gasto') and has_function_privilege(r, p.oid, 'execute')`);
  expect(abiertas).toHaveLength(0);
});

// #347 (parte 2 de #329) · adelantar el inicio del libro del negocio: base y motor. Todos los datos son inventados (Café Ejemplo).
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as importarFudoRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo/route';
import { POST as cotizar } from '../../apps/web/app/api/v1/sujetos/[id]/cotizaciones/route';
import { ejecutarComando, previsualizarCambioInicio, UsuarioAutenticado } from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Bd = TransaccionPrueba;
type Operacion = Parameters<typeof ejecutarComando>[1];
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
type Respuesta = Record<string, unknown> & { asiento_id: string; asiento_reemplazado_id: string; complemento_reemplazado_id: string | null };

const VIEJA = '2026-09-16';
const NUEVA = '2026-09-01';
const CAJA = '1.1.01.01', BANCO = '1.1.01.03', USD = '1.1.01.50', STOCK = '1.1.06.01';
const PROVEEDORES = '2.1.01.01', SUELDOS = '2.1.03.01', CAPITAL = '3.1.01', RETIROS = '3.1.02.01', VENTAS = '4.1.01', GASTO = '5.3.02';
const $ = (pesos: number) => String(pesos * 100);
const total = (pesos: number) => ({ modo: 'total', total_centavos: $(pesos) });

const estructuraSimple = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [] as string[], billeteras: [] as string[], tarjetas: [] as string[], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
// Ejemplo 20 del Experto Contable, parte del negocio.
const aperturaVieja = {
  fecha_arranque: VIEJA, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: $(80_000) }],
  otras: [{ cuenta_codigo: BANCO, centavos: $(200_000) }, { cuenta_codigo: USD, centavos: $(100) }],
};
const cambio = {
  fecha_arranque: NUEVA, confirma_condicion_desde_arranque: true, saldos: [{ fila: 'caja', centavos: $(30_000) }],
  otras: [{ cuenta_codigo: BANCO, centavos: $(260_000) }, { cuenta_codigo: USD, centavos: $(100) }, { cuenta_codigo: PROVEEDORES, centavos: $(60_000) }],
  stock: total(35_000),
};
const RENGLONES_NUEVA = [
  [CAJA, $(30_000), '0'], [STOCK, $(35_000), '0'], [BANCO, $(260_000), '0'], [USD, $(102_000), '0'],
  [PROVEEDORES, '0', $(60_000)], [CAPITAL, '0', $(367_000)],
];

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-347-${randomUUID()}@example.com`, true);
  return { sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
}
const operar = (p: Persona, op: Operacion, datos: object, clave: string = randomUUID()) => ejecutarComando(p.actor, op, clave, datos) as Promise<Respuesta>;
const cotizacion = (p: Persona, sujeto: string, fecha: string, valor: string) => conEstado(cotizar(solicitud(p.sesion.token, `/sujetos/${sujeto}/cotizaciones`, 'POST', {
  origen: 'manual', valor, fecha,
}), contexto(sujeto)), 200);

/** Un negocio con el libro ya abierto el 16/09 y, salvo que se pida otra cosa, los saldos del ejemplo 20. */
async function negocio({ apertura = aperturaVieja as object, estructura = {}, stock = total(30_000) as object, desde = '2026-09-10' } = {}) {
  const p = await nueva('dueno');
  await operar(p, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(p, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { libro_id, sujeto_id } = await operar(p, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
      actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba' },
  }) as unknown as { libro_id: string; sujeto_id: string };
  await operar(p, 'guardar_estructura', { sujeto_id, estructura: { ...estructuraSimple, ...estructura } });
  await operar(p, 'guardar_mapa_cobro', { libro_id });
  // El plan base trae «Efectivo en otras monedas» en pesos: los dólares del ejemplo van en una cuenta propia, en USD.
  const [{ id: disponibilidades }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro_id} and codigo = '1.1.01'`);
  expect(await operar(p, 'crear_cuenta', { cuenta_id: disponibilidades, nombre: 'Dólares en efectivo', moneda: 'USD' })).toMatchObject({ codigo: USD });
  await conPostgres((bd) => bd`update public.condiciones_fiscales f set desde = ${desde} from public.sujetos s
    where s.id = ${sujeto_id} and f.contribuyente_id = s.contribuyente_id`);
  await cotizacion(p, sujeto_id, '2026-09-15', '1040');
  await cotizacion(p, sujeto_id, '2026-08-31', '1020');
  await operar(p, 'guardar_stock_inicial', { libro_id, ...stock });
  const { asiento_id } = await operar(p, 'abrir_libro', { libro_id, ...apertura });
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro_id}`);
  return { ...p, libro: libro_id, sujeto: sujeto_id, vieja: asiento_id, cuenta: (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id };
}
type Negocio = Awaited<ReturnType<typeof negocio>>;

const asentar = (n: Negocio, fecha: string, debe: string, haber: string, pesos: number) => operar(n, 'registrar_asiento', {
  libro_id: n.libro, fecha, tipo: 'manual', motivo: 'Movimiento inventado',
  renglones: [{ cuenta_id: n.cuenta(debe), debe: $(pesos) }, { cuenta_id: n.cuenta(haber), haber: $(pesos) }],
});

/** El comando directo en la base, dentro de una transacción que se deshace. */
async function enSql(tx: Bd, n: Negocio, operacion: string, datos: object, { usuario = n.sesion.id, clave = randomUUID() as string, contexto: ctx = {} } = {}) {
  await comoUsuarioSQL(tx, usuario, { actor_tipo: 'persona', canal: 'app', ...ctx });
  const [{ respuesta }] = await tx<{ respuesta: Respuesta }[]>`select respuesta from public.ejecutar_comando(
    ${clave}::uuid, ${operacion}, ${JSON.stringify({ libro_id: n.libro, ...datos })}::text::jsonb)`;
  await tx`reset role`;
  // Los controles que Postgres deja para el final de la transacción, como si ya se confirmara.
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
const adelantarSql = (tx: Bd, n: Negocio, datos: object = cambio, opciones = {}) => enSql(tx, n, 'adelantar_fecha_arranque', datos, opciones);
const rechaza = (tx: Bd, n: Negocio, datos: object, error: object, que?: string) =>
  expect(tx.savepoint((sp) => adelantarSql(sp, n, datos)), que).rejects.toMatchObject(error);
async function verSql(tx: Bd, n: Negocio, datos: object, { usuario = n.sesion.id, contexto: ctx = {} } = {}) {
  await comoUsuarioSQL(tx, usuario, { actor_tipo: 'persona', canal: 'app', ...ctx });
  const [{ vista }] = await tx<{ vista: Awaited<ReturnType<typeof previsualizarCambioInicio>> }[]>`
    select public.previsualizar_cambio_inicio(${n.libro}::uuid, ${JSON.stringify(datos)}::text::jsonb) as vista`;
  await tx`reset role`;
  return vista;
}

/** Todo lo que el cambio podría tocar, fila por fila. */
async function foto(bd: Bd, n: Negocio) {
  const [{ todo }] = await bd<{ todo: object }[]>`select jsonb_build_object(
    'libro', (select to_jsonb(l) from public.libros l where id = ${n.libro}),
    'asientos', (select jsonb_agg(to_jsonb(a) order by numero) from public.asientos a where libro_id = ${n.libro}),
    'renglones', (select jsonb_agg(to_jsonb(r) order by a.numero, r.orden) from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = ${n.libro}),
    'apertura', (select to_jsonb(a) from public.aperturas a where libro_id = ${n.libro}),
    'tarjetas', (select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text) from public.aperturas_tarjeta t where libro_id = ${n.libro}),
    'stock', (select to_jsonb(s) from public.stock_inicial s where libro_id = ${n.libro}),
    'cuentas', (select jsonb_agg(to_jsonb(c) order by codigo) from public.cuentas c where libro_id = ${n.libro}),
    'periodos', (select jsonb_agg(to_jsonb(p) order by mes) from public.periodos p where libro_id = ${n.libro}),
    'fiscal', (select jsonb_agg(to_jsonb(f) order by f.desde) from public.condiciones_fiscales f join public.sujetos s using (contribuyente_id) where s.id = ${n.sujeto}),
    'auditoria', (select count(*) from public.auditoria where sujeto_id = ${n.sujeto}),
    'reemplazadas', (select count(*) from finperz_privado.aperturas_reemplazadas where libro_id = ${n.libro}),
    'marcas', (select count(*) from finperz_privado.cambios_arranque)) as todo`;
  return todo;
}
const fotoFuera = (n: Negocio) => conPostgres((bd) => foto(bd as unknown as Bd, n));
const renglones = async (bd: Bd, asiento: string) => (await bd<{ codigo: string; debe: string; haber: string }[]>`
  select c.codigo, r.debe::text, r.haber::text from public.renglones r join public.cuentas c on c.id = r.cuenta_id
  where r.asiento_id = ${asiento} order by r.orden`).map(({ codigo, debe, haber }) => [codigo, debe, haber]);
const asientos = (bd: Bd, libro: string) => bd<{ id: string; tipo: string; fecha: string; revierte_a: string | null }[]>`
  select id, tipo, fecha::text, revierte_a from public.asientos where libro_id = ${libro} order by numero`;
const saldoAl = async (bd: Bd, libro: string, codigo: string, fecha: string) => (await bd<{ saldo: string }[]>`
  select coalesce(sum(case when c.naturaleza = 'deudora' then r.debe - r.haber else r.haber - r.debe end), 0)::text as saldo
  from public.renglones r join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id
  where a.libro_id = ${libro} and c.codigo = ${codigo} and a.fecha <= ${fecha}`)[0].saldo;

async function cambiar(tx: Bd, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), firma).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}
/** La comprobación pasa con la protección y falla sin ella (control negativo). */
async function falsoSinProteccion(comprobar: (tx: Bd) => Promise<unknown>, quitar: (tx: Bd) => Promise<unknown>) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    await expect(comprobar(tx)).rejects.toThrow();
  });
}
const REVISAR = 'finperz_privado.revisar_cambio_inicio(public.libros,jsonb,jsonb)';
const COMANDO = 'finperz_privado.adelantar_fecha_arranque(uuid,jsonb,text)';

/** `base` queda siempre como recién abierto: las pruebas que lo usan deshacen todo. */
let base: Negocio;
beforeAll(async () => {
  await prepararMotor();
  base = await negocio();
}, 60_000);
afterAll(liberarMotor);

test('ejemplo 20 · negocio: apertura vieja y reversa se anulan, la nueva cuadra y los días sumados llegan a la vieja', async () => {
  const n = await negocio();
  const antes = await fotoFuera(n) as { asientos: object[]; renglones: object[] };
  await conPostgres(async (bd) => expect(await renglones(bd as unknown as Bd, n.vieja)).toEqual([
    [CAJA, $(80_000), '0'], [STOCK, $(30_000), '0'], [BANCO, $(200_000), '0'], [USD, $(104_000), '0'], [CAPITAL, '0', $(414_000)],
  ]));

  const vista = await previsualizarCambioInicio(n.actor, { libro_id: n.libro, ...cambio });
  expect(vista).toMatchObject({
    fecha_anterior: VIEJA, fecha_arranque: NUEVA, puede_confirmar: true, bloqueos: [], faltantes: [], diferencias_apertura_anterior: [],
    avisos: ['Tu condición fiscal rige desde la fecha de arranque (01/09/2026).',
      `La cuenta ${USD} se convirtió con la cotización BNA vendedor del lunes 31/08/2026 (manual).`],
  });
  expect(vista.cuentas.map((c) => [c.codigo, c.antes_centavos, c.ahora_centavos])).toEqual([
    [CAJA, $(80_000), $(30_000)], [BANCO, $(200_000), $(260_000)], [USD, $(104_000), $(102_000)], [STOCK, $(30_000), $(35_000)],
    [PROVEEDORES, '0', $(60_000)], [CAPITAL, $(414_000), $(367_000)],
  ]);
  expect(vista.cuentas[2]).toMatchObject({ moneda: 'USD', antes_original_centavos: $(100), ahora_original_centavos: $(100) });
  expect(await fotoFuera(n), 'la vista previa no escribe nada').toEqual(antes);

  const hecho = await operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio });
  expect(hecho).toMatchObject({ fecha_anterior: VIEJA, fecha_arranque: NUEVA, asiento_reemplazado_id: n.vieja, complemento_reemplazado_id: null, cuentas_nuevas: [] });
  const despues = await fotoFuera(n) as { asientos: object[]; renglones: object[] };
  expect(despues.asientos.slice(0, 1), 'el asiento viejo queda idéntico').toEqual(antes.asientos);
  expect(despues.renglones.slice(0, antes.renglones.length)).toEqual(antes.renglones);
  expect(despues).toMatchObject({
    libro: { fecha_arranque: NUEVA }, apertura: { asiento_id: hecho.asiento_id, fecha_arranque: NUEVA },
    stock: { modo: 'total', total_centavos: 3_500_000, asiento_complementario_id: null }, fiscal: [{ condicion: 'monotributo', desde: NUEVA }], marcas: 0,
  });
  await conPostgres(async (conexion) => {
    const bd = conexion as unknown as Bd;
    expect(await asientos(bd, n.libro)).toMatchObject([
      { id: n.vieja, tipo: 'apertura', fecha: VIEJA }, { fecha: VIEJA, revierte_a: n.vieja }, { id: hecho.asiento_id, tipo: 'apertura', fecha: NUEVA },
    ]);
    expect(await renglones(bd, hecho.asiento_id)).toEqual(RENGLONES_NUEVA);
    expect(await bd`select c.codigo from public.renglones r join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id
      where ${n.vieja}::uuid in (a.id, a.revierte_a) group by c.codigo having sum(r.debe - r.haber) <> 0`, 'vieja y reversa suman cero').toEqual([]);
    // Auditado: qué fecha había, cuál quedó y qué apertura se reemplazó.
    expect(await bd`select detalle, actor_id from public.auditoria where sujeto_id = ${n.sujeto} and accion = 'adelantar_fecha_arranque'`).toEqual([{
      actor_id: n.sesion.id, detalle: { libro_id: n.libro, fecha_anterior: VIEJA, fecha_arranque: NUEVA,
        asiento_id: hecho.asiento_id, asiento_reemplazado_id: n.vieja, complemento_reemplazado_id: null } }]);
    expect(await bd`select asiento_id, fecha_arranque::text, reemplazada_por, jsonb_array_length(lineas) as lineas
      from finperz_privado.aperturas_reemplazadas where libro_id = ${n.libro}`)
      .toEqual([{ asiento_id: n.vieja, fecha_arranque: VIEJA, reemplazada_por: n.sesion.id, lineas: 5 }]);
  });

  await asentar(n, '2026-09-02', CAJA, VENTAS, 50_000);
  await asentar(n, '2026-09-03', GASTO, CAJA, 20_000);
  await asentar(n, '2026-09-04', PROVEEDORES, BANCO, 60_000);
  await asentar(n, '2026-09-05', CAJA, CAPITAL, 40_000);
  await asentar(n, '2026-09-10', RETIROS, CAJA, 20_000);
  await conPostgres(async (conexion) => {
    const bd = conexion as unknown as Bd;
    const al15 = Object.fromEntries(await Promise.all([CAJA, BANCO, USD, STOCK, PROVEEDORES, CAPITAL]
      .map(async (codigo) => [codigo, await saldoAl(bd, n.libro, codigo, '2026-09-15')])));
    expect(al15).toEqual({ [CAJA]: $(80_000), [BANCO]: $(200_000), [USD]: $(102_000), [STOCK]: $(35_000), [PROVEEDORES]: '0', [CAPITAL]: $(407_000) });
    expect(await saldoAl(bd, n.libro, CAJA, '2026-12-31'), 'desde el 16 la vieja ya no suma').toBe($(80_000));
  });
  // Lo que no llega a la apertura vieja se informa por cuenta, y solo se avisa.
  const luego = await previsualizarCambioInicio(n.actor, { libro_id: n.libro });
  expect(luego.diferencias_apertura_anterior).toEqual([
    { codigo: USD, nombre: expect.any(String), calculado_centavos: $(102_000), apertura_anterior_centavos: $(104_000), diferencia_centavos: $(-2_000) },
    { codigo: STOCK, nombre: expect.any(String), calculado_centavos: $(35_000), apertura_anterior_centavos: $(30_000), diferencia_centavos: $(5_000) },
  ]);
  expect(luego).toMatchObject({ bloqueos: [], puede_confirmar: false });
}, 60_000);

test('stock «Cargar después»: apertura sin stock, el primer cierre frenado y, al cargarlo, el capital vuelve a $ 367.000', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const { asiento_id } = await adelantarSql(tx, base, { ...cambio, stock: { modo: 'despues' } });
    expect((await renglones(tx, asiento_id)).map(([codigo]) => codigo)).not.toContain(STOCK);
    expect(await saldoAl(tx, base.libro, CAPITAL, NUEVA)).toBe($(332_000));
    const { id } = await enSql(tx, base, 'preparar_cierre', { mes: NUEVA, resultado_control: 'advertencia' });
    const cerrar = (sp: Bd) => sp`update public.periodos set aprobado_por = ${base.sesion.id}, nombre_aprobador = 'Titular Ejemplo', aprobado_en = now() where id = ${id as string}`;
    await expect(tx.savepoint(cerrar)).rejects.toMatchObject({ code: 'FZ409', message: 'Falta el stock inicial.' });
    const { asiento_complementario_id } = await enSql(tx, base, 'guardar_stock_inicial', total(35_000));
    expect(await renglones(tx, asiento_complementario_id as string)).toEqual([[STOCK, $(35_000), '0'], [CAPITAL, '0', $(35_000)]]);
    expect(await saldoAl(tx, base.libro, CAPITAL, NUEVA)).toBe($(367_000));
    await expect(tx.savepoint(cerrar)).resolves.toBeDefined();
  });
  // Un segundo cambio revierte también el complemento, y el detalle por insumo entra en la apertura.
  await enTransaccionDePrueba(async (tx) => {
    await adelantarSql(tx, base, { ...cambio, fecha_arranque: '2026-09-05', otras: cambio.otras.filter(({ cuenta_codigo: c }) => c !== USD).concat({ cuenta_codigo: USD, centavos: '0' }),
      stock: { modo: 'despues' } });
    const { asiento_complementario_id: complemento } = await enSql(tx, base, 'guardar_stock_inicial', total(9_000));
    const segundo = await adelantarSql(tx, base, { ...cambio, stock: { modo: 'detalle', items: [{ insumo: 'Café inventado', unidad: 'kg', cantidad: '3,5', costo_unitario_centavos: $(10_000) }] } });
    expect(segundo).toMatchObject({ fecha_anterior: '2026-09-05', complemento_reemplazado_id: complemento });
    expect(await renglones(tx, segundo.asiento_id)).toEqual(RENGLONES_NUEVA);
    expect(await tx`select a.fecha::text from public.asientos a where revierte_a = ${complemento as string}`).toEqual([{ fecha: '2026-09-05' }]);
    expect(await saldoAl(tx, base.libro, STOCK, '2026-12-31')).toBe($(35_000));
    expect(await saldoAl(tx, base.libro, CAPITAL, '2026-12-31')).toBe($(367_000));
  });
});

test('la fecha tiene que ser anterior: la misma o una posterior se rechazan sin escribir nada', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const antes = await foto(tx, base);
    for (const fecha of [VIEJA, '2026-09-17', '2026-12-01']) {
      await rechaza(tx, base, { ...cambio, fecha_arranque: fecha }, { code: 'FZ400', constraint_name: 'fecha_no_anterior',
        message: 'La nueva fecha de inicio tiene que ser anterior al inicio actual (16/09/2026).' }, fecha);
      expect((await verSql(tx, base, { ...cambio, fecha_arranque: fecha })).bloqueos).toMatchObject([{ codigo: 'fecha_no_anterior' }]);
    }
    expect(await foto(tx, base)).toEqual(antes);
  });
  await expect(operar(base, 'adelantar_fecha_arranque', { libro_id: base.libro, ...cambio, fecha_arranque: VIEJA })).rejects.toMatchObject({ codigo: 'entrada' });
  await falsoSinProteccion((tx) => rechaza(tx, base, { ...cambio, fecha_arranque: VIEJA }, { constraint_name: 'fecha_no_anterior' }),
    (tx) => cambiar(tx, REVISAR, 'if v_fecha >= p_libro.fecha_arranque then', 'if false then'));
});

test('vacío no es cero: cada saldo que había se declara de nuevo, y un cero cuenta como declarado', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const antes = await foto(tx, base);
    const vista = await verSql(tx, base, {});
    expect(vista).toMatchObject({ puede_confirmar: false, bloqueos: [], fecha_arranque: null });
    expect(vista.faltantes.map(({ campo, valor }) => valor ?? campo)).toEqual(['fecha_arranque', 'caja', BANCO, USD, 'stock']);
    expect(vista.cuentas.every(({ ahora_centavos }) => ahora_centavos === null)).toBe(true);
    await rechaza(tx, base, { ...cambio, saldos: [] }, { code: 'FZ400', message: expect.stringMatching(/^Falta declarar: Efectivo en poder.*Si no había nada, cargá 0\.$/) });
    await rechaza(tx, base, { ...cambio, otras: [] }, { code: 'FZ400', message: expect.stringContaining('Falta declarar') });
    await rechaza(tx, base, { ...cambio, stock: undefined }, { code: 'FZ400', message: expect.stringContaining('el stock inicial') });
    await rechaza(tx, base, { ...cambio, saldos: [{ fila: 'caja', centavos: '-1' }] }, { code: 'FZ400', message: expect.stringContaining('saldos[0].centavos') });
    expect(await foto(tx, base)).toEqual(antes);
    const { asiento_id } = await adelantarSql(tx, base, { ...cambio, stock: total(0), saldos: [{ fila: 'caja', centavos: '0' }] });
    expect((await renglones(tx, asiento_id)).map(([codigo]) => codigo)).toEqual([BANCO, USD, PROVEEDORES, CAPITAL]);
  });
  await falsoSinProteccion((tx) => rechaza(tx, base, { ...cambio, saldos: [] }, { code: 'FZ400' }),
    (tx) => cambiar(tx, COMANDO, "elsif v_revision.faltantes <> '[]' then", 'elsif false then'));
});

test('dólares: usa la última cotización de hasta 7 días antes del día nuevo; sin ella no se confirma', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const antes = await foto(tx, base);
    const lejos = { ...cambio, fecha_arranque: '2026-08-31' };
    const error = { code: 'FZ409', message: expect.stringMatching(/entre el 24\/08\/2026 y el 30\/08\/2026.*volvé a intentar\.$/) };
    await rechaza(tx, base, lejos, error);
    const vista = await verSql(tx, base, lejos);
    expect(vista).toMatchObject({ puede_confirmar: false, bloqueos: [{ mensaje: error.message }] });
    expect(await foto(tx, base)).toEqual(antes);
    // La del 31/08 sirve hasta el 07/09 y ya no el 08/09.
    await rechaza(tx, base, { ...cambio, fecha_arranque: '2026-09-08' }, { code: 'FZ409' });
    const { asiento_id } = await adelantarSql(tx, base, { ...cambio, fecha_arranque: '2026-09-07' });
    expect(await renglones(tx, asiento_id)).toContainEqual([USD, $(102_000), '0']);
  });
});

test('condición fiscal: ya cubierta pasa, única y posterior pide confirmación, y una historia que no cubre bloquea', async () => {
  const sinConfirmar = { ...cambio, confirma_condicion_desde_arranque: undefined };
  const fiscal = (tx: Bd, desde: string) => tx`update public.condiciones_fiscales f set desde = ${desde} from public.sujetos s
    where s.id = ${base.sujeto} and f.contribuyente_id = s.contribuyente_id`;
  await enTransaccionDePrueba(async (tx) => {
    const antes = await foto(tx, base);
    const pide = { code: 'FZ409', constraint_name: 'condicion_desde_arranque_confirmada', message: expect.stringContaining('el 01/09/2026') };
    await rechaza(tx, base, sinConfirmar, pide);
    await rechaza(tx, base, { ...cambio, confirma_condicion_desde_arranque: false }, pide);
    expect(await verSql(tx, base, sinConfirmar)).toMatchObject({ faltantes: [], bloqueos: [{ codigo: 'condicion_desde_arranque_confirmada' }] });
    expect(await foto(tx, base)).toEqual(antes);
    await tx.savepoint(async (sp) => {
      await fiscal(sp, '2026-08-01');
      expect((await adelantarSql(sp, base, sinConfirmar)).avisos).toHaveLength(1);
    });
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`update public.condiciones_fiscales f set hasta = '2026-10-01' from public.sujetos s where s.id = ${base.sujeto} and f.contribuyente_id = s.contribuyente_id`;
    await tx`insert into public.condiciones_fiscales select (jsonb_populate_record(f, '{"desde": "2026-10-01", "hasta": null}')).* from public.condiciones_fiscales f
      join public.sujetos s using (contribuyente_id) where s.id = ${base.sujeto}`;
    const antes = await foto(tx, base);
    await rechaza(tx, base, cambio, { code: 'FZ409', message: 'Tu historia fiscal no cubre la fecha de arranque. Revisá tus datos fiscales.' });
    expect(await foto(tx, base)).toEqual(antes);
  });
});

test('con un mes cerrado o listo para cerrar no cambia nada', async () => {
  const preparar = (tx: Bd) => enSql(tx, base, 'preparar_cierre', { mes: NUEVA, resultado_control: 'advertencia' });
  const mensaje = 'No se puede cambiar la fecha de inicio: este libro ya tiene meses cerrados o listos para cerrar.';
  await enTransaccionDePrueba(async (tx) => {
    const { id } = await preparar(tx);
    for (const estado of ['listo', 'cerrado']) {
      if (estado === 'cerrado') {
        await tx`update public.periodos set aprobado_por = ${base.sesion.id}, nombre_aprobador = 'Titular Ejemplo', aprobado_en = now() where id = ${id as string}`;
      }
      const antes = await foto(tx, base);
      await rechaza(tx, base, cambio, { code: 'FZ409', constraint_name: 'meses_cerrados', message: mensaje }, estado);
      expect(await verSql(tx, base, cambio), estado).toMatchObject({ puede_confirmar: false, bloqueos: [{ codigo: 'meses_cerrados', mensaje }] });
      expect(await foto(tx, base), estado).toEqual(antes);
    }
  });
  const sinRevision = (tx: Bd) => cambiar(tx, REVISAR, 'if exists (select 1 from public.periodos where libro_id = p_libro.id) then', 'if false then');
  const sinGuarda = (tx: Bd) => cambiar(tx, 'finperz_privado.exigir_arranque_sin_movimientos()',
    'and not exists (select 1 from public.periodos where libro_id = new.id) then return new;', 'then return new;');
  // Aunque se saltee la revisión, la guarda de la fecha frena igual. Sin ninguna de las dos, el cambio pasa.
  await enTransaccionDePrueba(async (tx) => {
    await preparar(tx);
    await sinRevision(tx);
    await rechaza(tx, base, cambio, { code: 'FZ409', constraint_name: 'libros_arranque_fijo' });
  });
  await falsoSinProteccion(async (tx) => {
    await preparar(tx);
    await rechaza(tx, base, cambio, { code: 'FZ409' });
  }, async (tx) => { await sinRevision(tx); await sinGuarda(tx); });
});

test('solo el dueño, como persona: contador, solo lectura, IA y otra empresa quedan afuera, también de la vista previa', async () => {
  const [contador, lector, ajeno] = [await nueva('contador'), await nueva('lector'), await nueva('ajeno')];
  for (const p of [contador, lector]) await operar(p, 'responder_vos', { nombre: 'Persona Ejemplo', profesionales: [] });
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos) values
    (${base.sujeto}, ${contador.sesion.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas', 'aprobar_cierre']),
    (${base.sujeto}, ${lector.sesion.id}, 'lectura', null, array['ver'])`);
  const antes = await fotoFuera(base);
  for (const [quien, esperado] of [[contador, 'prohibido'], [lector, 'prohibido'], [ajeno, 'no_encontrado']] as const) {
    const pedido = { libro_id: base.libro, ...cambio };
    const errores = await Promise.all([operar(quien, 'adelantar_fecha_arranque', pedido), previsualizarCambioInicio(quien.actor, pedido)]
      .map((intento) => intento.then(() => 'pasó', (error: { codigo: string; message: string }) => error.codigo ?? error.message)));
    expect(errores).toEqual([esperado, esperado]);
  }
  const codigo = (tx: Bd, hacer: (sp: Bd) => Promise<unknown>) => tx.savepoint(hacer).then(() => 'pasó', (error: { code: string }) => error.code);
  await enTransaccionDePrueba(async (tx) => {
    for (const ctx of [{ actor_tipo: 'ia', canal: 'mcp' }, { actor_tipo: 'ia', canal: 'app' }, { credencial_id: randomUUID() }]) {
      expect(await codigo(tx, (sp) => adelantarSql(sp, base, cambio, { contexto: ctx })), `comando ${JSON.stringify(ctx)}`).toBe('42501');
      expect(await codigo(tx, (sp) => verSql(sp, base, cambio, { contexto: ctx })), `vista ${JSON.stringify(ctx)}`).toBe('42501');
    }
    for (const rol of ['anon', 'service_role', 'finperz_mcp']) {
      expect(await codigo(tx, async (sp) => {
        await sp.unsafe(`set local role ${rol}`);
        await sp`select public.previsualizar_cambio_inicio(${base.libro}::uuid, '{}')`;
      }), rol).toBe('42501');
    }
  });
  expect(await fotoFuera(base)).toEqual(antes);
  // Con un pedido incompleto la vista previa no llega a probar el comando: solo la frena su propio control.
  await falsoSinProteccion(async (tx) => { expect(await codigo(tx, (sp) => verSql(sp, base, {}, { usuario: contador.sesion.id }))).toBe('42501'); },
    (tx) => cambiar(tx, 'public.previsualizar_cambio_inicio(uuid,jsonb)',
      'if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;\n  v_filas', 'v_filas'));
}, 60_000);

test('fuera del comando, ni la fecha se cambia ni la apertura nueva se revierte; con sus controles negativos', async () => {
  const fecha = (tx: Bd) => expect(tx.savepoint((sp) => sp`update public.libros set fecha_arranque = '2026-08-15' where id = ${base.libro}`))
    .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'libros_arranque_fijo' });
  await falsoSinProteccion(async (tx) => { await adelantarSql(tx, base); await fecha(tx); },
    (tx) => cambiar(tx, 'finperz_privado.exigir_arranque_sin_movimientos()', 'and finperz_privado.cambio_arranque_autorizado(new.id)', ''));

  const revertir = async (tx: Bd) => {
    const { asiento_id } = await adelantarSql(tx, base);
    await expect(tx.savepoint((sp) => enSql(sp, base, 'revertir_asiento', { libro_id: undefined, asiento_id, motivo: 'Intento inventado' })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'asientos_apertura_sin_reversa' });
  };
  await falsoSinProteccion(revertir, (tx) => cambiar(tx, 'finperz_privado.proteger_asiento_de_apertura()',
    'and not finperz_privado.cambio_arranque_autorizado(new.libro_id, new.revierte_a) then', 'and false then'));

  // Ni siquiera en la misma transacción del comando se puede editar o borrar un asiento.
  await enTransaccionDePrueba(async (tx) => {
    const { asiento_id } = await adelantarSql(tx, base);
    for (const id of [base.vieja, asiento_id]) {
      await expect(tx.savepoint((sp) => sp`update public.asientos set motivo = 'Otro' where id = ${id}`)).rejects.toMatchObject({ code: '23001' });
      await expect(tx.savepoint((sp) => sp`delete from public.renglones where asiento_id = ${id}`)).rejects.toMatchObject({ code: '23001' });
    }
  });
});

test('nadie puede activar la autorización por su cuenta: ni con la tabla, ni con variables, ni con una marca de otra transacción', async () => {
  const marcar = (tx: Bd) => tx`insert into finperz_privado.cambios_arranque (libro_id, asientos) values (${base.libro}, array[${base.vieja}]::uuid[])`;
  const moverFecha = (tx: Bd) => tx`update public.libros set fecha_arranque = ${NUEVA} where id = ${base.libro}`;
  // Control: con la marca puesta por el administrador de la base, la guarda sí se abre. Es lo que nadie más tiene que lograr.
  await enTransaccionDePrueba(async (tx) => { await marcar(tx); await expect(tx.savepoint(moverFecha)).resolves.toBeDefined(); });

  const roles = ['authenticated', 'anon', 'service_role', 'finperz_motor', 'finperz_mcp'];
  const comprobar = async (tx: Bd) => {
    for (const rol of roles) {
      const como = (hacer: (sp: Bd) => Promise<unknown>) => tx.savepoint(async (sp) => {
        await comoUsuarioSQL(sp, base.sesion.id, { actor_tipo: 'persona', canal: 'app' });
        await sp.unsafe(`set local role ${rol}`);
        await hacer(sp);
      });
      await expect(como(marcar), `${rol}: escribir la marca`).rejects.toMatchObject({ code: '42501' });
      await expect(como((sp) => sp`select * from finperz_privado.cambios_arranque`), `${rol}: leer la marca`).rejects.toMatchObject({ code: '42501' });
      await expect(como((sp) => sp`select finperz_privado.adelantar_fecha_arranque(${base.libro}::uuid, '{}', 'app')`), `${rol}: función interna`)
        .rejects.toMatchObject({ code: '42501' });
    }
  };
  await falsoSinProteccion(comprobar, async (tx) => {
    await tx`grant usage on schema finperz_privado to authenticated`;
    await tx`grant select, insert on finperz_privado.cambios_arranque to authenticated`;
    await tx`alter table finperz_privado.cambios_arranque disable row level security`;
  });

  await enTransaccionDePrueba(async (tx) => {
    for (const nombre of ['finperz.cambio_arranque', 'finperz_privado.cambios_arranque', 'finperz.adelantar_inicio']) {
      await tx`select set_config(${nombre}, ${base.libro}, true)`;
    }
    await expect(tx.savepoint(moverFecha), 'variables de sesión').rejects.toMatchObject({ constraint_name: 'libros_arranque_fijo' });
  });
  const marcaVieja = async (tx: Bd) => {
    await tx`insert into finperz_privado.cambios_arranque (libro_id, asientos, transaccion)
      values (${base.libro}, array[${base.vieja}]::uuid[], (pg_current_xact_id()::text::bigint - 1)::text::xid8)`;
    await expect(tx.savepoint(moverFecha), 'marca vieja').rejects.toMatchObject({ constraint_name: 'libros_arranque_fijo' });
  };
  await falsoSinProteccion(marcaVieja, (tx) => cambiar(tx, 'finperz_privado.cambio_arranque_autorizado(uuid,uuid)', 'and transaccion = pg_current_xact_id()', ''));
  // La marca de otro libro no abre este, aunque sea de la misma transacción.
  const otro = await negocio();
  await falsoSinProteccion(async (tx) => {
    await tx`insert into finperz_privado.cambios_arranque (libro_id, asientos) values (${otro.libro}, array[${base.vieja}]::uuid[])`;
    await expect(tx.savepoint(moverFecha), 'marca de otro libro').rejects.toMatchObject({ constraint_name: 'libros_arranque_fijo' });
  }, (tx) => cambiar(tx, 'finperz_privado.cambio_arranque_autorizado(uuid,uuid)', 'libro_id = p_libro and', ''));
  // La marca vale solo para los asientos que nombra: otra apertura no se puede revertir con ella.
  await enTransaccionDePrueba(async (tx) => {
    await tx`insert into finperz_privado.cambios_arranque (libro_id, asientos) values (${base.libro}, array[${randomUUID()}]::uuid[])`;
    await expect(tx.savepoint((sp) => enSql(sp, base, 'revertir_asiento', { libro_id: undefined, asiento_id: base.vieja, motivo: 'Intento inventado' })))
      .rejects.toMatchObject({ constraint_name: 'asientos_apertura_sin_reversa' });
  });
  // Y no queda abierta después del comando, ni siquiera en su misma transacción.
  await enTransaccionDePrueba(async (tx) => {
    await adelantarSql(tx, base);
    expect(await tx`select 1 from finperz_privado.cambios_arranque`).toEqual([]);
  });
});

test('repetir el mismo pedido no duplica, y si falla a mitad de camino no queda nada', async () => {
  const n = await negocio();
  const antes = await fotoFuera(n);
  // Falla al escribir la apertura nueva, con la vieja ya revertida.
  await conPostgres((bd) => bd.unsafe(`create function public.falla_347() returns trigger language plpgsql as $$ begin
      if new.libro_id = '${n.libro}' and exists (select 1 from public.asientos where revierte_a = '${n.vieja}') then raise 'corte inventado'; end if; return new; end $$;
    create trigger falla_347 before insert on public.aperturas for each row execute function public.falla_347()`));
  try {
    await expect(operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio })).rejects.toThrow();
  } finally {
    await conPostgres((bd) => bd.unsafe('drop trigger falla_347 on public.aperturas; drop function public.falla_347()'));
  }
  expect(await fotoFuera(n)).toEqual(antes);

  const clave = randomUUID();
  const pedir = () => operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio }, clave);
  const [uno, dos] = await Promise.all([pedir(), pedir()]);
  expect(dos).toEqual(uno);
  expect(await pedir()).toEqual(uno);
  await conPostgres(async (bd) => expect(await asientos(bd as unknown as Bd, n.libro)).toHaveLength(3));
  await expect(operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio }), 'otra clave').rejects.toMatchObject({ codigo: 'entrada' });
}, 60_000);

/** Corre `primero` con su transacción abierta, lanza `segundo`, comprueba que espera el bloqueo y recién ahí suelta al primero. */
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
const filaFudo = (linea: number, fecha: string) => ({
  linea, fecha, concepto: 'Retiro de prueba', sentido: 'salida', importe: '1000', tipo_movimiento: 'movimiento_caja', detalle: { comentario: 'Inventado' },
});

test('cruzado con una importación, una confirmación o un cierre, uno espera al otro y no quedan datos a medias', async () => {
  const importar = (tx: Bd, n: Negocio) => enSql(tx, n, 'importar_fudo', {
    formato: 'fudo_movimientos_caja', nombre_archivo: 'cruce-347.xlsx', huella: 'a'.repeat(64), filas: [filaFudo(2, '2026-09-05'), filaFudo(3, '2026-09-20')],
  });
  const fechas = (n: Negocio) => conPostgres((bd) => bd`select fecha::text from public.propuestas where libro_id = ${n.libro} order by fecha`);
  const entera = async (n: Negocio, inicio: string) => conPostgres(async (bd) => {
    expect(await bd`select l.fecha_arranque::text as inicio, ap.fecha_arranque::text as apertura, a.fecha::text as asiento
      from public.libros l join public.aperturas ap on ap.libro_id = l.id join public.asientos a on a.id = ap.asiento_id where l.id = ${n.libro}`)
      .toEqual([{ inicio, apertura: inicio, asiento: inicio }]);
  });
  const adelantar = (n: Negocio) => () => operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio });

  // Primero el cambio: la importación espera y ya ve el inicio nuevo.
  const a = await negocio();
  expect(await cruzar((tx) => adelantarSql(tx, a), () => conPostgres((bd) => bd.begin((tx) => importar(tx as unknown as Bd, a)))))
    .toMatchObject({ datos: { propuestas: 2, filas_anteriores_inicio: 0 } });
  expect(await fechas(a)).toEqual([{ fecha: '2026-09-05' }, { fecha: '2026-09-20' }]);
  await entera(a, NUEVA);

  // Primero la importación: salteó el 05 con el inicio viejo, y el cambio se hace después.
  const b = await negocio();
  expect(await cruzar((tx) => importar(tx, b), adelantar(b))).toMatchObject({ datos: { fecha_arranque: NUEVA } });
  expect(await fechas(b)).toEqual([{ fecha: '2026-09-20' }]);
  await entera(b, NUEVA);

  // Una confirmación en curso termina antes de que el cambio lea nada.
  const [{ id: propuesta }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.propuestas where libro_id = ${a.libro} order by fecha limit 1`);
  await operar(a, 'corregir_propuesta', { propuesta_id: propuesta, contrapartida_id: a.cuenta(GASTO) });
  await cotizacion(a, a.sujeto, '2026-08-20', '1000');
  expect(await cruzar((tx) => enSql(tx, a, 'confirmar_propuestas', { propuestas: [propuesta] }),
    () => operar(a, 'adelantar_fecha_arranque', { libro_id: a.libro, ...cambio, fecha_arranque: '2026-08-21' }))).toMatchObject({ datos: { fecha_anterior: NUEVA } });
  await entera(a, '2026-08-21');
  await conPostgres(async (bd) => expect(await saldoAl(bd as unknown as Bd, a.libro, CAJA, '2026-12-31')).toBe(String(3_000_000 - 1000)));

  // Un cierre que se prepara primero deja el cambio bloqueado, sin escribir.
  const c = await negocio();
  expect(await cruzar((tx) => enSql(tx, c, 'preparar_cierre', { mes: NUEVA, resultado_control: 'advertencia' }), adelantar(c)))
    .toMatchObject({ error: { codigo: 'conflicto', message: expect.stringContaining('meses cerrados o listos para cerrar') } });
  await entera(c, VIEJA);
}, 120_000);

test('punta a punta con #342: después de adelantar con el comando, el mismo archivo trae solo los días salteados', async () => {
  const n = await negocio();
  const libro = new ExcelJS.Workbook();
  const dias = ['01/09/2026', '08/09/2026', '15/09/2026', '16/09/2026', '30/09/2026'];
  libro.addWorksheet('Movimientos de caja').addRows([['Id', 'Fecha', 'Caja', 'Tipo', 'Monto', 'Comentario'],
    ...dias.map((dia, i) => [`F-${i + 1}`, dia, 'Caja Principal', 'Egreso', `${i + 1}00,00`, 'Movimiento inventado'])]);
  const contenido_base64 = Buffer.from(await libro.xlsx.writeBuffer()).toString('base64');
  const subir = () => conEstado(importarFudoRuta(solicitud(n.sesion.token, `/libros/${n.libro}/importaciones/fudo`, 'POST', {
    formato: 'fudo_movimientos_caja', nombre_archivo: 'ejemplo-347.xlsx', contenido_base64,
  }), contexto(n.libro)), 201);
  const leer = () => conPostgres((bd) => bd`select fecha::text, importacion_id from public.propuestas where libro_id = ${n.libro} order by fecha`);

  const primera = await subir();
  expect(primera).toMatchObject({ propuestas: 2, filas_anteriores_inicio: 3 });
  await operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio });
  const segunda = await subir();
  expect(segunda).toMatchObject({ repetida: false, propuestas: 3, ya_importadas: 2, filas_anteriores_inicio: 0 });
  const esperado = [segunda.id, segunda.id, segunda.id, primera.id, primera.id].map((importacion_id, i) => ({ fecha: dias[i].split('/').reverse().join('-'), importacion_id }));
  expect(await leer()).toEqual(esperado);
  expect(await subir()).toMatchObject({ id: segunda.id, repetida: true, propuestas: 0 });
  expect(await leer()).toEqual(esperado);
}, 60_000);

test('un negocio vinculado a «Mis finanzas» bloquea con un mensaje claro, y el libro personal no se puede adelantar', async () => {
  const n = await negocio();
  const { libro_id: personal } = await operar(n, 'inicializar_mis_finanzas', {}) as unknown as { libro_id: string };
  const antes = await fotoFuera(n);
  const mensaje = 'Este negocio está vinculado a «Mis finanzas»: todavía no se puede cambiar su fecha de inicio.';
  await expect(operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio })).rejects.toMatchObject({ codigo: 'conflicto', message: mensaje });
  expect(await previsualizarCambioInicio(n.actor, { libro_id: n.libro, ...cambio }))
    .toMatchObject({ puede_confirmar: false, bloqueos: [{ codigo: 'vinculado_mis_finanzas', mensaje }] });
  expect(await fotoFuera(n)).toEqual(antes);
  await expect(operar(n, 'adelantar_fecha_arranque', { libro_id: personal, ...cambio })).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('libro de un negocio') });
}, 60_000);

test('no repite cuentas: bancos, Mercado Pago, tarjetas y sueldos usan las que creó la apertura vieja, aunque hayan cambiado de nombre', async () => {
  const saldos = [{ fila: 'caja', centavos: '100000' }, { fila: 'banco:Banco Norte', centavos: '200000' }, { fila: 'billetera:Mercado Pago', centavos: '300000' }];
  const tarjetas = [{ fila: 'tarjeta:Visa Ejemplo', resumen_saldo_centavos: '50000', resumen_pagado: false, cuotas: [{ importe_cuota_centavos: '1000', faltan: 3 }] }];
  const otras = [{ cuenta_codigo: SUELDOS, centavos: '70000' }];
  for (const cobros of [['efectivo'], ['efectivo', 'mercado_pago_qr']]) {
    const conQr = cobros.length > 1 ? [{ fila: 'cobro:mercado_pago', centavos: '40000' }] : [];
    const apertura = { fecha_arranque: VIEJA, confirma_condicion_desde_arranque: true, saldos: [...saldos, ...conQr], tarjetas, otras };
    const n = await negocio({ apertura, estructura: { bancos: ['Banco Norte'], billeteras: ['Mercado Pago'], tarjetas: ['Visa Ejemplo'], cobros } });
    await conPostgres((bd) => bd`update public.cuentas set nombre = 'Banco renombrado' where libro_id = ${n.libro} and nombre = 'Banco Norte'`);
    const leer = () => conPostgres((bd) => bd`select id, codigo, nombre from public.cuentas where libro_id = ${n.libro} order by codigo`);
    const lineas = () => conPostgres(async (bd) => (await bd<{ codigos: string[] }[]>`select array(select l->>'codigo' from jsonb_array_elements(lineas) l) as codigos
      from public.aperturas where libro_id = ${n.libro}`)[0].codigos);
    const [cuentas, codigos] = [await leer(), await lineas()];
    const hecho = await operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...apertura, fecha_arranque: NUEVA, stock: total(30_000) });
    expect(hecho).toMatchObject({ cuentas_nuevas: [], cuentas_renombradas: [] });
    expect(await leer()).toEqual(cuentas);
    expect(await lineas()).toEqual(codigos);
    expect((await fotoFuera(n) as { tarjetas: object[] }).tarjetas).toHaveLength(1);
    // Un segundo cambio reconoce las mismas cuentas.
    expect(await operar(n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...apertura, fecha_arranque: '2026-08-15', stock: { modo: 'despues' } })).toMatchObject({ cuentas_nuevas: [] });
    expect(await leer()).toEqual(cuentas);
  }
}, 90_000);

test('el control de caja con Fudo arranca de la apertura nueva y no cuenta la reemplazada', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const caja = async (mes: string) => (await tx<{ c: { libro_centavos: string; estado: string } }[]>`select finperz_privado.caja_cierre_fudo(${base.libro}, ${mes}) as c`)[0].c;
    expect(await caja(NUEVA)).toMatchObject({ libro_centavos: $(80_000), estado: 'ok' });
    await adelantarSql(tx, base);
    expect(await caja(NUEVA)).toMatchObject({ libro_centavos: $(30_000), estado: 'ok' });
    expect(await caja('2026-10-01')).toMatchObject({ libro_centavos: $(30_000), estado: 'ok' });
  });
});

test('si con los saldos nuevos el capital no alcanza para lo ya devuelto al titular, no se confirma', async () => {
  const n = await negocio();
  await operar(n, 'registrar_operacion_vinculada', { tipo: 'retiro', negocio_libro_id: n.libro, cuenta_negocio_id: n.cuenta(CAJA), fecha: '2026-09-20',
    monto_centavos: $(50_000), monto_ganancia_centavos: '0', monto_devolucion_centavos: $(50_000) });
  const pobre = { ...cambio, saldos: [{ fila: 'caja', centavos: $(10_000) }], stock: total(0),
    otras: [{ cuenta_codigo: BANCO, centavos: '0' }, { cuenta_codigo: USD, centavos: '0' }] };
  await falsoSinProteccion((tx) => rechaza(tx, n, pobre, { code: 'FZ409', constraint_name: 'cambio_inicio_deja_negativo',
    message: 'Con estos saldos, lo ya devuelto supera el capital. Revisá los saldos iniciales.' }),
  (tx) => cambiar(tx, COMANDO, 'perform finperz_privado.exigir_piso_del_titular(p_libro);', ''));
  await enTransaccionDePrueba(async (tx) => {
    await adelantarSql(tx, n);
    expect(await saldoAl(tx, n.libro, CAPITAL, '2026-12-31')).toBe($(367_000));
  });
}, 60_000);

test('si el préstamo nuevo no alcanza para lo ya devuelto, no se confirma: del titular al negocio y del negocio al titular', async () => {
  const DEUDA = '2.1.06.03', PRESTADO = '1.1.04';
  const prestamos = (base: typeof cambio | typeof aperturaVieja, deuda: number, prestado: number) => ({
    ...base, otras: [...base.otras, { cuenta_codigo: DEUDA, centavos: $(deuda) }, { cuenta_codigo: PRESTADO, centavos: $(prestado) }],
  });
  const n = await negocio({ apertura: prestamos(aperturaVieja, 40_000, 40_000) });
  const tipos = ['devolucion_prestamo_a_negocio', 'devolucion_prestamo_de_negocio'];
  for (const tipo of tipos) {
    await operar(n, 'registrar_operacion_vinculada', { tipo, negocio_libro_id: n.libro, cuenta_negocio_id: n.cuenta(CAJA), fecha: '2026-09-20', monto_centavos: $(30_000) });
  }
  const error = { code: 'FZ409', constraint_name: 'cambio_inicio_deja_negativo', message: 'Con estos saldos, lo ya devuelto supera el préstamo. Revisá los saldos iniciales.' };
  // Cada sentido por separado: sin su control, el cambio pasaría.
  for (const [i, datos] of [prestamos(cambio, 10_000, 30_000), prestamos(cambio, 30_000, 10_000)].entries()) {
    await falsoSinProteccion((tx) => rechaza(tx, n, datos, error, tipos[i]),
      (tx) => cambiar(tx, 'finperz_privado.exigir_piso_del_titular(uuid)', `'${tipos[0]}', '${tipos[1]}')`, `'${tipos[1 - i]}')`));
  }
  await enTransaccionDePrueba(async (tx) => {
    await rechaza(tx, n, prestamos(cambio, 10_000, 10_000), error, 'los dos a la vez: se nombra una sola vez');
    await adelantarSql(tx, n, prestamos(cambio, 30_000, 30_000));
    expect([await saldoAl(tx, n.libro, DEUDA, '2026-12-31'), await saldoAl(tx, n.libro, PRESTADO, '2026-12-31')]).toEqual(['0', '0']);
  });
}, 60_000);

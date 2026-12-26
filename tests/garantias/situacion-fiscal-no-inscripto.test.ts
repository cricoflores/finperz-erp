// #428 · Introducción A: seguir sin estar inscripto y completar la situación fiscal después.
// Datos inventados (Café Ejemplo, 2026). Fechas fijas para no depender del día en que corre la prueba.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import postgres from 'postgres';

import { conPostgres, urlPostgresDePrueba, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarCuestionario, ejecutarComando, UsuarioAutenticado,
} from '../../packages/motor/src/index';
import { hoyEnArgentina } from '../../packages/motor/src/fecha';
import {
  comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion,
} from './entorno';

type Bd = TransaccionPrueba;
type Operacion = Parameters<typeof ejecutarComando>[1];
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
type Negocio = { sujeto: string; libro: string; contribuyente: string } & Persona;

const MSG_NO_INSCRIPTO = 'Anotamos que todavía no estás inscripto. Podés seguir: registramos compras y ventas por el total. Cuando te inscribas, cargá tu condición y desde cuándo rige. Tu contador te puede orientar.';
const MSG_DESPUES = 'Falta tu condición fiscal. Mientras tanto registramos por el total y sin cuentas de IVA. Completala cuando quieras.';
const MSG_STOCK_RI = 'Tu stock inicial se cargó por el total pagado. Como responsable inscripto puede corresponder otro valor: revisalo con tu contador. No lo cambiamos solo.';
const ARCHIVO_MIGRACION = new URL('../../supabase/migrations/20270123120000_situacion_fiscal_no_inscripto.sql', import.meta.url);
const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};
const IVA = ['1.1.05.04', '1.1.05.05', '1.1.05.06', '2.1.04.04', '2.1.04.05'];

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-428-${randomUUID()}@example.com`, true);
  return { sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
}
const operar = (p: Persona, op: Operacion, datos: object, clave: string = randomUUID()) =>
  ejecutarComando(p.actor, op, clave, datos) as Promise<Record<string, unknown>>;
const fiscal = (extra: object = {}) => ({
  cuit: '20123456786', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo',
  categoria: 'D', actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba', ...extra,
});
async function enSql(
  tx: Bd, p: { sesion: { id: string } }, operacion: string, datos: object,
  { usuario = p.sesion.id, contexto = { actor_tipo: 'persona', canal: 'api' }, clave = randomUUID() as string } = {},
) {
  await comoUsuarioSQL(tx, usuario, contexto);
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
async function cambiarFuncion(tx: Bd, firma: string, de: string, a: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(de), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(de, () => a));
}
async function falsoSinProteccion(comprobar: (tx: Bd) => Promise<unknown>, quitar: (tx: Bd) => Promise<unknown>, falla: RegExp) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    await expect(comprobar(tx)).rejects.toThrow(falla);
  });
}
async function filasFiscales(tx: Bd, contribuyente: string) {
  return tx<{ condicion: string; categoria: string | null; desde: string; hasta: string | null }[]>`
    select condicion, categoria, desde::text, hasta::text from public.condiciones_fiscales
    where contribuyente_id = ${contribuyente} order by desde`;
}
async function abrirNegocio(p: Persona, tipoNegocio = 'gastronomia', datosFiscales = 'no_inscripto'): Promise<Negocio> {
  await operar(p, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(p, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const r = await operar(p, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: tipoNegocio, forma: 'persona_humana',
    datos_fiscales: datosFiscales,
  });
  return { ...p, sujeto: r.sujeto_id as string, libro: r.libro_id as string, contribuyente: r.contribuyente_id as string };
}
function sumarDias(fecha: string, dias: number) {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}
async function abrirNegocioFiscal(p: Persona, extra: object = {}): Promise<Negocio> {
  await operar(p, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(p, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const r = await operar(p, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
    datos_fiscales: 'ahora', fiscal: fiscal({ desde: '2025-01-01', ...extra }),
  });
  return { ...p, sujeto: r.sujeto_id as string, libro: r.libro_id as string, contribuyente: r.contribuyente_id as string };
}
async function crearNegocioPendiente(p: Persona, n: Negocio) {
  await operar(p, 'guardar_estructura', {
    sujeto_id: n.sujeto, estructura: ESTRUCTURA,
    empresas: { primera: 0, negocios: [{ nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo' }] },
  });
  const [fila] = await conPostgres((bd) => bd<{ sujeto: string; libro: string; contribuyente: string }[]>`
    select s.id as sujeto, l.id as libro, s.contribuyente_id as contribuyente
    from public.sujetos s join public.estructuras_negocio e on e.sujeto_id = s.id
    join public.libros l on l.sujeto_id = s.id
    where e.cuestionario_id = ${p.sesion.id} and s.id <> ${n.sujeto}`);
  return fila;
}
async function compartirComoDueno(sujeto: string, usuario: string) {
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${usuario}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${sujeto}, ${usuario}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
  });
}
async function fotoPendiente(pendiente: { sujeto: string; libro: string; contribuyente: string }) {
  const [fila] = await conPostgres((bd) => bd<{ foto: object }[]>`select jsonb_build_object(
    'sujeto', (select to_jsonb(s) from public.sujetos s where s.id = ${pendiente.sujeto}),
    'contribuyente', (select to_jsonb(c) from public.contribuyentes c where c.id = ${pendiente.contribuyente}),
    'libro', (select to_jsonb(l) from public.libros l where l.id = ${pendiente.libro}),
    'estructura', (select to_jsonb(e) from public.estructuras_negocio e where e.sujeto_id = ${pendiente.sujeto}),
    'condiciones', (select coalesce(jsonb_agg(to_jsonb(f) order by f.desde), '[]'::jsonb)
      from public.condiciones_fiscales f where f.contribuyente_id = ${pendiente.contribuyente}),
    'auditoria', (select count(*) from public.auditoria a where a.sujeto_id = ${pendiente.sujeto})
  ) as foto`);
  return fila.foto;
}
async function prepararCarreraDestino(prefijo: string) {
  const pA = await nueva(`${prefijo}-a`);
  const pB = await nueva(`${prefijo}-b`);
  const nA = await abrirNegocio(pA);
  const nB = await abrirNegocio(pB);
  const pendiente = await crearNegocioPendiente(pA, nA);
  await compartirComoDueno(nB.sujeto, pA.sesion.id);
  return { pA, pB, nB, pendiente };
}
async function correrCarreraDestino(
  datos: Awaited<ReturnType<typeof prepararCarreraDestino>>, cuit: string,
) {
  const { pA, pB, nB, pendiente } = datos;
  let listoB!: () => void;
  let soltarB!: () => void;
  const listo = new Promise<void>((r) => { listoB = r; });
  const espera = new Promise<void>((r) => { soltarB = r; });
  let pidB = 0;
  let respuestaB: Record<string, unknown> | undefined;
  const txB = conPostgres((bd) => bd.begin(async (conexion) => {
    const tx = conexion as unknown as Bd;
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    pidB = pid;
    await tx`select 1 from public.libros where id = ${pendiente.libro} for update`;
    respuestaB = await enSql(tx, pB, 'completar_datos_fiscales', {
      sujeto_id: nB.sujeto, fiscal: fiscal({ cuit, desde: '2026-01-15' }),
    });
    listoB();
    await espera;
  }));
  await listo;
  const txA = conPostgres((bd) => bd.begin(async (conexion) => {
    const tx = conexion as unknown as Bd;
    return enSql(tx, pA, 'responder_negocio', {
      sujeto_id: pendiente.sujeto, lleva_negocio: true, tipo_negocio: 'gastronomia',
      nombre: 'Panadería Ejemplo', forma: 'persona_humana', datos_fiscales: 'ahora',
      fiscal: fiscal({ cuit, desde: '2026-01-15' }),
    });
  }));
  await conPostgres((otra) => expect.poll(async () => (await otra<{ espera: boolean }[]>`
    select exists (select 1 from pg_stat_activity a where ${pidB} = any(pg_blocking_pids(a.pid))) as espera`)[0].espera,
  { timeout: 8000, message: 'el alta tiene que esperar el bloqueo del libro del origen' }).toBe(true));
  soltarB();
  await txB;
  return { txA, respuestaB };
}
async function cuentasDe(libro: string) {
  return Object.fromEntries((await conPostgres((bd) => bd<{ id: string; codigo: string; activa: boolean; imputable: boolean }[]>`
    select id, codigo, activa, imputable from public.cuentas where libro_id = ${libro}`))
    .map((c) => [c.codigo, c]));
}
async function prepararApertura(n: Negocio, fecha: string, saldos: object[] = [], stock: object | null = { modo: 'total', total_centavos: '1210000' }) {
  await operar(n, 'fijar_fecha_arranque', { libro_id: n.libro, fecha_arranque: fecha });
  await operar(n, 'guardar_estructura', { sujeto_id: n.sujeto, estructura: ESTRUCTURA });
  await operar(n, 'guardar_mapa_cobro', { libro_id: n.libro });
  if (stock) await operar(n, 'guardar_stock_inicial', { libro_id: n.libro, ...stock });
  return await operar(n, 'abrir_libro', { libro_id: n.libro, fecha_arranque: fecha, saldos, tarjetas: [], otras: [] });
}
async function mayores(libro: string) {
  return conPostgres((bd) => bd<{ codigo: string; debe: string; haber: string }[]>`
    select c.codigo, coalesce(sum(r.debe), 0)::text as debe, coalesce(sum(r.haber), 0)::text as haber
    from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = ${libro} group by c.codigo order by c.codigo`);
}
async function asientosDe(libro: string) {
  return conPostgres((bd) => bd<{ id: string; tipo: string; numero: number }[]>`
    select id, tipo, numero from public.asientos where libro_id = ${libro} order by numero`);
}

beforeAll(prepararMotor);
afterAll(liberarMotor);

test('C1 y C3 · sin condición: stock por detalle y por total a 12.100 contra capital, y complemento después de abrir', async () => {
  for (const modo of ['detalle', 'total'] as const) {
    const p = await nueva(`c1-${modo}`);
    const n = await abrirNegocio(p);
    await operar(p, 'fijar_fecha_arranque', { libro_id: n.libro, fecha_arranque: '2026-01-15' });
    const stock = modo === 'detalle'
      ? { modo, items: [{ insumo: 'Café inventado', unidad: 'u', cantidad: '10', costo_unitario_centavos: '121000' }] }
      : { modo, total_centavos: '1210000' };
    expect(await operar(p, 'guardar_stock_inicial', { libro_id: n.libro, ...stock })).toMatchObject({
      total_centavos: '1210000', criterio_valuacion: 'ultimo_costo_con_iva',
    });
    await operar(p, 'guardar_estructura', { sujeto_id: n.sujeto, estructura: ESTRUCTURA });
    await operar(p, 'guardar_mapa_cobro', { libro_id: n.libro });
    await operar(p, 'abrir_libro', { libro_id: n.libro, fecha_arranque: '2026-01-15', saldos: [], tarjetas: [], otras: [] });
    const asientos = await asientosDe(n.libro);
    expect(asientos).toHaveLength(1);
    const filas = await conPostgres((bd) => bd<{ codigo: string; debe: string; haber: string }[]>`
      select c.codigo, r.debe::text, r.haber::text from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = ${asientos[0].id} order by c.codigo`);
    expect(filas).toEqual([
      { codigo: '1.1.06.01', debe: '1210000', haber: '0' },
      { codigo: '3.1.01', debe: '0', haber: '1210000' },
    ]);
  }

  // C3: abrir sin stock y cargarlo después como complemento, también sin condición.
  const p = await nueva('c3-complemento');
  const n = await abrirNegocio(p);
  await prepararApertura(n, '2026-01-15', [{ fila: 'caja', centavos: '100000' }], { modo: 'despues' });
  expect(await operar(p, 'guardar_stock_inicial', { libro_id: n.libro, modo: 'total', total_centavos: '1210000' }))
    .toMatchObject({ total_centavos: '1210000', criterio_valuacion: 'ultimo_costo_con_iva' });
  const asientos = await asientosDe(n.libro);
  expect(asientos.map((a) => a.tipo)).toEqual(['apertura', 'complemento_apertura']);
  const filas = await conPostgres((bd) => bd<{ codigo: string; debe: string; haber: string }[]>`
    select c.codigo, r.debe::text, r.haber::text from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asientos[1].id} order by c.codigo`);
  expect(filas).toEqual([
    { codigo: '1.1.06.01', debe: '1210000', haber: '0' },
    { codigo: '3.1.01', debe: '0', haber: '1210000' },
  ]);
});

test('stock pendiente · «despues» con vigencia posterior al arranque carga el complemento por el total; sin abrir sigue nulo', async () => {
  const p = await nueva('stock-pendiente');
  const n = await abrirNegocio(p, 'gastronomia', 'despues');
  await prepararApertura(n, '2026-01-01', [{ fila: 'caja', centavos: '100000' }], { modo: 'despues' });
  await operar(p, 'completar_datos_fiscales', {
    sujeto_id: n.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-03-01' }),
  });
  expect(await operar(p, 'guardar_stock_inicial', {
    libro_id: n.libro, modo: 'detalle',
    items: [{ insumo: 'Café inventado', unidad: 'u', cantidad: '10', costo_unitario_centavos: '121000' }],
  })).toMatchObject({ total_centavos: '1210000', criterio_valuacion: 'ultimo_costo_con_iva' });
  const asientos = await asientosDe(n.libro);
  expect(asientos.map((a) => a.tipo)).toEqual(['apertura', 'complemento_apertura']);
  const filas = await conPostgres((bd) => bd<{ codigo: string; debe: string; haber: string }[]>`
    select c.codigo, r.debe::text, r.haber::text from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asientos[1].id} order by c.codigo`);
  expect(filas).toEqual([
    { codigo: '1.1.06.01', debe: '1210000', haber: '0' },
    { codigo: '3.1.01', debe: '0', haber: '1210000' },
  ]);

  // Mismo libro sin abrir: el criterio a la fecha de arranque sigue siendo nulo.
  const p2 = await nueva('stock-sin-abrir');
  const n2 = await abrirNegocio(p2, 'gastronomia', 'despues');
  await operar(p2, 'fijar_fecha_arranque', { libro_id: n2.libro, fecha_arranque: '2026-01-01' });
  await operar(p2, 'completar_datos_fiscales', {
    sujeto_id: n2.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-03-01' }),
  });
  expect(await conPostgres((bd) => bd<{ criterio: string | null }[]>`
    select finperz_privado.criterio_de_valuacion(${n2.sujeto}::uuid, '2026-01-01'::date) as criterio`))
    .toEqual([{ criterio: null }]);
});

test('C2, C9 y aviso RI · condición posterior al arranque no revalúa stock ni toca asientos; mayores idénticos al centavo', async () => {
  const p = await nueva('c2-c9');
  const n = await abrirNegocio(p);
  await prepararApertura(n, '2026-01-15');
  const mayoresAntes = await mayores(n.libro);
  const asientosAntes = await asientosDe(n.libro);
  const completado = await operar(p, 'completar_datos_fiscales', {
    sujeto_id: n.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-02-01' }),
  });
  expect(completado).toMatchObject({ situacion_fiscal: 'declarada', avisos: [] });
  expect(await mayores(n.libro)).toEqual(mayoresAntes);
  expect(await asientosDe(n.libro)).toEqual(asientosAntes);
  const [stock] = await conPostgres((bd) => bd<{ criterio_valuacion: string; total_centavos: string }[]>`
    select criterio_valuacion, total_centavos::text from public.stock_inicial where libro_id = ${n.libro}`);
  expect(stock).toEqual({ criterio_valuacion: 'ultimo_costo_con_iva', total_centavos: '1210000' });
  const filas = await conPostgres((bd) => filasFiscales(bd as unknown as Bd, n.contribuyente));
  expect(filas).toEqual([{ condicion: 'responsable_inscripto', categoria: null, desde: '2026-02-01', hasta: null }]);

  // Aviso al declarar RI con vigencia desde el arranque sobre libro abierto con stock valuado por el total.
  const p2 = await nueva('aviso-ri');
  const n2 = await abrirNegocio(p2);
  await prepararApertura(n2, '2026-01-15');
  expect(await operar(p2, 'completar_datos_fiscales', {
    sujeto_id: n2.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-01-15' }),
  })).toMatchObject({ avisos: [MSG_STOCK_RI] });
  expect((await consultarCuestionario(p2.actor) as { avisos: string[] }).avisos).toContain(MSG_STOCK_RI);
});

test('aviso RI · usa el desde guardado: anterior al arranque avisa y al unificar con RI anterior también', async () => {
  const p = await nueva('aviso-ri-anterior');
  const n = await abrirNegocio(p, 'gastronomia', 'despues');
  await prepararApertura(n, '2026-01-15');
  expect(await operar(p, 'completar_datos_fiscales', {
    sujeto_id: n.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-01-01' }),
  })).toMatchObject({ avisos: [MSG_STOCK_RI] });
  expect((await consultarCuestionario(p.actor) as { avisos: string[] }).avisos).toContain(MSG_STOCK_RI);

  // Unifica con un contribuyente que ya era RI desde antes; el desde enviado es posterior al arranque.
  const p2 = await nueva('aviso-ri-unifica');
  const n2 = await abrirNegocio(p2, 'gastronomia', 'despues');
  await prepararApertura(n2, '2026-01-15');
  await operar(p2, 'crear_sujeto', {
    nombre: 'Café RI Inventado', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'responsable_inscripto', desde: '2025-01-01',
  });
  expect(await operar(p2, 'completar_datos_fiscales', {
    sujeto_id: n2.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-03-01' }),
  })).toMatchObject({ situacion_fiscal: 'declarada', avisos: [MSG_STOCK_RI] });
  expect((await consultarCuestionario(p2.actor) as { avisos: string[] }).avisos).toContain(MSG_STOCK_RI);
});

test('C4 · sin condición se carga y se cierra el primer mes con stock; con stock «después» sigue frenando el cierre', async () => {
  const p = await nueva('c4');
  const n = await abrirNegocio(p);
  await prepararApertura(n, '2026-01-15');
  const { id } = await operar(p, 'preparar_cierre', { libro_id: n.libro, mes: '2026-01-01', resultado_control: 'ok' }) as { id: string };
  await expect(aprobarCierre(p.actor, randomUUID(), id, { segundo_factor: p.sesion.segundoFactor() })).resolves.toMatchObject({ estado: 'cerrado' });
  expect(await conPostgres((bd) => bd`select estado from public.periodos where libro_id = ${n.libro}`)).toEqual([{ estado: 'cerrado' }]);

  const p2 = await nueva('c4-pendiente');
  const n2 = await abrirNegocio(p2);
  const apertura = await prepararApertura(n2, '2026-01-15', [{ fila: 'caja', centavos: '100000' }], { modo: 'despues' });
  expect(apertura).toMatchObject({ fecha_arranque: '2026-01-15' });
  const { id: pendiente } = await operar(p2, 'preparar_cierre', { libro_id: n2.libro, mes: '2026-01-01', resultado_control: 'ok' }) as { id: string };
  await expect(aprobarCierre(p2.actor, randomUUID(), pendiente, { segundo_factor: p2.sesion.segundoFactor() }))
    .rejects.toMatchObject({ message: 'Falta el stock inicial.' });
});

test('C5 y C6 · compras por el total al gasto o mercadería y ventas por el total, sin movimientos en cuentas de IVA', async () => {
  const p = await nueva('c5-c6');
  const n = await abrirNegocio(p);
  await prepararApertura(n, '2026-01-15');
  const c = await cuentasDe(n.libro);
  const caja = c['1.1.01.01'].id;
  const ventas = c['4.1.01'].id;
  const gasto = await conPostgres(async (bd) => (await bd<{ id: string }[]>`
    select id from public.cuentas where libro_id = ${n.libro} and tipo = 'egreso' and activa and imputable order by codigo limit 1`)[0].id);
  await operar(p, 'registrar_asiento', {
    libro_id: n.libro, fecha: '2026-01-16', tipo: 'manual', motivo: 'Compra inventada con IVA discriminado 210',
    renglones: [{ cuenta_id: gasto, debe: '121000' }, { cuenta_id: caja, haber: '121000' }],
  });
  const compraMercaderia = await operar(p, 'registrar_asiento', {
    libro_id: n.libro, fecha: '2026-01-18', tipo: 'manual', motivo: 'Compra de mercadería inventada con IVA discriminado 210',
    renglones: [{ cuenta_id: c['1.1.06.01'].id, debe: '121000' }, { cuenta_id: caja, haber: '121000' }],
  }) as { id: string };
  const mercaderia = await conPostgres((bd) => bd<{ codigo: string; debe: string; haber: string }[]>`
    select c.codigo, r.debe::text, r.haber::text from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${compraMercaderia.id} order by c.codigo`);
  expect(mercaderia).toEqual([
    { codigo: '1.1.01.01', debe: '0', haber: '121000' },
    { codigo: '1.1.06.01', debe: '121000', haber: '0' },
  ]);
  const asientoVenta = await operar(p, 'registrar_asiento', {
    libro_id: n.libro, fecha: '2026-01-17', tipo: 'manual', motivo: 'Venta inventada',
    renglones: [{ cuenta_id: caja, debe: '1000000' }, { cuenta_id: ventas, haber: '1000000' }],
  }) as { id: string };
  const venta = await conPostgres((bd) => bd<{ codigo: string; debe: string; haber: string }[]>`
    select c.codigo, r.debe::text, r.haber::text from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asientoVenta.id} order by c.codigo`);
  expect(venta).toEqual([
    { codigo: '1.1.01.01', debe: '1000000', haber: '0' },
    { codigo: '4.1.01', debe: '0', haber: '1000000' },
  ]);
  const iva = await conPostgres((bd) => bd<{ debe: string; haber: string }[]>`
    select coalesce(sum(r.debe), 0)::text as debe, coalesce(sum(r.haber), 0)::text as haber
    from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where c.libro_id = ${n.libro} and c.codigo = any(${IVA}::text[])`);
  expect(iva).toEqual([{ debe: '0', haber: '0' }]);
});

test('C7 · libro nuevo sin condición: cinco cuentas de IVA inactivas y reactivar da error; solo RI las reactiva', async () => {
  const p = await nueva('c7');
  const n = await abrirNegocio(p);
  const c = await cuentasDe(n.libro);
  expect(IVA.map((codigo) => c[codigo].activa)).toEqual([false, false, false, false, false]);
  await expect(operar(p, 'reactivar_cuenta', { libro_id: n.libro, cuenta_id: c['1.1.05.04'].id }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('IVA') });

  // Con Exento tampoco; con Responsable inscripto vigente sí.
  await operar(p, 'completar_datos_fiscales', {
    sujeto_id: n.sujeto, fiscal: fiscal({ condicion_iva: 'exento', categoria: undefined, actividad: undefined, desde: '2026-01-15' }),
  });
  await expect(operar(p, 'reactivar_cuenta', { libro_id: n.libro, cuenta_id: c['1.1.05.04'].id }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  const p2 = await nueva('c7-ri');
  const n2 = await abrirNegocio(p2);
  await operar(p2, 'completar_datos_fiscales', {
    sujeto_id: n2.sujeto, fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-01-15' }),
  });
  await expect(operar(p2, 'reactivar_cuenta', { libro_id: n2.libro, cuenta_id: (await cuentasDe(n2.libro))['1.1.05.04'].id }))
    .resolves.toMatchObject({ codigo: '1.1.05.04', activa: true });
});

test('C7 · reactivar IVA mira la condición vigente HOY: RI futura se rechaza; RI hoy con cambio futuro a monotributo se permite', async () => {
  const hoy = hoyEnArgentina();
  const futuro = sumarDias(hoy, 10);
  const p = await nueva('c7-futura');
  const n = await abrirNegocio(p);
  await operar(p, 'completar_datos_fiscales', {
    sujeto_id: n.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: futuro }),
  });
  const iva = (await cuentasDe(n.libro))['1.1.05.04'].id;
  await expect(operar(p, 'reactivar_cuenta', { libro_id: n.libro, cuenta_id: iva }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('IVA') });
  const rechazaFutura = async (tx: Bd) => {
    await expect(tx.savepoint((sp) => enSql(sp, p, 'reactivar_cuenta', { libro_id: n.libro, cuenta_id: iva })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_iva_en_monotributo' });
  };
  await falsoSinProteccion(rechazaFutura,
    (tx) => cambiarFuncion(tx, 'finperz_privado.reactivar_cuenta(uuid,uuid)',
      'and not exists (select 1 from public.sujetos s join public.condiciones_fiscales cf',
      'and false and not exists (select 1 from public.sujetos s join public.condiciones_fiscales cf'),
    /instead of rejecting/);

  const p2 = await nueva('c7-cambio-futuro');
  const n2 = await abrirNegocio(p2);
  await operar(p2, 'completar_datos_fiscales', {
    sujeto_id: n2.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: hoy }),
  });
  await operar(p2, 'cambiar_condicion_fiscal', {
    sujeto_id: n2.sujeto, condicion: 'monotributo', categoria: 'D', desde: futuro,
  });
  await expect(operar(p2, 'reactivar_cuenta', { libro_id: n2.libro, cuenta_id: (await cuentasDe(n2.libro))['1.1.05.04'].id }))
    .resolves.toMatchObject({ codigo: '1.1.05.04', activa: true });
});

test('C8 y C12 · no inscripto: sin CUIT, sin condición, sin categoría y semáforo apagado; al pasar a Monotributo se prende', async () => {
  const p = await nueva('c8');
  await operar(p, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(p, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const alta = await operar(p, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'no_inscripto',
  });
  expect(alta.avisos).toContain(MSG_NO_INSCRIPTO);
  expect(alta.pendientes).toEqual([{ codigo: 'datos_fiscales', texto: 'Faltan tus datos fiscales' }]);
  const c = await conPostgres((bd) => bd<{ situacion_fiscal: string; cuit: string | null; semaforo_monotributo: boolean }[]>`
    select situacion_fiscal, cuit, semaforo_monotributo from public.contribuyentes where id = ${alta.contribuyente_id as string}`);
  expect(c).toEqual([{ situacion_fiscal: 'no_inscripto', cuit: null, semaforo_monotributo: false }]);
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, alta.contribuyente_id as string))).toEqual([]);
  const vista = await consultarCuestionario(p.actor) as { sujeto: Record<string, unknown>; avisos: string[]; pendientes: { codigo: string }[] };
  expect(vista.sujeto).toMatchObject({ situacion_fiscal: 'no_inscripto', sin_inscripcion_previa: false, cuit: null, semaforo_monotributo: false });
  expect(vista.avisos).toContain(MSG_NO_INSCRIPTO);
  expect(vista.pendientes.map((x) => x.codigo)).toContain('datos_fiscales');

  // C12: al inscribirse como Monotributo el semáforo se prende (y queda la categoría declarada).
  await operar(p, 'completar_datos_fiscales', {
    sujeto_id: alta.sujeto_id as string, fiscal: fiscal({ desde: '2026-01-15' }),
  });
  const [despues] = await conPostgres((bd) => bd<{ situacion_fiscal: string; cuit: string; semaforo_monotributo: boolean }[]>`
    select situacion_fiscal, cuit, semaforo_monotributo from public.contribuyentes where id = ${alta.contribuyente_id as string}`);
  expect(despues).toEqual({ situacion_fiscal: 'declarada', cuit: '20123456786', semaforo_monotributo: true });
  expect(await conPostgres((bd) => bd`select categoria from public.condiciones_fiscales where contribuyente_id = ${alta.contribuyente_id as string}`))
    .toEqual([{ categoria: 'D' }]);
});

test('responder_negocio · contribuyente existente: no_inscripto sigue sin error y el aviso sale de la situación final', async () => {
  const p = await nueva('existente');
  const n = await abrirNegocio(p);
  await operar(n, 'guardar_estructura', {
    sujeto_id: n.sujeto, estructura: ESTRUCTURA,
    empresas: { primera: 0, negocios: [
      { nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo' }, { nombre: 'Almacén Ejemplo' },
      { nombre: 'Kiosco Ejemplo', cuit: '20111111112' }, { nombre: 'Ferretería Ejemplo' },
    ] },
  });
  const otros = await conPostgres((bd) => bd<{ id: string; nombre: string }[]>`
    select s.id, s.nombre from public.sujetos s
    join public.estructuras_negocio e on e.sujeto_id = s.id
    where e.cuestionario_id = ${p.sesion.id} and s.id <> ${n.sujeto}`);
  const porNombre = Object.fromEntries(otros.map((o) => [o.nombre, o.id]));
  const responder = (sujeto: string, nombre: string, datos_fiscales: string) => operar(n, 'responder_negocio', {
    sujeto_id: sujeto, lleva_negocio: true, tipo_negocio: 'gastronomia', nombre, forma: 'persona_humana', datos_fiscales,
  });

  const panaderia = await responder(porNombre['Panadería Ejemplo'], 'Panadería Ejemplo', 'no_inscripto');
  expect(panaderia).toMatchObject({ avisos: expect.arrayContaining([MSG_NO_INSCRIPTO]),
    pendientes: [{ codigo: 'datos_fiscales', texto: 'Faltan tus datos fiscales' }] });
  const almacen = await responder(porNombre['Almacén Ejemplo'], 'Almacén Ejemplo', 'despues');
  expect((almacen as { avisos: string[] }).avisos).toContain(MSG_NO_INSCRIPTO);
  expect((almacen as { avisos: string[] }).avisos).not.toContain(MSG_DESPUES);
  expect(await conPostgres((bd) => bd<{ situacion_fiscal: string }[]>`
    select situacion_fiscal from public.contribuyentes where id = ${n.contribuyente}`))
    .toEqual([{ situacion_fiscal: 'no_inscripto' }]);

  await expect(responder(porNombre['Kiosco Ejemplo'], 'Kiosco Ejemplo', 'no_inscripto'))
    .rejects.toMatchObject({ codigo: 'conflicto', message: 'situacion_fiscal: ese contribuyente ya tiene datos fiscales cargados.' });
  const kiosco = await responder(porNombre['Kiosco Ejemplo'], 'Kiosco Ejemplo', 'despues');
  expect((kiosco as { avisos: string[] }).avisos).toContain(MSG_DESPUES);

  await operar(n, 'completar_datos_fiscales', { sujeto_id: n.sujeto, fiscal: fiscal({ desde: '2026-01-15' }) });
  await expect(responder(porNombre['Ferretería Ejemplo'], 'Ferretería Ejemplo', 'no_inscripto'))
    .rejects.toMatchObject({ codigo: 'conflicto', message: 'situacion_fiscal: ese contribuyente ya tiene datos fiscales cargados.' });
});

test('C10 · no inscripto al 1/1 e inscripto desde el 1/3: el arranque no corre la condición ni pregunta si era la misma', async () => {
  const p = await nueva('c10');
  const n = await abrirNegocio(p);
  await operar(p, 'fijar_fecha_arranque', { libro_id: n.libro, fecha_arranque: '2026-01-01' });
  await operar(p, 'completar_datos_fiscales', {
    sujeto_id: n.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-03-01' }),
  });
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, n.contribuyente))).toEqual([
    { condicion: 'responsable_inscripto', categoria: null, desde: '2026-03-01', hasta: null },
  ]);
  // El 1/1 no pide confirmación ni corre la condición; enero y febrero siguen sin inscripción.
  await expect(operar(p, 'fijar_fecha_arranque', { libro_id: n.libro, fecha_arranque: '2026-01-01', confirma_condicion_desde_arranque: false }))
    .resolves.toMatchObject({ fecha_arranque: '2026-01-01' });
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, n.contribuyente))).toEqual([
    { condicion: 'responsable_inscripto', categoria: null, desde: '2026-03-01', hasta: null },
  ]);
  expect(await conPostgres((bd) => bd<{ sin_inscripcion_previa: boolean }[]>`
    select sin_inscripcion_previa from public.libros where id = ${n.libro}`)).toEqual([{ sin_inscripcion_previa: true }]);
  const criterios = await conPostgres((bd) => bd<{ antes: string; desde_inscripcion: string }[]>`
    select finperz_privado.criterio_de_valuacion(${n.sujeto}::uuid, '2026-02-28'::date) as antes,
      finperz_privado.criterio_de_valuacion(${n.sujeto}::uuid, '2026-03-01'::date) as desde_inscripcion`);
  expect(criterios).toEqual([{ antes: 'ultimo_costo_con_iva', desde_inscripcion: 'ultimo_costo_sin_iva' }]);
  await expect(operar(p, 'cargar_condicion_fiscal_anterior', {
    sujeto_id: n.sujeto, condicion: 'exento', categoria: null, desde: '2026-01-01', primera_desde: '2026-03-01',
  })).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('quedaron declarados sin inscripción') });

  // Control negativo: sin la marca del libro, el mismo arranque pediría confirmar y correría la condición.
  await enTransaccionDePrueba(async (tx) => {
    await expect(enSql(tx, p, 'fijar_fecha_arranque', {
      libro_id: n.libro, fecha_arranque: '2026-01-01', confirma_condicion_desde_arranque: false,
    })).resolves.toBeDefined();
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.fijar_fecha_arranque(uuid,date,boolean)',
      'if not found and not v_libro.sin_inscripcion_previa then', 'if not found then');
    await expect(enSql(tx, p, 'fijar_fecha_arranque', {
      libro_id: n.libro, fecha_arranque: '2026-01-01', confirma_condicion_desde_arranque: false,
    })).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'condicion_desde_arranque_confirmada' });
  });
});

test('C10 · libro abierto sin inscripción previa: adelantar con confirmación no frena ni corre la condición', async () => {
  const p = await nueva('c10-adelantar');
  const n = await abrirNegocio(p);
  await operar(p, 'fijar_fecha_arranque', { libro_id: n.libro, fecha_arranque: '2026-01-01' });
  await operar(p, 'completar_datos_fiscales', {
    sujeto_id: n.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-03-01' }),
  });
  await operar(p, 'guardar_estructura', { sujeto_id: n.sujeto, estructura: ESTRUCTURA });
  await operar(p, 'guardar_mapa_cobro', { libro_id: n.libro });
  await operar(p, 'guardar_stock_inicial', { libro_id: n.libro, modo: 'total', total_centavos: '1210000' });
  await operar(p, 'abrir_libro', { libro_id: n.libro, fecha_arranque: '2026-01-01', saldos: [], tarjetas: [], otras: [] });
  const cambio = {
    libro_id: n.libro, fecha_arranque: '2025-12-15', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '0' }], tarjetas: [], otras: [],
    stock: { modo: 'total', total_centavos: '1210000' },
  };
  await expect(operar(p, 'adelantar_fecha_arranque', cambio)).resolves.toMatchObject({ fecha_arranque: '2025-12-15' });
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, n.contribuyente))).toEqual([
    { condicion: 'responsable_inscripto', categoria: null, desde: '2026-03-01', hasta: null },
  ]);
  expect(await conPostgres((bd) => bd<{ sin_inscripcion_previa: boolean }[]>`
    select sin_inscripcion_previa from public.libros where id = ${n.libro}`)).toEqual([{ sin_inscripcion_previa: true }]);

  // Control negativo: sin el resguardo de sin_inscripcion_previa, revisar_cambio_inicio frena el adelanto.
  const p2 = await nueva('c10-adelantar-neg');
  const n2 = await abrirNegocio(p2);
  await operar(p2, 'fijar_fecha_arranque', { libro_id: n2.libro, fecha_arranque: '2026-01-01' });
  await operar(p2, 'completar_datos_fiscales', {
    sujeto_id: n2.sujeto,
    fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-03-01' }),
  });
  await operar(p2, 'guardar_estructura', { sujeto_id: n2.sujeto, estructura: ESTRUCTURA });
  await operar(p2, 'guardar_mapa_cobro', { libro_id: n2.libro });
  await operar(p2, 'guardar_stock_inicial', { libro_id: n2.libro, modo: 'total', total_centavos: '1210000' });
  await operar(p2, 'abrir_libro', { libro_id: n2.libro, fecha_arranque: '2026-01-01', saldos: [], tarjetas: [], otras: [] });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.revisar_cambio_inicio(public.libros,jsonb,jsonb)',
      'not p_libro.sin_inscripcion_previa and ', '');
    await expect(enSql(tx, p2, 'adelantar_fecha_arranque', { ...cambio, libro_id: n2.libro }))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'inicio_responsable_inscripto' });
  });
  expect(await conPostgres((bd) => bd<{ fecha_arranque: string }[]>`
    select fecha_arranque::text from public.libros where id = ${n2.libro}`)).toEqual([{ fecha_arranque: '2026-01-01' }]);
}, 60_000);

test('C11 · quien eligió «después» sí puede declarar la condición desde el arranque o antes', async () => {
  for (const [prefijo, desde] of [['mismo-dia', '2026-05-01'], ['anterior', '2026-01-01']] as const) {
    const persona = await nueva(`c11-${prefijo}`);
    await operar(persona, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
    await operar(persona, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
    const r = await operar(persona, 'responder_negocio', {
      nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
    });
    const n = { ...persona, sujeto: r.sujeto_id as string, libro: r.libro_id as string, contribuyente: r.contribuyente_id as string };
    await operar(n, 'fijar_fecha_arranque', { libro_id: n.libro, fecha_arranque: '2026-05-01' });
    expect(await operar(n, 'completar_datos_fiscales', { sujeto_id: n.sujeto, fiscal: fiscal({ desde }) }))
      .toMatchObject({ situacion_fiscal: 'declarada', avisos: [] });
    expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, n.contribuyente))).toEqual([
      { condicion: 'monotributo', categoria: 'D', desde, hasta: null },
    ]);
    expect(await conPostgres((bd) => bd<{ sin_inscripcion_previa: boolean }[]>`
      select sin_inscripcion_previa from public.libros where id = ${n.libro}`)).toEqual([{ sin_inscripcion_previa: false }]);
  }
});

test('migración · contribuyente con CUIT y sin condición queda «después»; otro negocio del mismo CUIT no se altera', async () => {
  const sql = readFileSync(ARCHIVO_MIGRACION, 'utf8');
  const bloque = sql.match(/do \$relleno\$[\s\S]*?\$relleno\$;/)?.[0];
  expect(bloque, 'La migración trae el bloque de relleno.').toBeDefined();
  const avisos: string[] = [];
  const cliente = postgres(urlPostgresDePrueba().href, { max: 1, connect_timeout: 3, onnotice: (aviso) => avisos.push(aviso.message) });
  const deshacer = new Error('revertir el relleno');
  const cuit = '20123456786';
  try {
    await expect(cliente.begin(async (tx) => {
      const bd = tx as unknown as Bd;
      await bd`alter table public.contribuyentes drop constraint contribuyentes_situacion_sin_semaforo`;
      const [c1] = await bd<{ id: string }[]>`insert into public.contribuyentes (tipo, cuit, forma)
        values ('persona_humana', ${cuit}, 'persona_humana') returning id`;
      const [s1] = await bd<{ id: string }[]>`insert into public.sujetos (nombre, tipo, cuit, clase, contribuyente_id)
        values ('Café Ejemplo', 'persona_humana', ${cuit}, 'negocio', ${c1.id}) returning id`;
      const [l1] = await bd<{ id: string; sin_inscripcion_previa: boolean }[]>`
        insert into public.libros (sujeto_id, nombre, fecha_arranque) values (${s1.id}, 'Negocio', '2026-01-01') returning id, sin_inscripcion_previa`;
      const foto = await bd<{ foto: object }[]>`select jsonb_build_object(
        'sujeto', (select to_jsonb(s) from public.sujetos s where s.id = ${s1.id}),
        'libro', (select to_jsonb(l) from public.libros l where l.id = ${l1.id})
      ) as foto`;
      const antes = foto[0].foto;

      const [c2] = await bd<{ id: string }[]>`insert into public.contribuyentes (tipo, cuit, forma)
        values ('persona_humana', '20111111112', 'persona_humana') returning id`;
      await bd`set local session_replication_role = replica`;
      await bd`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde)
        values (${c2.id}, 'monotributo', 'D', '2026-01-01')`;
      const [c3] = await bd<{ id: string }[]>`insert into public.contribuyentes (tipo, semaforo_monotributo)
        values ('persona_humana', true) returning id`;
      await bd`set local session_replication_role = origin`;
      // Una condición existente con la marca vieja «despues» simula el estado previo a la migración.
      await bd`update public.contribuyentes set situacion_fiscal = 'despues' where id = ${c2.id}`;
      await bd.unsafe(bloque!);
      expect(await bd`select situacion_fiscal, cuit from public.contribuyentes where id = ${c1.id}`)
        .toEqual([{ situacion_fiscal: 'despues', cuit }]);
      expect(await bd`select situacion_fiscal from public.contribuyentes where id = ${c2.id}`)
        .toEqual([{ situacion_fiscal: 'declarada' }]);
      expect(await bd`select semaforo_monotributo from public.contribuyentes where id = ${c3.id}`)
        .toEqual([{ semaforo_monotributo: false }]);
      expect(await bd<{ foto: object }[]>`select jsonb_build_object(
        'sujeto', (select to_jsonb(s) from public.sujetos s where s.id = ${s1.id}),
        'libro', (select to_jsonb(l) from public.libros l where l.id = ${l1.id})
      ) as foto`).toEqual([{ foto: antes }]);
      throw deshacer;
    })).rejects.toBe(deshacer);
  } finally {
    await cliente.end();
  }
  const texto = avisos.join('\n');
  expect(texto).toContain('Migración situacion_fiscal_no_inscripto: 1 contribuyente(s) sin condición tenían el semáforo prendido (se apaga).');
  expect(texto).not.toMatch(/Café Ejemplo|20123456786/);
});

test('unificar · con libro abierto se rechaza; sin abrir hereda la historia y deja el libro con la marca apagada', async () => {
  const cuit = '20123456786';
  const p = await nueva('unificar-abierto');
  const b = await abrirNegocio(p);
  await prepararApertura(b, '2026-01-15');
  await operar(p, 'crear_sujeto', {
    nombre: 'Café Declarado Inventado', tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  await expect(operar(p, 'completar_datos_fiscales', { sujeto_id: b.sujeto, fiscal: fiscal({ desde: '2026-01-15' }) }))
    .rejects.toMatchObject({ codigo: 'conflicto',
      message: 'Ese CUIT ya está cargado en otro negocio con su propia historia fiscal. Revisalo antes de unificar un libro ya abierto.' });

  // Control negativo: sin la guarda, el libro abierto se unificaría.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.completar_contribuyente(uuid,jsonb,text,uuid[],uuid[])',
      "if v_original.situacion_fiscal = 'no_inscripto' and exists (",
      'if false and exists (');
    await expect(enSql(tx, p, 'completar_datos_fiscales', { sujeto_id: b.sujeto, fiscal: fiscal({ desde: '2026-01-15' }) }))
      .resolves.toBeDefined();
  });

  // Sin abrir: se unifica con el CUIT existente, el otro negocio no cambia y el libro queda sin inscripción previa.
  const p2 = await nueva('unificar-sin-abrir');
  const b2 = await abrirNegocio(p2);
  await operar(p2, 'fijar_fecha_arranque', { libro_id: b2.libro, fecha_arranque: '2026-01-15' });
  await operar(p2, 'guardar_estructura', { sujeto_id: b2.sujeto, estructura: ESTRUCTURA });
  await operar(p2, 'guardar_mapa_cobro', { libro_id: b2.libro });
  await operar(p2, 'guardar_stock_inicial', { libro_id: b2.libro, modo: 'total', total_centavos: '1210000' });
  const a = await operar(p2, 'crear_sujeto', {
    nombre: 'Café RI Inventado', tipo: 'persona_humana', cuit, condicion: 'responsable_inscripto', desde: '2025-01-01',
  }) as { id: string };
  const [aContrib] = await conPostgres((bd) => bd<{ contribuyente_id: string }[]>`
    select contribuyente_id from public.sujetos where id = ${a.id}`);
  const snapshotA = await conPostgres((bd) => bd<{ foto: object }[]>`select jsonb_build_object(
    'sujeto', (select to_jsonb(s) from public.sujetos s where s.id = ${a.id}),
    'libro', (select to_jsonb(l) from public.libros l where l.sujeto_id = ${a.id}),
    'fiscal', (select jsonb_agg(to_jsonb(f) order by f.desde) from public.condiciones_fiscales f where f.contribuyente_id = ${aContrib.contribuyente_id})
  ) as foto`);
  expect(await operar(p2, 'completar_datos_fiscales', {
    sujeto_id: b2.sujeto, fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-01-15' }),
  })).toMatchObject({ contribuyente_id: aContrib.contribuyente_id, situacion_fiscal: 'declarada' });
  expect(await conPostgres((bd) => bd<{ foto: object }[]>`select jsonb_build_object(
    'sujeto', (select to_jsonb(s) from public.sujetos s where s.id = ${a.id}),
    'libro', (select to_jsonb(l) from public.libros l where l.sujeto_id = ${a.id}),
    'fiscal', (select jsonb_agg(to_jsonb(f) order by f.desde) from public.condiciones_fiscales f where f.contribuyente_id = ${aContrib.contribuyente_id})
  ) as foto`)).toEqual(snapshotA);
  expect(await conPostgres((bd) => bd<{ sin_inscripcion_previa: boolean }[]>`
    select sin_inscripcion_previa from public.libros where id = ${b2.libro}`)).toEqual([{ sin_inscripcion_previa: false }]);
  await expect(operar(p2, 'abrir_libro', { libro_id: b2.libro, fecha_arranque: '2026-01-15', saldos: [], tarjetas: [], otras: [] }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('el stock se valuó con IVA') });
  await operar(p2, 'guardar_stock_inicial', { libro_id: b2.libro, modo: 'total', total_centavos: '1210000' });
  await expect(operar(p2, 'abrir_libro', { libro_id: b2.libro, fecha_arranque: '2026-01-15', saldos: [], tarjetas: [], otras: [] }))
    .resolves.toMatchObject({ fecha_arranque: '2026-01-15' });
});

test('bicondicional y permisos · checks, permisos de columnas y función interna; controles negativos', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const [c] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo) values ('persona_humana') returning id`;
    await expect(tx.savepoint(async (sp) => {
      await sp`update public.contribuyentes set situacion_fiscal = 'declarada' where id = ${c.id}`;
      await sp`set constraints all immediate`;
    })).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'situacion_fiscal_coherente' });
  });
  await enTransaccionDePrueba(async (tx) => {
    const [c] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo) values ('persona_humana') returning id`;
    await tx`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde)
      values (${c.id}, 'monotributo', 'D', '2026-01-01')`;
    await expect(tx.savepoint((sp) => sp`set constraints all immediate`)).rejects.toMatchObject({ code: 'FZ409' });
  });
  // Las otras dos restricciones de tabla y el chequeo del contribuyente anterior al reasignar.
  await enTransaccionDePrueba(async (tx) => {
    const [c] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo) values ('persona_humana') returning id`;
    await expect(tx.savepoint((sp) => sp`update public.contribuyentes set situacion_fiscal = 'invalida'
      where id = ${c.id}`)).rejects.toMatchObject({ code: '23514', constraint_name: 'contribuyentes_situacion_fiscal_valida' });
  });
  await enTransaccionDePrueba(async (tx) => {
    const [c] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo) values ('persona_humana') returning id`;
    await expect(tx.savepoint((sp) => sp`update public.contribuyentes set semaforo_monotributo = true
      where id = ${c.id}`)).rejects.toMatchObject({ code: '23514', constraint_name: 'contribuyentes_situacion_sin_semaforo' });
  });
  await enTransaccionDePrueba(async (tx) => {
    const [c1] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo) values ('persona_humana') returning id`;
    const [c2] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo) values ('persona_humana') returning id`;
    await tx`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde)
      values (${c1.id}, 'monotributo', 'D', '2026-01-01')`;
    await tx`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde, hasta)
      values (${c2.id}, 'monotributo', 'D', '2025-01-01', '2025-06-01')`;
    await tx`update public.contribuyentes set situacion_fiscal = 'declarada' where id in (${c1.id}, ${c2.id})`;
    await tx`set constraints all immediate`;
    await tx`set constraints all deferred`;
    await expect(tx.savepoint(async (sp) => {
      await sp`update public.condiciones_fiscales set contribuyente_id = ${c2.id} where contribuyente_id = ${c1.id}`;
      await sp`set constraints all immediate`;
    })).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'situacion_fiscal_coherente' });
  });
  await enTransaccionDePrueba(async (tx) => {
    const [c] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo, cuit)
      values ('persona_humana', '20123456786') returning id`;
    await expect(tx.savepoint((sp) => sp`update public.contribuyentes set situacion_fiscal = 'no_inscripto'
      where id = ${c.id}`)).rejects.toMatchObject({ code: '23514', constraint_name: 'contribuyentes_no_inscripto_sin_cuit' });
  });
  const comprobarDespues = async (tx: Bd) => {
    const [c] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo, situacion_fiscal)
      values ('persona_humana', 'declarada') returning id`;
    await tx`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde)
      values (${c.id}, 'monotributo', 'D', '2026-01-01')`;
    await tx`set constraints all immediate`;
    await tx`set constraints all deferred`;
    await expect(tx.savepoint(async (sp) => {
      await sp`update public.contribuyentes set situacion_fiscal = 'despues', semaforo_monotributo = false
        where id = ${c.id}`;
      await sp`set constraints all immediate`;
    })).rejects.toMatchObject({ code: 'FZ409' });
  };
  await falsoSinProteccion(comprobarDespues,
    (tx) => tx`alter table public.contribuyentes disable trigger contribuyentes_situacion_fiscal_coherente`,
    /instead of rejecting/);
  const comprobarCondicion = async (tx: Bd) => {
    const [c] = await tx<{ id: string }[]>`insert into public.contribuyentes (tipo, situacion_fiscal)
      values ('persona_humana', 'declarada') returning id`;
    await tx`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde)
      values (${c.id}, 'monotributo', 'D', '2026-01-01')`;
    await tx`set constraints all immediate`;
    await tx`set constraints all deferred`;
    await expect(tx.savepoint(async (sp) => {
      await sp`delete from public.condiciones_fiscales where contribuyente_id = ${c.id}`;
      await sp`set constraints all immediate`;
    })).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'situacion_fiscal_coherente' });
  };
  await falsoSinProteccion(comprobarCondicion,
    (tx) => tx`alter table public.condiciones_fiscales disable trigger condiciones_situacion_fiscal_coherente`,
    /instead of rejecting/);

  // Permisos efectivos de la aplicación: sin escritura en las columnas nuevas ni ejecución directa de la función interna.
  const permisosColumnas = await conPostgres((bd) => bd<{
    rol: string; situacion_insert: boolean; situacion_update: boolean;
    libro_insert: boolean; libro_update: boolean;
  }[]>`
    select r as rol,
      has_column_privilege(r, 'public.contribuyentes', 'situacion_fiscal', 'insert') as situacion_insert,
      has_column_privilege(r, 'public.contribuyentes', 'situacion_fiscal', 'update') as situacion_update,
      has_column_privilege(r, 'public.libros', 'sin_inscripcion_previa', 'insert') as libro_insert,
      has_column_privilege(r, 'public.libros', 'sin_inscripcion_previa', 'update') as libro_update
    from unnest(array['anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp']) r`);
  expect(permisosColumnas.filter((p) => p.situacion_insert || p.situacion_update || p.libro_insert || p.libro_update)).toEqual([]);
  const [funcionInterna] = await conPostgres((bd) => bd<{
    prosecdef: boolean; proconfig: string[] | null; anon: boolean; pub: boolean; authenticated: boolean;
    service_role: boolean; motor: boolean; mcp: boolean;
  }[]>`
    select p.prosecdef, p.proconfig,
      has_function_privilege('anon', p.oid, 'execute') as anon,
      has_function_privilege('public', p.oid, 'execute') as pub,
      has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
      has_function_privilege('service_role', p.oid, 'execute') as service_role,
      has_function_privilege('finperz_motor', p.oid, 'execute') as motor,
      has_function_privilege('finperz_mcp', p.oid, 'execute') as mcp
    from pg_proc p where p.oid = 'finperz_privado.verificar_situacion_fiscal()'::regprocedure`);
  expect(funcionInterna).toMatchObject({
    prosecdef: true, anon: false, pub: false, authenticated: false, service_role: false, motor: false, mcp: false,
  });
  expect(funcionInterna.proconfig ?? []).toContain('search_path=""');

  const firmaNueva = 'finperz_privado.completar_contribuyente(uuid,jsonb,text,uuid[],uuid[])';
  const [completar] = await conPostgres((bd) => bd<{
    prosecdef: boolean; proconfig: string[] | null; anon: boolean; pub: boolean; authenticated: boolean;
    service_role: boolean; motor: boolean; mcp: boolean;
  }[]>`
    select p.prosecdef, p.proconfig,
      has_function_privilege('anon', p.oid, 'execute') as anon,
      has_function_privilege('public', p.oid, 'execute') as pub,
      has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
      has_function_privilege('service_role', p.oid, 'execute') as service_role,
      has_function_privilege('finperz_motor', p.oid, 'execute') as motor,
      has_function_privilege('finperz_mcp', p.oid, 'execute') as mcp
    from pg_proc p where p.oid = ${firmaNueva}::regprocedure`);
  expect(completar).toMatchObject({
    prosecdef: false, anon: false, pub: false, authenticated: false, service_role: false, motor: false, mcp: false,
  });
  expect(completar.proconfig ?? []).toContain('search_path=""');
  const [firmas] = await conPostgres((bd) => bd<{ vieja: string | null; nueva: string | null }[]>`
    select to_regprocedure('finperz_privado.completar_contribuyente(uuid,jsonb,text)')::text as vieja,
      to_regprocedure(${firmaNueva})::text as nueva`);
  expect(firmas).toEqual({ vieja: null, nueva: firmaNueva });
});

test('orden de bloqueos y cruces · libros antes que contribuyentes, sin deadlock con abrir y adelantar el inicio', async () => {
  const [{ definicion }] = await conPostgres((bd) => bd<{ definicion: string }[]>`
    select pg_get_functiondef('finperz_privado.completar_contribuyente(uuid,jsonb,text,uuid[],uuid[])'::regprocedure) as definicion`);
  const libros = definicion.indexOf('perform 1 from public.libros where id = any(v_libros) order by id for update;');
  const contribuyentes = definicion.indexOf('where id = p_id or (v_unificar and id = v_existente) order by id for update;');
  expect(libros).toBeGreaterThan(-1);
  expect(contribuyentes).toBeGreaterThan(libros);
  const [{ definicion: responder }] = await conPostgres((bd) => bd<{ definicion: string }[]>`
    select pg_get_functiondef('finperz_privado.responder_negocio(jsonb)'::regprocedure) as definicion`);
  const librosResponder = responder.indexOf("where s.clase = 'negocio' and s.contribuyente_id = any(v_bloqueados);");
  const contribuyentesResponder = responder.indexOf('perform 1 from public.contribuyentes c');
  expect(librosResponder).toBeGreaterThan(-1);
  expect(contribuyentesResponder).toBeGreaterThan(librosResponder);
  expect(responder.indexOf('order by id for update;')).toBeGreaterThan(librosResponder);
  expect(responder.indexOf('order by c.id for update')).toBeGreaterThan(contribuyentesResponder);
  expect(responder.match(/v_otro := finperz_privado\.contribuyente_del_dueno/g)).toHaveLength(1);

  // Cruce con la apertura: la apertura sostiene el libro y el alta fiscal espera; al liberar, avisa por el stock total.
  const p = await nueva('cruce-apertura');
  const n = await abrirNegocio(p);
  await operar(p, 'fijar_fecha_arranque', { libro_id: n.libro, fecha_arranque: '2026-01-15' });
  await operar(p, 'guardar_estructura', { sujeto_id: n.sujeto, estructura: ESTRUCTURA });
  await operar(p, 'guardar_mapa_cobro', { libro_id: n.libro });
  await operar(p, 'guardar_stock_inicial', { libro_id: n.libro, modo: 'total', total_centavos: '1210000' });
  let soltarApertura!: () => void;
  let aperturaLista!: () => void;
  const esperaApertura = new Promise<void>((r) => { soltarApertura = r; });
  const listoApertura = new Promise<void>((r) => { aperturaLista = r; });
  let pidApertura = 0;
  const apertura = conPostgres((bd) => bd.begin(async (conexion) => {
    const tx = conexion as unknown as Bd;
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    pidApertura = pid;
    await enSql(tx, p, 'abrir_libro', { libro_id: n.libro, fecha_arranque: '2026-01-15', saldos: [], tarjetas: [], otras: [] });
    aperturaLista();
    await esperaApertura;
  }));
  await listoApertura;
  const fiscalDespues = conPostgres((bd) => bd.begin(async (conexion) => {
    const tx = conexion as unknown as Bd;
    return enSql(tx, p, 'completar_datos_fiscales', {
      sujeto_id: n.sujeto, fiscal: fiscal({ condicion_iva: 'responsable_inscripto', categoria: undefined, actividad: undefined, desde: '2026-01-15' }),
    });
  }));
  await conPostgres((otra) => expect.poll(async () => (await otra<{ espera: boolean }[]>`
    select exists (select 1 from pg_stat_activity a where ${pidApertura} = any(pg_blocking_pids(a.pid))) as espera`)[0].espera,
  { timeout: 8000, message: 'el alta fiscal tiene que esperar a la apertura' }).toBe(true));
  soltarApertura();
  await apertura;
  expect(await fiscalDespues).toMatchObject({ situacion_fiscal: 'declarada', avisos: [MSG_STOCK_RI] });

  // Cruce con adelantar el inicio: el adelanto sostiene libro y contribuyente; el alta fiscal espera y luego pasa.
  const p2 = await nueva('cruce-adelantar');
  const n2 = await abrirNegocio(p2);
  await prepararApertura(n2, '2026-01-15');
  let soltarAdelanto!: () => void;
  let adelantoListo!: () => void;
  const esperaAdelanto = new Promise<void>((r) => { soltarAdelanto = r; });
  const listoAdelanto = new Promise<void>((r) => { adelantoListo = r; });
  let pidAdelanto = 0;
  const adelanto = conPostgres((bd) => bd.begin(async (conexion) => {
    const tx = conexion as unknown as Bd;
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    pidAdelanto = pid;
    await enSql(tx, p2, 'adelantar_fecha_arranque', {
      libro_id: n2.libro, fecha_arranque: '2026-01-10', saldos: [{ fila: 'caja', centavos: '0' }], tarjetas: [], otras: [],
      stock: { modo: 'total', total_centavos: '1210000' },
    });
    adelantoListo();
    await esperaAdelanto;
  }));
  await listoAdelanto;
  const fiscalDespues2 = conPostgres((bd) => bd.begin(async (conexion) => {
    const tx = conexion as unknown as Bd;
    return enSql(tx, p2, 'completar_datos_fiscales', { sujeto_id: n2.sujeto, fiscal: fiscal({ desde: '2026-02-01' }) });
  }));
  await conPostgres((otra) => expect.poll(async () => (await otra<{ espera: boolean }[]>`
    select exists (select 1 from pg_stat_activity a where ${pidAdelanto} = any(pg_blocking_pids(a.pid))) as espera`)[0].espera,
  { timeout: 8000, message: 'el alta fiscal tiene que esperar al adelanto' }).toBe(true));
  soltarAdelanto();
  await adelanto;
  expect(await fiscalDespues2).toMatchObject({ situacion_fiscal: 'declarada' });
  expect(await conPostgres((bd) => bd<{ fecha_arranque: string }[]>`
    select fecha_arranque::text from public.libros where id = ${n2.libro}`)).toEqual([{ fecha_arranque: '2026-01-10' }]);
}, 60_000);

test('completar_contribuyente · dos dueños con CUIT distintos a la vez: el segundo se rechaza y queda el primero', async () => {
  const p1 = await nueva('dos-duenos-uno');
  const n = await abrirNegocio(p1);
  const p2 = await nueva('dos-duenos-dos');
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${p2.sesion.id}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${n.sujeto}, ${p2.sesion.id}, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`;
  });
  let soltarPrimero!: () => void;
  let primeroListo!: () => void;
  const esperaPrimero = new Promise<void>((r) => { soltarPrimero = r; });
  const listoPrimero = new Promise<void>((r) => { primeroListo = r; });
  let pidPrimero = 0;
  let resultadoPrimero: Record<string, unknown> | undefined;
  const primero = conPostgres((bd) => bd.begin(async (conexion) => {
    const tx = conexion as unknown as Bd;
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    pidPrimero = pid;
    resultadoPrimero = await enSql(tx, p1, 'completar_datos_fiscales', {
      sujeto_id: n.sujeto, fiscal: fiscal({ cuit: '20123456786', desde: '2026-01-15' }),
    });
    primeroListo();
    await esperaPrimero;
  }));
  await listoPrimero;
  const segundo = conPostgres((bd) => bd.begin(async (conexion) => {
    const tx = conexion as unknown as Bd;
    return enSql(tx, p2, 'completar_datos_fiscales', {
      sujeto_id: n.sujeto, fiscal: fiscal({ cuit: '20111111112', desde: '2026-01-15' }),
    });
  }));
  await conPostgres((otra) => expect.poll(async () => (await otra<{ espera: boolean }[]>`
    select exists (select 1 from pg_stat_activity a where ${pidPrimero} = any(pg_blocking_pids(a.pid))) as espera`)[0].espera,
  { timeout: 8000, message: 'el segundo dueño tiene que esperar el bloqueo del primero' }).toBe(true));
  soltarPrimero();
  await primero;
  expect(resultadoPrimero).toMatchObject({ situacion_fiscal: 'declarada' });
  await expect(segundo).rejects.toMatchObject({
    code: 'FZ409', message: 'Tus datos fiscales cambiaron mientras los guardabas. Revisá el negocio y volvé a intentar.',
  });
  expect(await conPostgres((bd) => bd<{ cuit: string | null }[]>`
    select cuit from public.contribuyentes where id = ${n.contribuyente}`)).toEqual([{ cuit: '20123456786' }]);
}, 60_000);

test('responder_negocio · el destino por CUIT aparece tras resolver: FZ409, nada a medias, sin deadlock; control negativo', async () => {
  const CAMBIO = 'Tus datos fiscales cambiaron mientras los guardabas. Revisá el negocio y volvé a intentar.';
  const comprobarRechazo = async (prefijo: string, cuit: string) => {
    const datos = await prepararCarreraDestino(prefijo);
    const antes = await fotoPendiente(datos.pendiente);
    const { txA, respuestaB } = await correrCarreraDestino(datos, cuit);
    expect(respuestaB).toMatchObject({ situacion_fiscal: 'declarada' });
    await expect(txA).rejects.toMatchObject({ code: 'FZ409', message: CAMBIO });
    expect(await fotoPendiente(datos.pendiente)).toEqual(antes);
    expect(await conPostgres((bd) => bd<{ cuit: string | null }[]>`
      select cuit from public.contribuyentes where id = ${datos.pendiente.contribuyente}`)).toEqual([{ cuit: null }]);
  };
  await comprobarRechazo('carrera', '20123456786');

  // Control negativo: si completar_contribuyente vuelve a buscar y bloquear adentro, la carrera se cuela y unifica.
  const firma = 'finperz_privado.completar_contribuyente(uuid,jsonb,text,uuid[],uuid[])';
  const [{ definicion }] = await conPostgres((bd) => bd<{ definicion: string }[]>`
    select pg_get_functiondef(${firma}::regprocedure) as definicion`);
  const sinGuarda = definicion.replace('  if p_contribuyentes is not null then',
    '  p_contribuyentes := null;\n  p_libros := null;\n  if p_contribuyentes is not null then');
  expect(sinGuarda).not.toBe(definicion);
  try {
    await conPostgres((bd) => bd.unsafe(sinGuarda));
    await expect(comprobarRechazo('carrera-neg', '20111111112')).rejects.toThrow(/instead of rejecting/i);
  } finally {
    await conPostgres((bd) => bd.unsafe(definicion));
  }
}, 60_000);

test('responder_negocio · contribuyente nuevo con el CUIT que aparece en el medio: FZ409 y no deja nada', async () => {
  const CAMBIO = 'Tus datos fiscales cambiaron mientras los guardabas. Revisá el negocio y volvé a intentar.';
  const pA = await nueva('nuevo-cuit-a');
  await operar(pA, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(pA, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const pB = await nueva('nuevo-cuit-b');
  const nB = await abrirNegocio(pB);
  await compartirComoDueno(nB.sujeto, pA.sesion.id);
  const contar = () => conPostgres((bd) => bd<{ contribuyentes: number; sujetos: number }[]>`select
    (select count(*)::int from public.contribuyentes where titular_id = ${pA.sesion.id}) as contribuyentes,
    (select count(*)::int from public.sujetos where titular_id = ${pA.sesion.id}) as sujetos`);
  const antes = await contar();
  await conPostgres((bd) => bd.unsafe(`
    create function public.barrera_cuit_428() returns trigger language plpgsql as $$
    begin
      if new.tipo = 'persona_humana' and new.cuit is null and new.situacion_fiscal = 'declarada' then
        perform pg_advisory_xact_lock(428428::bigint);
      end if;
      return new;
    end $$;
    drop trigger if exists barrera_cuit_428 on public.contribuyentes;
    create trigger barrera_cuit_428 after insert on public.contribuyentes
      for each row execute function public.barrera_cuit_428();`));
  try {
    await conPostgres(async (control) => {
      await control`select pg_advisory_lock(428428::bigint)`;
      try {
        let pidA = 0;
        const txA = conPostgres((bd) => bd.begin(async (conexion) => {
          const tx = conexion as unknown as Bd;
          const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
          pidA = pid;
          return enSql(tx, pA, 'responder_negocio', {
            nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia',
            forma: 'persona_humana', datos_fiscales: 'ahora',
            fiscal: fiscal({ cuit: '20123456786', desde: '2026-01-15' }),
          });
        }));
        await expect.poll(async () => (await control<{ espera: boolean }[]>`
          select exists (select 1 from pg_stat_activity a where a.pid = ${pidA}
            and a.wait_event_type = 'Lock' and a.wait_event = 'advisory') as espera`)[0].espera,
        { timeout: 8000, message: 'el alta nueva tiene que frenarse antes de completar_contribuyente' }).toBe(true);
        await conPostgres((bd) => bd.begin(async (conexion) => enSql(
          conexion as unknown as Bd, pB, 'completar_datos_fiscales', {
            sujeto_id: nB.sujeto, fiscal: fiscal({ cuit: '20123456786', desde: '2026-01-15' }),
          })));
        await control`select pg_advisory_unlock(428428::bigint)`;
        await expect(txA).rejects.toMatchObject({ code: 'FZ409', message: CAMBIO });
      } finally {
        await control`select pg_advisory_unlock(428428::bigint)`;
      }
    });
  } finally {
    await conPostgres((bd) => bd.unsafe(
      'drop trigger if exists barrera_cuit_428 on public.contribuyentes; drop function if exists public.barrera_cuit_428();'));
  }
  expect(await contar()).toEqual(antes);
}, 60_000);

test('responder_negocio · apertura o adelanto del libro destino tomado a la vez: ninguna operación termina en 40P01', async () => {
  for (const operacion of ['abrir', 'adelantar'] as const) {
    const pSrc = await nueva(`cruce-${operacion}-src`);
    const nSrc = await abrirNegocio(pSrc);
    const pendiente = await crearNegocioPendiente(pSrc, nSrc);
    const pDest = await nueva(`cruce-${operacion}-dest`);
    const nDest = await abrirNegocioFiscal(pDest);
    await compartirComoDueno(nDest.sujeto, pSrc.sesion.id);
    await operar(pDest, 'fijar_fecha_arranque', { libro_id: nDest.libro, fecha_arranque: '2026-01-15' });
    await operar(pDest, 'guardar_estructura', { sujeto_id: nDest.sujeto, estructura: ESTRUCTURA });
    await operar(pDest, 'guardar_mapa_cobro', { libro_id: nDest.libro });
    await operar(pDest, 'guardar_stock_inicial', { libro_id: nDest.libro, modo: 'total', total_centavos: '1210000' });
    if (operacion === 'adelantar') {
      await operar(pDest, 'abrir_libro', {
        libro_id: nDest.libro, fecha_arranque: '2026-01-15', saldos: [], tarjetas: [], otras: [],
      });
    }
    let listo!: () => void;
    let soltar!: () => void;
    const listoP = new Promise<void>((r) => { listo = r; });
    const espera = new Promise<void>((r) => { soltar = r; });
    let pid = 0;
    const toma = conPostgres((bd) => bd.begin(async (conexion) => {
      const tx = conexion as unknown as Bd;
      const [{ pid: p }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      pid = p;
      const respuesta = operacion === 'abrir'
        ? await enSql(tx, pDest, 'abrir_libro', {
          libro_id: nDest.libro, fecha_arranque: '2026-01-15', saldos: [], tarjetas: [], otras: [],
        })
        : await enSql(tx, pDest, 'adelantar_fecha_arranque', {
          libro_id: nDest.libro, fecha_arranque: '2026-01-10', confirma_condicion_desde_arranque: true,
          saldos: [{ fila: 'caja', centavos: '0' }], tarjetas: [], otras: [],
          stock: { modo: 'total', total_centavos: '1210000' },
        });
      listo();
      await espera;
      return respuesta;
    }));
    await listoP;
    const alta = conPostgres((bd) => bd.begin(async (conexion) => {
      const tx = conexion as unknown as Bd;
      return enSql(tx, pSrc, 'responder_negocio', {
        sujeto_id: pendiente.sujeto, lleva_negocio: true, tipo_negocio: 'gastronomia',
        nombre: 'Panadería Ejemplo', forma: 'persona_humana', datos_fiscales: 'ahora',
        fiscal: fiscal({ cuit: '20123456786', desde: '2026-01-15' }),
      });
    }));
    await conPostgres((otra) => expect.poll(async () => (await otra<{ espera: boolean }[]>`
      select exists (select 1 from pg_stat_activity a where ${pid} = any(pg_blocking_pids(a.pid))) as espera`)[0].espera,
    { timeout: 8000, message: `el alta tiene que esperar a ${operacion} del libro destino` }).toBe(true));
    soltar();
    const resultados = await Promise.allSettled([toma, alta]);
    for (const resultado of resultados) if (resultado.status === 'rejected') throw resultado.reason;
    const [respuestaToma, respuestaAlta] = resultados.map(
      (resultado) => (resultado as PromiseFulfilledResult<Record<string, unknown>>).value);
    expect(respuestaToma).toMatchObject({ fecha_arranque: operacion === 'abrir' ? '2026-01-15' : '2026-01-10' });
    expect(respuestaAlta).toMatchObject({ contribuyente_id: nDest.contribuyente });
    expect(await conPostgres((bd) => bd<{ contribuyente_id: string }[]>`
      select contribuyente_id from public.sujetos where id = ${pendiente.sujeto}`))
      .toEqual([{ contribuyente_id: nDest.contribuyente }]);
  }
}, 90_000);

test('responder_negocio · unificar con un CUIT existente sigue andando', async () => {
  const p = await nueva('responder-unifica');
  const n = await abrirNegocio(p);
  const pendiente = await crearNegocioPendiente(p, n);
  const destino = await operar(p, 'crear_sujeto', {
    nombre: 'Café Destino Inventado', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  }) as { id: string };
  const [datosDestino] = await conPostgres((bd) => bd<{ contribuyente: string }[]>`
    select contribuyente_id as contribuyente from public.sujetos where id = ${destino.id}`);
  const respuesta = await operar(p, 'responder_negocio', {
    sujeto_id: pendiente.sujeto, lleva_negocio: true, tipo_negocio: 'gastronomia',
    nombre: 'Panadería Ejemplo', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: fiscal({ desde: '2026-01-15' }),
  });
  expect(respuesta).toMatchObject({ contribuyente_id: datosDestino.contribuyente });
  expect(await conPostgres((bd) => bd<{ contribuyente_id: string }[]>`
    select contribuyente_id from public.sujetos where id = ${pendiente.sujeto}`))
    .toEqual([{ contribuyente_id: datosDestino.contribuyente }]);
  expect(await conPostgres((bd) => bd<{ sin_inscripcion_previa: boolean }[]>`
    select sin_inscripcion_previa from public.libros where id = ${pendiente.libro}`))
    .toEqual([{ sin_inscripcion_previa: false }]);
});

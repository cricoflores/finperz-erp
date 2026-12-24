// #353 · La apertura no se traba si el código de la cuenta de un socio lo ocupa otra cuenta. Todos los datos son inventados (Café Ejemplo).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { consultarApertura, ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor } from './entorno';

type Bd = TransaccionPrueba;
type Fila = { clave: string; codigo: string; nueva: boolean };
type Apertura = { asiento_id: string; cuentas_nuevas: { codigo: string }[] };
type Renglon = { codigo: string; nombre: string; socio: string | null; debe: string; haber: string };

const FILAS = 'finperz_privado.filas_de_apertura(uuid)';
const ASEGURAR = 'finperz_privado.asegurar_subcuenta_persona(uuid,text,uuid,uuid)';
const NUEVA = `    v_cuenta := finperz_privado.cuenta_por_codigo(p_libro, coalesce(
      (select c.codigo from public.cuentas c where c.libro_id = p_libro and c.padre_id = v_socios.id and c.socio_id = v_item.id),
      finperz_privado.codigo_libre_socio(p_libro, v_socios.codigo, v_item.id, v_usados)));
    v_usados := v_usados || (v_cuenta->>'codigo');
`;
const VIEJA = `    v_cuenta := finperz_privado.cuenta_por_codigo(p_libro, v_socios.codigo || '.' || lpad((49 + v_item.orden)::text, 2, '0'));
`;
const AJENA = { code: 'FZ409', message: expect.stringContaining('ya existe y no es la cuenta particular de ese socio') };
const SOCIA = 'Cuenta particular – Socia Ejemplo', OTRO = 'Cuenta particular – Otro Socio Ejemplo';
const saldos = [{ fila: 'caja', centavos: '100000' }, { fila: 'socio:1', centavos: '30000' }, { fila: 'socio:2', centavos: '-20000' }];
const apertura = { fecha_arranque: '2026-11-16', confirma_condicion_desde_arranque: true, saldos };

async function sociedad() {
  const sesion = await entrar(`dueno-353-${randomUUID()}@example.com`, true);
  const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  const operar = (op: Parameters<typeof ejecutarComando>[1], datos: object) =>
    ejecutarComando(actor, op, randomUUID(), datos) as Promise<Record<string, string>>;
  await operar('responder_vos', { nombre: 'Persona Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { libro_id: libro, sujeto_id: sujeto } = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'servicios', forma: 'srl', datos_fiscales: 'despues',
    socios: [{ nombre: 'Socia Ejemplo', cuit: '20123456786', porcentaje_centesimos: 6000 }, { nombre: 'Otro Socio Ejemplo', cuit: '20111111112', porcentaje_centesimos: 4000 }],
  });
  await operar('guardar_estructura', { sujeto_id: sujeto, estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } });
  await operar('guardar_mapa_cobro', { libro_id: libro });
  const [rubro] = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${libro} and rol = 'socios'`);
  return { sesion, actor, operar, libro, rubro };
}
type Sociedad = Awaited<ReturnType<typeof sociedad>>;

/** El comando directo en la base, dentro de una transacción que se deshace, con los controles que Postgres deja para el final. */
async function enSql(tx: Bd, n: Sociedad, operacion: string, datos: object) {
  await comoUsuarioSQL(tx, n.sesion.id, { actor_tipo: 'persona', canal: 'app' });
  const [{ respuesta }] = await tx<{ respuesta: Apertura }[]>`select respuesta from public.ejecutar_comando(
    ${randomUUID()}::uuid, ${operacion}, ${JSON.stringify({ libro_id: n.libro, ...datos })}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
const manual = (tx: Bd, n: Sociedad, nombre = 'Préstamo inventado') => enSql(tx, n, 'crear_cuenta', { cuenta_id: n.rubro.id, nombre });
const abrir = (tx: Bd, n: Sociedad, datos: object = apertura) => enSql(tx, n, 'abrir_libro', datos);
/** Lo mismo que hace la importación de Mercado Pago cuando reconoce el nombre de un socio. */
const importada = (tx: Bd, n: Sociedad, orden: number) => tx`select finperz_privado.asegurar_subcuenta_persona(${n.libro}, 'socios', s.id, null)
  from public.socios s join public.sujetos j using (contribuyente_id) join public.libros l on l.sujeto_id = j.id where l.id = ${n.libro} and s.orden = ${orden}`;
/** Las cuentas del rubro, con el código sin el del rubro. */
const hijas = async (tx: Bd, n: Sociedad) => (await tx<{ codigo: string; nombre: string; socio: string | null }[]>`
  select replace(c.codigo, ${n.rubro.codigo}, '') as codigo, c.nombre, s.nombre as socio from public.cuentas c
  left join public.socios s on s.id = c.socio_id where c.padre_id = ${n.rubro.id} order by c.codigo`).map((c) => [c.codigo, c.nombre, c.socio]);
const filaManual = (tx: Bd, n: Sociedad) => tx`select to_jsonb(c) as c from public.cuentas c where padre_id = ${n.rubro.id} and socio_id is null order by codigo`;
/** Los renglones del asiento que caen bajo el rubro de socios. */
const enSocios = async (tx: Bd, n: Sociedad, asiento: string) => (await tx<Renglon[]>`
  select replace(c.codigo, ${n.rubro.codigo}, '') as codigo, c.nombre, s.nombre as socio, r.debe::text, r.haber::text
  from public.renglones r join public.cuentas c on c.id = r.cuenta_id left join public.socios s on s.id = c.socio_id
  where r.asiento_id = ${asiento} and c.padre_id = ${n.rubro.id} order by s.orden`).map((r) => [r.codigo, r.socio, r.debe, r.haber]);
/** Lo que ve la persona antes de abrir. */
async function vista(tx: Bd, n: Sociedad) {
  await comoUsuarioSQL(tx, n.sesion.id, { actor_tipo: 'persona', canal: 'app' });
  const [{ v }] = await tx<{ v: { filas: Fila[] } }[]>`select public.consultar_apertura(${n.libro}::uuid) as v`;
  await tx`reset role`;
  return v.filas.filter((f) => f.clave.startsWith('socio:')).map((f) => [f.clave, f.codigo.replace(n.rubro.codigo, ''), f.nueva]);
}
async function cambiar(tx: Bd, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), firma).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}
/** El caso sale bien con la búsqueda nueva; con la vieja, la apertura se corta con el control que se queda. */
async function conControl(preparar: (tx: Bd) => Promise<unknown>, usar: (tx: Bd) => Promise<unknown>) {
  await enTransaccionDePrueba(async (tx) => { await preparar(tx); await usar(tx); });
  await enTransaccionDePrueba(async (tx) => {
    await preparar(tx);
    await cambiar(tx, FILAS, NUEVA, VIEJA);
    await expect(tx.savepoint((sp) => usar(sp)), 'control negativo: búsqueda vieja').rejects.toMatchObject(AJENA);
  });
}

/** Libro sin abrir. Las pruebas que lo usan deshacen todo. */
let n: Sociedad;
beforeAll(async () => {
  await prepararMotor();
  n = await sociedad();
}, 60_000);
afterAll(liberarMotor);

test('cuenta a mano en el código del primer socio: abre, la manual no cambia, cada saldo va a su socio y la vista previa muestra lo mismo', async () => {
  await conControl((tx) => manual(tx, n), async (tx) => {
    const antes = await filaManual(tx, n);
    expect(antes).toHaveLength(1);
    const { asiento_id } = await abrir(tx, n);
    expect(await enSocios(tx, n, asiento_id), 'el .51 es el número del otro socio').toEqual([
      ['.52', 'Socia Ejemplo', '30000', '0'], ['.51', 'Otro Socio Ejemplo', '0', '20000']]);
    expect(await hijas(tx, n)).toEqual([['.50', 'Préstamo inventado', null], ['.51', OTRO, 'Otro Socio Ejemplo'], ['.52', SOCIA, 'Socia Ejemplo']]);
    expect(await filaManual(tx, n)).toEqual(antes);
  });
  await enTransaccionDePrueba(async (tx) => {
    await manual(tx, n);
    expect(await vista(tx, n)).toEqual([['socio:1', '.52', true], ['socio:2', '.51', true]]);
    // La cuenta manual sigue disponible para cargarle su propio saldo.
    const { asiento_id } = await abrir(tx, n, { ...apertura, otras: [{ cuenta_codigo: `${n.rubro.codigo}.50`, centavos: '700' }] });
    expect(await tx`select r.debe::text from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = ${asiento_id} and c.nombre = 'Préstamo inventado'`).toEqual([{ debe: '700' }]);
    await cambiar(tx, FILAS, NUEVA, VIEJA);
    const [{ filas }] = await tx<{ filas: Fila[] }[]>`select finperz_privado.filas_de_apertura(${n.libro}) as filas`;
    expect(filas.find((f) => f.clave === 'socio:1')?.codigo, 'control negativo: la vista vieja mostraba la cuenta ajena').toBe(`${n.rubro.codigo}.50`);
  });
});

test('socio que ya tiene cuenta en otro código por una importación: usa esa y no crea otra', async () => {
  const preparar = async (tx: Bd) => { await manual(tx, n); await importada(tx, n, 1); };
  await conControl(preparar, async (tx) => {
    const { asiento_id, cuentas_nuevas } = await abrir(tx, n);
    expect(cuentas_nuevas.map((c) => c.codigo), 'solo la del otro socio').toEqual([`${n.rubro.codigo}.51`]);
    expect(await enSocios(tx, n, asiento_id)).toEqual([['.52', 'Socia Ejemplo', '30000', '0'], ['.51', 'Otro Socio Ejemplo', '0', '20000']]);
    expect(await hijas(tx, n)).toHaveLength(3);
  });
  await enTransaccionDePrueba(async (tx) => {
    await preparar(tx);
    expect(await vista(tx, n)).toEqual([['socio:1', '.52', false], ['socio:2', '.51', true]]);
  });
});

test('los dos socios con el código ocupado: cada uno recibe el suyo, sin repetir', async () => {
  const preparar = async (tx: Bd) => { await manual(tx, n); await manual(tx, n, 'Otra cuenta inventada'); };
  const usar = async (tx: Bd) => {
    expect(await vista(tx, n)).toEqual([['socio:1', '.52', true], ['socio:2', '.53', true]]);
    expect(await enSocios(tx, n, (await abrir(tx, n)).asiento_id)).toEqual([
      ['.52', 'Socia Ejemplo', '30000', '0'], ['.53', 'Otro Socio Ejemplo', '0', '20000']]);
  };
  await enTransaccionDePrueba(async (tx) => { await preparar(tx); await usar(tx); });
  // Control negativo: sin reservar el código recién asignado, los dos socios irían al mismo.
  await enTransaccionDePrueba(async (tx) => {
    await preparar(tx);
    await cambiar(tx, FILAS, "    v_usados := v_usados || (v_cuenta->>'codigo');\n", '');
    expect(await vista(tx, n)).toEqual([['socio:1', '.52', true], ['socio:2', '.52', true]]);
    await expect(tx.savepoint((sp) => abrir(sp, n))).rejects.toMatchObject({ code: '23505' });
  });
});

test('libro abierto sin cuentas de socio y con el código ocupado: adelantar el inicio funciona', async () => {
  await conControl(async (tx) => {
    await abrir(tx, n, { ...apertura, saldos: saldos.slice(0, 1) });
    // El estado se arma a mano, sin los controles que lo impiden: hoy la apertura siempre crea las cuentas de los socios.
    await tx`alter table public.cuentas disable trigger user`;
    await tx`delete from public.cuentas where padre_id = ${n.rubro.id}`;
    await tx`alter table public.cuentas enable trigger user`;
    await manual(tx, n);
    expect(await hijas(tx, n)).toEqual([['.50', 'Préstamo inventado', null]]);
  }, async (tx) => {
    const { asiento_id } = await enSql(tx, n, 'adelantar_fecha_arranque', { ...apertura, fecha_arranque: '2026-11-02' });
    expect(await enSocios(tx, n, asiento_id)).toEqual([['.52', 'Socia Ejemplo', '30000', '0'], ['.51', 'Otro Socio Ejemplo', '0', '20000']]);
    expect((await hijas(tx, n))[0]).toEqual(['.50', 'Préstamo inventado', null]);
  });
});

test('con los códigos libres, la apertura da exactamente lo mismo que con la búsqueda vieja', async () => {
  const resultado = (vieja: boolean, importar: boolean) => new Promise<object>((listo, mal) => {
    enTransaccionDePrueba(async (tx) => {
      if (importar) await importada(tx, n, 1);
      if (vieja) await cambiar(tx, FILAS, NUEVA, VIEJA);
      const [{ filas }] = await tx<{ filas: object[] }[]>`select jsonb_agg(f - 'cuenta_id') as filas
        from jsonb_array_elements(finperz_privado.filas_de_apertura(${n.libro})) f`;
      const { asiento_id } = await abrir(tx, n);
      const renglones = await tx`select r.orden, c.codigo, c.nombre, r.debe::text, r.haber::text from public.renglones r
        join public.cuentas c on c.id = r.cuenta_id where r.asiento_id = ${asiento_id} order by r.orden`;
      const [{ lineas }] = await tx`select lineas from public.aperturas where libro_id = ${n.libro}`;
      const cuentas = await tx`select codigo, nombre, tipo, naturaleza, moneda, socio_id from public.cuentas where libro_id = ${n.libro} order by codigo`;
      listo({ filas, renglones: [...renglones], lineas, cuentas: [...cuentas], hijas: await hijas(tx, n) });
    }).catch(mal);
  });
  for (const importar of [false, true]) {
    const hoy = await resultado(false, importar);
    expect(hoy).toMatchObject({ hijas: [['.50', SOCIA, 'Socia Ejemplo'], ['.51', OTRO, 'Otro Socio Ejemplo']] });
    expect(hoy).toEqual(await resultado(true, importar));
  }
});

test('rubro lleno: la vista previa y la apertura lo dicen, y no queda nada a medias', async () => {
  const lleno = await sociedad();
  await conPostgres((bd) => bd`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    select libro_id, id, codigo || '.' || x, 'Cuenta inventada ' || x, tipo, naturaleza, 'ARS' from public.cuentas, generate_series(50, 99) x where id = ${lleno.rubro.id}`);
  const foto = () => conPostgres(async (bd) => (await bd`select
    (select to_jsonb(l) from public.libros l where id = ${lleno.libro}) as libro,
    (select count(*)::int from public.asientos where libro_id = ${lleno.libro}) as asientos,
    (select count(*)::int from public.aperturas where libro_id = ${lleno.libro}) as aperturas,
    (select jsonb_agg(to_jsonb(c) order by codigo) from public.cuentas c where libro_id = ${lleno.libro}) as cuentas`)[0]);
  const antes = await foto();
  expect(antes).toMatchObject({ asientos: 0, aperturas: 0 });
  const mensaje = `No quedan códigos libres bajo ${lleno.rubro.codigo}.`;
  await expect(consultarApertura(lleno.actor, lleno.libro)).rejects.toThrow(mensaje);
  await expect(lleno.operar('abrir_libro', { libro_id: lleno.libro, ...apertura })).rejects.toThrow(mensaje);
  expect(await foto()).toEqual(antes);
});

test('una sola regla: la importación y la apertura eligen el mismo código, y nadie la llama desde afuera', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await manual(tx, n);
    const previstas = await vista(tx, n);
    await importada(tx, n, 1);
    expect(await vista(tx, n)).toEqual([['socio:1', previstas[0][1], false], ['socio:2', '.51', true]]);
    // Si cambia la función común, cambian las dos.
    await tx`delete from public.cuentas where padre_id = ${n.rubro.id} and socio_id is not null`;
    await cambiar(tx, 'finperz_privado.codigo_libre_socio(uuid,text,uuid,text[])', 'generate_series(50, 99)', 'generate_series(60, 99)');
    expect((await vista(tx, n))[0]).toEqual(['socio:1', '.60', true]);
    await importada(tx, n, 1);
    expect((await hijas(tx, n)).at(-1)).toEqual(['.60', SOCIA, 'Socia Ejemplo']);
  });
  await conPostgres(async (bd) => {
    expect(await bd`select r.rolname from pg_roles r where r.rolname in ('anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_mcp')
      and has_function_privilege(r.rolname, 'finperz_privado.codigo_libre_socio(uuid,text,uuid,text[])', 'execute')`).toEqual([]);
    const [{ def }] = await bd<{ def: string }[]>`select pg_get_functiondef(${ASEGURAR}::regprocedure) as def`;
    expect(def).not.toContain('generate_series');
  });
});

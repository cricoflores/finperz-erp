// #368 (corrección): la propina que frena se decide por venta, con la regla única y el permiso de la base.
// Todos los datos son inventados; cada control negativo cambia la función dentro de una transacción revertida.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { consultarPropinasFudoQueFrenan } from '../../packages/motor/src/index';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

let titular: Sesion;
let lector: Sesion;
beforeAll(async () => {
  await prepararMotor();
  titular = await entrar(`titular-propina-${randomUUID()}@example.com`, true);
  lector = await entrar(`lector-propina-${randomUUID()}@example.com`, true);
}, 30_000);
afterAll(liberarMotor);

type Tx = TransaccionPrueba;
const FIRMA = 'public.consultar_propinas_fudo_que_frenan(uuid,uuid[])';
const persona = (tx: Tx, id = titular.id) => comoUsuarioSQL(tx, id, { actor_tipo: 'persona', canal: 'api' });
async function mutar(tx: Tx, firma: string, original: string, cambio: string) {
  const [{ d }] = await tx<{ d: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as d`;
  expect(d.split(original), firma).toHaveLength(2);
  await tx.unsafe(d.replace(original, () => cambio));
}
async function conControl(probar: (tx: Tx) => Promise<void>) {
  await enTransaccionDePrueba(probar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, FIRMA, "public.tiene_permiso(sujeto_id, 'ver')", 'true');
    await expect(probar(tx)).rejects.toMatchObject({ name: 'AssertionError' });
  });
}
async function comando(tx: Tx, operacion: string, datos: object) {
  const [fila] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select * from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return fila.respuesta;
}
type Venta = { fecha: string; ventaId: string; medio: 'QR' | 'Efectivo'; propina?: string };
const importar = (tx: Tx, libro: string, ventas: Venta[]) => comando(tx, 'importar_fudo', {
  libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'ventas-propina-ejemplo.xlsx',
  huella: randomBytes(32).toString('hex'),
  filas: ventas.map((v, i) => ({
    linea: i + 2, fecha: v.fecha, concepto: 'Venta Ejemplo', sentido: 'entrada', importe: '10000',
    propina: v.propina ?? '500', medio_pago: v.medio, tipo_movimiento: 'venta', venta_id: v.ventaId,
    canal_origen: null, detalle: {}, requiere_ia: false,
  })),
});
async function preparar(tx: Tx, id: string) {
  await persona(tx, id);
  await comando(tx, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await comando(tx, 'responder_finanzas', { lleva_finanzas_personales: false });
  const { libro_id: libro } = await comando(tx, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { libro_id: string };
  await comando(tx, 'fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-11-01' });
  const mp = await comando(tx, 'crear_cuenta', {
    libro_id: libro, tipo_cuenta: 'billetera_mp', nombre: 'MP Ejemplo', moneda: 'ARS', cobra_qr_point: true,
  }) as { cuenta_acreditar: { id: string } };
  const [caja] = await tx<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro} and codigo = '1.1.01.01'`;
  for (const [nombre, cuenta_id] of [['QR', mp.cuenta_acreditar.id], ['Efectivo', caja.id]] as const) {
    await comando(tx, 'configurar_medio_pago', { libro_id: libro, nombre, tipo_destino: 'cuenta', cuenta_id, canal: 'salon' });
  }
  return libro;
}
const idsDe = async (tx: Tx, libro: string) => {
  const filas = await tx<{ id: string; fudo_venta_id: string }[]>`
    select id, fudo_venta_id from public.propuestas where libro_id = ${libro} and fudo_tipo = 'venta'`;
  return Object.fromEntries(filas.map((p) => [p.fudo_venta_id, p.id] as const)) as Record<string, string>;
};
const actor = (id: string) => ({ id, contexto: { actor_tipo: 'persona', canal: 'api' }, confirmarSegundoFactor: async () => {} } as const);
const llamar = async (tx: Tx, libro: string, ids: string[]) => {
  const [{ frenan }] = await tx<{ frenan: string[] }[]>`
    select public.consultar_propinas_fudo_que_frenan(${libro}::uuid, ${`{${ids.join(',')}}`}::uuid[]) as frenan`;
  return frenan.sort();
};

test('1 y 2: dos ventas del mismo día, una frena y la otra no; la de otro mes y la de otro libro se deciden por venta', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const libro = await preparar(tx, titular.id);
    await importar(tx, libro, [
      { fecha: '2026-11-02', ventaId: 'MP-NOV', medio: 'QR' },
      { fecha: '2026-11-02', ventaId: 'EF-NOV', medio: 'Efectivo' },
      { fecha: '2026-12-05', ventaId: 'MP-DIC', medio: 'QR' },
    ]);
    const ids = await idsDe(tx, libro);
    const esperado = [ids['MP-NOV'], ids['MP-DIC']].sort();
    expect(await llamar(tx, libro, Object.values(ids))).toEqual(esperado);

    // Una propina ya revisada deja de frenar; la de otro mes sigue pidiendo revisión.
    await tx`reset role`;
    await tx`update public.propuestas set fudo_detalle = fudo_detalle || '{"propina_fudo_revisada": true}'::jsonb
      where id = ${ids['MP-NOV']}::uuid`;
    await persona(tx);
    expect(await llamar(tx, libro, Object.values(ids))).toEqual([ids['MP-DIC']]);

    // Propuesta de otro libro: el dueño de ese libro la ve, pero pedirla desde el libro ajeno no la devuelve.
    const libroAjeno = await preparar(tx, lector.id);
    await importar(tx, libroAjeno, [{ fecha: '2026-11-02', ventaId: 'MP-AJENO', medio: 'QR' }]);
    const idsAjenos = await idsDe(tx, libroAjeno);
    await persona(tx, titular.id);
    expect(await llamar(tx, libro, [...Object.values(ids), idsAjenos['MP-AJENO']])).toEqual([ids['MP-DIC']]);
    await persona(tx, lector.id);
    expect(await llamar(tx, libroAjeno, [idsAjenos['MP-AJENO'], ids['MP-DIC']])).toEqual([idsAjenos['MP-AJENO']]);
  });
});

test('3 y control negativo: la persona sin acceso no lee y, sin la guarda de permiso, la prueba se pone en rojo', async () => {
  await conControl(async (tx) => {
    const libro = await preparar(tx, titular.id);
    await importar(tx, libro, [{ fecha: '2026-11-02', ventaId: 'MP-1', medio: 'QR' }]);
    const ids = await idsDe(tx, libro);
    expect(await llamar(tx, libro, Object.values(ids))).toEqual([ids['MP-1']]);

    await persona(tx, lector.id);
    await expect(tx.savepoint((sp) => sp`
      select public.consultar_propinas_fudo_que_frenan(${libro}::uuid, ${`{${ids['MP-1']}}`}::uuid[])`))
      .rejects.toMatchObject({ code: 'P0002' });
  });
  await enTransaccionDePrueba(async (tx) => {
    const [meta] = await tx<{ prosecdef: boolean; provolatile: string; proconfig: string[] }[]>`
      select p.prosecdef, p.provolatile, p.proconfig from pg_proc p where p.oid = ${FIRMA}::regprocedure`;
    expect(meta).toMatchObject({ prosecdef: true, provolatile: 's' });
    expect(meta.proconfig.join(' ')).toContain('search_path');
    const [permisos] = await tx<{ pub: boolean; anon: boolean; autenticado: boolean; servicio: boolean; motor: boolean; mcp: boolean }[]>`
      select has_function_privilege('public', ${FIRMA}, 'execute') as pub,
        has_function_privilege('anon', ${FIRMA}, 'execute') as anon,
        has_function_privilege('authenticated', ${FIRMA}, 'execute') as autenticado,
        has_function_privilege('service_role', ${FIRMA}, 'execute') as servicio,
        has_function_privilege('finperz_motor', ${FIRMA}, 'execute') as motor,
        has_function_privilege('finperz_mcp', ${FIRMA}, 'execute') as mcp`;
    expect(permisos).toEqual({ pub: false, anon: false, autenticado: true, servicio: false, motor: false, mcp: false });
  });
});

test('4: hasta 500 propuestas por llamada; 501 se rechazan', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const libro = await preparar(tx, titular.id);
    const ids = Array.from({ length: 501 }, () => randomUUID());
    expect((await llamar(tx, libro, ids.slice(0, 500)))).toEqual([]);
    await expect(tx.savepoint((sp) => sp`
      select public.consultar_propinas_fudo_que_frenan(${libro}::uuid, ${`{${ids.join(',')}}`}::uuid[])`))
      .rejects.toMatchObject({ code: 'FZ400', message: expect.stringContaining('hasta 500 propuestas') });
  });
});

test('5: el motor devuelve las mismas propuestas que frena la base', async () => {
  const libro = await conPostgres((bd) => bd.begin(async (tx) => {
    const creado = await preparar(tx, titular.id);
    await importar(tx, creado, [
      { fecha: '2026-11-02', ventaId: 'MOT-MP', medio: 'QR' },
      { fecha: '2026-11-02', ventaId: 'MOT-EF', medio: 'Efectivo' },
    ]);
    return creado;
  }));
  const ids = await conPostgres(async (bd) => Object.fromEntries((await bd<{ id: string; fudo_venta_id: string }[]>`
    select id, fudo_venta_id from public.propuestas where libro_id = ${libro}`).map((p) => [p.fudo_venta_id, p.id] as const)));
  expect(await consultarPropinasFudoQueFrenan(actor(titular.id), libro, Object.values(ids))).toEqual([ids['MOT-MP']]);
});

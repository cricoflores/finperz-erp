// #492 · Qué cuentas se ofrecen al registrar cobros, pagos y compras sin pagar. Datos inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { GET as listarCuentasApi, POST as cargarPlanApi } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { conPostgres } from '../../packages/db/test/postgres';
import { consultarTipoMovimientoTercero, ejecutarComando, listarOpcionesMovimientoTercero, UsuarioAutenticado } from '../../packages/motor/src';
import { conEstado, contexto, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

let dueno: Sesion; let actor: UsuarioAutenticado; let ajeno: UsuarioAutenticado;
beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`t492-dueno-${randomUUID()}@example.com`, true);
  actor = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  ajeno = await UsuarioAutenticado.desdeToken((await entrar(`t492-ajeno-${randomUUID()}@example.com`, true)).token, 'app');
}, 90_000);
afterAll(liberarMotor);

const op = <T = { id: string }>(comando: Parameters<typeof ejecutarComando>[1], datos: object) =>
  ejecutarComando(actor, comando, randomUUID(), datos) as Promise<T>;

async function negocioInventado() {
  const { id: sujeto } = await op('crear_sujeto', {
    nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await conEstado(cargarPlanApi(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const plan = await conEstado(listarCuentasApi(solicitud(dueno.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as { id: string; codigo: string; nombre: string }[];
  return { sujeto, libro, plan, c: Object.fromEntries(plan.map((x) => [x.codigo, x.id])) };
}

test('492 · las opciones son las que acepta la base: ni a acreditar, ni dólares, ni desactivadas, ni stock, ni de otro negocio', async () => {
  const { libro, plan, c } = await negocioInventado();
  const locales = plan.find((x) => x.nombre === 'Cajas de locales')!;

  const cuenta = (tipo_cuenta: string, nombre: string, extra: object = {}) =>
    op('crear_cuenta', { libro_id: libro, tipo_cuenta, nombre, moneda: 'ARS', ...extra });
  const banco = await cuenta('bancos', 'Banco Inventado');
  const dolares = await cuenta('bancos', 'Banco En Dólares Inventado', { moneda: 'USD' });
  const cerrado = await cuenta('bancos', 'Banco Cerrado Inventado');
  await op('desactivar_cuenta', { libro_id: libro, cuenta_id: cerrado.id });
  const mp = await cuenta('billetera_mp', 'MP Inventado', { cobra_qr_point: true }) as unknown as Record<'cuenta_disponible' | 'cuenta_acreditar', { id: string }>;
  const cajaLocal = await op('crear_cuenta', { cuenta_id: locales.id, nombre: 'Caja Centro Inventada', moneda: 'ARS' });
  const gastoViejo = await op('crear_cuenta', { cuenta_id: c['5.3'], nombre: 'Gasto Viejo Inventado', moneda: 'ARS' });
  await op('desactivar_cuenta', { libro_id: libro, cuenta_id: gastoViejo.id });
  const gastoDolares = await op('crear_cuenta', { cuenta_id: c['5.3'], nombre: 'Gasto En Dólares Inventado', moneda: 'USD' });
  await op('crear_cuenta_compra', { libro_id: libro, nombre: 'Café En Grano Inventado', tipo_gasto: 'mercaderia', lleva_stock: true, stock_inicial: '0' });

  const { medios_disponibles: medios, cuentas_egreso: egresos } = await listarOpcionesMovimientoTercero(actor, libro);
  const ids = medios.map((m) => m.id);
  for (const id of [c['1.1.01.07'], banco.id, mp.cuenta_disponible.id]) expect(ids).toContain(id);
  for (const id of [c['1.1.01.01'], locales.id, cajaLocal.id, mp.cuenta_acreditar.id, dolares.id, cerrado.id]) expect(ids).not.toContain(id);
  expect(medios.find((m) => m.id === mp.cuenta_disponible.id)!.es_mercado_pago).toBe(true);
  expect(medios.find((m) => m.id === banco.id)!.es_mercado_pago).toBe(false);
  expect(medios.filter((m) => m.es_caja_admin).map((m) => m.id)).toEqual([c['1.1.01.07']]);

  // La misma regla escrita dos veces se compara cuenta por cuenta con la que decide al guardar.
  const segunBase = await conPostgres((bd) => bd<{ id: string; medio: boolean; stock: boolean; egreso: boolean }[]>`
    select id::text, finperz_privado.es_medio_pago_disponible(id, libro_id) as medio, finperz_privado.es_cuenta_stock(id) as stock,
      activa and imputable and moneda = 'ARS' and tipo = 'egreso' as egreso
    from public.cuentas where libro_id = ${libro}`);
  expect([...ids].sort()).toEqual(segunBase.filter((x) => x.medio).map((x) => x.id).sort());
  expect(egresos.map((e) => e.id).sort()).toEqual(segunBase.filter((x) => x.egreso && !x.stock).map((x) => x.id).sort());
  for (const id of [gastoViejo.id, gastoDolares.id]) expect(egresos.map((e) => e.id)).not.toContain(id);

  const [par] = await conPostgres((bd) => bd<{ compras: string; stock: string }[]>`
    select p.cuenta_compras_id::text as compras, p.cuenta_stock_id::text as stock from public.pares_stock p
    join public.cuentas x on x.id = p.cuenta_compras_id where x.libro_id = ${libro} and x.nombre = 'Compras - Café En Grano Inventado'`);
  expect(egresos.find((e) => e.id === par.compras)!.cuenta_stock_id).toBe(par.stock);
  expect(egresos.map((e) => e.id)).not.toContain(par.stock);
  expect(egresos.some((e) => e.cuenta_stock_id === null)).toBe(true);

  await expect(listarOpcionesMovimientoTercero(ajeno, libro)).rejects.toMatchObject({ codigo: 'no_encontrado' });
});

test('492 · un asiento se reconoce como cobro, pago o compra solo si se cargó con esa operación en esa ficha', async () => {
  const { sujeto, libro, c } = await negocioInventado();
  const alta = (rol: string, nombre: string) => op<{ id: string; cuenta_id: string }>('crear_tercero', { libro_id: libro, rol, nombre });
  const cliente = await alta('cliente', 'Coworking Inventado');
  const proveedor = await alta('proveedor', 'Tostadero Inventado');
  const otro = await alta('proveedor', 'Imprenta Inventada');
  const aMano = (debe: string, haber: string) => op('registrar_asiento', {
    libro_id: libro, fecha: '2026-11-12', tipo: 'manual', motivo: 'Asiento a mano inventado',
    renglones: [{ cuenta_id: debe, debe: '10000' }, { cuenta_id: haber, haber: '10000' }],
  });
  const tipoDe = (tercero: string, asiento: string, quien = actor, enLibro = libro) => consultarTipoMovimientoTercero(quien, enLibro, tercero, asiento);

  const venta = await aMano(cliente.cuenta_id, c['4.1.01']);
  expect(await tipoDe(cliente.id, venta.id), 'una venta a cuenta no es un cobro').toBeNull();
  for (const [debe, haber] of [[c['5.1.01'], proveedor.cuenta_id], [proveedor.cuenta_id, c['1.1.01.01']]]) {
    expect(await tipoDe(proveedor.id, (await aMano(debe, haber)).id)).toBeNull();
  }

  const mover = (tercero: string, tipo: string) => op('registrar_movimiento_tercero', {
    libro_id: libro, tercero_id: tercero, tipo_movimiento: tipo, fecha: '2026-11-20', importe_centavos: '1000', confirmar_exceso: true,
    cuenta_id: tipo === 'compra_sin_pagar' ? c['5.1.01'] : c['1.1.01.07'],
  });
  const cobro = await mover(cliente.id, 'cobro');
  expect(await tipoDe(cliente.id, cobro.id)).toBe('cobro');
  for (const tipo of ['pago', 'compra_sin_pagar']) {
    const { id } = await mover(proveedor.id, tipo);
    expect(await tipoDe(proveedor.id, id)).toBe(tipo);
    expect(await tipoDe(otro.id, id), 'es de otra ficha').toBeNull();
  }

  expect(await tipoDe(cliente.id, cobro.id, actor, (await negocioInventado()).libro), 'es de otro negocio').toBeNull();
  expect(await tipoDe(cliente.id, cobro.id, ajeno)).toBeNull();
  await expect(tipoDe(cliente.id, 'cualquier-cosa')).rejects.toMatchObject({ codigo: 'entrada' });

  // La auditoría la lee solo la persona dueña: para un profesional, aunque pueda asentar, queda sin confirmar.
  const sesion = await entrar(`t492-profesional-${randomUUID()}@example.com`, true);
  const profesional = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  await ejecutarComando(profesional, 'responder_vos', randomUUID(), { nombre: 'Beto Ejemplo', profesionales: [] });
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
    values (${sujeto}, ${sesion.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas'])`);
  const suyo = await ejecutarComando(profesional, 'registrar_movimiento_tercero', randomUUID(), {
    libro_id: libro, tercero_id: cliente.id, tipo_movimiento: 'cobro', fecha: '2026-11-21', importe_centavos: '1000', confirmar_exceso: true, cuenta_id: c['1.1.01.07'],
  }) as unknown as { id: string };
  expect(await tipoDe(cliente.id, suyo.id)).toBe('cobro');
  expect(await tipoDe(cliente.id, suyo.id, profesional)).toBeNull();
});

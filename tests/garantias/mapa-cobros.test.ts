import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import reporteMp from '../../fixtures/mercado-pago-r0.json';
import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as revertir } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { POST as cerrar } from '../../apps/web/app/api/v1/cierres/[id]/route';
import { POST as convertir } from '../../apps/web/app/api/v1/cuentas/[id]/agrupadora/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as registrar } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as saldo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/saldo/route';
import { GET as cuentas, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarMp } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/route';
import { GET as verMapa, PUT as guardarMapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { GET as pendientes } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/pendientes/route';
import { POST as preparar } from '../../apps/web/app/api/v1/libros/[id]/periodos/route';
import { POST as confirmar } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { GET as bandeja } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { PATCH as corregir } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { PUT as guardarEstructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { POST as app } from '../../apps/web/app/app/operaciones/[operacion]/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

const ejemplo = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: ['Banco Norte Ejemplo', 'Banco Sur Ejemplo'], billeteras: ['Mercado Pago'], tarjetas: [],
  cobros: ['efectivo', 'mercado_pago_qr', 'mercado_pago_point', 'payway'], ecommerce: ['tiendanube'],
  delivery: ['pedidosya', 'mercado_pago_delivery', 'glovo'],
};
const procesadores = ['Payway', 'Getnet', 'Nave'];
const fechaConversion = '2026-02-01';

const abrirSesion = () => entrar(`mapa-${randomUUID()}@example.com`, true);

async function altaParaMapa(estructura = ejemplo, usoMixto = false) {
  const persona = await abrirSesion();
  await conEstado(vos(solicitud(persona.token, '/cuestionario/vos', 'POST', { nombre: 'Titular Ejemplo' })), 200);
  await conEstado(finanzas(solicitud(persona.token, '/cuestionario/finanzas', 'POST', {
    lleva_finanzas_personales: false,
    uso_mixto: usoMixto ? [{ tipo: 'tarjeta', nombre: 'Tarjeta de prueba' }] : [],
  })), 200);
  const { sujeto_id, libro_id } = await conEstado(negocio(solicitud(persona.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  })), 200);
  await conEstado(guardarEstructura(solicitud(persona.token, `/sujetos/${sujeto_id}/estructura`, 'PUT', {
    estructura,
  }), contexto(sujeto_id)), 200);
  return { persona, sujeto: sujeto_id as string, libro: libro_id as string };
}

function guardar(persona: Sesion, libro: string, datos: object = {}, clave = randomUUID()) {
  return guardarMapa(solicitud(persona.token, `/libros/${libro}/mapa`, 'PUT', datos, clave), contexto(libro));
}

function consultar(persona: Sesion, libro: string) {
  return verMapa(solicitud(persona.token, `/libros/${libro}/mapa`), contexto(libro));
}

function delApp(persona: Sesion, operacion: string, datos: object, clave = randomUUID()) {
  return app(solicitud(persona.token, `/app/operaciones/${operacion}`, 'POST', datos, clave), {
    params: Promise.resolve({ operacion }),
  });
}

async function delMcp(token: string, sujeto_id: string, name: string, datos: object, escritura = false) {
  const respuesta = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name, arguments: { sujeto_id, datos, ...(escritura && { clave_idempotencia: randomUUID() }) },
    } }),
  }));
  const cuerpo = await respuesta.json();
  expect(respuesta.status).toBe(200);
  expect(cuerpo.result?.structuredContent, JSON.stringify(cuerpo)).toBeDefined();
  return cuerpo.result.structuredContent;
}

async function plan(persona: Sesion, libro: string) {
  const listado = await conEstado(cuentas(solicitud(persona.token, `/libros/${libro}/cuentas`), contexto(libro)), 200);
  return listado as { id: string; codigo: string; moneda: string | null; imputable: boolean; naturaleza: string; nombre: string }[];
}

async function cuentaDe(persona: Sesion, libro: string, codigo: string) {
  return (await plan(persona, libro)).find((c) => c.codigo === codigo)!.id;
}

function crearAsiento(persona: Sesion, libro: string, fecha: string, renglones: object[]) {
  return registrar(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha, tipo: 'manual', motivo: 'Movimiento inventado', renglones,
  }), contexto(libro));
}

function cambioDeCuenta(persona: Sesion, cuenta: string, datos: object, clave = randomUUID()) {
  return convertir(solicitud(persona.token, `/cuentas/${cuenta}/agrupadora`, 'POST', datos, clave), contexto(cuenta));
}

async function libroAnterior(saldo = '0') {
  const persona = await abrirSesion();
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(persona.token, '/sujetos', 'POST', {
    nombre: 'Negocio Anterior Ejemplo', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201);
  const vista = await conEstado(verSujeto(solicitud(persona.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
  const libro = vista.libros[0].id as string;
  await conEstado(cargarPlan(solicitud(persona.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const cuenta = await cuentaDe(persona, libro, '1.1.01.06');
  if (saldo !== '0') {
    const ventas = await cuentaDe(persona, libro, '4.1.01');
    await conEstado(crearAsiento(persona, libro, '2026-01-08', [
      { cuenta_id: cuenta, debe: saldo }, { cuenta_id: ventas, haber: saldo },
    ]), 201);
  }
  return { persona, sujeto, libro, cuenta };
}

function subcuentas(...importes: string[]) {
  return importes.map((importe, i) => ({ codigo: `1.1.01.06.0${i + 1}`, nombre: `${procesadores[i]} a acreditar`, importe }));
}

async function enSql(tx: TransaccionPrueba, comando: string, datos: object) {
  return tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
}

beforeAll(prepararMotor);
afterAll(liberarMotor);

test('C1, C4 y C5 · las 15 flechas del ejemplo son los 15 controles pendientes del tablero por las tres puertas', async () => {
  const { persona, libro, sujeto } = await altaParaMapa(ejemplo, true);
  const clave = randomUUID();
  const destinos = { payway: 'Banco Sur Ejemplo' };
  const guardado = await conEstado(delApp(persona, 'guardar_mapa_cobro', { libro_id: libro, destinos }, clave), 200);
  expect(await conEstado(guardar(persona, libro, { destinos }, clave), 200)).toEqual(guardado);
  await conEstado(guardar(persona, libro, { destinos: { payway: 'Banco Norte Ejemplo' } }, clave), 409);
  await conEstado(guardar(persona, libro, { destinos: { payway: 'Banco ajeno' } }), 400);
  const mapa = await conEstado(consultar(persona, libro), 200);
  expect(mapa.caminos.map(({ canal }: { canal: string }) => canal))
    .toEqual(['efectivo', 'mercado_pago', 'payway', 'pedidosya', 'mercado_pago_delivery', 'uso_mixto_1']);
  expect(mapa.caminos[2].nodos.at(-1).nombre).toBe('Banco Sur Ejemplo');
  expect(mapa.caminos[1].nodos[2]).toEqual(mapa.caminos[4].nodos.at(-1));
  expect(mapa.caminos[3].nodos[0].cuenta_codigo).toBe('4.1.02');
  expect(mapa.cantidad_controles).toBe(15);
  expect(mapa.controles).toHaveLength(15);
  expect(mapa.controles[0]).toMatchObject({ recorrido: 'R1', fuentes: ['fudo', 'conteo_caja'], estado: 'pendiente' });
  expect(mapa.controles.at(-1)).toMatchObject({ fuentes: ['bandeja_uso_mixto'], estado: 'pendiente' });
  for (const camino of mapa.caminos) {
    expect(camino.flechas.length).toBe(camino.nodos.length - 1);
    for (const flecha of camino.flechas) {
      expect(flecha.estado).toBe('pendiente');
      expect(flecha.fuentes.length).toBeGreaterThan(0);
    }
  }
  const mes = '2090-01';
  const tablero = await conEstado(pendientes(solicitud(persona.token, `/libros/${libro}/periodos/${mes}/pendientes`), {
    params: Promise.resolve({ id: libro, mes }),
  }), 200);
  expect(tablero).toMatchObject({ cantidad_controles: 15, controles: mapa.controles });
  expect(await conEstado(delApp(persona, 'consultar_mapa_cobro', { libro_id: libro }), 200)).toEqual(mapa);
  const { token } = await conEstado(credencial(solicitud(persona.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Ejemplo', segundo_factor: persona.segundoFactor(),
  }), contexto(sujeto)), 201);
  expect(await delMcp(token, sujeto, 'consultar_mapa_cobro', { libro_id: libro })).toEqual(mapa);
  expect(await delMcp(token, sujeto, 'pendientes_cierre', { libro_id: libro, mes })).toEqual(tablero);
  const otra = await abrirSesion();
  await conEstado(consultar(otra, libro), 404);
  const rechazo = await conEstado(guardar(otra, libro), 403);
  expect(await conEstado(delApp(otra, 'guardar_mapa_cobro', { libro_id: libro }), 403)).toEqual(rechazo);
  expect(await delMcp(token, sujeto, 'guardar_mapa_cobro', { libro_id: libro }, true)).toEqual({ estado: 403, ...rechazo });
});

test('C2 · PedidosYa sola conserva .05 y el orden Uber Eats / Mercado Pago no cambia los códigos', async () => {
  const seleccionados = [
    { delivery: ['pedidosya'], codigos: ['1.1.01.06', '1.1.01.06.05'] },
    { delivery: ['uber_eats', 'mercado_pago_delivery'], codigos: ['1.1.01.06', '1.1.01.06.04', '1.1.01.06.07'] },
  ];
  for (const { delivery, codigos } of seleccionados) {
    const { persona, libro } = await altaParaMapa({ ...ejemplo, cobros: [], delivery });
    await conEstado(guardar(persona, libro), 200);
    const listado = await plan(persona, libro);
    expect(listado.filter(({ codigo }) => codigo.startsWith('1.1.01.06')).map(({ codigo }) => codigo)).toEqual(codigos);
    expect(listado).toContainEqual(expect.objectContaining({ codigo: '1.1.01.06', imputable: false, moneda: null, naturaleza: 'deudora' }));
    expect(listado).toContainEqual(expect.objectContaining({ codigo: '1.1.05.03', moneda: 'ARS', naturaleza: 'deudora' }));
    expect(listado).toContainEqual(expect.objectContaining({ codigo: '5.5.04', moneda: 'ARS', naturaleza: 'deudora' }));
    expect(listado.some(({ codigo }) => ['1.1.01.06.01', '1.1.01.06.02', '1.1.01.06.03'].includes(codigo))).toBe(false);
    if (delivery.length === 1) {
      const pedidos = listado.find(({ codigo }) => codigo === '1.1.01.06.05')!.id;
      const caja = listado.find(({ codigo }) => codigo === '1.1.01.01')!.id;
      await conEstado(crearAsiento(persona, libro, '2090-01-08', [
        { cuenta_id: caja, debe: '2,35' }, { cuenta_id: pedidos, haber: '2,35' },
      ]), 201);
      const saldoPedidos = await conEstado(saldo(solicitud(persona.token,
        `/libros/${libro}/cuentas/${pedidos}/saldo?fecha=2090-01-08`), {
        params: Promise.resolve({ id: libro, cuentaId: pedidos }),
      }), 200);
      expect(saldoPedidos).toMatchObject({ moneda: 'ARS', saldo_centavos: '-235' });
    }
  }
});

test('C3 · Mercado Pago acredita una sola billetera, cancela por origen y deja en bandeja los créditos sin origen único', async () => {
  const { persona, libro } = await altaParaMapa(ejemplo);
  await conEstado(guardar(persona, libro), 200);
  const qr = await cuentaDe(persona, libro, '1.1.01.06.50');
  const delivery = await cuentaDe(persona, libro, '1.1.01.06.04');
  const ventasSalon = await cuentaDe(persona, libro, '4.1.01');
  const ventasDelivery = await cuentaDe(persona, libro, '4.1.02');
  const billetera = await cuentaDe(persona, libro, '1.1.01.03');
  await conEstado(crearAsiento(persona, libro, reporteMp.filas[0].fecha, [
    { cuenta_id: qr, debe: '62,50' }, { cuenta_id: ventasSalon, haber: '62,50' },
    { cuenta_id: delivery, debe: '37,75' }, { cuenta_id: ventasDelivery, haber: '37,75' },
  ]), 201);
  const importar = (datos = reporteMp, clave = randomUUID()) => importarMp(
    solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago`, 'POST', datos, clave), contexto(libro));
  const clave = randomUUID();
  const primero = await conEstado(importar(reporteMp, clave), 201);
  expect(primero).toMatchObject({ propuestas: 4, clasificadas: 2, repetida: false });
  expect(await conEstado(importar(reporteMp, clave), 201)).toEqual(primero);
  expect(await conEstado(importar(), 201)).toEqual({ ...primero, repetida: true });
  expect(await conEstado(importar({ ...reporteMp, filas: [{ ...reporteMp.filas[0], importe: '6249' }] }), 409))
    .toMatchObject({ error: expect.stringContaining('ya está en este libro') });

  const propuestas = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas`), contexto(libro)), 200);
  expect(propuestas).toHaveLength(4);
  expect(propuestas.map(({ canal_mp, contrapartida_codigo, asiento_id }: Record<string, unknown>) =>
    [canal_mp, contrapartida_codigo, asiento_id])).toEqual([
    ['qr_point', '1.1.01.06.50', null], ['delivery', '1.1.01.06.04', null], [null, null, null], [null, null, null],
  ]);
  const confirmarIds = (propuestas: string[]) => confirmar(solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', {
    propuestas,
  }), contexto(libro));
  await conEstado(confirmarIds([propuestas[2].id]), 400);
  await conEstado(corregir(solicitud(persona.token, `/propuestas/${propuestas[0].id}`, 'PATCH', {
    contrapartida_id: delivery,
  }), contexto(propuestas[0].id)), 409);
  await conEstado(confirmarIds([propuestas[0].id, propuestas[1].id]), 201);
  await conPostgres(async (bd) => {
    expect(await bd`select cuenta_id, sum(debe-haber)::text as saldo from public.renglones
      where cuenta_id in (${qr}, ${delivery}, ${billetera}) group by cuenta_id`)
      .toEqual(expect.arrayContaining([
        { cuenta_id: qr, saldo: '0' }, { cuenta_id: delivery, saldo: '0' }, { cuenta_id: billetera, saldo: '10025' },
      ]));
  });
});

test('conversión · un período cerrado queda intacto y el padre conserva su mayor, ahora en cero', async () => {
  const { persona, libro, cuenta } = await libroAnterior('152,50');
  const original = await conPostgres((bd) => bd`select * from public.renglones where cuenta_id = ${cuenta}`);
  const { id: periodo } = await conEstado(preparar(solicitud(persona.token, `/libros/${libro}/periodos`, 'POST', {
    mes: '2026-01', resultado_control: 'ok',
  }), contexto(libro)), 201);
  await conEstado(cerrar(solicitud(persona.token, `/cierres/${periodo}`, 'POST', {
    segundo_factor: persona.segundoFactor(),
  }), contexto(periodo)), 200);
  const periodoCerrado = await conPostgres((bd) => bd`select * from public.periodos where id = ${periodo}`);
  const pedido = { fecha: fechaConversion, motivo: 'Distribución inventada', subcuentas: subcuentas('10000', '5250', '0') };
  await conEstado(cambioDeCuenta(persona, cuenta, { ...pedido, fecha: '2026-01-15' }), 409);
  await conEstado(cambioDeCuenta(persona, cuenta, { ...pedido, subcuentas: subcuentas('10000', '5200') }), 400);
  const clave = randomUUID();
  const convertido = await conEstado(cambioDeCuenta(persona, cuenta, pedido, clave), 200);
  expect(await conEstado(delApp(persona, 'convertir_en_agrupadora', { cuenta_id: cuenta, ...pedido }, clave), 200)).toEqual(convertido);
  const rutaReversa = `/asientos/${convertido.asiento_id}/reversa`;
  expect(await conEstado(revertir(solicitud(persona.token, rutaReversa, 'POST', {
    fecha: fechaConversion, motivo: 'Prueba de reversa',
  }), contexto(convertido.asiento_id)), 409)).toMatchObject({ error: expect.stringContaining('entre subcuentas') });
  await conEstado(crearAsiento(persona, libro, fechaConversion, [
    { cuenta_id: cuenta, debe: '1' }, { cuenta_id: await cuentaDe(persona, libro, '4.1.01'), haber: '1' },
  ]), 400);
  const saldoAgrupadora = (fecha: string) => saldo(solicitud(persona.token, `/libros/${libro}/cuentas/${cuenta}/saldo?fecha=${fecha}`), {
    params: Promise.resolve({ id: libro, cuentaId: cuenta }),
  });
  expect(await conEstado(saldoAgrupadora('2026-01-31'), 200))
    .toMatchObject({ moneda: 'ARS', saldo_propio_centavos: '15250', saldo_centavos: '15250' });
  expect(await conEstado(saldoAgrupadora(fechaConversion), 200))
    .toMatchObject({ moneda: 'ARS', saldo_propio_centavos: '0', saldo_centavos: '15250' });

  await conPostgres(async (bd) => {
    expect(await bd`select * from public.renglones where cuenta_id = ${cuenta} and asiento_id <> ${convertido.asiento_id}`).toEqual(original);
    expect(await bd`select * from public.periodos where id = ${periodo}`).toEqual(periodoCerrado);
    expect(await bd`select tipo, fecha::text from public.asientos where id = ${convertido.asiento_id}`)
      .toEqual([{ tipo: 'reclasificacion', fecha: fechaConversion }]);
    expect(await bd`select c.codigo, c.imputable, coalesce(sum(r.debe-r.haber),0)::text as saldo
      from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
      where c.id = ${cuenta} or c.padre_id = ${cuenta} group by c.id order by codigo`).toEqual([
      { codigo: '1.1.01.06', imputable: false, saldo: '0' },
      { codigo: '1.1.01.06.01', imputable: true, saldo: '10000' },
      { codigo: '1.1.01.06.02', imputable: true, saldo: '5250' },
      { codigo: '1.1.01.06.03', imputable: true, saldo: '0' },
    ]);
    expect(await bd`select cuenta_id, haber::text from public.renglones where asiento_id = ${convertido.asiento_id} and orden = 1`)
      .toEqual([{ cuenta_id: cuenta, haber: '15250' }]);
  });
});

test('G3 · un error en la tercera subcuenta deshace las dos primeras y el asiento. Un saldo cero no crea asiento', async () => {
  const conSaldo = await libroAnterior('30');
  const sinSaldo = await libroAnterior();
  const pedido = { fecha: fechaConversion, motivo: 'Distribución inventada', subcuentas: subcuentas('1000', '1000', '1000') };
  const error = { ...pedido, subcuentas: [...pedido.subcuentas.slice(0, 2), { ...pedido.subcuentas[2], codigo: '1.1.01.06.09' }] };
  expect(await conEstado(cambioDeCuenta(conSaldo.persona, conSaldo.cuenta, error), 400))
    .toMatchObject({ error: expect.stringContaining('Subcuenta 3') });
  await conPostgres(async (bd) => {
    expect(await bd`select id from public.cuentas where padre_id = ${conSaldo.cuenta}`).toHaveLength(0);
    expect(await bd`select id from public.asientos where libro_id = ${conSaldo.libro} and tipo = 'reclasificacion'`).toHaveLength(0);
    expect(await bd`select imputable from public.cuentas where id = ${conSaldo.cuenta}`).toEqual([{ imputable: true }]);
  });
  expect(await conEstado(cambioDeCuenta(sinSaldo.persona, sinSaldo.cuenta, { ...pedido, subcuentas: subcuentas('0') }), 200))
    .toMatchObject({ asiento_id: null });
  await conPostgres(async (bd) => {
    expect(await bd`select id from public.asientos where libro_id = ${sinSaldo.libro}`).toHaveLength(0);
  });
});

test('control negativo · una cuenta USD no puede ganar subcuentas y la conversión devuelve conflicto', async () => {
  const { persona, cuenta, libro } = await libroAnterior();
  await conPostgres((bd) => bd`update public.cuentas set moneda = 'USD' where id = ${cuenta}`);
  expect(await conEstado(cambioDeCuenta(persona, cuenta, {
    fecha: fechaConversion, motivo: 'Prueba de moneda', subcuentas: subcuentas('0'),
  }), 409)).toMatchObject({ error: expect.stringMatching(/solo.*ARS/) });
  const comprobar = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      values (${libro}, ${cuenta}, '1.1.01.06.01', 'Payway a acreditar', 'activo', 'deudora', 'ARS')`))
      .rejects.toMatchObject({ code: 'FZ409', message: expect.stringMatching(/solo.*ARS/) });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_moneda_al_agrupar`;
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});

test('control negativo · cambiar Tu estructura retira el mapa anterior de las dos lecturas', async () => {
  const { persona, libro, sujeto } = await altaParaMapa();
  await conEstado(guardar(persona, libro), 200);
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'guardar_estructura', { sujeto_id: sujeto, estructura: { ...ejemplo, cobros: ['transferencia'] } });
    expect(await tx`select libro_id from public.mapas_cobro where libro_id = ${libro}`, 'mapa anterior retirado').toHaveLength(0);
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.estructuras_negocio disable trigger estructuras_invalidar_mapa`;
    await expect(comprobar(tx)).rejects.toThrow('mapa anterior retirado');
  });
});

test('controles negativos · una operación de MP es única por libro y su canal limita la cuenta a cancelar', async () => {
  const { persona, libro } = await altaParaMapa();
  await conEstado(guardar(persona, libro), 200);
  const { id } = await conEstado(importarMp(solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago`,
    'POST', reporteMp), contexto(libro)), 201);
  const delivery = await cuentaDe(persona, libro, '1.1.01.06.04');
  const controlCanal = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`update public.propuestas set contrapartida_id = ${delivery}
      where importacion_id = ${id} and canal_mp = 'qr_point'`)).rejects.toMatchObject({ code: 'FZ409' });
  };
  await enTransaccionDePrueba(controlCanal);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.propuestas disable trigger propuestas_contrapartida_mp`;
    await expect(controlCanal(tx)).rejects.toThrow('promise resolved');
  });

  const controlDuplicado = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_creditos_mp', {
      libro_id: libro, nombre_archivo: 'otro-reporte-de-prueba.json', huella: 'f'.repeat(64), filas: [reporteMp.filas[0]],
    }))).rejects.toMatchObject({ code: '23505', constraint_name: 'propuestas_operacion_mp_unica' });
  };
  await enTransaccionDePrueba(controlDuplicado);
  await enTransaccionDePrueba(async (tx) => {
    await tx`drop index public.propuestas_operacion_mp_unica`;
    await expect(controlDuplicado(tx)).rejects.toThrow('promise resolved');
  });
});

test('control negativo · sin el bloqueo compartido, una reclasificación puede usar un mes cerrado', async () => {
  const { persona, libro, cuenta } = await libroAnterior('10');
  const { id: periodo } = await conEstado(preparar(solicitud(persona.token, `/libros/${libro}/periodos`, 'POST', {
    mes: '2026-01', resultado_control: 'ok',
  }), contexto(libro)), 201);
  await conEstado(cerrar(solicitud(persona.token, `/cierres/${periodo}`, 'POST', {
    segundo_factor: persona.segundoFactor(),
  }), contexto(periodo)), 200);
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'convertir_en_agrupadora', {
      cuenta_id: cuenta, fecha: '2026-01-15', motivo: 'Distribución de prueba', subcuentas: subcuentas('1000'),
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`create or replace function finperz_privado.exigir_periodo_abierto(p_libro uuid, p_fecha date)
      returns void language plpgsql set search_path = '' as $$ begin return; end; $$`;
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});

test('control negativo · se rechaza una cabecera de reversa que apunta a una reclasificación', async () => {
  const { persona, libro, cuenta } = await libroAnterior('10');
  const { asiento_id } = await conEstado(cambioDeCuenta(persona, cuenta, {
    fecha: fechaConversion, motivo: 'Distribución inventada', subcuentas: subcuentas('1000'),
  }), 200);
  const comprobar = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`insert into public.asientos
      (libro_id, fecha, tipo, motivo, revierte_a, registrado_por, actor_tipo, canal)
      values (${libro}, ${fechaConversion}, 'reversa', 'Reversa inventada', ${asiento_id}, ${persona.id}, 'persona', 'api')`))
      .rejects.toMatchObject({ code: 'FZ409', message: expect.stringContaining('entre subcuentas') });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.asientos disable trigger asientos_reclasificacion_sin_reversa`;
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

test('control negativo · cambiar el código de PedidosYa en el plan base rompe el alta de una sola app', async () => {
  const { persona, libro } = await altaParaMapa({ ...ejemplo, cobros: [], delivery: ['pedidosya'] });
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'guardar_mapa_cobro', { libro_id: libro });
    expect(await tx`select codigo from public.cuentas where libro_id = ${libro} and codigo like '1.1.01.06.%'`, 'código de PedidosYa')
      .toEqual([{ codigo: '1.1.01.06.05' }]);
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    // El catálogo de cobros sale del plan base (#95): el control cambia ahí el código de PedidosYa.
    await tx`update finperz_privado.plan_base set codigo = '1.1.01.06.09' where canal = 'pedidosya'`;
    await expect(comprobar(tx)).rejects.toThrow('código de PedidosYa');
  });
});

test('control negativo · la IA no puede guardar el mapa aunque represente a la persona dueña', async () => {
  const { persona, libro, sujeto } = await altaParaMapa();
  const { id } = await conEstado(credencial(solicitud(persona.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Ejemplo', segundo_factor: persona.segundoFactor(),
  }), contexto(sujeto)), 201);
  const comprobar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: id });
    await expect(tx.savepoint((sp) => enSql(sp, 'guardar_mapa_cobro', { libro_id: libro }))).rejects.toMatchObject({ code: '42501' });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
      "and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then",
      "and p_operacion not in ('preparar_cierre', 'confirmar_propuestas', 'guardar_mapa_cobro') then");
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});

test('control negativo · borrar la última hoja no vuelve imputable a 1.1.01.06', async () => {
  const { persona, cuenta, libro } = await libroAnterior();
  // La única hoja es una cuenta propia: las hijas del catálogo son base y no se borran (#95).
  await conEstado(cambioDeCuenta(persona, cuenta, {
    fecha: fechaConversion, motivo: 'Conversión sin saldo',
    subcuentas: [{ nombre: 'Procesador propio inventado', importe: '0' }],
  }), 200);
  const comprobar = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`delete from public.cuentas where libro_id = ${libro} and codigo = '1.1.01.06.50'`))
      .rejects.toMatchObject({ code: 'FZ409', message: expect.stringContaining('conservar al menos una subcuenta') });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.actualizar_hijas_cuenta()',
      "and (padre.cantidad_hijas > 1 or padre.subcuentas is distinct from 'opcional')", '');
    await expect(comprobar(tx)).rejects.toThrow('promise resolved');
  });
});

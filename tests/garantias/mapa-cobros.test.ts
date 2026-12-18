import { createHash, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { previsualizarMapaCobro, SQL_CONSULTA_MAPA_COBRO, type EstructuraMapaCobro } from '../../packages/motor/src/index';

import reporteMp from '../../fixtures/mercado-pago-r0.json';
import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as revertir } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { POST as cerrar } from '../../apps/web/app/api/v1/cierres/[id]/route';
import { POST as convertir } from '../../apps/web/app/api/v1/cuentas/[id]/agrupadora/route';
import { PUT as renombrarCuenta } from '../../apps/web/app/api/v1/cuentas/[id]/nombre/route';
import { PUT as configurarBilletera } from '../../apps/web/app/api/v1/libros/[id]/billeteras-mp/route';
import { POST as crearPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { DELETE as borrarCuenta, PATCH as desactivarCuenta } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/route';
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

async function altaParaMapa(estructura: EstructuraMapaCobro = ejemplo, usoMixto = false) {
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

test('C0 · previsualizarMapaCobro espeja guardar_mapa_cobro sin escribir en GET', async () => {
  const casos: { estructura: EstructuraMapaCobro & Record<string, unknown>; mixta: string | null; destinos: Record<string, string> }[] = [
    {
      estructura: ejemplo,
      mixta: 'Tarjeta de prueba',
      destinos: { payway: 'Banco Sur Ejemplo' },
    },
    {
      estructura: {
        ...ejemplo,
        locales: { cantidad: 3, reparto: 'ventas', detalle: [{ nombre: 'Local A' }, { nombre: 'Local B' }, { nombre: 'Local C' }] },
        punto_venta: null,
        cobros: ['efectivo', 'transferencia', 'mercado_pago_point', 'getnet', 'nave'],
        delivery: ['rappi', 'uber_eats', 'mercado_pago_delivery', 'glovo'],
        ecommerce: ['tiendanube', 'mercado_libre'],
      },
      mixta: null,
      destinos: { getnet: 'Banco Norte Ejemplo' },
    },
  ];
  for (const caso of casos) {
    const { persona, libro } = await altaParaMapa(caso.estructura, Boolean(caso.mixta));
    const cuentas = await plan(persona, libro);
    const previa = previsualizarMapaCobro(
      caso.estructura,
      caso.mixta ? [{ nombre: caso.mixta }] : [],
      caso.destinos,
      cuentas,
    );
    expect(await conEstado(consultar(persona, libro), 200)).toMatchObject({ caminos: [], cantidad_controles: 0 });
    await conEstado(guardar(persona, libro, { destinos: caso.destinos }), 200);
    const guardada = await conEstado(consultar(persona, libro), 200);
    expect(previa.cantidad_controles).toBe(guardada.cantidad_controles);
    expect(previa.controles).toEqual(guardada.controles);
    const forma = (caminos: typeof previa.caminos) => caminos.map(({ canal, nombre, nodos, flechas }) => ({
      canal, nombre, nodos: nodos.map((nodo) => nodo.nombre), flechas,
    }));
    expect(forma(previa.caminos)).toEqual(forma(guardada.caminos));
  }
  expect(previsualizarMapaCobro({
    punto_venta: 'fudo', bancos: ['Banco Norte Ejemplo'], cobros: ['efectivo'], delivery: [],
  }, [], {}, []).cantidad_controles).toBe(2);
  expect(previsualizarMapaCobro({
    punto_venta: 'fudo', bancos: [], cobros: [], delivery: ['glovo'],
  }, [], {}, []).cantidad_controles).toBe(0);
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
  // En R1 la ruta HTTP /importaciones/mercado-pago está oculta (404, Criterio 6 #86);
  // la función interna finperz_privado.importar_creditos_mp queda reservada para R2 y se verifica aquí directamente.
  await conEstado(importarMp(), 404);
  const importarInterno = async (datos = reporteMp) => {
    const huella = createHash('sha256').update(JSON.stringify(datos.filas)).digest('hex');
    return conPostgres((bd) => bd.begin(async (tx) => {
      await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
      await tx`reset role`;
      const [{ r }] = await tx<{ r: Record<string, unknown> }[]>`
        select finperz_privado.importar_creditos_mp(${libro}::uuid, ${JSON.stringify({ ...datos, huella })}::text::jsonb) as r`;
      return r;
    }));
  };
  const primero = await importarInterno(reporteMp);
  expect(primero).toMatchObject({ propuestas: 4, clasificadas: 2, repetida: false });
  expect(await importarInterno(reporteMp)).toEqual({ ...primero, repetida: true });
  await expect(importarInterno({ ...reporteMp, filas: [{ ...reporteMp.filas[0], importe: '6249' }] }))
    .rejects.toMatchObject({ code: '23505', constraint_name: 'propuestas_operacion_mp_unica' });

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
  const { id } = await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`reset role`;
    const huella = createHash('sha256').update(JSON.stringify(reporteMp.filas)).digest('hex');
    const [{ r }] = await tx<{ r: { id: string } }[]>`
      select finperz_privado.importar_creditos_mp(${libro}::uuid, ${JSON.stringify({ ...reporteMp, huella })}::text::jsonb) as r`;
    return r;
  }));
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
    await tx`reset role`;
    const datosDup = {
      nombre_archivo: 'otro-reporte-de-prueba.json', huella: 'f'.repeat(64), filas: [reporteMp.filas[0]],
    };
    await expect(tx.savepoint((sp) => sp`
      select finperz_privado.importar_creditos_mp(${libro}::uuid, ${JSON.stringify(datosDup)}::text::jsonb)`))
      .rejects.toMatchObject({ code: '23505', constraint_name: 'propuestas_operacion_mp_unica' });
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
  const { persona, libro } = await libroAnterior();
  // La única hoja es una cuenta propia creada por tipo: las hijas del catálogo son base y no se borran (#95).
  await conEstado(delApp(persona, 'crear_cuenta', {
    libro_id: libro, tipo_cuenta: 'pasarela_cobro', nombre: 'Procesador propio inventado',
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

test('R1-A3b (#102) · cambiar código o nombre de una cuenta no altera el destino en mapas_cobro_nodos, permite nodos sin cuenta y tiene control negativo', async () => {
  const { persona, libro } = await altaParaMapa({ ...ejemplo, bancos: [] });
  await conEstado(guardar(persona, libro), 200);

  const qrId = await cuentaDe(persona, libro, '1.1.01.06.50');
  const mapaInicial = await conEstado(consultar(persona, libro), 200);
  const caminoMp = mapaInicial.caminos.find((c: { canal: string }) => c.canal === 'mercado_pago');
  expect(caminoMp.nodos[0]).toEqual({ nombre: 'Venta en Fudo', cuenta_id: null, cuenta_codigo: null, cuenta_nombre: null });
  expect(caminoMp.nodos[1]).toEqual({
    nombre: 'QR y Point a acreditar',
    cuenta_id: qrId,
    cuenta_codigo: '1.1.01.06.50',
    cuenta_nombre: 'Mercado Pago QR y Point a acreditar',
  });
  expect(caminoMp.nodos[3]).toEqual({ nombre: 'Banco por definir', cuenta_id: null, cuenta_codigo: null, cuenta_nombre: null });

  // 1. Cambiar el nombre de la cuenta no altera el cuenta_id del nodo y la lectura muestra el nombre actual por JOIN.
  await conEstado(renombrarCuenta(solicitud(persona.token, `/cuentas/${qrId}/nombre`, 'PUT', {
    nombre: 'MP QR Renombrada Ejemplo',
  }), contexto(qrId)), 200);

  const mapaTrasNombre = await conEstado(consultar(persona, libro), 200);
  const nodoTrasNombre = mapaTrasNombre.caminos.find((c: { canal: string }) => c.canal === 'mercado_pago').nodos[1];
  expect(nodoTrasNombre).toEqual({
    nombre: 'QR y Point a acreditar',
    cuenta_id: qrId,
    cuenta_codigo: '1.1.01.06.50',
    cuenta_nombre: 'MP QR Renombrada Ejemplo',
  });

  // 2. Cambiar el código de la cuenta no altera a qué cuenta apunta el nodo y la lectura real del motor muestra el código actual por JOIN.
  const comprobarNodoRecodificado = (caminos: { canal: string; nodos: unknown[] }[]) => {
    const nodo = caminos.find((c) => c.canal === 'mercado_pago')!.nodos[1];
    expect(nodo, 'el nodo debe seguir apuntando al mismo cuenta_id con código y nombre actuales').toEqual({
      nombre: 'QR y Point a acreditar',
      cuenta_id: qrId,
      cuenta_codigo: '1.1.01.06.88',
      cuenta_nombre: 'MP QR Renombrada Ejemplo',
    });
  };

  await conPostgres((bd) => bd`update public.cuentas set codigo = '1.1.01.06.88' where id = ${qrId}`);
  const mapaTrasCodigo = await conEstado(consultar(persona, libro), 200);
  comprobarNodoRecodificado(mapaTrasCodigo.caminos);

  // Control negativo de la consulta real de consultarMapaCobro: si se cambia su JOIN por cuenta_id al código anterior, falla la misma aserción.
  const joinPorId = 'left join public.cuentas c on c.id = n.cuenta_id';
  expect(SQL_CONSULTA_MAPA_COBRO.split(joinPorId)).toHaveLength(2);
  const consultaAlterada = `${SQL_CONSULTA_MAPA_COBRO.replace(
    joinPorId,
    "left join public.cuentas c on c.libro_id = n.libro_id and c.codigo = '1.1.01.06.50'",
  )}$1::uuid`;
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const [{ caminos: caminosReales }] = await tx.unsafe<{ caminos: { canal: string; nodos: unknown[] }[] }[]>(
      `${SQL_CONSULTA_MAPA_COBRO}$1::uuid`, [libro]);
    comprobarNodoRecodificado(caminosReales);

    const [{ caminos: caminosAlterados }] = await tx.unsafe<{ caminos: { canal: string; nodos: unknown[] }[] }[]>(
      consultaAlterada, [libro]);
    expect(() => comprobarNodoRecodificado(caminosAlterados)).toThrow(/mismo cuenta_id/);
  });

  // Control negativo de caminos_mapa_cobro (usado al guardar el mapa): si resolviera por el código viejo en vez de por cuenta_id, falla.
  const comprobarCaminosSql = async (tx: TransaccionPrueba) => {
    const [{ caminos }] = await tx<{ caminos: { canal: string; nodos: unknown[] }[] }[]>`
      select finperz_privado.caminos_mapa_cobro(${libro}::uuid) as caminos`;
    comprobarNodoRecodificado(caminos);
  };
  await enTransaccionDePrueba(comprobarCaminosSql);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.caminos_mapa_cobro(uuid)',
      joinPorId,
      "left join public.cuentas c on c.libro_id = n.libro_id and c.codigo = '1.1.01.06.50'");
    await expect(comprobarCaminosSql(tx)).rejects.toThrow(/mismo cuenta_id/);
  });
});

test('R1-A3b (#102) · borrar o archivar una cuenta usada en el mapa de cobro da 409, con controles negativos por capa', async () => {
  const { persona, libro } = await altaParaMapa(ejemplo);
  await conEstado(guardar(persona, libro), 200);
  const qrId = await cuentaDe(persona, libro, '1.1.01.06.50');

  const falloBorrar = await conEstado(borrarCuenta(
    solicitud(persona.token, `/libros/${libro}/cuentas/${qrId}`, 'DELETE'),
    { params: Promise.resolve({ id: libro, cuentaId: qrId }) },
  ), 409);
  expect(falloBorrar.error).toMatch(/mapa de cobro/i);

  const falloArchivar = await conEstado(desactivarCuenta(
    solicitud(persona.token, `/libros/${libro}/cuentas/${qrId}`, 'PATCH'),
    { params: Promise.resolve({ id: libro, cuentaId: qrId }) },
  ), 409);
  expect(falloArchivar.error).toMatch(/mapa de cobro/i);

  // Control negativo 1 (trigger de base aislado): UPDATE directo sobre public.cuentas falla con FZ409; al deshabilitar solo el trigger, pasa.
  const comprobarTriggerDirecto = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`update public.cuentas set activa = false where id = ${qrId}`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'mapas_cobro_nodos_cuenta_en_uso' });
  };
  await enTransaccionDePrueba(comprobarTriggerDirecto);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_proteger_mapa_cobro`;
    await expect(comprobarTriggerDirecto(tx)).rejects.toThrow('promise resolved');
  });

  // Control negativo 2 (chequeo de modificar_cuenta aislado): con el trigger deshabilitado, el comando igual bloquea; al quitar también el chequeo de modificar_cuenta, pasa.
  const comprobarArchivarComando = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'desactivar_cuenta', { libro_id: libro, cuenta_id: qrId })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'mapas_cobro_nodos_cuenta_en_uso' });
  };
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_proteger_mapa_cobro`;
    await comprobarArchivarComando(tx);
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.cuentas disable trigger cuentas_proteger_mapa_cobro`;
    await cambiarFuncion(tx, 'finperz_privado.modificar_cuenta(uuid,uuid,boolean)',
      'if exists (select 1 from public.mapas_cobro_nodos where libro_id = p_libro and cuenta_id = p_cuenta) then',
      'if false then');
    await expect(comprobarArchivarComando(tx)).rejects.toThrow('promise resolved');
  });
});

test('R1-A3b (#102) · migración de mapas existentes resuelve códigos a cuenta_id y un código inexistente queda en null, se cuenta y genera aviso en la bandeja', async () => {
  const { persona, libro, sujeto } = await altaParaMapa(ejemplo);
  const cajaId = await cuentaDe(persona, libro, '1.1.01.01');
  const bancoId = await cuentaDe(persona, libro, '1.1.01.03');

  const caminosViejos = [
    {
      canal: 'efectivo',
      nombre: 'Efectivo',
      nodos: [
        { nombre: 'Venta en Fudo', cuenta_codigo: null },
        { nombre: 'Caja', cuenta_codigo: '1.1.01.01' },
        { nombre: 'Banco Norte Ejemplo', cuenta_codigo: '1.1.01.03' },
        { nombre: 'Billetera Vieja Ejemplo', cuenta_codigo: '9.9.99' },
      ],
      flechas: [
        { id: 'efectivo:1', desde: 0, hasta: 1, titulo: 'Caja contada', recorrido: 'R1', fuentes: ['fudo'], estado: 'pendiente' },
      ],
    },
  ];

  await conPostgres(async (bd) => {
    await bd`insert into public.mapas_cobro (libro_id, caminos) values (${libro}, ${JSON.stringify(caminosViejos)}::text::jsonb)
      on conflict (libro_id) do update set caminos = excluded.caminos`;
    const [{ resultado }] = await bd<{ resultado: { migrados: number; sin_coincidencia: number } }[]>`
      select finperz_privado.migrar_mapas_cobro_a_cuenta_id() as resultado`;
    expect(resultado).toEqual({ migrados: 2, sin_coincidencia: 1 });

    const nodos = await bd<{ orden: number; nombre: string; cuenta_id: string | null; codigo_sin_resolver: string | null }[]>`
      select orden, nombre, cuenta_id, codigo_sin_resolver
      from public.mapas_cobro_nodos where libro_id = ${libro} order by orden`;
    expect(nodos).toEqual([
      { orden: 0, nombre: 'Venta en Fudo', cuenta_id: null, codigo_sin_resolver: null },
      { orden: 1, nombre: 'Caja', cuenta_id: cajaId, codigo_sin_resolver: null },
      { orden: 2, nombre: 'Banco Norte Ejemplo', cuenta_id: bancoId, codigo_sin_resolver: null },
      { orden: 3, nombre: 'Billetera Vieja Ejemplo', cuenta_id: null, codigo_sin_resolver: '9.9.99' },
    ]);

    const auditoria = await bd<{ detalle: { nodos_sin_coincidencia: number; codigos: string[] } }[]>`
      select detalle from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'migrar_mapas_cobro_cuenta_id'`;
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0].detalle).toMatchObject({ nodos_sin_coincidencia: 1, codigos: ['9.9.99'] });
  });

  // El aviso aparece en la lectura del mapa y en la bandeja de pendientes del cierre.
  const mapaMigrado = await conEstado(consultar(persona, libro), 200);
  expect(mapaMigrado.caminos[0].nodos[1]).toEqual({
    nombre: 'Caja', cuenta_id: cajaId, cuenta_codigo: '1.1.01.01', cuenta_nombre: 'Efectivo en poder (caja)',
  });
  expect(mapaMigrado.caminos[0].nodos[3]).toEqual({
    nombre: 'Billetera Vieja Ejemplo', cuenta_id: null, cuenta_codigo: null, cuenta_nombre: null,
  });
  expect(mapaMigrado.avisos).toHaveLength(1);
  expect(mapaMigrado.avisos[0]).toMatch(/Billetera Vieja Ejemplo.*9\.9\.99/);

  const tablero = await conEstado(pendientes(solicitud(persona.token, `/libros/${libro}/periodos/2090-01/pendientes`), {
    params: Promise.resolve({ id: libro, mes: '2090-01' }),
  }), 200);
  expect(tablero.faltantes).toContain('mapa_cobro_cuentas_sin_resolver');
  expect(tablero.avisos_mapa_cobro).toHaveLength(1);
  expect(tablero.avisos_mapa_cobro[0]).toMatch(/Billetera Vieja Ejemplo.*9\.9\.99/);

  // Al volver a guardar el mapa limpio, el aviso desaparece.
  await conEstado(guardar(persona, libro), 200);
  const mapaLimpio = await conEstado(consultar(persona, libro), 200);
  expect(mapaLimpio.avisos).toBeUndefined();

  // Control negativo de la migración: si se omite el emparejamiento por código válido, los nodos quedan con cuenta_id = null y falla la verificación.
  const comprobarMigracion = async (tx: TransaccionPrueba) => {
    await tx`insert into public.mapas_cobro (libro_id, caminos) values (${libro}, ${JSON.stringify(caminosViejos)}::text::jsonb)
      on conflict (libro_id) do update set caminos = excluded.caminos`;
    const [{ resultado }] = await tx<{ resultado: { migrados: number; sin_coincidencia: number } }[]>`
      select finperz_privado.migrar_mapas_cobro_a_cuenta_id() as resultado`;
    expect(resultado, 'migración debe resolver los 2 códigos válidos y contar 1 sin coincidencia')
      .toEqual({ migrados: 2, sin_coincidencia: 1 });
    const [nodoCaja] = await tx<{ cuenta_id: string | null }[]>`
      select cuenta_id from public.mapas_cobro_nodos where libro_id = ${libro} and canal = 'efectivo' and orden = 1`;
    expect(nodoCaja.cuenta_id, 'Caja debe migrar a su cuenta_id').toBe(cajaId);
  };
  await enTransaccionDePrueba(comprobarMigracion);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.migrar_mapas_cobro_a_cuenta_id()',
      'where libro_id = v_mapa.libro_id and codigo = v_codigo_viejo and activa;',
      'where false;');
    await expect(comprobarMigracion(tx)).rejects.toThrow(/resolver los 2 códigos válidos/);
  });
});

test('R1-A3b (#102) · migración no aborta si un mapa viejo apunta a una cuenta archivada: queda en null, se cuenta y avisa en la bandeja, con control negativo', async () => {
  const { persona, libro, sujeto } = await altaParaMapa(ejemplo);
  const cajaId = await cuentaDe(persona, libro, '1.1.01.01');
  const qrArchivada = await conEstado(crearPorTipo(
    solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', { tipo_cuenta: 'pasarela_cobro', nombre: 'QR MP archivado Ejemplo' }),
    contexto(libro),
  ), 201);
  await conEstado(desactivarCuenta(
    solicitud(persona.token, `/libros/${libro}/cuentas/${qrArchivada.id}`, 'PATCH'),
    { params: Promise.resolve({ id: libro, cuentaId: qrArchivada.id }) },
  ), 200);

  const caminosConArchivada = [
    {
      canal: 'mercado_pago',
      nombre: 'Mercado Pago · QR y Point',
      nodos: [
        { nombre: 'Venta en Fudo', cuenta_codigo: null },
        { nombre: 'Caja de ejemplo', cuenta_codigo: '1.1.01.01' },
        { nombre: 'QR archivado Ejemplo', cuenta_codigo: qrArchivada.codigo },
      ],
      flechas: [],
    },
  ];

  await conPostgres(async (bd) => {
    await bd`insert into public.mapas_cobro (libro_id, caminos) values (${libro}, ${JSON.stringify(caminosConArchivada)}::text::jsonb)
      on conflict (libro_id) do update set caminos = excluded.caminos`;
    const [{ resultado }] = await bd<{ resultado: { migrados: number; sin_coincidencia: number } }[]>`
      select finperz_privado.migrar_mapas_cobro_a_cuenta_id() as resultado`;
    expect(resultado).toEqual({ migrados: 1, sin_coincidencia: 1 });

    const nodos = await bd<{ orden: number; nombre: string; cuenta_id: string | null; codigo_sin_resolver: string | null }[]>`
      select orden, nombre, cuenta_id, codigo_sin_resolver
      from public.mapas_cobro_nodos where libro_id = ${libro} order by orden`;
    expect(nodos).toEqual([
      { orden: 0, nombre: 'Venta en Fudo', cuenta_id: null, codigo_sin_resolver: null },
      { orden: 1, nombre: 'Caja de ejemplo', cuenta_id: cajaId, codigo_sin_resolver: null },
      { orden: 2, nombre: 'QR archivado Ejemplo', cuenta_id: null, codigo_sin_resolver: qrArchivada.codigo },
    ]);

    const auditoria = await bd<{ detalle: { nodos_sin_coincidencia: number; codigos: string[] } }[]>`
      select detalle from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'migrar_mapas_cobro_cuenta_id'`;
    expect(auditoria).toHaveLength(1);
    expect(auditoria[0].detalle).toMatchObject({ nodos_sin_coincidencia: 1, codigos: [qrArchivada.codigo] });
  });

  const mapaMigrado = await conEstado(consultar(persona, libro), 200);
  expect(mapaMigrado.avisos).toHaveLength(1);
  expect(mapaMigrado.avisos[0]).toContain(qrArchivada.codigo);

  const tablero = await conEstado(pendientes(solicitud(persona.token, `/libros/${libro}/periodos/2090-01/pendientes`), {
    params: Promise.resolve({ id: libro, mes: '2090-01' }),
  }), 200);
  expect(tablero.faltantes).toContain('mapa_cobro_cuentas_sin_resolver');
  expect(tablero.avisos_mapa_cobro).toHaveLength(1);
  expect(tablero.avisos_mapa_cobro[0]).toContain(qrArchivada.codigo);

  // Control negativo: sin filtrar por `activa` en migrar_mapas_cobro_a_cuenta_id, la migración aborta con FZ409 al intentar insertar la cuenta archivada.
  const comprobarSinAborto = async (tx: TransaccionPrueba) => {
    await tx`insert into public.mapas_cobro (libro_id, caminos) values (${libro}, ${JSON.stringify(caminosConArchivada)}::text::jsonb)
      on conflict (libro_id) do update set caminos = excluded.caminos`;
    const [{ resultado }] = await tx<{ resultado: { migrados: number; sin_coincidencia: number } }[]>`
      select finperz_privado.migrar_mapas_cobro_a_cuenta_id() as resultado`;
    expect(resultado).toEqual({ migrados: 1, sin_coincidencia: 1 });
  };
  await enTransaccionDePrueba(comprobarSinAborto);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.migrar_mapas_cobro_a_cuenta_id()',
      'where libro_id = v_mapa.libro_id and codigo = v_codigo_viejo and activa;',
      'where libro_id = v_mapa.libro_id and codigo = v_codigo_viejo;');
    await expect(tx.savepoint((sp) => comprobarSinAborto(sp)))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'mapas_cobro_nodos_cuenta_inactiva' });
  });
});

test('R1-A3b (#102) · con dos subcuentas QR de MP, repuntar la billetera a la nueva libera la vieja para archivar, con control negativo', async () => {
  const { persona, libro } = await altaParaMapa(ejemplo);
  await conEstado(guardar(persona, libro), 200);

  const qrViejoId = await cuentaDe(persona, libro, '1.1.01.06.50');
  const qrNuevo = await conEstado(crearPorTipo(
    solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', { tipo_cuenta: 'pasarela_cobro', nombre: 'QR MP nuevo Ejemplo' }),
    contexto(libro),
  ), 201);
  const disponibleMp = await conEstado(crearPorTipo(
    solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', { tipo_cuenta: 'billetera_mp', nombre: 'MP Disponible Ejemplo' }),
    contexto(libro),
  ), 201);
  expect(qrNuevo.codigo).toBe('1.1.01.06.51');

  // Mientras el mapa apunta a .50, archivar .50 da 409.
  await conEstado(desactivarCuenta(
    solicitud(persona.token, `/libros/${libro}/cuentas/${qrViejoId}`, 'PATCH'),
    { params: Promise.resolve({ id: libro, cuentaId: qrViejoId }) },
  ), 409);

  // Configurar la billetera MP apuntando a .51 y volver a guardar el mapa.
  await conEstado(configurarBilletera(
    solicitud(persona.token, `/libros/${libro}/billeteras-mp`, 'PUT', {
      nombre: 'Billetera Principal Ejemplo',
      cuenta_acreditar_id: qrNuevo.id,
      cuenta_disponible_id: disponibleMp.id,
    }),
    contexto(libro),
  ), 200);

  // Control negativo: si guardar_mapa_cobro volviera a ignorar billeteras_mp y elegir la de menor código, .50 seguiría trabada con FZ409.
  const comprobarRepunteYArchivo = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'guardar_mapa_cobro', { libro_id: libro });
    const [nodoQr] = await tx<{ cuenta_id: string | null }[]>`
      select cuenta_id from public.mapas_cobro_nodos where libro_id = ${libro} and canal = 'mercado_pago' and orden = 1`;
    expect(nodoQr.cuenta_id, 'el nodo QR debe apuntar a cuenta_acreditar_id de la billetera (.51)').toBe(qrNuevo.id);
    await enSql(tx, 'desactivar_cuenta', { libro_id: libro, cuenta_id: qrViejoId });
  };
  await enTransaccionDePrueba(comprobarRepunteYArchivo);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.guardar_mapa_cobro(uuid,jsonb)',
      'where b.libro_id = p_libro and c.libro_id = p_libro and c.activa and c.imputable',
      'where false');
    await expect(comprobarRepunteYArchivo(tx)).rejects.toThrow(/cuenta_acreditar_id de la billetera/);
  });

  // Recorrido real por API: guardar el mapa repunta a .51 y archivar .50 devuelve 200 OK.
  await conEstado(guardar(persona, libro), 200);
  const mapaRepuntado = await conEstado(consultar(persona, libro), 200);
  const nodoQrRepuntado = mapaRepuntado.caminos.find((c: { canal: string }) => c.canal === 'mercado_pago').nodos[1];
  expect(nodoQrRepuntado).toEqual({
    nombre: 'QR y Point a acreditar',
    cuenta_id: qrNuevo.id,
    cuenta_codigo: '1.1.01.06.51',
    cuenta_nombre: 'QR MP nuevo Ejemplo',
  });

  await conEstado(desactivarCuenta(
    solicitud(persona.token, `/libros/${libro}/cuentas/${qrViejoId}`, 'PATCH'),
    { params: Promise.resolve({ id: libro, cuentaId: qrViejoId }) },
  ), 200);
});

test('R1-A3b (#102) · guardar el mapa y archivar la subcuenta QR en paralelo nunca deja un nodo apuntando a una cuenta archivada', async () => {
  const { persona, libro, sujeto } = await altaParaMapa(ejemplo);
  await conEstado(guardar(persona, libro), 200);
  const qrId = await cuentaDe(persona, libro, '1.1.01.06.50');

  // Invalidar el mapa guardado cambiando Tu estructura y luego volver a habilitar Mercado Pago sin guardar todavía el mapa.
  await conEstado(guardarEstructura(
    solicitud(persona.token, `/sujetos/${sujeto}/estructura`, 'PUT', { estructura: { ...ejemplo, cobros: ['transferencia'] } }),
    contexto(sujeto),
  ), 200);
  await conEstado(guardarEstructura(
    solicitud(persona.token, `/sujetos/${sujeto}/estructura`, 'PUT', { estructura: ejemplo }),
    contexto(sujeto),
  ), 200);

  let archivoListo!: () => void;
  const esperarArchivoListo = new Promise<void>((r) => { archivoListo = r; });
  let soltarArchivo!: () => void;
  const esperarSoltarArchivo = new Promise<void>((r) => { soltarArchivo = r; });
  let guardadoTerminoAntes = false;

  await conPostgres((bd1) => conPostgres(async (bd2) => {
    const txArchivo = bd1.begin(async (tx1) => {
      await comoUsuarioSQL(tx1, persona.id, { actor_tipo: 'persona', canal: 'api' });
      await enSql(tx1, 'desactivar_cuenta', { libro_id: libro, cuenta_id: qrId });
      archivoListo();
      await esperarSoltarArchivo;
    });

    await esperarArchivoListo;

    const txGuardar = bd2.begin(async (tx2) => {
      await comoUsuarioSQL(tx2, persona.id, { actor_tipo: 'persona', canal: 'api' });
      await enSql(tx2, 'guardar_mapa_cobro', { libro_id: libro });
      guardadoTerminoAntes = true;
    });

    // Mientras la transacción de archivo sigue abierta, guardar_mapa_cobro queda esperando el bloqueo del libro.
    try {
      await new Promise((r) => setTimeout(r, 150));
      expect(guardadoTerminoAntes).toBe(false);
    } finally {
      soltarArchivo();
    }
    await Promise.all([txArchivo, txGuardar]);
  }));

  await conPostgres(async (bd) => {
    const [vieja] = await bd<{ activa: boolean }[]>`select activa from public.cuentas where id = ${qrId}`;
    expect(vieja.activa).toBe(false);

    const [nodoQr] = await bd<{ cuenta_id: string | null; activa: boolean | null }[]>`
      select n.cuenta_id, c.activa
      from public.mapas_cobro_nodos n
      left join public.cuentas c on c.id = n.cuenta_id
      where n.libro_id = ${libro} and n.canal = 'mercado_pago' and n.orden = 1`;
    expect(nodoQr.cuenta_id).not.toBe(qrId);
    expect(nodoQr.activa).toBe(true);
  });

  // Control negativo del trigger de cuenta inactiva: insertar un nodo apuntando a una cuenta archivada da FZ409; al deshabilitar el trigger, pasa.
  const comprobarCuentaInactiva = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`
      update public.mapas_cobro_nodos set cuenta_id = ${qrId}
      where libro_id = ${libro} and canal = 'mercado_pago' and orden = 1`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'mapas_cobro_nodos_cuenta_inactiva' });
  };
  await enTransaccionDePrueba(comprobarCuentaInactiva);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.mapas_cobro_nodos disable trigger mapas_cobro_nodos_verificar_cuenta`;
    await expect(comprobarCuentaInactiva(tx)).rejects.toThrow('promise resolved');
  });
});

test('R1-A3b (#102) · clave foránea cuenta_id (ON DELETE RESTRICT) impide borrar una cuenta referenciada incluso sin el trigger, con control negativo', async () => {
  const { persona, libro } = await altaParaMapa(ejemplo);
  await conEstado(guardar(persona, libro), 200);
  const qrId = await cuentaDe(persona, libro, '1.1.01.06.50');

  const comprobarFk = async (tx: TransaccionPrueba) => {
    await tx`alter table public.cuentas disable trigger cuentas_proteger_mapa_cobro`;
    await expect(tx.savepoint((sp) => sp`delete from public.cuentas where id = ${qrId}`))
      .rejects.toMatchObject({ code: '23503', constraint_name: 'mapas_cobro_nodos_cuenta_id_fkey' });
  };
  await enTransaccionDePrueba(comprobarFk);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.mapas_cobro_nodos drop constraint mapas_cobro_nodos_cuenta_id_fkey`;
    await expect(comprobarFk(tx)).rejects.toThrow('promise resolved');
  });
});

test('R1-A3b (#102) · trigger verificar_nodo_mapa_cobro rechaza una cuenta de otro libro con FZ400, con control negativo', async () => {
  const { persona, libro } = await altaParaMapa(ejemplo);
  await conEstado(guardar(persona, libro), 200);
  const otro = await altaParaMapa(ejemplo);
  const cuentaOtroLibro = await cuentaDe(otro.persona, otro.libro, '1.1.01.01');

  const comprobarMismoLibro = async (tx: TransaccionPrueba) => {
    await expect(tx.savepoint((sp) => sp`
      update public.mapas_cobro_nodos set cuenta_id = ${cuentaOtroLibro}
      where libro_id = ${libro} and canal = 'mercado_pago' and orden = 1`))
      .rejects.toMatchObject({ code: 'FZ400', constraint_name: 'mapas_cobro_nodos_cuenta_mismo_libro' });
  };
  await enTransaccionDePrueba(comprobarMismoLibro);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.verificar_nodo_mapa_cobro()',
      'where c.id = new.cuenta_id and c.libro_id = new.libro_id',
      'where c.id = new.cuenta_id');
    await expect(comprobarMismoLibro(tx)).rejects.toThrow('promise resolved');
  });
});

test('R1-A3b (#102) · FOR SHARE en verificar_nodo_mapa_cobro frena por sí solo la carrera con un archivo directo de cuentas, con control negativo', async () => {
  const { persona, libro } = await altaParaMapa(ejemplo);
  await conEstado(guardar(persona, libro), 200);
  const qrUno = await conEstado(crearPorTipo(
    solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', { tipo_cuenta: 'pasarela_cobro', nombre: 'QR carrera uno Ejemplo' }),
    contexto(libro),
  ), 201);
  const qrDos = await conEstado(crearPorTipo(
    solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', { tipo_cuenta: 'pasarela_cobro', nombre: 'QR carrera dos Ejemplo' }),
    contexto(libro),
  ), 201);

  const comprobarForShare = async (cuentaId: string) => {
    let archivoListo!: () => void;
    const esperarArchivoListo = new Promise<void>((r) => { archivoListo = r; });
    let soltarArchivo!: () => void;
    const esperarSoltarArchivo = new Promise<void>((r) => { soltarArchivo = r; });
    let updateTerminoAntes = false;

    await conPostgres((bd1) => conPostgres(async (bd2) => {
      // Archivo directo en public.cuentas: no toma bloqueo en public.libros, así que solo FOR SHARE en verificar_nodo_mapa_cobro puede frenar la carrera.
      const txArchivo = bd1.begin(async (tx1) => {
        await tx1`update public.cuentas set activa = false where id = ${cuentaId}`;
        archivoListo();
        await esperarSoltarArchivo;
      });

      await esperarArchivoListo;

      const txNodo = bd2.begin(async (tx2) => {
        await tx2`
          update public.mapas_cobro_nodos set cuenta_id = ${cuentaId}
          where libro_id = ${libro} and canal = 'mercado_pago' and orden = 1`;
        updateTerminoAntes = true;
      }).catch((err: unknown) => err);

      let esperaOk: boolean;
      try {
        await new Promise((r) => setTimeout(r, 150));
        esperaOk = !updateTerminoAntes;
      } finally {
        soltarArchivo();
      }
      const [, resultadoNodo] = await Promise.all([txArchivo, txNodo]);
      expect(esperaOk, 'verificar_nodo_mapa_cobro con FOR SHARE debe esperar a que cierre el archivo concurrente').toBe(true);
      expect(resultadoNodo, 'al cerrarse el archivo, el trigger debe rechazar la cuenta archivada con FZ409')
        .toMatchObject({ code: 'FZ409', constraint_name: 'mapas_cobro_nodos_cuenta_inactiva' });
    }));
  };

  await comprobarForShare(qrUno.id);

  // Control negativo: al quitar FOR SHARE del trigger (aun con el bloqueo del libro intacto en modificar_cuenta), la carrera deja el nodo en la cuenta archivada y falla la prueba.
  await conPostgres(async (bd) => {
    const [{ definicion }] = await bd<{ definicion: string }[]>`
      select pg_get_functiondef('finperz_privado.verificar_nodo_mapa_cobro()'::regprocedure) as definicion`;
    expect(definicion.split('for share')).toHaveLength(2);
    try {
      await bd.unsafe(definicion.replace('for share', ''));
      await expect(comprobarForShare(qrDos.id)).rejects.toThrow(/FOR SHARE debe esperar|rechazar la cuenta archivada con FZ409/);
    } finally {
      await bd.unsafe(definicion);
    }
  });
});

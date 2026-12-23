// R1-D (#88 / #84 D): movimientos (filtros, origen, carga manual, reversa G1),
// mayor de cuenta con saldo por día, detalle de cuenta base renombrada / no renombrada,
// resultado del mes con propinas aparte, y paridad API/MCP (G5, G6, G7). Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { DELETE as borrarAsiento, GET as verAsiento, PATCH as editarAsiento } from '../../apps/web/app/api/v1/asientos/[id]/route';
import { POST as revertir } from '../../apps/web/app/api/v1/asientos/[id]/reversa/route';
import { PUT as renombrarCuenta } from '../../apps/web/app/api/v1/cuentas/[id]/nombre/route';
import { POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { GET as listarAsientosApi, POST as registrarAsientoApi } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { GET as verMayor } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/mayor/route';
import { GET as verSaldo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/[cuentaId]/saldo/route';
import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { GET as listarCuentasApi, POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarCsv } from '../../apps/web/app/api/v1/libros/[id]/importaciones/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { GET as listarPropuestasApi } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { GET as verResultado } from '../../apps/web/app/api/v1/libros/[id]/resultado/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, despacharCorreosDePrueba, enTransaccionDePrueba, entrar,
  liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

beforeAll(prepararMotor);
afterAll(liberarMotor);

const enRojo = { name: 'AssertionError' };

type Cuenta = { id: string; codigo: string; nombre: string; imputable: boolean };

async function libroConPlan(nombre = 'Café Inventado D') {
  const dueno = await entrar(`r1d-dueno-${randomUUID()}@example.com`, true);
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201);
  const vista = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
  const libro = vista.libros[0].id as string;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const cuentas = await conEstado(listarCuentasApi(solicitud(dueno.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as Cuenta[];
  const porCodigo = (codigo: string) => {
    const c = cuentas.find((x) => x.codigo === codigo);
    if (!c) throw new Error(`No se encontró la cuenta ${codigo}`);
    return c;
  };
  return { dueno, sujeto: sujeto as string, libro, cuentas, porCodigo };
}

async function llamarMcp(token: string, name: string, datos: object, clave?: string) {
  const res = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name, arguments: { datos, ...(clave ? { clave_idempotencia: clave } : {}) } },
    }),
  }));
  const cuerpo = await res.json();
  return cuerpo.result as { isError?: boolean; structuredContent: Record<string, unknown> };
}

async function cargarManual(persona: Sesion, libro: string, fecha: string, motivo: string, renglones: object[]) {
  return conEstado(registrarAsientoApi(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha, tipo: 'manual', motivo, renglones,
  }), contexto(libro)), 201) as Promise<{ id: string; numero: number }>;
}

test('R1-D (#88) · Movimientos: filtros (fecha, cuenta, origen, texto), origen de importación, carga manual, reversa G1 y paridad MCP', async () => {
  const { dueno, sujeto, libro, porCodigo } = await libroConPlan();
  const otro = await entrar(`r1d-otro-${randomUUID()}@example.com`, true);
  const correoContador = `r1d-contador-${randomUUID()}@example.com`;
  const { id: invitacion } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujeto}/invitaciones`, 'POST', {
    correo: correoContador,
  }), contexto(sujeto)), 201);
  const contador = await entrar(correoContador, false);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invitacion })), 201);
  await conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujeto}/permisos`, 'PATCH', {
    usuario_id: contador.id, permisos: ['ver', 'confirmar_propuestas'],
  }), contexto(sujeto)), 200);

  const caja = porCodigo('1.1.01.01');
  const ventasSalon = porCodigo('4.1.01');
  const alquiler = porCodigo('5.3.01');
  const energia = porCodigo('5.3.02');

  // 1. Carga manual (debe = haber) y rechazo de asiento descuadrado (G3).
  await conEstado(registrarAsientoApi(solicitud(dueno.token, `/libros/${libro}/asientos`, 'POST', {
    fecha: '2026-11-05', tipo: 'manual', motivo: 'Descuadrado rechazado',
    renglones: [{ cuenta_id: alquiler.id, debe: '1000,00' }, { cuenta_id: caja.id, haber: '900,00' }],
  }), contexto(libro)), 400);

  const aManualOct = await cargarManual(dueno, libro, '2026-10-28', 'Venta manual octubre', [
    { cuenta_id: caja.id, debe: '2000,00' },
    { cuenta_id: ventasSalon.id, haber: '2000,00' },
  ]);
  const aManualNov = await cargarManual(dueno, libro, '2026-11-05', 'Pago alquiler noviembre', [
    { cuenta_id: alquiler.id, debe: '500,00' },
    { cuenta_id: caja.id, haber: '500,00' },
  ]);
  const aManualGuion = await cargarManual(dueno, libro, '2026-11-18', 'Pago servicio_nov', [
    { cuenta_id: alquiler.id, debe: '120,00' },
    { cuenta_id: caja.id, haber: '120,00' },
  ]);
  const aManualDic = await cargarManual(dueno, libro, '2026-12-02', 'Venta 100% diciembre', [
    { cuenta_id: caja.id, debe: '100,00' },
    { cuenta_id: ventasSalon.id, haber: '100,00' },
  ]);

  // 2. Importación CSV confirmada por el contador: debe conservar archivo, renglón y quién confirmó.
  const csv = 'fecha;concepto;importe\n10/11/2026;Factura luz noviembre;-350,00\nfin;1;-350,00\n';
  await conEstado(importarCsv(solicitud(dueno.token, `/libros/${libro}/importaciones`, 'POST', {
    cuenta_id: caja.id, formato: 'csv_generico', nombre_archivo: 'extracto-nov-inventado.csv', contenido: csv,
  }), contexto(libro)), 201);
  const propuestas = await conEstado(listarPropuestasApi(solicitud(dueno.token, `/libros/${libro}/propuestas`), contexto(libro)), 200) as { id: string }[];
  await conEstado(corregirPropuesta(solicitud(contador.token, `/propuestas/${propuestas[0].id}`, 'PATCH', {
    contrapartida_id: energia.id,
  }), contexto(propuestas[0].id)), 200);
  const confirmadas = await conEstado(confirmarPropuestas(solicitud(contador.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', {
    propuestas: [propuestas[0].id],
  }), contexto(libro)), 201) as { asientos: { asiento_id: string }[] };
  const asientoImportadoId = confirmadas.asientos[0].asiento_id;

  // Abrir el asiento importado: ver archivo, renglón y quién confirmó.
  const detalleImportado = await conEstado(verAsiento(solicitud(dueno.token, `/asientos/${asientoImportadoId}`), contexto(asientoImportadoId)), 200);
  expect(detalleImportado.confirmado_por).toBe(correoContador);
  expect(detalleImportado.origen_propuestas).toEqual([
    expect.objectContaining({
      nombre_archivo: 'extracto-nov-inventado.csv',
      linea: 2,
      concepto: 'Factura luz noviembre',
    }),
  ]);

  // 3. Corregir con reversa (G1) y rechazar edición/borrado/doble reversa.
  await conEstado(editarAsiento(solicitud(dueno.token, `/asientos/${aManualNov.id}`, 'PATCH'), contexto(aManualNov.id)), 409);
  await conEstado(borrarAsiento(solicitud(dueno.token, `/asientos/${aManualNov.id}`, 'DELETE'), contexto(aManualNov.id)), 409);
  const reversa = await conEstado(revertir(solicitud(dueno.token, `/asientos/${aManualNov.id}/reversa`, 'POST', {
    fecha: '2026-11-06', motivo: 'Corrección alquiler',
  }), contexto(aManualNov.id)), 201) as { id: string; numero: number };
  await conEstado(revertir(solicitud(dueno.token, `/asientos/${aManualNov.id}/reversa`, 'POST', {
    fecha: '2026-11-07',
  }), contexto(aManualNov.id)), 409);

  const originalRevertido = await conEstado(verAsiento(solicitud(dueno.token, `/asientos/${aManualNov.id}`), contexto(aManualNov.id)), 200);
  expect(originalRevertido.revertido_por).toBe(reversa.id);
  expect(originalRevertido.revertido_por_numero).toBe(reversa.numero);

  // 4. Filtros: fecha, cuenta, origen y texto + validación desde > hasta.
  await conEstado(listarAsientosApi(solicitud(dueno.token, `/libros/${libro}/asientos?desde=2026-11-10&hasta=2026-11-01`), contexto(libro)), 400);

  const soloNov = await conEstado(listarAsientosApi(solicitud(dueno.token, `/libros/${libro}/asientos?desde=2026-11-01&hasta=2026-11-30`), contexto(libro)), 200) as { id: string }[];
  expect(soloNov.map((a) => a.id)).toEqual([aManualNov.id, aManualGuion.id, asientoImportadoId, reversa.id]);
  expect(soloNov.map((a) => a.id)).not.toContain(aManualOct.id);
  expect(soloNov.map((a) => a.id)).not.toContain(aManualDic.id);

  // Escape literal de comodines % y _ en búsqueda de texto.
  const porPorcentaje = await conEstado(listarAsientosApi(solicitud(dueno.token, `/libros/${libro}/asientos?texto=%25`), contexto(libro)), 200) as { id: string }[];
  expect(porPorcentaje.map((a) => a.id)).toEqual([aManualDic.id]);

  const porGuionBajo = await conEstado(listarAsientosApi(solicitud(dueno.token, `/libros/${libro}/asientos?texto=_`), contexto(libro)), 200) as { id: string }[];
  expect(porGuionBajo.map((a) => a.id)).toEqual([aManualGuion.id]);

  const soloEnergia = await conEstado(listarAsientosApi(solicitud(dueno.token, `/libros/${libro}/asientos?cuenta_id=${energia.id}`), contexto(libro)), 200) as { id: string }[];
  expect(soloEnergia.map((a) => a.id)).toEqual([asientoImportadoId]);

  const soloReversa = await conEstado(listarAsientosApi(solicitud(dueno.token, `/libros/${libro}/asientos?origen=reversa`), contexto(libro)), 200) as { id: string }[];
  expect(soloReversa.map((a) => a.id)).toEqual([reversa.id]);

  const porTextoArchivo = await conEstado(listarAsientosApi(solicitud(dueno.token, `/libros/${libro}/asientos?texto=extracto-nov-inventado`), contexto(libro)), 200) as { id: string }[];
  expect(porTextoArchivo.map((a) => a.id)).toEqual([asientoImportadoId]);

  // 5. G5: otro usuario recibe 404.
  await conEstado(listarAsientosApi(solicitud(otro.token, `/libros/${libro}/asientos`), contexto(libro)), 404);
  await conEstado(verAsiento(solicitud(otro.token, `/asientos/${asientoImportadoId}`), contexto(asientoImportadoId)), 404);

  // 6. G7: MCP ve exactamente lo mismo en lecturas y rechaza escrituras prohibidas.
  const { token: tokenMcp } = await conEstado(credencial(solicitud(dueno.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente R1-D', segundo_factor: dueno.segundoFactor(),
  }), contexto(sujeto)), 201);

  const mcpLista = await llamarMcp(tokenMcp, 'listar_asientos', { libro_id: libro, origen: 'automatico' });
  expect(mcpLista.isError).not.toBe(true);
  expect((mcpLista.structuredContent.resultado as { id: string }[]).map((a) => a.id)).toEqual([asientoImportadoId]);

  const mcpDetalle = await llamarMcp(tokenMcp, 'consultar_asiento', { asiento_id: asientoImportadoId });
  expect(mcpDetalle.structuredContent).toMatchObject({ id: asientoImportadoId, confirmado_por: correoContador });

  const mcpReversa = await llamarMcp(tokenMcp, 'revertir_asiento', { asiento_id: asientoImportadoId }, randomUUID());
  expect(mcpReversa.isError).toBe(true);
  expect(mcpReversa.structuredContent).toMatchObject({ estado: 403 });

  expect(await despacharCorreosDePrueba()).toEqual({ enviados: 0, fallidos: 0 });
}, 30_000);

test('R1-D (#88) · Mayor con saldo por día, detalle de cuenta base renombrada vs no renombrada, y controles negativos', async () => {
  const { dueno, sujeto, libro, porCodigo } = await libroConPlan();
  const otro = await entrar(`r1d-mayor-otro-${randomUUID()}@example.com`, true);

  const caja = porCodigo('1.1.01.01');
  const ventasSalon = porCodigo('4.1.01');
  const alquiler = porCodigo('5.3.01');

  // Renombramos una cuenta base con rol (4.1.01, que sí se puede renombrar): «Ventas de salón» -> «Ventas Salón Inventadas».
  await conEstado(renombrarCuenta(solicitud(dueno.token, `/cuentas/${ventasSalon.id}/nombre`, 'PUT', {
    nombre: 'Ventas Salón Inventadas',
  }), contexto(ventasSalon.id)), 200);

  // Creamos también una cuenta propia (no base).
  const clientePropio = await conEstado(altaPorTipo(solicitud(dueno.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'cc_clientes', nombre: 'Cliente Inventado D',
  }), contexto(libro)), 201) as { id: string };

  // Saldo arrastrado de octubre: +$ 1.000,00 en Caja.
  await cargarManual(dueno, libro, '2026-10-25', 'Ingreso octubre', [
    { cuenta_id: caja.id, debe: '1000,00' },
    { cuenta_id: ventasSalon.id, haber: '1000,00' },
  ]);
  // Noviembre día 05: dos movimientos (+$ 500,00 y -$ 200,00 -> saldo del día $ 1.300,00).
  await cargarManual(dueno, libro, '2026-11-05', 'Cobro mañana 05/11', [
    { cuenta_id: caja.id, debe: '500,00' },
    { cuenta_id: ventasSalon.id, haber: '500,00' },
  ]);
  await cargarManual(dueno, libro, '2026-11-05', 'Pago alquiler 05/11', [
    { cuenta_id: alquiler.id, debe: '200,00' },
    { cuenta_id: caja.id, haber: '200,00' },
  ]);
  // Noviembre día 12: +$ 750,50 -> saldo del día $ 2.050,50.
  await cargarManual(dueno, libro, '2026-11-12', 'Cobro 12/11', [
    { cuenta_id: caja.id, debe: '750,50' },
    { cuenta_id: ventasSalon.id, haber: '750,50' },
  ]);

  const mayorCaja = await conEstado(verMayor(
    solicitud(dueno.token, `/libros/${libro}/cuentas/${caja.id}/mayor?mes=2026-11`),
    { params: Promise.resolve({ id: libro, cuentaId: caja.id }) },
  ), 200);

  // Detalle de cuenta base no renombrada (mínima): nombre === nombre_original.
  expect(mayorCaja.cuenta).toMatchObject({
    id: caja.id,
    codigo: '1.1.01.01',
    es_base: true,
    nombre: 'Efectivo en poder (caja)',
    nombre_original: 'Efectivo en poder (caja)',
  });
  expect(mayorCaja.saldo_inicial_centavos).toBe('100000');
  expect(mayorCaja.debe_mes_centavos).toBe('125050');
  expect(mayorCaja.haber_mes_centavos).toBe('20000');
  expect(mayorCaja.saldo_final_centavos).toBe('205050');
  expect(mayorCaja.dias).toHaveLength(2);
  expect(mayorCaja.dias[0]).toMatchObject({
    fecha: '2026-11-05', debe_centavos: '50000', haber_centavos: '20000', saldo_centavos: '130000',
  });
  expect(mayorCaja.dias[0].movimientos).toHaveLength(2);
  expect(mayorCaja.dias[1]).toMatchObject({
    fecha: '2026-11-12', debe_centavos: '75050', haber_centavos: '0', saldo_centavos: '205050',
  });

  // Invariante G6: cada saldo diario del mayor coincide exactamente al centavo con consultarSaldo.
  for (const dia of mayorCaja.dias as { fecha: string; saldo_centavos: string }[]) {
    const saldoDia = await conEstado(verSaldo(
      solicitud(dueno.token, `/libros/${libro}/cuentas/${caja.id}/saldo?fecha=${dia.fecha}`),
      { params: Promise.resolve({ id: libro, cuentaId: caja.id }) },
    ), 200);
    expect(dia.saldo_centavos).toBe(saldoDia.saldo_centavos);
  }

  // Cuenta base NO renombrada: nombre === nombre_original.
  const mayorAlquiler = await conEstado(verMayor(
    solicitud(dueno.token, `/libros/${libro}/cuentas/${alquiler.id}/mayor?mes=2026-11`),
    { params: Promise.resolve({ id: libro, cuentaId: alquiler.id }) },
  ), 200);
  expect(mayorAlquiler.cuenta.es_base).toBe(true);
  expect(mayorAlquiler.cuenta.nombre).toBe(mayorAlquiler.cuenta.nombre_original);

  // Cuenta propia NO renombrada: es_base = false, nombre_original = null.
  const mayorPropia = await conEstado(verMayor(
    solicitud(dueno.token, `/libros/${libro}/cuentas/${clientePropio.id}/mayor?mes=2026-11`),
    { params: Promise.resolve({ id: libro, cuentaId: clientePropio.id }) },
  ), 200);
  expect(mayorPropia.cuenta.es_base).toBe(false);
  expect(mayorPropia.cuenta.nombre_original).toBeNull();

  // Cuenta de naturaleza acreedora (4.1.01 Ventas de salón): la API devuelve naturaleza 'acreedora' y saldos consistentes con consultarSaldo.
  const mayorVentas = await conEstado(verMayor(
    solicitud(dueno.token, `/libros/${libro}/cuentas/${ventasSalon.id}/mayor?mes=2026-11`),
    { params: Promise.resolve({ id: libro, cuentaId: ventasSalon.id }) },
  ), 200);
  expect(mayorVentas.cuenta.naturaleza).toBe('acreedora');
  // Detalle de cuenta base renombrada: nombre actual y nombre original distinto.
  expect(mayorVentas.cuenta).toMatchObject({
    id: ventasSalon.id, es_base: true, nombre: 'Ventas Salón Inventadas', nombre_original: 'Ventas de salón',
  });
  expect(mayorVentas.saldo_inicial_centavos).toBe('-100000');
  expect(mayorVentas.saldo_final_centavos).toBe('-225050');

  // Rechazo del mayor de una cuenta no imputable (rubro 1 Activo).
  const rubroActivo = porCodigo('1');
  await conEstado(verMayor(
    solicitud(dueno.token, `/libros/${libro}/cuentas/${rubroActivo.id}/mayor?mes=2026-11`),
    { params: Promise.resolve({ id: libro, cuentaId: rubroActivo.id }) },
  ), 400);

  // Rechazo del mayor cuando se pide una cuenta de otro libro del mismo dueño (protección libro_id en consultarMayor).
  const { id: sujeto2 } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: 'Café Inventado D2', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201);
  const vista2 = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujeto2}`), contexto(sujeto2)), 200);
  const libro2 = vista2.libros[0].id as string;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libro2}/cuentas`, 'POST'), contexto(libro2)), 201);
  const cuentas2 = await conEstado(listarCuentasApi(solicitud(dueno.token, `/libros/${libro2}/cuentas`), contexto(libro2)), 200) as Cuenta[];
  const cajaOtroLibro = cuentas2.find((c) => c.codigo === '1.1.01.01')!;
  await conEstado(verMayor(
    solicitud(dueno.token, `/libros/${libro}/cuentas/${cajaOtroLibro.id}/mayor?mes=2026-11`),
    { params: Promise.resolve({ id: libro, cuentaId: cajaOtroLibro.id }) },
  ), 404);

  // G5: otro usuario recibe 404 y control negativo de RLS en asientos.
  await conEstado(verMayor(
    solicitud(otro.token, `/libros/${libro}/cuentas/${caja.id}/mayor?mes=2026-11`),
    { params: Promise.resolve({ id: libro, cuentaId: caja.id }) },
  ), 404);

  const verificarAislamiento = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, otro.id, { actor_tipo: 'persona', canal: 'api' });
    const filas = await tx<{ id: string }[]>`select id from public.asientos where libro_id = ${libro}::uuid`;
    expect(filas, 'RLS impide que otro usuario lea asientos de este libro').toHaveLength(0);
  };
  await enTransaccionDePrueba(verificarAislamiento);
  // Control negativo G5: al desactivar RLS en asientos, otro usuario ve los asientos y la aserción da rojo.
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.asientos disable row level security`;
    await expect(verificarAislamiento(tx)).rejects.toMatchObject(enRojo);
  });

  // G7: MCP devuelve el mismo mayor.
  const { token: tokenMcp } = await conEstado(credencial(solicitud(dueno.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Mayor', segundo_factor: dueno.segundoFactor(),
  }), contexto(sujeto)), 201);
  const mcpMayor = await llamarMcp(tokenMcp, 'consultar_mayor', { libro_id: libro, cuenta_id: caja.id, mes: '2026-11' });
  expect(mcpMayor.isError).not.toBe(true);
  expect(mcpMayor.structuredContent).toMatchObject({
    saldo_inicial_centavos: '100000',
    saldo_final_centavos: '205050',
  });
});

test('R1-D (#88) · Resultado del mes: ingresos, egresos, neto, propinas aparte (R1.4), propuestas pendientes y control negativo', async () => {
  const { dueno, sujeto, libro, porCodigo } = await libroConPlan();
  const otro = await entrar(`r1d-res-otro-${randomUUID()}@example.com`, true);

  const caja = porCodigo('1.1.01.01');
  const propinas = porCodigo('2.1.06.01');
  const ventasSalon = porCodigo('4.1.01');
  const ventasDelivery = porCodigo('4.1.02');
  const alquiler = porCodigo('5.3.01');
  const diferencias = porCodigo('5.6.01');

  // Movimiento en octubre (no debe entrar en noviembre).
  await cargarManual(dueno, libro, '2026-10-20', 'Venta octubre fuera del mes', [
    { cuenta_id: caja.id, debe: '9999,00' },
    { cuenta_id: ventasSalon.id, haber: '9999,00' },
  ]);

  // Movimientos de noviembre:
  // Ventas: $ 3.000,00 salón + $ 1.200,00 delivery = $ 4.200,00
  // Propinas (pasivo 2.1.06.01): +$ 400,00 cobradas, -$ 150,00 repartidas (NO suman a ventas ni resultado)
  await cargarManual(dueno, libro, '2026-11-10', 'Ventas del día con propina', [
    { cuenta_id: caja.id, debe: '4600,00' },
    { cuenta_id: ventasSalon.id, haber: '3000,00' },
    { cuenta_id: ventasDelivery.id, haber: '1200,00' },
    { cuenta_id: propinas.id, haber: '400,00' },
  ]);
  await cargarManual(dueno, libro, '2026-11-15', 'Reparto propinas', [
    { cuenta_id: propinas.id, debe: '150,00' },
    { cuenta_id: caja.id, haber: '150,00' },
  ]);
  // Egresos: $ 800,00 alquiler + $ 50,00 diferencia de caja = $ 850,00
  const aAlquiler = await cargarManual(dueno, libro, '2026-11-12', 'Alquiler noviembre', [
    { cuenta_id: alquiler.id, debe: '800,00' },
    { cuenta_id: caja.id, haber: '800,00' },
  ]);
  await cargarManual(dueno, libro, '2026-11-18', 'Faltante arqueo', [
    { cuenta_id: diferencias.id, debe: '50,00' },
    { cuenta_id: caja.id, haber: '50,00' },
  ]);

  // Dos propuestas en noviembre: una pendiente y otra descartada (la descartada no debe sumar al conteo).
  await conEstado(importarCsv(solicitud(dueno.token, `/libros/${libro}/importaciones`, 'POST', {
    cuenta_id: caja.id, formato: 'csv_generico', nombre_archivo: 'pendiente-nov.csv',
    contenido: 'fecha;concepto;importe\n20/11/2026;Gasto pendiente;-100,00\n21/11/2026;Gasto descartado;-50,00\nfin;2;-150,00\n',
  }), contexto(libro)), 201);
  const propNov = await conEstado(listarPropuestasApi(solicitud(dueno.token, `/libros/${libro}/propuestas`), contexto(libro)), 200) as { id: string; concepto: string }[];
  const propDescartada = propNov.find((p) => p.concepto === 'Gasto descartado');
  expect(propDescartada).toBeDefined();
  await conPostgres(async (bd) => {
    await bd`update public.propuestas set descartada = true where id = ${propDescartada!.id}::uuid`;
  });

  const res = await conEstado(verResultado(
    solicitud(dueno.token, `/libros/${libro}/resultado?mes=2026-11`),
    contexto(libro),
  ), 200);

  expect(res.total_ingresos_centavos).toBe('420000');
  expect(res.total_egresos_centavos).toBe('85000');
  expect(res.resultado_centavos).toBe('335000');
  expect(res.propinas).toEqual({
    cobradas_centavos: '40000',
    repartidas_centavos: '15000',
    saldo_mes_centavos: '25000',
  });
  expect(res.propuestas_pendientes_mes).toBe(1);
  // Propinas (2.1.06.01) nunca aparece en ingresos ni egresos.
  expect((res.ingresos as { codigo: string }[]).map((x) => x.codigo)).toEqual(['4.1.01', '4.1.02']);
  expect((res.egresos as { codigo: string }[]).map((x) => x.codigo)).toEqual(['5.3.01', '5.6.01']);

  // Revertir el gasto de alquiler en noviembre debe reflejarse en el resultado neto (+$ 800,00).
  await conEstado(revertir(solicitud(dueno.token, `/asientos/${aAlquiler.id}/reversa`, 'POST', {
    fecha: '2026-11-19', motivo: 'Anulación alquiler mal cargado',
  }), contexto(aAlquiler.id)), 201);
  const resTrasReversa = await conEstado(verResultado(
    solicitud(dueno.token, `/libros/${libro}/resultado?mes=2026-11`),
    contexto(libro),
  ), 200);
  expect(resTrasReversa.total_egresos_centavos).toBe('5000');
  expect(resTrasReversa.resultado_centavos).toBe('415000');

  // G5: otro usuario recibe 404.
  await conEstado(verResultado(solicitud(otro.token, `/libros/${libro}/resultado?mes=2026-11`), contexto(libro)), 404);

  // G7: MCP devuelve exactamente el mismo resultado.
  const { token: tokenMcp } = await conEstado(credencial(solicitud(dueno.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Resultado', segundo_factor: dueno.segundoFactor(),
  }), contexto(sujeto)), 201);
  const mcpRes = await llamarMcp(tokenMcp, 'consultar_resultado_mes', { libro_id: libro, mes: '2026-11' });
  expect(mcpRes.isError).not.toBe(true);
  expect(mcpRes.structuredContent).toMatchObject({
    total_ingresos_centavos: '420000',
    total_egresos_centavos: '5000',
    resultado_centavos: '415000',
    propuestas_pendientes_mes: 1,
  });
});

test('R1-D (#120) · Nombre de quien confirmó (con nombre, sin nombre, contador) y control negativo G5 por sujeto', async () => {
  const correoDueno = `r1d-120-dueno-${randomUUID()}@example.com`;
  const dueno = await entrar(correoDueno, true);
  const { id: sujeto } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: 'Café Inventado 120', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201) as { id: string };
  const vista = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujeto}`), contexto(sujeto)), 200);
  const libro = vista.libros[0].id as string;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const cuentas = await conEstado(listarCuentasApi(solicitud(dueno.token, `/libros/${libro}/cuentas`), contexto(libro)), 200) as Cuenta[];
  const caja = cuentas.find((c) => c.codigo === '1.1.01.01')!;
  const ventasSalon = cuentas.find((c) => c.codigo === '4.1.01')!;

  // Dueño con nombre cargado en cuestionarios.
  await conPostgres(async (bd) => {
    await bd`insert into public.cuestionarios (usuario_id, nombre, sujeto_id)
      values (${dueno.id}::uuid, 'Clara Dueña Inventada', ${sujeto}::uuid)
      on conflict (usuario_id) do update set nombre = excluded.nombre`;
  });

  // Contador 1: con nombre cargado en metadatos de Auth.
  const correoContadorNombre = `r1d-120-cont-nom-${randomUUID()}@example.com`;
  const { id: inv1 } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujeto}/invitaciones`, 'POST', {
    correo: correoContadorNombre,
  }), contexto(sujeto)), 201) as { id: string };
  const contadorNombre = await entrar(correoContadorNombre, false);
  await conEstado(aceptar(solicitud(contadorNombre.token, '/invitaciones', 'POST', { invitacion_id: inv1 })), 201);
  await conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujeto}/permisos`, 'PATCH', {
    usuario_id: contadorNombre.id, permisos: ['ver', 'confirmar_propuestas'],
  }), contexto(sujeto)), 200);
  await conPostgres(async (bd) => {
    await bd`update auth.users
      set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('nombre', 'Lucas Contador Inventado')
      where id = ${contadorNombre.id}::uuid`;
  });

  // Contador 2: sin nombre cargado (debe mostrar el correo).
  const correoContadorSinNombre = `r1d-120-cont-sin-${randomUUID()}@example.com`;
  const { id: inv2 } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujeto}/invitaciones`, 'POST', {
    correo: correoContadorSinNombre,
  }), contexto(sujeto)), 201) as { id: string };
  const contadorSinNombre = await entrar(correoContadorSinNombre, false);
  await conEstado(aceptar(solicitud(contadorSinNombre.token, '/invitaciones', 'POST', { invitacion_id: inv2 })), 201);
  await conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujeto}/permisos`, 'PATCH', {
    usuario_id: contadorSinNombre.id, permisos: ['ver', 'confirmar_propuestas'],
  }), contexto(sujeto)), 200);

  // Contador 3: confirma un asiento y luego se da de baja su membresía (debe verse «Exmiembro», sin nombre ni correo).
  const correoExmiembro = `r1d-120-exmiembro-${randomUUID()}@example.com`;
  const { id: inv3 } = await conEstado(invitar(solicitud(dueno.token, `/sujetos/${sujeto}/invitaciones`, 'POST', {
    correo: correoExmiembro,
  }), contexto(sujeto)), 201) as { id: string };
  const contadorExmiembro = await entrar(correoExmiembro, false);
  await conEstado(aceptar(solicitud(contadorExmiembro.token, '/invitaciones', 'POST', { invitacion_id: inv3 })), 201);
  await conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujeto}/permisos`, 'PATCH', {
    usuario_id: contadorExmiembro.id, permisos: ['ver', 'confirmar_propuestas'],
  }), contexto(sujeto)), 200);
  await conPostgres(async (bd) => {
    await bd`update auth.users
      set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('nombre', 'Martín Exmiembro Inventado')
      where id = ${contadorExmiembro.id}::uuid`;
  });

  // Otro usuario ajeno, dueño de otro sujeto distinto.
  const ajeno = await entrar(`r1d-120-ajeno-${randomUUID()}@example.com`, true);
  const { id: sujetoAjeno } = await conEstado(crearSujeto(solicitud(ajeno.token, '/sujetos', 'POST', {
    nombre: 'Otro Café Ajeno 120', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201) as { id: string };

  const aDueno = await cargarManual(dueno, libro, '2026-11-01', 'Venta confirmada por dueña', [
    { cuenta_id: caja.id, debe: '100,00' }, { cuenta_id: ventasSalon.id, haber: '100,00' },
  ]);
  const aContNom = await cargarManual(contadorNombre, libro, '2026-11-02', 'Venta confirmada por contador con nombre', [
    { cuenta_id: caja.id, debe: '200,00' }, { cuenta_id: ventasSalon.id, haber: '200,00' },
  ]);
  const aContSin = await cargarManual(contadorSinNombre, libro, '2026-11-03', 'Venta confirmada por contador sin nombre', [
    { cuenta_id: caja.id, debe: '300,00' }, { cuenta_id: ventasSalon.id, haber: '300,00' },
  ]);
  const aExmiembro = await cargarManual(contadorExmiembro, libro, '2026-11-04', 'Venta confirmada por exmiembro', [
    { cuenta_id: caja.id, debe: '400,00' }, { cuenta_id: ventasSalon.id, haber: '400,00' },
  ]);

  // Dos asientos de IA (registrado_por != aprobado_por), cargados por SQL como en asientos.test.ts:
  // uno aprobado por contadorSinNombre y otro aprobado por contadorExmiembro (antes de su baja).
  const [aIaSinNombreId, aIaExmiembroId] = await conPostgres((bd) => bd.begin(async (tx) => {
    const cargarIa = async (fecha: string, motivo: string, aprobadorId: string, centavos: number) => {
      const [asiento] = await tx<{ id: string }[]>`insert into public.asientos
        (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por)
        values (${libro}::uuid, ${fecha}, 'manual', ${motivo}, ${dueno.id}::uuid, 'ia', 'mcp', ${aprobadorId}::uuid)
        returning id`;
      await tx`insert into public.renglones (asiento_id, orden, cuenta_id, debe, moneda)
        values (${asiento.id}::uuid, 1, ${caja.id}::uuid, ${centavos}, 'ARS')`;
      await tx`insert into public.renglones (asiento_id, orden, cuenta_id, haber, moneda)
        values (${asiento.id}::uuid, 2, ${ventasSalon.id}::uuid, ${centavos}, 'ARS')`;
      return asiento.id;
    };
    return [
      await cargarIa('2026-11-05', 'Asiento IA aprobado por contador sin nombre', contadorSinNombre.id, 50000),
      await cargarIa('2026-11-06', 'Asiento IA aprobado por exmiembro', contadorExmiembro.id, 60000),
    ] as const;
  }));

  // Baja de membresía de contadorExmiembro: a partir de acá debe verse «Exmiembro», sin nombre ni correo.
  await conPostgres(async (bd) => {
    await bd`delete from public.membresias where sujeto_id = ${sujeto}::uuid and usuario_id = ${contadorExmiembro.id}::uuid`;
  });

  // 1, 2 y 3: Dueño y contadores ven exactamente lo mismo.
  // En el listado de asientos NO salen correos (ni en *_correo ni como respaldo en confirmado_por/registrado_por_nombre/aprobado_por_nombre).
  // El correo solo aparece en el detalle (y para un exmiembro siempre sale «Exmiembro» sin nombre ni correo).
  for (const lector of [dueno, contadorNombre, contadorSinNombre]) {
    const lista = await conEstado(listarAsientosApi(solicitud(lector.token, `/libros/${libro}/asientos`), contexto(libro)), 200) as Record<string, unknown>[];
    expect(lista).toHaveLength(6);
    for (const item of lista) {
      expect(item).not.toHaveProperty('confirmado_por_correo');
      expect(item).not.toHaveProperty('registrado_por_correo');
      expect(item).not.toHaveProperty('aprobado_por_correo');
      expect(String(item.confirmado_por)).not.toContain('@');
      expect(String(item.registrado_por_nombre)).not.toContain('@');
      if (item.aprobado_por_nombre !== null) {
        expect(String(item.aprobado_por_nombre)).not.toContain('@');
      }
    }
    expect(lista.map((a) => a.confirmado_por)).toEqual([
      'Clara Dueña Inventada',
      'Lucas Contador Inventado',
      'Usuario',
      'Exmiembro',
      'IA (aprobado por Usuario)',
      'IA (aprobado por Exmiembro)',
    ]);
    expect(lista.map((a) => a.registrado_por_nombre)).toEqual([
      'Clara Dueña Inventada',
      'Lucas Contador Inventado',
      'Usuario',
      'Exmiembro',
      'Clara Dueña Inventada',
      'Clara Dueña Inventada',
    ]);
    expect(lista.map((a) => a.aprobado_por_nombre)).toEqual([
      null,
      null,
      null,
      null,
      'Usuario',
      'Exmiembro',
    ]);

    const detDueno = await conEstado(verAsiento(solicitud(lector.token, `/asientos/${aDueno.id}`), contexto(aDueno.id)), 200);
    expect(detDueno.confirmado_por).toBe('Clara Dueña Inventada');
    expect(detDueno.confirmado_por_correo).toBe(correoDueno);

    const detContNom = await conEstado(verAsiento(solicitud(lector.token, `/asientos/${aContNom.id}`), contexto(aContNom.id)), 200);
    expect(detContNom.confirmado_por).toBe('Lucas Contador Inventado');
    expect(detContNom.confirmado_por_correo).toBe(correoContadorNombre);

    const detContSin = await conEstado(verAsiento(solicitud(lector.token, `/asientos/${aContSin.id}`), contexto(aContSin.id)), 200);
    expect(detContSin.confirmado_por).toBe(correoContadorSinNombre);
    expect(detContSin.confirmado_por_correo).toBe(correoContadorSinNombre);

    const detExmiembro = await conEstado(verAsiento(solicitud(lector.token, `/asientos/${aExmiembro.id}`), contexto(aExmiembro.id)), 200);
    expect(detExmiembro.confirmado_por).toBe('Exmiembro');
    expect(detExmiembro.registrado_por_nombre).toBe('Exmiembro');
    expect(detExmiembro.confirmado_por_correo).toBeNull();
    expect(detExmiembro.registrado_por_correo).toBeNull();

    const detIaSinNombre = await conEstado(verAsiento(solicitud(lector.token, `/asientos/${aIaSinNombreId}`), contexto(aIaSinNombreId)), 200);
    expect(detIaSinNombre.confirmado_por).toBe(`IA (aprobado por ${correoContadorSinNombre})`);
    expect(detIaSinNombre.aprobado_por_nombre).toBe(correoContadorSinNombre);
    expect(detIaSinNombre.aprobado_por_correo).toBe(correoContadorSinNombre);
    expect(detIaSinNombre.confirmado_por_correo).toBe(correoContadorSinNombre);
    expect(detIaSinNombre.registrado_por_nombre).toBe('Clara Dueña Inventada');
    expect(detIaSinNombre.registrado_por_correo).toBe(correoDueno);

    const detIaExmiembro = await conEstado(verAsiento(solicitud(lector.token, `/asientos/${aIaExmiembroId}`), contexto(aIaExmiembroId)), 200);
    expect(detIaExmiembro.confirmado_por).toBe('IA (aprobado por Exmiembro)');
    expect(detIaExmiembro.aprobado_por_nombre).toBe('Exmiembro');
    expect(detIaExmiembro.aprobado_por_correo).toBeNull();
    expect(detIaExmiembro.confirmado_por_correo).toBeNull();
  }

  // Paridad MCP (G7): el listado omite correos (tampoco como respaldo); el detalle devuelve nombre/correo o Exmiembro sin correo.
  const { token: tokenMcp } = await conEstado(credencial(solicitud(dueno.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente 120', segundo_factor: dueno.segundoFactor(),
  }), contexto(sujeto)), 201);
  const mcpLista = await llamarMcp(tokenMcp, 'listar_asientos', { libro_id: libro });
  expect(mcpLista.isError).not.toBe(true);
  const mcpItems = mcpLista.structuredContent.resultado as Record<string, unknown>[];
  expect(mcpItems).toHaveLength(6);
  for (const item of mcpItems) {
    expect(item).not.toHaveProperty('confirmado_por_correo');
    expect(item).not.toHaveProperty('registrado_por_correo');
    expect(item).not.toHaveProperty('aprobado_por_correo');
    expect(String(item.confirmado_por)).not.toContain('@');
    expect(String(item.registrado_por_nombre)).not.toContain('@');
    if (item.aprobado_por_nombre !== null) {
      expect(String(item.aprobado_por_nombre)).not.toContain('@');
    }
  }
  expect(mcpItems.map((a) => a.confirmado_por)).toEqual([
    'Clara Dueña Inventada',
    'Lucas Contador Inventado',
    'Usuario',
    'Exmiembro',
    'IA (aprobado por Usuario)',
    'IA (aprobado por Exmiembro)',
  ]);
  expect(mcpItems.map((a) => a.registrado_por_nombre)).toEqual([
    'Clara Dueña Inventada',
    'Lucas Contador Inventado',
    'Usuario',
    'Exmiembro',
    'Clara Dueña Inventada',
    'Clara Dueña Inventada',
  ]);
  expect(mcpItems.map((a) => a.aprobado_por_nombre)).toEqual([
    null,
    null,
    null,
    null,
    'Usuario',
    'Exmiembro',
  ]);
  const mcpDetalle = await llamarMcp(tokenMcp, 'consultar_asiento', { asiento_id: aContNom.id });
  expect(mcpDetalle.structuredContent).toMatchObject({
    id: aContNom.id,
    confirmado_por: 'Lucas Contador Inventado',
    confirmado_por_correo: correoContadorNombre,
  });
  const mcpDetalleSinNombre = await llamarMcp(tokenMcp, 'consultar_asiento', { asiento_id: aContSin.id });
  expect(mcpDetalleSinNombre.structuredContent).toMatchObject({
    id: aContSin.id,
    confirmado_por: correoContadorSinNombre,
    confirmado_por_correo: correoContadorSinNombre,
  });
  const mcpDetalleExmiembro = await llamarMcp(tokenMcp, 'consultar_asiento', { asiento_id: aExmiembro.id });
  expect(mcpDetalleExmiembro.structuredContent).toMatchObject({
    id: aExmiembro.id,
    confirmado_por: 'Exmiembro',
    registrado_por_nombre: 'Exmiembro',
    confirmado_por_correo: null,
  });
  const mcpDetalleIaSinNombre = await llamarMcp(tokenMcp, 'consultar_asiento', { asiento_id: aIaSinNombreId });
  expect(mcpDetalleIaSinNombre.structuredContent).toMatchObject({
    id: aIaSinNombreId,
    confirmado_por: `IA (aprobado por ${correoContadorSinNombre})`,
    aprobado_por_nombre: correoContadorSinNombre,
    aprobado_por_correo: correoContadorSinNombre,
    confirmado_por_correo: correoContadorSinNombre,
  });
  const mcpDetalleIaExmiembro = await llamarMcp(tokenMcp, 'consultar_asiento', { asiento_id: aIaExmiembroId });
  expect(mcpDetalleIaExmiembro.structuredContent).toMatchObject({
    id: aIaExmiembroId,
    confirmado_por: 'IA (aprobado por Exmiembro)',
    aprobado_por_nombre: 'Exmiembro',
    aprobado_por_correo: null,
    confirmado_por_correo: null,
  });

  // Catálogo (G5): identidad_miembro_sujeto solo ejecutable por authenticated y con search_path fijo vacío.
  await conPostgres(async (bd) => {
    const [perm] = await bd<{
      anon: boolean;
      pub: boolean;
      service_role: boolean;
      authenticated: boolean;
      proconfig: string[] | null;
    }[]>`
      select
        has_function_privilege('anon', 'public.identidad_miembro_sujeto(uuid, uuid)', 'execute') as anon,
        has_function_privilege('public', 'public.identidad_miembro_sujeto(uuid, uuid)', 'execute') as pub,
        has_function_privilege('service_role', 'public.identidad_miembro_sujeto(uuid, uuid)', 'execute') as service_role,
        has_function_privilege('authenticated', 'public.identidad_miembro_sujeto(uuid, uuid)', 'execute') as authenticated,
        p.proconfig
      from pg_proc p
      where p.oid = 'public.identidad_miembro_sujeto(uuid, uuid)'::regprocedure`;
    expect(perm).toBeDefined();
    expect(perm.anon).toBe(false);
    expect(perm.pub).toBe(false);
    expect(perm.service_role).toBe(false);
    expect(perm.authenticated).toBe(true);
    expect(perm.proconfig ?? []).toContain('search_path=""');
  });

  // Doble pertenencia: contadorSinNombre crea también su propio sujeto B con cuestionario privado en B.
  const { id: sujetoB } = await conEstado(crearSujeto(solicitud(contadorSinNombre.token, '/sujetos', 'POST', {
    nombre: 'Estudio Privado B 120', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201) as { id: string };
  await conPostgres(async (bd) => {
    await bd`insert into public.cuestionarios (usuario_id, nombre, sujeto_id)
      values (${contadorSinNombre.id}::uuid, 'Nombre Privado En Sujeto B', ${sujetoB}::uuid)
      on conflict (usuario_id) do update set nombre = excluded.nombre, sujeto_id = excluded.sujeto_id`;
  });

  // RLS en tablas NO se abrió: un contador no puede leer cuestionarios ni invitaciones ajenas directamente.
  await enTransaccionDePrueba(async (bd) => {
    await comoUsuarioSQL(bd, contadorSinNombre.id, {});
    const cuestAjenos = await bd`select usuario_id from public.cuestionarios where usuario_id = ${dueno.id}::uuid`;
    expect(cuestAjenos).toHaveLength(0);
    const invAjenas = await bd`select id from public.invitaciones where sujeto_id = ${sujeto}::uuid`;
    expect(invAjenas).toHaveLength(0);
  });

  // Verificación 1 (G5): miembro de otro sujeto no puede ver nombres ni correos.
  async function verificarAislamientoOtroSujeto(bd: TransaccionPrueba) {
    await comoUsuarioSQL(bd, ajeno.id, {});
    const otroSujeto = await bd`select nombre, correo from public.identidad_miembro_sujeto(${sujeto}::uuid, ${dueno.id}::uuid)`;
    expect(otroSujeto).toHaveLength(0);
  }

  // Verificación 2 (G5): con su propio sujeto, no puede consultar un usuario que no pertenece a ese sujeto.
  async function verificarMembresiaObligatoria(bd: TransaccionPrueba) {
    await comoUsuarioSQL(bd, ajeno.id, {});
    const usuarioAjenoEnMiSujeto = await bd`select nombre, correo from public.identidad_miembro_sujeto(${sujetoAjeno}::uuid, ${dueno.id}::uuid)`;
    expect(usuarioAjenoEnMiSujeto).toHaveLength(0);
  }

  // Verificación 3 (baja de membresía): un exmiembro que confirmó un asiento ya no expone nombre ni correo.
  async function verificarBajaExmiembro(bd: TransaccionPrueba) {
    await bd`delete from public.membresias where sujeto_id = ${sujeto}::uuid and usuario_id = ${contadorNombre.id}::uuid`;
    await comoUsuarioSQL(bd, dueno.id, {});
    const exmiembro = await bd`select nombre, correo from public.identidad_miembro_sujeto(${sujeto}::uuid, ${contadorNombre.id}::uuid)`;
    expect(exmiembro).toHaveLength(0);
  }

  // Verificación 4 (cuestionario acotado al sujeto + respaldo de Auth en doble pertenencia).
  async function verificarCuestionarioAcotadoAlSujeto(bd: TransaccionPrueba) {
    await comoUsuarioSQL(bd, dueno.id, {});
    const [enASinAuth] = await bd<{ nombre: string | null; correo: string | null }[]>`
      select nombre, correo from public.identidad_miembro_sujeto(${sujeto}::uuid, ${contadorSinNombre.id}::uuid)`;
    expect(enASinAuth).toEqual({ nombre: null, correo: correoContadorSinNombre });

    await comoUsuarioSQL(bd, contadorSinNombre.id, {});
    const [enB] = await bd<{ nombre: string | null; correo: string | null }[]>`
      select nombre, correo from public.identidad_miembro_sujeto(${sujetoB}::uuid, ${contadorSinNombre.id}::uuid)`;
    expect(enB).toEqual({ nombre: 'Nombre Privado En Sujeto B', correo: correoContadorSinNombre });
  }

  async function verificarRespaldoAuthDoblePertenencia(bd: TransaccionPrueba) {
    await bd`update auth.users
      set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('nombre', 'Respaldo Auth Inventado')
      where id = ${contadorSinNombre.id}::uuid`;
    await comoUsuarioSQL(bd, dueno.id, {});
    const [enAConAuth] = await bd<{ nombre: string | null; correo: string | null }[]>`
      select nombre, correo from public.identidad_miembro_sujeto(${sujeto}::uuid, ${contadorSinNombre.id}::uuid)`;
    expect(enAConAuth).toEqual({ nombre: 'Respaldo Auth Inventado', correo: correoContadorSinNombre });

    await comoUsuarioSQL(bd, contadorSinNombre.id, {});
    const [enBConAuth] = await bd<{ nombre: string | null; correo: string | null }[]>`
      select nombre, correo from public.identidad_miembro_sujeto(${sujetoB}::uuid, ${contadorSinNombre.id}::uuid)`;
    expect(enBConAuth).toEqual({ nombre: 'Nombre Privado En Sujeto B', correo: correoContadorSinNombre });
  }

  async function verificarIdentidadesPorSQL(bd: TransaccionPrueba) {
    await comoUsuarioSQL(bd, contadorSinNombre.id, {});
    const [rDueno] = await bd<{ nombre: string | null; correo: string | null }[]>`select nombre, correo from public.identidad_miembro_sujeto(${sujeto}::uuid, ${dueno.id}::uuid)`;
    expect(rDueno).toEqual({ nombre: 'Clara Dueña Inventada', correo: correoDueno });
    const [rContNom] = await bd<{ nombre: string | null; correo: string | null }[]>`select nombre, correo from public.identidad_miembro_sujeto(${sujeto}::uuid, ${contadorNombre.id}::uuid)`;
    expect(rContNom).toEqual({ nombre: 'Lucas Contador Inventado', correo: correoContadorNombre });
    const [rContSin] = await bd<{ nombre: string | null; correo: string | null }[]>`select nombre, correo from public.identidad_miembro_sujeto(${sujeto}::uuid, ${contadorSinNombre.id}::uuid)`;
    expect(rContSin).toEqual({ nombre: null, correo: correoContadorSinNombre });
  }

  // En verde con todas las protecciones activas.
  await enTransaccionDePrueba(verificarAislamientoOtroSujeto);
  await enTransaccionDePrueba(verificarMembresiaObligatoria);
  await enTransaccionDePrueba(verificarBajaExmiembro);
  await enTransaccionDePrueba(verificarCuestionarioAcotadoAlSujeto);
  await enTransaccionDePrueba(verificarRespaldoAuthDoblePertenencia);
  await enTransaccionDePrueba(verificarIdentidadesPorSQL);

  // Control negativo 1 (G5): quitar SOLO tiene_permiso(p_sujeto, 'ver') (conservando membresía y sujeto del cuestionario) -> ROJO.
  await enTransaccionDePrueba(async (bd) => {
    await bd`create or replace function public.identidad_miembro_sujeto(p_sujeto uuid, p_usuario uuid)
      returns table (nombre text, correo text)
      language sql stable security definer set search_path = '' as $$
        select coalesce(nullif(btrim(c.nombre), ''), nullif(btrim(u.raw_user_meta_data->>'nombre'), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), '')),
          nullif(lower(btrim(u.email)), '')
        from auth.users u
          left join public.cuestionarios c on c.usuario_id = u.id and c.sujeto_id = p_sujeto
        where u.id = p_usuario
          and exists (select 1 from public.membresias m where m.sujeto_id = p_sujeto and m.usuario_id = p_usuario);
      $$`;
    await expect(verificarAislamientoOtroSujeto(bd)).rejects.toMatchObject(enRojo);
  });

  // Control negativo 2 (G5): quitar SOLO la membresía obligatoria (conservando tiene_permiso y sujeto del cuestionario) -> ROJO.
  await enTransaccionDePrueba(async (bd) => {
    await bd`create or replace function public.identidad_miembro_sujeto(p_sujeto uuid, p_usuario uuid)
      returns table (nombre text, correo text)
      language sql stable security definer set search_path = '' as $$
        select coalesce(nullif(btrim(c.nombre), ''), nullif(btrim(u.raw_user_meta_data->>'nombre'), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), '')),
          nullif(lower(btrim(u.email)), '')
        from auth.users u
          left join public.cuestionarios c on c.usuario_id = u.id and c.sujeto_id = p_sujeto
        where u.id = p_usuario and public.tiene_permiso(p_sujeto, 'ver');
      $$`;
    await expect(verificarMembresiaObligatoria(bd)).rejects.toMatchObject(enRojo);
  });

  // Control negativo 3 (baja exmiembro): aceptar asiento histórico como alternativa a membresía -> ROJO.
  await enTransaccionDePrueba(async (bd) => {
    await bd`create or replace function public.identidad_miembro_sujeto(p_sujeto uuid, p_usuario uuid)
      returns table (nombre text, correo text)
      language sql stable security definer set search_path = '' as $$
        select coalesce(nullif(btrim(c.nombre), ''), nullif(btrim(u.raw_user_meta_data->>'nombre'), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), '')),
          nullif(lower(btrim(u.email)), '')
        from auth.users u
          left join public.cuestionarios c on c.usuario_id = u.id and c.sujeto_id = p_sujeto
        where u.id = p_usuario and public.tiene_permiso(p_sujeto, 'ver')
          and (
            exists (select 1 from public.membresias m where m.sujeto_id = p_sujeto and m.usuario_id = p_usuario)
            or exists (select 1 from public.asientos a join public.libros l on l.id = a.libro_id
              where l.sujeto_id = p_sujeto and (a.registrado_por = p_usuario or a.aprobado_por = p_usuario))
          );
      $$`;
    await expect(verificarBajaExmiembro(bd)).rejects.toMatchObject(enRojo);
  });

  // Control negativo 4 (cuestionario acotado al sujeto): unir cuestionarios solo por usuario_id -> ROJO.
  await enTransaccionDePrueba(async (bd) => {
    await bd`create or replace function public.identidad_miembro_sujeto(p_sujeto uuid, p_usuario uuid)
      returns table (nombre text, correo text)
      language sql stable security definer set search_path = '' as $$
        select coalesce(nullif(btrim(c.nombre), ''), nullif(btrim(u.raw_user_meta_data->>'nombre'), ''), nullif(btrim(u.raw_user_meta_data->>'full_name'), '')),
          nullif(lower(btrim(u.email)), '')
        from auth.users u
          left join public.cuestionarios c on c.usuario_id = u.id
        where u.id = p_usuario and public.tiene_permiso(p_sujeto, 'ver')
          and exists (select 1 from public.membresias m where m.sujeto_id = p_sujeto and m.usuario_id = p_usuario);
      $$`;
    await expect(verificarCuestionarioAcotadoAlSujeto(bd)).rejects.toMatchObject(enRojo);
  });

  // Control negativo 5 (funcional): si no se devuelve el nombre (solo correo), falla el caso con nombre -> ROJO.
  await enTransaccionDePrueba(async (bd) => {
    await bd`create or replace function public.identidad_miembro_sujeto(p_sujeto uuid, p_usuario uuid)
      returns table (nombre text, correo text)
      language sql stable security definer set search_path = '' as $$
        select null::text, nullif(lower(btrim(u.email)), '')
        from auth.users u where u.id = p_usuario and public.tiene_permiso(p_sujeto, 'ver')
          and exists (select 1 from public.membresias m where m.sujeto_id = p_sujeto and m.usuario_id = p_usuario);
      $$`;
    await expect(verificarIdentidadesPorSQL(bd)).rejects.toMatchObject(enRojo);
  });
}, 30_000);

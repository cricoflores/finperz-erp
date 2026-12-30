// R1-B (#86): Asientos de caja, resumen diario de ventas Fudo, consumo interno, cuentas corrientes de clientes,
// gastos/movimientos de caja (B.3/B.4 incluido reparto de propinas), arqueo de caja, importador acotado de
// movimientos de Mercado Pago (criterios 1-17) y mejoras de A4 (#104).
// Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as finanzas } from '../../apps/web/app/api/v1/cuestionario/finanzas/route';
import { POST as negocio } from '../../apps/web/app/api/v1/cuestionario/negocio/route';
import { POST as vos } from '../../apps/web/app/api/v1/cuestionario/vos/route';
import { POST as convertir } from '../../apps/web/app/api/v1/cuentas/[id]/agrupadora/route';
import { POST as abrir } from '../../apps/web/app/api/v1/libros/[id]/apertura/route';
import { POST as registrarArqueo } from '../../apps/web/app/api/v1/libros/[id]/arqueos/route';
import { POST as registrarAsiento } from '../../apps/web/app/api/v1/libros/[id]/asientos/route';
import { PUT as configurarBilletera } from '../../apps/web/app/api/v1/libros/[id]/billeteras-mp/route';
import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { PUT as fijarArranque } from '../../apps/web/app/api/v1/libros/[id]/fecha-arranque/route';
import { POST as importarFudoRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo/route';
import { POST as importarMovimientosMp } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/movimientos/route';
import { POST as importarCreditosMpRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/mercado-pago/route';
import { POST as importarCsv } from '../../apps/web/app/api/v1/libros/[id]/importaciones/route';
import { PATCH as cambiarLlave } from '../../apps/web/app/api/v1/libros/[id]/llave-ia/route';
import { GET as verMapa, PUT as guardarMapa } from '../../apps/web/app/api/v1/libros/[id]/mapa/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { GET as pendientes } from '../../apps/web/app/api/v1/libros/[id]/periodos/[mes]/pendientes/route';
import { POST as confirmarPropuestas } from '../../apps/web/app/api/v1/libros/[id]/propuestas/confirmacion/route';
import { POST as descartarAnulacionConsumoInterno } from '../../apps/web/app/api/v1/libros/[id]/propuestas/[propuestaId]/descartar-anulacion-consumo-interno/route';
import { POST as noEsPropina } from '../../apps/web/app/api/v1/libros/[id]/propuestas/[propuestaId]/no-es-propina/route';
import { POST as resolverVentaFudo } from '../../apps/web/app/api/v1/libros/[id]/propuestas/[propuestaId]/resolver-venta-fudo/route';
import { GET as bandeja } from '../../apps/web/app/api/v1/libros/[id]/propuestas/route';
import { PUT as guardarStock } from '../../apps/web/app/api/v1/libros/[id]/stock-inicial/route';
import { POST as confirmarResumenFudo } from '../../apps/web/app/api/v1/libros/[id]/ventas-fudo/resumen/route';
import { PATCH as corregirPropuesta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { POST as credencial } from '../../apps/web/app/api/v1/sujetos/[id]/credenciales/route';
import { PUT as guardarEstructura } from '../../apps/web/app/api/v1/sujetos/[id]/estructura/route';
import { herramientasMcp } from '../../apps/web/app/operaciones';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { ENCABEZADOS_FUDO } from '../../packages/importadores/src/fudo/encabezados';
import { leerFudoGastos, leerFudoMovimientosCaja, leerFudoVentas } from '../../packages/importadores/src/fudo/leer-fudo';
import type { ResumenFudo } from '../../packages/importadores/src/fudo/tipos';
import { comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

const fechaArranque = '2026-11-01';

const estructuraBase = {
  locales: { cantidad: 1, detalle: [] },
  punto_venta: 'fudo',
  quiere_probar_punto_venta: false,
  bancos: ['Banco Norte Ejemplo'],
  billeteras: ['Mercado Pago'],
  billeteras_proveedor: { 'Mercado Pago': 'mercado_pago' },
  tarjetas: [],
  cobros: ['efectivo', 'transferencia', 'mercado_pago_qr', 'mercado_pago_point'],
  ecommerce: [],
  delivery: ['pedidosya'],
};

const TITULO_3_FILAS: (string | number | null)[][] = [
  ['Negocio Ejemplo · Exportación'],
  ['Período de ejemplo'],
  ['Generado automáticamente'],
];

const abrirSesion = () => entrar(`r1b-${randomUUID()}@example.com`, true);

async function crearXlsx(hojas: Record<string, (string | number | Date | null)[][]>): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  for (const [nombre, filas] of Object.entries(hojas)) {
    const ws = wb.addWorksheet(nombre);
    for (const fila of filas) ws.addRow(fila);
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

async function libroR1B(estructura: Record<string, unknown> = estructuraBase) {
  const persona = await abrirSesion();
  await conEstado(vos(solicitud(persona.token, '/cuestionario/vos', 'POST', { nombre: 'Titular Ejemplo' })), 200);
  await conEstado(finanzas(solicitud(persona.token, '/cuestionario/finanzas', 'POST', { lleva_finanzas_personales: false })), 200);
  const { sujeto_id: sujeto, libro_id: libro } = await conEstado(negocio(solicitud(persona.token, '/cuestionario/negocio', 'POST', {
    nombre: 'Negocio Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana', datos_fiscales: 'despues',
  })), 200);
  await conEstado(guardarEstructura(solicitud(persona.token, `/sujetos/${sujeto}/estructura`, 'PUT', { estructura }), contexto(sujeto)), 200);
  await conEstado(guardarMapa(solicitud(persona.token, `/libros/${libro}/mapa`, 'PUT', {}), contexto(libro)), 200);
  await conEstado(fijarArranque(solicitud(persona.token, `/libros/${libro}/fecha-arranque`, 'PUT', { fecha_arranque: fechaArranque }), contexto(libro)), 200);
  return { persona, sujeto: sujeto as string, libro: libro as string };
}

async function cuentaDe(persona: Sesion, libro: string, codigo: string) {
  const lista = await conEstado(listarCuentas(solicitud(persona.token, `/libros/${libro}/cuentas`), contexto(libro)), 200);
  const encontrada = lista.find((c: { codigo: string }) => c.codigo === codigo);
  expect(encontrada, `cuenta ${codigo}`).toBeDefined();
  return encontrada as { id: string; codigo: string; nombre: string; tipo_cuenta: string | null };
}

async function enSql(tx: TransaccionPrueba, operacion: string, datos: object) {
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return respuesta;
}

async function importarResumenFudoEnSql(
  persona: Sesion,
  libro: string,
  formato: 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja',
  resumen: ResumenFudo,
  nombreArchivo: string,
  huellaDigito: string,
) {
  return conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    return enSql(tx, 'importar_fudo', {
      libro_id: libro,
      formato,
      nombre_archivo: nombreArchivo,
      huella: huellaDigito.repeat(64),
      filas: resumen.movimientos.map((m) => ({
        linea: m.linea,
        fecha: m.fecha,
        concepto: m.concepto,
        sentido: m.sentido,
        importe: m.importe.toString(),
        propina: m.propina.toString(),
        medio_pago: m.medioPago,
        tipo_movimiento: m.tipoMovimiento,
        venta_id: m.ventaId,
        canal_origen: m.canalOrigen,
        detalle: {
          ...(m.cliente ? { cliente: m.cliente } : {}),
          ...(m.comentario ? { comentario: m.comentario } : {}),
          ...(m.proveedor ? { proveedor: m.proveedor } : {}),
        },
        requiere_ia: m.requiereIa,
      })),
    });
  }));
}

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

beforeAll(() => prepararMotor());
afterAll(() => liberarMotor());

test('R1-B (#84 B.1, B.2, B.5) · resumen diario desde xlsx de Fudo, consumo interno real, propinas Fudo bloqueadas, cortesía/descuentos, cuenta corriente y controles C9/C13', async () => {
  const { persona, sujeto, libro } = await libroR1B();
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const cajaAdmin = await cuentaDe(persona, libro, '1.1.01.07');
  const qr = await cuentaDe(persona, libro, '1.1.01.06.50');
  const pedidosYa = await cuentaDe(persona, libro, '1.1.01.06.05');
  const ventasSalon = await cuentaDe(persona, libro, '4.1.01');
  const ventasDelivery = await cuentaDe(persona, libro, '4.1.02');
  const propinas = await cuentaDe(persona, libro, '2.1.06.01');
  const publicidad = await cuentaDe(persona, libro, '5.3.09');
  const cmv = await cuentaDe(persona, libro, '5.1.01');

  // Crear clientes: uno único (auto-match) y dos homónimos (no adivina, bloquea C9 hasta asignar).
  const clienteJuan = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'cc_clientes', nombre: 'Juan Perez Ejemplo', moneda: 'ARS',
  }), contexto(libro)), 201);
  const clienteMaria1 = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'cc_clientes', nombre: 'Maria Lopez Ejemplo', moneda: 'ARS',
  }), contexto(libro)), 201);
  await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'cc_clientes', nombre: 'María  López Ejemplo', moneda: 'ARS',
  }), contexto(libro)), 201);

  // Configurar medios de pago, incluido «Marketing» como consumo_interno.
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: caja.id, canal: 'salon',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Mercado Pago QR', tipo_destino: 'cuenta', cuenta_id: qr.id, canal: 'salon',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'PedidosYa', tipo_destino: 'cuenta', cuenta_id: pedidosYa.id, canal: 'delivery',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Cuenta corriente', tipo_destino: 'cuenta_corriente_clientes', canal: 'salon',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Marketing', tipo_destino: 'consumo_interno', canal: 'salon',
  }), contexto(libro)), 200);

  // Archivo xlsx inventado con el formato real de Fudo (3 filas de título + hojas Ventas, Pagos, Propinas).
  const { hojaVentas, hojaPagos, hojaPropinas, ventas: colV, pagos: colP, propinas: colPr } = ENCABEZADOS_FUDO.ventas;
  const xlsxVentas = await crearXlsx({
    [hojaVentas]: [
      ...TITULO_3_FILAS,
      [colV.id, colV.fecha, colV.estado, colV.cliente, colV.medioPago, colV.total, colV.tipoVenta, colV.origen],
      // Día 08/11: medio nuevo sin asignar -> control negativo C13.
      ['V-08', '08/11/2026', 'Cerrada', '', 'Medio Pendiente Ejemplo', '1.000,00', 'Local', ''],
      // Día 09/11: cuenta corriente con homónimo -> control negativo C9.
      ['V-09', '09/11/2026', 'Cerrada', 'Maria Lopez Ejemplo', 'Cuenta corriente', '700,00', 'Local', ''],
      // Día 10/11: salón efectivo, QR, descuento por neto (800), cortesía (0), delivery PedidosYa, cuenta corriente única y «Marketing» consumo interno.
      ['V-10A', '10/11/2026', 'Cerrada', '', 'Efectivo', '1.000,00', 'Local', ''],
      ['V-10B', '10/11/2026', 'Cerrada', '', 'Mercado Pago QR', '2.000,00', 'Local', ''],
      ['V-10D', '10/11/2026', 'Cerrada', '', 'Efectivo', '800,00', 'Local', ''],
      ['V-10CORT', '10/11/2026', 'Cerrada', '', 'Efectivo', '0,00', 'Local', ''],
      ['V-10C', '10/11/2026', 'Cerrada', '', 'PedidosYa', '800,00', 'Delivery', ''],
      ['V-10CC', '10/11/2026', 'Cerrada', 'Juan Perez Ejemplo', 'Cuenta corriente', '500,00', 'Local', ''],
      ['V-10MKT', '10/11/2026', 'Cerrada', '', 'Marketing', '18.000,00', 'Local', ''],
      // Día 11/11: venta con propina en hoja Propinas de Fudo -> va a revisión, bloquea resumen (Experto B1).
      ['V-11PROP', '11/11/2026', 'Cerrada', '', 'Mercado Pago QR', '2.000,00', 'Local', ''],
    ],
    [hojaPagos]: [
      [colP.ventaId, colP.fecha, colP.medioPago, colP.importe, colP.cliente, colP.cancelado],
      ['V-08', '08/11/2026 10:15', 'Medio Pendiente Ejemplo', '1.000,00', '', 'No'],
      ['V-09', '09/11/2026 11:20', 'Cuenta corriente', '700,00', 'Maria Lopez Ejemplo', 'No'],
      ['V-10A', '10/11/2026 12:30', 'Efectivo', '1.000,00', '', 'No'],
      ['V-10B', '10/11/2026 13:20', 'Mercado Pago QR', '2.000,00', '', 'No'],
      ['V-10D', '10/11/2026 13:45', 'Efectivo', '800,00', '', 'No'],
      ['V-10CORT', '10/11/2026 13:55', 'Efectivo', '0,00', '', 'No'],
      ['V-10C', '10/11/2026 14:15', 'PedidosYa', '800,00', '', 'No'],
      ['V-10CC', '10/11/2026 15:15', 'Cuenta corriente', '500,00', 'Juan Perez Ejemplo', 'No'],
      ['V-10MKT', '10/11/2026 16:15', 'Marketing', '18.000,00', '', 'No'],
      ['V-11PROP', '11/11/2026 12:20', 'Mercado Pago QR', '2.000,00', '', 'No'],
    ],
    [hojaPropinas]: [
      [colPr.ventaId, colPr.valor, colPr.cancelada, colPr.creadoPor],
      ['V-11PROP', '150,00', 'No', 'Camarero Ejemplo'],
    ],
  });

  const leido = await leerFudoVentas(xlsxVentas);
  // Cortesía de $0 no genera fila de venta.
  expect(leido.movimientos.some((f) => f.ventaId === 'V-10CORT')).toBe(false);
  await importarResumenFudoEnSql(persona, libro, 'fudo_ventas', leido, 'ventas-noviembre-ejemplo.xlsx', '1');

  // También importamos una anulación el 10/11 por $200 en efectivo (R1.6).
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'anulacion-ejemplo.xlsx', huella: 'a'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-10', concepto: 'Anulación efectivo mismo día', sentido: 'salida',
        importe: '20000', propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'anulacion',
        venta_id: 'V-10ANU', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
      }],
    });
  }));

  // Control negativo C13: día 08/11 tiene medio pendiente -> 409 con constraint propuestas_medio_pago_asignado.
  await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-08' }),
    contexto(libro),
  ), 409);
  const comprobarC13 = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-08' })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_medio_pago_asignado' });
  };
  await enTransaccionDePrueba(comprobarC13);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)',
      "    if v_medio.estado = 'pendiente' then",
      '    if false then');
    await expect(comprobarC13(tx)).rejects.toThrow(/to match object/);
  });

  // Control negativo C9: día 09/11 tiene cuenta corriente con homónimo (sin persona elegida) -> 409; tras PATCH cliente_cuenta_id -> 200.
  await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-09' }),
    contexto(libro),
  ), 409);
  const pendAntesCc = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const propMaria = pendAntesCc.find((p: { fecha: string }) => p.fecha === '2026-11-09');
  expect(propMaria).toBeDefined();
  await conEstado(corregirPropuesta(
    solicitud(persona.token, `/propuestas/${propMaria.id}`, 'PATCH', { cliente_cuenta_id: clienteMaria1.id }),
    contexto(propMaria.id),
  ), 200);
  const resumen09 = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-09' }),
    contexto(libro),
  ), 200);
  expect(resumen09.asiento_id).toBeTruthy();

  // Bloqueo 1 (Experto B1 / Revisor B-a): día 11/11 tiene venta con propina en Fudo ->
  // 1) 409 antes de resolver (sin asientos y 0 en 2.1.06.01), con control negativo;
  // 2) persona resuelve vía PATCH { aprobar_revision_propina: true } (conserva fudo_propina y deja auditoría G7);
  // 3) resumen del 11/11 da 200 con Debe QR 200000 / Haber Ventas salón 200000 y saldo 0 en 2.1.06.01.
  await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-11' }),
    contexto(libro),
  ), 409);
  const comprobarPropinaFudoBloquea = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-11' })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_fudo_propina_en_revision' });
  };
  await enTransaccionDePrueba(comprobarPropinaFudoBloquea);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)',
      '    if finperz_privado.propina_fudo_frena(v_prop) then',
      '    if false then');
    await expect(comprobarPropinaFudoBloquea(tx)).rejects.toThrow('promise resolved');
  });

  const pend11 = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const propPropina11 = pend11.find((p: { fecha: string }) => p.fecha === '2026-11-11');
  expect(propPropina11).toBeDefined();

  // Control negativo G7 para aprobar_revision_propina antes de aplicarlo realmente.
  const comprobarAudPropinaRev = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'corregir_propuesta', { propuesta_id: propPropina11.id, aprobar_revision_propina: true });
    const aud = await tx<{ id: string }[]>`
      select id::text from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'corregir_propuesta'
        and detalle->>'propuesta_id' = ${propPropina11.id} and detalle->>'aprobar_revision_propina' = 'true'`;
    expect(aud).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAudPropinaRev);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)',
      `    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
      'propuesta_id', p_propuesta,
      'aprobar_revision_propina', true,
      'fudo_propina', v_propuesta.fudo_propina::text));`,
      '    perform 1;');
    await expect(comprobarAudPropinaRev(tx)).rejects.toThrow(/length of 1/);
  });

  // Control negativo k45 (Arquitecto): `corregir_propuesta` rechaza con 42501 (`propuestas_fudo_propina_solo_persona`)
  // si un actor no-persona intenta aprobar una propina Fudo (llamada directa a finperz_privado para no quedar tapado por ejecutar_comando).
  const { id: credPropina } = await conEstado(credencial(solicitud(persona.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Propina Fudo', segundo_factor: persona.segundoFactor(),
  }), contexto(sujeto)), 201);
  const comprobarK45PropinaSoloPersona = async (tx: TransaccionPrueba) => {
    const claimsIa = JSON.stringify({ sub: persona.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'ia', canal: 'mcp', credencial_id: credPropina });
    await tx`select set_config('request.jwt.claims', ${claimsIa}, true)`;
    await expect(tx.savepoint((sp) => sp`
      select finperz_privado.corregir_propuesta(${propPropina11.id}::uuid, null, null, null, null, true)`))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propuestas_fudo_propina_solo_persona' });
  };
  await enTransaccionDePrueba(comprobarK45PropinaSoloPersona);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)',
      `  if coalesce(p_aprobar_revision_propina, false) then
    if v_contexto.actor_tipo <> 'persona' then`,
      `  if coalesce(p_aprobar_revision_propina, false) then
    if false then`);
    await expect(comprobarK45PropinaSoloPersona(tx)).rejects.toThrow('promise resolved');
  });

  // Resolver la revisión de la propina Fudo y confirmar el resumen del 11/11 -> 200 sin propinas en el asiento.
  const resuelta11 = await conEstado(corregirPropuesta(
    solicitud(persona.token, `/propuestas/${propPropina11.id}`, 'PATCH', { aprobar_revision_propina: true }),
    contexto(propPropina11.id),
  ), 200);
  expect(resuelta11).toMatchObject({ id: propPropina11.id, propina_fudo_revisada: true, fudo_propina: '15000' });

  const resumen11 = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-11' }),
    contexto(libro),
  ), 200);
  expect(resumen11.asiento_id).toBeTruthy();
  await conPostgres(async (bd) => {
    const [p11] = await bd<{ fudo_propina: string; requiere_ia: boolean }[]>`
      select fudo_propina::text, requiere_ia from public.propuestas where id = ${propPropina11.id}`;
    expect(p11).toEqual({ fudo_propina: '15000', requiere_ia: false });
    const renglones11 = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${resumen11.asiento_id} order by orden`;
    expect(renglones11).toEqual([
      { cuenta_id: qr.id, debe: '200000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '200000' },
    ]);
    const [{ saldo }] = await bd<{ saldo: string }[]>`
      select coalesce(sum(haber - debe), 0)::text as saldo from public.renglones where cuenta_id = ${propinas.id}`;
    expect(saldo).toBe('0');
  });

  // Bloqueo B-c (Revisor): una venta «Eliminada» (requiere_ia = true) que además trae propina en Fudo
  // NO puede asentarse al aprobar la revisión de propina: aprobar_revision_propina deja requiere_ia = true
  // y el resumen sigue dando 409 (propuestas_fudo_requiere_revision), con control negativo.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'eliminada-propina-ejemplo.xlsx', huella: '8'.repeat(64),
      filas: [
        {
          linea: 2, fecha: '2026-11-14', concepto: 'Venta eliminada con propina', sentido: 'entrada',
          importe: '300000', propina: '10000', medio_pago: 'QR', tipo_movimiento: 'venta',
          venta_id: 'V-14ELIM', canal_origen: 'Salón', detalle: { estado: 'Eliminada' }, requiere_ia: true,
        },
        {
          linea: 3, fecha: '2026-11-14', concepto: 'Venta normal sin propina 14', sentido: 'entrada',
          importe: '100000', propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'venta',
          venta_id: 'V-14NORM', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
      ],
    });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_gastos', nombre_archivo: 'gasto-bd-ejemplo.xlsx', huella: '9'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-14', concepto: 'Gasto insumos B-d', sentido: 'salida',
        importe: '15000', propina: '0', medio_pago: null, tipo_movimiento: 'gasto',
        venta_id: 'G-14', canal_origen: null, detalle: {}, requiere_ia: false,
      }],
    });
  }));
  const pend14 = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const propElim14 = pend14.find((p: { concepto: string }) => p.concepto === 'Venta eliminada con propina');
  const propSinPropina14 = pend14.find((p: { concepto: string }) => p.concepto === 'Venta normal sin propina 14');
  const propGasto14 = pend14.find((p: { concepto: string }) => p.concepto === 'Gasto insumos B-d');
  expect(propElim14).toBeDefined();
  expect(propSinPropina14).toBeDefined();
  expect(propGasto14).toBeDefined();

  // Control negativo B-c: aprobar_revision_propina mantiene requiere_ia = true.
  // Con la regla de no trabar el día, el resumen del 14/11 asienta solo V-14NORM y deja V-14ELIM pendiente (asiento_id null),
  // y una segunda corrida del resumen sobre ese día da 409 (propuestas_fudo_requiere_revision).
  const comprobarEliminadaSigueBloqueada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'corregir_propuesta', { propuesta_id: propElim14.id, aprobar_revision_propina: true });
    const [estado] = await tx<{ requiere_ia: boolean }[]>`
      select requiere_ia from public.propuestas where id = ${propElim14.id}`;
    expect(estado.requiere_ia).toBe(true);
    const res14 = await enSql(tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-14' });
    expect(res14).toMatchObject({ propuestas: 1, pendientes_revision: 1 });
    const [despues] = await tx<{ asiento_id: string | null; requiere_ia: boolean }[]>`
      select asiento_id::text, requiere_ia from public.propuestas where id = ${propElim14.id}`;
    expect(despues).toEqual({ asiento_id: null, requiere_ia: true });
    await expect(tx.savepoint((sp) => enSql(sp, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-14' })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_fudo_requiere_revision' });
  };
  await enTransaccionDePrueba(comprobarEliminadaSigueBloqueada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)',
      "      set fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || jsonb_build_object('propina_fudo_revisada', true),",
      "      set requiere_ia = false, fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || jsonb_build_object('propina_fudo_revisada', true),");
    await expect(comprobarEliminadaSigueBloqueada(tx)).rejects.toThrow(/expected false to be true/);
  });

  // Control negativo B-d #1 (:2139): aprobar_revision_propina rechaza con FZ409 (propuestas_fudo_propina_sin_revision)
  // tanto sobre una venta sin propina como sobre un gasto; si se quita la guarda, pasa.
  const comprobarSoloConPropina = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'corregir_propuesta', { propuesta_id: propSinPropina14.id, aprobar_revision_propina: true })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_fudo_propina_sin_revision' });
    await expect(tx.savepoint((sp) => enSql(sp, 'corregir_propuesta', { propuesta_id: propGasto14.id, aprobar_revision_propina: true })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_fudo_propina_sin_revision' });
  };
  await enTransaccionDePrueba(comprobarSoloConPropina);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)',
      "    if v_propuesta.fudo_tipo not in ('venta', 'anulacion') or coalesce(v_propuesta.fudo_propina, 0) <= 0 then",
      '    if false then');
    await expect(comprobarSoloConPropina(tx)).rejects.toThrow('promise resolved');
  });

  // Un día sin movimientos no genera asiento.
  const diaVacio = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-12' }),
    contexto(libro),
  ), 200);
  expect(diaVacio).toMatchObject({ asiento_id: null, propuestas: 0 });

  // Día 10/11: resumen diario genera UN solo asiento cuadrado; «Marketing» NO entra en ventas (4.1.0x) y no hay propina de Fudo.
  const resumen10 = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-10' }),
    contexto(libro),
  ), 200);
  expect(resumen10.asiento_id).toBeTruthy();
  expect(resumen10.propuestas).toBe(6);

  await conPostgres(async (bd) => {
    const renglones = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${resumen10.asiento_id} order by orden`;
    // Efectivo neto = 100000 + 80000 (descuento neto) - 20000 (anulación) = 160000; QR = 200000; PedidosYa = 80000; Cliente = 50000.
    // Ventas salón = 160000 + 200000 + 50000 = 410000 (sin Marketing y sin propinas); Ventas delivery = 80000.
    expect(renglones).toEqual(expect.arrayContaining([
      { cuenta_id: caja.id, debe: '160000', haber: '0' },
      { cuenta_id: qr.id, debe: '200000', haber: '0' },
      { cuenta_id: pedidosYa.id, debe: '80000', haber: '0' },
      { cuenta_id: clienteJuan.id, debe: '50000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '410000' },
      { cuenta_id: ventasDelivery.id, debe: '0', haber: '80000' },
    ]));
    expect(renglones.some((r) => r.cuenta_id === propinas.id)).toBe(false);
  });

  // Consumo interno «Marketing» llegó desde el xlsx de Fudo como fudo_tipo='consumo_interno':
  // sin costo da 409; al cargar costo genera Debe publicidad / Haber CMV.
  const pendientesLista = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const marketing = pendientesLista.find((p: { fudo_tipo?: string }) => p.fudo_tipo === 'consumo_interno');
  expect(marketing).toBeDefined();

  await conEstado(confirmarPropuestas(
    solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', { propuestas: [marketing.id] }),
    contexto(libro),
  ), 409);

  await conEstado(corregirPropuesta(
    solicitud(persona.token, `/propuestas/${marketing.id}`, 'PATCH', { costo_centavos: '630000' }),
    contexto(marketing.id),
  ), 200);
  const confMkt = await conEstado(confirmarPropuestas(
    solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', { propuestas: [marketing.id] }),
    contexto(libro),
  ), 201);
  await conPostgres(async (bd) => {
    const renglones = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${confMkt.asientos[0].asiento_id} order by orden`;
    expect(renglones).toEqual([
      { cuenta_id: publicidad.id, debe: '630000', haber: '0' },
      { cuenta_id: cmv.id, debe: '0', haber: '630000' },
    ]);
  });

  // Cuando el cliente paga su cuenta corriente, Caja contra la subcuenta del cliente cancela su saldo.
  await conEstado(registrarAsiento(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha: '2026-11-11', tipo: 'manual', motivo: 'Cobro cuenta corriente Juan Perez Ejemplo',
    renglones: [
      { cuenta_id: cajaAdmin.id, debe: '500' },
      { cuenta_id: clienteJuan.id, haber: '500' },
    ],
  }), contexto(libro)), 201);
  await conPostgres(async (bd) => {
    const [{ saldo }] = await bd<{ saldo: string }[]>`
      select coalesce(sum(debe - haber), 0)::text as saldo from public.renglones where cuenta_id = ${clienteJuan.id}`;
    expect(saldo).toBe('0');
  });

  // Descarte neto_cero_del_dia: venta + anulación por el mismo monto el 2026-11-13 descarta ambas sin asiento y deja auditoría (G7).
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'neto-cero.xlsx', huella: 'e'.repeat(64),
      filas: [
        {
          linea: 2, fecha: '2026-11-13', concepto: 'Venta efectivo empatada', sentido: 'entrada',
          importe: '30000', propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'venta',
          venta_id: 'V-13A', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
        {
          linea: 3, fecha: '2026-11-13', concepto: 'Anulación efectivo empatada', sentido: 'salida',
          importe: '30000', propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'anulacion',
          venta_id: 'V-13B', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
      ],
    });
  }));
  const netoCero = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-13' }),
    contexto(libro),
  ), 200);
  expect(netoCero).toMatchObject({ asiento_id: null, propuestas: 2 });
  await conPostgres(async (bd) => {
    const aud = await bd<{ detalle: Record<string, unknown> }[]>`
      select detalle from public.auditoria
      where accion = 'confirmar_resumen_ventas_fudo'
        and detalle->>'libro_id' = ${libro}
        and detalle->>'fecha' = '2026-11-13'`;
    expect(aud).toHaveLength(1);
    expect(aud[0].detalle).toMatchObject({ descartadas: true, motivo_descarte: 'neto_cero_del_dia' });
  });
}, 15_000);

test('R1-B (#84 B.3 y B.4) · gastos de caja, retiro/aporte del titular, depósito, adelanto al personal y reparto de propinas con control negativo', async () => {
  const { persona, libro } = await libroR1B();
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const propinas = await cuentaDe(persona, libro, '2.1.06.01');
  const retiros = await cuentaDe(persona, libro, '3.1.02.01');
  const adelantos = await cuentaDe(persona, libro, '1.1.05.01');
  const cmv = await cuentaDe(persona, libro, '5.1.01');
  const publicidad = await cuentaDe(persona, libro, '5.3.09');

  // Crear una cuenta bancaria real para el depósito y reglas aprobadas de bandeja (incluida «sueldos» para probar que propina gana).
  const rubroBancos = await cuentaDe(persona, libro, '1.1.01.03');
  let bancoId = '';
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`reset role`;
    const [{ id: bId }] = await tx<{ id: string }[]>`
      insert into public.cuentas (libro_id, codigo, nombre, tipo, naturaleza, padre_id, codigo_padre, moneda)
      values (${libro}, '1.1.01.03.50', 'Banco Norte Ejemplo', 'activo', 'deudora', ${rubroBancos.id}, '1.1.01.03', 'ARS')
      returning id`;
    bancoId = bId;
    await tx`insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por) values
      (${libro}, 'insumos', ${cmv.id}, ${persona.id}),
      (${libro}, 'sueldos', ${publicidad.id}, ${persona.id}),
      (${libro}, 'retiro titular', ${retiros.id}, ${persona.id}),
      (${libro}, 'aporte titular', ${retiros.id}, ${persona.id}),
      (${libro}, 'deposito banco', ${bancoId}, ${persona.id})`;
  }));

  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: caja.id, canal: 'salon',
  }), contexto(libro)), 200);

  // B.3: Gasto de caja desde xlsx real de Fudo.
  const { hojaGastos, hojaPagos: hojaPagosG, gastos: colG, pagos: colPG } = ENCABEZADOS_FUDO.gastos;
  const xlsxGastos = await crearXlsx({
    [hojaGastos]: [
      ...TITULO_3_FILAS,
      [colG.id, colG.fecha, colG.proveedor, colG.categoria, colG.comentario, colG.estadoPago, colG.importe, colG.cancelado],
      ['G-1', '10/11/2026', 'Verdulería Ejemplo', 'Insumos', 'Compra insumos diarios', 'Pagado', '1.500,00', 'No'],
    ],
    [hojaPagosG]: [
      ['Resumen de pagos'],
      [colPG.gastoId, colPG.pagoId, colPG.fecha, colPG.importe, colPG.medioPago, colPG.deCaja, colPG.caja, colPG.cancelado],
      ['G-1', 'PG-1', '10/11/2026', '1.500,00', 'Efectivo', 'Si', 'Caja Principal', 'No'],
    ],
  });
  const leidoGastos = await leerFudoGastos(xlsxGastos);
  await importarResumenFudoEnSql(persona, libro, 'fudo_gastos', leidoGastos, 'gastos-ejemplo.xlsx', '9');

  // B.4: Movimientos de caja desde xlsx real de Fudo (retiro, aporte, depósito, adelanto, reparto propinas con tilde y regla «sueldos», y egreso sin comentario).
  const { hoja: hojaMovs, columnas: colM } = ENCABEZADOS_FUDO.movimientosCaja;
  const xlsxMovs = await crearXlsx({
    [hojaMovs]: [
      ...TITULO_3_FILAS,
      [colM.id, colM.fecha, colM.caja, colM.tipo, colM.importe, colM.comentario, colM.cancelado],
      ['M-1', '10/11/2026', 'Caja Principal', 'Egreso', '5.000,00', 'Retiro titular semana', 'No'],
      ['M-2', '10/11/2026', 'Caja Principal', 'Ingreso', '3.000,00', 'Aporte titular cambio', 'No'],
      ['M-3', '10/11/2026', 'Caja Principal', 'Egreso', '8.000,00', 'Deposito banco sucursal', 'No'],
      ['M-4', '10/11/2026', 'Caja Principal', 'Egreso', '2.000,00', 'Adelanto mozo ejemplo', 'No'],
      ['M-5', '10/11/2026', 'Caja Principal', 'Egreso', '1.500,00', 'Reparto Propína sueldos viernes', 'No'],
      ['M-6', '10/11/2026', 'Caja Principal', 'Egreso', '900,00', '', 'No'],
    ],
  });
  const leidoMovs = await leerFudoMovimientosCaja(xlsxMovs);
  await importarResumenFudoEnSql(persona, libro, 'fudo_movimientos_caja', leidoMovs, 'movs-caja-ejemplo.xlsx', '8');

  const lista = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const propGasto = lista.find((p: { concepto: string }) => p.concepto.toLowerCase().includes('insumos'));
  const propRetiro = lista.find((p: { concepto: string }) => p.concepto.toLowerCase().includes('retiro titular'));
  const propAporte = lista.find((p: { concepto: string }) => p.concepto.toLowerCase().includes('aporte titular'));
  const propDeposito = lista.find((p: { concepto: string }) => p.concepto.toLowerCase().includes('deposito banco'));
  const propAdelanto = lista.find((p: { concepto: string }) => p.concepto.toLowerCase().includes('adelanto'));
  const propReparto = lista.find((p: { concepto: string }) => p.concepto.toLowerCase().includes('propína'));
  const propSinComentario = lista.find((p: { importe_centavos: string }) => p.importe_centavos === '90000');

  expect(propGasto?.contrapartida_id).toBe(cmv.id);
  expect(propRetiro?.contrapartida_id).toBe(retiros.id);
  expect(propAporte?.contrapartida_id).toBe(retiros.id);
  expect(propDeposito?.contrapartida_id).toBe(bancoId);
  expect(propAdelanto?.contrapartida_id).toBe(adelantos.id);
  // Reparto de propinas gana sobre la regla genérica «sueldos» (Debe propinas / Haber caja).
  expect(propReparto?.contrapartida_id).toBe(propinas.id);
  // Control negativo: egreso sin comentario queda sin cuenta y requiere revisión.
  expect(propSinComentario?.contrapartida_id).toBeNull();
  expect(propSinComentario?.requiere_ia).toBe(true);

  const conf = await conEstado(confirmarPropuestas(
    solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', {
      propuestas: [propGasto.id, propRetiro.id, propAporte.id, propDeposito.id, propAdelanto.id, propReparto.id],
    }),
    contexto(libro),
  ), 201);
  expect(conf.asientos).toHaveLength(6);

  // Verificar asiento de reparto de propinas: Debe 2.1.06.01 Propinas / Haber 1.1.01.01 Caja.
  const asientoReparto = conf.asientos.find((a: { propuesta_id: string }) => a.propuesta_id === propReparto.id);
  await conPostgres(async (bd) => {
    const renglones = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${asientoReparto.asiento_id} order by orden`;
    expect(renglones).toEqual([
      { cuenta_id: propinas.id, debe: '150000', haber: '0' },
      { cuenta_id: caja.id, debe: '0', haber: '150000' },
    ]);
  });
});

test('R1-B (#84 B.6, R1.5) · arqueo de caja exige motivo ante diferencia, bloquea IA con diferencia y registra contra Diferencias de caja, con control negativo', async () => {
  // Este caso aísla la regla del arqueo contra el libro; cierre-fudo.test.ts cubre la otra comparación.
  const { persona, sujeto, libro } = await libroR1B({ ...estructuraBase, punto_venta: null });
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const ventas = await cuentaDe(persona, libro, '4.1.01');
  const diferencias = await cuentaDe(persona, libro, '5.6.01');

  await conEstado(registrarAsiento(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha: '2026-11-05', tipo: 'manual', motivo: 'Venta efectivo ejemplo',
    renglones: [{ cuenta_id: caja.id, debe: '1000' }, { cuenta_id: ventas.id, haber: '1000' }],
  }), contexto(libro)), 201);

  // Arqueo exacto: diferencia 0, sin asiento.
  const exacto = await conEstado(registrarArqueo(solicitud(persona.token, `/libros/${libro}/arqueos`, 'POST', {
    fecha: '2026-11-05', saldo_contado_centavos: '100000',
  }), contexto(libro)), 201);
  expect(exacto).toMatchObject({ diferencia_centavos: '0', asiento_id: null });

  // Faltante sin motivo -> 400 (R1.5).
  await conEstado(registrarArqueo(solicitud(persona.token, `/libros/${libro}/arqueos`, 'POST', {
    fecha: '2026-11-05', saldo_contado_centavos: '95000',
  }), contexto(libro)), 400);

  // La IA no puede registrar un arqueo con diferencia (Experto mejora 5).
  const { id: credId } = await conEstado(credencial(solicitud(persona.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Arqueo', segundo_factor: persona.segundoFactor(),
  }), contexto(sujeto)), 201);
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: credId });
    await expect(tx.savepoint((sp) => enSql(sp, 'registrar_arqueo_caja', {
      libro_id: libro, fecha: '2026-11-05', saldo_contado_centavos: '95000', motivo: 'Intento IA',
    }))).rejects.toMatchObject({ code: '42501' });
  });

  // Control negativo: quitar el chequeo de motivo en registrar_arqueo_caja hace pasar el arqueo sin motivo.
  const comprobarMotivo = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'registrar_arqueo_caja', {
      libro_id: libro, fecha: '2026-11-05', saldo_contado_centavos: '95000',
    }))).rejects.toMatchObject({ code: 'FZ400', constraint_name: 'arqueo_caja_motivo_obligatorio' });
  };
  await enTransaccionDePrueba(comprobarMotivo);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.registrar_arqueo_caja(uuid,jsonb)',
      'if v_motivo is null or length(v_motivo) > 300 then',
      'if false then');
    await tx`alter table public.arqueos_caja drop constraint arqueos_caja_check`;
    await expect(comprobarMotivo(tx)).rejects.toThrow('promise resolved');
  });

  // Faltante con motivo -> Debe Diferencias de caja / Haber Caja + fila de auditoría G7 (con control negativo).
  const conMotivo = await conEstado(registrarArqueo(solicitud(persona.token, `/libros/${libro}/arqueos`, 'POST', {
    fecha: '2026-11-05', saldo_contado_centavos: '95000', motivo: 'Vuelto mal entregado turno tarde',
  }), contexto(libro)), 201);
  expect(conMotivo.diferencia_centavos).toBe('-5000');
  await conPostgres(async (bd) => {
    const renglones = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${conMotivo.asiento_id} order by orden`;
    expect(renglones).toEqual([
      { cuenta_id: diferencias.id, debe: '5000', haber: '0' },
      { cuenta_id: caja.id, debe: '0', haber: '5000' },
    ]);
    const aud = await bd<{ accion: string; detalle: Record<string, unknown> }[]>`
      select accion, detalle from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'registrar_arqueo_caja' and detalle->>'arqueo_id' = ${conMotivo.id}`;
    expect(aud).toHaveLength(1);
    expect(aud[0].detalle).toMatchObject({ libro_id: libro, fecha: '2026-11-05', diferencia_centavos: '-5000' });
  });

  // Control negativo G7 del arqueo: si se quita finperz_privado.auditar de registrar_arqueo_caja, la prueba da rojo.
  const comprobarAuditoriaArqueo = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const res = await enSql(tx, 'registrar_arqueo_caja', {
      libro_id: libro, fecha: '2026-11-06', saldo_contado_centavos: '95000',
    });
    const aud = await tx<{ id: string }[]>`
      select id::text from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'registrar_arqueo_caja' and detalle->>'arqueo_id' = ${String(res.id)}`;
    expect(aud).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAuditoriaArqueo);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.registrar_arqueo_caja(uuid,jsonb)',
      `  perform finperz_privado.auditar(v_libro.sujeto_id, 'registrar_arqueo_caja', jsonb_build_object(
    'libro_id', p_libro, 'arqueo_id', v_arqueo_id, 'fecha', v_fecha::text,
    'saldo_libro_centavos', v_saldo_libro::text, 'saldo_contado_centavos', v_contado::text,
    'diferencia_centavos', v_diferencia::text, 'asiento_id', v_asiento.id));`,
      '  perform 1;');
    await expect(comprobarAuditoriaArqueo(tx)).rejects.toThrow(/length of 1/);
  });

  // Control negativo k38 (Arquitecto): `registrar_arqueo_caja` rechaza con FZ403 (`arqueo_diferencia_solo_persona`)
  // si un actor no-persona intenta registrar un arqueo con diferencia (llamada directa a finperz_privado).
  const comprobarK38ArqueoSoloPersona = async (tx: TransaccionPrueba) => {
    const claimsIa = JSON.stringify({ sub: persona.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'ia', canal: 'mcp', credencial_id: credId });
    await tx`select set_config('request.jwt.claims', ${claimsIa}, true)`;
    const datosArqueo = { fecha: '2026-11-06', saldo_contado_centavos: '90000', motivo: 'Intento IA' };
    await expect(tx.savepoint((sp) => sp`
      select finperz_privado.registrar_arqueo_caja(${libro}::uuid, ${sp.json(datosArqueo)})`))
      .rejects.toMatchObject({ code: 'FZ403', constraint_name: 'arqueo_diferencia_solo_persona' });
  };
  await enTransaccionDePrueba(comprobarK38ArqueoSoloPersona);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.registrar_arqueo_caja(uuid,jsonb)',
      `  if v_diferencia <> 0 then
    if v_contexto.actor_tipo <> 'persona' then`,
      `  if v_diferencia <> 0 then
    if false then`);
    await expect(comprobarK38ArqueoSoloPersona(tx)).rejects.toThrow(/to match object/);
  });
});

test('R1-B (#86 criterios 6 y 14) · importar_creditos_mp oculta en R1 y CSV genérico bloqueado en Bancos y plataformas / billetera_mp / a acreditar, permitido en banco real, con control C11', async () => {
  const { persona, libro } = await libroR1B();
  const baseBancos = await cuentaDe(persona, libro, '1.1.01.03');
  const parMp = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Local Ejemplo', moneda: 'ARS', cobra_qr_point: true,
  }), contexto(libro)), 201);
  const caja = await cuentaDe(persona, libro, '1.1.01.01');

  // Criterio 6: ruta HTTP responde 404, no aparece en herramientasMcp, y ejecutar_comando rechaza con FZ409.
  expect(Object.hasOwn(herramientasMcp, 'importar_creditos_mp')).toBe(false);
  await conEstado(importarCreditosMpRuta(), 404);

  const comprobarBloqueoCreditos = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_creditos_mp', { libro_id: libro, filas: [] })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'importar_creditos_mp_deshabilitado_r1' });
  };
  await enTransaccionDePrueba(comprobarBloqueoCreditos);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
      "if p_operacion = 'importar_creditos_mp' then",
      'if false then');
    await expect(comprobarBloqueoCreditos(tx)).rejects.toThrow(/FZ409|importar_creditos_mp_deshabilitado_r1/);
  });

  // Criterio 14: CSV genérico rechaza billetera MP (disponible y a acreditar) y el rubro 1.1.01.03 (rol bancos_plataformas).
  const csv = 'fecha;concepto;importe\n10/11/2026;Movimiento ejemplo;100\nfin;1;100\n';
  await conEstado(importarCsv(solicitud(persona.token, `/libros/${libro}/importaciones`, 'POST', {
    formato: 'csv_generico', cuenta_id: parMp.cuenta_disponible.id, nombre_archivo: 'mp.csv', contenido: csv,
  }), contexto(libro)), 409);
  await conEstado(importarCsv(solicitud(persona.token, `/libros/${libro}/importaciones`, 'POST', {
    formato: 'csv_generico', cuenta_id: parMp.cuenta_acreditar.id, nombre_archivo: 'mp-acreditar.csv', contenido: csv,
  }), contexto(libro)), 409);

  // Control negativo C11: en un libro donde 1.1.01.03 todavía es imputable (rol bancos_plataformas, sin tipo_cuenta),
  // el CSV genérico tiene que dar 409; si se quita el chequeo de rol bancos_plataformas, entra.
  const libroSinSubcuentas = await libroR1B();
  const baseSinSub = await cuentaDe(libroSinSubcuentas.persona, libroSinSubcuentas.libro, '1.1.01.03');
  await conEstado(importarCsv(solicitud(libroSinSubcuentas.persona.token, `/libros/${libroSinSubcuentas.libro}/importaciones`, 'POST', {
    formato: 'csv_generico', cuenta_id: baseSinSub.id, nombre_archivo: 'rubro.csv', contenido: csv,
  }), contexto(libroSinSubcuentas.libro)), 409);

  const comprobarBloqueoRolBancos = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, libroSinSubcuentas.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'importar_archivo', {
      libro_id: libroSinSubcuentas.libro, formato: 'csv_generico', cuenta_id: baseSinSub.id,
      nombre_archivo: 'rubro.csv', huella: '3'.repeat(64),
      filas: [{ linea: 2, fecha: '2026-11-10', concepto: 'Liquidacion', sentido: 'entrada', importe: '10000' }],
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'csv_generico_billetera_mp_bloqueado' });
  };
  await enTransaccionDePrueba(comprobarBloqueoRolBancos);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_csv(uuid,jsonb)',
      "v_cuenta_origen.rol = 'bancos_plataformas'",
      'false');
    await expect(comprobarBloqueoRolBancos(tx)).rejects.toThrow('promise resolved');
  });

  // Con un banco real (subcuenta bajo 1.1.01.03 sin billetera_mp) y con Caja el CSV genérico sigue funcionando (201).
  let bancoRealId = '';
  await conPostgres(async (bd) => {
    const [{ id }] = await bd<{ id: string }[]>`
      insert into public.cuentas (libro_id, codigo, nombre, tipo, naturaleza, padre_id, codigo_padre, moneda)
      values (${libro}, '1.1.01.03.70', 'Banco Real Ejemplo', 'activo', 'deudora', ${baseBancos.id}, '1.1.01.03', 'ARS')
      returning id`;
    bancoRealId = id;
  });
  expect(baseBancos.codigo).toBe('1.1.01.03');
  await conEstado(importarCsv(solicitud(persona.token, `/libros/${libro}/importaciones`, 'POST', {
    formato: 'csv_generico', cuenta_id: bancoRealId, nombre_archivo: 'banco.csv', contenido: csv,
  }), contexto(libro)), 201);
  await conEstado(importarCsv(solicitud(persona.token, `/libros/${libro}/importaciones`, 'POST', {
    formato: 'csv_generico', cuenta_id: caja.id, nombre_archivo: 'caja.csv', contenido: csv,
  }), contexto(libro)), 201);
});

test('R1-B (#86 criterios 1-5, 9-13, 15-17) · importador MP: traspasos 1-a-1, traspasos ambiguos (P3), cruce Fudo (C8), filtro tipo (C3), IA 403, no es propina y bloqueo PATCH cliente / confirmar otra cuenta (C5)', async () => {
  const { persona, sujeto, libro } = await libroR1B();
  const propinas = await cuentaDe(persona, libro, '2.1.06.01');
  const retiros = await cuentaDe(persona, libro, '3.1.02.01');
  const caja = await cuentaDe(persona, libro, '1.1.01.01');

  const par1 = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'Billetera Uno', moneda: 'ARS', cobra_qr_point: true,
  }), contexto(libro)), 201);
  const par2 = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'Billetera Dos', moneda: 'ARS', cobra_qr_point: true,
  }), contexto(libro)), 201);
  const clienteEjemplo = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'cc_clientes', nombre: 'Cliente Bloqueo Ejemplo', moneda: 'ARS',
  }), contexto(libro)), 201);

  // Configurar alias propios (con tildes/mayúsculas para probar normalización).
  await conEstado(configurarBilletera(solicitud(persona.token, `/libros/${libro}/billeteras-mp`, 'PUT', {
    nombre: 'Billetera Uno', cuenta_acreditar_id: par1.cuenta_acreditar.id, cuenta_disponible_id: par1.cuenta_disponible.id,
    alias_propios: ['NEGOCIO EJEMPLO'],
  }), contexto(libro)), 200);
  await conEstado(configurarBilletera(solicitud(persona.token, `/libros/${libro}/billeteras-mp`, 'PUT', {
    nombre: 'Billetera Dos', cuenta_acreditar_id: par2.cuenta_acreditar.id, cuenta_disponible_id: par2.cuenta_disponible.id,
    alias_propios: ['Negoció   Ejemplo'],
  }), contexto(libro)), 200);

  // Criterio 9 (control C8 + banco vs MP):
  // - «Transferencia MP» apunta a la disponible de Billetera Dos ($12.000 el 12/11) -> SÍ cruza con MP-CRUCE-FUDO.
  // - «Transferencia Banco Norte» apunta a una cuenta banco propia bajo 1.1.01.03 ($3.500 el 12/11) -> NO puede anular MP-PROP-3500.
  const rubroBancosMp = await cuentaDe(persona, libro, '1.1.01.03');
  let bancoCriterio9Id = '';
  await conPostgres(async (bd) => {
    const [{ id }] = await bd<{ id: string }[]>`
      insert into public.cuentas (libro_id, codigo, nombre, tipo, naturaleza, padre_id, codigo_padre, moneda)
      values (${libro}, '1.1.01.03.60', 'Banco Norte Criterio 9', 'activo', 'deudora', ${rubroBancosMp.id}, '1.1.01.03', 'ARS')
      returning id`;
    bancoCriterio9Id = id;
  });
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Transferencia MP', tipo_destino: 'cuenta', cuenta_id: par2.cuenta_disponible.id, canal: 'salon',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Transferencia Banco Norte', tipo_destino: 'cuenta', cuenta_id: bancoCriterio9Id, canal: 'salon',
  }), contexto(libro)), 200);
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'transf-fudo.xlsx', huella: 'c'.repeat(64),
      filas: [
        {
          linea: 2, fecha: '2026-11-12', concepto: 'Venta transferencia MP salón', sentido: 'entrada',
          importe: '1200000', propina: '0', medio_pago: 'Transferencia MP', tipo_movimiento: 'venta',
          venta_id: 'V-TRF-MP', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
        {
          linea: 3, fecha: '2026-11-12', concepto: 'Venta transferencia Banco Norte', sentido: 'entrada',
          importe: '350000', propina: '0', medio_pago: 'Transferencia Banco Norte', tipo_movimiento: 'venta',
          venta_id: 'V-TRF-BCO', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
      ],
    });
  }));

  // Criterios 1, 3, 4, 5, 9, 11, 16: importar primero Billetera Dos.
  // Incluye:
  // - MP-CRUCE-FUDO ($12.000 el 12/11): cruza con venta Fudo «Transferencia MP» (C8), NO debe proponer propina.
  // - MP-PROP-3500 ($3.500 el 12/11): coincide en importe/fecha con «Transferencia Banco Norte» (cuenta banco, no MP) -> SÍ debe proponerse como propina.
  // - MP-COBRO-QR-PROPIO: tipo «Cobro con QR Negocio Ejemplo» con alias propio pero NO es «Transferencia recibida» (C3), NO debe proponer propina.
  // - MP-AMB-20: transferencia recibida de $5.000 el 20/11 que luego chocará con DOS enviadas en B1 (Bloqueo 3 / P3).
  const csvBil2 = [
    'FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
    '11/11/2026;Transferencia recibida Negocio Ejemplo;MP-TR-20K;20.000,00;100.000,00',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-5K-A;5.000,00;105.000,00',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-5K-B;5.000,00;110.000,00',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-PROP-1500;1.500,00;111.500,00',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-PROP-3500;3.500,00;115.000,00',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-NO-PROP-8000;8.000,00;123.000,00',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-CRUCE-FUDO;12.000,00;135.000,00',
    '12/11/2026;Cobro con QR Negocio Ejemplo;MP-COBRO-QR-PROPIO;2.500,00;137.500,00',
    '12/11/2026;Transferencia recibida Cliente Ejemplo;MP-TERC-3000;3.000,00;140.500,00',
    '12/11/2026;Liquidación de dinero;MP-LIQ-1;40.000,00;180.500,00',
    '12/11/2026;Rendimientos;MP-REND-1;250,00;180.750,00',
    '12/11/2026;Débito por deuda Créditos de MP;MP-DEUDA-1;-1.000,00;179.750,00',
    '12/11/2026;Pago con QR Comercio Ejemplo;MP-QR-1;-900,00;178.850,00',
    '12/11/2026;Transferencia enviada Proveedor Ejemplo;MP-PROV-1;-4.000,00;174.850,00',
    '20/11/2026;Transferencia recibida Negocio Ejemplo;MP-AMB-20;5.000,00;179.850,00',
  ].join('\n');

  const imp2 = await conEstado(importarMovimientosMp(
    solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago/movimientos`, 'POST', {
      billetera_id: par2.billetera_mp.id, nombre_archivo: 'bil2.csv', contenido: csvBil2,
    }),
    contexto(libro),
  ), 201);
  expect(imp2).toMatchObject({ insertadas: 15, propuestas: 0, traspasos: 0, repetida: false });

  await conPostgres(async (bd) => {
    const estados = await bd<{ operacion_mp_id: string; estado_r1: string }[]>`
      select operacion_mp_id, estado_r1 from public.movimientos_mp where libro_id = ${libro} order by operacion_mp_id`;
    const porId = Object.fromEntries(estados.map((e) => [e.operacion_mp_id, e.estado_r1]));
    expect(porId['MP-TR-20K']).toBe('esperando_otra_billetera');
    expect(porId['MP-PROP-3500']).toBe('esperando_otra_billetera');
    expect(porId['MP-AMB-20']).toBe('esperando_otra_billetera');
    expect(porId['MP-CRUCE-FUDO']).toBe('cruce_venta_fudo');
    expect(porId['MP-COBRO-QR-PROPIO']).toBe('para_r2');
    expect(porId['MP-TERC-3000']).toBe('para_r2');
    expect(porId['MP-LIQ-1']).toBe('para_r2');
    expect(porId['MP-REND-1']).toBe('para_r2');
  });

  // Control negativo de Criterio 9 (banco vs MP): si se quita la guarda mp.cuenta_id = v_pend_billetera.cuenta_disponible_id,
  // la venta «Transferencia Banco Norte» ($3.500, cuenta banco) anula una propina MP nueva de $3.500 como cruce_venta_fudo.
  const comprobarBancoNoAnulaPropinaMp = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_movimientos_mp', {
      libro_id: libro, billetera_id: par2.billetera_mp.id,
      nombre_archivo: 'bil2-criterio9-ctrl.csv', huella: 'c'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-12', tipo_transaccion: 'Transferencia recibida Negocio Ejemplo',
        contraparte: 'Negocio Ejemplo', operacion_mp_id: 'MP-PROP-3500-CTRL',
        monto_neto_centavos: '350000', saldo_centavos: '18350000',
      }],
    });
    const [m] = await tx<{ estado_r1: string }[]>`
      select estado_r1 from public.movimientos_mp where libro_id = ${libro} and operacion_mp_id = 'MP-PROP-3500-CTRL'`;
    expect(m.estado_r1).toBe('esperando_otra_billetera');
  };
  await enTransaccionDePrueba(comprobarBancoNoAnulaPropinaMp);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_movimientos_mp(uuid,jsonb)',
      '        and mp.cuenta_id = v_pend_billetera.cuenta_disponible_id',
      '        and true');
    await expect(comprobarBancoNoAnulaPropinaMp(tx)).rejects.toThrow(/esperando_otra_billetera/);
  });

  // Control negativo C3 (Revisor B-b): fila «Cobro con QR Negocio Ejemplo» con contraparte explícita por SQL
  // debe quedar para_r2; si se quita v_tipo_norm like 'transferencia recibida%', pasa a esperando_otra_billetera y falla.
  const comprobarC3TipoTransferencia = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const res = await enSql(tx, 'importar_movimientos_mp', {
      libro_id: libro, billetera_id: par2.billetera_mp.id,
      nombre_archivo: 'bil2-c3-ctrl.csv', huella: 'd'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-12', tipo_transaccion: 'Cobro con QR Negocio Ejemplo',
        contraparte: 'Negocio Ejemplo', operacion_mp_id: 'MP-C3-QR-CTRL',
        monto_neto_centavos: '250000', saldo_centavos: '18600000',
      }],
    });
    expect(res.propuestas).toBe(0);
    const [m] = await tx<{ estado_r1: string }[]>`
      select estado_r1 from public.movimientos_mp where libro_id = ${libro} and operacion_mp_id = 'MP-C3-QR-CTRL'`;
    expect(m.estado_r1).toBe('para_r2');
  };
  await enTransaccionDePrueba(comprobarC3TipoTransferencia);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_movimientos_mp(uuid,jsonb)',
      "      and v_tipo_norm like 'transferencia recibida%'",
      '      and true');
    await expect(comprobarC3TipoTransferencia(tx)).rejects.toThrow(/para_r2/);
  });

  // Control negativo numeración en rama propina (Revisor B-b): si la importación destino ya tiene una propuesta
  // en linea 2, generar una nueva propina debe usar max(linea)+1; sin eso colisiona con 23505.
  const comprobarNumeracionRamaPropina = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const impPrev = await enSql(tx, 'importar_movimientos_mp', {
      libro_id: libro, billetera_id: par2.billetera_mp.id,
      nombre_archivo: 'bil2-num-propina.csv', huella: 'e'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-18', tipo_transaccion: 'Transferencia recibida Negocio Ejemplo',
        contraparte: 'Negocio Ejemplo', operacion_mp_id: 'MP-NUM-PROP-1',
        monto_neto_centavos: '170000', saldo_centavos: '18770000',
      }],
    });
    await tx`reset role`;
    await tx`
      insert into public.propuestas (
        libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, fudo_tipo
      ) values (
        ${libro}, ${String(impPrev.id)}, 2, '2026-11-18', 'Propuesta previa linea 2', 'entrada', 1000,
        ${par2.cuenta_disponible.id}, ${propinas.id}, 'propina_mp'
      )`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const resB1 = await enSql(tx, 'importar_movimientos_mp', {
      libro_id: libro, billetera_id: par1.billetera_mp.id,
      nombre_archivo: 'bil1-num-propina.csv', huella: 'f'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-18', tipo_transaccion: 'Rendimientos',
        contraparte: null, operacion_mp_id: 'MP-NUM-B1-REND',
        monto_neto_centavos: '500', saldo_centavos: '5050000',
      }],
    });
    expect(resB1.propuestas).toBe(1);
  };
  await enTransaccionDePrueba(comprobarNumeracionRamaPropina);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_movimientos_mp(uuid,jsonb)',
      `    if v_pend.propuesta_id is null then
      select coalesce(max(linea), 1) + 1 into v_linea from public.propuestas where importacion_id = v_pend.importacion_id;`,
      `    if v_pend.propuesta_id is null then
      v_linea := 2;`);
    await expect(comprobarNumeracionRamaPropina(tx)).rejects.toMatchObject({ code: '23505' });
  });

  // Control negativo k27 (Arquitecto): aviso retroactivo en `importar_movimientos_mp` cuando entra una transferencia enviada
  // en otra billetera (±1 día, mismo monto negativo) contra una propina ya confirmada; no aparece para la misma billetera ni para propina no confirmada.
  const comprobarK27AvisoRetroactivoMp = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    // 1. Importar en par1 dos transferencias recibidas el 20/11 y cerrar fecha en par2 para que ambas generen propuesta propina_mp.
    await enSql(tx, 'importar_movimientos_mp', {
      libro_id: libro, billetera_id: par1.billetera_mp.id,
      nombre_archivo: 'bil1-k27-rec.csv', huella: '1'.repeat(64),
      filas: [
        {
          linea: 2, fecha: '2026-11-20', tipo_transaccion: 'Transferencia recibida Negocio Ejemplo',
          contraparte: 'Negocio Ejemplo', operacion_mp_id: 'MP-RETRO-CONF',
          monto_neto_centavos: '12000', saldo_centavos: '5012000',
        },
        {
          linea: 3, fecha: '2026-11-20', tipo_transaccion: 'Transferencia recibida Negocio Ejemplo',
          contraparte: 'Negocio Ejemplo', operacion_mp_id: 'MP-RETRO-NOCONF',
          monto_neto_centavos: '13000', saldo_centavos: '5025000',
        },
      ],
    });
    await enSql(tx, 'importar_movimientos_mp', {
      libro_id: libro, billetera_id: par2.billetera_mp.id,
      nombre_archivo: 'bil2-k27-cierre.csv', huella: '2'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-20', tipo_transaccion: 'Rendimientos',
        contraparte: null, operacion_mp_id: 'MP-RETRO-REND',
        monto_neto_centavos: '1000', saldo_centavos: '18001000',
      }],
    });
    const [movConf] = await tx<{ id: string; propuesta_id: string | null }[]>`
      select id::text, propuesta_id::text from public.movimientos_mp
      where libro_id = ${libro} and operacion_mp_id = 'MP-RETRO-CONF'`;
    expect(movConf.propuesta_id).toBeTruthy();
    await enSql(tx, 'confirmar_propuestas', { libro_id: libro, propuestas: [movConf.propuesta_id] });

    // 2. Negativo: misma billetera (par1) con transferencia enviada -$120,00 -> aviso sigue null.
    await enSql(tx, 'importar_movimientos_mp', {
      libro_id: libro, billetera_id: par1.billetera_mp.id,
      nombre_archivo: 'bil1-k27-misma.csv', huella: '3'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-20', tipo_transaccion: 'Transferencia enviada Negocio Ejemplo',
        contraparte: 'Negocio Ejemplo', operacion_mp_id: 'MP-RETRO-MISMA',
        monto_neto_centavos: '-12000', saldo_centavos: '5013000',
      }],
    });
    const [trasMisma] = await tx<{ aviso: string | null }[]>`
      select aviso from public.movimientos_mp where id = ${movConf.id}`;
    expect(trasMisma.aviso).toBeNull();

    // 3. Negativo: otra billetera (par2) con -$130,00 contra propina NO confirmada -> aviso sigue null.
    await enSql(tx, 'importar_movimientos_mp', {
      libro_id: libro, billetera_id: par2.billetera_mp.id,
      nombre_archivo: 'bil2-k27-noconf.csv', huella: '4'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-21', tipo_transaccion: 'Transferencia enviada Negocio Ejemplo',
        contraparte: 'Negocio Ejemplo', operacion_mp_id: 'MP-RETRO-ENV-NOCONF',
        monto_neto_centavos: '-13000', saldo_centavos: '17988000',
      }],
    });
    const [trasNoConf] = await tx<{ aviso: string | null }[]>`
      select aviso from public.movimientos_mp where libro_id = ${libro} and operacion_mp_id = 'MP-RETRO-NOCONF'`;
    expect(trasNoConf.aviso).toBeNull();

    // 4. Positivo: otra billetera (par2) con -$120,00 a +1 día contra propina confirmada -> aparece el aviso retroactivo.
    await enSql(tx, 'importar_movimientos_mp', {
      libro_id: libro, billetera_id: par2.billetera_mp.id,
      nombre_archivo: 'bil2-k27-ok.csv', huella: '5'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-21', tipo_transaccion: 'Transferencia enviada Negocio Ejemplo',
        contraparte: 'Negocio Ejemplo', operacion_mp_id: 'MP-RETRO-ENV-OTRA',
        monto_neto_centavos: '-12000', saldo_centavos: '17976000',
      }],
    });
    const [trasOtra] = await tx<{ aviso: string | null }[]>`
      select aviso from public.movimientos_mp where id = ${movConf.id}`;
    expect(trasOtra.aviso ?? '').toMatch(/Coincide con una transferencia enviada en otra billetera/);
  };
  await enTransaccionDePrueba(comprobarK27AvisoRetroactivoMp);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_movimientos_mp(uuid,jsonb)',
      "    where m.libro_id = p_libro and m.estado_r1 = 'confirmada_propina'",
      '    where m.libro_id = p_libro and false');
    await expect(comprobarK27AvisoRetroactivoMp(tx)).rejects.toThrow(/to match/);
  });

  // Billetera Uno del 10-12/11: resuelve traspasos 1-a-1 y genera las 4 propinas en bil2 ($5.000 restante, $1.500, $3.500 no anulada por banco y $8.000).
  const csvBil1 = [
    'FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
    '10/11/2026;Transferencia enviada Negocio Ejemplo;MP-ENV-20K;-20.000,00;50.000,00',
    '12/11/2026;Transferencia enviada Negocio Ejemplo;MP-ENV-5K;-5.000,00;45.000,00',
  ].join('\n');
  const imp1 = await conEstado(importarMovimientosMp(
    solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago/movimientos`, 'POST', {
      billetera_id: par1.billetera_mp.id, nombre_archivo: 'bil1.csv', contenido: csvBil1,
    }),
    contexto(libro),
  ), 201);
  // 2 traspasos detectados ($20.000 y uno de $5.000) y 4 propuestas de propina ($5.000 restante, $1.500, $3.500 y $8.000).
  // Ni MP-CRUCE-FUDO (C8) ni MP-COBRO-QR-PROPIO (C3) generan propuesta.
  expect(imp1).toMatchObject({ insertadas: 2, traspasos: 2, propuestas: 4, repetida: false });

  // Bloqueo 3 (P3): importar en B1 DOS transferencias enviadas de -5.000 el 20/11 -> traspaso ambiguo para MP-AMB-20,
  // sin colisión 23505 con las líneas ya usadas en la importación previa de B2.
  const csvBil1Ambiguo = [
    'FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
    '20/11/2026;Transferencia enviada Negocio Ejemplo;MP-ENV-20-A;-5.000,00;40.000,00',
    '20/11/2026;Transferencia enviada Negocio Ejemplo;MP-ENV-20-B;-5.000,00;35.000,00',
  ].join('\n');
  const impAmb = await conEstado(importarMovimientosMp(
    solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago/movimientos`, 'POST', {
      billetera_id: par1.billetera_mp.id, nombre_archivo: 'bil1-ambiguo.csv', contenido: csvBil1Ambiguo,
    }),
    contexto(libro),
  ), 201);
  expect(impAmb).toMatchObject({ insertadas: 2, traspasos: 0, propuestas: 1 });
  await conPostgres(async (bd) => {
    const [m] = await bd<{ estado_r1: string }[]>`
      select estado_r1 from public.movimientos_mp where libro_id = ${libro} and operacion_mp_id = 'MP-AMB-20'`;
    expect(m.estado_r1).toBe('revision_traspaso');
  });

  // Criterio 10 y 13 (G4): reimportar un reporte superpuesto por ID no duplica filas, propuestas ni asientos.
  const csvSuperpuesto = [
    'FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
    '12/11/2026;Transferencia recibida Negocio Ejemplo;MP-PROP-1500;1.500,00;111.500,00',
    '12/11/2026;Rendimientos;MP-REND-1;250,00;177.250,00',
  ].join('\n');
  const impRep = await conEstado(importarMovimientosMp(
    solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago/movimientos`, 'POST', {
      billetera_id: par2.billetera_mp.id, nombre_archivo: 'bil2-superpuesto.csv', contenido: csvSuperpuesto,
    }),
    contexto(libro),
  ), 201);
  expect(impRep).toMatchObject({ insertadas: 0, propuestas: 0, traspasos: 0 });

  const listaBandeja = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const propsMp = listaBandeja.filter((p: { fudo_tipo?: string }) => p.fudo_tipo === 'propina_mp');
  // 4 propinas sugeridas (incluida $3.500 no anulada por transferencia banco) + 1 traspaso ambiguo = 5 propuestas MP.
  expect(propsMp).toHaveLength(5);
  expect(propsMp.some((p: { importe_centavos: string }) => p.importe_centavos === '350000')).toBe(true);
  for (const p of propsMp) {
    expect(p.acciones_permitidas).toEqual(['confirmar_propina', 'no_es_propina']);
  }

  const prop1500 = propsMp.find((p: { importe_centavos: string }) => p.importe_centavos === '150000');
  const prop8000 = propsMp.find((p: { importe_centavos: string }) => p.importe_centavos === '800000');
  expect(prop1500).toBeDefined();
  expect(prop8000).toBeDefined();

  // Bloqueo 2 (Revisor B1): intentar PATCH cliente_cuenta_id sobre propina_mp -> 409 (no puede debitar un cliente).
  await conEstado(corregirPropuesta(
    solicitud(persona.token, `/propuestas/${prop1500.id}`, 'PATCH', { cliente_cuenta_id: clienteEjemplo.id }),
    contexto(prop1500.id),
  ), 409);

  // Criterio 17: intentar cambiar la cuenta de propina MP a 3.1.02.01 (retiros) -> 409.
  await conEstado(corregirPropuesta(
    solicitud(persona.token, `/propuestas/${prop8000.id}`, 'PATCH', { contrapartida_id: retiros.id }),
    contexto(prop8000.id),
  ), 409);

  // Control negativo C5: en confirmar_propuestas, si una propina_mp tuviera otra contrapartida -> FZ409 (propina_mp_solo_cuenta_propinas).
  const comprobarPropinaOtraCuenta = async (tx: TransaccionPrueba) => {
    await tx`update public.propuestas set contrapartida_id = ${retiros.id} where id = ${prop1500.id}`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'confirmar_propuestas', { libro_id: libro, propuestas: [prop1500.id] })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_mp_solo_propina_r1' });
  };
  await enTransaccionDePrueba(comprobarPropinaOtraCuenta);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_propuestas(uuid,jsonb)',
      'if v_propuesta.contrapartida_id is distinct from v_cta_propinas.id then',
      'if false then');
    await expect(comprobarPropinaOtraCuenta(tx)).rejects.toThrow('promise resolved');
  });

  // Marcar «no es propina» sobre la de $8.000 -> vuelve a Revisar, sin asiento, deja auditoría G7 y no frena cierre (criterio 15 y 17).
  await conEstado(noEsPropina(
    solicitud(persona.token, `/libros/${libro}/propuestas/${prop8000.id}/no-es-propina`, 'POST', { respuesta: 'no_se' }),
    { params: Promise.resolve({ id: libro, propuestaId: prop8000.id }) },
  ), 200);
  await conPostgres(async (bd) => {
    const aud = await bd<{ accion: string; detalle: Record<string, unknown> }[]>`
      select accion, detalle from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'descartar_propina_mp' and detalle->>'propuesta_id' = ${prop8000.id}`;
    expect(aud).toHaveLength(1);
  });

  // Criterio 12: la IA, incluso con llave encendida y regla aprobada, recibe 403 (42501 propina_mp_solo_persona) al confirmar una propina MP.
  await conEstado(cambiarLlave(solicitud(persona.token, `/libros/${libro}/llave-ia`, 'PATCH', { modo: 'reglas_aprobadas' }), contexto(libro)), 200);
  const { id: credId } = await conEstado(credencial(solicitud(persona.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente Ejemplo', segundo_factor: persona.segundoFactor(),
  }), contexto(sujeto)), 201);

  const comprobarIaBloqueada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`reset role`;
    const [{ id: reglaId }] = await tx<{ id: string }[]>`
      insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por)
      values (${libro}, 'propina mp', ${propinas.id}, ${persona.id}) returning id`;
    await tx`update public.propuestas set regla_id = ${reglaId} where id = ${prop1500.id}`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: credId });
    await expect(tx.savepoint((sp) => enSql(sp, 'confirmar_propuestas', { libro_id: libro, propuestas: [prop1500.id] })))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propina_mp_solo_persona' });
  };
  await enTransaccionDePrueba(comprobarIaBloqueada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_propuestas(uuid,jsonb)',
      `    if v_propuesta.fudo_tipo = 'propina_mp' then
      if v_contexto.actor_tipo <> 'persona' then`,
      `    if v_propuesta.fudo_tipo = 'propina_mp' then
      if false then`);
    await expect(comprobarIaBloqueada(tx)).rejects.toThrow('promise resolved');
  });

  // Una persona confirma la propina de $1.500 -> Debe disponible billetera 2 / Haber 2.1.06.01 Propinas.
  const conf = await conEstado(confirmarPropuestas(
    solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', { propuestas: [prop1500.id] }),
    contexto(libro),
  ), 201);
  await conPostgres(async (bd) => {
    const renglones = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones
      where asiento_id = ${conf.asientos[0].asiento_id} order by orden`;
    expect(renglones).toEqual([
      { cuenta_id: par2.cuenta_disponible.id, debe: '150000', haber: '0' },
      { cuenta_id: propinas.id, debe: '0', haber: '150000' },
    ]);
  });

  // Criterio 15 + aviso R1: las filas para_r2 / traspaso_detectado / descartada_r2 / cruce_venta_fudo no frenan el cierre.
  const tablero = await conEstado(pendientes(
    solicitud(persona.token, `/libros/${libro}/periodos/2026-11/pendientes`),
    { params: Promise.resolve({ id: libro, mes: '2026-11' }) },
  ), 200);
  // Quedan pendientes: 2 ventas Fudo transferencia + 2 propinas ($5.000 y $3.500) + 1 traspaso ambiguo = 5 (no las filas para_r2 ni la descartada).
  expect(tablero.propuestas_pendientes).toBe(5);
  expect(tablero.aviso_mp_r1).toBe('MP sin liquidaciones hasta R2');
  expect(caja.id).toBeTruthy();
});

test('R1-B (mejoras de PR #104) · tipo_cuenta en GET /cuentas, drop migrar_tipos_cuenta_qr, M13 y M7', async () => {
  // 1. Verificar drop function de migrar_tipos_cuenta_qr() y exposición de tipo_cuenta en GET /cuentas.
  const { persona, sujeto, libro } = await libroR1B();
  await conPostgres(async (bd) => {
    const fns = await bd`
      select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'finperz_privado' and proname = 'migrar_tipos_cuenta_qr'`;
    expect(fns).toHaveLength(0);
  });

  const qr = await cuentaDe(persona, libro, '1.1.01.06.50');
  expect(qr.tipo_cuenta).toBe('pasarela_cobro');

  // 2. M13: cuenta ambigua con saldo != 0 sigue avisando en mapa y bandeja aunque se vuelva a guardar el mapa; con saldo 0 no avisa.
  const cajaAdmin = await cuentaDe(persona, libro, '1.1.01.07');
  const ventas = await cuentaDe(persona, libro, '4.1.01');
  await conPostgres(async (bd) => {
    await bd`insert into public.cuentas_qr_ambiguas (libro_id, cuenta_id, codigo_anterior)
      values (${libro}, ${qr.id}, ${qr.codigo})`;
  });
  const mapaSaldoCero = await conEstado(verMapa(solicitud(persona.token, `/libros/${libro}/mapa`), contexto(libro)), 200);
  expect(mapaSaldoCero.avisos).toBeUndefined();

  await conEstado(registrarAsiento(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha: '2026-11-05', tipo: 'manual', motivo: 'Saldo pendiente en QR viejo',
    renglones: [{ cuenta_id: qr.id, debe: '100' }, { cuenta_id: ventas.id, haber: '100' }],
  }), contexto(libro)), 201);
  await conEstado(guardarMapa(solicitud(persona.token, `/libros/${libro}/mapa`, 'PUT', {}), contexto(libro)), 200);
  const mapaConSaldo = await conEstado(verMapa(solicitud(persona.token, `/libros/${libro}/mapa`), contexto(libro)), 200);
  expect(mapaConSaldo.avisos?.some((a: string) => a.includes(qr.codigo) && a.includes('todavía tiene saldo'))).toBe(true);
  const tabConSaldo = await conEstado(pendientes(
    solicitud(persona.token, `/libros/${libro}/periodos/2026-11/pendientes`),
    { params: Promise.resolve({ id: libro, mes: '2026-11' }) },
  ), 200);
  expect(tabConSaldo.avisos_mapa_cobro?.some((a: string) => a.includes(qr.codigo) && a.includes('todavía tiene saldo'))).toBe(true);

  // 3. M7: convertir_en_agrupadora en 1.1.03.01 (cc_clientes) con saldo funciona si se indica tipo_cuenta='cc_clientes' y falla sin él.
  const ccRubro = await cuentaDe(persona, libro, '1.1.03.01');
  await conEstado(registrarAsiento(solicitud(persona.token, `/libros/${libro}/asientos`, 'POST', {
    fecha: '2026-11-06', tipo: 'manual', motivo: 'Saldo inicial en rubro clientes',
    renglones: [{ cuenta_id: ccRubro.id, debe: '250' }, { cuenta_id: cajaAdmin.id, haber: '250' }],
  }), contexto(libro)), 201);
  await conEstado(convertir(solicitud(persona.token, `/cuentas/${ccRubro.id}/agrupadora`, 'POST', {
    fecha: '2026-11-07', motivo: 'Sin tipo', subcuentas: [{ nombre: 'Cliente A', importe: '25000' }],
  }), contexto(ccRubro.id)), 409);
  const conv = await conEstado(convertir(solicitud(persona.token, `/cuentas/${ccRubro.id}/agrupadora`, 'POST', {
    fecha: '2026-11-07', motivo: 'Reparto clientes', subcuentas: [{ nombre: 'Cliente A', importe: '25000', tipo_cuenta: 'cc_clientes' }],
  }), contexto(ccRubro.id)), 200);
  expect(conv.subcuentas[0].tipo_cuenta).toBe('cc_clientes');
  expect(sujeto).toBeTruthy();
});

test('R1-B (mejoras de PR #104) · M8 por cuenta_id en filas_de_apertura (4b)', async () => {
  // 4b. B-d #2 (M8 por cuenta_id en filas_de_apertura, :326): una billetera MP previa con nombre distinto
  // («Billetera Cobros Ejemplo · disponible») y SIN billeteras_proveedor en estructura debe reconocerse como
  // es_mercado_pago = true por su cuenta_id; si se quita la rama por cuenta_id, queda false.
  const libroM8Id = await libroR1B({
    ...estructuraBase,
    billeteras: ['Billetera Cobros Ejemplo · disponible'],
  });
  const parM8Id = await conEstado(altaPorTipo(solicitud(libroM8Id.persona.token, `/libros/${libroM8Id.libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'Billetera Cobros Ejemplo', moneda: 'ARS', cobra_qr_point: true,
  }), contexto(libroM8Id.libro)), 201);
  const comprobarM8PorCuentaId = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, libroM8Id.persona.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`reset role`;
    const [{ filas }] = await tx<{ filas: { cuenta_id: string | null; nombre: string; es_mercado_pago?: boolean }[] }[]>`
      select finperz_privado.filas_de_apertura(${libroM8Id.libro}) as filas`;
    const filaMp = filas.find((f) => f.cuenta_id === parM8Id.cuenta_disponible.id);
    expect(filaMp).toBeDefined();
    expect(filaMp?.es_mercado_pago).toBe(true);
  };
  await enTransaccionDePrueba(comprobarM8PorCuentaId);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.filas_de_apertura(uuid)',
      "      when nullif(v_fila_bil->>'cuenta_id', '') is not null then",
      '      when false then');
    await expect(comprobarM8PorCuentaId(tx)).rejects.toThrow(/expected false to be true/);
  });
});

test('R1-B (mejoras de PR #104) · M4+M8+M-a: abrir_libro reutiliza el par MP previo', async () => {
  // 4. M4 + M8/M-d + M-a: en un libro nuevo, crear par MP con nombre «MP Local Centro» antes de abrir
  // y declarar billetera con proveedor estructurado 'mercado_pago' -> abrir_libro la reutiliza sin crear un segundo par.
  const otro = await libroR1B({
    ...estructuraBase,
    billeteras: ['Mi Billetera Principal'],
    billeteras_proveedor: { 'Mi Billetera Principal': 'mercado_pago' },
  });
  const parPrevio = await conEstado(altaPorTipo(solicitud(otro.persona.token, `/libros/${otro.libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Local Centro', moneda: 'ARS', cobra_qr_point: true,
  }), contexto(otro.libro)), 201);
  let pasarelasAntes = 0;
  await conPostgres(async (bd) => {
    pasarelasAntes = (await bd`select id from public.cuentas where libro_id = ${otro.libro} and tipo_cuenta = 'pasarela_cobro'`).length;
  });
  await conEstado(guardarStock(solicitud(otro.persona.token, `/libros/${otro.libro}/stock-inicial`, 'PUT', {
    modo: 'despues',
  }), contexto(otro.libro)), 200);
  const aperturaM4 = await conEstado(abrir(solicitud(otro.persona.token, `/libros/${otro.libro}/apertura`, 'POST', {
    fecha_arranque: fechaArranque,
    saldos: [{ fila: 'billetera:Mi Billetera Principal', centavos: '50000' }],
    tarjetas: [], otras: [],
  }), contexto(otro.libro)), 201);
  expect(aperturaM4.lineas[0]).toMatchObject({ codigo: parPrevio.cuenta_disponible.codigo, nombre: parPrevio.cuenta_disponible.nombre });
  await conPostgres(async (bd) => {
    expect(await bd`select id from public.billeteras_mp where libro_id = ${otro.libro}`).toHaveLength(1);
    expect(await bd`select id from public.cuentas where libro_id = ${otro.libro} and tipo_cuenta = 'pasarela_cobro'`).toHaveLength(pasarelasAntes);
  });
});

test('R1-B (mejoras de PR #104) · M6: billetera MP sin QR crea solo la disponible', async () => {
  // 5. M6/M-b: billetera MP sin QR/Point en estructura -> abrir_libro crea solo disponible, sin «· a acreditar» vacía.
  const sinQr = await libroR1B({
    ...estructuraBase,
    cobros: ['efectivo'],
    billeteras: ['Mi MP Sin QR'],
    billeteras_proveedor: { 'Mi MP Sin QR': 'mercado_pago' },
  });
  await conEstado(guardarStock(solicitud(sinQr.persona.token, `/libros/${sinQr.libro}/stock-inicial`, 'PUT', {
    modo: 'despues',
  }), contexto(sinQr.libro)), 200);
  const aperturaSinQr = await conEstado(abrir(solicitud(sinQr.persona.token, `/libros/${sinQr.libro}/apertura`, 'POST', {
    fecha_arranque: fechaArranque,
    saldos: [{ fila: 'billetera:Mi MP Sin QR', centavos: '30000' }],
    tarjetas: [], otras: [],
  }), contexto(sinQr.libro)), 201);
  expect(aperturaSinQr.lineas[0].nombre).toBe('Mi MP Sin QR · disponible');
  await conPostgres(async (bd) => {
    expect(await bd`select id from public.billeteras_mp where libro_id = ${sinQr.libro}`).toHaveLength(0);
    expect(await bd`select id from public.cuentas where libro_id = ${sinQr.libro} and tipo_cuenta = 'pasarela_cobro'`).toHaveLength(0);
  });
});

test('R1-B (mejoras de PR #104) · M-f: backfill ante cuenta MP huérfana sin tipo', async () => {
  // 6. M-f (Arquitecto): migración limpia ante cuenta MP huérfana sin tipo en libro sin abrir y con mapa invalidado.
  const huerfano = await libroR1B();
  const saldosHuerfano = await cuentaDe(huerfano.persona, huerfano.libro, '1.1.01.06');
  const migracionSql = readFileSync(join(process.cwd(), 'supabase/migrations/20261209110000_asientos_caja_r1_b.sql'), 'utf8');
  const inicioMf = migracionSql.indexOf('-- Backfill M13 + M-f + M12');
  const finMf = migracionSql.indexOf('-- 4. M7');
  expect(inicioMf).toBeGreaterThan(0);
  expect(finMf).toBeGreaterThan(inicioMf);
  const bloqueMf = migracionSql.slice(inicioMf, finMf);

  const comprobarBackfillMf = async (tx: TransaccionPrueba, sqlBackfill: string) => {
    await tx`delete from public.mapas_cobro_nodos where libro_id = ${huerfano.libro}`;
    await tx`delete from public.mapas_cobro where libro_id = ${huerfano.libro}`;
    await tx`delete from finperz_privado.mapas_cobro_qr_previo where libro_id = ${huerfano.libro}`;
    await tx`delete from public.billeteras_mp where libro_id = ${huerfano.libro}`;
    await tx`delete from public.cuentas where libro_id = ${huerfano.libro} and tipo_cuenta = 'pasarela_cobro'`;
    const [{ id: ctaHuerfana }] = await tx<{ id: string }[]>`
      insert into public.cuentas (libro_id, codigo, nombre, tipo, naturaleza, padre_id, codigo_padre, activa, es_base, moneda, tipo_cuenta)
      values (${huerfano.libro}, '1.1.01.06.99', 'Mercado Pago QR y Point a acreditar', 'activo', 'deudora', ${saldosHuerfano.id}, ${saldosHuerfano.codigo}, true, false, 'ARS', null)
      returning id`;
    await tx.unsafe(sqlBackfill);
    const [tipada] = await tx<{ tipo_cuenta: string | null }[]>`select tipo_cuenta from public.cuentas where id = ${ctaHuerfana}`;
    expect(tipada.tipo_cuenta).toBe('pasarela_cobro');
    const [sembrada] = await tx<{ cuenta_id: string }[]>`select cuenta_id from finperz_privado.mapas_cobro_qr_previo where libro_id = ${huerfano.libro}`;
    expect(sembrada.cuenta_id).toBe(ctaHuerfana);
    const audMf = await tx<{ accion: string }[]>`
      select accion from public.auditoria where sujeto_id = ${huerfano.sujeto} and accion = 'migrar_qr_previo_huerfano'`;
    expect(audMf).toHaveLength(1);
  };
  await enTransaccionDePrueba((tx) => comprobarBackfillMf(tx, bloqueMf));
  // Control negativo de M-f: si se quita el bucle de cuentas huérfanas de M-f, la cuenta queda sin tipo ni registro previo.
  const inicioLoopMf = bloqueMf.indexOf('  -- M-f (Arquitecto #7547764305):');
  const finLoopMf = bloqueMf.indexOf('\nend;\n$$;');
  expect(inicioLoopMf).toBeGreaterThan(0);
  expect(finLoopMf).toBeGreaterThan(inicioLoopMf);
  const bloqueSinMf = bloqueMf.slice(0, inicioLoopMf) + bloqueMf.slice(finLoopMf);
  await enTransaccionDePrueba(async (tx) => {
    await expect(comprobarBackfillMf(tx, bloqueSinMf)).rejects.toThrow(/pasarela_cobro/);
  });
});

test('R1-B (G7) · auditoría y control negativo en todas las escrituras nuevas (resumen Fudo, descartes, cuenta corriente, consumo interno, importador MP, propinas y reparto)', async () => {
  const { persona, sujeto, libro } = await libroR1B();
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const cliente = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'cc_clientes', nombre: 'Cliente Auditoria Ejemplo', moneda: 'ARS',
  }), contexto(libro)), 201);
  const parMp = await conEstado(altaPorTipo(solicitud(persona.token, `/libros/${libro}/cuentas/alta`, 'POST', {
    tipo_cuenta: 'billetera_mp', nombre: 'MP Auditoria', moneda: 'ARS', cobra_qr_point: true,
  }), contexto(libro)), 201);

  // Configurar medios base para las pruebas.
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: caja.id, canal: 'salon',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Cuenta corriente', tipo_destino: 'cuenta_corriente_clientes', canal: 'salon',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Marketing', tipo_destino: 'consumo_interno', canal: 'salon',
  }), contexto(libro)), 200);

  // 1. configurar_medio_pago (consumo_interno) y configurar_billetera_mp
  const comprobarAudMedio = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const res = await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Marketing G7', tipo_destino: 'consumo_interno', canal: 'salon',
    });
    const aud = await tx<{ id: string }[]>`
      select id::text from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'configurar_medio_pago' and detalle->>'medio_pago_id' = ${String(res.id)}`;
    expect(aud).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAudMedio);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_medio_pago(uuid,jsonb)',
      `  perform finperz_privado.auditar(v_libro.sujeto_id, 'configurar_medio_pago', jsonb_build_object(
    'libro_id', p_libro, 'medio_pago_id', v_medio.id, 'nombre', v_medio.nombre,
    'tipo_destino', v_medio.tipo_destino, 'cuenta_id', v_medio.cuenta_id, 'canal', v_medio.canal));`,
      '  perform 1;');
    await expect(comprobarAudMedio(tx)).rejects.toThrow(/length of 1/);
  });

  const comprobarAudBilletera = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const antes = await tx<{ n: number }[]>`
      select count(*)::int as n from public.auditoria where sujeto_id = ${sujeto} and accion = 'configurar_billetera_mp'`;
    await enSql(tx, 'configurar_billetera_mp', {
      libro_id: libro, nombre: 'MP Auditoria',
      cuenta_acreditar_id: parMp.cuenta_acreditar.id, cuenta_disponible_id: parMp.cuenta_disponible.id,
      alias_propios: ['Negocio Ejemplo'],
    });
    const despues = await tx<{ id: string }[]>`
      select id::text from public.auditoria where sujeto_id = ${sujeto} and accion = 'configurar_billetera_mp'`;
    expect(despues).toHaveLength(antes[0].n + 1);
  };
  await enTransaccionDePrueba(comprobarAudBilletera);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_billetera_mp(uuid,jsonb)',
      `  perform finperz_privado.auditar(v_libro.sujeto_id, 'configurar_billetera_mp', jsonb_build_object(
    'libro_id', p_libro, 'billetera_id', v_billetera.id, 'nombre', v_billetera.nombre,
    'cuenta_acreditar_id', v_billetera.cuenta_acreditar_id, 'cuenta_disponible_id', v_billetera.cuenta_disponible_id,
    'alias_propios', to_jsonb(v_billetera.alias_propios)));`,
      '  perform 1;');
    await expect(comprobarAudBilletera(tx)).rejects.toThrow(/length of/);
  });

  // Cargar datos de prueba para resumen, neto_cero, cuenta corriente, consumo interno y reparto.
  await conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'g7-ventas.xlsx', huella: '7'.repeat(64),
      filas: [
        {
          linea: 2, fecha: '2026-11-15', concepto: 'Venta G7 efectivo', sentido: 'entrada',
          importe: '50000', propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'venta',
          venta_id: 'G7-1', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
        {
          linea: 3, fecha: '2026-11-16', concepto: 'Venta empatada G7', sentido: 'entrada',
          importe: '20000', propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'venta',
          venta_id: 'G7-2A', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
        {
          linea: 4, fecha: '2026-11-16', concepto: 'Anulacion empatada G7', sentido: 'salida',
          importe: '20000', propina: '0', medio_pago: 'Efectivo', tipo_movimiento: 'anulacion',
          venta_id: 'G7-2B', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
        {
          linea: 5, fecha: '2026-11-17', concepto: 'Venta CC G7', sentido: 'entrada',
          importe: '40000', propina: '0', medio_pago: 'Cuenta corriente', tipo_movimiento: 'venta',
          venta_id: 'G7-3', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
        {
          linea: 6, fecha: '2026-11-17', concepto: 'Consumo interno G7', sentido: 'entrada',
          importe: '90000', propina: '0', medio_pago: 'Marketing', tipo_movimiento: 'venta',
          venta_id: 'G7-4', canal_origen: 'Salón', detalle: {}, requiere_ia: false,
        },
      ],
    });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_movimientos_caja', nombre_archivo: 'g7-reparto.xlsx', huella: '6'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-17', concepto: 'Reparto propina G7', sentido: 'salida',
        importe: '10000', propina: '0', medio_pago: null, tipo_movimiento: 'movimiento_caja',
        venta_id: 'G7-R', canal_origen: null, detalle: { comentario: 'Reparto propina G7' }, requiere_ia: false,
      }],
    });
  }));

  const pendG7 = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const propCc = pendG7.find((p: { concepto: string }) => p.concepto === 'Venta CC G7');
  const propMkt = pendG7.find((p: { concepto: string }) => p.concepto === 'Consumo interno G7');
  const propReparto = pendG7.find((p: { concepto: string }) => p.concepto === 'Reparto propina G7');
  expect(propCc).toBeDefined();
  expect(propMkt).toBeDefined();
  expect(propReparto).toBeDefined();

  // 2. confirmar_resumen_ventas_fudo (con asiento)
  const comprobarAudResumen = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const res = await enSql(tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-15' });
    const aud = await tx<{ id: string }[]>`
      select id::text from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'confirmar_resumen_ventas_fudo'
        and detalle->>'asiento_id' = ${String(res.asiento_id)}`;
    expect(aud).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAudResumen);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)',
      `  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_resumen_ventas_fudo', jsonb_build_object(
    'libro_id', p_libro, 'fecha', p_fecha::text, 'asiento_id', v_asiento.id,
    'numero', v_asiento.numero, 'propuestas', cardinality(v_ids)) || coalesce(v_agente, '{}'::jsonb));`,
      '  perform 1;');
    await expect(comprobarAudResumen(tx)).rejects.toThrow(/length of 1/);
  });

  // 3. confirmar_resumen_ventas_fudo (descarte neto_cero_del_dia)
  const comprobarAudNetoCero = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-16' });
    const aud = await tx<{ id: string }[]>`
      select id::text from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'confirmar_resumen_ventas_fudo'
        and detalle->>'fecha' = '2026-11-16' and detalle->>'motivo_descarte' = 'neto_cero_del_dia'`;
    expect(aud).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAudNetoCero);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)',
      `    perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_resumen_ventas_fudo', jsonb_build_object(
      'libro_id', p_libro, 'fecha', p_fecha::text, 'asiento_id', null, 'numero', null,
      'propuestas', cardinality(v_ids), 'descartadas', true, 'motivo_descarte', 'neto_cero_del_dia'));`,
      '    perform 1;');
    await expect(comprobarAudNetoCero(tx)).rejects.toThrow(/length of 1/);
  });

  // 4. corregir_propuesta (cuenta corriente cliente_cuenta_id)
  const comprobarAudCc = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'corregir_propuesta', { propuesta_id: propCc.id, cliente_cuenta_id: cliente.id });
    const aud = await tx<{ id: string }[]>`
      select id::text from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'corregir_propuesta'
        and detalle->>'propuesta_id' = ${propCc.id} and detalle->>'cliente_cuenta_id' = ${cliente.id}`;
    expect(aud).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAudCc);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)',
      `    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
      'propuesta_id', p_propuesta, 'cliente_cuenta_id', p_cliente_cuenta));`,
      '    perform 1;');
    await expect(comprobarAudCc(tx)).rejects.toThrow(/length of 1/);
  });

  // 5. corregir_propuesta (consumo interno costo_centavos)
  const comprobarAudCosto = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'corregir_propuesta', { propuesta_id: propMkt.id, costo_centavos: '30000' });
    const aud = await tx<{ id: string }[]>`
      select id::text from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'corregir_propuesta'
        and detalle->>'propuesta_id' = ${propMkt.id} and detalle->>'costo_centavos' = '30000'`;
    expect(aud).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAudCosto);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)',
      `    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
      'propuesta_id', p_propuesta, 'costo_centavos', p_costo_centavos::text));`,
      '    perform 1;');
    await expect(comprobarAudCosto(tx)).rejects.toThrow(/length of 1/);
  });

  // 6. importar_movimientos_mp
  const comprobarAudMp = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const res = await enSql(tx, 'importar_movimientos_mp', {
      libro_id: libro, billetera_id: parMp.billetera_mp.id,
      nombre_archivo: 'g7-mp.csv', huella: '5'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-17', tipo_transaccion: 'Transferencia recibida Negocio Ejemplo',
        contraparte: 'Negocio Ejemplo', operacion_mp_id: 'MP-G7-1', monto_neto_centavos: '120000', saldo_centavos: '120000',
      }],
    });
    const aud = await tx<{ id: string }[]>`
      select id::text from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'importar_movimientos_mp'
        and detalle->>'importacion_id' = ${String(res.id)}`;
    expect(aud).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAudMp);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_movimientos_mp(uuid,jsonb)',
      `  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_movimientos_mp', jsonb_build_object(
    'libro_id', p_libro, 'billetera_id', v_billetera.id, 'importacion_id', v_importacion_id,
    'insertadas', v_insertadas, 'propuestas', v_propuestas_creadas, 'traspasos', v_traspasos_detectados));`,
      '  perform 1;');
    await expect(comprobarAudMp(tx)).rejects.toThrow(/length of 1/);
  });

  // Importar realmente 2 propinas MP para probar auditoría de descartar_propina_mp y confirmar_propuestas (propina + reparto).
  await conEstado(importarMovimientosMp(
    solicitud(persona.token, `/libros/${libro}/importaciones/mercado-pago/movimientos`, 'POST', {
      billetera_id: parMp.billetera_mp.id,
      nombre_archivo: 'g7-mp-real.csv',
      contenido: [
        'FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
        '17/11/2026;Transferencia recibida Negocio Ejemplo;MP-G7-DESC;1.100,00;1.100,00',
        '17/11/2026;Transferencia recibida Negocio Ejemplo;MP-G7-CONF;1.200,00;2.300,00',
      ].join('\n'),
    }),
    contexto(libro),
  ), 201);
  const pendMpG7 = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const propDesc = pendMpG7.find((p: { importe_centavos: string }) => p.importe_centavos === '110000');
  const propConf = pendMpG7.find((p: { importe_centavos: string }) => p.importe_centavos === '120000');
  expect(propDesc).toBeDefined();
  expect(propConf).toBeDefined();

  // 7. descartar_propina_mp («no es propina»)
  const comprobarAudDescarte = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'descartar_propina_mp', { libro_id: libro, propuesta_id: propDesc.id, respuesta: 'no_se' });
    const aud = await tx<{ id: string }[]>`
      select id::text from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'descartar_propina_mp' and detalle->>'propuesta_id' = ${propDesc.id}`;
    expect(aud).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAudDescarte);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_propina_mp(uuid,uuid,text,uuid)',
      `  perform finperz_privado.auditar(v_libro.sujeto_id, 'descartar_propina_mp', jsonb_build_object(
    'libro_id', p_libro, 'propuesta_id', p_propuesta, 'respuesta', p_respuesta, 'cuenta_id', v_cuenta));`,
      '  perform 1;');
    await expect(comprobarAudDescarte(tx)).rejects.toThrow(/length of 1/);
  });

  // 8. confirmar_propuestas (propina MP + reparto de propinas + consumo interno)
  const comprobarAudConfirmar = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'corregir_propuesta', { propuesta_id: propMkt.id, costo_centavos: '30000' });
    const antes = await tx<{ n: number }[]>`
      select count(*)::int as n from public.auditoria where sujeto_id = ${sujeto} and accion = 'confirmar_propuestas'`;
    await enSql(tx, 'confirmar_propuestas', { libro_id: libro, propuestas: [propConf.id, propReparto.id, propMkt.id] });
    const despues = await tx<{ id: string }[]>`
      select id::text from public.auditoria where sujeto_id = ${sujeto} and accion = 'confirmar_propuestas'`;
    expect(despues).toHaveLength(antes[0].n + 1);
  };
  await enTransaccionDePrueba(comprobarAudConfirmar);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_propuestas(uuid,jsonb)',
      `  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_propuestas', jsonb_build_object(
    'libro_id', p_libro, 'asientos', v_resultado));`,
      '  perform 1;');
    await expect(comprobarAudConfirmar(tx)).rejects.toThrow(/length of/);
  });
});

test('B-e: anulación desde xlsx inventado asienta sola, consumo interno anulado va a revisión, Eliminada no traba el día y solo persona la resuelve', async () => {
  const { persona, sujeto, libro } = await libroR1B();
  const caja = await cuentaDe(persona, libro, '1.1.01.01');
  const qr = await cuentaDe(persona, libro, '1.1.01.06.50');
  const ventasSalon = await cuentaDe(persona, libro, '4.1.01');
  const publicidad = await cuentaDe(persona, libro, '5.3.09');
  const cmv = await cuentaDe(persona, libro, '5.1.01');

  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: caja.id, canal: 'salon',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'QR', tipo_destino: 'cuenta', cuenta_id: qr.id, canal: 'salon',
  }), contexto(libro)), 200);
  await conEstado(configurarMedio(solicitud(persona.token, `/libros/${libro}/medios-pago`, 'PUT', {
    nombre: 'Marketing', tipo_destino: 'consumo_interno', canal: 'salon',
  }), contexto(libro)), 200);

  // Archivo xlsx inventado entrando por la ruta real POST /libros/[id]/importaciones/fudo (leerFudoVentas).
  const { hojaVentas, hojaPagos, ventas: colV, pagos: colP } = ENCABEZADOS_FUDO.ventas;
  const xlsx = await crearXlsx({
    [hojaVentas]: [
      ...TITULO_3_FILAS,
      [colV.id, colV.fecha, colV.estado, colV.total, colV.cliente],
      // (a) 15/11: venta Cerrada $1.000 + anulación Cerrada -$200 + anulación Marketing -$500 (va a revisión)
      ['V-15A', '15/11/2026', 'Cerrada', '1.000,00', ''],
      ['V-15B', '15/11/2026', 'Cerrada', '-200,00', ''],
      ['V-15M', '15/11/2026', 'Cerrada', '-500,00', ''],
      // (a) 16/11 y 17/11: venta $2.000 QR el 16/11, anulada -$2.000 QR el 17/11 (invierte lados)
      ['V-16', '16/11/2026', 'Cerrada', '2.000,00', ''],
      // (b) 18/11: Eliminada $1.500 sin cancelar + Cerrada $4.000 -> no traba el día; luego «No fue una venta»
      ['V-18E', '18/11/2026', 'Eliminada', '1.500,00', ''],
      ['V-18N', '18/11/2026', 'Cerrada', '4.000,00', ''],
      // (c) 19/11: Eliminada $1.500 sin cancelar + Cerrada $4.000 -> «Sí fue una venta» suma $5.500
      ['V-19E', '19/11/2026', 'Eliminada', '1.500,00', ''],
      ['V-19N', '19/11/2026', 'Cerrada', '4.000,00', ''],
      // Mejora 1 (20/11): resolver «Sí fue una venta» DESPUÉS de confirmar el resumen del día
      ['V-20E', '20/11/2026', 'Eliminada', '1.500,00', ''],
      ['V-20N', '20/11/2026', 'Cerrada', '4.000,00', ''],
      // Mejora 2 (21/11): «Eliminada» con medio Marketing (consumo interno)
      ['V-21EM1', '21/11/2026', 'Eliminada', '900,00', ''],
      ['V-21EM2', '21/11/2026', 'Eliminada', '700,00', ''],
      ['V-21EM3', '21/11/2026', 'Eliminada', '-300,00', ''],
    ],
    [hojaPagos]: [
      [colP.ventaId, colP.fecha, colP.medioPago, colP.importe, colP.cliente, colP.cancelado],
      ['V-15A', '15/11/2026 10:00', 'Efectivo', '1.000,00', '', 'No'],
      ['V-15B', '15/11/2026 11:00', 'Efectivo', '-200,00', '', 'No'],
      ['V-15M', '15/11/2026 12:00', 'Marketing', '-500,00', '', 'No'],
      ['V-16', '16/11/2026 13:00', 'QR', '2.000,00', '', 'No'],
      ['V-16', '17/11/2026 09:00', 'QR', '-2.000,00', '', 'No'],
      ['V-18E', '18/11/2026 10:00', 'Efectivo', '1.500,00', '', 'No'],
      ['V-18N', '18/11/2026 11:00', 'Efectivo', '4.000,00', '', 'No'],
      ['V-19E', '19/11/2026 10:00', 'Efectivo', '1.500,00', '', 'No'],
      ['V-19N', '19/11/2026 11:00', 'Efectivo', '4.000,00', '', 'No'],
      ['V-20E', '20/11/2026 10:00', 'Efectivo', '1.500,00', '', 'No'],
      ['V-20N', '20/11/2026 11:00', 'Efectivo', '4.000,00', '', 'No'],
      ['V-21EM1', '21/11/2026 10:00', 'Marketing', '900,00', '', 'No'],
      ['V-21EM2', '21/11/2026 11:00', 'Marketing', '700,00', '', 'No'],
      ['V-21EM3', '21/11/2026 12:00', 'Marketing', '-300,00', '', 'No'],
    ],
  });

  // Verificación directa del lector: V-15B (anulación Cerrada) llega con requiereIa: false; V-18E (Eliminada) con requiereIa: true.
  const leido = await leerFudoVentas(xlsx);
  expect(leido.movimientos.find((m) => m.ventaId === 'V-15B')).toMatchObject({ tipoMovimiento: 'anulacion', requiereIa: false });
  expect(leido.movimientos.find((m) => m.ventaId === 'V-18E')).toMatchObject({ tipoMovimiento: 'venta', estadoOrigen: 'Eliminada', requiereIa: true });

  await conEstado(importarFudoRuta(
    solicitud(persona.token, `/libros/${libro}/importaciones/fudo`, 'POST', {
      formato: 'fudo_ventas',
      nombre_archivo: 'be-anulaciones-eliminadas.xlsx',
      contenido_base64: Buffer.from(xlsx).toString('base64'),
    }),
    contexto(libro),
  ), 201);

  // B-f: V-15M (anulación Cerrada con medio Marketing) queda como 'anulacion' con requiere_ia = true,
  // NO aparece como «Venta eliminada en Fudo» y ofrece solo descartar_anulacion_consumo_interno.
  const bandejaInicial = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const prop15M = bandejaInicial.find((p: { fudo_venta_id: string }) => p.fudo_venta_id === 'V-15M');
  expect(prop15M).toMatchObject({
    fudo_tipo: 'anulacion', sentido: 'salida', requiere_ia: true,
    acciones_permitidas: ['descartar_anulacion_consumo_interno'],
  });
  expect(prop15M.titulo_bandeja).toBeUndefined();
  expect(prop15M.botones_bandeja).toBeUndefined();

  // Control negativo de anulación en consumo interno: si importar_fudo vuelve a convertir anulaciones a consumo_interno, falla.
  const comprobarAnulacionConsumoInterno = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'ctrl-mkt-anu.xlsx', huella: 'e'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-25', concepto: 'Anulación Fudo · Marketing · #V-25M', sentido: 'salida',
        importe: '50000', propina: '0', medio_pago: 'Marketing', tipo_movimiento: 'anulacion',
        venta_id: 'V-25M', canal_origen: null, detalle: { estado_origen: 'Cerrada' }, requiere_ia: false,
      }],
    });
    const [fila] = await tx<{ fudo_tipo: string; requiere_ia: boolean }[]>`
      select fudo_tipo, requiere_ia from public.propuestas where libro_id = ${libro} and fudo_venta_id = 'V-25M'`;
    expect(fila).toEqual({ fudo_tipo: 'anulacion', requiere_ia: true });
  };
  await enTransaccionDePrueba(comprobarAnulacionConsumoInterno);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)',
      "      coalesce((c.tipo_movimiento = 'consumo_interno' and c.sentido = 'entrada')\n       or (v_formato = 'fudo_ventas' and c.tipo_movimiento = 'venta' and c.sentido = 'entrada'\n           and not c.requiere_ia and c.medio_id is not null and c.medio_estado = 'asignado'\n           and c.medio_tipo_destino = 'consumo_interno'), false) as rama_a",
      "      coalesce((c.tipo_movimiento = 'consumo_interno' and c.sentido = 'entrada')\n       or (v_formato = 'fudo_ventas' and c.medio_id is not null and c.medio_estado = 'asignado'\n           and c.medio_tipo_destino = 'consumo_interno'), false) as rama_a");
    await expect(comprobarAnulacionConsumoInterno(tx)).rejects.toThrow(/consumo_interno/);
  });

  // Control negativo (a): si la anulación V-15B tuviera requiere_ia = true, el 15/11 no netea a $800 y el 17/11 da 409.
  const comprobarAnulacionesAsientan = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const r15 = await enSql(tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-15' });
    const reng15 = await tx<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${String(r15.asiento_id)} order by orden`;
    expect(reng15).toEqual([
      { cuenta_id: caja.id, debe: '80000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '80000' },
    ]);
    const r17 = await enSql(tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-17' });
    const reng17 = await tx<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${String(r17.asiento_id)} order by orden`;
    expect(reng17).toEqual([
      { cuenta_id: qr.id, debe: '0', haber: '200000' },
      { cuenta_id: ventasSalon.id, debe: '200000', haber: '0' },
    ]);
  };
  await enTransaccionDePrueba(comprobarAnulacionesAsientan);
  await enTransaccionDePrueba(async (tx) => {
    await tx`update public.propuestas set requiere_ia = true where libro_id = ${libro} and fudo_tipo = 'anulacion'`;
    await expect(comprobarAnulacionesAsientan(tx)).rejects.toThrow(/to deeply equal/);
  });

  // (a) Ejecución real por API: 15/11 ($800), 16/11 ($2.000 QR) y 17/11 (-$2.000 QR invierte lados sin tocar el 16/11).
  const res15 = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-15' }), contexto(libro),
  ), 200);
  expect(res15).toMatchObject({ propuestas: 2, pendientes_revision: 1 });
  const res16 = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-16' }), contexto(libro),
  ), 200);
  const res17 = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-17' }), contexto(libro),
  ), 200);
  await conPostgres(async (bd) => {
    const reng15 = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${res15.asiento_id} order by orden`;
    expect(reng15).toEqual([
      { cuenta_id: caja.id, debe: '80000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '80000' },
    ]);
    const reng16 = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${res16.asiento_id} order by orden`;
    expect(reng16).toEqual([
      { cuenta_id: qr.id, debe: '200000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '200000' },
    ]);
    const reng17 = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${res17.asiento_id} order by orden`;
    expect(reng17).toEqual([
      { cuenta_id: qr.id, debe: '0', haber: '200000' },
      { cuenta_id: ventasSalon.id, debe: '200000', haber: '0' },
    ]);
  });

  // (b) Bandeja muestra V-18E como «Venta eliminada en Fudo» con fecha, número de venta, importe, medio y los 2 botones.
  const prop18E = bandejaInicial.find((p: { fudo_venta_id: string }) => p.fudo_venta_id === 'V-18E');
  const prop19E = bandejaInicial.find((p: { fudo_venta_id: string }) => p.fudo_venta_id === 'V-19E');
  expect(prop18E).toMatchObject({
    titulo_bandeja: 'Venta eliminada en Fudo',
    fecha: '2026-11-18',
    fudo_venta_id: 'V-18E',
    importe_centavos: '150000',
    medio_pago_nombre: 'Efectivo',
    estado_origen: 'Eliminada',
    acciones_permitidas: ['no_fue_venta', 'si_fue_venta'],
    botones_bandeja: [
      { accion: 'no_fue_venta', etiqueta: 'No fue una venta' },
      { accion: 'si_fue_venta', etiqueta: 'Sí fue una venta' },
    ],
  });
  expect(prop19E).toBeDefined();

  // Control negativo (b): si confirmar_resumen_ventas_fudo traba todo el día ante requiere_ia, el 18/11 da 409 en vez de 200.
  const comprobarNoTrabaDia = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const r18 = await enSql(tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-18' });
    expect(r18).toMatchObject({ propuestas: 1, pendientes_revision: 1 });
    const reng18 = await tx<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${String(r18.asiento_id)} order by orden`;
    expect(reng18).toEqual([
      { cuenta_id: caja.id, debe: '400000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '400000' },
    ]);
  };
  await enTransaccionDePrueba(comprobarNoTrabaDia);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)',
      `    if v_prop.requiere_ia then
      -- Una venta en revisión (ej. Eliminada/Anulada sin cancelar o anulación de consumo interno)
      -- queda pendiente en la bandeja sin trabar el resto de las ventas del día.
      v_omitidas_revision := v_omitidas_revision + 1;
      if v_linea_omitida is null then v_linea_omitida := v_prop.linea; end if;
      continue;
    end if;`,
      `    if v_prop.requiere_ia then
      raise sqlstate 'FZ409' using constraint = 'propuestas_fudo_requiere_revision', message = 'bloquea dia';
    end if;`);
    await expect(comprobarNoTrabaDia(tx)).rejects.toMatchObject({ code: 'FZ409' });
  });

  // (b) Real por API: el 18/11 asienta V-18N ($4.000) aunque V-18E siga pendiente; V-18E queda en bandeja.
  const res18 = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-18' }), contexto(libro),
  ), 200);
  expect(res18).toMatchObject({ propuestas: 1, pendientes_revision: 1 });
  // Si se corre de nuevo el 18/11 cuando solo queda V-18E pendiente, devuelve 409.
  await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-18' }), contexto(libro),
  ), 409);

  // (d) IA bloqueada: 403 en la API (MCP) y 42501 (resolver_venta_fudo_solo_persona) en la base, con control negativo.
  const { id: credId, token: iaToken } = await conEstado(credencial(solicitud(persona.token, `/sujetos/${sujeto}/credenciales`, 'POST', {
    nombre: 'Asistente B-e', segundo_factor: persona.segundoFactor(),
  }), contexto(sujeto)), 201);
  const respIaMcp = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${iaToken}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'resolver_venta_fudo',
        arguments: {
          sujeto_id: sujeto,
          datos: { libro_id: libro, propuesta_id: prop18E.id, decision: 'no_fue_venta' },
          clave_idempotencia: randomUUID(),
        },
      },
    }),
  }));
  expect((await respIaMcp.json()).result?.structuredContent).toMatchObject({ estado: 403 });

  const comprobarIaRechazada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: credId });
    await expect(tx.savepoint((sp) => enSql(sp, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop18E.id, decision: 'no_fue_venta',
    }))).rejects.toMatchObject({ code: '42501', constraint_name: 'resolver_venta_fudo_solo_persona' });
    const [sinCambio] = await tx<{ requiere_ia: boolean; descartada: boolean }[]>`
      select requiere_ia, descartada from public.propuestas where id = ${prop18E.id}`;
    expect(sinCambio).toEqual({ requiere_ia: true, descartada: false });
  };
  await enTransaccionDePrueba(comprobarIaRechazada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      "  if v_contexto.actor_tipo <> 'persona' then",
      '  if false then');
    await expect(comprobarIaRechazada(tx)).rejects.toThrow('promise resolved');
  });

  // Controles negativos G7 para ambas salidas de resolver_venta_fudo.
  const comprobarAudNoFueVenta = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop18E.id, decision: 'no_fue_venta', motivo: 'Error de caja',
    });
    const aud = await tx<{ detalle: Record<string, unknown> }[]>`
      select detalle from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'resolver_venta_fudo'
        and detalle->>'propuesta_id' = ${prop18E.id} and detalle->>'decision' = 'no_fue_venta'`;
    expect(aud).toHaveLength(1);
    expect(aud[0].detalle).toMatchObject({
      venta_id: 'V-18E', estado_origen: 'Eliminada', medio_pago: 'Efectivo',
      importe: '150000', decision: 'no_fue_venta', motivo_descarte: 'fudo_estado_no_venta', motivo: 'Error de caja',
    });
  };
  await enTransaccionDePrueba(comprobarAudNoFueVenta);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      `    perform finperz_privado.auditar(v_libro.sujeto_id, 'resolver_venta_fudo', jsonb_build_object(
      'libro_id', p_libro,
      'propuesta_id', p_propuesta,
      'venta_id', v_prop.fudo_venta_id,
      'estado_origen', v_estado_origen,
      'medio_pago', v_medio.nombre,
      'importe', v_prop.importe::text,
      'decision', 'no_fue_venta',
      'motivo_descarte', 'fudo_estado_no_venta',
      'motivo', v_motivo));`,
      '    perform 1;');
    await expect(comprobarAudNoFueVenta(tx)).rejects.toThrow(/length of 1/);
  });

  const comprobarAudSiFueVenta = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop19E.id, decision: 'si_fue_venta',
    });
    const aud = await tx<{ detalle: Record<string, unknown> }[]>`
      select detalle from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'resolver_venta_fudo'
        and detalle->>'propuesta_id' = ${prop19E.id} and detalle->>'decision' = 'si_fue_venta'`;
    expect(aud).toHaveLength(1);
  };
  await enTransaccionDePrueba(comprobarAudSiFueVenta);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      `    perform finperz_privado.auditar(v_libro.sujeto_id, 'resolver_venta_fudo', jsonb_build_object(
      'libro_id', p_libro,
      'propuesta_id', p_propuesta,
      'venta_id', v_prop.fudo_venta_id,
      'estado_origen', v_estado_origen,
      'medio_pago', v_medio.nombre,
      'importe', v_prop.importe::text,
      'decision', 'si_fue_venta',
      'motivo', v_motivo));`,
      '    perform 1;');
    await expect(comprobarAudSiFueVenta(tx)).rejects.toThrow(/length of 1/);
  });

  // (c) Salida 1 real por API: «No fue una venta» con motivo opcional sobre V-18E.
  const desc18 = await conEstado(resolverVentaFudo(
    solicitud(persona.token, `/libros/${libro}/propuestas/${prop18E.id}/resolver-venta-fudo`, 'POST', {
      decision: 'no_fue_venta', motivo: 'Ticket cargado por error en caja',
    }),
    { params: Promise.resolve({ id: libro, propuestaId: prop18E.id }) },
  ), 200);
  expect(desc18).toMatchObject({
    id: prop18E.id, decision: 'no_fue_venta', descartada: true,
    motivo_descarte: 'fudo_estado_no_venta', motivo: 'Ticket cargado por error en caja',
  });

  // Control negativo de descartadas en resumen: sin `and not descartada`, el 18/11 asentaría V-18E ($1.500).
  const comprobarDescartadaNoAsienta = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const r = await enSql(tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-18' });
    expect(r).toMatchObject({ asiento_id: null, propuestas: 0 });
  };
  await enTransaccionDePrueba(comprobarDescartadaNoAsienta);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)',
      '      and asiento_id is null and not descartada',
      '      and asiento_id is null');
    await expect(comprobarDescartadaNoAsienta(tx)).rejects.toThrow(/propuestas/);
  });

  // (c) Salida 2 real por API: «Sí fue una venta» sobre V-19E -> el 19/11 asienta $5.500 ($4.000 + $1.500).
  const conf19 = await conEstado(resolverVentaFudo(
    solicitud(persona.token, `/libros/${libro}/propuestas/${prop19E.id}/resolver-venta-fudo`, 'POST', {
      decision: 'si_fue_venta',
    }),
    { params: Promise.resolve({ id: libro, propuestaId: prop19E.id }) },
  ), 200);
  expect(conf19).toMatchObject({ id: prop19E.id, decision: 'si_fue_venta', descartada: false, requiere_ia: false });
  const res19 = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-19' }), contexto(libro),
  ), 200);
  expect(res19).toMatchObject({ propuestas: 2, pendientes_revision: 0 });
  await conPostgres(async (bd) => {
    const reng19 = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${res19.asiento_id} order by orden`;
    expect(reng19).toEqual([
      { cuenta_id: caja.id, debe: '550000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '550000' },
    ]);
  });

  // B-f: resolver_venta_fudo rechaza V-15M (estado Cerrada, anulación de consumo interno) con 409 sin cambiarla,
  // con control negativo en rojo al quitar la guarda de estado Cerrada.
  await conEstado(resolverVentaFudo(
    solicitud(persona.token, `/libros/${libro}/propuestas/${prop15M.id}/resolver-venta-fudo`, 'POST', { decision: 'si_fue_venta' }),
    { params: Promise.resolve({ id: libro, propuestaId: prop15M.id }) },
  ), 409);
  const comprobarRechazaCerradaEnResolver = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop15M.id, decision: 'si_fue_venta',
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_fudo_sin_revision_estado' });
    const [sinCambio] = await tx<{ requiere_ia: boolean; descartada: boolean }[]>`
      select requiere_ia, descartada from public.propuestas where id = ${prop15M.id}`;
    expect(sinCambio).toEqual({ requiere_ia: true, descartada: false });
  };
  await enTransaccionDePrueba(comprobarRechazaCerradaEnResolver);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      "     or lower(v_estado_origen) = 'cerrada' then",
      '     or false then');
    await expect(comprobarRechazaCerradaEnResolver(tx)).rejects.toThrow(/to match object/);
  });

  // B-f: IA bloqueada en descartar_anulacion_consumo_interno (403 MCP y 42501 SQL) con control negativo en rojo.
  const respIaDescarteMkt = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${iaToken}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'descartar_anulacion_consumo_interno',
        arguments: {
          sujeto_id: sujeto,
          datos: { libro_id: libro, propuesta_id: prop15M.id },
          clave_idempotencia: randomUUID(),
        },
      },
    }),
  }));
  expect((await respIaDescarteMkt.json()).result?.structuredContent).toMatchObject({ estado: 403 });

  const comprobarIaDescarteMkt = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'ia', canal: 'mcp', credencial_id: credId });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: prop15M.id,
    }))).rejects.toMatchObject({ code: '42501', constraint_name: 'descartar_anulacion_consumo_interno_solo_persona' });
  };
  await enTransaccionDePrueba(comprobarIaDescarteMkt);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "  if v_contexto.actor_tipo <> 'persona' then",
      '  if false then');
    await expect(comprobarIaDescarteMkt(tx)).rejects.toThrow('promise resolved');
  });

  // B-f: auditoría G7 de descartar_anulacion_consumo_interno con control negativo en rojo.
  const comprobarAudDescarteMkt = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: prop15M.id, motivo: 'Consumo interno revertido en Fudo',
    });
    const aud = await tx<{ detalle: Record<string, unknown> }[]>`
      select detalle from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'descartar_anulacion_consumo_interno'
        and detalle->>'propuesta_id' = ${prop15M.id}`;
    expect(aud).toHaveLength(1);
    expect(aud[0].detalle).toMatchObject({
      venta_id: 'V-15M', medio_pago: 'Marketing', importe: '50000',
      motivo_descarte: 'anulacion_consumo_interno', motivo: 'Consumo interno revertido en Fudo',
    });
  };
  await enTransaccionDePrueba(comprobarAudDescarteMkt);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      `  perform finperz_privado.auditar(v_libro.sujeto_id, 'descartar_anulacion_consumo_interno', jsonb_build_object(
    'libro_id', p_libro,
    'propuesta_id', p_propuesta,
    'venta_id', v_prop.fudo_venta_id,
    'medio_pago', v_medio.nombre,
    'importe', v_prop.importe::text,
    'motivo_descarte', 'anulacion_consumo_interno',
    'entradas_descartadas', v_entradas_descartadas,
    'asientos_a_revertir', v_asientos_revertir,
    'aviso', v_aviso,
    'motivo', v_motivo));`,
      '  perform 1;');
    await expect(comprobarAudDescarteMkt(tx)).rejects.toThrow(/length of 1/);
  });

  // B-f real por API: persona descarta V-15M y el 15/11 sigue en $800 sin pendientes.
  const desc15M = await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${prop15M.id}/descartar-anulacion-consumo-interno`, 'POST', {
      motivo: 'Consumo interno revertido en Fudo',
    }),
    { params: Promise.resolve({ id: libro, propuestaId: prop15M.id }) },
  ), 200);
  expect(desc15M).toMatchObject({
    id: prop15M.id, descartada: true, motivo_descarte: 'anulacion_consumo_interno',
  });
  const res15Despues = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-15' }), contexto(libro),
  ), 200);
  expect(res15Despues).toMatchObject({ asiento_id: null, propuestas: 0, pendientes_revision: 0 });

  // Mejora 1 (20/11): resolver «Sí fue una venta» DESPUÉS del resumen genera un segundo asiento y no toca el primero.
  const prop20E = bandejaInicial.find((p: { fudo_venta_id: string }) => p.fudo_venta_id === 'V-20E');
  expect(prop20E).toBeDefined();
  const res20Primero = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-20' }), contexto(libro),
  ), 200);
  expect(res20Primero).toMatchObject({ propuestas: 1, pendientes_revision: 1 });
  await conEstado(resolverVentaFudo(
    solicitud(persona.token, `/libros/${libro}/propuestas/${prop20E.id}/resolver-venta-fudo`, 'POST', { decision: 'si_fue_venta' }),
    { params: Promise.resolve({ id: libro, propuestaId: prop20E.id }) },
  ), 200);
  const res20Segundo = await conEstado(confirmarResumenFudo(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen`, 'POST', { fecha: '2026-11-20' }), contexto(libro),
  ), 200);
  expect(res20Segundo.asiento_id).toBeTruthy();
  expect(res20Segundo.asiento_id).not.toBe(res20Primero.asiento_id);
  expect(res20Segundo).toMatchObject({ propuestas: 1, pendientes_revision: 0 });
  await conPostgres(async (bd) => {
    const reng20A = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${res20Primero.asiento_id} order by orden`;
    expect(reng20A).toEqual([
      { cuenta_id: caja.id, debe: '400000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '400000' },
    ]);
    const reng20B = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${res20Segundo.asiento_id} order by orden`;
    expect(reng20B).toEqual([
      { cuenta_id: caja.id, debe: '150000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '150000' },
    ]);
  });

  // Mejora 2 (21/11): «Eliminada» con medio Marketing (consumo interno) llega como «Venta eliminada en Fudo»:
  // V-21EM1 -> «No fue una venta» (descartada); V-21EM2 -> «Sí fue una venta» pasa a consumo_interno y asienta Debe Publicidad / Haber CMV.
  // B-i #7 + mejora de salida única: V-21EM3 (anulación «Eliminada» con Marketing) ofrece SOLO descartar_anulacion_consumo_interno
  // en la bandeja (sin título ni botones de Venta eliminada) y resolver_venta_fudo la rechaza tanto con no_fue_venta como con si_fue_venta.
  const prop21EM1 = bandejaInicial.find((p: { fudo_venta_id: string }) => p.fudo_venta_id === 'V-21EM1');
  const prop21EM2 = bandejaInicial.find((p: { fudo_venta_id: string }) => p.fudo_venta_id === 'V-21EM2');
  const prop21EM3 = bandejaInicial.find((p: { fudo_venta_id: string }) => p.fudo_venta_id === 'V-21EM3');
  expect(prop21EM1).toMatchObject({
    fudo_tipo: 'venta', requiere_ia: true, titulo_bandeja: 'Venta eliminada en Fudo',
    acciones_permitidas: ['no_fue_venta', 'si_fue_venta'],
  });
  expect(prop21EM2).toMatchObject({
    fudo_tipo: 'venta', requiere_ia: true, titulo_bandeja: 'Venta eliminada en Fudo',
  });
  expect(prop21EM3).toMatchObject({
    fudo_tipo: 'anulacion', sentido: 'salida', requiere_ia: true,
    acciones_permitidas: ['descartar_anulacion_consumo_interno'],
  });
  expect(prop21EM3.titulo_bandeja).toBeUndefined();
  expect(prop21EM3.botones_bandeja).toBeUndefined();
  // Mejora: V-21EM3 tiene una sola salida; resolver_venta_fudo la rechaza con 409 en ambas decisiones.
  const comprobarAnulacionEliminadaMktUnaSolaSalida = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop21EM3.id, decision: 'no_fue_venta',
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'consumo_interno_anulacion_en_revision' });
    await expect(tx.savepoint((sp) => enSql(sp, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop21EM3.id, decision: 'si_fue_venta',
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'consumo_interno_anulacion_en_revision' });
  };
  await enTransaccionDePrueba(comprobarAnulacionEliminadaMktUnaSolaSalida);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      "  if v_medio.id is not null and v_medio.tipo_destino = 'consumo_interno'\n     and v_prop.fudo_tipo = 'anulacion' then",
      '  if false then');
    await expect(comprobarAnulacionEliminadaMktUnaSolaSalida(tx)).rejects.toThrow('promise resolved');
  });
  await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${prop21EM3.id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: prop21EM3.id }) },
  ), 200);
  // Control negativo de Mejora 2: si importar_fudo convierte a consumo_interno sin mirar v_requiere_ia, una Eliminada pierde fudo_tipo = 'venta'.
  const comprobarEliminadaConsumoInternoNoSeConvierte = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'ctrl-elim-mkt.xlsx', huella: 'f'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-26', concepto: 'Venta Fudo (Eliminada) · Marketing · #V-26EM', sentido: 'entrada',
        importe: '90000', propina: '0', medio_pago: 'Marketing', tipo_movimiento: 'venta',
        venta_id: 'V-26EM', canal_origen: null, detalle: { estado_origen: 'Eliminada' }, requiere_ia: true,
      }],
    });
    const [fila] = await tx<{ fudo_tipo: string; requiere_ia: boolean }[]>`
      select fudo_tipo, requiere_ia from public.propuestas where libro_id = ${libro} and fudo_venta_id = 'V-26EM'`;
    expect(fila).toEqual({ fudo_tipo: 'venta', requiere_ia: true });
  };
  await enTransaccionDePrueba(comprobarEliminadaConsumoInternoNoSeConvierte);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)',
      '           and not c.requiere_ia and c.medio_id is not null',
      '           and c.medio_id is not null');
    await expect(comprobarEliminadaConsumoInternoNoSeConvierte(tx)).rejects.toThrow(/consumo_interno/);
  });

  // Control negativo g7n (Arquitecto): auditoría G7 de resolver_venta_fudo en la rama consumo_interno (:2261).
  const comprobarAudSiFueVentaConsumoInterno = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop21EM2.id, decision: 'si_fue_venta', motivo: 'Consumo real de marketing',
    });
    const aud = await tx<{ detalle: Record<string, unknown> }[]>`
      select detalle from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'resolver_venta_fudo'
        and detalle->>'propuesta_id' = ${prop21EM2.id} and detalle->>'decision' = 'si_fue_venta'`;
    expect(aud).toHaveLength(1);
    expect(aud[0].detalle).toMatchObject({
      venta_id: 'V-21EM2', estado_origen: 'Eliminada', medio_pago: 'Marketing',
      decision: 'si_fue_venta', fudo_tipo: 'consumo_interno', motivo: 'Consumo real de marketing',
    });
  };
  await enTransaccionDePrueba(comprobarAudSiFueVentaConsumoInterno);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      `      perform finperz_privado.auditar(v_libro.sujeto_id, 'resolver_venta_fudo', jsonb_build_object(
        'libro_id', p_libro,
        'propuesta_id', p_propuesta,
        'venta_id', v_prop.fudo_venta_id,
        'estado_origen', v_estado_origen,
        'medio_pago', v_medio.nombre,
        'importe', v_prop.importe::text,
        'decision', 'si_fue_venta',
        'fudo_tipo', 'consumo_interno',
        'motivo', v_motivo));`,
      '      perform 1;');
    await expect(comprobarAudSiFueVentaConsumoInterno(tx)).rejects.toThrow(/length of 1/);
  });

  await conEstado(resolverVentaFudo(
    solicitud(persona.token, `/libros/${libro}/propuestas/${prop21EM1.id}/resolver-venta-fudo`, 'POST', { decision: 'no_fue_venta' }),
    { params: Promise.resolve({ id: libro, propuestaId: prop21EM1.id }) },
  ), 200);
  const res21EM2 = await conEstado(resolverVentaFudo(
    solicitud(persona.token, `/libros/${libro}/propuestas/${prop21EM2.id}/resolver-venta-fudo`, 'POST', { decision: 'si_fue_venta' }),
    { params: Promise.resolve({ id: libro, propuestaId: prop21EM2.id }) },
  ), 200);
  expect(res21EM2).toMatchObject({ id: prop21EM2.id, decision: 'si_fue_venta', fudo_tipo: 'consumo_interno', requiere_ia: true });
  await conEstado(corregirPropuesta(
    solicitud(persona.token, `/propuestas/${prop21EM2.id}`, 'PATCH', { costo_centavos: '25000' }),
    contexto(prop21EM2.id),
  ), 200);
  const conf21EM2 = await conEstado(confirmarPropuestas(
    solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', { propuestas: [prop21EM2.id] }),
    contexto(libro),
  ), 201);
  await conPostgres(async (bd) => {
    const reng = await bd<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id, debe::text, haber::text from public.renglones where asiento_id = ${conf21EM2.asientos[0].asiento_id} order by orden`;
    expect(reng).toEqual([
      { cuenta_id: publicidad.id, debe: '25000', haber: '0' },
      { cuenta_id: cmv.id, debe: '0', haber: '25000' },
    ]);
  });

  // B-g, B-h y B-i: controles negativos de configurar_medio_pago, resumen, confirmar_propuestas,
  // resolver_venta_fudo, descartar_anulacion_consumo_interno y bandeja.
  // 1 y 2. configurar_medio_pago asignado DESPUÉS de importar: solo convierte entradas Cerradas a consumo_interno,
  // mantiene una «Eliminada» como venta en revisión (B-i #3) y pasa las anulaciones a revisión (requiere_ia = true).
  const xlsxCanje = await crearXlsx({
    [hojaVentas]: [
      ...TITULO_3_FILAS,
      [colV.id, colV.fecha, colV.estado, colV.total, colV.cliente],
      ['V-22C1', '22/11/2026', 'Cerrada', '1.000,00', ''],
      ['V-22C2', '22/11/2026', 'Cerrada', '-300,00', ''],
      ['V-22CE', '22/11/2026', 'Eliminada', '400,00', ''],
      ['V-22CEA', '22/11/2026', 'Eliminada', '-100,00', ''],
    ],
    [hojaPagos]: [
      [colP.ventaId, colP.fecha, colP.medioPago, colP.importe, colP.cliente, colP.cancelado],
      ['V-22C1', '22/11/2026 10:00', 'Canje', '1.000,00', '', 'No'],
      ['V-22C2', '22/11/2026 11:00', 'Canje', '-300,00', '', 'No'],
      ['V-22CE', '22/11/2026 12:00', 'Canje', '400,00', '', 'No'],
      ['V-22CEA', '22/11/2026 12:05', 'Canje', '-100,00', '', 'No'],
    ],
  });
  await conEstado(importarFudoRuta(
    solicitud(persona.token, `/libros/${libro}/importaciones/fudo`, 'POST', {
      formato: 'fudo_ventas',
      nombre_archivo: 'bg-canje-pendiente.xlsx',
      contenido_base64: Buffer.from(xlsxCanje).toString('base64'),
    }),
    contexto(libro),
  ), 201);

  const comprobarConfigurarMedioConsumoInterno = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'consumo_interno', canal: 'salon',
    });
    const filas = await tx<{ fudo_venta_id: string; fudo_tipo: string; requiere_ia: boolean; cuenta_origen_id: string }[]>`
      select fudo_venta_id, fudo_tipo, requiere_ia, cuenta_origen_id::text from public.propuestas
      where libro_id = ${libro} and fudo_venta_id in ('V-22C1', 'V-22C2', 'V-22CE') order by fudo_venta_id`;
    expect(filas).toEqual([
      { fudo_venta_id: 'V-22C1', fudo_tipo: 'consumo_interno', requiere_ia: true, cuenta_origen_id: cmv.id },
      { fudo_venta_id: 'V-22C2', fudo_tipo: 'anulacion', requiere_ia: true, cuenta_origen_id: caja.id },
      { fudo_venta_id: 'V-22CE', fudo_tipo: 'venta', requiere_ia: true, cuenta_origen_id: caja.id },
    ]);
  };
  await enTransaccionDePrueba(comprobarConfigurarMedioConsumoInterno);
  // Control negativo B-g #1: sin `and sentido = 'entrada'`, la anulación se convierte a consumo_interno.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_medio_pago(uuid,jsonb)',
      "        and fudo_tipo in ('venta', 'consumo_interno') and sentido = 'entrada'",
      "        and fudo_tipo in ('venta', 'anulacion', 'consumo_interno')");
    await expect(comprobarConfigurarMedioConsumoInterno(tx)).rejects.toThrow(/to deeply equal/);
  });
  // Control negativo B-i #3: sin el filtro de estado Cerrada (:1212), V-22CE («Eliminada») pasa a consumo_interno.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_medio_pago(uuid,jsonb)',
      "        and coalesce(lower(btrim(fudo_detalle->>'estado_origen')), 'cerrada') = 'cerrada'\n        and asiento_id is null and not descartada;",
      '        and true\n        and asiento_id is null and not descartada;');
    await expect(comprobarConfigurarMedioConsumoInterno(tx)).rejects.toThrow(/to deeply equal/);
  });
  // Control negativo B-g #2: sin `requiere_ia = true` en el segundo update, la anulación queda en requiere_ia = false.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_medio_pago(uuid,jsonb)',
      `    update public.propuestas
      set fudo_tipo = 'anulacion',
          contrapartida_id = null,
          requiere_ia = true`,
      `    update public.propuestas
      set fudo_tipo = 'anulacion',
          contrapartida_id = null,
          requiere_ia = requiere_ia`);
    await expect(comprobarConfigurarMedioConsumoInterno(tx)).rejects.toThrow(/to deeply equal/);
  });

  // B-h, B-l #1 y B-m: configurar «Canje» como consumo_interno, resolver V-22CE con «Sí» (toma 5.3.09)
  // y luego corregirlo a cuenta (Caja) saca de revisión las Cerradas, limpia la contrapartida 5.3.09 de V-22CE,
  // mantiene V-22CE y V-22CEA en revisión, y el resumen del 22/11 asienta $700 ($1.000 - $300).
  const comprobarCorregirMedioDesdeConsumoInterno = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'consumo_interno', canal: 'salon',
    });
    const [filaCe] = await tx<{ id: string }[]>`
      select id::text from public.propuestas where libro_id = ${libro} and fudo_venta_id = 'V-22CE'`;
    await enSql(tx, 'resolver_venta_fudo', { libro_id: libro, propuesta_id: filaCe.id, decision: 'si_fue_venta' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'cuenta', cuenta_id: caja.id, canal: 'salon',
    });
    const filas = await tx<{ fudo_venta_id: string; fudo_tipo: string; requiere_ia: boolean; cuenta_origen_id: string; contrapartida_id: string | null }[]>`
      select fudo_venta_id, fudo_tipo, requiere_ia, cuenta_origen_id::text, contrapartida_id::text from public.propuestas
      where libro_id = ${libro} and fudo_venta_id in ('V-22C1', 'V-22C2', 'V-22CE', 'V-22CEA') order by fudo_venta_id`;
    expect(filas).toEqual([
      { fudo_venta_id: 'V-22C1', fudo_tipo: 'venta', requiere_ia: false, cuenta_origen_id: caja.id, contrapartida_id: ventasSalon.id },
      { fudo_venta_id: 'V-22C2', fudo_tipo: 'anulacion', requiere_ia: false, cuenta_origen_id: caja.id, contrapartida_id: ventasSalon.id },
      { fudo_venta_id: 'V-22CE', fudo_tipo: 'venta', requiere_ia: true, cuenta_origen_id: caja.id, contrapartida_id: null },
      { fudo_venta_id: 'V-22CEA', fudo_tipo: 'anulacion', requiere_ia: true, cuenta_origen_id: caja.id, contrapartida_id: null },
    ]);
    const res22 = (await enSql(
      tx, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-22' },
    )) as { asiento_id: string; propuestas: number; pendientes_revision: number };
    expect(res22).toMatchObject({ propuestas: 2, pendientes_revision: 2 });
    const reng22 = await tx<{ cuenta_id: string; debe: string; haber: string }[]>`
      select cuenta_id::text, debe::text, haber::text from public.renglones where asiento_id = ${res22.asiento_id} order by orden`;
    expect(reng22).toEqual([
      { cuenta_id: caja.id, debe: '70000', haber: '0' },
      { cuenta_id: ventasSalon.id, debe: '0', haber: '70000' },
    ]);
  };
  await enTransaccionDePrueba(comprobarCorregirMedioDesdeConsumoInterno);
  // Control negativo B-m: sin el brazo `when fudo_tipo = 'consumo_interno' and sentido = 'entrada' then null`
  // en la rama cuenta, V-22CE conserva la contrapartida 5.3.09 vieja.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_medio_pago(uuid,jsonb)',
      "            when fudo_tipo = 'consumo_interno' and sentido = 'entrada'\n              then null",
      '            when false\n              then null');
    await expect(comprobarCorregirMedioDesdeConsumoInterno(tx)).rejects.toThrow(/to deeply equal/);
  });
  // Control negativo B-h: si v_tipo = 'cuenta' no baja requiere_ia en las Cerradas que eran consumo_interno/anulación, falla.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_medio_pago(uuid,jsonb)',
      `          requiere_ia = case
            when fudo_tipo in ('anulacion', 'consumo_interno')
                 and coalesce(lower(btrim(fudo_detalle->>'estado_origen')), 'cerrada') = 'cerrada'
              then false
            else requiere_ia
          end,
          cuenta_origen_id = case when fudo_tipo = 'gasto' and fudo_detalle->>'de_caja' = 'false'
            then finperz_privado.fuera_de_caja_local(p_libro, v_cuenta)`,
      `          requiere_ia = requiere_ia,
          cuenta_origen_id = case when fudo_tipo = 'gasto' and fudo_detalle->>'de_caja' = 'false'
            then finperz_privado.fuera_de_caja_local(p_libro, v_cuenta)`);
    await expect(comprobarCorregirMedioDesdeConsumoInterno(tx)).rejects.toThrow(/to deeply equal/);
  });
  // Control negativo B-l #1: sin el filtro Cerrada en requiere_ia de la rama cuenta, V-22CEA («Eliminada») pierde requiere_ia.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_medio_pago(uuid,jsonb)',
      `          requiere_ia = case
            when fudo_tipo in ('anulacion', 'consumo_interno')
                 and coalesce(lower(btrim(fudo_detalle->>'estado_origen')), 'cerrada') = 'cerrada'
              then false
            else requiere_ia
          end,
          cuenta_origen_id = case when fudo_tipo = 'gasto' and fudo_detalle->>'de_caja' = 'false'
            then finperz_privado.fuera_de_caja_local(p_libro, v_cuenta)`,
      `          requiere_ia = case
            when fudo_tipo in ('anulacion', 'consumo_interno')
              then false
            else requiere_ia
          end,
          cuenta_origen_id = case when fudo_tipo = 'gasto' and fudo_detalle->>'de_caja' = 'false'
            then finperz_privado.fuera_de_caja_local(p_libro, v_cuenta)`);
    await expect(comprobarCorregirMedioDesdeConsumoInterno(tx)).rejects.toThrow(/to deeply equal/);
  });

  // Control negativo h6 (Arquitecto): configurar_medio_pago (:1213, `and coalesce(fudo_propina, 0) = 0`)
  // no asigna contrapartida de ventas a una venta con propina > 0 importada antes de configurar el medio,
  // mientras sí la asigna a una venta sin propina del mismo medio.
  const comprobarConfigurarMedioPropinaFudo = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'ctrl-h6-propina-medio.xlsx', huella: 'a6'.repeat(32),
      filas: [
        {
          linea: 2, fecha: '2026-11-22', concepto: 'Venta Fudo · Tarjeta Naranja · #V-22PR1', sentido: 'entrada',
          importe: '100000', propina: '15000', medio_pago: 'Tarjeta Naranja', tipo_movimiento: 'venta',
          venta_id: 'V-22PR1', canal_origen: null, detalle: { estado_origen: 'Cerrada' }, requiere_ia: false,
        },
        {
          linea: 3, fecha: '2026-11-22', concepto: 'Venta Fudo · Tarjeta Naranja · #V-22PR2', sentido: 'entrada',
          importe: '200000', propina: '0', medio_pago: 'Tarjeta Naranja', tipo_movimiento: 'venta',
          venta_id: 'V-22PR2', canal_origen: null, detalle: { estado_origen: 'Cerrada' }, requiere_ia: false,
        },
      ],
    });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Tarjeta Naranja', tipo_destino: 'cuenta', cuenta_id: caja.id, canal: 'salon',
    });
    const filas = await tx<{ fudo_venta_id: string; fudo_propina: string; contrapartida_id: string | null }[]>`
      select fudo_venta_id, fudo_propina::text, contrapartida_id::text from public.propuestas
      where libro_id = ${libro} and fudo_venta_id in ('V-22PR1', 'V-22PR2') order by fudo_venta_id`;
    expect(filas).toEqual([
      { fudo_venta_id: 'V-22PR1', fudo_propina: '15000', contrapartida_id: null },
      { fudo_venta_id: 'V-22PR2', fudo_propina: '0', contrapartida_id: ventasSalon.id },
    ]);
  };
  await enTransaccionDePrueba(comprobarConfigurarMedioPropinaFudo);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_medio_pago(uuid,jsonb)',
      '                 and coalesce(fudo_propina, 0) = 0',
      '                 and true');
    await expect(comprobarConfigurarMedioPropinaFudo(tx)).rejects.toThrow(/to deeply equal/);
  });

  // B-h y B-l #2 y #3: corregir «Canje» de consumo_interno a cuenta_corriente_clientes recupera V-22C1 (venta) y V-22C2 (requiere_ia = false)
  // y mantiene V-22CEA en revisión, además de limpiar la contrapartida 5.3.09 de una Eliminada resuelta previamente como consumo_interno.
  const comprobarCorregirMedioACuentaCorriente = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'consumo_interno', canal: 'salon',
    });
    const [filaCe] = await tx<{ id: string }[]>`
      select id::text from public.propuestas where libro_id = ${libro} and fudo_venta_id = 'V-22CE'`;
    await enSql(tx, 'resolver_venta_fudo', { libro_id: libro, propuesta_id: filaCe.id, decision: 'si_fue_venta' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'cuenta_corriente_clientes', canal: 'salon',
    });
    const filas = await tx<{ fudo_venta_id: string; fudo_tipo: string; requiere_ia: boolean; contrapartida_id: string | null }[]>`
      select fudo_venta_id, fudo_tipo, requiere_ia, contrapartida_id::text from public.propuestas
      where libro_id = ${libro} and fudo_venta_id in ('V-22C1', 'V-22C2', 'V-22CE', 'V-22CEA') order by fudo_venta_id`;
    expect(filas).toEqual([
      { fudo_venta_id: 'V-22C1', fudo_tipo: 'venta', requiere_ia: false, contrapartida_id: null },
      { fudo_venta_id: 'V-22C2', fudo_tipo: 'anulacion', requiere_ia: false, contrapartida_id: null },
      { fudo_venta_id: 'V-22CE', fudo_tipo: 'venta', requiere_ia: true, contrapartida_id: null },
      { fudo_venta_id: 'V-22CEA', fudo_tipo: 'anulacion', requiere_ia: true, contrapartida_id: null },
    ]);
  };
  await enTransaccionDePrueba(comprobarCorregirMedioACuentaCorriente);
  // Control negativo B-l #2: rama cuenta_corriente_clientes sin bajar requiere_ia.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_medio_pago(uuid,jsonb)',
      `          requiere_ia = case
            when fudo_tipo in ('anulacion', 'consumo_interno')
                 and coalesce(lower(btrim(fudo_detalle->>'estado_origen')), 'cerrada') = 'cerrada'
              then false
            else requiere_ia
          end,
          cuenta_origen_id = case when fudo_tipo = 'gasto' and fudo_detalle->>'de_caja' = 'false'
            then finperz_privado.fuera_de_caja_local(p_libro, coalesce(v_caja_cta.id, cuenta_origen_id))`,
      `          requiere_ia = requiere_ia,
          cuenta_origen_id = case when fudo_tipo = 'gasto' and fudo_detalle->>'de_caja' = 'false'
            then finperz_privado.fuera_de_caja_local(p_libro, coalesce(v_caja_cta.id, cuenta_origen_id))`);
    await expect(comprobarCorregirMedioACuentaCorriente(tx)).rejects.toThrow(/to deeply equal/);
  });
  // Control negativo B-l #3: rama cuenta_corriente_clientes sin devolver fudo_tipo a venta.
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.configurar_medio_pago(uuid,jsonb)',
      `    v_caja_cta := finperz_privado.cuenta_por_rol(p_libro, 'caja');
    update public.propuestas
      set fudo_tipo = case
            when fudo_tipo = 'consumo_interno' and sentido = 'entrada' then 'venta'
            else fudo_tipo
          end,`,
      `    v_caja_cta := finperz_privado.cuenta_por_rol(p_libro, 'caja');
    update public.propuestas
      set fudo_tipo = fudo_tipo,`);
    await expect(comprobarCorregirMedioACuentaCorriente(tx)).rejects.toThrow(/to deeply equal/);
  });

  // 3. Control negativo B-g #3: resumen diario bloquea con FZ409 (consumo_interno_anulacion_en_revision)
  // si una propuesta de consumo interno llegara sin requiere_ia (estado armado por SQL defensivo).
  const comprobarResumenBloqueaConsumoInterno = async (tx: TransaccionPrueba) => {
    await tx`update public.propuestas set descartada = false, requiere_ia = false where id = ${prop15M.id}`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: '2026-11-15' })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'consumo_interno_anulacion_en_revision' });
  };
  await enTransaccionDePrueba(comprobarResumenBloqueaConsumoInterno);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)',
      "    if v_medio.tipo_destino = 'consumo_interno' then",
      '    if false then');
    await expect(comprobarResumenBloqueaConsumoInterno(tx)).rejects.toThrow(/to match object/);
  });

  // 4. Control negativo B-g #4: confirmar_propuestas bloquea consumo_interno con sentido = 'salida' (FZ409, estado armado por SQL defensivo).
  const comprobarConfirmarBloqueaConsumoInternoSalida = async (tx: TransaccionPrueba) => {
    await tx`
      update public.propuestas
        set descartada = false, fudo_tipo = 'consumo_interno', sentido = 'salida',
            fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || '{"costo_centavos":"10000"}'::jsonb
      where id = ${prop15M.id}`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'confirmar_propuestas', { libro_id: libro, propuestas: [prop15M.id] })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'consumo_interno_anulacion_en_revision' });
  };
  await enTransaccionDePrueba(comprobarConfirmarBloqueaConsumoInternoSalida);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_propuestas(uuid,jsonb)',
      "      if v_propuesta.sentido = 'salida' then",
      '      if false then');
    await expect(comprobarConfirmarBloqueaConsumoInternoSalida(tx)).rejects.toThrow('promise resolved');
  });

  // 5, 6 y 7 + B-i #1 y #2: controles negativos individuales de cada cláusula de resolver_venta_fudo.
  const bandeja22 = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const prop22C1 = bandeja22.find((p: { fudo_venta_id: string }) => p.fudo_venta_id === 'V-22C1');
  const prop22C2 = bandeja22.find((p: { fudo_venta_id: string }) => p.fudo_venta_id === 'V-22C2');
  const prop22CE = bandeja22.find((p: { fudo_venta_id: string }) => p.fudo_venta_id === 'V-22CE');
  expect(prop22C1).toBeDefined();
  expect(prop22C2).toBeDefined();
  expect(prop22CE).toBeDefined();

  // B-i #6 (bandeja `&& esEstadoInusual` en index.ts:875): una Cerrada con requiere_ia = true
  // NO puede mostrarse como «Venta eliminada en Fudo» en GET /propuestas.
  await conPostgres(async (bd) => {
    await bd`update public.propuestas set requiere_ia = true where id = ${prop22C1.id}`;
  });
  try {
    const bandejaCerradaIa = await conEstado(
      bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200,
    );
    const itemCerradaIa = bandejaCerradaIa.find((p: { id: string }) => p.id === prop22C1.id);
    expect(itemCerradaIa).toMatchObject({ fudo_tipo: 'venta', requiere_ia: true });
    expect(itemCerradaIa.titulo_bandeja).toBeUndefined();
    expect(itemCerradaIa.botones_bandeja).toBeUndefined();
  } finally {
    await conPostgres(async (bd) => {
      await bd`update public.propuestas set requiere_ia = false where id = ${prop22C1.id}`;
    });
  }

  // B-g #5: cláusula `or lower(v_estado_origen) = 'cerrada'` (venta Cerrada con requiere_ia = true).
  const comprobarResolverCerrada = async (tx: TransaccionPrueba) => {
    await tx`update public.propuestas set requiere_ia = true where id = ${prop22C1.id}`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop22C1.id, decision: 'no_fue_venta',
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_fudo_sin_revision_estado' });
  };
  await enTransaccionDePrueba(comprobarResolverCerrada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      "     or lower(v_estado_origen) = 'cerrada' then",
      '     or false then');
    await expect(comprobarResolverCerrada(tx)).rejects.toThrow('promise resolved');
  });

  // B-i #1: cláusula `or not v_prop.requiere_ia` (una «Eliminada» ya resuelta con «Sí» y todavía sin asentar).
  const comprobarResolverSinRequiereIa = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop22CE.id, decision: 'si_fue_venta',
    });
    await expect(tx.savepoint((sp) => enSql(sp, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop22CE.id, decision: 'no_fue_venta',
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_fudo_sin_revision_estado' });
  };
  await enTransaccionDePrueba(comprobarResolverSinRequiereIa);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      '     or not v_prop.requiere_ia',
      '     or false');
    await expect(comprobarResolverSinRequiereIa(tx)).rejects.toThrow('promise resolved');
  });

  // B-i #2: cláusula `or v_estado_origen is null` (propuesta sin estado_origen en fudo_detalle).
  const comprobarResolverSinEstadoOrigen = async (tx: TransaccionPrueba) => {
    await tx`update public.propuestas set requiere_ia = true, fudo_detalle = '{}'::jsonb where id = ${prop22C1.id}`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop22C1.id, decision: 'no_fue_venta',
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_fudo_sin_revision_estado' });
  };
  await enTransaccionDePrueba(comprobarResolverSinEstadoOrigen);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      '     or v_estado_origen is null',
      '     or false');
    await expect(comprobarResolverSinEstadoOrigen(tx)).rejects.toThrow('promise resolved');
  });

  const comprobarResolverYaAsentada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop19E.id, decision: 'no_fue_venta',
    }))).rejects.toMatchObject({ code: 'FZ409', message: expect.stringMatching(/ya está confirmada/) });
  };
  await enTransaccionDePrueba(comprobarResolverYaAsentada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      '  if v_prop.asiento_id is not null then',
      '  if false then');
    await expect(comprobarResolverYaAsentada(tx)).rejects.toThrow(/to match object/);
  });

  const comprobarResolverYaDescartada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'resolver_venta_fudo', {
      libro_id: libro, propuesta_id: prop18E.id, decision: 'si_fue_venta',
    }))).rejects.toMatchObject({ code: 'FZ409', message: expect.stringMatching(/ya fue descartada/) });
  };
  await enTransaccionDePrueba(comprobarResolverYaDescartada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.resolver_venta_fudo(uuid,uuid,text,text)',
      '  if v_prop.descartada then',
      '  if false then');
    await expect(comprobarResolverYaDescartada(tx)).rejects.toThrow(/to match object/);
  });

  // Guardas de estado de descartar_anulacion_consumo_interno (individuales, sin bloques multi-línea).
  const comprobarDescarteMktYaConfirmada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: prop19E.id,
    }))).rejects.toMatchObject({ code: 'FZ409', message: expect.stringMatching(/ya está confirmada/) });
  };
  await enTransaccionDePrueba(comprobarDescarteMktYaConfirmada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      '  if v_prop.asiento_id is not null then',
      '  if false then');
    await expect(comprobarDescarteMktYaConfirmada(tx)).rejects.toThrow(/to match object/);
  });

  const comprobarDescarteMktYaDescartada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: prop15M.id,
    }))).rejects.toMatchObject({ code: 'FZ409', message: expect.stringMatching(/ya fue descartada/) });
  };
  await enTransaccionDePrueba(comprobarDescarteMktYaDescartada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      '  if v_prop.descartada then',
      '  if false then');
    await expect(comprobarDescarteMktYaDescartada(tx)).rejects.toThrow('promise resolved');
  });

  // Sin anulación descartada (v_total_anulaciones = 0) para una entrada consumo_interno -> 409.
  const comprobarDescarteMktTipoInvalido = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'consumo_interno', canal: 'salon',
    });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: prop22C1.id,
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_sin_anulacion_consumo_interno' });
  };
  await enTransaccionDePrueba(comprobarDescarteMktTipoInvalido);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      '    if v_total_anulaciones = 0 then',
      '    if false then');
    await expect(comprobarDescarteMktTipoInvalido(tx)).rejects.toThrow(/to match object/);
  });

  // B-i #4: cláusula `or v_medio.tipo_destino <> 'consumo_interno'` (anulación en efectivo/cuenta).
  const comprobarDescarteAnulacionCuenta = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'cuenta', cuenta_id: caja.id, canal: 'salon',
    });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: prop22C2.id,
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_sin_anulacion_consumo_interno' });
  };
  await enTransaccionDePrueba(comprobarDescarteAnulacionCuenta);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "     or v_medio.tipo_destino <> 'consumo_interno'",
      '     or false');
    await expect(comprobarDescarteAnulacionCuenta(tx)).rejects.toThrow('promise resolved');
  });

  // B-i #5: cláusula `if v_medio.id is null` (anulación sin medio_pago_id).
  const comprobarDescarteAnulacionSinMedio = async (tx: TransaccionPrueba) => {
    await tx`update public.propuestas set medio_pago_id = null where id = ${prop22C2.id}`;
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: prop22C2.id,
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_sin_anulacion_consumo_interno' });
  };
  await enTransaccionDePrueba(comprobarDescarteAnulacionSinMedio);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      '  if v_medio.id is null',
      '  if false');
    await expect(comprobarDescarteAnulacionSinMedio(tx)).rejects.toThrow('promise resolved');
  });

  // B-j, B-k y B-l #4/#5: descarte pareado por totales de la fudo_venta_id y mismo medio.
  const xlsxBj = await crearXlsx({
    [hojaVentas]: [
      ...TITULO_3_FILAS,
      [colV.id, colV.fecha, colV.estado, colV.total, colV.cliente],
      ['V-23MF', '23/11/2026', 'Cerrada', '0,00', ''],
      ['V-24MA', '24/11/2026', 'Cerrada', '0,00', ''],
      ['V-25MP', '25/11/2026', 'Cerrada', '300,00', ''],
      ['V-30D', '26/11/2026', 'Cerrada', '600,00', ''],
      ['V-31P', '27/11/2026', 'Cerrada', '0,00', ''],
      ['V-28EM', '28/11/2026', 'Eliminada', '0,00', ''],
      ['V-29DM', '29/11/2026', 'Cerrada', '0,00', ''],
      ['V-38M', '30/11/2026', 'Cerrada', '0,00', ''],
      ['V-39P', '30/11/2026', 'Cerrada', '400,00', ''],
      ['V-40L', '30/11/2026', 'Cerrada', '500,00', ''],
      ['V-41A', '30/11/2026', 'Cerrada', '500,00', ''],
      ['V-42M', '30/11/2026', 'Cerrada', '1.200,00', ''],
      ['V-43A', '30/11/2026', 'Cerrada', '0,00', ''],
      ['V-44N', '30/11/2026', 'Cerrada', '0,00', ''],
    ],
    [hojaPagos]: [
      [colP.ventaId, colP.fecha, colP.medioPago, colP.importe, colP.cliente, colP.cancelado],
      ['V-23MF', '23/11/2026 10:00', 'Marketing', '500,00', '', 'No'],
      ['V-23MF', '23/11/2026 10:05', 'Marketing', '-500,00', '', 'No'],
      ['V-24MA', '24/11/2026 11:00', 'Marketing', '500,00', '', 'No'],
      ['V-24MA', '24/11/2026 11:05', 'Marketing', '-500,00', '', 'No'],
      ['V-25MP', '25/11/2026 12:00', 'Marketing', '500,00', '', 'No'],
      ['V-25MP', '25/11/2026 12:05', 'Marketing', '-200,00', '', 'No'],
      // B-k caso 1: +$600 +$600 -$600 -> parcial por totales ($600 < $1.200), no descarta ninguna entrada.
      ['V-30D', '26/11/2026 10:00', 'Marketing', '600,00', '', 'No'],
      ['V-30D', '26/11/2026 10:01', 'Marketing', '600,00', '', 'No'],
      ['V-30D', '26/11/2026 10:05', 'Marketing', '-600,00', '', 'No'],
      // B-k caso 2: +$600 -$300 -$300 -> al descartar la 2ª anulación suma $600 >= $600 y descarta la entrada.
      ['V-31P', '27/11/2026 10:00', 'Marketing', '600,00', '', 'No'],
      ['V-31P', '27/11/2026 10:05', 'Marketing', '-300,00', '', 'No'],
      ['V-31P', '27/11/2026 10:06', 'Marketing', '-300,00', '', 'No'],
      // B-l #4: Eliminada con Marketing (+$300 como venta y -$300 como anulación) -> descartar -$300 no descarta la venta.
      ['V-28EM', '28/11/2026 10:00', 'Marketing', '300,00', '', 'No'],
      ['V-28EM', '28/11/2026 10:05', 'Marketing', '-300,00', '', 'No'],
      // B-l #5: misma venta con dos medios distintos (Canje +$500 y Marketing -$500) -> Marketing no descarta Canje.
      ['V-29DM', '29/11/2026 10:00', 'Canje', '500,00', '', 'No'],
      ['V-29DM', '29/11/2026 10:05', 'Marketing', '-500,00', '', 'No'],
      // B-n: Marketing +$600, Canje -$300 y Marketing -$300 -> las anulaciones de Canje no suman a Marketing.
      ['V-38M', '30/11/2026 10:00', 'Marketing', '600,00', '', 'No'],
      ['V-38M', '30/11/2026 10:05', 'Canje', '-300,00', '', 'No'],
      ['V-38M', '30/11/2026 10:06', 'Marketing', '-300,00', '', 'No'],
      // B-o caso 1: +$600 / -$200 descartada -> descartar +$600 da 409 (disponible 200 < 600).
      ['V-39P', '30/11/2026 11:00', 'Marketing', '600,00', '', 'No'],
      ['V-39P', '30/11/2026 11:05', 'Marketing', '-200,00', '', 'No'],
      // B-o casos 4 y 5: +$500 +$300 / -$300 descartada -> +$300 OK (límite inclusivo), +$500 da 409 (300 < 500).
      ['V-40L', '30/11/2026 12:00', 'Marketing', '500,00', '', 'No'],
      ['V-40L', '30/11/2026 12:01', 'Marketing', '300,00', '', 'No'],
      ['V-40L', '30/11/2026 12:05', 'Marketing', '-300,00', '', 'No'],
      // B-o caso 6: +$600 (A) +$600 (B) / -$600, A descartada a mano, después -$100 -> B NO se descarta (disponible 100 < 600).
      ['V-41A', '30/11/2026 13:00', 'Marketing', '600,00', '', 'No'],
      ['V-41A', '30/11/2026 13:01', 'Marketing', '600,00', '', 'No'],
      ['V-41A', '30/11/2026 13:05', 'Marketing', '-600,00', '', 'No'],
      ['V-41A', '30/11/2026 13:06', 'Marketing', '-100,00', '', 'No'],
      // Mejora 1 (manual): dos medios consumo_interno en la misma venta (Marketing y Canje, +600 +600 -600 cada uno).
      ['V-42M', '30/11/2026 14:00', 'Marketing', '600,00', '', 'No'],
      ['V-42M', '30/11/2026 14:01', 'Marketing', '600,00', '', 'No'],
      ['V-42M', '30/11/2026 14:02', 'Marketing', '-600,00', '', 'No'],
      ['V-42M', '30/11/2026 14:03', 'Canje', '600,00', '', 'No'],
      ['V-42M', '30/11/2026 14:04', 'Canje', '600,00', '', 'No'],
      ['V-42M', '30/11/2026 14:05', 'Canje', '-600,00', '', 'No'],
      // Mejora 1 (automático): Marketing +600 -600 y Canje +600 -600 en la misma venta.
      ['V-43A', '30/11/2026 15:00', 'Marketing', '600,00', '', 'No'],
      ['V-43A', '30/11/2026 15:01', 'Marketing', '-600,00', '', 'No'],
      ['V-43A', '30/11/2026 15:02', 'Canje', '600,00', '', 'No'],
      ['V-43A', '30/11/2026 15:03', 'Canje', '-600,00', '', 'No'],
      // Mejora 3: dos anulaciones sobre la misma entrada (+600, -600, -600) -> la 2ª no vuelve a descartar la entrada ya descartada.
      ['V-44N', '30/11/2026 16:00', 'Marketing', '600,00', '', 'No'],
      ['V-44N', '30/11/2026 16:01', 'Marketing', '-600,00', '', 'No'],
      ['V-44N', '30/11/2026 16:02', 'Marketing', '-600,00', '', 'No'],
    ],
  });
  await conEstado(importarFudoRuta(
    solicitud(persona.token, `/libros/${libro}/importaciones/fudo`, 'POST', {
      formato: 'fudo_ventas',
      nombre_archivo: 'bj-anulaciones-marketing.xlsx',
      contenido_base64: Buffer.from(xlsxBj).toString('base64'),
    }),
    contexto(libro),
  ), 201);

  const bandejaBj = await conEstado(bandeja(solicitud(persona.token, `/libros/${libro}/propuestas?estado=pendiente`), contexto(libro)), 200);
  const ent23 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-23MF' && p.sentido === 'entrada');
  const anu23 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-23MF' && p.sentido === 'salida');
  const ent24 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-24MA' && p.sentido === 'entrada');
  const anu24 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-24MA' && p.sentido === 'salida');
  const ent25 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-25MP' && p.sentido === 'entrada');
  const anu25 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-25MP' && p.sentido === 'salida');
  const ents30 = bandejaBj.filter((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-30D' && p.sentido === 'entrada');
  const anu30 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-30D' && p.sentido === 'salida');
  const ent31 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-31P' && p.sentido === 'entrada');
  const anus31 = bandejaBj.filter((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-31P' && p.sentido === 'salida');
  const ent28 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-28EM' && p.sentido === 'entrada');
  const anu28 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-28EM' && p.sentido === 'salida');
  const ent29 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-29DM' && p.sentido === 'entrada');
  const anu29 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-29DM' && p.sentido === 'salida');
  const ent38 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-38M' && p.sentido === 'entrada');
  const anu38Canje = bandejaBj.find((p: { fudo_venta_id: string; medio_pago_nombre: string }) => p.fudo_venta_id === 'V-38M' && p.medio_pago_nombre === 'Canje');
  const anu38Mkt = bandejaBj.find((p: { fudo_venta_id: string; sentido: string; medio_pago_nombre: string }) => p.fudo_venta_id === 'V-38M' && p.sentido === 'salida' && p.medio_pago_nombre === 'Marketing');
  const ent39 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-39P' && p.sentido === 'entrada');
  const anu39 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-39P' && p.sentido === 'salida');
  const ent40_500 = bandejaBj.find((p: { fudo_venta_id: string; importe_centavos: string }) => p.fudo_venta_id === 'V-40L' && p.importe_centavos === '50000');
  const ent40_300 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string; importe_centavos: string }) => p.fudo_venta_id === 'V-40L' && p.sentido === 'entrada' && p.importe_centavos === '30000');
  const anu40 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-40L' && p.sentido === 'salida');
  const ents41 = bandejaBj.filter((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-41A' && p.sentido === 'entrada');
  const anu41_600 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string; importe_centavos: string }) => p.fudo_venta_id === 'V-41A' && p.sentido === 'salida' && p.importe_centavos === '60000');
  const anu41_100 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string; importe_centavos: string }) => p.fudo_venta_id === 'V-41A' && p.sentido === 'salida' && p.importe_centavos === '10000');
  const ents42Mkt = bandejaBj.filter((p: { fudo_venta_id: string; sentido: string; medio_pago_nombre: string }) => p.fudo_venta_id === 'V-42M' && p.sentido === 'entrada' && p.medio_pago_nombre === 'Marketing');
  const anu42Mkt = bandejaBj.find((p: { fudo_venta_id: string; sentido: string; medio_pago_nombre: string }) => p.fudo_venta_id === 'V-42M' && p.sentido === 'salida' && p.medio_pago_nombre === 'Marketing');
  const ents42Canje = bandejaBj.filter((p: { fudo_venta_id: string; sentido: string; medio_pago_nombre: string }) => p.fudo_venta_id === 'V-42M' && p.sentido === 'entrada' && p.medio_pago_nombre === 'Canje');
  const anu42Canje = bandejaBj.find((p: { fudo_venta_id: string; sentido: string; medio_pago_nombre: string }) => p.fudo_venta_id === 'V-42M' && p.sentido === 'salida' && p.medio_pago_nombre === 'Canje');
  const anu43Mkt = bandejaBj.find((p: { fudo_venta_id: string; sentido: string; medio_pago_nombre: string }) => p.fudo_venta_id === 'V-43A' && p.sentido === 'salida' && p.medio_pago_nombre === 'Marketing');
  const ent43Canje = bandejaBj.find((p: { fudo_venta_id: string; sentido: string; medio_pago_nombre: string }) => p.fudo_venta_id === 'V-43A' && p.sentido === 'entrada' && p.medio_pago_nombre === 'Canje');
  const anu43Canje = bandejaBj.find((p: { fudo_venta_id: string; sentido: string; medio_pago_nombre: string }) => p.fudo_venta_id === 'V-43A' && p.sentido === 'salida' && p.medio_pago_nombre === 'Canje');
  const ent44 = bandejaBj.find((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-44N' && p.sentido === 'entrada');
  const anus44 = bandejaBj.filter((p: { fudo_venta_id: string; sentido: string }) => p.fudo_venta_id === 'V-44N' && p.sentido === 'salida');
  expect([
    ent23, anu23, ent24, anu24, ent25, anu25, anu30, ent31, ent28, anu28, ent29, anu29,
    ent38, anu38Canje, anu38Mkt, ent39, anu39, ent40_500, ent40_300, anu40, anu41_600, anu41_100,
    anu42Mkt, anu42Canje, anu43Mkt, ent43Canje, anu43Canje, ent44,
  ].every(Boolean)).toBe(true);
  expect(ents30).toHaveLength(2);
  expect(anus31).toHaveLength(2);
  expect(ents41).toHaveLength(2);
  expect(ents42Mkt).toHaveLength(2);
  expect(ents42Canje).toHaveLength(2);
  expect(anus44).toHaveLength(2);

  // Control negativo B-q: guarda `v_prop.fudo_tipo not in ('anulacion', 'consumo_interno')` rechaza con 409 una «Eliminada» (fudo_tipo = 'venta') pagada con Marketing (V-28EM).
  const comprobarBqGuardaTipoEliminada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: ent28.id,
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_sin_anulacion_consumo_interno' });
  };
  await enTransaccionDePrueba(comprobarBqGuardaTipoEliminada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "     or v_prop.fudo_tipo not in ('anulacion', 'consumo_interno') then",
      '     or false then');
    await expect(comprobarBqGuardaTipoEliminada(tx)).rejects.toThrow('promise resolved');
  });

  // Control negativo B-p #1: filtro de medio en la suma manual de anulaciones (V-29DM: Canje +$500 y Marketing -$500 descartada).
  const comprobarBp1FiltroMedioManual = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'consumo_interno', canal: 'salon',
    });
    await enSql(tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu29.id });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: ent29.id,
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_sin_anulacion_consumo_interno' });
  };
  await enTransaccionDePrueba(comprobarBp1FiltroMedioManual);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "  if v_prop.fudo_tipo = 'consumo_interno' then\n    select coalesce(sum(importe), 0) into v_total_anulaciones\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and medio_pago_id = v_prop.medio_pago_id\n        and fudo_tipo = 'anulacion'\n        and motivo_descarte = 'anulacion_consumo_interno';",
      "  if v_prop.fudo_tipo = 'consumo_interno' then\n    select coalesce(sum(importe), 0) into v_total_anulaciones\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and true\n        and fudo_tipo = 'anulacion'\n        and motivo_descarte = 'anulacion_consumo_interno';");
    await expect(comprobarBp1FiltroMedioManual(tx)).rejects.toThrow('promise resolved');
  });

  // Control negativo B-p #2: filtro de motivo en la suma manual de anulaciones (V-23MF: Marketing +$500 con anulación -$500 aún pendiente).
  const comprobarBp2FiltroMotivoManual = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: ent23.id,
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_sin_anulacion_consumo_interno' });
  };
  await enTransaccionDePrueba(comprobarBp2FiltroMotivoManual);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "  if v_prop.fudo_tipo = 'consumo_interno' then\n    select coalesce(sum(importe), 0) into v_total_anulaciones\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and medio_pago_id = v_prop.medio_pago_id\n        and fudo_tipo = 'anulacion'\n        and motivo_descarte = 'anulacion_consumo_interno';",
      "  if v_prop.fudo_tipo = 'consumo_interno' then\n    select coalesce(sum(importe), 0) into v_total_anulaciones\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and medio_pago_id = v_prop.medio_pago_id\n        and fudo_tipo = 'anulacion'\n        and true;");
    await expect(comprobarBp2FiltroMotivoManual(tx)).rejects.toThrow('promise resolved');
  });

  // Control determinista B-r: bloquear la entrada 1 de V-30D en una conexión A hace fallar con 55P03 (lock_timeout)
  // el descarte de la entrada 2 en una conexión B, probando el `for update` sobre todas las filas de la venta.
  await conPostgres(async (bdA) => {
    await bdA.begin(async (txA) => {
      await txA`select 1 from public.propuestas where id = ${ents30[0].id} for update`;
      await conPostgres(async (bdB) => {
        await bdB.begin(async (txB) => {
          await txB`set local lock_timeout = '150ms'`;
          await comoUsuarioSQL(txB, persona.id, { actor_tipo: 'persona', canal: 'api' });
          await expect(txB.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
            libro_id: libro, propuesta_id: ents30[1].id,
          }))).rejects.toMatchObject({ code: '55P03' });
        });
      });
    });
  });

  // Mejora 1 (manual): filtro de medio en la suma manual de entradas ya descartadas (V-42M: Marketing y Canje +600 +600 -600).
  const comprobarMejora1ManualFiltroMedioEntradasDescartadas = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'consumo_interno', canal: 'salon',
    });
    await enSql(tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu42Mkt.id });
    await enSql(tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu42Canje.id });
    await enSql(tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: ents42Mkt[0].id });
    const resCanje = (await enSql(
      tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: ents42Canje[0].id },
    )) as { descartada: boolean };
    expect(resCanje.descartada).toBe(true);
  };
  await enTransaccionDePrueba(comprobarMejora1ManualFiltroMedioEntradasDescartadas);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "    select coalesce(sum(importe), 0) into v_total_entradas_descartadas\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and medio_pago_id = v_prop.medio_pago_id\n        and fudo_tipo = 'consumo_interno'\n        and motivo_descarte = 'anulacion_consumo_interno';\n\n    v_disponible_manual :=",
      "    select coalesce(sum(importe), 0) into v_total_entradas_descartadas\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and true\n        and fudo_tipo = 'consumo_interno'\n        and motivo_descarte = 'anulacion_consumo_interno';\n\n    v_disponible_manual :=");
    await expect(comprobarMejora1ManualFiltroMedioEntradasDescartadas(tx)).rejects.toMatchObject({
      code: 'FZ409', constraint_name: 'propuestas_anulacion_consumo_interno_parcial',
    });
  });

  // Mejora 1 (automático): filtro de medio en la suma automática de entradas ya descartadas (V-43A).
  const comprobarMejora1AutoFiltroMedioEntradasDescartadas = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'consumo_interno', canal: 'salon',
    });
    await enSql(tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu43Mkt.id });
    const resCanje = (await enSql(
      tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu43Canje.id },
    )) as { entradas_descartadas: string[] };
    expect(resCanje.entradas_descartadas).toEqual([ent43Canje.id]);
  };
  await enTransaccionDePrueba(comprobarMejora1AutoFiltroMedioEntradasDescartadas);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "    select coalesce(sum(importe), 0) into v_total_entradas_descartadas\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and medio_pago_id = v_prop.medio_pago_id\n        and fudo_tipo = 'consumo_interno'\n        and motivo_descarte = 'anulacion_consumo_interno';\n\n    v_disponible_auto :=",
      "    select coalesce(sum(importe), 0) into v_total_entradas_descartadas\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and true\n        and fudo_tipo = 'consumo_interno'\n        and motivo_descarte = 'anulacion_consumo_interno';\n\n    v_disponible_auto :=");
    await expect(comprobarMejora1AutoFiltroMedioEntradasDescartadas(tx)).rejects.toThrow(/to deeply equal/);
  });

  // Mejora 3: `and not descartada` en la suma automática impide volver a descartar una entrada ya descartada (V-44N).
  const comprobarMejora3AutoNoRepiteEntradaDescartada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const res1 = (await enSql(
      tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anus44[0].id },
    )) as { entradas_descartadas: string[] };
    expect(res1.entradas_descartadas).toEqual([ent44.id]);
    const res2 = (await enSql(
      tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anus44[1].id },
    )) as { entradas_descartadas: string[] };
    expect(res2.entradas_descartadas).toEqual([]);
  };
  await enTransaccionDePrueba(comprobarMejora3AutoNoRepiteEntradaDescartada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "        and fudo_tipo = 'consumo_interno'\n        and not descartada;",
      "        and fudo_tipo = 'consumo_interno'\n        and true;");
    await expect(comprobarMejora3AutoNoRepiteEntradaDescartada(tx)).rejects.toThrow(/to deeply equal/);
  });

  // Control negativo B-j: si se saca el descarte pareado por totales, la entrada no se descarta.
  const comprobarBjDescartePareado = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const res = (await enSql(
      tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu23.id },
    )) as { entradas_descartadas: string[]; aviso: string | null };
    expect(res).toMatchObject({ entradas_descartadas: [ent23.id], aviso: null });
    const [filaEnt] = await tx<{ descartada: boolean; motivo_descarte: string | null; requiere_ia: boolean }[]>`
      select descartada, motivo_descarte, requiere_ia from public.propuestas where id = ${ent23.id}`;
    expect(filaEnt).toEqual({ descartada: true, motivo_descarte: 'anulacion_consumo_interno', requiere_ia: false });
  };
  await enTransaccionDePrueba(comprobarBjDescartePareado);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      '    if v_disponible_auto >= v_total_entradas then',
      '    if false then');
    await expect(comprobarBjDescartePareado(tx)).rejects.toThrow(/to match object/);
  });

  // Control negativo B-n: filtro `and medio_pago_id = v_prop.medio_pago_id` en la suma de anulaciones (V-38M).
  // Con Canje -$300 ya descartada y Marketing -$300 recién descartada, Marketing +$600 NO se descarta ($300 < $600).
  const comprobarBnFiltroMedioEnAnulaciones = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'consumo_interno', canal: 'salon',
    });
    await enSql(tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu38Canje.id });
    const res = (await enSql(
      tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu38Mkt.id },
    )) as { entradas_descartadas: string[] };
    expect(res.entradas_descartadas).toEqual([]);
    const [filaEnt] = await tx<{ descartada: boolean }[]>`
      select descartada from public.propuestas where id = ${ent38.id}`;
    expect(filaEnt).toEqual({ descartada: false });
  };
  await enTransaccionDePrueba(comprobarBnFiltroMedioEnAnulaciones);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "    select coalesce(sum(importe), 0) into v_total_anulaciones\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and medio_pago_id = v_prop.medio_pago_id\n        and fudo_tipo = 'anulacion'\n        and motivo_descarte = 'anulacion_consumo_interno';\n\n    select coalesce(sum(importe), 0) into v_total_entradas_descartadas\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and medio_pago_id = v_prop.medio_pago_id\n        and fudo_tipo = 'consumo_interno'\n        and motivo_descarte = 'anulacion_consumo_interno';\n\n    v_disponible_auto :=",
      "    select coalesce(sum(importe), 0) into v_total_anulaciones\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and true\n        and fudo_tipo = 'anulacion'\n        and motivo_descarte = 'anulacion_consumo_interno';\n\n    select coalesce(sum(importe), 0) into v_total_entradas_descartadas\n      from public.propuestas\n      where libro_id = p_libro\n        and fudo_venta_id = v_prop.fudo_venta_id\n        and medio_pago_id = v_prop.medio_pago_id\n        and fudo_tipo = 'consumo_interno'\n        and motivo_descarte = 'anulacion_consumo_interno';\n\n    v_disponible_auto :=");
    await expect(comprobarBnFiltroMedioEnAnulaciones(tx)).rejects.toThrow(/to deeply equal/);
  });

  // Control negativo B-l #4: `and fudo_tipo = 'consumo_interno'` impide descartar la entrada `venta` de una Eliminada (V-28EM).
  const comprobarBl4NoDescartaVentaEliminada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const res = (await enSql(
      tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu28.id },
    )) as { entradas_descartadas: string[] };
    expect(res.entradas_descartadas).toEqual([]);
    const [filaEnt] = await tx<{ descartada: boolean; fudo_tipo: string }[]>`
      select descartada, fudo_tipo from public.propuestas where id = ${ent28.id}`;
    expect(filaEnt).toEqual({ descartada: false, fudo_tipo: 'venta' });
  };
  await enTransaccionDePrueba(comprobarBl4NoDescartaVentaEliminada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "        and fudo_tipo = 'consumo_interno'\n        and not descartada;",
      "        and fudo_tipo in ('consumo_interno', 'venta')\n        and not descartada;");
    await expect(comprobarBl4NoDescartaVentaEliminada(tx)).rejects.toThrow(/to deeply equal/);
  });

  // Control negativo B-l #5: `and medio_pago_id = v_prop.medio_pago_id` impide descartar el consumo de otro medio en la misma venta (V-29DM).
  const comprobarBl5NoDescartaOtroMedio = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Canje', tipo_destino: 'consumo_interno', canal: 'salon',
    });
    const res = (await enSql(
      tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu29.id },
    )) as { entradas_descartadas: string[] };
    expect(res.entradas_descartadas).toEqual([]);
    const [filaEnt] = await tx<{ descartada: boolean; fudo_tipo: string }[]>`
      select descartada, fudo_tipo from public.propuestas where id = ${ent29.id}`;
    expect(filaEnt).toEqual({ descartada: false, fudo_tipo: 'consumo_interno' });
  };
  await enTransaccionDePrueba(comprobarBl5NoDescartaOtroMedio);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      "        and medio_pago_id = v_prop.medio_pago_id\n        and fudo_tipo = 'consumo_interno'\n        and not descartada;",
      "        and true\n        and fudo_tipo = 'consumo_interno'\n        and not descartada;");
    await expect(comprobarBl5NoDescartaOtroMedio(tx)).rejects.toThrow(/to deeply equal/);
  });

  // B-k caso 1 por API (+$600 +$600 -$600): parcial por totales, ninguna de las 2 entradas se descarta.
  const resBk30 = await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${anu30.id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: anu30.id }) },
  ), 200);
  expect(resBk30).toMatchObject({ id: anu30.id, descartada: true, entradas_descartadas: [], aviso: null });
  await conPostgres(async (bd) => {
    const filas30 = await bd<{ descartada: boolean }[]>`
      select descartada from public.propuestas where libro_id = ${libro} and fudo_venta_id = 'V-30D' and sentido = 'entrada'`;
    expect(filas30).toEqual([{ descartada: false }, { descartada: false }]);
  });

  // Control determinista B-s: verifica el orden del bloqueo (`order by id for update` sobre la venta ANTES de la propia fila).
  // A bloquea la fila de menor id de V-30D; B descarta otra entrada de V-30D y queda esperando a A;
  // C ejecuta `for update nowait` sobre la fila de B y debe pasar (B todavía no bloqueó su propia fila).
  // Al soltar A, B termina con { descartada: true } y revierte su transacción para no alterar V-30D.
  await conPostgres(async (bdPrep) => {
    const [{ id: menorId30 }] = await bdPrep<{ id: string }[]>`
      select id::text as id from public.propuestas
      where libro_id = ${libro} and fudo_venta_id = 'V-30D'
      order by id asc limit 1`;
    const entradaB30 = ents30.find((p: { id: string }) => p.id !== menorId30);
    expect(entradaB30).toBeTruthy();
    // Mover la tupla física de menorId30 al final del heap para que sin `order by id` Postgres visite entradaB30 antes.
    await bdPrep`update public.propuestas set concepto = concepto where id = ${menorId30}`;

    let soltarA!: () => void;
    const esperaSoltarA = new Promise<void>((resolve) => { soltarA = resolve; });
    let aBloqueo!: () => void;
    const esperaABloqueo = new Promise<void>((resolve) => { aBloqueo = resolve; });

    const tareaA = conPostgres(async (bdA) => {
      await bdA.begin(async (txA) => {
        await txA`select 1 from public.propuestas where id = ${menorId30} for update`;
        aBloqueo();
        await esperaSoltarA;
      });
    });

    await esperaABloqueo;

    let pidB = 0;
    let bLista!: () => void;
    const esperaBLista = new Promise<void>((resolve) => { bLista = resolve; });
    let bTermino = false;
    const deshacerB = new Error('revertir descarte B-s');

    const tareaB = conPostgres(async (bdB) => {
      await expect(bdB.begin(async (txB) => {
        const [{ pid }] = await txB<{ pid: number }[]>`select pg_backend_pid() as pid`;
        pidB = pid;
        await comoUsuarioSQL(txB, persona.id, { actor_tipo: 'persona', canal: 'api' });
        bLista();
        const resB = (await enSql(txB, 'descartar_anulacion_consumo_interno', {
          libro_id: libro, propuesta_id: entradaB30.id,
        })) as { descartada: boolean };
        expect(resB).toMatchObject({ descartada: true });
        throw deshacerB;
      })).rejects.toBe(deshacerB);
    }).finally(() => { bTermino = true; });

    await esperaBLista;

    try {
      await conPostgres(async (bdC) => {
        const limite = Date.now() + 3000;
        let esperandoLock = false;
        while (Date.now() < limite && !bTermino) {
          const [act] = await bdC<{ wait_event_type: string | null }[]>`
            select wait_event_type from pg_stat_activity where pid = ${pidB}`;
          if (act?.wait_event_type === 'Lock') {
            esperandoLock = true;
            break;
          }
          await new Promise((r) => setTimeout(r, 15));
        }
        expect(esperandoLock).toBe(true);
        // Con el orden nuevo, B aún no bloqueó entradaB30; con el orden viejo o sin `order by id`, esto falla con 55P03.
        const [filaC] = await bdC<{ id: string }[]>`
          select id::text as id from public.propuestas where id = ${entradaB30.id} for update nowait`;
        expect(filaC).toEqual({ id: entradaB30.id });
      });
    } finally {
      soltarA();
    }

    await Promise.all([tareaA, tareaB]);
  });

  // B-o por API y MCP: con -$600 ya descartada en V-30D, la persona puede descartar la entrada anulada (ents30[0])
  // con motivo 'anulacion_consumo_interno' y G7, dejando la otra entrada (ents30[1]) pendiente; la IA recibe 403/42501.
  const respIaBo = await mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${iaToken}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 204,
      method: 'tools/call',
      params: {
        name: 'descartar_anulacion_consumo_interno',
        arguments: {
          sujeto_id: sujeto,
          datos: { libro_id: libro, propuesta_id: ents30[0].id },
          clave_idempotencia: randomUUID(),
        },
      },
    }),
  }));
  expect((await respIaBo.json()).result?.structuredContent).toMatchObject({ estado: 403 });
  const resBo30 = await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${ents30[0].id}/descartar-anulacion-consumo-interno`, 'POST', { motivo: 'Entrada anulada en V-30D' }),
    { params: Promise.resolve({ id: libro, propuestaId: ents30[0].id }) },
  ), 200);
  expect(resBo30).toMatchObject({
    id: ents30[0].id, descartada: true, motivo_descarte: 'anulacion_consumo_interno',
    entradas_descartadas: [], asientos_a_revertir: [], aviso: null,
  });
  await conPostgres(async (bd) => {
    const [filaEnt0] = await bd<{ descartada: boolean; motivo_descarte: string | null }[]>`
      select descartada, motivo_descarte from public.propuestas where id = ${ents30[0].id}`;
    const [filaEnt1] = await bd<{ descartada: boolean }[]>`
      select descartada from public.propuestas where id = ${ents30[1].id}`;
    expect(filaEnt0).toEqual({ descartada: true, motivo_descarte: 'anulacion_consumo_interno' });
    expect(filaEnt1).toEqual({ descartada: false });
    const [audBo] = await bd<{ actor_tipo: string; detalle: { motivo_descarte: string } }[]>`
      select actor_tipo, detalle from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'descartar_anulacion_consumo_interno'
        and detalle->>'propuesta_id' = ${ents30[0].id}
      limit 1`;
    expect(audBo).toMatchObject({ actor_tipo: 'persona', detalle: { motivo_descarte: 'anulacion_consumo_interno' } });
  });

  // B-o caso 3 por API: descartar la 2ª +$600 de V-30D da 409 porque el disponible quedó en 0 (600 - 600).
  const resBo30Segunda = await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${ents30[1].id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: ents30[1].id }) },
  ), 409);
  expect(resBo30Segunda.error).toMatch(/La anulación es parcial: cargá el costo de lo que sí se consumió/);

  // Control negativo B-o #1 (Experto): sin restar entradas ya descartadas en descarte manual, la 2ª +$600 pasa.
  const comprobarBoSegunda600Bloqueada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: ents30[1].id,
    }))).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'propuestas_anulacion_consumo_interno_parcial' });
  };
  await enTransaccionDePrueba(comprobarBoSegunda600Bloqueada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      '    v_disponible_manual := v_total_anulaciones - v_total_entradas_descartadas;',
      '    v_disponible_manual := v_total_anulaciones;');
    await expect(comprobarBoSegunda600Bloqueada(tx)).rejects.toThrow('promise resolved');
  });

  // B-o caso 1 (+$600 / -$200 descartada en V-39P) + control negativo B-o #2 (sin comparar con importe de entrada).
  await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${anu39.id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: anu39.id }) },
  ), 200);
  const comprobarBoParcial600vs200 = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'descartar_anulacion_consumo_interno', {
      libro_id: libro, propuesta_id: ent39.id,
    }))).rejects.toMatchObject({
      code: 'FZ409', constraint_name: 'propuestas_anulacion_consumo_interno_parcial',
      message: expect.stringMatching(/La anulación es parcial: cargá el costo de lo que sí se consumió/),
    });
    const [fila39] = await tx<{ descartada: boolean }[]>`select descartada from public.propuestas where id = ${ent39.id}`;
    expect(fila39).toEqual({ descartada: false });
  };
  await enTransaccionDePrueba(comprobarBoParcial600vs200);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      '    if v_prop.importe > v_disponible_manual then',
      '    if false then');
    await expect(comprobarBoParcial600vs200(tx)).rejects.toThrow('promise resolved');
  });

  // B-o casos 4 y 5 (+$500 +$300 / -$300 descartada en V-40L): +$500 da 409 (300 < 500) y +$300 da 200 (límite inclusivo).
  await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${anu40.id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: anu40.id }) },
  ), 200);
  await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${ent40_500.id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: ent40_500.id }) },
  ), 409);
  await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${ent40_300.id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: ent40_300.id }) },
  ), 200);

  // B-o caso 6 (+$600 A +$600 B / -$600, A descartada a mano, después -$100 en V-41A)
  // + control negativo B-o #3 (sin restar entradas descartadas en el descarte automático de B-k).
  await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${anu41_600.id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: anu41_600.id }) },
  ), 200);
  await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${ents41[0].id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: ents41[0].id }) },
  ), 200);
  const comprobarBoCaso6AutoNoDescartaB = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    const res = (await enSql(
      tx, 'descartar_anulacion_consumo_interno', { libro_id: libro, propuesta_id: anu41_100.id },
    )) as { entradas_descartadas: string[] };
    expect(res.entradas_descartadas).toEqual([]);
    const [filaB] = await tx<{ descartada: boolean }[]>`select descartada from public.propuestas where id = ${ents41[1].id}`;
    expect(filaB).toEqual({ descartada: false });
  };
  await enTransaccionDePrueba(comprobarBoCaso6AutoNoDescartaB);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.descartar_anulacion_consumo_interno(uuid,uuid,text)',
      '    v_disponible_auto := v_total_anulaciones - v_total_entradas_descartadas;',
      '    v_disponible_auto := v_total_anulaciones;');
    await expect(comprobarBoCaso6AutoNoDescartaB(tx)).rejects.toThrow(/to deeply equal/);
  });

  // B-k caso 2 por API (+$600 -$300 -$300): la 1ª deja la entrada pendiente; la 2ª completa $600 y descarta la entrada.
  const resBk31a = await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${anus31[0].id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: anus31[0].id }) },
  ), 200);
  expect(resBk31a).toMatchObject({ id: anus31[0].id, descartada: true, entradas_descartadas: [], aviso: null });
  const resBk31b = await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${anus31[1].id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: anus31[1].id }) },
  ), 200);
  expect(resBk31b).toMatchObject({ id: anus31[1].id, descartada: true, entradas_descartadas: [ent31.id], aviso: null });
  await conPostgres(async (bd) => {
    const [filaEnt31] = await bd<{ descartada: boolean; motivo_descarte: string | null }[]>`
      select descartada, motivo_descarte from public.propuestas where id = ${ent31.id}`;
    expect(filaEnt31).toEqual({ descartada: true, motivo_descarte: 'anulacion_consumo_interno' });
  });

  // Ejecución real por ruta API de B-j caso 1 (completa, entrada sin asentar) + verificación G7.
  const resBj23 = await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${anu23.id}/descartar-anulacion-consumo-interno`, 'POST', { motivo: 'Reversión total' }),
    { params: Promise.resolve({ id: libro, propuestaId: anu23.id }) },
  ), 200);
  expect(resBj23).toMatchObject({
    id: anu23.id, descartada: true, motivo_descarte: 'anulacion_consumo_interno',
    entradas_descartadas: [ent23.id], asientos_a_revertir: [], aviso: null,
  });
  await conPostgres(async (bd) => {
    const [filaEnt23] = await bd<{ descartada: boolean; motivo_descarte: string | null }[]>`
      select descartada, motivo_descarte from public.propuestas where id = ${ent23.id}`;
    expect(filaEnt23).toEqual({ descartada: true, motivo_descarte: 'anulacion_consumo_interno' });
    const [aud23] = await bd<{ actor_tipo: string; detalle: { entradas_descartadas: string[] } }[]>`
      select actor_tipo, detalle from public.auditoria
      where sujeto_id = ${sujeto} and accion = 'descartar_anulacion_consumo_interno'
        and detalle->>'propuesta_id' = ${anu23.id}
      limit 1`;
    expect(aud23).toMatchObject({ actor_tipo: 'persona', detalle: { entradas_descartadas: [ent23.id] } });
  });

  // B-j caso 2 (completa, entrada ya asentada): descarta la anulación y avisa que hay que revertir el asiento.
  await conEstado(corregirPropuesta(
    solicitud(persona.token, `/propuestas/${ent24.id}`, 'PATCH', { costo_centavos: '15000' }),
    contexto(ent24.id),
  ), 200);
  const conf24 = await conEstado(confirmarPropuestas(
    solicitud(persona.token, `/libros/${libro}/propuestas/confirmacion`, 'POST', { propuestas: [ent24.id] }),
    contexto(libro),
  ), 201);
  const asiento24 = conf24.asientos[0].asiento_id as string;
  const resBj24 = await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${anu24.id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: anu24.id }) },
  ), 200);
  expect(resBj24).toMatchObject({
    id: anu24.id, descartada: true, motivo_descarte: 'anulacion_consumo_interno',
    entradas_descartadas: [], asientos_a_revertir: [asiento24],
    aviso: expect.stringMatching(/ya está asentada.*Revertí su asiento/i),
  });
  await conPostgres(async (bd) => {
    const [filaEnt24] = await bd<{ descartada: boolean; asiento_id: string | null }[]>`
      select descartada, asiento_id::text from public.propuestas where id = ${ent24.id}`;
    expect(filaEnt24).toEqual({ descartada: false, asiento_id: asiento24 });
  });

  // B-j caso 3 (parcial, +$500 y -$200): descarta la anulación y la entrada sigue pendiente esperando costo.
  const resBj25 = await conEstado(descartarAnulacionConsumoInterno(
    solicitud(persona.token, `/libros/${libro}/propuestas/${anu25.id}/descartar-anulacion-consumo-interno`, 'POST', {}),
    { params: Promise.resolve({ id: libro, propuestaId: anu25.id }) },
  ), 200);
  expect(resBj25).toMatchObject({
    id: anu25.id, descartada: true, motivo_descarte: 'anulacion_consumo_interno',
    entradas_descartadas: [], asientos_a_revertir: [], aviso: null,
  });
  await conPostgres(async (bd) => {
    const [filaEnt25] = await bd<{ descartada: boolean; fudo_tipo: string; requiere_ia: boolean }[]>`
      select descartada, fudo_tipo, requiere_ia from public.propuestas where id = ${ent25.id}`;
    expect(filaEnt25).toEqual({ descartada: false, fudo_tipo: 'consumo_interno', requiere_ia: true });
  });

  // Controles negativos adicionales pedidos (Arquitecto k09 y k36b):
  // k09: índice único parcial `propuestas_asiento_individual_unico` impide que dos propuestas individuales compartan asiento_id.
  const comprobarK09IndiceUnicoIndividual = async (tx: TransaccionPrueba) => {
    const claims = JSON.stringify({ sub: persona.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api' });
    await tx`select set_config('request.jwt.claims', ${claims}, true)`;
    await expect(tx.savepoint(async (sp) => {
      await sp`update public.propuestas set asiento_id = ${asiento24} where id = ${ent25.id}`;
    })).rejects.toMatchObject({ code: '23505', constraint_name: 'propuestas_asiento_individual_unico' });
  };
  await enTransaccionDePrueba(comprobarK09IndiceUnicoIndividual);
  await enTransaccionDePrueba(async (tx) => {
    await tx`drop index public.propuestas_asiento_individual_unico`;
    await expect(comprobarK09IndiceUnicoIndividual(tx)).rejects.toThrow('promise resolved');
  });

  // k36b: al importar una venta Fudo con propina > 0, `importar_fudo` no asigna contrapartida_id (ni en cuenta ni en cuenta corriente).
  const comprobarK36bPropinaSinContrapartida = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'ctrl-k36b.xlsx', huella: 'c'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-30', concepto: 'Venta Fudo · Efectivo · #V-30P', sentido: 'entrada',
        importe: '100000', propina: '10000', medio_pago: 'Efectivo', tipo_movimiento: 'venta',
        venta_id: 'V-30P', canal_origen: null, detalle: { estado_origen: 'Cerrada' }, requiere_ia: false,
      }],
    });
    const [fila] = await tx<{ contrapartida_id: string | null }[]>`
      select contrapartida_id::text from public.propuestas where libro_id = ${libro} and fudo_venta_id = 'V-30P'`;
    expect(fila).toEqual({ contrapartida_id: null });
  };
  await enTransaccionDePrueba(comprobarK36bPropinaSinContrapartida);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)',
      '          when not b.requiere_ia and b.propina = 0 then case',
      '          when not b.requiere_ia then case');
    await expect(comprobarK36bPropinaSinContrapartida(tx)).rejects.toThrow(/to deeply equal/);
  });

  // k36b (rama cuenta corriente): también sin contrapartida_id si trae propina > 0.
  const comprobarK36bPropinaCuentaCorriente = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await enSql(tx, 'crear_cuenta', {
      libro_id: libro, tipo_cuenta: 'cc_clientes', nombre: 'Cliente Propina Ejemplo', moneda: 'ARS',
    });
    await enSql(tx, 'configurar_medio_pago', {
      libro_id: libro, nombre: 'Cuenta corriente', tipo_destino: 'cuenta_corriente_clientes', canal: 'salon',
    });
    await enSql(tx, 'importar_fudo', {
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'ctrl-k36b-cc.xlsx', huella: 'd'.repeat(64),
      filas: [{
        linea: 2, fecha: '2026-11-30', concepto: 'Venta Fudo · Cuenta corriente · #V-30PCC', sentido: 'entrada',
        importe: '100000', propina: '10000', medio_pago: 'Cuenta corriente', tipo_movimiento: 'venta',
        venta_id: 'V-30PCC', canal_origen: null, detalle: { estado_origen: 'Cerrada', cliente: 'Cliente Propina Ejemplo' }, requiere_ia: false,
      }],
    });
    const [fila] = await tx<{ cuenta_origen_id: string | null; contrapartida_id: string | null }[]>`
      select cuenta_origen_id::text, contrapartida_id::text from public.propuestas where libro_id = ${libro} and fudo_venta_id = 'V-30PCC'`;
    expect(fila.cuenta_origen_id).toBeTruthy();
    expect(fila.contrapartida_id).toBeNull();
  };
  await enTransaccionDePrueba(comprobarK36bPropinaCuentaCorriente);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)',
      '          when not b.requiere_ia and b.propina = 0 then case',
      '          when not b.requiere_ia then case');
    await expect(comprobarK36bPropinaCuentaCorriente(tx)).rejects.toThrow(/to be null/);
  });

  // k10, k10b y k10c (Arquitecto): triggers de TRUNCATE de movimientos_mp, arqueos_caja y cuentas_qr_ambiguas;
  // B5 (revisión del PR #112): también el de ventas_pasarela (R1-B2).
  for (const [tabla, trigger] of [
    ['movimientos_mp', 'movimientos_mp_inmutables_truncate'],
    ['arqueos_caja', 'arqueos_caja_inmutables_truncate'],
    ['cuentas_qr_ambiguas', 'cuentas_qr_ambiguas_inmutables_truncate'],
    ['ventas_pasarela', 'ventas_pasarela_inmutables_truncate'],
  ] as const) {
    const comprobarTruncateBloqueado = async (tx: TransaccionPrueba) => {
      await expect(tx.savepoint((sp) => sp.unsafe(`truncate public.${tabla}`)))
        .rejects.toMatchObject({ code: '23001', constraint_name: `${tabla}_inmutables` });
    };
    await enTransaccionDePrueba(comprobarTruncateBloqueado);
    await enTransaccionDePrueba(async (tx) => {
      await tx.unsafe(`drop trigger ${trigger} on public.${tabla}`);
      await expect(comprobarTruncateBloqueado(tx)).rejects.toThrow('promise resolved');
    });
  }

  // k13 (Arquitecto): `if v_propuesta.descartada then` en confirmar_propuestas rechaza con 409 «está descartada».
  const comprobarK13ConfirmarDescartada = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'confirmar_propuestas', {
      libro_id: libro, propuestas: [ent23.id],
    }))).rejects.toMatchObject({ code: 'FZ409', message: expect.stringMatching(/está descartada/) });
  };
  await enTransaccionDePrueba(comprobarK13ConfirmarDescartada);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.confirmar_propuestas(uuid,jsonb)',
      '    if v_propuesta.descartada then',
      '    if false then');
    await expect(comprobarK13ConfirmarDescartada(tx)).rejects.toThrow(/to match object/);
  });
}, 30_000);

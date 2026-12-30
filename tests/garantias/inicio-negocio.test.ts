// R1-E (#89): Inicio del negocio modular — métricas de Fudo, personalización por persona y negocio,
// garantías G4, G5 (con control negativo en rojo de RLS y TRUNCATE) y G7 (App, API y MCP).
// Datos 100% inventados: Café Ejemplo, Panadería Ejemplo, Otro Negocio de Prueba.

import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { GET as consultarInicioApi, PUT as guardarInicioApi } from '../../apps/web/app/api/v1/libros/[id]/inicio/route';
import { POST as aceptarInvitacion } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as cargarPlan, GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { POST as invitarContador } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { GET as consultarSujetoApi, POST as crearSujetoApi } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as detalleSujetoApi } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import {
  TABLERO_INICIO_BASE,
  consultarInicioNegocio,
  consultarResultadoMes,
  crearCredencialAsistente,
  ejecutarComando,
  guardarTableroInicio,
  importarFudo,
  listarPropuestas,
  UsuarioAutenticado,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL,
  conEstado,
  contexto,
  despacharCorreosDePrueba,
  enTransaccionDePrueba,
  entrar,
  liberarMotor,
  prepararMotor,
  solicitud,
  type Sesion,
} from './entorno';

async function crearVentasFudoXlsx(
  ventas: (string | number)[][],
  pagos: (string | number)[][],
  propinas?: (string | number)[][],
): Promise<string> {
  const wb = new ExcelJS.Workbook();
  const hV = wb.addWorksheet('Ventas');
  hV.addRow(['Reporte inventado Fudo']);
  hV.addRow(['Café Ejemplo']);
  hV.addRow([]);
  hV.addRow(['Id', 'Fecha', 'Creación', 'Estado', 'Total']);
  for (const fila of ventas) hV.addRow(fila);

  const hP = wb.addWorksheet('Pagos');
  hP.addRow(['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto', 'Cancelado']);
  for (const fila of pagos) hP.addRow(fila);

  if (propinas) {
    const hPr = wb.addWorksheet('Propinas');
    hPr.addRow(['Id. Venta', 'Valor', 'Cancelada']);
    for (const fila of propinas) hPr.addRow(fila);
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf).toString('base64');
}

async function llamarMcp(token: string, nombre: string, args: Record<string, unknown>) {
  const req = new Request('http://127.0.0.1:3000/api/mcp', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: nombre, arguments: args },
    }),
  });
  const res = await mcp(req);
  expect(res.status).toBe(200);
  const cuerpo = await res.json();
  return cuerpo.result as {
    isError?: boolean;
    content?: { type: string; text: string }[];
    structuredContent?: Record<string, unknown>;
  };
}

const correoContador = `contador-inicio-${randomUUID()}@example.com`;
let dueno: Sesion;
let contador: Sesion;
let tercero: Sesion;
let actorDueno: UsuarioAutenticado;
let actorContador: UsuarioAutenticado;
let actorTercero: UsuarioAutenticado;
let sujetoCafeId: string;
let libroCafeId: string;
let sujetoPanaderiaId: string;
let libroPanaderiaId: string;
let tokenMcp: string;
let cuentaCajaId: string;
let cuentaCajaAdminId: string;
let cuentaQrId: string;
let cuentaPedidosYaId: string;
let cuentaGastoId: string;
let cuentaPropinasId: string;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-inicio-${randomUUID()}@example.com`, true);
  contador = await entrar(correoContador, true);
  tercero = await entrar(`tercero-inicio-${randomUUID()}@example.com`, true);
  actorDueno = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorContador = await UsuarioAutenticado.desdeToken(contador.token, 'app');
  actorTercero = await UsuarioAutenticado.desdeToken(tercero.token, 'app');

  // 1. Crear Café Ejemplo y Panadería Ejemplo (del mismo dueño) y Otro Negocio (de tercero).
  ({ id: sujetoCafeId } = await conEstado(crearSujetoApi(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  })), 201));
  const detCafe = await conEstado(detalleSujetoApi(solicitud(dueno.token, `/sujetos/${sujetoCafeId}`), contexto(sujetoCafeId)), 200);
  libroCafeId = detCafe.libros.find((l: { nombre: string }) => l.nombre === 'Negocio').id;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libroCafeId}/cuentas`, 'POST'), contexto(libroCafeId)), 201);

  ({ id: sujetoPanaderiaId } = await conEstado(crearSujetoApi(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: 'Panadería Ejemplo', tipo: 'persona_humana', cuit: '20222222223',
    condicion: 'monotributo', categoria: 'C', desde: '2026-01-01',
  })), 201));
  const detPan = await conEstado(detalleSujetoApi(solicitud(dueno.token, `/sujetos/${sujetoPanaderiaId}`), contexto(sujetoPanaderiaId)), 200);
  libroPanaderiaId = detPan.libros.find((l: { nombre: string }) => l.nombre === 'Negocio').id;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libroPanaderiaId}/cuentas`, 'POST'), contexto(libroPanaderiaId)), 201);

  await conEstado(crearSujetoApi(solicitud(tercero.token, '/sujetos', 'POST', {
    nombre: 'Otro Negocio de Prueba', tipo: 'persona_humana', cuit: '20111111112',
    condicion: 'monotributo', categoria: 'A', desde: '2026-01-01',
  })), 201);
  // Verificar que el dueño ve sus sujetos.
  const listaSujetos = await conEstado(consultarSujetoApi(solicitud(dueno.token, '/sujetos')), 200);
  expect(listaSujetos.length).toBeGreaterThanOrEqual(2);

  // 2. Invitar al contador con solo 'ver' y drenar el correo encolado para no dejar pendientes a otras pruebas.
  const { id: invId } = await conEstado(invitarContador(solicitud(dueno.token, `/sujetos/${sujetoCafeId}/invitaciones`, 'POST', {
    correo: correoContador,
  }), contexto(sujetoCafeId)), 201);
  await despacharCorreosDePrueba();
  await conEstado(aceptarInvitacion(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: invId })), 201);

  // 3. Credencial MCP para G7.
  const cred = await crearCredencialAsistente(actorDueno, randomUUID(), {
    sujeto_id: sujetoCafeId,
    nombre: 'Asistente Inicio',
    dias: 7,
    segundo_factor: dueno.segundoFactor(),
  });
  if (!('token' in cred)) throw new Error('Se esperaba el token de la credencial MCP.');
  tokenMcp = cred.token;

  // 4. Ubicar cuentas del plan base de Café Ejemplo.
  const cuentas = await conEstado(listarCuentas(solicitud(dueno.token, `/libros/${libroCafeId}/cuentas`), contexto(libroCafeId)), 200);
  cuentaCajaId = cuentas.find((c: { codigo: string }) => c.codigo === '1.1.01.01').id;
  cuentaCajaAdminId = cuentas.find((c: { codigo: string }) => c.codigo === '1.1.01.07').id;
  cuentaQrId = cuentas.find((c: { codigo: string; imputable: boolean }) => c.codigo.startsWith('1.1.04.') && c.imputable)?.id
    ?? cuentaCajaId;
  cuentaPedidosYaId = cuentas.find((c: { codigo: string; imputable: boolean; id: string }) =>
    c.codigo.startsWith('1.1.04.') && c.imputable && c.id !== cuentaQrId)?.id
    ?? cuentaQrId;
  cuentaGastoId = cuentas.find((c: { tipo: string; imputable: boolean }) => c.tipo === 'egreso' && c.imputable).id;
  cuentaPropinasId = cuentas.find((c: { codigo: string }) => c.codigo === '2.1.06.01').id;

  // 5. Importar Fudo de octubre (mes anterior: 1 venta de $20.000) y noviembre (mes actual).
  const octBase64 = await crearVentasFudoXlsx(
    [['V-OCT-1', '10/10/2026', '10/10/2026 10:15', 'Cerrada', '20000']],
    [['V-OCT-1', '10/10/2026', 'Efectivo', '20000', 'No']],
  );
  await importarFudo(actorDueno, randomUUID(), {
    libro_id: libroCafeId, formato: 'fudo_ventas', nombre_archivo: 'ventas-oct-inventado.xlsx', contenido_base64: octBase64,
  });

  // Noviembre:
  // - V-NOV-1 (02/11 09:15): pago dividido Efectivo $10.000 + Mercado Pago QR $5.000 = 1 ticket de $15.000 (salón)
  //   + propina de Fudo $1.500 (R1.4: no debe sumar a ventas ni al ticket promedio)
  // - V-NOV-2 (05/11 13:30): PedidosYa $20.000 (delivery)
  // - V-NOV-3 (05/11 17:00): Efectivo $5.000 y anulación -$5.000 (neto 0, no suma ticket ni ventas)
  // - V-NOV-IA (08/11 16:00): venta «Eliminada» ($8.000) que queda pendiente de revisión (requiere_ia = true, no suma)
  // - V-NOV-DESC (09/11 16:30): venta «Eliminada» ($6.000) que se descarta (descartada = true, no suma)
  const novBase64 = await crearVentasFudoXlsx(
    [
      ['V-NOV-1', '02/11/2026', '02/11/2026 09:15', 'Cerrada', '15000'],
      ['V-NOV-2', '05/11/2026', '05/11/2026 13:30', 'Cerrada', '20000'],
      ['V-NOV-3', '05/11/2026', '05/11/2026 17:00', 'Cerrada', '5000'],
      ['V-NOV-IA', '08/11/2026', '08/11/2026 16:00', 'Eliminada', '8000'],
      ['V-NOV-DESC', '09/11/2026', '09/11/2026 16:30', 'Eliminada', '6000'],
    ],
    [
      ['V-NOV-1', '02/11/2026', 'Efectivo', '10000', 'No'],
      ['V-NOV-1', '02/11/2026', 'Mercado Pago QR', '5000', 'No'],
      ['V-NOV-2', '05/11/2026', 'PedidosYa', '20000', 'No'],
      ['V-NOV-3', '05/11/2026', 'Efectivo', '5000', 'No'],
      ['V-NOV-3', '05/11/2026', 'Efectivo', '-5000', 'No'],
      ['V-NOV-IA', '08/11/2026', 'Efectivo', '8000', 'No'],
      ['V-NOV-DESC', '09/11/2026', 'Efectivo', '6000', 'No'],
    ],
    [
      ['V-NOV-1', '1500', 'No'],
    ],
  );
  await importarFudo(actorDueno, randomUUID(), {
    libro_id: libroCafeId, formato: 'fudo_ventas', nombre_archivo: 'ventas-nov-inventado.xlsx', contenido_base64: novBase64,
  });

  // Asignar los 3 medios de pago de Fudo.
  await ejecutarComando(actorDueno, 'configurar_medio_pago', randomUUID(), {
    libro_id: libroCafeId, nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuentaCajaId, canal: 'salon',
  });
  await ejecutarComando(actorDueno, 'configurar_medio_pago', randomUUID(), {
    libro_id: libroCafeId, nombre: 'Mercado Pago QR', tipo_destino: 'cuenta', cuenta_id: cuentaQrId, canal: 'salon',
  });
  await ejecutarComando(actorDueno, 'configurar_medio_pago', randomUUID(), {
    libro_id: libroCafeId, nombre: 'PedidosYa', tipo_destino: 'cuenta', cuenta_id: cuentaPedidosYaId, canal: 'delivery',
  });

  // Aprobar la revisión de la propina de Fudo en V-NOV-1 para poder confirmar el resumen del 02/11,
  // y descartar V-NOV-DESC para probar que las propuestas descartadas no cuentan en Ventas.
  const pendientesNov = await listarPropuestas(actorDueno, libroCafeId, 'pendiente');
  const propConPropina = pendientesNov.find(
    (p) => p.fudo_venta_id === 'V-NOV-1' && BigInt(p.fudo_propina_centavos ?? '0') > 0n,
  );
  if (!propConPropina) throw new Error('Se esperaba la propina de Fudo cargada en V-NOV-1.');
  expect(propConPropina.fudo_propina_centavos).toBe('150000');
  await ejecutarComando(actorDueno, 'corregir_propuesta', randomUUID(), {
    propuesta_id: propConPropina.id, aprobar_revision_propina: true,
  });

  const propDescartable = pendientesNov.find((p) => p.fudo_venta_id === 'V-NOV-DESC');
  if (!propDescartable) throw new Error('Se esperaba la venta eliminada V-NOV-DESC para descartar.');
  await ejecutarComando(actorDueno, 'resolver_venta_fudo', randomUUID(), {
    libro_id: libroCafeId,
    propuesta_id: propDescartable.id,
    decision: 'no_fue_venta',
    motivo: 'Venta eliminada inventada de prueba',
  });

  // Confirmar resúmenes diarios de noviembre (02/11 y 05/11), registrar un gasto de $5.000 y propinas ($1.000 cobradas, $400 repartidas).
  await ejecutarComando(actorDueno, 'confirmar_resumen_ventas_fudo', randomUUID(), { libro_id: libroCafeId, fecha: '2026-11-02' });
  await ejecutarComando(actorDueno, 'confirmar_resumen_ventas_fudo', randomUUID(), { libro_id: libroCafeId, fecha: '2026-11-05' });
  await ejecutarComando(actorDueno, 'registrar_asiento', randomUUID(), {
    libro_id: libroCafeId, fecha: '2026-11-06', tipo: 'manual', motivo: 'Gasto inventado de cafetería',
    renglones: [
      { cuenta_id: cuentaGastoId, debe: '500000' },
      { cuenta_id: cuentaCajaAdminId, haber: '500000' },
    ],
  });
  await ejecutarComando(actorDueno, 'registrar_asiento', randomUUID(), {
    libro_id: libroCafeId, fecha: '2026-11-06', tipo: 'manual', motivo: 'Propina cobrada inventada',
    renglones: [
      { cuenta_id: cuentaCajaAdminId, debe: '100000' },
      { cuenta_id: cuentaPropinasId, haber: '100000' },
    ],
  });
  await ejecutarComando(actorDueno, 'registrar_asiento', randomUUID(), {
    libro_id: libroCafeId, fecha: '2026-11-07', tipo: 'manual', motivo: 'Reparto de propina inventado',
    renglones: [
      { cuenta_id: cuentaPropinasId, debe: '40000' },
      { cuenta_id: cuentaCajaAdminId, haber: '40000' },
    ],
  });
}, 60_000);

afterAll(async () => {
  try {
    expect(await despacharCorreosDePrueba()).toEqual({ enviados: 0, fallidos: 0 });
  } finally {
    await liberarMotor();
  }
});

describe('R1-E · Inicio del negocio modular', () => {
  test('calcula las 8 métricas de Fudo y resultado/propinas/cierre coincidiendo al centavo con el motor', async () => {
    const inicio = await consultarInicioNegocio(actorDueno, libroCafeId, '2026-11');
    const resultado = await consultarResultadoMes(actorDueno, libroCafeId, '2026-11');

    expect(inicio.tiene_actividad).toBe(true);
    expect(inicio.personalizado).toBe(false);
    expect(inicio.bloques).toEqual([...TABLERO_INICIO_BASE]);

    // 1. Ventas del mes contra el anterior ($35.000 vs $20.000 = +75,0 %)
    expect(inicio.ventas.total_mes_centavos).toBe('3500000');
    expect(inicio.ventas.total_mes_anterior_centavos).toBe('2000000');
    expect(inicio.ventas.diferencia_centavos).toBe('1500000');
    expect(inicio.ventas.variacion_decimas).toBe(750);

    // 2. Ticket promedio (2 tickets: V-NOV-1 y V-NOV-2; V-NOV-3 anulada = 0; $17.500 vs $20.000 = -12,5 %)
    expect(inicio.ventas.tickets_mes).toBe(2);
    expect(inicio.ventas.ticket_promedio_centavos).toBe('1750000');
    expect(inicio.ventas.tickets_mes_anterior).toBe(1);
    expect(inicio.ventas.ticket_promedio_anterior_centavos).toBe('2000000');
    expect(inicio.ventas.ticket_variacion_decimas).toBe(-125);

    // 3. Ventas por día (30 días en noviembre; día 2 = $15.000 sin los $1.500 de propina de Fudo;
    //    días 8 y 9 en $0 porque V-NOV-IA requiere_ia y V-NOV-DESC fue descartada; mejor día: 5 con $20.000)
    expect(inicio.ventas.por_dia).toHaveLength(30);
    expect(inicio.ventas.por_dia[1]).toEqual({ dia: 2, fecha: '2026-11-02', importe_centavos: '1500000' });
    expect(inicio.ventas.por_dia[7]).toEqual({ dia: 8, fecha: '2026-11-08', importe_centavos: '0' });
    expect(inicio.ventas.por_dia[8]).toEqual({ dia: 9, fecha: '2026-11-09', importe_centavos: '0' });
    expect(inicio.ventas.mejor_dia).toEqual({ dia: 5, fecha: '2026-11-05', importe_centavos: '2000000' });

    // 4. Ventas por canal (Delivery $20.000 / Salón $15.000)
    expect(inicio.ventas.por_canal.map((c) => [c.clave, c.importe_centavos])).toEqual([
      ['delivery', '2000000'],
      ['salon', '1500000'],
    ]);

    // 5. Ventas por medio de pago
    expect(inicio.ventas.por_medio_pago.map((m) => [m.nombre, m.importe_centavos])).toEqual([
      ['PedidosYa', '2000000'],
      ['Efectivo', '1000000'],
      ['Mercado Pago QR', '500000'],
    ]);

    // 6. Ventas por franja horaria (Mañana $15.000 1 ticket; Mediodía $20.000 1 ticket)
    expect(inicio.ventas.tiene_horarios).toBe(true);
    expect(inicio.ventas.por_franja.map((f) => [f.clave, f.importe_centavos, f.tickets])).toEqual([
      ['manana', '1500000', 1],
      ['mediodia', '2000000', 1],
      ['tarde', '0', 0],
      ['noche', '0', 0],
    ]);

    // 7. Resultado del mes y Propinas coinciden con consultarResultadoMes (propinas aparte)
    expect(inicio.resultado.total_ingresos_centavos).toBe(resultado.total_ingresos_centavos);
    expect(inicio.resultado.total_egresos_centavos).toBe(resultado.total_egresos_centavos);
    expect(inicio.resultado.resultado_centavos).toBe('3000000'); // $35.000 - $5.000
    expect(inicio.propinas).toEqual({
      cobradas_centavos: '100000',
      repartidas_centavos: '40000',
      saldo_mes_centavos: '60000',
    });

    // 8. Tarjeta compacta del cierre
    expect(inicio.cierre.estado).toBe('abierto');
    expect(inicio.cierre.medios_pendientes).toEqual([]);
  });

  test('personalización guardada por persona y por negocio, independiente entre dueño, contador y segundo negocio', async () => {
    const disenoDueno = [
      { id: 'k_ventas' as const, ancho: 1 as const },
      { id: 't_medio_pago' as const, ancho: 2 as const },
      { id: 'c_cierre' as const, ancho: 1 as const },
    ];
    const clave = randomUUID();
    await guardarTableroInicio(actorDueno, clave, { libro_id: libroCafeId, bloques: disenoDueno });

    // G4: repetir misma clave devuelve repetido; misma clave con otros datos da 409.
    const repetido = await conEstado(guardarInicioApi(
      solicitud(dueno.token, `/libros/${libroCafeId}/inicio`, 'PUT', { bloques: disenoDueno }, clave),
      contexto(libroCafeId),
    ), 200);
    expect(repetido.bloques).toEqual(disenoDueno);

    await conEstado(guardarInicioApi(
      solicitud(dueno.token, `/libros/${libroCafeId}/inicio`, 'PUT', { bloques: [{ id: 'k_ventas', ancho: 1 }] }, clave),
      contexto(libroCafeId),
    ), 409);

    // Dueño ve su diseño en Café Ejemplo, pero en Panadería Ejemplo sigue el diseño base.
    const cafeDueno = await consultarInicioNegocio(actorDueno, libroCafeId, '2026-11');
    const panDueno = await consultarInicioNegocio(actorDueno, libroPanaderiaId, '2026-11');
    expect(cafeDueno.personalizado).toBe(true);
    expect(cafeDueno.bloques).toEqual(disenoDueno);
    expect(panDueno.personalizado).toBe(false);
    expect(panDueno.bloques).toEqual([...TABLERO_INICIO_BASE]);

    // Contador con solo 'ver' ve el diseño base y guarda SU propio diseño sin pisar el del dueño.
    const cafeContadorAntes = await consultarInicioNegocio(actorContador, libroCafeId, '2026-11');
    expect(cafeContadorAntes.personalizado).toBe(false);
    const disenoContador = [
      { id: 'c_cierre' as const, ancho: 2 as const },
      { id: 'k_resultado' as const, ancho: 1 as const },
    ];
    await guardarTableroInicio(actorContador, randomUUID(), { libro_id: libroCafeId, bloques: disenoContador });

    expect((await consultarInicioNegocio(actorContador, libroCafeId, '2026-11')).bloques).toEqual(disenoContador);
    expect((await consultarInicioNegocio(actorDueno, libroCafeId, '2026-11')).bloques).toEqual(disenoDueno);

    // Restablecer vuelve al diseño base del contador sin tocar el del dueño.
    await guardarTableroInicio(actorContador, randomUUID(), { libro_id: libroCafeId, restablecer: true });
    expect((await consultarInicioNegocio(actorContador, libroCafeId, '2026-11')).personalizado).toBe(false);
    expect((await consultarInicioNegocio(actorDueno, libroCafeId, '2026-11')).bloques).toEqual(disenoDueno);

    // G5 / d6: guardar y restablecer dejan rastro en public.auditoria con accion 'guardar_tablero_inicio'.
    await enTransaccionDePrueba(async (tx) => {
      const filasGuardar = await tx`
        select actor_id, detalle
        from public.auditoria
        where sujeto_id = ${sujetoCafeId}::uuid
          and accion = 'guardar_tablero_inicio'
          and actor_id = ${dueno.id}::uuid
          and detalle->>'libro_id' = ${libroCafeId}
          and (detalle->>'cantidad_bloques')::int = ${disenoDueno.length}
      `;
      expect(filasGuardar.length).toBeGreaterThanOrEqual(1);

      const filasRestablecer = await tx`
        select actor_id, detalle
        from public.auditoria
        where sujeto_id = ${sujetoCafeId}::uuid
          and accion = 'guardar_tablero_inicio'
          and actor_id = ${contador.id}::uuid
          and detalle->>'libro_id' = ${libroCafeId}
          and (detalle->>'restablecido')::boolean = true
      `;
      expect(filasRestablecer.length).toBeGreaterThanOrEqual(1);
    });
  });

  test('rechaza bloques inválidos, duplicados o ancho 2 en tarjeta KPI (en API y en SQL directo)', async () => {
    await conEstado(guardarInicioApi(
      solicitud(dueno.token, `/libros/${libroCafeId}/inicio`, 'PUT', { bloques: [{ id: 'k_ventas', ancho: 2 }] }),
      contexto(libroCafeId),
    ), 400);
    await conEstado(guardarInicioApi(
      solicitud(dueno.token, `/libros/${libroCafeId}/inicio`, 'PUT', {
        bloques: [{ id: 't_canal', ancho: 1 }, { id: 't_canal', ancho: 2 }],
      }),
      contexto(libroCafeId),
    ), 400);
    await conEstado(guardarInicioApi(
      solicitud(dueno.token, `/libros/${libroCafeId}/inicio`, 'PUT', { bloques: [{ id: 'no_existe', ancho: 1 }] }),
      contexto(libroCafeId),
    ), 400);

    // G5 / d4, d7 y d7b: validaciones en finperz_privado.guardar_tablero_inicio sin pasar por Zod.
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });

      // d4: bloque fuera del catálogo.
      await tx`savepoint sp_d4`;
      await expect(tx`
        select public.ejecutar_comando(
          gen_random_uuid(),
          'guardar_tablero_inicio',
          jsonb_build_object(
            'libro_id', ${libroCafeId}::text,
            'bloques', '[{"id":"no_existe","ancho":1}]'::jsonb
          )
        )
      `).rejects.toThrow(/no existe en el catálogo/);
      await tx`rollback to savepoint sp_d4`;

      // d7: tarjeta KPI con ancho 2.
      await tx`savepoint sp_d7`;
      await expect(tx`
        select public.ejecutar_comando(
          gen_random_uuid(),
          'guardar_tablero_inicio',
          jsonb_build_object(
            'libro_id', ${libroCafeId}::text,
            'bloques', '[{"id":"k_ventas","ancho":2}]'::jsonb
          )
        )
      `).rejects.toThrow(/solo admite ancho 1/);
      await tx`rollback to savepoint sp_d7`;

      // d7b: bloque repetido.
      await tx`savepoint sp_d7b`;
      await expect(tx`
        select public.ejecutar_comando(
          gen_random_uuid(),
          'guardar_tablero_inicio',
          jsonb_build_object(
            'libro_id', ${libroCafeId}::text,
            'bloques', '[{"id":"t_canal","ancho":1},{"id":"t_canal","ancho":2}]'::jsonb
          )
        )
      `).rejects.toThrow(/está repetido/);
      await tx`rollback to savepoint sp_d7b`;
    });
  });

  test('G7: App (motor), API REST y MCP devuelven exactamente lo mismo; MCP no puede guardar tablero', async () => {
    const porMotor = await consultarInicioNegocio(actorDueno, libroCafeId, '2026-11');
    const porApi = await conEstado(
      consultarInicioApi(solicitud(dueno.token, `/libros/${libroCafeId}/inicio?mes=2026-11`), contexto(libroCafeId)),
      200,
    );
    const porMcp = await llamarMcp(tokenMcp, 'consultar_inicio_negocio', {
      sujeto_id: sujetoCafeId,
      datos: { libro_id: libroCafeId, mes: '2026-11' },
    });

    expect(porMcp.isError).not.toBe(true);
    expect(porApi).toEqual(porMotor);
    expect(porMcp.structuredContent).toEqual(porMotor);

    // MCP (actor IA) rechazado al intentar modificar el tablero de la persona, por motivo de permiso de actor.
    const guardarMcp = await llamarMcp(tokenMcp, 'guardar_tablero_inicio', {
      sujeto_id: sujetoCafeId,
      clave_idempotencia: randomUUID(),
      datos: { libro_id: libroCafeId, bloques: [{ id: 'k_ventas', ancho: 1 }] },
    });
    expect(guardarMcp.isError).toBe(true);
    expect(guardarMcp.structuredContent?.estado).toBe(403);
    expect(String(guardarMcp.structuredContent?.error ?? '')).toMatch(/persona|asistente|permiso|prohibido/i);
  });

  test('G5: tercero no ve ni modifica tableros ajenos, con control negativo en rojo al sacar RLS y TRUNCATE', async () => {
    await conEstado(
      consultarInicioApi(solicitud(tercero.token, `/libros/${libroCafeId}/inicio?mes=2026-11`), contexto(libroCafeId)),
      404,
    );
    await conEstado(
      guardarInicioApi(
        solicitud(tercero.token, `/libros/${libroCafeId}/inicio`, 'PUT', { bloques: [{ id: 'k_ventas', ancho: 1 }] }),
        contexto(libroCafeId),
      ),
      404,
    );
    await expect(consultarInicioNegocio(actorTercero, libroCafeId, '2026-11')).rejects.toThrow();

    // Aislamiento directo por SQL con RLS + control negativo en rojo al desactivar RLS.
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'app' });
      const filasProtegidas = await tx`
        select libro_id from public.tableros_inicio where libro_id = ${libroCafeId}::uuid
      `;
      expect(filasProtegidas).toHaveLength(0);
    });

    await enTransaccionDePrueba(async (tx) => {
      // Control negativo: al apagar RLS, el tercero vería la fila del dueño.
      await tx`alter table public.tableros_inicio disable row level security`;
      await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'app' });
      const filasSinRls = await tx`
        select libro_id from public.tableros_inicio where libro_id = ${libroCafeId}::uuid
      `;
      expect(filasSinRls.length).toBeGreaterThan(0);
    });

    // Control negativo del trigger TRUNCATE en tableros_inicio.
    await enTransaccionDePrueba(async (tx) => {
      await tx`savepoint antes_truncate`;
      await expect(tx`truncate table public.tableros_inicio`).rejects.toThrow();
      await tx`rollback to savepoint antes_truncate`;
      await tx`drop trigger tableros_inicio_inmutables_truncate on public.tableros_inicio`;
      await expect(tx`truncate table public.tableros_inicio`).resolves.toBeDefined();
    });

    // B1 (mitad 1: usuario_id = auth.uid()): el contador con permiso 'ver' en el mismo negocio
    // NO ve la fila del dueño por SQL directo; si se saca esa mitad de la política, SÍ la vería.
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, contador.id, { actor_tipo: 'persona', canal: 'app' });
      const filasDueno = await tx`
        select usuario_id from public.tableros_inicio
        where libro_id = ${libroCafeId}::uuid and usuario_id = ${dueno.id}::uuid
      `;
      expect(filasDueno).toHaveLength(0);
    });

    await enTransaccionDePrueba(async (tx) => {
      await tx`drop policy tableros_inicio_select on public.tableros_inicio`;
      await tx`
        create policy tableros_inicio_select on public.tableros_inicio
          for select to authenticated
          using (
            exists (
              select 1 from public.libros l
              where l.id = tableros_inicio.libro_id and public.tiene_permiso(l.sujeto_id, 'ver')
            )
          )
      `;
      await comoUsuarioSQL(tx, contador.id, { actor_tipo: 'persona', canal: 'app' });
      const filasDuenoSinMitadUsuario = await tx`
        select usuario_id from public.tableros_inicio
        where libro_id = ${libroCafeId}::uuid and usuario_id = ${dueno.id}::uuid
      `;
      expect(filasDuenoSinMitadUsuario).toHaveLength(1);
    });

    // Guardamos una fila propia del contador mientras aún tiene permiso 'ver' para probar la mitad 2.
    await guardarTableroInicio(actorContador, randomUUID(), {
      libro_id: libroCafeId,
      bloques: [{ id: 'k_ventas', ancho: 1 }],
    });
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, contador.id, { actor_tipo: 'persona', canal: 'app' });
      const filaPropiaConPermiso = await tx`
        select libro_id from public.tableros_inicio
        where libro_id = ${libroCafeId}::uuid and usuario_id = ${contador.id}::uuid
      `;
      expect(filaPropiaConPermiso).toHaveLength(1);
    });

    // Si el dueño le saca todos los permisos al contador, deja de ver y de poder guardar en el momento.
    await conEstado(cambiarPermisos(solicitud(dueno.token, `/sujetos/${sujetoCafeId}/permisos`, 'PATCH', {
      usuario_id: contador.id, permisos: [],
    }), contexto(sujetoCafeId)), 200);
    await conEstado(
      consultarInicioApi(solicitud(contador.token, `/libros/${libroCafeId}/inicio?mes=2026-11`), contexto(libroCafeId)),
      404,
    );
    await conEstado(
      guardarInicioApi(
        solicitud(contador.token, `/libros/${libroCafeId}/inicio`, 'PUT', { bloques: [{ id: 'k_ventas', ancho: 1 }] }),
        contexto(libroCafeId),
      ),
      404,
    );

    // B1 (mitad 2: exists ... tiene_permiso(l.sujeto_id, 'ver')): sin permisos, el contador
    // NO ve ni su propia fila vieja por SQL directo; si se saca esa mitad de la política, SÍ la vería.
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, contador.id, { actor_tipo: 'persona', canal: 'app' });
      const filaPropiaRevocada = await tx`
        select libro_id from public.tableros_inicio
        where libro_id = ${libroCafeId}::uuid and usuario_id = ${contador.id}::uuid
      `;
      expect(filaPropiaRevocada).toHaveLength(0);
    });

    await enTransaccionDePrueba(async (tx) => {
      await tx`drop policy tableros_inicio_select on public.tableros_inicio`;
      await tx`
        create policy tableros_inicio_select on public.tableros_inicio
          for select to authenticated
          using (usuario_id = auth.uid())
      `;
      await comoUsuarioSQL(tx, contador.id, { actor_tipo: 'persona', canal: 'app' });
      const filaPropiaSinMitadPermiso = await tx`
        select libro_id from public.tableros_inicio
        where libro_id = ${libroCafeId}::uuid and usuario_id = ${contador.id}::uuid
      `;
      expect(filaPropiaSinMitadPermiso).toHaveLength(1);
    });
  });
});

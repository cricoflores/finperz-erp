// #319 · Importar Fudo en bloque: paridad con la función anterior, guardas activas y tiempos.
// Todos los datos son inventados (Café Ejemplo, noviembre/diciembre 2026).
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as altaPorTipo } from '../../apps/web/app/api/v1/libros/[id]/cuentas/alta/route';
import { POST as cargarPlan, GET as listarCuentas } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { PUT as configurarMedio } from '../../apps/web/app/api/v1/libros/[id]/medios-pago/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { leerArchivoFudo } from '../../packages/importadores/src';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor,
  solicitud, type Sesion,
} from './entorno';

type FormatoFudo = 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja';
type CuentaDb = {
  id: string; codigo: string; rol: string | null; tipo: string; tipo_cuenta: string | null;
  activa: boolean; imputable: boolean; es_minima: boolean; padre_id: string | null;
};
type Libro = { libroId: string; sujetoId: string; cuentas: Map<string, string>; cuentasDb: CuentaDb[] };
type Archivo = {
  formato: FormatoFudo; nombre_archivo: string; huella: string;
  filas: Record<string, unknown>[]; cancelados: Record<string, unknown>[];
};

const OLD_SQL = readFileSync(new URL('./fixtures/importar-fudo-bloqueado-main.sql', import.meta.url), 'utf8');
let dueno: Sesion;
let otro: Sesion;

const hash = (valor: string) => createHash('sha256').update(valor).digest('hex');

async function crearLibroBase(nombre: string, desde = '2026-01-01'): Promise<Libro> {
  const { id: sujetoId } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: `${nombre} ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'A de prueba', desde,
  })), 201);
  const detalle = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujetoId}`), contexto(sujetoId)), 200) as {
    libros: { id: string; nombre: string }[];
  };
  const libroId = detalle.libros.find((item) => item.nombre === 'Negocio')!.id;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libroId}/cuentas`, 'POST'), contexto(libroId)), 201);
  const plan = await conEstado(listarCuentas(solicitud(dueno.token, `/libros/${libroId}/cuentas`), contexto(libroId)), 200) as {
    codigo: string; id: string;
  }[];
  const cuentas = new Map(plan.map((item) => [item.codigo, item.id]));
  return { libroId, sujetoId, cuentas, cuentasDb: [] };
}

async function crearLibroParidad(nombre: string): Promise<Libro> {
  const libro = await crearLibroBase(nombre);
  libro.cuentasDb = await conPostgres((bd) => bd<CuentaDb[]>`
    select id, codigo, rol, tipo, tipo_cuenta, activa, imputable, es_minima, padre_id
    from public.cuentas where libro_id = ${libro.libroId} order by codigo`);
  const cajaId = libro.cuentas.get('1.1.01.01')!;
  const altId = libro.cuentas.get('1.1.01.06.50') ?? libro.cuentas.get('1.1.01.06')
    ?? libro.cuentasDb.find((c) => c.codigo.startsWith('1.1.01.06') && c.activa && c.imputable)?.id ?? cajaId;
  for (const nombreMedio of ['Efectivo', 'Mercado Pago QR', 'PedidosYa', 'Cuenta corriente', 'Marketing']) {
    const cuerpo = nombreMedio === 'Efectivo' ? { nombre: nombreMedio, tipo_destino: 'cuenta', cuenta_id: cajaId, canal: 'salon' }
      : nombreMedio === 'Marketing' ? { nombre: nombreMedio, tipo_destino: 'consumo_interno', canal: 'salon' }
        : nombreMedio === 'Cuenta corriente' ? { nombre: nombreMedio, tipo_destino: 'cuenta_corriente_clientes', canal: 'salon' }
          : { nombre: nombreMedio, tipo_destino: 'cuenta', cuenta_id: altId, canal: nombreMedio === 'PedidosYa' ? 'delivery' : 'salon' };
    await conEstado(configurarMedio(solicitud(dueno.token, `/libros/${libro.libroId}/medios-pago`, 'PUT', cuerpo), contexto(libro.libroId)), 200);
  }
  for (const nombreCliente of ['Cliente Único', 'Cliente Homonimo', 'Cliente Homónimo']) {
    await conEstado(altaPorTipo(solicitud(dueno.token, `/libros/${libro.libroId}/cuentas/alta`, 'POST', {
      tipo_cuenta: 'cc_clientes', nombre: nombreCliente, moneda: 'ARS',
    }), contexto(libro.libroId)), 201);
  }
  const egresos = libro.cuentasDb.filter((c) => c.tipo === 'egreso' && c.activa && c.imputable && !c.es_minima
    && !libro.cuentasDb.some((h) => h.padre_id === c.id));
  const cuentasRegla = egresos.length ? egresos : libro.cuentasDb.filter((c) => c.tipo === 'egreso' && c.activa && c.imputable && !c.es_minima);
  const contrapartida = (i: number) => cuentasRegla[i % cuentasRegla.length]!.id;
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({
      sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api',
    })}, true)`;
    const [{ id: sucursalId }] = await tx<{ id: string }[]>`
      insert into public.sucursales (libro_id, nombre, orden) values (${libro.libroId}, 'Sucursal Centro', 1) returning id`;
    const [{ id: sucursalInactivaId }] = await tx<{ id: string }[]>`
      insert into public.sucursales (libro_id, nombre, orden, activa)
      values (${libro.libroId}, 'Sucursal Inactiva', 2, false) returning id`;
    const turnos = await tx<{ id: string; nombre: string }[]>`
      insert into public.turnos (libro_id, nombre, orden, hora_desde, hora_hasta, activa) values
        (${libro.libroId}, 'Mañana', 1, 8, 16, true), (${libro.libroId}, 'Noche', 2, 22, 6, true),
        (${libro.libroId}, 'Turno Inactivo', 3, 8, 16, false) returning id, nombre`;
    const turnoNoche = turnos.find((t) => t.nombre === 'Noche')!.id;
    const turnoInactivo = turnos.find((t) => t.nombre === 'Turno Inactivo')!.id;
    await tx`insert into public.mapeo_cajas_fudo (libro_id, caja_fudo, sucursal_id, turno_id) values
      (${libro.libroId}, 'Caja Fija', ${sucursalId}, ${turnoNoche}),
      (${libro.libroId}, 'Caja Libre', ${sucursalId}, null),
      (${libro.libroId}, 'Caja Turno Inactivo', ${sucursalId}, ${turnoInactivo}),
      (${libro.libroId}, 'Caja Sucursal Inactiva', ${sucursalInactivaId}, null)`;
    const reglas: [string, string, string | null, number, string][] = [
      ['gasto', 'concepto', null, 0, '2026-11-05T12:00:00Z'],
      ['gasto largo', 'concepto', null, 1, '2026-11-06T12:00:00Z'],
      ['regla uno', 'concepto', null, 2, '2026-11-03T12:00:00Z'],
      ['regla dos', 'concepto', null, 3, '2026-11-02T12:00:00Z'],
      ['propina', 'concepto', null, 4, '2026-11-01T12:00:00Z'],
      ['proveedor regla', 'proveedor', 'salida', 0, '2026-11-01T12:00:00Z'],
      ['especial', 'comentario', 'salida', 1, '2026-11-01T12:00:00Z'],
    ];
    for (const [patron, campo, sentido, indice, aprobada] of reglas) {
      await tx`insert into public.reglas (libro_id, campo, sentido, patron, contrapartida_id, aprobada_por, aprobada_en, activa)
        values (${libro.libroId}, ${campo}, ${sentido}, ${patron}, ${contrapartida(indice)}, ${dueno.id}, ${aprobada}::timestamptz, true)`;
    }
    await tx`alter table public.periodos disable trigger user`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
        preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro.libroId}, '2026-12-01'::date, 'ok', ${dueno.id}, 'persona', 'api', ${dueno.id}, 'Dueño de Ejemplo', now())`;
    await tx`alter table public.periodos enable trigger user`;
  }));
  return libro;
}

async function datosFixture(formato: FormatoFudo, nombreArchivo: string): Promise<Archivo> {
  const bytes = readFileSync(new URL(`../../fixtures/fudo-mes-ejemplo/${nombreArchivo}`, import.meta.url));
  const resumen = await leerArchivoFudo(formato, bytes);
  const fila = (m: Awaited<ReturnType<typeof leerArchivoFudo>>['movimientos'][number], cancelado: boolean) => ({
    linea: m.linea, fecha: m.fecha, concepto: m.concepto, sentido: m.sentido, importe: m.importe.toString(),
    propina: m.propina.toString(), medio_pago: m.medioPago, tipo_movimiento: m.tipoMovimiento, venta_id: m.ventaId,
    canal_origen: m.canalOrigen, cancelado,
    detalle: {
      hoja: m.hoja, proveedor: m.proveedor, cliente: m.cliente, comentario: m.comentario,
      estado_origen: m.estadoOrigen, de_caja: m.deCaja, caja: m.caja,
      hora_venta: m.horaVenta !== null && m.horaVenta !== undefined ? String(m.horaVenta) : null,
      ...(m.pagoId ? { pago_id: m.pagoId } : {}),
    },
    requiere_ia: m.requiereIa,
  });
  return {
    formato, nombre_archivo: nombreArchivo, huella: createHash('sha256').update(bytes).digest('hex'),
    filas: resumen.movimientos.map((m) => fila(m, false)),
    cancelados: resumen.cancelados.map((m) => fila(m, true)),
  };
}

function filaRaw(fila: Record<string, unknown>) {
  return {
    linea: fila.linea, fecha: fila.fecha, concepto: fila.concepto, sentido: fila.sentido,
    importe: fila.importe, propina: fila.propina ?? '0', medio_pago: fila.medio_pago ?? null,
    tipo_movimiento: fila.tipo_movimiento, venta_id: fila.venta_id ?? null, canal_origen: fila.canal_origen ?? null,
    detalle: fila.detalle ?? {}, requiere_ia: fila.requiere_ia ?? false,
  };
}

function archivoRaw(formato: FormatoFudo, nombreArchivo: string, filas: Record<string, unknown>[], cancelados: Record<string, unknown>[] = []): Archivo {
  const normalizadas = filas.map(filaRaw);
  return {
    formato, nombre_archivo: nombreArchivo,
    huella: hash(`${nombreArchivo}|${JSON.stringify({ filas: normalizadas, cancelados })}`),
    filas: normalizadas, cancelados: cancelados.map(filaRaw),
  };
}

async function archivosParidad(): Promise<Archivo[]> {
  const ventasEdge = archivoRaw('fudo_ventas', 'ventas-borde-319.xlsx', [
    { linea: 2, fecha: '2026-11-10', concepto: 'Venta consumo costo', sentido: 'entrada', importe: '100000',
      medio_pago: 'Marketing', tipo_movimiento: 'venta', venta_id: 'V-EDGE-CONS-COST',
      detalle: { hoja: 'Pagos', caja: 'Caja Fija', costo_centavos: '5000' } },
    { linea: 3, fecha: '2026-11-10', concepto: 'Venta consumo sin costo', sentido: 'entrada', importe: '100000',
      medio_pago: 'Marketing', tipo_movimiento: 'venta', venta_id: 'V-EDGE-CONS-ZERO',
      detalle: { hoja: 'Pagos', caja: 'Caja Libre', costo_centavos: '0' } },
    { linea: 4, fecha: '2026-11-11', concepto: 'Anulación consumo', sentido: 'salida', importe: '50000',
      medio_pago: 'Marketing', tipo_movimiento: 'anulacion', venta_id: 'V-EDGE-ANUL-CONS',
      detalle: { hoja: 'Pagos', caja: 'Caja Fija' } },
    { linea: 5, fecha: '2026-11-12', concepto: 'Venta CC única', sentido: 'entrada', importe: '120000',
      medio_pago: 'Cuenta corriente', tipo_movimiento: 'venta', venta_id: 'V-EDGE-CC-UNICO',
      detalle: { hoja: 'Pagos', caja: 'Caja Fija', cliente: 'Cliente Unico' } },
    { linea: 6, fecha: '2026-11-12', concepto: 'Venta CC homónimos', sentido: 'entrada', importe: '120000',
      medio_pago: 'Cuenta corriente', tipo_movimiento: 'venta', venta_id: 'V-EDGE-CC-HOM',
      detalle: { hoja: 'Pagos', caja: 'Caja Libre', cliente: 'Cliente Homonimo', hora_venta: '23' } },
    { linea: 7, fecha: '2026-11-13', concepto: 'Venta con propina', sentido: 'entrada', importe: '100000',
      propina: '100', medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-EDGE-PROP',
      detalle: { hoja: 'Pagos', caja: 'Caja Libre', hora_venta: '9' } },
    { linea: 8, fecha: '2026-11-14', concepto: 'Venta medio nuevo uno', sentido: 'entrada', importe: '110000',
      medio_pago: 'Medio Nuevo B', tipo_movimiento: 'venta', venta_id: 'V-EDGE-NUEVO1',
      detalle: { hoja: 'Pagos' } },
    { linea: 9, fecha: '2026-11-14', concepto: 'Venta medio nuevo dos', sentido: 'entrada', importe: '110000',
      medio_pago: 'medio nuevo b', tipo_movimiento: 'venta', venta_id: 'V-EDGE-NUEVO2',
      detalle: { hoja: 'Pagos' } },
    { linea: 10, fecha: '2026-11-14', concepto: 'Venta delivery explícita', sentido: 'entrada', importe: '90000',
      medio_pago: 'PedidosYa', tipo_movimiento: 'venta', venta_id: 'V-EDGE-DELIVERY',
      detalle: { hoja: 'Pagos', caja: 'Caja Libre', hora_venta: '10' } },
    { linea: 11, fecha: '2026-11-15', concepto: 'Venta de madrugada', sentido: 'entrada', importe: '85000',
      medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-EDGE-MADRUGADA',
      detalle: { hoja: 'Pagos', caja: 'Caja Libre', hora_venta: '3' } },
    { linea: 12, fecha: '2026-11-15', concepto: 'Venta turno fijo inactivo', sentido: 'entrada', importe: '86000',
      medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-EDGE-TURNO-INACTIVO',
      detalle: { hoja: 'Pagos', caja: 'Caja Turno Inactivo', hora_venta: '10' } },
    { linea: 13, fecha: '2026-11-15', concepto: 'Venta sucursal inactiva', sentido: 'entrada', importe: '87000',
      medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-EDGE-SUCURSAL-INACTIVA',
      detalle: { hoja: 'Pagos', caja: 'Caja Sucursal Inactiva', hora_venta: '10' } },
  ]);
  const gastosEdge = archivoRaw('fudo_gastos', 'gastos-borde-319.xlsx', [
    { linea: 2, fecha: '2026-11-15', concepto: 'gasto largo regla uno regla dos propina', sentido: 'salida',
      importe: '50000', medio_pago: 'Efectivo', tipo_movimiento: 'gasto', venta_id: 'G-EDGE-1',
      detalle: { pago_id: 'P-EDGE-1', hoja: 'Pagos', proveedor: 'Proveedor Ejemplo', comentario: 'Gasto inventado', caja: 'Caja Fija' } },
    { linea: 3, fecha: '2026-11-15', concepto: 'regla uno regla dos', sentido: 'salida',
      importe: '51000', medio_pago: 'Mercado Pago QR', tipo_movimiento: 'gasto', venta_id: 'G-EDGE-2',
      detalle: { pago_id: 'P-EDGE-2', hoja: 'Pagos', proveedor: 'Proveedor Ejemplo', comentario: 'Gasto inventado', caja: 'Caja Libre' } },
    { linea: 4, fecha: '2026-11-16', concepto: 'Sin coincidencia', sentido: 'salida',
      importe: '52000', medio_pago: 'Efectivo', tipo_movimiento: 'gasto', venta_id: 'G-EDGE-3',
      detalle: { pago_id: 'P-EDGE-3', hoja: 'Pagos', proveedor: 'Proveedor Regla', comentario: 'Otro', caja: 'Caja Fija' } },
    { linea: 5, fecha: '2026-11-16', concepto: 'Sin coincidencia', sentido: 'salida',
      importe: '53000', medio_pago: 'Efectivo', tipo_movimiento: 'gasto', venta_id: 'G-EDGE-4',
      detalle: { pago_id: 'P-EDGE-4', hoja: 'Pagos', proveedor: 'Otro', comentario: 'Comentario especial', caja: 'Caja Libre' } },
    { linea: 6, fecha: '2026-11-17', concepto: 'Consumo gasto', sentido: 'entrada',
      importe: '150000', medio_pago: 'Efectivo', tipo_movimiento: 'consumo_interno', venta_id: 'G-EDGE-5',
      detalle: { pago_id: 'P-EDGE-5', hoja: 'Pagos', costo_centavos: '2500', caja: 'Caja Libre' } },
    { linea: 7, fecha: '2026-11-17', concepto: 'Sin regla', sentido: 'salida',
      importe: '54000', medio_pago: 'Medio Nuevo Gasto', tipo_movimiento: 'gasto', venta_id: 'G-EDGE-6',
      detalle: { pago_id: 'P-EDGE-6', hoja: 'Pagos', proveedor: 'Otro', comentario: 'Otro', caja: 'Caja Libre' } },
    { linea: 8, fecha: '2026-11-17', concepto: 'Gasto sin tipo de movimiento', sentido: 'entrada',
      importe: '55000', medio_pago: 'Efectivo', venta_id: 'G-EDGE-SIN-TIPO',
      detalle: { pago_id: 'P-EDGE-SIN-TIPO', hoja: 'Pagos', proveedor: 'Proveedor Ejemplo', comentario: 'Gasto inventado', caja: 'Caja Libre' } },
  ]);
  const movimientosEdge = archivoRaw('fudo_movimientos_caja', 'movimientos-borde-319.xlsx', [
    { linea: 2, fecha: '2026-11-18', concepto: 'Pago propina', sentido: 'salida', importe: '10000',
      medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-EDGE-1',
      detalle: { hoja: 'Movimientos', comentario: 'propina', caja: 'Caja Fija' } },
    { linea: 3, fecha: '2026-11-18', concepto: 'Pago adelanto', sentido: 'salida', importe: '20000',
      medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-EDGE-2',
      detalle: { hoja: 'Movimientos', comentario: 'adelanto sueldo', caja: 'Caja Libre' } },
    { linea: 4, fecha: '2026-11-19', concepto: 'Retiro sin detalle', sentido: 'salida', importe: '30000',
      medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-EDGE-3',
      detalle: { hoja: 'Movimientos', caja: 'Caja Fija' } },
    { linea: 5, fecha: '2026-11-19', concepto: 'Movimiento cualquiera', sentido: 'salida', importe: '40000',
      medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-EDGE-4',
      detalle: { hoja: 'Movimientos', comentario: 'Gasto especial', caja: 'Caja Libre' } },
    { linea: 6, fecha: '2026-11-20', concepto: 'Movimiento con id', sentido: 'entrada', importe: '50000',
      medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-EDGE-5',
      detalle: { hoja: 'Movimientos', comentario: 'Cobro', caja: 'Caja Libre' } },
    { linea: 7, fecha: '2026-11-20', concepto: 'Pago adelanto especial', sentido: 'salida', importe: '21000',
      medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-EDGE-6',
      detalle: { hoja: 'Movimientos', comentario: 'adelanto especial', caja: 'Caja Libre' } },
    { linea: 8, fecha: '2026-11-21', concepto: 'Consumo interno en caja', sentido: 'entrada', importe: '70000',
      medio_pago: 'Efectivo', tipo_movimiento: 'consumo_interno', venta_id: 'M-EDGE-7',
      detalle: { hoja: 'Movimientos', caja: 'Caja Libre', costo_centavos: '1200' } },
  ]);
  const mixto = archivoRaw('fudo_ventas', 'ventas-mixto-319.xlsx', [
    { linea: 2, fecha: '2026-11-25', concepto: 'Venta abierta', sentido: 'entrada', importe: '100000',
      medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-EDGE-MIX-OPEN',
      detalle: { hoja: 'Pagos', caja: 'Caja Libre' } },
    { linea: 3, fecha: '2026-12-05', concepto: 'Venta cerrada', sentido: 'entrada', importe: '80000',
      medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-EDGE-MIX-CLOSED1',
      detalle: { hoja: 'Pagos', caja: 'Caja Libre' } },
    { linea: 4, fecha: '2026-12-06', concepto: 'Venta cerrada inválida', sentido: 'entrada', importe: '0',
      medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-EDGE-MIX-CLOSED2',
      detalle: { hoja: 'Pagos', caja: 'Caja Libre' } },
  ]);
  return [
    await datosFixture('fudo_ventas', 'ventas-noviembre-ejemplo.xlsx'),
    await datosFixture('fudo_gastos', 'gastos-noviembre-ejemplo.xlsx'),
    await datosFixture('fudo_movimientos_caja', 'movimientos-caja-noviembre-ejemplo.xlsx'),
    ventasEdge, gastosEdge, movimientosEdge, mixto,
  ];
}

function archivosVariante(): Archivo[] {
  return [
    archivoRaw('fudo_ventas', 'ventas-variante-319.xlsx', [
      { linea: 2, fecha: '2026-11-10', concepto: 'Venta consumo variante', sentido: 'entrada', importe: '100000',
        medio_pago: 'Marketing', tipo_movimiento: 'venta', venta_id: 'V-VAR-CONS-COST',
        detalle: { hoja: 'Pagos', caja: 'Caja Libre', costo_centavos: '5000' } },
    ]),
    archivoRaw('fudo_movimientos_caja', 'movimientos-variante-319.xlsx', [
      { linea: 2, fecha: '2026-11-18', concepto: 'Pago propina', sentido: 'salida', importe: '11000',
        medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-VAR-PROP-REGLA',
        detalle: { hoja: 'Movimientos', comentario: 'propina', caja: 'Caja Libre' } },
      { linea: 3, fecha: '2026-11-18', concepto: 'Pago extra', sentido: 'salida', importe: '12000',
        medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-VAR-PROP-REV',
        detalle: { hoja: 'Movimientos', caja: 'Caja Libre' } },
      { linea: 4, fecha: '2026-11-19', concepto: 'Pago adelanto', sentido: 'salida', importe: '13000',
        medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-VAR-ADEL-REGLA',
        detalle: { hoja: 'Movimientos', comentario: 'adelanto especial', caja: 'Caja Libre' } },
      { linea: 5, fecha: '2026-11-19', concepto: 'Pago adelanto', sentido: 'salida', importe: '14000',
        medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-VAR-ADEL-SIN',
        detalle: { hoja: 'Movimientos', comentario: 'adelanto sueldo', caja: 'Caja Libre' } },
      { linea: 6, fecha: '2026-11-19', concepto: 'Pago adelanto', sentido: 'salida', importe: '15000',
        medio_pago: 'Efectivo', tipo_movimiento: 'movimiento_caja', venta_id: 'M-VAR-ADEL-REV',
        detalle: { hoja: 'Movimientos', caja: 'Caja Libre' } },
    ]),
  ];
}

async function ajustarCuentasParidad(libro: Libro, cambio: { rolesNulos?: string[]; inactivas?: string[] }) {
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.cuentas disable trigger user`;
    if (cambio.rolesNulos?.length) {
      await tx`update public.cuentas set rol = null
        where libro_id = ${libro.libroId} and rol = any(${cambio.rolesNulos}::text[])`;
    }
    if (cambio.inactivas?.length) {
      await tx`update public.cuentas set activa = false
        where libro_id = ${libro.libroId} and rol = any(${cambio.inactivas}::text[])`;
    }
    await tx`alter table public.cuentas enable trigger user`;
  }));
}

async function enSql(tx: TransaccionPrueba, operacion: string, datos: object) {
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return respuesta;
}

async function leerEstado(tx: TransaccionPrueba, libro: Libro) {
  const propuestas = await tx<Record<string, unknown>[]>`
    select i.huella, p.linea, p.fecha::text as fecha, p.concepto, p.sentido, p.importe::text as importe,
      co.codigo as cuenta_origen, cp.codigo as contrapartida, r.patron as regla, cc.codigo as cliente_cuenta,
      m.nombre as medio, p.fudo_tipo, p.fudo_propina::text as fudo_propina, p.fudo_venta_id, p.fudo_canal_origen,
      p.fudo_detalle, p.requiere_ia, s.nombre as sucursal, t.nombre as turno, p.fudo_clave
    from public.propuestas p join public.importaciones i on i.id = p.importacion_id
    left join public.cuentas co on co.id = p.cuenta_origen_id
    left join public.cuentas cp on cp.id = p.contrapartida_id
    left join public.reglas r on r.id = p.regla_id
    left join public.cuentas cc on cc.id = p.cliente_cuenta_id
    left join public.medios_pago m on m.id = p.medio_pago_id
    left join public.sucursales s on s.id = p.sucursal_id
    left join public.turnos t on t.id = p.turno_id
    where p.libro_id = ${libro.libroId} order by i.huella, p.linea`;
  const importaciones = await tx<Record<string, unknown>[]>`
    select i.huella, i.formato, i.nombre_archivo, i.filas, c.codigo as cuenta_origen, i.importado_por::text,
      i.actor_tipo, i.canal, i.fudo_resumen
    from public.importaciones i join public.cuentas c on c.id = i.cuenta_origen_id
    where i.libro_id = ${libro.libroId} order by i.huella`;
  const auditoria = await tx<Record<string, unknown>[]>`
    select actor_id::text, actor_tipo, canal, accion, detalle
    from public.auditoria where sujeto_id = ${libro.sujetoId} and accion = 'importar_fudo' order by id`;
  return { propuestas, importaciones, auditoria };
}

async function verificarIdsAuditoria(
  tx: TransaccionPrueba, libro: Libro, estado: Awaited<ReturnType<typeof leerEstado>>,
  resultados: Record<string, unknown>[], archivos: Archivo[],
) {
  const importaciones = await tx<{ id: string; huella: string; formato: string; libro_id: string }[]>`
    select id, huella, formato, libro_id from public.importaciones where libro_id = ${libro.libroId}`;
  expect(importaciones, 'una importación por archivo').toHaveLength(archivos.length);
  expect(estado.auditoria, 'una auditoría por importación').toHaveLength(archivos.length);
  const idsImportacion = new Set(importaciones.map((i) => i.id));
  const filasAuditoria = estado.auditoria as unknown as { detalle: Record<string, unknown> }[];
  for (const fila of filasAuditoria) {
    expect(fila.detalle.libro_id, 'auditoría del libro').toBe(libro.libroId);
    expect(idsImportacion.has(fila.detalle.importacion_id as string), 'auditoría de importación recién creada').toBe(true);
    const importacion = importaciones.find((item) => item.id === fila.detalle.importacion_id);
    expect(importacion, 'auditoría con huella y formato de su importación').toMatchObject({
      id: fila.detalle.importacion_id,
      libro_id: libro.libroId,
      huella: fila.detalle.huella,
      formato: fila.detalle.formato,
    });
  }
  for (let i = 0; i < archivos.length; i += 1) {
    const resultado = resultados[i]!;
    const importacion = importaciones.find((item) => item.id === resultado.id);
    expect(importacion, `importación de ${archivos[i]!.nombre_archivo}`).toMatchObject({
      libro_id: libro.libroId, formato: archivos[i]!.formato, huella: archivos[i]!.huella,
    });
  }
  expect(new Set(filasAuditoria.map((fila) => fila.detalle.importacion_id)))
    .toEqual(new Set(resultados.map((resultado) => resultado.id)));
}

function normalizarEstado(estado: Awaited<ReturnType<typeof leerEstado>>) {
  return {
    ...estado,
    auditoria: estado.auditoria.map((fila) => {
      const detalle = { ...(fila.detalle as Record<string, unknown>) };
      delete detalle.importacion_id;
      delete detalle.libro_id;
      return { ...fila, detalle };
    }),
  };
}

async function compararParidad(viejo: Libro, nuevo: Libro, archivos: Archivo[]) {
  const resultadosViejos: Record<string, unknown>[] = [];
  const resultadosNuevos: Record<string, unknown>[] = [];
  let estadoViejo: Awaited<ReturnType<typeof leerEstado>> | undefined;
  let estadoNuevo: Awaited<ReturnType<typeof leerEstado>> | undefined;
  await enTransaccionDePrueba(async (tx) => {
    const [{ def: nuevoDef }] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure) as def`;
    await tx.unsafe(OLD_SQL);
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    for (const archivo of archivos) {
      resultadosViejos.push(await enSql(tx, 'importar_fudo', { ...archivo, libro_id: viejo.libroId }));
    }
    estadoViejo = await leerEstado(tx, viejo);
    await verificarIdsAuditoria(tx, viejo, estadoViejo, resultadosViejos, archivos);
    await tx`reset role`;
    await tx.unsafe(nuevoDef);
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    for (const archivo of archivos) {
      resultadosNuevos.push(await enSql(tx, 'importar_fudo', { ...archivo, libro_id: nuevo.libroId }));
    }
    estadoNuevo = await leerEstado(tx, nuevo);
    await verificarIdsAuditoria(tx, nuevo, estadoNuevo, resultadosNuevos, archivos);
  });
  expect(resultadosNuevos.map(normalizarResultado)).toEqual(resultadosViejos.map(normalizarResultado));
  expect(normalizarEstado(estadoNuevo!)).toEqual(normalizarEstado(estadoViejo!));
  return { resultadosViejos, resultadosNuevos, estadoViejo: estadoViejo!, estadoNuevo: estadoNuevo! };
}

function normalizarResultado(resultado: Record<string, unknown>) {
  return { ...resultado, id: resultado.id ? '<importacion>' : null };
}

test('paridad campo a campo contra la función previa y casos borde', async () => {
  const viejo = await crearLibroParidad('Café Ejemplo paridad previa');
  const nuevo = await crearLibroParidad('Café Ejemplo paridad bloque');
  const archivos = await archivosParidad();
  const { resultadosNuevos, estadoNuevo } = await compararParidad(viejo, nuevo, archivos);
  const props = estadoNuevo.propuestas as Record<string, unknown>[];
  const porVenta = new Map(props.map((p) => [p.fudo_venta_id, p]));
  expect(porVenta.get('V-EDGE-CONS-COST')).toMatchObject({ fudo_tipo: 'consumo_interno', requiere_ia: false, contrapartida: '5.3.09', sucursal: 'Sucursal Centro', turno: 'Noche' });
  expect(porVenta.get('V-EDGE-CONS-ZERO')).toMatchObject({ fudo_tipo: 'consumo_interno', requiere_ia: true });
  expect(porVenta.get('V-EDGE-ANUL-CONS')).toMatchObject({ fudo_tipo: 'anulacion', requiere_ia: true });
  expect(porVenta.get('V-EDGE-CC-UNICO')).toMatchObject({ contrapartida: '4.1.01', regla: null });
  expect(porVenta.get('V-EDGE-CC-UNICO')!.cliente_cuenta).toBeTruthy();
  expect(porVenta.get('V-EDGE-CC-HOM')).toMatchObject({ cliente_cuenta: null, contrapartida: null, turno: 'Noche' });
  expect(porVenta.get('V-EDGE-PROP')).toMatchObject({ fudo_propina: '100', contrapartida: null, turno: 'Mañana' });
  expect(porVenta.get('V-EDGE-DELIVERY')).toMatchObject({ contrapartida: '4.1.02', regla: null });
  expect(porVenta.get('V-EDGE-MADRUGADA')).toMatchObject({ turno: 'Noche' });
  expect(porVenta.get('V-EDGE-TURNO-INACTIVO')).toMatchObject({ turno: null, sucursal: 'Sucursal Centro' });
  expect(porVenta.get('V-EDGE-SUCURSAL-INACTIVA')).toMatchObject({ sucursal: null, turno: 'Mañana' });
  expect(porVenta.get('G-EDGE-1')).toMatchObject({ regla: 'gasto largo', requiere_ia: false });
  expect(porVenta.get('G-EDGE-2')).toMatchObject({ regla: 'regla dos' });
  expect(porVenta.get('G-EDGE-3')).toMatchObject({ regla: 'proveedor regla' });
  expect(porVenta.get('G-EDGE-4')).toMatchObject({ regla: 'especial' });
  expect(porVenta.get('G-EDGE-5')).toMatchObject({ fudo_tipo: 'consumo_interno', contrapartida: '5.3.09' });
  expect(porVenta.get('G-EDGE-SIN-TIPO')).toMatchObject({ fudo_tipo: null, regla: 'gasto', contrapartida: '5.1.02' });
  expect(porVenta.get('M-EDGE-1')).toMatchObject({ regla: null, requiere_ia: false });
  expect(porVenta.get('M-EDGE-2')).toMatchObject({ regla: null, requiere_ia: false });
  expect(porVenta.get('M-EDGE-3')).toMatchObject({ requiere_ia: true, contrapartida: null });
  expect(porVenta.get('M-EDGE-4')).toMatchObject({ regla: 'especial' });
  expect(porVenta.get('M-EDGE-6')).toMatchObject({ regla: 'especial' });
  expect(porVenta.get('M-EDGE-7')).toMatchObject({ fudo_tipo: 'consumo_interno', contrapartida: '5.3.09', cuenta_origen: '5.1.01' });
  expect(porVenta.get('V-EDGE-MIX-OPEN')).toBeTruthy();
  expect(porVenta.get('V-EDGE-MIX-CLOSED1')).toBeUndefined();
  expect(porVenta.get('V-EDGE-MIX-CLOSED2')).toBeUndefined();
  expect(resultadosNuevos[2]).toMatchObject({ propuestas: expect.any(Number) });
  const rechazados = resultadosNuevos.at(-1)!.dias_rechazados as { fecha: string }[];
  expect(rechazados.map((d) => d.fecha)).toEqual(['2026-12-05', '2026-12-06']);
}, 120_000);

test('paridad · consumo interno sin CMV o sin publicidad y propinas/adelantos inactivos', async () => {
  const sinCmv = {
    viejo: await crearLibroParidad('Café Ejemplo variante sin CMV previa'),
    nuevo: await crearLibroParidad('Café Ejemplo variante sin CMV bloque'),
  };
  for (const libro of [sinCmv.viejo, sinCmv.nuevo]) {
    await ajustarCuentasParidad(libro, { rolesNulos: ['cmv'], inactivas: ['propinas', 'adelantos_personal'] });
  }
  const archivos = archivosVariante();
  const { estadoNuevo: estadoSinCmv } = await compararParidad(sinCmv.viejo, sinCmv.nuevo, archivos);
  const propsSinCmv = estadoSinCmv.propuestas as Record<string, unknown>[];
  const porVentaSinCmv = new Map(propsSinCmv.map((p) => [p.fudo_venta_id, p]));
  expect(porVentaSinCmv.get('V-VAR-CONS-COST')).toMatchObject({
    fudo_tipo: 'consumo_interno', cuenta_origen: '1.1.01.01', contrapartida: '5.3.09', requiere_ia: true,
  });
  expect(porVentaSinCmv.get('M-VAR-PROP-REGLA')).toMatchObject({ regla: 'propina' });
  expect(porVentaSinCmv.get('M-VAR-PROP-REV')).toMatchObject({ requiere_ia: true, contrapartida: null, regla: null });
  expect(porVentaSinCmv.get('M-VAR-ADEL-REGLA')).toMatchObject({ regla: 'especial' });
  expect(porVentaSinCmv.get('M-VAR-ADEL-SIN')).toMatchObject({ contrapartida: null, regla: null, requiere_ia: false });
  expect(porVentaSinCmv.get('M-VAR-ADEL-REV')).toMatchObject({ requiere_ia: true, contrapartida: null, regla: null });

  const sinPublicidad = {
    viejo: await crearLibroParidad('Café Ejemplo variante sin publicidad previa'),
    nuevo: await crearLibroParidad('Café Ejemplo variante sin publicidad bloque'),
  };
  for (const libro of [sinPublicidad.viejo, sinPublicidad.nuevo]) {
    await ajustarCuentasParidad(libro, { rolesNulos: ['publicidad'] });
  }
  const { estadoNuevo: estadoSinPublicidad } = await compararParidad(sinPublicidad.viejo, sinPublicidad.nuevo, archivos);
  const porVentaSinPublicidad = new Map((estadoSinPublicidad.propuestas as Record<string, unknown>[])
    .map((p) => [p.fudo_venta_id, p]));
  expect(porVentaSinPublicidad.get('V-VAR-CONS-COST')).toMatchObject({
    fudo_tipo: 'consumo_interno', cuenta_origen: '5.1.01', contrapartida: null, requiere_ia: true,
  });
}, 180_000);

test('fila con sentido nulo falla con 23502 y no deja nada cargado en la función previa ni en la nueva', async () => {
  const libro = await crearLibroParidad('Café Ejemplo sentido nulo 319');
  const archivo = archivoRaw('fudo_gastos', 'sentido-nulo-319.xlsx', [{
    linea: 2, fecha: '2026-11-21', concepto: 'Gasto sin sentido', sentido: null, importe: '12345',
    medio_pago: 'Medio Sin Sentido', tipo_movimiento: 'consumo_interno', venta_id: 'G-SIN-SENTIDO',
    detalle: { pago_id: 'P-SIN-SENTIDO', hoja: 'Pagos', proveedor: 'Proveedor Ejemplo', comentario: 'Gasto inventado', caja: 'Caja Libre' },
  }]);
  await enTransaccionDePrueba(async (tx) => {
    const [{ def: nuevoDef }] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure) as def`;
    const comprobar = async (version: string) => {
      await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
      const error = await tx.savepoint((sp) => enSql(sp, 'importar_fudo', { ...archivo, libro_id: libro.libroId }))
        .catch((e: unknown) => e);
      await tx`reset role`;
      expect(error, version).toMatchObject({ code: '23502' });
      const [{ propuestas, importaciones, medios }] = await tx<{ propuestas: string; importaciones: string; medios: string }[]>`
        select
          (select count(*) from public.propuestas where libro_id = ${libro.libroId})::text as propuestas,
          (select count(*) from public.importaciones where libro_id = ${libro.libroId})::text as importaciones,
          (select count(*) from public.medios_pago
            where libro_id = ${libro.libroId} and nombre_normalizado = 'medio sin sentido')::text as medios`;
      expect({ propuestas, importaciones, medios }, version).toEqual({ propuestas: '0', importaciones: '0', medios: '0' });
    };
    await tx.unsafe(OLD_SQL);
    await comprobar('función previa');
    await tx.unsafe(nuevoDef);
    await comprobar('función nueva');
  });
});

test('guardas · triggers activos, rechazos y cuentas desactivadas', async () => {
  const libro = await crearLibroParidad('Café Ejemplo guardas 319');
  const triggers = await conPostgres((bd) => bd<{ tgname: string; tgenabled: string }[]>`
    select tgname, tgenabled from pg_trigger
    where tgrelid = 'public.propuestas'::regclass
      and tgname in ('propuestas_dimensiones_validas', 'propuestas_cuenta_resultado_activa', 'propuestas_contrapartida_mp', 'propuestas_confirmadas_inmutables')`);
  expect(Object.fromEntries(triggers.map((t) => [t.tgname, t.tgenabled]))).toEqual({
    propuestas_dimensiones_validas: 'O', propuestas_cuenta_resultado_activa: 'O',
    propuestas_contrapartida_mp: 'O', propuestas_confirmadas_inmutables: 'O',
  });
  const datos = (fila: Record<string, unknown>) => archivoRaw('fudo_ventas', `guarda-${randomUUID()}.xlsx`, [{
    linea: 2, fecha: '2026-11-10', concepto: 'Guardas', sentido: 'entrada', importe: '100000',
    medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: `V-GUARDA-${randomUUID()}`, detalle: { hoja: 'Pagos', caja: 'Caja Libre' }, ...fila,
  }]);
  const rechazo = async (sesion: Sesion, libroId: string, archivo: Archivo) => {
    let error: unknown;
    await enTransaccionDePrueba(async (tx) => {
      await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'api' });
      try { await enSql(tx, 'importar_fudo', { ...archivo, libro_id: libroId }); } catch (e) { error = e; }
    });
    return error;
  };
  const [{ fecha_arranque: arranque }] = await conPostgres((bd) => bd<{ fecha_arranque: string }[]>`
    select to_char(fecha_arranque, 'DD/MM/YYYY') as fecha_arranque from public.libros where id = ${libro.libroId}`);
  // Desde #331 las filas anteriores se saltean antes; el importador en bloque conserva su guarda si una le llegara igual.
  await enTransaccionDePrueba(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api' })}, true)`;
    await expect(tx`select finperz_privado.importar_fudo_en_libro_bloqueado(${libro.libroId}::uuid, ${JSON.stringify(datos({ fecha: '2020-01-01' }))}::text::jsonb)`)
      .rejects.toMatchObject({ code: 'FZ400', message: `Línea 2: la fecha es anterior al inicio del libro (${arranque}).` });
  });
  expect(await rechazo(dueno, libro.libroId, datos({ importe: '0' }))).toMatchObject({
    code: 'FZ400', message: 'Línea 2: el importe no es válido.',
  });
  expect(await rechazo(dueno, libro.libroId, datos({ propina: '-1' }))).toMatchObject({
    code: 'FZ400', message: 'Línea 2: la propina no es válida.',
  });
  const sinPermiso = await rechazo(otro, libro.libroId, datos({}));
  expect(sinPermiso).toMatchObject({ code: 'P0002' });
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${otro.id}) on conflict (id) do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${libro.sujetoId}, ${otro.id}, 'lectura', array['ver'])`;
  });
  expect(await rechazo(otro, libro.libroId, datos({}))).toMatchObject({
    code: '42501', constraint_name: 'propuestas_permiso_confirmar',
  });

  const [{ id: cuentaRegla }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.contrapartida_id as id from public.reglas r where r.libro_id = ${libro.libroId} and r.patron = 'gasto'`);
  let errorRegla: unknown;
  await enTransaccionDePrueba(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api' })}, true)`;
    await tx`alter table public.cuentas disable trigger user`;
    await tx`update public.cuentas set activa = false where id = ${cuentaRegla}`;
    await tx`alter table public.cuentas enable trigger user`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const datosRegla = archivoRaw('fudo_gastos', `guarda-regla-${randomUUID()}.xlsx`, [{
      linea: 2, fecha: '2026-11-10', concepto: 'gasto', sentido: 'salida', importe: '10000',
      medio_pago: 'Efectivo', tipo_movimiento: 'gasto', venta_id: `G-GUARDA-${randomUUID()}`,
      detalle: { pago_id: `P-GUARDA-${randomUUID()}`, hoja: 'Pagos', caja: 'Caja Libre' },
    }]);
    try { await enSql(tx, 'importar_fudo', { ...datosRegla, libro_id: libro.libroId }); } catch (e) { errorRegla = e; }
  });
  expect(errorRegla).toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_inactiva_en_propuesta' });

  const [{ id: cuentaMedio }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select c.id from public.cuentas c
    where c.libro_id = ${libro.libroId} and c.tipo = 'egreso' and c.activa and c.imputable and not c.es_minima
      and c.rol is null
      and not exists (select 1 from public.reglas r where r.libro_id = c.libro_id and r.activa and r.contrapartida_id = c.id)
      and not exists (select 1 from public.cuentas h where h.libro_id = c.libro_id and h.padre_id = c.id)
    order by c.codigo
    limit 1`);
  let errorMedio: unknown;
  await enTransaccionDePrueba(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api' })}, true)`;
    await tx`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal)
      values (${libro.libroId}, 'Medio Cuenta Inactiva', 'cuenta', ${cuentaMedio}, 'salon')`;
    await tx`update public.cuentas set activa = false where id = ${cuentaMedio}`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const datosMedio = archivoRaw('fudo_ventas', `guarda-medio-${randomUUID()}.xlsx`, [{
      linea: 2, fecha: '2026-11-10', concepto: 'Medio inactivo', sentido: 'entrada', importe: '10000',
      medio_pago: 'Medio Cuenta Inactiva', tipo_movimiento: 'venta', venta_id: `V-GUARDA-M-${randomUUID()}`,
      detalle: { hoja: 'Pagos', caja: 'Caja Libre' },
    }]);
    try { await enSql(tx, 'importar_fudo', { ...datosMedio, libro_id: libro.libroId }); } catch (e) { errorMedio = e; }
  });
  expect(errorMedio).toMatchObject({ code: 'FZ409', constraint_name: 'cuenta_inactiva_en_propuesta' });
});

test('colisión de fudo_clave · sigue bloqueada por propuestas_fudo_clave_unica', async () => {
  const libro = await crearLibroParidad('Café Ejemplo colisión 319');
  const base = archivoRaw('fudo_ventas', 'colision-base.xlsx', [{
    linea: 2, fecha: '2026-11-10', concepto: 'Base', sentido: 'entrada', importe: '100000',
    medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-COL-1', detalle: { hoja: 'Pagos', caja: 'Caja Libre' },
  }]);
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api' })}, true)`;
    await tx`select finperz_privado.importar_fudo(${libro.libroId}::uuid, ${JSON.stringify({ ...base, libro_id: libro.libroId })}::text::jsonb)`;
  }));
  const [{ fudo_clave: clave }] = await conPostgres((bd) => bd<{ fudo_clave: string }[]>`
    select fudo_clave from public.propuestas where libro_id = ${libro.libroId} and fudo_venta_id = 'V-COL-1'`);
  const colision = archivoRaw('fudo_ventas', 'colision-nueva.xlsx', [{
    linea: 2, fecha: '2026-11-10', concepto: 'Colisión', sentido: 'entrada', importe: '100000',
    medio_pago: 'Efectivo', tipo_movimiento: 'venta', venta_id: 'V-COL-2', detalle: { hoja: 'Pagos', caja: 'Caja Libre' },
  }]);
  let error: unknown;
  await enTransaccionDePrueba(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api' })}, true)`;
    const filas = [{ ...colision.filas[0], fudo_clave: clave }];
    try {
      await tx`select finperz_privado.importar_fudo_en_libro_bloqueado(${libro.libroId}::uuid,
        ${JSON.stringify({ formato: 'fudo_ventas', nombre_archivo: 'colision.xlsx', huella: colision.huella, filas })}::text::jsonb)`;
    } catch (e) { error = e; }
  });
  expect(error).toMatchObject({ code: '23505', constraint_name: 'propuestas_fudo_clave_unica' });
});

async function prepararBench(tx: TransaccionPrueba, libro: Libro) {
  const cajaId = libro.cuentas.get('1.1.01.01')!;
  const altId = libro.cuentas.get('1.1.01.06.50') ?? libro.cuentas.get('1.1.01.06') ?? cajaId;
  const egresos = libro.cuentasDb.filter((c) => c.tipo === 'egreso' && c.activa && c.imputable);
  const egresoId = egresos[0]!.id;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'api' })}, true)`;
  const [{ id: sucursalId }] = await tx<{ id: string }[]>`
    insert into public.sucursales (libro_id, nombre, orden) values (${libro.libroId}, 'Sucursal Bench', 1) returning id`;
  const [{ id: turnoDia }] = await tx<{ id: string }[]>`
    insert into public.turnos (libro_id, nombre, orden, hora_desde, hora_hasta) values (${libro.libroId}, 'Turno Bench', 1, 8, 16) returning id`;
  await tx`insert into public.mapeo_cajas_fudo (libro_id, caja_fudo, sucursal_id, turno_id) values
    (${libro.libroId}, 'Caja Principal', ${sucursalId}, ${turnoDia}), (${libro.libroId}, 'Caja Noche', ${sucursalId}, null)`;
  await tx`insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal) values
    (${libro.libroId}, 'Efectivo', 'cuenta', ${cajaId}, 'salon'),
    (${libro.libroId}, 'Mercado Pago QR', 'cuenta', ${altId}, 'salon'),
    (${libro.libroId}, 'PedidosYa', 'cuenta', ${altId}, 'delivery'),
    (${libro.libroId}, 'Cuenta Corriente Cliente', 'cuenta_corriente_clientes', null, 'salon'),
    (${libro.libroId}, 'Consumo Interno', 'consumo_interno', null, 'salon')`;
  await tx`insert into public.medios_pago (libro_id, nombre) values (${libro.libroId}, 'Medio Pendiente')`;
  for (let i = 1; i <= 20; i += 1) {
    await tx`insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por, aprobada_en, activa)
      values (${libro.libroId}, 'concepto', ${`r${String(i).padStart(2, '0')}`}, ${egresoId}, ${dueno.id},
        now() - (${21 - i} * interval '1 minute'), true)`;
  }
  const [{ id: importacionId }] = await tx<{ id: string }[]>`
    insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal, fudo_resumen)
    values (${libro.libroId}, 'fudo_ventas', ${hash(`prev|${libro.libroId}`)}, 'prev.xlsx', ${cajaId}, 5000,
      ${dueno.id}, 'persona', 'api', '{}'::jsonb) returning id`;
  await tx`
    insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
      cuenta_origen_id, fudo_tipo, fudo_venta_id, fudo_detalle, fudo_clave, requiere_ia)
    select ${libro.libroId}, ${importacionId}, n + 1, '2026-01-15'::date, 'Previa ' || n, 'entrada', 100000, ${cajaId},
      'venta', 'PREV-' || n, '{}'::jsonb, encode(sha256(convert_to('prev|' || ${libro.libroId} || '|' || n, 'UTF8')), 'hex'), false
    from generate_series(1, 5000) n`;
  await tx`analyze public.propuestas, public.importaciones, public.medios_pago`;
}

test('tiempo · preparar_importacion_fudo <= 2,5 s e importar_fudo <= 8 s (anti-regresión) con 5000 filas nuevas sobre 5000 previas', async () => {
  const libro = await crearLibroBase('Café Ejemplo tiempo 319');
  libro.cuentasDb = await conPostgres((bd) => bd<CuentaDb[]>`
    select id, codigo, rol, tipo, tipo_cuenta, activa, imputable, es_minima, padre_id
    from public.cuentas where libro_id = ${libro.libroId} order by codigo`);
  const patrones = Array.from({ length: 20 }, (_, i) => `r${String(i + 1).padStart(2, '0')}`).join(' ');
  const medios = ['Efectivo', 'Mercado Pago QR', 'PedidosYa', 'Cuenta Corriente Cliente', 'Consumo Interno', 'Medio Pendiente', 'Medio Nuevo A'];
  const filas = Array.from({ length: 5000 }, (_, i) => ({
    linea: i + 2, fecha: '2026-11-15', concepto: `Gasto bench ${i} ${patrones}`, sentido: 'salida',
    importe: String(100000 + i), propina: '0', medio_pago: medios[i % medios.length], tipo_movimiento: 'gasto',
    venta_id: `G-TIEMPO-${i}`, canal_origen: null,
    detalle: { pago_id: `P-TIEMPO-${i}`, hoja: 'Pagos', proveedor: 'Proveedor Bench', comentario: 'Compra inventada',
      caja: i % 2 === 0 ? 'Caja Principal' : 'Caja Noche' },
    requiere_ia: false,
  }));
  const datos = { libro_id: libro.libroId, formato: 'fudo_gastos', nombre_archivo: 'tiempo-319.xlsx',
    huella: hash(`bench|${randomUUID()}`), filas };
  let msPrep = 0;
  let msFull = 0;
  let filasNuevas = 0;
  let resultado: { propuestas: number } | undefined;
  // Todo el benchmark corre dentro de una transacción que se revierte: no deja propuestas ni importaciones.
  await enTransaccionDePrueba(async (tx) => {
    await prepararBench(tx, libro);
    await tx`select 1`;
    const t0 = performance.now();
    const [prep] = await tx<{ r: { filas_nuevas: unknown[] } }[]>`
      select finperz_privado.preparar_importacion_fudo(${libro.libroId}::uuid, ${JSON.stringify(datos)}::text::jsonb) as r`;
    msPrep = performance.now() - t0;
    filasNuevas = prep!.r.filas_nuevas.length;
    const t1 = performance.now();
    const [fila] = await tx<{ r: { propuestas: number } }[]>`
      select finperz_privado.importar_fudo(${libro.libroId}::uuid, ${JSON.stringify(datos)}::text::jsonb) as r`;
    msFull = performance.now() - t1;
    resultado = fila!.r;
  });
  expect(filasNuevas).toBe(5000);
  expect(resultado?.propuestas).toBe(5000);
  expect(msPrep).toBeLessThanOrEqual(2500);
  expect(msFull).toBeLessThanOrEqual(8000);
  console.info(`#319 · preparar=${Math.round(msPrep)} ms · importar=${Math.round(msFull)} ms`);
}, 120_000);

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-319-${randomUUID()}@example.com`, true);
  otro = await entrar(`otro-319-${randomUUID()}@example.com`, true);
}, 90_000);

afterAll(liberarMotor);

// Generador determinista de archivos Excel (.xlsx) inventados con la estructura EXACTA de Fudo
// (3 filas de título en Ventas, Gastos y Movimientos de caja; fila 1 en Pagos/Propinas de Ventas;
// fila 2 en Pagos de Gastos). Todos los nombres, montos y fechas son inventados ("Café Ejemplo").
import ExcelJS from 'exceljs';
import { ENCABEZADOS_FUDO } from '../packages/importadores/src/fudo/encabezados';

const TITULO_VENTAS: (string | number)[][] = [
  ['Café Ejemplo · Exportación de Ventas'],
  ['Período: 01/11/2026 al 30/11/2026'],
  ['Generado: 01/12/2026 09:00'],
];

const TITULO_GASTOS: (string | number)[][] = [
  ['Café Ejemplo · Exportación de Gastos'],
  ['Período: 01/10/2026 al 30/11/2026'],
  ['Generado: 01/12/2026 09:00'],
];

const TITULO_MOVIMIENTOS: (string | number)[][] = [
  ['Café Ejemplo · Movimientos de caja'],
  ['Período: 01/11/2026 al 30/11/2026'],
  ['Generado: 01/12/2026 09:00'],
];

async function armarXlsx(hojas: Record<string, (string | number)[][]>): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const fechaFija = new Date('2026-11-01T00:00:00.000Z');
  wb.created = fechaFija;
  wb.modified = fechaFija;
  for (const [nombre, filas] of Object.entries(hojas)) {
    const ws = wb.addWorksheet(nombre);
    for (const fila of filas) {
      ws.addRow(fila);
    }
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

export function fudoVentasInicial(): Promise<Uint8Array> {
  const { hojaVentas, hojaPagos, hojaPropinas, ventas, pagos, propinas } = ENCABEZADOS_FUDO.ventas;
  return armarXlsx({
    [hojaVentas]: [
      ...TITULO_VENTAS,
      [ventas.id, ventas.fecha, ventas.estado, ventas.cliente, ventas.medioPago, ventas.total, ventas.tipoVenta, ventas.origen, ventas.comentario],
      // En Ventas el pago dividido viene unido con guiones; los cobros reales salen de la hoja Pagos.
      ['V-2001', '02/11/2026', 'Cerrada', '', 'Efectivo - Mercado Pago QR', '18.000,00', 'Local', '', ''],
      ['V-2002', '02/11/2026', 'Cerrada', '', 'MP Delivery', '12.400,00', 'Mostrador', '', ''],
      ['V-2003', '02/11/2026', 'Eliminada', '', 'PedidosYa', '9.500,00', 'Mostrador', '', ''],
      ['V-2004', '03/11/2026', 'Cerrada', '', 'PedidosYa', '14.200,00', 'Mostrador', '', ''],
      ['V-2005', '03/11/2026', 'Cerrada', '', 'Rappi', '7.800,00', 'Mostrador', '', ''],
      ['V-2006', '03/11/2026', 'Cerrada', '', 'Uber Eats', '11.300,00', 'Mostrador', '', ''],
      ['V-2007', '04/11/2026', 'Cerrada', 'Coworking Ejemplo', 'Cuenta corriente', '6.500,00', 'Local', '', ''],
    ],
    [hojaPagos]: [
      [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.caja, pagos.cliente, pagos.tipoVenta, pagos.cancelado],
      // Pago dividido de V-2001: Efectivo + Mercado Pago QR
      ['V-2001', '02/11/2026 10:15', 'Efectivo', '10.000,00', 'Caja Principal', '', 'Local', 'No'],
      ['V-2001', '02/11/2026 10:15', 'Mercado Pago QR', '8.000,00', 'Caja Principal', '', 'Local', 'No'],
      ['V-2002', '02/11/2026 13:05', 'MP Delivery', '12.400,00', 'Caja Principal', '', 'Mostrador', 'No'],
      // Pago cancelado (columna Cancelado = Si): se omite
      ['V-2003', '02/11/2026 14:10', 'PedidosYa', '9.500,00', 'Caja Principal', '', 'Mostrador', 'Si'],
      ['V-2004', '03/11/2026 12:30', 'PedidosYa', '14.200,00', 'Caja Principal', '', 'Mostrador', 'No'],
      ['V-2005', '03/11/2026 15:00', 'Rappi', '7.800,00', 'Caja Principal', '', 'Mostrador', 'No'],
      ['V-2006', '03/11/2026 20:15', 'Uber Eats', '11.300,00', 'Caja Principal', '', 'Mostrador', 'No'],
      ['V-2007', '04/11/2026 09:40', 'Cuenta corriente', '6.500,00', 'Caja Principal', 'Coworking Ejemplo', 'Local', 'No'],
    ],
    [hojaPropinas]: [
      [propinas.ventaId, propinas.valor, propinas.cancelada, propinas.creadoPor],
      // Propina de V-2001 (pago dividido): se cuenta una sola vez ($1.000)
      ['V-2001', '1.000,00', 'No', 'Camarero Ejemplo'],
      // Propina cancelada: no suma
      ['V-2003', '500,00', 'Sí', 'Camarero Ejemplo'],
    ],
  });
}

export function fudoVentasConMedioNuevo(): Promise<Uint8Array> {
  const { hojaVentas, hojaPagos, ventas, pagos } = ENCABEZADOS_FUDO.ventas;
  return armarXlsx({
    [hojaVentas]: [
      ...TITULO_VENTAS,
      [ventas.id, ventas.fecha, ventas.estado, ventas.medioPago, ventas.total, ventas.tipoVenta],
      ['V-2020', '05/11/2026', 'Cerrada', 'Efectivo', '9.100,00', 'Local'],
      ['V-2021', '05/11/2026', 'Cerrada', 'Billetera Nueva Ejemplo', '4.300,00', 'Local'],
    ],
    [hojaPagos]: [
      [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.cancelado],
      ['V-2020', '05/11/2026 11:00', 'Efectivo', '9.100,00', 'No'],
      ['V-2021', '05/11/2026 11:30', 'Billetera Nueva Ejemplo', '4.300,00', 'No'],
    ],
  });
}

export function fudoVentasConMesCerrado(): Promise<Uint8Array> {
  const { hojaVentas, hojaPagos, ventas, pagos } = ENCABEZADOS_FUDO.ventas;
  return armarXlsx({
    [hojaVentas]: [
      ...TITULO_VENTAS,
      [ventas.id, ventas.fecha, ventas.estado, ventas.medioPago, ventas.total],
      ['V-1998', '30/10/2026', 'Cerrada', 'Billetera Octubre Cerrado', '5.000,00'],
      ['V-1999', '31/10/2026', 'Cerrada', 'Efectivo', '6.000,00'],
      ['V-2030', '06/11/2026', 'Cerrada', 'Efectivo', '7.200,00'],
    ],
    [hojaPagos]: [
      [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.cancelado],
      ['V-1998', '30/10/2026 18:00', 'Billetera Octubre Cerrado', '5.000,00', 'No'],
      ['V-1999', '31/10/2026 19:00', 'Efectivo', '6.000,00', 'No'],
      ['V-2030', '06/11/2026 10:00', 'Efectivo', '7.200,00', 'No'],
    ],
  });
}

export function fudoVentasSoloMesCerrado(): Promise<Uint8Array> {
  const { hojaVentas, hojaPagos, ventas, pagos } = ENCABEZADOS_FUDO.ventas;
  return armarXlsx({
    [hojaVentas]: [
      ...TITULO_VENTAS,
      [ventas.id, ventas.fecha, ventas.estado, ventas.medioPago, ventas.total],
      ['V-1990', '28/10/2026', 'Cerrada', 'Efectivo', '3.100,00'],
    ],
    [hojaPagos]: [
      [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.cancelado],
      ['V-1990', '28/10/2026 15:00', 'Efectivo', '3.100,00', 'No'],
    ],
  });
}

export function fudoGastosEjemplo(): Promise<Uint8Array> {
  const { hojaGastos, hojaPagos, gastos, pagos } = ENCABEZADOS_FUDO.gastos;
  return armarXlsx({
    [hojaGastos]: [
      ...TITULO_GASTOS,
      [gastos.id, gastos.fecha, gastos.proveedor, gastos.categoria, gastos.subcategoria, gastos.comentario, gastos.estadoPago, gastos.importe, gastos.cancelado],
      // Gasto de octubre pagado en noviembre: la fecha efectiva sale de la hoja Pagos (04/11/2026)
      ['G-101', '29/10/2026', 'Verdulería Ejemplo', 'Insumos', 'Frutas', 'Frutas y verduras del día', 'Pagado', '15.200,00', 'No'],
      ['G-102', '04/11/2026', 'Limpieza Ejemplo', 'Limpieza', '', 'Detergente y papel', 'Pagado', '8.400,00', 'No'],
      // Gasto "A pagar" sin pago en Pagos: es deuda, NO salida de caja
      ['G-103', '04/11/2026', 'Distribuidora Ejemplo', 'Bebidas', '', 'Factura cuenta corriente', 'A pagar', '50.000,00', 'No'],
      // Gasto cancelado: omitido
      ['G-104', '04/11/2026', 'Proveedor Cancelado', 'Varios', '', '', 'Pagado', '9.000,00', 'Si'],
    ],
    [hojaPagos]: [
      ['Café Ejemplo · Pagos de Gastos'],
      [pagos.gastoId, pagos.pagoId, pagos.fecha, pagos.importe, pagos.medioPago, pagos.deCaja, pagos.caja, pagos.cancelado],
      ['G-101', 'P-501', '04/11/2026', '15.200,00', 'Efectivo', 'Si', 'Caja Principal', 'No'],
      ['G-102', 'P-502', '04/11/2026', '8.400,00', 'Efectivo', 'No', '', 'No'],
      ['G-104', 'P-503', '04/11/2026', '9.000,00', 'Efectivo', 'Si', 'Caja Principal', 'No'],
    ],
  });
}

export function fudoGastoNegativoEjemplo(): Promise<Uint8Array> {
  const { hojaGastos, hojaPagos, gastos, pagos } = ENCABEZADOS_FUDO.gastos;
  return armarXlsx({
    [hojaGastos]: [
      ...TITULO_GASTOS,
      [gastos.id, gastos.fecha, gastos.proveedor, gastos.categoria, gastos.estadoPago, gastos.importe, gastos.cancelado],
      ['G-901', '05/11/2026', 'Proveedor Nota Crédito', 'Insumos', 'Pagado', '-4.500,00', 'No'],
    ],
    [hojaPagos]: [
      ['Café Ejemplo · Pagos de Gastos'],
      [pagos.gastoId, pagos.pagoId, pagos.fecha, pagos.importe, pagos.medioPago, pagos.deCaja, pagos.cancelado],
      ['G-901', 'P-901', '05/11/2026', '-4.500,00', 'Efectivo', 'Si', 'No'],
    ],
  });
}

export function fudoVentaEliminadaConPagoVigente(): Promise<Uint8Array> {
  const { hojaVentas, hojaPagos, ventas, pagos } = ENCABEZADOS_FUDO.ventas;
  return armarXlsx({
    [hojaVentas]: [
      ...TITULO_VENTAS,
      [ventas.id, ventas.fecha, ventas.estado, ventas.medioPago, ventas.total, ventas.tipoVenta],
      ['V-2099', '07/11/2026', 'Eliminada', 'Efectivo', '12.500', 'Local'],
    ],
    [hojaPagos]: [
      [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.cancelado],
      ['V-2099', '07/11/2026 17:00', 'Efectivo', '12.500', 'No'],
    ],
  });
}

type MovimientoCaja = [id: string, fecha: string, tipo: 'Ingreso' | 'Egreso', importe: string, comentario: string, cancelado: 'Sí' | 'No'];

export function fudoMovimientosCajaEjemplo(filas: MovimientoCaja[] = [
  ['M-301', '04/11/2026', 'Egreso', '40.000,00', 'Retiro del titular', 'No'],
  ['M-302', '05/11/2026', 'Ingreso', '15.000,00', 'Aporte cambio para caja', 'No'],
  ['M-303', '05/11/2026', 'Egreso', '5.000,00', 'Movimiento anulado', 'Sí'],
]): Promise<Uint8Array> {
  const { hoja, columnas } = ENCABEZADOS_FUDO.movimientosCaja;
  return armarXlsx({
    [hoja]: [
      ...TITULO_MOVIMIENTOS,
      [columnas.id, columnas.fecha, columnas.caja, columnas.tipo, columnas.importe, columnas.creadoPor, columnas.comentario, columnas.cancelado],
      ...filas.map(([id, fecha, tipo, importe, comentario, cancelado]) => [id, fecha, 'Caja Principal', tipo, importe, 'Titular Ejemplo', comentario, cancelado]),
    ],
  });
}

// Gastos pequeños para comparar proveedor, comentario y categoría por separado.
export function fudoGastosBandeja(filas: { id: string; proveedor: string; comentario: string; categoria?: string; fecha?: string; importe?: string; deCaja?: 'Si' | 'No' }[]) {
  const { hojaGastos, hojaPagos, gastos, pagos } = ENCABEZADOS_FUDO.gastos;
  return armarXlsx({
    [hojaGastos]: [
      ...TITULO_GASTOS,
      [gastos.id, gastos.fecha, gastos.proveedor, gastos.categoria, gastos.comentario, gastos.estadoPago, gastos.importe, gastos.cancelado],
      ...filas.map((f) => [f.id, f.fecha ?? '10/11/2026', f.proveedor, f.categoria ?? 'Varios', f.comentario, 'Pagado', f.importe ?? '320,50', 'No']),
    ],
    [hojaPagos]: [
      ['Café Ejemplo · Pagos de gastos'],
      [pagos.gastoId, pagos.pagoId, pagos.fecha, pagos.importe, pagos.medioPago, pagos.deCaja, pagos.caja, pagos.cancelado],
      ...filas.map((f) => [f.id, `pago-${f.id}`, f.fecha ?? '10/11/2026', f.importe ?? '320,50', 'Efectivo', f.deCaja ?? 'Si', 'Caja Principal', 'No']),
    ],
  });
}

export function fudoVentasBandeja(filas: { id: string; medio: string; estado: string; importe: string; dia: string; propina?: string }[]) {
  const { hojaVentas, hojaPagos, hojaPropinas, ventas, pagos, propinas } = ENCABEZADOS_FUDO.ventas;
  return armarXlsx({
    [hojaVentas]: [
      ...TITULO_VENTAS,
      [ventas.id, ventas.fecha, ventas.estado, ventas.medioPago, ventas.total, ventas.tipoVenta],
      ...filas.filter((f) => !f.importe.startsWith('-')).map((f) => [f.id, f.dia, f.estado, f.medio, f.importe, 'Local']),
    ],
    [hojaPagos]: [
      [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.cancelado],
      ...filas.map((f) => [f.id, `${f.dia} 14:00`, f.medio, f.importe, 'No']),
    ],
    [hojaPropinas]: [
      [propinas.ventaId, propinas.valor, propinas.cancelada],
      ...filas.filter((f) => f.propina).map((f) => [f.id, f.propina ?? '', 'No']),
    ],
  });
}

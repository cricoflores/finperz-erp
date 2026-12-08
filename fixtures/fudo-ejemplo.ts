// Generador determinista de archivos Excel (.xlsx) inventados con el formato de Fudo
// para pruebas de R1-A. Todos los nombres, montos y fechas son inventados ("Café Ejemplo").
import ExcelJS from 'exceljs';
import { ENCABEZADOS_FUDO } from '../packages/importadores/src/fudo/encabezados';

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
  const { hojaPagos, hojaAdiciones, pagos, adiciones } = ENCABEZADOS_FUDO.ventas;
  return armarXlsx({
    [hojaAdiciones]: [
      [adiciones.ventaId, adiciones.fecha, adiciones.canal, adiciones.total, adiciones.descuento, adiciones.propina, adiciones.estado, adiciones.cliente],
      ['V-2001', '02/11/2026', 'Salón', '18.000,00', '0', '1.000,00', 'Cerrada', ''],
      ['V-2002', '02/11/2026', 'Delivery', '12.400,00', '0', '0', 'Cerrada', ''],
      ['V-2003', '02/11/2026', 'Delivery', '9.500,00', '0', '0', 'Cancelada', ''],
      ['V-2004', '03/11/2026', 'Delivery', '14.200,00', '0', '0', 'Cerrada', ''],
      ['V-2005', '03/11/2026', 'Delivery', '7.800,00', '0', '0', 'Cerrada', ''],
      ['V-2006', '03/11/2026', 'Delivery', '11.300,00', '0', '0', 'Cerrada', ''],
      ['V-2007', '04/11/2026', 'Salón', '6.500,00', '0', '0', 'Cerrada', 'Coworking Ejemplo'],
    ],
    [hojaPagos]: [
      [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.propina, pagos.estado, pagos.cliente],
      // Pago dividido: Efectivo + Mercado Pago QR
      ['V-2001', '02/11/2026 10:15', 'Efectivo', '10.000,00', '500,00', 'Confirmado', ''],
      ['V-2001', '02/11/2026 10:15', 'Mercado Pago QR', '8.000,00', '500,00', 'Confirmado', ''],
      ['V-2002', '02/11/2026 13:05', 'MP Delivery', '12.400,00', '0', 'Confirmado', ''],
      // Venta cancelada en Adiciones: no cuenta
      ['V-2003', '02/11/2026 14:10', 'PedidosYa', '9.500,00', '0', 'Confirmado', ''],
      ['V-2004', '03/11/2026 12:30', 'PedidosYa', '14.200,00', '0', 'Confirmado', ''],
      ['V-2005', '03/11/2026 15:00', 'Rappi', '7.800,00', '0', 'Confirmado', ''],
      ['V-2006', '03/11/2026 20:15', 'Uber Eats', '11.300,00', '0', 'Confirmado', ''],
      ['V-2007', '04/11/2026 09:40', 'Cuenta corriente', '6.500,00', '0', 'Confirmado', 'Coworking Ejemplo'],
    ],
  });
}

export function fudoVentasConMedioNuevo(): Promise<Uint8Array> {
  const { hojaPagos, hojaAdiciones, pagos, adiciones } = ENCABEZADOS_FUDO.ventas;
  return armarXlsx({
    [hojaAdiciones]: [
      [adiciones.ventaId, adiciones.fecha, adiciones.canal, adiciones.total, adiciones.estado],
      ['V-2020', '05/11/2026', 'Salón', '9.100,00', 'Cerrada'],
      ['V-2021', '05/11/2026', 'Salón', '4.300,00', 'Cerrada'],
    ],
    [hojaPagos]: [
      [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.propina, pagos.estado],
      ['V-2020', '05/11/2026 11:00', 'Efectivo', '9.100,00', '0', 'Confirmado'],
      ['V-2021', '05/11/2026 11:30', 'Billetera Nueva Ejemplo', '4.300,00', '0', 'Confirmado'],
    ],
  });
}

export function fudoVentasConMesCerrado(): Promise<Uint8Array> {
  const { hojaPagos, hojaAdiciones, pagos, adiciones } = ENCABEZADOS_FUDO.ventas;
  return armarXlsx({
    [hojaAdiciones]: [
      [adiciones.ventaId, adiciones.fecha, adiciones.canal, adiciones.total, adiciones.estado],
      ['V-1998', '30/10/2026', 'Salón', '5.000,00', 'Cerrada'],
      ['V-1999', '31/10/2026', 'Salón', '6.000,00', 'Cerrada'],
      ['V-2030', '06/11/2026', 'Salón', '7.200,00', 'Cerrada'],
    ],
    [hojaPagos]: [
      [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.propina, pagos.estado],
      ['V-1998', '30/10/2026 18:00', 'Efectivo', '5.000,00', '0', 'Confirmado'],
      ['V-1999', '31/10/2026 19:00', 'Efectivo', '6.000,00', '0', 'Confirmado'],
      ['V-2030', '06/11/2026 10:00', 'Efectivo', '7.200,00', '0', 'Confirmado'],
    ],
  });
}

export function fudoVentasSoloMesCerrado(): Promise<Uint8Array> {
  const { hojaPagos, hojaAdiciones, pagos, adiciones } = ENCABEZADOS_FUDO.ventas;
  return armarXlsx({
    [hojaAdiciones]: [
      [adiciones.ventaId, adiciones.fecha, adiciones.canal, adiciones.total, adiciones.estado],
      ['V-1990', '28/10/2026', 'Salón', '3.100,00', 'Cerrada'],
    ],
    [hojaPagos]: [
      [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.propina, pagos.estado],
      ['V-1990', '28/10/2026 15:00', 'Efectivo', '3.100,00', '0', 'Confirmado'],
    ],
  });
}

export function fudoGastosEjemplo(): Promise<Uint8Array> {
  const { hoja, columnas } = ENCABEZADOS_FUDO.gastos;
  return armarXlsx({
    [hoja]: [
      [columnas.fecha, columnas.importe, columnas.proveedor, columnas.categoria, columnas.comentario, columnas.medioPago, columnas.estado],
      ['04/11/2026', '15.200,00', 'Verdulería Ejemplo', 'Insumos', 'Frutas y verduras del día', 'Efectivo', 'Activo'],
      ['04/11/2026', '8.400,00', 'Limpieza Ejemplo', 'Limpieza', 'Detergente y papel', 'Efectivo', 'Activo'],
    ],
  });
}

export function fudoMovimientosCajaEjemplo(): Promise<Uint8Array> {
  const { hoja, columnas } = ENCABEZADOS_FUDO.movimientosCaja;
  return armarXlsx({
    [hoja]: [
      [columnas.fecha, columnas.tipo, columnas.importe, columnas.comentario, columnas.medioPago],
      ['04/11/2026', 'Retiro', '40.000,00', 'Retiro del titular', 'Efectivo'],
      ['05/11/2026', 'Aporte', '15.000,00', 'Cambio para caja', 'Efectivo'],
    ],
  });
}

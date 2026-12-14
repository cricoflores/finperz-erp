import ExcelJS from 'exceljs';

// Noviembre de Café Ejemplo. Caja abre con $1.000; entran $100 en efectivo y $50 por QR.
// El 14/11 salen $10, el 17/11 se anulan $25 y el 22/11 salen $5.
export async function fudoCierreEjemplo() {
  const archivos = [
    ['fudo_ventas', 'ventas-noviembre.xlsx', {
      Ventas: [
        ['Id', 'Fecha', 'Estado', 'Total'],
        ['N-1', '02/11/2026', 'Cerrada', '100'],
        ['N-2', '02/11/2026', 'Cerrada', '50'],
        ['N-3', '17/11/2026', 'Cerrada', '25'],
      ],
      Pagos: [
        ['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto', 'Cancelado'],
        ['N-1', '02/11/2026', 'Efectivo', '100', 'No'],
        ['N-2', '02/11/2026', 'QR de prueba', '50', 'No'],
        ['N-3', '17/11/2026', 'Efectivo', '-25', 'No'],
      ],
      Propinas: [['Id. Venta', 'Valor', 'Cancelada'], ['N-2', '4', 'No']],
    }],
    ['fudo_gastos', 'gastos-noviembre.xlsx', {
      Gastos: [
        ['Id', 'Fecha', 'Estado del pago', 'Importe', 'Comentario'],
        ['G-1', '14/11/2026', 'Pagado', '10', 'Insumos de prueba'],
      ],
      Pagos: [
        ['Id. Gasto', 'Fecha de pago', 'Importe', 'Medio de pago', 'De Caja'],
        ['G-1', '14/11/2026', '10', 'Efectivo', 'Sí'],
      ],
    }],
    ['fudo_movimientos_caja', 'movimientos-noviembre.xlsx', {
      'Movimientos de caja': [
        ['Id', 'Fecha', 'Tipo', 'Monto', 'Comentario'],
        ['M-1', '22/11/2026', 'Egreso', '5', 'Retiro de prueba'],
      ],
    }],
  ] as const;
  return Promise.all(archivos.map(async ([formato, nombre_archivo, hojas]) => {
    const wb = new ExcelJS.Workbook();
    for (const [nombre, filas] of Object.entries(hojas)) {
      const hoja = wb.addWorksheet(nombre);
      for (const fila of filas) hoja.addRow([...fila]);
    }
    return { formato, nombre_archivo, contenido_base64: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64') };
  }));
}

export const estructuraCierreEjemplo = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [], billeteras: ['Mercado Pago'], tarjetas: [], cobros: ['efectivo', 'mercado_pago_qr'],
  ecommerce: [], delivery: [],
};

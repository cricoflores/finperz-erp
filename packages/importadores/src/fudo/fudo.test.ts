import ExcelJS from 'exceljs';
import { describe, expect, test } from 'vitest';

import { ErrorDeFormato } from '../csv-generico';
import { ENCABEZADOS_FUDO } from './encabezados';
import { centavosDesdeCelda, leerArchivoFudo, leerFudoGastos, leerFudoMovimientosCaja, leerFudoVentas } from './leer-fudo';

const TITULO_3_FILAS: (string | number | null)[][] = [
  ['Café Ejemplo · Exportación'],
  ['Período de ejemplo'],
  ['Generado automáticamente'],
];

async function crearXlsx(hojas: Record<string, (string | number | Date | null)[][]>): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  for (const [nombre, filas] of Object.entries(hojas)) {
    const ws = wb.addWorksheet(nombre);
    for (const fila of filas) {
      ws.addRow(fila);
    }
  }
  const buffer = await wb.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}

describe('importador puro de Fudo (G6 y G8 · encabezados reales confirmados)', () => {
  test('G6: convierte números y textos en formato argentino (punto miles, coma decimales) y rechaza ambiguos o >2 decimales', () => {
    // Misma cifra como número y como texto en formato argentino
    expect(centavosDesdeCelda(12500, 2, 'Pagos', 'Monto')).toBe(1250000n);
    expect(centavosDesdeCelda('12.500', 2, 'Pagos', 'Monto')).toBe(1250000n);
    expect(centavosDesdeCelda('12.500,00', 2, 'Pagos', 'Monto')).toBe(1250000n);

    expect(centavosDesdeCelda(1000, 2, 'Pagos', 'Monto')).toBe(100000n);
    expect(centavosDesdeCelda('1.000', 2, 'Pagos', 'Monto')).toBe(100000n);
    expect(centavosDesdeCelda('1.000,00', 2, 'Pagos', 'Monto')).toBe(100000n);

    expect(centavosDesdeCelda(15000, 2, 'Pagos', 'Monto')).toBe(1500000n);
    expect(centavosDesdeCelda('$ 15.000', 2, 'Pagos', 'Monto')).toBe(1500000n);

    expect(centavosDesdeCelda(1500, 2, 'Pagos', 'Monto')).toBe(150000n);
    expect(centavosDesdeCelda('1.500', 2, 'Pagos', 'Monto')).toBe(150000n);

    expect(centavosDesdeCelda(1005, 2, 'Pagos', 'Monto')).toBe(100500n);
    expect(centavosDesdeCelda('1.005', 2, 'Pagos', 'Monto')).toBe(100500n);

    expect(centavosDesdeCelda(1284350.5, 2, 'Pagos', 'Monto')).toBe(128435050n);
    expect(centavosDesdeCelda('$ 1.284.350,50', 2, 'Pagos', 'Monto')).toBe(128435050n);
    expect(centavosDesdeCelda(-12500.05, 2, 'Pagos', 'Monto')).toBe(-1250005n);
    expect(centavosDesdeCelda('-12.500,05', 2, 'Pagos', 'Monto')).toBe(-1250005n);
    expect(centavosDesdeCelda(1840.5, 2, 'Pagos', 'Monto')).toBe(184050n);
    expect(centavosDesdeCelda('1840,5000', 2, 'Pagos', 'Monto')).toBe(184050n);
    expect(centavosDesdeCelda(0, 2, 'Pagos', 'Monto')).toBe(0n);
    expect(centavosDesdeCelda('0', 2, 'Pagos', 'Monto')).toBe(0n);

    // Textos ambiguos o con punto decimal (no argentino): se rechazan sin adivinar.
    expect(() => centavosDesdeCelda('1500.25', 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);
    expect(() => centavosDesdeCelda('1840.500', 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);
    expect(() => centavosDesdeCelda('12.50', 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);
    expect(() => centavosDesdeCelda('12.5', 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);
    expect(() => centavosDesdeCelda('1,284.50', 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);
    expect(() => centavosDesdeCelda('no-es-monto', 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);

    // Precisión extra (>2 decimales distintos de cero): se rechaza tanto como número como como texto.
    expect(() => centavosDesdeCelda(1.005, 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);
    expect(() => centavosDesdeCelda('1,0050', 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);
    expect(() => centavosDesdeCelda(2.015, 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);
    expect(() => centavosDesdeCelda('2,015', 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);
  });

  test('lee Ventas (fila 4), Pagos (fila 1) y Propinas (fila 1): pagos divididos, cancelados por columna y propina sin duplicar', async () => {
    const { hojaVentas, hojaPagos, hojaPropinas, ventas, pagos, propinas } = ENCABEZADOS_FUDO.ventas;
    const archivo = await crearXlsx({
      [hojaVentas]: [
        ...TITULO_3_FILAS,
        [ventas.id, ventas.fecha, ventas.estado, ventas.cliente, ventas.medioPago, ventas.total, ventas.tipoVenta, ventas.origen],
        ['V-100', '02/11/2026', 'Cerrada', '', 'Efectivo - Mercado Pago QR', '15.000,00', 'Local', ''],
        ['V-101', '02/11/2026', 'Eliminada', '', 'PedidosYa', '12.500,00', 'Mostrador', ''],
        ['V-102', '03/11/2026', 'Cerrada', '', 'Efectivo', '0,00', 'Local', ''],
        ['V-103', '03/11/2026', 'Cerrada', 'Coworking Ejemplo', 'Cuenta corriente', '8.200,00', 'Local', ''],
        ['V-104', '04/11/2026', 'Anulada', '', 'Efectivo', '2.500,00', 'Local', ''],
      ],
      [hojaPagos]: [
        [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.cliente, pagos.cancelado],
        // Pago dividido de V-100: Efectivo + Mercado Pago QR
        ['V-100', '02/11/2026 10:15', 'Efectivo', '10.000,00', '', 'No'],
        ['V-100', '02/11/2026 10:15', 'Mercado Pago QR', '5.000,00', '', 'No'],
        // Pago con Cancelado = Si: se omite
        ['V-101', '02/11/2026 12:00', 'PedidosYa', '12.500,00', '', 'Si'],
        // Cortesía ($0): se omite
        ['V-102', '03/11/2026 13:00', 'Efectivo', '0,00', '', 'No'],
        // Cuenta corriente de cliente
        ['V-103', '03/11/2026 14:20', 'Cuenta corriente', '8.200,00', 'Coworking Ejemplo', 'No'],
        // Venta marcada "Anulada" en Ventas pero con pago NO cancelado: no se omite en silencio, queda con requiereIa = true
        ['V-104', '04/11/2026 16:00', 'Efectivo', '2.500,00', '', 'No'],
      ],
      [hojaPropinas]: [
        [propinas.ventaId, propinas.valor, propinas.cancelada, propinas.creadoPor],
        ['V-100', '1.000,00', 'No', 'Camarero Ejemplo'],
        ['V-101', '500,00', 'Sí', 'Camarero Ejemplo'],
      ],
    });

    const primera = await leerFudoVentas(archivo);
    const segunda = await leerArchivoFudo('fudo_ventas', archivo);

    expect(primera).toEqual(segunda);
    expect(primera.ventasCanceladasOmitidas).toBe(1);
    expect(primera.cancelados).toMatchObject([{ ventaId: 'V-101', fecha: '2026-11-02', medioPago: 'PedidosYa', importe: 1250000n }]);
    expect(primera.cortesiasOmitidas).toBe(1);
    expect(primera.pagosDivididos).toBe(1);
    expect(primera.totalPropinasCentavos).toBe(100000n);
    expect(primera.mediosDetectados).toEqual(['Cuenta corriente', 'Efectivo', 'Mercado Pago QR']);
    expect(primera.movimientos).toHaveLength(4);

    // La propina de V-100 va una sola vez en el primer pago del pago dividido, y canalOrigen es null (sale del medio de pago).
    expect(primera.movimientos[0]).toMatchObject({
      fecha: '2026-11-02',
      medioPago: 'Efectivo',
      importe: 1000000n,
      propina: 100000n,
      ventaId: 'V-100',
      canalOrigen: null,
      sentido: 'entrada',
      tipoMovimiento: 'venta',
      requiereIa: false,
    });
    expect(primera.movimientos[1]).toMatchObject({
      fecha: '2026-11-02',
      medioPago: 'Mercado Pago QR',
      importe: 500000n,
      propina: 0n,
      ventaId: 'V-100',
      canalOrigen: null,
    });
    expect(primera.movimientos[2]).toMatchObject({
      fecha: '2026-11-03',
      medioPago: 'Cuenta corriente',
      cliente: 'Coworking Ejemplo',
      importe: 820000n,
      requiereIa: false,
    });
    expect(primera.movimientos[3]).toMatchObject({
      fecha: '2026-11-04',
      ventaId: 'V-104',
      importe: 250000n,
      estadoOrigen: 'Anulada',
      requiereIa: true,
    });
  });

  test('anulación (pago negativo) de venta Cerrada sale sin requiereIa; de venta Eliminada conserva requiereIa', async () => {
    const { hojaVentas, hojaPagos, ventas, pagos } = ENCABEZADOS_FUDO.ventas;
    const archivo = await crearXlsx({
      [hojaVentas]: [
        ...TITULO_3_FILAS,
        [ventas.id, ventas.fecha, ventas.estado, ventas.total],
        ['V-15A', '15/11/2026', 'Cerrada', '1.000,00'],
        ['V-15B', '15/11/2026', 'Cerrada', '-200,00'],
        ['V-15E', '15/11/2026', 'Eliminada', '-300,00'],
      ],
      [hojaPagos]: [
        [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.cancelado],
        ['V-15A', '15/11/2026 10:00', 'Efectivo', '1.000,00', 'No'],
        ['V-15B', '15/11/2026 11:00', 'Efectivo', '-200,00', 'No'],
        ['V-15E', '15/11/2026 12:00', 'Efectivo', '-300,00', 'No'],
      ],
    });
    const res = await leerFudoVentas(archivo);
    expect(res.movimientos).toHaveLength(3);
    expect(res.movimientos[1]).toMatchObject({
      ventaId: 'V-15B',
      tipoMovimiento: 'anulacion',
      sentido: 'salida',
      importe: 20000n,
      requiereIa: false,
    });
    expect(res.movimientos[2]).toMatchObject({
      ventaId: 'V-15E',
      tipoMovimiento: 'anulacion',
      sentido: 'salida',
      importe: 30000n,
      estadoOrigen: 'Eliminada',
      requiereIa: true,
    });
  });

  test('rechaza un pago en Ventas si su Id. Venta no existe en la hoja Ventas (vínculo roto)', async () => {
    const { hojaVentas, hojaPagos, ventas, pagos } = ENCABEZADOS_FUDO.ventas;
    const archivo = await crearXlsx({
      [hojaVentas]: [
        ...TITULO_3_FILAS,
        [ventas.id, ventas.fecha, ventas.estado, ventas.total],
        ['V-1', '02/11/2026', 'Cerrada', '1.000,00'],
      ],
      [hojaPagos]: [
        [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.cancelado],
        ['V-999', '02/11/2026 10:00', 'Efectivo', '10.000,00', 'No'],
      ],
    });
    await expect(leerFudoVentas(archivo)).rejects.toThrow(/V-999/);
  });

  test('lee Gastos (fila 4) + Pagos (fila 2): usa fecha/medio de Pagos, omite deuda "A pagar" y cancelados, conserva De Caja', async () => {
    const { hojaGastos, hojaPagos, gastos, pagos } = ENCABEZADOS_FUDO.gastos;
    const archivo = await crearXlsx({
      [hojaGastos]: [
        ...TITULO_3_FILAS,
        [gastos.id, gastos.fecha, gastos.proveedor, gastos.categoria, gastos.comentario, gastos.estadoPago, gastos.importe, gastos.cancelado],
        // Gasto de octubre pagado en noviembre
        ['G-1', '28/10/2026', 'Verdulería Ejemplo', 'Insumos', 'Fruta fresca', 'Pagado', '18.500,00', 'No'],
        // Gasto sin proveedor/categoría/comentario -> requiereIa
        ['G-2', '06/11/2026', '', '', '', 'Pagado', '4.200,00', 'No'],
        // Gasto "A pagar" sin pago -> deuda, no salida de caja
        ['G-3', '06/11/2026', 'Proveedor Deuda', 'Bebidas', '', 'A pagar', '50.000,00', 'No'],
        // Gasto cancelado -> omitido
        ['G-4', '06/11/2026', 'Proveedor Cancelado', 'Varios', '', 'Pagado', '9.000,00', 'Sí'],
      ],
      [hojaPagos]: [
        ['Resumen de pagos'],
        [pagos.gastoId, pagos.pagoId, pagos.fecha, pagos.importe, pagos.medioPago, pagos.deCaja, pagos.caja, pagos.cancelado],
        ['G-1', 'P-1', '05/11/2026', '18.500,00', 'Efectivo', 'Si', 'Caja Principal', 'No'],
        ['G-2', 'P-2', '06/11/2026', '4.200,00', 'Transferencia', 'No', '', 'No'],
        ['G-4', 'P-4', '06/11/2026', '9.000,00', 'Efectivo', 'Si', 'Caja Principal', 'No'],
      ],
    });

    const resumen = await leerFudoGastos(archivo);
    expect(resumen.ventasCanceladasOmitidas).toBe(1);
    expect(resumen.gastosPendientesPago).toBe(1);
    expect(resumen.movimientos).toHaveLength(2);
    expect(resumen.movimientos[0]).toMatchObject({ pagoId: 'P-1' });
    expect(resumen.movimientos[1]).toMatchObject({ pagoId: 'P-2' });
    expect(resumen.movimientos[0]).toMatchObject({
      fecha: '2026-11-05', // Fecha del pago (noviembre), no del gasto (octubre)
      sentido: 'salida',
      importe: 1850000n,
      medioPago: 'Efectivo',
      proveedor: 'Verdulería Ejemplo',
      deCaja: true,
      caja: 'Caja Principal',
      requiereIa: false,
    });
    expect(resumen.movimientos[1]).toMatchObject({
      fecha: '2026-11-06',
      importe: 420000n,
      medioPago: 'Transferencia',
      deCaja: false,
      requiereIa: true,
    });
  });

  test('un gasto cuyo único pago está cancelado no revive como salida de caja y queda pendiente', async () => {
    const { hojaGastos, hojaPagos, gastos, pagos } = ENCABEZADOS_FUDO.gastos;
    // Archivo mixto: G-5 (único pago cancelado) + G-6 (pago vigente). Solo entra G-6; G-5 queda pendiente.
    const mixto = await crearXlsx({
      [hojaGastos]: [
        ...TITULO_3_FILAS,
        [gastos.id, gastos.fecha, gastos.proveedor, gastos.categoria, gastos.estadoPago, gastos.importe, gastos.cancelado],
        ['G-5', '30/10/2026', 'Proveedor Cancelado Pago', 'Insumos', 'Pagado', '175,00', 'No'],
        ['G-6', '03/11/2026', 'Proveedor Vigente', 'Insumos', 'Pagado', '2.000,00', 'No'],
      ],
      [hojaPagos]: [
        ['Resumen de pagos'],
        [pagos.gastoId, pagos.pagoId, pagos.fecha, pagos.importe, pagos.medioPago, pagos.deCaja, pagos.cancelado],
        ['G-5', 'P-5', '02/11/2026', '175,00', 'Efectivo', 'Si', 'Sí'],
        ['G-6', 'P-6', '03/11/2026', '2.000,00', 'Efectivo', 'Si', 'No'],
      ],
    });

    const resumen = await leerFudoGastos(mixto);
    expect(resumen.movimientos).toHaveLength(1);
    expect(resumen.movimientos[0].ventaId).toBe('G-6');
    expect(resumen.gastosPendientesPago).toBe(1);

    // Archivo con SOLO G-5 (único pago cancelado): no genera salida de caja de respaldo.
    const soloCancelado = await crearXlsx({
      [hojaGastos]: [
        ...TITULO_3_FILAS,
        [gastos.id, gastos.fecha, gastos.proveedor, gastos.categoria, gastos.estadoPago, gastos.importe, gastos.cancelado],
        ['G-5', '30/10/2026', 'Proveedor Cancelado Pago', 'Insumos', 'Pagado', '175,00', 'No'],
      ],
      [hojaPagos]: [
        ['Resumen de pagos'],
        [pagos.gastoId, pagos.pagoId, pagos.fecha, pagos.importe, pagos.medioPago, pagos.deCaja, pagos.cancelado],
        ['G-5', 'P-5', '02/11/2026', '175,00', 'Efectivo', 'Si', 'Sí'],
      ],
    });

    await expect(leerFudoGastos(soloCancelado)).rejects.toThrow(/pagos vigentes/i);
  });

  test('lee Id. Pago en Gastos y deja los pagos cancelados aparte, sin mezclarlos con los movimientos', async () => {
    const { hojaGastos, hojaPagos, gastos, pagos } = ENCABEZADOS_FUDO.gastos;
    const archivo = await crearXlsx({
      [hojaGastos]: [
        ...TITULO_3_FILAS,
        [gastos.id, gastos.fecha, gastos.proveedor, gastos.estadoPago, gastos.importe, gastos.cancelado],
        ['G-1', '05/11/2026', 'Proveedor Ejemplo', 'Pagado', '1.000,00', 'No'],
        ['G-2', '05/11/2026', 'Proveedor Cancelado', 'Pagado', '2.000,00', 'No'],
      ],
      [hojaPagos]: [
        ['Resumen de pagos'],
        [pagos.gastoId, pagos.pagoId, pagos.fecha, pagos.importe, pagos.medioPago, pagos.deCaja, pagos.caja, pagos.cancelado],
        ['G-1', 'P-1', '05/11/2026', '1.000,00', 'Efectivo', 'Si', 'Caja Principal', 'No'],
        ['G-2', 'P-2', '05/11/2026', '2.000,00', 'Efectivo', 'Si', 'Caja Principal', 'Sí'],
      ],
    });
    const resumen = await leerFudoGastos(archivo);
    expect(resumen.movimientos).toHaveLength(1);
    expect(resumen.movimientos[0]).toMatchObject({ ventaId: 'G-1', pagoId: 'P-1' });
    expect(resumen.cancelados).toMatchObject([{ ventaId: 'G-2', pagoId: 'P-2', importe: 200000n, sentido: 'salida' }]);
    expect(resumen.ventasCanceladasOmitidas).toBe(0);
  });

  test('marca un gasto con monto negativo en vez de invertirle el signo', async () => {
    const { hojaGastos, hojaPagos, gastos, pagos } = ENCABEZADOS_FUDO.gastos;
    const archivo = await crearXlsx({
      [hojaGastos]: [
        ...TITULO_3_FILAS,
        [gastos.id, gastos.fecha, gastos.proveedor, gastos.estadoPago, gastos.importe, gastos.cancelado],
        ['G-9', '05/11/2026', 'Proveedor Ejemplo', 'Pagado', '-3.200,00', 'No'],
      ],
      [hojaPagos]: [
        ['Resumen'],
        [pagos.gastoId, pagos.fecha, pagos.importe, pagos.medioPago, pagos.cancelado],
        ['G-9', '05/11/2026', '-3.200,00', 'Efectivo', 'No'],
      ],
    });

    // La base lo rechaza con ese mensaje, salvo que sea anterior al inicio del libro (#331).
    const { movimientos: [pago] } = await leerFudoGastos(archivo);
    expect(pago).toMatchObject({ importe: 0n, importeIlegible: true, errorFormato: expect.stringMatching(/^Línea 5: Hoja Gastos: .*negativo/) });
  });

  test('lee Movimientos de caja (fila 4): Tipo da el sentido, Comentario va para reglas de bandeja y Cancelado se omite', async () => {
    const { hoja, columnas } = ENCABEZADOS_FUDO.movimientosCaja;
    const archivo = await crearXlsx({
      [hoja]: [
        ...TITULO_3_FILAS,
        [columnas.id, columnas.fecha, columnas.caja, columnas.tipo, columnas.importe, columnas.comentario, columnas.cancelado],
        ['M-1', '07/11/2026', 'Caja Principal', 'Egreso', '50.000,00', 'Retiro del titular', 'No'],
        ['M-2', '08/11/2026', 'Caja Principal', 'Ingreso', '20.000,00', 'Aporte cambio para caja', 'No'],
        ['M-3', '09/11/2026', 'Caja Principal', 'Egreso', '3.500,00', '', 'No'],
        ['M-4', '09/11/2026', 'Caja Principal', 'Egreso', '1.000,00', 'Anulado', 'Si'],
      ],
    });

    const resumen = await leerFudoMovimientosCaja(archivo);
    expect(resumen.ventasCanceladasOmitidas).toBe(1);
    expect(resumen.cancelados).toMatchObject([{ ventaId: 'M-4', importe: 100000n, comentario: 'Anulado' }]);
    expect(resumen.movimientos).toHaveLength(3);
    expect(resumen.movimientos[0]).toMatchObject({
      sentido: 'salida',
      importe: 5000000n,
      comentario: 'Retiro del titular',
      requiereIa: false,
    });
    expect(resumen.movimientos[0].concepto).toContain('Retiro del titular');
    expect(resumen.movimientos[1]).toMatchObject({
      sentido: 'entrada',
      importe: 2000000n,
      comentario: 'Aporte cambio para caja',
      requiereIa: false,
    });
    // Sin comentario -> no se puede inferir el tipo real -> requiereIa = true
    expect(resumen.movimientos[2]).toMatchObject({
      sentido: 'salida',
      importe: 350000n,
      comentario: null,
      requiereIa: true,
    });
  });

  test('rechaza archivos sin hoja Ventas o sin columnas obligatorias', async () => {
    const sinVentas = await crearXlsx({
      Pagos: [['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto'], ['V-1', '01/11/2026', 'Efectivo', '1000']],
    });
    await expect(leerFudoVentas(sinVentas)).rejects.toThrow(/Ventas/);

    const sinColumnaMonto = await crearXlsx({
      Ventas: [...TITULO_3_FILAS, ['Id', 'Fecha', 'Total'], ['V-1', '01/11/2026', '1000']],
      Pagos: [['Id. Venta', 'Fecha Pago', 'Medio de Pago'], ['V-1', '01/11/2026', 'Efectivo']],
    });
    await expect(leerFudoVentas(sinColumnaMonto)).rejects.toThrow(/Monto/);
  });

  test('detecta el archivo de otro paso con formatoSugerido y no inventa pista para un archivo ajeno', async () => {
    const ventasCfg = ENCABEZADOS_FUDO.ventas;
    const { ventas, pagos, propinas } = ventasCfg;
    const gastosCfg = ENCABEZADOS_FUDO.gastos;
    const movimientosCfg = ENCABEZADOS_FUDO.movimientosCaja;
    const archivoVentas = await crearXlsx({
      [ventasCfg.hojaVentas]: [...TITULO_3_FILAS, [ventas.id, ventas.fecha, ventas.total],
        ['V-1', '02/11/2026', '1.000,00']],
      [ventasCfg.hojaPagos]: [[pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe],
        ['V-1', '02/11/2026 10:00', 'Efectivo', '1.000,00']],
      [ventasCfg.hojaPropinas]: [[propinas.ventaId, propinas.valor, propinas.cancelada]],
    });
    const archivoGastos = await crearXlsx({
      [gastosCfg.hojaGastos]: [...TITULO_3_FILAS,
        [gastosCfg.gastos.id, gastosCfg.gastos.fecha, gastosCfg.gastos.estadoPago, gastosCfg.gastos.importe],
        ['G-1', '02/11/2026', 'Pagado', '1.000,00']],
      [gastosCfg.hojaPagos]: [['Resumen de pagos'],
        [gastosCfg.pagos.gastoId, gastosCfg.pagos.pagoId, gastosCfg.pagos.fecha, gastosCfg.pagos.importe,
          gastosCfg.pagos.medioPago, gastosCfg.pagos.deCaja, gastosCfg.pagos.cancelado],
        ['G-1', 'P-1', '02/11/2026', '1.000,00', 'Efectivo', 'Si', 'No']],
    });
    const archivoMovimientos = await crearXlsx({
      [movimientosCfg.hoja]: [...TITULO_3_FILAS,
        [movimientosCfg.columnas.fecha, movimientosCfg.columnas.tipo, movimientosCfg.columnas.importe],
        ['02/11/2026', 'Egreso', '1.000,00']],
    });
    const archivoAjeno = await crearXlsx({
      Datos: [['Nombre', 'Valor'], ['Ejemplo', '1']],
      // Una hoja llamada Ventas que no tiene los encabezados de Fudo no es una pista válida.
      Ventas: [['Producto', 'Cantidad'], ['Ejemplo', '2']],
    });

    await expect(leerFudoVentas(archivoGastos)).rejects.toMatchObject({
      message: 'El archivo de Ventas de Fudo debe incluir la hoja "Ventas".',
      formatoSugerido: 'fudo_gastos',
    });
    await expect(leerFudoVentas(archivoMovimientos)).rejects.toMatchObject({
      message: 'El archivo de Ventas de Fudo debe incluir la hoja "Ventas".',
      formatoSugerido: 'fudo_movimientos_caja',
    });
    await expect(leerFudoGastos(archivoVentas)).rejects.toMatchObject({
      message: 'El archivo de Gastos de Fudo debe incluir la hoja "Gastos".',
      formatoSugerido: 'fudo_ventas',
    });
    await expect(leerFudoGastos(archivoMovimientos)).rejects.toMatchObject({
      message: 'El archivo de Gastos de Fudo debe incluir la hoja "Gastos".',
      formatoSugerido: 'fudo_movimientos_caja',
    });
    await expect(leerFudoMovimientosCaja(archivoVentas)).rejects.toMatchObject({
      message: 'El archivo de Movimientos de caja de Fudo debe incluir la hoja "Movimientos de caja".',
      formatoSugerido: 'fudo_ventas',
    });
    await expect(leerFudoMovimientosCaja(archivoGastos)).rejects.toMatchObject({
      message: 'El archivo de Movimientos de caja de Fudo debe incluir la hoja "Movimientos de caja".',
      formatoSugerido: 'fudo_gastos',
    });

    for (const leer of [leerFudoVentas, leerFudoGastos, leerFudoMovimientosCaja]) {
      await expect(leer(archivoAjeno)).rejects.toMatchObject({ formatoSugerido: undefined });
    }
  });

  test('Movimientos no toma una primera hoja ajena y sigue aceptando una hoja renombrada con las columnas de Movimientos', async () => {
    const { hoja, columnas } = ENCABEZADOS_FUDO.movimientosCaja;
    const renombrada = await crearXlsx({
      'Hoja de caja': [...TITULO_3_FILAS,
        [columnas.fecha, columnas.tipo, columnas.importe],
        ['22/11/2026', 'Egreso', '45.000,00']],
    });
    const res = await leerFudoMovimientosCaja(renombrada);
    expect(res.movimientos).toHaveLength(1);
    expect(res.movimientos[0]).toMatchObject({
      fecha: '2026-11-22', sentido: 'salida', importe: 4500000n, comentario: null, requiereIa: true,
    });

    const conPortada = await crearXlsx({
      Portada: [['Café Ejemplo']],
      [hoja]: [...TITULO_3_FILAS,
        [columnas.fecha, columnas.tipo, columnas.importe],
        ['22/11/2026', 'Egreso', '45.000,00']],
    });
    expect((await leerFudoMovimientosCaja(conPortada)).movimientos).toHaveLength(1);

    const conPrimeraAjena = await crearXlsx({
      Portada: [['Café Ejemplo']],
      Otra: [['Dato'], ['1']],
    });
    await expect(leerFudoMovimientosCaja(conPrimeraAjena)).rejects.toMatchObject({
      message: 'El archivo de Movimientos de caja de Fudo debe incluir la hoja "Movimientos de caja".',
      formatoSugerido: undefined,
    });
  });

  test('extrae horaVenta desde Creación (texto y Date) y deja null cuando no trae hora', async () => {
    const { hojaVentas, hojaPagos, ventas, pagos } = ENCABEZADOS_FUDO.ventas;
    const archivo = await crearXlsx({
      [hojaVentas]: [
        ...TITULO_3_FILAS,
        [ventas.id, ventas.fecha, ventas.creacion, ventas.estado, ventas.total],
        ['V-H1', '02/11/2026', '02/11/2026 09:35', 'Cerrada', '10000'],
        ['V-H2', '02/11/2026', new Date(Date.UTC(2026, 10, 2, 16, 20, 0)), 'Cerrada', '15000'],
        ['V-H3', '02/11/2026', '', 'Cerrada', '5000'],
      ],
      [hojaPagos]: [
        [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.cancelado],
        ['V-H1', '02/11/2026', 'Efectivo', '10000', 'No'],
        ['V-H2', '02/11/2026', 'Efectivo', '15000', 'No'],
        ['V-H3', '02/11/2026', 'Efectivo', '5000', 'No'],
      ],
    });
    const res = await leerFudoVentas(archivo);
    expect(res.movimientos.map((m) => [m.ventaId, m.horaVenta])).toEqual([
      ['V-H1', 9],
      ['V-H2', 16],
      ['V-H3', null],
    ]);
  });
});

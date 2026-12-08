import ExcelJS from 'exceljs';
import { describe, expect, test } from 'vitest';

import { ErrorDeFormato } from '../csv-generico';
import { ENCABEZADOS_FUDO } from './encabezados';
import { centavosDesdeCelda, leerArchivoFudo, leerFudoGastos, leerFudoMovimientosCaja, leerFudoVentas } from './leer-fudo';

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

describe('importador puro de Fudo (G6 y G8)', () => {
  test('convierte importes en formato argentino, con punto decimal y numéricos a centavos bigint', () => {
    expect(centavosDesdeCelda('$ 1.284.350,50', 2, 'Pagos', 'Monto')).toBe(128435050n);
    expect(centavosDesdeCelda('-12.500,05', 2, 'Pagos', 'Monto')).toBe(-1250005n);
    expect(centavosDesdeCelda('1500.25', 2, 'Pagos', 'Monto')).toBe(150025n);
    expect(centavosDesdeCelda(1840.5, 2, 'Pagos', 'Monto')).toBe(184050n);
    expect(centavosDesdeCelda('0', 2, 'Pagos', 'Monto')).toBe(0n);
    expect(() => centavosDesdeCelda('no-es-monto', 2, 'Pagos', 'Monto')).toThrow(ErrorDeFormato);
  });

  test('lee Ventas (Pagos y Adiciones): conserva pagos divididos, omite canceladas y cortesías, y es determinista', async () => {
    const { pagos, adiciones, hojaPagos, hojaAdiciones } = ENCABEZADOS_FUDO.ventas;
    const archivo = await crearXlsx({
      [hojaAdiciones]: [
        [adiciones.ventaId, adiciones.fecha, adiciones.canal, adiciones.total, adiciones.descuento, adiciones.propina, adiciones.estado, adiciones.cliente],
        ['V-100', '02/11/2026', 'Salón', '15.000,00', '0', '1.000,00', 'Cerrada', ''],
        ['V-101', '02/11/2026', 'Delivery', '12.500,00', '0', '0', 'Cancelada', ''],
        ['V-102', '03/11/2026', 'Salón', '0,00', '4.000,00', '0', 'Cortesía', ''],
        ['V-103', '03/11/2026', 'Salón', '8.200,00', '0', '0', 'Cerrada', 'Coworking Ejemplo'],
      ],
      [hojaPagos]: [
        [pagos.ventaId, pagos.fecha, pagos.medioPago, pagos.importe, pagos.propina, pagos.estado, pagos.cliente],
        // Pago dividido de V-100: Efectivo + Mercado Pago QR
        ['V-100', '02/11/2026 10:15', 'Efectivo', '10.000,00', '500,00', 'Confirmado', ''],
        ['V-100', '02/11/2026 10:15', 'Mercado Pago QR', '5.000,00', '500,00', 'Confirmado', ''],
        // Venta cancelada en Adiciones: no cuenta
        ['V-101', '02/11/2026 12:00', 'PedidosYa', '12.500,00', '0', 'Confirmado', ''],
        // Cortesía: no genera venta
        ['V-102', '03/11/2026 13:00', 'Efectivo', '0,00', '0', 'Confirmado', ''],
        // Cuenta corriente de cliente
        ['V-103', '03/11/2026 14:20', 'Cuenta corriente', '8.200,00', '0', 'Confirmado', 'Coworking Ejemplo'],
        // Anulación
        ['V-104', '04/11/2026', 'Efectivo', '-2.500,00', '0', 'Confirmado', ''],
      ],
    });

    const primera = await leerFudoVentas(archivo);
    const segunda = await leerArchivoFudo('fudo_ventas', archivo);

    expect(primera).toEqual(segunda);
    expect(primera.ventasCanceladasOmitidas).toBe(1);
    expect(primera.cortesiasOmitidas).toBe(1);
    expect(primera.pagosDivididos).toBe(1);
    expect(primera.totalPropinasCentavos).toBe(100000n);
    expect(primera.mediosDetectados).toEqual(['Cuenta corriente', 'Efectivo', 'Mercado Pago QR']);
    expect(primera.movimientos).toHaveLength(4);
    expect(primera.movimientos[0]).toMatchObject({
      fecha: '2026-11-02',
      medioPago: 'Efectivo',
      importe: 1000000n,
      propina: 50000n,
      ventaId: 'V-100',
      sentido: 'entrada',
      tipoMovimiento: 'venta',
    });
    expect(primera.movimientos[1]).toMatchObject({
      fecha: '2026-11-02',
      medioPago: 'Mercado Pago QR',
      importe: 500000n,
      propina: 50000n,
      ventaId: 'V-100',
    });
    expect(primera.movimientos[2]).toMatchObject({
      fecha: '2026-11-03',
      medioPago: 'Cuenta corriente',
      cliente: 'Coworking Ejemplo',
      importe: 820000n,
    });
    expect(primera.movimientos[3]).toMatchObject({
      fecha: '2026-11-04',
      sentido: 'salida',
      tipoMovimiento: 'anulacion',
      importe: 250000n,
    });
  });

  test('lee Gastos y marca requiereIa solo cuando el renglón no trae proveedor, categoría ni comentario', async () => {
    const { hoja, columnas } = ENCABEZADOS_FUDO.gastos;
    const archivo = await crearXlsx({
      [hoja]: [
        [columnas.fecha, columnas.importe, columnas.proveedor, columnas.categoria, columnas.comentario, columnas.medioPago, columnas.estado],
        ['05/11/2026', '18.500,00', 'Verdulería Ejemplo', 'Insumos', 'Fruta fresca', 'Efectivo', 'Activo'],
        ['06/11/2026', '4.200,00', '', '', '', 'Efectivo', 'Activo'],
        ['06/11/2026', '9.000,00', 'Proveedor Cancelado', 'Varios', '', 'Efectivo', 'Cancelado'],
      ],
    });

    const resumen = await leerFudoGastos(archivo);
    expect(resumen.ventasCanceladasOmitidas).toBe(1);
    expect(resumen.movimientos).toHaveLength(2);
    expect(resumen.movimientos[0]).toMatchObject({
      fecha: '2026-11-05',
      sentido: 'salida',
      importe: 1850000n,
      proveedor: 'Verdulería Ejemplo',
      requiereIa: false,
    });
    expect(resumen.movimientos[1]).toMatchObject({
      fecha: '2026-11-06',
      importe: 420000n,
      requiereIa: true,
    });
  });

  test('lee Movimientos de caja (retiros, aportes, depósitos y tipos desconocidos para IA)', async () => {
    const { hoja, columnas } = ENCABEZADOS_FUDO.movimientosCaja;
    const archivo = await crearXlsx({
      [hoja]: [
        [columnas.fecha, columnas.tipo, columnas.importe, columnas.comentario, columnas.medioPago],
        ['07/11/2026', 'Retiro', '50.000,00', 'Retiro del titular', 'Efectivo'],
        ['08/11/2026', 'Aporte', '20.000,00', 'Cambio para caja', 'Efectivo'],
        ['09/11/2026', 'Ajuste raro', '-3.500,00', 'Sin clasificar', 'Efectivo'],
      ],
    });

    const resumen = await leerFudoMovimientosCaja(archivo);
    expect(resumen.movimientos).toHaveLength(3);
    expect(resumen.movimientos[0]).toMatchObject({ sentido: 'salida', importe: 5000000n, requiereIa: false });
    expect(resumen.movimientos[1]).toMatchObject({ sentido: 'entrada', importe: 2000000n, requiereIa: false });
    expect(resumen.movimientos[2]).toMatchObject({ sentido: 'salida', importe: 350000n, requiereIa: true });
  });

  test('rechaza archivos sin hoja Adiciones o sin columnas obligatorias', async () => {
    const sinAdiciones = await crearXlsx({
      Pagos: [['Fecha', 'Medio de pago', 'Monto'], ['01/11/2026', 'Efectivo', '1000']],
    });
    await expect(leerFudoVentas(sinAdiciones)).rejects.toThrow(/Adiciones/);

    const sinColumnaMonto = await crearXlsx({
      Pagos: [['Fecha', 'Medio de pago'], ['01/11/2026', 'Efectivo']],
      Adiciones: [['ID Venta']],
    });
    await expect(leerFudoVentas(sinColumnaMonto)).rejects.toThrow(/Monto/);
  });
});

// R1-B2 (#84): lector del reporte de ventas de Mercado Pago. Datos inventados.
import { describe, expect, test } from 'vitest';

import { ErrorDeFormato } from '../csv-generico';
import {
  CLAVES_LEIDAS_VENTAS_MP, CLAVES_OBLIGATORIAS_VENTAS_MP, CLAVES_PERSONALES_MP, leerVentasMp,
} from './leer-ventas-mp';

const encabezados = {
  date_created: 'Fecha de compra (date_created)',
  date_approved: 'Fecha de acreditación (date_approved)',
  date_released: 'Fecha de liberación (date_released)',
  counterpart_email: 'E-mail de la contraparte (counterpart_email)',
  buyer_document: 'Documento de la contraparte (buyer_document)',
  operation_id: 'Número de operación (operation_id)',
  status: 'Estado de la operación (status)',
  operation_type: 'Tipo de operación (operation_type)',
  transaction_amount: 'Valor del producto (transaction_amount)',
  mercadopago_fee: 'Tarifa de Mercado Pago (mercadopago_fee)',
  net_received_amount: 'Monto recibido (net_received_amount)',
  amount_refunded: 'Monto devuelto (amount_refunded)',
  financing_fee: 'Costo de financiación (financing_fee)',
  buyer_address: 'Domicilio (buyer_address)',
  bin: 'BIN (bin)',
  last_four_digits: 'Últimos 4 dígitos (last_four_digits)',
  store_id: 'Local (store_id)',
  pos_id: 'Caja (pos_id)',
};

function csv(columnas: string[], filas: string[][], separador = ';') {
  const celda = (c: string) => c.includes(separador) || c.includes('"') ? `"${c.replace(/"/g, '""')}"` : c;
  return [columnas, ...filas].map((f) => f.map(celda).join(separador)).join('\n');
}

const columnasBase = Object.values(encabezados).concat(['Validación', 'Validación']);
const filaBase = [
  '2026-11-10T12:00:00.000-03:00', '2026-11-10T12:00:05.000-03:00', '2026-11-24T00:00:00.000-03:00',
  'persona.inventada@example.com', '99.999.999', 'MP-9001', 'approved', 'regular_payment',
  '1.234,56', '50,00', '1.150,00', '0', '0', 'Calle Inventada 123', '411111', '9999', 'LOCAL-1', 'CAJA-1', 'OK', 'OK',
];

describe('leerVentasMp', () => {
  test('lee por clave y guarda importes en centavos bigint; el neto queda como viene', () => {
    const [venta] = leerVentasMp(csv(columnasBase, [filaBase]));
    expect(venta).toEqual({
      linea: 2,
      operacionId: 'MP-9001',
      creadaEn: '2026-11-10T12:00:00.000-03:00',
      aprobadaEn: '2026-11-10T12:00:05.000-03:00',
      liberadaEn: '2026-11-24T00:00:00.000-03:00',
      estado: 'approved',
      tipoOperacion: 'regular_payment',
      brutoCentavos: 123456n,
      comisionMpCentavos: 5000n,
      financiacionCentavos: 0n,
      netoCentavos: 115000n,
      devueltoCentavos: 0n,
      contracargoId: null,
      tipoPago: null,
      subUnidad: null,
      localId: 'LOCAL-1',
      cajaId: 'CAJA-1',
    });
  });

  test('no lee datos personales: ninguna clave personal está entre las leídas ni en la salida', () => {
    expect(CLAVES_LEIDAS_VENTAS_MP.filter((c) => (CLAVES_PERSONALES_MP as readonly string[]).includes(c))).toEqual([]);
    const salida = JSON.stringify(leerVentasMp(csv(columnasBase, [filaBase])), (_, v) => typeof v === 'bigint' ? v.toString() : v);
    for (const dato of ['persona.inventada@example.com', '99.999.999', 'Calle Inventada 123', '411111', '9999']) {
      expect(salida).not.toContain(dato);
    }
  });

  test('otro orden, otra etiqueta y columnas extra dan el mismo resultado', () => {
    const indices = columnasBase.map((_, i) => i).reverse();
    const columnas = indices.map((i) => columnasBase[i].replace('Valor del producto (transaction_amount)', 'Monto (transaction_amount)'));
    const fila = indices.map((i) => filaBase[i]);
    expect(leerVentasMp(csv(columnas, [fila], ','))).toEqual(leerVentasMp(csv(columnasBase, [filaBase])));
  });

  test.each(CLAVES_OBLIGATORIAS_VENTAS_MP)('rechaza el archivo sin %s y nombra la clave', (clave) => {
    const indice = columnasBase.findIndex((c) => c.endsWith(`(${clave})`));
    const columnas = columnasBase.filter((_, i) => i !== indice);
    const fila = filaBase.filter((_, i) => i !== indice);
    expect(() => leerVentasMp(csv(columnas, [fila]))).toThrow(new RegExp(`falta la columna ${clave}`));
  });

  test.each([
    ['1.234,56', 123456n], ['1234,5', 123450n], ['1.234', 123400n], ['1234.56', 123456n], ['-300,00', -30000n], ['$ 2.000', 200000n],
  ])('el importe «%s» da %s centavos', (texto, esperado) => {
    const fila = [...filaBase];
    fila[8] = texto;
    expect(leerVentasMp(csv(columnasBase, [fila], ';'))[0].brutoCentavos).toBe(esperado);
  });

  test.each(['1,234', '1,234.56', '12,345,678', '1.2345', 'mil'])('rechaza el importe ambiguo o inválido «%s»', (texto) => {
    const fila = [...filaBase];
    fila[8] = texto;
    expect(() => leerVentasMp(csv(columnasBase, [fila], ';'))).toThrow(ErrorDeFormato);
    expect(() => leerVentasMp(csv(columnasBase, [fila], ';'))).toThrow(/transaction_amount/);
  });

  test('las fechas sin huso o en DD/MM/AAAA se toman en hora argentina', () => {
    const fila = [...filaBase];
    fila[0] = '15/11/2026 22:30';
    fila[1] = '2026-11-15 22:31:00';
    fila[2] = '';
    expect(leerVentasMp(csv(columnasBase, [fila]))[0]).toMatchObject({
      creadaEn: '2026-11-15T22:30:00-03:00', aprobadaEn: '2026-11-15T22:31:00-03:00', liberadaEn: null,
    });
    fila[0] = '2026-11-16T01:30:00Z';
    expect(leerVentasMp(csv(columnasBase, [fila]))[0].creadaEn).toBe('2026-11-16T01:30:00+00:00');
    fila[0] = '31/11/2026';
    expect(() => leerVentasMp(csv(columnasBase, [fila]))).toThrow(/no existe/);
  });

  test('rechaza operaciones repetidas, en notación científica o sin estado', () => {
    expect(() => leerVentasMp(csv(columnasBase, [filaBase, filaBase]))).toThrow(/ya aparece en la línea 2/);
    const cientifica = [...filaBase];
    cientifica[5] = '1.23457E+10';
    expect(() => leerVentasMp(csv(columnasBase, [cientifica]))).toThrow(/notación científica/);
    const sinEstado = [...filaBase];
    sinEstado[6] = '';
    expect(() => leerVentasMp(csv(columnasBase, [sinEstado]))).toThrow(/falta status/);
  });
});

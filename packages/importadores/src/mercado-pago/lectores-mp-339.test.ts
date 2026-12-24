import ExcelJS from 'exceljs';
import { describe, expect, test } from 'vitest';

import { ErrorDeFormato } from '../csv-generico';
import { ErrorArchivoFudoMp, ErrorSaldoMp, leerMovimientosMp } from './leer-movimientos-mp';
import {
  CLAVES_LEIDAS_VENTAS_MP, CLAVES_PERSONALES_MP, leerVentasMp,
} from './leer-ventas-mp';

async function xlsx(hojas: Record<string, (string | number | Date | null)[][]>): Promise<Uint8Array> {
  const libro = new ExcelJS.Workbook();
  for (const [nombre, filas] of Object.entries(hojas)) {
    const hoja = libro.addWorksheet(nombre);
    filas.forEach((fila) => hoja.addRow(fila));
  }
  return new Uint8Array(await libro.xlsx.writeBuffer());
}

const RESUMEN = ['INITIAL_BALANCE', 'CREDITS', 'DEBITS', 'FINAL_BALANCE'];
const MOV = ['RELEASE_DATE', 'TRANSACTION_TYPE', 'REFERENCE_ID', 'TRANSACTION_NET_AMOUNT', 'PARTIAL_BALANCE'];

function csvMovimientos(initial: string, final: string, filas: string[][], sep = ';'): string {
  return [RESUMEN, [initial, '0,00', '0,00', final], [], MOV, ...filas].map((f) => f.join(sep)).join('\n');
}

async function xlsxMovimientos(initial: string, final: string, filas: string[][]): Promise<Uint8Array> {
  return xlsx({ Movimientos: [RESUMEN, [initial, '0,00', '0,00', final], [], MOV, ...filas] });
}

const movA = ['10-11-2026', 'Rendimientos', 'MP-1001', '250,00', '1.250,00'];
const movB = ['10-11-2026', 'Transferencia enviada Negocio Ejemplo', 'MP-1002', '-500,00', '750,00'];
const movC = ['11-11-2026', 'Transferencia recibida Negocio Ejemplo', 'MP-1003', '300,00', '1.050,00'];

const COBROS = [
  'Fecha de compra (date_created)', 'Fecha de acreditación (date_approved)', 'Fecha de liberación (date_released)',
  'E-mail de la contraparte (counterpart_email)', 'Documento de la contraparte (buyer_document)',
  'Número de operación (operation_id)', 'Estado de la operación (status)', 'Tipo de operación (operation_type)',
  'Valor del producto (transaction_amount)', 'Tarifa de Mercado Pago (mercadopago_fee)',
  'Tarifa de marketplace (marketplace_fee)', 'Costo de envío (shipping_cost)', 'Cupón (coupon_fee)',
  'Costo de financiación (financing_fee)', 'Monto recibido (net_received_amount)',
  'Monto devuelto (amount_refunded)', 'Marketplace (marketplace)', 'Domicilio (buyer_address)',
];

function filaCobro(overrides: Partial<Record<string, string>> = {}): string[] {
  const base: Record<string, string> = {
    created: '2026-11-10T12:00:00-03:00', approved: '2026-11-10T12:00:05-03:00', released: '2026-11-24T00:00:00-03:00',
    email: 'persona.inventada@example.com', doc: '99.999.999', id: 'MP-9001', status: 'approved', type: 'regular_payment',
    bruto: '10.000,00', mpFee: '-300,00', mkFee: '-500,00', envio: '-200,00', cupon: '-100,00', fin: '0,00',
    neto: '8.900,00', dev: '0,00', marketplace: 'MELI', domicilio: 'Calle Inventada 123',
  };
  const v = (k: string) => overrides[k] ?? base[k] ?? '';
  return [v('created'), v('approved'), v('released'), v('email'), v('doc'), v('id'), v('status'), v('type'), v('bruto'),
    v('mpFee'), v('mkFee'), v('envio'), v('cupon'), v('fin'), v('neto'), v('dev'), v('marketplace'), v('domicilio')];
}

function csvCobros(filas: string[][], sep = ';'): string {
  return [COBROS, ...filas].map((f) => f.map((c) => c.includes(sep) ? `"${c.replace(/"/g, '""')}"` : c).join(sep)).join('\n');
}

async function xlsxCobros(filas: string[][]): Promise<Uint8Array> {
  return xlsx({ Cobros: [COBROS, ...filas] });
}

describe('criterios 1 a 7 · reporte de movimientos (CSV y .xlsx)', () => {
  test('1: lee CSV y .xlsx con el formato de dos bloques; tope 5 MB y 5000 movimientos', async () => {
    const csv = csvMovimientos('1.000,00', '1.050,00', [movA, movB, movC]);
    const xls = await xlsxMovimientos('1.000,00', '1.050,00', [movA, movB, movC]);
    for (const entrada of [csv, xls]) {
      const leidos = leerMovimientosMp(entrada);
      expect(leidos).toHaveLength(3);
      expect(leidos[0]).toEqual({
        linea: 5, fecha: '2026-11-10', tipoTransaccion: 'Rendimientos', operacionMpId: 'MP-1001',
        contraparte: null, montoNetoCentavos: 25000n, saldoCentavos: 125000n,
      });
      expect(leidos[1]).toMatchObject({ contraparte: 'Negocio Ejemplo', montoNetoCentavos: -50000n });
    }
    expect(() => leerMovimientosMp(new Uint8Array(5_000_001))).toThrow(/5 MB/);
    expect(() => leerMovimientosMp('x'.repeat(5_000_001))).toThrow(/5 MB/);
    const filas = Array.from({ length: 5000 }, (_, i) => [`10-11-2026`, 'Rendimientos', `MP-${i + 1}`, '1,00', `${i + 1},00`]);
    expect(leerMovimientosMp(csvMovimientos('0,00', '5.000,00', filas))).toHaveLength(5000);
    expect(leerMovimientosMp(await xlsxMovimientos('0,00', '5.000,00', filas))).toHaveLength(5000);
    const unaMas = [...filas, ['10-11-2026', 'Rendimientos', 'MP-5001', '1,00', '5.001,00']];
    expect(() => leerMovimientosMp(csvMovimientos('0,00', '5.001,00', unaMas))).toThrow(/5000 movimientos/);
    const xlsxUnaMas = await xlsxMovimientos('0,00', '5.001,00', unaMas);
    expect(() => leerMovimientosMp(xlsxUnaMas)).toThrow(/5000 movimientos/);
  });

  test('2: reconoce los dos bloques y sigue aceptando las cabeceras en español', () => {
    const csv = [
      'INITIAL_BALANCE,CREDITS,DEBITS,FINAL_BALANCE', '1000.00,0.00,0.00,500.00', '',
      'RELEASE_DATE,TRANSACTION_TYPE,REFERENCE_ID,TRANSACTION_NET_AMOUNT,PARTIAL_BALANCE',
      '10-11-2026,Transferencia enviada Negocio Ejemplo,MP-1002,-500.00,500.00',
    ].join('\n');
    expect(leerMovimientosMp(csv)[0].fecha).toBe('2026-11-10');
    const espanol = [
      'FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
      '10/11/2026;Rendimientos;MP-1;250,00;1.250,00',
    ].join('\n');
    expect(leerMovimientosMp(espanol)).toMatchObject([{ operacionMpId: 'MP-1', montoNetoCentavos: 25000n }]);
  });

  test('2b: .xlsx con fecha de Excel y montos numéricos', async () => {
    const archivo = await xlsx({
      Movimientos: [
        RESUMEN, [1000.5, 0, 0, 1250.5], [], MOV,
        [new Date(Date.UTC(2026, 10, 10)), 'Rendimientos', 'MP-1', 250, 1250.5],
      ],
    });
    expect(leerMovimientosMp(archivo)).toMatchObject([{ fecha: '2026-11-10', montoNetoCentavos: 25000n }]);
  });

  test('3: fechas reales, una convención decimal y rechazo de ID científico o cortado', async () => {
    const casos: [string, (f: string[][], final?: string) => Promise<string | Uint8Array> | string | Uint8Array][] = [
      ['csv', (f, final = '1.000,00') => csvMovimientos('1.000,00', final, f)],
      ['xlsx', async (f, final = '1.000,00') => xlsxMovimientos('1.000,00', final, f)],
    ];
    for (const [, armar] of casos) {
      expect(leerMovimientosMp(await armar([[movA[0], movA[1], movA[2], '0,00', movA[4]]], '1.000,00'))).toHaveLength(1);
      await expect(async () => leerMovimientosMp(await armar([['31-11-2026', 'Rendimientos', 'MP-1', '0,00', '1.000,00']]))).rejects.toThrow(/no existe/);
      await expect(async () => leerMovimientosMp(await armar([['10-11-2026', 'Rendimientos', 'MP-1', '0,00', '1.000,00']], '1000.00'))).rejects.toThrow(/una sola convención decimal por archivo/);
      await expect(async () => leerMovimientosMp(await armar([['10-11-2026', 'Rendimientos', '1,23E+11', '0,00', '1.000,00']]))).rejects.toThrow(/notación científica/);
      await expect(async () => leerMovimientosMp(await armar([['10-11-2026', 'Rendimientos', 'MP-12…', '0,00', '1.000,00']]))).rejects.toThrow(/cortado/);
    }
  });

  test('4: saldo descuadrado devuelve error estructurado con esperado, informado y diferencia', async () => {
    for (const entrada of [csvMovimientos('1.000,00', '1.600,00', [movB]), await xlsxMovimientos('1.000,00', '1.600,00', [movB])]) {
      let error: unknown;
      try { leerMovimientosMp(entrada); } catch (e) { error = e; }
      expect(error).toBeInstanceOf(ErrorSaldoMp);
      expect(error).toBeInstanceOf(ErrorDeFormato);
      expect(error).toMatchObject({ esperado: 50000n, informado: 160000n, diferencia: -110000n, motivo: 'saldo_no_cierra' });
    }
  });

  test('5: otro orden dentro del mismo día con el mismo saldo final se acepta', async () => {
    const filas = [
      ['10-11-2026', 'Rendimientos', 'MP-1', '-100,00', '900,00'],
      ['10-11-2026', 'Rendimientos', 'MP-2', '300,00', '1.200,00'],
    ];
    for (const entrada of [csvMovimientos('1.000,00', '1.200,00', filas), await xlsxMovimientos('1.000,00', '1.200,00', filas)]) {
      expect(leerMovimientosMp(entrada).map((m) => m.montoNetoCentavos)).toEqual([-10000n, 30000n]);
    }
  });

  test('6: conserva dos renglones con el mismo identificador y signo opuesto', async () => {
    const filas = [
      ['10-11-2026', 'Devolución', 'MP-IGUAL', '980,00', '1.980,00'],
      ['10-11-2026', 'Devolución', 'MP-IGUAL', '-980,00', '1.000,00'],
    ];
    for (const entrada of [csvMovimientos('1.000,00', '1.000,00', filas), await xlsxMovimientos('1.000,00', '1.000,00', filas)]) {
      const leidos = leerMovimientosMp(entrada);
      expect(leidos).toHaveLength(2);
      expect(leidos.map((m) => m.operacionMpId)).toEqual(['MP-IGUAL', 'MP-IGUAL']);
      expect(leidos.map((m) => m.montoNetoCentavos)).toEqual([98000n, -98000n]);
    }
  });

  test('7: si el archivo es de Fudo lo dice con motivo estructurado', async () => {
    const fudos: Record<string, (string | number | Date | null)[][]>[] = [
      { Ventas: [['Id', 'Fecha', 'Total']], Pagos: [['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto']] },
      { Gastos: [['Id', 'Fecha', 'Importe']], Pagos: [['Id. Gasto', 'Fecha de pago', 'Importe', 'Medio de pago']] },
      { 'Movimientos de caja': [['Id', 'Fecha', 'Tipo', 'Monto', 'Caja', 'Comentario']] },
    ];
    for (const hojas of fudos) {
      let error: unknown;
      try { leerMovimientosMp(await xlsx(hojas)); } catch (e) { error = e; }
      expect(error).toBeInstanceOf(ErrorArchivoFudoMp);
      expect(error).toMatchObject({ motivo: 'archivo_fudo' });
      expect((error as Error).message).toMatch(/es de Fudo/);
      expect(['fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja']).toContain((error as ErrorDeFormato).formatoSugerido);
    }
    expect(() => leerMovimientosMp('Id. Venta;Fecha Pago;Medio de Pago;Monto\nV-1;10/11/2026;Efectivo;100')).toThrow(ErrorArchivoFudoMp);
  });
});

describe('criterios 8 a 12 · reporte de cobros (CSV y .xlsx)', () => {
  test('8: lee CSV y .xlsx; tope 5 MB y 5000 filas', async () => {
    for (const entrada of [csvCobros([filaCobro()]), await xlsxCobros([filaCobro()])]) {
      expect(leerVentasMp(entrada)).toHaveLength(1);
    }
    expect(() => leerVentasMp(new Uint8Array(5_000_001))).toThrow(/5 MB/);
    const filas = Array.from({ length: 5000 }, (_, i) => filaCobro({ id: `MP-${i + 1}` }));
    expect(leerVentasMp(csvCobros(filas))).toHaveLength(5000);
    expect(leerVentasMp(await xlsxCobros(filas))).toHaveLength(5000);
    const unaMas = [...filas, filaCobro({ id: 'MP-5001' })];
    expect(() => leerVentasMp(csvCobros(unaMas))).toThrow(/5000/);
    const xlsxUnaMas = await xlsxCobros(unaMas);
    expect(() => leerVentasMp(xlsxUnaMas)).toThrow(/5000/);
  });

  test('9 y 11: suma marketplace, marketplace_fee, shipping_cost y coupon_fee; identidad al centavo', async () => {
    for (const clave of ['marketplace', 'marketplace_fee', 'shipping_cost', 'coupon_fee']) {
      expect(CLAVES_LEIDAS_VENTAS_MP).toContain(clave);
    }
    for (const entrada of [csvCobros([filaCobro()]), await xlsxCobros([filaCobro()])]) {
      const [cobro] = leerVentasMp(entrada);
      expect(cobro).toMatchObject({
        marketplace: 'MELI', comisionMpCentavos: -30000n, comisionMarketplaceCentavos: -50000n,
        envioCentavos: -20000n, cuponCentavos: -10000n, netoCentavos: 890000n, cuadraIdentidad: true,
      });
    }
    const roto = filaCobro({ neto: '8.950,00' });
    for (const entrada of [csvCobros([roto, filaCobro({ id: 'MP-9002' })]), await xlsxCobros([roto, filaCobro({ id: 'MP-9002' })])]) {
      const leidos = leerVentasMp(entrada);
      expect(leidos).toHaveLength(2);
      expect(leidos[0].cuadraIdentidad).toBe(false);
      expect(leidos[1].cuadraIdentidad).toBe(true);
    }
  });

  test('10: las columnas personales no salen del lector ni en los mensajes de error', async () => {
    expect(CLAVES_LEIDAS_VENTAS_MP.filter((c) => (CLAVES_PERSONALES_MP as readonly string[]).includes(c))).toEqual([]);
    const secretos = ['persona.inventada@example.com', '99.999.999', 'Calle Inventada 123'];
    for (const entrada of [csvCobros([filaCobro()]), await xlsxCobros([filaCobro()])]) {
      const salida = JSON.stringify(leerVentasMp(entrada), (_, v) => typeof v === 'bigint' ? v.toString() : v);
      secretos.forEach((s) => expect(salida).not.toContain(s));
    }
    const roto = filaCobro({ created: '2026-11-10T12:00:00-03:00', bruto: 'no-es-importe' });
    for (const entrada of [csvCobros([roto]), await xlsxCobros([roto])]) {
      let mensaje = '';
      try { leerVentasMp(entrada); } catch (e) { mensaje = (e as Error).message; }
      expect(mensaje).toContain('transaction_amount');
      secretos.forEach((s) => expect(mensaje).not.toContain(s));
    }
  });

  test('12: los demás estados se leen tal cual y no se filtra ninguno', async () => {
    const estados = ['approved', 'rejected', 'cancelled', 'refunded'];
    const filas = estados.map((status, i) => filaCobro({ id: `MP-${i + 1}`, status }));
    for (const entrada of [csvCobros(filas), await xlsxCobros(filas)]) {
      const leidos = leerVentasMp(entrada);
      expect(leidos.map((l) => l.estado)).toEqual(estados);
      expect(leidos[0].cuadraIdentidad).toBe(true);
      expect(leidos.slice(1).map((l) => l.cuadraIdentidad)).toEqual([null, null, null]);
    }
    const fund = filaCobro({ status: 'TRANSFER', type: 'account_fund' });
    for (const entrada of [csvCobros([fund]), await xlsxCobros([fund])]) {
      expect(leerVentasMp(entrada)).toMatchObject([{ estado: 'TRANSFER', tipoOperacion: 'account_fund', cuadraIdentidad: null }]);
    }
  });
});

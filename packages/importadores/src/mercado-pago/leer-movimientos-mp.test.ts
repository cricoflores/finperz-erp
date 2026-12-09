import { describe, expect, test } from 'vitest';

import { ErrorDeFormato } from '../csv-generico';
import { leerMovimientosMp } from './leer-movimientos-mp';

describe('leerMovimientosMp', () => {
  test('lee las 5 columnas de Mercado Pago en centavos enteros con signo y extrae contraparte', () => {
    const csv = [
      'FECHA;TIPO TRANSACCIÓN;ID;MONTO NETO;SALDO',
      '10/11/2026;Transferencia enviada Negocio Ejemplo;MP-1001;-20.000,00;80.000,00',
      '11/11/2026;Transferencia recibida Negocio Ejemplo;MP-1002;1.500,50;81.500,50',
      '11/11/2026;Liquidación de dinero;MP-1003;45.000;126.500,50',
    ].join('\n');

    expect(leerMovimientosMp(csv)).toEqual([
      {
        linea: 2,
        fecha: '2026-11-10',
        tipoTransaccion: 'Transferencia enviada Negocio Ejemplo',
        operacionMpId: 'MP-1001',
        contraparte: 'Negocio Ejemplo',
        montoNetoCentavos: -2_000_000n,
        saldoCentavos: 8_000_000n,
      },
      {
        linea: 3,
        fecha: '2026-11-11',
        tipoTransaccion: 'Transferencia recibida Negocio Ejemplo',
        operacionMpId: 'MP-1002',
        contraparte: 'Negocio Ejemplo',
        montoNetoCentavos: 150_050n,
        saldoCentavos: 8_150_050n,
      },
      {
        linea: 4,
        fecha: '2026-11-11',
        tipoTransaccion: 'Liquidación de dinero',
        operacionMpId: 'MP-1003',
        contraparte: null,
        montoNetoCentavos: 4_500_000n,
        saldoCentavos: 12_650_050n,
      },
    ]);
  });

  test('rechaza reportes sin columnas obligatorias o con monto inválido', () => {
    expect(() => leerMovimientosMp('FECHA;DESCRIPCION\n2026-11-10;Hola')).toThrow(ErrorDeFormato);
    expect(() => leerMovimientosMp('FECHA,TIPO TRANSACCIÓN,ID,MONTO NETO,SALDO\n2026-11-10,Rendimientos,MP-1,abc,100')).toThrow(ErrorDeFormato);
  });
});

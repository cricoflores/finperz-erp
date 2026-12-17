import { describe, expect, test } from 'vitest';
import {
  calcularTotalTarjetaCentavos,
  convertirUsdACentavosARS,
  efectoEnTotales,
  formatearInputCentavos,
  formatearTasa,
  parsearImporteArgentino,
  parsearTasaManual,
  primerDiaMesArgentino,
  sumarDiasAFecha,
  tarjetaTieneDatos,
} from './dinero';

describe('Primer día · aritmética en centavos (G6)', () => {
  test('parsea importes en formato argentino sin usar flotantes', () => {
    expect(parsearImporteArgentino('')).toBe(0n);
    expect(parsearImporteArgentino('   ')).toBe(0n);
    expect(parsearImporteArgentino('180000')).toBe(18_000_000n);
    expect(parsearImporteArgentino('180.000,00')).toBe(18_000_000n);
    expect(parsearImporteArgentino('$ 1.284.350,5')).toBe(128_435_050n);
    expect(parsearImporteArgentino('6450000,25')).toBe(645_000_025n);
    expect(parsearImporteArgentino('0,01')).toBe(1n);
  });

  test('rechaza formatos ambiguos, negativos no permitidos y más de 2 decimales', () => {
    expect(parsearImporteArgentino('-100,00')).toBeNull();
    expect(parsearImporteArgentino('-100,00', { permitirNegativo: true })).toBe(-10_000n);
    expect(parsearImporteArgentino('12.34')).toBeNull();
    expect(parsearImporteArgentino('100,123')).toBeNull();
    expect(parsearImporteArgentino('abc')).toBeNull();
    expect(parsearImporteArgentino('1,2,3')).toBeNull();
  });

  test('formatea centavos para inputs editables en formato argentino', () => {
    expect(formatearInputCentavos(18_000_000n)).toBe('180.000,00');
    expect(formatearInputCentavos(-5_000_050n)).toBe('-50.000,50');
    expect(formatearInputCentavos(0n)).toBe('0,00');
  });

  test('calcula deuda total de tarjeta con resumen, consumos y cuotas pendientes (R0.5)', () => {
    const detalle = {
      modo: 'detalle' as const,
      resumenSaldo: '25.000,00',
      resumenPagado: false,
      consumosPosteriores: '8.000,00',
      cuotas: [{ importeCuota: '10.000,00', faltan: '4' }],
      totalDeclarado: '',
      motivo: '',
    };
    expect(tarjetaTieneDatos(detalle)).toBe(true);
    expect(calcularTotalTarjetaCentavos(detalle)).toBe(7_300_000n);

    // Si el resumen ya está pagado, no se suma.
    expect(calcularTotalTarjetaCentavos({ ...detalle, resumenPagado: true })).toBe(4_800_000n);

    // Modo total declarado con motivo.
    const total = {
      ...detalle,
      modo: 'total' as const,
      totalDeclarado: '40.000,00',
      motivo: 'Solo tengo el total del home banking',
    };
    expect(calcularTotalTarjetaCentavos(total)).toBe(4_000_000n);
  });

  test('clasifica activos, pasivos y regularizadoras con su signo contable (B1)', () => {
    // Ejemplo inventado del Experto: Caja 180.000 + Bienes 1.000.000 - Amortización 200.000 = Activo neto 980.000.
    let activos = 0n;
    let pasivos = 0n;
    for (const [cuenta, importe] of [
      [{ tipo: 'activo' as const, naturaleza: 'deudora' as const }, 18_000_000n],
      [{ tipo: 'activo' as const, naturaleza: 'deudora' as const }, 100_000_000n],
      [{ tipo: 'activo' as const, naturaleza: 'acreedora' as const }, 20_000_000n],
      [{ tipo: 'pasivo' as const, naturaleza: 'acreedora' as const }, 120_000_000n],
    ] as const) {
      const efecto = efectoEnTotales(cuenta, importe);
      activos += efecto.activos;
      pasivos += efecto.pasivos;
    }
    expect(activos).toBe(98_000_000n);
    expect(pasivos).toBe(120_000_000n);
    expect(activos - pasivos).toBe(-22_000_000n);
    // Un pasivo deudora resta del pasivo.
    expect(efectoEnTotales({ tipo: 'pasivo', naturaleza: 'deudora' }, 500n)).toEqual({ activos: 0n, pasivos: -500n });
  });

  test('convierte USD a ARS en centavos enteros con empate .5 hacia arriba (G6)', () => {
    // USD 5.000,00 a $ 1.200,00 = $ 6.000.000,00.
    expect(convertirUsdACentavosARS(500_000n, '1200000000')).toBe(600_000_000n);
    // Caso del Experto: USD 1.000,01 a $ 1.200,50 da medio centavo y redondea alejándose de cero.
    expect(convertirUsdACentavosARS(100_001n, 1_200_500_000n)).toBe(120_051_201n);
    expect(convertirUsdACentavosARS(-100_001n, '1200500000')).toBe(-120_051_201n);
    expect(convertirUsdACentavosARS(100n, '0')).toBeNull();
    expect(convertirUsdACentavosARS(100n, 'abc')).toBeNull();
  });

  test('formatea la tasa y parsea la cotización manual con coma decimal', () => {
    expect(formatearTasa('1200000000')).toBe('1.200,00');
    expect(formatearTasa('1200500000')).toBe('1.200,50');
    expect(formatearTasa('123456789123')).toBe('123.456,789123');
    expect(parsearTasaManual('1200,00')).toBe(1_200_000_000n);
    expect(parsearTasaManual('1200')).toBe(1_200_000_000n);
    expect(parsearTasaManual('1200,5')).toBe(1_200_500_000n);
    expect(parsearTasaManual('1.200,00')).toBeNull();
    expect(parsearTasaManual('1200,1234567')).toBeNull();
    expect(parsearTasaManual('')).toBeNull();
    expect(parsearTasaManual('0,00')).toBeNull();
  });

  test('suma días a una fecha ISO cruzando meses', () => {
    expect(sumarDiasAFecha('2026-11-02', -1)).toBe('2026-11-01');
    expect(sumarDiasAFecha('2026-11-02', -7)).toBe('2026-10-26');
    expect(sumarDiasAFecha('2026-11-02', 0)).toBe('2026-11-02');
  });

  test('calcula el primer día del mes sobre una fecha AAAA-MM-DD', () => {
    expect(primerDiaMesArgentino('2026-12-15')).toBe('2026-12-01');
  });
});

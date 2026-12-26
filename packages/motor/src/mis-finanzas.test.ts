import { describe, expect, test } from 'vitest';
import {
  componerPatrimonio,
  evaluarEstadoPresupuesto,
  interpretarTextoChatPersonal,
  parsearImportePesosACentavos,
  type OpcionCuentaChat,
} from './mis-finanzas';

describe('R1b (#92) · lógica pura de Mis finanzas', () => {
  test('parsearImportePesosACentavos convierte montos en bigint sin flotantes (G6)', () => {
    expect(parsearImportePesosACentavos('12.500')).toBe(1_250_000n);
    expect(parsearImportePesosACentavos('12.500,50')).toBe(1_250_050n);
    expect(parsearImportePesosACentavos('$ 100.000')).toBe(10_000_000n);
    expect(parsearImportePesosACentavos('80000')).toBe(8_000_000n);
    expect(parsearImportePesosACentavos('100001.25')).toBe(10_000_125n);
    expect(parsearImportePesosACentavos('0')).toBeNull();
    expect(parsearImportePesosACentavos('-500')).toBeNull();
    expect(parsearImportePesosACentavos('abc')).toBeNull();
  });

  test('evaluarEstadoPresupuesto avisa al 80 % y marca excedido al pasarse (en centavos bigint)', () => {
    const tope = 10_000_000n; // $ 100.000
    expect(evaluarEstadoPresupuesto(7_999_999n, tope)).toEqual({
      estado: 'ok',
      restanteCentavos: 2_000_001n,
      porcentajeEntero: 79,
    });
    expect(evaluarEstadoPresupuesto(8_000_000n, tope)).toEqual({
      estado: 'aviso',
      restanteCentavos: 2_000_000n,
      porcentajeEntero: 80,
    });
    expect(evaluarEstadoPresupuesto(10_000_000n, tope)).toEqual({
      estado: 'aviso',
      restanteCentavos: 0n,
      porcentajeEntero: 100,
    });
    expect(evaluarEstadoPresupuesto(10_000_100n, tope)).toEqual({
      estado: 'excedido',
      restanteCentavos: -100n,
      porcentajeEntero: 100,
    });
  });

  test('componerPatrimonio suma activos, resta pasivos en pesos y oculta la línea de control si no cierra', () => {
    const cuentas = [
      { nombre: 'Efectivo', tipo: 'activo', naturaleza: 'deudora', moneda: 'ARS', saldo_debe_menos_haber: '-2000000' },
      { nombre: 'Inversión en Café Ejemplo', tipo: 'activo', naturaleza: 'deudora', moneda: 'ARS', saldo_debe_menos_haber: '44400000' },
      { nombre: 'Visa Inventada', tipo: 'pasivo', naturaleza: 'acreedora', moneda: 'ARS', saldo_debe_menos_haber: '-1000000' },
      { nombre: 'Cuenta vacía', tipo: 'activo', naturaleza: 'deudora', moneda: 'ARS', saldo_debe_menos_haber: '0' },
      { nombre: 'Ganancias de negocios', tipo: 'ingreso', naturaleza: 'acreedora', moneda: 'ARS', saldo_debe_menos_haber: '-500000' },
    ];
    expect(componerPatrimonio(cuentas, 41400000n, 0n)).toEqual({
      filas: [
        { nombre: 'Efectivo', valor_centavos: '-2000000' },
        { nombre: 'Inversión en Café Ejemplo', valor_centavos: '44400000' },
        { nombre: 'Visa Inventada', valor_centavos: '-1000000' },
      ],
      total_centavos: '41400000',
      cuentas_otra_moneda: [],
      patrimonio_inicial_centavos: '41400000',
      ganancias_negocios_centavos: '0',
      mostrar_control: true,
    });
    expect(componerPatrimonio(cuentas, 41400000n, 1000000n).mostrar_control).toBe(false);
  });

  test('#408 · componerPatrimonio separa otras monedas y suma sus pesos registrados al control', () => {
    const cuentas = [
      { nombre: 'Efectivo', tipo: 'activo', naturaleza: 'deudora', moneda: 'ARS', saldo_debe_menos_haber: '20000000' },
      { nombre: 'Banco en dólares', tipo: 'activo', naturaleza: 'deudora', moneda: 'USD', saldo_debe_menos_haber: '15900000', saldo_original_debe_menos_haber: '15000' },
    ];
    expect(componerPatrimonio(cuentas, 35900000n, 0n)).toEqual({
      filas: [{ nombre: 'Efectivo', valor_centavos: '20000000' }],
      total_centavos: '20000000',
      cuentas_otra_moneda: [{ nombre: 'Banco en dólares', moneda: 'USD', saldo_centavos: '15000', saldo_pesos_centavos: '15900000' }],
      patrimonio_inicial_centavos: '35900000',
      ganancias_negocios_centavos: '0',
      mostrar_control: true,
    });
    const otras = componerPatrimonio([
      { nombre: 'Deuda en dólares', tipo: 'pasivo', naturaleza: 'acreedora', moneda: 'USD', saldo_debe_menos_haber: '-2200000', saldo_original_debe_menos_haber: '-2000' },
      { nombre: 'Banco en dólares', tipo: 'activo', naturaleza: 'deudora', moneda: 'USD', saldo_debe_menos_haber: '-1000000', saldo_original_debe_menos_haber: '0' },
      { nombre: 'Cuenta vacía', tipo: 'activo', naturaleza: 'deudora', moneda: 'USD', saldo_debe_menos_haber: '0', saldo_original_debe_menos_haber: '0' },
    ], -3200000n, 0n);
    expect(otras.cuentas_otra_moneda).toEqual([
      { nombre: 'Deuda en dólares', moneda: 'USD', saldo_centavos: '-2000', saldo_pesos_centavos: '-2200000' },
      { nombre: 'Banco en dólares', moneda: 'USD', saldo_centavos: '0', saldo_pesos_centavos: '-1000000' },
    ]);
    expect(otras.total_centavos).toBe('0');
    expect(otras.mostrar_control).toBe(true);
  });

  test('interpretarTextoChatPersonal propone categoría y medio de pago de forma determinista (G8)', () => {
    const cuentas: OpcionCuentaChat[] = [
      { id: 'c-ef', nombre: 'Efectivo', tipo: 'activo', tipo_cuenta: null, rol: 'efectivo_personal' },
      { id: 'c-bn', nombre: 'Banco Norte', tipo: 'activo', tipo_cuenta: 'bancos', rol: null },
      { id: 'c-visa', nombre: 'Visa Banco Norte', tipo: 'pasivo', tipo_cuenta: 'tarjetas_credito', rol: null },
      { id: 'c-sup', nombre: 'Súper y almacén', tipo: 'egreso', tipo_cuenta: null, rol: null },
      { id: 'c-sueldo', nombre: 'Sueldo', tipo: 'ingreso', tipo_cuenta: null, rol: 'ing_sueldo' },
    ];

    expect(interpretarTextoChatPersonal('Gasté 12.500 en el súper con la Visa', cuentas)).toEqual({
      tipo_movimiento: 'gasto',
      monto_centavos: '1250000',
      cuenta_origen_id: 'c-visa',
      cuenta_destino_id: 'c-sup',
    });

    expect(interpretarTextoChatPersonal('Cobré 500.000 de sueldo en Banco Norte', cuentas)).toEqual({
      tipo_movimiento: 'ingreso',
      monto_centavos: '50000000',
      cuenta_origen_id: 'c-sueldo',
      cuenta_destino_id: 'c-bn',
    });

    expect(interpretarTextoChatPersonal('Pagué 80.000 la Visa desde Banco Norte', cuentas)).toEqual({
      tipo_movimiento: 'pago_tarjeta',
      monto_centavos: '8000000',
      cuenta_origen_id: 'c-bn',
      cuenta_destino_id: 'c-visa',
    });
  });
});

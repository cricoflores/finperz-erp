import { describe, expect, test } from 'vitest';
import {
  asegurarPropuestaChatEnPesos,
  asegurarPropuestaChatValida,
  componerPatrimonio,
  evaluarAvisoDevolucionLimitada,
  evaluarEstadoPresupuesto,
  interpretarTextoChatPersonal,
  notaDescalce,
  parsearImportePesosACentavos,
  verificarDetalleDescalce,
  type CuentaDescalce,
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
      { id: 'c-ef', nombre: 'Efectivo', tipo: 'activo', tipo_cuenta: null, rol: 'efectivo_personal', moneda: 'ARS' },
      { id: 'c-bn', nombre: 'Banco Norte', tipo: 'activo', tipo_cuenta: 'bancos', rol: null, moneda: 'ARS' },
      { id: 'c-visa', nombre: 'Visa Banco Norte', tipo: 'pasivo', tipo_cuenta: 'tarjetas_credito', rol: null, moneda: 'ARS' },
      { id: 'c-sup', nombre: 'Súper y almacén', tipo: 'egreso', tipo_cuenta: null, rol: null, moneda: 'ARS' },
      { id: 'c-sueldo', nombre: 'Sueldo', tipo: 'ingreso', tipo_cuenta: null, rol: 'ing_sueldo', moneda: 'ARS' },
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

describe('#400-B · detalle del descalce', () => {
  const detalle = {
    apertura_centavos: '38400000', entradas_centavos: '4000000', devoluciones_centavos: '1000000',
    pendientes_centavos: '0', manual_negocio_centavos: '500000', manual_negocio_cantidad: 1,
    manual_personal_centavos: '0', manual_personal_cantidad: 0,
  };
  test('valida con BigInt y arma el detalle y el motivo de la maqueta', () => {
    expect(verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '41900000', detalle })).toEqual({
      texto: 'apertura $ 384.000,00 + aportes $ 40.000,00 − devoluciones $ 10.000,00 + cargado a mano en Capital $ 5.000,00 = $ 419.000,00',
      motivo: 'No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital. Revisá esos movimientos.',
    });
  });
  test('control negativo: si la suma no da el esperado al centavo, no hay detalle', () => {
    expect(verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '41900001', detalle })).toBeNull();
    expect(verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '41900000', detalle: null })).toBeNull();
  });
  test('apertura negativa en 0, pendientes solo si no es cero, par compensado y carga en Mis finanzas', () => {
    const negativo = { ...detalle, apertura_centavos: '0', entradas_centavos: '4000000', devoluciones_centavos: '0', manual_negocio_centavos: '500000' };
    expect(verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '4500000', detalle: negativo })?.texto)
      .toBe('apertura $ 0,00 + aportes $ 40.000,00 − devoluciones $ 0,00 + cargado a mano en Capital $ 5.000,00 = $ 45.000,00');
    const pendiente = { ...detalle, apertura_centavos: '38400000', entradas_centavos: '4000000', devoluciones_centavos: '0', pendientes_centavos: '1000000', manual_negocio_centavos: '0', manual_negocio_cantidad: 0 };
    expect(verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '41400000', detalle: pendiente })?.texto)
      .toBe('apertura $ 384.000,00 + aportes $ 40.000,00 − devoluciones $ 0,00 − aportes todavía no anotados en «Mis finanzas» $ 10.000,00 = $ 414.000,00');
    const par = { ...detalle, entradas_centavos: '4000000', devoluciones_centavos: '0', manual_negocio_centavos: '0', manual_negocio_cantidad: 2 };
    const parVer = verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '42400000', detalle: par });
    expect(parVer?.motivo).toBe('No se corrige sola porque hay cargas a mano en Capital que se compensan. Revisá esos movimientos.');
    expect(parVer?.texto).toContain('cargado a mano en Capital $ 0,00');
    const personal = { ...detalle, manual_negocio_centavos: '0', manual_negocio_cantidad: 0, manual_personal_centavos: '500000', manual_personal_cantidad: 1 };
    expect(verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '41400000', detalle: personal })?.motivo)
      .toBe('No se corrige sola porque hay $ 5.000,00 cargados a mano en «Mis finanzas». Revisá esos movimientos.');
  });
  test('préstamo y deuda usan sus palabras; sin causa conocida no inventa Capital', () => {
    const sinManual = { ...detalle, manual_negocio_centavos: '0', manual_negocio_cantidad: 0, entradas_centavos: '4000000', devoluciones_centavos: '0' };
    expect(verificarDetalleDescalce({ rol: 'prestamos_a_negocios', despues_centavos: '42400000', detalle: sinManual })).toMatchObject({
      texto: 'apertura $ 384.000,00 + préstamos $ 40.000,00 − devoluciones $ 0,00 = $ 424.000,00',
      motivo: 'No se corrige sola: la diferencia no tiene una explicación conocida. Revisá los movimientos de esa cuenta en los dos libros.',
    });
    expect(verificarDetalleDescalce({ rol: 'deudas_con_negocios', despues_centavos: '42400000', detalle: sinManual })?.texto).toContain('préstamos recibidos $ 40.000,00');
  });
  test('deuda con carga a mano usa «Préstamos y cuentas de socios» en el detalle y en el motivo', () => {
    const deuda = verificarDetalleDescalce({ rol: 'deudas_con_negocios', despues_centavos: '41900000', detalle });
    expect(deuda).toEqual({
      texto: 'apertura $ 384.000,00 + préstamos recibidos $ 40.000,00 − devoluciones $ 10.000,00 + cargado a mano en Préstamos y cuentas de socios $ 5.000,00 = $ 419.000,00',
      motivo: 'No se corrige sola porque hay $ 5.000,00 cargados a mano en Préstamos y cuentas de socios. Revisá esos movimientos.',
    });
    expect(deuda?.texto).not.toContain('en Cuentas de socios');
    expect(deuda?.motivo).not.toContain('en Cuentas de socios');
  });
  test('motivo con importe negativo: dice que resta, no «hay − $»', () => {
    const capital = { ...detalle, manual_negocio_centavos: '-500000' };
    const verCapital = verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '40900000', detalle: capital });
    expect(verCapital?.motivo).toBe('No se corrige sola porque hay cargas a mano en Capital que restan $ 5.000,00. Revisá esos movimientos.');
    expect(verCapital?.texto).toContain('− cargado a mano en Capital $ 5.000,00');
    const personal = { ...detalle, manual_negocio_centavos: '0', manual_negocio_cantidad: 0, manual_personal_centavos: '-500000', manual_personal_cantidad: 1 };
    expect(verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '41400000', detalle: personal })?.motivo)
      .toBe('No se corrige sola porque hay cargas a mano en «Mis finanzas» que restan $ 5.000,00. Revisá esos movimientos.');
  });
  test('dos razones juntas no repiten «hay» y se leen bien si una suma y otra resta', () => {
    const ambas = { ...detalle, manual_personal_centavos: '300000', manual_personal_cantidad: 1 };
    expect(verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '41900000', detalle: ambas })?.motivo)
      .toBe('No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital y $ 3.000,00 cargados a mano en «Mis finanzas». Revisá esos movimientos.');
    const sumaYResta = { ...detalle, manual_personal_centavos: '-300000', manual_personal_cantidad: 1 };
    expect(verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '41900000', detalle: sumaYResta })?.motivo)
      .toBe('No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital y cargas a mano en «Mis finanzas» que restan $ 3.000,00. Revisá esos movimientos.');
    const restaYSuma = { ...detalle, manual_negocio_centavos: '-500000', manual_personal_centavos: '300000', manual_personal_cantidad: 1 };
    expect(verificarDetalleDescalce({ rol: 'inversion_negocios', despues_centavos: '40900000', detalle: restaYSuma })?.motivo)
      .toBe('No se corrige sola porque hay cargas a mano en Capital que restan $ 5.000,00 y $ 3.000,00 cargados a mano en «Mis finanzas». Revisá esos movimientos.');
  });
  test('nota: solo las cuentas de causa C; con varias cuentas cada motivo nombra la suya', () => {
    const sinManual = { ...detalle, manual_negocio_centavos: '0', manual_negocio_cantidad: 0, devoluciones_centavos: '0' };
    const a: CuentaDescalce = { rol: 'prestamos_a_negocios', cuenta: 'Préstamo a Café Ejemplo', causa: 'A', despues_centavos: '42400000', detalle: sinManual };
    const c: CuentaDescalce = { rol: 'inversion_negocios', cuenta: 'Inversión en Café Ejemplo', causa: 'C', despues_centavos: '41900000', detalle };
    const mixta = notaDescalce([a, c], 'Mensaje de la base.');
    expect(mixta).toBe('«Inversión en Café Ejemplo»: No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital. Revisá esos movimientos.');
    expect(mixta).not.toContain('Préstamo a Café Ejemplo');
    expect(mixta).not.toContain('no tiene una explicación conocida');
    const otraC: CuentaDescalce = { rol: 'prestamos_a_negocios', cuenta: 'Préstamo a Café Ejemplo', causa: 'C', despues_centavos: '41700000',
      detalle: { ...detalle, manual_negocio_centavos: '300000', manual_negocio_cantidad: 1 } };
    expect(notaDescalce([c, otraC], 'Mensaje de la base.')).toBe(
      '«Inversión en Café Ejemplo»: No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital. Revisá esos movimientos. '
      + '«Préstamo a Café Ejemplo»: No se corrige sola porque hay $ 3.000,00 cargados a mano en Deudas con socios. Revisá esos movimientos.');
    expect(notaDescalce([c], 'Mensaje de la base.')).toBe('No se corrige sola porque hay $ 5.000,00 cargados a mano en Capital. Revisá esos movimientos.');
    expect(notaDescalce([{ ...c, despues_centavos: '41900001' }, otraC], 'Mensaje de la base.')).toBe('Mensaje de la base.');
  });
});


describe('#425 · chat de Mis finanzas solo en pesos', () => {
  const A = 'Por ahora, por chat solo se cargan movimientos en pesos y con cuentas en pesos. No armamos ninguna propuesta.';
  const B = 'No sabemos qué cuenta quisiste usar. Escribí el nombre completo de una cuenta en pesos. Las cuentas en dólares todavía no se pueden usar por chat.';

  const cta = (
    id: string, nombre: string, tipo: string, moneda: string,
    extra: { tipo_cuenta?: string | null; rol?: string | null } = {},
  ): OpcionCuentaChat => ({
    id, nombre, tipo, moneda, tipo_cuenta: extra.tipo_cuenta ?? null, rol: extra.rol ?? null,
  });

  const capturarError = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return error;
    }
    throw new Error('Se esperaba un rechazo del chat.');
  };

  const base = () => [
    cta('ef', 'Efectivo', 'activo', 'ARS', { rol: 'efectivo_personal' }),
    cta('bn', 'Banco Norte', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
    cta('sup', 'Súper y almacén', 'egreso', 'ARS'),
    cta('caja', 'Caja Ejemplo', 'activo', 'USD', { tipo_cuenta: 'bancos' }),
    cta('bn-usd', 'Banco Norte dólares', 'activo', 'USD', { tipo_cuenta: 'bancos' }),
  ];

  const rechazo = (texto: string, cuentas: readonly OpcionCuentaChat[], mensaje: string) => {
    expect(capturarError(() => interpretarTextoChatPersonal(texto, cuentas))).toMatchObject({ codigo: 'entrada', message: mensaje });
  };

  test('#425 caso 1 · cuenta en dólares nombrada sin decir «dólares»: avisa A y no propone', () => {
    rechazo('Gasté 10.000 en el súper con Caja Ejemplo', base(), A);
  });

  test('#425 caso 2 · texto con «dólares» aunque la cuenta nombrada sea en pesos: avisa A', () => {
    rechazo('Gasté 10.000 con Banco Norte en dólares', base(), A);
  });

  test('#425 caso 3 · importe en dólares sobre cuenta en pesos: avisa A y nunca arma $ 100', () => {
    for (const texto of [
      'Gasté US$ 100 en el súper con Banco Norte',
      'Gasté US$100 en el súper con Banco Norte',
      'Gasté U$ 100 en el súper con Banco Norte',
      'Gasté U$100 en el súper con Banco Norte',
      'Gasté U$$ 100 en el súper con Banco Norte',
      'Gasté US $100 en el súper con Banco Norte',
      'Gasté US $ 100 en el súper con Banco Norte',
      'Gasté 100 dólares en el súper con Banco Norte',
      'Gasté 100 dólar en el súper con Banco Norte',
      'Gasté 100 dolar en el súper con Banco Norte',
      'Gasté USD 100 en el súper con Banco Norte',
      'Gasté u$s 100 en el súper con Banco Norte',
      'Gasté u$d 100 en el súper con Banco Norte',
    ]) {
      rechazo(texto, base(), A);
    }
  });

  test('#425 caso 4 · pase que nombra una cuenta en pesos y otra en dólares: avisa A en ambos sentidos', () => {
    for (const texto of [
      'Pasé 10.000 de Banco Norte a Caja Ejemplo',
      'Pasé 10.000 de Caja Ejemplo a Banco Norte',
    ]) {
      rechazo(texto, base(), A);
    }
    const cortaEnDolares = [
      cta('bn', 'Banco Norte', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
      cta('sur', 'Caja Sur', 'activo', 'USD', { tipo_cuenta: 'bancos' }),
      cta('sup', 'Súper y almacén', 'egreso', 'ARS'),
    ];
    for (const texto of [
      'Pasé 10.000 de Banco Norte a Caja Sur',
      'Pasé 10.000 de Caja Sur a Banco Norte',
    ]) {
      rechazo(texto, cortaEnDolares, A);
    }
  });

  test('#425 caso 5 · pago de tarjeta cuando la única tarjeta es en dólares: avisa A', () => {
    const cuentas = [
      cta('ef', 'Efectivo', 'activo', 'ARS', { rol: 'efectivo_personal' }),
      cta('bn', 'Banco Norte', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
      cta('visa-usd', 'Visa Dólares', 'pasivo', 'USD', { tipo_cuenta: 'tarjetas_credito' }),
    ];
    rechazo('Pagué 10.000 la tarjeta desde Banco Norte', cuentas, A);
  });

  test('#425 caso 6 · empate entre una cuenta en pesos y una en dólares: avisa B', () => {
    const cuentas = [
      cta('ef', 'Efectivo', 'activo', 'ARS', { rol: 'efectivo_personal' }),
      cta('bn', 'Banco Norte', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
      cta('bs', 'Banco Sur', 'activo', 'USD', { tipo_cuenta: 'bancos' }),
      cta('sup', 'Súper y almacén', 'egreso', 'ARS'),
    ];
    rechazo('Gasté 10.000 con Banco', cuentas, B);
  });

  test('#425 caso 7 · cuenta en pesos con cuentas en dólares presentes: propuesta igual que hoy y empate en pesos por orden', () => {
    expect(interpretarTextoChatPersonal('Gasté 10.000 en el súper con Banco Norte', base())).toEqual({
      tipo_movimiento: 'gasto',
      monto_centavos: '1000000',
      cuenta_origen_id: 'bn',
      cuenta_destino_id: 'sup',
    });
    const empatePesos = [
      cta('ef', 'Efectivo', 'activo', 'ARS', { rol: 'efectivo_personal' }),
      cta('bn', 'Banco Norte', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
      cta('bs', 'Banco Sur', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
      cta('sup', 'Súper y almacén', 'egreso', 'ARS'),
    ];
    expect(interpretarTextoChatPersonal('Gasté 10.000 con Banco', empatePesos)).toMatchObject({
      tipo_movimiento: 'gasto', monto_centavos: '1000000', cuenta_origen_id: 'bn', cuenta_destino_id: 'sup',
    });
    expect(interpretarTextoChatPersonal('Gasté 10.000 con Banco', [
      empatePesos[0]!, empatePesos[2]!, empatePesos[1]!, empatePesos[3]!,
    ])).toMatchObject({ cuenta_origen_id: 'bs' });
  });

  test('#425 caso 8 · texto sin cuenta nombrada: igual que hoy y la cuenta por defecto es siempre en pesos', () => {
    const cuentas = [
      cta('caja', 'Caja Ejemplo', 'activo', 'USD', { tipo_cuenta: 'bancos' }),
      cta('bn', 'Banco Norte', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
      cta('ef', 'Efectivo', 'activo', 'ARS', { rol: 'efectivo_personal' }),
      cta('sup', 'Súper y almacén', 'egreso', 'ARS'),
    ];
    expect(interpretarTextoChatPersonal('Gasté 10.000 en el súper', cuentas)).toEqual({
      tipo_movimiento: 'gasto',
      monto_centavos: '1000000',
      cuenta_origen_id: 'ef',
      cuenta_destino_id: 'sup',
    });
    expect(interpretarTextoChatPersonal('Gasté 10.000 en el súper', [
      cuentas[0]!, cuentas[1]!, cuentas[3]!,
    ])).toMatchObject({ cuenta_origen_id: 'bn', cuenta_destino_id: 'sup' });
    rechazo('Gasté 10.000 en el súper', [cuentas[0]!, cuentas[3]!], A);
  });

  test('#425 · gasto que nombra una segunda cuenta en dólares: avisa A', () => {
    rechazo('Gasté 10.000 en el súper con Banco Norte y Caja Ejemplo', base(), A);
    const cortaEnDolares = [
      cta('ef', 'Efectivo', 'activo', 'ARS', { rol: 'efectivo_personal' }),
      cta('bn', 'Banco Norte', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
      cta('caja-usd', 'Caja USD', 'activo', 'USD', { tipo_cuenta: 'bancos' }),
      cta('sup', 'Súper y almacén', 'egreso', 'ARS'),
    ];
    rechazo('Gasté 10.000 en el súper con Banco Norte y Caja USD', cortaEnDolares, A);
  });

  test('#425 · los nombres de dólares no se disparan dentro de palabras más largas', () => {
    for (const texto of [
      'Gasté 10.000 en el súper con Banco Norte en el barrio Dolarizado',
      'Gasté 10.000 en el súper con Banco Norte en el club Usdorio',
    ]) {
      expect(interpretarTextoChatPersonal(texto, base())).toMatchObject({
        tipo_movimiento: 'gasto', monto_centavos: '1000000', cuenta_origen_id: 'bn', cuenta_destino_id: 'sup',
      });
    }
  });

  test('#425 · «otras» no suma puntaje parcial a una cuenta que no sea en pesos', () => {
    const cuentas = [
      cta('ef', 'Efectivo', 'activo', 'ARS', { rol: 'efectivo_personal' }),
      cta('otras-usd', 'Efectivo en otras monedas', 'activo', 'USD', { tipo_cuenta: 'bancos' }),
      cta('sup', 'Súper y almacén', 'egreso', 'ARS'),
    ];
    for (const texto of [
      'Gasté 10.000 en otras cosas',
      'Gasté 10.000 con nosotras',
    ]) {
      expect(interpretarTextoChatPersonal(texto, cuentas)).toEqual({
        tipo_movimiento: 'gasto',
        monto_centavos: '1000000',
        cuenta_origen_id: 'ef',
        cuenta_destino_id: 'sup',
      });
    }
    for (const texto of [
      'Gasté 10.000 con otras monedas',
      'Gasté 10.000 con Efectivo en otras monedas',
    ]) {
      rechazo(texto, cuentas, A);
    }
  });

  test('#425 · asegurarPropuestaChatEnPesos rechaza cualquier cuenta que no esté en pesos', () => {
    const propuesta = {
      tipo_movimiento: 'gasto' as const,
      monto_centavos: '1000000',
      cuenta_origen_id: 'bn',
      cuenta_destino_id: 'sup',
    };
    expect(() => asegurarPropuestaChatEnPesos(propuesta, base())).not.toThrow();
    for (const moneda of ['USD', 'EUR']) {
      const conOtra = [...base(), cta('otra', 'Cuenta Otra', 'activo', moneda)];
      expect(capturarError(() => asegurarPropuestaChatEnPesos({ ...propuesta, cuenta_origen_id: 'otra' }, conOtra)))
        .toMatchObject({ codigo: 'entrada', message: A });
      expect(capturarError(() => asegurarPropuestaChatEnPesos({ ...propuesta, cuenta_destino_id: 'otra' }, conOtra)))
        .toMatchObject({ codigo: 'entrada', message: A });
    }
    expect(capturarError(() => asegurarPropuestaChatEnPesos({ ...propuesta, cuenta_origen_id: 'no-existe' }, base())))
      .toMatchObject({ codigo: 'entrada', message: A });
  });
});

describe('#401-B · aviso de devolución limitada por apertura negativa', () => {
  test('estado 1: sin devolución disponible muestra lo puesto y que hoy no se puede pedir', () => {
    expect(evaluarAvisoDevolucionLimitada({
      inversionPuestaCentavos: '4000000', capitalAperturaCentavos: '-7000000',
      inversionNegocioCrudoCentavos: '-3000000', inversionPersonalSaldoCentavos: '4000000',
      devolucionPendienteCentavos: '0',
    })).toEqual({ puestos_centavos: '4000000', hasta_centavos: '0' });
  });
  test('estado 2 con propuesta pendiente: se suma de vuelta su propia devolución a lo puesto y al tope', () => {
    // Apertura −70.000 y aporte 100.000: Capital +30.000; el retiro pendiente de 50.000 tiene 30.000 de devolución.
    // Crudo = 30.000 − 30.000 = 0; puesta cruda = 0 − (−70.000); al sumar la devolución propia: puestos 100.000 y hasta 30.000.
    expect(evaluarAvisoDevolucionLimitada({
      inversionPuestaCentavos: '7000000', capitalAperturaCentavos: '-7000000',
      inversionNegocioCrudoCentavos: '0', inversionPersonalSaldoCentavos: '10000000',
      devolucionPendienteCentavos: '3000000',
    })).toEqual({ puestos_centavos: '10000000', hasta_centavos: '3000000' });
  });
  test('no suma la devolución sobre importes recortados a cero', () => {
    // Apertura −70.000, aporte 100.000, retiro pendiente con 30.000 de devolución y baja manual en Capital:
    // con 5.000 (Capital 25.000) el tope real es 25.000; con 35.000 o 75.000, el tope real es 0.
    const base = {
      capitalAperturaCentavos: '-7000000', inversionPersonalSaldoCentavos: '10000000',
      devolucionPendienteCentavos: '3000000',
    };
    expect(evaluarAvisoDevolucionLimitada({
      ...base, inversionPuestaCentavos: '6500000', inversionNegocioCrudoCentavos: '-500000',
    })).toEqual({ puestos_centavos: '9500000', hasta_centavos: '2500000' });
    expect(evaluarAvisoDevolucionLimitada({
      ...base, inversionPuestaCentavos: '3500000', inversionNegocioCrudoCentavos: '-3500000',
    })).toEqual({ puestos_centavos: '6500000', hasta_centavos: '0' });
    expect(evaluarAvisoDevolucionLimitada({
      ...base, inversionPuestaCentavos: '0', inversionNegocioCrudoCentavos: '-7500000',
    })).toEqual({ puestos_centavos: '2500000', hasta_centavos: '0' });
  });
  test('sin aviso si lo que limita es el saldo de la inversión en «Mis finanzas»', () => {
    expect(evaluarAvisoDevolucionLimitada({
      inversionPuestaCentavos: '7000000', capitalAperturaCentavos: '-7000000',
      inversionNegocioCrudoCentavos: '0', inversionPersonalSaldoCentavos: '2000000',
      devolucionPendienteCentavos: '3000000',
    })).toBeNull();
  });
  test('sin aviso si no queda nada puesto o el saldo personal negativo no deja disponible al negocio', () => {
    expect(evaluarAvisoDevolucionLimitada({
      inversionPuestaCentavos: '0', capitalAperturaCentavos: '-7000000',
      inversionNegocioCrudoCentavos: '-7000000', inversionPersonalSaldoCentavos: '10000000',
      devolucionPendienteCentavos: '0',
    })).toBeNull();
    expect(evaluarAvisoDevolucionLimitada({
      inversionPuestaCentavos: '7000000', capitalAperturaCentavos: '-7000000',
      inversionNegocioCrudoCentavos: '0', inversionPersonalSaldoCentavos: '-500000',
      devolucionPendienteCentavos: '3000000',
    })).toBeNull();
  });
  test('delNegocio 0 con saldo personal negativo: aviso con hasta 0', () => {
    expect(evaluarAvisoDevolucionLimitada({
      inversionPuestaCentavos: '0', capitalAperturaCentavos: '-7000000',
      inversionNegocioCrudoCentavos: '-3000000', inversionPersonalSaldoCentavos: '-500000',
      devolucionPendienteCentavos: '0',
    })).toEqual({ puestos_centavos: '4000000', hasta_centavos: '0' });
  });
  test('importes iguales de negocio y saldo personal (mayor que cero o cero) con aviso', () => {
    expect(evaluarAvisoDevolucionLimitada({
      inversionPuestaCentavos: '7000000', capitalAperturaCentavos: '-7000000',
      inversionNegocioCrudoCentavos: '0', inversionPersonalSaldoCentavos: '1000000',
      devolucionPendienteCentavos: '1000000',
    })).toEqual({ puestos_centavos: '8000000', hasta_centavos: '1000000' });
    expect(evaluarAvisoDevolucionLimitada({
      inversionPuestaCentavos: '0', capitalAperturaCentavos: '-7000000',
      inversionNegocioCrudoCentavos: '-1000000', inversionPersonalSaldoCentavos: '0',
      devolucionPendienteCentavos: '0',
    })).toEqual({ puestos_centavos: '6000000', hasta_centavos: '0' });
  });
  test('sin aviso si la apertura no es negativa o si lo disponible cubre todo lo puesto', () => {
    expect(evaluarAvisoDevolucionLimitada({
      inversionPuestaCentavos: null, capitalAperturaCentavos: '-7000000',
      inversionNegocioCrudoCentavos: '10000000', inversionPersonalSaldoCentavos: '10000000',
      devolucionPendienteCentavos: '3000000',
    })).toBeNull();
    expect(evaluarAvisoDevolucionLimitada({
      inversionPuestaCentavos: '10000000', capitalAperturaCentavos: '0',
      inversionNegocioCrudoCentavos: '10000000', inversionPersonalSaldoCentavos: '10000000',
      devolucionPendienteCentavos: '0',
    })).toBeNull();
  });
});


describe('#432 · chat de Mis finanzas: pases entre cuentas propias', () => {
  const A = 'Por ahora, por chat solo se cargan movimientos en pesos y con cuentas en pesos. No armamos ninguna propuesta.';
  const SENTIDO = 'Es un pase entre tus cuentas, pero no sabemos de cuál sale y a cuál entra. Escribí «Pasé 10.000 de [cuenta de salida] a [cuenta de entrada]», con el nombre completo de las dos. No armamos ninguna propuesta.';
  const MISMA = 'El pase tiene que ser entre dos cuentas distintas. No armamos ninguna propuesta.';
  const NEGOCIO = 'Mover plata entre vos y el negocio no es un pase: es un aporte o un retiro. Se carga desde el negocio, no por este chat. No armamos ninguna propuesta.';
  const TARJETA = 'Eso es un pago de tarjeta. Escribí «Pagué 10.000 de [tarjeta] desde [cuenta]». No armamos ninguna propuesta.';
  const INVERSION = 'Eso no es un pase entre tus cuentas de plata y por chat no se puede cargar. No armamos ninguna propuesta.';

  const cta = (
    id: string, nombre: string, tipo: string, moneda: string,
    extra: { tipo_cuenta?: string | null; rol?: string | null } = {},
  ): OpcionCuentaChat => ({
    id, nombre, tipo, moneda, tipo_cuenta: extra.tipo_cuenta ?? null, rol: extra.rol ?? null,
  });

  const base = (): OpcionCuentaChat[] => [
    cta('ef', 'Efectivo', 'activo', 'ARS', { rol: 'efectivo_personal' }),
    cta('bn', 'Banco Norte', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
    cta('mp', 'Mercado Pago', 'activo', 'ARS', { tipo_cuenta: 'billetera_personal' }),
    cta('vis', 'Visa Banco Norte', 'pasivo', 'ARS', { tipo_cuenta: 'tarjetas_credito' }),
    cta('inv', 'Inversión', 'activo', 'ARS', { tipo_cuenta: 'inversiones' }),
    cta('pres', 'Préstamo personal', 'pasivo', 'ARS', { tipo_cuenta: 'prestamo_personal' }),
    cta('sup', 'Súper y almacén', 'egreso', 'ARS'),
    cta('otros', 'Otros gastos', 'egreso', 'ARS'),
    cta('alq', 'Alquiler', 'egreso', 'ARS'),
    cta('sueldo', 'Sueldo', 'ingreso', 'ARS', { rol: 'ing_sueldo' }),
    cta('caja', 'Caja Ejemplo', 'activo', 'USD', { tipo_cuenta: 'bancos' }),
    cta('bnusd', 'Banco Norte dólares', 'activo', 'USD', { tipo_cuenta: 'bancos' }),
  ];

  const tabla = (): OpcionCuentaChat[] => [
    cta('ef', 'Efectivo', 'activo', 'ARS', { rol: 'efectivo_personal' }),
    cta('bn', 'Banco Norte', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
    cta('mp', 'Mercado Pago', 'activo', 'ARS', { tipo_cuenta: 'billetera_personal' }),
    cta('vis', 'Visa Banco Norte', 'pasivo', 'ARS', { tipo_cuenta: 'tarjetas_credito' }),
    cta('sup', 'Súper y almacén', 'egreso', 'ARS'),
    cta('otros', 'Otros gastos', 'egreso', 'ARS'),
    cta('alq', 'Alquiler', 'egreso', 'ARS'),
  ];

  const conDosTarjetas = (): OpcionCuentaChat[] => [
    ...tabla(),
    cta('mc', 'Mastercard Sierra', 'pasivo', 'ARS', { tipo_cuenta: 'tarjetas_credito' }),
  ];

  const capturarError = (fn: () => unknown) => {
    try {
      fn();
    } catch (error) {
      return error;
    }
    throw new Error('Se esperaba un rechazo del chat.');
  };
  const rechazo = (texto: string, mensaje: string, cuentas = base(), negocios: string[] = []) => {
    expect(capturarError(() => interpretarTextoChatPersonal(texto, cuentas, negocios))).toMatchObject({ codigo: 'entrada', message: mensaje });
  };

  test('#432 · pase claro: pasé, saqué del cajero y deposité proponen transferencia con origen y destino correctos', () => {
    expect(interpretarTextoChatPersonal('Pasé 10.000 de Banco Norte a Efectivo', base())).toEqual({
      tipo_movimiento: 'transferencia', monto_centavos: '1000000', cuenta_origen_id: 'bn', cuenta_destino_id: 'ef',
    });
    expect(interpretarTextoChatPersonal('Saqué 10.000 del cajero de Banco Norte', base())).toEqual({
      tipo_movimiento: 'transferencia', monto_centavos: '1000000', cuenta_origen_id: 'bn', cuenta_destino_id: 'ef',
    });
    expect(interpretarTextoChatPersonal('Deposité 10.000 en Banco Norte', base())).toEqual({
      tipo_movimiento: 'transferencia', monto_centavos: '1000000', cuenta_origen_id: 'ef', cuenta_destino_id: 'bn',
    });
    expect(interpretarTextoChatPersonal('Transferí 10.000 desde Banco Norte hacia Efectivo', base())).toEqual({
      tipo_movimiento: 'transferencia', monto_centavos: '1000000', cuenta_origen_id: 'bn', cuenta_destino_id: 'ef',
    });
    const conCajaDeAhorro = [
      ...base(),
      cta('cda', 'Caja de Ahorro', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
    ];
    expect(interpretarTextoChatPersonal('Moví 10.000 de Caja de Ahorro a Banco Norte', conCajaDeAhorro)).toEqual({
      tipo_movimiento: 'transferencia', monto_centavos: '1000000', cuenta_origen_id: 'cda', cuenta_destino_id: 'bn',
    });
  });

  test('#432 · casos dudosos: sentido faltante, destino no reconocido, sin conectores o empate avisan y no proponen', () => {
    for (const texto of [
      'Pasé 10.000 a Efectivo',
      'Pasé 10.000 al ahorro',
      'Pasé 10.000 Banco Norte Efectivo',
      'Pasé 10.000 de Banco Norte',
    ]) {
      rechazo(texto, SENTIDO);
    }
    const dosBancos = [
      cta('ef', 'Efectivo', 'activo', 'ARS', { rol: 'efectivo_personal' }),
      cta('bn', 'Banco Norte', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
      cta('bs', 'Banco Sur', 'activo', 'ARS', { tipo_cuenta: 'bancos' }),
    ];
    rechazo('Pasé 10.000 de Banco a Efectivo', SENTIDO, dosBancos);
  });

  test('#432 · misma cuenta, negocio, tarjeta, inversión o préstamo y dólares avisan con su texto exacto', () => {
    rechazo('Pasé 10.000 de Banco Norte a Banco Norte', MISMA);
    rechazo('Pasé 10.000 de Efectivo a Efectivo', MISMA);
    rechazo('Pasé 10.000 al negocio', NEGOCIO);
    rechazo('Pasé 10.000 de Banco Norte a Café Ejemplo', NEGOCIO, base(), ['Café Ejemplo']);
    rechazo('Pasé 10.000 a la Visa desde Banco Norte', TARJETA);
    rechazo('Pasé 10.000 a la tarjeta desde Banco Norte', TARJETA);
    rechazo('Pasé 10.000 a mi inversión desde Banco Norte', INVERSION);
    rechazo('Pasé 10.000 a mi préstamo desde Banco Norte', INVERSION);
    rechazo('Pasé 10.000 de Banco Norte a Caja Ejemplo', A);
    rechazo('Pasé 10.000 de Caja Ejemplo a Banco Norte', A);
    rechazo('Pasé 10.000 de Banco Norte a Caja Ejemplo en dólares', A);
  });

  test('#432 · lo que no es pase sigue igual: gasto por transferencia, tercero, pago de tarjeta e ingreso', () => {
    expect(interpretarTextoChatPersonal('Gasté 10.000 en el súper por transferencia con Banco Norte', base())).toEqual({
      tipo_movimiento: 'gasto', monto_centavos: '1000000', cuenta_origen_id: 'bn', cuenta_destino_id: 'sup',
    });
    expect(interpretarTextoChatPersonal('Transferí 10.000 a Juan desde Banco Norte', base())).toMatchObject({
      tipo_movimiento: 'gasto', monto_centavos: '1000000', cuenta_origen_id: 'bn', cuenta_destino_id: 'otros',
    });
    expect(interpretarTextoChatPersonal('Pagué 80.000 la Visa desde Banco Norte', base())).toEqual({
      tipo_movimiento: 'pago_tarjeta', monto_centavos: '8000000', cuenta_origen_id: 'bn', cuenta_destino_id: 'vis',
    });
    expect(interpretarTextoChatPersonal('Cobré 500.000 de sueldo en Banco Norte', base())).toEqual({
      tipo_movimiento: 'ingreso', monto_centavos: '50000000', cuenta_origen_id: 'sueldo', cuenta_destino_id: 'bn',
    });
    expect(interpretarTextoChatPersonal('Me transfirieron 10.000', base())).toMatchObject({
      tipo_movimiento: 'gasto', cuenta_origen_id: 'ef', cuenta_destino_id: 'otros',
    });
  });

  const paseTabla = (texto: string, origen: string, destino: string, cuentas = tabla(), negocios: string[] = []) => {
    expect(interpretarTextoChatPersonal(texto, cuentas, negocios)).toEqual({
      tipo_movimiento: 'transferencia', monto_centavos: '1000000', cuenta_origen_id: origen, cuenta_destino_id: destino,
    });
  };
  const gastoTabla = (texto: string, origen: string, destino: string, cuentas = tabla(), negocios: string[] = []) => {
    expect(interpretarTextoChatPersonal(texto, cuentas, negocios)).toEqual({
      tipo_movimiento: 'gasto', monto_centavos: '1000000', cuenta_origen_id: origen, cuenta_destino_id: destino,
    });
  };

  test('#432 · tabla Experto 1a · Retiré de Mercado Pago a Banco Norte', () => {
    paseTabla('Retiré 10.000 de Mercado Pago a Banco Norte', 'mp', 'bn');
  });

  test('#432 · tabla Experto 1b · Saqué de Banco Norte a Mercado Pago', () => {
    paseTabla('Saqué 10.000 de Banco Norte a Mercado Pago', 'bn', 'mp');
  });

  test('#432 · tabla Experto 1c · Deposité de Mercado Pago en Banco Norte', () => {
    paseTabla('Deposité 10.000 de Mercado Pago en Banco Norte', 'mp', 'bn');
  });

  test('#432 · tabla Experto 1d · Deposité de Juan en Banco Norte avisa sentido', () => {
    rechazo('Deposité 10.000 de Juan en Banco Norte', SENTIDO, tabla());
  });

  test('#432 · tabla Experto 2a · Transferí a Juan con Mercado Pago', () => {
    gastoTabla('Transferí 10.000 a Juan con Mercado Pago', 'mp', 'otros');
  });

  test('#432 · tabla Experto 2b · Transferí a Juan por Mercado Pago', () => {
    gastoTabla('Transferí 10.000 a Juan por Mercado Pago', 'mp', 'otros');
  });

  test('#432 · tabla Experto 2c · Mandé en efectivo a Juan', () => {
    gastoTabla('Mandé 10.000 en efectivo a Juan', 'ef', 'otros');
  });

  test('#432 · tabla Experto 2d · Transferí de alquiler desde Banco Norte', () => {
    gastoTabla('Transferí 10.000 de alquiler desde Banco Norte', 'bn', 'alq');
  });

  test('#432 · tabla Experto 3a · negocio Norte no bloquea Banco Norte', () => {
    paseTabla('Pasé 10.000 de Mercado Pago a Banco Norte', 'mp', 'bn', tabla(), ['Norte']);
  });

  test('#432 · tabla Experto 3b · Pasé de Banco Norte a Norte avisa negocio', () => {
    rechazo('Pasé 10.000 de Banco Norte a Norte', NEGOCIO, tabla(), ['Norte']);
  });

  test('#432 · tabla Experto 4a · Pasé a Banco Sur avisa sentido con y sin Visa', () => {
    const sinVisa = tabla().filter((c) => c.id !== 'vis');
    for (const cuentas of [tabla(), sinVisa]) {
      rechazo('Pasé 10.000 de Efectivo a Banco Sur', SENTIDO, cuentas);
    }
  });

  test('#432 · tabla Experto 4b · Saqué del Banco Sur avisa sentido con y sin Visa', () => {
    const sinVisa = tabla().filter((c) => c.id !== 'vis');
    for (const cuentas of [tabla(), sinVisa]) {
      rechazo('Saqué 10.000 del Banco Sur', SENTIDO, cuentas);
    }
  });

  test('#432 · tabla Experto 4c · Saqué del banco: un banco resuelve, dos avisan sentido', () => {
    paseTabla('Saqué 10.000 del banco', 'bn', 'ef');
    const dosBancos = [...tabla(), cta('bs', 'Banco Sur', 'activo', 'ARS', { tipo_cuenta: 'bancos' })];
    rechazo('Saqué 10.000 del banco', SENTIDO, dosBancos);
  });

  test('#432 · tabla Experto 5a · Pasé desde Mercado Pago a Banco Norte', () => {
    paseTabla('Pasé 10.000 desde Mercado Pago a Banco Norte', 'mp', 'bn');
  });

  test('#432 · tabla Experto 5b · Transferí desde Mercado Pago a Banco Norte', () => {
    paseTabla('Transferí 10.000 desde Mercado Pago a Banco Norte', 'mp', 'bn');
  });

  test('#432 · tabla Experto 5c · Transferí a Banco Norte con Mercado Pago', () => {
    paseTabla('Transferí 10.000 a Banco Norte con Mercado Pago', 'mp', 'bn');
  });

  test('#432 · tabla Experto 6a · Deposité a Juan en Banco Norte es gasto desde Efectivo', () => {
    gastoTabla('Deposité 10.000 a Juan en Banco Norte', 'ef', 'otros');
  });

  test('#432 · tabla Experto 6b · Saqué solo avisa sentido', () => {
    rechazo('Saqué 10.000', SENTIDO, tabla());
  });

  test('#432 · tabla Experto 6c · Deposité solo avisa sentido', () => {
    rechazo('Deposité 10.000', SENTIDO, tabla());
  });

  test('#432 · frases extra de pases: sentido, terceros, conceptos y cajero', () => {
    rechazo('Saqué 10.000 a Banco Norte', SENTIDO, tabla());
    rechazo('Saqué 10.000 de Banco Norte a Banco Sur', SENTIDO, tabla());
    rechazo('Pasé 10.000 de Efectivo a Banco Provincia', SENTIDO, tabla());
    gastoTabla('Pasé 10.000 de Banco Norte a Mercado Libre', 'bn', 'otros');
    gastoTabla('Pasé 10.000 de Efectivo a Mercado Libre', 'ef', 'otros');
    gastoTabla('Mandé 10.000 a mamá con Banco Norte', 'bn', 'otros');
    gastoTabla('Transferí 10.000 de expensas con Banco Norte', 'bn', 'otros');
    gastoTabla('Transferí 10.000 para Juan desde Banco Norte', 'bn', 'otros');
    gastoTabla('Saqué entradas 10.000 con Mercado Pago', 'mp', 'otros');
    gastoTabla('Saqué pasajes 10.000 con Banco Norte', 'bn', 'otros');
    paseTabla('Saqué 10.000 del cajero de Banco Norte', 'bn', 'ef');
  });

  test('#432 · reglas A1 · pase con «pesos» de por medio', () => {
    paseTabla('Pasé 10.000 pesos de Banco Norte a Mercado Pago', 'bn', 'mp');
  });

  test('#432 · reglas A2 · pase con «plata» y monto al final', () => {
    paseTabla('Pasé plata de Banco Norte a Mercado Pago, 10.000', 'bn', 'mp');
  });

  test('#432 · reglas A3 · pase con «Ayer» delante', () => {
    paseTabla('Ayer pasé 10.000 de Banco Norte a Mercado Pago', 'bn', 'mp');
  });

  test('#432 · reglas A4 · dos puntas propias más tramo ajeno para pagar: avisa sentido', () => {
    rechazo('Pasé 10.000 de Banco Norte a Mercado Pago para pagar el alquiler', SENTIDO, tabla());
  });

  test('#432 · reglas A5 · dos puntas propias más tramo ajeno de Juan: avisa sentido', () => {
    rechazo('Pasé 10.000 de Banco Norte a Mercado Pago de Juan', SENTIDO, tabla());
  });

  test('#432 · reglas B1 · «Hoy» delante del saque', () => {
    paseTabla('Hoy saqué 10.000 de Banco Norte', 'bn', 'ef');
  });

  test('#432 · reglas B2 · saque con «pesos» de por medio', () => {
    paseTabla('Saqué 10.000 pesos de Banco Norte', 'bn', 'ef');
  });

  test('#432 · reglas B3 · depósito con «pesos» de por medio', () => {
    paseTabla('Deposité 10.000 pesos en Banco Norte', 'ef', 'bn');
  });

  test('#432 · reglas B4 · «Ayer saqué» sin punta avisa sentido', () => {
    rechazo('Ayer saqué 10.000', SENTIDO, tabla());
  });

  test('#432 · reglas B5 · relleno horario al final del tramo no cae a gasto', () => {
    paseTabla('Saqué 10.000 de Banco Norte a la mañana', 'bn', 'ef');
  });

  test('#432 · reglas C1 · alias MP en pase', () => {
    paseTabla('Pasé 10.000 de MP a Banco Norte', 'mp', 'bn');
  });

  test('#432 · reglas C2 · alias mercadopago en pase', () => {
    paseTabla('Pasé 10.000 de mercadopago a Banco Norte', 'mp', 'bn');
  });

  test('#432 · reglas C3 · alias MP en tercero con', () => {
    gastoTabla('Transferí 10.000 a Juan con MP', 'mp', 'otros');
  });

  test('#432 · reglas C4 · alias MP en gasto con pago y tercero, nunca pago de tarjeta', () => {
    expect(interpretarTextoChatPersonal('Pagué 5.000 a Juan con MP', tabla())).toEqual({
      tipo_movimiento: 'gasto', monto_centavos: '500000', cuenta_origen_id: 'mp', cuenta_destino_id: 'otros',
    });
  });

  test('#432 · reglas D1 · saqué en efectivo de un banco: destino Efectivo', () => {
    paseTabla('Saqué 10.000 en efectivo de Banco Norte', 'bn', 'ef');
  });

  test('#432 · reglas D2 · retiré en efectivo del banco único: destino Efectivo', () => {
    paseTabla('Retiré 10.000 en efectivo del banco', 'bn', 'ef');
  });

  test('#432 · reglas D3 · saqué en efectivo solo avisa sentido', () => {
    rechazo('Saqué 10.000 en efectivo', SENTIDO, tabla());
  });

  test('#432 · reglas D4 · deposité en efectivo en Banco Norte queda como estaba', () => {
    paseTabla('Deposité 10.000 en efectivo en Banco Norte', 'ef', 'bn');
  });

  test('#432 · reglas E1 · mi cuenta de una cuenta propia nombra esa cuenta', () => {
    paseTabla('Pasé 10.000 de mi cuenta de Banco Norte a mi cuenta de Mercado Pago', 'bn', 'mp');
  });

  test('#432 · reglas E2 · la cuenta de Juan sigue avisando sentido', () => {
    rechazo('Transferí 10.000 a la cuenta de Juan desde Banco Norte', SENTIDO, tabla());
  });

  test('#432 · reglas F1 · sustantivo transferencia con dos puntas propias arma pase', () => {
    paseTabla('Transferencia de 10.000 de Banco Norte a Mercado Pago', 'bn', 'mp');
  });

  test('#432 · reglas F2 · transferí entre dos cuentas propias avisa sentido', () => {
    rechazo('Transferí 10.000 entre Banco Norte y Mercado Pago', SENTIDO, tabla());
  });

  test('#432 · reglas F3 · sustantivo transferencia sin las dos puntas sigue como gasto', () => {
    gastoTabla('Transferencia de 10.000 a Juan desde Banco Norte', 'bn', 'otros');
  });

  test('#432 · ajuste 1a · Pasé al negocio por transferencia avisa negocio', () => {
    rechazo('Pasé 10.000 al negocio por transferencia', NEGOCIO, tabla());
  });

  test('#432 · ajuste 1b · Pasé a Café Ejemplo por transferencia avisa negocio', () => {
    rechazo('Pasé 10.000 a Café Ejemplo por transferencia desde Banco Norte', NEGOCIO, tabla(), ['Café Ejemplo']);
  });

  test('#432 · ajuste 1c · Pasé a Mercado Pago por transferencia avisa sentido', () => {
    rechazo('Pasé 10.000 a Mercado Pago por transferencia', SENTIDO, tabla());
  });

  test('#432 · ajuste 1d · Transferí a Banco Sur por transferencia avisa sentido', () => {
    rechazo('Transferí 10.000 de Banco Norte a Banco Sur por transferencia', SENTIDO, tabla());
  });

  test('#432 · ajuste 1e · Pasé a la Visa por transferencia avisa pago de tarjeta', () => {
    rechazo('Pasé 10.000 a la Visa por transferencia desde Banco Norte', TARJETA, tabla());
  });

  test('#432 · ajuste 1f · Pasé de Banco Norte a Mercado Pago por transferencia propone pase', () => {
    paseTabla('Pasé 10.000 de Banco Norte a Mercado Pago por transferencia', 'bn', 'mp');
  });

  test('#432 · ajuste 1g · Recibí por transferencia sigue siendo ingreso en Banco Norte', () => {
    expect(interpretarTextoChatPersonal('Recibí 10.000 por transferencia de Juan en Banco Norte', base())).toEqual({
      tipo_movimiento: 'ingreso', monto_centavos: '1000000', cuenta_origen_id: 'sueldo', cuenta_destino_id: 'bn',
    });
  });

  test('#432 · ajuste 2a · Transferí mi sueldo de Banco Norte a Mercado Pago propone pase', () => {
    paseTabla('Transferí mi sueldo de Banco Norte a Mercado Pago, 10.000', 'bn', 'mp');
  });

  test('#432 · ajuste 2b · Pasé del sueldo de Banco Norte a Mercado Pago propone pase', () => {
    paseTabla('Pasé 10.000 del sueldo de Banco Norte a Mercado Pago', 'bn', 'mp');
  });

  test('#432 · ajuste 2c · Saqué del sueldo de Banco Norte propone BN→Efectivo', () => {
    paseTabla('Saqué 10.000 del sueldo de Banco Norte', 'bn', 'ef');
  });

  test('#432 · ajuste 2d · Deposité de sueldo en Banco Norte avisa sentido', () => {
    rechazo('Deposité 10.000 de sueldo en Banco Norte', SENTIDO, tabla());
  });

  test('#432 · ajuste 2e · Cobré sueldo sigue siendo ingreso', () => {
    expect(interpretarTextoChatPersonal('Cobré 90.000 de sueldo en Banco Norte', base())).toEqual({
      tipo_movimiento: 'ingreso', monto_centavos: '9000000', cuenta_origen_id: 'sueldo', cuenta_destino_id: 'bn',
    });
  });

  test('#432 · ajuste 2f · Transferí de sueldo a un tercero queda sin pase posible y avisa sentido', () => {
    rechazo('Transferí 10.000 de sueldo a Juan desde Banco Norte', SENTIDO, tabla());
  });

  test('#432 · ajuste 3a · Saqué de la cuenta de Mercado Pago propone MP→Efectivo', () => {
    paseTabla('Saqué 10.000 de la cuenta de Mercado Pago', 'mp', 'ef');
  });

  test('#432 · tarjeta medio 1 · Transferí a Juan con la Visa da gasto con la Visa', () => {
    gastoTabla('Transferí 10.000 a Juan con la Visa', 'vis', 'otros');
  });

  test('#432 · tarjeta medio 2 · Pasé de alquiler a Juan con la Visa da gasto Alquiler con la Visa', () => {
    gastoTabla('Pasé 10.000 de alquiler a Juan con la Visa', 'vis', 'alq');
  });

  test('#432 · tarjeta medio 3 · Saqué en entradas con la Visa da gasto con la Visa', () => {
    gastoTabla('Saqué 10.000 en entradas con la Visa', 'vis', 'otros');
  });

  test('#432 · tarjeta medio 4 · Mandé de flores con la Visa da gasto con la Visa', () => {
    gastoTabla('Mandé 10.000 de flores con la Visa', 'vis', 'otros');
  });

  test('#432 · tarjeta medio 5 · Transferí a Juan con la tarjeta da gasto con la Visa única', () => {
    gastoTabla('Transferí 10.000 a Juan con la tarjeta', 'vis', 'otros');
  });

  test('#432 · tarjeta medio 6 · Pasé de alquiler a Juan con la tarjeta da gasto Alquiler con la Visa única', () => {
    gastoTabla('Pasé 10.000 de alquiler a Juan con la tarjeta', 'vis', 'alq');
  });

  test('#432 · tarjeta medio 7 · Saqué en entradas con la tarjeta da gasto con la Visa única', () => {
    gastoTabla('Saqué 10.000 en entradas con la tarjeta', 'vis', 'otros');
  });

  test('#432 · tarjeta medio 8 · Mandé de flores con la tarjeta da gasto con la Visa única', () => {
    gastoTabla('Mandé 10.000 de flores con la tarjeta', 'vis', 'otros');
  });

  test('#432 · tarjeta aviso 1 · Pasé de Banco Norte a la Visa sigue avisando tarjeta', () => {
    rechazo('Pasé 10.000 de Banco Norte a la Visa', TARJETA, tabla());
  });

  test('#432 · tarjeta aviso 2 · Pasé de la Visa a Mercado Pago sigue avisando tarjeta', () => {
    rechazo('Pasé 10.000 de la Visa a Mercado Pago', TARJETA, tabla());
  });

  test('#432 · tarjeta aviso 3 · Pasé a Mercado Pago con la Visa sigue avisando tarjeta', () => {
    rechazo('Pasé 10.000 a Mercado Pago con la Visa', TARJETA, tabla());
  });

  test('#432 · tarjeta aviso 4 · Transferí a la Visa con Banco Norte sigue avisando tarjeta', () => {
    rechazo('Transferí 10.000 a la Visa con Banco Norte', TARJETA, tabla());
  });

  test('#432 · tarjeta aviso 5a · Saqué con la Visa sin tercero ni concepto avisa tarjeta', () => {
    rechazo('Saqué 10.000 con la Visa', TARJETA, tabla());
  });

  test('#432 · tarjeta aviso 5b · Transferí con la Visa sin tercero ni concepto avisa tarjeta', () => {
    rechazo('Transferí 10.000 con la Visa', TARJETA, tabla());
  });

  test('#432 · tarjeta Visa 1 · Transferí a Juan con la tarjeta Visa da gasto con la Visa', () => {
    gastoTabla('Transferí 10.000 a Juan con la tarjeta Visa', 'vis', 'otros');
  });

  test('#432 · tarjeta Visa 2 · Pasé de alquiler a Juan con la tarjeta Visa da gasto Alquiler', () => {
    gastoTabla('Pasé 10.000 de alquiler a Juan con la tarjeta Visa', 'vis', 'alq');
  });

  test('#432 · tarjeta Visa 3 · Saqué en entradas con la tarjeta Visa da gasto con la Visa', () => {
    gastoTabla('Saqué 10.000 en entradas con la tarjeta Visa', 'vis', 'otros');
  });

  test('#432 · tarjeta Visa 4 · Mandé de flores con la tarjeta Visa da gasto con la Visa', () => {
    gastoTabla('Mandé 10.000 de flores con la tarjeta Visa', 'vis', 'otros');
  });

  test('#432 · tarjeta Visa 1b · Transferí a Juan con la tarjeta Visa con dos tarjetas cargadas', () => {
    gastoTabla('Transferí 10.000 a Juan con la tarjeta Visa', 'vis', 'otros', conDosTarjetas());
  });

  test('#432 · tarjeta Visa 2b · Pasé de alquiler a Juan con la tarjeta Visa con dos tarjetas cargadas', () => {
    gastoTabla('Pasé 10.000 de alquiler a Juan con la tarjeta Visa', 'vis', 'alq', conDosTarjetas());
  });

  test('#432 · tarjeta Visa 3b · Saqué en entradas con la tarjeta Visa con dos tarjetas cargadas', () => {
    gastoTabla('Saqué 10.000 en entradas con la tarjeta Visa', 'vis', 'otros', conDosTarjetas());
  });

  test('#432 · tarjeta Visa 4b · Mandé de flores con la tarjeta Visa con dos tarjetas cargadas', () => {
    gastoTabla('Mandé 10.000 de flores con la tarjeta Visa', 'vis', 'otros', conDosTarjetas());
  });

  test('#432 · tarjeta Visa aviso 1 · Pasé de Banco Norte a la tarjeta Visa avisa tarjeta', () => {
    rechazo('Pasé 10.000 de Banco Norte a la tarjeta Visa', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta Visa aviso 2 · Pasé a Mercado Pago con la tarjeta Visa avisa tarjeta', () => {
    rechazo('Pasé 10.000 a Mercado Pago con la tarjeta Visa', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta Visa aviso 3 · Transferí a Juan con la tarjeta con dos tarjetas avisa tarjeta', () => {
    rechazo('Transferí 10.000 a Juan con la tarjeta', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta debito 1 · Transferí a Juan con la tarjeta de débito avisa con una y dos tarjetas', () => {
    rechazo('Transferí 10.000 a Juan con la tarjeta de débito', TARJETA, tabla());
    rechazo('Transferí 10.000 a Juan con la tarjeta de débito', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta debito 2 · Saqué en entradas con la tarjeta de débito avisa con una y dos tarjetas', () => {
    rechazo('Saqué 10.000 en entradas con la tarjeta de débito', TARJETA, tabla());
    rechazo('Saqué 10.000 en entradas con la tarjeta de débito', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta debito 3 · Transferí a Juan con la tarjeta de mi hermano avisa con una y dos tarjetas', () => {
    rechazo('Transferí 10.000 a Juan con la tarjeta de mi hermano', TARJETA, tabla());
    rechazo('Transferí 10.000 a Juan con la tarjeta de mi hermano', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta debito 4 · Pasé de alquiler a Juan con la tarjeta del trabajo avisa con una y dos tarjetas', () => {
    rechazo('Pasé 10.000 de alquiler a Juan con la tarjeta del trabajo', TARJETA, tabla());
    rechazo('Pasé 10.000 de alquiler a Juan con la tarjeta del trabajo', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta debito 5 · Transferí con tarjeta de débito avisa con una y dos tarjetas', () => {
    rechazo('Transferí 10.000 a Juan con tarjeta de débito', TARJETA, tabla());
    rechazo('Transferí 10.000 a Juan con tarjeta de débito', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta debito 6 · Transferí con mi tarjeta de débito avisa con una y dos tarjetas', () => {
    rechazo('Transferí 10.000 a Juan con mi tarjeta de débito', TARJETA, tabla());
    rechazo('Transferí 10.000 a Juan con mi tarjeta de débito', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta debito 7 · Transferí por tarjeta de débito avisa con una y dos tarjetas', () => {
    rechazo('Transferí 10.000 a Juan por tarjeta de débito', TARJETA, tabla());
    rechazo('Transferí 10.000 a Juan por tarjeta de débito', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta debito 8 · Transferí con la tarjeta débito sin «de» avisa con una y dos tarjetas', () => {
    rechazo('Transferí 10.000 a Juan con la tarjeta débito', TARJETA, tabla());
    rechazo('Transferí 10.000 a Juan con la tarjeta débito', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta debito 9 · Transferí con la tarjeta de débito antes del importe y del tercero avisa', () => {
    rechazo('Transferí con la tarjeta de débito 10.000 a Juan', TARJETA, tabla());
    rechazo('Transferí con la tarjeta de débito 10.000 a Juan', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta debito 10 · Transferí con la tarjeta de mi hermano antes del tercero avisa', () => {
    rechazo('Transferí 10.000 con la tarjeta de mi hermano a Juan', TARJETA, tabla());
    rechazo('Transferí 10.000 con la tarjeta de mi hermano a Juan', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta credito 1 · Transferí a Juan con la tarjeta de crédito sigue gasto con la Visa única', () => {
    gastoTabla('Transferí 10.000 a Juan con la tarjeta de crédito', 'vis', 'otros');
  });

  test('#432 · tarjeta credito 2 · Pasé de alquiler a Juan con la tarjeta de crédito sigue gasto Alquiler', () => {
    gastoTabla('Pasé 10.000 de alquiler a Juan con la tarjeta de crédito', 'vis', 'alq');
  });

  test('#432 · tarjeta credito 3 · Saqué en entradas con la tarjeta de crédito sigue gasto con la Visa única', () => {
    gastoTabla('Saqué 10.000 en entradas con la tarjeta de crédito', 'vis', 'otros');
  });

  test('#432 · tarjeta credito 4 · Mandé de flores con la tarjeta de crédito sigue gasto con la Visa única', () => {
    gastoTabla('Mandé 10.000 de flores con la tarjeta de crédito', 'vis', 'otros');
  });

  test('#432 · tarjeta credito aviso · Con dos tarjetas, la tarjeta de crédito sigue avisando', () => {
    rechazo('Transferí 10.000 a Juan con la tarjeta de crédito', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta medio extra 1 · Transferí con la tarjeta a Juan da gasto con la Visa única', () => {
    gastoTabla('Transferí 10.000 con la tarjeta a Juan', 'vis', 'otros');
  });

  test('#432 · tarjeta medio extra 2 · Pasé de alquiler con la tarjeta a Juan conserva Alquiler', () => {
    gastoTabla('Pasé 10.000 de alquiler con la tarjeta a Juan', 'vis', 'alq');
  });

  test('#432 · tarjeta credito cadena 1 · crédito de mi hermano avisa con una y dos tarjetas', () => {
    rechazo('Transferí 10.000 a Juan con la tarjeta de crédito de mi hermano', TARJETA, tabla());
    rechazo('Transferí 10.000 a Juan con la tarjeta de crédito de mi hermano', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta credito cadena 2 · crédito del trabajo avisa con una y dos tarjetas', () => {
    rechazo('Transferí 10.000 a Juan con la tarjeta de crédito del trabajo', TARJETA, tabla());
    rechazo('Transferí 10.000 a Juan con la tarjeta de crédito del trabajo', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta generico · tarjeta del banco avisa con una y dos tarjetas', () => {
    rechazo('Transferí 10.000 a Juan con la tarjeta del banco', TARJETA, tabla());
    rechazo('Transferí 10.000 a Juan con la tarjeta del banco', TARJETA, conDosTarjetas());
  });

  test('#432 · tarjeta credito nombre 1 · crédito Visa da gasto con la Visa con una y dos tarjetas', () => {
    gastoTabla('Transferí 10.000 a Juan con la tarjeta de crédito Visa', 'vis', 'otros', tabla());
    gastoTabla('Transferí 10.000 a Juan con la tarjeta de crédito Visa', 'vis', 'otros', conDosTarjetas());
  });

  test('#432 · tarjeta credito nombre 2 · Visa de crédito sigue dando gasto con la Visa con una y dos tarjetas', () => {
    gastoTabla('Transferí 10.000 a Juan con la tarjeta Visa de crédito', 'vis', 'otros', tabla());
    gastoTabla('Transferí 10.000 a Juan con la tarjeta Visa de crédito', 'vis', 'otros', conDosTarjetas());
  });

  test('#432 · regresion gasto explicito 1 · Saqué de Banco Norte y pagué el súper vuelve a gasto', () => {
    gastoTabla('Saqué 10.000 de Banco Norte y pagué el súper', 'bn', 'sup');
  });

  test('#432 · regresion gasto explicito 2 · Transferí de Banco Norte y pagué el súper vuelve a gasto', () => {
    gastoTabla('Transferí 10.000 de Banco Norte y pagué el súper', 'bn', 'sup');
  });

  test('#432 · regresion gasto explicito 3 · Transferí a Mercado Pago y pagué el súper vuelve a gasto', () => {
    gastoTabla('Transferí 10.000 de Banco Norte a Mercado Pago y pagué el súper', 'mp', 'sup');
  });

  test('#432 · ajuste 3b · Transferí a la cuenta de Juan sigue avisando sentido', () => {
    rechazo('Transferí 10.000 a la cuenta de Juan desde Banco Norte', SENTIDO, tabla());
  });

  test('#432 · pago de tarjeta: Mercado Pago no es verbo y «banco» no nombra a la Visa', () => {
    expect(interpretarTextoChatPersonal('Pagué 80.000 la Visa desde Banco Norte', tabla())).toEqual({
      tipo_movimiento: 'pago_tarjeta', monto_centavos: '8000000', cuenta_origen_id: 'bn', cuenta_destino_id: 'vis',
    });
    expect(interpretarTextoChatPersonal('Pagué 80.000 la Visa desde Mercado Pago', tabla())).toEqual({
      tipo_movimiento: 'pago_tarjeta', monto_centavos: '8000000', cuenta_origen_id: 'mp', cuenta_destino_id: 'vis',
    });
  });

  test('#432 · guarda de servidor: transferencia exige cuentas de plata propia, en pesos, distintas y presentes', () => {
    const valida = {
      tipo_movimiento: 'transferencia' as const, monto_centavos: '1000000',
      cuenta_origen_id: 'bn', cuenta_destino_id: 'ef',
    };
    expect(() => asegurarPropuestaChatValida(valida, base())).not.toThrow();
    for (const invalida of [
      { ...valida, cuenta_origen_id: null },
      { ...valida, cuenta_destino_id: null },
      { ...valida, cuenta_origen_id: 'ef', cuenta_destino_id: 'ef' },
      { ...valida, cuenta_origen_id: 'vis' },
      { ...valida, cuenta_destino_id: 'inv' },
      { ...valida, cuenta_destino_id: 'pres' },
      { ...valida, cuenta_destino_id: 'no-existe' },
      { ...valida, cuenta_destino_id: 'caja' },
    ]) {
      expect(capturarError(() => asegurarPropuestaChatValida(invalida, base()))).toMatchObject({ codigo: 'entrada' });
    }
  });
});

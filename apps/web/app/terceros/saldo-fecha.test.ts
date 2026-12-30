// #492 · Cómo queda la cuenta y en qué fecha pasa a favor. Datos inventados, siempre en centavos enteros.
import { describe, expect, test } from 'vitest';
import { aFavorPorFecha, proyectarCajaAdmin, proyectarCuenta, type CuentaDeTercero } from './saldo-fecha';
import { avisoCajaAdmin } from './textos';

const cuenta = (rol: CuentaDeTercero['rol'], ...movimientos: [string, bigint][]): CuentaDeTercero => ({
  id: 'inventado', rol, nombre: 'Ejemplo', saldo_centavos: movimientos.reduce((suma, [, importe]) => suma + importe, 0n).toString(),
  movimientos: movimientos.map(([fecha, importe]) => ({ fecha, importe_centavos: importe.toString() })),
});

describe('aFavorPorFecha', () => {
  const coworking = cuenta('cliente', ['2026-11-12', 8400000n], ['2026-11-20', -3000000n], ['2026-11-26', 4640000n]);

  test('un cobro anterior a la primera venta queda a favor en su propia fecha', () => {
    expect(aFavorPorFecha(coworking, '2026-11-10', 2500000n)).toEqual({ fecha: '2026-11-10', monto: 2500000n });
    expect(aFavorPorFecha(coworking, '2026-11-01', 1n)).toEqual({ fecha: '2026-11-01', monto: 1n });
  });

  test('un cobro que alcanza en su fecha puede quedar a favor más adelante, con el cobro que ya estaba', () => {
    // 12/11: 84.000 − 60.000 = 24.000 de deuda; el cobro del 20/11 la deja 6.000 a favor.
    expect(aFavorPorFecha(coworking, '2026-11-12', 6000000n)).toEqual({ fecha: '2026-11-20', monto: 600000n });
    expect(aFavorPorFecha(coworking, '2026-11-12', 5400000n), 'justo en cero no es a favor').toBeNull();
  });

  test('entra al final de los movimientos de su fecha: con la fecha de la deuda, o después, no avisa', () => {
    expect(aFavorPorFecha(coworking, '2026-11-12', 2500000n)).toBeNull();
    expect(aFavorPorFecha(coworking, '2026-11-26', 10040000n)).toBeNull();
    expect(aFavorPorFecha(coworking, '2026-12-05', 10040000n)).toBeNull();
  });

  test('mira el cierre del día: un cobro cargado antes que la venta de ese mismo día no avisa', () => {
    // 20/11: el cobro deja 10.000 a favor a mitad del día y la venta lo cierra en 40.000 de deuda.
    const mismoDia = cuenta('cliente', ['2026-11-12', 5000000n], ['2026-11-20', -3000000n], ['2026-11-20', 5000000n], ['2026-11-26', 1000000n]);
    expect(aFavorPorFecha(mismoDia, '2026-11-12', 3000000n)).toBeNull();
    expect(aFavorPorFecha(mismoDia, '2026-11-12', 7500000n), 'el 12 ya cierra a favor').toEqual({ fecha: '2026-11-12', monto: 2500000n });
    const cierraAFavor = cuenta('cliente', ['2026-11-12', 5000000n], ['2026-11-20', -3000000n], ['2026-11-20', 500000n], ['2026-11-26', 1000000n]);
    expect(aFavorPorFecha(cierraAFavor, '2026-11-12', 3000000n), 'el monto es el del cierre').toEqual({ fecha: '2026-11-20', monto: 500000n });
  });

  test('si se pasa de la deuda, solo agrega algo cuando la cuenta ya queda a favor antes del último movimiento', () => {
    expect(aFavorPorFecha(coworking, '2026-11-30', 12000000n), 'ya lo dice el excedente').toBeNull();
    expect(aFavorPorFecha(coworking, '2026-11-26', 12000000n)).toBeNull();
    expect(aFavorPorFecha(coworking, '2026-11-20', 12000000n)).toEqual({ fecha: '2026-11-20', monto: 6600000n });
  });

  test('en proveedores la compra es haber y el pago debe: la misma regla con el signo cambiado', () => {
    const tostadero = cuenta('proveedor', ['2026-11-08', -15000000n], ['2026-11-15', 15000000n], ['2026-11-24', -9360000n]);
    expect(aFavorPorFecha(tostadero, '2026-11-05', 3360000n)).toEqual({ fecha: '2026-11-05', monto: 3360000n });
    expect(aFavorPorFecha(tostadero, '2026-11-08', 3360000n)).toEqual({ fecha: '2026-11-15', monto: 3360000n });
    expect(aFavorPorFecha(tostadero, '2026-11-24', 3360000n)).toBeNull();
  });

  test('sin fecha, sin importe o sin movimientos no hay nada que avisar', () => {
    expect(aFavorPorFecha(coworking, '', 100n)).toBeNull();
    expect(aFavorPorFecha(coworking, '2026-11-01', 0n)).toBeNull();
    expect(aFavorPorFecha(cuenta('cliente'), '2026-11-01', 100n)).toBeNull();
  });
});

describe('proyectarCajaAdmin', () => {
  const caja = {
    saldo_centavos: '1820000',
    saldos_diarios: [
      { fecha: '2026-11-05', saldo_centavos: '10000000' },
      { fecha: '2026-11-13', saldo_centavos: '6320000' },
      { fecha: '2026-11-26', saldo_centavos: '1820000' },
    ],
  };

  test('un pago resta y un cobro suma, todo en centavos enteros', () => {
    expect(proyectarCajaAdmin(caja, 'pago', '2026-11-27', 3000000n)).toEqual({
      actual: 1820000n, movimiento: -3000000n, queda: -1180000n,
      primerDiaNegativo: { fecha: '2026-11-27', saldo: -1180000n },
    });
    expect(proyectarCajaAdmin(caja, 'cobro', '2026-11-27', 3000000n)).toEqual({
      actual: 1820000n, movimiento: 3000000n, queda: 4820000n,
      primerDiaNegativo: null,
    });
  });

  test('avisa un día intermedio en negativo aunque el último termine en positivo', () => {
    const conFinal = {
      saldo_centavos: '3320000',
      saldos_diarios: [
        ...caja.saldos_diarios,
        { fecha: '2026-11-30', saldo_centavos: '3320000' },
      ],
    };
    const r = proyectarCajaAdmin({ ...conFinal, saldo_centavos: '6320000', saldos_diarios: conFinal.saldos_diarios.map((d) => (
      d.fecha === '2026-11-30' ? { ...d, saldo_centavos: '6320000' } : d
    )) }, 'pago', '2026-11-27', 3000000n);
    expect(r.queda).toBe(3320000n);
    expect(r.primerDiaNegativo).toEqual({ fecha: '2026-11-27', saldo: -1180000n });
  });

  test('dos movimientos el mismo día miran el cierre: si queda en cero o más, no avisa', () => {
    const mismoDia = {
      saldo_centavos: '6000000',
      saldos_diarios: [{ fecha: '2026-11-26', saldo_centavos: '4000000' }, { fecha: '2026-11-27', saldo_centavos: '6000000' }],
    };
    const r = proyectarCajaAdmin(mismoDia, 'pago', '2026-11-27', 6000000n);
    expect(r.queda).toBe(0n);
    expect(r.primerDiaNegativo).toBeNull();
  });

  test('un negativo anterior a la fecha elegida no avisa, en cobros ni en pagos', () => {
    const vieja = {
      saldo_centavos: '5000000',
      saldos_diarios: [
        { fecha: '2026-10-05', saldo_centavos: '-1000000' },
        { fecha: '2026-10-06', saldo_centavos: '5000000' },
      ],
    };
    expect(proyectarCajaAdmin(vieja, 'cobro', '2026-11-27', 100000n).primerDiaNegativo).toBeNull();
    expect(proyectarCajaAdmin(vieja, 'pago', '2026-11-27', 100000n).primerDiaNegativo).toBeNull();
  });

  test('un pago que deja negativo el mes siguiente nombra ese mes', () => {
    const diciembre = {
      saldo_centavos: '1000000',
      saldos_diarios: [
        { fecha: '2026-11-05', saldo_centavos: '5000000' },
        { fecha: '2026-12-03', saldo_centavos: '1000000' },
      ],
    };
    const r = proyectarCajaAdmin(diciembre, 'pago', '2026-11-27', 3000000n);
    expect(r.primerDiaNegativo).toEqual({ fecha: '2026-12-03', saldo: -2000000n });
    expect(avisoCajaAdmin(r.primerDiaNegativo!.fecha, r.primerDiaNegativo!.saldo)).toContain('diciembre no se cierra');
  });

  test('un cobro que no alcanza y deja negativo un día posterior avisa', () => {
    const noAlcanza = {
      saldo_centavos: '-500000',
      saldos_diarios: [
        { fecha: '2026-11-05', saldo_centavos: '5000000' },
        { fecha: '2026-12-03', saldo_centavos: '-500000' },
      ],
    };
    const r = proyectarCajaAdmin(noAlcanza, 'cobro', '2026-11-27', 300000n);
    expect(r.primerDiaNegativo).toEqual({ fecha: '2026-12-03', saldo: -200000n });
    expect(avisoCajaAdmin(r.primerDiaNegativo!.fecha, r.primerDiaNegativo!.saldo)).toContain('diciembre no se cierra');
  });

  test('sin importe o con fecha inválida no proyecta aviso y conserva el saldo', () => {
    expect(proyectarCajaAdmin(caja, 'pago', '2026-11-27', 0n)).toMatchObject({ queda: 1820000n, primerDiaNegativo: null });
    expect(proyectarCajaAdmin(caja, 'pago', '', 3000000n)).toMatchObject({ queda: 1820000n, primerDiaNegativo: null });
  });

  test('importes más grandes que un decimal exacto no pierden centavos', () => {
    const grande = { saldo_centavos: '900719925474099301', saldos_diarios: [{ fecha: '2026-11-01', saldo_centavos: '900719925474099301' }] };
    expect(proyectarCajaAdmin(grande, 'pago', '2026-11-02', 900719925474099300n).queda).toBe(1n);
  });
});

describe('proyectarCuenta', () => {
  const debe = cuenta('cliente', ['2026-11-12', 10040000n]);
  const favor = cuenta('proveedor', ['2026-11-12', 1960000n]);

  test('cobro y pago: parcial, justo y con excedente', () => {
    expect(proyectarCuenta(debe, 'cobro', 2500000n)).toEqual({ actual: 10040000n, queda: 7540000n, excedente: 0n });
    expect(proyectarCuenta(debe, 'cobro', 10040000n)).toEqual({ actual: 10040000n, queda: 0n, excedente: 0n });
    expect(proyectarCuenta(debe, 'cobro', 12000000n)).toEqual({ actual: 10040000n, queda: -1960000n, excedente: 1960000n });
    expect(proyectarCuenta(cuenta('proveedor', ['2026-11-24', -9360000n]), 'pago', 3360000n)).toEqual({ actual: 9360000n, queda: 6000000n, excedente: 0n });
  });

  test('sin deuda, todo el importe es excedente; el saldo a favor anterior se suma aparte', () => {
    expect(proyectarCuenta(cuenta('cliente'), 'cobro', 500n)).toEqual({ actual: 0n, queda: -500n, excedente: 500n });
    expect(proyectarCuenta(favor, 'pago', 40000n)).toEqual({ actual: -1960000n, queda: -2000000n, excedente: 40000n });
  });

  test('una compra sin pagar descuenta el saldo a favor: alcanza, no alcanza y justo', () => {
    expect(proyectarCuenta(favor, 'compra_sin_pagar', 960000n).queda).toBe(-1000000n);
    expect(proyectarCuenta(favor, 'compra_sin_pagar', 2960000n).queda).toBe(1000000n);
    expect(proyectarCuenta(favor, 'compra_sin_pagar', 1960000n)).toEqual({ actual: -1960000n, queda: 0n, excedente: 0n });
  });

  test('importes más grandes que un decimal exacto no pierden centavos', () => {
    expect(proyectarCuenta(cuenta('cliente', ['2026-11-12', 900719925474099301n]), 'cobro', 900719925474099300n).queda).toBe(1n);
  });
});

import { expect, test } from 'vitest';

import { ErrorDeFormato, leerCsvGenerico } from './csv-generico';

const archivo = [
  'fecha;concepto;importe',
  '02/03/2026;Venta salón;15000,50',
  '03/03/2026;Compra de insumos;-3200',
  '29/02/2028;Venta delivery;0,05',
  'fin;3;11800,55',
].join('\r\n') + '\r\n';

test('lee el CSV genérico inventado a centavos enteros y es determinista', () => {
  const movimientos = leerCsvGenerico(archivo);
  expect(movimientos).toEqual([
    { linea: 2, fecha: '2026-03-02', concepto: 'Venta salón', sentido: 'entrada', importe: 1_500_050n },
    { linea: 3, fecha: '2026-03-03', concepto: 'Compra de insumos', sentido: 'salida', importe: 320_000n },
    { linea: 4, fecha: '2028-02-29', concepto: 'Venta delivery', sentido: 'entrada', importe: 5n },
  ]);
  expect(leerCsvGenerico(archivo)).toEqual(movimientos);
  expect(leerCsvGenerico(`\uFEFF${archivo.replaceAll('\r\n', '\n')}`)).toEqual(movimientos);
});

test('un archivo cortado por la mitad se rechaza entero', () => {
  const lineas = archivo.split('\r\n');
  for (const cortado of [
    lineas.slice(0, 3).join('\n'),
    lineas.slice(0, 4).join('\n') + '\n',
    archivo.slice(0, archivo.indexOf('Compra de in')),
    archivo.slice(0, -8),
  ]) {
    expect(() => leerCsvGenerico(cortado), JSON.stringify(cortado)).toThrow(ErrorDeFormato);
  }
  expect(() => leerCsvGenerico(lineas.slice(0, 3).join('\n'))).toThrow('El archivo está incompleto');
  expect(() => leerCsvGenerico(archivo.replace('fin;3;11800,55', 'fin;3;11800,56'))).toThrow('Línea 5: la línea de control no coincide');
});

test('rechaza importes con punto, fechas inexistentes, filas incompletas y líneas después del control', () => {
  const con = (fila: string) => ['fecha;concepto;importe', fila, 'fin;1;1'].join('\n');
  expect(() => leerCsvGenerico(con('02/03/2026;Venta;1.000,00'))).toThrow('Línea 2: el importe va con coma decimal');
  expect(() => leerCsvGenerico(con('02/03/2026;Venta;1,005'))).toThrow('Línea 2: el importe va con coma decimal');
  expect(() => leerCsvGenerico(con('02/03/2026;Venta;0'))).toThrow('Línea 2: el importe no puede ser cero.');
  expect(() => leerCsvGenerico(con('29/02/2026;Venta;1'))).toThrow('Línea 2: la fecha va como DD/MM/AAAA');
  expect(() => leerCsvGenerico(con('2026-03-02;Venta;1'))).toThrow('Línea 2: la fecha va como DD/MM/AAAA');
  expect(() => leerCsvGenerico(con('02/03/2026;Venta'))).toThrow('Línea 2: cada movimiento lleva');
  expect(() => leerCsvGenerico(con('02/03/2026;;1'))).toThrow('Línea 2: el concepto lleva');
  expect(() => leerCsvGenerico(['fecha;detalle;importe', '02/03/2026;Venta;1', 'fin;1;1'].join('\n'))).toThrow('Línea 1');
  expect(() => leerCsvGenerico(`${con('02/03/2026;Venta;1')}\n02/03/2026;Otra;1`)).toThrow('Línea 4: no puede haber líneas');
  expect(() => leerCsvGenerico(`${con('02/03/2026;Venta;1')}\n\n`)).toThrow('Línea 4');
});

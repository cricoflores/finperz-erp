import { readFileSync } from 'node:fs';

import { describe, expect, test } from 'vitest';

import { inspeccionarPlanilla, leerPlanillaMovimientos, type OpcionesLectura } from '@finperz/importadores';

const MAPEO = { fecha: 0, motivo: 1, importe: 2, cuenta: 3 };
const TITULOS = 'Día;Concepto;Monto;Medio';
const bytesDe = (texto: string) => new TextEncoder().encode(texto);
const leer = (texto: string, opciones?: OpcionesLectura) => leerPlanillaMovimientos(bytesDe(texto), MAPEO, opciones);
const leerFila = (fila: string) => leer(`${TITULOS}\n${fila}`);
const conImporte = (importe: string) => leerFila(`03/11/2026;Venta;"${importe}";Caja`);
const conFecha = (fecha: string) => leerFila(`${fecha};Venta;100;Caja`);

describe('archivo de ejemplo de la maqueta', () => {
  const ejemplo = new Uint8Array(readFileSync(new URL(
    '../../../../docs/diseno/importar-movimientos/movimientos-cafe-ejemplo-noviembre.csv', import.meta.url,
  )));
  const problemaDeCuenta = (cuenta: string) => (
    ['Caja', 'Banco Norte', 'Mercado Pago'].includes(cuenta) ? null : `No existe una cuenta o medio de pago llamada «${cuenta}».`
  );

  test('inspecciona columnas, muestra y cantidad de filas', () => {
    const inspeccion = inspeccionarPlanilla(ejemplo, { nombre: 'ejemplo.xlsx' });
    expect(inspeccion).toMatchObject({ tipo: 'csv', hojas: ['CSV'], totalFilas: 9 });
    expect(inspeccion.columnas.map(({ titulo }) => titulo)).toEqual(['Día', 'Concepto', 'Monto', 'Medio', 'Aclaración']);
    expect(inspeccion.muestra).toHaveLength(5);
    expect(inspeccion.muestra[0]).toEqual({ linea: 2, celdas: ['03/11/2026', 'Alquiler del local', '-45000', 'Banco Norte', 'Noviembre'] });
  });

  test('6 listas y 3 afuera, con motivos y totales exactos', () => {
    const lectura = leerPlanillaMovimientos(ejemplo, MAPEO, { problemaDeCuenta });
    expect(lectura.validas.map(({ linea }) => linea)).toEqual([2, 3, 5, 7, 9, 10]);
    expect(lectura.validas[0]).toEqual({
      linea: 2, fecha: '2026-11-03', concepto: 'Alquiler del local', sentido: 'salida', importeCentavos: 4_500_000n, cuentaTexto: 'Banco Norte',
    });
    expect(lectura.conProblema).toEqual([
      { linea: 4, motivo: 'La fecha «31/11/2026» no existe. Revisá el día en tu planilla.', fechaCruda: '31/11/2026', conceptoCrudo: 'Expensas', importeCentavosConSigno: -4_200_000n, cuentaCruda: 'Banco Norte' },
      { linea: 6, motivo: 'Falta el importe. Completalo en tu planilla.', fechaCruda: '06/11/2026', conceptoCrudo: 'Pan y facturas', importeCentavosConSigno: null, cuentaCruda: 'Banco Norte' },
      { linea: 8, motivo: 'No existe una cuenta o medio de pago llamada «Caja chica».', fechaCruda: '09/11/2026', conceptoCrudo: 'Compra de vasos', importeCentavosConSigno: -1_450_000n, cuentaCruda: 'Caja chica' },
    ]);
    expect(lectura.totales).toEqual({
      validas: { entradas: 12_200_000n, salidas: 7_675_000n, neto: 4_525_000n },
      conProblema: { entradas: 0n, salidas: 5_650_000n, neto: -5_650_000n },
    });
    expect(leerPlanillaMovimientos(ejemplo, MAPEO, { problemaDeCuenta })).toEqual(lectura);
  });
});

describe('CSV', () => {
  test.each([[';', '\n', ''], [',', '\r\n', '\uFEFF'], ['\t', '\r', '']])('lee el separador %j con salto %j', (separador, salto, bom) => {
    const texto = bom + ['Fecha', 'Motivo', 'Importe', 'Cuenta'].join(separador) + salto
      + ['03/11/2026', `"Pan ""casero""${separador} y${salto}leche"`, '"1.234,56"', 'Caja'].join(separador) + salto
      + salto + separador.repeat(3) + salto + ['04/11/2026', 'Venta', '10', 'Caja'].join(separador) + salto + salto;
    const lectura = leer(texto);
    expect(lectura.conProblema).toEqual([]);
    expect(lectura.validas).toMatchObject([
      { linea: 2, concepto: `Pan "casero"${separador === '\t' ? '' : separador} y leche`, importeCentavos: 123_456n },
      { linea: 5, importeCentavos: 1000n },
    ]);
  });

  test('sin títulos nombra las columnas por letra y numera desde 1', () => {
    const datos = bytesDe('03/11/2026;Venta;-10;Caja');
    expect(inspeccionarPlanilla(datos, { primeraFilaSonDatos: true }).columnas.map(({ titulo }) => titulo))
      .toEqual(['Columna A', 'Columna B', 'Columna C', 'Columna D']);
    expect(leerPlanillaMovimientos(datos, MAPEO, { primeraFilaSonDatos: true }).validas).toMatchObject([{ linea: 1, sentido: 'salida' }]);
  });

  test('distingue títulos repetidos y vacíos', () => {
    expect(inspeccionarPlanilla(bytesDe('Monto;Monto (2);Monto;;X\n1;2;3;4;5')).columnas.map(({ titulo }) => titulo))
      .toEqual(['Monto', 'Monto (2)', 'Monto (3)', 'Columna D', 'X']);
  });

  test('rechaza binarios, texto que no es UTF-8, comillas rotas y planillas vacías', () => {
    expect(() => inspeccionarPlanilla(bytesDe('a;b\0;c'))).toThrow('no son texto');
    expect(() => inspeccionarPlanilla(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0xff]), { nombre: 'foto.csv' })).toThrow('CSV UTF-8');
    expect(() => leerFila('03/11/2026;"Venta;1;Caja')).toThrow('Línea 2: hay comillas');
    expect(() => leerFila('03/11/2026;"Venta"x;1;Caja')).toThrow('pegado');
    expect(() => inspeccionarPlanilla(bytesDe('\n;;\n'))).toThrow('vacía');
  });

  test('topes: 5 MB, 5.000 filas y 50 columnas', () => {
    expect(() => inspeccionarPlanilla(new Uint8Array(5_000_001))).toThrow('5 MB');
    const filas = (cantidad: number) => bytesDe(`${TITULOS}\n${'03/11/2026;Venta;1;Caja\n'.repeat(cantidad)}`);
    expect(inspeccionarPlanilla(filas(5000)).totalFilas).toBe(5000);
    expect(() => inspeccionarPlanilla(filas(5001))).toThrow('5000 movimientos');
    expect(inspeccionarPlanilla(bytesDe(Array(50).fill('x').join(';'))).columnas.at(-1)?.indice).toBe(49);
    expect(() => inspeccionarPlanilla(bytesDe(Array(51).fill('x').join(';')))).toThrow('50 columnas');
  });
});

test('el mapeo pide cuatro columnas distintas que existan', () => {
  const datos = bytesDe(`${TITULOS}\n03/11/2026;Venta;10;Caja`);
  expect(() => leerPlanillaMovimientos(datos, { ...MAPEO, cuenta: 1 })).toThrow('una sola vez');
  for (const cuenta of [undefined, null, 4, -1, 0.5, '3']) {
    expect(() => leerPlanillaMovimientos(datos, { ...MAPEO, cuenta } as never)).toThrow('Elegí una columna');
  }
});

describe('fechas', () => {
  test.each([
    ['05/06/2026', '2026-06-05'], ['5/6/2026', '2026-06-05'], ['5-6-2026', '2026-06-05'], ['29/02/2024', '2024-02-29'],
    ['2026-11-03', '2026-11-03'], ['2026-11-03 23:59', '2026-11-03'], ['2026-11-03T23:59:00-03:00', '2026-11-03'],
  ])('%s es %s', (texto, fecha) => expect(conFecha(texto).validas).toMatchObject([{ fecha }]));

  test.each([
    ['', 'Falta la fecha'], ['31/11/2026', 'no existe'], ['29/02/2025', 'no existe'], ['29/02/1900', 'no existe'], ['00/01/2026', 'no existe'],
    ['2026-13-01', 'no existe'], ['11/25/2026', 'día/mes/año'], ['03/11/26', 'dos cifras'], ['3 nov 2026', 'No se entiende'],
    ['05/06-2026', 'No se entiende'], ['31/12/1899', '1900'], ['46329', 'No se entiende'],
  ])('rechaza «%s»', (texto, motivo) => {
    const { validas, conProblema } = conFecha(texto);
    expect(validas).toEqual([]);
    expect(conProblema[0].motivo).toContain(motivo);
    expect(conProblema[0].importeCentavosConSigno).toBe(10_000n);
  });
});

describe('importes', () => {
  test.each([
    ['1.234,56', 123_456n], ['-12.850,5', -1_285_050n], ['-12850', -1_285_000n], ['45.000', 4_500_000n], ['+10', 1000n],
    ['−$ 45.000,00', -4_500_000n], ['$ -45.000', -4_500_000n], ['ARS 1.000', 100_000n], ['- ARS $ 7', -700n],
    ['90071992547409,93', 9_007_199_254_740_993n], ['90.071.992.547.409,93', 9_007_199_254_740_993n],
  ])('%s', (texto, centavos) => {
    expect(conImporte(texto).validas).toMatchObject([{
      sentido: centavos > 0n ? 'entrada' : 'salida', importeCentavos: centavos > 0n ? centavos : -centavos,
    }]);
  });

  test.each([
    ['', 'Falta el importe'], ['0', 'cero'], ['-0,00', 'cero'], ['12,345', 'más de dos decimales'], ['1,234.56', 'No se entiende'],
    ['12.50', 'No se entiende'], ['0.123', 'No se entiende'], ['1.23.456', 'No se entiende'], ['-$-5', 'No se entiende'], ['1e3', 'No se entiende'],
    ['USD 5', 'No se entiende'], ['=1+1', 'fórmula'], ['99999999999999999', 'demasiado grande'],
  ])('rechaza «%s»', (texto, motivo) => {
    const { validas, conProblema } = conImporte(texto);
    expect(validas).toEqual([]);
    expect(conProblema).toMatchObject([{ importeCentavosConSigno: null }]);
    expect(conProblema[0].motivo).toContain(motivo);
  });
});

test('limpia el motivo, exige de 1 a 200 caracteres y junta todos los problemas de la fila', () => {
  expect(leerFila('03/11/2026;"Pan\x01\n  y leche";1;Caja').validas).toMatchObject([{ concepto: 'Pan y leche' }]);
  expect(leerFila(`03/11/2026;${'a'.repeat(200)};1;Caja`).validas).toHaveLength(1);
  expect(leerFila(`03/11/2026;${'a'.repeat(201)};1;Caja`).conProblema[0].motivo).toContain('muy largo');
  expect(leerFila(';;;x').conProblema[0].motivo).toMatch(/^Falta la fecha.* Falta el motivo.* Falta el importe/);
  expect(leerFila('03/11/2026;Venta;1;').conProblema[0].motivo).toContain('Falta la cuenta');
});

test('rechaza un Excel con un mensaje claro, aunque diga ser CSV', () => {
  for (const firma of [[0x50, 0x4b, 0x03, 0x04], [0xd0, 0xcf, 0x11, 0xe0]]) {
    expect(() => inspeccionarPlanilla(new Uint8Array([...firma, 0]), { nombre: 'x.csv' })).toThrow('solo leemos CSV');
  }
  for (const nombre of ['a.xls', 'a.XLSM', 'a.xlsb']) expect(() => inspeccionarPlanilla(bytesDe('a;b'), { nombre })).toThrow('solo leemos CSV');
});

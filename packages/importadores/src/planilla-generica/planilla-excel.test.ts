import { crc32, deflateRawSync } from 'node:zlib';

import ExcelJS from 'exceljs';
import { describe, expect, test } from 'vitest';

import { inspeccionarPlanilla, leerPlanillaMovimientos } from '@finperz/importadores';

import { abrirZip } from './zip';

const MAPEO = { fecha: 0, motivo: 1, importe: 2, cuenta: 3 };
const bytesDe = (texto: string) => new TextEncoder().encode(texto);

type EntradaZip = {
  nombre: string; datos: string | Buffer; declarado?: number; marcas?: number;
  /** Bytes de más después de lo comprimido, y cuánto suma el índice a la longitud comprimida real. */
  relleno?: number; comprimidoDeMas?: number;
  /** Lo que dice la cabecera local, si no coincide con el índice. `pisa` apunta a la cabecera de la entrada anterior. */
  local?: { nombre?: string; metodo?: number; marcas?: number }; pisa?: boolean;
};
function crearZip(entradas: EntradaZip[]): Uint8Array {
  const locales: Buffer[] = [];
  const indice: Buffer[] = [];
  let inicio = 0;
  let anterior = 0;
  for (const { nombre, datos, declarado, marcas = 0, relleno = 0, comprimidoDeMas = 0, local: enLocal, pisa } of entradas) {
    const original = Buffer.from(datos);
    const comprimido = deflateRawSync(original);
    const comun = Buffer.alloc(26);
    comun.writeUInt16LE(20, 0);
    comun.writeUInt16LE(marcas, 2);
    comun.writeUInt16LE(8, 4);
    comun.writeUInt32LE(crc32(original), 10);
    comun.writeUInt32LE(comprimido.length, 14);
    comun.writeUInt32LE(declarado ?? original.length, 18);
    comun.writeUInt16LE(Buffer.byteLength(nombre), 22);
    const comunLocal = Buffer.from(comun);
    comunLocal.writeUInt16LE(enLocal?.marcas ?? marcas, 2);
    comunLocal.writeUInt16LE(enLocal?.metodo ?? 8, 4);
    comunLocal.writeUInt16LE(Buffer.byteLength(enLocal?.nombre ?? nombre), 22);
    comun.writeUInt32LE(comprimido.length + comprimidoDeMas, 14);
    const local = Buffer.concat([
      Buffer.from('PK\x03\x04', 'latin1'), comunLocal, Buffer.from(enLocal?.nombre ?? nombre), comprimido, Buffer.alloc(relleno),
    ]);
    const cola = Buffer.alloc(14);
    cola.writeUInt32LE(pisa ? anterior : inicio, 10);
    anterior = inicio;
    indice.push(Buffer.concat([Buffer.from('PK\x01\x02\x14\x00', 'latin1'), comun, cola, Buffer.from(nombre)]));
    locales.push(local);
    inicio += local.length;
  }
  const central = Buffer.concat(indice);
  const fin = Buffer.alloc(22);
  fin.write('PK\x05\x06', 'latin1');
  fin.writeUInt16LE(entradas.length, 8);
  fin.writeUInt16LE(entradas.length, 10);
  fin.writeUInt32LE(central.length, 12);
  fin.writeUInt32LE(inicio, 16);
  return new Uint8Array(Buffer.concat([...locales, central, fin]));
}

function excelAMano(hoja: string, extras: EntradaZip[] = [], tipos = '<Types/>') {
  return crearZip([
    { nombre: '[Content_Types].xml', datos: tipos },
    { nombre: 'xl/workbook.xml', datos: '<workbook xmlns:r="r"><sheets><sheet name="A &amp; B" sheetId="1" r:id="rId1"/></sheets></workbook>' },
    { nombre: 'xl/_rels/workbook.xml.rels', datos: '<Relationships><Relationship Id="rId1" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
    { nombre: 'xl/worksheets/sheet1.xml', datos: hoja },
    ...extras,
  ]);
}
const filaXml = (importe: string) => `<worksheet><sheetData><row r="1"><c r="A1" t="str"><v>03/11/2026</v></c><c r="B1" t="inlineStr"><is><t>Venta</t></is></c>${importe}<c r="D1" t="inlineStr"><is><t>Caja</t></is></c></row></sheetData></worksheet>`;
const leerNumero = (valor: string) => leerPlanillaMovimientos(excelAMano(filaXml(`<c r="C1"><v>${valor}</v></c>`)), MAPEO, { primeraFilaSonDatos: true });

async function excel(armar: (libro: ExcelJS.Workbook) => void) {
  const libro = new ExcelJS.Workbook();
  armar(libro);
  return new Uint8Array(await libro.xlsx.writeBuffer());
}

describe('Excel', () => {
  test.each([[false], [true]])('lee fechas, números, textos, fórmulas y hojas (calendario 1904: %s)', async (date1904) => {
    const bytes = await excel((libro) => {
      libro.properties.date1904 = date1904;
      libro.addWorksheet('Resumen').addRow(['Nada']);
      libro.addWorksheet('Oculta', { state: 'hidden' }).addRow(['Nada']);
      const hoja = libro.addWorksheet('Noviembre');
      hoja.addRow(['Día', 'Concepto', 'Monto', 'Medio']);
      const fecha = new Date(Date.UTC(2026, 10, 3));
      hoja.addRow([fecha, { richText: [{ text: 'Café ' }, { text: '& leche' }] }, -12850.5, 'Caja']);
      hoja.addRow([]);
      hoja.addRow([fecha, 'Texto argentino', '1.234,56', 'Caja']);
      hoja.addRow([fecha, 'Con fórmula', { formula: '100+200', result: 300 }, 'Caja']);
      hoja.addRow([fecha, 'Con error', { formula: 'A0', result: { error: '#REF!' } }, 'Caja']);
      hoja.addRow([fecha, 'Sin resultado', { formula: '1+1' }, 'Caja']);
      hoja.addRow([fecha, 'Punto decimal', '12.50', 'Caja']);
      hoja.getColumn(1).numFmt = 'dd/mm/yyyy';
      hoja.mergeCells('F1:XFD9');
    });
    const inspeccion = inspeccionarPlanilla(bytes, { nombre: 'x.csv', hoja: 'Noviembre' });
    expect(inspeccion).toMatchObject({ tipo: 'xlsx', hojas: ['Resumen', 'Noviembre'], hoja: 'Noviembre', totalFilas: 6 });
    expect(inspeccionarPlanilla(bytes).hoja).toBe('Resumen');
    expect(() => inspeccionarPlanilla(bytes, { hoja: 'Otra' })).toThrow('«Otra»');
    const { validas, conProblema } = leerPlanillaMovimientos(bytes, MAPEO, { hoja: 'Noviembre' });
    expect(validas).toEqual([
      { linea: 2, fecha: '2026-11-03', concepto: 'Café & leche', sentido: 'salida', importeCentavos: 1_285_050n, cuentaTexto: 'Caja' },
      { linea: 4, fecha: '2026-11-03', concepto: 'Texto argentino', sentido: 'entrada', importeCentavos: 123_456n, cuentaTexto: 'Caja' },
      { linea: 5, fecha: '2026-11-03', concepto: 'Con fórmula', sentido: 'entrada', importeCentavos: 30_000n, cuentaTexto: 'Caja' },
    ]);
    expect(conProblema.map(({ linea }) => linea)).toEqual([6, 7, 8]);
    expect(conProblema[0].motivo).toContain('#REF!');
    expect(conProblema[1].motivo).toContain('sin resultado');
    expect(conProblema[2].motivo).toContain('No se entiende');
  });

  test.each([
    ['90071992547409.93', 9_007_199_254_740_993n], ['1.2850499999999999E4', 1_285_050n], ['1.5E+3', 150_000n], ['5E-2', 5n],
    ['4.3600000000000003', 436n], ['0.30000000000000004', 30n], ['12.5000', 1250n],
  ])('número nativo %s, exacto', (valor, centavos) => expect(leerNumero(valor).validas).toMatchObject([{ importeCentavos: centavos }]));

  test.each([['12.345', 'más de dos'], ['90071992547409.938', 'más de dos'],
    ['90071992547409.011', 'más de dos'], ['90071992547409.091', 'más de dos'], ['10000000000000.005', 'más de dos'], ['1000000000000.0011', 'más de dos'],
    ['100000000000.00001', 'más de dos'], ['1E-300', 'más de dos'], ['1E+300', 'demasiado grande'], ['0', 'cero'], ['1E999999999', 'No se entiende']])(
    'rechaza el número nativo %s', (valor, motivo) => expect(leerNumero(valor).conProblema[0].motivo).toContain(motivo),
  );

  // Con 17 cifras, hasta 11 unidades en la última es ruido de Excel; de 12 en adelante, un decimal de más.
  test.each([
    ['4.3600000000000003', 436n], ['4.3600000000000011', 436n], ['4.3600000000000012', null], ['4.3599999999999989', 436n], ['4.3599999999999988', null],
    ['-4.3600000000000011', -436n], ['4.360000000000003', null], ['4.36000000000000003', null],
  ])('borde del ruido decimal: %s', (valor, centavos) => {
    const { validas, conProblema } = leerNumero(valor);
    if (centavos === null) expect(conProblema[0].motivo).toContain('más de dos decimales');
    else expect(validas).toMatchObject([{ sentido: centavos > 0n ? 'entrada' : 'salida', importeCentavos: 436n }]);
  });

  test('sin hoja elegida usa la primera visible con contenido y avisa si están todas vacías', async () => {
    const armar = (ultima: string[]) => excel((libro) => {
      libro.addWorksheet('Vacía');
      libro.addWorksheet('Oculta', { state: 'hidden' }).addRow(['Nada']);
      libro.addWorksheet('Datos').addRow(ultima);
    });
    const conDatos = await armar(['Día']);
    expect(inspeccionarPlanilla(conDatos)).toMatchObject({ hojas: ['Vacía', 'Datos'], hoja: 'Datos', totalFilas: 0 });
    expect(() => inspeccionarPlanilla(conDatos, { hoja: 'Vacía' })).toThrow('«Vacía» está vacía');
    expect(() => inspeccionarPlanilla(conDatos, { hoja: 'Oculta' })).toThrow('visible llamada «Oculta»');
    const vacio = await armar([]);
    expect(() => inspeccionarPlanilla(vacio)).toThrow('Todas las hojas visibles del Excel están vacías');
  });

  test('una fórmula sin resultado frena la fila; una que da texto vacío es una celda en blanco', () => {
    const leer = (celda: string) => leerPlanillaMovimientos(excelAMano(filaXml(celda)), MAPEO, { primeraFilaSonDatos: true }).conProblema[0].motivo;
    expect(leer('<c r="C1"><f>1+1</f><v/></c>')).toContain('sin resultado guardado');
    expect(leer('<c r="C1" t="str"><f>""</f><v></v></c>')).toContain('Falta el importe');
    const enBlanco = '<row r="2"><c r="A2" t="str"><f>""</f><v></v></c></row>';
    expect(inspeccionarPlanilla(excelAMano(filaXml('').replace('</sheetData>', `${enBlanco}</sheetData>`)), { primeraFilaSonDatos: true }).totalFilas).toBe(1);
  });

  test.each(['worksheets/sheet1.xml', './worksheets/sheet1.xml', 'worksheets\\sheet1.xml', '/xl/worksheets/sheet1.xml', '../xl/worksheets/sheet1.xml'])(
    'encuentra la hoja con la ruta %s', (ruta) => {
      const bytes = crearZip([
        { nombre: '[Content_Types].xml', datos: '<Types/>' }, { nombre: 'xl/workbook.xml', datos: '<w><sheet name="H" r:id="a"/></w>' },
        { nombre: 'xl/_rels/workbook.xml.rels', datos: `<R><Relationship Id="a" Type="/worksheet" Target="${ruta}"/></R>` },
        { nombre: 'xl/worksheets/sheet1.xml', datos: filaXml('') },
      ]);
      expect(inspeccionarPlanilla(bytes, { primeraFilaSonDatos: true }).totalFilas).toBe(1);
    },
  );

  test.each([
    ['1', false, '1900-01-01'], ['59', false, '1900-02-28'], ['60', false, null], ['61', false, '1900-03-01'], ['46329.999', false, '2026-11-03'],
    ['0', true, '1904-01-01'], ['2958465', false, '9999-12-31'], ['2958466', false, null], ['-1', false, null],
  ])('serial %s (1904: %s) es %s', (serial, desde1904, fecha) => {
    const libro = `<workbook><workbookPr date1904="${desde1904}"/><sheets><sheet name="H" r:id="rId1"/></sheets></workbook>`;
    const bytes = crearZip([
      { nombre: '[Content_Types].xml', datos: '<Types/>' }, { nombre: 'xl/workbook.xml', datos: libro },
      { nombre: 'xl/_rels/workbook.xml.rels', datos: '<R><Relationship Id="rId1" Type="x/worksheet" Target="/h.xml"/><Relationship Id="rId2" Type="x/styles" Target="s.xml"/></R>' },
      { nombre: 'xl/s.xml', datos: '<s><cellStyleXfs><xf numFmtId="0"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></s>' },
      { nombre: 'h.xml', datos: `<x:worksheet><x:row><x:c s="1"><x:v>${serial}</x:v></x:c><x:c><x:v>1</x:v></x:c><x:c><x:v>1</x:v></x:c><x:c><x:v>1</x:v></x:c></x:row></x:worksheet>` },
    ]);
    const { validas } = leerPlanillaMovimientos(bytes, MAPEO, { primeraFilaSonDatos: true });
    expect(validas[0]?.fecha ?? null).toBe(fecha);
  });

  test('topes de filas y columnas', () => {
    const filas = (cantidad: number) => Array.from({ length: cantidad }, (_, n) => `<row><c><v>${n}</v></c></row>`).join('');
    expect(inspeccionarPlanilla(excelAMano(`<s>${filas(5001)}<row r="1048576"><c r="XFD1048576" s="1"/></row></s>`)).totalFilas).toBe(5000);
    expect(() => inspeccionarPlanilla(excelAMano(`<s>${filas(5002)}</s>`))).toThrow('5000 movimientos');
    expect(() => inspeccionarPlanilla(excelAMano('<s><row><c r="AY1"><v>1</v></c></row></s>'))).toThrow('50 columnas');
  });
});

describe('Excel hostil', () => {
  const ruido = (largo: number) => { // repetitivo, pero sin pasar 100:1
    const datos = Buffer.alloc(largo, 'a');
    let semilla = 7;
    for (let i = 0; i < largo; i += 60) datos[i] = 97 + ((semilla = (semilla * 48271) % 2147483647) % 26);
    return datos;
  };

  test('bomba: más de 100:1, más de 10 MB por entrada, más de 20 MB en total y más de 200 entradas', () => {
    const sobra = 'ocupa demasiado al descomprimirse';
    const razon = excelAMano('<s/>', [{ nombre: 'x.xml', datos: Buffer.alloc(1_000_000) }]);
    expect(razon.length).toBeLessThan(5000);
    expect(() => inspeccionarPlanilla(razon)).toThrow(sobra);
    expect(() => inspeccionarPlanilla(excelAMano('<s/>', [{ nombre: 'x.xml', datos: ruido(10_000_001) }]))).toThrow(sobra);
    expect(() => inspeccionarPlanilla(excelAMano('<s/>', [1, 2, 3].map((n) => ({ nombre: `${n}.xml`, datos: ruido(7_000_000) }))))).toThrow(sobra);
    expect(() => inspeccionarPlanilla(excelAMano('<s/>', Array.from({ length: 197 }, (_, n) => ({ nombre: `${n}`, datos: 'x' }))))).toThrow(sobra);
  });

  test('bomba que miente el tamaño en el índice', () => {
    const [tipos, libro, relaciones] = ['<Types/>', '<w><sheet name="H" r:id="a"/></w>', '<R><Relationship Id="a" Type="/worksheet" Target="/h"/></R>'];
    expect(() => inspeccionarPlanilla(crearZip([
      { nombre: '[Content_Types].xml', datos: tipos }, { nombre: 'xl/workbook.xml', datos: libro }, { nombre: 'xl/_rels/workbook.xml.rels', datos: relaciones },
      { nombre: 'h', datos: Buffer.alloc(30_000_000, ' '), declarado: 1000 },
    ]))).toThrow('ocupa demasiado al descomprimirse');
  });

  test('las entradas no se pisan ni contradicen su cabecera local', () => {
    const con = (...extras: EntradaZip[]) => () => inspeccionarPlanilla(excelAMano(filaXml('<c><v>1</v></c>'), extras));
    const x = { nombre: 'x', datos: 'x' };
    expect(con({ ...x, marcas: 8 }, { nombre: 'y', datos: 'y', relleno: 16 })).not.toThrow();
    expect(con({ ...x, comprimidoDeMas: 5 }, { nombre: 'y', datos: 'y' }), 'invade la entrada siguiente').toThrow('dañado');
    expect(con({ ...x, comprimidoDeMas: 1 }), 'invade el directorio').toThrow('dañado');
    expect(con(x, { ...x, nombre: 'y', pisa: true }), 'dos nombres para los mismos bytes').toThrow('dañado');
    expect(con(x, x), 'nombre repetido').toThrow('dañado');
    for (const local of [{ nombre: 'z' }, { nombre: 'xx' }, { metodo: 0 }, { marcas: 1 }]) {
      expect(con({ ...x, local }), JSON.stringify(local)).toThrow('dañado');
    }
  });

  test('la relación 100:1 cuenta los bytes comprimidos que se usaron, no los declarados', () => {
    const bomba = { nombre: 'x', datos: Buffer.alloc(1_000_000) };
    expect(() => abrirZip(crearZip([bomba]))).toThrow('ocupa demasiado');
    const inflada = abrirZip(crearZip([{ ...bomba, relleno: 20_000, comprimidoDeMas: 20_000 }]));
    expect(() => inflada.leer('x')).toThrow('dañado');
    expect(() => abrirZip(crearZip([{ nombre: 'x', datos: 'hola', comprimidoDeMas: -1 }])).leer('x')).toThrow('dañado');
  });

  test('el total descomprimido nunca pasa 20 MB, aunque se relea la misma entrada', () => {
    const zip = abrirZip(crearZip([{ nombre: 'a', datos: ruido(9_000_000) }, { nombre: 'b', datos: ruido(3_000_000) }]));
    let total = 0;
    for (const nombre of ['a', 'a']) total += zip.leer(nombre).length;
    expect(() => { total += zip.leer('b').length; }).toThrow('ocupa demasiado');
    expect(() => { total += zip.leer('a').length; }).toThrow('ocupa demasiado');
    expect(total).toBe(18_000_000);
  });

  test('una misma parte no puede cumplir dos papeles', () => {
    const libro = (hojas: string, relaciones: string) => crearZip([
      { nombre: '[Content_Types].xml', datos: '<Types/>' }, { nombre: 'xl/workbook.xml', datos: `<w>${hojas}</w>` },
      { nombre: 'xl/_rels/workbook.xml.rels', datos: `<R><Relationship Id="a" Type="/worksheet" Target="h.xml"/>${relaciones}</R>` },
      { nombre: 'xl/h.xml', datos: '<s/>' },
    ]);
    const hoja = '<sheet name="H" r:id="a"/>';
    expect(() => inspeccionarPlanilla(libro(hoja, ''))).toThrow('están vacías');
    expect(() => inspeccionarPlanilla(libro(hoja, '<Relationship Id="b" Type="/sharedStrings" Target="./h.xml"/>'))).toThrow('dañado');
    expect(() => inspeccionarPlanilla(libro(`${hoja}<sheet name="I" r:id="a"/>`, ''))).toThrow('dañado');
  });

  test('el índice de un texto compartido son solo dígitos', () => {
    const libro = (indice: string) => () => inspeccionarPlanilla(crearZip([
      { nombre: '[Content_Types].xml', datos: '<Types/>' }, { nombre: 'xl/workbook.xml', datos: '<w><sheet name="H" r:id="a"/></w>' },
      { nombre: 'xl/_rels/workbook.xml.rels', datos: '<R><Relationship Id="a" Type="/worksheet" Target="h"/><Relationship Id="b" Type="/sharedStrings" Target="p"/></R>' },
      { nombre: 'xl/h', datos: `<s><row><c t="s"><v>${indice}</v></c></row></s>` }, { nombre: 'xl/p', datos: '<s><si><t>uno</t></si><si><t>dos</t></si></s>' },
    ]));
    expect(libro('1')).not.toThrow();
    for (const indice of ['1x', '1.5', '-1', '2']) expect(libro(indice), indice).toThrow('dañado');
  });

  test('topes de textos, estilos y relaciones', () => {
    const libro = (tipo: string, datos: string, relaciones = '') => () => inspeccionarPlanilla(crearZip([
      { nombre: '[Content_Types].xml', datos: '<Types/>' }, { nombre: 'xl/workbook.xml', datos: '<w><sheet name="H" r:id="a"/></w>' },
      { nombre: 'xl/_rels/workbook.xml.rels', datos: `<R><Relationship Id="a" Type="/worksheet" Target="h"/><Relationship Id="b" Type="/${tipo}" Target="p"/>${relaciones}</R>` },
      { nombre: 'xl/h', datos: '<s><row><c><v>1</v></c></row></s>' }, { nombre: 'xl/p', datos },
    ]));
    const varios = (cantidad: number, armar: (n: number) => string) => Array.from({ length: cantidad }, (_, n) => armar(n)).join('');
    const textos = (cantidad: number) => `<s>${varios(cantidad, (n) => `<si><t>${n}</t></si>`)}</s>`;
    const estilos = (cantidad: number) => `<s><cellXfs>${varios(cantidad, (n) => `<xf numFmtId="${n}"/>`)}</cellXfs></s>`;
    const relaciones = (cantidad: number) => varios(cantidad, (n) => `<Relationship Id="r${n}" Type="/worksheet" Target="${n}"/>`);
    expect(libro('sharedStrings', textos(260_000))).not.toThrow();
    expect(libro('sharedStrings', textos(260_001))).toThrow('ocupa demasiado');
    expect(libro('styles', estilos(65_536))).not.toThrow();
    expect(libro('styles', estilos(65_537))).toThrow('ocupa demasiado');
    expect(libro('styles', '<s/>', relaciones(198))).not.toThrow();
    expect(libro('styles', '<s/>', relaciones(199))).toThrow('ocupa demasiado');
  });

  test('macros, binarios, formatos viejos y contraseña', () => {
    expect(() => inspeccionarPlanilla(excelAMano('<s/>', [{ nombre: 'xl/vbaProject.bin', datos: 'x' }]))).toThrow('macros');
    expect(() => inspeccionarPlanilla(excelAMano('<s/>', [], '<T a="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/>'))).toThrow('macros');
    expect(() => inspeccionarPlanilla(excelAMano('<s/>', [{ nombre: 'xl/printerSettings/vbaProject.bin', datos: 'x' }]))).toThrow('macros');
    expect(() => inspeccionarPlanilla(excelAMano('<s/>', [{ nombre: 'otra/printerSettings1.bin', datos: 'x' }]))).toThrow('macros');
    expect(() => inspeccionarPlanilla(excelAMano('<s/>', [{ nombre: 'xl/printerSettings/printerSettings1.bin', datos: 'x' }]))).toThrow('están vacías');
    expect(() => inspeccionarPlanilla(excelAMano('<s/>', [{ nombre: 'xl/workbook.bin', datos: 'x' }]))).toThrow('binarios');
    expect(() => inspeccionarPlanilla(excelAMano('<s/>', [{ nombre: 'x', datos: 'x', marcas: 1 }]))).toThrow('contraseña');
    expect(() => inspeccionarPlanilla(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1]))).toThrow('sin contraseña');
    for (const nombre of ['a.xls', 'a.XLSM', 'a.xlsb']) expect(() => inspeccionarPlanilla(bytesDe('a;b'), { nombre })).toThrow('.xlsx');
  });

  test('un XML armado para trabar la lectura se resuelve rápido', () => {
    const largo = 9_000_000;
    const relleno = (letra: string) => Buffer.concat([ruido(largo).map((byte, i) => (i % 60 ? letra.charCodeAt(0) : byte))]);
    const estilos = (formato: Buffer) => Buffer.concat([Buffer.from('<s><numFmt numFmtId="200" formatCode="'), formato, Buffer.from('"/></s>')]);
    const antes = performance.now();
    for (const letra of ['a', ' ', '&', '[']) {
      const hoja = Buffer.concat([Buffer.from('<s><'), relleno(letra)]).toString();
      expect(() => inspeccionarPlanilla(excelAMano(hoja))).toThrow();
    }
    const relaciones = '<R><Relationship Id="a" Type="/worksheet" Target="/h"/><Relationship Id="b" Type="/styles" Target="/e"/></R>';
    expect(inspeccionarPlanilla(crearZip([
      { nombre: '[Content_Types].xml', datos: '<Types/>' }, { nombre: 'xl/workbook.xml', datos: '<w><sheet name="H" r:id="a"/></w>' },
      { nombre: 'xl/_rels/workbook.xml.rels', datos: relaciones }, { nombre: 'h', datos: '<s><row><c><v>1</v></c></row></s>' },
      { nombre: 'e', datos: estilos(relleno('[')) },
    ])).totalFilas).toBe(0);
    expect(performance.now() - antes).toBeLessThan(15_000);
  }, 30_000);

  test('entidades externas, archivos cortados y XML roto', () => {
    expect(() => inspeccionarPlanilla(excelAMano('<!DOCTYPE s [<!ENTITY e SYSTEM "file:///x">]><s><row><c><v>&e;</v></c></row></s>'))).toThrow('dañado');
    const sano = excelAMano(filaXml('<c><v>1</v></c>'));
    expect(inspeccionarPlanilla(sano)).toMatchObject({ hoja: 'A & B' });
    for (let largo = 4; largo < sano.length; largo += 37) expect(() => inspeccionarPlanilla(sano.slice(0, largo))).toThrow('dañado');
    expect(() => inspeccionarPlanilla(excelAMano('<s><row><c a="1'))).toThrow('dañado');
    for (const indice of ['9', '-1', '1x', '']) expect(() => inspeccionarPlanilla(excelAMano(`<s><row><c t="s"><v>${indice}</v></c></row></s>`))).toThrow('dañado');
    expect(() => inspeccionarPlanilla(excelAMano('<s><row><c t="inlineStr"><is><t>&#x110000;</t></is></c></row></s>'))).toThrow('dañado');
  });
});

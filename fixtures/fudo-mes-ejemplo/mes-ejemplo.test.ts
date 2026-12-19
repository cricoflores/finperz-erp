// Verificación del set R1.1: los 3 .xlsx inventados, el importer real y el cuadro esperado al centavo.
// Control negativo: un encabezado obligatorio roto o un arqueo con diferencia sin motivo se ponen en rojo.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ExcelJS from 'exceljs';
import { expect, test } from 'vitest';
import { ENCABEZADOS_FUDO, leerFudoGastos, leerFudoMovimientosCaja, leerFudoVentas } from '../../packages/importadores/src/fudo/index';
import { borradoresMesEjemplo, CUADRO_ESPERADO, DIA_SIN_MOVIMIENTOS, validarCuadroEsperado } from './generar';

const dir = path.dirname(fileURLToPath(import.meta.url));
const archivo = (nombre: string) => readFile(path.join(dir, nombre));

test('set R1.1: 3 xlsx inventados cubren el mes de 30 días y cuadran con el cuadro esperado al centavo', async () => {
  const ventas = await leerFudoVentas(await archivo('ventas-noviembre-ejemplo.xlsx'));
  const gastos = await leerFudoGastos(await archivo('gastos-noviembre-ejemplo.xlsx'));
  const movimientos = await leerFudoMovimientosCaja(await archivo('movimientos-caja-noviembre-ejemplo.xlsx'));

  const diasVentas = new Set(ventas.movimientos.map((m) => m.fecha));
  expect(diasVentas.size).toBe(29);
  for (let dia = 1; dia <= 30; dia += 1) {
    const fecha = `2026-11-${String(dia).padStart(2, '0')}`;
    expect(diasVentas.has(fecha), fecha).toBe(dia !== DIA_SIN_MOVIMIENTOS);
  }
  // El día sin movimientos tampoco aparece en gastos ni en movimientos de caja.
  const fechaVacia = `2026-11-${String(DIA_SIN_MOVIMIENTOS).padStart(2, '0')}`;
  expect(gastos.movimientos.some((m) => m.fecha === fechaVacia)).toBe(false);
  expect(movimientos.movimientos.some((m) => m.fecha === fechaVacia)).toBe(false);

  expect(ventas.movimientos).toHaveLength(40);
  expect(ventas.mediosDetectados).toEqual(expect.arrayContaining(['Efectivo', 'Mercado Pago QR', 'Billetera Nueva Ejemplo', 'PedidosYa']));
  const firmado = (m: (typeof ventas.movimientos)[number]) => (m.sentido === 'salida' ? -m.importe : m.importe);
  const salon = ventas.movimientos.filter((m) => m.medioPago !== 'PedidosYa').reduce((total, m) => total + firmado(m), 0n);
  const delivery = ventas.movimientos.filter((m) => m.medioPago === 'PedidosYa').reduce((total, m) => total + firmado(m), 0n);
  const efectivo = ventas.movimientos.filter((m) => m.medioPago === 'Efectivo').reduce((total, m) => total + firmado(m), 0n);
  expect(salon).toBe(BigInt(CUADRO_ESPERADO.ventasSalonCentavos));
  expect(delivery).toBe(BigInt(CUADRO_ESPERADO.ventasDeliveryCentavos));
  expect(salon + delivery).toBe(BigInt(CUADRO_ESPERADO.ventasTotalesSinPropinasCentavos));
  expect(efectivo).toBe(BigInt(CUADRO_ESPERADO.efectivoNetoCentavos));
  expect(ventas.totalPropinasCentavos).toBe(BigInt(CUADRO_ESPERADO.propinasFudoCentavos));
  const anulaciones = ventas.movimientos.filter((m) => m.tipoMovimiento === 'anulacion');
  expect(anulaciones).toHaveLength(1);
  expect(anulaciones[0]).toMatchObject({ fecha: '2026-11-17', medioPago: 'Efectivo', importe: 420000n, sentido: 'salida' });

  expect(gastos.movimientos).toHaveLength(8);
  expect(gastos.movimientos.every((m) => m.deCaja === true && m.medioPago === 'Efectivo' && m.sentido === 'salida')).toBe(true);
  expect(gastos.movimientos.reduce((total, m) => total + m.importe, 0n)).toBe(BigInt(CUADRO_ESPERADO.gastosCajaTotalCentavos));
  expect(gastos.movimientos.filter((m) => m.proveedor === 'Verdulería Ejemplo')).toHaveLength(4);
  expect(gastos.movimientos.filter((m) => m.proveedor === 'Limpieza Ejemplo' && (m.comentario ?? '').includes('Detergente'))).toHaveLength(3);
  expect(CUADRO_ESPERADO.gastosPorCuentaCentavos).toEqual({
    '1.1.06.01': 7_765_000,
    '5.3.04': 2_495_050,
    '5.3.02': 1_240_000,
  });

  expect(movimientos.movimientos).toEqual([
    expect.objectContaining({ fecha: '2026-11-22', sentido: 'salida', importe: 4500000n, comentario: 'Retiro del titular', tipoMovimiento: 'movimiento_caja' }),
  ]);

  expect(CUADRO_ESPERADO.saldoFinalCajaCentavos).toBe(
    CUADRO_ESPERADO.cajaInicialCentavos + CUADRO_ESPERADO.efectivoNetoCentavos
    - CUADRO_ESPERADO.gastosCajaTotalCentavos - CUADRO_ESPERADO.retiroTitularCentavos + CUADRO_ESPERADO.arqueo.diferenciaCentavos,
  );
  expect(validarCuadroEsperado()).toBe(true);
  expect(borradoresMesEjemplo()).toEqual(borradoresMesEjemplo());
});

async function encabezadoRoto(nombreArchivo: string, hoja: string, campo: string) {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load((await archivo(nombreArchivo)) as unknown as ExcelJS.Buffer);
  const worksheet = libro.getWorksheet(hoja)!;
  let cambiada = false;
  worksheet.eachRow((fila) => fila.eachCell((celda) => {
    if (String(celda.value) === campo) { celda.value = `${campo} roto`; cambiada = true; }
  }));
  expect(cambiada).toBe(true);
  return new Uint8Array(await libro.xlsx.writeBuffer());
}

test('control negativo: encabezado obligatorio roto y arqueo con diferencia sin motivo se ponen en rojo', async () => {
  const ventasRotas = await encabezadoRoto('ventas-noviembre-ejemplo.xlsx', ENCABEZADOS_FUDO.ventas.hojaPagos, ENCABEZADOS_FUDO.ventas.pagos.importe);
  await expect(leerFudoVentas(ventasRotas)).rejects.toThrow(/Monto/);
  const movimientosRotos = await encabezadoRoto('movimientos-caja-noviembre-ejemplo.xlsx', ENCABEZADOS_FUDO.movimientosCaja.hoja, ENCABEZADOS_FUDO.movimientosCaja.columnas.fecha);
  await expect(leerFudoMovimientosCaja(movimientosRotos)).rejects.toThrow(/Fecha/);

  const alterado = { ...CUADRO_ESPERADO, arqueo: { ...CUADRO_ESPERADO.arqueo, diferenciaCentavos: -50_001, motivo: '   ' } };
  expect(() => validarCuadroEsperado(alterado)).toThrow(/motivo/);
  const sinMotivo = { ...CUADRO_ESPERADO, arqueo: { ...CUADRO_ESPERADO.arqueo, motivo: '' } };
  expect(() => validarCuadroEsperado(sinMotivo)).toThrow(/motivo/);
});

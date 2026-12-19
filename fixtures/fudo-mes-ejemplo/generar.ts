// Generador determinista del set de prueba R1.1: noviembre 2026 de «Café Ejemplo» (30 días).
// Produce los 3 .xlsx con el formato exacto de ENCABEZADOS_FUDO y el cuadro de saldos esperados.
// Todos los datos son inventados. Uso: node fixtures/fudo-mes-ejemplo/generar.ts
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ExcelJS from 'exceljs';
import { ENCABEZADOS_FUDO } from '../../packages/importadores/src/fudo/encabezados.ts';

export const DIA_SIN_MOVIMIENTOS = 10;

type VentaMes = {
  dia: number; fecha: string; hora: string; id: string; medio: string; tipoVenta: string;
  mesa: string; montoCentavos: number; propinaCentavos: number;
};
type GastoMes = {
  dia: number; id: string; proveedor: string; categoria: string; subcategoria: string;
  comentario: string; montoCentavos: number; cuenta: string;
};

const VENTAS_MES: VentaMes[] = [];
for (let dia = 1; dia <= 30; dia += 1) {
  if (dia === DIA_SIN_MOVIMIENTOS) continue;
  const dd = String(dia).padStart(2, '0');
  const fecha = `${dd}/11/2026`;
  const medio = dia % 6 === 0 ? 'Billetera Nueva Ejemplo' : dia % 4 === 0 ? 'Mercado Pago QR' : 'Efectivo';
  VENTAS_MES.push({
    dia, fecha, hora: `10:${String((dia * 7) % 60).padStart(2, '0')}`, id: `V-202611${dd}-01`, medio,
    tipoVenta: 'Local', mesa: 'Mostrador', montoCentavos: 2_200_000 + ((dia * 9_137) % 1_800_000),
    propinaCentavos: dia === 8 ? 15_000 : dia === 20 ? 25_000 : 0,
  });
  if (dia % 3 === 0) {
    VENTAS_MES.push({
      dia, fecha, hora: `21:${String((dia * 3) % 60).padStart(2, '0')}`, id: `V-202611${dd}-02`, medio: 'PedidosYa',
      tipoVenta: 'Delivery', mesa: 'Delivery', montoCentavos: 1_100_000 + ((dia * 5_171) % 700_000), propinaCentavos: 0,
    });
  }
  if (dia === 17) {
    VENTAS_MES.push({
      dia, fecha, hora: '16:30', id: 'V-20261117-ANUL', medio: 'Efectivo', tipoVenta: 'Local', mesa: 'Mostrador',
      montoCentavos: -420_000, propinaCentavos: 0,
    });
  }
}

const GASTOS_MES: GastoMes[] = [
  { id: 'G-20261103-01', dia: 3, proveedor: 'Verdulería Ejemplo', categoria: 'Insumos', subcategoria: 'Frutas y verduras', comentario: 'Compra verdulería', montoCentavos: 1_850_000, cuenta: '1.1.06.01' },
  { id: 'G-20261111-02', dia: 11, proveedor: 'Verdulería Ejemplo', categoria: 'Insumos', subcategoria: 'Frutas y verduras', comentario: 'Compra verdulería', montoCentavos: 2_235_050, cuenta: '1.1.06.01' },
  { id: 'G-20261119-03', dia: 19, proveedor: 'Verdulería Ejemplo', categoria: 'Insumos', subcategoria: 'Frutas y verduras', comentario: 'Compra verdulería', montoCentavos: 1_680_000, cuenta: '1.1.06.01' },
  { id: 'G-20261127-04', dia: 27, proveedor: 'Verdulería Ejemplo', categoria: 'Insumos', subcategoria: 'Frutas y verduras', comentario: 'Compra verdulería', montoCentavos: 1_999_950, cuenta: '1.1.06.01' },
  { id: 'G-20261105-05', dia: 5, proveedor: 'Limpieza Ejemplo', categoria: 'Limpieza', subcategoria: 'Insumos de limpieza', comentario: 'Detergente y papel', montoCentavos: 840_000, cuenta: '5.3.04' },
  { id: 'G-20261114-06', dia: 14, proveedor: 'Limpieza Ejemplo', categoria: 'Limpieza', subcategoria: 'Insumos de limpieza', comentario: 'Detergente y papel', montoCentavos: 790_050, cuenta: '5.3.04' },
  { id: 'G-20261129-07', dia: 29, proveedor: 'Limpieza Ejemplo', categoria: 'Limpieza', subcategoria: 'Insumos de limpieza', comentario: 'Detergente extra', montoCentavos: 865_000, cuenta: '5.3.04' },
  { id: 'G-20261125-08', dia: 25, proveedor: 'Energía Ejemplo', categoria: 'Servicios', subcategoria: 'Electricidad', comentario: 'Factura de luz noviembre', montoCentavos: 1_240_000, cuenta: '5.3.02' },
];
const RETIRO_TITULAR = { id: 'M-20261122-01', dia: 22, fecha: '22/11/2026', montoCentavos: 4_500_000, comentario: 'Retiro del titular' };
const ARQUEO = { fecha: '2026-11-30', diferenciaCentavos: -50_000, motivo: 'Faltante de caja de prueba' };

export const CUADRO_ESPERADO = (() => {
  const sumar = (lista: VentaMes[], filtro: (v: VentaMes) => boolean) => lista.filter(filtro).reduce((a, v) => a + v.montoCentavos, 0);
  const ventasSalonCentavos = sumar(VENTAS_MES, (v) => v.medio !== 'PedidosYa');
  const ventasDeliveryCentavos = sumar(VENTAS_MES, (v) => v.medio === 'PedidosYa');
  const cajaInicialCentavos = 10_000_000;
  const efectivoNetoCentavos = sumar(VENTAS_MES, (v) => v.medio === 'Efectivo');
  const gastosPorCuentaCentavos: Record<string, number> = {};
  for (const g of GASTOS_MES) gastosPorCuentaCentavos[g.cuenta] = (gastosPorCuentaCentavos[g.cuenta] ?? 0) + g.montoCentavos;
  const gastosCajaTotalCentavos = GASTOS_MES.reduce((a, g) => a + g.montoCentavos, 0);
  const saldoCajaAntesArqueoCentavos = cajaInicialCentavos + efectivoNetoCentavos - gastosCajaTotalCentavos - RETIRO_TITULAR.montoCentavos;
  return {
    cajaInicialCentavos, ventasSalonCentavos, ventasDeliveryCentavos,
    ventasTotalesSinPropinasCentavos: ventasSalonCentavos + ventasDeliveryCentavos,
    propinasFudoCentavos: VENTAS_MES.reduce((a, v) => a + v.propinaCentavos, 0),
    anulacionesCentavos: 420_000, efectivoNetoCentavos, gastosPorCuentaCentavos, gastosCajaTotalCentavos,
    retiroTitularCentavos: RETIRO_TITULAR.montoCentavos, arqueo: ARQUEO, saldoCajaAntesArqueoCentavos,
    saldoFinalCajaCentavos: saldoCajaAntesArqueoCentavos + ARQUEO.diferenciaCentavos,
    saldosMediosCentavos: {
      '1.1.01.06.50': sumar(VENTAS_MES, (v) => v.medio === 'Mercado Pago QR' || v.medio === 'Billetera Nueva Ejemplo'),
      '1.1.01.06.05': ventasDeliveryCentavos,
    },
  };
})();

export type CuadroEsperado = typeof CUADRO_ESPERADO;

export function validarCuadroEsperado(cuadro: CuadroEsperado = CUADRO_ESPERADO): true {
  if (cuadro.arqueo.diferenciaCentavos !== 0 && cuadro.arqueo.motivo.trim().length === 0) {
    throw new Error('El arqueo con diferencia exige un motivo: el cuadro esperado se pone en rojo.');
  }
  if (cuadro.saldoFinalCajaCentavos !== cuadro.saldoCajaAntesArqueoCentavos + cuadro.arqueo.diferenciaCentavos) {
    throw new Error('El saldo final de Caja no coincide con el saldo previo al arqueo más su diferencia.');
  }
  if (cuadro.ventasSalonCentavos + cuadro.ventasDeliveryCentavos !== cuadro.ventasTotalesSinPropinasCentavos) {
    throw new Error('Las ventas de salón y delivery no suman el total sin propinas.');
  }
  const totalGastos = Object.values(cuadro.gastosPorCuentaCentavos).reduce((a, b) => a + b, 0);
  if (totalGastos !== cuadro.gastosCajaTotalCentavos) {
    throw new Error('Los gastos por cuenta no suman el total de gastos de caja.');
  }
  if (cuadro.saldoFinalCajaCentavos < 0) throw new Error('La Caja no puede quedar con saldo negativo.');
  return true;
}

type Hoja = (string | number)[][];
export type Borrador = { formato: 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja'; nombre: string; hojas: Record<string, Hoja> };

export function borradoresMesEjemplo(): Borrador[] {
  const titulos = (tipo: string): Hoja => [[`Café Ejemplo · Exportación de ${tipo}`], ['Período: 01/11/2026 al 30/11/2026'], ['Generado: 01/12/2026 09:00']];
  const V = ENCABEZADOS_FUDO.ventas.ventas;
  const P = ENCABEZADOS_FUDO.ventas.pagos;
  const PR = ENCABEZADOS_FUDO.ventas.propinas;
  const G = ENCABEZADOS_FUDO.gastos.gastos;
  const GP = ENCABEZADOS_FUDO.gastos.pagos;
  const M = ENCABEZADOS_FUDO.movimientosCaja.columnas;
  const money = (centavos: number) => {
    const abs = Math.abs(centavos);
    const enteros = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    return `${centavos < 0 ? '-' : ''}${enteros},${String(abs % 100).padStart(2, '0')}`;
  };

  const ventasFilas: Hoja = [];
  const pagosFilas: Hoja = [];
  const propinasFilas: Hoja = [];
  for (const v of VENTAS_MES) {
    const tipo = v.tipoVenta === 'Delivery' ? 'Delivery' : 'Local';
    ventasFilas.push([v.id, v.fecha, `${v.fecha} ${v.hora}`, 'Sí', 'Caja Principal', 'Cerrada', '', v.mesa, '', '', 'Camarero Ejemplo', v.medio, money(v.montoCentavos), 'No', v.tipoVenta, '', '', '']);
    pagosFilas.push([v.id, `${v.fecha} ${v.hora}`, v.medio, money(v.montoCentavos), 'Caja Principal', '', 'Camarero Ejemplo', tipo, '', v.mesa, 'No']);
    if (v.propinaCentavos > 0) propinasFilas.push([v.id, money(v.propinaCentavos), 'No', 'Camarero Ejemplo']);
  }
  const fecha = (dia: number) => `${String(dia).padStart(2, '0')}/11/2026`;
  const gastosFilas: Hoja = GASTOS_MES.map((g) => [g.id, fecha(g.dia), fecha(g.dia), g.proveedor, g.categoria, g.subcategoria, g.comentario, 'Pagado', money(g.montoCentavos), '', '', '', 'Titular Ejemplo', 'No']);
  const pagosGastos: Hoja = GASTOS_MES.map((g) => [g.id, `P-${g.id}`, fecha(g.dia), money(g.montoCentavos), 'Efectivo', 'Si', 'Caja Principal', 'No']);
  const movimientos: Hoja = [[RETIRO_TITULAR.id, RETIRO_TITULAR.fecha, 'Caja Principal', 'Egreso', money(RETIRO_TITULAR.montoCentavos), 'Titular Ejemplo', RETIRO_TITULAR.comentario, 'No']];

  return [
    {
      formato: 'fudo_ventas', nombre: 'ventas-noviembre-ejemplo.xlsx',
      hojas: {
        [ENCABEZADOS_FUDO.ventas.hojaVentas]: [...titulos('Ventas'), [V.id, V.fecha, V.creacion, V.cerrada, V.caja, V.estado, V.cliente, V.mesa, V.sala, V.personas, V.camarero, V.medioPago, V.total, V.fiscal, V.tipoVenta, V.comentario, V.origen, V.idOrigen], ...ventasFilas],
        [ENCABEZADOS_FUDO.ventas.hojaPagos]: [[P.ventaId, P.fecha, P.medioPago, P.importe, P.caja, P.cliente, P.camarero, P.tipoVenta, P.sala, P.mesa, P.cancelado], ...pagosFilas],
        [ENCABEZADOS_FUDO.ventas.hojaPropinas]: [[PR.ventaId, PR.valor, PR.cancelada, PR.creadoPor], ...propinasFilas],
      },
    },
    {
      formato: 'fudo_gastos', nombre: 'gastos-noviembre-ejemplo.xlsx',
      hojas: {
        [ENCABEZADOS_FUDO.gastos.hojaGastos]: [...titulos('Gastos'), [G.id, G.fecha, G.fechaVencimiento, G.proveedor, G.categoria, G.subcategoria, G.comentario, G.estadoPago, G.importe, G.numeroFiscal, G.tipoComprobante, G.numeroComprobante, G.creadoPor, G.cancelado], ...gastosFilas],
        [ENCABEZADOS_FUDO.gastos.hojaPagos]: [['Café Ejemplo · Pagos de Gastos'], [GP.gastoId, GP.pagoId, GP.fecha, GP.importe, GP.medioPago, GP.deCaja, GP.caja, GP.cancelado], ...pagosGastos],
      },
    },
    {
      formato: 'fudo_movimientos_caja', nombre: 'movimientos-caja-noviembre-ejemplo.xlsx',
      hojas: {
        [ENCABEZADOS_FUDO.movimientosCaja.hoja]: [...titulos('Movimientos de caja'), [M.id, M.fecha, M.caja, M.tipo, M.importe, M.creadoPor, M.comentario, M.cancelado], ...movimientos],
      },
    },
  ];
}

export async function crearBuffers(): Promise<{ formato: Borrador['formato']; nombre: string; contenido: Buffer }[]> {
  const salida: { formato: Borrador['formato']; nombre: string; contenido: Buffer }[] = [];
  for (const borrador of borradoresMesEjemplo()) {
    const libro = new ExcelJS.Workbook();
    libro.created = new Date('2026-12-01T12:00:00.000Z');
    libro.modified = new Date('2026-12-01T12:00:00.000Z');
    for (const [nombreHoja, filas] of Object.entries(borrador.hojas)) {
      const hoja = libro.addWorksheet(nombreHoja);
      for (const fila of filas) hoja.addRow(fila);
    }
    salida.push({ formato: borrador.formato, nombre: borrador.nombre, contenido: Buffer.from(await libro.xlsx.writeBuffer()) });
  }
  return salida;
}

export async function escribirArchivos(destino = path.dirname(fileURLToPath(import.meta.url))) {
  const archivos = await crearBuffers();
  for (const archivo of archivos) await writeFile(path.join(destino, archivo.nombre), archivo.contenido);
  return archivos.map((a) => a.nombre);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  validarCuadroEsperado();
  console.log(JSON.stringify({ archivos: await escribirArchivos(), cuadroEsperado: CUADRO_ESPERADO }, null, 2));
}

import ExcelJS from 'exceljs';

import { ErrorDeFormato } from '../csv-generico';
import { ENCABEZADOS_FUDO } from './encabezados';
import type { MovimientoFudo, ResumenFudo, TipoArchivoFudo } from './tipos';

const MAXIMO_FILAS = 5000;

function normalizarClave(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function textoDeCelda(valor: ExcelJS.CellValue): string {
  if (valor === null || valor === undefined) return '';
  if (typeof valor === 'string') return valor.trim();
  if (typeof valor === 'number') return valor.toString();
  if (typeof valor === 'boolean') return valor ? 'true' : 'false';
  if (valor instanceof Date) return fechaDesdeDate(valor);
  if (typeof valor === 'object') {
    if ('result' in valor && valor.result !== undefined) return textoDeCelda(valor.result);
    if ('richText' in valor && Array.isArray(valor.richText)) {
      return valor.richText.map((parte) => parte.text).join('').trim();
    }
    if ('text' in valor && typeof valor.text === 'string') return valor.text.trim();
  }
  return '';
}

function fechaDesdeDate(fecha: Date): string {
  const anio = fecha.getUTCFullYear();
  const mes = String(fecha.getUTCMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getUTCDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

function fechaIsoDesdeCelda(valor: ExcelJS.CellValue, linea: number, hoja: string): string {
  if (valor instanceof Date && !isNaN(valor.getTime())) {
    return fechaDesdeDate(valor);
  }
  const texto = textoDeCelda(valor);
  if (!texto) {
    throw new ErrorDeFormato(linea, `Hoja ${hoja}: falta la fecha.`);
  }
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/.exec(texto);
  if (iso) {
    return validarFechaCalendario(iso[1], iso[2], iso[3], linea, hoja);
  }
  const arg = /^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s.*)?$/.exec(texto);
  if (arg) {
    return validarFechaCalendario(arg[3], arg[2].padStart(2, '0'), arg[1].padStart(2, '0'), linea, hoja);
  }
  throw new ErrorDeFormato(linea, `Hoja ${hoja}: la fecha "${texto}" no es válida (usá DD/MM/AAAA o AAAA-MM-DD).`);
}

function validarFechaCalendario(anioTxt: string, mesTxt: string, diaTxt: string, linea: number, hoja: string): string {
  const anio = parseInt(anioTxt, 10);
  const mes = parseInt(mesTxt, 10);
  const dia = parseInt(diaTxt, 10);
  const bisiesto = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
  const diasDelMes = [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mes - 1];
  if (anio < 1900 || !diasDelMes || dia < 1 || dia > diasDelMes) {
    throw new ErrorDeFormato(linea, `Hoja ${hoja}: la fecha ${diaTxt}/${mesTxt}/${anioTxt} no existe.`);
  }
  return `${anioTxt}-${mesTxt}-${diaTxt}`;
}

// G6: conversión estricta a centavos enteros (bigint) sin parseFloat, Number ni Math.
export function centavosDesdeCelda(valor: ExcelJS.CellValue, linea: number, hoja: string, campo: string): bigint {
  if (valor === null || valor === undefined || valor === '') return 0n;
  if (typeof valor === 'object' && 'result' in valor && valor.result !== undefined) {
    return centavosDesdeCelda(valor.result, linea, hoja, campo);
  }
  let texto: string;
  if (typeof valor === 'number') {
    if (!isFinite(valor)) {
      throw new ErrorDeFormato(linea, `Hoja ${hoja}: ${campo} no es un importe válido.`);
    }
    texto = valor.toFixed(2);
  } else {
    texto = textoDeCelda(valor);
  }
  const limpio = texto.replace(/^\$\s*/, '').replace(/\s+/g, '').replace(/−/g, '-');
  if (!limpio) return 0n;

  // Formato argentino con miles y coma decimal (ej. 1.284.350,50 o -12.500,00) o coma decimal sola (1500,50)
  const formatoArg = /^(-?)(\d{1,3}(?:\.\d{3})+|\d{1,16})(?:,(\d{1,2}))?$/.exec(limpio);
  if (formatoArg && (limpio.includes(',') || (limpio.includes('.') && /^-?\d{1,3}(?:\.\d{3})+$/.test(limpio)))) {
    const enteros = formatoArg[2].replace(/\./g, '');
    const centavos = BigInt(enteros) * 100n + BigInt((formatoArg[3] ?? '').padEnd(2, '0'));
    return formatoArg[1] === '-' ? -centavos : centavos;
  }

  // Formato con punto decimal (ej. 1284.50, -3200.5, 1284) o miles con coma y punto decimal (1,284.50)
  const formatoPunto = /^(-?)(\d{1,3}(?:,\d{3})+|\d{1,16})(?:\.(\d{1,2}))?$/.exec(limpio);
  if (formatoPunto) {
    const enteros = formatoPunto[2].replace(/,/g, '');
    const centavos = BigInt(enteros) * 100n + BigInt((formatoPunto[3] ?? '').padEnd(2, '0'));
    return formatoPunto[1] === '-' ? -centavos : centavos;
  }

  throw new ErrorDeFormato(linea, `Hoja ${hoja}: ${campo} ("${texto}") no tiene un formato de importe válido.`);
}

function buscarHoja(libro: ExcelJS.Workbook, nombreEsperado: string): ExcelJS.Worksheet | undefined {
  const objetivo = normalizarClave(nombreEsperado);
  return libro.worksheets.find((hoja) => normalizarClave(hoja.name) === objetivo);
}

function mapearColumnas(hoja: ExcelJS.Worksheet): Map<string, number> {
  const mapa = new Map<string, number>();
  const primeraFila = hoja.getRow(1);
  primeraFila.eachCell({ includeEmpty: false }, (celda, numeroColumna) => {
    const clave = normalizarClave(textoDeCelda(celda.value));
    if (clave && !mapa.has(clave)) {
      mapa.set(clave, numeroColumna);
    }
  });
  return mapa;
}

function columnaObligatoria(mapa: Map<string, number>, nombre: string, nombreHoja: string): number {
  const indice = mapa.get(normalizarClave(nombre));
  if (!indice) {
    throw new ErrorDeFormato(1, `Hoja ${nombreHoja}: falta la columna obligatoria "${nombre}".`);
  }
  return indice;
}

function columnaOpcional(mapa: Map<string, number>, nombre: string): number | null {
  return mapa.get(normalizarClave(nombre)) ?? null;
}

function filaVacia(fila: ExcelJS.Row, columnas: number[]): boolean {
  return columnas.every((col) => textoDeCelda(fila.getCell(col).value) === '');
}

function recortarConcepto(texto: string): string {
  const limpio = texto.replace(/\s+/g, ' ').trim();
  return limpio.length > 200 ? limpio.slice(0, 200) : limpio;
}

async function abrirExcel(contenido: Uint8Array): Promise<ExcelJS.Workbook> {
  if (!(contenido instanceof Uint8Array) || contenido.byteLength === 0) {
    throw new ErrorDeFormato(null, 'El archivo está vacío o no es un Excel (.xlsx) válido.');
  }
  const libro = new ExcelJS.Workbook();
  try {
    await libro.xlsx.load(contenido as unknown as ExcelJS.Buffer);
  } catch {
    throw new ErrorDeFormato(null, 'No pudimos leer el archivo Excel (.xlsx). Revisá que no esté dañado.');
  }
  return libro;
}

export async function leerFudoVentas(contenido: Uint8Array): Promise<ResumenFudo> {
  const libro = await abrirExcel(contenido);
  const cfg = ENCABEZADOS_FUDO.ventas;
  const hojaPagos = buscarHoja(libro, cfg.hojaPagos);
  const hojaAdiciones = buscarHoja(libro, cfg.hojaAdiciones);
  if (!hojaPagos) {
    throw new ErrorDeFormato(null, `El archivo de Ventas de Fudo debe incluir la hoja "${cfg.hojaPagos}".`);
  }
  if (!hojaAdiciones) {
    throw new ErrorDeFormato(null, `El archivo de Ventas de Fudo debe incluir la hoja "${cfg.hojaAdiciones}".`);
  }

  // 1. Leer hoja Adiciones para detectar ventas canceladas, cortesías y metadatos (canal, cliente)
  const colsAd = mapearColumnas(hojaAdiciones);
  const colAdVentaId = columnaObligatoria(colsAd, cfg.adiciones.ventaId, hojaAdiciones.name);
  const colAdEstado = columnaOpcional(colsAd, cfg.adiciones.estado);
  const colAdCanal = columnaOpcional(colsAd, cfg.adiciones.canal);
  const colAdCliente = columnaOpcional(colsAd, cfg.adiciones.cliente);
  const colAdTotal = columnaOpcional(colsAd, cfg.adiciones.total);

  type InfoAdicion = {
    cancelada: boolean;
    cortesia: boolean;
    canal: string | null;
    cliente: string | null;
  };
  const adiciones = new Map<string, InfoAdicion>();
  const estadosCancelados = new Set<string>(cfg.estadosCancelados);
  const estadosCortesia = new Set<string>(cfg.estadosCortesia);
  let ventasCanceladasOmitidas = 0;
  let cortesiasOmitidas = 0;

  for (let i = 2; i <= hojaAdiciones.rowCount; i += 1) {
    const fila = hojaAdiciones.getRow(i);
    if (filaVacia(fila, [colAdVentaId])) continue;
    const ventaId = textoDeCelda(fila.getCell(colAdVentaId).value);
    if (!ventaId) continue;
    const estado = colAdEstado ? normalizarClave(textoDeCelda(fila.getCell(colAdEstado).value)) : '';
    const totalCentavos = colAdTotal ? centavosDesdeCelda(fila.getCell(colAdTotal).value, i, hojaAdiciones.name, cfg.adiciones.total) : null;
    const cancelada = estadosCancelados.has(estado);
    const cortesia = !cancelada && (estadosCortesia.has(estado) || (totalCentavos !== null && totalCentavos === 0n));
    adiciones.set(ventaId, {
      cancelada,
      cortesia,
      canal: colAdCanal ? textoDeCelda(fila.getCell(colAdCanal).value) || null : null,
      cliente: colAdCliente ? textoDeCelda(fila.getCell(colAdCliente).value) || null : null,
    });
  }

  // 2. Leer hoja Pagos (un pago dividido son varios renglones con el mismo ventaId)
  const colsPagos = mapearColumnas(hojaPagos);
  const colVentaId = columnaOpcional(colsPagos, cfg.pagos.ventaId);
  const colFecha = columnaObligatoria(colsPagos, cfg.pagos.fecha, hojaPagos.name);
  const colMedio = columnaObligatoria(colsPagos, cfg.pagos.medioPago, hojaPagos.name);
  const colImporte = columnaObligatoria(colsPagos, cfg.pagos.importe, hojaPagos.name);
  const colPropina = columnaOpcional(colsPagos, cfg.pagos.propina);
  const colEstado = columnaOpcional(colsPagos, cfg.pagos.estado);
  const colCliente = columnaOpcional(colsPagos, cfg.pagos.cliente);
  const colCanal = columnaOpcional(colsPagos, cfg.pagos.canal);
  const colComentario = columnaOpcional(colsPagos, cfg.pagos.comentario);

  const movimientos: MovimientoFudo[] = [];
  const mediosSet = new Map<string, string>();
  const conteoPorVenta = new Map<string, number>();
  let totalPropinasCentavos = 0n;

  const colsChequeo = [colFecha, colMedio, colImporte];
  for (let i = 2; i <= hojaPagos.rowCount; i += 1) {
    const fila = hojaPagos.getRow(i);
    if (filaVacia(fila, colsChequeo)) continue;

    const ventaId = colVentaId ? textoDeCelda(fila.getCell(colVentaId).value) || null : null;
    const adicion = ventaId ? adiciones.get(ventaId) : undefined;
    const estadoPago = colEstado ? normalizarClave(textoDeCelda(fila.getCell(colEstado).value)) : '';

    if (estadosCancelados.has(estadoPago) || adicion?.cancelada) {
      ventasCanceladasOmitidas += 1;
      continue;
    }

    const fecha = fechaIsoDesdeCelda(fila.getCell(colFecha).value, i, hojaPagos.name);
    const medioPago = textoDeCelda(fila.getCell(colMedio).value);
    if (!medioPago) {
      throw new ErrorDeFormato(i, `Hoja ${hojaPagos.name}: falta el medio de pago.`);
    }
    const importeConSigno = centavosDesdeCelda(fila.getCell(colImporte).value, i, hojaPagos.name, cfg.pagos.importe);
    const propina = colPropina ? centavosDesdeCelda(fila.getCell(colPropina).value, i, hojaPagos.name, cfg.pagos.propina) : 0n;
    if (propina < 0n) {
      throw new ErrorDeFormato(i, `Hoja ${hojaPagos.name}: la propina no puede ser negativa.`);
    }

    if (adicion?.cortesia || (importeConSigno === 0n && propina === 0n)) {
      cortesiasOmitidas += 1;
      continue;
    }
    if (importeConSigno === 0n) {
      throw new ErrorDeFormato(i, `Hoja ${hojaPagos.name}: el importe del pago no puede ser cero.`);
    }

    if (movimientos.length >= MAXIMO_FILAS) {
      throw new ErrorDeFormato(i, `El archivo supera el máximo de ${MAXIMO_FILAS} movimientos.`);
    }

    const claveMedio = medioPago.toLowerCase();
    if (!mediosSet.has(claveMedio)) mediosSet.set(claveMedio, medioPago);
    if (ventaId) conteoPorVenta.set(ventaId, (conteoPorVenta.get(ventaId) ?? 0) + 1);
    totalPropinasCentavos += propina;

    const canalOrigen = (colCanal ? textoDeCelda(fila.getCell(colCanal).value) || null : null) ?? adicion?.canal ?? null;
    const cliente = (colCliente ? textoDeCelda(fila.getCell(colCliente).value) || null : null) ?? adicion?.cliente ?? null;
    const comentario = colComentario ? textoDeCelda(fila.getCell(colComentario).value) || null : null;
    const esAnulacion = importeConSigno < 0n;
    const importe = esAnulacion ? -importeConSigno : importeConSigno;
    const partesConcepto = [
      esAnulacion ? 'Anulación Fudo' : 'Venta Fudo',
      medioPago,
      ventaId ? `#${ventaId}` : null,
      cliente ? `(${cliente})` : null,
    ].filter(Boolean);

    movimientos.push(Object.freeze({
      linea: i,
      hoja: hojaPagos.name,
      fecha,
      concepto: recortarConcepto(partesConcepto.join(' · ')),
      sentido: esAnulacion ? 'salida' : 'entrada',
      importe,
      propina,
      medioPago,
      ventaId,
      canalOrigen,
      proveedor: null,
      cliente,
      comentario,
      tipoMovimiento: esAnulacion ? 'anulacion' : 'venta',
      requiereIa: false,
    }));
  }

  if (movimientos.length === 0) {
    throw new ErrorDeFormato(null, 'El archivo de Ventas de Fudo no trae pagos válidos para importar.');
  }

  let pagosDivididos = 0;
  for (const cantidad of conteoPorVenta.values()) {
    if (cantidad > 1) pagosDivididos += 1;
  }

  return Object.freeze({
    tipo: 'fudo_ventas',
    movimientos: Object.freeze(movimientos),
    mediosDetectados: Object.freeze([...mediosSet.values()].sort((a, b) => a.localeCompare(b, 'es'))),
    ventasCanceladasOmitidas,
    cortesiasOmitidas,
    pagosDivididos,
    totalPropinasCentavos,
  });
}

export async function leerFudoGastos(contenido: Uint8Array): Promise<ResumenFudo> {
  const libro = await abrirExcel(contenido);
  const cfg = ENCABEZADOS_FUDO.gastos;
  const hoja = buscarHoja(libro, cfg.hoja) ?? libro.worksheets[0];
  if (!hoja) {
    throw new ErrorDeFormato(null, `El archivo de Gastos de Fudo debe incluir la hoja "${cfg.hoja}".`);
  }

  const cols = mapearColumnas(hoja);
  const colFecha = columnaObligatoria(cols, cfg.columnas.fecha, hoja.name);
  const colImporte = columnaObligatoria(cols, cfg.columnas.importe, hoja.name);
  const colProveedor = columnaOpcional(cols, cfg.columnas.proveedor);
  const colCategoria = columnaOpcional(cols, cfg.columnas.categoria);
  const colComentario = columnaOpcional(cols, cfg.columnas.comentario);
  const colMedio = columnaOpcional(cols, cfg.columnas.medioPago);
  const colEstado = columnaOpcional(cols, cfg.columnas.estado);

  const estadosCancelados = new Set<string>(cfg.estadosCancelados);
  const movimientos: MovimientoFudo[] = [];
  const mediosSet = new Map<string, string>();
  let ventasCanceladasOmitidas = 0;

  for (let i = 2; i <= hoja.rowCount; i += 1) {
    const fila = hoja.getRow(i);
    if (filaVacia(fila, [colFecha, colImporte])) continue;
    const estado = colEstado ? normalizarClave(textoDeCelda(fila.getCell(colEstado).value)) : '';
    if (estadosCancelados.has(estado)) {
      ventasCanceladasOmitidas += 1;
      continue;
    }

    const fecha = fechaIsoDesdeCelda(fila.getCell(colFecha).value, i, hoja.name);
    const importeConSigno = centavosDesdeCelda(fila.getCell(colImporte).value, i, hoja.name, cfg.columnas.importe);
    const importe = importeConSigno < 0n ? -importeConSigno : importeConSigno;
    if (importe === 0n) {
      throw new ErrorDeFormato(i, `Hoja ${hoja.name}: el importe del gasto no puede ser cero.`);
    }
    if (movimientos.length >= MAXIMO_FILAS) {
      throw new ErrorDeFormato(i, `El archivo supera el máximo de ${MAXIMO_FILAS} movimientos.`);
    }

    const proveedor = colProveedor ? textoDeCelda(fila.getCell(colProveedor).value) || null : null;
    const categoria = colCategoria ? textoDeCelda(fila.getCell(colCategoria).value) || null : null;
    const comentario = colComentario ? textoDeCelda(fila.getCell(colComentario).value) || null : null;
    const medioPago = colMedio ? textoDeCelda(fila.getCell(colMedio).value) || null : null;
    if (medioPago) {
      const claveMedio = medioPago.toLowerCase();
      if (!mediosSet.has(claveMedio)) mediosSet.set(claveMedio, medioPago);
    }

    const partes = [proveedor, categoria, comentario].filter(Boolean);
    const requiereIa = !proveedor && !categoria && !comentario;
    const concepto = recortarConcepto(partes.length > 0 ? partes.join(' · ') : `Gasto de caja · fila ${i}`);

    movimientos.push(Object.freeze({
      linea: i,
      hoja: hoja.name,
      fecha,
      concepto,
      sentido: 'salida',
      importe,
      propina: 0n,
      medioPago,
      ventaId: null,
      canalOrigen: null,
      proveedor,
      cliente: null,
      comentario,
      tipoMovimiento: 'gasto',
      requiereIa,
    }));
  }

  if (movimientos.length === 0) {
    throw new ErrorDeFormato(null, 'El archivo de Gastos de Fudo no trae gastos válidos para importar.');
  }

  return Object.freeze({
    tipo: 'fudo_gastos',
    movimientos: Object.freeze(movimientos),
    mediosDetectados: Object.freeze([...mediosSet.values()].sort((a, b) => a.localeCompare(b, 'es'))),
    ventasCanceladasOmitidas,
    cortesiasOmitidas: 0,
    pagosDivididos: 0,
    totalPropinasCentavos: 0n,
  });
}

export async function leerFudoMovimientosCaja(contenido: Uint8Array): Promise<ResumenFudo> {
  const libro = await abrirExcel(contenido);
  const cfg = ENCABEZADOS_FUDO.movimientosCaja;
  const hoja = buscarHoja(libro, cfg.hoja) ?? libro.worksheets[0];
  if (!hoja) {
    throw new ErrorDeFormato(null, `El archivo de Movimientos de caja de Fudo debe incluir la hoja "${cfg.hoja}".`);
  }

  const cols = mapearColumnas(hoja);
  const colFecha = columnaObligatoria(cols, cfg.columnas.fecha, hoja.name);
  const colTipo = columnaObligatoria(cols, cfg.columnas.tipo, hoja.name);
  const colImporte = columnaObligatoria(cols, cfg.columnas.importe, hoja.name);
  const colComentario = columnaOpcional(cols, cfg.columnas.comentario);
  const colMedio = columnaOpcional(cols, cfg.columnas.medioPago);
  const colEstado = columnaOpcional(cols, cfg.columnas.estado);

  const estadosCancelados = new Set<string>(cfg.estadosCancelados);
  const tiposEntrada = new Set<string>(cfg.tiposEntrada);
  const tiposSalida = new Set<string>(cfg.tiposSalida);
  const movimientos: MovimientoFudo[] = [];
  const mediosSet = new Map<string, string>();
  let ventasCanceladasOmitidas = 0;

  for (let i = 2; i <= hoja.rowCount; i += 1) {
    const fila = hoja.getRow(i);
    if (filaVacia(fila, [colFecha, colTipo, colImporte])) continue;
    const estado = colEstado ? normalizarClave(textoDeCelda(fila.getCell(colEstado).value)) : '';
    if (estadosCancelados.has(estado)) {
      ventasCanceladasOmitidas += 1;
      continue;
    }

    const fecha = fechaIsoDesdeCelda(fila.getCell(colFecha).value, i, hoja.name);
    const tipoOriginal = textoDeCelda(fila.getCell(colTipo).value);
    const tipoNorm = normalizarClave(tipoOriginal);
    const importeConSigno = centavosDesdeCelda(fila.getCell(colImporte).value, i, hoja.name, cfg.columnas.importe);
    if (importeConSigno === 0n) {
      throw new ErrorDeFormato(i, `Hoja ${hoja.name}: el importe del movimiento no puede ser cero.`);
    }
    if (movimientos.length >= MAXIMO_FILAS) {
      throw new ErrorDeFormato(i, `El archivo supera el máximo de ${MAXIMO_FILAS} movimientos.`);
    }

    let sentido: 'entrada' | 'salida';
    let requiereIa = false;
    if (tiposEntrada.has(tipoNorm)) {
      sentido = 'entrada';
    } else if (tiposSalida.has(tipoNorm)) {
      sentido = 'salida';
    } else {
      sentido = importeConSigno > 0n ? 'entrada' : 'salida';
      requiereIa = true;
    }

    const importe = importeConSigno < 0n ? -importeConSigno : importeConSigno;
    const comentario = colComentario ? textoDeCelda(fila.getCell(colComentario).value) || null : null;
    const medioPago = colMedio ? textoDeCelda(fila.getCell(colMedio).value) || null : null;
    if (medioPago) {
      const claveMedio = medioPago.toLowerCase();
      if (!mediosSet.has(claveMedio)) mediosSet.set(claveMedio, medioPago);
    }

    const partes = [tipoOriginal || 'Movimiento de caja', comentario].filter(Boolean);
    movimientos.push(Object.freeze({
      linea: i,
      hoja: hoja.name,
      fecha,
      concepto: recortarConcepto(partes.join(' · ')),
      sentido,
      importe,
      propina: 0n,
      medioPago,
      ventaId: null,
      canalOrigen: null,
      proveedor: null,
      cliente: null,
      comentario,
      tipoMovimiento: 'movimiento_caja',
      requiereIa,
    }));
  }

  if (movimientos.length === 0) {
    throw new ErrorDeFormato(null, 'El archivo de Movimientos de caja de Fudo no trae movimientos válidos.');
  }

  return Object.freeze({
    tipo: 'fudo_movimientos_caja',
    movimientos: Object.freeze(movimientos),
    mediosDetectados: Object.freeze([...mediosSet.values()].sort((a, b) => a.localeCompare(b, 'es'))),
    ventasCanceladasOmitidas,
    cortesiasOmitidas: 0,
    pagosDivididos: 0,
    totalPropinasCentavos: 0n,
  });
}

export function leerArchivoFudo(tipo: TipoArchivoFudo, contenido: Uint8Array): Promise<ResumenFudo> {
  if (tipo === 'fudo_ventas') return leerFudoVentas(contenido);
  if (tipo === 'fudo_gastos') return leerFudoGastos(contenido);
  return leerFudoMovimientosCaja(contenido);
}

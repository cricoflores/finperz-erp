import ExcelJS from 'exceljs';

import { ErrorDeFormato } from '../csv-generico';
import { ENCABEZADOS_FUDO } from './encabezados';
import type { MovimientoFudo, ResumenFudo, TipoArchivoFudo } from './tipos';

const MAXIMO_FILAS = 5000;
const MAXIMO_FILAS_ENCABEZADO = 10;

function normalizarClave(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[Nn]\u0303/g, 'ñ')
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

function esAfirmativo(valor: ExcelJS.CellValue): boolean {
  const texto = normalizarClave(textoDeCelda(valor));
  return valor === true || (ENCABEZADOS_FUDO.valoresAfirmativos as readonly string[]).includes(texto);
}

function fechaDesdeDate(fecha: Date): string {
  const anio = fecha.getUTCFullYear();
  const mes = String(fecha.getUTCMonth() + 1).padStart(2, '0');
  const dia = String(fecha.getUTCDate()).padStart(2, '0');
  return `${anio}-${mes}-${dia}`;
}

function horaDesdeCelda(valor: ExcelJS.CellValue, aceptarMedianoche = false): number | null {
  if (valor === null || valor === undefined) return null;
  if (valor instanceof Date && !isNaN(valor.getTime())) {
    const h = valor.getUTCHours();
    const m = valor.getUTCMinutes();
    const s = valor.getUTCSeconds();
    if (!aceptarMedianoche && h === 0 && m === 0 && s === 0) return null;
    return h;
  }
  const texto = textoDeCelda(valor);
  if (!texto) return null;
  const match = /(?:^|[T\s])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?/.exec(texto);
  if (!match) return null;
  return parseInt(match[1], 10);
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

function numeroADecimalExacto(valor: number): string {
  const texto = valor.toString();
  if (!/[eE]/.test(texto)) return texto;
  const negativo = texto.startsWith('-');
  const sinSigno = negativo ? texto.slice(1) : texto;
  const [mantisa, expTxt] = sinSigno.toLowerCase().split('e');
  const exp = parseInt(expTxt, 10);
  const [enteros, decimales = ''] = mantisa.split('.');
  const digitos = enteros + decimales;
  const posicion = enteros.length + exp;
  let resultado: string;
  if (posicion <= 0) {
    resultado = `0.${'0'.repeat(-posicion)}${digitos}`;
  } else if (posicion >= digitos.length) {
    resultado = `${digitos}${'0'.repeat(posicion - digitos.length)}`;
  } else {
    resultado = `${digitos.slice(0, posicion)}.${digitos.slice(posicion)}`;
  }
  return negativo ? `-${resultado}` : resultado;
}

function centavosDesdePartes(
  signo: string,
  enterosTxt: string,
  decimalesTxt: string,
  textoOriginal: string,
  linea: number,
  hoja: string,
  campo: string,
): bigint {
  const resto = decimalesTxt.slice(2);
  if (resto && /[^0]/.test(resto)) {
    throw new ErrorDeFormato(
      linea,
      `Hoja ${hoja}: ${campo} ("${textoOriginal}") tiene más de dos decimales. Redondealo antes de importar.`,
    );
  }
  const dec = decimalesTxt.slice(0, 2).padEnd(2, '0');
  const centavos = BigInt(enterosTxt) * 100n + BigInt(dec);
  return signo === '-' ? -centavos : centavos;
}

// G6: conversión estricta a centavos enteros (bigint) sin toFixed ni redondeo en punto flotante.
// Regla común para números y textos: acepta hasta 2 decimales (y ceros finales sin valor);
// rechaza cualquier precisión extra distinta de cero.
export function centavosDesdeCelda(valor: ExcelJS.CellValue, linea: number, hoja: string, campo: string): bigint {
  if (valor === null || valor === undefined || valor === '') return 0n;
  if (typeof valor === 'object' && 'result' in valor && valor.result !== undefined) {
    return centavosDesdeCelda(valor.result, linea, hoja, campo);
  }
  if (typeof valor === 'number') {
    if (!isFinite(valor)) {
      throw new ErrorDeFormato(linea, `Hoja ${hoja}: ${campo} no es un importe válido.`);
    }
    const exacto = numeroADecimalExacto(valor);
    const matchNum = /^(-?)(\d+)(?:\.(\d+))?$/.exec(exacto);
    if (!matchNum) {
      throw new ErrorDeFormato(linea, `Hoja ${hoja}: ${campo} ("${exacto}") no tiene un formato de importe válido.`);
    }
    return centavosDesdePartes(matchNum[1], matchNum[2], matchNum[3] ?? '', exacto, linea, hoja, campo);
  }

  const texto = textoDeCelda(valor);
  const limpio = texto.replace(/^\$\s*/, '').replace(/\s+/g, '').replace(/−/g, '-');
  if (!limpio) return 0n;

  // Formato argentino estricto: el punto separa miles (grupos de 3 dígitos) y la coma separa decimales.
  // Cualquier texto ambiguo o con punto decimal (ej. "12.50" o "1840.500") se rechaza sin adivinar.
  const formatoArg = /^(-?)(\d{1,3}(?:\.\d{3})+|\d{1,16})(?:,(\d+))?$/.exec(limpio);
  if (formatoArg) {
    const enteros = formatoArg[2].replace(/\./g, '');
    return centavosDesdePartes(formatoArg[1], enteros, formatoArg[3] ?? '', texto, linea, hoja, campo);
  }

  throw new ErrorDeFormato(
    linea,
    `Hoja ${hoja}: ${campo} ("${texto}") no tiene un formato de importe argentino válido (usá punto para miles y coma para decimales, ej. 12.500,50).`,
  );
}

type ImporteLeido = { centavos: bigint; error?: string; ilegible?: boolean };

// #331: un importe o una propina que no sirven no frenan acá, porque el lector no conoce el inicio del libro.
// La fila viaja marcada con el mensaje de siempre y la base decide: la saltea si es anterior o frena el archivo.
function leerImporte(leer: () => bigint, validar?: (centavos: bigint) => void): ImporteLeido {
  let leido: bigint | undefined;
  try {
    leido = leer();
    validar?.(leido);
    return { centavos: leido };
  } catch (error) {
    if (!(error instanceof ErrorDeFormato)) throw error;
    // El cero se puede sumar; lo ilegible y lo negativo, no.
    return { centavos: 0n, error: error.message, ilegible: leido !== 0n };
  }
}

const marcas = (error: string | undefined, ilegible?: boolean) =>
  (error ? { errorFormato: error.slice(0, 300), ...(ilegible ? { importeIlegible: true } : {}) } : {});

function buscarHoja(libro: ExcelJS.Workbook, nombreEsperado: string): ExcelJS.Worksheet | undefined {
  const objetivo = normalizarClave(nombreEsperado);
  return libro.worksheets.find((hoja) => normalizarClave(hoja.name) === objetivo);
}

function tieneColumnas(hoja: ExcelJS.Worksheet, columnas: readonly string[]): boolean {
  const limite = hoja.rowCount < MAXIMO_FILAS_ENCABEZADO ? hoja.rowCount : MAXIMO_FILAS_ENCABEZADO;
  for (let fila = 1; fila <= limite; fila += 1) {
    const mapa = mapearFila(hoja.getRow(fila));
    if (columnas.every((columna) => mapa.has(normalizarClave(columna)))) return true;
  }
  return false;
}

// Reconoce el archivo por sus hojas y encabezados característicos de cada paso, para no dar una pista falsa.
function formatoFudoReconocido(libro: ExcelJS.Workbook): TipoArchivoFudo | null {
  const ventas = ENCABEZADOS_FUDO.ventas;
  const gastos = ENCABEZADOS_FUDO.gastos;
  const movimientos = ENCABEZADOS_FUDO.movimientosCaja;
  const hojaVentas = buscarHoja(libro, ventas.hojaVentas);
  const hojaGastos = buscarHoja(libro, gastos.hojaGastos);
  const hojaPagos = buscarHoja(libro, ventas.hojaPagos);
  const hojaMovimientos = buscarHoja(libro, movimientos.hoja);
  if (hojaVentas && hojaPagos && tieneColumnas(hojaVentas, [ventas.ventas.id, ventas.ventas.fecha, ventas.ventas.total])
    && tieneColumnas(hojaPagos, [ventas.pagos.ventaId, ventas.pagos.fecha, ventas.pagos.medioPago, ventas.pagos.importe])) {
    return 'fudo_ventas';
  }
  if (hojaGastos && hojaPagos && tieneColumnas(hojaGastos, [gastos.gastos.id, gastos.gastos.fecha, gastos.gastos.importe])
    && tieneColumnas(hojaPagos, [gastos.pagos.gastoId, gastos.pagos.fecha, gastos.pagos.importe, gastos.pagos.medioPago])) {
    return 'fudo_gastos';
  }
  if (hojaMovimientos
    && tieneColumnas(hojaMovimientos, [movimientos.columnas.fecha, movimientos.columnas.tipo, movimientos.columnas.importe])) {
    return 'fudo_movimientos_caja';
  }
  return null;
}

function formatoSugeridoPara(libro: ExcelJS.Workbook, esperado: TipoArchivoFudo): TipoArchivoFudo | undefined {
  const reconocido = formatoFudoReconocido(libro);
  return reconocido && reconocido !== esperado ? reconocido : undefined;
}

function buscarHojaMovimientos(libro: ExcelJS.Workbook): ExcelJS.Worksheet | undefined {
  const cfg = ENCABEZADOS_FUDO.movimientosCaja;
  const esperada = buscarHoja(libro, cfg.hoja);
  if (esperada) return esperada;
  // Compatibilidad: una hoja renombrada que traiga las columnas de Movimientos sigue entrando.
  const columnas = [cfg.columnas.fecha, cfg.columnas.tipo, cfg.columnas.importe];
  return libro.worksheets.find((hoja) => tieneColumnas(hoja, columnas));
}

function mapearFila(fila: ExcelJS.Row): Map<string, number> {
  const mapa = new Map<string, number>();
  fila.eachCell({ includeEmpty: false }, (celda, numeroColumna) => {
    const clave = normalizarClave(textoDeCelda(celda.value));
    if (clave && !mapa.has(clave)) {
      mapa.set(clave, numeroColumna);
    }
  });
  return mapa;
}

// Detecta la fila de encabezado buscando la primera fila (entre 1 y MAXIMO_FILAS_ENCABEZADO)
// que contenga todas las columnas obligatorias (soporta 3 filas de título en Ventas/Gastos/Movimientos,
// fila 2 en Pagos de Gastos y fila 1 en hojas secundarias de Ventas).
function detectarEncabezado(
  hoja: ExcelJS.Worksheet,
  obligatorias: readonly string[],
): { filaEncabezado: number; columnas: Map<string, number> } {
  const limite = hoja.rowCount < MAXIMO_FILAS_ENCABEZADO ? hoja.rowCount : MAXIMO_FILAS_ENCABEZADO;
  const clavesObligatorias = obligatorias.map((nombre) => ({ nombre, clave: normalizarClave(nombre) }));
  let mejorFila = 1;
  let mejorCoincidencias = -1;
  let mejorMapa = new Map<string, number>();

  for (let r = 1; r <= limite; r += 1) {
    const mapa = mapearFila(hoja.getRow(r));
    let coincidencias = 0;
    for (const item of clavesObligatorias) {
      if (mapa.has(item.clave)) coincidencias += 1;
    }
    if (coincidencias === clavesObligatorias.length) {
      return { filaEncabezado: r, columnas: mapa };
    }
    if (coincidencias > mejorCoincidencias) {
      mejorCoincidencias = coincidencias;
      mejorFila = r;
      mejorMapa = mapa;
    }
  }

  const faltante = clavesObligatorias.find((item) => !mejorMapa.has(item.clave))?.nombre ?? obligatorias[0];
  throw new ErrorDeFormato(mejorFila, `Hoja ${hoja.name}: falta la columna obligatoria "${faltante}".`);
}

function columnaObligatoria(mapa: Map<string, number>, nombre: string, nombreHoja: string, filaEncabezado: number): number {
  const indice = mapa.get(normalizarClave(nombre));
  if (!indice) {
    throw new ErrorDeFormato(filaEncabezado, `Hoja ${nombreHoja}: falta la columna obligatoria "${nombre}".`);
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
  const hojaVentas = buscarHoja(libro, cfg.hojaVentas);
  const hojaPagos = buscarHoja(libro, cfg.hojaPagos);
  const hojaPropinas = buscarHoja(libro, cfg.hojaPropinas);

  if (!hojaVentas) {
    throw new ErrorDeFormato(
      null,
      `El archivo de Ventas de Fudo debe incluir la hoja "${cfg.hojaVentas}".`,
      formatoSugeridoPara(libro, 'fudo_ventas'),
    );
  }
  if (!hojaPagos) {
    throw new ErrorDeFormato(
      null,
      `El archivo de Ventas de Fudo debe incluir la hoja "${cfg.hojaPagos}".`,
      formatoSugeridoPara(libro, 'fudo_ventas'),
    );
  }

  // 1. Leer hoja Ventas (encabezado detectado, fila 4 en Fudo real por 3 filas de título).
  const encVentas = detectarEncabezado(hojaVentas, [cfg.ventas.id, cfg.ventas.fecha, cfg.ventas.total]);
  const colVId = columnaObligatoria(encVentas.columnas, cfg.ventas.id, hojaVentas.name, encVentas.filaEncabezado);
  const colVFecha = columnaObligatoria(encVentas.columnas, cfg.ventas.fecha, hojaVentas.name, encVentas.filaEncabezado);
  const colVCreacion = columnaOpcional(encVentas.columnas, cfg.ventas.creacion);
  const colVTotal = columnaObligatoria(encVentas.columnas, cfg.ventas.total, hojaVentas.name, encVentas.filaEncabezado);
  const colVEstado = columnaOpcional(encVentas.columnas, cfg.ventas.estado);
  const colVCliente = columnaOpcional(encVentas.columnas, cfg.ventas.cliente);
  const colVComentario = columnaOpcional(encVentas.columnas, cfg.ventas.comentario);

  type InfoVenta = {
    estadoOriginal: string | null;
    estadoNorm: string;
    cliente: string | null;
    comentario: string | null;
    total: ImporteLeido;
    horaVenta: number | null;
  };
  const ventasPorId = new Map<string, InfoVenta>();

  for (let i = encVentas.filaEncabezado + 1; i <= hojaVentas.rowCount; i += 1) {
    const fila = hojaVentas.getRow(i);
    if (filaVacia(fila, [colVId])) continue;
    const id = textoDeCelda(fila.getCell(colVId).value);
    if (!id) continue;
    const estadoOriginal = colVEstado ? textoDeCelda(fila.getCell(colVEstado).value) || null : null;
    const total = leerImporte(() => centavosDesdeCelda(fila.getCell(colVTotal).value, i, hojaVentas.name, cfg.ventas.total));
    const horaCreacion = colVCreacion ? horaDesdeCelda(fila.getCell(colVCreacion).value, true) : null;
    const horaFecha = horaDesdeCelda(fila.getCell(colVFecha).value, false);
    ventasPorId.set(id, {
      estadoOriginal,
      estadoNorm: estadoOriginal ? normalizarClave(estadoOriginal) : '',
      cliente: colVCliente ? textoDeCelda(fila.getCell(colVCliente).value) || null : null,
      comentario: colVComentario ? textoDeCelda(fila.getCell(colVComentario).value) || null : null,
      total,
      horaVenta: horaCreacion ?? horaFecha,
    });
  }

  // 2. Leer hoja Propinas (opcional; encabezado detectado, fila 1 en Fudo real).
  const propinasPorVenta = new Map<string, bigint>();
  const errorPropinaPorVenta = new Map<string, string>();
  if (hojaPropinas && hojaPropinas.rowCount > 0) {
    const encProp = detectarEncabezado(hojaPropinas, [cfg.propinas.ventaId, cfg.propinas.valor]);
    const colPVentaId = columnaObligatoria(encProp.columnas, cfg.propinas.ventaId, hojaPropinas.name, encProp.filaEncabezado);
    const colPValor = columnaObligatoria(encProp.columnas, cfg.propinas.valor, hojaPropinas.name, encProp.filaEncabezado);
    const colPCancelada = columnaOpcional(encProp.columnas, cfg.propinas.cancelada);

    for (let i = encProp.filaEncabezado + 1; i <= hojaPropinas.rowCount; i += 1) {
      const fila = hojaPropinas.getRow(i);
      if (filaVacia(fila, [colPVentaId, colPValor])) continue;
      if (colPCancelada && esAfirmativo(fila.getCell(colPCancelada).value)) continue;
      const ventaId = textoDeCelda(fila.getCell(colPVentaId).value);
      if (!ventaId) continue;
      const { centavos: valor, error } = leerImporte(
        () => centavosDesdeCelda(fila.getCell(colPValor).value, i, hojaPropinas.name, cfg.propinas.valor),
        (centavos) => {
          if (centavos < 0n) throw new ErrorDeFormato(i, `Hoja ${hojaPropinas.name}: la propina no puede ser negativa.`);
        },
      );
      if (error && !errorPropinaPorVenta.has(ventaId)) errorPropinaPorVenta.set(ventaId, error);
      if (valor > 0n) {
        propinasPorVenta.set(ventaId, (propinasPorVenta.get(ventaId) ?? 0n) + valor);
      }
    }
  }

  // 3. Leer hoja Pagos (fuente de verdad de los cobros; un renglón por pago en pagos divididos).
  const encPagos = detectarEncabezado(hojaPagos, [
    cfg.pagos.ventaId,
    cfg.pagos.fecha,
    cfg.pagos.medioPago,
    cfg.pagos.importe,
  ]);
  const colVentaId = columnaObligatoria(encPagos.columnas, cfg.pagos.ventaId, hojaPagos.name, encPagos.filaEncabezado);
  const colFecha = columnaObligatoria(encPagos.columnas, cfg.pagos.fecha, hojaPagos.name, encPagos.filaEncabezado);
  const colMedio = columnaObligatoria(encPagos.columnas, cfg.pagos.medioPago, hojaPagos.name, encPagos.filaEncabezado);
  const colImporte = columnaObligatoria(encPagos.columnas, cfg.pagos.importe, hojaPagos.name, encPagos.filaEncabezado);
  const colCancelado = columnaOpcional(encPagos.columnas, cfg.pagos.cancelado);
  const colCliente = columnaOpcional(encPagos.columnas, cfg.pagos.cliente);
  const colCaja = columnaOpcional(encPagos.columnas, cfg.pagos.caja);

  const movimientos: MovimientoFudo[] = [];
  const cancelados: MovimientoFudo[] = [];
  const mediosSet = new Map<string, string>();
  const conteoPorVenta = new Map<string, number>();
  const propinasAsignadas = new Set<string>();
  let ventasCanceladasOmitidas = 0;
  let cortesiasOmitidas = 0;
  let totalPropinasCentavos = 0n;

  for (let i = encPagos.filaEncabezado + 1; i <= hojaPagos.rowCount; i += 1) {
    const fila = hojaPagos.getRow(i);
    if (filaVacia(fila, [colFecha, colMedio, colImporte])) continue;

    // Anulación de pago: columna Cancelado (Si/Sí/No).
    if (colCancelado && esAfirmativo(fila.getCell(colCancelado).value)) {
      ventasCanceladasOmitidas += 1;
      try {
        const ventaIdC = textoDeCelda(fila.getCell(colVentaId).value) || null;
        const fechaC = fechaIsoDesdeCelda(fila.getCell(colFecha).value, i, hojaPagos.name);
        const medioC = textoDeCelda(fila.getCell(colMedio).value) || null;
        const importeC = centavosDesdeCelda(fila.getCell(colImporte).value, i, hojaPagos.name, cfg.pagos.importe);
        if (ventaIdC && importeC !== 0n) {
          const anulada = importeC < 0n;
          cancelados.push(Object.freeze({
            linea: i, hoja: hojaPagos.name, fecha: fechaC, concepto: `Pago cancelado · #${ventaIdC}`, sentido: anulada ? 'salida' : 'entrada',
            importe: anulada ? -importeC : importeC, propina: 0n, medioPago: medioC, ventaId: ventaIdC, canalOrigen: null, proveedor: null,
            cliente: null, comentario: null, estadoOrigen: ventasPorId.get(ventaIdC)?.estadoOriginal ?? null, deCaja: null,
            caja: colCaja ? textoDeCelda(fila.getCell(colCaja).value) || null : null, tipoMovimiento: anulada ? 'anulacion' : 'venta',
            requiereIa: false, horaVenta: null,
          }));
        }
      } catch { /* una fila cancelada mal formada no bloquea la importación */ }
      continue;
    }

    const ventaId = textoDeCelda(fila.getCell(colVentaId).value) || null;
    if (!ventaId) {
      throw new ErrorDeFormato(i, `Hoja ${hojaPagos.name}: falta el "${cfg.pagos.ventaId}" para vincular el pago con la hoja "${hojaVentas.name}".`);
    }
    const venta = ventasPorId.get(ventaId);
    if (!venta) {
      throw new ErrorDeFormato(
        i,
        `Hoja ${hojaPagos.name}: el pago refiere a la venta "${ventaId}", que no figura en la hoja "${hojaVentas.name}".`,
      );
    }

    const fecha = fechaIsoDesdeCelda(fila.getCell(colFecha).value, i, hojaPagos.name);
    const medioPago = textoDeCelda(fila.getCell(colMedio).value);
    if (!medioPago) {
      throw new ErrorDeFormato(i, `Hoja ${hojaPagos.name}: falta el medio de pago.`);
    }
    const pago = leerImporte(() => centavosDesdeCelda(fila.getCell(colImporte).value, i, hojaPagos.name, cfg.pagos.importe));
    const importeConSigno = pago.centavos;
    let errorFormato = venta.total.error ?? errorPropinaPorVenta.get(ventaId) ?? pago.error;

    const propinaVenta = ventaId && !propinasAsignadas.has(ventaId)
      ? (propinasPorVenta.get(ventaId) ?? 0n)
      : 0n;

    if (!errorFormato && importeConSigno === 0n) {
      if (venta.total.centavos === 0n || propinaVenta === 0n) {
        cortesiasOmitidas += 1;
        continue;
      }
      errorFormato = new ErrorDeFormato(i, `Hoja ${hojaPagos.name}: el importe del pago no puede ser cero.`).message;
    }

    if (movimientos.length >= MAXIMO_FILAS) {
      throw new ErrorDeFormato(i, `El archivo supera el máximo de ${MAXIMO_FILAS} movimientos.`);
    }

    if (ventaId && propinaVenta > 0n) {
      propinasAsignadas.add(ventaId);
      totalPropinasCentavos += propinaVenta;
    }

    const claveMedio = medioPago.toLowerCase();
    if (!mediosSet.has(claveMedio)) mediosSet.set(claveMedio, medioPago);
    if (ventaId) conteoPorVenta.set(ventaId, (conteoPorVenta.get(ventaId) ?? 0) + 1);

    const cliente = (colCliente ? textoDeCelda(fila.getCell(colCliente).value) || null : null) ?? venta?.cliente ?? null;
    const comentario = venta?.comentario ?? null;
    const esAnulacion = importeConSigno < 0n;
    const importe = esAnulacion ? -importeConSigno : importeConSigno;

    // Si la venta en hoja Ventas tiene un estado distinto de "Cerrada" (ej. Eliminada o Anulada)
    // pero su pago NO vino marcado Cancelado = Si, no se omite en silencio: queda con requiereIa = true.
    // Una anulación (pago negativo) de una venta Cerrada se procesa sola según R1.6, sin revisión.
    const estadoInusual = Boolean(venta?.estadoNorm && venta.estadoNorm !== cfg.estadoCerrada);
    const requiereIa = estadoInusual;
    const estadoOrigen = venta?.estadoOriginal ?? null;

    const etiquetaTipo = esAnulacion
      ? 'Anulación Fudo'
      : estadoInusual
        ? `Venta Fudo (${estadoOrigen})`
        : 'Venta Fudo';

    const partesConcepto = [
      etiquetaTipo,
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
      propina: propinaVenta,
      medioPago,
      ventaId,
      // Canal (salón/delivery) sale siempre del medio de pago, no de Origen ni Tipo de Venta.
      canalOrigen: null,
      proveedor: null,
      cliente,
      comentario,
      estadoOrigen,
      deCaja: null,
      caja: colCaja ? textoDeCelda(fila.getCell(colCaja).value) || null : null,
      tipoMovimiento: esAnulacion ? 'anulacion' : 'venta',
      requiereIa,
      horaVenta: venta?.horaVenta ?? horaDesdeCelda(fila.getCell(colFecha).value, false),
      ...marcas(errorFormato, pago.ilegible),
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
    cancelados: Object.freeze(cancelados),
    mediosDetectados: Object.freeze([...mediosSet.values()].sort((a, b) => a.localeCompare(b, 'es'))),
    ventasCanceladasOmitidas,
    cortesiasOmitidas,
    pagosDivididos,
    totalPropinasCentavos,
    gastosPendientesPago: 0,
  });
}

export async function leerFudoGastos(contenido: Uint8Array): Promise<ResumenFudo> {
  const libro = await abrirExcel(contenido);
  const cfg = ENCABEZADOS_FUDO.gastos;
  const hojaGastos = buscarHoja(libro, cfg.hojaGastos);
  const hojaPagos = buscarHoja(libro, cfg.hojaPagos);
  if (!hojaGastos) {
    throw new ErrorDeFormato(
      null,
      `El archivo de Gastos de Fudo debe incluir la hoja "${cfg.hojaGastos}".`,
      formatoSugeridoPara(libro, 'fudo_gastos'),
    );
  }
  if (!hojaPagos) {
    throw new ErrorDeFormato(
      null,
      `El archivo de Gastos de Fudo debe incluir la hoja "${cfg.hojaPagos}".`,
      formatoSugeridoPara(libro, 'fudo_gastos'),
    );
  }

  // 1. Leer hoja Gastos (encabezado detectado, fila 4 en Fudo real por 3 filas de título).
  const encGastos = detectarEncabezado(hojaGastos, [cfg.gastos.id, cfg.gastos.fecha, cfg.gastos.importe]);
  const colGId = columnaObligatoria(encGastos.columnas, cfg.gastos.id, hojaGastos.name, encGastos.filaEncabezado);
  const colGFecha = columnaObligatoria(encGastos.columnas, cfg.gastos.fecha, hojaGastos.name, encGastos.filaEncabezado);
  const colGImporte = columnaObligatoria(encGastos.columnas, cfg.gastos.importe, hojaGastos.name, encGastos.filaEncabezado);
  const colGProveedor = columnaOpcional(encGastos.columnas, cfg.gastos.proveedor);
  const colGCategoria = columnaOpcional(encGastos.columnas, cfg.gastos.categoria);
  const colGSubcategoria = columnaOpcional(encGastos.columnas, cfg.gastos.subcategoria);
  const colGComentario = columnaOpcional(encGastos.columnas, cfg.gastos.comentario);
  const colGEstadoPago = columnaOpcional(encGastos.columnas, cfg.gastos.estadoPago);
  const colGCancelado = columnaOpcional(encGastos.columnas, cfg.gastos.cancelado);

  type InfoGasto = {
    linea: number;
    id: string;
    error?: string;
    proveedor: string | null;
    categoria: string | null;
    subcategoria: string | null;
    comentario: string | null;
    estadoPagoOriginal: string | null;
    estadoPagoNorm: string;
  };
  const gastosOrdenados: InfoGasto[] = [];
  const gastosCancelados = new Set<string>();
  const gastosIds = new Set<string>();
  let ventasCanceladasOmitidas = 0;

  for (let i = encGastos.filaEncabezado + 1; i <= hojaGastos.rowCount; i += 1) {
    const fila = hojaGastos.getRow(i);
    if (filaVacia(fila, [colGId, colGFecha, colGImporte])) continue;
    const id = textoDeCelda(fila.getCell(colGId).value);
    if (!id) continue;

    if (colGCancelado && esAfirmativo(fila.getCell(colGCancelado).value)) {
      gastosCancelados.add(id);
      ventasCanceladasOmitidas += 1;
      continue;
    }

    fechaIsoDesdeCelda(fila.getCell(colGFecha).value, i, hojaGastos.name);
    // La fecha que manda es la de cada pago: el problema del gasto viaja con sus pagos.
    const { error } = leerImporte(
      () => centavosDesdeCelda(fila.getCell(colGImporte).value, i, hojaGastos.name, cfg.gastos.importe),
      (importe) => {
        if (importe < 0n) {
          throw new ErrorDeFormato(
            i,
            `Hoja ${hojaGastos.name}: el importe del gasto es negativo. Revisalo antes de importar (puede ser una nota de crédito o devolución).`,
          );
        }
        if (importe === 0n) throw new ErrorDeFormato(i, `Hoja ${hojaGastos.name}: el importe del gasto no puede ser cero.`);
      },
    );

    const estadoPagoOriginal = colGEstadoPago ? textoDeCelda(fila.getCell(colGEstadoPago).value) || null : null;
    gastosIds.add(id);
    gastosOrdenados.push({
      linea: i,
      id,
      error,
      proveedor: colGProveedor ? textoDeCelda(fila.getCell(colGProveedor).value) || null : null,
      categoria: colGCategoria ? textoDeCelda(fila.getCell(colGCategoria).value) || null : null,
      subcategoria: colGSubcategoria ? textoDeCelda(fila.getCell(colGSubcategoria).value) || null : null,
      comentario: colGComentario ? textoDeCelda(fila.getCell(colGComentario).value) || null : null,
      estadoPagoOriginal,
      estadoPagoNorm: estadoPagoOriginal ? normalizarClave(estadoPagoOriginal) : '',
    });
  }

  // 2. Leer hoja Pagos de Gastos (encabezado detectado, fila 2 en Fudo real).
  const encPagos = detectarEncabezado(hojaPagos, [
    cfg.pagos.gastoId,
    cfg.pagos.fecha,
    cfg.pagos.importe,
    cfg.pagos.medioPago,
  ]);
  const colPGastoId = columnaObligatoria(encPagos.columnas, cfg.pagos.gastoId, hojaPagos.name, encPagos.filaEncabezado);
  const colPFecha = columnaObligatoria(encPagos.columnas, cfg.pagos.fecha, hojaPagos.name, encPagos.filaEncabezado);
  const colPImporte = columnaObligatoria(encPagos.columnas, cfg.pagos.importe, hojaPagos.name, encPagos.filaEncabezado);
  const colPMedio = columnaObligatoria(encPagos.columnas, cfg.pagos.medioPago, hojaPagos.name, encPagos.filaEncabezado);
  const colPDeCaja = columnaOpcional(encPagos.columnas, cfg.pagos.deCaja);
  const colPCaja = columnaOpcional(encPagos.columnas, cfg.pagos.caja);
  const colPCancelado = columnaOpcional(encPagos.columnas, cfg.pagos.cancelado);
  const colPPagoId = columnaOpcional(encPagos.columnas, cfg.pagos.pagoId);

  type PagoGasto = {
    linea: number;
    gastoId: string;
    pagoId: string | null;
    fecha: string;
    importe: ImporteLeido;
    medioPago: string | null;
    deCaja: boolean | null;
    caja: string | null;
  };
  const pagosPorGasto = new Map<string, PagoGasto[]>();
  const pagosHuerfanos: PagoGasto[] = [];
  const cancelados: MovimientoFudo[] = [];

  for (let i = encPagos.filaEncabezado + 1; i <= hojaPagos.rowCount; i += 1) {
    const fila = hojaPagos.getRow(i);
    if (filaVacia(fila, [colPGastoId, colPFecha, colPImporte])) continue;
    if (colPCancelado && esAfirmativo(fila.getCell(colPCancelado).value)) {
      try {
        const gastoIdC = textoDeCelda(fila.getCell(colPGastoId).value) || null;
        const fechaC = fechaIsoDesdeCelda(fila.getCell(colPFecha).value, i, hojaPagos.name);
        const importeC = centavosDesdeCelda(fila.getCell(colPImporte).value, i, hojaPagos.name, cfg.pagos.importe);
        if (gastoIdC && importeC > 0n) {
          cancelados.push(Object.freeze({
            linea: i, hoja: hojaPagos.name, fecha: fechaC, concepto: `Pago cancelado · #${gastoIdC}`, sentido: 'salida', importe: importeC,
            propina: 0n, medioPago: textoDeCelda(fila.getCell(colPMedio).value) || null, ventaId: gastoIdC, canalOrigen: null,
            proveedor: null, cliente: null, comentario: null, estadoOrigen: null, deCaja: null,
            caja: colPCaja ? textoDeCelda(fila.getCell(colPCaja).value) || null : null, tipoMovimiento: 'gasto', requiereIa: false,
            pagoId: colPPagoId ? textoDeCelda(fila.getCell(colPPagoId).value) || null : null,
          }));
        }
      } catch { /* una fila cancelada mal formada no bloquea la importación */ }
      continue;
    }

    const gastoId = textoDeCelda(fila.getCell(colPGastoId).value);
    if (!gastoId || gastosCancelados.has(gastoId)) continue;

    const fecha = fechaIsoDesdeCelda(fila.getCell(colPFecha).value, i, hojaPagos.name);
    const importe = leerImporte(
      () => centavosDesdeCelda(fila.getCell(colPImporte).value, i, hojaPagos.name, cfg.pagos.importe),
      (centavos) => {
        if (centavos < 0n) {
          throw new ErrorDeFormato(
            i,
            `Hoja ${hojaPagos.name}: el importe del pago de gasto es negativo. Revisalo antes de importar (puede ser una devolución).`,
          );
        }
        if (centavos === 0n) throw new ErrorDeFormato(i, `Hoja ${hojaPagos.name}: el importe del pago de gasto no puede ser cero.`);
      },
    );

    const deCajaTxt = colPDeCaja ? normalizarClave(textoDeCelda(fila.getCell(colPDeCaja).value)) : '';
    const pago: PagoGasto = {
      linea: i,
      gastoId,
      pagoId: colPPagoId ? textoDeCelda(fila.getCell(colPPagoId).value) || null : null,
      fecha,
      importe,
      medioPago: textoDeCelda(fila.getCell(colPMedio).value) || null,
      deCaja: deCajaTxt === '' ? null : deCajaTxt === 'si',
      caja: colPCaja ? textoDeCelda(fila.getCell(colPCaja).value) || null : null,
    };

    if (gastosIds.has(gastoId)) {
      const lista = pagosPorGasto.get(gastoId) ?? [];
      lista.push(pago);
      pagosPorGasto.set(gastoId, lista);
    } else {
      pagosHuerfanos.push(pago);
    }
  }

  // 3. Armar salidas de caja desde Pagos; un gasto "A pagar" sin pago es deuda, no salida de caja.
  const movimientos: MovimientoFudo[] = [];
  const mediosSet = new Map<string, string>();
  let gastosPendientesPago = 0;

  for (const gasto of gastosOrdenados) {
    const pagos = pagosPorGasto.get(gasto.id) ?? [];
    if (pagos.length === 0) {
      // Sin pagos vigentes en la hoja Pagos (gasto "A pagar" o con su único pago cancelado):
      // queda como deuda/pendiente de pago y nunca genera una salida de caja de respaldo.
      gastosPendientesPago += 1;
      continue;
    }

    const partes = [gasto.proveedor, gasto.categoria, gasto.subcategoria, gasto.comentario].filter(Boolean);
    const requiereIa = !gasto.proveedor && !gasto.categoria && !gasto.comentario;
    const conceptoBase = recortarConcepto(partes.length > 0 ? partes.join(' · ') : `Gasto Fudo #${gasto.id}`);

    for (const pago of pagos) {
      if (movimientos.length >= MAXIMO_FILAS) {
        throw new ErrorDeFormato(pago.linea, `El archivo supera el máximo de ${MAXIMO_FILAS} movimientos.`);
      }
      if (pago.medioPago) {
        const claveMedio = pago.medioPago.toLowerCase();
        if (!mediosSet.has(claveMedio)) mediosSet.set(claveMedio, pago.medioPago);
      }
      movimientos.push(Object.freeze({
        linea: pago.linea,
        hoja: hojaPagos.name,
        fecha: pago.fecha,
        concepto: conceptoBase,
        sentido: 'salida',
        importe: pago.importe.centavos,
        propina: 0n,
        medioPago: pago.medioPago,
        ventaId: gasto.id,
        canalOrigen: null,
        proveedor: gasto.proveedor,
        cliente: null,
        comentario: gasto.comentario,
        estadoOrigen: gasto.estadoPagoOriginal,
        deCaja: pago.deCaja,
        caja: pago.caja,
        tipoMovimiento: 'gasto',
        requiereIa,
        pagoId: pago.pagoId,
        ...marcas(gasto.error ?? pago.importe.error, pago.importe.ilegible),
      }));
    }
  }

  for (const pago of pagosHuerfanos) {
    if (movimientos.length >= MAXIMO_FILAS) {
      throw new ErrorDeFormato(pago.linea, `El archivo supera el máximo de ${MAXIMO_FILAS} movimientos.`);
    }
    if (pago.medioPago) {
      const claveMedio = pago.medioPago.toLowerCase();
      if (!mediosSet.has(claveMedio)) mediosSet.set(claveMedio, pago.medioPago);
    }
    movimientos.push(Object.freeze({
      linea: pago.linea,
      hoja: hojaPagos.name,
      fecha: pago.fecha,
      concepto: recortarConcepto(`Pago de gasto Fudo #${pago.gastoId}`),
      sentido: 'salida',
      importe: pago.importe.centavos,
      propina: 0n,
      medioPago: pago.medioPago,
      ventaId: pago.gastoId,
      canalOrigen: null,
      proveedor: null,
      cliente: null,
      comentario: null,
      estadoOrigen: 'pago_sin_gasto',
      deCaja: pago.deCaja,
      caja: pago.caja,
      tipoMovimiento: 'gasto',
      requiereIa: true,
      pagoId: pago.pagoId,
      ...marcas(pago.importe.error, pago.importe.ilegible),
    }));
  }

  if (movimientos.length === 0) {
    if (gastosPendientesPago > 0) {
      throw new ErrorDeFormato(
        null,
        'Ningún gasto del archivo tiene pagos vigentes (están pendientes de pago o sus pagos fueron cancelados; no son salida de caja).',
      );
    }
    throw new ErrorDeFormato(null, 'El archivo de Gastos de Fudo no trae gastos pagados para importar.');
  }

  return Object.freeze({
    tipo: 'fudo_gastos',
    movimientos: Object.freeze(movimientos),
    cancelados: Object.freeze(cancelados),
    mediosDetectados: Object.freeze([...mediosSet.values()].sort((a, b) => a.localeCompare(b, 'es'))),
    ventasCanceladasOmitidas,
    cortesiasOmitidas: 0,
    pagosDivididos: 0,
    totalPropinasCentavos: 0n,
    gastosPendientesPago,
  });
}

export async function leerFudoMovimientosCaja(contenido: Uint8Array): Promise<ResumenFudo> {
  const libro = await abrirExcel(contenido);
  const cfg = ENCABEZADOS_FUDO.movimientosCaja;
  const hoja = buscarHojaMovimientos(libro);
  if (!hoja) {
    throw new ErrorDeFormato(
      null,
      `El archivo de Movimientos de caja de Fudo debe incluir la hoja "${cfg.hoja}".`,
      formatoSugeridoPara(libro, 'fudo_movimientos_caja'),
    );
  }

  // Encabezado detectado automáticamente (fila 4 en Fudo real por 3 filas de título).
  const enc = detectarEncabezado(hoja, [cfg.columnas.fecha, cfg.columnas.tipo, cfg.columnas.importe]);
  const colFecha = columnaObligatoria(enc.columnas, cfg.columnas.fecha, hoja.name, enc.filaEncabezado);
  const colTipo = columnaObligatoria(enc.columnas, cfg.columnas.tipo, hoja.name, enc.filaEncabezado);
  const colImporte = columnaObligatoria(enc.columnas, cfg.columnas.importe, hoja.name, enc.filaEncabezado);
  const colId = columnaOpcional(enc.columnas, cfg.columnas.id);
  const colCaja = columnaOpcional(enc.columnas, cfg.columnas.caja);
  const colComentario = columnaOpcional(enc.columnas, cfg.columnas.comentario);
  const colCancelado = columnaOpcional(enc.columnas, cfg.columnas.cancelado);

  const tiposEntrada = new Set<string>(cfg.tiposEntrada);
  const tiposSalida = new Set<string>(cfg.tiposSalida);
  const movimientos: MovimientoFudo[] = [];
  const cancelados: MovimientoFudo[] = [];
  let ventasCanceladasOmitidas = 0;

  for (let i = enc.filaEncabezado + 1; i <= hoja.rowCount; i += 1) {
    const fila = hoja.getRow(i);
    if (filaVacia(fila, [colFecha, colTipo, colImporte])) continue;

    if (colCancelado && esAfirmativo(fila.getCell(colCancelado).value)) {
      ventasCanceladasOmitidas += 1;
      try {
        const fechaC = fechaIsoDesdeCelda(fila.getCell(colFecha).value, i, hoja.name);
        const tipoOriginalC = textoDeCelda(fila.getCell(colTipo).value);
        const tipoNormC = normalizarClave(tipoOriginalC);
        const importeC = centavosDesdeCelda(fila.getCell(colImporte).value, i, hoja.name, cfg.columnas.importe);
        const comentarioC = colComentario ? textoDeCelda(fila.getCell(colComentario).value) || null : null;
        if (importeC > 0n) {
          const partesC = [comentarioC, tipoOriginalC || 'Movimiento de caja'].filter(Boolean);
          cancelados.push(Object.freeze({
            linea: i, hoja: hoja.name, fecha: fechaC, concepto: recortarConcepto(partesC.join(' · ')),
            sentido: tiposEntrada.has(tipoNormC) ? 'entrada' : 'salida', importe: importeC, propina: 0n, medioPago: null,
            ventaId: colId ? textoDeCelda(fila.getCell(colId).value) || null : null, canalOrigen: null, proveedor: null,
            cliente: null, comentario: comentarioC, estadoOrigen: tipoOriginalC || null, deCaja: null,
            caja: colCaja ? textoDeCelda(fila.getCell(colCaja).value) || null : null, tipoMovimiento: 'movimiento_caja',
            requiereIa: !comentarioC || (!tiposEntrada.has(tipoNormC) && !tiposSalida.has(tipoNormC)),
          }));
        }
      } catch { /* una fila cancelada mal formada no bloquea la importación */ }
      continue;
    }

    const fecha = fechaIsoDesdeCelda(fila.getCell(colFecha).value, i, hoja.name);
    const tipoOriginal = textoDeCelda(fila.getCell(colTipo).value);
    const tipoNorm = normalizarClave(tipoOriginal);
    const { centavos: importe, error, ilegible } = leerImporte(
      () => centavosDesdeCelda(fila.getCell(colImporte).value, i, hoja.name, cfg.columnas.importe),
      (centavos) => {
        if (centavos < 0n) {
          throw new ErrorDeFormato(
            i,
            `Hoja ${hoja.name}: el monto del movimiento es negativo. En Fudo el sentido sale de Tipo (Ingreso/Egreso).`,
          );
        }
        if (centavos === 0n) throw new ErrorDeFormato(i, `Hoja ${hoja.name}: el monto del movimiento no puede ser cero.`);
      },
    );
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
      sentido = 'salida';
      requiereIa = true;
    }

    // El tipo real (retiro, aporte, depósito, adelanto, propinas) sale del Comentario vía regla de la bandeja.
    const comentario = colComentario ? textoDeCelda(fila.getCell(colComentario).value) || null : null;
    if (!comentario) {
      requiereIa = true;
    }
    const movId = colId ? textoDeCelda(fila.getCell(colId).value) || null : null;

    const partes = [comentario, tipoOriginal || 'Movimiento de caja'].filter(Boolean);
    movimientos.push(Object.freeze({
      linea: i,
      hoja: hoja.name,
      fecha,
      concepto: recortarConcepto(partes.join(' · ')),
      sentido,
      importe,
      propina: 0n,
      medioPago: null,
      ventaId: movId,
      canalOrigen: null,
      proveedor: null,
      cliente: null,
      comentario,
      estadoOrigen: tipoOriginal || null,
      deCaja: null,
      caja: colCaja ? textoDeCelda(fila.getCell(colCaja).value) || null : null,
      tipoMovimiento: 'movimiento_caja',
      requiereIa,
      ...marcas(error, ilegible),
    }));
  }

  if (movimientos.length === 0) {
    throw new ErrorDeFormato(null, 'El archivo de Movimientos de caja de Fudo no trae movimientos válidos.');
  }

  return Object.freeze({
    tipo: 'fudo_movimientos_caja',
    movimientos: Object.freeze(movimientos),
    cancelados: Object.freeze(cancelados),
    mediosDetectados: Object.freeze([]),
    ventasCanceladasOmitidas,
    cortesiasOmitidas: 0,
    pagosDivididos: 0,
    totalPropinasCentavos: 0n,
    gastosPendientesPago: 0,
  });
}

export function leerArchivoFudo(tipo: TipoArchivoFudo, contenido: Uint8Array): Promise<ResumenFudo> {
  if (tipo === 'fudo_ventas') return leerFudoVentas(contenido);
  if (tipo === 'fudo_gastos') return leerFudoGastos(contenido);
  return leerFudoMovimientosCaja(contenido);
}

function filasDesdePrimerEncabezado(
  libro: ExcelJS.Workbook, nombre: string, columnas: readonly string[],
) {
  const hoja = buscarHoja(libro, nombre);
  if (!hoja) throw new ErrorDeFormato(null, `El archivo de Fudo debe incluir la hoja "${nombre}".`);
  const mapa = mapearFila(hoja.getRow(1));
  const indices = columnas.map((campo) => columnaObligatoria(mapa, campo, nombre, 1));
  const filas: { linea: number; celda: (campo: string) => ExcelJS.CellValue }[] = [];
  hoja.eachRow((fila, linea) => {
    if (linea === 1 || filaVacia(fila, indices)) return;
    filas.push({ linea, celda: (campo) => fila.getCell(mapa.get(normalizarClave(campo))!).value });
  });
  return filas;
}

function textoRequerido(valor: ExcelJS.CellValue, linea: number, hoja: string, campo: string) {
  const texto = textoDeCelda(valor);
  if (!texto) throw new ErrorDeFormato(linea, `Hoja ${hoja}: falta "${campo}".`);
  return texto;
}

export async function leerFudoProductos(contenido: Uint8Array) {
  const libro = await abrirExcel(contenido);
  const hoja = 'Productos';
  return filasDesdePrimerEncabezado(libro, hoja, ['Código', 'Categoría', 'Subcategoría', 'Nombre', 'Contiene modificadores'])
    .map(({ celda, linea }) => ({
      codigo_fudo: textoRequerido(celda('Código'), linea, hoja, 'Código'),
      nombre: textoRequerido(celda('Nombre'), linea, hoja, 'Nombre'),
      categoria: textoDeCelda(celda('Categoría')) || null,
      subcategoria: textoDeCelda(celda('Subcategoría')) || null,
      sugiere_combo: esAfirmativo(celda('Contiene modificadores')),
    }));
}

function cantidadFudo(valor: ExcelJS.CellValue, linea: number, hoja: string): string {
  if (valor && typeof valor === 'object' && 'result' in valor && valor.result !== undefined) {
    return cantidadFudo(valor.result, linea, hoja);
  }
  const texto = typeof valor === 'number' ? numeroADecimalExacto(valor) : textoDeCelda(valor);
  const partes = typeof valor === 'number'
    ? /^(\d+)(?:\.(\d+))?$/.exec(texto)
    : /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d+))?$/.exec(texto);
  const decimales = partes?.[2] ?? '';
  if (partes && !/[^0]/.test(decimales.slice(3))) {
    const cantidad = BigInt(partes[1].replaceAll('.', '')) * 1000n + BigInt(decimales.slice(0, 3).padEnd(3, '0'));
    if (cantidad > 0n && cantidad < 10n ** 18n) return cantidad.toString();
  }
  throw new ErrorDeFormato(linea, `Hoja ${hoja}: "Cantidad" debe ser positiva y tener hasta tres decimales.`);
}

type LineaCostoFudo = { nombre: string; cantidad_milesimas: string; costo_fudo_centavos: string };
type AdicionFudo = LineaCostoFudo & { modificadores: LineaCostoFudo[] };

function leerLineaCosto(
  celda: (campo: string) => ExcelJS.CellValue, linea: number, hoja: string, campoNombre: string, campoCosto: string,
): LineaCostoFudo {
  const costo = centavosDesdeCelda(celda(campoCosto), linea, hoja, campoCosto);
  if (costo < 0n || costo >= 10n ** 18n) {
    throw new ErrorDeFormato(linea, `Hoja ${hoja}: "${campoCosto}" está fuera del rango permitido.`);
  }
  return {
    nombre: textoRequerido(celda(campoNombre), linea, hoja, campoNombre),
    cantidad_milesimas: cantidadFudo(celda('Cantidad'), linea, hoja),
    costo_fudo_centavos: costo.toString(),
  };
}

function creacionDeCosto(valor: ExcelJS.CellValue) {
  return valor instanceof Date && !isNaN(valor.getTime()) ? valor.toISOString() : textoDeCelda(valor);
}

export async function leerFudoAdiciones(contenido: Uint8Array, venta: string): Promise<AdicionFudo[]> {
  const libro = await abrirExcel(contenido);
  const hoja = 'Adiciones';
  const hojaModificadores = 'Adiciones de Modificadores';
  const filas = filasDesdePrimerEncabezado(libro, hoja,
    ['Id. Venta', 'Creación', 'Producto', 'Cantidad', 'Costo base', 'Costo modificadores', 'Costo total', 'Cancelada']);
  const modificadores = filasDesdePrimerEncabezado(libro, hojaModificadores,
    ['Id. Venta', 'Creación', 'Id. Adición', 'Producto', 'Modificador', 'Cantidad', 'Precio', 'Costo', 'Cancelada']);
  const candidatos = new Map<string, { creacion: string; adicion: AdicionFudo | null }[]>();
  let encontrada = false;

  for (const { celda, linea } of filas) {
    if (textoDeCelda(celda('Id. Venta')) !== venta) continue;
    encontrada = true;
    const producto = normalizarClave(textoRequerido(celda('Producto'), linea, hoja, 'Producto'));
    const registro = {
      creacion: creacionDeCosto(celda('Creación')),
      adicion: esAfirmativo(celda('Cancelada')) ? null
        : { ...leerLineaCosto(celda, linea, hoja, 'Producto', 'Costo base'), modificadores: [] },
    };
    const lista = candidatos.get(producto) ?? [];
    lista.push(registro);
    candidatos.set(producto, lista);
  }
  if (!encontrada) throw new ErrorDeFormato(null, 'La venta no figura en la hoja "Adiciones".');

  // Adiciones no trae Id. Adición. Vinculamos por venta y producto, usando Creación
  // cuando el producto se repite. Un vínculo ambiguo se rechaza antes de guardar.
  const porId = new Map<string, { creacion: string; adicion: AdicionFudo | null }>();
  const idPorAdicion = new Map<{ creacion: string; adicion: AdicionFudo | null }, string>();
  for (const { celda, linea } of modificadores) {
    if (textoDeCelda(celda('Id. Venta')) !== venta || esAfirmativo(celda('Cancelada'))) continue;
    const id = textoRequerido(celda('Id. Adición'), linea, hojaModificadores, 'Id. Adición');
    const producto = normalizarClave(textoRequerido(celda('Producto'), linea, hojaModificadores, 'Producto'));
    const lista = candidatos.get(producto) ?? [];
    const previa = porId.get(id);
    const creacion = creacionDeCosto(celda('Creación'));
    const posibles = lista.length === 1 ? lista : lista.filter((item) => creacion && item.creacion === creacion);
    const vinculada = previa ?? (posibles.length === 1 ? posibles[0] : undefined);
    if (!vinculada || !lista.includes(vinculada)
      || (posibles.length === 1 && vinculada !== posibles[0])
      || (idPorAdicion.has(vinculada) && idPorAdicion.get(vinculada) !== id)) {
      throw new ErrorDeFormato(linea, 'Hoja Adiciones de Modificadores: no pudimos vincular el modificador con una única adición.');
    }
    porId.set(id, vinculada);
    idPorAdicion.set(vinculada, id);
    vinculada.adicion?.modificadores.push(leerLineaCosto(celda, linea, hojaModificadores, 'Modificador', 'Costo'));
  }

  // Supuesto #96: Costo base y Costo son totales por renglón. Costo total = Costo base
  // + Costo modificadores. La valuación recalcula con el detalle de modificadores para no duplicarlos.
  return [...candidatos.values()].flatMap((lista) => lista.flatMap(({ adicion }) => adicion ? [adicion] : []));
}

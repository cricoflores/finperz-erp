import { ErrorDeFormato } from '../csv-generico';

export type MovimientoMpLeido = Readonly<{
  linea: number;
  fecha: string;
  tipoTransaccion: string;
  operacionMpId: string;
  contraparte: string | null;
  montoNetoCentavos: bigint;
  saldoCentavos: bigint | null;
}>;

function normalizarCabecera(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function partirLineaCsv(linea: string, separador: string): string[] {
  const celdas: string[] = [];
  let actual = '';
  let enComillas = false;
  for (let i = 0; i < linea.length; i += 1) {
    const ch = linea[i];
    if (ch === '"') {
      if (enComillas && linea[i + 1] === '"') {
        actual += '"';
        i += 1;
      } else {
        enComillas = !enComillas;
      }
    } else if (ch === separador && !enComillas) {
      celdas.push(actual.trim());
      actual = '';
    } else {
      actual += ch;
    }
  }
  celdas.push(actual.trim());
  return celdas;
}

function parsearFechaMp(valor: string, linea: number): string {
  const limpio = valor.trim().split(' ')[0] ?? '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(limpio)) return limpio;
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(limpio);
  if (dmy) {
    const dia = dmy[1].padStart(2, '0');
    const mes = dmy[2].padStart(2, '0');
    const anio = dmy[3];
    return `${anio}-${mes}-${dia}`;
  }
  throw new ErrorDeFormato(linea, `Línea ${linea}: fecha de Mercado Pago inválida («${valor}»).`);
}

function parsearCentavosConSigno(valor: string, linea: number, campo: string): bigint {
  let limpio = valor.trim().replace(/\$/g, '').replace(/\s+/g, '');
  if (!limpio) throw new ErrorDeFormato(linea, `Línea ${linea}: falta ${campo}.`);
  const negativo = limpio.startsWith('-');
  if (negativo || limpio.startsWith('+')) limpio = limpio.slice(1);

  let enteros: string;
  let decimales = '00';
  if (limpio.includes(',')) {
    const partes = limpio.split(',');
    if (partes.length !== 2 || !/^\d{1,2}$/.test(partes[1])) {
      throw new ErrorDeFormato(linea, `Línea ${linea}: ${campo} inválido («${valor}»).`);
    }
    enteros = partes[0].replace(/\./g, '');
    decimales = partes[1].padEnd(2, '0');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(limpio)) {
    enteros = limpio.replace(/\./g, '');
  } else if (/^\d+\.\d{1,2}$/.test(limpio)) {
    const [e, d] = limpio.split('.');
    enteros = e;
    decimales = d.padEnd(2, '0');
  } else if (/^\d+$/.test(limpio)) {
    enteros = limpio;
  } else {
    throw new ErrorDeFormato(linea, `Línea ${linea}: ${campo} inválido («${valor}»).`);
  }

  if (!/^\d+$/.test(enteros)) {
    throw new ErrorDeFormato(linea, `Línea ${linea}: ${campo} inválido («${valor}»).`);
  }
  const magnitud = BigInt(enteros) * 100n + BigInt(decimales);
  return negativo ? -magnitud : magnitud;
}

function extraerContraparte(tipoTransaccion: string): string | null {
  const match = /^transferencia\s+(?:recibida|enviada)\s+(.+)$/i.exec(tipoTransaccion.trim());
  return match ? match[1].trim() : null;
}

export function leerMovimientosMp(contenido: string): MovimientoMpLeido[] {
  const lineas = contenido.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lineas.length < 2) {
    throw new ErrorDeFormato(null, 'El reporte de movimientos de Mercado Pago tiene que traer encabezado y al menos una fila.');
  }

  const primera = lineas[0];
  const separador = primera.includes(';') ? ';' : primera.includes('\t') ? '\t' : ',';
  const cabeceras = partirLineaCsv(primera, separador).map(normalizarCabecera);

  const idxFecha = cabeceras.findIndex((c) => c === 'fecha');
  const idxTipo = cabeceras.findIndex((c) => c === 'tipo transaccion' || c === 'tipo de transaccion');
  const idxId = cabeceras.findIndex((c) => c === 'id' || c === 'id operacion');
  const idxMonto = cabeceras.findIndex((c) => c === 'monto neto' || c === 'monto');
  const idxSaldo = cabeceras.findIndex((c) => c === 'saldo');

  if (idxFecha === -1 || idxTipo === -1 || idxId === -1 || idxMonto === -1) {
    throw new ErrorDeFormato(null, 'Faltan columnas obligatorias en el reporte de Mercado Pago (FECHA, TIPO TRANSACCIÓN, ID, MONTO NETO).');
  }

  const resultados: MovimientoMpLeido[] = [];
  for (let i = 1; i < lineas.length; i += 1) {
    const numeroLinea = i + 1;
    const celdas = partirLineaCsv(lineas[i], separador);
    const fecha = parsearFechaMp(celdas[idxFecha] ?? '', numeroLinea);
    const tipoTransaccion = (celdas[idxTipo] ?? '').trim();
    const operacionMpId = (celdas[idxId] ?? '').trim();
    if (!tipoTransaccion) throw new ErrorDeFormato(numeroLinea, `Línea ${numeroLinea}: falta TIPO TRANSACCIÓN.`);
    if (!operacionMpId) throw new ErrorDeFormato(numeroLinea, `Línea ${numeroLinea}: falta ID.`);
    const montoNetoCentavos = parsearCentavosConSigno(celdas[idxMonto] ?? '', numeroLinea, 'MONTO NETO');
    const saldoRaw = idxSaldo >= 0 ? (celdas[idxSaldo] ?? '').trim() : '';
    const saldoCentavos = saldoRaw ? parsearCentavosConSigno(saldoRaw, numeroLinea, 'SALDO') : null;

    resultados.push({
      linea: numeroLinea,
      fecha,
      tipoTransaccion,
      operacionMpId,
      contraparte: extraerContraparte(tipoTransaccion),
      montoNetoCentavos,
      saldoCentavos,
    });
  }
  return resultados;
}

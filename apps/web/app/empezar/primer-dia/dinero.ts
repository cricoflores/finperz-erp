// Aritmética de la pantalla de primer día en centavos enteros (BigInt). Nunca usa flotantes (G6).

export function parsearImporteArgentino(
  texto: string,
  opciones?: { permitirNegativo?: boolean },
): bigint | null {
  const limpio = texto.trim().replace(/^\$\s*/, '').replace(/\s+/g, '');
  if (!limpio) return 0n;

  const negativo = limpio.startsWith('-') || limpio.startsWith('−');
  if (negativo && !opciones?.permitirNegativo) return null;
  const sinSigno = negativo ? limpio.slice(1) : limpio;
  if (!sinSigno) return null;

  // Acepta formato argentino con o sin puntos de miles y coma decimal (hasta 2 decimales).
  // Ejemplos válidos: "180000", "180.000", "180.000,50", "180000,5", "0,00".
  const partes = sinSigno.split(',');
  if (partes.length > 2) return null;

  const parteEntera = partes[0];
  const parteDecimal = partes[1] ?? '';
  if (!parteEntera) return null;
  if (parteDecimal.length > 2 || !/^\d*$/.test(parteDecimal)) return null;

  // Si hay puntos, deben agrupar de a 3 dígitos (evita confundir punto decimal con miles).
  const enteraValida = parteEntera.includes('.')
    ? /^\d{1,3}(?:\.\d{3})+$/.test(parteEntera)
    : /^\d+$/.test(parteEntera);
  if (!enteraValida) return null;

  const digitosEnteros = parteEntera.replaceAll('.', '');
  if (digitosEnteros.length > 16) return null;

  const centavos = BigInt(digitosEnteros) * 100n + BigInt(parteDecimal.padEnd(2, '0'));
  if (centavos > 999_999_999_999_999_999n) return null;
  return negativo && centavos > 0n ? -centavos : centavos;
}

export function formatearInputCentavos(centavos: bigint): string {
  const negativo = centavos < 0n;
  const absoluto = negativo ? -centavos : centavos;
  const enteros = new Intl.NumberFormat('es-AR').format(absoluto / 100n);
  const decimales = (absoluto % 100n).toString().padStart(2, '0');
  return `${negativo ? '-' : ''}${enteros},${decimales}`;
}

export type CuotaTarjetaInput = {
  importeCuota: string;
  faltan: string;
};

export type EstadoTarjetaInput = {
  modo: 'detalle' | 'total';
  resumenSaldo: string;
  resumenPagado: boolean;
  consumosPosteriores: string;
  cuotas: CuotaTarjetaInput[];
  totalDeclarado: string;
  motivo: string;
};

export function calcularTotalTarjetaCentavos(estado: EstadoTarjetaInput): bigint | null {
  if (estado.modo === 'total') {
    return parsearImporteArgentino(estado.totalDeclarado);
  }
  const resumen = parsearImporteArgentino(estado.resumenSaldo);
  const consumos = parsearImporteArgentino(estado.consumosPosteriores);
  if (resumen === null || consumos === null) return null;

  let total = (estado.resumenPagado ? 0n : resumen) + consumos;
  for (const cuota of estado.cuotas) {
    const importeTexto = cuota.importeCuota.trim();
    const faltanTexto = cuota.faltan.trim();
    if (!importeTexto && !faltanTexto) continue;
    const importe = parsearImporteArgentino(importeTexto);
    if (importe === null || importe <= 0n) return null;
    if (!/^\d{1,3}$/.test(faltanTexto)) return null;
    const faltan = BigInt(faltanTexto);
    if (faltan < 1n || faltan > 120n) return null;
    total += importe * faltan;
  }
  return total;
}

export function tarjetaTieneDatos(estado: EstadoTarjetaInput): boolean {
  if (estado.modo === 'total') {
    return Boolean(estado.totalDeclarado.trim() || estado.motivo.trim());
  }
  return Boolean(
    estado.resumenSaldo.trim()
    || estado.consumosPosteriores.trim()
    || estado.cuotas.some((c) => c.importeCuota.trim() || c.faltan.trim()),
  );
}

export type CuentaParaTotales = {
  tipo: 'activo' | 'pasivo';
  naturaleza: 'deudora' | 'acreedora';
};

// Signo contable en los totales de pantalla: en activo, deudora suma y acreedora (regularizadora) resta;
// en pasivo, acreedora suma y deudora resta. Mantiene totalActivos - totalPasivos = saldo del motor.
export function efectoEnTotales(cuenta: CuentaParaTotales, importe: bigint): { activos: bigint; pasivos: bigint } {
  if (cuenta.tipo === 'activo') {
    return { activos: cuenta.naturaleza === 'deudora' ? importe : -importe, pasivos: 0n };
  }
  return { activos: 0n, pasivos: cuenta.naturaleza === 'acreedora' ? importe : -importe };
}

export type CotizacionAperturaVista = {
  id: string;
  fecha: string;
  tipo: string;
  fuente: string;
  origen: 'automatica' | 'manual';
  valor_millonesimas: string;
};

// Misma fórmula que Dinero.aPesos y Postgres round(...) para importes no negativos:
// centavos_ARS = (centavos_USD * valor_millonesimas + 500000) / 1000000, empate .5 hacia arriba.
export function convertirUsdACentavosARS(centavosUsd: bigint, valorMillonesimas: string | bigint): bigint | null {
  let tasa: bigint;
  try {
    tasa = typeof valorMillonesimas === 'bigint' ? valorMillonesimas : BigInt(valorMillonesimas);
  } catch {
    return null;
  }
  if (tasa <= 0n) return null;
  const producto = centavosUsd * tasa;
  const absoluto = producto < 0n ? -producto : producto;
  const centavos = (absoluto + 500_000n) / 1_000_000n;
  return producto < 0n ? -centavos : centavos;
}

// Tasa guardada en millonésimas, en formato argentino: 1200000000 -> "1.200,00"; 1200500000 -> "1.200,50".
export function formatearTasa(valorMillonesimas: string | bigint): string {
  let tasa: bigint;
  try {
    tasa = typeof valorMillonesimas === 'bigint' ? valorMillonesimas : BigInt(valorMillonesimas);
  } catch {
    return '';
  }
  if (tasa <= 0n) return '';
  const entero = new Intl.NumberFormat('es-AR').format(tasa / 1_000_000n);
  let decimales = (tasa % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  if (decimales.length < 2) decimales = decimales.padEnd(2, '0');
  return `${entero},${decimales}`;
}

// Cotización manual: coma decimal y hasta 6 decimales, sin punto de miles (misma regla que tasaDesdeDecimal).
export function parsearTasaManual(texto: string): bigint | null {
  const limpio = texto.trim();
  if (limpio.includes('.')) return null;
  const partes = /^(\d{1,13})(?:,(\d{1,6}))?$/.exec(limpio);
  if (!partes) return null;
  const tasa = BigInt(partes[1]) * 1_000_000n + BigInt((partes[2] ?? '').padEnd(6, '0'));
  return tasa > 0n ? tasa : null;
}

export function sumarDiasAFecha(fecha: string, dias: number): string {
  const [anio, mes, dia] = fecha.split('-').map((parte) => parseInt(parte, 10));
  if (!anio || !mes || !dia) return fecha;
  const resultado = new Date(Date.UTC(anio, mes - 1, dia));
  resultado.setUTCDate(resultado.getUTCDate() + dias);
  return resultado.toISOString().slice(0, 10);
}

export function primerDiaMesArgentino(fechaHoy?: string): string {
  const base = fechaHoy ?? new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  return `${base.slice(0, 7)}-01`;
}

export function fechaEnArgentino(fecha: string): string {
  const [anio, mes, dia] = fecha.split('-');
  return `${dia}/${mes}/${anio}`;
}

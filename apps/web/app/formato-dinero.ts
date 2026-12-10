// Formateo de importes en centavos enteros (BigInt) en formato argentino. Nunca usa flotantes (G6).
const separador = new Intl.NumberFormat('es-AR');

export function formatearCentavos(centavos: string | bigint, opciones?: { moneda?: string; conSigno?: boolean }): string {
  const valor = typeof centavos === 'bigint' ? centavos : BigInt(centavos);
  const moneda = opciones?.moneda === 'USD' ? 'USD' : '$';
  const negativo = valor < 0n;
  const absoluto = negativo ? -valor : valor;
  const enteros = separador.format(absoluto / 100n);
  const decimales = (absoluto % 100n).toString().padStart(2, '0');
  const prefijo = negativo ? '− ' : (opciones?.conSigno && valor > 0n ? '+ ' : '');
  return `${prefijo}${moneda} ${enteros},${decimales}`;
}

export function mesArgentinoActual(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit',
  }).format(new Date());
}

export function hoyArgentino(): string {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date());
}

export function esMesValido(mes: string | undefined): mes is string {
  return typeof mes === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(mes) && !mes.startsWith('0000');
}

const mesesLargos = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
] as const;

export function nombreMes(mes: string): string {
  const [anio, numero] = mes.split('-');
  const indice = parseInt(numero, 10) - 1;
  return `${mesesLargos[indice] ?? mes} ${anio}`;
}

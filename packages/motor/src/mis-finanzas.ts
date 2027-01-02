import { comoUsuario, sql } from '@finperz/db';
import { z } from 'zod';
import type { ActorOperacion } from './auth';
import { ErrorOperacion } from './errores';
import { hoyEnArgentina } from './fecha';

const id = z.uuid();
const fecha = z.iso.date();
const mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'indicá el mes con formato AAAA-MM');
const centavosPositivos = z.string().regex(/^[1-9]\d{0,17}$/, 'indicá un importe entero positivo en centavos');
const centavosNoNegativos = z.string().regex(/^(0|[1-9]\d{0,17})$/, 'indicá un importe entero en centavos');

export const comandosMisFinanzas = {
  inicializar_mis_finanzas: z.strictObject({
    nombre: z.string().trim().min(1).max(120).optional(),
  }),
  registrar_saldos_iniciales_personales: z.strictObject({
    libro_id: id,
    saldos: z.array(z.strictObject({
      cuenta_id: id,
      monto_centavos: centavosPositivos,
    })).min(1).max(100),
  }),
  crear_cuenta_personal: z.strictObject({
    libro_id: id,
    tipo_cuenta: z.enum(['bancos', 'billetera_personal', 'tarjetas_credito', 'inversiones', 'prestamo_personal']),
    nombre: z.string().trim().min(1).max(120),
    moneda: z.enum(['ARS', 'USD']).optional(),
    plazo: z.enum(['corto', 'largo']).optional(),
  }),
  crear_categoria_gasto_personal: z.strictObject({
    libro_id: id,
    nombre: z.string().trim().min(1).max(80),
  }),
  fijar_presupuesto_personal: z.strictObject({
    libro_id: id,
    cuenta_id: id,
    mes,
    monto_centavos: centavosPositivos,
  }),
  registrar_movimiento_personal: z.strictObject({
    libro_id: id,
    tipo_movimiento: z.enum(['gasto', 'ingreso', 'pago_tarjeta', 'transferencia']),
    fecha: fecha.optional(),
    monto_centavos: centavosPositivos,
    cuenta_origen_id: id,
    cuenta_destino_id: id,
    descripcion: z.string().trim().max(300).optional(),
  }),
  proponer_movimiento_personal: z.strictObject({
    libro_id: id,
    tipo_movimiento: z.enum(['gasto', 'ingreso', 'pago_tarjeta', 'transferencia']),
    fecha: fecha.optional(),
    monto_centavos: centavosPositivos,
    texto_original: z.string().trim().min(1).max(400),
    cuenta_origen_id: id.optional(),
    cuenta_destino_id: id.optional(),
  }),
  confirmar_propuesta_personal: z.strictObject({
    libro_id: id,
    propuesta_id: id,
    cuenta_personal_id: id.optional(),
    cuenta_origen_id: id.optional(),
    cuenta_destino_id: id.optional(),
    monto_ganancia_centavos: centavosNoNegativos.optional(),
    monto_devolucion_centavos: centavosNoNegativos.optional(),
  }),
  descartar_propuesta_personal: z.strictObject({
    libro_id: id,
    propuesta_id: id,
  }),
  registrar_operacion_vinculada: z.strictObject({
    tipo: z.enum([
      'aporte',
      'retiro',
      'prestamo_a_negocio',
      'prestamo_de_negocio',
      'devolucion_prestamo_a_negocio',
      'devolucion_prestamo_de_negocio',
    ]),
    negocio_libro_id: id,
    cuenta_negocio_id: id,
    cuenta_personal_id: id.optional(),
    fecha: fecha.optional(),
    monto_centavos: centavosPositivos,
    monto_ganancia_centavos: centavosNoNegativos.optional(),
    monto_devolucion_centavos: centavosNoNegativos.optional(),
    motivo: z.string().trim().max(300).optional(),
  }),
} as const;

export type EstadoPresupuesto = 'sin_presupuesto' | 'ok' | 'aviso' | 'excedido';

// G6: convierte un monto en pesos (formato argentino o estándar) a centavos enteros bigint sin usar float ni Number.
export function parsearImportePesosACentavos(bruto: string): bigint | null {
  const limpio = bruto.trim().replace(/^\$\s*/, '').replace(/\s+/g, '');
  if (!limpio) return null;

  let parteEntera: string;
  let parteDecimal: string;

  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(limpio)) {
    const [ent, dec = ''] = limpio.split(',');
    parteEntera = ent.replaceAll('.', '');
    parteDecimal = dec;
  } else if (/^\d+(,\d{1,2})?$/.test(limpio)) {
    const [ent, dec = ''] = limpio.split(',');
    parteEntera = ent;
    parteDecimal = dec;
  } else if (/^\d+\.\d{1,2}$/.test(limpio)) {
    const [ent, dec = ''] = limpio.split('.');
    parteEntera = ent;
    parteDecimal = dec;
  } else {
    return null;
  }

  if (parteEntera.length > 15) return null;
  const centavos = BigInt(parteEntera) * 100n + BigInt(parteDecimal.padEnd(2, '0'));
  return centavos > 0n ? centavos : null;
}

export function evaluarEstadoPresupuesto(
  gastadoCentavos: bigint,
  presupuestoCentavos: bigint | null,
): {
  estado: EstadoPresupuesto;
  restanteCentavos: bigint | null;
  porcentajeEntero: number | null;
} {
  if (presupuestoCentavos === null || presupuestoCentavos <= 0n) {
    return { estado: 'sin_presupuesto', restanteCentavos: null, porcentajeEntero: null };
  }
  const gastado = gastadoCentavos < 0n ? 0n : gastadoCentavos;
  const restante = presupuestoCentavos - gastado;
  const porcentajeBig = (gastado * 100n) / presupuestoCentavos;
  const porcentajeEntero = parseInt((porcentajeBig > 999n ? 999n : porcentajeBig).toString(), 10);

  if (gastado > presupuestoCentavos) {
    return { estado: 'excedido', restanteCentavos: restante, porcentajeEntero };
  }
  if (gastado * 100n >= presupuestoCentavos * 80n) {
    return { estado: 'aviso', restanteCentavos: restante, porcentajeEntero };
  }
  return { estado: 'ok', restanteCentavos: restante, porcentajeEntero };
}

function normalizarTexto(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const TEXTO_CHAT_SOLO_PESOS = 'Por ahora, por chat solo se cargan movimientos en pesos y con cuentas en pesos. No armamos ninguna propuesta.';
const TEXTO_CHAT_CUENTA_NO_ENCONTRADA = 'No sabemos qué cuenta quisiste usar. Escribí el nombre completo de una cuenta en pesos. Las cuentas en dólares todavía no se pueden usar por chat.';
const TEXTO_CHAT_PASE_SENTIDO = 'Es un pase entre tus cuentas, pero no sabemos de cuál sale y a cuál entra. Escribí «Pasé 10.000 de [cuenta de salida] a [cuenta de entrada]», con el nombre completo de las dos. No armamos ninguna propuesta.';
const TEXTO_CHAT_PASE_MISMA_CUENTA = 'El pase tiene que ser entre dos cuentas distintas. No armamos ninguna propuesta.';
const TEXTO_CHAT_PASE_NEGOCIO = 'Mover plata entre vos y el negocio no es un pase: es un aporte o un retiro. Se carga desde el negocio, no por este chat. No armamos ninguna propuesta.';
const TEXTO_CHAT_PASE_TARJETA = 'Eso es un pago de tarjeta. Escribí «Pagué 10.000 de [tarjeta] desde [cuenta]». No armamos ninguna propuesta.';
const TEXTO_CHAT_PASE_INVERSION = 'Eso no es un pase entre tus cuentas de plata y por chat no se puede cargar. No armamos ninguna propuesta.';

export type OpcionCuentaChat = Readonly<{
  id: string;
  nombre: string;
  tipo: string;
  tipo_cuenta: string | null;
  rol: string | null;
  moneda: string;
}>;

export type InterpretacionChatPersonal = Readonly<{
  tipo_movimiento: 'gasto' | 'ingreso' | 'pago_tarjeta' | 'transferencia';
  monto_centavos: string;
  cuenta_origen_id: string | null;
  cuenta_destino_id: string | null;
}>;

function mencionaDolares(textoOriginal: string): boolean {
  const texto = textoOriginal.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return /(?<![a-z])(?:u\$(?:s|d|\$)?|us\s?\$|usd|dolar(?:es)?)(?![a-z])/.test(texto);
}

type CoincidenciaChat = Readonly<{ puntaje: number; opciones: OpcionCuentaChat[] }>;

function buscarMejoresCoincidencias(textoNorm: string, opciones: readonly OpcionCuentaChat[]): CoincidenciaChat {
  let mejorPuntaje = 0;
  let mejores: OpcionCuentaChat[] = [];

  for (const op of opciones) {
    const nombreNorm = normalizarTexto(op.nombre);
    if (!nombreNorm) continue;
    let puntaje = 0;
    if (textoNorm.includes(nombreNorm)) {
      puntaje = 100 + nombreNorm.length;
    } else {
      const palabras = nombreNorm.split(' ').filter((p) => p.length >= 3);
      for (const palabra of palabras) {
        if (op.moneda !== 'ARS' && palabra === 'otras') continue;
        if (textoNorm.includes(palabra)) puntaje += palabra.length * 4;
      }
    }
    if (puntaje > mejorPuntaje) {
      mejorPuntaje = puntaje;
      mejores = [op];
    } else if (puntaje === mejorPuntaje && puntaje > 0) {
      mejores.push(op);
    }
  }
  return { puntaje: mejorPuntaje, opciones: mejores };
}

function buscarMejorCoincidencia(textoNorm: string, opciones: readonly OpcionCuentaChat[]): OpcionCuentaChat | null {
  return buscarMejoresCoincidencias(textoNorm, opciones).opciones[0] ?? null;
}

function tramosNombreCompleto(textoNorm: string, nombreNorm: string): { inicio: number; fin: number }[] {
  if (!nombreNorm) return [];
  const tramos: { inicio: number; fin: number }[] = [];
  let desde = 0;
  for (;;) {
    const inicio = textoNorm.indexOf(nombreNorm, desde);
    if (inicio < 0) break;
    const fin = inicio + nombreNorm.length;
    const antes = inicio === 0 || !/[a-z0-9]/.test(textoNorm.charAt(inicio - 1));
    const despues = fin === textoNorm.length || !/[a-z0-9]/.test(textoNorm.charAt(fin));
    if (antes && despues) tramos.push({ inicio, fin });
    desde = inicio + 1;
  }
  return tramos;
}

function cuentaPorDefecto(opciones: readonly OpcionCuentaChat[]): OpcionCuentaChat | null {
  const enPesos = opciones.filter((c) => c.moneda === 'ARS');
  if (enPesos.length === 0) {
    if (opciones.length === 0) return null;
    return asegurarCoincidenciasEnPesos('', opciones, opciones);
  }
  return enPesos.find((c) => c.rol === 'efectivo_personal') ?? enPesos[0]!;
}

function asegurarCoincidenciasEnPesos(
  texto: string,
  mejores: readonly OpcionCuentaChat[],
  universo: readonly OpcionCuentaChat[],
): OpcionCuentaChat | null {
  if (mejores.length === 0) return null;
  const hayPesos = mejores.some((c) => c.moneda === 'ARS');
  const hayOtra = mejores.some((c) => c.moneda !== 'ARS');
  if (hayPesos && hayOtra) throw new ErrorOperacion('entrada', TEXTO_CHAT_CUENTA_NO_ENCONTRADA);
  if (!hayPesos) throw new ErrorOperacion('entrada', TEXTO_CHAT_SOLO_PESOS);
  const ganadora = mejores.find((c) => c.moneda === 'ARS')!;
  const ocupados = tramosNombreCompleto(texto, normalizarTexto(ganadora.nombre));
  for (const otra of universo) {
    if (otra.moneda === 'ARS') continue;
    const tramos = tramosNombreCompleto(texto, normalizarTexto(otra.nombre));
    if (tramos.some((t) => !ocupados.some((o) => t.inicio < o.fin && t.fin > o.inicio))) {
      throw new ErrorOperacion('entrada', TEXTO_CHAT_SOLO_PESOS);
    }
  }
  return ganadora;
}

function elegirCuentaChatEnPesos(
  textoNorm: string,
  opciones: readonly OpcionCuentaChat[],
): OpcionCuentaChat | null {
  const { puntaje, opciones: mejores } = buscarMejoresCoincidencias(textoNorm, opciones);
  if (puntaje > 0) return asegurarCoincidenciasEnPesos(textoNorm, mejores, opciones);
  return cuentaPorDefecto(opciones);
}

function esCuentaPlataPropia(c: OpcionCuentaChat): boolean {
  return c.tipo === 'activo'
    && (c.rol === 'efectivo_personal' || c.tipo_cuenta === 'bancos' || c.tipo_cuenta === 'billetera_personal');
}

function esCuentaTarjeta(c: OpcionCuentaChat): boolean {
  return c.tipo_cuenta === 'tarjetas_credito';
}

function esCuentaInversionPrestamo(c: OpcionCuentaChat): boolean {
  return c.tipo_cuenta === 'inversiones' || c.tipo_cuenta === 'prestamo_personal';
}

const PALABRAS_GENERICAS_CHAT = new Set(['banco', 'caja', 'billetera', 'tarjeta', 'ahorro', 'cuenta']);
const PALABRAS_IGNORADAS_CHAT = new Set([
  'de', 'del', 'desde', 'con', 'por', 'para', 'a', 'al', 'en', 'hacia',
  'el', 'la', 'los', 'las', 'un', 'una', 'unos', 'unas',
  'mi', 'mis', 'tu', 'tus', 'su', 'sus',
  'que', 'lo', 'le', 'se', 'me', 'te', 'nos', 'les', 'y', 'o', 'cuenta', 'entre',
]);
const PALABRAS_VERBOS_PASE = new Set([
  'pase', 'transferi', 'movi', 'mande', 'saque', 'retire', 'extraje', 'deposite',
  'transferencia', 'transferencias',
]);
const PALABRAS_RELLENO_PASE = new Set([
  'pesos', 'plata', 'dinero', 'guita', 'ayer', 'anteayer', 'hoy', 'recien',
  'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo',
  'manana', 'tarde', 'noche', 'esta', 'este', 'transferencia', 'transferencias',
]);
const PALABRAS_CONCEPTO_PROPIO = new Set(['sueldo', 'honorarios']);

function palabrasNormalizadas(texto: string): string[] {
  const norm = normalizarTexto(texto);
  return norm ? norm.split(' ') : [];
}

function palabrasSignificativas(texto: string): string[] {
  return palabrasNormalizadas(texto).filter((p) =>
    p.length >= 3 && !/^\d+$/.test(p) && !PALABRAS_IGNORADAS_CHAT.has(p));
}

function enmascararNombres(textoNorm: string, nombresNorm: readonly string[]): string {
  const oculto = [...textoNorm];
  for (const nombreNorm of nombresNorm) {
    if (!nombreNorm) continue;
    for (const tramo of tramosNombreCompleto(textoNorm, nombreNorm)) {
      for (let i = tramo.inicio; i < tramo.fin; i++) oculto[i] = ' ';
    }
  }
  return oculto.join('');
}

function normalizarAliasMercadoPago(
  textoOriginal: string,
  cuentas: readonly OpcionCuentaChat[],
): string {
  const hayMercadoPago = cuentas.some((c) =>
    c.moneda === 'ARS' && normalizarTexto(c.nombre) === 'mercado pago');
  const hayMp = cuentas.some((c) => normalizarTexto(c.nombre) === 'mp');
  if (!hayMercadoPago || hayMp) return textoOriginal;
  return textoOriginal.replace(/\b(mp|mercadopago)\b/gi, 'Mercado Pago');
}

function quitarRellenoPase(texto: string, cuentas: readonly OpcionCuentaChat[]): string {
  const ocupados = cuentas.flatMap((c) =>
    tramosNombreCompleto(texto, normalizarTexto(c.nombre)));
  const dentroDeCuenta = (pos: number) =>
    ocupados.some((o) => pos >= o.inicio && pos < o.fin);
  let resultado = '';
  let ultimo = 0;
  for (const m of texto.matchAll(/[a-z0-9]+/g)) {
    const inicio = m.index!;
    const fin = inicio + m[0].length;
    if ((PALABRAS_RELLENO_PASE.has(m[0]) || PALABRAS_VERBOS_PASE.has(m[0]))
      && !dentroDeCuenta(inicio)) {
      resultado += texto.slice(ultimo, inicio);
      ultimo = fin;
    }
  }
  resultado += texto.slice(ultimo);
  return resultado.replace(/\s+/g, ' ').trim();
}

function nombresNegocioNormalizados(negociosPropios: readonly string[]): string[] {
  return negociosPropios
    .map((nombre) => normalizarTexto(nombre).replace(/^(inversion en|prestamo a|deuda con)\s+/, ''))
    .filter((nombre) => nombre.length >= 3);
}

function mencionaNegocio(
  textoPase: string,
  nombresNegocio: readonly string[],
  cuentasPropias: readonly OpcionCuentaChat[],
): boolean {
  const sinCuentas = enmascararNombres(
    textoPase,
    cuentasPropias.map((c) => normalizarTexto(c.nombre)),
  );
  if (/\b(negocio|empresa|local|comercio)\b/.test(sinCuentas)) return true;
  return nombresNegocio.some((nombre) => tramosNombreCompleto(sinCuentas, nombre).length > 0);
}

function mencionaPlataPropia(textoNorm: string): boolean {
  return /\b(cajero|cuenta|ahorro|caja|banco|billetera|efectivo|tarjeta)\b/.test(textoNorm);
}

function cuentaCoincideGenerico(c: OpcionCuentaChat, generico: string): boolean {
  const palabrasNombre = palabrasNormalizadas(c.nombre);
  if (generico === 'banco') {
    if (esCuentaTarjeta(c)) return false;
    return c.tipo_cuenta === 'bancos' || (esCuentaPlataPropia(c) && palabrasNombre.includes('banco'));
  }
  if (generico === 'billetera') {
    return c.tipo_cuenta === 'billetera_personal'
      || (esCuentaPlataPropia(c) && palabrasNombre.includes('billetera'));
  }
  if (generico === 'tarjeta') return esCuentaTarjeta(c) || palabrasNombre.includes('tarjeta');
  return palabrasNombre.includes(generico);
}

function buscarPuntaPase(texto: string, universo: readonly OpcionCuentaChat[]): OpcionCuentaChat[] {
  const textoNorm = normalizarTexto(texto);
  if (!textoNorm) return [];
  let largoMaximo = 0;
  let porNombre: OpcionCuentaChat[] = [];
  for (const cuenta of universo) {
    const nombreNorm = normalizarTexto(cuenta.nombre);
    if (!nombreNorm) continue;
    if (tramosNombreCompleto(textoNorm, nombreNorm).length === 0) continue;
    if (nombreNorm.length > largoMaximo) {
      largoMaximo = nombreNorm.length;
      porNombre = [cuenta];
    } else if (nombreNorm.length === largoMaximo) {
      porNombre.push(cuenta);
    }
  }
  if (porNombre.length > 0) return porNombre;
  const palabras = palabrasSignificativas(textoNorm);
  if (palabras.length === 0) return [];
  const palabrasTarjeta = palabras.filter((p) => p !== 'tarjeta');
  if (palabras.includes('tarjeta') && palabrasTarjeta.length > 0) {
    return universo.filter((c) => {
      if (!esCuentaTarjeta(c)) return false;
      const palabrasNombre = palabrasNormalizadas(c.nombre);
      return palabrasTarjeta.every((p) => palabrasNombre.includes(p));
    });
  }
  if (palabras.every((p) => PALABRAS_GENERICAS_CHAT.has(p))) {
    return universo.filter((c) => palabras.every((p) => cuentaCoincideGenerico(c, p)));
  }
  const excluirTarjeta = palabras.includes('banco');
  return universo.filter((c) => {
    if (excluirTarjeta && esCuentaTarjeta(c)) return false;
    const palabrasNombre = palabrasNormalizadas(c.nombre);
    return palabras.every((p) => palabrasNombre.includes(p));
  });
}

function cuentaNombradaPorDistintivo(
  textoNorm: string,
  tarjeta: OpcionCuentaChat,
  cuentas: readonly OpcionCuentaChat[],
): boolean {
  const palabrasTexto = new Set(palabrasNormalizadas(textoNorm));
  const palabrasOtras = new Set<string>();
  for (const c of cuentas) {
    if (c.id === tarjeta.id || esCuentaTarjeta(c)) continue;
    if (c.tipo !== 'activo' && c.tipo !== 'pasivo') continue;
    for (const p of palabrasNormalizadas(c.nombre)) palabrasOtras.add(p);
  }
  const distintivas = palabrasNormalizadas(tarjeta.nombre).filter((p) =>
    p.length >= 3 && !PALABRAS_GENERICAS_CHAT.has(p) && !palabrasOtras.has(p));
  return distintivas.some((p) => palabrasTexto.has(p));
}

type TramoPase = Readonly<{
  rol: 'origen' | 'destino';
  texto: string;
  esMedio: boolean;
  tarjetaInvalida: boolean;
}>;

function tramoConContenidoPase(texto: string, universo: readonly OpcionCuentaChat[]): boolean {
  if (buscarPuntaPase(texto, universo).length > 0) return true;
  const norm = normalizarTexto(texto);
  if (palabrasSignificativas(norm).some((p) => !PALABRAS_VERBOS_PASE.has(p))) return true;
  return mencionaPlataPropia(norm);
}

function segmentarPase(
  textoPase: string,
  cuentas: readonly OpcionCuentaChat[],
  universo: readonly OpcionCuentaChat[],
  esSaque: boolean,
): { tramos: TramoPase[]; prefijo: string } {
  const ocupados = cuentas.flatMap((c) =>
    tramosNombreCompleto(textoPase, normalizarTexto(c.nombre)));
  const dentroDeCuenta = (pos: number) =>
    ocupados.some((o) => pos >= o.inicio && pos < o.fin);
  type Conector = {
    inicio: number;
    fin: number;
    rol: 'origen' | 'destino';
    textoFijo: string | null;
    palabra: string;
  };
  const conectores: Conector[] = [];
  const enEfectivo = [...textoPase.matchAll(/\ben efectivo\b/g)]
    .filter((m) => !dentroDeCuenta(m.index!));
  for (const m of enEfectivo) {
    conectores.push({
      inicio: m.index!,
      fin: m.index! + m[0].length,
      rol: esSaque ? 'destino' : 'origen',
      textoFijo: 'efectivo',
      palabra: 'en efectivo',
    });
  }
  const dentroDeEnEfectivo = (pos: number) =>
    enEfectivo.some((m) => pos >= m.index! && pos < m.index! + m[0].length);
  for (const m of textoPase.matchAll(/\b(de|desde|del|con|por|a|al|en|hacia|para)\b/g)) {
    const inicio = m.index!;
    if (dentroDeCuenta(inicio) || dentroDeEnEfectivo(inicio)) continue;
    const palabra = m[1]!;
    conectores.push({
      inicio,
      fin: inicio + m[0].length,
      rol: ['de', 'desde', 'del', 'con', 'por'].includes(palabra) ? 'origen' : 'destino',
      textoFijo: null,
      palabra,
    });
  }
  conectores.sort((a, b) => a.inicio - b.inicio);
  const textos = conectores.map((conector, indice) =>
    conector.textoFijo
    ?? textoPase.slice(conector.fin, conectores[indice + 1]?.inicio ?? textoPase.length).trim());
  const roles = conectores.map((c) => c.rol);
  const omitidos = new Set<number>();
  for (let i = 0; i < conectores.length - 1; i++) {
    const siguiente = conectores[i + 1]!;
    if (['mi cuenta', 'la cuenta'].includes(normalizarTexto(textos[i]!))
      && ['de', 'del', 'en'].includes(siguiente.palabra)
      && textos[i + 1]
      && buscarPuntaPase(textos[i + 1]!, universo).length > 0) {
      omitidos.add(i);
      roles[i + 1] = roles[i]!;
    }
  }
  const tarjetasInvalidas = new Set<number>();
  for (let i = 0; i < conectores.length; i++) {
    if (omitidos.has(i)) continue;
    if (!/\btarjeta$/.test(normalizarTexto(textos[i]!))) continue;
    let k = i;
    let tieneDescriptor = false;
    let descriptorValido = true;
    const palabrasNombreRequeridas: string[] = [];
    while (k + 1 < conectores.length) {
      const siguiente = conectores[k + 1]!;
      const textoDescriptor = textos[k + 1];
      if (!['de', 'del'].includes(siguiente.palabra) || !textoDescriptor
        || omitidos.has(k + 1)) break;
      tieneDescriptor = true;
      const palabrasDescriptor = palabrasSignificativas(textoDescriptor);
      const tieneCredito = palabrasDescriptor.includes('credito');
      const palabrasNombre = palabrasDescriptor.filter((p) => p !== 'credito');
      if (palabrasNombre.length === 0) {
        if (!tieneCredito) descriptorValido = false;
      } else if (palabrasNombre.every((p) => PALABRAS_GENERICAS_CHAT.has(p))) {
        descriptorValido = false;
      } else if (!universo.some((c) =>
        esCuentaTarjeta(c)
        && palabrasNombre.every((p) => palabrasNormalizadas(c.nombre).includes(p)))) {
        descriptorValido = false;
      } else {
        palabrasNombreRequeridas.push(...palabrasNombre);
      }
      omitidos.add(k + 1);
      k += 1;
    }
    if (!tieneDescriptor) continue;
    if (!descriptorValido) {
      tarjetasInvalidas.add(i);
    } else if (palabrasNombreRequeridas.length > 0) {
      textos[i] = `${textos[i]!} ${palabrasNombreRequeridas.join(' ')}`;
    }
  }
  let prefijo = textoPase.slice(0, conectores[0]?.inicio ?? textoPase.length);
  const primerConector = conectores[0];
  if (primerConector
    && ['de', 'del', 'en'].includes(primerConector.palabra)
    && textos[0]
    && buscarPuntaPase(textos[0], universo).length > 0) {
    const sinMiCuenta = prefijo.replace(/\b(?:mi|la) cuenta\s*$/, '');
    if (sinMiCuenta !== prefijo) roles[0] = 'origen';
    prefijo = sinMiCuenta;
  }
  const tramos: TramoPase[] = [];
  for (let i = 0; i < conectores.length; i++) {
    if (omitidos.has(i)) continue;
    const texto = textos[i]!;
    if (!texto || !tramoConContenidoPase(texto, universo)) continue;
    const palabra = conectores[i]!.palabra;
    tramos.push({
      rol: roles[i]!,
      texto,
      esMedio: palabra === 'con' || palabra === 'por',
      tarjetaInvalida: tarjetasInvalidas.has(i),
    });
  }
  return { tramos, prefijo };
}

type EvaluacionTramo = Readonly<{
  opciones: OpcionCuentaChat[];
  ajeno: boolean;
  plataDesconocida: boolean;
}>;

function clasificarTramo(texto: string, universo: readonly OpcionCuentaChat[]): EvaluacionTramo {
  const opciones = buscarPuntaPase(texto, universo);
  if (opciones.length > 0) return { opciones, ajeno: false, plataDesconocida: false };
  const textoNorm = normalizarTexto(texto);
  const significativas = palabrasSignificativas(textoNorm);
  if (significativas.includes('cajero')
    && !mencionaPlataPropia(textoNorm.replace(/\bcajero\b/g, ' '))) {
    return { opciones, ajeno: false, plataDesconocida: false };
  }
  if (significativas.length > 0
    && significativas.every((p) => PALABRAS_CONCEPTO_PROPIO.has(p))) {
    return { opciones, ajeno: false, plataDesconocida: false };
  }
  if (mencionaPlataPropia(textoNorm)) {
    return { opciones, ajeno: false, plataDesconocida: true };
  }
  return { opciones, ajeno: true, plataDesconocida: false };
}

function analizarPrefijoPase(
  prefijo: string,
  cuentas: readonly OpcionCuentaChat[],
): { concepto: boolean; plataDesconocida: boolean } {
  const sinCuentas = enmascararNombres(
    prefijo,
    cuentas.map((c) => normalizarTexto(c.nombre)),
  );
  const palabras = palabrasSignificativas(sinCuentas)
    .filter((p) => !PALABRAS_VERBOS_PASE.has(p) && !PALABRAS_CONCEPTO_PROPIO.has(p));
  if (palabras.length === 0) return { concepto: false, plataDesconocida: false };
  if (mencionaPlataPropia(normalizarTexto(sinCuentas))) {
    return { concepto: false, plataDesconocida: true };
  }
  return { concepto: true, plataDesconocida: false };
}

type RolPase = {
  opciones: OpcionCuentaChat[];
  ajeno: boolean;
  plataDesconocida: boolean;
};

function agregarOpcionUnica(lista: OpcionCuentaChat[], cuenta: OpcionCuentaChat): void {
  if (!lista.some((c) => c.id === cuenta.id)) lista.push(cuenta);
}

type ResultadoPaseChat =
  | Readonly<{ tipo: 'propuesta'; propuesta: InterpretacionChatPersonal }>
  | Readonly<{ tipo: 'gasto'; origenForzadoId: string | null }>;

function interpretarPaseChatPersonal(
  textoNorm: string,
  montoCentavos: string,
  cuentas: readonly OpcionCuentaChat[],
  negociosPropios: readonly string[],
): ResultadoPaseChat | null {
  const esSaque = /\b(saque|retire|extraje)\b/.test(textoNorm);
  const esDeposito = /\bdeposite\b/.test(textoNorm);
  const esPaseVerbo = /\b(pase|transferi|movi|mande)\b/.test(textoNorm);
  const esTransferencia = /\btransferencias?\b/.test(textoNorm);
  const hayVerboPase = esSaque || esDeposito || esPaseVerbo;
  if (!hayVerboPase && !esTransferencia) return null;

  const textoBase = textoNorm
    .replace(/(?<![a-z0-9])\d+(?![a-z0-9])/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const textoPase = quitarRellenoPase(textoBase, cuentas);
  const universo = cuentas.filter((c) =>
    (c.tipo === 'activo' || c.tipo === 'pasivo')
    && (esCuentaPlataPropia(c) || esCuentaTarjeta(c) || esCuentaInversionPrestamo(c)));
  const { tramos, prefijo: prefijoTexto } = segmentarPase(textoPase, cuentas, universo, esSaque);
  const rolOrigen: RolPase = { opciones: [], ajeno: false, plataDesconocida: false };
  const rolDestino: RolPase = { opciones: [], ajeno: false, plataDesconocida: false };
  const tarjetasMedio: OpcionCuentaChat[] = [];
  let hayTarjetaInvalida = false;
  let hayTramoOrigen = false;
  let hayTramoDestino = false;
  for (const tramo of tramos) {
    const evaluado = clasificarTramo(tramo.texto, universo);
    const rol = tramo.rol === 'origen' ? rolOrigen : rolDestino;
    if (tramo.tarjetaInvalida) hayTarjetaInvalida = true;
    if (tramo.rol === 'origen') hayTramoOrigen = true;
    else hayTramoDestino = true;
    if (evaluado.ajeno) rol.ajeno = true;
    if (evaluado.plataDesconocida) rol.plataDesconocida = true;
    for (const opcion of evaluado.opciones) {
      agregarOpcionUnica(rol.opciones, opcion);
      if (tramo.esMedio && esCuentaTarjeta(opcion)) agregarOpcionUnica(tarjetasMedio, opcion);
    }
  }
  const esPuntaPropia = (opciones: readonly OpcionCuentaChat[]) =>
    opciones.length > 0 && opciones.every(esCuentaPlataPropia);
  const dosPuntasPropiasEscritas = esPuntaPropia(rolOrigen.opciones)
    && esPuntaPropia(rolDestino.opciones);
  const hayCuentaPropiaEscrita = rolOrigen.opciones.some(esCuentaPlataPropia)
    || rolDestino.opciones.some(esCuentaPlataPropia);
  if (esTransferencia && !hayVerboPase && !dosPuntasPropiasEscritas) return null;

  const nombresNegocio = nombresNegocioNormalizados(negociosPropios);
  if (mencionaNegocio(textoPase, nombresNegocio, universo)) {
    throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_NEGOCIO);
  }
  const prefijo = analizarPrefijoPase(prefijoTexto, cuentas);
  const efectivo = universo.find((c) => c.rol === 'efectivo_personal') ?? null;
  if (esSaque && !hayTramoDestino && efectivo) {
    agregarOpcionUnica(rolDestino.opciones, efectivo);
  }
  if (esDeposito && !hayTramoOrigen && efectivo) {
    agregarOpcionUnica(rolOrigen.opciones, efectivo);
  }

  if (rolOrigen.opciones.length > 0) {
    asegurarCoincidenciasEnPesos(textoPase, rolOrigen.opciones, universo);
  }
  if (rolDestino.opciones.length > 0) {
    asegurarCoincidenciasEnPesos(textoPase, rolDestino.opciones, universo);
  }

  const todas = [...rolOrigen.opciones, ...rolDestino.opciones];
  const tarjetaMedio = tarjetasMedio.length === 1 ? tarjetasMedio[0]! : null;
  const hayOtraTarjeta = todas.some((c) => esCuentaTarjeta(c) && c.id !== tarjetaMedio?.id);
  const gastoConTarjetaMedio = !hayTarjetaInvalida
    && tarjetaMedio !== null
    && !rolDestino.opciones.some(esCuentaTarjeta)
    && !hayOtraTarjeta
    && !hayCuentaPropiaEscrita
    && !todas.some(esCuentaInversionPrestamo)
    && (rolOrigen.ajeno || rolDestino.ajeno || prefijo.concepto);
  if (!gastoConTarjetaMedio
    && (hayTarjetaInvalida || todas.some(esCuentaTarjeta) || /\btarjeta\b/.test(textoPase))) {
    throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_TARJETA);
  }
  if (gastoConTarjetaMedio && tarjetaMedio) {
    return { tipo: 'gasto', origenForzadoId: tarjetaMedio.id };
  }
  if (todas.some(esCuentaInversionPrestamo)
    || /\b(inversion|inversiones|prestamo|prestamos)\b/.test(textoPase)) {
    throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_INVERSION);
  }

  const hayAjeno = rolOrigen.ajeno || rolDestino.ajeno;
  const plataDesconocida = rolOrigen.plataDesconocida
    || rolDestino.plataDesconocida
    || prefijo.plataDesconocida;
  if (dosPuntasPropiasEscritas && hayAjeno) {
    throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_SENTIDO);
  }
  if (esDeposito && rolOrigen.ajeno) {
    throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_SENTIDO);
  }
  if (plataDesconocida) throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_SENTIDO);
  if (!dosPuntasPropiasEscritas && prefijo.concepto) {
    return { tipo: 'gasto', origenForzadoId: null };
  }
  if (esDeposito && rolDestino.ajeno) {
    const origenGasto = rolOrigen.opciones[0] ?? efectivo;
    return { tipo: 'gasto', origenForzadoId: origenGasto?.id ?? null };
  }
  if (hayAjeno) return { tipo: 'gasto', origenForzadoId: null };

  if (rolOrigen.opciones.length > 1 || rolDestino.opciones.length > 1) {
    throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_SENTIDO);
  }
  const cuentaOrigen = rolOrigen.opciones[0] ?? null;
  const cuentaDestino = rolDestino.opciones[0] ?? null;
  if (!cuentaOrigen || !cuentaDestino) throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_SENTIDO);
  if (cuentaOrigen.id === cuentaDestino.id) throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_MISMA_CUENTA);
  if (!esCuentaPlataPropia(cuentaOrigen) || !esCuentaPlataPropia(cuentaDestino)) {
    throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_INVERSION);
  }
  return {
    tipo: 'propuesta',
    propuesta: {
      tipo_movimiento: 'transferencia',
      monto_centavos: montoCentavos,
      cuenta_origen_id: cuentaOrigen.id,
      cuenta_destino_id: cuentaDestino.id,
    },
  };
}

export function asegurarPropuestaChatValida(
  propuesta: InterpretacionChatPersonal,
  cuentas: readonly OpcionCuentaChat[],
): void {
  for (const id of [propuesta.cuenta_origen_id, propuesta.cuenta_destino_id]) {
    if (id === null) continue;
    const cuenta = cuentas.find((c) => c.id === id);
    if (!cuenta || cuenta.moneda !== 'ARS') {
      throw new ErrorOperacion('entrada', TEXTO_CHAT_SOLO_PESOS);
    }
  }
  if (propuesta.tipo_movimiento !== 'transferencia') return;
  const origen = propuesta.cuenta_origen_id ? cuentas.find((c) => c.id === propuesta.cuenta_origen_id) : null;
  const destino = propuesta.cuenta_destino_id ? cuentas.find((c) => c.id === propuesta.cuenta_destino_id) : null;
  if (!origen || !destino || origen.id === destino.id || !esCuentaPlataPropia(origen) || !esCuentaPlataPropia(destino)) {
    throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_SENTIDO);
  }
}

export const asegurarPropuestaChatEnPesos = asegurarPropuestaChatValida;

// G8 (código primero): parser determinista de lenguaje cotidiano para propuestas de chat.
export function interpretarTextoChatPersonal(
  textoOriginal: string,
  cuentas: readonly OpcionCuentaChat[],
  negociosPropios: readonly string[] = [],
): InterpretacionChatPersonal {
  const textoConAlias = normalizarAliasMercadoPago(textoOriginal, cuentas);
  if (mencionaDolares(textoConAlias)) throw new ErrorOperacion('entrada', TEXTO_CHAT_SOLO_PESOS);
  const texto = textoConAlias.trim();
  const matchMonto = texto.match(/\$?\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d{1,2})?)/);
  const monto = matchMonto ? parsearImportePesosACentavos(matchMonto[1]) : null;
  if (!monto) {
    throw new ErrorOperacion('entrada', 'No encontramos un importe válido en el mensaje. Ej.: «Gasté 12.500 en el súper con la Visa».');
  }

  const textoNorm = normalizarTexto(texto);
  const gastos = cuentas.filter((c) => c.tipo === 'egreso');
  const ingresos = cuentas.filter((c) => c.tipo === 'ingreso' && c.rol !== 'ganancias_negocios');
  const tarjetas = cuentas.filter((c) => c.tipo === 'pasivo' && c.tipo_cuenta === 'tarjetas_credito');
  const activos = cuentas.filter((c) => c.tipo === 'activo');
  const medios = cuentas.filter((c) => c.tipo === 'activo' || c.tipo === 'pasivo');

  const ingresoFuerte = /\b(cobre|ingrese|recibi|alquiler cobrado)\b/.test(textoNorm);
  const ingresoDebil = /\b(sueldo|honorarios)\b/.test(textoNorm);
  const esIngreso = ingresoFuerte || ingresoDebil;
  const hayVerboPase = /\b(pase|transferi|movi|mande|saque|retire|extraje|deposite)\b/.test(textoNorm);
  const nombresParaVerboPago = [
    ...cuentas.map((c) => normalizarTexto(c.nombre)),
    'mercado pago',
  ];
  const textoSinCuentas = enmascararNombres(textoNorm, nombresParaVerboPago);
  const esPagoTarjeta =
    /\b(pague|pago)\b/.test(textoSinCuentas) &&
    (/\btarjeta\b/.test(textoNorm)
      || tarjetas.some((t) => cuentaNombradaPorDistintivo(textoNorm, t, cuentas))) &&
    /\b(desde|con)\b/.test(textoSinCuentas) &&
    buscarMejorCoincidencia(textoNorm, gastos) === null;

  if (esPagoTarjeta) {
    const tarjeta = elegirCuentaChatEnPesos(textoNorm, tarjetas);
    const banco = elegirCuentaChatEnPesos(textoNorm, activos);
    return {
      tipo_movimiento: 'pago_tarjeta',
      monto_centavos: monto.toString(),
      cuenta_origen_id: banco?.id ?? null,
      cuenta_destino_id: tarjeta?.id ?? null,
    };
  }

  const esGastoExplicito = /\b(gaste|pague|compre)\b/.test(textoNorm);
  let resultadoPase: ResultadoPaseChat | null = null;
  let paseEvaluado = false;
  if (hayVerboPase && !ingresoFuerte && !esGastoExplicito) {
    resultadoPase = interpretarPaseChatPersonal(textoNorm, monto.toString(), cuentas, negociosPropios);
    paseEvaluado = true;
    if (resultadoPase?.tipo === 'propuesta') return resultadoPase.propuesta;
    if (ingresoDebil) throw new ErrorOperacion('entrada', TEXTO_CHAT_PASE_SENTIDO);
  }

  if (esIngreso) {
    const categoria = buscarMejorCoincidencia(textoNorm, ingresos) ?? ingresos.find((i) => i.rol === 'ing_otros') ?? ingresos[0] ?? null;
    const medio = elegirCuentaChatEnPesos(textoNorm, activos);
    return {
      tipo_movimiento: 'ingreso',
      monto_centavos: monto.toString(),
      cuenta_origen_id: categoria?.id ?? null,
      cuenta_destino_id: medio?.id ?? null,
    };
  }

  if (!paseEvaluado && !esGastoExplicito) {
    resultadoPase = interpretarPaseChatPersonal(textoNorm, monto.toString(), cuentas, negociosPropios);
    if (resultadoPase?.tipo === 'propuesta') return resultadoPase.propuesta;
  }

  // Por defecto: gasto (ej. «Gasté 12.500 en el súper con la Visa»).
  const categoria =
    buscarMejorCoincidencia(textoNorm, gastos) ??
    gastos.find((g) => normalizarTexto(g.nombre).includes('otros gastos')) ??
    gastos[0] ??
    null;
  const medio = resultadoPase?.tipo === 'gasto' && resultadoPase.origenForzadoId
    ? cuentas.find((c) => c.id === resultadoPase.origenForzadoId) ?? null
    : elegirCuentaChatEnPesos(textoNorm, medios);

  return {
    tipo_movimiento: 'gasto',
    monto_centavos: monto.toString(),
    cuenta_origen_id: medio?.id ?? null,
    cuenta_destino_id: categoria?.id ?? null,
  };
}

export type CuentaPersonalResumen = Readonly<{
  id: string;
  nombre: string;
  grupo: 'efectivo' | 'banco' | 'billetera' | 'tarjeta' | 'inversion' | 'prestamo' | 'negocio';
  tipo: string;
  tipo_cuenta: string | null;
  moneda: string;
  saldo_centavos: string;
  saldo_pesos_centavos: string;
  negocio_id: string | null;
  padre_rol: string | null;
  etiqueta_saldo: string;
}>;

export type CategoriaGastoPersonal = Readonly<{
  id: string;
  nombre: string;
  gastado_mes_centavos: string;
  presupuesto_mes_centavos: string | null;
  restante_centavos: string | null;
  porcentaje_entero: number | null;
  estado: EstadoPresupuesto;
}>;

export type MovimientoPersonalResumen = Readonly<{
  id: string;
  fecha: string;
  descripcion: string;
  tipo_movimiento: 'gasto' | 'ingreso' | 'pago_tarjeta' | 'transferencia' | 'retiro_ganancia' | 'retiro_devolucion' | 'aporte' | 'prestamo';
  monto_centavos: string;
  suma_a_gasto: boolean;
  suma_a_ingreso: boolean;
  operacion_id: string | null;
}>;

export type TipoPropuestaPersonal =
  | 'gasto'
  | 'ingreso'
  | 'transferencia'
  | 'pago_tarjeta'
  | 'retiro_espejo'
  | 'aporte_espejo'
  | 'prestamo_a_negocio_espejo'
  | 'devolucion_prestamo_a_negocio_espejo'
  | 'prestamo_de_negocio_espejo'
  | 'devolucion_prestamo_de_negocio_espejo';

export type AvisoDevolucionLimitada = Readonly<{
  /** Lo que la persona titular tiene puesto, con la devolución de esta propuesta pendiente sumada de nuevo. */
  puestos_centavos: string;
  /** Lo disponible para devolver en esta propuesta; «0» cuando hoy no se puede pedir devolución. */
  hasta_centavos: string;
}>;

export type PropuestaPersonalResumen = Readonly<{
  id: string;
  origen: 'chat' | 'espejo_contador';
  texto_original: string;
  fecha: string;
  tipo_movimiento: TipoPropuestaPersonal;
  monto_centavos: string;
  cuenta_origen_id: string | null;
  cuenta_origen_nombre: string | null;
  cuenta_destino_id: string | null;
  cuenta_destino_nombre: string | null;
  operacion_vinculada_id: string | null;
  monto_ganancia_sugerido_centavos: string | null;
  monto_devolucion_sugerido_centavos: string | null;
  /** Aviso de devolución limitada por apertura negativa; solo para retiros pendientes que lo necesitan. */
  aviso_devolucion: AvisoDevolucionLimitada | null;
}>;

/** Aviso de retiro con apertura negativa (#401-B). Lee los importes crudos, sin recortes, y suma la devolución
 *  de esta propuesta pendiente antes de recortar el disponible del negocio. Coincide con explicar_tope_devolucion. */
export function evaluarAvisoDevolucionLimitada(datos: {
  /** Compuerta: `public.inversion_puesta_personal`; `null` si no es titular o la apertura no es negativa. */
  inversionPuestaCentavos: string | null;
  capitalAperturaCentavos: string;
  inversionNegocioCrudoCentavos: string;
  inversionPersonalSaldoCentavos: string;
  devolucionPendienteCentavos: string;
}): AvisoDevolucionLimitada | null {
  if (datos.inversionPuestaCentavos === null) return null;
  const crudo = BigInt(datos.inversionNegocioCrudoCentavos);
  const devolucion = BigInt(datos.devolucionPendienteCentavos);
  const puestos = crudo - BigInt(datos.capitalAperturaCentavos) + devolucion;
  if (puestos <= 0n) return null;
  const negocioConDevolucion = crudo + devolucion;
  const delNegocio = negocioConDevolucion > 0n ? negocioConDevolucion : 0n;
  const delPersonal = BigInt(datos.inversionPersonalSaldoCentavos);
  const menor = delNegocio < delPersonal ? delNegocio : delPersonal;
  const disponible = menor > 0n ? menor : 0n;
  return disponible === delNegocio && delNegocio < puestos
    ? { puestos_centavos: puestos.toString(), hasta_centavos: delNegocio.toString() }
    : null;
}

export type OperacionVinculadaComercial = Readonly<{
  id: string;
  negocio_libro_id: string;
  tipo: string;
  asiento_negocio_id: string;
  monto_total_centavos: string;
  creado_en: string;
  creado_por: string;
}>;

export type NegocioVinculadoResumen = Readonly<{
  sujeto_id: string;
  libro_id: string;
  nombre: string;
  ganancia_disponible_centavos: string;
  inversion_disponible_centavos: string;
  /** Lo que la persona titular tiene puesto; `null` si el negocio no arrancó debiendo más de lo que tenía. */
  inversion_puesta_centavos: string | null;
  inversion_personal_centavos: string;
  prestamo_a_negocio_centavos: string;
  deuda_con_negocio_centavos: string;
}>;

export type ComposicionPatrimonio = Readonly<{
  filas: { nombre: string; valor_centavos: string }[];
  total_centavos: string;
  cuentas_otra_moneda: { nombre: string; moneda: string; saldo_centavos: string; saldo_pesos_centavos: string }[];
  patrimonio_inicial_centavos: string;
  ganancias_negocios_centavos: string;
  mostrar_control: boolean;
}>;

export type CuentaRawPatrimonio = Readonly<{
  nombre: string;
  tipo: string;
  naturaleza: string;
  moneda: string;
  saldo_debe_menos_haber: string;
  saldo_original_debe_menos_haber?: string;
}>;

export function componerPatrimonio(
  cuentas: readonly CuentaRawPatrimonio[],
  patrimonioInicialCentavos: bigint,
  gananciasNegociosCentavos: bigint,
): ComposicionPatrimonio {
  const valor = (c: CuentaRawPatrimonio, saldoRaw: bigint) => {
    const saldo = c.naturaleza === 'acreedora' ? -saldoRaw : saldoRaw;
    return c.tipo === 'pasivo' ? -saldo : saldo;
  };
  const filas = cuentas
    .filter((c) => (c.tipo === 'activo' || c.tipo === 'pasivo') && c.moneda === 'ARS')
    .map((c) => ({ nombre: c.nombre, valor: valor(c, BigInt(c.saldo_debe_menos_haber)) }))
    .filter((f) => f.valor !== 0n)
    .map((f) => ({ nombre: f.nombre, valor_centavos: f.valor.toString() }));
  const cuentasOtraMoneda = cuentas
    .filter((c) => (c.tipo === 'activo' || c.tipo === 'pasivo') && c.moneda !== 'ARS')
    .map((c) => ({
      nombre: c.nombre,
      moneda: c.moneda,
      valor: valor(c, BigInt(c.saldo_original_debe_menos_haber ?? c.saldo_debe_menos_haber)),
      valorPesos: valor(c, BigInt(c.saldo_debe_menos_haber)),
    }))
    .filter((c) => c.valor !== 0n || c.valorPesos !== 0n)
    .map((c) => ({
      nombre: c.nombre,
      moneda: c.moneda,
      saldo_centavos: c.valor.toString(),
      saldo_pesos_centavos: c.valorPesos.toString(),
    }));
  const total = filas.reduce((suma, fila) => suma + BigInt(fila.valor_centavos), 0n);
  const fueraDelTotal = cuentasOtraMoneda.reduce((suma, fila) => suma + BigInt(fila.saldo_pesos_centavos), 0n);
  return {
    filas,
    total_centavos: total.toString(),
    cuentas_otra_moneda: cuentasOtraMoneda,
    patrimonio_inicial_centavos: patrimonioInicialCentavos.toString(),
    ganancias_negocios_centavos: gananciasNegociosCentavos.toString(),
    mostrar_control: patrimonioInicialCentavos + gananciasNegociosCentavos === total + fueraDelTotal,
  };
}

export type AvisoReversaNegocio = Readonly<{
  operacion_id: string;
  negocio_nombre: string;
  negocio_libro_id: string;
  tipo: string;
  fecha: string;
  importe_centavos: string;
  asiento_personal_id: string;
  asiento_personal_numero: number;
  asiento_personal_fecha: string;
  revertido_por_otro: boolean;
}>;

export type EstadoMisFinanzas = Readonly<{
  inicializado: boolean;
  saldos_iniciales_cargados: boolean;
  sujeto_id: string | null;
  libro_id: string | null;
  mes: string;
  total_ingresos_mes_centavos: string;
  total_gastos_mes_centavos: string;
  composicion_patrimonio: ComposicionPatrimonio;
  cuentas: CuentaPersonalResumen[];
  categorias_gasto: CategoriaGastoPersonal[];
  categorias_ingreso: { id: string; nombre: string }[];
  movimientos: MovimientoPersonalResumen[];
  propuestas_pendientes: PropuestaPersonalResumen[];
  negocios_vinculados: NegocioVinculadoResumen[];
  avisos_reversa_negocio: AvisoReversaNegocio[];
}>;

type Transaccion = Parameters<Parameters<typeof comoUsuario>[1]>[0];

/** Avisos del titular: se revirtió en el negocio un movimiento que él ya tenía confirmado en «Mis finanzas». */
async function avisosReversaDeLibro(tx: Transaccion, libroId: string): Promise<AvisoReversaNegocio[]> {
  const { rows } = await sql<AvisoReversaNegocio>`
    select ov.id::text as operacion_id,
      s.nombre as negocio_nombre,
      ov.negocio_libro_id::text as negocio_libro_id,
      ov.tipo,
      an.fecha::text as fecha,
      ov.monto_total_centavos::text as importe_centavos,
      ap.id::text as asiento_personal_id,
      ap.numero as asiento_personal_numero,
      ap.fecha::text as asiento_personal_fecha,
      (rev.registrado_por is distinct from ov.persona_usuario_id) as revertido_por_otro
    from public.operaciones_vinculadas ov
    join public.sujetos s on s.id = ov.negocio_sujeto_id
    join public.asientos an on an.id = ov.asiento_negocio_id
    join public.asientos ap on ap.id = ov.asiento_personal_id
    join public.asientos rev on rev.revierte_a = ov.asiento_negocio_id
    where ov.personal_libro_id = ${libroId}::uuid
      and ov.asiento_personal_id is not null
      and not exists (select 1 from public.asientos revp where revp.revierte_a = ov.asiento_personal_id)
    order by an.fecha desc, ap.numero desc
  `.execute(tx);
  return rows;
}

/** Avisos de reversa en el negocio para la persona titular. Bajo RLS: otro usuario nunca ve el libro personal. */
export async function listarAvisosReversaNegocio(usuario: ActorOperacion): Promise<AvisoReversaNegocio[]> {
  return comoUsuario(usuario, async (tx) => {
    const { rows: [libro] } = await sql<{ id: string }>`
      select l.id from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      where s.clase = 'personal' and l.plan = 'personal' and public.es_dueno(s.id)
      limit 1
    `.execute(tx);
    return libro ? avisosReversaDeLibro(tx, libro.id) : [];
  });
}

function grupoDeCuentaPersonal(c: {
  tipo: string;
  tipo_cuenta: string | null;
  rol: string | null;
  negocio_id: string | null;
}): CuentaPersonalResumen['grupo'] | null {
  if (c.negocio_id) return 'negocio';
  if (c.rol === 'efectivo_personal') return 'efectivo';
  if (c.tipo_cuenta === 'bancos') return 'banco';
  if (c.tipo_cuenta === 'billetera_personal') return 'billetera';
  if (c.tipo_cuenta === 'tarjetas_credito') return 'tarjeta';
  if (c.tipo_cuenta === 'inversiones') return 'inversion';
  if (c.tipo_cuenta === 'prestamo_personal') return 'prestamo';
  return null;
}

export async function consultarMisFinanzas(
  usuario: ActorOperacion,
  mesSolicitado?: string | null,
): Promise<EstadoMisFinanzas> {
  const mesActual = mesSolicitado && /^\d{4}-(0[1-9]|1[0-2])$/.test(mesSolicitado)
    ? mesSolicitado
    : hoyEnArgentina().slice(0, 7);
  const inicioMes = `${mesActual}-01`;

  return comoUsuario(usuario, async (tx) => {
    const { rows: [libro] } = await sql<{ id: string; sujeto_id: string; tiene_plan: boolean; tiene_apertura: boolean }>`
      select
        l.id,
        l.sujeto_id,
        exists (select 1 from public.cuentas c where c.libro_id = l.id) as tiene_plan,
        exists (
          select 1 from public.asientos a
          where a.libro_id = l.id and a.tipo = 'apertura'
            and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)
        ) as tiene_apertura
      from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      where s.clase = 'personal' and l.plan = 'personal' and public.es_dueno(s.id)
      limit 1
    `.execute(tx);

    if (!libro || !libro.tiene_plan) {
      return {
        inicializado: false,
        saldos_iniciales_cargados: false,
        sujeto_id: libro?.sujeto_id ?? null,
        libro_id: libro?.id ?? null,
        mes: mesActual,
        total_ingresos_mes_centavos: '0',
        total_gastos_mes_centavos: '0',
        composicion_patrimonio: componerPatrimonio([], 0n, 0n),
        cuentas: [],
        categorias_gasto: [],
        categorias_ingreso: [],
        movimientos: [],
        propuestas_pendientes: [],
        negocios_vinculados: [],
        avisos_reversa_negocio: [],
      };
    }

    const { rows: cuentasRaw } = await sql<{
      id: string;
      nombre: string;
      tipo: string;
      naturaleza: string;
      tipo_cuenta: string | null;
      rol: string | null;
      padre_rol: string | null;
      moneda: string;
      negocio_id: string | null;
      imputable: boolean;
      saldo_debe_menos_haber: string;
      saldo_original_debe_menos_haber: string;
      gastado_mes: string;
      ingresado_mes: string;
    }>`
      select
        c.id,
        c.nombre,
        c.tipo,
        c.naturaleza,
        c.tipo_cuenta,
        c.rol,
        p.rol as padre_rol,
        coalesce(c.moneda, 'ARS') as moneda,
        c.negocio_id,
        c.imputable,
        coalesce(sum(r.debe - r.haber), 0)::text as saldo_debe_menos_haber,
        coalesce(sum(case when r.debe > 0 then coalesce(r.importe_original, r.debe)
          else -coalesce(r.importe_original, r.haber) end), 0)::text as saldo_original_debe_menos_haber,
        coalesce(sum(case when a.fecha >= ${inicioMes}::date and a.fecha < (${inicioMes}::date + interval '1 month')::date
          then r.debe - r.haber else 0 end), 0)::text as gastado_mes,
        coalesce(sum(case when a.fecha >= ${inicioMes}::date and a.fecha < (${inicioMes}::date + interval '1 month')::date
          then r.haber - r.debe else 0 end), 0)::text as ingresado_mes
      from public.cuentas c
      left join public.cuentas p on p.id = c.padre_id
      left join public.renglones r on r.cuenta_id = c.id
      left join public.asientos a on a.id = r.asiento_id
      where c.libro_id = ${libro.id}::uuid and c.activa and c.imputable
      group by c.id, p.rol
      order by c.codigo
    `.execute(tx);

    const { rows: presupuestosRaw } = await sql<{ cuenta_id: string; monto_centavos: string }>`
      select cuenta_id, monto_centavos::text
      from public.presupuestos_personales
      where libro_id = ${libro.id}::uuid and mes = ${inicioMes}::date
    `.execute(tx);
    const presupuestosMap = new Map(presupuestosRaw.map((p) => [p.cuenta_id, BigInt(p.monto_centavos)]));

    const cuentas: CuentaPersonalResumen[] = [];
    const categoriasGasto: CategoriaGastoPersonal[] = [];
    const categoriasIngreso: { id: string; nombre: string }[] = [];
    let totalGastosMes = 0n;
    let totalIngresosMes = 0n;
    let patrimonioInicial = 0n;
    let gananciasNegocios = 0n;

    for (const c of cuentasRaw) {
      const saldoRaw = BigInt(c.saldo_debe_menos_haber);
      const saldoSegunNaturaleza = c.naturaleza === 'acreedora' ? -saldoRaw : saldoRaw;
      const saldoOriginalRaw = BigInt(c.saldo_original_debe_menos_haber);
      const saldoOriginal = c.naturaleza === 'acreedora' ? -saldoOriginalRaw : saldoOriginalRaw;
      if (c.rol === 'patrimonio_inicial') patrimonioInicial = -saldoRaw;
      if (c.rol === 'ganancias_negocios') gananciasNegocios = -saldoRaw;

      if (c.tipo === 'egreso') {
        const gastado = BigInt(c.gastado_mes);
        totalGastosMes += gastado;
        const pres = presupuestosMap.get(c.id) ?? null;
        const ev = evaluarEstadoPresupuesto(gastado, pres);
        categoriasGasto.push({
          id: c.id,
          nombre: c.nombre,
          gastado_mes_centavos: gastado.toString(),
          presupuesto_mes_centavos: pres === null ? null : pres.toString(),
          restante_centavos: ev.restanteCentavos === null ? null : ev.restanteCentavos.toString(),
          porcentaje_entero: ev.porcentajeEntero,
          estado: ev.estado,
        });
        continue;
      }

      if (c.tipo === 'ingreso') {
        totalIngresosMes += BigInt(c.ingresado_mes);
        if (c.rol !== 'ganancias_negocios') {
          categoriasIngreso.push({ id: c.id, nombre: c.nombre });
        }
        continue;
      }

      const grupo = grupoDeCuentaPersonal(c)
        ?? ((c.tipo === 'activo' || c.tipo === 'pasivo') && c.rol === null && c.moneda !== 'ARS'
          && (saldoOriginal !== 0n || saldoSegunNaturaleza !== 0n) ? 'efectivo' : null);
      if (!grupo) continue;
      let etiquetaSaldo = 'Saldo actual';
      if (grupo === 'tarjeta') etiquetaSaldo = 'Pendiente de pago';
      else if (grupo === 'prestamo') etiquetaSaldo = 'Saldo a pagar';
      else if (grupo === 'negocio') {
        if (c.padre_rol === 'inversion_negocios') etiquetaSaldo = 'Lo que pusiste';
        else if (c.padre_rol === 'prestamos_a_negocios') etiquetaSaldo = 'Le prestaste';
        else etiquetaSaldo = 'Le pediste prestado';
      } else if (c.tipo === 'pasivo') etiquetaSaldo = 'Saldo a pagar';

      cuentas.push({
        id: c.id,
        nombre: c.nombre,
        grupo,
        tipo: c.tipo,
        tipo_cuenta: c.tipo_cuenta,
        moneda: c.moneda,
        saldo_centavos: saldoOriginal.toString(),
        saldo_pesos_centavos: saldoSegunNaturaleza.toString(),
        negocio_id: c.negocio_id,
        padre_rol: c.padre_rol,
        etiqueta_saldo: etiquetaSaldo,
      });
    }

    const { rows: asientosMes } = await sql<{
      id: string;
      fecha: string;
      motivo: string;
      operacion_id: string | null;
      tipo_op: string | null;
      tiene_egreso: boolean;
      tiene_ingreso: boolean;
      tiene_tarjeta_debe: boolean;
      monto_centavos: string;
    }>`
      select
        a.id,
        a.fecha::text,
        a.motivo,
        a.operacion_id,
        ov.tipo as tipo_op,
        bool_or(c.tipo = 'egreso') as tiene_egreso,
        bool_or(c.tipo = 'ingreso') as tiene_ingreso,
        bool_or(c.tipo_cuenta = 'tarjetas_credito' and r.debe > 0) as tiene_tarjeta_debe,
        coalesce(sum(r.debe), 0)::text as monto_centavos
      from public.asientos a
      join public.renglones r on r.asiento_id = a.id
      join public.cuentas c on c.id = r.cuenta_id
      left join public.operaciones_vinculadas ov on ov.id = a.operacion_id
      where a.libro_id = ${libro.id}::uuid
        and a.fecha >= ${inicioMes}::date
        and a.fecha < (${inicioMes}::date + interval '1 month')::date
      group by a.id, ov.tipo
      order by a.fecha desc, a.numero desc
      limit 100
    `.execute(tx);

    const movimientos: MovimientoPersonalResumen[] = asientosMes.map((a) => {
      let tipoMov: MovimientoPersonalResumen['tipo_movimiento'] = 'transferencia';
      if (a.tipo_op === 'aporte') tipoMov = 'aporte';
      else if (a.tipo_op === 'retiro') tipoMov = a.tiene_ingreso ? 'retiro_ganancia' : 'retiro_devolucion';
      else if (a.tipo_op?.includes('prestamo')) tipoMov = 'prestamo';
      else if (a.tiene_egreso) tipoMov = 'gasto';
      else if (a.tiene_ingreso) tipoMov = 'ingreso';
      else if (a.tiene_tarjeta_debe) tipoMov = 'pago_tarjeta';

      return {
        id: a.id,
        fecha: a.fecha,
        descripcion: a.motivo,
        tipo_movimiento: tipoMov,
        monto_centavos: a.monto_centavos,
        suma_a_gasto: a.tiene_egreso,
        suma_a_ingreso: a.tiene_ingreso,
        operacion_id: a.operacion_id,
      };
    });

    type PropuestaRaw = Omit<PropuestaPersonalResumen, 'aviso_devolucion'> & { negocio_libro_id: string | null };
    const { rows: propuestasRaw } = await sql<PropuestaRaw>`
      select
        p.id,
        p.origen,
        p.texto_original,
        p.fecha::text,
        p.tipo_movimiento,
        p.monto_centavos::text,
        p.cuenta_origen_id,
        co.nombre as cuenta_origen_nombre,
        p.cuenta_destino_id,
        cd.nombre as cuenta_destino_nombre,
        p.operacion_vinculada_id,
        case when p.tipo_movimiento = 'retiro_espejo' then ov.monto_ganancia_centavos::text else null end as monto_ganancia_sugerido_centavos,
        case when p.tipo_movimiento = 'retiro_espejo' then ov.monto_devolucion_centavos::text else null end as monto_devolucion_sugerido_centavos,
        case when p.tipo_movimiento = 'retiro_espejo' then ov.negocio_libro_id end as negocio_libro_id
      from public.propuestas_personales p
      left join public.cuentas co on co.id = p.cuenta_origen_id
      left join public.cuentas cd on cd.id = p.cuenta_destino_id
      left join public.operaciones_vinculadas ov on ov.id = p.operacion_vinculada_id
      where p.libro_id = ${libro.id}::uuid and p.estado = 'pendiente'
      order by p.creada_en desc
    `.execute(tx);

    const { rows: negociosRaw } = await sql<{
      sujeto_id: string;
      libro_id: string;
      nombre: string;
      ganancia_disponible_centavos: string;
      inversion_disponible_centavos: string;
      inversion_puesta_centavos: string | null;
      capital_apertura_centavos: string;
      inversion_negocio_crudo_centavos: string;
      inversion_personal_saldo_centavos: string;
    }>`
      select
        s.id as sujeto_id,
        l.id as libro_id,
        s.nombre,
        coalesce(d.ganancia_disponible, 0)::bigint::text as ganancia_disponible_centavos,
        coalesce(d.inversion_disponible, 0)::bigint::text as inversion_disponible_centavos,
        public.inversion_puesta_personal(l.id)::text as inversion_puesta_centavos,
        coalesce(d.inversion_personal_saldo, 0)::bigint::text as inversion_personal_saldo_centavos,
        cr.capital_apertura::text as capital_apertura_centavos,
        (cr.capital_saldo - cr.devoluciones)::text as inversion_negocio_crudo_centavos
      from public.sujetos s
      join public.libros l on l.sujeto_id = s.id and l.plan = 'negocio'
      left join lateral public.disponibles_negocio_personal(l.id) d on true
      left join lateral (
        select
          (select coalesce(sum(r.haber - r.debe), 0)::bigint
            from public.renglones r join public.cuentas c on c.id = r.cuenta_id
            where c.libro_id = l.id and c.rol = 'capital') as capital_saldo,
          (select coalesce(sum(r.haber - r.debe), 0)::bigint
            from public.asientos a join public.renglones r on r.asiento_id = a.id
            join public.cuentas c on c.id = r.cuenta_id and c.rol = 'capital'
            where a.libro_id = l.id and a.tipo in ('apertura', 'complemento_apertura')
              and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)) as capital_apertura,
          (select coalesce(sum(ov.monto_devolucion_centavos), 0)::bigint
            from public.operaciones_vinculadas ov
            where ov.negocio_libro_id = l.id and ov.tipo = 'retiro'
              and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)) as devoluciones
      ) cr on true
      where s.clase = 'negocio' and s.tipo = 'persona_humana' and public.es_dueno(s.id)
      order by s.nombre
    `.execute(tx);

    const negociosVinculados: NegocioVinculadoResumen[] = negociosRaw.map((n) => {
      const invPer = cuentas.find((c) => c.negocio_id === n.sujeto_id && c.padre_rol === 'inversion_negocios')?.saldo_pesos_centavos ?? '0';
      const presPer = cuentas.find((c) => c.negocio_id === n.sujeto_id && c.padre_rol === 'prestamos_a_negocios')?.saldo_pesos_centavos ?? '0';
      const deudaPer = cuentas.find((c) => c.negocio_id === n.sujeto_id && c.padre_rol === 'deudas_con_negocios')?.saldo_pesos_centavos ?? '0';
      return {
        sujeto_id: n.sujeto_id,
        libro_id: n.libro_id,
        nombre: n.nombre,
        ganancia_disponible_centavos: n.ganancia_disponible_centavos,
        inversion_disponible_centavos: n.inversion_disponible_centavos,
        inversion_puesta_centavos: n.inversion_puesta_centavos,
        inversion_personal_centavos: invPer,
        prestamo_a_negocio_centavos: presPer,
        deuda_con_negocio_centavos: deudaPer,
      };
    });

    const negociosPorLibro = new Map(negociosRaw.map((n) => [n.libro_id, n]));
    const propuestasPendientes: PropuestaPersonalResumen[] = propuestasRaw.map(({ negocio_libro_id, ...p }) => {
      const negocio = negocio_libro_id ? negociosPorLibro.get(negocio_libro_id) : undefined;
      const aviso_devolucion = p.tipo_movimiento === 'retiro_espejo' && negocio && p.monto_devolucion_sugerido_centavos !== null
        ? evaluarAvisoDevolucionLimitada({
          inversionPuestaCentavos: negocio.inversion_puesta_centavos,
          capitalAperturaCentavos: negocio.capital_apertura_centavos,
          inversionNegocioCrudoCentavos: negocio.inversion_negocio_crudo_centavos,
          inversionPersonalSaldoCentavos: negocio.inversion_personal_saldo_centavos,
          devolucionPendienteCentavos: p.monto_devolucion_sugerido_centavos,
        })
        : null;
      return { ...p, aviso_devolucion };
    });

    return {
      inicializado: true,
      saldos_iniciales_cargados: libro.tiene_apertura,
      sujeto_id: libro.sujeto_id,
      libro_id: libro.id,
      mes: mesActual,
      total_ingresos_mes_centavos: totalIngresosMes.toString(),
      total_gastos_mes_centavos: totalGastosMes.toString(),
      composicion_patrimonio: componerPatrimonio(cuentasRaw, patrimonioInicial, gananciasNegocios),
      cuentas,
      categorias_gasto: categoriasGasto,
      categorias_ingreso: categoriasIngreso,
      movimientos,
      propuestas_pendientes: propuestasPendientes,
      negocios_vinculados: negociosVinculados,
      avisos_reversa_negocio: await avisosReversaDeLibro(tx, libro.id),
    };
  });
}

export async function listarOperacionesVinculadasComerciales(
  usuario: ActorOperacion,
  negocioLibroId: string,
): Promise<OperacionVinculadaComercial[]> {
  return comoUsuario(usuario, async (tx) => {
    const { rows } = await sql<OperacionVinculadaComercial>`
      select
        id,
        negocio_libro_id,
        tipo,
        asiento_negocio_id,
        monto_total_centavos::text as monto_total_centavos,
        creado_en::text as creado_en,
        creado_por
      from public.operaciones_vinculadas_comerciales(${negocioLibroId}::uuid)
    `.execute(tx);
    return rows;
  });
}

export async function listarCuentasPersonalesParaChat(
  usuario: ActorOperacion,
  libroId: string,
): Promise<OpcionCuentaChat[]> {
  return comoUsuario(usuario, async (tx) => {
    const { rows } = await sql<OpcionCuentaChat>`
      select c.id, c.nombre, c.tipo, c.tipo_cuenta, c.rol, coalesce(c.moneda, 'ARS') as moneda
      from public.cuentas c
      join public.libros l on l.id = c.libro_id
      where c.libro_id = ${libroId}::uuid
        and l.plan = 'personal'
        and c.activa
        and c.imputable
        and c.negocio_id is null
        and (c.rol is null or c.rol <> 'ganancias_negocios')
      order by c.codigo
    `.execute(tx);
    return rows;
  });
}

export async function listarNegociosPersonalesParaChat(
  usuario: ActorOperacion,
  libroId: string,
): Promise<string[]> {
  return comoUsuario(usuario, async (tx) => {
    const { rows } = await sql<{ nombre: string }>`
      select s.nombre
      from public.sujetos s
      where s.clase = 'negocio' and public.es_dueno(s.id)
      union
      select c.nombre
      from public.cuentas c
      where c.libro_id = ${libroId}::uuid and c.negocio_id is not null and c.activa
      order by 1
    `.execute(tx);
    return rows.map((r) => r.nombre);
  });
}

export { notaDescalce, verificarDetalleDescalce, type CuentaDescalce, type DetalleDescalce } from './detalle-descalce';

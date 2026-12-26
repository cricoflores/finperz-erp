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
    if (opciones.length > 0) throw new ErrorOperacion('entrada', TEXTO_CHAT_SOLO_PESOS);
    return null;
  }
  return enPesos.find((c) => c.rol === 'efectivo_personal') ?? enPesos[0]!;
}

function elegirCuentaChatEnPesos(
  textoNorm: string,
  opciones: readonly OpcionCuentaChat[],
): OpcionCuentaChat | null {
  const { puntaje, opciones: mejores } = buscarMejoresCoincidencias(textoNorm, opciones);
  if (puntaje > 0) {
    const hayPesos = mejores.some((c) => c.moneda === 'ARS');
    const hayOtra = mejores.some((c) => c.moneda !== 'ARS');
    if (hayPesos && hayOtra) throw new ErrorOperacion('entrada', TEXTO_CHAT_CUENTA_NO_ENCONTRADA);
    if (!hayPesos) throw new ErrorOperacion('entrada', TEXTO_CHAT_SOLO_PESOS);
    const ganadora = mejores.find((c) => c.moneda === 'ARS')!;
    const ocupados = tramosNombreCompleto(textoNorm, normalizarTexto(ganadora.nombre));
    for (const otra of opciones) {
      if (otra.moneda === 'ARS') continue;
      const tramos = tramosNombreCompleto(textoNorm, normalizarTexto(otra.nombre));
      if (tramos.some((t) => !ocupados.some((o) => t.inicio < o.fin && t.fin > o.inicio))) {
        throw new ErrorOperacion('entrada', TEXTO_CHAT_SOLO_PESOS);
      }
    }
    return ganadora;
  }
  return cuentaPorDefecto(opciones);
}

export function asegurarPropuestaChatEnPesos(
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
}

// G8 (código primero): parser determinista de lenguaje cotidiano para propuestas de chat.
export function interpretarTextoChatPersonal(
  textoOriginal: string,
  cuentas: readonly OpcionCuentaChat[],
): InterpretacionChatPersonal {
  if (mencionaDolares(textoOriginal)) throw new ErrorOperacion('entrada', TEXTO_CHAT_SOLO_PESOS);
  const texto = textoOriginal.trim();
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

  const esIngreso = /\b(cobre|ingrese|recibi|sueldo|honorarios|alquiler cobrado)\b/.test(textoNorm);
  const esPagoTarjeta =
    /\b(pague|pago)\b/.test(textoNorm) &&
    (/\btarjeta\b/.test(textoNorm) || tarjetas.some((t) => buscarMejorCoincidencia(textoNorm, [t]) !== null)) &&
    /\b(desde|con)\b/.test(textoNorm) &&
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

  // Por defecto: gasto (ej. «Gasté 12.500 en el súper con la Visa»).
  const categoria =
    buscarMejorCoincidencia(textoNorm, gastos) ??
    gastos.find((g) => normalizarTexto(g.nombre).includes('otros gastos')) ??
    gastos[0] ??
    null;
  const medio = elegirCuentaChatEnPesos(textoNorm, medios);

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
}>;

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

export { notaDescalce, verificarDetalleDescalce, type CuentaDescalce, type DetalleDescalce } from './detalle-descalce';

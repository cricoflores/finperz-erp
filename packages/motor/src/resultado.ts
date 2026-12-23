import { comoUsuario, sql } from '@finperz/db';
import { z } from 'zod';

import type { ActorOperacion } from './auth';
import { ErrorOperacion } from './errores';
import { dividirRedondeado, porcentajeDecimas } from './inicio';
import { esRenglonVenta, esVentaSinTurno, faltaAsignarSucursal, RENGLON_MERCADERIA, sinReversaDelMismoMes } from './reglas-dimensiones';
import { validarEntrada as validar } from './validacion';

// Código, nombre, sección y signo con el que se muestra cada renglón, en el orden del informe.
const DEFS = [
  ['ventas_salon', 'Ventas de salón', 'Ingresos', 1],
  ['ventas_delivery', 'Ventas por delivery y apps', 'Ingresos', 1],
  ['otros_ingresos_op', 'Otros ingresos operativos', 'Ingresos', 1],
  ['descuentos_apps', 'Descuentos y promociones de apps', 'Ingresos', -1],
  ['comisiones_venta', 'Comisiones de tarjetas, QR y apps', 'Ingresos', -1],
  ['impuestos_directos_venta', 'Impuestos directos sobre ventas', 'Ingresos', -1],
  ['cmv_mercaderia', 'Mercadería', 'Costo de ventas', -1],
  ['cmv_descartables', 'Descartables y envases', 'Costo de ventas', -1],
  ['cmv_otros', 'Otros costos de venta', 'Costo de ventas', -1],
  ['personal', 'Personal', 'Gastos fijos', -1],
  ['administrativos', 'Administrativos', 'Gastos fijos', -1],
  ['comercializacion', 'Comercialización', 'Gastos fijos', -1],
  ['bancarios', 'Bancarios', 'Gastos fijos', -1],
  ['diferencias_caja', 'Diferencias de caja y redondeo', 'Gastos fijos', -1],
  ['depreciaciones', 'Depreciaciones y amortizaciones', 'Amortizaciones', -1],
  ['financieros', 'Intereses y costos financieros', 'Financieros e impuestos', -1],
  ['intereses_ganados', 'Intereses ganados', 'Financieros e impuestos', 1],
  ['impuestos', 'Monotributo e Ingresos Brutos', 'Financieros e impuestos', -1],
  ['gastos_extraordinarios', 'Gastos extraordinarios', 'Extraordinarios', -1],
  ['ingresos_extraordinarios', 'Ingresos extraordinarios', 'Extraordinarios', 1],
] as const;
export type CodigoRenglonResultado = typeof DEFS[number][0];
type DefinicionRenglon = { codigo: CodigoRenglonResultado; nombre: string; seccion: string; signo: 1 | -1 };
export const RENGLONES_RESULTADO: readonly DefinicionRenglon[] = DEFS.map(
  ([codigo, nombre, seccion, signo]) => ({ codigo, nombre, seccion, signo }),
);
const CODIGOS_RENGLON = new Set<string>(RENGLONES_RESULTADO.map((r) => r.codigo));

const GRUPOS = {
  A: [
    'ventas_salon', 'ventas_delivery', 'otros_ingresos_op',
    'descuentos_apps', 'comisiones_venta', 'impuestos_directos_venta',
  ],
  B: ['cmv_mercaderia', 'cmv_descartables', 'cmv_otros'],
  C: ['personal', 'administrativos', 'comercializacion', 'bancarios', 'diferencias_caja'],
  D: ['depreciaciones'], E: ['financieros', 'intereses_ganados', 'impuestos'],
  F: ['gastos_extraordinarios', 'ingresos_extraordinarios'],
} as const;
const SUBTOTALES = [
  ['A', 'Ingresos netos'], ['B', 'Utilidad bruta'], ['C', 'EBITDA'],
  ['D', 'Utilidad operativa'], ['E', 'Utilidad neta normal'], ['F', 'Utilidad neta con extraordinarios'],
] as const;
type CodigoSubtotal = typeof SUBTOTALES[number][0];
const SIN_RENGLON = 'sin_renglon';
const SIN_TURNO = 'sin';

/**
 * Reparte un importe en centavos según los pesos, por mayor resto: la suma de las cuotas es siempre el importe.
 * Un peso cero o negativo no recibe nada. Si ninguno es positivo no hay cómo repartir y es un error.
 */
export function repartirCentavos(importe: bigint, pesos: readonly bigint[]): bigint[] {
  const positivos = pesos.map((peso) => (peso > 0n ? peso : 0n));
  const total = positivos.reduce((suma, peso) => suma + peso, 0n);
  if (total === 0n) {
    throw new ErrorOperacion('entrada', 'Para repartir un importe hace falta al menos un peso mayor que cero.');
  }
  const signo = importe < 0n ? -1n : 1n;
  const absoluto = importe * signo;
  const partes = positivos.map((peso, indice) => (
    { indice, cuota: (absoluto * peso) / total, resto: (absoluto * peso) % total }
  ));
  let sobra = absoluto - partes.reduce((suma, parte) => suma + parte.cuota, 0n);
  const orden = [...partes].sort((a, b) => {
    if (a.resto === b.resto) return a.indice - b.indice;
    return a.resto > b.resto ? -1 : 1;
  });
  for (const parte of orden) {
    if (sobra === 0n) break;
    parte.cuota += 1n;
    sobra -= 1n;
  }
  return partes.map((parte) => parte.cuota * signo);
}

export const margenDecimas = (parte: bigint, base: bigint): number | null =>
  base <= 0n ? null : porcentajeDecimas(parte, base);
export const porcentajeCentesimos = (parte: bigint, base: bigint): string | null =>
  base <= 0n ? null : dividirRedondeado(parte * 10000n, base).toString();

type Sucursal = { id: string; nombre: string; orden: number; activa: boolean };
type Turno = Sucursal & { hora_desde: number | null; hora_hasta: number | null };
type Catalogo = { sucursales: Sucursal[]; turnos: Turno[] };
// Lo que necesita el reparto de una sucursal o un turno, y lo que guarda la foto del cierre.
type Dimension = { id: string; orden: number; activa: boolean };
type Dimensiones = { sucursales: Dimension[]; turnos: Dimension[] };
type Periodo = { mes: string; estado: string; aprobado: boolean; dimensiones_cierre: Dimensiones | null };
// Propinas es saldo corrido (haber − debe): cobradas y repartidas del mes, saldo anterior y final a la fecha.
// En el acumulado, con meses seguidos se cumple anterior + cobradas − repartidas = final; con meses salteados,
// la diferencia es lo movido en los meses no pedidos.
type Propinas = {
  cobradas_centavos: string; repartidas_centavos: string; saldo_mes_centavos: string;
  saldo_anterior_centavos: string; saldo_final_centavos: string;
};
type Filtro = { sucursal: string | null; turno: string | null };
type Extras = { pendientes: number; propinas: Propinas; activoSaldo: bigint };

type FilaContexto = Catalogo & {
  moneda_base: string;
  periodos: Periodo[];
  pendientes: { mes: string; cantidad: number }[];
  propinas: { mes: string; importes: Propinas }[];
  activos: { mes: string; saldo_centavos: string }[];
  compras_comunes: CompraComunResultado[];
};
export type DimensionUsada = { id: string; nombre: string };
export type AporteCelda = { sucursal_id: string | null; turno_id: string | null; importe_centavos: string };
export type AporteFila = { sucursal_id: string | null; total_centavos: string; celdas: AporteCelda[] };
export type AporteColumna = { turno_id: string | null; total_centavos: string };
export type AportesResultado = {
  filas: AporteFila[];
  columnas: AporteColumna[];
  total_centavos: string;
  sin_repartir_centavos: string;
};
export type DetalleComunResultado = {
  mes: string; cuenta_id: string; codigo: string; nombre: string;
  sucursal_id: string | null; turno_id: string | null;
  importe_base_centavos: string; parte_centavos: string; partes_iguales: boolean;
};
export type CompraComunResultado = { mes: string; cantidad: number; importe_neto_centavos: string };
type FilaMovimiento = {
  mes: string;
  cuenta_id: string; codigo: string; nombre: string; nombre_original: string | null;
  tipo: string; naturaleza: string | null; renglon: string | null;
  sucursal_id: string | null; turno_id: string | null; comun: boolean;
  efecto_centavos: string;
};
// `efecto` es haber menos debe: lo que el movimiento le suma o le resta al resultado, sea cual sea la cuenta.
type Movimiento = FilaMovimiento & { efecto: bigint };

type Celda = { sucursal_id: string | null; turno_id: string | null; clave: string; base: bigint };
type Valor = { propio: bigint; repartido: bigint; sinRepartir: bigint };
type CuentaValor = Valor & { renglon: string; cuenta_id: string; codigo: string; nombre: string };

type ImportesResultado = {
  propio_centavos: string; repartido_centavos: string; sin_repartir_centavos: string; total_centavos: string;
};
export type FilaCuentaResultado = ImportesResultado & { cuenta_id: string; codigo: string; nombre: string };
export type FilaRenglonResultado = ImportesResultado & {
  codigo: string; nombre: string; seccion: string; signo: number;
  porcentaje_centesimos: string | null;
  cuentas: FilaCuentaResultado[];
};
export type SubtotalResultado = ImportesResultado & {
  codigo: CodigoSubtotal; nombre: string; porcentaje_centesimos: string | null;
};
export type AvisoResultado = { codigo: string; tipo: string; mensaje: string } & Record<string, unknown>;
export type ColumnaEstadoResultados = {
  mes: string; estado_periodo: string; propuestas_pendientes_mes: number;
  renglones: FilaRenglonResultado[];
  subtotales: Record<CodigoSubtotal, SubtotalResultado>;
  ingresos_netos_centavos: string; resultado_centavos: string; margen_decimas: number | null;
  sin_repartir_centavos: string;
  propinas: Propinas;
  avisos: AvisoResultado[]; avisos_codigos: string[];
  sucursales_usadas: DimensionUsada[];
  turnos_usados: DimensionUsada[];
};
type ColumnaAcumulada = ColumnaEstadoResultados & { desde: string; hasta: string };
export type EstadoResultados = {
  libro_id: string; moneda: string;
  filtros: { sucursal_id: string | null; turno_id: string | null };
  sucursales: Sucursal[]; turnos: Turno[];
  meses: ColumnaEstadoResultados[];
  acumulado?: ColumnaAcumulada;
  aportes: AportesResultado;
  compras_comunes: CompraComunResultado[];
  detalle_comun?: DetalleComunResultado[];
};

const uuid = z.uuid();
const mesContable = z.string().regex(/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/, 'debe ser un mes válido en formato AAAA-MM');
const opcionesEntrada = z.strictObject({
  meses: z.array(mesContable).min(1).max(12).refine((m) => new Set(m).size === m.length, 'no repitas meses'),
  sucursal_id: z.union([uuid, z.literal('todas')]).optional(),
  turno_id: z.union([uuid, z.literal('todos'), z.literal('sin_turno')]).optional(),
});

const porOrden = (a: Dimension, b: Dimension) => a.orden - b.orden || a.id.localeCompare(b.id);

// Un mes cerrado se calcula con la foto que quedó en el cierre; uno abierto, con el catálogo de hoy.
function catalogoEfectivo(periodo: Periodo | undefined, vivo: Catalogo): Dimensiones {
  const origen = periodo?.aprobado ? periodo.dimensiones_cierre : vivo;
  return {
    sucursales: [...(origen?.sucursales ?? [])].sort(porOrden),
    turnos: [...(origen?.turnos ?? [])].sort(porOrden),
  };
}

const claveCelda = (sucursal: string | null, turno: string | null) => `${sucursal ?? ''}|${turno ?? SIN_TURNO}`;

function crearCeldas({ sucursales, turnos }: Dimensiones): Celda[] {
  if (sucursales.length === 0 && turnos.length === 0) return [];
  const idsSucursal = sucursales.length > 0 ? sucursales.map((s) => s.id) : [null];
  const idsTurno = [...turnos.map((t) => t.id), null];
  return idsSucursal.flatMap((sucursal) => idsTurno.map((turno) => ({
    sucursal_id: sucursal, turno_id: turno, clave: claveCelda(sucursal, turno), base: 0n,
  })));
}

const PROPINAS_CERO: Propinas = {
  cobradas_centavos: '0', repartidas_centavos: '0', saldo_mes_centavos: '0',
  saldo_anterior_centavos: '0', saldo_final_centavos: '0',
};
const valorCero = (): Valor => ({ propio: 0n, repartido: 0n, sinRepartir: 0n });
const enTexto = (v: Valor, sinFiltro: boolean): ImportesResultado => ({
  propio_centavos: v.propio.toString(),
  repartido_centavos: v.repartido.toString(),
  sin_repartir_centavos: v.sinRepartir.toString(),
  total_centavos: (v.propio + v.repartido + (sinFiltro ? v.sinRepartir : 0n)).toString(),
});

type DatosColumna = {
  mes: string; estadoPeriodo: string; pendientes: number; propinas: Propinas;
  valores: Map<string, Valor>; cuentas: Map<string, CuentaValor>;
  sinRepartir: bigint; avisos: AvisoResultado[];
  sucursalesUsadas: DimensionUsada[]; turnosUsadas: DimensionUsada[];
};
type AportesMes = {
  valores: Map<string, bigint>;
  sucursales: (string | null)[];
  turnos: (string | null)[];
  sinRepartir: bigint;
};
type MesCalculado = {
  columna: ColumnaEstadoResultados; aportes: AportesMes; detalleComun: DetalleComunResultado[];
};

function armarColumna(datos: DatosColumna, sinFiltro: boolean): ColumnaEstadoResultados {
  const { valores, avisos } = datos;
  const cuentasDe = (renglon: string): FilaCuentaResultado[] => [...datos.cuentas.values()]
    .filter((c) => c.renglon === renglon)
    .filter((c) => c.propio !== 0n || c.repartido !== 0n || (sinFiltro && c.sinRepartir !== 0n))
    .sort((a, b) => a.codigo.localeCompare(b.codigo))
    .map((c) => ({ cuenta_id: c.cuenta_id, codigo: c.codigo, nombre: c.nombre, ...enTexto(c, sinFiltro) }));
  const filaDe = (def: { codigo: string; nombre: string; seccion: string; signo: number }): FilaRenglonResultado => ({
    ...def,
    ...enTexto(valores.get(def.codigo) ?? valorCero(), sinFiltro),
    porcentaje_centesimos: null,
    cuentas: cuentasDe(def.codigo),
  });
  const renglones = RENGLONES_RESULTADO.map(filaDe);
  if (valores.has(SIN_RENGLON)) {
    renglones.push(filaDe({ codigo: SIN_RENGLON, nombre: 'Cuenta sin renglón asignado', seccion: 'Otros', signo: 1 }));
  }

  const acumulado = valorCero();
  const subtotales = {} as Record<CodigoSubtotal, SubtotalResultado>;
  for (const [codigo, nombre] of SUBTOTALES) {
    const codigos: string[] = [...GRUPOS[codigo]];
    if (codigo === 'F') codigos.push(SIN_RENGLON);
    for (const renglon of codigos) {
      const v = valores.get(renglon) ?? valorCero();
      acumulado.propio += v.propio;
      acumulado.repartido += v.repartido;
      acumulado.sinRepartir += v.sinRepartir;
    }
    subtotales[codigo] = { codigo, nombre, ...enTexto(acumulado, sinFiltro), porcentaje_centesimos: null };
  }

  const ingresosNetos = BigInt(subtotales.A.total_centavos);
  const resultado = BigInt(subtotales.F.total_centavos);
  for (const fila of [...renglones, ...Object.values(subtotales)]) {
    fila.porcentaje_centesimos = porcentajeCentesimos(BigInt(fila.total_centavos), ingresosNetos);
  }
  return {
    mes: datos.mes,
    estado_periodo: datos.estadoPeriodo,
    propuestas_pendientes_mes: datos.pendientes,
    renglones,
    subtotales,
    ingresos_netos_centavos: ingresosNetos.toString(),
    resultado_centavos: resultado.toString(),
    margen_decimas: margenDecimas(resultado, ingresosNetos),
    sin_repartir_centavos: datos.sinRepartir.toString(),
    propinas: datos.propinas,
    avisos,
    avisos_codigos: avisos.map((a) => a.codigo),
    sucursales_usadas: datos.sucursalesUsadas,
    turnos_usados: datos.turnosUsadas,
  };
}

// El importe como se lee en la cuenta: un egreso o un ingreso deudor se muestra en positivo cuando va al debe.
const importeNatural = (mov: Movimiento) => (
  mov.tipo === 'egreso' || mov.naturaleza === 'deudora' ? -mov.efecto : mov.efecto
);

function calcularMes(
  mes: string, periodo: Periodo | undefined, movimientos: Movimiento[],
  vivo: Catalogo, filtro: Filtro, extras: Extras,
): MesCalculado {
  const movs = movimientos.filter((mov) => mov.efecto !== 0n);
  const catalogo = catalogoEfectivo(periodo, vivo);
  const { sucursales, turnos } = catalogo;
  const sucursalesActivas = sucursales.filter((s) => s.activa);
  const turnosActivos = turnos.filter((t) => t.activa);
  const celdas = crearCeldas(catalogo);
  const celdaPorClave = new Map(celdas.map((c) => [c.clave, c]));
  const sinFiltro = !filtro.sucursal && !filtro.turno;
  const usadas = (dimensiones: Dimension[], vivos: { id: string; nombre: string }[]): DimensionUsada[] =>
    dimensiones.filter((d) => d.activa).map((d) => ({
      id: d.id, nombre: vivos.find((v) => v.id === d.id)?.nombre ?? d.id,
    }));
  const sucursalesUsadas = usadas(sucursales, vivo.sucursales);
  const turnosUsadas = usadas(turnos, vivo.turnos);

  const valores = new Map<string, Valor>();
  const cuentas = new Map<string, CuentaValor>();
  let sinRepartir = 0n;
  const destinos = (mov: Movimiento): [Valor, CuentaValor] => {
    const renglon = mov.renglon && CODIGOS_RENGLON.has(mov.renglon) ? mov.renglon : SIN_RENGLON;
    const clave = `${renglon}|${mov.cuenta_id}`;
    const valor = valores.get(renglon) ?? valorCero();
    const cuenta = cuentas.get(clave)
      ?? { ...valorCero(), renglon, cuenta_id: mov.cuenta_id, codigo: mov.codigo, nombre: mov.nombre };
    valores.set(renglon, valor);
    cuentas.set(clave, cuenta);
    return [valor, cuenta];
  };
  const aportesCelda = new Map<string, bigint>(celdas.map((c) => [c.clave, 0n]));
  const celdaEnFiltro = (celda: Celda) => (!filtro.sucursal || celda.sucursal_id === filtro.sucursal)
    && (!filtro.turno || celda.turno_id === (filtro.turno === 'sin_turno' ? null : filtro.turno));
  const sumarEnCelda = (mov: Movimiento, celda: Celda, monto: bigint, parte: 'propio' | 'repartido') => {
    aportesCelda.set(celda.clave, (aportesCelda.get(celda.clave) ?? 0n) + monto);
    if (!celdaEnFiltro(celda)) return;
    for (const destino of destinos(mov)) destino[parte] += monto;
  };
  const sumarSinRepartir = (mov: Movimiento) => {
    for (const destino of destinos(mov)) destino.sinRepartir += mov.efecto;
    sinRepartir += mov.efecto;
  };

  // Una venta tiene una sola celda, y es la misma para sumar la base del reparto y para postearla como propia:
  // su sucursal; si no la dice, la única que hay; y en un libro sin sucursales, la vacía.
  // Con varias sucursales y sin decir cuál no tiene celda: se reparte como un movimiento común.
  const ventaUbicada = (mov: Movimiento) => mov.sucursal_id !== null || sucursales.length <= 1;
  const celdaDeVenta = (mov: Movimiento) => (ventaUbicada(mov)
    ? celdaPorClave.get(claveCelda(mov.sucursal_id ?? sucursales[0]?.id ?? null, mov.turno_id))
    : undefined);

  let ventasNetas = 0n;
  let ventasSinTurno = 0n;
  let hayVentas = false;
  let hayVentasSinTurno = false;
  const naturalPorNombre = new Map<string, bigint>();
  const sinSucursal = new Set<string>();
  const sinRenglon = new Map<string, { codigo: string; nombre: string; importe: bigint }>();
  for (const mov of movs) {
    const original = mov.nombre_original ?? mov.nombre;
    naturalPorNombre.set(original, (naturalPorNombre.get(original) ?? 0n) + importeNatural(mov));
    if (esRenglonVenta(mov.renglon)) {
      hayVentas = true;
      const celda = celdaDeVenta(mov);
      ventasNetas += mov.efecto;
      if (esVentaSinTurno(mov.renglon, mov.turno_id, turnos.length > 0)) {
        ventasSinTurno += mov.efecto;
        hayVentasSinTurno = true;
      }
      if (celda) celda.base += mov.efecto;
    }
    if (faltaAsignarSucursal(mov.renglon, mov.sucursal_id, mov.comun, sucursalesActivas.length)) {
      sinSucursal.add(mov.codigo);
    }
    if (!CODIGOS_RENGLON.has(mov.renglon ?? '')) {
      const importe = (sinRenglon.get(mov.cuenta_id)?.importe ?? 0n) + importeNatural(mov);
      sinRenglon.set(mov.cuenta_id, { codigo: mov.codigo, nombre: mov.nombre, importe });
    }
  }

  // Sin ventas en el alcance se reparte en partes iguales entre las celdas activas.
  const celdasParejas = (mov: Movimiento): Celda[] => {
    const hayActivas = sucursalesActivas.length > 0 || turnosActivos.length > 0;
    if (!mov.sucursal_id && !mov.turno_id && !hayActivas) return [];
    const idsSucursal = sucursalesActivas.length > 0 ? sucursalesActivas.map((s) => s.id) : [null];
    const idsTurno = turnosActivos.length > 0 ? turnosActivos.map((t) => t.id) : [null];
    const enSucursal = mov.sucursal_id ? [mov.sucursal_id] : idsSucursal;
    const enTurno = mov.turno_id ? [mov.turno_id] : idsTurno;
    return enSucursal
      .flatMap((sucursal) => enTurno.map((turno) => celdaPorClave.get(claveCelda(sucursal, turno))))
      .filter((c) => c !== undefined);
  };
  const alcancesIguales = new Set<string>();
  const detalleComun: DetalleComunResultado[] = [];
  for (const mov of movs) {
    const venta = esRenglonVenta(mov.renglon);
    if (venta ? ventaUbicada(mov) : mov.sucursal_id !== null && mov.turno_id !== null) {
      const celda = venta ? celdaDeVenta(mov) : celdaPorClave.get(claveCelda(mov.sucursal_id, mov.turno_id));
      if (celda) sumarEnCelda(mov, celda, mov.efecto, 'propio');
      else sumarSinRepartir(mov);
      continue;
    }
    const conVentas = celdas.filter((c) => c.base > 0n
      && (!mov.sucursal_id || c.sucursal_id === mov.sucursal_id)
      && (!mov.turno_id || c.turno_id === mov.turno_id));
    const elegidas = conVentas.length > 0 ? conVentas : celdasParejas(mov);
    if (elegidas.length === 0) {
      sumarSinRepartir(mov);
      continue;
    }
    if (conVentas.length === 0) {
      const porTurno = mov.turno_id ? `turno:${mov.turno_id}` : 'total';
      alcancesIguales.add(mov.sucursal_id ? `sucursal:${mov.sucursal_id}` : porTurno);
    }
    const esPropio = (!filtro.sucursal || mov.sucursal_id === filtro.sucursal)
      && (!filtro.turno || mov.turno_id === filtro.turno);
    const cuotas = repartirCentavos(mov.efecto, elegidas.map((c) => (conVentas.length > 0 ? c.base : 1n)));
    elegidas.forEach((celda, i) => sumarEnCelda(mov, celda, cuotas[i], esPropio ? 'propio' : 'repartido'));
    if (!esPropio && elegidas.some(celdaEnFiltro)) {
      const parte = elegidas.reduce((suma, celda, i) => (celdaEnFiltro(celda) ? suma + cuotas[i] : suma), 0n);
      detalleComun.push({
        mes, cuenta_id: mov.cuenta_id, codigo: mov.codigo, nombre: mov.nombre,
        sucursal_id: mov.sucursal_id, turno_id: mov.turno_id,
        importe_base_centavos: mov.efecto.toString(), parte_centavos: parte.toString(),
        partes_iguales: conVentas.length === 0,
      });
    }
  }

  const avisos: AvisoResultado[] = [];
  const avisar = (codigo: string, mensaje: string, extra: Record<string, unknown> = {}) => {
    avisos.push({ codigo, tipo: codigo, mensaje, ...extra });
  };
  if (extras.pendientes > 0) {
    const cantidad = extras.pendientes;
    avisar('provisorio', 'El resultado es provisorio hasta confirmar las propuestas pendientes.', { cantidad });
  }
  if (periodo?.aprobado && !periodo.dimensiones_cierre) {
    if (vivo.sucursales.length > 0 || vivo.turnos.length > 0) {
      avisar('cierre_sin_foto', 'El mes se cerró sin guardar sus sucursales y turnos: no se puede repartir.');
    }
  } else if (periodo?.aprobado) {
    const enFoto = new Set([...sucursales, ...turnos].map((d) => d.id));
    const fuera = movs.filter((mov) => [mov.sucursal_id, mov.turno_id].some((id) => id !== null && !enFoto.has(id)));
    if (fuera.length > 0) {
      const importe_centavos = fuera.reduce((suma, mov) => suma + mov.efecto, 0n).toString();
      avisar('movimientos_fuera_del_cierre', 'Hay movimientos con una sucursal o un turno que no estaban al cerrar.',
        { importe_centavos });
    }
  }
  if (movs.length > 0) {
    if (!hayVentas) avisar('mes_sin_ventas', 'El mes no tuvo ventas.');
    else if (ventasNetas <= 0n) avisar('ventas_netas_no_positivas', 'Las ventas netas del mes no son positivas (descuentos, devoluciones o anulaciones).');
  }
  if (alcancesIguales.size > 0) {
    const alcances = [...alcancesIguales].sort();
    avisar('reparto_partes_iguales', 'Se repartió en partes iguales porque no hubo ventas en el alcance.', { alcances });
  }
  if (ventasSinTurno !== 0n && turnos.length > 0) {
    avisar('ventas_sin_turno', 'Hay ventas sin turno asignado.', {
      importe_centavos: ventasSinTurno.toString(),
      porcentaje_centesimos: porcentajeCentesimos(ventasSinTurno, ventasNetas),
    });
  }
  if (sinSucursal.size > 0) {
    const renglones = [...sinSucursal].sort();
    avisar('falta_asignar_sucursal', 'Hay movimientos que siguen en Total y conviene asignarles sucursal.', { renglones });
  }
  const naturalDe = (nombre: string) => naturalPorNombre.get(nombre) ?? 0n;
  if (naturalDe('Sueldos y jornales') > 0n && naturalDe('Cargas sociales') === 0n) {
    avisar('falta_cargar_cargas_sociales', 'Faltan cargar las cargas sociales.');
  }
  if (extras.activoSaldo > 0n && naturalDe('Amortizaciones') === 0n) {
    avisar('falta_cargar_depreciaciones', 'Faltan cargar las depreciaciones.');
  }
  if (sinRenglon.size > 0) {
    const lista = [...sinRenglon]
      .map(([cuenta_id, { codigo, nombre, importe }]) => ({ cuenta_id, codigo, nombre, importe_centavos: importe.toString() }))
      .sort((a, b) => a.codigo.localeCompare(b.codigo));
    avisar('cuenta_sin_renglon', 'Hay cuentas con movimientos sin renglón de resultado.', { cuentas: lista });
  }
  const { pendientes, propinas } = extras;
  const estadoPeriodo = periodo?.estado ?? 'abierto';
  const columna = armarColumna({
    mes, estadoPeriodo, pendientes, propinas, valores, cuentas, sinRepartir, avisos, sucursalesUsadas, turnosUsadas,
  }, sinFiltro);
  const valorAporte = (c: Celda) => aportesCelda.get(c.clave) ?? 0n;
  const sucursalesAporte = sucursales.length === 0
    ? (celdas.length > 0 ? [null] : [])
    : sucursales.filter((s) => s.activa || celdas.some((c) => c.sucursal_id === s.id && valorAporte(c) !== 0n))
      .map((s) => s.id);
  const haySinTurno = hayVentasSinTurno || celdas.some((c) => c.turno_id === null && valorAporte(c) !== 0n);
  const turnosAporte: (string | null)[] = [
    ...turnos.filter((t) => t.activa || celdas.some((c) => c.turno_id === t.id && valorAporte(c) !== 0n))
      .map((t) => t.id),
    ...(turnos.length === 0
      ? (celdas.length > 0 ? [null] : [])
      : (haySinTurno ? [null] : [])),
  ];
  const detalleUnido = new Map<string, DetalleComunResultado>();
  for (const d of detalleComun) {
    const clave = [d.mes, d.cuenta_id, d.sucursal_id ?? '', d.turno_id ?? '', d.partes_iguales].join('|');
    const previo = detalleUnido.get(clave);
    if (previo) {
      previo.importe_base_centavos = (BigInt(previo.importe_base_centavos) + BigInt(d.importe_base_centavos)).toString();
      previo.parte_centavos = (BigInt(previo.parte_centavos) + BigInt(d.parte_centavos)).toString();
    } else {
      detalleUnido.set(clave, { ...d });
    }
  }
  return {
    columna,
    aportes: {
      valores: new Map(celdas.map((c) => [c.clave, valorAporte(c)])),
      sucursales: sucursalesAporte, turnos: turnosAporte, sinRepartir,
    },
    detalleComun: [...detalleUnido.values()],
  };
}

function sumarAportes(meses: { mes: string; aportes: AportesMes }[], meta: Catalogo): AportesResultado {
  const valores = new Map<string, bigint>();
  const filas = new Set<string | null>();
  const turnos = new Set<string | null>();
  let sinRepartir = 0n;
  for (const { aportes } of meses) {
    for (const id of aportes.sucursales) filas.add(id);
    for (const id of aportes.turnos) turnos.add(id);
    for (const [clave, valor] of aportes.valores) valores.set(clave, (valores.get(clave) ?? 0n) + valor);
    sinRepartir += aportes.sinRepartir;
  }
  const ordenSucursal = new Map(meta.sucursales.map((s, i) => [s.id, i]));
  const ordenTurno = new Map(meta.turnos.map((t, i) => [t.id, i]));
  const ordenar = (ids: Set<string | null>, orden: Map<string, number>) => [...ids].sort((a, b) => {
    if (a === null) return b === null ? 0 : 1;
    if (b === null) return -1;
    return (orden.get(a) ?? 9999) - (orden.get(b) ?? 9999) || a.localeCompare(b);
  });
  const idsSucursales = ordenar(filas, ordenSucursal);
  const idsTurnos = ordenar(turnos, ordenTurno);
  const importe = (s: string | null, t: string | null) => valores.get(claveCelda(s, t)) ?? 0n;
  const totalFila = (s: string | null) => idsTurnos.reduce((suma, t) => suma + importe(s, t), 0n);
  const totalColumna = (t: string | null) => idsSucursales.reduce((suma, s) => suma + importe(s, t), 0n);
  const filasAporte = idsSucursales.map((s) => ({
    sucursal_id: s,
    total_centavos: totalFila(s).toString(),
    celdas: idsTurnos.map((t) => ({ sucursal_id: s, turno_id: t, importe_centavos: importe(s, t).toString() })),
  }));
  return {
    filas: filasAporte,
    columnas: idsTurnos.map((t) => ({ turno_id: t, total_centavos: totalColumna(t).toString() })),
    total_centavos: filasAporte.reduce((suma, f) => suma + BigInt(f.total_centavos), 0n).toString(),
    sin_repartir_centavos: sinRepartir.toString(),
  };
}

function acumular(columnas: ColumnaEstadoResultados[], sinFiltro: boolean): ColumnaAcumulada {
  const valores = new Map<string, Valor>();
  const cuentas = new Map<string, CuentaValor>();
  const sumar = (destino: Valor, fila: ImportesResultado) => {
    destino.propio += BigInt(fila.propio_centavos);
    destino.repartido += BigInt(fila.repartido_centavos);
    destino.sinRepartir += BigInt(fila.sin_repartir_centavos);
  };
  for (const renglon of columnas.flatMap((c) => c.renglones)) {
    const valor = valores.get(renglon.codigo) ?? valorCero();
    sumar(valor, renglon);
    valores.set(renglon.codigo, valor);
    for (const { cuenta_id, codigo, nombre, ...importes } of renglon.cuentas) {
      const clave = `${renglon.codigo}|${cuenta_id}`;
      const cuenta = cuentas.get(clave) ?? { ...valorCero(), renglon: renglon.codigo, cuenta_id, codigo, nombre };
      sumar(cuenta, importes);
      cuentas.set(clave, cuenta);
    }
  }
  const total = (leer: (c: ColumnaEstadoResultados) => string) =>
    columnas.reduce((suma, c) => suma + BigInt(leer(c)), 0n);
  const usadas = (leer: (c: ColumnaEstadoResultados) => DimensionUsada[]) => {
    const mapa = new Map<string, DimensionUsada>();
    for (const columna of columnas) for (const d of leer(columna)) if (!mapa.has(d.id)) mapa.set(d.id, d);
    return [...mapa.values()];
  };
  const base = armarColumna({
    mes: 'acumulado', estadoPeriodo: 'acumulado',
    pendientes: columnas.reduce((suma, c) => suma + c.propuestas_pendientes_mes, 0),
    // Acumulado de propinas: anterior del primer mes pedido y final del último, reales a su fecha. Suma solo los
    // meses pedidos; con meses seguidos cierra (anterior + cobradas − repartidas = final) y con huecos la diferencia
    // es lo movido en los meses no pedidos.
    propinas: {
      cobradas_centavos: total((c) => c.propinas.cobradas_centavos).toString(),
      repartidas_centavos: total((c) => c.propinas.repartidas_centavos).toString(),
      saldo_mes_centavos: total((c) => c.propinas.saldo_mes_centavos).toString(),
      saldo_anterior_centavos: columnas[0].propinas.saldo_anterior_centavos,
      saldo_final_centavos: columnas[columnas.length - 1].propinas.saldo_final_centavos,
    },
    valores, cuentas, sinRepartir: total((c) => c.sin_repartir_centavos), avisos: [],
    sucursalesUsadas: usadas((c) => c.sucursales_usadas), turnosUsadas: usadas((c) => c.turnos_usados),
  }, sinFiltro);
  return { ...base, desde: columnas[0].mes, hasta: columnas[columnas.length - 1].mes };
}

// Los meses llegan ordenados. Se consultan solo los pedidos; el rango desde/hasta queda para usar el índice por fecha.
function limites(meses: readonly string[]) {
  const dias = meses.map((mes) => `${mes}-01`);
  return { dias, desde: dias[0], hasta: dias[dias.length - 1] };
}

export function consultaContextoResultado(libroId: string, meses: readonly string[]) {
  const { dias, desde, hasta } = limites(meses);
  return sql<FilaContexto>`
    with recursive bienes_de_uso as (
      select c.id from public.cuentas c
      where c.libro_id = ${libroId}::uuid and c.nombre_original = 'Bienes de uso'
      union
      select hija.id from public.cuentas hija join bienes_de_uso b on hija.padre_id = b.id
    ),
    propinas_mes as materialized (
      select
        case when a.fecha < ${desde}::date then null::date
          else date_trunc('month', a.fecha)::date end as mes,
        sum(r.haber) as haber, sum(r.debe) as debe
      from public.cuentas c
        join public.renglones r on r.cuenta_id = c.id
        join public.asientos a on a.id = r.asiento_id
      where c.libro_id = ${libroId}::uuid and c.rol = 'propinas'
        and a.libro_id = ${libroId}::uuid
        and a.fecha < (${hasta}::date + interval '1 month')::date
      group by 1
    )
    select l.moneda_base,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', s.id, 'nombre', s.nombre, 'orden', s.orden, 'activa', s.activa
        ) order by s.orden, s.id)
        from public.sucursales s where s.libro_id = l.id
      ), '[]'::jsonb) as sucursales,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'id', t.id, 'nombre', t.nombre, 'orden', t.orden, 'activa', t.activa,
          'hora_desde', t.hora_desde, 'hora_hasta', t.hora_hasta
        ) order by t.orden, t.id)
        from public.turnos t where t.libro_id = l.id
      ), '[]'::jsonb) as turnos,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'mes', to_char(p.mes, 'YYYY-MM'), 'estado', p.estado,
          'aprobado', p.aprobado_por is not null, 'dimensiones_cierre', p.dimensiones_cierre
        ) order by p.mes)
        from public.periodos p where p.libro_id = l.id and p.mes = any(${dias}::date[])
      ), '[]'::jsonb) as periodos,
      coalesce((
        select jsonb_agg(to_jsonb(x)) from (
          select to_char(p.fecha, 'YYYY-MM') as mes, count(*)::int as cantidad
          from public.propuestas p
          where p.libro_id = l.id and p.estado = 'pendiente' and not p.descartada
            and p.fecha >= ${desde}::date and p.fecha < (${hasta}::date + interval '1 month')::date
            and date_trunc('month', p.fecha)::date = any(${dias}::date[])
          group by 1
        ) x
      ), '[]'::jsonb) as pendientes,
      coalesce((
        select jsonb_agg(jsonb_build_object(
          'mes', to_char(m.mes, 'YYYY-MM'),
          'importes', jsonb_build_object(
            'cobradas_centavos', coalesce(pm.haber, 0)::text,
            'repartidas_centavos', coalesce(pm.debe, 0)::text,
            'saldo_mes_centavos', (coalesce(pm.haber, 0) - coalesce(pm.debe, 0))::text,
            'saldo_anterior_centavos', a.anterior::text,
            'saldo_final_centavos', (a.anterior + coalesce(pm.haber, 0) - coalesce(pm.debe, 0))::text
          )
        ) order by m.mes)
        from unnest(${dias}::date[]) m(mes)
        left join propinas_mes pm on pm.mes = m.mes
        cross join lateral (
          select coalesce(sum(p0.haber - p0.debe) filter (where p0.mes is null or p0.mes < m.mes), 0) as anterior
          from propinas_mes p0
        ) a
      ), '[]'::jsonb) as propinas,
      coalesce((
        select jsonb_agg(jsonb_build_object('mes', to_char(m.mes, 'YYYY-MM'), 'saldo_centavos', coalesce((
          select sum(r.debe - r.haber)
          from public.renglones r join public.asientos a on a.id = r.asiento_id
          where a.libro_id = l.id and r.cuenta_id in (select id from bienes_de_uso)
            and a.fecha < (m.mes + interval '1 month')::date
        ), 0)::text))
        from unnest(${dias}::date[]) m(mes)
      ), '[]'::jsonb) as activos,
      coalesce((
        select jsonb_agg(to_jsonb(x) order by x.mes) from (
          select to_char(a.fecha, 'YYYY-MM') as mes,
            count(distinct a.id)::int as cantidad,
            coalesce(sum(r.debe - r.haber), 0)::text as importe_neto_centavos
          from public.renglones r
            join public.asientos a on a.id = r.asiento_id
            join public.cuentas c on c.id = r.cuenta_id
            inner join public.renglones_dimensiones d
              on d.renglon_id = r.id and d.libro_id = l.id and d.comun_confirmado
          where a.libro_id = l.id and c.renglon_resultado = ${RENGLON_MERCADERIA}
            and a.fecha >= ${desde}::date and a.fecha < (${hasta}::date + interval '1 month')::date
            and date_trunc('month', a.fecha)::date = any(${dias}::date[])
            and ${sinReversaDelMismoMes}
          group by 1
        ) x
      ), '[]'::jsonb) as compras_comunes
    from public.libros l where l.id = ${libroId}::uuid
  `;
}

export function consultaMovimientosResultado(libroId: string, meses: readonly string[]) {
  const { dias, desde, hasta } = limites(meses);
  return sql<FilaMovimiento>`
    select to_char(a.fecha, 'YYYY-MM') as mes,
      c.id as cuenta_id, c.codigo, c.nombre, c.nombre_original, c.tipo, c.naturaleza,
      c.renglon_resultado as renglon,
      d.sucursal_id, d.turno_id, coalesce(d.comun_confirmado, false) as comun,
      sum(r.haber - r.debe)::text as efecto_centavos
    from public.renglones r join public.asientos a on a.id = r.asiento_id
      join public.cuentas c on c.id = r.cuenta_id
      left join public.renglones_dimensiones d on d.renglon_id = r.id
    where a.libro_id = ${libroId}::uuid and c.tipo in ('ingreso', 'egreso')
      and a.fecha >= ${desde}::date and a.fecha < (${hasta}::date + interval '1 month')::date
      and date_trunc('month', a.fecha)::date = any(${dias}::date[])
    group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11
  `;
}

export async function consultarEstadoResultados(
  usuario: ActorOperacion, libro: string, opciones: unknown,
): Promise<EstadoResultados> {
  const libroId = validar(uuid, libro, 'libro_id');
  const pedido = validar(opcionesEntrada, opciones);
  const meses = [...pedido.meses].sort();
  const filtro: Filtro = {
    sucursal: pedido.sucursal_id === 'todas' ? null : pedido.sucursal_id ?? null,
    turno: pedido.turno_id === 'todos' ? null : pedido.turno_id ?? null,
  };
  return comoUsuario(usuario, async (tx) => {
    const { rows: [meta] } = await consultaContextoResultado(libroId, meses).execute(tx);
    if (!meta) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    if (filtro.sucursal && !meta.sucursales.some((s) => s.id === filtro.sucursal)) {
      throw new ErrorOperacion('no_encontrado', 'No se encontró la sucursal.');
    }
    if (filtro.turno && filtro.turno !== 'sin_turno' && !meta.turnos.some((t) => t.id === filtro.turno)) {
      throw new ErrorOperacion('no_encontrado', 'No se encontró el turno.');
    }
    const { rows } = await consultaMovimientosResultado(libroId, meses).execute(tx);
    const movimientos = rows.map((fila): Movimiento => ({ ...fila, efecto: BigInt(fila.efecto_centavos) }));

    const calculados = meses.map((mes) => {
      const deEsteMes = (fila: { mes: string }) => fila.mes === mes;
      return calcularMes(mes, meta.periodos.find(deEsteMes), movimientos.filter(deEsteMes), meta, filtro, {
        pendientes: meta.pendientes.find(deEsteMes)?.cantidad ?? 0,
        propinas: meta.propinas.find(deEsteMes)?.importes ?? PROPINAS_CERO,
        activoSaldo: BigInt(meta.activos.find(deEsteMes)?.saldo_centavos ?? '0'),
      });
    });
    const columnas = calculados.map((c) => c.columna);
    const conFiltro = Boolean(filtro.sucursal || filtro.turno);
    const detalleComun = conFiltro
      ? calculados.flatMap((c) => c.detalleComun).sort((a, b) => (
        a.mes.localeCompare(b.mes) || a.codigo.localeCompare(b.codigo) || a.cuenta_id.localeCompare(b.cuenta_id)
        || (a.sucursal_id ?? '').localeCompare(b.sucursal_id ?? '') || (a.turno_id ?? '').localeCompare(b.turno_id ?? '')
      ))
      : undefined;
    return {
      libro_id: libroId,
      moneda: meta.moneda_base,
      filtros: { sucursal_id: filtro.sucursal, turno_id: filtro.turno },
      sucursales: meta.sucursales, turnos: meta.turnos, meses: columnas,
      compras_comunes: meses.map((mes) => meta.compras_comunes.find((c) => c.mes === mes)
        ?? { mes, cantidad: 0, importe_neto_centavos: '0' }),
      ...(detalleComun ? { detalle_comun: detalleComun } : {}),
      aportes: sumarAportes(calculados.map((c) => ({ mes: c.columna.mes, aportes: c.aportes })), meta),
      ...(columnas.length > 1 ? { acumulado: acumular(columnas, !filtro.sucursal && !filtro.turno) } : {}),
    };
  });
}

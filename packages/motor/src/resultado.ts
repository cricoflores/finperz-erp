import { comoUsuario, sql } from '@finperz/db';
import { z } from 'zod';
import type { ActorOperacion } from './auth';
import { ErrorOperacion } from './errores';
import { dividirRedondeado, porcentajeDecimas } from './inicio';
import { validarEntrada as validar } from './validacion';
const DEFS = [
  ['ventas_salon', 'Ventas de salón', 'Ingresos', 1], ['ventas_delivery', 'Ventas por delivery y apps', 'Ingresos', 1],
  ['otros_ingresos_op', 'Otros ingresos operativos', 'Ingresos', 1], ['descuentos_apps', 'Descuentos y promociones de apps', 'Ingresos', -1],
  ['comisiones_venta', 'Comisiones de tarjetas, QR y apps', 'Ingresos', -1], ['impuestos_directos_venta', 'Impuestos directos sobre ventas', 'Ingresos', -1],
  ['cmv_mercaderia', 'Mercadería', 'Costo de ventas', -1], ['cmv_descartables', 'Descartables y envases', 'Costo de ventas', -1],
  ['cmv_otros', 'Otros costos de venta', 'Costo de ventas', -1], ['personal', 'Personal', 'Gastos fijos', -1],
  ['administrativos', 'Administrativos', 'Gastos fijos', -1], ['comercializacion', 'Comercialización', 'Gastos fijos', -1],
  ['bancarios', 'Bancarios', 'Gastos fijos', -1], ['diferencias_caja', 'Diferencias de caja y redondeo', 'Gastos fijos', -1],
  ['depreciaciones', 'Depreciaciones y amortizaciones', 'Amortizaciones', -1], ['financieros', 'Intereses y costos financieros', 'Financieros e impuestos', -1],
  ['intereses_ganados', 'Intereses ganados', 'Financieros e impuestos', 1], ['impuestos', 'Monotributo e Ingresos Brutos', 'Financieros e impuestos', -1],
  ['gastos_extraordinarios', 'Gastos extraordinarios', 'Extraordinarios', -1], ['ingresos_extraordinarios', 'Ingresos extraordinarios', 'Extraordinarios', 1],
] as const;
export type CodigoRenglonResultado = typeof DEFS[number][0];
export const RENGLONES_RESULTADO: readonly { codigo: CodigoRenglonResultado; nombre: string; seccion: string; signo: 1 | -1 }[] = DEFS.map(([codigo, nombre, seccion, signo]) => ({ codigo, nombre, seccion, signo }));
const MAPA_RENGLONES = new Map<string, { codigo: CodigoRenglonResultado; nombre: string; seccion: string; signo: 1 | -1 }>(RENGLONES_RESULTADO.map((r) => [r.codigo, r]));
const GRUPOS = {
  A: ['ventas_salon', 'ventas_delivery', 'otros_ingresos_op', 'descuentos_apps', 'comisiones_venta', 'impuestos_directos_venta'],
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
const VENTAS = new Set(['ventas_salon', 'ventas_delivery', 'descuentos_apps']);
const DE_SUCURSAL = new Set(['ventas_salon', 'ventas_delivery', 'descuentos_apps', 'comisiones_venta', 'cmv_mercaderia']);
const SIN_TURNO = 'sin';
export function repartirCentavos(importe: bigint, pesos: readonly bigint[]): bigint[] {
  if (pesos.length === 0) return [];
  const signo = importe < 0n ? -1n : 1n;
  const abs = importe < 0n ? -importe : importe;
  const total = pesos.reduce((a, p) => a + p, 0n);
  if (total <= 0n) return pesos.map(() => 0n);
  const partes = pesos.map((peso, i) => ({ i, q: (abs * peso) / total, r: (abs * peso) % total }));
  let sobra = abs - partes.reduce((a, p) => a + p.q, 0n);
  const orden = [...partes].sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (const p of orden) { if (sobra <= 0n) break; p.q += 1n; sobra -= 1n; }
  return partes.map((p) => p.q * signo);
}
export const margenDecimas = (parte: bigint, base: bigint): number | null => base <= 0n ? null : porcentajeDecimas(parte, base);
export const porcentajeCentesimos = (parte: bigint, base: bigint): string | null => base <= 0n ? null : dividirRedondeado(parte * 10000n, base).toString();
type Sucursal = { id: string; nombre: string; orden: number; activa: boolean };
type Turno = Sucursal & { hora_desde: number | null; hora_hasta: number | null };
type FotoDim = { id: string; orden: number; activa: boolean };
type Periodo = { mes: string; estado: string; aprobado: boolean; dimensiones_cierre: unknown };
type Movimiento = {
  mes: string; cuenta_id: string; codigo: string; nombre: string; nombre_original: string | null; tipo: string; naturaleza: string | null;
  renglon: string | null; sucursal_id: string | null; turno_id: string | null; comun: boolean; importe: bigint;
};
type Celda = { sucursal_id: string | null; turno_id: string | null; key: string; base: bigint };
type Valor = { propio: bigint; repartido: bigint; sinRepartir: bigint };
type CuentaValor = Valor & { renglon: string; cuenta_id: string; codigo: string; nombre: string };
export type FilaCuentaResultado = { cuenta_id: string; codigo: string; nombre: string; propio_centavos: string; repartido_centavos: string; sin_repartir_centavos: string; total_centavos: string };
export type FilaRenglonResultado = { codigo: string; nombre: string; seccion: string; signo: number; propio_centavos: string; repartido_centavos: string; sin_repartir_centavos: string; total_centavos: string; porcentaje_centesimos: string | null; cuentas: FilaCuentaResultado[] };
export type SubtotalResultado = { codigo: CodigoSubtotal; nombre: string; propio_centavos: string; repartido_centavos: string; sin_repartir_centavos: string; total_centavos: string; porcentaje_centesimos: string | null };
export type AvisoResultado = { codigo: string; tipo: string; mensaje: string } & Record<string, unknown>;
export type ColumnaEstadoResultados = { mes: string; estado_periodo: string; propuestas_pendientes_mes: number; renglones: FilaRenglonResultado[]; subtotales: Record<CodigoSubtotal, SubtotalResultado>; ingresos_netos_centavos: string; resultado_centavos: string; margen_decimas: number | null; sin_repartir_centavos: string; propinas: { cobradas_centavos: string; repartidas_centavos: string; saldo_mes_centavos: string }; avisos: AvisoResultado[]; avisos_codigos: string[] };
export type EstadoResultados = { libro_id: string; moneda: string; filtros: { sucursal_id: string | null; turno_id: string | null }; sucursales: Sucursal[]; turnos: Turno[]; meses: ColumnaEstadoResultados[]; acumulado?: ColumnaEstadoResultados & { desde: string; hasta: string } };
const uuid = z.uuid();
const mesContable = z.string().regex(/^(?!0000)\d{4}-(?:0[1-9]|1[0-2])$/, 'debe ser un mes válido en formato AAAA-MM');
const opcionesEntrada = z.strictObject({
  meses: z.array(mesContable).min(1).max(12).refine((m) => new Set(m).size === m.length, 'no repitas meses'),
  sucursal_id: z.union([uuid, z.literal('todas')]).optional(),
  turno_id: z.union([uuid, z.literal('todos'), z.literal('sin_turno')]).optional(),
});
function catalogoEfectivo(periodo: Periodo | undefined, sucursales: Sucursal[], turnos: Turno[]) {
  if (!periodo?.aprobado) return { sucursales: [...sucursales].sort((a, b) => a.orden - b.orden || a.id.localeCompare(b.id)), turnos: [...turnos].sort((a, b) => a.orden - b.orden || a.id.localeCompare(b.id)) };
  const foto = (typeof periodo.dimensiones_cierre === 'string' ? JSON.parse(periodo.dimensiones_cierre) : periodo.dimensiones_cierre) as { sucursales?: FotoDim[]; turnos?: FotoDim[] } | null;
  const porSuc = new Map(sucursales.map((s) => [s.id, s])); const porTurno = new Map(turnos.map((t) => [t.id, t]));
  const efS = (foto?.sucursales ?? []).map((f) => ({ id: f.id, nombre: porSuc.get(f.id)?.nombre ?? f.id, orden: f.orden, activa: f.activa })).sort((a, b) => a.orden - b.orden || a.id.localeCompare(b.id));
  const efT = (foto?.turnos ?? []).map((f) => ({ id: f.id, nombre: porTurno.get(f.id)?.nombre ?? f.id, orden: f.orden, activa: f.activa, hora_desde: porTurno.get(f.id)?.hora_desde ?? null, hora_hasta: porTurno.get(f.id)?.hora_hasta ?? null })).sort((a, b) => a.orden - b.orden || a.id.localeCompare(b.id));
  return { sucursales: efS, turnos: efT };
}
function crearCeldas(effS: Sucursal[], effT: Turno[]): Celda[] {
  const celdas: Celda[] = [];
  const sucursales: { id: string | null }[] = effS.length > 0 ? effS.map((s) => ({ id: s.id })) : (effT.length > 0 ? [{ id: null }] : []);
  for (const s of sucursales) {
    const turnos: { id: string | null }[] = effT.length > 0 ? effT.map((t) => ({ id: t.id })) : [{ id: null }];
    for (const t of turnos) celdas.push({ sucursal_id: s.id, turno_id: t.id, key: `${s.id ?? ''}|${t.id ?? SIN_TURNO}`, base: 0n });
    if (effT.length > 0) celdas.push({ sucursal_id: s.id, turno_id: null, key: `${s.id ?? ''}|${SIN_TURNO}`, base: 0n });
  }
  return celdas;
}
const aviso = (codigo: string, mensaje: string, extra: Record<string, unknown> = {}): AvisoResultado => ({ codigo, tipo: codigo, mensaje, ...extra });
const totalDe = (v: Valor, sinFiltro: boolean) => v.propio + v.repartido + (sinFiltro ? v.sinRepartir : 0n);
const aCuenta = (c: CuentaValor, sinFiltro: boolean): FilaCuentaResultado => ({
  cuenta_id: c.cuenta_id, codigo: c.codigo, nombre: c.nombre, propio_centavos: c.propio.toString(),
  repartido_centavos: c.repartido.toString(), sin_repartir_centavos: c.sinRepartir.toString(), total_centavos: totalDe(c, sinFiltro).toString(),
});
function armarColumnado(mes: string, estadoPeriodo: string, pendientes: number, propinas: { cobradas_centavos: string; repartidas_centavos: string; saldo_mes_centavos: string }, valores: Map<string, Valor>, cuentas: Map<string, CuentaValor>, sinRepartir: bigint, avisos: AvisoResultado[], sinFiltro: boolean): ColumnaEstadoResultados {
  const cuentasDe = (renglon: string) => [...cuentas.values()].filter((c) => c.renglon === renglon
    && (c.propio !== 0n || c.repartido !== 0n || (sinFiltro && c.sinRepartir !== 0n)))
    .sort((a, b) => a.codigo.localeCompare(b.codigo)).map((c) => aCuenta(c, sinFiltro));
  const renglones: FilaRenglonResultado[] = RENGLONES_RESULTADO.map((def) => {
    const v = valores.get(def.codigo) ?? { propio: 0n, repartido: 0n, sinRepartir: 0n };
    return {
      codigo: def.codigo, nombre: def.nombre, seccion: def.seccion, signo: def.signo,
      propio_centavos: v.propio.toString(), repartido_centavos: v.repartido.toString(),
      sin_repartir_centavos: v.sinRepartir.toString(), total_centavos: totalDe(v, sinFiltro).toString(),
      porcentaje_centesimos: null, cuentas: cuentasDe(def.codigo),
    };
  });
  if (valores.has('sin_renglon')) {
    const v = valores.get('sin_renglon')!;
    renglones.push({
      codigo: 'sin_renglon', nombre: 'Cuenta sin renglón asignado', seccion: 'Otros', signo: 1,
      propio_centavos: v.propio.toString(), repartido_centavos: v.repartido.toString(),
      sin_repartir_centavos: v.sinRepartir.toString(), total_centavos: totalDe(v, sinFiltro).toString(),
      porcentaje_centesimos: null, cuentas: cuentasDe('sin_renglon'),
    });
  }
  const porCodigo = new Map(renglones.map((r) => [r.codigo, r]));
  const acum = { propio: 0n, repartido: 0n, sinRepartir: 0n };
  const subtotales = {} as Record<CodigoSubtotal, SubtotalResultado>;
  for (const [codigo, nombre] of SUBTOTALES) {
    const codigos = codigo === 'F' && porCodigo.has('sin_renglon') ? [...GRUPOS[codigo], 'sin_renglon'] : GRUPOS[codigo];
    for (const c of codigos) {
      const r = porCodigo.get(c); if (!r) continue;
      acum.propio += BigInt(r.propio_centavos); acum.repartido += BigInt(r.repartido_centavos); acum.sinRepartir += BigInt(r.sin_repartir_centavos);
    }
    const total = acum.propio + acum.repartido + (sinFiltro ? acum.sinRepartir : 0n);
    subtotales[codigo] = {
      codigo, nombre, propio_centavos: acum.propio.toString(), repartido_centavos: acum.repartido.toString(),
      sin_repartir_centavos: acum.sinRepartir.toString(), total_centavos: total.toString(), porcentaje_centesimos: null,
    };
  }
  const baseA = BigInt(subtotales.A.total_centavos);
  for (const r of renglones) r.porcentaje_centesimos = porcentajeCentesimos(BigInt(r.total_centavos), baseA);
  for (const s of Object.values(subtotales)) s.porcentaje_centesimos = porcentajeCentesimos(BigInt(s.total_centavos), baseA);
  const totalF = BigInt(subtotales.F.total_centavos);
  return {
    mes, estado_periodo: estadoPeriodo, propuestas_pendientes_mes: pendientes, renglones, subtotales,
    ingresos_netos_centavos: baseA.toString(), resultado_centavos: totalF.toString(),
    margen_decimas: margenDecimas(totalF, baseA), sin_repartir_centavos: sinRepartir.toString(),
    propinas, avisos, avisos_codigos: avisos.map((a) => a.codigo),
  };
}
function calcularMes(mes: string, periodo: Periodo | undefined, movs: Movimiento[], catalogo: { sucursales: Sucursal[]; turnos: Turno[] }, filtro: { sucursal: string | null; turno: string | null }, extras: { pendientes: number; propinas: { cobradas_centavos: string; repartidas_centavos: string; saldo_mes_centavos: string }; activoSaldo: bigint }): ColumnaEstadoResultados {
  const { sucursales: effS, turnos: effT } = catalogo;
  const activasS = effS.filter((s) => s.activa); const activosT = effT.filter((t) => t.activa);
  const celdas = crearCeldas(effS, effT);
  const celdaPorClave = new Map(celdas.map((c) => [c.key, c]));
  const sinFiltro = !filtro.sucursal && !filtro.turno;
  const valores = new Map<string, Valor>(); const cuentas = new Map<string, CuentaValor>();
  const valorDe = (renglon: string) => {
    let v = valores.get(renglon);
    if (!v) { v = { propio: 0n, repartido: 0n, sinRepartir: 0n }; valores.set(renglon, v); }
    return v;
  };
  const cuentaDe = (renglon: string, mov: Movimiento) => {
    const k = `${renglon}|${mov.cuenta_id}`;
    let c = cuentas.get(k);
    if (!c) { c = { renglon, cuenta_id: mov.cuenta_id, codigo: mov.codigo, nombre: mov.nombre, propio: 0n, repartido: 0n, sinRepartir: 0n }; cuentas.set(k, c); }
    return c;
  };
  const coincideFiltro = (c: Celda) => (!filtro.sucursal || c.sucursal_id === filtro.sucursal)
    && (!filtro.turno || (filtro.turno === 'sin_turno' ? c.turno_id === null : c.turno_id === filtro.turno));
  let sinRepartirTotal = 0n; let tieneMovs = false;
  const sumar = (renglon: string, mov: Movimiento, celda: Celda, monto: bigint, propio: boolean) => {
    if (!coincideFiltro(celda)) return;
    const v = valorDe(renglon); const c = cuentaDe(renglon, mov);
    if (propio) { v.propio += monto; c.propio += monto; } else { v.repartido += monto; c.repartido += monto; }
  };
  const sumarSin = (renglon: string, mov: Movimiento, monto: bigint) => {
    valorDe(renglon).sinRepartir += monto; cuentaDe(renglon, mov).sinRepartir += monto; sinRepartirTotal += monto;
  };
  const naturalPorNombre = new Map<string, bigint>();
  const sinSucursal = new Set<string>();
  const sinRenglon = new Map<string, { cuenta_id: string; codigo: string; nombre: string; importe_centavos: string }>();
  let ventasNetas = 0n; let ventasSinTurno = 0n;
  const alcancesIguales = new Set<string>();
  for (const mov of movs) {
    if (mov.importe === 0n) continue;
    tieneMovs = true;
    const nombreBase = mov.nombre_original ?? mov.nombre;
    naturalPorNombre.set(nombreBase, (naturalPorNombre.get(nombreBase) ?? 0n) + mov.importe);
    const esVenta = VENTAS.has(mov.renglon ?? '');
    if (esVenta) {
      const baseEfecto = mov.renglon === 'descuentos_apps' ? -mov.importe : mov.importe;
      ventasNetas += baseEfecto;
      if (mov.turno_id === null) ventasSinTurno += baseEfecto;
      let celda: Celda | undefined;
      if (mov.sucursal_id) celda = celdaPorClave.get(`${mov.sucursal_id}|${mov.turno_id ?? SIN_TURNO}`);
      else if (effS.length === 1) celda = celdaPorClave.get(`${effS[0].id}|${mov.turno_id ?? SIN_TURNO}`);
      if (celda) celda.base += baseEfecto;
      else if (activasS.length > 1) sinSucursal.add(mov.codigo);
    } else if (activasS.length > 1 && mov.sucursal_id === null && DE_SUCURSAL.has(mov.renglon ?? '')
      && !(mov.renglon === 'cmv_mercaderia' && mov.comun)) {
      sinSucursal.add(mov.codigo);
    }
    const def = mov.renglon ? MAPA_RENGLONES.get(mov.renglon) : undefined;
    if (!def && !sinRenglon.has(mov.cuenta_id)) {
      sinRenglon.set(mov.cuenta_id, { cuenta_id: mov.cuenta_id, codigo: mov.codigo, nombre: mov.nombre, importe_centavos: mov.importe.toString() });
    }
  }
  for (const mov of movs) {
    if (mov.importe === 0n) continue;
    const esVenta = VENTAS.has(mov.renglon ?? '');
    const def = mov.renglon ? MAPA_RENGLONES.get(mov.renglon) : undefined;
    const claveR = def?.codigo ?? 'sin_renglon';
    const efecto = mov.importe * BigInt(def?.signo ?? (mov.tipo === 'ingreso' ? 1 : -1));
    const turnoPropio = esVenta && mov.sucursal_id && mov.turno_id === null ? SIN_TURNO : mov.turno_id;
    const esPropio = (!filtro.sucursal || mov.sucursal_id === filtro.sucursal)
      && (!filtro.turno || (filtro.turno === 'sin_turno' ? turnoPropio === SIN_TURNO : turnoPropio === filtro.turno));
    if (mov.sucursal_id && (mov.turno_id !== null || esVenta)) {
      const celda = celdaPorClave.get(`${mov.sucursal_id}|${mov.turno_id ?? SIN_TURNO}`);
      if (celda) sumar(claveR, mov, celda, efecto, esPropio); else sumarSin(claveR, mov, efecto);
      continue;
    }
    const candidatas = celdas.filter((c) => (!mov.sucursal_id || c.sucursal_id === mov.sucursal_id)
      && (!mov.turno_id || c.turno_id === mov.turno_id));
    const conVentas = candidatas.filter((c) => c.base > 0n);
    const porVentas = conVentas.length > 0;
    let elegidas: Celda[] = porVentas ? conVentas : [];
    if (!porVentas) {
      if (mov.sucursal_id) {
        if (mov.turno_id) elegidas = celdas.filter((c) => c.sucursal_id === mov.sucursal_id && c.turno_id === mov.turno_id);
        else if (activosT.length > 0) elegidas = activosT.map((t) => celdaPorClave.get(`${mov.sucursal_id}|${t.id}`)).filter((c): c is Celda => Boolean(c));
        else elegidas = celdas.filter((c) => c.sucursal_id === mov.sucursal_id && c.turno_id === null);
      } else if (mov.turno_id) {
        elegidas = activasS.length > 0
          ? activasS.map((s) => celdaPorClave.get(`${s.id}|${mov.turno_id}`)).filter((c): c is Celda => Boolean(c))
          : celdas.filter((c) => c.sucursal_id === null && c.turno_id === mov.turno_id);
      } else if (activasS.length > 0 && activosT.length > 0) {
        for (const s of activasS) for (const t of activosT) { const c = celdaPorClave.get(`${s.id}|${t.id}`); if (c) elegidas.push(c); }
      } else if (activasS.length > 0) {
        for (const s of activasS) { const c = celdaPorClave.get(`${s.id}|${SIN_TURNO}`); if (c) elegidas.push(c); }
      } else if (activosT.length > 0) {
        for (const t of activosT) { const c = celdaPorClave.get(`|${t.id}`); if (c) elegidas.push(c); }
      }
      if (elegidas.length > 0) alcancesIguales.add(mov.sucursal_id ? `sucursal:${mov.sucursal_id}` : mov.turno_id ? `turno:${mov.turno_id}` : 'total');
    }
    if (elegidas.length === 0) { sumarSin(claveR, mov, efecto); continue; }
    const montos = repartirCentavos(efecto, elegidas.map((c) => (porVentas ? c.base : 1n)));
    elegidas.forEach((c, i) => sumar(claveR, mov, c, montos[i], esPropio));
  }
  const avisos: AvisoResultado[] = [];
  if (extras.pendientes > 0) avisos.push(aviso('provisorio', 'El resultado es provisorio hasta confirmar las propuestas pendientes.', { cantidad: extras.pendientes }));
  if (ventasNetas <= 0n && tieneMovs) avisos.push(aviso('mes_sin_ventas', 'El mes no tuvo ventas.'));
  if (alcancesIguales.size > 0) avisos.push(aviso('reparto_partes_iguales', 'Se repartió en partes iguales porque no hubo ventas en el alcance.', { alcances: [...alcancesIguales].sort() }));
  if (ventasSinTurno !== 0n && effT.length > 0) avisos.push(aviso('ventas_sin_turno', 'Hay ventas sin turno asignado.', {
    importe_centavos: ventasSinTurno.toString(), porcentaje_centesimos: porcentajeCentesimos(ventasSinTurno, ventasNetas),
  }));
  if (sinSucursal.size > 0) avisos.push(aviso('falta_asignar_sucursal', 'Hay movimientos que siguen en Total y conviene asignarles sucursal.', { renglones: [...sinSucursal].sort() }));
  if ((naturalPorNombre.get('Sueldos y jornales') ?? 0n) > 0n && (naturalPorNombre.get('Cargas sociales') ?? 0n) === 0n) avisos.push(aviso('falta_cargar_cargas_sociales', 'Faltan cargar las cargas sociales.'));
  if (extras.activoSaldo > 0n && (naturalPorNombre.get('Amortizaciones') ?? 0n) === 0n) avisos.push(aviso('falta_cargar_depreciaciones', 'Faltan cargar las depreciaciones.'));
  if (sinRenglon.size > 0) avisos.push(aviso('cuenta_sin_renglon', 'Hay cuentas con movimientos sin renglón de resultado.', { cuentas: [...sinRenglon.values()] }));
  return armarColumnado(mes, periodo?.estado ?? 'abierto', extras.pendientes, extras.propinas, valores, cuentas, sinRepartirTotal, avisos, sinFiltro);
}
function acumular(columnas: ColumnaEstadoResultados[], desde: string, hasta: string, sinFiltro: boolean): ColumnaEstadoResultados & { desde: string; hasta: string } {
  const valores = new Map<string, Valor>(); const cuentas = new Map<string, CuentaValor>();
  let sinRepartir = 0n; let pendientes = 0;
  const propinas = { cobradas: 0n, repartidas: 0n, saldo: 0n };
  for (const col of columnas) {
    pendientes += col.propuestas_pendientes_mes;
    propinas.cobradas += BigInt(col.propinas.cobradas_centavos);
    propinas.repartidas += BigInt(col.propinas.repartidas_centavos);
    propinas.saldo += BigInt(col.propinas.saldo_mes_centavos);
    sinRepartir += BigInt(col.sin_repartir_centavos);
    for (const r of col.renglones) {
      const v = valores.get(r.codigo) ?? { propio: 0n, repartido: 0n, sinRepartir: 0n };
      v.propio += BigInt(r.propio_centavos); v.repartido += BigInt(r.repartido_centavos); v.sinRepartir += BigInt(r.sin_repartir_centavos);
      valores.set(r.codigo, v);
      for (const c of r.cuentas) {
        const k = `${r.codigo}|${c.cuenta_id}`;
        const cv = cuentas.get(k) ?? { renglon: r.codigo, cuenta_id: c.cuenta_id, codigo: c.codigo, nombre: c.nombre, propio: 0n, repartido: 0n, sinRepartir: 0n };
        cv.propio += BigInt(c.propio_centavos); cv.repartido += BigInt(c.repartido_centavos); cv.sinRepartir += BigInt(c.sin_repartir_centavos);
        cuentas.set(k, cv);
      }
    }
  }
  const base = armarColumnado('acumulado', 'acumulado', pendientes, {
    cobradas_centavos: propinas.cobradas.toString(), repartidas_centavos: propinas.repartidas.toString(), saldo_mes_centavos: propinas.saldo.toString(),
  }, valores, cuentas, sinRepartir, [], sinFiltro);
  return { ...base, desde, hasta };
}
export async function consultarEstadoResultados(usuario: ActorOperacion, libro: string, opciones: unknown): Promise<EstadoResultados> {
  const libroId = validar(uuid, libro, 'libro_id');
  const pedido = validar(opcionesEntrada, opciones);
  const meses = [...pedido.meses].sort();
  const primerMes = meses[0]; const ultimoMes = meses[meses.length - 1];
  const primerDia = `${primerMes}-01`; const ultimoDia = `${ultimoMes}-01`;
  const filtroSuc = pedido.sucursal_id === undefined || pedido.sucursal_id === 'todas' ? null : pedido.sucursal_id;
  const filtroTurno = pedido.turno_id === undefined || pedido.turno_id === 'todos' ? null : pedido.turno_id;
  return comoUsuario(usuario, async (tx) => {
    const { rows: [meta] } = await sql<{ moneda_base: string; sucursales: Sucursal[]; turnos: Turno[]; periodos: Periodo[]; pendientes: { mes: string; cantidad: number }[]; propinas: { mes: string; cobradas_centavos: string; repartidas_centavos: string; saldo_mes_centavos: string }[]; activos: { mes: string; saldo_centavos: string }[] }>`
      select l.moneda_base,
        coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'nombre', s.nombre, 'orden', s.orden, 'activa', s.activa) order by s.orden, s.id)
          from public.sucursales s where s.libro_id = l.id), '[]'::jsonb) as sucursales,
        coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'nombre', t.nombre, 'orden', t.orden, 'activa', t.activa,
          'hora_desde', t.hora_desde, 'hora_hasta', t.hora_hasta) order by t.orden, t.id)
          from public.turnos t where t.libro_id = l.id), '[]'::jsonb) as turnos,
        coalesce((select jsonb_agg(jsonb_build_object('mes', to_char(p.mes, 'YYYY-MM'), 'estado', p.estado,
          'aprobado', p.aprobado_por is not null, 'dimensiones_cierre', p.dimensiones_cierre) order by p.mes)
          from public.periodos p where p.libro_id = l.id and p.mes >= ${primerDia}::date
            and p.mes < (${ultimoDia}::date + interval '1 month')::date), '[]'::jsonb) as periodos,
        coalesce((select jsonb_agg(jsonb_build_object('mes', x.mes, 'cantidad', x.cantidad)) from (
          select to_char(p.fecha, 'YYYY-MM') as mes, count(*)::int as cantidad from public.propuestas p
          where p.libro_id = l.id and p.estado = 'pendiente' and not p.descartada
            and p.fecha >= ${primerDia}::date and p.fecha < (${ultimoDia}::date + interval '1 month')::date group by 1) x), '[]'::jsonb) as pendientes,
        coalesce((select jsonb_agg(jsonb_build_object('mes', x.mes, 'cobradas_centavos', x.cobradas_centavos,
          'repartidas_centavos', x.repartidas_centavos, 'saldo_mes_centavos', x.saldo_mes_centavos)) from (
          select to_char(a.fecha, 'YYYY-MM') as mes, coalesce(sum(r.haber), 0)::text as cobradas_centavos,
            coalesce(sum(r.debe), 0)::text as repartidas_centavos, coalesce(sum(r.haber - r.debe), 0)::text as saldo_mes_centavos
          from public.renglones r join public.asientos a on a.id = r.asiento_id join public.cuentas c on c.id = r.cuenta_id
          where a.libro_id = l.id and c.rol = 'propinas' and a.fecha >= ${primerDia}::date
            and a.fecha < (${ultimoDia}::date + interval '1 month')::date group by 1) x), '[]'::jsonb) as propinas,
        coalesce((select jsonb_agg(jsonb_build_object('mes', to_char(m.mes, 'YYYY-MM'), 'saldo_centavos', coalesce((
          select sum(r.debe - r.haber) from public.renglones r join public.asientos a on a.id = r.asiento_id
            join public.cuentas c on c.id = r.cuenta_id where a.libro_id = l.id and c.nombre_original = 'Bienes de uso'
            and a.fecha < (m.mes + interval '1 month')::date), 0)::text))
          from generate_series(${primerDia}::date, ${ultimoDia}::date, interval '1 month') m(mes)), '[]'::jsonb) as activos
      from public.libros l where l.id = ${libroId}::uuid
    `.execute(tx);
    if (!meta) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');
    if (filtroSuc && !meta.sucursales.some((s) => s.id === filtroSuc)) throw new ErrorOperacion('no_encontrado', 'No se encontró la sucursal.');
    if (filtroTurno && filtroTurno !== 'sin_turno' && !meta.turnos.some((t) => t.id === filtroTurno)) throw new ErrorOperacion('no_encontrado', 'No se encontró el turno.');
    const { rows: movimientos } = await sql<{ mes: string; cuenta_id: string; codigo: string; nombre: string; nombre_original: string | null; tipo: string; naturaleza: string | null; renglon_resultado: string | null; sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean; importe_centavos: string }>`
      select to_char(a.fecha, 'YYYY-MM') as mes, c.id as cuenta_id, c.codigo, c.nombre, c.nombre_original, c.tipo, c.naturaleza,
        c.renglon_resultado, d.sucursal_id, d.turno_id, coalesce(d.comun_confirmado, false) as comun_confirmado,
        (case when coalesce(c.naturaleza, '') = 'deudora' or c.tipo = 'egreso'
          then sum(r.debe - r.haber) else sum(r.haber - r.debe) end)::text as importe_centavos
      from public.renglones r join public.asientos a on a.id = r.asiento_id
        join public.cuentas c on c.id = r.cuenta_id left join public.renglones_dimensiones d on d.renglon_id = r.id
      where a.libro_id = ${libroId}::uuid and c.tipo in ('ingreso', 'egreso')
        and a.fecha >= ${primerDia}::date and a.fecha < (${ultimoDia}::date + interval '1 month')::date
      group by 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11
    `.execute(tx);
    const porMes = new Map<string, Movimiento[]>();
    for (const f of movimientos) {
      const lista = porMes.get(f.mes) ?? [];
      lista.push({
        mes: f.mes, cuenta_id: f.cuenta_id, codigo: f.codigo, nombre: f.nombre, nombre_original: f.nombre_original, tipo: f.tipo, naturaleza: f.naturaleza,
        renglon: f.renglon_resultado, sucursal_id: f.sucursal_id, turno_id: f.turno_id, comun: f.comun_confirmado,
        importe: BigInt(f.importe_centavos),
      });
      porMes.set(f.mes, lista);
    }
    const periodos = new Map(meta.periodos.map((p) => [p.mes, p]));
    const pendientes = new Map(meta.pendientes.map((p) => [p.mes, p.cantidad]));
    const propinas = new Map(meta.propinas.map((p) => [p.mes, p]));
    const activos = new Map(meta.activos.map((a) => [a.mes, a.saldo_centavos]));
    const filtro = { sucursal: filtroSuc, turno: filtroTurno };
    const columnas = meses.map((mes) => {
      const periodo = periodos.get(mes);
      return calcularMes(mes, periodo, porMes.get(mes) ?? [], catalogoEfectivo(periodo, meta.sucursales, meta.turnos), filtro, {
        pendientes: pendientes.get(mes) ?? 0,
        propinas: {
          cobradas_centavos: propinas.get(mes)?.cobradas_centavos ?? '0',
          repartidas_centavos: propinas.get(mes)?.repartidas_centavos ?? '0',
          saldo_mes_centavos: propinas.get(mes)?.saldo_mes_centavos ?? '0',
        },
        activoSaldo: BigInt(activos.get(mes) ?? '0'),
      });
    });
    return {
      libro_id: libroId, moneda: meta.moneda_base, filtros: { sucursal_id: filtroSuc, turno_id: filtroTurno },
      sucursales: meta.sucursales, turnos: meta.turnos, meses: columnas,
      ...(columnas.length > 1 ? { acumulado: acumular(columnas, primerMes, ultimoMes, !filtroSuc && !filtroTurno) } : {}),
    };
  });
}

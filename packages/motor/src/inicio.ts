import { z } from 'zod';

export type IdBloqueInicio =
  | 'k_ventas'
  | 'k_resultado'
  | 'k_propinas'
  | 'k_ticket'
  | 'g_ventas_dia'
  | 't_canal'
  | 't_medio_pago'
  | 'g_franja'
  | 'c_cierre';

export type TipoBloqueInicio = 'kpi' | 'graf' | 'lista' | 'cierre';

export type DefinicionBloqueInicio = Readonly<{
  id: IdBloqueInicio;
  tipo: TipoBloqueInicio;
  anchoPorDefecto: 1 | 2;
  permiteAnchoDoble: boolean;
  titulo: string;
  descripcion: string;
}>;

export type BloqueInicioConfig = Readonly<{
  id: IdBloqueInicio;
  ancho: 1 | 2;
}>;

export const BLOQUES_INICIO: readonly DefinicionBloqueInicio[] = Object.freeze([
  Object.freeze({
    id: 'k_ventas',
    tipo: 'kpi',
    anchoPorDefecto: 1,
    permiteAnchoDoble: false,
    titulo: 'Ventas del mes',
    descripcion: 'Total de ventas de Fudo contra el mes anterior, sin propinas.',
  }),
  Object.freeze({
    id: 'k_resultado',
    tipo: 'kpi',
    anchoPorDefecto: 1,
    permiteAnchoDoble: false,
    titulo: 'Resultado del mes',
    descripcion: 'Ingresos menos egresos del libro, con margen sobre ingresos netos.',
  }),
  Object.freeze({
    id: 'k_propinas',
    tipo: 'kpi',
    anchoPorDefecto: 1,
    permiteAnchoDoble: false,
    titulo: 'Propinas del mes',
    descripcion: 'Cobradas y repartidas del mes, aparte de las ventas.',
  }),
  Object.freeze({
    id: 'k_ticket',
    tipo: 'kpi',
    anchoPorDefecto: 1,
    permiteAnchoDoble: false,
    titulo: 'Ticket promedio',
    descripcion: 'Cuánto deja cada venta en promedio, contra el mes anterior.',
  }),
  Object.freeze({
    id: 'g_ventas_dia',
    tipo: 'graf',
    anchoPorDefecto: 2,
    permiteAnchoDoble: true,
    titulo: 'Ventas por día',
    descripcion: 'Una barra por cada día del mes, con promedio y mejor día.',
  }),
  Object.freeze({
    id: 't_canal',
    tipo: 'lista',
    anchoPorDefecto: 1,
    permiteAnchoDoble: true,
    titulo: 'Ventas por canal',
    descripcion: 'Reparto del mes entre salón y delivery, con montos y porcentajes.',
  }),
  Object.freeze({
    id: 't_medio_pago',
    tipo: 'lista',
    anchoPorDefecto: 1,
    permiteAnchoDoble: true,
    titulo: 'Ventas por medio de pago',
    descripcion: 'Cuánto entró por cada medio de pago de Fudo en el mes.',
  }),
  Object.freeze({
    id: 'g_franja',
    tipo: 'graf',
    anchoPorDefecto: 1,
    permiteAnchoDoble: true,
    titulo: 'Ventas por franja horaria',
    descripcion: 'Mañana, mediodía, tarde y noche según el horario de cada venta.',
  }),
  Object.freeze({
    id: 'c_cierre',
    tipo: 'cierre',
    anchoPorDefecto: 1,
    permiteAnchoDoble: true,
    titulo: 'Cierre del mes',
    descripcion: 'Estado del cierre, propuestas pendientes y accesos rápidos.',
  }),
]);

export const TABLERO_INICIO_BASE: readonly BloqueInicioConfig[] = Object.freeze(
  BLOQUES_INICIO.map((b) => Object.freeze({ id: b.id, ancho: b.anchoPorDefecto })),
);

const mapaBloques = new Map<string, DefinicionBloqueInicio>(BLOQUES_INICIO.map((b) => [b.id, b]));

export const idBloqueInicio = z.enum([
  'k_ventas',
  'k_resultado',
  'k_propinas',
  'k_ticket',
  'g_ventas_dia',
  't_canal',
  't_medio_pago',
  'g_franja',
  'c_cierre',
]);

const bloqueConfigEntrada = z.strictObject({
  id: idBloqueInicio,
  ancho: z.union([z.literal(1), z.literal(2)]),
}).superRefine((item, ctx) => {
  const def = mapaBloques.get(item.id);
  if (def && !def.permiteAnchoDoble && item.ancho !== 1) {
    ctx.addIssue({
      code: 'custom',
      message: `La tarjeta "${item.id}" solo admite ancho 1.`,
      path: ['ancho'],
    });
  }
});

export const datosGuardarTableroInicio = z.union([
  z.strictObject({
    libro_id: z.uuid(),
    restablecer: z.literal(true),
  }),
  z.strictObject({
    libro_id: z.uuid(),
    bloques: z.array(bloqueConfigEntrada).max(BLOQUES_INICIO.length).superRefine((lista, ctx) => {
      const vistos = new Set<string>();
      for (let i = 0; i < lista.length; i += 1) {
        if (vistos.has(lista[i].id)) {
          ctx.addIssue({
            code: 'custom',
            message: `El bloque "${lista[i].id}" está repetido en el tablero.`,
            path: [i, 'id'],
          });
        }
        vistos.add(lista[i].id);
      }
    }),
  }),
]);

export function normalizarBloquesInicio(bruto: unknown): BloqueInicioConfig[] {
  if (!Array.isArray(bruto)) return [...TABLERO_INICIO_BASE];
  const resultado: BloqueInicioConfig[] = [];
  const vistos = new Set<string>();
  for (const item of bruto) {
    if (!item || typeof item !== 'object') continue;
    const { id, ancho } = item as { id?: unknown; ancho?: unknown };
    if (typeof id !== 'string' || vistos.has(id)) continue;
    const def = mapaBloques.get(id);
    if (!def) continue;
    vistos.add(id);
    const anchoValido: 1 | 2 = def.permiteAnchoDoble && ancho === 2 ? 2 : 1;
    resultado.push({ id: def.id, ancho: anchoValido });
  }
  return resultado;
}

export function mesAnteriorA(mes: string): string {
  const [anioTxt, mesTxt] = mes.split('-');
  const anio = parseInt(anioTxt, 10);
  const numeroMes = parseInt(mesTxt, 10);
  if (numeroMes === 1) return `${anio - 1}-12`;
  return `${anio}-${String(numeroMes - 1).padStart(2, '0')}`;
}

export function cantidadDiasDelMes(mes: string): number {
  const [anioTxt, mesTxt] = mes.split('-');
  const anio = parseInt(anioTxt, 10);
  const numeroMes = parseInt(mesTxt, 10);
  const bisiesto = (anio % 4 === 0 && anio % 100 !== 0) || anio % 400 === 0;
  return [31, bisiesto ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][numeroMes - 1];
}

// División entera con redondeo al más cercano (half-away-from-zero) en bigint (G6).
export function dividirRedondeado(numerador: bigint, divisor: bigint): bigint {
  if (divisor === 0n) return 0n;
  const negativo = (numerador < 0n) !== (divisor < 0n);
  const a = numerador < 0n ? -numerador : numerador;
  const b = divisor < 0n ? -divisor : divisor;
  const cociente = (a + b / 2n) / b;
  return negativo && cociente !== 0n ? -cociente : cociente;
}

// Porcentaje en décimas de punto porcentual (ej: 125 = 12,5 %). Null si la base es 0.
export function porcentajeDecimas(parte: bigint, base: bigint): number | null {
  if (base === 0n) return null;
  const baseAbs = base < 0n ? -base : base;
  const decimas = dividirRedondeado(parte * 1000n, baseAbs);
  const acotado = decimas > 99999n ? 99999n : decimas < -99999n ? -99999n : decimas;
  return parseInt(acotado.toString(), 10);
}

export function variacionDecimas(actual: bigint, anterior: bigint): number | null {
  if (anterior === 0n) return null;
  return porcentajeDecimas(actual - anterior, anterior);
}

export type ClaveFranja = 'manana' | 'mediodia' | 'tarde' | 'noche' | 'madrugada';

export const FRANJAS_HORARIAS: readonly Readonly<{
  clave: ClaveFranja;
  etiqueta: string;
  rango: string;
}>[] = Object.freeze([
  Object.freeze({ clave: 'manana', etiqueta: 'Mañana', rango: '7 a 12 h' }),
  Object.freeze({ clave: 'mediodia', etiqueta: 'Mediodía', rango: '12 a 15 h' }),
  Object.freeze({ clave: 'tarde', etiqueta: 'Tarde', rango: '15 a 19 h' }),
  Object.freeze({ clave: 'noche', etiqueta: 'Noche', rango: '19 a 23 h' }),
  Object.freeze({ clave: 'madrugada', etiqueta: 'Madrugada', rango: '23 a 7 h' }),
]);

export function clasificarFranjaHoraria(hora: number): ClaveFranja {
  if (hora >= 7 && hora < 12) return 'manana';
  if (hora >= 12 && hora < 15) return 'mediodia';
  if (hora >= 15 && hora < 19) return 'tarde';
  if (hora >= 19 && hora < 23) return 'noche';
  return 'madrugada';
}

export type FilaVentaFudoInicio = Readonly<{
  fecha: string;
  importe_neto_centavos: string;
  fudo_venta_id: string | null;
  canal: 'salon' | 'delivery' | null;
  medio_nombre: string | null;
  hora_venta: number | null;
}>;

export type VentaPorDia = Readonly<{
  dia: number;
  fecha: string;
  importe_centavos: string;
}>;

export type VentaPorGrupo = Readonly<{
  clave: string;
  nombre: string;
  importe_centavos: string;
  porcentaje_decimas: number;
}>;

export type VentaPorFranja = Readonly<{
  clave: ClaveFranja;
  etiqueta: string;
  rango: string;
  importe_centavos: string;
  tickets: number;
  porcentaje_decimas: number;
}>;

export type MetricasVentasInicio = Readonly<{
  total_mes_centavos: string;
  total_mes_anterior_centavos: string;
  diferencia_centavos: string;
  variacion_decimas: number | null;
  tickets_mes: number;
  tickets_mes_anterior: number;
  ticket_promedio_centavos: string;
  ticket_promedio_anterior_centavos: string;
  ticket_variacion_decimas: number | null;
  por_dia: VentaPorDia[];
  promedio_diario_centavos: string;
  mejor_dia: VentaPorDia | null;
  por_canal: VentaPorGrupo[];
  por_medio_pago: VentaPorGrupo[];
  por_franja: VentaPorFranja[];
  tiene_horarios: boolean;
}>;

export type ResumenVentasFudoInicio = Readonly<{
  mes: Readonly<{ total_centavos: string; tickets: number; total_tickets_positivos_centavos: string }>;
  anterior: Readonly<{ total_centavos: string; tickets: number; total_tickets_positivos_centavos: string }>;
  dias: readonly Readonly<{ dia: number; importe_centavos: string }>[];
  medios: readonly Readonly<{ medio_pago_id: string | null; importe_centavos: string; orden: string }>[];
  franjas: readonly Readonly<{ clave: ClaveFranja; importe_centavos: string; tickets: number }>[];
  tiene_horarios: boolean;
}>;

export type MedioPagoDeInicio = Readonly<{ id: string; nombre: string; canal: string | null }>;

// Mismas métricas que calcularMetricasVentasInicio, armadas desde el agregado que devuelve Postgres.
// La aritmética de importes sigue en bigint (G6): el resumen SQL trae strings, nunca floats.
export function metricasVentasInicioDesdeAgregado(
  mes: string,
  resumen: ResumenVentasFudoInicio,
  catalogoMedios: readonly MedioPagoDeInicio[],
): MetricasVentasInicio {
  const actualTotal = BigInt(resumen.mes.total_centavos);
  const anteriorTotal = BigInt(resumen.anterior.total_centavos);
  const actualTickets = resumen.mes.tickets;
  const anteriorTickets = resumen.anterior.tickets;
  const actualPromedio = actualTickets > 0
    ? dividirRedondeado(BigInt(resumen.mes.total_tickets_positivos_centavos), BigInt(actualTickets)) : 0n;
  const anteriorPromedio = anteriorTickets > 0
    ? dividirRedondeado(BigInt(resumen.anterior.total_tickets_positivos_centavos), BigInt(anteriorTickets)) : 0n;

  const diasMes = cantidadDiasDelMes(mes);
  const porDiaMap = new Map(resumen.dias.map((d) => [d.dia, BigInt(d.importe_centavos)]));
  const porDia: VentaPorDia[] = [];
  let mejorDia: VentaPorDia | null = null;
  let mejorMonto = 0n;
  for (let d = 1; d <= diasMes; d += 1) {
    const monto = porDiaMap.get(d) ?? 0n;
    const item: VentaPorDia = {
      dia: d,
      fecha: `${mes}-${String(d).padStart(2, '0')}`,
      importe_centavos: monto.toString(),
    };
    porDia.push(item);
    if (monto > mejorMonto) {
      mejorMonto = monto;
      mejorDia = item;
    }
  }

  const promedioDiario = actualTotal !== 0n ? dividirRedondeado(actualTotal, BigInt(diasMes)) : 0n;

  const mediosPorId = new Map(catalogoMedios.map((m) => [m.id, m]));
  const porCanalMap = new Map<string, { nombre: string; total: bigint }>();
  const porMedioMap = new Map<string, { nombre: string; total: bigint }>();
  const mediosOrdenados = [...resumen.medios].sort((a, b) => (a.orden < b.orden ? -1 : a.orden > b.orden ? 1 : 0));
  for (const grupo of mediosOrdenados) {
    const monto = BigInt(grupo.importe_centavos);
    const medio = grupo.medio_pago_id ? mediosPorId.get(grupo.medio_pago_id) : undefined;
    const claveCanal = medio?.canal === 'salon' ? 'salon' : medio?.canal === 'delivery' ? 'delivery' : 'sin_asignar';
    const nombreCanal = claveCanal === 'salon' ? 'Salón' : claveCanal === 'delivery' ? 'Delivery y apps' : 'Sin asignar';
    const accCanal = porCanalMap.get(claveCanal);
    porCanalMap.set(claveCanal, { nombre: nombreCanal, total: (accCanal?.total ?? 0n) + monto });

    const nombreMedio = medio?.nombre.trim() || 'Sin medio';
    const claveMedio = nombreMedio.toLowerCase();
    const accMedio = porMedioMap.get(claveMedio);
    porMedioMap.set(claveMedio, { nombre: accMedio?.nombre ?? nombreMedio, total: (accMedio?.total ?? 0n) + monto });
  }

  const armarGrupos = (mapa: Map<string, { nombre: string; total: bigint }>): VentaPorGrupo[] => {
    const lista = [...mapa.entries()]
      .filter(([, v]) => v.total !== 0n)
      .sort((a, b) => (b[1].total > a[1].total ? 1 : b[1].total < a[1].total ? -1 : a[1].nombre.localeCompare(b[1].nombre, 'es')));
    const sumaPositiva = lista.reduce((acc, [, v]) => acc + (v.total > 0n ? v.total : 0n), 0n);
    return lista.map(([clave, v]) => ({
      clave,
      nombre: v.nombre,
      importe_centavos: v.total.toString(),
      porcentaje_decimas: sumaPositiva > 0n ? (porcentajeDecimas(v.total, sumaPositiva) ?? 0) : 0,
    }));
  };

  const franjasPorClave = new Map(resumen.franjas.map((f) => [f.clave, f]));
  const sumaFranjas = resumen.franjas.reduce((acc, f) => {
    const total = BigInt(f.importe_centavos);
    return acc + (total > 0n ? total : 0n);
  }, 0n);
  const porFranja: VentaPorFranja[] = [];
  for (const def of FRANJAS_HORARIAS) {
    const agg = franjasPorClave.get(def.clave);
    const total = agg ? BigInt(agg.importe_centavos) : 0n;
    const tickets = agg?.tickets ?? 0;
    if (def.clave === 'madrugada' && total === 0n && tickets === 0) continue;
    porFranja.push({
      clave: def.clave,
      etiqueta: def.etiqueta,
      rango: def.rango,
      importe_centavos: total.toString(),
      tickets,
      porcentaje_decimas: sumaFranjas > 0n ? (porcentajeDecimas(total, sumaFranjas) ?? 0) : 0,
    });
  }

  return {
    total_mes_centavos: actualTotal.toString(),
    total_mes_anterior_centavos: anteriorTotal.toString(),
    diferencia_centavos: (actualTotal - anteriorTotal).toString(),
    variacion_decimas: variacionDecimas(actualTotal, anteriorTotal),
    tickets_mes: actualTickets,
    tickets_mes_anterior: anteriorTickets,
    ticket_promedio_centavos: actualPromedio.toString(),
    ticket_promedio_anterior_centavos: anteriorPromedio.toString(),
    ticket_variacion_decimas: variacionDecimas(actualPromedio, anteriorPromedio),
    por_dia: porDia,
    promedio_diario_centavos: promedioDiario.toString(),
    mejor_dia: mejorDia,
    por_canal: armarGrupos(porCanalMap),
    por_medio_pago: armarGrupos(porMedioMap),
    por_franja: porFranja,
    tiene_horarios: resumen.tiene_horarios,
  };
}

function sumarTickets(filas: readonly FilaVentaFudoInicio[]): { total: bigint; tickets: number; promedio: bigint } {
  let total = 0n;
  const porVenta = new Map<string, bigint>();
  let sinIdIndex = 0;
  for (const fila of filas) {
    const monto = BigInt(fila.importe_neto_centavos);
    total += monto;
    const clave = fila.fudo_venta_id ?? `__sin_id_${sinIdIndex++}`;
    porVenta.set(clave, (porVenta.get(clave) ?? 0n) + monto);
  }
  let tickets = 0;
  let totalTicketsPositivos = 0n;
  for (const neto of porVenta.values()) {
    if (neto > 0n) {
      tickets += 1;
      totalTicketsPositivos += neto;
    }
  }
  const promedio = tickets > 0 ? dividirRedondeado(totalTicketsPositivos, BigInt(tickets)) : 0n;
  return { total, tickets, promedio };
}

export function calcularMetricasVentasInicio(
  mes: string,
  filasMes: readonly FilaVentaFudoInicio[],
  filasAnterior: readonly FilaVentaFudoInicio[],
): MetricasVentasInicio {
  const actual = sumarTickets(filasMes);
  const anterior = sumarTickets(filasAnterior);
  const diasMes = cantidadDiasDelMes(mes);

  const porDiaMap = new Map<number, bigint>();
  const porCanalMap = new Map<string, { nombre: string; total: bigint }>();
  const porMedioMap = new Map<string, { nombre: string; total: bigint }>();
  const porFranjaMap = new Map<ClaveFranja, { total: bigint; ventas: Map<string, bigint> }>();
  for (const f of FRANJAS_HORARIAS) {
    porFranjaMap.set(f.clave, { total: 0n, ventas: new Map() });
  }

  let tieneHorarios = false;
  let sinIdFranja = 0;

  for (const fila of filasMes) {
    const monto = BigInt(fila.importe_neto_centavos);
    const dia = parseInt(fila.fecha.slice(8, 10), 10);
    if (dia >= 1 && dia <= diasMes) {
      porDiaMap.set(dia, (porDiaMap.get(dia) ?? 0n) + monto);
    }

    const claveCanal = fila.canal === 'salon' ? 'salon' : fila.canal === 'delivery' ? 'delivery' : 'sin_asignar';
    const nombreCanal = claveCanal === 'salon' ? 'Salón' : claveCanal === 'delivery' ? 'Delivery y apps' : 'Sin asignar';
    const accCanal = porCanalMap.get(claveCanal);
    porCanalMap.set(claveCanal, { nombre: nombreCanal, total: (accCanal?.total ?? 0n) + monto });

    const nombreMedio = fila.medio_nombre?.trim() || 'Sin medio';
    const claveMedio = nombreMedio.toLowerCase();
    const accMedio = porMedioMap.get(claveMedio);
    porMedioMap.set(claveMedio, { nombre: accMedio?.nombre ?? nombreMedio, total: (accMedio?.total ?? 0n) + monto });

    if (fila.hora_venta !== null && fila.hora_venta >= 0 && fila.hora_venta <= 23) {
      tieneHorarios = true;
      const claveFranja = clasificarFranjaHoraria(fila.hora_venta);
      const acc = porFranjaMap.get(claveFranja)!;
      acc.total += monto;
      const ventaKey = fila.fudo_venta_id ?? `__f_${sinIdFranja++}`;
      acc.ventas.set(ventaKey, (acc.ventas.get(ventaKey) ?? 0n) + monto);
    }
  }

  const porDia: VentaPorDia[] = [];
  let mejorDia: VentaPorDia | null = null;
  let mejorMonto = 0n;
  for (let d = 1; d <= diasMes; d += 1) {
    const monto = porDiaMap.get(d) ?? 0n;
    const item: VentaPorDia = {
      dia: d,
      fecha: `${mes}-${String(d).padStart(2, '0')}`,
      importe_centavos: monto.toString(),
    };
    porDia.push(item);
    if (monto > mejorMonto) {
      mejorMonto = monto;
      mejorDia = item;
    }
  }

  const promedioDiario = actual.total !== 0n ? dividirRedondeado(actual.total, BigInt(diasMes)) : 0n;

  const armarGrupos = (mapa: Map<string, { nombre: string; total: bigint }>): VentaPorGrupo[] => {
    const lista = [...mapa.entries()]
      .filter(([, v]) => v.total !== 0n)
      .sort((a, b) => (b[1].total > a[1].total ? 1 : b[1].total < a[1].total ? -1 : a[1].nombre.localeCompare(b[1].nombre, 'es')));
    const sumaPositiva = lista.reduce((acc, [, v]) => acc + (v.total > 0n ? v.total : 0n), 0n);
    return lista.map(([clave, v]) => ({
      clave,
      nombre: v.nombre,
      importe_centavos: v.total.toString(),
      porcentaje_decimas: sumaPositiva > 0n ? (porcentajeDecimas(v.total, sumaPositiva) ?? 0) : 0,
    }));
  };

  const sumaFranjas = [...porFranjaMap.values()].reduce((acc, v) => acc + (v.total > 0n ? v.total : 0n), 0n);
  const porFranja: VentaPorFranja[] = [];
  for (const def of FRANJAS_HORARIAS) {
    const acc = porFranjaMap.get(def.clave)!;
    let ticketsFranja = 0;
    for (const neto of acc.ventas.values()) {
      if (neto > 0n) ticketsFranja += 1;
    }
    if (def.clave === 'madrugada' && acc.total === 0n && ticketsFranja === 0) continue;
    porFranja.push({
      clave: def.clave,
      etiqueta: def.etiqueta,
      rango: def.rango,
      importe_centavos: acc.total.toString(),
      tickets: ticketsFranja,
      porcentaje_decimas: sumaFranjas > 0n ? (porcentajeDecimas(acc.total, sumaFranjas) ?? 0) : 0,
    });
  }

  return {
    total_mes_centavos: actual.total.toString(),
    total_mes_anterior_centavos: anterior.total.toString(),
    diferencia_centavos: (actual.total - anterior.total).toString(),
    variacion_decimas: variacionDecimas(actual.total, anterior.total),
    tickets_mes: actual.tickets,
    tickets_mes_anterior: anterior.tickets,
    ticket_promedio_centavos: actual.promedio.toString(),
    ticket_promedio_anterior_centavos: anterior.promedio.toString(),
    ticket_variacion_decimas: variacionDecimas(actual.promedio, anterior.promedio),
    por_dia: porDia,
    promedio_diario_centavos: promedioDiario.toString(),
    mejor_dia: mejorDia,
    por_canal: armarGrupos(porCanalMap),
    por_medio_pago: armarGrupos(porMedioMap),
    por_franja: porFranja,
    tiene_horarios: tieneHorarios,
  };
}

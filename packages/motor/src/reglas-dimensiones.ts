import { sql } from '@finperz/db';

// EERR 6c (#271): una sola regla para el aviso de Resultado y para el Libro diario.
export const RENGLON_MERCADERIA = 'cmv_mercaderia' as const;
export const RENGLONES_VENTA = ['ventas_salon', 'ventas_delivery', 'descuentos_apps'] as const;
export const RENGLONES_DE_SUCURSAL = [...RENGLONES_VENTA, 'comisiones_venta', RENGLON_MERCADERIA] as const;
const VENTAS = new Set<string>(RENGLONES_VENTA);
const DE_SUCURSAL = new Set<string>(RENGLONES_DE_SUCURSAL);

export const esRenglonVenta = (renglon: string | null) => VENTAS.has(renglon ?? '');
export const esVentaSinTurno = (renglon: string | null, turnoId: string | null, hayTurnos: boolean) =>
  hayTurnos && VENTAS.has(renglon ?? '') && turnoId === null;
export function faltaAsignarSucursal(
  renglon: string | null, sucursalId: string | null, comun: boolean, sucursalesActivas: number,
) {
  return sucursalesActivas > 1 && sucursalId === null && DE_SUCURSAL.has(renglon ?? '')
    && !(renglon === RENGLON_MERCADERIA && comun);
}

const lista = (valores: readonly string[]) => sql.join(valores.map((valor) => sql`${valor}`), sql`, `);
const condicionPeriodo = sql`pc.libro_id = a.libro_id and date_trunc('month', pc.mes) = date_trunc('month', a.fecha)
  and pc.aprobado_por is not null`;
const activasDelMes = sql<number>`case when exists (select 1 from public.periodos pc where ${condicionPeriodo}) then coalesce((
    select count(*)::int from public.periodos pc,
      lateral jsonb_array_elements(coalesce(pc.dimensiones_cierre->'sucursales', '[]'::jsonb)) s
    where ${condicionPeriodo} and coalesce((s->>'activa')::boolean, false)
  ), 0)
  else (select count(*)::int from public.sucursales s where s.libro_id = a.libro_id and s.activa) end`;
const tieneTurnosDelMes = sql<boolean>`case when exists (select 1 from public.periodos pc where ${condicionPeriodo}) then coalesce((
    select jsonb_array_length(coalesce(pc.dimensiones_cierre->'turnos', '[]'::jsonb)) > 0
    from public.periodos pc where ${condicionPeriodo}
  ), false)
  else exists (select 1 from public.turnos t where t.libro_id = a.libro_id) end`;

// El orden importa: primero las condiciones baratas en memoria y al final las subconsultas correlacionadas.
// En Resultado, un asiento y su reversa del mismo mes ya salen solos por el neto del grupo (efecto cero).
export const sinReversaDelMismoMes = sql`(
  not exists (
    select 1 from public.asientos rev
    where rev.libro_id = a.libro_id
      and rev.revierte_a = a.id
      and date_trunc('month', rev.fecha) = date_trunc('month', a.fecha)
  )
  and (a.revierte_a is null or not exists (
    select 1 from public.asientos orig
    where orig.libro_id = a.libro_id
      and orig.id = a.revierte_a
      and date_trunc('month', orig.fecha) = date_trunc('month', a.fecha)
  ))
)`;

// Réplica SQL de las reglas de arriba para filtros y marcas; espera los alias a (asiento), c (cuenta) y d (dimensiones).
export const expresionFaltaAsignarSucursal = sql<boolean>`coalesce((
  c.renglon_resultado is not null
  and d.sucursal_id is null
  and c.renglon_resultado in (${lista(RENGLONES_DE_SUCURSAL)})
  and not (c.renglon_resultado = ${RENGLON_MERCADERIA} and coalesce(d.comun_confirmado, false))
  and ${activasDelMes} > 1
  and ${sinReversaDelMismoMes}
), false)`;
export const expresionVentaSinTurno = sql<boolean>`coalesce((
  c.renglon_resultado is not null
  and d.turno_id is null
  and c.renglon_resultado in (${lista(RENGLONES_VENTA)})
  and ${tieneTurnosDelMes}
  and ${sinReversaDelMismoMes}
), false)`;

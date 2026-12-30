import { comoUsuario, sql } from '@finperz/db';
import { z } from 'zod';

import type { ActorOperacion } from './auth';
import { ErrorOperacion } from './errores';
import { validarEntrada } from './validacion';

export const ITEMS_MENU_OCULTABLES = [
  'resumen',
  'cajas', 'bancos', 'plataformas-cobro', 'plataformas-venta', 'deliverys',
  'cheques-propios', 'cheques-terceros',
  'clientes', 'proveedores', 'compras', 'arqueo', 'financieros-varios',
  'pos',
  'productos-reventa', 'productos-fabricacion',
  'diario', 'mayor', 'resultado',
  'fudo', 'importar-planilla', 'imp-bancos',
  'ia', 'agentes',
] as const;

export const ITEMS_MENU_RESERVADOS = [
  'inicio', 'bandeja', 'cierre', 'medios-pago', 'propinas', 'plan-cuentas', 'sucursales-turnos', 'inicio-libro', 'personalizar-menu',
  'reiniciar-empresa',
] as const;

export type ItemMenuOcultable = (typeof ITEMS_MENU_OCULTABLES)[number];

export const datosGuardarMenuEmpresa = z.strictObject({
  libro_id: z.uuid(),
  items_ocultos: z.array(z.string().trim().min(1).max(80)).max(100),
});

// Saldo en la moneda base del libro, con signo debe − haber (negativo en pasivos).
export type UsoItemMenu = Readonly<{
  saldo_centavos: string;
  cantidad_movimientos: number;
  tiene_datos: boolean;
}>;

export type MenuEmpresa = Readonly<{
  libro_id: string;
  items_ocultos: string[];
  uso_por_item: Record<ItemMenuOcultable, UsoItemMenu>;
}>;

export type RespuestaMenuEmpresa = Readonly<{
  libro_id: string;
  items_ocultos: string[];
}>;

const itemUuid = z.uuid();

// Una sola consulta: ocultos del libro, conteos de uso y saldos/movimientos de Mis tenencias.
export function consultarMenuEmpresa(usuario: ActorOperacion, libro: string): Promise<MenuEmpresa> {
  const libroId = validarEntrada(itemUuid, libro, 'libro_id');
  return comoUsuario(usuario, async (tx) => {
    const { rows: [fila] } = await sql<{
      items_ocultos: string[] | null;
      asientos: number;
      arqueos: number;
      fudo: number;
      planilla: number;
      financieros: number;
      pagos_socios: number;
      tenencias: Record<string, { saldo_centavos: string; cantidad_movimientos: number }> | null;
    }>`
      with libro as (
        select l.id from public.libros l
        where l.id = ${libroId}::uuid and public.tiene_permiso(l.sujeto_id, 'ver')
      ), ocultos as (
        select coalesce((select me.items_ocultos from public.menu_empresa me
          where me.libro_id = (select id from libro)), '{}'::text[]) as items
      ), conteos as (
        select
          (select count(*)::int from public.asientos a
            where a.libro_id = (select id from libro) and a.tipo <> 'apertura'
              and not exists (select 1 from public.asientos o where o.id = a.revierte_a and o.tipo = 'apertura')) as asientos,
          (select count(*)::int from public.arqueos_caja r
            where r.libro_id = (select id from libro)) as arqueos,
          (select count(*)::int from public.propuestas p
            join public.importaciones i on i.id = p.importacion_id
            where p.libro_id = (select id from libro) and not p.descartada
              and i.formato in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja')) as fudo,
          (select count(*)::int from public.propuestas p
            join public.importaciones i on i.id = p.importacion_id
            where p.libro_id = (select id from libro) and not p.descartada
              and i.formato = 'planilla_generica') as planilla,
          (select count(*)::int
            from public.cuentas ca
            join public.renglones ra on ra.cuenta_id = ca.id
            join public.asientos a on a.id = ra.asiento_id
            where ca.libro_id = (select id from libro) and ca.rol = 'caja_admin'
              and a.libro_id = (select id from libro) and a.revierte_a is null
              and not exists (select 1 from public.asientos rv where rv.revierte_a = a.id)
              and (select count(*) from public.renglones r where r.asiento_id = a.id) = 2
              and exists (select 1 from public.renglones r join public.cuentas c on c.id = r.cuenta_id
                where r.asiento_id = a.id and c.rol = 'caja')) as financieros,
          (select count(*)::int from public.asientos a
            join public.libros l on l.id = a.libro_id
            where a.libro_id = (select id from libro) and a.revierte_a is null
              and not exists (select 1 from public.asientos rv where rv.revierte_a = a.id)
              and (select count(*) from public.renglones rr where rr.asiento_id = a.id) = 2
              and (
                exists (select 1 from public.auditoria au
                  where au.sujeto_id = l.sujeto_id and au.accion = 'registrar_pago_socio'
                    and au.detalle->>'libro_id' = a.libro_id::text and au.detalle->>'asiento_id' = a.id::text)
                or (not public.es_dueno(l.sujeto_id)
                  and exists (select 1 from public.renglones rh join public.cuentas ch on ch.id = rh.cuenta_id
                    left join public.cuentas ph on ph.id = ch.padre_id
                    where rh.asiento_id = a.id and rh.haber > 0
                      and (ch.rol = 'capital' or ph.rol in ('socios', 'cuentas_particulares')))
                  and exists (select 1 from public.renglones rd join public.cuentas cd on cd.id = rd.cuenta_id
                    where rd.asiento_id = a.id and rd.debe > 0
                      and (cd.tipo in ('egreso', 'pasivo') or cd.rol = 'caja_admin')))
              )) as pagos_socios
      ), tenencias as (
        select coalesce(jsonb_object_agg(t.clave, jsonb_build_object(
          'saldo_centavos', t.saldo::text, 'cantidad_movimientos', t.movimientos)), '{}'::jsonb) as por_item
        from (
          select v.clave, coalesce(sum(r.debe - r.haber), 0)::bigint as saldo,
            count(r.id)::int as movimientos
          from (values
            ('cajas', 'rol', 'caja'),
            ('cajas', 'rol', 'caja_admin'),
            ('bancos', 'tipo', 'bancos'),
            ('plataformas-cobro', 'tipo', 'billetera_mp'),
            ('plataformas-cobro', 'tipo', 'pasarela_cobro'),
            ('plataformas-venta', 'tipo', 'ecommerce'),
            ('deliverys', 'tipo', 'plataforma_delivery'),
            ('cheques-propios', 'tipo', 'cheques_emitidos'),
            ('cheques-terceros', 'tipo', 'cheques_cartera'),
            ('clientes', 'tipo', 'cc_clientes'),
            ('proveedores', 'tipo', 'proveedores')
          ) as v(clave, clase, valor)
          join libro l on true
          left join public.cuentas c on c.libro_id = l.id and c.activa
            and ((v.clase = 'rol' and c.rol = v.valor) or (v.clase = 'tipo' and c.tipo_cuenta = v.valor))
          left join public.renglones r on r.cuenta_id = c.id
          group by v.clave
        ) as t
      )
      select o.items as items_ocultos, c.asientos, c.arqueos, c.fudo, c.planilla, c.financieros, c.pagos_socios, t.por_item as tenencias
      from libro l, ocultos o, conteos c, tenencias t
    `.execute(tx);
    if (!fila) throw new ErrorOperacion('no_encontrado', 'No se encontró el libro.');

    const tenencias = fila.tenencias ?? {};
    const uso = {} as Record<ItemMenuOcultable, UsoItemMenu>;
    const desdeConteo = (cantidad: number): UsoItemMenu => ({
      saldo_centavos: '0', cantidad_movimientos: cantidad, tiene_datos: cantidad > 0,
    });
    for (const clave of ITEMS_MENU_OCULTABLES) {
      if (clave in tenencias) {
        const datos = tenencias[clave];
        uso[clave] = {
          saldo_centavos: datos.saldo_centavos,
          cantidad_movimientos: datos.cantidad_movimientos,
          tiene_datos: datos.cantidad_movimientos > 0 || BigInt(datos.saldo_centavos) !== 0n,
        };
      } else if (clave === 'diario' || clave === 'mayor' || clave === 'resultado') {
        uso[clave] = desdeConteo(fila.asientos);
      } else if (clave === 'arqueo') {
        uso[clave] = desdeConteo(fila.arqueos);
      } else if (clave === 'fudo') {
        uso[clave] = desdeConteo(fila.fudo);
      } else if (clave === 'importar-planilla') {
        uso[clave] = desdeConteo(fila.planilla);
      } else if (clave === 'financieros-varios') {
        uso[clave] = desdeConteo(fila.financieros + fila.pagos_socios);
      } else {
        uso[clave] = desdeConteo(0);
      }
    }
    const ocultosValidos = (fila.items_ocultos ?? []).filter((clave): clave is ItemMenuOcultable =>
      (ITEMS_MENU_OCULTABLES as readonly string[]).includes(clave));
    return { libro_id: libroId, items_ocultos: ocultosValidos, uso_por_item: uso };
  });
}

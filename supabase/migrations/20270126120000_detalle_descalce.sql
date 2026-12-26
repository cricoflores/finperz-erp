-- #400-B · «Detalle» del estado 4 en «Mis finanzas»: sumandos por cuenta para la diferencia que no se corrige sola.
-- La huella y todo lo demás de descalces_del_titular quedan iguales; los importes van en centavos como texto (G6).

create or replace function finperz_privado.descalces_del_titular(p_libro uuid)
returns jsonb language sql stable set search_path = '' as $$
  with apertura as (
    select a.id from public.asientos a
    where a.libro_id = p_libro and a.tipo in ('apertura', 'complemento_apertura')
      and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)
  ), espejos as (
    select e.rol, e.cuenta, e.saldo, e.esperado, e.esperado - e.saldo as diferencia,
      finperz_privado.fecha_ajuste_espejo(e.cuenta, e.rol) as fecha,
      (select coalesce(sum(case e.rol when 'deudas_con_negocios' then r.debe - r.haber else r.haber - r.debe end), 0)::bigint
        from public.renglones r join public.cuentas c on c.id = r.cuenta_id
        where r.asiento_id in (select id from apertura) and c.rol = case e.rol when 'inversion_negocios' then 'capital'
          when 'prestamos_a_negocios' then 'deudas_socios' else 'socios' end) as abierto,
      propios.iniciales, propios.a_mano, propios.manual_personal_centavos,
      manual_neg.manual_negocio_centavos, manual_neg.manual_negocio_cantidad,
      ops.entradas_centavos, ops.devoluciones_centavos, ops.pendientes_centavos,
      -- Sin cuenta espejo, `espejo_sin_entrar` dice solo si el Capital del negocio no tiene nada fuera de la apertura y las vinculadas.
      finperz_privado.espejo_sin_entrar(p_libro, null, 'inversion_negocios') as capital_limpio
    from finperz_privado.espejos_del_negocio(p_libro, array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios']) e,
      -- El motivo lo puede escribir cualquiera: lo que no creó el sistema es una carga a mano.
      lateral (select count(*) filter (where x.del_sistema) as iniciales, count(*) filter (where not x.del_sistema) as a_mano,
          coalesce(sum(case when not x.del_sistema then x.aporte_a_saldo else 0 end), 0)::bigint as manual_personal_centavos
        from (select finperz_privado.es_asiento_sistema_espejo(a, (e.cuenta).negocio_id, e.rol) as del_sistema,
            (select coalesce(sum(case (e.cuenta).naturaleza when 'deudora' then r.debe - r.haber else r.haber - r.debe end), 0)::bigint
              from public.renglones r where r.asiento_id = a.id and r.cuenta_id = (e.cuenta).id) as aporte_a_saldo
          from public.asientos a
          where a.id in (select asiento_id from public.renglones where cuenta_id = (e.cuenta).id)
            and a.operacion_id is null and a.revierte_a is null
            and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)) x) propios,
      lateral (select coalesce(sum(case e.rol when 'deudas_con_negocios' then r.debe - r.haber else r.haber - r.debe end), 0)::bigint as manual_negocio_centavos,
          count(distinct a.id) as manual_negocio_cantidad
        from public.renglones r join public.asientos a on a.id = r.asiento_id
        where r.cuenta_id = (finperz_privado.cuenta_por_rol(p_libro, case e.rol when 'inversion_negocios' then 'capital'
            when 'prestamos_a_negocios' then 'deudas_socios' else 'socios' end)).id
          and a.operacion_id is null and a.revierte_a is null and a.tipo not in ('apertura', 'complemento_apertura')
          and a.actor_tipo <> 'proceso'
          and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)) manual_neg,
      lateral (select
          coalesce(sum(case when (e.rol = 'inversion_negocios' and ov.tipo = 'aporte')
              or (e.rol = 'prestamos_a_negocios' and ov.tipo = 'prestamo_a_negocio')
              or (e.rol = 'deudas_con_negocios' and ov.tipo = 'prestamo_de_negocio') then ov.monto_total_centavos else 0 end), 0)::bigint as entradas_centavos,
          coalesce(sum(case when e.rol = 'inversion_negocios' and ov.tipo = 'retiro' and ov.estado_espejo in ('completo', 'incluida_en_apertura') then ov.monto_devolucion_centavos
              when e.rol = 'prestamos_a_negocios' and ov.tipo = 'devolucion_prestamo_a_negocio' then ov.monto_total_centavos
              when e.rol = 'deudas_con_negocios' and ov.tipo = 'devolucion_prestamo_de_negocio' then ov.monto_total_centavos
              else 0 end), 0)::bigint as devoluciones_centavos,
          coalesce(sum(case when ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal') then
              case when e.rol = 'inversion_negocios' and ov.tipo = 'aporte' then ov.monto_total_centavos
                when e.rol = 'prestamos_a_negocios' and ov.tipo = 'prestamo_a_negocio' then ov.monto_total_centavos
                when e.rol = 'prestamos_a_negocios' and ov.tipo = 'devolucion_prestamo_a_negocio' then -ov.monto_total_centavos
                when e.rol = 'deudas_con_negocios' and ov.tipo = 'prestamo_de_negocio' then ov.monto_total_centavos
                when e.rol = 'deudas_con_negocios' and ov.tipo = 'devolucion_prestamo_de_negocio' then -ov.monto_total_centavos
                else 0 end else 0 end), 0)::bigint as pendientes_centavos
        from public.operaciones_vinculadas ov
        where ov.negocio_libro_id = p_libro
          and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)) ops
    where e.saldo <> e.esperado
  ), causas as (
    select e.*, row_number() over (order by array_position(array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios'], e.rol)) as orden,
      case when e.abierto > 0 and e.diferencia = e.abierto and e.iniciales = 0 then 'A'
        when e.rol = 'inversion_negocios' and e.abierto < 0 and e.a_mano = 0 and e.capital_limpio
          and (e.diferencia = -e.abierto or (e.iniciales = 0 and e.diferencia > 0 and e.diferencia < -e.abierto)) then 'B'
        else 'C' end as causa
    from espejos e
  )
  select jsonb_build_object(
    'libro_id', p_libro,
    'puede_corregir', coalesce(bool_and(causa <> 'C'), false),
    'mensaje', case when count(*) = 0 then '«Mis finanzas» ya coincide con este negocio.'
      when bool_or(causa = 'C') then 'No se puede corregir desde acá: hay una diferencia sin explicación. '
        || string_agg(format('«%s»: hoy $ %s, se esperaba $ %s%s.', (cuenta).nombre, finperz_privado.formato_pesos_ar(saldo),
          finperz_privado.formato_pesos_ar(esperado), case causa when 'C' then ' (sin explicación)' else '' end), ' ' order by orden)
        || ' Revisá los movimientos de esas cuentas en los dos libros.'
      else 'Revisá los importes y la fecha antes de confirmar.' end,
    'cuentas', coalesce(jsonb_agg(jsonb_build_object('rol', rol,
      'concepto', case rol when 'inversion_negocios' then 'inversión' when 'prestamos_a_negocios' then 'préstamo' else 'deuda' end,
      'cuenta', (cuenta).nombre, 'antes_centavos', saldo::text, 'despues_centavos', esperado::text,
      'diferencia_centavos', diferencia::text, 'fecha', fecha, 'causa', causa, 'se_puede_corregir', causa <> 'C',
      'detalle', jsonb_build_object(
        'apertura_centavos', (case rol when 'inversion_negocios' then greatest(abierto, 0) else abierto end)::text,
        'entradas_centavos', entradas_centavos::text,
        'devoluciones_centavos', devoluciones_centavos::text,
        'pendientes_centavos', pendientes_centavos::text,
        'manual_negocio_centavos', manual_negocio_centavos::text,
        'manual_negocio_cantidad', manual_negocio_cantidad,
        'manual_personal_centavos', manual_personal_centavos::text,
        'manual_personal_cantidad', a_mano)) order by orden), '[]'),
    'huella', encode(sha256(convert_to(jsonb_build_array(p_libro, (select jsonb_agg(id order by id) from apertura),
      jsonb_agg(jsonb_build_array((cuenta).id, saldo, esperado, fecha, causa) order by orden))::text, 'UTF8')), 'hex'))
  from causas;
$$;

revoke all on function finperz_privado.descalces_del_titular(uuid) from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

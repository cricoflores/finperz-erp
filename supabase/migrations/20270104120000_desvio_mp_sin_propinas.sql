-- #355 · consultar_desvio_mp: Fudo sin propinas, Delivery aparte y propinas de MP solo como dato.
create or replace function public.consultar_desvio_mp(p_libro uuid, p_mes date, p_billetera uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_libro public.libros; v_desde date; v_hasta date; v_tol bigint; v_dia record; v_total_fudo bigint; v_dif bigint;
  v_resumen_en timestamptz; v_total_arqueos integer; v_validos integer; v_dif_caja bigint; v_arqueos jsonb;
  v_resultado text; v_mensaje text; v_monto bigint; v_nota text; v_detalle jsonb;
  v_avisos jsonb := '[]'::jsonb; v_sin_aviso jsonb := '[]'::jsonb; v_cuenta_delivery uuid;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  if p_mes is null or extract(day from p_mes) <> 1 then raise invalid_parameter_value; end if;
  if p_billetera is not null and not exists (select 1 from public.billeteras_mp b where b.id = p_billetera and b.libro_id = p_libro) then raise no_data_found; end if;
  v_desde := p_mes; v_hasta := (p_mes + interval '1 month')::date - 1; v_tol := v_libro.tolerancia_desvio_mp_centavos;
  select c.id into v_cuenta_delivery from public.cuentas c where c.libro_id = p_libro and c.rol = 'mp_delivery_a_acreditar';

  for v_dia in
    with canales as (
      select b.id, b.nombre, 'mp'::text as canal, b.cuenta_acreditar_id from public.billeteras_mp b
      where b.libro_id = p_libro and (p_billetera is null or b.id = p_billetera)
      union all
      select c.id, c.nombre, 'delivery'::text as canal, c.id as cuenta_acreditar_id from public.cuentas c
      where p_billetera is null and v_cuenta_delivery is not null and c.id = v_cuenta_delivery
    ),
    fudo_dias as (select distinct p.fecha from public.propuestas p where p.libro_id = p_libro and p.fecha between v_desde and v_hasta
      and p.fudo_tipo in ('venta', 'anulacion') and not p.descartada),
    fudo_cobertura as (select p.importacion_id, min(p.fecha) as desde, max(p.fecha) as hasta from public.propuestas p
      where p.libro_id = p_libro and p.fudo_tipo in ('venta', 'anulacion') and not p.descartada group by p.importacion_id),
    mp_filas as (
      select v.billetera_mp_id, v.importacion_id, v.aprobada_en, v.bruto_centavos, v.devuelto_centavos, v.contracargo_id,
        d.dia as dia,
        (nullif(btrim(v.marketplace), '') is not null) as marketplace_informado,
        case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI' and v_cuenta_delivery is not null then v_cuenta_delivery else v.billetera_mp_id end as clave
      from public.ventas_pasarela v
      cross join lateral (select (v.creada_en at time zone 'America/Argentina/Buenos_Aires')::date as dia) d
      join public.importaciones i on i.id = v.importacion_id and i.libro_id = p_libro
      where v.libro_id = p_libro and v.pasarela = 'mercado_pago'
        and not exists (select 1 from public.periodos pe where pe.libro_id = p_libro
          and pe.mes = date_trunc('month', d.dia::timestamp)::date
          and pe.aprobado_en is not null and i.importado_en > pe.aprobado_en)
    ),
    delivery_cobertura as (select f.importacion_id, min(f.dia) as desde, max(f.dia) as hasta from mp_filas f group by f.importacion_id
      having bool_or(f.marketplace_informado)),
    mp as (
      select f.clave, f.dia as fecha,
        coalesce(sum(f.bruto_centavos) filter (where f.aprobada_en is not null), 0)::bigint as bruto,
        coalesce(sum(f.devuelto_centavos) filter (where f.aprobada_en is not null), 0)::bigint as devuelto,
        coalesce(jsonb_agg(distinct f.contracargo_id) filter (where f.contracargo_id is not null), '[]'::jsonb) as contracargos
      from mp_filas f join canales b on b.id = f.clave where f.dia between v_desde and v_hasta group by 1, 2
    ),
    mp_cobertura as (
      select b.id as clave, f.importacion_id, min(f.dia) as desde, max(f.dia) as hasta
      from mp_filas f join canales b on b.canal = 'mp' and b.id = f.billetera_mp_id group by 1, 2
      union all
      select b.id, dc.importacion_id, dc.desde, dc.hasta from canales b join delivery_cobertura dc on b.canal = 'delivery'
    ),
    mp_propinas as (
      select case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI' and v_cuenta_delivery is not null then v_cuenta_delivery else m.billetera_mp_id end as clave,
        m.fecha, sum(m.monto_neto_centavos)::bigint as importe
      from public.movimientos_mp m
      join public.propuestas p on p.id = m.propuesta_id and p.libro_id = p_libro
      left join public.ventas_pasarela v on v.id = m.venta_pasarela_id and v.libro_id = p_libro
      where m.libro_id = p_libro and p.fudo_tipo = 'propina_mp' and not p.descartada and m.fecha between v_desde and v_hasta
      group by 1, 2
    ),
    fudo as (
      select b.id as clave, p.fecha,
        sum(case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -1 else 1 end * p.importe)::bigint as importe,
        sum(case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -1 else 1 end * coalesce(p.fudo_propina, 0))::bigint as propinas
      from public.propuestas p
      join public.medios_pago m on m.id = p.medio_pago_id
      join canales b on m.tipo_destino = 'cuenta' and m.cuenta_id = b.cuenta_acreditar_id
      where p.libro_id = p_libro and p.fecha between v_desde and v_hasta and p.fudo_tipo in ('venta', 'anulacion') and not p.descartada
        and (b.canal = 'mp' or exists (select 1 from delivery_cobertura dc where p.fecha between dc.desde and dc.hasta))
      group by 1, 2
    ),
    dias as (select clave, fecha from fudo union select clave, fecha from mp)
    select c.id as billetera_id, c.nombre as billetera, c.canal, d.fecha, coalesce(f.importe, 0)::bigint as fudo_importe,
      coalesce(f.propinas, 0)::bigint as fudo_propinas, coalesce(pm.importe, 0)::bigint as propinas_mp, coalesce(m.bruto, 0)::bigint as mp_bruto,
      coalesce(m.devuelto, 0)::bigint as devuelto, coalesce(m.contracargos, '[]'::jsonb) as contracargos,
      exists (select 1 from fudo_dias fd where fd.fecha = d.fecha) as hay_fudo,
      exists (select 1 from fudo_cobertura fc where d.fecha between fc.desde and fc.hasta) as fudo_cubierto,
      exists (select 1 from mp_cobertura co where co.clave = c.id and d.fecha between co.desde and co.hasta) as hay_mp,
      exists (select 1 from mp_filas mf where mf.clave = c.id and mf.dia = d.fecha) as hay_pagos_mp
    from dias d join canales c on c.id = d.clave
    left join fudo f on f.clave = d.clave and f.fecha = d.fecha left join mp m on m.clave = d.clave and m.fecha = d.fecha
    left join mp_propinas pm on pm.clave = c.id and pm.fecha = d.fecha order by d.fecha, c.nombre, c.id
  loop
    v_total_fudo := v_dia.fudo_importe;
    v_dif := v_total_fudo - v_dia.mp_bruto;
    v_nota := null; v_dif_caja := null; v_arqueos := '[]'::jsonb; v_resultado := null;

    if not (v_dia.hay_fudo and v_dia.hay_mp) then
      if (v_dia.hay_fudo and v_total_fudo = 0) or (v_dia.hay_mp and v_dia.mp_bruto = 0) then continue; end if;
      if v_dia.hay_mp and not v_dia.hay_fudo and v_dia.fudo_cubierto then
        v_resultado := null; -- Fudo importado cubre el día y no tuvo ventas: vale cero.
      else
        v_resultado := 'esperando_importacion';
        if v_dia.hay_fudo then
          v_monto := v_total_fudo;
          v_mensaje := format('Esperando importación: Fudo registra %s cobrados con %s y falta el reporte de ventas de Mercado Pago de ese día.', finperz_privado.pesos_texto(v_total_fudo), v_dia.billetera);
        else
          v_monto := v_dia.mp_bruto;
          v_mensaje := format('Esperando importación: el reporte de ventas de %s trae %s y falta la importación de Fudo de ese día.', v_dia.billetera, finperz_privado.pesos_texto(v_dia.mp_bruto));
        end if;
      end if;
    end if;

    if v_resultado is null then
      if abs(v_dif) <= v_tol then
        v_resultado := 'sin_aviso';
      else
        -- Resumen Fudo del día: el último asiento resumen confirmado de sus ventas y anulaciones.
        select max(a.registrado_en) into v_resumen_en
          from public.propuestas p join public.asientos a on a.id = p.asiento_id
          where p.libro_id = p_libro and p.fecha = v_dia.fecha and p.fudo_tipo in ('venta', 'anulacion');
        with arq as (
          select q.id, q.diferencia_centavos, q.registrado_en,
            (v_resumen_en is not null and q.registrado_en > v_resumen_en) as valido
          from public.arqueos_caja q where q.libro_id = p_libro and q.fecha = v_dia.fecha
        )
        select count(*)::integer, count(*) filter (where valido)::integer,
          sum(diferencia_centavos) filter (where valido)::bigint,
          coalesce(jsonb_agg(jsonb_build_object(
            'arqueo_id', id, 'diferencia_centavos', diferencia_centavos::text,
            'registrado_en', registrado_en, 'posterior_al_resumen', valido) order by registrado_en, id), '[]'::jsonb)
          into v_total_arqueos, v_validos, v_dif_caja, v_arqueos from arq;

        v_monto := abs(v_dif);
        if not v_dia.hay_pagos_mp then
          v_resultado := 'desvio_mp_sin_pagos_en_reporte';
          v_mensaje := format('Desvío Mercado Pago de %s en %s: el reporte importado cubre el día pero no trae pagos de Mercado Pago de ese día.', finperz_privado.pesos_texto(v_monto), v_dia.billetera);
        elsif v_total_arqueos = 0 then
          v_resultado := 'desvio_mp_sin_arqueo';
          v_mensaje := format('Desvío Mercado Pago de %s en %s, sin arqueo para cruzar.', finperz_privado.pesos_texto(v_monto), v_dia.billetera);
        elsif v_validos = 0 then
          v_resultado := 'desvio_mp_arqueo_anterior';
          if v_resumen_en is null then
            v_mensaje := format('Desvío Mercado Pago de %s en %s: sin resumen todavía. El arqueo del día no sirve para cruzar hasta que se confirme el resumen Fudo.', finperz_privado.pesos_texto(v_monto), v_dia.billetera);
          else
            v_mensaje := format('Desvío Mercado Pago de %s en %s: el arqueo del día se registró antes del resumen Fudo y no sirve para cruzar.', finperz_privado.pesos_texto(v_monto), v_dia.billetera);
          end if;
        elsif v_dif > 0 and v_dif_caja > 0 and abs(v_dif - v_dif_caja) <= v_tol then
          v_resultado := 'posible_cruce_efectivo_como_mp';
          v_mensaje := format('Posible medio cruzado: efectivo cargado como Mercado Pago (%s) por %s. Sobra efectivo en el arqueo por %s.', v_dia.billetera, finperz_privado.pesos_texto(v_monto), finperz_privado.pesos_texto(v_dif_caja));
        elsif v_dif < 0 and v_dif_caja < 0 and abs(v_dif - v_dif_caja) <= v_tol then
          v_resultado := 'posible_cruce_mp_como_efectivo';
          v_mensaje := format('Posible medio cruzado: Mercado Pago (%s) cargado como efectivo por %s. Falta efectivo en el arqueo por %s.', v_dia.billetera, finperz_privado.pesos_texto(v_monto), finperz_privado.pesos_texto(abs(v_dif_caja)));
        else
          v_resultado := 'desvio_mp';
          v_mensaje := format('Desvío Mercado Pago de %s en %s. La diferencia de caja (%s) no lo explica.', finperz_privado.pesos_texto(v_monto), v_dia.billetera, finperz_privado.pesos_texto(v_dif_caja));
        end if;
      end if;
    end if;

    if v_dia.devuelto > 0 and abs(abs(v_dif) - v_dia.devuelto) <= v_tol then v_nota := 'La diferencia del día es igual a las devoluciones de Mercado Pago.'; end if;

    v_detalle := jsonb_build_object(
      'total_fudo_centavos', v_total_fudo::text, 'propinas_fudo_centavos', v_dia.fudo_propinas::text,
      'propinas_mp_centavos', v_dia.propinas_mp::text, 'total_mp_centavos', v_dia.mp_bruto::text,
      'diferencia_centavos', v_dif::text, 'devoluciones_centavos', v_dia.devuelto::text,
      'contracargos', v_dia.contracargos, 'diferencia_caja_centavos', v_dif_caja::text, 'arqueos', v_arqueos,
      'hay_fudo', v_dia.hay_fudo, 'hay_reporte_mp', v_dia.hay_mp, 'hay_pagos_mp', v_dia.hay_pagos_mp,
      'canal', v_dia.canal, 'nota', v_nota,
      'lineas', jsonb_build_array(
        format('Total Fudo: %s', finperz_privado.pesos_texto(v_total_fudo)),
        format('Propinas Fudo en MP: %s', finperz_privado.pesos_texto(v_dia.fudo_propinas)),
        format('Propinas MP detectadas: %s', finperz_privado.pesos_texto(v_dia.propinas_mp)),
        format('Total MP: %s', finperz_privado.pesos_texto(v_dia.mp_bruto)),
        format('Devoluciones: %s', finperz_privado.pesos_texto(v_dia.devuelto)),
        format('Contracargos: %s', jsonb_array_length(v_dia.contracargos))));

    if v_resultado = 'sin_aviso' then
      v_sin_aviso := v_sin_aviso || jsonb_build_array(jsonb_build_object(
        'fecha', v_dia.fecha::text, 'billetera_id', v_dia.billetera_id, 'billetera', v_dia.billetera, 'canal', v_dia.canal, 'detalle', v_detalle));
    else
      v_avisos := v_avisos || jsonb_build_array(jsonb_build_object(
        'fecha', v_dia.fecha::text, 'billetera_id', v_dia.billetera_id, 'billetera', v_dia.billetera, 'canal', v_dia.canal,
        'resultado', v_resultado, 'mensaje', v_mensaje, 'monto_centavos', v_monto::text, 'detalle', v_detalle));
    end if;
  end loop;

  return jsonb_build_object('libro_id', p_libro, 'mes', to_char(p_mes, 'YYYY-MM'), 'tolerancia_centavos', v_tol::text, 'avisos', v_avisos, 'sin_aviso', v_sin_aviso);
end;
$$;

revoke all on function public.consultar_desvio_mp(uuid, date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.consultar_desvio_mp(uuid, date, uuid) to authenticated;

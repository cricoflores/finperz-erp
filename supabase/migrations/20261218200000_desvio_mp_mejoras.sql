-- R1-B2b (#114): mejoras no bloqueantes del aviso de desvío Fudo-cobradores.
-- Reemplaza consultar_desvio_mp: (1) cobertura MP sin recorte por mes sobre cada importación;
-- (2) distingue el día cubierto por el reporte pero sin pagos MP; (3) texto «sin resumen todavía».
-- Sin tablas nuevas ni datos personales.

-- 7. Aviso de desvío Fudo-cobradores (Alcance 5-8 de la v4). Se calcula al leer: no se guarda ni se duplica.
-- Por día de operación (hora argentina) y por billetera: Total Fudo (medios que van a la cuenta «a acreditar»,
-- más su propina) contra Total MP (bruto de todo pago que fue aprobado), con cruce contra el arqueo de caja.
create or replace function public.consultar_desvio_mp(p_libro uuid, p_mes date, p_billetera uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_desde date;
  v_hasta date;
  v_tol bigint;
  v_dia record;
  v_total_fudo bigint;
  v_dif bigint;
  v_resumen_en timestamptz;
  v_total_arqueos integer;
  v_validos integer;
  v_dif_caja bigint;
  v_arqueos jsonb;
  v_resultado text;
  v_mensaje text;
  v_monto bigint;
  v_nota text;
  v_detalle jsonb;
  v_avisos jsonb := '[]'::jsonb;
  v_sin_aviso jsonb := '[]'::jsonb;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  if p_mes is null or extract(day from p_mes) <> 1 then raise invalid_parameter_value; end if;
  if p_billetera is not null and not exists (
    select 1 from public.billeteras_mp b where b.id = p_billetera and b.libro_id = p_libro
  ) then
    raise no_data_found;
  end if;
  v_desde := p_mes;
  v_hasta := (p_mes + interval '1 month')::date - 1;
  v_tol := v_libro.tolerancia_desvio_mp_centavos;

  for v_dia in
    with billeteras as (
      select b.id, b.nombre, b.cuenta_acreditar_id from public.billeteras_mp b
      where b.libro_id = p_libro and (p_billetera is null or b.id = p_billetera)
    ),
    fudo_dias as (
      select distinct p.fecha from public.propuestas p
      where p.libro_id = p_libro and p.fecha between v_desde and v_hasta
        and p.fudo_tipo in ('venta', 'anulacion') and not p.descartada
    ),
    fudo as (
      select b.id as billetera_id, p.fecha,
        sum(case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -1 else 1 end * p.importe)::bigint as importe,
        sum(case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -1 else 1 end
          * coalesce(p.fudo_propina, 0))::bigint as propinas
      from public.propuestas p
      join public.medios_pago m on m.id = p.medio_pago_id
      join billeteras b on m.tipo_destino = 'cuenta' and m.cuenta_id = b.cuenta_acreditar_id
      where p.libro_id = p_libro and p.fecha between v_desde and v_hasta
        and p.fudo_tipo in ('venta', 'anulacion') and not p.descartada
      group by 1, 2
    ),
    mp_filas as (
      select v.billetera_mp_id as billetera_id, v.importacion_id, v.aprobada_en, v.bruto_centavos,
        v.devuelto_centavos, v.contracargo_id,
        (v.creada_en at time zone 'America/Argentina/Buenos_Aires')::date as dia
      from public.ventas_pasarela v
      join billeteras b on b.id = v.billetera_mp_id
      where v.libro_id = p_libro and v.pasarela = 'mercado_pago'
    ),
    mp as (
      select f.billetera_id, f.dia as fecha,
        coalesce(sum(f.bruto_centavos) filter (where f.aprobada_en is not null), 0)::bigint as bruto,
        coalesce(sum(f.devuelto_centavos) filter (where f.aprobada_en is not null), 0)::bigint as devuelto,
        coalesce(jsonb_agg(distinct f.contracargo_id) filter (where f.contracargo_id is not null), '[]'::jsonb) as contracargos
      from mp_filas f
      where f.dia between v_desde and v_hasta
      group by 1, 2
    ),
    -- Cada importación cubre del primer al último día de operación que trae, mirando todas sus filas
    -- (no solo las del mes consultado): así un reporte que cruza de mes no pierde sus primeros días.
    mp_cobertura as (
      select f.billetera_id, f.importacion_id, min(f.dia) as desde, max(f.dia) as hasta
      from mp_filas f group by 1, 2
    ),
    dias as (
      select billetera_id, fecha from fudo
      union
      select billetera_id, fecha from mp
    )
    select d.billetera_id, b.nombre as billetera, d.fecha,
      coalesce(f.importe, 0)::bigint as fudo_importe,
      coalesce(f.propinas, 0)::bigint as fudo_propinas,
      coalesce(m.bruto, 0)::bigint as mp_bruto,
      coalesce(m.devuelto, 0)::bigint as devuelto,
      coalesce(m.contracargos, '[]'::jsonb) as contracargos,
      exists (select 1 from fudo_dias fd where fd.fecha = d.fecha) as hay_fudo,
      exists (select 1 from mp_cobertura c
        where c.billetera_id = d.billetera_id and d.fecha between c.desde and c.hasta) as hay_mp,
      exists (select 1 from mp_filas mf
        where mf.billetera_id = d.billetera_id and mf.dia = d.fecha) as hay_pagos_mp
    from dias d
    join billeteras b on b.id = d.billetera_id
    left join fudo f on f.billetera_id = d.billetera_id and f.fecha = d.fecha
    left join mp m on m.billetera_id = d.billetera_id and m.fecha = d.fecha
    order by d.fecha, b.nombre, d.billetera_id
  loop
    v_total_fudo := v_dia.fudo_importe + v_dia.fudo_propinas;
    v_dif := v_total_fudo - v_dia.mp_bruto;
    v_nota := null;
    v_dif_caja := null;
    v_arqueos := '[]'::jsonb;
    v_resultado := null;

    if not (v_dia.hay_fudo and v_dia.hay_mp) then
      if (v_dia.hay_fudo and v_total_fudo = 0) or (v_dia.hay_mp and v_dia.mp_bruto = 0) then
        continue;
      end if;
      v_resultado := 'esperando_importacion';
      if v_dia.hay_fudo then
        v_monto := v_total_fudo;
        v_mensaje := format('Esperando importación: Fudo registra %s cobrados con %s y falta el reporte de ventas de Mercado Pago de ese día.',
          finperz_privado.pesos_texto(v_total_fudo), v_dia.billetera);
      else
        v_monto := v_dia.mp_bruto;
        v_mensaje := format('Esperando importación: el reporte de ventas de %s trae %s y falta la importación de Fudo de ese día.',
          v_dia.billetera, finperz_privado.pesos_texto(v_dia.mp_bruto));
      end if;
    elsif abs(v_dif) <= v_tol then
      v_resultado := 'sin_aviso';
    else
      -- Resumen Fudo del día: el último asiento resumen confirmado de sus ventas y anulaciones.
      select max(a.registrado_en) into v_resumen_en
        from public.propuestas p join public.asientos a on a.id = p.asiento_id
        where p.libro_id = p_libro and p.fecha = v_dia.fecha and p.fudo_tipo in ('venta', 'anulacion');

      with arq as (
        select q.id, q.diferencia_centavos, q.registrado_en,
          (v_resumen_en is not null and q.registrado_en > v_resumen_en) as valido
        from public.arqueos_caja q
        where q.libro_id = p_libro and q.fecha = v_dia.fecha
      )
      select count(*)::integer, count(*) filter (where valido)::integer,
        sum(diferencia_centavos) filter (where valido)::bigint,
        coalesce(jsonb_agg(jsonb_build_object(
          'arqueo_id', id, 'diferencia_centavos', diferencia_centavos::text,
          'registrado_en', registrado_en, 'posterior_al_resumen', valido) order by registrado_en, id), '[]'::jsonb)
        into v_total_arqueos, v_validos, v_dif_caja, v_arqueos
        from arq;

      v_monto := abs(v_dif);
      if not v_dia.hay_pagos_mp then
        -- El día cae dentro del rango de una importación pero esa importación no trae pagos de ese día.
        v_resultado := 'desvio_mp_sin_pagos_en_reporte';
        v_mensaje := format('Desvío Mercado Pago de %s en %s: el reporte importado cubre el día pero no trae pagos de Mercado Pago de ese día.',
          finperz_privado.pesos_texto(v_monto), v_dia.billetera);
      elsif v_total_arqueos = 0 then
        v_resultado := 'desvio_mp_sin_arqueo';
        v_mensaje := format('Desvío Mercado Pago de %s en %s, sin arqueo para cruzar.',
          finperz_privado.pesos_texto(v_monto), v_dia.billetera);
      elsif v_validos = 0 then
        v_resultado := 'desvio_mp_arqueo_anterior';
        if v_resumen_en is null then
          v_mensaje := format('Desvío Mercado Pago de %s en %s: sin resumen todavía. El arqueo del día no sirve para cruzar hasta que se confirme el resumen Fudo.',
            finperz_privado.pesos_texto(v_monto), v_dia.billetera);
        else
          v_mensaje := format('Desvío Mercado Pago de %s en %s: el arqueo del día se registró antes del resumen Fudo y no sirve para cruzar.',
            finperz_privado.pesos_texto(v_monto), v_dia.billetera);
        end if;
      elsif v_dif > 0 and v_dif_caja > 0 and abs(v_dif - v_dif_caja) <= v_tol then
        v_resultado := 'posible_cruce_efectivo_como_mp';
        v_mensaje := format('Posible medio cruzado: efectivo cargado como Mercado Pago (%s) por %s. Sobra efectivo en el arqueo por %s.',
          v_dia.billetera, finperz_privado.pesos_texto(v_monto), finperz_privado.pesos_texto(v_dif_caja));
      elsif v_dif < 0 and v_dif_caja < 0 and abs(v_dif - v_dif_caja) <= v_tol then
        v_resultado := 'posible_cruce_mp_como_efectivo';
        v_mensaje := format('Posible medio cruzado: Mercado Pago (%s) cargado como efectivo por %s. Falta efectivo en el arqueo por %s.',
          v_dia.billetera, finperz_privado.pesos_texto(v_monto), finperz_privado.pesos_texto(abs(v_dif_caja)));
      else
        v_resultado := 'desvio_mp';
        v_mensaje := format('Desvío Mercado Pago de %s en %s. La diferencia de caja (%s) no lo explica.',
          finperz_privado.pesos_texto(v_monto), v_dia.billetera, finperz_privado.pesos_texto(v_dif_caja));
      end if;
    end if;

    if v_dia.devuelto > 0 and abs(abs(v_dif) - v_dia.devuelto) <= v_tol then
      v_nota := 'La diferencia del día es igual a las devoluciones de Mercado Pago.';
    end if;

    v_detalle := jsonb_build_object(
      'total_fudo_centavos', v_total_fudo::text,
      'propinas_fudo_centavos', v_dia.fudo_propinas::text,
      'total_mp_centavos', v_dia.mp_bruto::text,
      'diferencia_centavos', v_dif::text,
      'devoluciones_centavos', v_dia.devuelto::text,
      'contracargos', v_dia.contracargos,
      'diferencia_caja_centavos', v_dif_caja::text,
      'arqueos', v_arqueos,
      'hay_fudo', v_dia.hay_fudo,
      'hay_reporte_mp', v_dia.hay_mp,
      'hay_pagos_mp', v_dia.hay_pagos_mp,
      'nota', v_nota,
      'lineas', jsonb_build_array(
        format('Total Fudo: %s', finperz_privado.pesos_texto(v_total_fudo)),
        format('Propinas Fudo en MP: %s', finperz_privado.pesos_texto(v_dia.fudo_propinas)),
        format('Total MP: %s', finperz_privado.pesos_texto(v_dia.mp_bruto)),
        format('Devoluciones: %s', finperz_privado.pesos_texto(v_dia.devuelto)),
        format('Contracargos: %s', jsonb_array_length(v_dia.contracargos))));

    if v_resultado = 'sin_aviso' then
      v_sin_aviso := v_sin_aviso || jsonb_build_array(jsonb_build_object(
        'fecha', v_dia.fecha::text, 'billetera_id', v_dia.billetera_id, 'billetera', v_dia.billetera, 'detalle', v_detalle));
    else
      v_avisos := v_avisos || jsonb_build_array(jsonb_build_object(
        'fecha', v_dia.fecha::text, 'billetera_id', v_dia.billetera_id, 'billetera', v_dia.billetera,
        'resultado', v_resultado, 'mensaje', v_mensaje, 'monto_centavos', v_monto::text, 'detalle', v_detalle));
    end if;
  end loop;

  return jsonb_build_object(
    'libro_id', p_libro, 'mes', to_char(p_mes, 'YYYY-MM'),
    'tolerancia_centavos', v_tol::text, 'avisos', v_avisos, 'sin_aviso', v_sin_aviso);
end;
$$;

revoke all on function public.consultar_desvio_mp(uuid, date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.consultar_desvio_mp(uuid, date, uuid) to authenticated;

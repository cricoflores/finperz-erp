-- #319: importación de Fudo en bloque, sin loop fila por fila, y aviso exacto de mes cerrado.
drop index if exists public.propuestas_fudo_pago_id;
do $$
declare
  v_def text := pg_get_functiondef('finperz_privado.preparar_importacion_fudo(uuid,jsonb)'::regprocedure);
  v_pares text[][] := array[
    array[$q$        p.fudo_detalle->>'pago_id' as pago_id,$q$,
          $q$        nullif(btrim(coalesce(p.fudo_detalle->>'pago_id', '')), '') as pago_id,$q$],
    array[
      $q$      where p.libro_id = p_libro
    ), coincidencias as materialized ($q$,
      $q$      where p.libro_id = p_libro
    ), existentes_gastos as materialized (
      select * from existentes where fudo_tipo = 'gasto'
    ), existentes_movimientos as materialized (
      select * from existentes where fudo_tipo = 'movimiento_caja'
    ), coincidencias as materialized ($q$
    ],
    array[$q$join existentes e on e.fudo_tipo = 'gasto' and e.fudo_clave = f.clave$q$, $q$join existentes_gastos e on e.fudo_clave = f.clave$q$],
    array[$q$join existentes e on e.fudo_tipo = 'gasto' and e.pago_id = f.pago_id$q$, $q$join existentes_gastos e on e.pago_id = f.pago_id$q$],
    array[$q$from gastos_primero gp join existentes e on e.id = gp.id$q$, $q$from gastos_primero gp join existentes_gastos e on e.id = gp.id$q$],
    array[$q$join existentes e on e.fudo_tipo = 'movimiento_caja' and e.fudo_clave = f.clave$q$, $q$join existentes_movimientos e on e.fudo_clave = f.clave$q$],
    array[$q$join existentes e on e.fudo_tipo = 'movimiento_caja' and e.fudo_venta_id = f.venta_id$q$, $q$join existentes_movimientos e on e.fudo_venta_id = f.venta_id$q$],
    array[$q$from caja_primero cp join existentes e on e.id = cp.id$q$, $q$from caja_primero cp join existentes_movimientos e on e.id = cp.id$q$]
  ];
  i integer;
begin
  for i in 1..array_length(v_pares, 1) loop
    if (length(v_def) - length(replace(v_def, v_pares[i][1], ''))) <> length(v_pares[i][1]) then
      raise exception 'Falta el ancla única % en preparar_importacion_fudo', i; end if;
    v_def := replace(v_def, v_pares[i][1], v_pares[i][2]);
  end loop;
  execute v_def;
end;
$$;
create or replace function finperz_privado.importar_fudo_en_libro_bloqueado(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_contexto record; v_caja_cta public.cuentas; v_caja uuid;
  v_anterior public.importaciones; v_id uuid; v_cantidad integer; v_clasificadas integer := 0; v_insertadas integer;
  v_cta_salon public.cuentas; v_cta_delivery public.cuentas; v_cta_publicidad public.cuentas; v_cta_cmv public.cuentas;
  v_cta_propinas public.cuentas; v_cta_adelantos public.cuentas; v_venta_salon uuid; v_venta_delivery uuid;
  v_cmv_id uuid; v_publicidad_id uuid; v_propinas_id uuid; v_adelantos_id uuid; v_propinas_ok boolean; v_adelantos_ok boolean;
  v_abiertas jsonb := '[]'::jsonb; v_rechazados jsonb := '[]'::jsonb;
  v_medios_nuevos text[] := '{}'; v_medios_pendientes text[] := '{}';
  v_linea_error integer; v_importe_malo boolean; v_propina_mala boolean;
  v_formato text := p_datos->>'formato'; v_huella text := p_datos->>'huella';
  v_nombre text := btrim(coalesce(p_datos->>'nombre_archivo', ''));
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();
  if v_formato not in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja') then raise sqlstate 'FZ400' using message = 'Formato de Fudo no reconocido.'; end if;
  v_caja_cta := finperz_privado.cuenta_por_rol(p_libro, 'caja');
  v_caja := v_caja_cta.id;
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_caja) then raise sqlstate 'FZ409' using message = 'El libro necesita la cuenta de caja activa e imputable.'; end if;
  select * into v_anterior from public.importaciones where libro_id = p_libro and formato = v_formato and huella = v_huella;
  if found then
    return jsonb_build_object(
      'id', v_anterior.id, 'formato', v_formato, 'propuestas', 0,
      'propuestas_anteriores', v_anterior.filas, 'clasificadas', 0, 'repetida', true,
      'dias_rechazados', coalesce(v_anterior.fudo_resumen->'dias_rechazados', '[]'::jsonb),
      'medios_nuevos', '[]'::jsonb, 'medios_pendientes', '[]'::jsonb,
      'aviso', format('Este archivo ya se importó el %s (%s propuestas). No se creó ninguna propuesta nueva.',
        to_char(v_anterior.importado_en at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY'),
        v_anterior.filas)
    );
  end if;
  if jsonb_typeof(p_datos->'filas') is distinct from 'array' or jsonb_array_length(p_datos->'filas') not between 1 and 5000 then
    raise sqlstate 'FZ400' using message = 'El archivo tiene que traer entre 1 y 5000 movimientos.';
  end if;
  select (f->>'linea')::integer into v_linea_error
  from jsonb_array_elements(p_datos->'filas') with ordinality as t(f, ord)
  where (f->>'fecha')::date < v_libro.fecha_arranque
  order by ord limit 1;
  if found then
    raise sqlstate 'FZ400' using message = format('Línea %s: la fecha es anterior al inicio del libro (%s).',
      v_linea_error, to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
  end if;
  with filas as (
    select f, ord, (f->>'fecha')::date as fecha
    from jsonb_array_elements(p_datos->'filas') with ordinality as t(f, ord)
  )
  select coalesce(jsonb_agg(f order by ord), '[]'::jsonb) into v_abiertas
  from filas fa
  where not exists (
    select 1 from public.periodos p
    where p.libro_id = p_libro
      and p.mes = date_trunc('month', fa.fecha::timestamp)::date
      and p.aprobado_por is not null
  );
  select coalesce(jsonb_agg(jsonb_build_object(
    'fecha', d.fecha::text, 'renglones', d.renglones,
    'motivo', format('Período cerrado (%s)', to_char(d.fecha, 'MM/YYYY'))
  ) order by d.fecha), '[]'::jsonb) into v_rechazados
  from (
    select (f->>'fecha')::date as fecha, count(*)::integer as renglones
    from jsonb_array_elements(p_datos->'filas') f
    where exists (
      select 1 from public.periodos p
      where p.libro_id = p_libro
        and p.mes = date_trunc('month', ((f->>'fecha')::date)::timestamp)::date
        and p.aprobado_por is not null
    )
    group by 1
  ) d;
  v_cantidad := jsonb_array_length(v_abiertas);
  if v_cantidad = 0 then
    return jsonb_build_object(
      'id', null, 'formato', v_formato, 'propuestas', 0, 'clasificadas', 0, 'repetida', false,
      'dias_rechazados', v_rechazados, 'medios_nuevos', '[]'::jsonb, 'medios_pendientes', '[]'::jsonb,
      'aviso', 'Todos los renglones nuevos del archivo pertenecen a períodos cerrados. No se importó ningún renglón nuevo.'
    );
  end if;
  select x.linea, x.importe_malo, x.propina_mala
  into v_linea_error, v_importe_malo, v_propina_mala
  from (
    select (f->>'linea')::integer as linea, ord,
      case when (f->>'importe') is null or (f->>'importe') !~ '^[0-9]{1,18}$' then true
           else ((f->>'importe')::bigint <= 0) end as importe_malo,
      coalesce(f->>'propina', '0') !~ '^[0-9]{1,18}$' as propina_mala
    from jsonb_array_elements(v_abiertas) with ordinality as t(f, ord)
  ) x
  where x.importe_malo or x.propina_mala
  order by x.ord limit 1;
  if found then
    if v_importe_malo then
      raise sqlstate 'FZ400' using message = format('Línea %s: el importe no es válido.', v_linea_error);
    else
      raise sqlstate 'FZ400' using message = format('Línea %s: la propina no es válida.', v_linea_error);
    end if;
  end if;
  insert into public.importaciones
    (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal, fudo_resumen)
  values (
    p_libro, v_formato, v_huella, v_nombre, v_caja, v_cantidad, auth.uid(), v_contexto.actor_tipo, v_contexto.canal,
    jsonb_build_object('dias_rechazados', v_rechazados, 'propuestas_anteriores', v_cantidad)
  )
  returning id into v_id;
  select * into v_cta_salon from finperz_privado.cuenta_por_rol(p_libro, 'ventas_salon');
  if v_cta_salon.imputable and v_cta_salon.activa and v_cta_salon.moneda = v_libro.moneda_base then v_venta_salon := v_cta_salon.id; end if;
  select * into v_cta_delivery from finperz_privado.cuenta_por_rol(p_libro, 'ventas_delivery');
  if v_cta_delivery.imputable and v_cta_delivery.activa and v_cta_delivery.moneda = v_libro.moneda_base then v_venta_delivery := v_cta_delivery.id; end if;
  select * into v_cta_publicidad from finperz_privado.cuenta_por_rol(p_libro, 'publicidad');
  select * into v_cta_cmv from finperz_privado.cuenta_por_rol(p_libro, 'cmv');
  select * into v_cta_propinas from finperz_privado.cuenta_por_rol(p_libro, 'propinas');
  select * into v_cta_adelantos from finperz_privado.cuenta_por_rol(p_libro, 'adelantos_personal');
  v_publicidad_id := v_cta_publicidad.id; v_cmv_id := v_cta_cmv.id;
  v_propinas_id := v_cta_propinas.id; v_adelantos_id := v_cta_adelantos.id;
  v_propinas_ok := finperz_privado.cuenta_para_propuestas(v_libro, v_propinas_id);
  v_adelantos_ok := finperz_privado.cuenta_para_propuestas(v_libro, v_adelantos_id);
  with filas as (
    select nullif(btrim(coalesce(f->>'medio_pago', '')), '') as nombre, ord
    from jsonb_array_elements(v_abiertas) with ordinality as t(f, ord)
  ), candidatos as (
    select distinct on (lower(nombre)) lower(nombre) as norm, nombre, ord
    from filas where nombre is not null
    order by lower(nombre), ord
  ), insertados as (
    insert into public.medios_pago (libro_id, nombre)
    select p_libro, c.nombre
    from candidatos c
    where not exists (
      select 1 from public.medios_pago m
      where m.libro_id = p_libro and m.nombre_normalizado = c.norm
    )
    on conflict (libro_id, nombre_normalizado) do nothing
    returning nombre, nombre_normalizado
  )
  select coalesce(array_agg(i.nombre order by c.ord), '{}'::text[]) into v_medios_nuevos
  from insertados i join candidatos c on c.norm = i.nombre_normalizado;
  with filas as (
    select nullif(btrim(coalesce(f->>'medio_pago', '')), '') as nombre, ord
    from jsonb_array_elements(v_abiertas) with ordinality as t(f, ord)
  ), primeras as (
    select lower(nombre) as norm, min(ord) as primera_ord
    from filas where nombre is not null
    group by lower(nombre)
  )
  select coalesce(array_agg(m.nombre order by r.primera_ord), '{}'::text[]) into v_medios_pendientes
  from primeras r
  join public.medios_pago m on m.libro_id = p_libro and m.nombre_normalizado = r.norm
  where m.estado = 'pendiente';
  with filas as (
    select
      ord as orden, (f->>'linea')::integer as linea, (f->>'fecha')::date as fecha,
      f->>'concepto' as concepto, f->>'sentido' as sentido, (f->>'importe')::bigint as importe,
      coalesce((f->>'propina')::bigint, 0) as propina,
      nullif(btrim(coalesce(f->>'medio_pago', '')), '') as medio_nombre,
      f->>'tipo_movimiento' as tipo_movimiento,
      nullif(btrim(coalesce(f->>'venta_id', '')), '') as venta_id,
      nullif(btrim(coalesce(f->>'canal_origen', '')), '') as canal_origen,
      f->'detalle' as detalle, f->>'fudo_clave' as fudo_clave,
      coalesce((f->>'requiere_ia')::boolean, false) as requiere_ia,
      nullif(btrim(coalesce(f->'detalle'->>'caja', '')), '') as caja_nombre,
      case when coalesce(f->'detalle'->>'hora_venta', '') ~ '^[0-9]{1,2}$'
        then (f->'detalle'->>'hora_venta')::integer else null end as hora_venta
    from jsonb_array_elements(v_abiertas) with ordinality as t(f, ord)
  ), con_medio as (
    select b.*, m.id as medio_id, m.estado as medio_estado, m.tipo_destino as medio_tipo_destino,
      m.cuenta_id as medio_cuenta_id, m.canal as medio_canal
    from filas b
    left join public.medios_pago m on m.libro_id = p_libro and m.nombre_normalizado = lower(b.medio_nombre)
  ), ramas as (
    select c.*,
      coalesce((c.tipo_movimiento = 'consumo_interno' and c.sentido = 'entrada')
       or (v_formato = 'fudo_ventas' and c.tipo_movimiento = 'venta' and c.sentido = 'entrada'
           and not c.requiere_ia and c.medio_id is not null and c.medio_estado = 'asignado'
           and c.medio_tipo_destino = 'consumo_interno'), false) as rama_a
    from con_medio c
  ), ramas2 as (
    select r.*, coalesce(not r.rama_a and v_formato = 'fudo_ventas' and r.medio_id is not null
      and r.medio_estado = 'asignado' and r.medio_tipo_destino = 'consumo_interno', false) as rama_b
    from ramas r
  ), ramas3 as (
    select r.*,
      coalesce(not r.rama_a and not r.rama_b and v_formato = 'fudo_ventas', false) as rama_c,
      coalesce(not r.rama_a and not r.rama_b and v_formato <> 'fudo_ventas', false) as rama_d
    from ramas2 r
  ), con_norm as (
    select r.*,
      case when r.rama_a and coalesce(r.detalle->>'costo_centavos', '') ~ '^[0-9]{1,18}$'
        then (r.detalle->>'costo_centavos')::bigint else 0 end as costo_interno,
      case when r.rama_d and v_formato = 'fudo_movimientos_caja' and r.sentido = 'salida'
        then finperz_privado.normalizar_texto_mp(
          coalesce(nullif(btrim(coalesce(r.detalle->>'comentario', '')), ''), r.concepto)
        ) else '' end as concepto_norm
    from ramas3 r
  ), con_concepto as (
    select r.*,
      lower(r.concepto) as concepto_lower,
      lower(btrim(r.detalle->>'proveedor')) as proveedor_lower,
      lower(r.detalle->>'comentario') as comentario_lower,
      coalesce(r.rama_d and v_formato = 'fudo_movimientos_caja' and r.sentido = 'salida'
       and r.concepto_norm like '%propina%' and v_propinas_ok, false) as es_propina_caja,
      coalesce(r.rama_d and v_formato = 'fudo_movimientos_caja' and r.sentido = 'salida'
       and r.concepto_norm like '%adelanto%' and v_adelantos_ok, false) as es_adelanto_caja,
      coalesce(r.rama_d and v_formato = 'fudo_movimientos_caja'
       and nullif(btrim(coalesce(r.detalle->>'comentario', '')), '') is null, false) as es_comentario_vacio_caja
    from con_norm r
  ), cc as (
    select r.orden, min(c.id::text)::uuid as cuenta_id
    from con_concepto r
    join public.cuentas c on c.libro_id = p_libro and c.tipo_cuenta = 'cc_clientes' and c.activa and c.imputable
      and finperz_privado.normalizar_texto_mp(c.nombre) =
          finperz_privado.normalizar_texto_mp(nullif(btrim(coalesce(r.detalle->>'cliente', '')), ''))
    where v_formato = 'fudo_ventas' and r.rama_c and r.medio_id is not null and r.medio_estado = 'asignado'
      and r.medio_tipo_destino = 'cuenta_corriente_clientes'
      and nullif(btrim(coalesce(r.detalle->>'cliente', '')), '') is not null
    group by r.orden
    having count(*) = 1
  ), base_con_cc as (
    select c.*, cc.cuenta_id as cc_cuenta
    from con_concepto c
    left join cc on cc.orden = c.orden
  ), base as (
    select b.*, null::uuid as regla_id, null::uuid as regla_contrapartida_id
    from base_con_cc b
    where not (b.rama_d and not b.es_propina_caja)
    union all
    select b.*, rg.id as regla_id, rg.contrapartida_id as regla_contrapartida_id
    from base_con_cc b
    -- Espeja coincide_regla (campos, comparación y desempate) inlineado por rendimiento.
    left join lateral (
      select r.id, r.contrapartida_id
      from public.reglas r
      where r.libro_id = p_libro and r.activa
        and (r.sentido is null or r.sentido = b.sentido)
        and case r.campo
          when 'concepto' then position(r.patron in b.concepto_lower) > 0
          when 'proveedor' then r.patron = b.proveedor_lower
          when 'comentario' then position(r.patron in b.comentario_lower) > 0
          else false end
      order by length(r.patron) desc, r.aprobada_en, r.id
      limit 1
    ) rg on true
    where b.rama_d and not b.es_propina_caja
  ), con_cuentas as (
    select b.*,
      case when b.rama_a then 'consumo_interno' else b.tipo_movimiento end as fudo_tipo_out,
      case
        when b.rama_a then case when b.costo_interno > 0 and v_publicidad_id is not null and v_cmv_id is not null
          then b.requiere_ia else true end
        when b.rama_b then true
        when b.rama_c then b.requiere_ia
        else case
          when b.es_propina_caja then b.requiere_ia
          when b.regla_id is not null then b.requiere_ia
          when b.es_adelanto_caja then b.requiere_ia
          when b.es_comentario_vacio_caja then true
          else b.requiere_ia
        end
      end as requiere_ia_out,
      case
        when b.rama_a then coalesce(v_cmv_id, v_caja)
        when b.rama_b then v_caja
        when b.rama_c then case
          when b.medio_id is not null and b.medio_estado = 'asignado' and b.medio_tipo_destino = 'cuenta'
            then b.medio_cuenta_id
          when b.medio_id is not null and b.medio_estado = 'asignado'
            and b.medio_tipo_destino = 'cuenta_corriente_clientes' and b.cc_cuenta is not null then b.cc_cuenta
          else v_caja end
        else case
          when b.medio_id is not null and b.medio_estado = 'asignado' and b.medio_tipo_destino = 'cuenta'
            then b.medio_cuenta_id
          else v_caja end
      end as cuenta_origen_id,
      case
        when b.rama_a then v_publicidad_id
        when b.rama_b then null::uuid
        when b.rama_c then case
          when not b.requiere_ia and b.propina = 0 then case
            when (b.medio_id is not null and b.medio_estado = 'asignado' and b.medio_tipo_destino = 'cuenta')
              or (b.medio_id is not null and b.medio_estado = 'asignado'
                  and b.medio_tipo_destino = 'cuenta_corriente_clientes' and b.cc_cuenta is not null)
              then case when b.medio_canal = 'delivery' then v_venta_delivery else v_venta_salon end
            else null::uuid end
          else null::uuid end
        else case
          when b.es_propina_caja then v_propinas_id
          when b.regla_id is not null then b.regla_contrapartida_id
          when b.es_adelanto_caja then v_adelantos_id
          else null::uuid end
      end as contrapartida_id,
      case when b.rama_d and not b.es_propina_caja then b.regla_id else null::uuid end as regla_id_out,
      case when b.rama_c then b.cc_cuenta else null::uuid end as cliente_cuenta_id
    from base b
  ), resueltas as (
    select c.*,
      case
        when c.rama_a then (c.costo_interno > 0 and v_publicidad_id is not null and v_cmv_id is not null)
        when c.rama_b then false
        else (c.contrapartida_id is not null)
      end as clasificada
    from con_cuentas c
  ), turnos_hora as (
    -- Espeja resolver_dimension_fudo (turnos que cruzan medianoche; el turno fijo de la caja manda).
    select h.hora, (
      select t.id from public.turnos t
      where t.libro_id = p_libro and t.activa and t.hora_desde is not null
        and case when t.hora_desde < t.hora_hasta then h.hora >= t.hora_desde and h.hora < t.hora_hasta
                 else h.hora >= t.hora_desde or h.hora < t.hora_hasta end
      order by t.orden, t.id limit 1
    ) as turno_id
    from generate_series(0, 23) as h(hora)
  ), final as (
    select r.*,
      case when m.id is not null then s.id else null end as sucursal_id,
      case
        when coalesce(r.fudo_tipo_out, '') not in ('venta', 'anulacion', 'consumo_interno') then null::uuid
        when m.turno_id is not null then case when tf.id is not null then m.turno_id else null end
        when r.hora_venta between 0 and 23 then th.turno_id
        else null end as turno_id
    from resueltas r
    left join public.mapeo_cajas_fudo m on r.caja_nombre is not null
      and m.libro_id = p_libro
      and m.caja_normalizada = public.normalizar_nombre(r.caja_nombre)
    left join public.sucursales s on s.id = m.sucursal_id and s.libro_id = p_libro and s.activa
    left join public.turnos tf on tf.id = m.turno_id and tf.libro_id = p_libro and tf.activa
    left join turnos_hora th on th.hora = r.hora_venta
  ), ins as (
    insert into public.propuestas (
      libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
      cuenta_origen_id, contrapartida_id, regla_id, cliente_cuenta_id,
      medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id, fudo_canal_origen, fudo_detalle, requiere_ia,
      sucursal_id, turno_id, fudo_clave
    )
    select p_libro, v_id, r.linea, r.fecha, btrim(r.concepto), r.sentido, r.importe,
      r.cuenta_origen_id, r.contrapartida_id, r.regla_id_out, r.cliente_cuenta_id,
      r.medio_id, r.fudo_tipo_out, r.propina, r.venta_id, r.canal_origen, r.detalle, r.requiere_ia_out,
      r.sucursal_id, r.turno_id, r.fudo_clave
    from final r order by r.orden
    returning linea
  )
  select (select count(*)::integer from final where clasificada),
         (select count(*)::integer from ins)
  into v_clasificadas, v_insertadas;
  if v_insertadas <> v_cantidad then
    raise sqlstate 'FZ400' using message = 'No se pudieron cargar todas las filas del archivo.';
  end if;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_fudo', jsonb_build_object(
    'importacion_id', v_id, 'libro_id', p_libro, 'formato', v_formato, 'huella', v_huella,
    'filas', v_cantidad, 'dias_rechazados', jsonb_array_length(v_rechazados),
    'medios_nuevos', to_jsonb(v_medios_nuevos)));
  return jsonb_build_object(
    'id', v_id, 'formato', v_formato, 'propuestas', v_cantidad, 'clasificadas', v_clasificadas,
    'repetida', false, 'dias_rechazados', v_rechazados,
    'medios_nuevos', to_jsonb(v_medios_nuevos), 'medios_pendientes', to_jsonb(v_medios_pendientes)
  );
end;
$$;
revoke all on function finperz_privado.importar_fudo_en_libro_bloqueado(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
revoke all on function finperz_privado.preparar_importacion_fudo(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

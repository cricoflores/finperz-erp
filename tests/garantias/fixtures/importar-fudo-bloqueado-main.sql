CREATE OR REPLACE FUNCTION finperz_privado.importar_fudo_en_libro_bloqueado(p_libro uuid, p_datos jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  v_libro public.libros;
  v_contexto record;
  v_formato text := p_datos->>'formato';
  v_huella text := p_datos->>'huella';
  v_nombre text := btrim(coalesce(p_datos->>'nombre_archivo', ''));
  v_caja_cta public.cuentas;
  v_caja uuid;
  v_anterior public.importaciones;
  v_id uuid;
  v_fila record;
  v_medio public.medios_pago;
  v_medio_nombre text;
  v_medio_id uuid;
  v_cuenta_origen uuid;
  v_contrapartida uuid;
  v_cliente_cuenta uuid;
  v_cliente_nombre text;
  v_cc_matches uuid[];
  v_regla public.reglas;
  v_cta_salon public.cuentas;
  v_cta_delivery public.cuentas;
  v_cta_publicidad public.cuentas;
  v_cta_cmv public.cuentas;
  v_cta_propinas public.cuentas;
  v_cta_adelantos public.cuentas;
  v_venta_salon uuid;
  v_venta_delivery uuid;
  v_abiertas jsonb := '[]'::jsonb;
  v_rechazados jsonb := '[]'::jsonb;
  v_medios_nuevos text[] := '{}';
  v_medios_pendientes text[] := '{}';
  v_cantidad integer;
  v_clasificadas integer := 0;
  v_mes date;
  v_costo_interno bigint;
  v_fudo_tipo text;
  v_requiere_ia boolean;
  v_concepto_norm text; v_dim record;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();

  if v_formato not in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja') then
    raise sqlstate 'FZ400' using message = 'Formato de Fudo no reconocido.';
  end if;
  v_caja_cta := finperz_privado.cuenta_por_rol(p_libro, 'caja');
  v_caja := v_caja_cta.id;
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_caja) then
    raise sqlstate 'FZ409' using message = 'El libro necesita la cuenta de caja activa e imputable.';
  end if;

  select * into v_anterior from public.importaciones
    where libro_id = p_libro and formato = v_formato and huella = v_huella;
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

  for v_fila in
    select (f->>'linea')::integer as linea, (f->>'fecha')::date as fecha, f as raw
    from jsonb_array_elements(p_datos->'filas') as f
  loop
    if v_fila.fecha < v_libro.fecha_arranque then
      raise sqlstate 'FZ400' using message = format('Línea %s: la fecha es anterior al inicio del libro (%s).',
        v_fila.linea, to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
    end if;
    v_mes := date_trunc('month', v_fila.fecha::timestamp)::date;
    if exists (
      select 1 from public.periodos p
      where p.libro_id = p_libro and p.mes = v_mes and p.aprobado_por is not null
    ) then
      continue;
    end if;
    v_abiertas := v_abiertas || jsonb_build_array(v_fila.raw);
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object(
    'fecha', d.fecha::text, 'renglones', d.renglones,
    'motivo', format('Período cerrado (%s)', to_char(d.fecha, 'MM/YYYY'))
  ) order by d.fecha), '[]'::jsonb)
  into v_rechazados
  from (
    select (f->>'fecha')::date as fecha, count(*)::integer as renglones
    from jsonb_array_elements(p_datos->'filas') as f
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
      'aviso', 'Todos los días del archivo pertenecen a períodos cerrados. No se importó ningún renglón.'
    );
  end if;

  insert into public.importaciones
    (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal, fudo_resumen)
  values (
    p_libro, v_formato, v_huella, v_nombre, v_caja, v_cantidad, auth.uid(), v_contexto.actor_tipo, v_contexto.canal,
    jsonb_build_object('dias_rechazados', v_rechazados, 'propuestas_anteriores', v_cantidad)
  )
  returning id into v_id;

  v_cta_salon := finperz_privado.cuenta_por_rol(p_libro, 'ventas_salon');
  if v_cta_salon.imputable and v_cta_salon.activa and v_cta_salon.moneda = v_libro.moneda_base then
    v_venta_salon := v_cta_salon.id;
  end if;
  v_cta_delivery := finperz_privado.cuenta_por_rol(p_libro, 'ventas_delivery');
  if v_cta_delivery.imputable and v_cta_delivery.activa and v_cta_delivery.moneda = v_libro.moneda_base then
    v_venta_delivery := v_cta_delivery.id;
  end if;
  v_cta_publicidad := finperz_privado.cuenta_por_rol(p_libro, 'publicidad');
  v_cta_cmv := finperz_privado.cuenta_por_rol(p_libro, 'cmv');
  v_cta_propinas := finperz_privado.cuenta_por_rol(p_libro, 'propinas');
  v_cta_adelantos := finperz_privado.cuenta_por_rol(p_libro, 'adelantos_personal');

  for v_fila in
    select
      (f->>'linea')::integer as linea,
      (f->>'fecha')::date as fecha,
      f->>'concepto' as concepto,
      f->>'sentido' as sentido,
      f->>'importe' as importe,
      coalesce(f->>'propina', '0') as propina,
      nullif(btrim(coalesce(f->>'medio_pago', '')), '') as medio_pago,
      f->>'tipo_movimiento' as tipo_movimiento,
      nullif(btrim(coalesce(f->>'venta_id', '')), '') as venta_id,
      nullif(btrim(coalesce(f->>'canal_origen', '')), '') as canal_origen,
      f->'detalle' as detalle,
      f->>'fudo_clave' as fudo_clave,
      coalesce((f->>'requiere_ia')::boolean, false) as requiere_ia
    from jsonb_array_elements(v_abiertas) as f
  loop
    if v_fila.importe is null or v_fila.importe !~ '^[0-9]{1,18}$' or v_fila.importe::bigint <= 0 then
      raise sqlstate 'FZ400' using message = format('Línea %s: el importe no es válido.', v_fila.linea);
    end if;
    if v_fila.propina !~ '^[0-9]{1,18}$' then
      raise sqlstate 'FZ400' using message = format('Línea %s: la propina no es válida.', v_fila.linea);
    end if;

    v_medio := null;
    v_medio_id := null;
    v_medio_nombre := v_fila.medio_pago;
    if v_medio_nombre is not null then
      select * into v_medio from public.medios_pago
        where libro_id = p_libro and nombre_normalizado = lower(v_medio_nombre);
      if not found then
        insert into public.medios_pago (libro_id, nombre)
        values (p_libro, v_medio_nombre)
        returning * into v_medio;
        v_medios_nuevos := array_append(v_medios_nuevos, v_medio.nombre);
      end if;
      v_medio_id := v_medio.id;
      if v_medio.estado = 'pendiente' and not (v_medio.nombre = any(v_medios_pendientes)) then
        v_medios_pendientes := array_append(v_medios_pendientes, v_medio.nombre);
      end if;
    end if;

    v_cuenta_origen := v_caja;
    v_contrapartida := null;
    v_cliente_cuenta := null;
    v_regla := null;
    v_fudo_tipo := v_fila.tipo_movimiento;
    v_requiere_ia := v_fila.requiere_ia;

    if (v_fudo_tipo = 'consumo_interno' and v_fila.sentido = 'entrada')
       or (v_formato = 'fudo_ventas' and v_fudo_tipo = 'venta' and v_fila.sentido = 'entrada'
           and not v_requiere_ia
           and v_medio.id is not null and v_medio.estado = 'asignado' and v_medio.tipo_destino = 'consumo_interno') then
      v_fudo_tipo := 'consumo_interno';
      v_costo_interno := case when coalesce(v_fila.detalle->>'costo_centavos', '') ~ '^[0-9]{1,18}$'
        then (v_fila.detalle->>'costo_centavos')::bigint else 0 end;
      if v_cta_cmv.id is not null then
        v_cuenta_origen := v_cta_cmv.id;
      end if;
      if v_cta_publicidad.id is not null then
        v_contrapartida := v_cta_publicidad.id;
      end if;
      if v_costo_interno > 0 and v_cta_publicidad.id is not null and v_cta_cmv.id is not null then
        v_clasificadas := v_clasificadas + 1;
      else
        v_requiere_ia := true;
      end if;
    elsif v_formato = 'fudo_ventas' and v_medio.id is not null and v_medio.estado = 'asignado'
          and v_medio.tipo_destino = 'consumo_interno' then
      -- Anulación (pago negativo) con medio de consumo interno: va a revisión, nunca suma publicidad.
      v_requiere_ia := true;
    elsif v_formato = 'fudo_ventas' then
      -- Propinas de Fudo: si la hoja Propinas trae > 0, la venta espera resolución de propina
      -- (marca separada de requiere_ia, para no mezclarla con ventas «Eliminada» u otros motivos).
      if v_medio.id is not null and v_medio.estado = 'asignado' and v_medio.tipo_destino = 'cuenta' then
        v_cuenta_origen := v_medio.cuenta_id;
        if not v_requiere_ia and coalesce(v_fila.propina::bigint, 0) = 0 then
          v_contrapartida := case when v_medio.canal = 'delivery' then v_venta_delivery else v_venta_salon end;
          if v_contrapartida is not null then v_clasificadas := v_clasificadas + 1; end if;
        end if;
      elsif v_medio.id is not null and v_medio.estado = 'asignado' and v_medio.tipo_destino = 'cuenta_corriente_clientes' then
        v_cliente_nombre := nullif(btrim(coalesce(v_fila.detalle->>'cliente', '')), '');
        if v_cliente_nombre is not null then
          select coalesce(array_agg(c.id), '{}'::uuid[]) into v_cc_matches
            from public.cuentas c
            where c.libro_id = p_libro and c.tipo_cuenta = 'cc_clientes' and c.activa and c.imputable
              and finperz_privado.normalizar_texto_mp(c.nombre) = finperz_privado.normalizar_texto_mp(v_cliente_nombre);
          if cardinality(v_cc_matches) = 1 then
            v_cliente_cuenta := v_cc_matches[1];
          end if;
        end if;
        if v_cliente_cuenta is not null then
          v_cuenta_origen := v_cliente_cuenta;
          if not v_requiere_ia and coalesce(v_fila.propina::bigint, 0) = 0 then
            v_contrapartida := case when v_medio.canal = 'delivery' then v_venta_delivery else v_venta_salon end;
            if v_contrapartida is not null then v_clasificadas := v_clasificadas + 1; end if;
          end if;
        end if;
      end if;
    else
      if v_medio.id is not null and v_medio.estado = 'asignado' and v_medio.tipo_destino = 'cuenta' then
        v_cuenta_origen := v_medio.cuenta_id;
      end if;
      v_concepto_norm := finperz_privado.normalizar_texto_mp(
        coalesce(nullif(btrim(coalesce(v_fila.detalle->>'comentario', '')), ''), v_fila.concepto)
      );
      -- B.4 (#86 §3): egreso de caja con comentario «propina» propone Debe propinas / Haber caja (antes que reglas genéricas).
      if v_formato = 'fudo_movimientos_caja' and v_fila.sentido = 'salida'
         and v_concepto_norm like '%propina%'
         and finperz_privado.cuenta_para_propuestas(v_libro, v_cta_propinas.id) then
        v_contrapartida := v_cta_propinas.id;
        v_clasificadas := v_clasificadas + 1;
      else
        select * into v_regla from public.reglas r
          where r.libro_id = p_libro and r.activa and finperz_privado.coincide_regla(r.campo, r.patron, v_fila.concepto, v_fila.detalle)
            and (r.sentido is null or r.sentido = v_fila.sentido)
          order by length(r.patron) desc, r.aprobada_en, r.id limit 1;
        if found then
          v_contrapartida := v_regla.contrapartida_id;
          v_clasificadas := v_clasificadas + 1;
        elsif v_formato = 'fudo_movimientos_caja' and v_fila.sentido = 'salida'
              and v_concepto_norm like '%adelanto%'
              and finperz_privado.cuenta_para_propuestas(v_libro, v_cta_adelantos.id) then
          v_contrapartida := v_cta_adelantos.id;
          v_clasificadas := v_clasificadas + 1;
        elsif v_formato = 'fudo_movimientos_caja'
              and nullif(btrim(coalesce(v_fila.detalle->>'comentario', '')), '') is null then
          v_requiere_ia := true;
        end if;
      end if;
    end if;

    select * into v_dim from finperz_privado.resolver_dimension_fudo(p_libro, v_fila.detalle, v_fudo_tipo in ('venta', 'anulacion', 'consumo_interno'));
    insert into public.propuestas (
      libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
      cuenta_origen_id, contrapartida_id, regla_id, cliente_cuenta_id,
      medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id, fudo_canal_origen, fudo_detalle, requiere_ia,
      sucursal_id, turno_id, fudo_clave
    )
    values (
      p_libro, v_id, v_fila.linea, v_fila.fecha, btrim(v_fila.concepto), v_fila.sentido, v_fila.importe::bigint,
      v_cuenta_origen, v_contrapartida, v_regla.id, v_cliente_cuenta,
      v_medio_id, v_fudo_tipo, v_fila.propina::bigint, v_fila.venta_id, v_fila.canal_origen,
      v_fila.detalle, v_requiere_ia, v_dim.sucursal_id, v_dim.turno_id, v_fila.fudo_clave
    );
  end loop;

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
$function$


-- EERR 4a (#261): dimensiones en carga manual, arqueo, propuestas y Fudo.
begin;
create function finperz_privado.resolver_dimension_fudo(p_libro uuid, p_detalle jsonb, p_con_turno boolean)
returns table (sucursal_id uuid, turno_id uuid) language plpgsql stable set search_path = '' as $$
declare v_caja text := nullif(btrim(coalesce(p_detalle->>'caja', '')), '');
  v_sucursal uuid; v_fijo uuid; v_turno uuid; v_hora integer;
begin
  if v_caja is not null then
    select (select s.id from public.sucursales s where s.id = m.sucursal_id and s.libro_id = p_libro and s.activa),
      case when p_con_turno then m.turno_id end
      into v_sucursal, v_fijo
      from public.mapeo_cajas_fudo m
      where m.libro_id = p_libro and m.caja_normalizada = public.normalizar_nombre(v_caja);
  end if;
  if p_con_turno then
    if v_fijo is not null then
      if exists (select 1 from public.turnos t where t.id = v_fijo and t.activa) then v_turno := v_fijo; end if;
    elsif coalesce(p_detalle->>'hora_venta', '') ~ '^[0-9]{1,2}$'
          and (p_detalle->>'hora_venta')::integer between 0 and 23 then
      v_hora := (p_detalle->>'hora_venta')::integer;
      select t.id into v_turno from public.turnos t
        where t.libro_id = p_libro and t.activa and t.hora_desde is not null
          and case when t.hora_desde < t.hora_hasta then v_hora >= t.hora_desde and v_hora < t.hora_hasta
                   else v_hora >= t.hora_desde or v_hora < t.hora_hasta end
        order by t.orden, t.id limit 1;
    end if;
  end if;
  return query select v_sucursal, v_turno;
end;
$$;
create function finperz_privado.copiar_dimensiones_propuesta(p_propuesta public.propuestas, p_asiento uuid)
returns void language sql set search_path = '' as $$
  insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, turno_id, comun_confirmado, motivo_comun, actualizado_por)
  select r.id, p_propuesta.libro_id, p_propuesta.sucursal_id, p_propuesta.turno_id,
    p_propuesta.comun_confirmado, p_propuesta.motivo_comun, auth.uid()
  from public.renglones r join public.cuentas c on c.id = r.cuenta_id
  where r.asiento_id = p_asiento and c.tipo in ('ingreso', 'egreso')
    and (p_propuesta.sucursal_id is not null or p_propuesta.turno_id is not null
      or p_propuesta.comun_confirmado or p_propuesta.motivo_comun is not null);
$$;
create function finperz_privado.poner_dimension_renglon(p_renglon uuid, p_libro uuid, p_sucursal uuid, p_turno uuid, p_comun boolean, p_motivo text)
returns void language plpgsql set search_path = '' as $$
declare v_comun boolean := coalesce(p_comun, false); v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
begin
  if p_sucursal is null and p_turno is null and not v_comun and v_motivo is null then return; end if;
  if p_sucursal is not null and v_comun then raise sqlstate 'FZ400' using message = 'Una compra común no puede tener sucursal.'; end if;
  if v_comun and (v_motivo is null or length(v_motivo) > 300) then raise sqlstate 'FZ400' using message = 'La compra común necesita un motivo de 1 a 300 caracteres.'; end if;
  if not v_comun and v_motivo is not null then raise sqlstate 'FZ400' using message = 'Indicá que la compra es común para cargar un motivo.'; end if;
  if p_sucursal is not null and not exists (select 1 from public.sucursales s where s.id = p_sucursal and s.libro_id = p_libro) then
    raise sqlstate 'FZ400' using message = 'La sucursal no pertenece a este libro.'; end if;
  if p_turno is not null and not exists (select 1 from public.turnos t where t.id = p_turno and t.libro_id = p_libro) then
    raise sqlstate 'FZ400' using message = 'El turno no pertenece a este libro.'; end if;
  insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, turno_id, comun_confirmado, motivo_comun, actualizado_por)
  values (p_renglon, p_libro, p_sucursal, p_turno, v_comun, v_motivo, auth.uid());
end;
$$;
create function finperz_privado.corregir_dimensiones_propuesta(p_propuesta uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare v_propuesta public.propuestas; v_despues public.propuestas; v_sujeto uuid;
  v_sucursal uuid; v_turno uuid; v_comun boolean; v_motivo text;
begin
  select p.* into v_propuesta from public.propuestas p
    where p.id = p_propuesta and exists (
      select 1 from public.libros l where l.id = p.libro_id and public.tiene_permiso(l.sujeto_id, 'ver')
    ) for update;
  if not found then raise no_data_found; end if;
  select sujeto_id into strict v_sujeto from public.libros where id = v_propuesta.libro_id;
  perform finperz_privado.exigir_permiso_confirmar(v_sujeto);
  if (select actor_tipo from finperz_privado.contexto_actor()) <> 'persona' then raise insufficient_privilege; end if;
  if v_propuesta.asiento_id is not null then
    raise sqlstate 'FZ409' using message = 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.'; end if;
  v_sucursal := case when p_datos ? 'sucursal_id' then nullif(p_datos->>'sucursal_id', '')::uuid else v_propuesta.sucursal_id end;
  v_turno := case when p_datos ? 'turno_id' then nullif(p_datos->>'turno_id', '')::uuid else v_propuesta.turno_id end;
  v_comun := case when p_datos ? 'comun_confirmado' then coalesce((p_datos->>'comun_confirmado')::boolean, false) else v_propuesta.comun_confirmado end;
  if v_sucursal is not null then
    if (p_datos ? 'comun_confirmado' and coalesce((p_datos->>'comun_confirmado')::boolean, false))
       or (p_datos ? 'motivo_comun' and nullif(btrim(coalesce(p_datos->>'motivo_comun', '')), '') is not null) then
      raise sqlstate 'FZ400' using message = 'Una compra común no puede tener sucursal.'; end if;
    v_comun := false; v_motivo := null;
  elsif v_comun then
    v_motivo := nullif(btrim(case when p_datos ? 'motivo_comun' then coalesce(p_datos->>'motivo_comun', '') else coalesce(v_propuesta.motivo_comun, '') end), '');
    if v_motivo is null or length(v_motivo) > 300 then raise sqlstate 'FZ400' using message = 'La compra común necesita un motivo de 1 a 300 caracteres.'; end if;
  else
    if p_datos ? 'motivo_comun' and nullif(btrim(coalesce(p_datos->>'motivo_comun', '')), '') is not null then
      raise sqlstate 'FZ400' using message = 'Indicá que la compra es común para cargar un motivo.'; end if;
    v_motivo := null;
  end if;
  if v_sucursal is not null and not exists (select 1 from public.sucursales s where s.id = v_sucursal and s.libro_id = v_propuesta.libro_id) then
    raise sqlstate 'FZ400' using message = 'La sucursal no pertenece a este libro.'; end if;
  if v_turno is not null and not exists (select 1 from public.turnos t where t.id = v_turno and t.libro_id = v_propuesta.libro_id) then
    raise sqlstate 'FZ400' using message = 'El turno no pertenece a este libro.'; end if;
  update public.propuestas set sucursal_id = v_sucursal, turno_id = v_turno, comun_confirmado = v_comun,
    motivo_comun = v_motivo, corregida_por = auth.uid(), corregida_en = now()
    where id = p_propuesta returning * into v_despues;
  perform finperz_privado.auditar(v_sujeto, 'corregir_propuesta', jsonb_build_object(
    'propuesta_id', p_propuesta,
    'antes', jsonb_build_object('sucursal_id', v_propuesta.sucursal_id, 'turno_id', v_propuesta.turno_id, 'comun_confirmado', v_propuesta.comun_confirmado, 'motivo_comun', v_propuesta.motivo_comun),
    'despues', jsonb_build_object('sucursal_id', v_despues.sucursal_id, 'turno_id', v_despues.turno_id, 'comun_confirmado', v_despues.comun_confirmado, 'motivo_comun', v_despues.motivo_comun)));
  return jsonb_build_object('id', p_propuesta, 'sucursal_id', v_despues.sucursal_id,
    'turno_id', v_despues.turno_id, 'comun_confirmado', v_despues.comun_confirmado, 'motivo_comun', v_despues.motivo_comun);
end;
$$;
create function finperz_privado.corregir_propuesta(
  p_propuesta uuid, p_cuenta uuid, p_patron text, p_cliente_cuenta uuid, p_costo_centavos bigint,
  p_aprobar_revision_propina boolean, p_socio_id uuid, p_beneficiario_id uuid, p_clasificacion_retiro text,
  p_dimensiones jsonb
) returns jsonb language plpgsql set search_path = '' as $$
declare v_dim boolean := p_dimensiones is not null and (p_dimensiones ? 'sucursal_id' or p_dimensiones ? 'turno_id' or p_dimensiones ? 'comun_confirmado' or p_dimensiones ? 'motivo_comun');
  v_valor boolean := p_dimensiones is not null and (
    nullif(btrim(coalesce(p_dimensiones->>'sucursal_id', '')), '') is not null
    or nullif(btrim(coalesce(p_dimensiones->>'turno_id', '')), '') is not null
    or coalesce((p_dimensiones->>'comun_confirmado')::boolean, false)
    or nullif(btrim(coalesce(p_dimensiones->>'motivo_comun', '')), '') is not null);
  v_solo boolean := p_cuenta is null and p_cliente_cuenta is null and p_costo_centavos is null and p_socio_id is null and p_beneficiario_id is null and not coalesce(p_aprobar_revision_propina, false);
  v_res jsonb; v_dres jsonb; v_ok boolean;
begin
  if nullif(btrim(coalesce(p_patron, '')), '') is not null and p_cuenta is null then
    raise sqlstate 'FZ400' using message = 'Para enseñar una regla, elegí la cuenta de la propuesta.';
  end if;
  if v_solo then
    if not v_dim then raise sqlstate 'FZ400' using message = 'Indicá qué corregir de la propuesta.'; end if;
    v_res := finperz_privado.corregir_dimensiones_propuesta(p_propuesta, p_dimensiones);
  elsif v_dim and ((p_dimensiones ? 'sucursal_id' and nullif(btrim(coalesce(p_dimensiones->>'sucursal_id', '')), '') is not null)
      or (p_dimensiones ? 'comun_confirmado' and not coalesce((p_dimensiones->>'comun_confirmado')::boolean, false))) then
    v_dres := finperz_privado.corregir_dimensiones_propuesta(p_propuesta, p_dimensiones);
    v_res := finperz_privado.corregir_propuesta(p_propuesta, p_cuenta, p_patron, p_cliente_cuenta, p_costo_centavos,
      p_aprobar_revision_propina, p_socio_id, p_beneficiario_id, p_clasificacion_retiro) || v_dres;
  else
    v_res := finperz_privado.corregir_propuesta(p_propuesta, p_cuenta, p_patron, p_cliente_cuenta, p_costo_centavos,
      p_aprobar_revision_propina, p_socio_id, p_beneficiario_id, p_clasificacion_retiro);
    if v_dim then
      v_dres := finperz_privado.corregir_dimensiones_propuesta(p_propuesta, p_dimensiones);
      v_res := v_res || v_dres;
    end if;
  end if;
  if v_valor then
    select not exists (select 1 from public.propuestas p join public.cuentas c on c.id = p.contrapartida_id
      where p.id = p_propuesta and c.tipo not in ('ingreso', 'egreso')) into v_ok;
    if not v_ok then
      raise sqlstate 'FZ400' using message = 'Sucursal, turno y compra común solo van en una cuenta de resultado.';
    end if;
  end if;
  return v_res;
end;
$$;
create function finperz_privado.parchear_funcion_261(p_firma regprocedure, p_ancla text, p_nuevo text)
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma);
begin
  if (length(v_def) - length(replace(v_def, p_ancla, ''))) <> length(p_ancla) then
    raise exception 'Falta el ancla única en %', p_firma;
  end if;
  execute replace(v_def, p_ancla, p_nuevo);
end;
$$;

-- 1. Carga manual: dimensiones opcionales por renglón de ingreso o gasto.
select finperz_privado.parchear_funcion_261('finperz_privado.registrar_asiento(uuid,date,text,text,jsonb,text,text)'::regprocedure,
  $a$      r.socio_id, r.beneficiario_retiro_id$a$,
  $a$      r.socio_id, r.beneficiario_retiro_id, r.sucursal_id, r.turno_id, r.comun_confirmado, r.motivo_comun$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.registrar_asiento(uuid,date,text,text,jsonb,text,text)'::regprocedure,
  $a$        socio_id uuid, beneficiario_retiro_id uuid$a$,
  $a$        socio_id uuid, beneficiario_retiro_id uuid,
        sucursal_id uuid, turno_id uuid, comun_confirmado boolean, motivo_comun text$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.registrar_asiento(uuid,date,text,text,jsonb,text,text)'::regprocedure,
  $a$      values (v_renglon_id, p_libro, v_renglon.socio_id, v_renglon.beneficiario_retiro_id);
    end if;
  end loop;$a$,
  $a$      values (v_renglon_id, p_libro, v_renglon.socio_id, v_renglon.beneficiario_retiro_id);
    end if;
    perform finperz_privado.poner_dimension_renglon(v_renglon_id, p_libro, v_renglon.sucursal_id, v_renglon.turno_id, v_renglon.comun_confirmado, v_renglon.motivo_comun);
  end loop;$a$);

-- 2. Arqueo: sucursal y turno se guardan en el renglón de Diferencias de caja (5.6.01) si hay diferencia.
select finperz_privado.parchear_funcion_261('finperz_privado.registrar_arqueo_caja(uuid,jsonb)'::regprocedure,
  $a$  v_arqueo_id uuid;$a$,
  $a$  v_arqueo_id uuid; v_renglon_dif uuid;
  v_sucursal uuid := nullif(p_datos->>'sucursal_id', '')::uuid; v_turno uuid := nullif(p_datos->>'turno_id', '')::uuid;$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.registrar_arqueo_caja(uuid,jsonb)'::regprocedure,
  $a$  v_diferencia := v_contado - v_saldo_libro;$a$,
  $a$  v_diferencia := v_contado - v_saldo_libro;
  if v_sucursal is not null and not exists (select 1 from public.sucursales s where s.id = v_sucursal and s.libro_id = p_libro) then raise sqlstate 'FZ400' using message = 'La sucursal no pertenece a este libro.'; end if;
  if v_sucursal is not null and not exists (select 1 from public.sucursales s where s.id = v_sucursal and s.activa) then raise sqlstate 'FZ409' using message = 'La sucursal está desactivada.'; end if;
  if v_turno is not null and not exists (select 1 from public.turnos t where t.id = v_turno and t.libro_id = p_libro) then raise sqlstate 'FZ400' using message = 'El turno no pertenece a este libro.'; end if;
  if v_turno is not null and not exists (select 1 from public.turnos t where t.id = v_turno and t.activa) then raise sqlstate 'FZ409' using message = 'El turno está desactivado.'; end if;$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.registrar_arqueo_caja(uuid,jsonb)'::regprocedure,
  $a$        0, abs(v_diferencia), v_libro.moneda_base);$a$,
  $a$        0, abs(v_diferencia), v_libro.moneda_base);
    select id into v_renglon_dif from public.renglones where asiento_id = v_asiento.id and cuenta_id = v_cta_dif.id;
    perform finperz_privado.poner_dimension_renglon(v_renglon_dif, p_libro, v_sucursal, v_turno, false, null);$a$);

-- 3. Fudo: resuelve sucursal/turno por caja mapeada y horario.
select finperz_privado.parchear_funcion_261('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure,
  $a$  v_concepto_norm text;$a$,
  $a$  v_concepto_norm text; v_dim record;$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure,
  $a$    insert into public.propuestas (
      libro_id, importacion_id, linea, fecha, concepto, sentido, importe,$a$,
  $a$    select * into v_dim from finperz_privado.resolver_dimension_fudo(p_libro, v_fila.detalle, v_fudo_tipo in ('venta', 'anulacion', 'consumo_interno'));
    insert into public.propuestas (
      libro_id, importacion_id, linea, fecha, concepto, sentido, importe,$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure,
  $a$      medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id, fudo_canal_origen, fudo_detalle, requiere_ia
    )$a$,
  $a$      medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id, fudo_canal_origen, fudo_detalle, requiere_ia,
      sucursal_id, turno_id
    )$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure,
  $a$      v_fila.detalle, v_requiere_ia
    );$a$,
  $a$      v_fila.detalle, v_requiere_ia, v_dim.sucursal_id, v_dim.turno_id
    );$a$);

-- 4. Confirmar propuestas: copia sucursal, turno, marca y motivo a los renglones de resultado.
select finperz_privado.parchear_funcion_261('finperz_privado.confirmar_propuestas(uuid,jsonb)'::regprocedure,
  $a$      update public.propuestas set asiento_id = v_asiento.id where id = v_propuesta.id;$a$,
  $a$      update public.propuestas set asiento_id = v_asiento.id where id = v_propuesta.id;
      perform finperz_privado.copiar_dimensiones_propuesta(v_propuesta, v_asiento.id);$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.confirmar_propuestas(uuid,jsonb)'::regprocedure,
  $a$    update public.propuestas set asiento_id = v_asiento.id,
        contrapartida_id = finperz_privado.cuenta_destino_propuesta(v_propuesta)
      where id = v_propuesta.id;$a$,
  $a$    update public.propuestas set asiento_id = v_asiento.id,
        contrapartida_id = finperz_privado.cuenta_destino_propuesta(v_propuesta)
      where id = v_propuesta.id;
    perform finperz_privado.copiar_dimensiones_propuesta(v_propuesta, v_asiento.id);$a$);

-- 5. Resumen diario de Fudo: un asiento por día, ventas separadas por cuenta, sucursal y turno.
select finperz_privado.parchear_funcion_261('finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)'::regprocedure,
  $a$  v_orden integer := 0;$a$,
  $a$  v_orden integer := 0;
  v_renglon_id uuid; v_clave text;$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)'::regprocedure,
  $a$    v_prev := coalesce((v_neto_ventas->>(v_cuenta_venta::text))::bigint, 0);
    v_neto_ventas := v_neto_ventas || jsonb_build_object(v_cuenta_venta::text, (v_prev + v_signo * v_prop.importe)::text);$a$,
  $a$    v_clave := v_cuenta_venta::text || '|' || coalesce(v_prop.sucursal_id::text, '') || '|' || coalesce(v_prop.turno_id::text, '');
    v_prev := coalesce((v_neto_ventas->>v_clave)::bigint, 0);
    v_neto_ventas := v_neto_ventas || jsonb_build_object(v_clave, (v_prev + v_signo * v_prop.importe)::text);$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)'::regprocedure,
  $a$    select k::uuid as cuenta_id, v::bigint as monto
    from jsonb_each_text(v_neto_ventas) as t(k, v)
    join public.cuentas c on c.id = t.k::uuid
    where t.v::bigint <> 0
    order by c.codigo$a$,
  $a$    select split_part(k, '|', 1)::uuid as cuenta_id,
      nullif(split_part(k, '|', 2), '')::uuid as sucursal_id,
      nullif(split_part(k, '|', 3), '')::uuid as turno_id, v::bigint as monto
    from jsonb_each_text(v_neto_ventas) as t(k, v)
    join public.cuentas c on c.id = split_part(k, '|', 1)::uuid
    where t.v::bigint <> 0
    order by c.codigo, nullif(split_part(k, '|', 2), '')::uuid nulls first,
      nullif(split_part(k, '|', 3), '')::uuid nulls first$a$);
select finperz_privado.parchear_funcion_261('finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)'::regprocedure,
  $a$      case when v_kv.monto < 0 then v_monto else 0 end,
      case when v_kv.monto > 0 then v_monto else 0 end,
      v_libro.moneda_base);
  end loop;$a$,
  $a$      case when v_kv.monto < 0 then v_monto else 0 end,
      case when v_kv.monto > 0 then v_monto else 0 end,
      v_libro.moneda_base)
    returning id into v_renglon_id;
    if v_kv.sucursal_id is not null or v_kv.turno_id is not null then
      insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, turno_id, actualizado_por)
      values (v_renglon_id, p_libro, v_kv.sucursal_id, v_kv.turno_id, auth.uid());
    end if;
  end loop;$a$);

-- 6. Despachador de corregir_propuesta: dimensiones con o sin corrección de cuenta en la misma operación.
select finperz_privado.parchear_funcion_261('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure,
  $a$          p_datos->>'clasificacion_retiro'
        );$a$,
  $a$          p_datos->>'clasificacion_retiro',
          p_datos
        );$a$);
select finperz_privado.parchear_funcion_261('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure,
  $a$      else
        respuesta := finperz_privado.corregir_propuesta(
          (p_datos->>'propuesta_id')::uuid,
          nullif(p_datos->>'contrapartida_id', '')::uuid,
          p_datos->>'ensenar_regla',
          nullif(p_datos->>'cliente_cuenta_id', '')::uuid,
          case when coalesce(p_datos->>'costo_centavos', '') ~ '^[0-9]{1,18}$' then (p_datos->>'costo_centavos')::bigint else null end,
          coalesce((p_datos->>'aprobar_revision_propina')::boolean, false)
        );
      end if;$a$,
  $a$      else
        respuesta := finperz_privado.corregir_propuesta(
          (p_datos->>'propuesta_id')::uuid,
          nullif(p_datos->>'contrapartida_id', '')::uuid,
          p_datos->>'ensenar_regla',
          nullif(p_datos->>'cliente_cuenta_id', '')::uuid,
          case when coalesce(p_datos->>'costo_centavos', '') ~ '^[0-9]{1,18}$' then (p_datos->>'costo_centavos')::bigint else null end,
          coalesce((p_datos->>'aprobar_revision_propina')::boolean, false),
          null, null, null, p_datos
        );
      end if;$a$);

select finperz_privado.parchear_funcion_261('finperz_privado.revisar_propuesta_bandeja(jsonb)'::regprocedure,
  $a$  v_respuesta := finperz_privado.corregir_propuesta(
    v_propuesta.id, v_cuenta, case when v_campo is null then v_patron end
  );$a$,
  $a$  v_respuesta := finperz_privado.corregir_propuesta(
    v_propuesta.id, v_cuenta, case when v_campo is null then v_patron end,
    null, null, false, null, null, null, p_datos
  );$a$);

select finperz_privado.parchear_funcion_261('finperz_privado.reclasificar_dimension_renglon(uuid,jsonb)'::regprocedure,
  $a$    if coalesce((p_datos->>'comun_confirmado')::boolean, false) then raise sqlstate 'FZ400' using message = 'Una compra común no puede tener sucursal.'; end if;$a$,
  $a$    if coalesce((p_datos->>'comun_confirmado')::boolean, false)
       or (p_datos ? 'motivo_comun' and nullif(btrim(coalesce(p_datos->>'motivo_comun', '')), '') is not null) then raise sqlstate 'FZ400' using message = 'Una compra común no puede tener sucursal.'; end if;$a$);

drop function finperz_privado.parchear_funcion_261(regprocedure,text,text);
revoke all on function finperz_privado.resolver_dimension_fudo(uuid,jsonb,boolean),
  finperz_privado.copiar_dimensiones_propuesta(public.propuestas,uuid),
  finperz_privado.poner_dimension_renglon(uuid,uuid,uuid,uuid,boolean,text),
  finperz_privado.corregir_dimensiones_propuesta(uuid,jsonb),
  finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text,jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
commit;

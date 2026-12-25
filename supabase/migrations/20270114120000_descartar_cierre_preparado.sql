-- #364 · El dueño descarta un cierre preparado no aprobado. No toca movimientos ni períodos cerrados.

create function finperz_privado.descartar_cierre_preparado(p_libro uuid, p_mes date, p_pedido uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_periodo public.periodos;
  v_actor record;
  v_preparado_nombre text;
  v_otros jsonb;
begin
  select * into v_actor from finperz_privado.contexto_actor();
  if public.correo_verificado() is null or v_actor.actor_tipo <> 'persona'
    or v_actor.canal = 'mcp' or auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege using constraint = 'cierre_descartar_solo_persona',
      message = 'Solo la persona dueña puede descartar un cierre preparado.';
  end if;
  if p_mes is null or extract(day from p_mes) <> 1 then
    raise sqlstate 'FZ400' using message = 'mes: indicá un mes válido.';
  end if;
  if p_pedido is null then
    raise sqlstate 'FZ400' using message = 'pedido_id: indicá un pedido de cierre válido.';
  end if;

  -- Primero el libro, como la aprobación y la preparación; después el pedido.
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then
    raise insufficient_privilege using constraint = 'cierre_descartar_solo_dueno',
      message = 'Solo la persona dueña puede descartar un cierre preparado.';
  end if;

  select * into v_periodo from public.periodos
    where libro_id = p_libro and mes = p_mes for update;
  select coalesce(jsonb_agg(jsonb_build_object('mes', to_char(mes, 'YYYY-MM'), 'pedido_id', id) order by mes), '[]'::jsonb)
    into v_otros from public.periodos where libro_id = p_libro and aprobado_por is null;

  if v_periodo.id is null then
    return jsonb_build_object('descartado', false, 'libro_id', p_libro, 'mes', to_char(p_mes, 'YYYY-MM'),
      'pedido_id', p_pedido, 'otros_preparados', v_otros,
      'mensaje', 'Ya no había un pedido de cierre preparado para este mes.');
  end if;
  if v_periodo.aprobado_por is not null then
    raise sqlstate 'FZ409' using constraint = 'periodos_cerrados_inmutables',
      message = 'El período está cerrado.';
  end if;
  if v_periodo.id is distinct from p_pedido then
    raise sqlstate 'FZ409' using constraint = 'periodo_cierre_otro_pedido',
      message = 'El pedido de cierre cambió. Mirá el mes de nuevo antes de descartarlo.';
  end if;

  select coalesce(nullif(trim(raw_user_meta_data->>'nombre'), ''),
      nullif(trim(raw_user_meta_data->>'full_name'), ''), email)
    into v_preparado_nombre from auth.users where id = v_periodo.preparado_por;
  delete from public.periodos where id = v_periodo.id;
  update public.libros set revision_periodos = revision_periodos + 1 where id = v_libro.id;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'descartar_cierre_preparado', jsonb_build_object(
    'periodo_id', v_periodo.id, 'libro_id', p_libro, 'mes', v_periodo.mes,
    'preparado_por', v_periodo.preparado_por, 'preparado_nombre', v_preparado_nombre,
    'preparado_en', v_periodo.preparado_en, 'preparado_actor_tipo', v_periodo.preparado_actor_tipo,
    'preparado_canal', v_periodo.preparado_canal, 'resultado_control', v_periodo.resultado_control));

  select coalesce(jsonb_agg(jsonb_build_object('mes', to_char(mes, 'YYYY-MM'), 'pedido_id', id) order by mes), '[]'::jsonb)
    into v_otros from public.periodos where libro_id = p_libro and aprobado_por is null;
  return jsonb_build_object('descartado', true, 'libro_id', p_libro, 'mes', to_char(p_mes, 'YYYY-MM'),
    'pedido_id', p_pedido, 'otros_preparados', v_otros);
end;
$$;

-- La aprobación de un pedido que ya no existe lo dice con claridad y nunca aprueba otro pedido del mismo mes.
create or replace function public.consultar_aprobacion_cierre(p_clave uuid, p_periodo uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_periodo public.periodos;
  v_respuesta jsonb;
begin
  perform finperz_privado.exigir_actor_cierre();
  select p.* into v_periodo from public.periodos p where p.id = p_periodo;
  if not found then
    raise sqlstate 'FZ409' using constraint = 'periodo_cierre_no_existe',
      message = 'Este pedido de cierre ya no existe. Volvé a prepararlo.';
  end if;
  select * into strict v_libro from public.libros where id = v_periodo.libro_id;
  if not public.tiene_permiso(v_libro.sujeto_id, 'ver') then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_cierre(v_libro.sujeto_id);
  p_motivo := nullif(trim(p_motivo), '');
  v_respuesta := finperz_privado.respuesta_aprobacion(p_clave, p_periodo, p_motivo);
  if v_respuesta is not null then return v_respuesta; end if;
  if v_periodo.aprobado_por is not null then
    raise sqlstate 'FZ409' using message = 'El período está cerrado.';
  end if;
  perform finperz_privado.exigir_cierres_anteriores(v_libro.id, v_libro.fecha_arranque, v_periodo.mes);
  if v_periodo.resultado_control = 'advertencia' and p_motivo is null then
    raise sqlstate 'FZ409' using message = 'Hay un control con advertencia. Aceptá la diferencia con un motivo para cerrar.';
  end if;
  return null;
end;
$$;

create or replace function public.aprobar_cierre(p_clave uuid, p_periodo uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_periodo public.periodos;
  v_nombre text;
  v_respuesta jsonb;
begin
  perform finperz_privado.exigir_actor_cierre();
  select p.* into v_periodo from public.periodos p where p.id = p_periodo;
  if not found then
    raise sqlstate 'FZ409' using constraint = 'periodo_cierre_no_existe',
      message = 'Este pedido de cierre ya no existe. Volvé a prepararlo.';
  end if;
  select * into strict v_libro from public.libros where id = v_periodo.libro_id;
  if not public.tiene_permiso(v_libro.sujeto_id, 'ver') then raise no_data_found; end if;
  p_motivo := nullif(trim(p_motivo), '');
  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
  values (auth.uid(), p_clave, 'aprobar_cierre', jsonb_build_object('periodo_id', p_periodo, 'motivo_diferencia', p_motivo))
  on conflict do nothing;
  perform 1 from finperz_privado.claves_idempotencia where usuario_id = auth.uid() and clave = p_clave for update;
  select * into strict v_libro from public.libros where id = v_libro.id for no key update;
  perform finperz_privado.exigir_permiso_cierre(v_libro.sujeto_id);
  v_respuesta := finperz_privado.respuesta_aprobacion(p_clave, p_periodo, p_motivo);
  if v_respuesta is not null then return v_respuesta; end if;

  select * into v_periodo from public.periodos where id = p_periodo;
  if not found then
    raise sqlstate 'FZ409' using constraint = 'periodo_cierre_no_existe',
      message = 'Este pedido de cierre ya no existe. Volvé a prepararlo.';
  end if;
  if v_periodo.aprobado_por is not null then
    raise sqlstate 'FZ409' using message = 'El período está cerrado.';
  end if;
  perform finperz_privado.exigir_cierres_anteriores(v_libro.id, v_libro.fecha_arranque, v_periodo.mes);
  if v_periodo.resultado_control = 'ok' and p_motivo is not null then
    raise sqlstate 'FZ400' using message = 'El control no tiene una diferencia para aceptar.';
  end if;

  select coalesce(nullif(trim(raw_user_meta_data->>'nombre'), ''),
      nullif(trim(raw_user_meta_data->>'full_name'), ''), public.correo_verificado())
    into strict v_nombre from auth.users where id = auth.uid();
  update public.periodos
    set aprobado_por = auth.uid(), nombre_aprobador = v_nombre, aprobado_en = now(), motivo_diferencia = p_motivo
    where id = p_periodo returning * into v_periodo;
  update public.libros set revision_periodos = revision_periodos + 1 where id = v_libro.id;
  v_respuesta := jsonb_build_object('id', p_periodo, 'estado', v_periodo.estado, 'aprobado_por', v_periodo.aprobado_por,
    'nombre_aprobador', v_periodo.nombre_aprobador);
  perform finperz_privado.auditar(v_libro.sujeto_id, 'aprobar_cierre',
    jsonb_build_object('periodo_id', p_periodo, 'libro_id', v_libro.id, 'mes', v_periodo.mes,
      'motivo_diferencia', p_motivo, 'nombre_aprobador', v_periodo.nombre_aprobador));
  update finperz_privado.claves_idempotencia set respuesta = v_respuesta
    where usuario_id = auth.uid() and clave = p_clave;
  return v_respuesta;
end;
$$;

do $parche$
declare
  v_def text := pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure);
  c_ancla constant text := $q$    when 'inicializar_mis_finanzas' then$q$;
begin
  if length(v_def) - length(replace(v_def, c_ancla, '')) <> length(c_ancla) then
    raise exception 'Falta el ancla única % en ejecutar_comando', c_ancla;
  end if;
  execute replace(v_def, c_ancla, $q$    when 'descartar_cierre_preparado' then
      respuesta := finperz_privado.descartar_cierre_preparado(
        (p_datos->>'libro_id')::uuid, (p_datos->>'mes')::date, (p_datos->>'pedido_id')::uuid);
$q$ || c_ancla);
end;
$parche$;

revoke all on function finperz_privado.descartar_cierre_preparado(uuid, date, uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
revoke all on function public.consultar_aprobacion_cierre(uuid, uuid, text), public.aprobar_cierre(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.consultar_aprobacion_cierre(uuid, uuid, text) to authenticated;
grant execute on function public.aprobar_cierre(uuid, uuid, text) to finperz_aprobador;

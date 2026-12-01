-- F1-05: el pedido pendiente y la aprobación humana viven en el mismo período del libro.
alter table public.libros add column revision_periodos bigint not null default 0;

-- Las altas por correo son interactivas. Auth registra el tipo al crear la cuenta y firma ese dato.
create function finperz_privado.identificar_alta_por_correo()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.raw_app_meta_data->>'provider' = 'email' and not (new.raw_app_meta_data ? 'actor_tipo') then
    new.raw_app_meta_data := new.raw_app_meta_data || '{"actor_tipo":"persona"}'::jsonb;
  end if;
  return new;
end;
$$;

create trigger identificar_alta_por_correo before insert on auth.users
  for each row execute function finperz_privado.identificar_alta_por_correo();

create function finperz_privado.contexto_actor()
returns table (actor_tipo text, canal text)
language plpgsql stable set search_path = '' as $$
begin
  actor_tipo := auth.jwt()->>'actor_tipo';
  canal := auth.jwt()->>'canal';
  if actor_tipo is null or actor_tipo not in ('persona', 'ia', 'proceso')
    or canal is null or canal not in ('app', 'api', 'mcp', 'tarea_programada') then
    raise insufficient_privilege using constraint = 'contexto_actor_requerido',
      message = 'La operación requiere un tipo de actor y un canal válidos.';
  end if;
  return next;
end;
$$;

alter table public.auditoria alter column actor_tipo drop default, alter column canal drop default;

create or replace function finperz_privado.auditar(p_sujeto uuid, p_accion text, p_detalle jsonb)
returns void language sql set search_path = '' as $$
  insert into public.auditoria (sujeto_id, actor_id, actor_tipo, canal, accion, detalle)
  select p_sujeto, auth.uid(), contexto.actor_tipo, contexto.canal, p_accion, p_detalle
  from finperz_privado.contexto_actor() contexto;
$$;

create table public.periodos (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  mes date not null check (extract(day from mes) = 1),
  resultado_control text not null check (resultado_control in ('ok', 'advertencia')),
  preparado_por uuid not null references public.usuarios,
  preparado_en timestamptz not null default now(),
  preparado_actor_tipo text not null check (preparado_actor_tipo in ('persona', 'ia', 'proceso')),
  preparado_canal text not null check (preparado_canal in ('app', 'api', 'mcp', 'tarea_programada')),
  aprobado_por uuid references public.usuarios,
  nombre_aprobador text,
  aprobado_en timestamptz,
  motivo_diferencia text check (length(trim(motivo_diferencia)) between 1 and 300),
  estado text generated always as (case when aprobado_por is null then 'listo_para_cerrar' else 'cerrado' end) stored,
  unique (libro_id, mes),
  constraint periodos_aprobacion_completa check (num_nonnulls(aprobado_por, nombre_aprobador, aprobado_en) in (0, 3)),
  constraint periodos_advertencia_con_motivo check (
    aprobado_por is null or resultado_control <> 'advertencia' or motivo_diferencia is not null
  )
);

alter table public.periodos enable row level security;
revoke all on public.periodos from public, anon, authenticated, service_role;
grant select on public.periodos to authenticated;
create policy periodos_visibles on public.periodos for select to authenticated
  using (exists (select 1 from public.libros l where l.id = periodos.libro_id));

create function finperz_privado.rechazar_cambio_periodo_cerrado()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'TRUNCATE' or old.aprobado_por is not null then
    raise sqlstate 'FZ409' using constraint = 'periodos_cerrados_inmutables',
      message = 'El período está cerrado.';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger periodos_cerrados_inmutables before update or delete on public.periodos
  for each row execute function finperz_privado.rechazar_cambio_periodo_cerrado();
create trigger periodos_cerrados_truncate before truncate on public.periodos
  for each statement execute function finperz_privado.rechazar_cambio_periodo_cerrado();

create function finperz_privado.exigir_periodo_abierto(p_libro uuid, p_fecha date)
returns void language plpgsql set search_path = '' as $$
begin
  -- Es el mismo bloqueo que usa la numeración y la aprobación del cierre.
  perform 1 from public.libros where id = p_libro for no key update;
  if exists (
    select 1 from public.periodos
    where libro_id = p_libro and mes = date_trunc('month', p_fecha::timestamp)::date and aprobado_por is not null
  ) then
    raise sqlstate 'FZ409' using constraint = 'periodo_cerrado',
      message = format('El período %s está cerrado. Para corregir, registrá una reversa en un mes abierto.',
        to_char(p_fecha, 'MM/YYYY'));
  end if;
end;
$$;

create function finperz_privado.verificar_periodo_asiento()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then perform finperz_privado.exigir_periodo_abierto(old.libro_id, old.fecha); end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'INSERT' or (new.libro_id, new.fecha) is distinct from (old.libro_id, old.fecha) then
    perform finperz_privado.exigir_periodo_abierto(new.libro_id, new.fecha);
  end if;
  return new;
end;
$$;

create trigger asientos_fecha_periodo_abierto before insert or update or delete on public.asientos
  for each row execute function finperz_privado.verificar_periodo_asiento();

create function finperz_privado.verificar_periodo_renglon()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_asiento public.asientos;
begin
  if tg_op <> 'INSERT' then
    select * into v_asiento from public.asientos where id = old.asiento_id;
    perform finperz_privado.exigir_periodo_abierto(v_asiento.libro_id, v_asiento.fecha);
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'INSERT' or new.asiento_id is distinct from old.asiento_id then
    select * into v_asiento from public.asientos where id = new.asiento_id;
    perform finperz_privado.exigir_periodo_abierto(v_asiento.libro_id, v_asiento.fecha);
  end if;
  return new;
end;
$$;

create trigger renglones_fecha_periodo_abierto before insert or update or delete on public.renglones
  for each row execute function finperz_privado.verificar_periodo_renglon();

create function finperz_privado.preparar_cierre(p_libro uuid, p_mes date, p_resultado text, p_actor_tipo text, p_canal text)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_id uuid;
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  if not (public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas')
      or public.tiene_permiso(v_libro.sujeto_id, 'aprobar_cierre')) then
    raise insufficient_privilege;
  end if;
  if p_mes < date_trunc('month', v_libro.fecha_arranque::timestamp)::date then
    raise sqlstate 'FZ400' using message = 'El período es anterior al inicio del libro.';
  end if;
  if exists (select 1 from public.periodos where libro_id = p_libro and mes = p_mes) then
    raise sqlstate 'FZ409' using message = 'El período ya tiene un pedido de cierre.';
  end if;

  insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
  values (p_libro, p_mes, p_resultado, auth.uid(), p_actor_tipo, p_canal) returning id into v_id;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'preparar_cierre',
    jsonb_build_object('periodo_id', v_id, 'libro_id', p_libro, 'mes', p_mes, 'control_de_ejemplo', p_resultado));
  return v_id;
end;
$$;

-- El motor transmite actor_tipo y canal por el contexto autenticado de la transacción.
create function finperz_privado.exigir_actor_cierre()
returns void language plpgsql set search_path = '' as $$
begin
  if auth.jwt()->>'aal' is distinct from 'aal2' then
    raise insufficient_privilege using constraint = 'cierre_aal2',
      message = 'Verificá el segundo factor para aprobar el cierre.';
  end if;
  if auth.jwt()->>'actor_tipo' is distinct from 'persona' then
    raise insufficient_privilege using constraint = 'cierre_actor_persona',
      message = 'Solo una persona puede aprobar el cierre.';
  end if;
  perform finperz_privado.contexto_actor();
end;
$$;

-- La identidad se toma de la sesión verificada y el permiso se relee en la base al aprobar.
create function finperz_privado.exigir_permiso_cierre(p_sujeto uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  perform 1 from public.membresias
    where sujeto_id = p_sujeto and usuario_id = auth.uid()
      and rol in ('dueño', 'contador') and 'aprobar_cierre' = any(permisos)
    for share;
  if not found then raise insufficient_privilege; end if;
end;
$$;

create function finperz_privado.respuesta_aprobacion(p_clave uuid, p_periodo uuid, p_motivo text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
begin
  select * into v_pedido from finperz_privado.claves_idempotencia where usuario_id = auth.uid() and clave = p_clave;
  if not found then return null; end if;
  if v_pedido.operacion <> 'aprobar_cierre' or v_pedido.datos <> jsonb_build_object(
    'periodo_id', p_periodo, 'motivo_diferencia', p_motivo
  ) then
    raise unique_violation using message = 'Clave de idempotencia reutilizada con otros datos';
  end if;
  return v_pedido.respuesta;
end;
$$;

create function finperz_privado.exigir_cierres_anteriores(p_libro uuid, p_arranque date, p_mes date)
returns void language plpgsql set search_path = '' as $$
declare
  v_mes_abierto date;
begin
  select serie.mes::date into v_mes_abierto
    from generate_series(date_trunc('month', p_arranque::timestamp),
      p_mes::timestamp - interval '1 month', interval '1 month') as serie(mes)
    where not exists (
      select 1 from public.periodos p
        where p.libro_id = p_libro and p.mes = serie.mes::date and p.aprobado_por is not null
    )
    order by serie.mes limit 1;
  if found then
    raise sqlstate 'FZ409' using constraint = 'periodos_cierre_en_orden',
      message = format('Cerrá primero el período %s de este libro.', to_char(v_mes_abierto, 'MM/YYYY'));
  end if;
end;
$$;

-- La API puede recuperar una respuesta idempotente antes de pedir otro código de segundo factor.
create function public.consultar_aprobacion_cierre(p_clave uuid, p_periodo uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_periodo public.periodos;
  v_respuesta jsonb;
begin
  perform finperz_privado.exigir_actor_cierre();
  select p.* into v_periodo from public.periodos p join public.libros l on l.id = p.libro_id
    where p.id = p_periodo and public.tiene_permiso(l.sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  select * into strict v_libro from public.libros where id = v_periodo.libro_id;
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

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'finperz_aprobador') then
    create role finperz_aprobador nologin noinherit;
  elsif exists (select 1 from pg_roles where rolname = 'finperz_aprobador' and
     (rolcanlogin or rolsuper or rolbypassrls or rolinherit or rolcreaterole or rolcreatedb or rolreplication)) then
    raise exception 'finperz_aprobador debe ser un rol sin login, herencia ni privilegios administrativos';
  end if;
end;
$$;

grant finperz_aprobador to finperz_motor with inherit false, set true;
grant usage on schema public to finperz_aprobador;

create function public.aprobar_cierre(p_clave uuid, p_periodo uuid, p_motivo text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_periodo public.periodos;
  v_nombre text;
  v_respuesta jsonb;
begin
  perform finperz_privado.exigir_actor_cierre();
  select l.* into v_libro from public.periodos p join public.libros l on l.id = p.libro_id
    where p.id = p_periodo and public.tiene_permiso(l.sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  p_motivo := nullif(trim(p_motivo), '');
  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
  values (auth.uid(), p_clave, 'aprobar_cierre', jsonb_build_object('periodo_id', p_periodo, 'motivo_diferencia', p_motivo))
  on conflict do nothing;
  -- Si otra operación usó la clave concurrentemente, validá la firma después de que termine.
  perform 1 from finperz_privado.claves_idempotencia where usuario_id = auth.uid() and clave = p_clave for update;
  select * into strict v_libro from public.libros where id = v_libro.id for no key update;
  perform finperz_privado.exigir_permiso_cierre(v_libro.sujeto_id);
  v_respuesta := finperz_privado.respuesta_aprobacion(p_clave, p_periodo, p_motivo);
  if v_respuesta is not null then return v_respuesta; end if;

  select * into strict v_periodo from public.periodos where id = p_periodo;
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
  -- Una transacción con una instantánea anterior falla al intentar tomar el bloqueo del libro.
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

revoke all on function public.consultar_aprobacion_cierre(uuid, uuid, text), public.aprobar_cierre(uuid, uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.consultar_aprobacion_cierre(uuid, uuid, text) to authenticated;
grant execute on function public.aprobar_cierre(uuid, uuid, text) to finperz_aprobador;
revoke all on all functions in schema finperz_privado from public, anon, authenticated, service_role;

create or replace function public.ejecutar_comando(p_clave uuid, p_operacion text, p_datos jsonb)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
  v_actor_tipo text;
  v_canal text;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  select actor_tipo, canal into v_actor_tipo, v_canal from finperz_privado.contexto_actor();
  if v_actor_tipo <> 'persona' and p_operacion is distinct from 'preparar_cierre' then raise insufficient_privilege; end if;
  if p_operacion = 'guardar_cotizacion_manual' and (p_datos ? 'origen' or p_datos ? 'fuente') then
    raise invalid_parameter_value;
  end if;
  if p_operacion = 'crear_sujeto' and p_datos->>'cuit' ~ '^[0-9]{2}-[0-9]{8}-[0-9]$' then
    p_datos := jsonb_set(p_datos, '{cuit}', to_jsonb(replace(p_datos->>'cuit', '-', '')));
  end if;

  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
  values (auth.uid(), p_clave, p_operacion, p_datos) on conflict do nothing;
  select * into strict v_pedido from finperz_privado.claves_idempotencia
    where usuario_id = auth.uid() and clave = p_clave for update;

  if v_pedido.operacion <> p_operacion or v_pedido.datos <> p_datos then
    raise unique_violation using message = 'Clave de idempotencia reutilizada con otros datos';
  end if;
  if v_pedido.respuesta is not null then
    return query select v_pedido.respuesta, true;
    return;
  end if;

  case p_operacion
    when 'crear_sujeto' then
      respuesta := jsonb_build_object('id', finperz_privado.crear_sujeto(
        p_datos->>'nombre', p_datos->>'tipo', p_datos->>'cuit', p_datos->>'condicion',
        p_datos->>'categoria', (p_datos->>'desde')::date));
    when 'cambiar_condicion_fiscal' then
      perform finperz_privado.cambiar_condicion_fiscal(
        v_sujeto, p_datos->>'condicion', p_datos->>'categoria', (p_datos->>'desde')::date);
      respuesta := '{}';
    when 'invitar_contador' then
      respuesta := jsonb_build_object('id', finperz_privado.invitar_contador(v_sujeto, p_datos->>'correo'));
    when 'aceptar_invitacion' then
      respuesta := jsonb_build_object('sujeto_id', finperz_privado.aceptar_invitacion((p_datos->>'invitacion_id')::uuid));
    when 'cambiar_permisos_contador' then
      if jsonb_typeof(p_datos->'permisos') is distinct from 'array' then raise invalid_parameter_value; end if;
      perform finperz_privado.cambiar_permisos_contador(
        v_sujeto, (p_datos->>'usuario_id')::uuid, array(select jsonb_array_elements_text(p_datos->'permisos')));
      respuesta := '{}';
    when 'preparar_cierre' then
      respuesta := jsonb_build_object('id', finperz_privado.preparar_cierre(
        (p_datos->>'libro_id')::uuid, (p_datos->>'mes')::date, p_datos->>'resultado_control',
        v_actor_tipo, v_canal));
    when 'cargar_plan_gastronomia' then
      perform finperz_privado.cargar_plan_gastronomia((p_datos->>'libro_id')::uuid);
      respuesta := '{}';
    when 'borrar_cuenta', 'desactivar_cuenta' then
      perform finperz_privado.modificar_cuenta(
        (p_datos->>'libro_id')::uuid, (p_datos->>'cuenta_id')::uuid, p_operacion = 'borrar_cuenta');
      respuesta := '{}';
    when 'guardar_cotizacion_manual' then
      respuesta := jsonb_build_object('id', finperz_privado.guardar_cotizacion_manual(
        v_sujeto, (p_datos->>'fecha')::date, p_datos->>'tipo', p_datos->>'valor_millonesimas'));
    when 'registrar_asiento' then
      respuesta := finperz_privado.registrar_asiento((p_datos->>'libro_id')::uuid, (p_datos->>'fecha')::date,
        p_datos->>'tipo', p_datos->>'motivo', p_datos->'renglones', v_actor_tipo, v_canal);
    when 'revertir_asiento' then
      respuesta := finperz_privado.revertir_asiento((p_datos->>'asiento_id')::uuid, (p_datos->>'fecha')::date,
        p_datos->>'motivo', v_actor_tipo, v_canal);
    else
      raise invalid_parameter_value;
  end case;

  update finperz_privado.claves_idempotencia set respuesta = ejecutar_comando.respuesta
    where usuario_id = auth.uid() and clave = p_clave;
  repetido := false;
  return next;
end;
$$;

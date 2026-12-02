-- F1-07: el secreto del asistente se entrega una sola vez y nunca entra en Postgres.
create table finperz_privado.credenciales_mcp (
  id uuid primary key default gen_random_uuid(),
  sujeto_id uuid not null references public.sujetos,
  creador_id uuid not null references public.usuarios,
  nombre text not null check (length(trim(nombre)) between 1 and 120),
  hash text not null unique check (hash ~ '^[0-9a-f]{64}$'),
  creada_en timestamptz not null default statement_timestamp(),
  vence_en timestamptz not null,
  revocada_en timestamptz,
  ultimo_uso_en timestamptz,
  check (vence_en > creada_en and vence_en <= creada_en + interval '90 days')
);

create index credenciales_mcp_por_sujeto on finperz_privado.credenciales_mcp (sujeto_id, creada_en, id);
alter table finperz_privado.credenciales_mcp enable row level security;
revoke all on finperz_privado.credenciales_mcp from public, anon, authenticated, service_role;
create policy credenciales_mcp_privadas on finperz_privado.credenciales_mcp for select to authenticated using (false);

alter table public.auditoria add column credencial_id uuid references finperz_privado.credenciales_mcp;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'finperz_mcp') then
    create role finperz_mcp nologin noinherit;
  elsif exists (
    select 1 from pg_roles where rolname = 'finperz_mcp' and
      (rolcanlogin or rolsuper or rolbypassrls or rolinherit or rolcreaterole or rolcreatedb or rolreplication)
  ) then
    raise exception 'finperz_mcp debe ser un rol sin login, herencia ni privilegios administrativos';
  end if;
end;
$$;

grant finperz_mcp to finperz_motor with inherit false, set true;
grant usage on schema public to finperz_mcp;

create function finperz_privado.credencial_mcp_vigente(p_vence timestamptz)
returns boolean language sql stable set search_path = '' as $$
  select p_vence > statement_timestamp();
$$;

create function finperz_privado.credencial_mcp_sin_revocar(p_revocada timestamptz)
returns boolean language sql immutable set search_path = '' as $$
  select p_revocada is null;
$$;

create function public.canjear_credencial_mcp(p_hash text)
returns table (usuario_id uuid, sujeto_id uuid, credencial_id uuid)
language sql security definer set search_path = '' as $$
  update finperz_privado.credenciales_mcp c set ultimo_uso_en = statement_timestamp()
    where c.hash = p_hash
      and finperz_privado.credencial_mcp_vigente(c.vence_en)
      and finperz_privado.credencial_mcp_sin_revocar(c.revocada_en)
      and exists (select 1 from public.membresias m where m.sujeto_id = c.sujeto_id and m.usuario_id = c.creador_id)
      and exists (select 1 from auth.users u where u.id = c.creador_id and u.email_confirmed_at is not null)
  returning c.creador_id, c.sujeto_id, c.id;
$$;

revoke all on function public.canjear_credencial_mcp(text) from public, anon, authenticated, service_role;
grant execute on function public.canjear_credencial_mcp(text) to finperz_mcp;

-- La seguridad por fila limita incluso una credencial cuyo creador pertenece a varios sujetos.
create function finperz_privado.en_ambito_mcp(p_sujeto uuid)
returns boolean language sql stable set search_path = '' as $$
  select case when auth.jwt()->>'canal' = 'mcp' then
    auth.jwt()->>'actor_tipo' = 'ia' and exists (
      select 1 from finperz_privado.credenciales_mcp c
      where c.id = nullif(auth.jwt()->>'credencial_id', '')::uuid
        and c.sujeto_id = p_sujeto and c.creador_id = auth.uid()
        and finperz_privado.credencial_mcp_vigente(c.vence_en)
        and finperz_privado.credencial_mcp_sin_revocar(c.revocada_en)
    )
  else auth.jwt()->>'credencial_id' is null end;
$$;

create or replace function public.tiene_permiso(p_sujeto uuid, p_permiso text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'aal' = 'aal2' and finperz_privado.en_ambito_mcp(p_sujeto), false) and exists (
    select 1 from public.membresias m
    where m.sujeto_id = p_sujeto and m.usuario_id = auth.uid() and p_permiso = any(m.permisos)
  );
$$;

create or replace function public.es_dueno(p_sujeto uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'aal' = 'aal2' and finperz_privado.en_ambito_mcp(p_sujeto), false) and exists (
    select 1 from public.membresias m
    where m.sujeto_id = p_sujeto and m.usuario_id = auth.uid() and m.rol = 'dueño'
  );
$$;

create or replace function finperz_privado.auditar(p_sujeto uuid, p_accion text, p_detalle jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_contexto record;
  v_nombre text;
begin
  if finperz_privado.en_ambito_mcp(p_sujeto) is distinct from true then raise insufficient_privilege; end if;
  select * into v_contexto from finperz_privado.contexto_actor();
  if v_contexto.canal = 'mcp' then
    select coalesce(nullif(trim(raw_user_meta_data->>'nombre'), ''),
      nullif(trim(raw_user_meta_data->>'full_name'), ''), auth.uid()::text)
      into strict v_nombre from auth.users where id = auth.uid();
    p_detalle := p_detalle || jsonb_build_object('actuacion', format('IA en nombre de %s por MCP', v_nombre));
  end if;
  insert into public.auditoria (sujeto_id, actor_id, actor_tipo, canal, accion, detalle, credencial_id)
  values (p_sujeto, auth.uid(), v_contexto.actor_tipo, v_contexto.canal, p_accion, p_detalle,
    nullif(auth.jwt()->>'credencial_id', '')::uuid);
end;
$$;

create function finperz_privado.exigir_persona_para_credencial(p_sujeto uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_contexto record;
begin
  select * into v_contexto from finperz_privado.contexto_actor();
  if public.correo_verificado() is null or v_contexto.actor_tipo <> 'persona'
    or v_contexto.canal not in ('app', 'api') or not public.tiene_permiso(p_sujeto, 'ver') then
    raise insufficient_privilege;
  end if;
end;
$$;

create function finperz_privado.auditar_gestion_credencial(p_sujeto uuid, p_accion text, p_credencial uuid)
returns void language sql set search_path = '' as $$
  insert into public.auditoria (sujeto_id, actor_id, actor_tipo, canal, accion, detalle, credencial_id)
  select p_sujeto, auth.uid(), contexto.actor_tipo, contexto.canal, p_accion, '{}'::jsonb, p_credencial
  from finperz_privado.contexto_actor() contexto;
$$;

create function finperz_privado.respuesta_credencial_mcp(p_clave uuid, p_operacion text, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
begin
  select * into v_pedido from finperz_privado.claves_idempotencia where usuario_id = auth.uid() and clave = p_clave;
  if not found then return null; end if;
  if v_pedido.operacion <> p_operacion or v_pedido.datos <> p_datos then
    raise unique_violation using message = 'Clave de idempotencia reutilizada con otros datos';
  end if;
  return v_pedido.respuesta;
end;
$$;

create function public.repeticion_credencial_mcp(p_clave uuid, p_sujeto uuid, p_nombre text, p_dias integer)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform finperz_privado.exigir_persona_para_credencial(p_sujeto);
  return finperz_privado.respuesta_credencial_mcp(p_clave, 'crear_credencial_mcp',
    jsonb_build_object('sujeto_id', p_sujeto, 'nombre', p_nombre, 'dias', p_dias));
end;
$$;

create function public.crear_credencial_mcp(p_clave uuid, p_sujeto uuid, p_nombre text, p_dias integer, p_hash text)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_datos jsonb := jsonb_build_object('sujeto_id', p_sujeto, 'nombre', p_nombre, 'dias', p_dias);
  v_credencial finperz_privado.credenciales_mcp;
begin
  perform finperz_privado.exigir_persona_para_credencial(p_sujeto);
  if p_dias is null or p_dias not between 1 and 90 then raise invalid_parameter_value; end if;
  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
    values (auth.uid(), p_clave, 'crear_credencial_mcp', v_datos) on conflict do nothing;
  perform 1 from finperz_privado.claves_idempotencia where usuario_id = auth.uid() and clave = p_clave for update;
  respuesta := finperz_privado.respuesta_credencial_mcp(p_clave, 'crear_credencial_mcp', v_datos);
  repetido := respuesta is not null;
  if not repetido then
    insert into finperz_privado.credenciales_mcp (sujeto_id, creador_id, nombre, hash, vence_en)
    values (p_sujeto, auth.uid(), p_nombre, p_hash, statement_timestamp() + p_dias * interval '1 day')
    returning * into v_credencial;
    respuesta := jsonb_build_object('id', v_credencial.id, 'nombre', v_credencial.nombre,
      'sujeto_id', p_sujeto, 'creada_en', v_credencial.creada_en, 'vence_en', v_credencial.vence_en);
    perform finperz_privado.auditar_gestion_credencial(p_sujeto, 'crear_credencial_mcp', v_credencial.id);
    update finperz_privado.claves_idempotencia set respuesta = crear_credencial_mcp.respuesta
      where usuario_id = auth.uid() and clave = p_clave;
  end if;
  return next;
end;
$$;

create function public.revocar_credencial_mcp(p_clave uuid, p_sujeto uuid, p_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_datos jsonb := jsonb_build_object('sujeto_id', p_sujeto, 'credencial_id', p_id);
  v_respuesta jsonb;
  v_revocada timestamptz;
begin
  if public.correo_verificado() is null or not exists (
    select 1 from finperz_privado.contexto_actor() c where c.actor_tipo = 'persona' and c.canal in ('api', 'app')
  ) then raise insufficient_privilege; end if;
  -- El creador también puede revocar si quedó fuera del sujeto.
  if not exists (
    select 1 from finperz_privado.credenciales_mcp c
    where c.id = p_id and c.sujeto_id = p_sujeto and (c.creador_id = auth.uid() or public.es_dueno(p_sujeto))
  ) then raise no_data_found; end if;
  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
    values (auth.uid(), p_clave, 'revocar_credencial_mcp', v_datos) on conflict do nothing;
  perform 1 from finperz_privado.claves_idempotencia where usuario_id = auth.uid() and clave = p_clave for update;
  v_respuesta := finperz_privado.respuesta_credencial_mcp(p_clave, 'revocar_credencial_mcp', v_datos);
  if v_respuesta is not null then return v_respuesta; end if;
  update finperz_privado.credenciales_mcp set revocada_en = statement_timestamp()
    where id = p_id and revocada_en is null returning revocada_en into v_revocada;
  if found then
    perform finperz_privado.auditar_gestion_credencial(p_sujeto, 'revocar_credencial_mcp', p_id);
  else
    select revocada_en into strict v_revocada from finperz_privado.credenciales_mcp where id = p_id;
  end if;
  v_respuesta := jsonb_build_object('id', p_id, 'revocada_en', v_revocada);
  update finperz_privado.claves_idempotencia set respuesta = v_respuesta where usuario_id = auth.uid() and clave = p_clave;
  return v_respuesta;
end;
$$;

create function public.listar_credenciales_mcp(p_sujeto uuid)
returns table (id uuid, nombre text, creador_id uuid, creada_en timestamptz,
  vence_en timestamptz, revocada_en timestamptz, ultimo_uso_en timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  perform finperz_privado.exigir_persona_para_credencial(p_sujeto);
  return query
    select c.id, c.nombre, c.creador_id, c.creada_en, c.vence_en, c.revocada_en, c.ultimo_uso_en
    from finperz_privado.credenciales_mcp c
    where c.sujeto_id = p_sujeto and (c.creador_id = auth.uid() or public.es_dueno(p_sujeto))
    order by c.creada_en, c.id;
end;
$$;

revoke all on function public.repeticion_credencial_mcp(uuid, uuid, text, integer),
  public.crear_credencial_mcp(uuid, uuid, text, integer, text), public.revocar_credencial_mcp(uuid, uuid, uuid),
  public.listar_credenciales_mcp(uuid) from public, anon, authenticated, service_role;
grant execute on function public.repeticion_credencial_mcp(uuid, uuid, text, integer),
  public.revocar_credencial_mcp(uuid, uuid, uuid), public.listar_credenciales_mcp(uuid) to authenticated;
grant execute on function public.crear_credencial_mcp(uuid, uuid, text, integer, text) to finperz_aprobador;
revoke all on all functions in schema finperz_privado from public, anon, authenticated, service_role, finperz_mcp;

create or replace function public.ejecutar_comando(p_clave uuid, p_operacion text, p_datos jsonb)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
  v_actor_tipo text;
  v_canal text;
  v_libro public.libros;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  select actor_tipo, canal into v_actor_tipo, v_canal from finperz_privado.contexto_actor();
  if v_canal = 'mcp' then
    if v_actor_tipo <> 'ia' then raise insufficient_privilege; end if;
    if p_operacion in ('preparar_cierre', 'confirmar_propuestas', 'registrar_asiento') then
      select * into v_libro from public.libros
        where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver');
      if not found then raise no_data_found; end if;

      if p_operacion = 'confirmar_propuestas' then
        perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
      elsif p_operacion = 'preparar_cierre' then
        if not (public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas')
          or public.tiene_permiso(v_libro.sujeto_id, 'aprobar_cierre')) then raise insufficient_privilege; end if;
      else
        -- El período bloqueado devuelve el mismo rechazo a las tres puertas. La IA no registra asientos manuales.
        if not public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas') then raise insufficient_privilege; end if;
        perform finperz_privado.exigir_periodo_abierto(v_libro.id,
          coalesce((p_datos->>'fecha')::date, finperz_privado.hoy_en_argentina()));
      end if;
    end if;
  elsif auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege;
  end if;
  -- La IA actúa con los permisos de su usuario: puede preparar un cierre y confirmar propuestas según la llave.
  if v_actor_tipo <> 'persona' and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then
    if v_canal = 'mcp' and p_operacion = 'cambiar_llave_ia' then
      raise insufficient_privilege using constraint = 'llave_ia_solo_dueno',
        message = 'Solo el dueño, como persona, cambia la llave de confirmación de la IA.';
    end if;
    if v_canal = 'mcp' and p_operacion = 'corregir_propuesta' and p_datos ? 'ensenar_regla' then
      raise insufficient_privilege using constraint = 'reglas_aprobadas_por_persona',
        message = 'Una regla la aprueba una persona con permiso para confirmar propuestas.';
    end if;
    raise insufficient_privilege;
  end if;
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
    when 'importar_archivo' then
      respuesta := finperz_privado.importar_csv((p_datos->>'libro_id')::uuid, p_datos);
    when 'corregir_propuesta' then
      respuesta := finperz_privado.corregir_propuesta((p_datos->>'propuesta_id')::uuid,
        (p_datos->>'contrapartida_id')::uuid, p_datos->>'ensenar_regla');
    when 'confirmar_propuestas' then
      respuesta := finperz_privado.confirmar_propuestas((p_datos->>'libro_id')::uuid, p_datos->'propuestas');
    when 'cambiar_llave_ia' then
      respuesta := finperz_privado.cambiar_llave_ia((p_datos->>'libro_id')::uuid, p_datos->>'modo');
    else
      raise invalid_parameter_value;
  end case;

  update finperz_privado.claves_idempotencia set respuesta = ejecutar_comando.respuesta
    where usuario_id = auth.uid() and clave = p_clave;
  repetido := false;
  return next;
end;
$$;

create function finperz_privado.primer_mes_anterior_pendiente(p_libro uuid, p_arranque date, p_mes date)
returns date language sql stable set search_path = '' as $$
  select serie.mes::date from generate_series(date_trunc('month', p_arranque::timestamp),
    p_mes::timestamp - interval '1 month', interval '1 month') as serie(mes)
  where not exists (
    select 1 from public.periodos p where p.libro_id = p_libro and p.mes = serie.mes::date and p.aprobado_por is not null
  )
  order by serie.mes limit 1;
$$;

create or replace function finperz_privado.exigir_cierres_anteriores(p_libro uuid, p_arranque date, p_mes date)
returns void language plpgsql set search_path = '' as $$
declare
  v_mes_abierto date := finperz_privado.primer_mes_anterior_pendiente(p_libro, p_arranque, p_mes);
begin
  if v_mes_abierto is not null then
    raise sqlstate 'FZ409' using constraint = 'periodos_cierre_en_orden',
      message = format('Cerrá primero el período %s de este libro.', to_char(v_mes_abierto, 'MM/YYYY'));
  end if;
end;
$$;

create function public.consultar_pendientes_cierre(p_libro uuid, p_mes date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_periodo public.periodos;
  v_anterior date;
  v_faltantes text[] := '{}';
  v_propuestas bigint;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  if p_mes is null or extract(day from p_mes) <> 1 then raise invalid_parameter_value; end if;
  if p_mes < date_trunc('month', v_libro.fecha_arranque::timestamp)::date then
    raise sqlstate 'FZ400' using message = 'El período es anterior al inicio del libro.';
  end if;
  select * into v_periodo from public.periodos where libro_id = p_libro and mes = p_mes;
  v_anterior := finperz_privado.primer_mes_anterior_pendiente(p_libro, v_libro.fecha_arranque, p_mes);
  select count(*) into v_propuestas from public.propuestas where libro_id = p_libro
    and fecha >= p_mes and fecha < p_mes + interval '1 month' and asiento_id is null;

  if v_periodo.aprobado_por is null then
    if v_anterior is not null then v_faltantes := array_append(v_faltantes, 'cerrar_periodo_anterior'); end if;
    if v_periodo.id is null then
      v_faltantes := array_append(v_faltantes, 'preparar_control');
    elsif v_periodo.resultado_control = 'advertencia' then
      v_faltantes := array_append(v_faltantes, 'aceptar_diferencia');
    end if;
    v_faltantes := array_append(v_faltantes, 'aprobar_cierre');
  end if;

  return jsonb_build_object('libro_id', p_libro, 'mes', to_char(p_mes, 'YYYY-MM'),
    'estado', coalesce(v_periodo.estado, 'abierto'), 'resultado_control', v_periodo.resultado_control,
    'primer_mes_anterior_pendiente', to_char(v_anterior, 'YYYY-MM'),
    'propuestas_pendientes', v_propuestas, 'faltantes', v_faltantes);
end;
$$;

revoke all on function finperz_privado.primer_mes_anterior_pendiente(uuid, date, date)
  from public, anon, authenticated, service_role;
revoke all on function public.consultar_pendientes_cierre(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.consultar_pendientes_cierre(uuid, date) to authenticated;

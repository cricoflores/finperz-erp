-- El servidor autentica con este rol y asume authenticated dentro de cada transacción.
-- El dueño de la base habilita LOGIN y provisiona su contraseña por separado.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'finperz_motor') then
    create role finperz_motor nologin noinherit;
  elsif exists (
    select 1 from pg_roles where rolname = 'finperz_motor'
      and (rolsuper or rolbypassrls or rolinherit or rolcreaterole or rolcreatedb or rolreplication)
  ) then
    raise exception 'finperz_motor debe ser un rol sin privilegios administrativos ni herencia';
  end if;
end;
$$;

grant authenticated to finperz_motor with inherit false, set true;

create schema finperz_privado;

create table public.usuarios (
  id uuid primary key references auth.users (id)
);

create table public.sujetos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null check (length(trim(nombre)) between 1 and 160),
  tipo text not null check (tipo in ('persona_humana', 'persona_juridica')),
  cuit text not null check (cuit ~ '^[0-9]{11}$')
);

create table public.libros (
  id uuid primary key default gen_random_uuid(),
  sujeto_id uuid not null references public.sujetos,
  nombre text not null check (nombre in ('Negocio', 'Personal')),
  moneda_base text not null default 'ARS',
  fecha_arranque date not null,
  unique (sujeto_id, nombre)
);

create table public.condiciones_fiscales (
  sujeto_id uuid not null references public.sujetos,
  condicion text not null check (length(trim(condicion)) between 1 and 80),
  categoria text check (length(trim(categoria)) between 1 and 40),
  desde date not null,
  hasta date check (hasta > desde),
  primary key (sujeto_id, desde)
);

create unique index condicion_fiscal_abierta
  on public.condiciones_fiscales (sujeto_id) where hasta is null;

create table public.membresias (
  sujeto_id uuid not null references public.sujetos,
  usuario_id uuid not null references public.usuarios,
  rol text not null check (rol in ('dueño', 'contador', 'lectura')),
  permisos text[] not null check (
    array_position(permisos, null) is null
    and permisos <@ array['ver', 'confirmar_propuestas', 'aprobar_cierre']
    and (cardinality(permisos) = 0 or 'ver' = any(permisos))
    and (rol <> 'dueño' or permisos @> array['ver', 'confirmar_propuestas', 'aprobar_cierre'])
    and (rol <> 'lectura' or permisos <@ array['ver'])
  ),
  primary key (sujeto_id, usuario_id)
);

create index membresias_por_usuario on public.membresias (usuario_id, sujeto_id);

create table public.invitaciones (
  id uuid primary key default gen_random_uuid(),
  sujeto_id uuid not null references public.sujetos,
  correo text not null check (correo = lower(trim(correo)) and length(correo) between 3 and 254),
  invitada_por uuid not null references public.usuarios,
  aceptada_por uuid references public.usuarios,
  unique (sujeto_id, correo)
);

create table public.auditoria (
  id bigint generated always as identity primary key,
  sujeto_id uuid not null references public.sujetos,
  actor_id uuid not null references public.usuarios,
  actor_tipo text not null default 'persona' check (actor_tipo in ('persona', 'ia', 'proceso')),
  canal text not null default 'api' check (canal in ('app', 'api', 'mcp', 'tarea_programada')),
  accion text not null,
  detalle jsonb not null,
  fecha timestamptz not null default now()
);

create index auditoria_por_sujeto on public.auditoria (sujeto_id, id);

alter table public.usuarios enable row level security;
alter table public.sujetos enable row level security;
alter table public.libros enable row level security;
alter table public.condiciones_fiscales enable row level security;
alter table public.membresias enable row level security;
alter table public.invitaciones enable row level security;
alter table public.auditoria enable row level security;

revoke all on public.usuarios, public.sujetos, public.libros, public.condiciones_fiscales,
  public.membresias, public.invitaciones, public.auditoria from public, anon, authenticated, service_role;
revoke all on sequence public.auditoria_id_seq from public, anon, authenticated, service_role;
grant select on public.usuarios, public.sujetos, public.libros, public.condiciones_fiscales,
  public.membresias, public.invitaciones, public.auditoria to authenticated;

create function public.tiene_permiso(p_sujeto uuid, p_permiso text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'aal' = 'aal2', false) and exists (
    select 1 from public.membresias m
    where m.sujeto_id = p_sujeto and m.usuario_id = auth.uid() and p_permiso = any(m.permisos)
  );
$$;

create function public.es_dueno(p_sujeto uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'aal' = 'aal2', false) and exists (
    select 1 from public.membresias m
    where m.sujeto_id = p_sujeto and m.usuario_id = auth.uid() and m.rol = 'dueño'
  );
$$;

create function public.correo_verificado()
returns text language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth.users u
  where u.id = auth.uid() and u.email_confirmed_at is not null and auth.jwt()->>'aal' = 'aal2';
$$;

create policy usuario_propio on public.usuarios for select to authenticated
  using (id = (select auth.uid()) and (select auth.jwt()->>'aal') = 'aal2');
create policy sujetos_visibles on public.sujetos for select to authenticated
  using (public.tiene_permiso(id, 'ver'));
create policy libros_visibles on public.libros for select to authenticated
  using (public.tiene_permiso(sujeto_id, 'ver'));
create policy condiciones_visibles on public.condiciones_fiscales for select to authenticated
  using (public.tiene_permiso(sujeto_id, 'ver'));
create policy membresias_visibles on public.membresias for select to authenticated
  using (public.tiene_permiso(sujeto_id, 'ver') and (usuario_id = (select auth.uid()) or public.es_dueno(sujeto_id)));
create policy invitaciones_visibles on public.invitaciones for select to authenticated
  using (public.es_dueno(sujeto_id) or (aceptada_por is null and correo = (select public.correo_verificado())));
create policy auditoria_del_dueno on public.auditoria for select to authenticated
  using (public.es_dueno(sujeto_id));

create function finperz_privado.auditar(p_sujeto uuid, p_accion text, p_detalle jsonb)
returns void language sql set search_path = '' as $$
  insert into public.auditoria (sujeto_id, actor_id, accion, detalle)
  values (p_sujeto, auth.uid(), p_accion, p_detalle);
$$;

create function finperz_privado.crear_sujeto(p_nombre text, p_tipo text, p_cuit text, p_condicion text, p_categoria text, p_desde date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_sujeto uuid;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;

  insert into public.usuarios (id) values (auth.uid()) on conflict do nothing;
  insert into public.sujetos (nombre, tipo, cuit)
  values (trim(p_nombre), p_tipo, p_cuit) returning id into v_sujeto;
  insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
  values (v_sujeto, auth.uid(), 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
  insert into public.libros (sujeto_id, nombre, fecha_arranque)
  values (v_sujeto, 'Negocio', p_desde), (v_sujeto, 'Personal', p_desde);
  insert into public.condiciones_fiscales (sujeto_id, condicion, categoria, desde)
  values (v_sujeto, trim(p_condicion), trim(p_categoria), p_desde);

  perform finperz_privado.auditar(v_sujeto, 'crear_sujeto',
    jsonb_build_object('libros', array['Negocio', 'Personal'], 'condicion', p_condicion, 'categoria', p_categoria, 'desde', p_desde));
  return v_sujeto;
end;
$$;

create function finperz_privado.cambiar_condicion_fiscal(p_sujeto uuid, p_condicion text, p_categoria text, p_desde date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actual public.condiciones_fiscales;
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;

  perform 1 from public.sujetos where id = p_sujeto for update;
  select * into strict v_actual from public.condiciones_fiscales
    where sujeto_id = p_sujeto and hasta is null for update;
  if p_desde <= v_actual.desde then raise invalid_parameter_value; end if;

  update public.condiciones_fiscales set hasta = p_desde
    where sujeto_id = p_sujeto and desde = v_actual.desde;
  insert into public.condiciones_fiscales (sujeto_id, condicion, categoria, desde)
  values (p_sujeto, trim(p_condicion), trim(p_categoria), p_desde);

  perform finperz_privado.auditar(p_sujeto, 'cambiar_condicion_fiscal',
    jsonb_build_object('condicion_anterior', v_actual.condicion, 'categoria_anterior', v_actual.categoria,
      'condicion', p_condicion, 'categoria', p_categoria, 'desde', p_desde));
end;
$$;

create function finperz_privado.invitar_contador(p_sujeto uuid, p_correo text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_correo text := lower(trim(p_correo));
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  if v_correo = public.correo_verificado() or v_correo !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise invalid_parameter_value;
  end if;

  insert into public.invitaciones (sujeto_id, correo, invitada_por)
  values (p_sujeto, v_correo, auth.uid())
  on conflict (sujeto_id, correo) do update set correo = excluded.correo
    where invitaciones.aceptada_por is null
  returning id into v_id;
  if v_id is null then raise unique_violation; end if;

  perform finperz_privado.auditar(p_sujeto, 'invitar_contador', jsonb_build_object('invitacion_id', v_id));
  return v_id;
end;
$$;

create function finperz_privado.aceptar_invitacion(p_invitacion uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_invitacion public.invitaciones;
begin
  select * into v_invitacion from public.invitaciones
    where id = p_invitacion and correo = public.correo_verificado() for update;
  if not found then raise insufficient_privilege; end if;
  if v_invitacion.aceptada_por = auth.uid() then return v_invitacion.sujeto_id; end if;
  if v_invitacion.aceptada_por is not null then raise insufficient_privilege; end if;

  insert into public.usuarios (id) values (auth.uid()) on conflict do nothing;
  insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
  values (v_invitacion.sujeto_id, auth.uid(), 'contador', array['ver'])
  on conflict (sujeto_id, usuario_id) do nothing;

  update public.invitaciones set aceptada_por = auth.uid() where id = p_invitacion;
  perform finperz_privado.auditar(v_invitacion.sujeto_id, 'aceptar_invitacion', jsonb_build_object('invitacion_id', p_invitacion));
  return v_invitacion.sujeto_id;
end;
$$;

create function finperz_privado.cambiar_permisos_contador(p_sujeto uuid, p_usuario uuid, p_permisos text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_anteriores text[];
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  if p_permisos is null or array_position(p_permisos, null) is not null
    or not p_permisos <@ array['ver', 'confirmar_propuestas', 'aprobar_cierre'] then
    raise invalid_parameter_value;
  end if;

  select permisos into v_anteriores from public.membresias
    where sujeto_id = p_sujeto and usuario_id = p_usuario and rol = 'contador' for update;
  if not found then raise no_data_found; end if;

  update public.membresias set permisos = array(
    select permiso from unnest(array['ver', 'confirmar_propuestas', 'aprobar_cierre']) as permiso
    where permiso = any(p_permisos) or (permiso = 'ver' and cardinality(p_permisos) > 0)
  ) where sujeto_id = p_sujeto and usuario_id = p_usuario;

  perform finperz_privado.auditar(p_sujeto, 'cambiar_permisos_contador',
    (select jsonb_build_object('usuario_id', p_usuario, 'anteriores', v_anteriores, 'actuales', permisos)
     from public.membresias where sujeto_id = p_sujeto and usuario_id = p_usuario));
end;
$$;

create table finperz_privado.claves_idempotencia (
  usuario_id uuid not null references auth.users (id),
  clave uuid not null,
  operacion text not null,
  datos jsonb not null,
  respuesta jsonb,
  primary key (usuario_id, clave)
);

alter table finperz_privado.claves_idempotencia enable row level security;
create policy claves_solo_por_comando on finperz_privado.claves_idempotencia
  as restrictive for all to authenticated using (false) with check (false);

-- Una fila bloqueada por pedido evita que dos solicitudes concurrentes muten dos veces.
create function public.ejecutar_comando(p_clave uuid, p_operacion text, p_datos jsonb)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;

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
    else
      raise invalid_parameter_value;
  end case;

  update finperz_privado.claves_idempotencia set respuesta = ejecutar_comando.respuesta
    where usuario_id = auth.uid() and clave = p_clave;
  repetido := false;
  return next;
end;
$$;

revoke all on all functions in schema finperz_privado from public, anon, authenticated, service_role;
revoke all on function public.tiene_permiso(uuid, text), public.es_dueno(uuid), public.correo_verificado(),
  public.ejecutar_comando(uuid, text, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.tiene_permiso(uuid, text), public.es_dueno(uuid), public.correo_verificado(),
  public.ejecutar_comando(uuid, text, jsonb) to authenticated;

-- R1-G (#91, ficha G v4): la IA importa Fudo por MCP y confirma el resumen diario de ventas
-- solo con un permiso explícito por agente y por tarea, con todos los controles del día al centavo.

-- 1. Agentes: cada conexión de IA es un registro del sujeto, en nombre de una persona.
alter table public.libros add constraint libros_id_sujeto_unico unique (id, sujeto_id);

create table public.agentes (
  id uuid primary key default gen_random_uuid(),
  sujeto_id uuid not null references public.sujetos,
  persona_id uuid not null references public.usuarios,
  nombre text not null check (length(btrim(nombre)) between 1 and 120),
  creado_por uuid not null references public.usuarios,
  creado_en timestamptz not null default statement_timestamp(),
  baja_en timestamptz,
  baja_por uuid references public.usuarios,
  check ((baja_en is null) = (baja_por is null)),
  unique (id, sujeto_id),
  unique (id, sujeto_id, persona_id)
);

create function finperz_privado.rechazar_cambio_agente()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.baja_en is null
     and (to_jsonb(new) - array['nombre', 'baja_en', 'baja_por']) = (to_jsonb(old) - array['nombre', 'baja_en', 'baja_por'])
     and (new.baja_en is null or new.nombre = old.nombre) then
    return new;
  end if;
  raise restrict_violation using constraint = 'agentes_inmutables',
    message = 'Un agente solo cambia de nombre o se da de baja una vez; la persona en cuyo nombre actúa no cambia.';
end;
$$;

create trigger agentes_inmutables before update or delete on public.agentes
  for each row execute function finperz_privado.rechazar_cambio_agente();
create trigger agentes_inmutables_truncate before truncate on public.agentes
  for each statement execute function finperz_privado.rechazar_vaciado();

-- Migración (criterio 15): cada credencial existente pasa a ser un agente propio con su nombre.
alter table finperz_privado.credenciales_mcp add column agente_id uuid;
-- migracion-credenciales:inicio
insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por, creado_en)
  select c.id, c.sujeto_id, c.creador_id, btrim(c.nombre), c.creador_id, c.creada_en
  from finperz_privado.credenciales_mcp c where c.agente_id is null;
update finperz_privado.credenciales_mcp set agente_id = id where agente_id is null;
-- migracion-credenciales:fin
alter table finperz_privado.credenciales_mcp alter column agente_id set not null,
  add constraint credenciales_mcp_agente foreign key (agente_id, sujeto_id, creador_id)
    references public.agentes (id, sujeto_id, persona_id);
create index credenciales_mcp_por_agente on finperz_privado.credenciales_mcp (agente_id);

-- 2. Permiso de un agente para una tarea en un libro: lo da y lo revoca el dueño con segundo factor.
create table public.permisos_agente (
  id uuid primary key default gen_random_uuid(),
  sujeto_id uuid not null,
  agente_id uuid not null,
  libro_id uuid not null,
  tarea text not null check (tarea in ('confirmar_resumen_ventas_fudo')),
  otorgado_por uuid not null references public.usuarios,
  otorgado_en timestamptz not null default statement_timestamp(),
  revocado_en timestamptz,
  revocado_por uuid references public.usuarios,
  motivo_revocacion text check (motivo_revocacion in ('revocado', 'baja_agente', 'perdida_de_acceso')),
  check ((revocado_en is null) = (motivo_revocacion is null)),
  check (revocado_por is null or revocado_en is not null),
  foreign key (agente_id, sujeto_id) references public.agentes (id, sujeto_id),
  foreign key (libro_id, sujeto_id) references public.libros (id, sujeto_id)
);
create unique index permisos_agente_vigente on public.permisos_agente (agente_id, libro_id, tarea) where revocado_en is null;

create function finperz_privado.rechazar_cambio_permiso_agente()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.revocado_en is null and new.revocado_en is not null
     and (to_jsonb(new) - array['revocado_en', 'revocado_por', 'motivo_revocacion'])
       = (to_jsonb(old) - array['revocado_en', 'revocado_por', 'motivo_revocacion']) then
    return new;
  end if;
  raise restrict_violation using constraint = 'permisos_agente_inmutables',
    message = 'Un permiso de agente no se edita ni se borra: solo se revoca, una vez.';
end;
$$;

create trigger permisos_agente_inmutables before update or delete on public.permisos_agente
  for each row execute function finperz_privado.rechazar_cambio_permiso_agente();
create trigger permisos_agente_inmutables_truncate before truncate on public.permisos_agente
  for each statement execute function finperz_privado.rechazar_vaciado();

-- 3. Cada resumen que confirma un agente, con su firma del momento y su reversión explícita.
create table public.resumenes_agente (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  fecha date not null,
  asiento_id uuid not null unique references public.asientos,
  agente_id uuid not null references public.agentes,
  agente_nombre text not null,
  credencial_id uuid not null references finperz_privado.credenciales_mcp,
  permiso_id uuid not null references public.permisos_agente,
  otorgado_por uuid not null references public.usuarios,
  persona_id uuid not null references public.usuarios,
  controles jsonb,
  transaccion xid8 not null default pg_current_xact_id(),
  confirmado_en timestamptz not null default statement_timestamp(),
  revertido_en timestamptz,
  revertido_por uuid references public.usuarios,
  revertido_xact xid8,
  reversa_id uuid references public.asientos,
  motivo_reversa text,
  check ((revertido_en is null) = (revertido_por is null) and (revertido_en is null) = (revertido_xact is null)),
  check (reversa_id is null or revertido_en is not null)
);
create unique index resumenes_agente_dia on public.resumenes_agente (libro_id, fecha) where revertido_en is null;
create index resumenes_agente_por_dia on public.resumenes_agente (libro_id, fecha);

create function finperz_privado.rechazar_cambio_resumen_agente()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_variables text[] := array['controles', 'revertido_en', 'revertido_por', 'revertido_xact', 'reversa_id', 'motivo_reversa'];
begin
  if tg_op = 'UPDATE' and (to_jsonb(new) - v_variables) = (to_jsonb(old) - v_variables)
     -- Los controles se guardan una vez, en la misma transacción que confirma.
     and (new.controles is not distinct from old.controles
       or (old.controles is null and old.transaccion = pg_current_xact_id()))
     -- La marca de reversión se pone una vez y la reversa se ata en esa misma transacción.
     and ((new.revertido_en, new.revertido_por, new.revertido_xact, new.motivo_reversa)
         is not distinct from (old.revertido_en, old.revertido_por, old.revertido_xact, old.motivo_reversa)
       or (old.revertido_en is null and new.revertido_xact = pg_current_xact_id()))
     and (new.reversa_id is not distinct from old.reversa_id
       or (old.reversa_id is null and new.revertido_xact = pg_current_xact_id())) then
    return new;
  end if;
  raise restrict_violation using constraint = 'resumenes_agente_inmutables',
    message = 'El registro de un resumen confirmado por un agente no se edita ni se borra.';
end;
$$;

create trigger resumenes_agente_inmutables before update or delete on public.resumenes_agente
  for each row execute function finperz_privado.rechazar_cambio_resumen_agente();
create trigger resumenes_agente_inmutables_truncate before truncate on public.resumenes_agente
  for each statement execute function finperz_privado.rechazar_vaciado();

-- Nadie escribe directo (criterio 12): solo las funciones de abajo.
alter table public.agentes enable row level security;
alter table public.permisos_agente enable row level security;
alter table public.resumenes_agente enable row level security;
revoke all on public.agentes, public.permisos_agente, public.resumenes_agente from public, anon, authenticated, service_role;
grant select on public.agentes, public.permisos_agente, public.resumenes_agente to authenticated;
create policy agentes_visibles on public.agentes for select to authenticated
  using (public.tiene_permiso(sujeto_id, 'ver') and (public.es_dueno(sujeto_id) or persona_id = auth.uid()));
create policy permisos_agente_visibles on public.permisos_agente for select to authenticated
  using (public.tiene_permiso(sujeto_id, 'ver'));
create policy resumenes_agente_visibles on public.resumenes_agente for select to authenticated
  using (exists (select 1 from public.libros l where l.id = libro_id and public.tiene_permiso(l.sujeto_id, 'ver')));

-- 4. Límites del servidor MCP (L1, L2 y L4): contadores en la base, ventana fija por minuto.
create table finperz_privado.uso_mcp (
  clave text not null,
  ventana timestamptz not null,
  cuenta integer not null,
  primary key (clave, ventana)
);
create table finperz_privado.mcp_en_curso (
  id uuid primary key default gen_random_uuid(),
  agente_id uuid not null,
  inicio timestamptz not null default clock_timestamp()
);
create index mcp_en_curso_por_agente on finperz_privado.mcp_en_curso (agente_id);
-- El origen se guarda solo como huella con sal y se purga a las 24 horas.
create table finperz_privado.intentos_mcp_fallidos (
  origen_hash text primary key,
  desde timestamptz not null,
  cuenta integer not null,
  bloqueado_hasta timestamptz,
  actualizado_en timestamptz not null
);
create table finperz_privado.sal_origen_mcp (
  unica boolean primary key default true check (unica),
  sal bytea not null
);
insert into finperz_privado.sal_origen_mcp (sal) values (uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()));

alter table finperz_privado.uso_mcp enable row level security;
alter table finperz_privado.mcp_en_curso enable row level security;
alter table finperz_privado.intentos_mcp_fallidos enable row level security;
alter table finperz_privado.sal_origen_mcp enable row level security;
revoke all on finperz_privado.uso_mcp, finperz_privado.mcp_en_curso, finperz_privado.intentos_mcp_fallidos,
  finperz_privado.sal_origen_mcp from public, anon, authenticated, service_role;
create policy uso_mcp_privado on finperz_privado.uso_mcp for select to authenticated using (false);
create policy mcp_en_curso_privado on finperz_privado.mcp_en_curso for select to authenticated using (false);
create policy intentos_mcp_fallidos_privados on finperz_privado.intentos_mcp_fallidos for select to authenticated using (false);
create policy sal_origen_mcp_privada on finperz_privado.sal_origen_mcp for select to authenticated using (false);

create function finperz_privado.huella_origen_mcp(p_origen text)
returns text language sql stable set search_path = '' as $$
  select encode(sha256(s.sal || convert_to(coalesce(p_origen, ''), 'UTF8')), 'hex') from finperz_privado.sal_origen_mcp s;
$$;

-- L4: segundos que le faltan al origen para salir del bloqueo (0 si no está bloqueado).
create function public.mcp_origen_bloqueado(p_origen text)
returns integer language sql volatile security definer set search_path = '' as $$
  select coalesce((
    select ceil(extract(epoch from (i.bloqueado_hasta - clock_timestamp())))::integer
    from finperz_privado.intentos_mcp_fallidos i
    where i.origen_hash = finperz_privado.huella_origen_mcp(p_origen) and i.bloqueado_hasta > clock_timestamp()
  ), 0);
$$;

-- L4: cuenta una credencial inválida del origen; al llegar al máximo, lo bloquea.
create function public.mcp_registrar_fallo(p_origen text, p_maximo integer, p_ventana_segundos integer, p_bloqueo_segundos integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_ahora timestamptz := clock_timestamp();
  v_fila finperz_privado.intentos_mcp_fallidos;
begin
  delete from finperz_privado.intentos_mcp_fallidos
    where actualizado_en < v_ahora - interval '24 hours' and (bloqueado_hasta is null or bloqueado_hasta < v_ahora);
  insert into finperz_privado.intentos_mcp_fallidos as i (origen_hash, desde, cuenta, actualizado_en)
  values (finperz_privado.huella_origen_mcp(p_origen), v_ahora, 1, v_ahora)
  on conflict (origen_hash) do update set
    desde = case when i.desde <= v_ahora - make_interval(secs => p_ventana_segundos) then v_ahora else i.desde end,
    cuenta = case when i.desde <= v_ahora - make_interval(secs => p_ventana_segundos) then 1 else i.cuenta + 1 end,
    actualizado_en = v_ahora
  returning * into v_fila;
  if v_fila.cuenta >= p_maximo then
    update finperz_privado.intentos_mcp_fallidos
      set bloqueado_hasta = v_ahora + make_interval(secs => p_bloqueo_segundos), cuenta = 0, desde = v_ahora
      where origen_hash = v_fila.origen_hash;
    return p_bloqueo_segundos;
  end if;
  return 0;
end;
$$;

-- L1 y L2: cuenta el pedido (aunque se rechace) y devuelve los segundos de espera, o 0.
create function public.mcp_contar_pedido(p_agente uuid, p_sujeto uuid, p_maximo_agente integer, p_maximo_sujeto integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_ventana timestamptz := date_trunc('minute', clock_timestamp());
  v_agente integer;
  v_sujeto integer;
begin
  insert into finperz_privado.uso_mcp as u (clave, ventana, cuenta) values ('agente:' || p_agente, v_ventana, 1)
    on conflict (clave, ventana) do update set cuenta = u.cuenta + 1 returning cuenta into v_agente;
  insert into finperz_privado.uso_mcp as u (clave, ventana, cuenta) values ('sujeto:' || p_sujeto, v_ventana, 1)
    on conflict (clave, ventana) do update set cuenta = u.cuenta + 1 returning cuenta into v_sujeto;
  delete from finperz_privado.uso_mcp where ventana < v_ventana - interval '10 minutes';
  if v_agente > p_maximo_agente then
    return greatest(1, ceil(extract(epoch from (v_ventana + interval '1 minute' - clock_timestamp())))::integer);
  end if;
  if v_sujeto > p_maximo_sujeto then
    return greatest(1, ceil(extract(epoch from (v_ventana + interval '1 minute' - clock_timestamp())))::integer);
  end if;
  return 0;
end;
$$;

-- L1: hasta p_maximo pedidos del mismo agente a la vez; null si no hay lugar.
create function public.mcp_iniciar_pedido(p_agente uuid, p_maximo integer)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('mcp_en_curso:' || p_agente, 0));
  delete from finperz_privado.mcp_en_curso where inicio < clock_timestamp() - interval '5 minutes';
  if (select count(*) from finperz_privado.mcp_en_curso where agente_id = p_agente) >= p_maximo then
    return null;
  end if;
  insert into finperz_privado.mcp_en_curso (agente_id) values (p_agente) returning id into v_id;
  return v_id;
end;
$$;

create function public.mcp_terminar_pedido(p_id uuid)
returns void language sql security definer set search_path = '' as $$
  delete from finperz_privado.mcp_en_curso where id = p_id;
$$;

-- Motivo interno de un canje fallido, para el registro (la respuesta al cliente es siempre la misma).
create function public.motivo_credencial_mcp(p_hash text)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when not finperz_privado.credencial_mcp_sin_revocar(c.revocada_en) then 'revocada'
      when not finperz_privado.credencial_mcp_vigente(c.vence_en) then 'vencida'
      when exists (select 1 from public.agentes a where a.id = c.agente_id and a.baja_en is not null) then 'baja_agente'
      when not exists (select 1 from public.membresias m where m.sujeto_id = c.sujeto_id and m.usuario_id = c.creador_id)
        then 'sin_membresia'
      when not exists (select 1 from auth.users u where u.id = c.creador_id and u.email_confirmed_at is not null)
        then 'correo_sin_verificar'
      else 'valida' end
    from finperz_privado.credenciales_mcp c where c.hash = p_hash
  ), 'inexistente');
$$;

revoke all on function public.mcp_origen_bloqueado(text), public.mcp_registrar_fallo(text, integer, integer, integer),
  public.mcp_contar_pedido(uuid, uuid, integer, integer), public.mcp_iniciar_pedido(uuid, integer),
  public.mcp_terminar_pedido(uuid), public.motivo_credencial_mcp(text) from public, anon, authenticated, service_role;
grant execute on function public.mcp_origen_bloqueado(text), public.mcp_registrar_fallo(text, integer, integer, integer),
  public.mcp_contar_pedido(uuid, uuid, integer, integer), public.mcp_iniciar_pedido(uuid, integer),
  public.mcp_terminar_pedido(uuid), public.motivo_credencial_mcp(text) to finperz_mcp;

-- 5. Credenciales colgadas del agente.
create function finperz_privado.agente_activo(p_agente uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.agentes a where a.id = p_agente and a.baja_en is null);
$$;

drop function public.canjear_credencial_mcp(text);
create function public.canjear_credencial_mcp(p_hash text)
returns table (usuario_id uuid, sujeto_id uuid, credencial_id uuid, agente_id uuid)
language sql security definer set search_path = '' as $$
  update finperz_privado.credenciales_mcp c set ultimo_uso_en = statement_timestamp()
    where c.hash = p_hash
      and finperz_privado.credencial_mcp_vigente(c.vence_en)
      and finperz_privado.credencial_mcp_sin_revocar(c.revocada_en)
      and exists (select 1 from public.membresias m where m.sujeto_id = c.sujeto_id and m.usuario_id = c.creador_id)
      and exists (select 1 from auth.users u where u.id = c.creador_id and u.email_confirmed_at is not null)
      and finperz_privado.agente_activo(c.agente_id)
  returning c.creador_id, c.sujeto_id, c.id, c.agente_id;
$$;
revoke all on function public.canjear_credencial_mcp(text) from public, anon, authenticated, service_role;
grant execute on function public.canjear_credencial_mcp(text) to finperz_mcp;

-- El ámbito también exige que el agente siga activo y coincida con el del pedido (criterio 22).
-- El claim agente_id puede faltar: la credencial ya está atada a un solo agente, y el servidor MCP
-- siempre lo manda. Confirmar el resumen (las dos capas de abajo) sí lo exige y lo compara.
create or replace function finperz_privado.en_ambito_mcp(p_sujeto uuid)
returns boolean language sql stable set search_path = '' as $$
  select case when auth.jwt()->>'canal' = 'mcp' then
    auth.jwt()->>'actor_tipo' = 'ia' and exists (
      select 1 from finperz_privado.credenciales_mcp c
      where c.id = nullif(auth.jwt()->>'credencial_id', '')::uuid
        and c.sujeto_id = p_sujeto and c.creador_id = auth.uid()
        and finperz_privado.credencial_mcp_vigente(c.vence_en)
        and finperz_privado.credencial_mcp_sin_revocar(c.revocada_en)
        and finperz_privado.agente_activo(c.agente_id)
        and (auth.jwt()->>'agente_id' is null or c.agente_id = nullif(auth.jwt()->>'agente_id', '')::uuid)
    )
  else auth.jwt()->>'credencial_id' is null and auth.jwt()->>'agente_id' is null end;
$$;

create function finperz_privado.nombre_persona(p_usuario uuid)
returns text language sql stable set search_path = '' as $$
  select coalesce(nullif(trim(raw_user_meta_data->>'nombre'), ''),
    nullif(trim(raw_user_meta_data->>'full_name'), ''), p_usuario::text)
  from auth.users where id = p_usuario;
$$;

drop function public.crear_credencial_mcp(uuid, uuid, text, integer, text);
-- Sin agente: da de alta uno nuevo. Con agente: rota su credencial (la nueva reemplaza a las anteriores).
create function public.crear_credencial_mcp(p_clave uuid, p_sujeto uuid, p_nombre text, p_dias integer, p_hash text,
  p_agente uuid default null)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_datos jsonb := jsonb_build_object('sujeto_id', p_sujeto, 'nombre', p_nombre, 'dias', p_dias)
    || case when p_agente is null then '{}'::jsonb else jsonb_build_object('agente_id', p_agente) end;
  v_credencial finperz_privado.credenciales_mcp;
  v_agente public.agentes;
begin
  perform finperz_privado.exigir_persona_para_credencial(p_sujeto);
  if p_dias is null or p_dias not between 1 and 90 then raise invalid_parameter_value; end if;
  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
    values (auth.uid(), p_clave, 'crear_credencial_mcp', v_datos) on conflict do nothing;
  perform 1 from finperz_privado.claves_idempotencia where usuario_id = auth.uid() and clave = p_clave for update;
  respuesta := finperz_privado.respuesta_credencial_mcp(p_clave, 'crear_credencial_mcp', v_datos);
  repetido := respuesta is not null;
  if not repetido then
    if p_agente is null then
      insert into public.agentes (sujeto_id, persona_id, nombre, creado_por)
        values (p_sujeto, auth.uid(), btrim(p_nombre), auth.uid()) returning * into v_agente;
      perform finperz_privado.auditar(p_sujeto, 'crear_agente',
        jsonb_build_object('agente_id', v_agente.id, 'nombre', v_agente.nombre));
    else
      select * into v_agente from public.agentes where id = p_agente and sujeto_id = p_sujeto for update;
      if not found then raise no_data_found; end if;
      if v_agente.persona_id <> auth.uid() then
        raise insufficient_privilege using constraint = 'agente_rotar_solo_titular',
          message = 'Solo la persona en cuyo nombre actúa el agente rota su credencial. El dueño puede revocarla.';
      end if;
      if v_agente.baja_en is not null then
        raise sqlstate 'FZ409' using constraint = 'agente_dado_de_baja', message = 'El agente está dado de baja.';
      end if;
    end if;
    insert into finperz_privado.credenciales_mcp (sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
    values (p_sujeto, auth.uid(), p_nombre, p_hash, statement_timestamp() + p_dias * interval '1 day', v_agente.id)
    returning * into v_credencial;
    if p_agente is null then
      perform finperz_privado.auditar_gestion_credencial(p_sujeto, 'crear_credencial_mcp', v_credencial.id);
    else
      update finperz_privado.credenciales_mcp set revocada_en = statement_timestamp()
        where agente_id = v_agente.id and id <> v_credencial.id and revocada_en is null;
      perform finperz_privado.auditar_gestion_credencial(p_sujeto, 'rotar_credencial_mcp', v_credencial.id);
    end if;
    respuesta := jsonb_build_object('id', v_credencial.id, 'nombre', v_credencial.nombre,
      'sujeto_id', p_sujeto, 'agente_id', v_agente.id, 'creada_en', v_credencial.creada_en, 'vence_en', v_credencial.vence_en);
    update finperz_privado.claves_idempotencia set respuesta = crear_credencial_mcp.respuesta
      where usuario_id = auth.uid() and clave = p_clave;
  end if;
  return next;
end;
$$;
revoke all on function public.crear_credencial_mcp(uuid, uuid, text, integer, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.crear_credencial_mcp(uuid, uuid, text, integer, text, uuid) to finperz_aprobador;

drop function public.repeticion_credencial_mcp(uuid, uuid, text, integer);
create function public.repeticion_credencial_mcp(p_clave uuid, p_sujeto uuid, p_nombre text, p_dias integer, p_agente uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform finperz_privado.exigir_persona_para_credencial(p_sujeto);
  return finperz_privado.respuesta_credencial_mcp(p_clave, 'crear_credencial_mcp',
    jsonb_build_object('sujeto_id', p_sujeto, 'nombre', p_nombre, 'dias', p_dias)
      || case when p_agente is null then '{}'::jsonb else jsonb_build_object('agente_id', p_agente) end);
end;
$$;
revoke all on function public.repeticion_credencial_mcp(uuid, uuid, text, integer, uuid) from public, anon, service_role;
grant execute on function public.repeticion_credencial_mcp(uuid, uuid, text, integer, uuid) to authenticated;

drop function public.listar_credenciales_mcp(uuid);
create function public.listar_credenciales_mcp(p_sujeto uuid)
returns table (id uuid, nombre text, agente_id uuid, creador_id uuid, creada_en timestamptz, vence_en timestamptz,
  revocada_en timestamptz, ultimo_uso_en timestamptz)
language plpgsql security definer set search_path = '' as $$
begin
  perform finperz_privado.exigir_persona_para_credencial(p_sujeto);
  return query
    select c.id, c.nombre, c.agente_id, c.creador_id, c.creada_en, c.vence_en, c.revocada_en, c.ultimo_uso_en
    from finperz_privado.credenciales_mcp c
    where c.sujeto_id = p_sujeto and (c.creador_id = auth.uid() or public.es_dueno(p_sujeto))
    order by c.creada_en, c.id;
end;
$$;
revoke all on function public.listar_credenciales_mcp(uuid) from public, anon, service_role;
grant execute on function public.listar_credenciales_mcp(uuid) to authenticated;

-- 6. Gestión de agentes y permisos (solo personas desde la app o la API).
create function finperz_privado.exigir_persona_gestion()
returns void language plpgsql set search_path = '' as $$
begin
  if public.correo_verificado() is null or not exists (
    select 1 from finperz_privado.contexto_actor() c where c.actor_tipo = 'persona' and c.canal in ('app', 'api')
  ) then
    raise insufficient_privilege using constraint = 'agentes_gestion_persona',
      message = 'Los agentes y sus permisos los gestiona una persona desde la app, nunca la IA.';
  end if;
end;
$$;

create function finperz_privado.reservar_clave_gestion(p_clave uuid, p_operacion text, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
begin
  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
    values (auth.uid(), p_clave, p_operacion, p_datos) on conflict do nothing;
  perform 1 from finperz_privado.claves_idempotencia where usuario_id = auth.uid() and clave = p_clave for update;
  return finperz_privado.respuesta_credencial_mcp(p_clave, p_operacion, p_datos);
end;
$$;

create function finperz_privado.guardar_respuesta_gestion(p_clave uuid, p_respuesta jsonb)
returns jsonb language sql set search_path = '' as $$
  update finperz_privado.claves_idempotencia set respuesta = p_respuesta where usuario_id = auth.uid() and clave = p_clave;
  select p_respuesta;
$$;

-- Repetición de una gestión con segundo factor: devuelve la respuesta ya guardada sin pedir otro código.
create function public.repeticion_gestion_agente(p_clave uuid, p_operacion text, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform finperz_privado.exigir_persona_gestion();
  if p_operacion not in ('otorgar_permiso_agente', 'revocar_permiso_agente', 'revertir_resumen_ventas_fudo') then
    raise invalid_parameter_value;
  end if;
  return finperz_privado.respuesta_credencial_mcp(p_clave, p_operacion, p_datos);
end;
$$;
revoke all on function public.repeticion_gestion_agente(uuid, text, jsonb) from public, anon, service_role;
grant execute on function public.repeticion_gestion_agente(uuid, text, jsonb) to authenticated;

create function finperz_privado.exigir_dueno_permiso(p_sujeto uuid)
returns void language plpgsql set search_path = '' as $$
begin
  perform finperz_privado.exigir_persona_gestion();
  if not public.es_dueno(p_sujeto) then
    raise insufficient_privilege using constraint = 'permiso_agente_solo_dueno',
      message = 'El permiso de un agente lo da y lo revoca solo el dueño, con segundo factor.';
  end if;
end;
$$;

create function public.otorgar_permiso_agente(p_clave uuid, p_agente uuid, p_libro uuid, p_tarea text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_datos jsonb := jsonb_build_object('agente_id', p_agente, 'libro_id', p_libro, 'tarea', p_tarea);
  v_libro public.libros;
  v_agente public.agentes;
  v_permiso public.permisos_agente;
  v_respuesta jsonb;
begin
  perform finperz_privado.exigir_persona_gestion();
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_dueno_permiso(v_libro.sujeto_id);
  v_respuesta := finperz_privado.reservar_clave_gestion(p_clave, 'otorgar_permiso_agente', v_datos);
  if v_respuesta is not null then return v_respuesta; end if;
  if p_tarea is distinct from 'confirmar_resumen_ventas_fudo' then
    raise sqlstate 'FZ400' using message = 'tarea: en R1 la única tarea es confirmar_resumen_ventas_fudo.';
  end if;
  select * into v_agente from public.agentes where id = p_agente and sujeto_id = v_libro.sujeto_id for share;
  if not found then
    raise sqlstate 'FZ400' using constraint = 'permiso_agente_otro_sujeto', message = 'agente_id: el agente no es de este negocio.';
  end if;
  if v_agente.baja_en is not null then
    raise sqlstate 'FZ409' using constraint = 'agente_dado_de_baja', message = 'El agente está dado de baja.';
  end if;
  -- La membresía queda bloqueada hasta terminar: si en paralelo se retira confirmar_propuestas, o esa
  -- retirada espera y extingue este permiso, o este otorgamiento espera y ve la membresía ya sin el permiso.
  perform 1 from public.membresias m
    where m.sujeto_id = v_libro.sujeto_id and m.usuario_id = v_agente.persona_id and 'confirmar_propuestas' = any(m.permisos)
    for share;
  if not found then
    raise sqlstate 'FZ409' using constraint = 'permiso_agente_persona_sin_permiso',
      message = 'La persona en cuyo nombre actúa el agente no puede confirmar propuestas en este negocio.';
  end if;
  if exists (
    select 1 from public.permisos_agente
    where agente_id = p_agente and libro_id = p_libro and tarea = p_tarea and revocado_en is null
  ) then
    raise sqlstate 'FZ409' using constraint = 'permiso_agente_duplicado',
      message = 'El agente ya tiene ese permiso vigente en el libro.';
  end if;
  begin
    insert into public.permisos_agente (sujeto_id, agente_id, libro_id, tarea, otorgado_por)
      values (v_libro.sujeto_id, p_agente, p_libro, p_tarea, auth.uid()) returning * into v_permiso;
  exception when unique_violation then
    raise sqlstate 'FZ409' using constraint = 'permiso_agente_duplicado',
      message = 'El agente ya tiene ese permiso vigente en el libro.';
  end;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'otorgar_permiso_agente', jsonb_build_object(
    'permiso_id', v_permiso.id, 'agente_id', p_agente, 'agente_nombre', v_agente.nombre, 'libro_id', p_libro, 'tarea', p_tarea));
  return finperz_privado.guardar_respuesta_gestion(p_clave, jsonb_build_object(
    'id', v_permiso.id, 'agente_id', p_agente, 'libro_id', p_libro, 'tarea', p_tarea,
    'otorgado_por', v_permiso.otorgado_por, 'otorgado_en', v_permiso.otorgado_en));
end;
$$;

create function public.revocar_permiso_agente(p_clave uuid, p_permiso uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_datos jsonb := jsonb_build_object('permiso_id', p_permiso);
  v_permiso public.permisos_agente;
  v_respuesta jsonb;
begin
  perform finperz_privado.exigir_persona_gestion();
  -- Mismo orden de bloqueo que la confirmación: primero el permiso, después el libro.
  select * into v_permiso from public.permisos_agente p
    where p.id = p_permiso and public.tiene_permiso(p.sujeto_id, 'ver') for update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_dueno_permiso(v_permiso.sujeto_id);
  perform 1 from public.libros where id = v_permiso.libro_id for no key update;
  v_respuesta := finperz_privado.reservar_clave_gestion(p_clave, 'revocar_permiso_agente', v_datos);
  if v_respuesta is not null then return v_respuesta; end if;
  if v_permiso.revocado_en is null then
    update public.permisos_agente set revocado_en = statement_timestamp(), revocado_por = auth.uid(), motivo_revocacion = 'revocado'
      where id = p_permiso returning * into v_permiso;
    perform finperz_privado.auditar(v_permiso.sujeto_id, 'revocar_permiso_agente', jsonb_build_object(
      'permiso_id', p_permiso, 'agente_id', v_permiso.agente_id, 'libro_id', v_permiso.libro_id, 'tarea', v_permiso.tarea));
  end if;
  return finperz_privado.guardar_respuesta_gestion(p_clave, jsonb_build_object(
    'id', p_permiso, 'revocado_en', v_permiso.revocado_en, 'motivo_revocacion', v_permiso.motivo_revocacion));
end;
$$;

revoke all on function public.otorgar_permiso_agente(uuid, uuid, uuid, text), public.revocar_permiso_agente(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.otorgar_permiso_agente(uuid, uuid, uuid, text), public.revocar_permiso_agente(uuid, uuid)
  to finperz_aprobador;

-- Baja: la da el dueño o la persona titular; revoca credenciales y permisos del agente.
create function public.dar_baja_agente(p_clave uuid, p_agente uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_datos jsonb := jsonb_build_object('agente_id', p_agente);
  v_agente public.agentes;
  v_respuesta jsonb;
begin
  perform finperz_privado.exigir_persona_gestion();
  select * into v_agente from public.agentes a
    where a.id = p_agente and public.tiene_permiso(a.sujeto_id, 'ver')
      and (a.persona_id = auth.uid() or public.es_dueno(a.sujeto_id))
    for update;
  if not found then raise no_data_found; end if;
  v_respuesta := finperz_privado.reservar_clave_gestion(p_clave, 'dar_baja_agente', v_datos);
  if v_respuesta is not null then return v_respuesta; end if;
  if v_agente.baja_en is null then
    update public.permisos_agente set revocado_en = statement_timestamp(), revocado_por = auth.uid(), motivo_revocacion = 'baja_agente'
      where agente_id = p_agente and revocado_en is null;
    update finperz_privado.credenciales_mcp set revocada_en = statement_timestamp()
      where agente_id = p_agente and revocada_en is null;
    update public.agentes set baja_en = statement_timestamp(), baja_por = auth.uid() where id = p_agente returning * into v_agente;
    perform finperz_privado.auditar(v_agente.sujeto_id, 'dar_baja_agente',
      jsonb_build_object('agente_id', p_agente, 'nombre', v_agente.nombre));
  end if;
  return finperz_privado.guardar_respuesta_gestion(p_clave,
    jsonb_build_object('id', p_agente, 'baja_en', v_agente.baja_en));
end;
$$;

create function public.renombrar_agente(p_clave uuid, p_agente uuid, p_nombre text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_datos jsonb := jsonb_build_object('agente_id', p_agente, 'nombre', p_nombre);
  v_agente public.agentes;
  v_respuesta jsonb;
begin
  perform finperz_privado.exigir_persona_gestion();
  select * into v_agente from public.agentes a
    where a.id = p_agente and public.tiene_permiso(a.sujeto_id, 'ver')
      and (a.persona_id = auth.uid() or public.es_dueno(a.sujeto_id))
    for update;
  if not found then raise no_data_found; end if;
  v_respuesta := finperz_privado.reservar_clave_gestion(p_clave, 'renombrar_agente', v_datos);
  if v_respuesta is not null then return v_respuesta; end if;
  if v_agente.baja_en is not null then
    raise sqlstate 'FZ409' using constraint = 'agente_dado_de_baja', message = 'El agente está dado de baja.';
  end if;
  update public.agentes set nombre = btrim(p_nombre) where id = p_agente returning * into v_agente;
  perform finperz_privado.auditar(v_agente.sujeto_id, 'renombrar_agente',
    jsonb_build_object('agente_id', p_agente, 'nombre', v_agente.nombre));
  return finperz_privado.guardar_respuesta_gestion(p_clave, jsonb_build_object('id', p_agente, 'nombre', v_agente.nombre));
end;
$$;

revoke all on function public.dar_baja_agente(uuid, uuid), public.renombrar_agente(uuid, uuid, text)
  from public, anon, service_role;
grant execute on function public.dar_baja_agente(uuid, uuid), public.renombrar_agente(uuid, uuid, text) to authenticated;

-- Criterio 3 (v4): si la persona pierde la membresía o confirmar_propuestas, la delegación se extingue
-- y no vuelve sola al recuperar el acceso.
create function finperz_privado.extinguir_permisos_agente()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and 'confirmar_propuestas' = any(new.permisos) then return null; end if;
  update public.permisos_agente p set revocado_en = statement_timestamp(), motivo_revocacion = 'perdida_de_acceso'
    where p.revocado_en is null and p.sujeto_id = old.sujeto_id
      and exists (select 1 from public.agentes a where a.id = p.agente_id and a.persona_id = old.usuario_id);
  return null;
end;
$$;
create trigger membresias_extinguir_permisos_agente after update of permisos or delete on public.membresias
  for each row execute function finperz_privado.extinguir_permisos_agente();

-- 7. Controles del día: una sola fuente para el cierre del mes y para el agente.
create function finperz_privado.control_fudo_rango(p_libro uuid, p_desde date, p_hasta date, p_control text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_libro_ventas numeric;
  v_fudo_ventas numeric;
  v_medios text[];
  v_pendientes integer;
  v_costos integer;
begin
  case p_control
    when 'ventas' then
      select coalesce(sum(r.haber - r.debe), 0) into v_libro_ventas
      from public.renglones r
      join public.asientos a on a.id = r.asiento_id
      join public.cuentas c on c.id = r.cuenta_id and c.libro_id = p_libro
      where a.libro_id = p_libro and a.fecha >= p_desde and a.fecha < p_hasta
        and c.rol in ('ventas_salon', 'ventas_delivery') and a.tipo <> 'apertura';

      select coalesce(sum(case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -p.importe else p.importe end), 0),
        coalesce(array_agg(distinct coalesce(m.nombre, 'Sin medio de pago') order by coalesce(m.nombre, 'Sin medio de pago'))
          filter (where (m.id is null or m.estado = 'pendiente') and not p.descartada), '{}')
      into v_fudo_ventas, v_medios
      from public.propuestas p
      left join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p_libro
      where p.libro_id = p_libro and p.fecha >= p_desde and p.fecha < p_hasta
        and p.fudo_tipo in ('venta', 'anulacion')
        and (not p.descartada or p.motivo_descarte = 'neto_cero_del_dia');

      return jsonb_build_object(
        'estado', case when cardinality(v_medios) > 0 then 'esperando'
          when v_libro_ventas <> v_fudo_ventas then 'advertencia' else 'ok' end,
        'libro_centavos', v_libro_ventas::text, 'fudo_centavos', v_fudo_ventas::text,
        'diferencia_centavos', (v_libro_ventas - v_fudo_ventas)::text, 'medios_pendientes', v_medios);
    when 'bandeja' then
      select count(*) into v_pendientes from public.propuestas p
      where p.libro_id = p_libro and p.fecha >= p_desde and p.fecha < p_hasta
        and p.asiento_id is null and not p.descartada;
      select count(*) into v_costos from public.costos_fudo_pendientes c
      where c.libro_id = p_libro and c.fecha >= p_desde and c.fecha < p_hasta;
      return jsonb_build_object(
        'estado', case when v_pendientes > 0 or v_costos > 0 then 'esperando' else 'ok' end,
        'propuestas', v_pendientes, 'costos', v_costos);
    else raise invalid_parameter_value;
  end case;
end;
$$;

create or replace function finperz_privado.control_cierre_fudo(p_libro uuid, p_mes date, p_control text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_arqueos_faltantes jsonb;
begin
  case p_control
    when 'caja' then
      return finperz_privado.caja_cierre_fudo(p_libro, p_mes) - 'fechas_sin_motivo';
    when 'ventas', 'bandeja' then
      return finperz_privado.control_fudo_rango(p_libro, p_mes, (p_mes + interval '1 month')::date, p_control);
    when 'arqueos' then
      v_arqueos_faltantes := finperz_privado.caja_cierre_fudo(p_libro, p_mes)->'fechas_sin_motivo';
      return jsonb_build_object(
        'estado', case when jsonb_array_length(v_arqueos_faltantes) > 0 then 'advertencia' else 'ok' end,
        'fechas_sin_motivo', v_arqueos_faltantes);
    else raise invalid_parameter_value;
  end case;
end;
$$;

create function finperz_privado.pesos(p_centavos numeric)
returns text language sql immutable set search_path = '' as $$
  select case when p_centavos < 0 then '-$' else '$' end
    || regexp_replace(div(abs(p_centavos), 100)::text, '(\d)(?=(\d{3})+$)', '\1.', 'g')
    || ',' || lpad(mod(abs(p_centavos), 100)::text, 2, '0');
$$;

-- A1–A4: lo que se mira antes de armar el resumen.
create function finperz_privado.fallas_previas_dia_fudo(p_libro uuid, p_fecha date)
returns text[] language plpgsql stable set search_path = '' as $$
declare
  v_fallas text[] := '{}';
  v_cantidad integer;
  v_lineas text;
begin
  if p_fecha >= finperz_privado.hoy_en_argentina() then
    v_fallas := v_fallas || format('A1: el día %s todavía no terminó en Argentina.', to_char(p_fecha, 'DD/MM/YYYY'));
  end if;
  if exists (
    select 1 from public.periodos where libro_id = p_libro and mes = date_trunc('month', p_fecha::timestamp)::date
  ) then
    v_fallas := v_fallas || format('A2: el mes %s tiene el cierre preparado o cerrado.', to_char(p_fecha, 'MM/YYYY'));
  end if;
  if exists (
    select 1 from public.resumenes_agente where libro_id = p_libro and fecha = p_fecha and revertido_en is not null
  ) then
    v_fallas := v_fallas || 'A3: el resumen de ese día ya se revirtió; desde ahora lo confirma una persona.'::text;
  end if;
  select count(*), string_agg(p.linea::text, ', ' order by p.linea) into v_cantidad, v_lineas
  from public.propuestas p
  left join public.medios_pago m on m.id = p.medio_pago_id
  where p.libro_id = p_libro and p.fecha = p_fecha and p.fudo_tipo in ('venta', 'anulacion')
    and p.asiento_id is null and not p.descartada
    and (p.requiere_ia
      or (coalesce(p.fudo_propina, 0) > 0
        and coalesce((p.fudo_detalle->>'propina_fudo_revisada')::boolean, false) is not true)
      or p.medio_pago_id is null or m.estado = 'pendiente' or m.tipo_destino = 'consumo_interno'
      or (m.tipo_destino = 'cuenta_corriente_clientes' and p.cliente_cuenta_id is null));
  if v_cantidad > 0 then
    v_fallas := v_fallas || format('A4: hay %s ventas del día en revisión o sin medio de pago resuelto (líneas %s).',
      v_cantidad, v_lineas);
  end if;
  return v_fallas;
end;
$$;

-- A5 y C1–C5: con el resumen ya armado en la transacción. Tolerancia 0.
create function finperz_privado.controles_dia_fudo(p_libro uuid, p_fecha date, p_asiento uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_libro public.libros;
  v_mes date := date_trunc('month', p_fecha::timestamp)::date;
  v_fallas text[] := '{}';
  v_bandeja jsonb;
  v_ventas jsonb;
  v_caja jsonb;
  v_debe numeric;
  v_haber numeric;
  v_invalidos integer;
  v_dia date;
  v_diferencia numeric;
  v_esperado numeric;
  v_arqueo record;
  v_cajas jsonb := '{}';
begin
  select * into strict v_libro from public.libros where id = p_libro;

  v_bandeja := finperz_privado.control_fudo_rango(p_libro, p_fecha, p_fecha + 1, 'bandeja');
  if v_bandeja->>'estado' <> 'ok' then
    v_fallas := v_fallas || format('A5: quedan %s propuestas y %s costos pendientes del día en la bandeja.',
      v_bandeja->>'propuestas', v_bandeja->>'costos');
  end if;

  select coalesce(sum(r.debe), 0), coalesce(sum(r.haber), 0),
    count(*) filter (where not ((r.debe > 0 and r.haber = 0) or (r.haber > 0 and r.debe = 0))
      or c.id is null or not c.activa or not c.imputable
      or r.moneda <> v_libro.moneda_base or c.moneda is distinct from v_libro.moneda_base)
  into v_debe, v_haber, v_invalidos
  from public.renglones r
  left join public.cuentas c on c.id = r.cuenta_id and c.libro_id = p_libro
  where r.asiento_id = p_asiento;
  if v_debe <> v_haber or v_debe = 0 or v_invalidos > 0 then
    v_fallas := v_fallas || format('C1: el resumen no cumple partida doble (debe %s, haber %s, %s renglones fuera de regla).',
      finperz_privado.pesos(v_debe), finperz_privado.pesos(v_haber), v_invalidos);
  end if;

  v_ventas := finperz_privado.control_fudo_rango(p_libro, p_fecha, p_fecha + 1, 'ventas');
  if v_ventas->>'estado' <> 'ok' then
    v_fallas := v_fallas || format('C2: ventas del libro %s contra Fudo %s (diferencia %s).',
      finperz_privado.pesos((v_ventas->>'libro_centavos')::numeric), finperz_privado.pesos((v_ventas->>'fudo_centavos')::numeric),
      finperz_privado.pesos((v_ventas->>'diferencia_centavos')::numeric));
  end if;

  foreach v_dia in array array[p_fecha - 1, p_fecha] loop
    continue when v_dia < v_libro.fecha_arranque;
    v_caja := finperz_privado.caja_cierre_fudo(p_libro, date_trunc('month', v_dia::timestamp)::date, v_dia);
    v_diferencia := (v_caja->>'diferencia_centavos')::numeric;
    v_cajas := v_cajas || jsonb_build_object(v_dia::text, v_caja->>'diferencia_centavos');
    if v_diferencia is distinct from 0 then
      v_fallas := v_fallas || format('C3: la caja al cierre del %s difiere de Fudo en %s.',
        to_char(v_dia, 'DD/MM/YYYY'), coalesce(finperz_privado.pesos(v_diferencia), 'un importe sin calcular'));
    end if;
  end loop;

  if exists (
    select 1 from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = p_asiento and c.rol = 'propinas'
  ) then
    v_fallas := v_fallas || 'C4: el resumen tiene un renglón en la cuenta de propinas.'::text;
  end if;

  for v_arqueo in
    select q.fecha, q.saldo_contado_centavos, q.diferencia_centavos from public.arqueos_caja q
    where q.libro_id = p_libro and q.fecha >= v_mes and q.fecha <= p_fecha
    order by q.fecha, q.registrado_en, q.id
  loop
    v_esperado := (finperz_privado.caja_cierre_fudo(p_libro, v_mes, v_arqueo.fecha)->>'fudo_centavos')::numeric;
    if v_arqueo.diferencia_centavos <> 0 or v_arqueo.saldo_contado_centavos is distinct from v_esperado then
      v_fallas := v_fallas || format('C5: el arqueo del %s difiere en %s.', to_char(v_arqueo.fecha, 'DD/MM/YYYY'),
        finperz_privado.pesos(case when v_arqueo.diferencia_centavos <> 0 then v_arqueo.diferencia_centavos
          else v_arqueo.saldo_contado_centavos - coalesce(v_esperado, 0) end));
    end if;
  end loop;

  return jsonb_build_object('fallas', to_jsonb(v_fallas), 'bandeja', v_bandeja, 'ventas', v_ventas,
    'caja', v_cajas, 'debe_centavos', v_debe::text, 'haber_centavos', v_haber::text);
end;
$$;

create function finperz_privado.rechazar_por_controles(p_fallas text[])
returns void language plpgsql set search_path = '' as $$
begin
  if cardinality(p_fallas) > 0 then
    raise sqlstate 'FZ409' using constraint = 'controles_dia_fudo',
      message = 'El agente no confirmó el día: ' || array_to_string(p_fallas, ' ') || ' El día queda en la bandeja.';
  end if;
end;
$$;

-- 8. Primera capa: el permiso del agente se lee y se bloquea antes que el libro.
create function finperz_privado.exigir_permiso_resumen_agente(p_libro uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_credencial finperz_privado.credenciales_mcp;
  v_sujeto uuid;
  v_permiso public.permisos_agente;
  v_agente public.agentes;
begin
  select c.* into v_credencial from finperz_privado.credenciales_mcp c
  where c.id = nullif(auth.jwt()->>'credencial_id', '')::uuid and c.creador_id = auth.uid()
    and c.agente_id = nullif(auth.jwt()->>'agente_id', '')::uuid
    and finperz_privado.credencial_mcp_vigente(c.vence_en)
    and finperz_privado.credencial_mcp_sin_revocar(c.revocada_en);
  if not found then
    raise insufficient_privilege using constraint = 'resumen_agente_no_coincide',
      message = 'La credencial, el agente y la persona del pedido no coinciden.';
  end if;
  select sujeto_id into v_sujeto from public.libros where id = p_libro;
  if v_sujeto is distinct from v_credencial.sujeto_id then
    raise insufficient_privilege using constraint = 'resumen_agente_otro_sujeto',
      message = 'El libro no es del negocio del agente.';
  end if;
  select p.* into v_permiso from public.permisos_agente p
  where p.agente_id = v_credencial.agente_id and p.libro_id = p_libro and p.sujeto_id = v_credencial.sujeto_id
    and p.tarea = 'confirmar_resumen_ventas_fudo' and p.revocado_en is null
  for share;
  if not found then
    raise insufficient_privilege using constraint = 'resumen_sin_permiso_agente',
      message = 'El agente no tiene permiso vigente para confirmar el resumen diario de ventas de este libro: lo confirma una persona.';
  end if;
  select * into v_agente from public.agentes
    where id = v_credencial.agente_id and persona_id = auth.uid() and baja_en is null;
  if not found then
    raise insufficient_privilege using constraint = 'resumen_sin_permiso_agente',
      message = 'El agente está dado de baja: lo confirma una persona.';
  end if;
  return jsonb_build_object('agente_id', v_agente.id, 'agente_nombre', v_agente.nombre,
    'credencial_id', v_credencial.id, 'permiso_id', v_permiso.id, 'otorgado_por', v_permiso.otorgado_por,
    'persona_id', auth.uid(), 'confirmado_por', format('Confirmado por el agente "%s" en nombre de %s',
      v_agente.nombre, finperz_privado.nombre_persona(auth.uid())));
end;
$$;

-- Segunda capa: el disparador de propuestas exige el resumen del agente en esta misma transacción.
create function finperz_privado.exigir_resumen_agente_en_curso(p_propuesta public.propuestas)
returns void language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.resumenes_agente r
    join public.permisos_agente p on p.id = r.permiso_id
    join public.agentes a on a.id = r.agente_id
    join finperz_privado.credenciales_mcp c on c.id = r.credencial_id
    where r.asiento_id = p_propuesta.asiento_id and r.transaccion = pg_current_xact_id() and r.revertido_en is null
      and r.libro_id = p_propuesta.libro_id and r.fecha = p_propuesta.fecha
      and p.revocado_en is null and p.agente_id = r.agente_id and p.libro_id = r.libro_id
      and p.tarea = 'confirmar_resumen_ventas_fudo'
      and a.baja_en is null and a.persona_id = auth.uid()
      and c.id = nullif(auth.jwt()->>'credencial_id', '')::uuid
      and c.agente_id = r.agente_id and c.agente_id = nullif(auth.jwt()->>'agente_id', '')::uuid
      and finperz_privado.credencial_mcp_vigente(c.vence_en)
      and finperz_privado.credencial_mcp_sin_revocar(c.revocada_en)
  ) then
    raise insufficient_privilege using constraint = 'propuesta_sin_permiso_agente',
      message = format('La IA confirma ventas de Fudo solo con el resumen del día y un permiso vigente de su agente (línea %s).',
        p_propuesta.linea);
  end if;
end;
$$;

do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.exigir_confirmacion(public.propuestas)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_anterior text := $a$  perform finperz_privado.exigir_llave_ia(p_propuesta.libro_id);
  perform finperz_privado.exigir_regla_aprobada(p_propuesta);$a$;
  v_nuevo text := $n$  -- Las ventas de Fudo las confirma la IA solo por el resumen de su agente (G v4, criterio 23).
  if p_propuesta.fudo_tipo in ('venta', 'anulacion') then
    perform finperz_privado.exigir_resumen_agente_en_curso(p_propuesta);
    return;
  end if;
  perform finperz_privado.exigir_llave_ia(p_propuesta.libro_id);
  perform finperz_privado.exigir_regla_aprobada(p_propuesta);$n$;
begin
  if (length(v_def) - length(replace(v_def, v_anterior, ''))) <> length(v_anterior) then
    raise exception 'No se encontró el cambio esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_anterior, v_nuevo);
end
$migracion$;

-- 9. El resumen diario por el agente.
do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_cambios text[][] := array[
    [$a$  v_linea_omitida integer := null;
begin
  select * into v_libro$a$, $n$  v_linea_omitida integer := null;
  v_agente jsonb;
  v_controles jsonb;
begin
  if auth.jwt()->>'actor_tipo' = 'ia' then
    v_agente := finperz_privado.exigir_permiso_resumen_agente(p_libro);
  end if;
  select * into v_libro$n$],
    [$a$  perform finperz_privado.exigir_periodo_abierto(p_libro, p_fecha);
$a$, $n$  perform finperz_privado.exigir_periodo_abierto(p_libro, p_fecha);
  if v_agente is not null then
    perform finperz_privado.rechazar_por_controles(finperz_privado.fallas_previas_dia_fudo(p_libro, p_fecha));
  end if;
$n$],
    [$a$    update public.propuestas set descartada = true, motivo_descarte = 'neto_cero_del_dia'$a$,
     $n$    if v_agente is not null then
      perform finperz_privado.rechazar_por_controles(array['C2: las ventas del día netean en cero; lo confirma una persona.']);
    end if;
    update public.propuestas set descartada = true, motivo_descarte = 'neto_cero_del_dia'$n$],
    -- El asiento de la IA queda aprobado por quien otorgó el permiso (el dueño, con segundo factor).
    [$a$  insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
  values (p_libro, p_fecha, 'automatico', format('Resumen de ventas Fudo %s', to_char(p_fecha, 'DD/MM/YYYY')),
    auth.uid(), v_contexto.actor_tipo, v_contexto.canal)$a$,
     $n$  insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por)
  values (p_libro, p_fecha, 'automatico', format('Resumen de ventas Fudo %s', to_char(p_fecha, 'DD/MM/YYYY')),
    auth.uid(), v_contexto.actor_tipo, v_contexto.canal, (v_agente->>'otorgado_por')::uuid)$n$],
    [$a$  update public.propuestas set asiento_id = v_asiento.id where id = any(v_ids);
$a$, $n$  if v_agente is not null then
    insert into public.resumenes_agente (libro_id, fecha, asiento_id, agente_id, agente_nombre, credencial_id,
      permiso_id, otorgado_por, persona_id)
    values (p_libro, p_fecha, v_asiento.id, (v_agente->>'agente_id')::uuid, v_agente->>'agente_nombre',
      (v_agente->>'credencial_id')::uuid, (v_agente->>'permiso_id')::uuid, (v_agente->>'otorgado_por')::uuid,
      (v_agente->>'persona_id')::uuid);
  end if;
  update public.propuestas set asiento_id = v_asiento.id where id = any(v_ids);
  if v_agente is not null then
    v_controles := finperz_privado.controles_dia_fudo(p_libro, p_fecha, v_asiento.id);
    perform finperz_privado.rechazar_por_controles(array(select jsonb_array_elements_text(v_controles->'fallas')));
    update public.resumenes_agente set controles = v_controles where asiento_id = v_asiento.id;
    -- Trazabilidad (G v4): los lotes de importación de donde salen las ventas del resumen.
    v_agente := (v_agente - 'persona_id') || jsonb_build_object('controles', v_controles, 'lotes', (
      select jsonb_agg(distinct p.importacion_id) from public.propuestas p where p.id = any(v_ids)));
  end if;
$n$],
    [$a$'numero', v_asiento.numero, 'propuestas', cardinality(v_ids)));$a$,
     $n$'numero', v_asiento.numero, 'propuestas', cardinality(v_ids)) || coalesce(v_agente, '{}'::jsonb));$n$],
    [$a$'numero', v_asiento.numero, 'propuestas', cardinality(v_ids), 'pendientes_revision', v_omitidas_revision);$a$,
     $n$'numero', v_asiento.numero, 'propuestas', cardinality(v_ids), 'pendientes_revision', v_omitidas_revision)
    || coalesce(v_agente, '{}'::jsonb);$n$]
  ];
  i integer;
begin
  for i in 1 .. array_length(v_cambios, 1) loop
    if (length(v_def) - length(replace(v_def, v_cambios[i][1], ''))) <> length(v_cambios[i][1]) then
      raise exception 'No se encontró el cambio % esperado para %', i, v_funcion;
    end if;
    v_def := replace(v_def, v_cambios[i][1], v_cambios[i][2]);
  end loop;
  execute v_def;
end
$migracion$;

-- La IA puede importar Fudo y pedir el resumen; el resto de las reglas del comando siguen igual.
do $migracion$
declare
  v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_anterior text := $a$('proponer_equivalencia', 'asignar_equivalencia', 'resolver_venta_fudo', 'descartar_anulacion_consumo_interno')$a$;
  v_nuevo text := $n$('proponer_equivalencia', 'asignar_equivalencia', 'resolver_venta_fudo', 'descartar_anulacion_consumo_interno',
      'importar_fudo', 'confirmar_resumen_ventas_fudo')$n$;
begin
  if (length(v_def) - length(replace(v_def, v_anterior, ''))) <> length(v_anterior) then
    raise exception 'No se encontró el cambio esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_anterior, v_nuevo);
end
$migracion$;

-- 10. Reversión (ficha v2 §e): solo una persona, con fecha D, mes abierto y sin cierre preparado.
do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.revertir_asiento(uuid,date,text,text,text)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_anterior text := $a$  if not public.tiene_permiso(v_sujeto, 'confirmar_propuestas') then raise insufficient_privilege; end if;
$a$;
  v_nuevo text := $n$  if not public.tiene_permiso(v_sujeto, 'confirmar_propuestas') then raise insufficient_privilege; end if;
  if exists (select 1 from public.resumenes_agente r where r.asiento_id = p_asiento and r.revertido_en is null) then
    raise sqlstate 'FZ409' using constraint = 'resumen_agente_reversa_propia',
      message = 'Un resumen confirmado por un agente se revierte con «revertir resumen de ventas»: va con la fecha del día y devuelve las ventas a la bandeja.';
  end if;
$n$;
begin
  if (length(v_def) - length(replace(v_def, v_anterior, ''))) <> length(v_anterior) then
    raise exception 'No se encontró el cambio esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_anterior, v_nuevo);
end
$migracion$;

-- Las propuestas vuelven a la bandeja solo si su asiento tiene la reversa del resumen en esta transacción.
do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.rechazar_cambio_propuesta()'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_anterior text := $a$  if tg_op = 'UPDATE' and old.asiento_id is null then return new; end if;
$a$;
  v_nuevo text := $n$  if tg_op = 'UPDATE' and old.asiento_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.asiento_id is null
     and (to_jsonb(new) - 'asiento_id' - 'estado') = (to_jsonb(old) - 'asiento_id' - 'estado')
     and exists (
       select 1 from public.resumenes_agente r join public.asientos a on a.id = r.reversa_id
       where r.asiento_id = old.asiento_id and r.revertido_xact = pg_current_xact_id()
         and a.revierte_a = old.asiento_id and a.transaccion = pg_current_xact_id()
     ) then
    return new;
  end if;
$n$;
begin
  if (length(v_def) - length(replace(v_def, v_anterior, ''))) <> length(v_anterior) then
    raise exception 'No se encontró el cambio esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_anterior, v_nuevo);
end
$migracion$;

create function public.revertir_resumen_ventas_fudo(p_clave uuid, p_asiento uuid, p_fecha date, p_motivo text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_datos jsonb := jsonb_build_object('asiento_id', p_asiento, 'fecha', p_fecha, 'motivo', p_motivo);
  v_resumen public.resumenes_agente;
  v_libro public.libros;
  v_respuesta jsonb;
  v_reversa jsonb;
  v_liberadas integer;
  v_canal text;
begin
  if public.correo_verificado() is null or not exists (
    select 1 from finperz_privado.contexto_actor() c where c.actor_tipo = 'persona' and c.canal in ('app', 'api')
  ) then
    raise insufficient_privilege using constraint = 'resumen_reversa_solo_persona',
      message = 'El resumen de un agente lo revierte una persona con segundo factor; la IA no revierte.';
  end if;
  select canal into v_canal from finperz_privado.contexto_actor();
  select r.* into v_resumen from public.resumenes_agente r
    where r.asiento_id = p_asiento
      and exists (select 1 from public.libros l where l.id = r.libro_id and public.tiene_permiso(l.sujeto_id, 'ver'))
    for update;
  if not found then raise no_data_found; end if;
  select * into strict v_libro from public.libros where id = v_resumen.libro_id;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  v_respuesta := finperz_privado.reservar_clave_gestion(p_clave, 'revertir_resumen_ventas_fudo', v_datos);
  if v_respuesta is not null then return v_respuesta; end if;
  if v_resumen.revertido_en is not null then
    raise sqlstate 'FZ409' using constraint = 'resumen_agente_ya_revertido', message = 'El resumen ya se revirtió.';
  end if;
  if p_fecha is distinct from v_resumen.fecha then
    raise sqlstate 'FZ400' using constraint = 'resumen_reversa_fecha_del_dia',
      message = format('fecha: la reversa del resumen va con la fecha del día que revierte (%s).', to_char(v_resumen.fecha, 'DD/MM/YYYY'));
  end if;
  perform finperz_privado.exigir_periodo_abierto(v_libro.id, v_resumen.fecha);
  if exists (
    select 1 from public.periodos
    where libro_id = v_libro.id and mes = date_trunc('month', v_resumen.fecha::timestamp)::date
  ) then
    raise sqlstate 'FZ409' using constraint = 'resumen_reversa_cierre_preparado',
      message = format('El mes %s tiene el cierre preparado: no se revierte hasta que vuelva a estar abierto.',
        to_char(v_resumen.fecha, 'MM/YYYY'));
  end if;

  update public.resumenes_agente set revertido_en = statement_timestamp(), revertido_por = auth.uid(),
    revertido_xact = pg_current_xact_id(), motivo_reversa = nullif(btrim(p_motivo), '')
    where id = v_resumen.id;
  v_reversa := finperz_privado.revertir_asiento(p_asiento, v_resumen.fecha,
    coalesce(nullif(btrim(p_motivo), ''), format('Reversa del resumen de ventas Fudo %s confirmado por el agente "%s"',
      to_char(v_resumen.fecha, 'DD/MM/YYYY'), v_resumen.agente_nombre)),
    'persona', v_canal);
  update public.resumenes_agente set reversa_id = (v_reversa->>'id')::uuid where id = v_resumen.id;
  update public.propuestas set asiento_id = null where asiento_id = p_asiento;
  get diagnostics v_liberadas = row_count;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'revertir_resumen_ventas_fudo', jsonb_build_object(
    'libro_id', v_libro.id, 'fecha', v_resumen.fecha::text, 'asiento_id', p_asiento, 'reversa_id', v_reversa->>'id',
    'agente_id', v_resumen.agente_id, 'agente_nombre', v_resumen.agente_nombre, 'propuestas_liberadas', v_liberadas));
  return finperz_privado.guardar_respuesta_gestion(p_clave, jsonb_build_object(
    'asiento_id', p_asiento, 'reversa_id', v_reversa->>'id', 'numero', v_reversa->'numero',
    'fecha', v_resumen.fecha::text, 'propuestas_liberadas', v_liberadas));
end;
$$;
revoke all on function public.revertir_resumen_ventas_fudo(uuid, uuid, date, text) from public, anon, authenticated, service_role;
grant execute on function public.revertir_resumen_ventas_fudo(uuid, uuid, date, text) to finperz_aprobador;

revoke all on all functions in schema finperz_privado from public, anon, authenticated, service_role, finperz_mcp;

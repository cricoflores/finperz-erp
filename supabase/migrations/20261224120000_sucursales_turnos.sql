-- EERR 2a (#254): sucursales, turnos, mapeo de cajas Fudo y foto de dimensiones al aprobar el cierre.
-- Bloqueos: claves -> libros (FOR NO KEY UPDATE) -> fila de catálogo. Horario: [hora_desde, hora_hasta), fin NO incluido.
begin;
create table public.sucursales (
  id uuid primary key default gen_random_uuid(), libro_id uuid not null references public.libros,
  nombre text not null check (length(btrim(nombre)) between 1 and 120 and public.normalizar_nombre(nombre) <> ''),
  nombre_normalizado text generated always as (public.normalizar_nombre(nombre)) stored,
  orden integer not null check (orden between 1 and 999), activa boolean not null default true,
  creada_en timestamptz not null default now(),
  constraint sucursales_nombre_unico unique (libro_id, nombre_normalizado),
  constraint sucursales_orden_unico unique (libro_id, orden) deferrable initially immediate, unique (libro_id, id)
);
create table public.turnos (
  id uuid primary key default gen_random_uuid(), libro_id uuid not null references public.libros,
  nombre text not null check (length(btrim(nombre)) between 1 and 120 and public.normalizar_nombre(nombre) <> ''),
  nombre_normalizado text generated always as (public.normalizar_nombre(nombre)) stored,
  hora_desde smallint check (hora_desde between 0 and 23), hora_hasta smallint check (hora_hasta between 0 and 23),
  orden integer not null check (orden between 1 and 999), activa boolean not null default true,
  creado_en timestamptz not null default now(),
  constraint turnos_horario_completo check ((hora_desde is null) = (hora_hasta is null)),
  constraint turnos_horario_no_vacio check (hora_desde is null or hora_desde <> hora_hasta),
  constraint turnos_nombre_unico unique (libro_id, nombre_normalizado),
  constraint turnos_orden_unico unique (libro_id, orden) deferrable initially immediate, unique (libro_id, id)
);
comment on column public.turnos.hora_hasta is 'Hora final NO incluida (0..23): [hora_desde, hora_hasta); si hasta < desde cruza la medianoche.';
create table public.mapeo_cajas_fudo (
  id uuid primary key default gen_random_uuid(), libro_id uuid not null references public.libros,
  caja_fudo text not null check (length(btrim(caja_fudo)) between 1 and 120 and public.normalizar_nombre(caja_fudo) <> ''),
  caja_normalizada text generated always as (public.normalizar_nombre(caja_fudo)) stored,
  sucursal_id uuid not null, turno_id uuid, actualizado_en timestamptz not null default now(),
  constraint mapeo_cajas_caja_unico unique (libro_id, caja_normalizada),
  constraint mapeo_cajas_sucursal_fk foreign key (libro_id, sucursal_id) references public.sucursales (libro_id, id),
  constraint mapeo_cajas_turno_fk foreign key (libro_id, turno_id) references public.turnos (libro_id, id)
);
alter table public.sucursales enable row level security;
alter table public.turnos enable row level security;
alter table public.mapeo_cajas_fudo enable row level security;
revoke all on public.sucursales, public.turnos, public.mapeo_cajas_fudo from public, anon, authenticated, service_role;
grant select on public.sucursales, public.turnos, public.mapeo_cajas_fudo to authenticated;
create policy sucursales_visibles on public.sucursales for select to authenticated using (libro_id = any (((select public.libros_visibles_ids())::uuid[])));
create policy turnos_visibles on public.turnos for select to authenticated using (libro_id = any (((select public.libros_visibles_ids())::uuid[])));
create policy mapeo_cajas_fudo_visibles on public.mapeo_cajas_fudo for select to authenticated using (libro_id = any (((select public.libros_visibles_ids())::uuid[])));
create trigger sucursales_inmutables_truncate before truncate on public.sucursales for each statement execute function finperz_privado.rechazar_vaciado();
create trigger turnos_inmutables_truncate before truncate on public.turnos for each statement execute function finperz_privado.rechazar_vaciado();
create trigger mapeo_cajas_fudo_inmutables_truncate before truncate on public.mapeo_cajas_fudo for each statement execute function finperz_privado.rechazar_vaciado();
create function finperz_privado.rechazar_borrado_catalogo() returns trigger language plpgsql set search_path = '' as $$
begin
  raise sqlstate 'FZ409' using constraint = 'catalogo_no_se_borra', message = 'Las sucursales y turnos no se borran: solo se desactivan.';
end;
$$;
create trigger sucursales_no_borrar before delete on public.sucursales for each row execute function finperz_privado.rechazar_borrado_catalogo();
create trigger turnos_no_borrar before delete on public.turnos for each row execute function finperz_privado.rechazar_borrado_catalogo();
create function finperz_privado.turnos_se_superponen(p_libro uuid, p_id uuid, p_desde integer, p_hasta integer)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.turnos t cross join generate_series(0, 23) h
    where t.libro_id = p_libro and t.id is distinct from p_id and t.activa and t.hora_desde is not null
      and (case when p_desde < p_hasta then h >= p_desde and h < p_hasta else h >= p_desde or h < p_hasta end)
      and (case when t.hora_desde < t.hora_hasta then h >= t.hora_desde and h < t.hora_hasta else h >= t.hora_desde or h < t.hora_hasta end));
$$;
create function finperz_privado.verificar_turno_activo() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.activa and new.hora_desde is not null and finperz_privado.turnos_se_superponen(new.libro_id, new.id, new.hora_desde, new.hora_hasta) then
    raise sqlstate 'FZ409' using constraint = 'turnos_horario_superpuesto',
      message = 'Los turnos activos no pueden superponerse; la hora final no está incluida (un turno puede cruzar la medianoche).';
  end if; return new;
end;
$$;
create trigger turnos_horario_activo before insert or update of activa, hora_desde, hora_hasta, libro_id on public.turnos for each row execute function finperz_privado.verificar_turno_activo();
alter table public.periodos add column dimensiones_cierre jsonb,
  add constraint periodos_dimensiones_solo_cerrado check (aprobado_por is not null or dimensiones_cierre is null),
  add constraint periodos_dimensiones_forma check (dimensiones_cierre is null or (jsonb_typeof(dimensiones_cierre) = 'object'
    and dimensiones_cierre ? 'sucursales' and dimensiones_cierre ? 'turnos'
    and jsonb_typeof(dimensiones_cierre->'sucursales') = 'array' and jsonb_typeof(dimensiones_cierre->'turnos') = 'array'));
create function finperz_privado.fijar_dimensiones_cierre() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.dimensiones_cierre := jsonb_build_object(
    'sucursales', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'orden', s.orden, 'activa', s.activa) order by s.orden, s.id) from public.sucursales s where s.libro_id = new.libro_id), '[]'::jsonb),
    'turnos', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'orden', t.orden, 'activa', t.activa) order by t.orden, t.id) from public.turnos t where t.libro_id = new.libro_id), '[]'::jsonb));
  return new;
end;
$$;
create trigger periodos_fijar_dimensiones_cierre before update of aprobado_por on public.periodos
  for each row when (old.aprobado_por is null and new.aprobado_por is not null) execute function finperz_privado.fijar_dimensiones_cierre();
create function finperz_privado.guardar_sucursal(p_libro uuid, p_datos jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_actual public.sucursales; v_fila public.sucursales; v_otra public.sucursales;
  v_id uuid := (p_datos->>'sucursal_id')::uuid; v_nombre text; v_activa boolean; v_orden integer;
  v_accion text := case when (p_datos->>'sucursal_id') is null then 'crear_sucursal' else 'actualizar_sucursal' end;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; elsif not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  if v_id is null then
    v_nombre := btrim(coalesce(p_datos->>'nombre', ''));
    if length(v_nombre) not between 1 and 120 then raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 120 caracteres.'; end if;
    select coalesce(max(orden), 0) + 1 into v_orden from public.sucursales where libro_id = p_libro;
    if v_orden > 999 then raise sqlstate 'FZ409' using message = 'No hay más órdenes libres para sucursales.'; end if;
    insert into public.sucursales (libro_id, nombre, orden) values (p_libro, v_nombre, v_orden) returning * into v_fila;
  else
    select * into v_actual from public.sucursales where id = v_id and libro_id = p_libro for update;
    if not found then raise no_data_found; end if;
    v_nombre := btrim(coalesce(case when p_datos ? 'nombre' then p_datos->>'nombre' else v_actual.nombre end, ''));
    v_activa := coalesce((p_datos->>'activa')::boolean, v_actual.activa); v_orden := coalesce((p_datos->>'orden')::integer, v_actual.orden);
    if length(v_nombre) not between 1 and 120 or v_orden not between 1 and 999 then raise sqlstate 'FZ400' using message = 'nombre u orden inválidos.'; end if;
    if v_orden <> v_actual.orden then
      select * into v_otra from public.sucursales where libro_id = p_libro and orden = v_orden;
      if found then
        set constraints public.sucursales_orden_unico deferred;
        update public.sucursales set orden = v_actual.orden where id = v_otra.id;
        perform finperz_privado.auditar(v_libro.sujeto_id, v_accion, jsonb_build_object('libro_id', p_libro, 'sucursal_id', v_otra.id, 'antes', to_jsonb(v_otra), 'despues', to_jsonb(v_otra) || jsonb_build_object('orden', v_actual.orden)));
      end if;
    end if;
    update public.sucursales set nombre = v_nombre, activa = v_activa, orden = v_orden where id = v_actual.id returning * into v_fila;
    set constraints public.sucursales_orden_unico immediate;
  end if;
  perform finperz_privado.auditar(v_libro.sujeto_id, v_accion, jsonb_build_object('libro_id', p_libro, 'sucursal_id', v_fila.id, 'antes', case when v_actual.id is null then null else to_jsonb(v_actual) end, 'despues', to_jsonb(v_fila)));
  return to_jsonb(v_fila) - 'nombre_normalizado' - 'creada_en';
end;
$$;
create function finperz_privado.guardar_turno(p_libro uuid, p_datos jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_actual public.turnos; v_fila public.turnos; v_otra public.turnos;
  v_id uuid := (p_datos->>'turno_id')::uuid; v_nombre text; v_desde smallint; v_hasta smallint; v_activa boolean; v_orden integer;
  v_accion text := case when (p_datos->>'turno_id') is null then 'crear_turno' else 'actualizar_turno' end;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; elsif not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  if v_id is not null then
    select * into v_actual from public.turnos where id = v_id and libro_id = p_libro for update;
    if not found then raise no_data_found; end if;
  end if;
  v_nombre := btrim(coalesce(case when p_datos ? 'nombre' then p_datos->>'nombre' else v_actual.nombre end, ''));
  if length(v_nombre) not between 1 and 120 then raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 120 caracteres.'; end if;
  if p_datos ? 'hora_desde' or p_datos ? 'hora_hasta' then
    if not (p_datos ? 'hora_desde' and p_datos ? 'hora_hasta') then raise sqlstate 'FZ400' using message = 'Indicá hora_desde y hora_hasta juntas (o ninguna).'; end if;
    v_desde := (p_datos->>'hora_desde')::smallint; v_hasta := (p_datos->>'hora_hasta')::smallint;
  else
    v_desde := v_actual.hora_desde; v_hasta := v_actual.hora_hasta;
  end if;
  if (v_desde is null) <> (v_hasta is null) or coalesce(v_desde = v_hasta, false) or coalesce(v_desde not between 0 and 23, false) or coalesce(v_hasta not between 0 and 23, false) then
    raise sqlstate 'FZ400' using message = 'Horario inválido: horas de 0 a 23, ambas o ninguna, y distintas.';
  end if;
  if v_id is null then
    select coalesce(max(orden), 0) + 1 into v_orden from public.turnos where libro_id = p_libro;
    if v_orden > 999 then raise sqlstate 'FZ409' using message = 'No hay más órdenes libres para turnos.'; end if;
    insert into public.turnos (libro_id, nombre, hora_desde, hora_hasta, orden) values (p_libro, v_nombre, v_desde, v_hasta, v_orden) returning * into v_fila;
  else
    v_activa := coalesce((p_datos->>'activa')::boolean, v_actual.activa); v_orden := coalesce((p_datos->>'orden')::integer, v_actual.orden);
    if v_orden not between 1 and 999 then raise sqlstate 'FZ400' using message = 'orden: indicá un entero entre 1 y 999.'; end if;
    if v_orden <> v_actual.orden then
      select * into v_otra from public.turnos where libro_id = p_libro and orden = v_orden;
      if found then
        set constraints public.turnos_orden_unico deferred;
        update public.turnos set orden = v_actual.orden where id = v_otra.id;
        perform finperz_privado.auditar(v_libro.sujeto_id, v_accion, jsonb_build_object('libro_id', p_libro, 'turno_id', v_otra.id, 'antes', to_jsonb(v_otra), 'despues', to_jsonb(v_otra) || jsonb_build_object('orden', v_actual.orden)));
      end if;
    end if;
    update public.turnos set nombre = v_nombre, hora_desde = v_desde, hora_hasta = v_hasta, activa = v_activa, orden = v_orden where id = v_actual.id returning * into v_fila;
    set constraints public.turnos_orden_unico immediate;
  end if;
  perform finperz_privado.auditar(v_libro.sujeto_id, v_accion, jsonb_build_object('libro_id', p_libro, 'turno_id', v_fila.id, 'antes', case when v_actual.id is null then null else to_jsonb(v_actual) end, 'despues', to_jsonb(v_fila)));
  return to_jsonb(v_fila) - 'nombre_normalizado' - 'creado_en';
end;
$$;
create function finperz_privado.configurar_mapeo_caja_fudo(p_libro uuid, p_datos jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_sucursal public.sucursales; v_antes public.mapeo_cajas_fudo; v_fila public.mapeo_cajas_fudo;
  v_caja text := btrim(coalesce(p_datos->>'caja_fudo', '')); v_turno_id uuid := nullif(p_datos->>'turno_id', '')::uuid;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if length(v_caja) not between 1 and 120 then raise sqlstate 'FZ400' using message = 'caja_fudo: indicá entre 1 y 120 caracteres.'; end if;
  select * into v_sucursal from public.sucursales where id = (p_datos->>'sucursal_id')::uuid and libro_id = p_libro;
  if not found then raise sqlstate 'FZ400' using message = 'La sucursal no pertenece a este libro.'; end if;
  if not v_sucursal.activa then raise sqlstate 'FZ409' using message = 'La sucursal está desactivada.'; end if;
  if v_turno_id is not null and not exists (select 1 from public.turnos where id = v_turno_id and libro_id = p_libro and activa) then
    raise sqlstate 'FZ400' using message = 'El turno no pertenece a este libro o está desactivado.';
  end if;
  select * into v_antes from public.mapeo_cajas_fudo where libro_id = p_libro and caja_normalizada = public.normalizar_nombre(v_caja) for update;
  if found then
    update public.mapeo_cajas_fudo set caja_fudo = v_caja, sucursal_id = v_sucursal.id, turno_id = v_turno_id, actualizado_en = now() where id = v_antes.id returning * into v_fila;
  else
    insert into public.mapeo_cajas_fudo (libro_id, caja_fudo, sucursal_id, turno_id) values (p_libro, v_caja, v_sucursal.id, v_turno_id) returning * into v_fila;
  end if;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'configurar_mapeo_caja_fudo', jsonb_build_object('libro_id', p_libro, 'mapeo_id', v_fila.id, 'antes', case when v_antes.id is null then null else to_jsonb(v_antes) end, 'despues', to_jsonb(v_fila)));
  return to_jsonb(v_fila) - 'caja_normalizada' - 'actualizado_en';
end;
$$;
do $migracion$
declare
  v_def text := pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure);
  v_ancla text := $a$    when 'guardar_y_confirmar_lote_planilla' then
      respuesta := finperz_privado.guardar_y_confirmar_lote_planilla((p_datos->>'libro_id')::uuid, p_datos);
    else$a$;
  v_nuevo text := $n$    when 'guardar_y_confirmar_lote_planilla' then
      respuesta := finperz_privado.guardar_y_confirmar_lote_planilla((p_datos->>'libro_id')::uuid, p_datos);
    when 'crear_sucursal', 'actualizar_sucursal' then respuesta := finperz_privado.guardar_sucursal((p_datos->>'libro_id')::uuid, p_datos);
    when 'crear_turno', 'actualizar_turno' then respuesta := finperz_privado.guardar_turno((p_datos->>'libro_id')::uuid, p_datos);
    when 'configurar_mapeo_caja_fudo' then respuesta := finperz_privado.configurar_mapeo_caja_fudo((p_datos->>'libro_id')::uuid, p_datos);
    else$n$;
begin
  if (length(v_def) - length(replace(v_def, v_ancla, ''))) <> length(v_ancla) then
    raise exception 'No se encontró el ancla única del despachador para public.ejecutar_comando';
  end if;
  execute replace(v_def, v_ancla, v_nuevo);
end
$migracion$;
revoke all on function finperz_privado.rechazar_borrado_catalogo(), finperz_privado.turnos_se_superponen(uuid,uuid,integer,integer), finperz_privado.verificar_turno_activo(),
  finperz_privado.fijar_dimensiones_cierre(), finperz_privado.guardar_sucursal(uuid,jsonb), finperz_privado.guardar_turno(uuid,jsonb), finperz_privado.configurar_mapeo_caja_fudo(uuid,jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
commit;

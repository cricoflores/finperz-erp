-- EERR 2b (#256): dimensiones por renglón, compra común con motivo, reclasificación y reversas.
begin;
create table public.renglones_dimensiones (
  renglon_id uuid primary key, libro_id uuid not null references public.libros,
  sucursal_id uuid, turno_id uuid, comun_confirmado boolean not null default false, motivo_comun text,
  actualizado_por uuid not null references public.usuarios, actualizado_en timestamptz not null default now(),
  constraint renglones_dimensiones_renglon_fk foreign key (renglon_id) references public.renglones (id) on delete restrict,
  constraint renglones_dimensiones_sucursal_fk foreign key (libro_id, sucursal_id) references public.sucursales (libro_id, id),
  constraint renglones_dimensiones_turno_fk foreign key (libro_id, turno_id) references public.turnos (libro_id, id),
  constraint renglones_dimensiones_comun_motivo check (comun_confirmado = (motivo_comun is not null)),
  constraint renglones_dimensiones_motivo_largo check (motivo_comun is null or length(btrim(motivo_comun)) between 1 and 300),
  constraint renglones_dimensiones_comun_sin_sucursal check (not comun_confirmado or sucursal_id is null)
);
alter table public.propuestas add column sucursal_id uuid, add column turno_id uuid,
  add column comun_confirmado boolean not null default false, add column motivo_comun text,
  add constraint propuestas_comun_motivo check (comun_confirmado = (motivo_comun is not null)),
  add constraint propuestas_motivo_largo check (motivo_comun is null or length(btrim(motivo_comun)) between 1 and 300),
  add constraint propuestas_comun_sin_sucursal check (not comun_confirmado or sucursal_id is null),
  add constraint propuestas_sucursal_fk foreign key (libro_id, sucursal_id) references public.sucursales (libro_id, id),
  add constraint propuestas_turno_fk foreign key (libro_id, turno_id) references public.turnos (libro_id, id);
alter table public.renglones_dimensiones enable row level security;
revoke all on public.renglones_dimensiones from public, anon, authenticated, service_role;
grant select on public.renglones_dimensiones to authenticated;
create policy renglones_dimensiones_visibles on public.renglones_dimensiones for select to authenticated
  using (libro_id = any (((select public.libros_visibles_ids())::uuid[])));
create function finperz_privado.verificar_dimension_renglon() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_renglon_id uuid := case when tg_op = 'DELETE' then old.renglon_id else new.renglon_id end;
  v_asiento record; v_cuenta public.cuentas; v_ok boolean; v_revertido boolean;
begin
  if tg_op = 'UPDATE' and new.renglon_id is distinct from old.renglon_id then raise sqlstate 'FZ400' using message = 'El renglón de la dimensión no se cambia.'; end if;
  select a.*, r.orden, r.cuenta_id into v_asiento
  from public.renglones r join public.asientos a on a.id = r.asiento_id where r.id = v_renglon_id;
  if not found then raise sqlstate '23503' using constraint = 'renglones_dimensiones_renglon_fk'; end if;
  v_revertido := exists (select 1 from public.asientos r where r.revierte_a = v_asiento.id);
  if (tg_op in ('UPDATE', 'DELETE') and (v_asiento.tipo = 'reversa' or v_revertido))
    or (tg_op = 'INSERT' and v_revertido) then
    raise sqlstate 'FZ409' using message = 'El asiento ya fue revertido o es una reversa: sus dimensiones quedan congeladas.';
  end if;
  if tg_op = 'INSERT' and v_asiento.tipo = 'reversa' and not exists (
    select 1 from public.renglones r_o join public.renglones_dimensiones d on d.renglon_id = r_o.id
    where r_o.asiento_id = v_asiento.revierte_a and r_o.orden = v_asiento.orden
      and d.sucursal_id is not distinct from new.sucursal_id and d.turno_id is not distinct from new.turno_id
      and d.comun_confirmado = new.comun_confirmado and d.motivo_comun is not distinct from new.motivo_comun
  ) then raise sqlstate 'FZ409' using message = 'Las dimensiones de una reversa tienen que coincidir con su original.'; end if;
  perform finperz_privado.exigir_periodo_abierto(v_asiento.libro_id, v_asiento.fecha);
  if tg_op = 'DELETE' then return old; end if;
  if new.libro_id is distinct from v_asiento.libro_id then raise sqlstate 'FZ400' using message = 'El renglón no pertenece a este libro.'; end if;
  select * into v_cuenta from public.cuentas where id = v_asiento.cuenta_id and libro_id = v_asiento.libro_id;
  if not found or v_cuenta.tipo not in ('ingreso', 'egreso') then raise sqlstate 'FZ400' using message = 'Solo un renglón de ingreso o egreso lleva sucursal, turno o compra común.'; end if;
  if new.comun_confirmado and v_cuenta.rol is distinct from 'cmv' then raise sqlstate 'FZ400' using message = 'La compra común solo vale para mercadería (5.1.01).'; end if;
  if new.sucursal_id is not null then
    if not exists (select 1 from public.sucursales s where s.id = new.sucursal_id and s.libro_id = new.libro_id) then
      raise sqlstate '23503' using constraint = 'renglones_dimensiones_sucursal_fk';
    end if;
    v_ok := (tg_op = 'UPDATE' and new.sucursal_id is not distinct from old.sucursal_id)
      or (tg_op = 'INSERT' and v_asiento.tipo = 'reversa' and v_asiento.revierte_a is not null
        and exists (select 1 from public.renglones r_o join public.renglones_dimensiones d on d.renglon_id = r_o.id
          where r_o.asiento_id = v_asiento.revierte_a and r_o.orden = v_asiento.orden and d.sucursal_id = new.sucursal_id));
    if not v_ok and not exists (select 1 from public.sucursales s where s.id = new.sucursal_id and s.activa) then raise sqlstate 'FZ409' using message = 'La sucursal está desactivada.'; end if;
  end if;
  if new.turno_id is not null then
    if not exists (select 1 from public.turnos t where t.id = new.turno_id and t.libro_id = new.libro_id) then
      raise sqlstate '23503' using constraint = 'renglones_dimensiones_turno_fk';
    end if;
    v_ok := (tg_op = 'UPDATE' and new.turno_id is not distinct from old.turno_id)
      or (tg_op = 'INSERT' and v_asiento.tipo = 'reversa' and v_asiento.revierte_a is not null
        and exists (select 1 from public.renglones r_o join public.renglones_dimensiones d on d.renglon_id = r_o.id
          where r_o.asiento_id = v_asiento.revierte_a and r_o.orden = v_asiento.orden and d.turno_id = new.turno_id));
    if not v_ok and not exists (select 1 from public.turnos t where t.id = new.turno_id and t.activa) then raise sqlstate 'FZ409' using message = 'El turno está desactivado.'; end if;
  end if;
  return new;
end;
$$;
create trigger renglones_dimensiones_validas before insert or update or delete on public.renglones_dimensiones
  for each row execute function finperz_privado.verificar_dimension_renglon();
create trigger renglones_dimensiones_inmutables_truncate before truncate on public.renglones_dimensiones
  for each statement execute function finperz_privado.rechazar_vaciado();
create function finperz_privado.verificar_dimension_propuesta() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_cuenta public.cuentas; v_ok boolean;
begin
  if tg_op = 'UPDATE' and (new.sucursal_id, new.turno_id, new.comun_confirmado, new.motivo_comun)
      is not distinct from (old.sucursal_id, old.turno_id, old.comun_confirmado, old.motivo_comun) then
    if not new.comun_confirmado then return new; end if;
    select * into v_cuenta from public.cuentas where id = new.contrapartida_id and libro_id = new.libro_id;
    if v_cuenta.id is null or v_cuenta.rol is distinct from 'cmv' then raise sqlstate 'FZ400' using message = 'La compra común solo vale para mercadería (5.1.01).'; end if;
    return new;
  end if;
  if tg_op = 'INSERT' and new.sucursal_id is null and new.turno_id is null and not new.comun_confirmado then return new; end if;
  if tg_op = 'UPDATE' then perform finperz_privado.exigir_periodo_abierto(old.libro_id, old.fecha); end if;
  perform finperz_privado.exigir_periodo_abierto(new.libro_id, new.fecha);
  if new.contrapartida_id is not null then select * into v_cuenta from public.cuentas where id = new.contrapartida_id and libro_id = new.libro_id; end if;
  if new.comun_confirmado and (v_cuenta.id is null or v_cuenta.rol is distinct from 'cmv') then raise sqlstate 'FZ400' using message = 'La compra común solo vale para mercadería (5.1.01).'; end if;
  if new.sucursal_id is not null then
    if not exists (select 1 from public.sucursales s where s.id = new.sucursal_id and s.libro_id = new.libro_id) then raise sqlstate '23503' using constraint = 'propuestas_sucursal_fk'; end if;
    v_ok := tg_op = 'UPDATE' and new.sucursal_id is not distinct from old.sucursal_id;
    if not v_ok and not exists (select 1 from public.sucursales s where s.id = new.sucursal_id and s.activa) then raise sqlstate 'FZ409' using message = 'La sucursal está desactivada.'; end if;
  end if;
  if new.turno_id is not null then
    if not exists (select 1 from public.turnos t where t.id = new.turno_id and t.libro_id = new.libro_id) then raise sqlstate '23503' using constraint = 'propuestas_turno_fk'; end if;
    v_ok := tg_op = 'UPDATE' and new.turno_id is not distinct from old.turno_id;
    if not v_ok and not exists (select 1 from public.turnos t where t.id = new.turno_id and t.activa) then raise sqlstate 'FZ409' using message = 'El turno está desactivado.'; end if;
  end if;
  return new;
end;
$$;
create trigger propuestas_dimensiones_validas before insert or update of sucursal_id, turno_id, comun_confirmado, motivo_comun, contrapartida_id
  on public.propuestas for each row execute function finperz_privado.verificar_dimension_propuesta();
create function finperz_privado.reclasificar_dimension_renglon(p_libro uuid, p_datos jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_renglon record; v_actual public.renglones_dimensiones; v_fila public.renglones_dimensiones;
  v_sucursal uuid; v_turno uuid; v_comun boolean; v_motivo text;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if (select actor_tipo from finperz_privado.contexto_actor()) <> 'persona' then raise insufficient_privilege; end if;
  select r.id, r.asiento_id, a.fecha, a.tipo, a.revierte_a into v_renglon
    from public.renglones r join public.asientos a on a.id = r.asiento_id
    where r.id = (p_datos->>'renglon_id')::uuid and a.libro_id = p_libro;
  if not found then raise no_data_found; end if;
  if v_renglon.tipo = 'reversa' or exists (select 1 from public.asientos r where r.revierte_a = v_renglon.asiento_id) then
    raise sqlstate 'FZ409' using message = 'El asiento ya fue revertido o es una reversa: sus dimensiones quedan congeladas.';
  end if;
  perform finperz_privado.exigir_periodo_abierto(p_libro, v_renglon.fecha);
  select * into v_actual from public.renglones_dimensiones where renglon_id = v_renglon.id for update;
  v_sucursal := case when p_datos ? 'sucursal_id' then nullif(p_datos->>'sucursal_id', '')::uuid else v_actual.sucursal_id end;
  v_turno := case when p_datos ? 'turno_id' then nullif(p_datos->>'turno_id', '')::uuid else v_actual.turno_id end;
  if v_sucursal is not null then
    if coalesce((p_datos->>'comun_confirmado')::boolean, false) then raise sqlstate 'FZ400' using message = 'Una compra común no puede tener sucursal.'; end if;
    if not exists (select 1 from public.sucursales s where s.id = v_sucursal and s.libro_id = p_libro) then raise sqlstate 'FZ400' using message = 'La sucursal no pertenece a este libro.'; end if;
    v_comun := false; v_motivo := null;
  else
    v_comun := coalesce((p_datos->>'comun_confirmado')::boolean, v_actual.comun_confirmado, false);
    if v_comun then
      v_motivo := nullif(btrim(case when p_datos ? 'motivo_comun' then p_datos->>'motivo_comun' else v_actual.motivo_comun end), '');
      if v_motivo is null or length(v_motivo) > 300 then raise sqlstate 'FZ400' using message = 'La compra común necesita un motivo de 1 a 300 caracteres.'; end if;
    else
      if p_datos ? 'motivo_comun' and nullif(btrim(p_datos->>'motivo_comun'), '') is not null then raise sqlstate 'FZ400' using message = 'Indicá que la compra es común para cargar un motivo.'; end if;
      v_motivo := null;
    end if;
  end if;
  if v_turno is not null and not exists (select 1 from public.turnos t where t.id = v_turno and t.libro_id = p_libro) then raise sqlstate 'FZ400' using message = 'El turno no pertenece a este libro.'; end if;
  if v_actual.renglon_id is null then
    insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, turno_id, comun_confirmado, motivo_comun, actualizado_por)
    values (v_renglon.id, p_libro, v_sucursal, v_turno, v_comun, v_motivo, auth.uid()) returning * into v_fila;
  else
    update public.renglones_dimensiones set sucursal_id = v_sucursal, turno_id = v_turno, comun_confirmado = v_comun,
      motivo_comun = v_motivo, actualizado_por = auth.uid(), actualizado_en = now()
    where renglon_id = v_renglon.id returning * into v_fila;
  end if;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'reclasificar_dimension_renglon', jsonb_build_object(
    'libro_id', p_libro, 'renglon_id', v_renglon.id, 'asiento_id', v_renglon.asiento_id,
    'antes', case when v_actual.renglon_id is null then null else to_jsonb(v_actual) end, 'despues', to_jsonb(v_fila)));
  return to_jsonb(v_fila) - 'actualizado_por' - 'actualizado_en';
end;
$$;
create or replace function finperz_privado.configurar_mapeo_caja_fudo(p_libro uuid, p_datos jsonb) returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_sucursal public.sucursales; v_antes public.mapeo_cajas_fudo; v_fila public.mapeo_cajas_fudo;
  v_caja text := btrim(coalesce(p_datos->>'caja_fudo', '')); v_sucursal_id uuid := nullif(p_datos->>'sucursal_id', '')::uuid;
  v_turno_id uuid := nullif(p_datos->>'turno_id', '')::uuid;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if length(v_caja) not between 1 and 120 then raise sqlstate 'FZ400' using message = 'caja_fudo: indicá entre 1 y 120 caracteres.'; end if;
  if v_turno_id is not null and v_sucursal_id is null then raise sqlstate 'FZ400' using message = 'Sin sucursal no puede quedar un turno.'; end if;
  if v_sucursal_id is not null then
    select * into v_sucursal from public.sucursales where id = v_sucursal_id and libro_id = p_libro;
    if not found then raise sqlstate 'FZ400' using message = 'La sucursal no pertenece a este libro.'; end if;
    if not v_sucursal.activa then raise sqlstate 'FZ409' using message = 'La sucursal está desactivada.'; end if;
    if v_turno_id is not null and not exists (select 1 from public.turnos where id = v_turno_id and libro_id = p_libro and activa) then
      raise sqlstate 'FZ400' using message = 'El turno no pertenece a este libro o está desactivado.';
    end if;
  end if;
  select * into v_antes from public.mapeo_cajas_fudo where libro_id = p_libro and caja_normalizada = public.normalizar_nombre(v_caja) for update;
  if v_sucursal_id is null then
    if v_antes.id is not null then
      delete from public.mapeo_cajas_fudo where id = v_antes.id;
      perform finperz_privado.auditar(v_libro.sujeto_id, 'configurar_mapeo_caja_fudo', jsonb_build_object(
        'libro_id', p_libro, 'mapeo_id', v_antes.id, 'antes', to_jsonb(v_antes), 'despues', null));
    end if;
    return jsonb_build_object('id', v_antes.id, 'libro_id', p_libro, 'caja_fudo', v_caja, 'sucursal_id', null, 'turno_id', null);
  end if;
  if v_antes.id is not null then
    update public.mapeo_cajas_fudo set caja_fudo = v_caja, sucursal_id = v_sucursal_id, turno_id = v_turno_id, actualizado_en = now()
      where id = v_antes.id returning * into v_fila;
  else
    insert into public.mapeo_cajas_fudo (libro_id, caja_fudo, sucursal_id, turno_id)
      values (p_libro, v_caja, v_sucursal_id, v_turno_id) returning * into v_fila;
  end if;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'configurar_mapeo_caja_fudo', jsonb_build_object(
    'libro_id', p_libro, 'mapeo_id', v_fila.id, 'antes', case when v_antes.id is null then null else to_jsonb(v_antes) end, 'despues', to_jsonb(v_fila)));
  return to_jsonb(v_fila) - 'caja_normalizada' - 'actualizado_en';
end;
$$;
do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.revertir_asiento(uuid,date,text,text,text)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_ancla text := $a$  insert into public.renglones_personas (renglon_id, libro_id, socio_id, beneficiario_retiro_id)
  select r_rev.id, v_original.libro_id, rp.socio_id, rp.beneficiario_retiro_id
  from public.renglones r_orig
  join public.renglones_personas rp on rp.renglon_id = r_orig.id
  join public.renglones r_rev on r_rev.asiento_id = v_reversa.id and r_rev.orden = r_orig.orden
  where r_orig.asiento_id = p_asiento;$a$;
  v_nuevo text := v_ancla || $n$

  insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, turno_id, comun_confirmado, motivo_comun, actualizado_por)
  select r_rev.id, v_original.libro_id, d.sucursal_id, d.turno_id, d.comun_confirmado, d.motivo_comun, auth.uid()
  from public.renglones r_orig
  join public.renglones_dimensiones d on d.renglon_id = r_orig.id
  join public.renglones r_rev on r_rev.asiento_id = v_reversa.id and r_rev.orden = r_orig.orden
  where r_orig.asiento_id = p_asiento;$n$;
begin
  if (length(v_def) - length(replace(v_def, v_ancla, ''))) <> length(v_ancla) then
    raise exception 'No se encontró el ancla única de renglones_personas en %', v_funcion;
  end if;
  execute replace(v_def, v_ancla, v_nuevo);
end
$migracion$;
do $migracion$
declare
  v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_ancla text := $a$    when 'configurar_mapeo_caja_fudo' then respuesta := finperz_privado.configurar_mapeo_caja_fudo((p_datos->>'libro_id')::uuid, p_datos);
    else$a$;
  v_nuevo text := $n$    when 'configurar_mapeo_caja_fudo' then respuesta := finperz_privado.configurar_mapeo_caja_fudo((p_datos->>'libro_id')::uuid, p_datos);
    when 'reclasificar_dimension_renglon' then respuesta := finperz_privado.reclasificar_dimension_renglon((p_datos->>'libro_id')::uuid, p_datos);
    else$n$;
begin
  if (length(v_def) - length(replace(v_def, v_ancla, ''))) <> length(v_ancla) then
    raise exception 'No se encontró el ancla única del despachador para %', v_funcion;
  end if;
  execute replace(v_def, v_ancla, v_nuevo);
end
$migracion$;
revoke all on function finperz_privado.verificar_dimension_renglon(), finperz_privado.verificar_dimension_propuesta(),
  finperz_privado.reclasificar_dimension_renglon(uuid,jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
commit;

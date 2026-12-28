-- #469 · Clientes y proveedores: ficha, cuenta corriente y saldo por persona. Solo base y motor.

-- 1. Proveedores queda habilitado como tipo de cuenta y su cuenta base lo lleva.
update public.tipos_cuenta set activo = true where codigo = 'proveedores';
update finperz_privado.plan_base set tipo_cuenta = 'proveedores'
  where plan = 'negocio' and rol = 'proveedores' and tipo_cuenta is null;
alter table public.cuentas disable trigger cuentas_base_inmutables;
update public.cuentas set tipo_cuenta = 'proveedores' where es_base and rol = 'proveedores' and tipo_cuenta is null;
alter table public.cuentas enable trigger cuentas_base_inmutables;

-- 2. Una sola tabla para clientes y proveedores. RLS por libros visibles; sin escritura directa.
create table public.terceros (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  rol text not null check (rol in ('cliente', 'proveedor')),
  cuenta_id uuid not null,
  nombre text not null check (length(btrim(nombre)) between 1 and 120),
  nombre_normalizado text generated always as (lower(btrim(nombre))) stored,
  contacto text check (contacto is null or length(btrim(contacto)) between 1 and 200),
  cuit text check (cuit is null or finperz_privado.cuit_con_digito_valido(cuit)),
  cuenta_compra_habitual_id uuid,
  activa boolean not null default true,
  creada_en timestamptz not null default now(),
  unique (libro_id, rol, nombre_normalizado),
  constraint terceros_cuenta_unica unique (cuenta_id),
  foreign key (libro_id, cuenta_id) references public.cuentas (libro_id, id),
  foreign key (libro_id, cuenta_compra_habitual_id) references public.cuentas (libro_id, id)
);
alter table public.terceros enable row level security;
revoke all on public.terceros from public, anon, authenticated, service_role;
grant select on public.terceros to authenticated;
create policy terceros_visibles on public.terceros for select to authenticated
  using (libro_id = any ((select public.libros_visibles_ids())::uuid[]));
create trigger terceros_inmutables_truncate before truncate on public.terceros
  for each statement execute function finperz_privado.rechazar_vaciado();

-- 3. Las subcuentas de clientes y proveedores que ya existen reciben su ficha, sin tocar asientos ni saldos.
alter table public.cuentas disable trigger cuentas_base_inmutables;
with recursive arbol as (
  select c.id, c.rol from public.cuentas c where c.rol in ('cc_clientes', 'proveedores')
  union all select h.id, a.rol from public.cuentas h join arbol a on h.padre_id = a.id
)
update public.cuentas c set tipo_cuenta = case a.rol when 'cc_clientes' then 'cc_clientes' else 'proveedores' end
from arbol a, public.libros l where a.id = c.id and l.id = c.libro_id and l.plan = 'negocio'
  and c.tipo_cuenta is null and c.moneda = 'ARS' and not c.es_base and c.imputable;
alter table public.cuentas enable trigger cuentas_base_inmutables;
do $backfill$
declare
  v_fila record; v_libro uuid; v_rol text; v_usados text[]; v_reservados text[]; v_nom text; v_cand text; v_n int;
begin
  for v_fila in
    select c.id, c.libro_id, c.codigo, c.nombre, c.activa,
      case c.tipo_cuenta when 'cc_clientes' then 'cliente' else 'proveedor' end as rol
    from public.cuentas c join public.libros l on l.id = c.libro_id
    where l.plan = 'negocio' and c.moneda = 'ARS' and not c.es_base and c.imputable
      and c.tipo_cuenta in ('cc_clientes', 'proveedores')
    order by c.libro_id, case c.tipo_cuenta when 'cc_clientes' then 'cliente' else 'proveedor' end,
      lower(btrim(c.nombre)), c.activa desc, c.codigo, c.id
  loop
    if v_fila.libro_id is distinct from v_libro or v_fila.rol is distinct from v_rol then
      v_libro := v_fila.libro_id; v_rol := v_fila.rol; v_usados := '{}';
      select array_agg(distinct lower(btrim(c.nombre))) into v_reservados from public.cuentas c
      join public.libros l on l.id = c.libro_id
      where l.plan = 'negocio' and c.moneda = 'ARS' and not c.es_base and c.imputable
        and c.libro_id = v_libro and (case c.tipo_cuenta when 'cc_clientes' then 'cliente' else 'proveedor' end) = v_rol
        and c.tipo_cuenta in ('cc_clientes', 'proveedores');
    end if;
    v_nom := btrim(v_fila.nombre);
    if lower(v_nom) = any(v_usados) then
      v_n := 1;
      loop
        v_cand := left(v_nom, 120 - length(' · ' || v_fila.codigo || case when v_n > 1 then ' ' || v_n else '' end))
          || ' · ' || v_fila.codigo || case when v_n > 1 then ' ' || v_n else '' end;
        exit when not (lower(v_cand) = any(v_reservados)) and not (lower(v_cand) = any(v_usados));
        v_n := v_n + 1;
      end loop;
      v_nom := v_cand;
    end if;
    v_usados := array_append(v_usados, lower(v_nom));
    if v_nom is distinct from v_fila.nombre then update public.cuentas set nombre = v_nom where id = v_fila.id; end if;
    insert into public.terceros (libro_id, rol, cuenta_id, nombre, activa)
    values (v_fila.libro_id, v_fila.rol, v_fila.id, v_nom, v_fila.activa);
  end loop;
end;
$backfill$;
-- 4. La ficha y su cuenta no se separan: misma cuenta, mismo nombre y mismo estado.
create function finperz_privado.verificar_tercero_cuenta() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_cuenta public.cuentas;
begin
  select * into v_cuenta from public.cuentas where id = new.cuenta_id and libro_id = new.libro_id;
  if not found or v_cuenta.es_base or not v_cuenta.imputable or v_cuenta.moneda is distinct from 'ARS'
    or v_cuenta.tipo_cuenta is distinct from (case new.rol when 'cliente' then 'cc_clientes' else 'proveedores' end) then
    raise sqlstate 'FZ409' using constraint = 'tercero_cuenta_valida',
      message = 'La ficha necesita una cuenta corriente imputable en pesos, del rol que corresponde.';
  end if;
  if new.cuenta_compra_habitual_id is not null and (new.rol <> 'proveedor' or not exists (
    select 1 from public.cuentas c where c.id = new.cuenta_compra_habitual_id
      and c.libro_id = new.libro_id and c.tipo = 'egreso' and c.imputable and c.moneda = 'ARS')) then
    raise sqlstate 'FZ400' using message = 'cuenta_compra_habitual_id: elegí una cuenta de egresos en pesos de este libro.';
  end if;
  return new;
end;
$$;
create trigger terceros_verificar_cuenta before insert or update of libro_id, rol, cuenta_id, cuenta_compra_habitual_id
  on public.terceros for each row execute function finperz_privado.verificar_tercero_cuenta();

create function finperz_privado.crear_tercero_de_cuenta() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_rol text := case new.tipo_cuenta when 'cc_clientes' then 'cliente' when 'proveedores' then 'proveedor' end;
begin
  if v_rol is null or new.es_base or not new.imputable then return null; end if;
  if new.moneda is distinct from 'ARS' then
    raise sqlstate 'FZ409' using constraint = 'cuentas_tercero_en_pesos',
      message = 'La cuenta de un cliente o proveedor va en pesos.';
  end if;
  begin
    insert into public.terceros (libro_id, rol, cuenta_id, nombre, activa)
    values (new.libro_id, v_rol, new.id, new.nombre, new.activa);
  exception when unique_violation then
    raise sqlstate 'FZ409' using constraint = 'terceros_nombre_duplicado',
      message = format('Ya existe un %s con ese nombre en este libro.', v_rol);
  end;
  return null;
end;
$$;
create trigger cuentas_crear_tercero after insert on public.cuentas for each row
  when (new.tipo_cuenta in ('cc_clientes', 'proveedores') and not new.es_base and new.imputable)
  execute function finperz_privado.crear_tercero_de_cuenta();

create function finperz_privado.sincronizar_nombre_tercero() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_rol text;
begin
  if new.nombre is not distinct from old.nombre then return new; end if;
  if tg_table_name = 'cuentas' then
    select rol into v_rol from public.terceros where cuenta_id = new.id;
    begin
      update public.terceros set nombre = new.nombre
        where cuenta_id = new.id and nombre is distinct from new.nombre;
    exception when unique_violation then
      raise sqlstate 'FZ409' using constraint = 'terceros_nombre_duplicado',
        message = format('Ya existe un %s con ese nombre en este libro.', v_rol);
    end;
  else
    begin
      update public.cuentas set nombre = new.nombre
        where id = new.cuenta_id and libro_id = new.libro_id and nombre is distinct from new.nombre;
    exception when unique_violation then
      raise sqlstate 'FZ409' using constraint = 'terceros_nombre_duplicado',
        message = format('Ya existe un %s con ese nombre en este libro.', new.rol);
    end;
  end if;
  return new;
end;
$$;
create trigger cuentas_sincronizar_tercero_nombre after update of nombre on public.cuentas for each row
  when (new.nombre is distinct from old.nombre and new.tipo_cuenta in ('cc_clientes', 'proveedores') and not new.es_base)
  execute function finperz_privado.sincronizar_nombre_tercero();
create trigger terceros_sincronizar_cuenta_nombre after update of nombre on public.terceros for each row
  when (new.nombre is distinct from old.nombre) execute function finperz_privado.sincronizar_nombre_tercero();

create function finperz_privado.sincronizar_activa_tercero() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'cuentas' then
    update public.terceros set activa = new.activa where cuenta_id = new.id and activa <> new.activa;
  else
    update public.cuentas set activa = new.activa where id = new.cuenta_id and activa <> new.activa;
  end if;
  return null;
end;
$$;
create trigger cuentas_sincronizar_tercero_activa after update of activa on public.cuentas for each row
  when (new.activa is distinct from old.activa and new.tipo_cuenta in ('cc_clientes', 'proveedores'))
  execute function finperz_privado.sincronizar_activa_tercero();
create trigger terceros_sincronizar_cuenta_activa after update of activa on public.terceros for each row
  when (new.activa is distinct from old.activa) execute function finperz_privado.sincronizar_activa_tercero();

create function finperz_privado.verificar_tercero_al_desactivar() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.terceros where cuenta_id = new.id) and exists (
    select 1 from public.propuestas p where p.libro_id = new.libro_id and p.estado = 'pendiente' and not p.descartada
      and (p.cuenta_origen_id = new.id or p.contrapartida_id = new.id or p.cliente_cuenta_id = new.id)) then
    raise sqlstate 'FZ409' using constraint = 'tercero_con_propuestas_pendientes',
      message = 'El cliente o proveedor tiene propuestas pendientes en la bandeja. Resolvelas antes de desactivarlo.';
  end if;
  return new;
end;
$$;
create trigger cuentas_tercero_al_desactivar before update of activa on public.cuentas for each row
  when (old.activa and not new.activa) execute function finperz_privado.verificar_tercero_al_desactivar();

create function finperz_privado.proteger_cuenta_de_tercero() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.terceros where cuenta_id = old.id) then
    raise sqlstate 'FZ409' using constraint = 'tercero_no_se_borra',
      message = 'Los clientes y proveedores no se borran: se desactivan y conservan su historia.';
  end if;
  return old;
end;
$$;
create trigger cuentas_proteger_tercero before delete on public.cuentas for each row
  execute function finperz_privado.proteger_cuenta_de_tercero();

-- 5. Comandos. Mismo mecanismo para cliente y proveedor; solo la persona dueña.
create function finperz_privado.libro_para_terceros(p_libro uuid) returns public.libros
language plpgsql set search_path = '' as $$
declare v_libro public.libros;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for update;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  if v_libro.plan <> 'negocio' then
    raise sqlstate 'FZ409' using constraint = 'tercero_solo_negocio', message = 'Los clientes y proveedores son de un negocio.';
  end if;
  return v_libro;
end;
$$;

create function finperz_privado.crear_tercero(p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_libro public.libros := finperz_privado.libro_para_terceros((p_datos->>'libro_id')::uuid);
  v_rol text := p_datos->>'rol';
  v_nombre text := btrim(coalesce(p_datos->>'nombre', ''));
  v_cuit text := nullif(replace(btrim(coalesce(p_datos->>'cuit', '')), '-', ''), '');
  v_contacto text := nullif(btrim(coalesce(p_datos->>'contacto', '')), '');
  v_habitual uuid := nullif(p_datos->>'cuenta_compra_habitual_id', '')::uuid;
  v_tipo text;
  v_cuenta jsonb;
  v_tercero public.terceros;
begin
  if v_rol not in ('cliente', 'proveedor') then raise sqlstate 'FZ400' using message = 'rol: elegí cliente o proveedor.'; end if;
  if length(v_nombre) not between 1 and 120 then
    raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 120 caracteres.';
  end if;
  if length(v_contacto) > 200 then raise sqlstate 'FZ400' using message = 'contacto: indicá hasta 200 caracteres.'; end if;
  if v_cuit is not null and (v_cuit !~ '^[0-9]{11}$' or not finperz_privado.cuit_con_digito_valido(v_cuit)) then
    raise sqlstate 'FZ400' using message = 'cuit: indicá un CUIT válido de 11 dígitos.';
  end if;
  if v_habitual is not null and (v_rol <> 'proveedor' or not exists (
    select 1 from public.cuentas c where c.id = v_habitual and c.libro_id = v_libro.id
      and c.tipo = 'egreso' and c.imputable and c.moneda = 'ARS')) then
    raise sqlstate 'FZ400' using message = 'cuenta_compra_habitual_id: elegí una cuenta de egresos en pesos de este libro.';
  end if;
  if exists (select 1 from public.terceros where libro_id = v_libro.id and rol = v_rol
    and nombre_normalizado = lower(v_nombre)) then
    raise sqlstate 'FZ409' using constraint = 'terceros_nombre_duplicado',
      message = format('Ya existe un %s con ese nombre en este libro.', v_rol);
  end if;
  v_tipo := case v_rol when 'cliente' then 'cc_clientes' else 'proveedores' end;
  v_cuenta := finperz_privado.crear_cuenta_por_tipo(v_libro.id, v_tipo, v_nombre, 'ARS', false);
  select * into strict v_tercero from public.terceros where cuenta_id = (v_cuenta->>'id')::uuid for update;
  update public.terceros set contacto = v_contacto, cuit = v_cuit, cuenta_compra_habitual_id = v_habitual
    where id = v_tercero.id returning * into v_tercero;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'crear_tercero', jsonb_build_object(
    'libro_id', v_libro.id, 'tercero_id', v_tercero.id, 'cuenta_id', v_tercero.cuenta_id, 'rol', v_rol,
    'nombre', v_tercero.nombre, 'cuit', v_tercero.cuit, 'contacto', v_tercero.contacto));
  return jsonb_build_object('id', v_tercero.id, 'libro_id', v_tercero.libro_id, 'rol', v_tercero.rol,
    'nombre', v_tercero.nombre, 'cuit', v_tercero.cuit, 'contacto', v_tercero.contacto,
    'cuenta_id', v_tercero.cuenta_id, 'cuenta_codigo', v_cuenta->>'codigo',
    'cuenta_compra_habitual_id', v_tercero.cuenta_compra_habitual_id, 'activa', v_tercero.activa);
end;
$$;

create function finperz_privado.desactivar_tercero(p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_libro public.libros := finperz_privado.libro_para_terceros((p_datos->>'libro_id')::uuid);
  v_tercero public.terceros;
  v_cuenta public.cuentas;
  v_cuenta_id uuid;
  v_saldo numeric;
begin
  select cuenta_id into v_cuenta_id from public.terceros
    where id = (p_datos->>'tercero_id')::uuid and libro_id = v_libro.id;
  if not found then raise no_data_found; end if;
  select * into strict v_cuenta from public.cuentas where id = v_cuenta_id for update;
  select * into v_tercero from public.terceros
    where id = (p_datos->>'tercero_id')::uuid and libro_id = v_libro.id for update;
  if not found then raise no_data_found; end if;
  if not v_tercero.activa or not v_cuenta.activa then
    raise sqlstate 'FZ409' using constraint = 'tercero_ya_inactivo', message = 'El cliente o proveedor ya está desactivado.';
  end if;
  select coalesce(sum(debe) - sum(haber), 0) into v_saldo from public.renglones where cuenta_id = v_cuenta.id;
  if v_saldo <> 0 then
    raise sqlstate 'FZ409' using constraint = 'tercero_con_saldo',
      message = format('%s tiene saldo distinto de cero. Dejalo en cero antes de desactivarlo.', v_tercero.nombre);
  end if;
  if exists (select 1 from public.propuestas p where p.libro_id = v_libro.id and p.estado = 'pendiente' and not p.descartada
    and (p.cuenta_origen_id = v_cuenta.id or p.contrapartida_id = v_cuenta.id or p.cliente_cuenta_id = v_cuenta.id)) then
    raise sqlstate 'FZ409' using constraint = 'tercero_con_propuestas_pendientes',
      message = format('%s tiene propuestas pendientes en la bandeja. Resolvelas antes de desactivarlo.', v_tercero.nombre);
  end if;
  update public.cuentas set activa = false where id = v_cuenta.id;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'desactivar_tercero', jsonb_build_object(
    'libro_id', v_libro.id, 'tercero_id', v_tercero.id, 'cuenta_id', v_cuenta.id));
  return jsonb_build_object('id', v_tercero.id, 'cuenta_id', v_cuenta.id, 'nombre', v_tercero.nombre, 'rol', v_tercero.rol, 'activa', false);
end;
$$;

create function finperz_privado.reactivar_tercero(p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_libro public.libros := finperz_privado.libro_para_terceros((p_datos->>'libro_id')::uuid);
  v_tercero public.terceros;
  v_cuenta public.cuentas;
  v_cuenta_id uuid;
begin
  select cuenta_id into v_cuenta_id from public.terceros
    where id = (p_datos->>'tercero_id')::uuid and libro_id = v_libro.id;
  if not found then raise no_data_found; end if;
  select * into strict v_cuenta from public.cuentas where id = v_cuenta_id for update;
  select * into v_tercero from public.terceros
    where id = (p_datos->>'tercero_id')::uuid and libro_id = v_libro.id for update;
  if not found then raise no_data_found; end if;
  if v_tercero.activa or v_cuenta.activa then
    raise sqlstate 'FZ409' using constraint = 'tercero_ya_activo', message = 'El cliente o proveedor ya está activo.';
  end if;
  update public.cuentas set activa = true where id = v_cuenta.id;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'reactivar_tercero', jsonb_build_object(
    'libro_id', v_libro.id, 'tercero_id', v_tercero.id, 'cuenta_id', v_cuenta.id));
  return jsonb_build_object('id', v_tercero.id, 'cuenta_id', v_cuenta.id, 'nombre', v_tercero.nombre, 'rol', v_tercero.rol, 'activa', true);
end;
$$;

-- 6. convertir_en_agrupadora: saldo acreedor, hasta 200 subcuentas y fichas creadas por el trigger de cuentas.
do $parche$
declare v_def text; v_funcion regprocedure := 'finperz_privado.convertir_en_agrupadora(uuid,date,text,jsonb)'::regprocedure;
  v_ancla text; v_nuevo text;
begin
  for v_ancla, v_nuevo in values
    ($a$jsonb_array_length(p_subcuentas) not between 1 and 20$a$, $b$jsonb_array_length(p_subcuentas) not between 1 and 200$b$),
    ($a$'Indicá entre 1 y 20 subcuentas, con nombre y el importe en centavos de ARS.'$a$, $b$'Indicá entre 1 y 200 subcuentas, con nombre y el importe en centavos de ARS.'$b$),
    ($a$  if v_saldo < 0 then
    raise sqlstate 'FZ409' using message = format(
      'El saldo de %s es acreedor. La reclasificación de esta ficha requiere un saldo deudor o cero.', v_cuenta.codigo);
  end if;
  if v_total <> v_saldo then
    raise sqlstate 'FZ400' using message = format('El reparto tiene que sumar el saldo de la cuenta: %s centavos.', v_saldo);
  end if;

  if v_saldo > 0 then
    select * into v_contexto from finperz_privado.contexto_actor();
    insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (v_libro.id, p_fecha, 'reclasificacion', btrim(p_motivo), auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
    returning id into v_asiento;
    insert into public.renglones (asiento_id, orden, cuenta_id, haber, moneda)
    values (v_asiento, 1, p_cuenta, v_saldo::bigint, 'ARS');
  end if;$a$,
$b$  if v_total <> abs(v_saldo) then
    raise sqlstate 'FZ400' using message = format('El reparto tiene que sumar el saldo de la cuenta: %s centavos.', abs(v_saldo));
  end if;

  if v_saldo <> 0 then
    select * into v_contexto from finperz_privado.contexto_actor();
    insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (v_libro.id, p_fecha, 'reclasificacion', btrim(p_motivo), auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
    returning id into v_asiento;
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values (v_asiento, 1, p_cuenta, case when v_saldo < 0 then (-v_saldo)::bigint else 0 end,
      case when v_saldo > 0 then v_saldo::bigint else 0 end, 'ARS');
  end if;$b$),
    ($a$    if v_importe > 0 then
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, moneda)
      values (v_asiento, v_item.orden + 1, v_hija, v_importe, 'ARS');
    end if;$a$,
$b$    if v_importe > 0 then
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      values (v_asiento, v_item.orden + 1, v_hija,
        case when v_saldo > 0 then v_importe else 0 end,
        case when v_saldo < 0 then v_importe else 0 end, 'ARS');
    end if;$b$)
  loop
    v_def := pg_get_functiondef(v_funcion);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception '#469: convertir_en_agrupadora no tiene el texto esperado: %', v_ancla;
    end if;
    execute replace(v_def, v_ancla, v_nuevo);
  end loop;
end;
$parche$;

-- 7. ejecutar_comando por agregado: despacho de los tres comandos y permiso vuelto a exigir al repetir la clave.
do $parche$
declare v_def text; v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_ancla text; v_nuevo text;
begin
  for v_ancla, v_nuevo in values
    ($a$    when 'reactivar_cuenta' then respuesta := finperz_privado.reactivar_cuenta((p_datos->>'libro_id')::uuid, (p_datos->>'cuenta_id')::uuid);
$a$, $b$    when 'reactivar_cuenta' then respuesta := finperz_privado.reactivar_cuenta((p_datos->>'libro_id')::uuid, (p_datos->>'cuenta_id')::uuid);
    when 'crear_tercero' then respuesta := finperz_privado.crear_tercero(p_datos);
    when 'desactivar_tercero' then respuesta := finperz_privado.desactivar_tercero(p_datos);
    when 'reactivar_tercero' then respuesta := finperz_privado.reactivar_tercero(p_datos);
$b$),
    ($a$    if p_operacion in ('crear_cuenta_compra', 'llevar_stock_cuenta', 'asignar_tipo_gasto') then
$a$, $b$    if p_operacion in ('crear_tercero', 'desactivar_tercero', 'reactivar_tercero') then
      perform finperz_privado.libro_para_terceros((p_datos->>'libro_id')::uuid);
    end if;
    if p_operacion in ('crear_cuenta_compra', 'llevar_stock_cuenta', 'asignar_tipo_gasto') then
$b$)
  loop
    v_def := pg_get_functiondef(v_funcion);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception '#469: ejecutar_comando no tiene el texto esperado: %', v_ancla;
    end if;
    execute replace(v_def, v_ancla, v_nuevo);
  end loop;
end;
$parche$;

revoke all on function finperz_privado.verificar_tercero_cuenta(), finperz_privado.crear_tercero_de_cuenta(),
  finperz_privado.sincronizar_nombre_tercero(), finperz_privado.sincronizar_activa_tercero(),
  finperz_privado.verificar_tercero_al_desactivar(), finperz_privado.proteger_cuenta_de_tercero(),
  finperz_privado.libro_para_terceros(uuid), finperz_privado.crear_tercero(jsonb),
  finperz_privado.desactivar_tercero(jsonb), finperz_privado.reactivar_tercero(jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

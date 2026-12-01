create function finperz_privado.cuit_con_digito_valido(p_cuit text)
returns boolean language sql immutable strict set search_path = '' as $$
  select case when p_cuit ~ '^[0-9]{11}$' then (
    select (sum(substring(p_cuit, posicion::int, 1)::int * peso) + right(p_cuit, 1)::int) % 11 = 0
    from unnest(array[5, 4, 3, 2, 7, 6, 5, 4, 3, 2]) with ordinality as pesos(peso, posicion)
  ) else false end;
$$;

-- Valida las escrituras nuevas sin corregir de oficio los identificadores existentes.
alter table public.sujetos add constraint sujetos_cuit_digito_valido
  check (finperz_privado.cuit_con_digito_valido(cuit)) not valid;

create table public.monedas (
  codigo text primary key check (codigo in ('ARS', 'USD')),
  nombre text not null
);

insert into public.monedas (codigo, nombre) values ('ARS', 'Peso argentino'), ('USD', 'Dólar estadounidense');
alter table public.libros add constraint libros_moneda_valida foreign key (moneda_base) references public.monedas;

create table public.cotizaciones (
  id bigint generated always as identity primary key,
  sujeto_id uuid not null references public.sujetos,
  moneda_origen text not null default 'USD' references public.monedas check (moneda_origen = 'USD'),
  moneda_destino text not null default 'ARS' references public.monedas check (moneda_destino = 'ARS'),
  tipo text not null default 'BNA vendedor' check (length(trim(tipo)) between 1 and 80),
  fecha date not null,
  fuente text not null check (length(trim(fuente)) between 1 and 120),
  origen text not null check (origen in ('automatica', 'manual')),
  valor_millonesimas bigint not null check (valor_millonesimas > 0),
  registrada_en timestamptz not null default now(),
  check ((origen = 'manual') = (lower(fuente) = 'manual'))
);

create index cotizaciones_por_fecha on public.cotizaciones (sujeto_id, fecha, tipo, id desc);

create table public.cuentas (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  padre_id uuid,
  codigo text not null check (length(trim(codigo)) between 1 and 24),
  nombre text not null check (length(trim(nombre)) between 1 and 120),
  tipo text not null check (tipo in ('activo', 'pasivo', 'patrimonio', 'resultado')),
  moneda text references public.monedas,
  activa boolean not null default true,
  imputable boolean generated always as (padre_id is not null) stored,
  unique (libro_id, codigo),
  unique (libro_id, id),
  foreign key (libro_id, padre_id) references public.cuentas (libro_id, id) on delete restrict,
  check ((padre_id is null) = (moneda is null)),
  check (padre_id is distinct from id)
);
create index cuentas_por_padre on public.cuentas (libro_id, padre_id);

-- F1-04 amplía el renglón con asiento e importes. La referencia protege la cuenta desde esta ficha.
create table public.renglones (
  id uuid primary key default gen_random_uuid(),
  cuenta_id uuid not null constraint renglones_cuenta_fk references public.cuentas on delete restrict
);

create index renglones_por_cuenta on public.renglones (cuenta_id);

alter table public.monedas enable row level security;
alter table public.cotizaciones enable row level security;
alter table public.cuentas enable row level security;
alter table public.renglones enable row level security;

revoke all on public.monedas, public.cotizaciones, public.cuentas, public.renglones
  from public, anon, authenticated, service_role;
revoke all on sequence public.cotizaciones_id_seq from public, anon, authenticated, service_role;
grant select on public.monedas, public.cotizaciones, public.cuentas, public.renglones to authenticated;

create policy monedas_para_sesion_verificada on public.monedas for select to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2' and (select auth.uid()) is not null);
create policy cotizaciones_visibles on public.cotizaciones for select to authenticated
  using (public.tiene_permiso(sujeto_id, 'ver'));
create policy cuentas_visibles on public.cuentas for select to authenticated
  using (exists (select 1 from public.libros l where l.id = cuentas.libro_id));
create policy renglones_visibles on public.renglones for select to authenticated
  using (exists (select 1 from public.cuentas c where c.id = renglones.cuenta_id));

create function finperz_privado.cargar_plan_gastronomia(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
begin
  select sujeto_id into v_sujeto from public.libros
  where id = p_libro and public.es_dueno(sujeto_id) for update;
  if not found then raise insufficient_privilege; end if;
  if exists (select 1 from public.cuentas where libro_id = p_libro) then
    raise unique_violation using message = 'El libro ya tiene un plan de cuentas.';
  end if;

  insert into public.cuentas (libro_id, codigo, nombre, tipo) values
    (p_libro, '1', 'Activo', 'activo'),
    (p_libro, '2', 'Pasivo', 'pasivo'),
    (p_libro, '3', 'Patrimonio', 'patrimonio'),
    (p_libro, '4', 'Ingresos', 'resultado'),
    (p_libro, '5', 'Costos y gastos', 'resultado');

  insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, moneda)
  select p_libro, padre.id, modelo.codigo, modelo.nombre, padre.tipo, modelo.moneda
  from (values
    ('1', '1.01', 'Caja del café', 'ARS'),
    ('1', '1.02', 'Banco en dólares', 'USD'),
    ('1', '1.03', 'Insumos de cocina', 'ARS'),
    ('2', '2.01', 'Proveedores', 'ARS'),
    ('3', '3.01', 'Aportes', 'ARS'),
    ('4', '4.01', 'Ventas de cafetería', 'ARS'),
    ('5', '5.01', 'Costo de insumos', 'ARS')
  ) as modelo(rubro, codigo, nombre, moneda)
  join public.cuentas padre on padre.libro_id = p_libro and padre.codigo = modelo.rubro;

  perform finperz_privado.auditar(v_sujeto, 'cargar_plan_gastronomia', jsonb_build_object('libro_id', p_libro));
end;
$$;

create function finperz_privado.modificar_cuenta(p_libro uuid, p_cuenta uuid, p_borrar boolean)
returns void language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_accion text;
begin
  select sujeto_id into v_sujeto from public.libros where id = p_libro and public.es_dueno(sujeto_id);
  if not found then raise insufficient_privilege; end if;

  if p_borrar then
    delete from public.cuentas where id = p_cuenta and libro_id = p_libro;
    v_accion := 'borrar_cuenta';
  else
    update public.cuentas set activa = false where id = p_cuenta and libro_id = p_libro;
    v_accion := 'desactivar_cuenta';
  end if;

  if not found then raise no_data_found; end if;
  perform finperz_privado.auditar(v_sujeto, v_accion, jsonb_build_object('libro_id', p_libro, 'cuenta_id', p_cuenta));
end;
$$;

create function finperz_privado.guardar_cotizacion(
  p_sujeto uuid, p_fecha date, p_tipo text, p_fuente text, p_origen text, p_valor text
)
returns text language plpgsql set search_path = '' as $$
declare
  v_id bigint;
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  if p_valor is null or p_valor !~ '^[0-9]{1,19}$' then raise invalid_parameter_value; end if;
  insert into public.cotizaciones (sujeto_id, fecha, tipo, fuente, origen, valor_millonesimas)
  values (p_sujeto, p_fecha, trim(p_tipo), trim(p_fuente), p_origen, p_valor::bigint)
  returning id into v_id;
  perform finperz_privado.auditar(p_sujeto, 'guardar_cotizacion',
    jsonb_build_object('cotizacion_id', v_id::text, 'origen', p_origen, 'fecha', p_fecha));
  return v_id::text;
end;
$$;

revoke all on function finperz_privado.cuit_con_digito_valido(text), finperz_privado.cargar_plan_gastronomia(uuid),
  finperz_privado.modificar_cuenta(uuid, uuid, boolean),
  finperz_privado.guardar_cotizacion(uuid, date, text, text, text, text) from public, anon, authenticated, service_role;

create or replace function public.ejecutar_comando(p_clave uuid, p_operacion text, p_datos jsonb)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
  v_firma jsonb := case when p_operacion = 'guardar_cotizacion' and p_datos->>'origen' = 'automatica'
    then p_datos - 'fuente' - 'valor_millonesimas' else p_datos end;
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;

  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
  values (auth.uid(), p_clave, p_operacion, v_firma) on conflict do nothing;
  select * into strict v_pedido from finperz_privado.claves_idempotencia
    where usuario_id = auth.uid() and clave = p_clave for update;

  if v_pedido.operacion <> p_operacion or v_pedido.datos <> v_firma then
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
    when 'cargar_plan_gastronomia' then
      perform finperz_privado.cargar_plan_gastronomia((p_datos->>'libro_id')::uuid);
      respuesta := '{}';
    when 'borrar_cuenta', 'desactivar_cuenta' then
      perform finperz_privado.modificar_cuenta(
        (p_datos->>'libro_id')::uuid, (p_datos->>'cuenta_id')::uuid, p_operacion = 'borrar_cuenta');
      respuesta := '{}';
    when 'guardar_cotizacion' then
      respuesta := jsonb_build_object('id', finperz_privado.guardar_cotizacion(
        v_sujeto, (p_datos->>'fecha')::date, p_datos->>'tipo', p_datos->>'fuente', p_datos->>'origen', p_datos->>'valor_millonesimas'));
    else
      raise invalid_parameter_value;
  end case;

  update finperz_privado.claves_idempotencia set respuesta = ejecutar_comando.respuesta
    where usuario_id = auth.uid() and clave = p_clave;
  repetido := false;
  return next;
end;
$$;

-- Leé la respuesta ya guardada antes de volver a llamar a la fuente.
create function public.cotizacion_automatica_del_pedido(p_clave uuid, p_sujeto uuid, p_fecha date, p_tipo text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  select * into v_pedido from finperz_privado.claves_idempotencia where usuario_id = auth.uid() and clave = p_clave;
  if not found then return null; end if;
  if v_pedido.operacion <> 'guardar_cotizacion' or v_pedido.datos <> jsonb_build_object(
    'sujeto_id', p_sujeto, 'fecha', p_fecha, 'tipo', p_tipo, 'origen', 'automatica'
  ) then
    raise unique_violation using message = 'Clave de idempotencia reutilizada con otros datos';
  end if;
  return v_pedido.respuesta->>'id';
end;
$$;

revoke all on function public.cotizacion_automatica_del_pedido(uuid, uuid, date, text)
  from public, anon, authenticated, service_role;
grant execute on function public.cotizacion_automatica_del_pedido(uuid, uuid, date, text) to authenticated;

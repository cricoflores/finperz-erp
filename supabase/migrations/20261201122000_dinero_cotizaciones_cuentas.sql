create function finperz_privado.cuit_con_digito_valido(p_cuit text)
returns boolean language sql immutable strict set search_path = '' as $$
  select case when p_cuit ~ '^[0-9]{11}$' then (
    select (sum(substring(p_cuit, posicion::int, 1)::int * peso) + right(p_cuit, 1)::int) % 11 = 0
    from unnest(array[5, 4, 3, 2, 7, 6, 5, 4, 3, 2]) with ordinality as pesos(peso, posicion)
  ) else false end;
$$;

-- Valida las escrituras nuevas sin corregir de oficio los identificadores existentes.
alter table public.sujetos
  add constraint sujetos_cuit_digito_valido check (finperz_privado.cuit_con_digito_valido(cuit)) not valid,
  add constraint sujetos_cuit_prefijo_valido check (
    (tipo = 'persona_humana' and left(cuit, 2) in ('20', '23', '24', '27')) or
    (tipo = 'persona_juridica' and left(cuit, 2) in ('30', '33', '34'))
  ) not valid;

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
  codigo_padre text,
  codigo text not null check (length(trim(codigo)) between 1 and 24),
  nombre text not null check (length(trim(nombre)) between 1 and 120),
  tipo text not null check (tipo in ('activo', 'pasivo', 'patrimonio', 'ingreso', 'egreso')),
  naturaleza text not null check (naturaleza in ('deudora', 'acreedora')),
  moneda text references public.monedas,
  activa boolean not null default true,
  cantidad_hijas integer not null default 0 check (cantidad_hijas >= 0),
  imputable boolean generated always as (padre_id is not null and cantidad_hijas = 0) stored,
  unique (libro_id, codigo),
  unique (libro_id, id, codigo, tipo),
  unique (id, imputable),
  constraint cuentas_padre_fk foreign key (libro_id, padre_id, codigo_padre, tipo)
    references public.cuentas (libro_id, id, codigo, tipo) on delete restrict,
  constraint cuentas_codigo_hijo check (
    (padre_id is null and codigo_padre is null) or
    (padre_id is not null and codigo_padre is not null and starts_with(codigo, codigo_padre || '.'))
  ),
  constraint cuentas_moneda_imputable check (imputable = (moneda is not null)),
  check (padre_id is distinct from id)
);
create index cuentas_por_padre on public.cuentas (libro_id, padre_id);

-- F1-04 amplía el renglón con asiento e importes. La referencia protege la cuenta desde esta ficha.
create table public.renglones (
  id uuid primary key default gen_random_uuid(),
  cuenta_id uuid not null,
  cuenta_imputable boolean generated always as (true) stored,
  constraint renglones_cuenta_fk foreign key (cuenta_id, cuenta_imputable)
    references public.cuentas (id, imputable) on delete restrict
);

create index renglones_por_cuenta on public.renglones (cuenta_id);

create function finperz_privado.fijar_padre_cuenta()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.padre_id is distinct from old.padre_id or new.libro_id is distinct from old.libro_id then
      raise invalid_parameter_value using message = 'La cuenta no se puede mover a otro rubro o libro.';
    end if;
    return new;
  end if;

  new.cantidad_hijas := 0;
  select codigo into new.codigo_padre from public.cuentas
    where libro_id = new.libro_id and id = new.padre_id for update;
  return new;
end;
$$;

create trigger cuentas_fijar_padre before insert or update of padre_id, libro_id on public.cuentas
  for each row execute function finperz_privado.fijar_padre_cuenta();

-- Cada alta o baja de una hija actualiza la misma fila del padre, incluso con escrituras concurrentes.
-- La referencia de renglones a una cuenta imputable impide el cambio si ya hay movimientos.
create function finperz_privado.actualizar_hijas_cuenta()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    begin
      update public.cuentas set cantidad_hijas = cantidad_hijas + 1, moneda = null
        where id = new.padre_id;
    exception when foreign_key_violation then
      raise foreign_key_violation using constraint = 'cuentas_sin_movimientos_al_crecer',
        message = 'La cuenta tiene movimientos; creá la subcuenta en otro rubro o movelos primero';
    end;
  else
    update public.cuentas as padre
      set cantidad_hijas = padre.cantidad_hijas - 1,
          moneda = case when padre.padre_id is not null and padre.cantidad_hijas = 1 then libro.moneda_base end
      from public.libros as libro
      where padre.id = old.padre_id and libro.id = padre.libro_id;
  end if;
  return null;
end;
$$;

create trigger cuentas_actualizar_hijas after insert or delete on public.cuentas
  for each row execute function finperz_privado.actualizar_hijas_cuenta();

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
  v_cuenta record;
  v_padre public.cuentas;
begin
  select sujeto_id into v_sujeto from public.libros
  where id = p_libro and public.es_dueno(sujeto_id) for update;
  if not found then raise insufficient_privilege; end if;
  if exists (select 1 from public.cuentas where libro_id = p_libro) then
    raise unique_violation using message = 'El libro ya tiene un plan de cuentas.';
  end if;

  for v_cuenta in
    select * from (values
      ('1', 'ACTIVO', null, 'activo', 'deudora', null),
      ('1.1', 'Disponibilidades', '1', null, null, null),
      ('1.1.01', 'Caja', '1.1', null, null, null),
      ('1.1.02', 'Banco – cuenta corriente (ejemplo)', '1.1', null, null, null),
      ('1.1.03', 'Billetera virtual (ejemplo)', '1.1', null, null, null),
      ('1.2', 'Créditos', '1', null, null, null),
      ('1.2.01', 'Tarjetas de débito y crédito a acreditar', '1.2', null, null, null),
      ('1.2.02', 'QR y billeteras a acreditar', '1.2', null, null, null),
      ('1.2.03', 'Adelantos al personal', '1.2', null, null, null),
      ('1.2.04', 'IIBB – retenciones y percepciones a recuperar (incluye SIRCREB)', '1.2', null, null, null),
      ('1.3', 'Bienes de cambio', '1', null, null, null),
      ('1.3.01', 'Mercaderías e insumos', '1.3', null, null, null),
      ('1.4', 'Bienes de uso', '1', null, null, null),
      ('1.4.01', 'Instalaciones y equipamiento', '1.4', null, null, null),
      ('1.4.02', 'Amortización acumulada', '1.4', null, 'acreedora', null),
      ('2', 'PASIVO', null, 'pasivo', 'acreedora', null),
      ('2.1', 'Deudas comerciales', '2', null, null, null),
      ('2.1.01', 'Proveedores', '2.1', null, null, null),
      ('2.1.02', 'Servicios y gastos devengados a pagar', '2.1', null, null, null),
      ('2.2', 'Tarjetas de crédito', '2', null, null, null),
      ('2.2.01', 'Tarjeta (ejemplo) – Titular A', '2.2', null, null, null),
      ('2.3', 'Remuneraciones y cargas sociales', '2', null, null, null),
      ('2.3.01', 'Sueldos y jornales a pagar', '2.3', null, null, null),
      ('2.3.02', 'Cargas sociales a pagar', '2.3', null, null, null),
      ('2.3.03', 'SAC a pagar (provisión)', '2.3', null, null, null),
      ('2.3.04', 'Vacaciones a pagar (provisión)', '2.3', null, null, null),
      ('2.4', 'Préstamos', '2', null, null, null),
      ('2.4.01', 'Préstamo en USD (ejemplo)', '2.4', null, null, 'USD'),
      ('2.4.02', 'Intereses a pagar', '2.4', null, null, null),
      ('2.5', 'Deudas fiscales', '2', null, null, null),
      ('2.5.01', 'Monotributo a pagar', '2.5', null, null, null),
      ('2.5.02', 'Tasa municipal a pagar', '2.5', null, null, null),
      ('2.6', 'Otras deudas', '2', null, null, null),
      ('2.6.01', 'Propinas a distribuir', '2.6', null, null, null),
      ('3', 'PATRIMONIO NETO', null, 'patrimonio', 'acreedora', null),
      ('3.1', 'Capital', '3', null, null, null),
      ('3.1.01', 'Capital del titular', '3.1', null, null, null),
      ('3.1.02', 'Cuenta particular del titular (retiros y aportes)', '3.1', null, null, null),
      ('3.2', 'Resultados', '3', null, null, null),
      ('3.2.01', 'Resultados acumulados', '3.2', null, null, null),
      ('3.2.02', 'Resultado del ejercicio', '3.2', null, null, null),
      ('4', 'INGRESOS', null, 'ingreso', 'acreedora', null),
      ('4.1', 'Ventas', '4', null, null, null),
      ('4.1.01', 'Ventas de salón', '4.1', null, null, null),
      ('4.1.02', 'Ventas por delivery y apps', '4.1', null, null, null),
      ('5', 'EGRESOS', null, 'egreso', 'deudora', null),
      ('5.1', 'Costo de ventas', '5', null, null, null),
      ('5.1.01', 'Costo de mercadería vendida', '5.1', null, null, null),
      ('5.2', 'Gastos de personal', '5', null, null, null),
      ('5.2.01', 'Sueldos y jornales', '5.2', null, null, null),
      ('5.2.02', 'Cargas sociales', '5.2', null, null, null),
      ('5.2.03', 'SAC y vacaciones', '5.2', null, null, null),
      ('5.2.04', 'Personal eventual', '5.2', null, null, null),
      ('5.3', 'Gastos de funcionamiento', '5', null, null, null),
      ('5.3.01', 'Alquiler', '5.3', null, null, null),
      ('5.3.02', 'Energía eléctrica', '5.3', null, null, null),
      ('5.3.03', 'Gas, agua e internet', '5.3', null, null, null),
      ('5.3.04', 'Mantenimiento y limpieza', '5.3', null, null, null),
      ('5.3.05', 'Comisiones de tarjetas, QR y apps', '5.3', null, null, null),
      ('5.3.06', 'Gastos bancarios e impuesto a débitos y créditos', '5.3', null, null, null),
      ('5.3.07', 'Gastos varios', '5.3', null, null, null),
      ('5.3.08', 'Amortizaciones', '5.3', null, null, null),
      ('5.4', 'Impuestos', '5', null, null, null),
      ('5.4.01', 'Monotributo – componente impositivo', '5.4', null, null, null),
      ('5.4.02', 'Monotributo – aportes del titular', '5.4', null, null, null),
      ('5.4.03', 'IIBB – régimen simplificado', '5.4', null, null, null),
      ('5.4.04', 'Tasa municipal', '5.4', null, null, null),
      ('5.5', 'Resultados financieros', '5', null, null, null),
      ('5.5.01', 'Intereses de préstamos', '5.5', null, null, null),
      ('5.5.02', 'Intereses y cargos de tarjetas', '5.5', null, null, null),
      ('5.5.03', 'Diferencia de cambio', '5.5', null, null, null),
      ('5.6', 'Otros resultados', '5', null, null, null),
      ('5.6.01', 'Diferencias de caja', '5.6', null, null, null),
      ('5.6.02', 'Diferencias de redondeo', '5.6', null, null, null)
    ) as modelo(codigo, nombre, padre, tipo, naturaleza, moneda)
    order by codigo
  loop
    select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_cuenta.padre;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    values (p_libro, v_padre.id, v_cuenta.codigo, v_cuenta.nombre,
      coalesce(v_cuenta.tipo, v_padre.tipo), coalesce(v_cuenta.naturaleza, v_padre.naturaleza),
      case when v_padre.id is not null then coalesce(v_cuenta.moneda, 'ARS') end);
  end loop;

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

create function finperz_privado.insertar_cotizacion(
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

create function finperz_privado.guardar_cotizacion_manual(p_sujeto uuid, p_fecha date, p_tipo text, p_valor text)
returns text language sql set search_path = '' as $$
  select finperz_privado.insertar_cotizacion(p_sujeto, p_fecha, p_tipo, 'manual', 'manual', p_valor);
$$;

revoke all on function finperz_privado.cuit_con_digito_valido(text), finperz_privado.cargar_plan_gastronomia(uuid),
  finperz_privado.modificar_cuenta(uuid, uuid, boolean),
  finperz_privado.fijar_padre_cuenta(), finperz_privado.actualizar_hijas_cuenta(),
  finperz_privado.insertar_cotizacion(uuid, date, text, text, text, text),
  finperz_privado.guardar_cotizacion_manual(uuid, date, text, text) from public, anon, authenticated, service_role;

create or replace function public.ejecutar_comando(p_clave uuid, p_operacion text, p_datos jsonb)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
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
    else
      raise invalid_parameter_value;
  end case;

  update finperz_privado.claves_idempotencia set respuesta = ejecutar_comando.respuesta
    where usuario_id = auth.uid() and clave = p_clave;
  repetido := false;
  return next;
end;
$$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'finperz_cotizador') then
    create role finperz_cotizador nologin noinherit;
  elsif exists (
    select 1 from pg_roles where rolname = 'finperz_cotizador' and
      (rolcanlogin or rolsuper or rolbypassrls or rolinherit or rolcreaterole or rolcreatedb or rolreplication)
  ) then
    raise exception 'finperz_cotizador debe ser un rol sin login, herencia ni privilegios administrativos';
  end if;
end;
$$;

grant finperz_cotizador to finperz_motor with inherit false, set true;
grant usage on schema public to finperz_cotizador;

create function public.guardar_cotizacion_automatica(
  p_clave uuid, p_sujeto uuid, p_fecha date, p_tipo text, p_fuente text, p_valor text
)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
  v_firma jsonb := jsonb_build_object('sujeto_id', p_sujeto, 'fecha', p_fecha, 'tipo', p_tipo);
  v_id text;
begin
  if public.correo_verificado() is null or not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;

  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
  values (auth.uid(), p_clave, 'guardar_cotizacion_automatica', v_firma) on conflict do nothing;
  select * into strict v_pedido from finperz_privado.claves_idempotencia
    where usuario_id = auth.uid() and clave = p_clave for update;

  if v_pedido.operacion <> 'guardar_cotizacion_automatica' or v_pedido.datos <> v_firma then
    raise unique_violation using message = 'Clave de idempotencia reutilizada con otros datos';
  end if;
  if v_pedido.respuesta is not null then return v_pedido.respuesta->>'id'; end if;

  v_id := finperz_privado.insertar_cotizacion(p_sujeto, p_fecha, p_tipo, p_fuente, 'automatica', p_valor);
  update finperz_privado.claves_idempotencia set respuesta = jsonb_build_object('id', v_id)
    where usuario_id = auth.uid() and clave = p_clave;
  return v_id;
end;
$$;

revoke all on function public.guardar_cotizacion_automatica(uuid, uuid, date, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.guardar_cotizacion_automatica(uuid, uuid, date, text, text, text) to finperz_cotizador;

-- Leé la respuesta ya guardada antes de volver a llamar a la fuente.
create function public.cotizacion_automatica_del_pedido(p_clave uuid, p_sujeto uuid, p_fecha date, p_tipo text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
begin
  if public.correo_verificado() is null or not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  select * into v_pedido from finperz_privado.claves_idempotencia where usuario_id = auth.uid() and clave = p_clave;
  if not found then return null; end if;
  if v_pedido.operacion <> 'guardar_cotizacion_automatica' or v_pedido.datos <> jsonb_build_object(
    'sujeto_id', p_sujeto, 'fecha', p_fecha, 'tipo', p_tipo
  ) then
    raise unique_violation using message = 'Clave de idempotencia reutilizada con otros datos';
  end if;
  return v_pedido.respuesta->>'id';
end;
$$;

revoke all on function public.cotizacion_automatica_del_pedido(uuid, uuid, date, text)
  from public, anon, authenticated, service_role;
grant execute on function public.cotizacion_automatica_del_pedido(uuid, uuid, date, text) to authenticated;

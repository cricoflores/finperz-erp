-- #465 · Tipo de gasto, pares de compras y stock, y sus comandos. No mueve cuentas, importes ni renglones del Resultado.
-- Los códigos de esta migración son datos del plan base; las funciones ubican las cuentas por rol o por esos datos.

-- 1. Tipos de gasto: dónde nace la cuenta nueva y en qué renglón del Resultado entra.
create table finperz_privado.tipos_gasto (
  codigo text primary key, rubro text not null, renglon_resultado text not null, prefijo text not null default ''
);
alter table finperz_privado.tipos_gasto enable row level security;
revoke all on finperz_privado.tipos_gasto from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
create policy tipos_gasto_solo_por_comando on finperz_privado.tipos_gasto for select to authenticated using (false);
insert into finperz_privado.tipos_gasto values
  ('mercaderia', '5.1', 'cmv_mercaderia', 'Compras - '), ('sueldos', '5.2', 'personal', ''),
  ('administrativo', '5.3', 'administrativos', ''), ('comercial', '5.3', 'comercializacion', ''),
  ('bancario_financiero', '5.5', 'financieros', ''), ('impuestos', '5.4', 'impuestos', '');

alter table finperz_privado.plan_base add column tipo_gasto text references finperz_privado.tipos_gasto,
  add constraint plan_base_tipo_gasto_egreso check (tipo_gasto is null or (tipo = 'egreso' and plan = 'negocio'));
alter table public.cuentas add column tipo_gasto text references finperz_privado.tipos_gasto,
  add constraint cuentas_tipo_gasto_egreso check (tipo_gasto is null or tipo = 'egreso');

-- Los rubros con un solo tipo también lo llevan: de ahí lo heredan las cuentas propias. 5.3 y 5.5 mezclan y no lo llevan.
update finperz_privado.plan_base set tipo_gasto = case
    when codigo ~ '^5\.1(\.|$)' then 'mercaderia' when codigo ~ '^5\.2(\.|$)' then 'sueldos'
    when codigo ~ '^5\.4(\.|$)' then 'impuestos' when codigo in ('5.3.05', '5.3.09') then 'comercial'
    when codigo in ('5.3.06', '5.5.01', '5.5.02', '5.5.04') then 'bancario_financiero'
    when codigo ~ '^5\.3\.' and codigo <> '5.3.08' then 'administrativo' end
  where plan = 'negocio' and tipo = 'egreso';
update public.cuentas c set tipo_gasto = pb.tipo_gasto
  from finperz_privado.plan_base pb, public.libros l
  where l.id = c.libro_id and l.plan = 'negocio' and pb.plan = 'negocio' and pb.tipo_gasto is not null and c.tipo = 'egreso'
    and (c.codigo = pb.codigo or (not c.es_base and pb.subcuentas = 'rubro' and starts_with(c.codigo, pb.codigo || '.')));

-- 2. Pares: cada cuenta de compras con la cuenta que guarda su stock.
create table public.pares_stock (
  libro_id uuid not null references public.libros,
  cuenta_compras_id uuid primary key,
  cuenta_stock_id uuid not null unique,
  creado_en timestamptz not null default now(),
  foreign key (libro_id, cuenta_compras_id) references public.cuentas (libro_id, id),
  foreign key (libro_id, cuenta_stock_id) references public.cuentas (libro_id, id)
);
create index pares_stock_libro on public.pares_stock (libro_id);
alter table public.pares_stock enable row level security;
revoke all on public.pares_stock from public, anon, authenticated, service_role;
grant select on public.pares_stock to authenticated;
create policy pares_stock_visibles on public.pares_stock for select to authenticated
  using (libro_id = any ((select public.libros_visibles_ids())::uuid[]));

create function finperz_privado.verificar_par_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.cuentas c, public.cuentas s
    where c.id = new.cuenta_compras_id and s.id = new.cuenta_stock_id and c.libro_id = new.libro_id and s.libro_id = new.libro_id
      and c.imputable and c.tipo = 'egreso' and c.moneda = 'ARS' and s.imputable and s.tipo = 'activo' and s.moneda = 'ARS'
      and c.padre_id = (finperz_privado.cuenta_por_rol(new.libro_id, 'cmv')).padre_id
      and s.padre_id = (finperz_privado.cuenta_por_rol(new.libro_id, 'mercaderias')).padre_id
  ) then
    raise sqlstate 'FZ409' using constraint = 'pares_stock_cuentas_validas',
      message = 'El stock se lleva en una cuenta en pesos de mercadería, con su cuenta de stock al lado de Mercaderías e insumos.';
  end if;
  return new;
end;
$$;
create trigger pares_stock_verificar before insert or update on public.pares_stock
  for each row execute function finperz_privado.verificar_par_stock();

-- El par general nace con el plan, por cualquiera de los caminos que lo cargan.
create function finperz_privado.unir_par_general() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.pares_stock (libro_id, cuenta_compras_id, cuenta_stock_id)
  select c.libro_id, c.id, s.id from public.cuentas c join public.cuentas s on s.libro_id = c.libro_id and s.rol = 'mercaderias'
    where c.libro_id = new.libro_id and c.rol = 'cmv' and c.imputable and s.imputable and c.moneda = 'ARS' and s.moneda = 'ARS'
  on conflict do nothing;
  return null;
end;
$$;
create trigger cuentas_par_general after insert on public.cuentas
  for each row when (new.rol in ('cmv', 'mercaderias')) execute function finperz_privado.unir_par_general();
insert into public.pares_stock (libro_id, cuenta_compras_id, cuenta_stock_id)
  select c.libro_id, c.id, s.id from public.cuentas c join public.cuentas s on s.libro_id = c.libro_id and s.rol = 'mercaderias'
    where c.rol = 'cmv' and c.imputable and s.imputable and c.moneda = 'ARS' and s.moneda = 'ARS';

-- 3. Cuenta nueva: toma el tipo del plan o de su rubro, y no cuelga de una cuenta que lleva stock.
create function finperz_privado.tipo_gasto_cuenta_nueva() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.pares_stock p where new.padre_id in (p.cuenta_compras_id, p.cuenta_stock_id)) then
    raise sqlstate 'FZ409' using constraint = 'pares_stock_sin_subcuentas',
      message = 'Esa cuenta lleva stock y no admite subcuentas. Creá la cuenta nueva al lado.';
  end if;
  if new.es_base then
    select pb.tipo_gasto into new.tipo_gasto from finperz_privado.plan_base pb
      where pb.plan = finperz_privado.plan_de_libro(new.libro_id) and pb.codigo = new.codigo;
  else
    select c.tipo_gasto into new.tipo_gasto from public.cuentas c where c.id = new.padre_id;
  end if;
  return new;
end;
$$;
create trigger cuentas_tipo_gasto before insert on public.cuentas
  for each row execute function finperz_privado.tipo_gasto_cuenta_nueva();

-- 4. Desactivar una punta mira las dos. La propia ya la revisa verificar_saldo_al_desactivar.
create function finperz_privado.verificar_par_al_desactivar() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_par public.pares_stock;
begin
  if not old.activa or new.activa then return new; end if;
  select * into v_par from public.pares_stock where new.id in (cuenta_compras_id, cuenta_stock_id);
  if not found then return new; end if;
  perform 1 from public.cuentas where id in (v_par.cuenta_compras_id, v_par.cuenta_stock_id) order by id for update;
  if (select coalesce(sum(debe) - sum(haber), 0) from public.renglones where cuenta_id = v_par.cuenta_stock_id) <> 0
    or exists (select 1 from public.renglones r join public.asientos a on a.id = r.asiento_id
      where r.cuenta_id = v_par.cuenta_compras_id and not exists (select 1 from public.periodos p
        where p.libro_id = new.libro_id and p.mes = date_trunc('month', a.fecha)::date and p.aprobado_por is not null))
    or exists (select 1 from public.propuestas p where p.libro_id = new.libro_id and p.estado = 'pendiente' and not p.descartada
      and p.contrapartida_id in (v_par.cuenta_compras_id, v_par.cuenta_stock_id))
    or exists (select 1 from public.reglas r where r.libro_id = new.libro_id and r.activa
      and r.contrapartida_id in (v_par.cuenta_compras_id, v_par.cuenta_stock_id)) then
    raise sqlstate 'FZ409' using constraint = 'pares_stock_en_uso',
      message = 'Esta cuenta y su par de compras o stock todavía tienen saldo, movimientos en meses abiertos o pendientes. Resolvelos antes de desactivarla.';
  end if;
  return new;
end;
$$;
create trigger cuentas_saldo_par_stock before update of activa on public.cuentas
  for each row execute function finperz_privado.verificar_par_al_desactivar();

-- 5. Un gasto va a su cuenta de compras, nunca a «Stock - X». Mercaderías e insumos (con rol) sigue como hasta hoy.
create function finperz_privado.rechazar_destino_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.pares_stock p join public.cuentas c on c.id = p.cuenta_stock_id
    where p.cuenta_stock_id = new.contrapartida_id and c.rol is null) then
    raise sqlstate 'FZ409' using constraint = 'cuenta_stock_no_es_destino',
      message = 'Es una cuenta de stock: el gasto se carga en su cuenta de compras.';
  end if;
  return new;
end;
$$;
create trigger propuestas_destino_stock before insert or update of contrapartida_id on public.propuestas
  for each row execute function finperz_privado.rechazar_destino_stock();
create trigger reglas_destino_stock before insert or update of contrapartida_id on public.reglas
  for each row execute function finperz_privado.rechazar_destino_stock();

-- 6. Comandos. Toman primero el libro, igual que las demás altas.
create function finperz_privado.libro_para_compras(p_libro uuid) returns public.libros
language plpgsql set search_path = '' as $$
declare v_libro public.libros;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  if v_libro.plan <> 'negocio' then
    raise sqlstate 'FZ409' using constraint = 'tipo_gasto_solo_negocio', message = 'El tipo de gasto es para las cuentas de un negocio.';
  end if;
  return v_libro;
end;
$$;

create function finperz_privado.nombre_sin_prefijo(p_nombre text) returns text
language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(p_nombre, '\s+', ' ', 'g'), '^\s*(compras|stock)\s*-\s*', '', 'i'));
$$;

create function finperz_privado.exigir_nombre_libre(p_libro uuid, p_nombre text, p_padre_stock uuid, p_egresos boolean) returns void
language plpgsql stable set search_path = '' as $$
declare v_repetida public.cuentas;
begin
  select * into v_repetida from public.cuentas c where c.libro_id = p_libro and c.imputable
    and ((p_egresos and c.tipo = 'egreso') or c.padre_id = p_padre_stock)
    and public.normalizar_nombre(finperz_privado.nombre_sin_prefijo(c.nombre))
      = public.normalizar_nombre(finperz_privado.nombre_sin_prefijo(p_nombre))
    order by c.tipo <> 'egreso', c.codigo limit 1;
  if found then
    raise sqlstate 'FZ409' using constraint = 'cuentas_nombre_repetido', message = format(
      'Ya tenés una cuenta con ese nombre: %s %s. Usá esa o poné otro nombre.', v_repetida.codigo, v_repetida.nombre);
  end if;
end;
$$;

-- Crea «Stock - X», la une a su cuenta de compras y le pasa lo que ya había al empezar el mes.
create function finperz_privado.abrir_stock(p_libro public.libros, p_compras uuid, p_nombre text, p_inicial text) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_general public.cuentas := finperz_privado.cuenta_por_rol(p_libro.id, 'mercaderias');
  v_fecha date := greatest(date_trunc('month', finperz_privado.hoy_en_argentina())::date, p_libro.fecha_arranque);
  v_inicial bigint; v_habia numeric; v_hay numeric; v_stock jsonb; v_asiento jsonb; v_actor record;
begin
  if coalesce(p_inicial, '0') !~ '^[0-9]{1,18}$' then
    raise sqlstate 'FZ400' using message = 'stock_inicial: indicá el importe en centavos, sin signo.';
  end if;
  v_inicial := coalesce(p_inicial, '0')::bigint;
  perform finperz_privado.exigir_periodo_abierto(p_libro.id, v_fecha);
  v_stock := finperz_privado.crear_cuenta(v_general.padre_id, 'Stock - ' || finperz_privado.nombre_sin_prefijo(p_nombre), 'ARS');
  insert into public.pares_stock (libro_id, cuenta_compras_id, cuenta_stock_id) values (p_libro.id, p_compras, (v_stock->>'id')::uuid);
  if v_inicial > 0 then
    -- Había: lo anterior al mes y la apertura, menos lo que ya salió ese día. Tampoco puede superar lo que queda hoy.
    select coalesce(sum(r.debe) filter (where a.fecha < v_fecha or (a.fecha = v_fecha and a.tipo in ('apertura', 'complemento_apertura'))), 0)
        - coalesce(sum(r.haber) filter (where a.fecha <= v_fecha), 0), coalesce(sum(r.debe) - sum(r.haber), 0)
      into v_habia, v_hay
      from public.renglones r join public.asientos a on a.id = r.asiento_id where r.cuenta_id = v_general.id;
    if v_inicial > least(v_habia, v_hay) then
      raise sqlstate 'FZ409' using constraint = 'stock_inicial_supera_saldo',
        message = format('No puede ser más que lo que había en %s al empezar el mes.', v_general.nombre);
    end if;
    select * into v_actor from finperz_privado.contexto_actor();
    v_asiento := finperz_privado.registrar_asiento(p_libro.id, v_fecha, 'manual', (v_stock->>'nombre') || ': lo que ya había al empezar el mes',
      jsonb_build_array(jsonb_build_object('cuenta_id', v_stock->>'id', 'debe', v_inicial::text),
        jsonb_build_object('cuenta_id', v_general.id, 'haber', v_inicial::text)), v_actor.actor_tipo, v_actor.canal);
  end if;
  perform finperz_privado.auditar(p_libro.sujeto_id, 'llevar_stock_cuenta', jsonb_build_object('libro_id', p_libro.id,
    'cuenta_compras_id', p_compras, 'cuenta_stock_id', v_stock->>'id', 'stock_inicial_centavos', v_inicial::text));
  return jsonb_build_object('cuenta_stock', v_stock, 'asiento_id', v_asiento->>'id');
end;
$$;

create function finperz_privado.crear_cuenta_compra(p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_libro public.libros := finperz_privado.libro_para_compras((p_datos->>'libro_id')::uuid);
  v_tipo finperz_privado.tipos_gasto;
  v_nombre text := btrim(regexp_replace(coalesce(p_datos->>'nombre', ''), '\s+', ' ', 'g'));
  v_lleva boolean := coalesce((p_datos->>'lleva_stock')::boolean, false);
  v_rubro uuid; v_padre_stock uuid; v_cuenta jsonb;
begin
  select * into v_tipo from finperz_privado.tipos_gasto where codigo = p_datos->>'tipo_gasto';
  if not found then raise sqlstate 'FZ400' using message = 'tipo_gasto: elegí un tipo de gasto válido.'; end if;
  if v_tipo.codigo <> 'mercaderia' and (v_lleva or p_datos ? 'stock_inicial') then
    raise sqlstate 'FZ400' using constraint = 'stock_solo_mercaderia', message = 'Solo la mercadería puede llevar stock.';
  end if;
  if not v_lleva and p_datos ? 'stock_inicial' then
    raise sqlstate 'FZ400' using message = 'stock_inicial: solo va si la cuenta lleva stock.';
  end if;
  if v_tipo.prefijo <> '' then v_nombre := finperz_privado.nombre_sin_prefijo(v_nombre); end if;
  if length(v_nombre) not between 1 and 100 then
    raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 100 caracteres.';
  end if;
  select id into v_rubro from public.cuentas where libro_id = v_libro.id and codigo = v_tipo.rubro;
  if not found then raise no_data_found; end if;
  if v_lleva then v_padre_stock := (finperz_privado.cuenta_por_rol(v_libro.id, 'mercaderias')).padre_id; end if;
  perform 1 from public.cuentas where id in (v_rubro, v_padre_stock) order by id for update;
  perform finperz_privado.exigir_nombre_libre(v_libro.id, v_nombre, v_padre_stock, true);
  v_cuenta := finperz_privado.crear_cuenta(v_rubro, v_tipo.prefijo || v_nombre, 'ARS');
  update public.cuentas set tipo_gasto = v_tipo.codigo, renglon_resultado = v_tipo.renglon_resultado where id = (v_cuenta->>'id')::uuid;
  v_cuenta := v_cuenta || jsonb_build_object('tipo_gasto', v_tipo.codigo, 'cuenta_stock', null, 'asiento_id', null);
  if v_lleva then
    v_cuenta := v_cuenta || finperz_privado.abrir_stock(v_libro, (v_cuenta->>'id')::uuid, v_nombre, p_datos->>'stock_inicial');
  end if;
  return v_cuenta;
end;
$$;

create function finperz_privado.llevar_stock_cuenta(p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_libro public.libros := finperz_privado.libro_para_compras((p_datos->>'libro_id')::uuid);
  v_padre_stock uuid := (finperz_privado.cuenta_por_rol(v_libro.id, 'mercaderias')).padre_id;
  v_cuenta public.cuentas;
begin
  perform 1 from public.cuentas where libro_id = v_libro.id and id in ((p_datos->>'cuenta_id')::uuid, v_padre_stock) order by id for update;
  select * into v_cuenta from public.cuentas where id = (p_datos->>'cuenta_id')::uuid and libro_id = v_libro.id;
  if not found then raise no_data_found; end if;
  if v_cuenta.tipo_gasto is distinct from 'mercaderia' or not v_cuenta.activa then
    raise sqlstate 'FZ409' using constraint = 'stock_solo_mercaderia', message = 'Solo una cuenta activa de mercadería puede llevar stock.';
  end if;
  if exists (select 1 from public.pares_stock where cuenta_compras_id = v_cuenta.id) then
    raise sqlstate 'FZ409' using constraint = 'cuenta_ya_lleva_stock', message = format('La cuenta %s ya lleva stock.', v_cuenta.codigo);
  end if;
  perform finperz_privado.exigir_nombre_libre(v_libro.id, v_cuenta.nombre, v_padre_stock, false);
  return jsonb_build_object('id', v_cuenta.id, 'codigo', v_cuenta.codigo, 'nombre', v_cuenta.nombre)
    || finperz_privado.abrir_stock(v_libro, v_cuenta.id, v_cuenta.nombre, p_datos->>'stock_inicial');
end;
$$;

create function finperz_privado.asignar_tipo_gasto(p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_libro public.libros := finperz_privado.libro_para_compras((p_datos->>'libro_id')::uuid);
  v_tipo text := p_datos->>'tipo_gasto';
  v_cuenta public.cuentas;
begin
  if not exists (select 1 from finperz_privado.tipos_gasto where codigo = v_tipo) then
    raise sqlstate 'FZ400' using message = 'tipo_gasto: elegí un tipo de gasto válido.';
  end if;
  select * into v_cuenta from public.cuentas where id = (p_datos->>'cuenta_id')::uuid and libro_id = v_libro.id for update;
  if not found then raise no_data_found; end if;
  if v_cuenta.tipo <> 'egreso' or not v_cuenta.imputable then
    raise sqlstate 'FZ409' using constraint = 'tipo_gasto_solo_egreso', message = 'El tipo de gasto va en una cuenta de egresos que recibe movimientos.';
  end if;
  if v_tipo <> 'mercaderia' and exists (select 1 from public.pares_stock where cuenta_compras_id = v_cuenta.id) then
    raise sqlstate 'FZ409' using constraint = 'stock_solo_mercaderia', message = 'Esta cuenta lleva stock: tiene que seguir siendo de mercadería.';
  end if;
  update public.cuentas set tipo_gasto = v_tipo where id = v_cuenta.id;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'asignar_tipo_gasto', jsonb_build_object('libro_id', v_libro.id,
    'cuenta_id', v_cuenta.id, 'codigo', v_cuenta.codigo, 'tipo_anterior', v_cuenta.tipo_gasto, 'tipo_gasto', v_tipo));
  return jsonb_build_object('id', v_cuenta.id, 'codigo', v_cuenta.codigo, 'nombre', v_cuenta.nombre, 'tipo_gasto', v_tipo);
end;
$$;

do $parche$
declare
  v_def text := pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure);
  v_ancla text := $q$    when 'reactivar_cuenta' then$q$;
  v_funcion regprocedure;
begin
  if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
    raise exception '#465: ejecutar_comando no tiene el texto esperado';
  end if;
  execute replace(v_def, v_ancla, $q$    when 'crear_cuenta_compra' then respuesta := finperz_privado.crear_cuenta_compra(p_datos);
    when 'llevar_stock_cuenta' then respuesta := finperz_privado.llevar_stock_cuenta(p_datos);
    when 'asignar_tipo_gasto' then respuesta := finperz_privado.asignar_tipo_gasto(p_datos);
$q$ || v_ancla);
  for v_funcion in select p.oid from pg_proc p where p.pronamespace = 'finperz_privado'::regnamespace and p.proname in (
    'verificar_par_stock', 'unir_par_general', 'tipo_gasto_cuenta_nueva', 'verificar_par_al_desactivar', 'rechazar_destino_stock',
    'libro_para_compras', 'nombre_sin_prefijo', 'exigir_nombre_libre', 'abrir_stock', 'crear_cuenta_compra', 'llevar_stock_cuenta', 'asignar_tipo_gasto')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role, finperz_motor, finperz_mcp', v_funcion);
  end loop;
end;
$parche$;

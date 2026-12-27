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
update finperz_privado.plan_base set subcuentas = 'no' where plan = 'negocio' and rol = 'mercaderias'; -- Lleva stock: no se divide.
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

-- 4. Las dos puntas de un par se desactivan y se reactivan juntas. Cada una pasa por sus controles de siempre: saldo,
-- movimientos en meses abiertos, pendientes y reglas. Si una no puede, no cambia ninguna.
create function finperz_privado.acompanar_par_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_otra uuid;
begin
  update public.cuentas c set activa = new.activa from public.pares_stock p
    where new.id in (p.cuenta_compras_id, p.cuenta_stock_id) and c.id in (p.cuenta_compras_id, p.cuenta_stock_id)
      and c.id <> new.id and c.activa <> new.activa returning c.id into v_otra;
  if v_otra is not null then
    perform finperz_privado.auditar((select sujeto_id from public.libros where id = new.libro_id),
      case when new.activa then 'reactivar_cuenta' else 'desactivar_cuenta' end,
      jsonb_build_object('libro_id', new.libro_id, 'cuenta_id', v_otra, 'por_su_par', new.id));
  end if;
  return null;
end;
$$;
create trigger cuentas_acompanar_par after update of activa on public.cuentas
  for each row when (new.activa <> old.activa) execute function finperz_privado.acompanar_par_stock();

-- Los comandos que cambian una cuenta toman las dos filas del par en orden, antes que la propia.
create function finperz_privado.bloquear_par_stock(p_cuenta uuid) returns void
language sql set search_path = '' as $$
  select 1 from public.cuentas c where c.id in (select unnest(array[p.cuenta_compras_id, p.cuenta_stock_id])
    from public.pares_stock p where p_cuenta in (p.cuenta_compras_id, p.cuenta_stock_id)) order by c.id for update;
$$;

-- 5. Un gasto va a su cuenta de compras, nunca a una de stock, tenga par o no. Son las que cuelgan del rubro de Mercaderías.
create function finperz_privado.es_cuenta_stock(p_cuenta uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  return exists (select 1 from public.cuentas c
    join public.cuentas m on m.libro_id = c.libro_id and m.rol = 'mercaderias' join public.cuentas rubro on rubro.id = m.padre_id
    where c.id = p_cuenta and starts_with(c.codigo, rubro.codigo || '.'));
end;
$$;
create or replace function finperz_privado.cuenta_para_propuestas(p_libro public.libros, p_cuenta uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.cuentas c
    where c.id = p_cuenta and c.libro_id = p_libro.id and c.imputable and c.activa and c.moneda = p_libro.moneda_base
  ) and not finperz_privado.es_cuenta_stock(p_cuenta);
$$;
create function finperz_privado.rechazar_destino_stock() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not finperz_privado.es_cuenta_stock(new.contrapartida_id) then return new; end if;
  -- Una regla vieja no voltea la importación entera: el renglón queda pendiente y sin cuenta.
  if tg_table_name = 'propuestas' and tg_op = 'INSERT' then
    if new.regla_id is not null then
      new.contrapartida_id := null; new.regla_id := null;
      return new;
    end if;
  end if;
  raise sqlstate 'FZ409' using constraint = 'cuenta_stock_no_es_destino',
    message = 'Es una cuenta de stock: el gasto se carga en su cuenta de compras.';
end;
$$;
create trigger propuestas_destino_stock before insert on public.propuestas
  for each row when (new.contrapartida_id is not null) execute function finperz_privado.rechazar_destino_stock();
-- También al confirmar: un pendiente viejo no llega al asiento por otro camino.
create trigger propuestas_destino_stock_cambio before update on public.propuestas for each row
  when (new.contrapartida_id is distinct from old.contrapartida_id or (old.asiento_id is null and new.asiento_id is not null))
  execute function finperz_privado.rechazar_destino_stock();
create trigger reglas_destino_stock before insert or update on public.reglas
  for each row when (new.activa) execute function finperz_privado.rechazar_destino_stock();

-- Reglas activas y pendientes que hoy apuntan a stock: a la cuenta de compras general. Si no puede recibirlos, la regla se
-- apaga y el pendiente queda sin cuenta. Lo confirmado no se toca. Las dos protecciones se apagan solo dentro de este paso.
alter table public.reglas disable trigger reglas_aprobadas_inmutables;
alter table public.propuestas disable trigger propuestas_dimensiones_validas;
with destino as (
  select l.id as libro_id, (select c.id from public.cuentas c
    where c.libro_id = l.id and c.rol = 'cmv' and finperz_privado.cuenta_para_propuestas(l, c.id)) as compras_id from public.libros l
), reglas_movidas as (
  update public.reglas r set contrapartida_id = coalesce(d.compras_id, r.contrapartida_id), activa = d.compras_id is not null
    from destino d where d.libro_id = r.libro_id and r.activa and finperz_privado.es_cuenta_stock(r.contrapartida_id)
    returning r.id, r.activa
)
update public.propuestas p set contrapartida_id = d.compras_id, regla_id = (select m.id from reglas_movidas m where m.id = p.regla_id and m.activa)
  from destino d where d.libro_id = p.libro_id and p.asiento_id is null and not p.descartada and finperz_privado.es_cuenta_stock(p.contrapartida_id);
alter table public.propuestas enable trigger propuestas_dimensiones_validas;
alter table public.reglas enable trigger reglas_aprobadas_inmutables;

-- 6. Comandos. Toman primero el libro, igual que las demás altas.
create function finperz_privado.libro_para_compras(p_libro uuid) returns public.libros
language plpgsql set search_path = '' as $$
declare v_libro public.libros;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for update;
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
  if p_inicial is null or p_inicial !~ '^[0-9]{1,18}$' then
    raise sqlstate 'FZ400' using message = 'stock_inicial: indicá en centavos lo que ya había al empezar el mes. Si no había nada, poné 0.';
  end if;
  v_inicial := p_inicial::bigint;
  perform finperz_privado.exigir_periodo_abierto(p_libro.id, v_fecha);
  v_stock := finperz_privado.crear_cuenta(v_general.padre_id, 'Stock - ' || finperz_privado.nombre_sin_prefijo(p_nombre), 'ARS');
  insert into public.pares_stock (libro_id, cuenta_compras_id, cuenta_stock_id) values (p_libro.id, p_compras, (v_stock->>'id')::uuid);
  if v_inicial > 0 then
    -- Había: lo anterior al mes y la apertura, menos lo que ya salió ese día. Un asiento revertido y su reversa no cuentan,
    -- sea cual sea la fecha de la reversa. Tampoco puede superar lo que queda hoy.
    select coalesce(sum(r.debe) filter (where a.vigente and (a.fecha < v_fecha or (a.fecha = v_fecha and a.tipo in ('apertura', 'complemento_apertura')))), 0)
        - coalesce(sum(r.haber) filter (where a.vigente and a.fecha <= v_fecha), 0), coalesce(sum(r.debe) - sum(r.haber), 0)
      into v_habia, v_hay
      from public.renglones r join lateral (select x.fecha, x.tipo, x.revierte_a is null
          and not exists (select 1 from public.asientos rev where rev.revierte_a = x.id) as vigente
        from public.asientos x where x.id = r.asiento_id) a on true
      where r.cuenta_id = v_general.id;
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
  if v_cuenta.tipo_gasto is distinct from 'mercaderia' or not v_cuenta.activa or not v_cuenta.imputable then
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

-- 7. Agregados a funciones que ya existen, cada uno junto a un texto que tiene que estar una sola vez.
do $parche$
declare
  v_def text; v_firma text; v_ancla text; v_agregado text; v_funcion regprocedure;
begin
  for v_firma, v_ancla, v_agregado in values
    ('public.ejecutar_comando(uuid,text,jsonb)', $q$    when 'reactivar_cuenta' then$q$,
$q$    when 'crear_cuenta_compra' then respuesta := finperz_privado.crear_cuenta_compra(p_datos);
    when 'llevar_stock_cuenta' then respuesta := finperz_privado.llevar_stock_cuenta(p_datos);
    when 'asignar_tipo_gasto' then respuesta := finperz_privado.asignar_tipo_gasto(p_datos);
$q$),
    -- Repetir una clave devuelve lo guardado solo si la persona sigue siendo dueña.
    ('public.ejecutar_comando(uuid,text,jsonb)', $q$    if p_operacion = 'confirmar_introduccion' then$q$,
$q$    if p_operacion in ('crear_cuenta_compra', 'llevar_stock_cuenta', 'asignar_tipo_gasto') then
      perform finperz_privado.libro_para_compras((p_datos->>'libro_id')::uuid);
    end if;
$q$),
    ('finperz_privado.modificar_cuenta(uuid,uuid,boolean)', $q$  select * into v_cuenta from public.cuentas where id = p_cuenta$q$,
      $q$  perform finperz_privado.bloquear_par_stock(p_cuenta);
$q$),
    ('finperz_privado.modificar_cuenta(uuid,uuid,boolean)', $q$  if p_borrar then
    delete$q$, $q$  if p_borrar and exists (select 1 from public.pares_stock where p_cuenta in (cuenta_compras_id, cuenta_stock_id)) then
    raise sqlstate 'FZ409' using constraint = 'pares_stock_no_se_borra',
      message = 'Esta cuenta lleva stock y no se borra. Podés desactivarla junto con su par.';
  end if;
$q$),
    ('finperz_privado.reactivar_cuenta(uuid,uuid)', $q$  select * into v_cuenta from public.cuentas where id = p_cuenta$q$,
      $q$  perform finperz_privado.bloquear_par_stock(p_cuenta);
$q$),
    ('finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)',
      $q$  if not finperz_privado.cuenta_para_propuestas(v_libro, p_cuenta) then$q$, $q$  if finperz_privado.es_cuenta_stock(p_cuenta) then
    raise sqlstate 'FZ409' using constraint = 'cuenta_stock_no_es_destino',
      message = 'Es una cuenta de stock: el gasto se carga en su cuenta de compras.';
  end if;
$q$)
  loop
    v_def := pg_get_functiondef(v_firma::regprocedure);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception '#465: % no tiene el texto esperado', v_firma;
    end if;
    execute replace(v_def, v_ancla, v_agregado || v_ancla);
  end loop;
  for v_funcion in select p.oid from pg_proc p where p.pronamespace = 'finperz_privado'::regnamespace and p.proname in (
    'verificar_par_stock', 'unir_par_general', 'tipo_gasto_cuenta_nueva', 'acompanar_par_stock', 'bloquear_par_stock', 'es_cuenta_stock',
    'rechazar_destino_stock',
    'libro_para_compras', 'nombre_sin_prefijo', 'exigir_nombre_libre', 'abrir_stock', 'crear_cuenta_compra', 'llevar_stock_cuenta', 'asignar_tipo_gasto')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role, finperz_motor, finperz_mcp', v_funcion);
  end loop;
end;
$parche$;

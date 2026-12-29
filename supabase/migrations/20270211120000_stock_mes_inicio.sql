-- #508 · Elegir desde qué mes se cuenta el stock de una cuenta. Cada par guarda su mes; si no se elige, es el mes en curso.

-- 1. El mes de cada par. Los que ya existen siguen contando desde el mismo mes que hasta ahora.
-- Solo se completa el mes: no es momento de volver a validar las cuentas de pares que ya estaban.
alter table public.pares_stock add column mes_inicio date;
alter table public.pares_stock disable trigger pares_stock_verificar;
update public.pares_stock p set mes_inicio = case when c.rol = 'cmv' then date_trunc('month', l.fecha_arranque::timestamp)::date
    else date_trunc('month', p.creado_en at time zone 'America/Argentina/Buenos_Aires')::date end
  from public.cuentas c, public.libros l where c.id = p.cuenta_compras_id and l.id = p.libro_id;
alter table public.pares_stock enable trigger pares_stock_verificar;
alter table public.pares_stock alter column mes_inicio set not null,
  add constraint pares_stock_mes_inicio_dia_1 check (extract(day from mes_inicio) = 1);

-- 2. Lo que se puede pasar desde Mercaderías e insumos al empezar un mes: lo que había, sin superar lo que queda hoy.
create function finperz_privado.disponible_stock_mes(p_libro public.libros, p_general uuid, p_mes date) returns numeric
language plpgsql stable set search_path = '' as $$
declare v_fecha date := greatest(p_mes, p_libro.fecha_arranque); v_habia numeric; v_hay numeric;
begin
  -- Había: lo anterior a esa fecha y la apertura, menos lo que ya salió ese día. Un asiento revertido y su reversa no cuentan,
  -- sea cual sea la fecha de la reversa. Los ajustes por conteo desde esa fecha tampoco: ese conteo se rehace.
  select coalesce(sum(r.debe) filter (where a.vigente and (a.fecha < v_fecha or (a.fecha = v_fecha and a.tipo in ('apertura', 'complemento_apertura')))), 0)
      - coalesce(sum(r.haber) filter (where a.vigente and a.fecha <= v_fecha and not (a.fecha = v_fecha and a.tipo = 'ajuste_stock')), 0),
    coalesce(sum(r.debe - r.haber) filter (where not (a.fecha >= v_fecha and a.tipo_original = 'ajuste_stock')), 0)
    into v_habia, v_hay
    from public.renglones r join lateral (select x.fecha, x.tipo, coalesce(o.tipo, x.tipo) as tipo_original, x.revierte_a is null
        and not exists (select 1 from public.asientos rev where rev.revierte_a = x.id) as vigente
      from public.asientos x left join public.asientos o on o.id = x.revierte_a where x.id = r.asiento_id) a on true
    where r.cuenta_id = p_general;
  return least(v_habia, v_hay);
end;
$$;

-- El mes anterior, si está abierto y le falta el conteo al día de Mercaderías e insumos. Lo que hay ahí todavía es provisorio.
-- Si ese mes no tuvo nada para contar, no frena.
create function finperz_privado.mes_anterior_sin_contar(p_libro public.libros, p_general uuid, p_mes date) returns date
language sql stable set search_path = '' as $$
  select a.mes from (select (p_mes - interval '1 month')::date as mes) a
  where a.mes >= date_trunc('month', p_libro.fecha_arranque::timestamp)::date
    and not exists (select 1 from public.periodos z where z.libro_id = p_libro.id and z.mes = a.mes and z.aprobado_por is not null)
    and exists (select 1 from finperz_privado.stock_del_mes(p_libro.id, a.mes) s where s.cuenta_stock_id = p_general and s.situacion <> 'contado');
$$;

-- 3. Empezar a llevar stock desde el mes elegido.
drop function finperz_privado.abrir_stock(public.libros, uuid, text, text);
create function finperz_privado.abrir_stock(p_libro public.libros, p_compras uuid, p_nombre text, p_inicial text, p_mes text default null) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_general public.cuentas := finperz_privado.cuenta_por_rol(p_libro.id, 'mercaderias');
  v_meses text[] := array['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  v_mes date := date_trunc('month', finperz_privado.hoy_en_argentina()::timestamp)::date;
  v_fecha date; v_sin_contar date; v_inicial bigint; v_stock jsonb; v_asiento jsonb; v_actor record;
begin
  if p_inicial is null or p_inicial !~ '^[0-9]{1,18}$' then
    raise sqlstate 'FZ400' using message = 'stock_inicial: indicá en centavos lo que ya había al empezar el mes. Si no había nada, poné 0.';
  end if;
  v_inicial := p_inicial::bigint;
  if p_mes is not null then
    v_mes := case when p_mes ~ '^(?!0000)[0-9]{4}-(0[1-9]|1[0-2])-01$' then p_mes::date end;
    if v_mes is null or v_mes < date_trunc('month', p_libro.fecha_arranque::timestamp)::date or v_mes > finperz_privado.hoy_en_argentina() then
      raise sqlstate 'FZ400' using constraint = 'mes_inicio_fuera_de_rango',
        message = 'mes_inicio: elegí un mes desde el inicio del libro hasta el actual.';
    end if;
  end if;
  v_fecha := greatest(v_mes, p_libro.fecha_arranque);
  perform finperz_privado.exigir_periodo_abierto(p_libro.id, v_fecha);
  v_stock := finperz_privado.crear_cuenta(v_general.padre_id, 'Stock - ' || finperz_privado.nombre_sin_prefijo(p_nombre), 'ARS');
  insert into public.pares_stock (libro_id, cuenta_compras_id, cuenta_stock_id, mes_inicio) values (p_libro.id, p_compras, (v_stock->>'id')::uuid, v_mes);
  if v_inicial > 0 then
    v_sin_contar := finperz_privado.mes_anterior_sin_contar(p_libro, v_general.id, v_mes);
    if v_sin_contar is not null then
      raise sqlstate 'FZ409' using constraint = 'stock_inicial_mes_anterior_sin_contar',
        message = format('Para pasar stock desde %1$s, primero contá el stock de %2$s. O elegí %2$s.',
          v_meses[extract(month from v_mes)::integer], v_meses[extract(month from v_sin_contar)::integer]);
    end if;
    if v_inicial > finperz_privado.disponible_stock_mes(p_libro, v_general.id, v_mes) then
      raise sqlstate 'FZ409' using constraint = 'stock_inicial_supera_saldo',
        message = format('No puede ser más que lo que había en %s al empezar el mes.', v_general.nombre);
    end if;
    select * into v_actor from finperz_privado.contexto_actor();
    v_asiento := finperz_privado.registrar_asiento(p_libro.id, v_fecha, 'manual', (v_stock->>'nombre') || ': lo que ya había al empezar el mes',
      jsonb_build_array(jsonb_build_object('cuenta_id', v_stock->>'id', 'debe', v_inicial::text),
        jsonb_build_object('cuenta_id', v_general.id, 'haber', v_inicial::text)), v_actor.actor_tipo, v_actor.canal);
  end if;
  perform finperz_privado.auditar(p_libro.sujeto_id, 'llevar_stock_cuenta', jsonb_build_object('libro_id', p_libro.id,
    'cuenta_compras_id', p_compras, 'cuenta_stock_id', v_stock->>'id', 'stock_inicial_centavos', v_inicial::text,
    'mes_inicio', to_char(v_mes, 'YYYY-MM'), 'fecha_inicio', v_fecha::text));
  return jsonb_build_object('cuenta_stock', v_stock, 'asiento_id', v_asiento->>'id', 'mes_inicio', to_char(v_mes, 'YYYY-MM'), 'fecha_inicio', v_fecha::text);
end;
$$;

-- 4. Un conteo no puede dejar en negativo a Mercaderías e insumos el día de un pase posterior a otra cuenta de stock.
create function finperz_privado.exigir_pases_cubiertos(p_general uuid, p_fin date) returns void
language plpgsql stable set search_path = '' as $$
declare v_pase record; v_compras uuid := (select cuenta_compras_id from public.pares_stock where cuenta_stock_id = p_general);
begin
  with pases as (select a.id, a.fecha, r.haber from public.renglones r join public.asientos a on a.id = r.asiento_id
    where r.cuenta_id = p_general and r.haber > 0 and a.fecha > p_fin and a.revierte_a is null
      and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)
      and not exists (select 1 from public.renglones otro where otro.asiento_id = a.id and not finperz_privado.es_cuenta_stock(otro.cuenta_id)))
  select p.fecha, (select sum(q.haber)::bigint from pases q where q.fecha <= p.fecha) as pasado,
      (select count(distinct q.id) from pases q where q.fecha <= p.fecha) as cuantos into v_pase from pases p
    -- Los ajustes por conteo posteriores no cuentan: esos conteos se rehacen, con lo comprado hasta el mes anterior al pase.
    where (select sum(x.debe - x.haber) from public.renglones x join public.asientos y on y.id = x.asiento_id
        left join public.asientos o on o.id = y.revierte_a
      where ((x.cuenta_id = p_general and y.fecha <= p.fecha)
          or (x.cuenta_id = v_compras and y.fecha > p_fin and y.fecha < date_trunc('month', p.fecha::timestamp)))
        and not (y.fecha > p_fin and coalesce(o.tipo, y.tipo) = 'ajuste_stock')) < 0
    order by p.fecha limit 1;
  if found then
    raise sqlstate 'FZ409' using constraint = 'conteo_stock_debajo_de_pase',
      message = format('Ya pasaste $ %s a otra cuenta %s: en Mercaderías e insumos no puede haber quedado menos. Revisá el conteo. Si está bien, el pase se corrige a mano.',
        finperz_privado.formato_pesos_ar(v_pase.pasado), case when v_pase.cuantos > 1 then 'hasta el ' else 'el ' end || to_char(v_pase.fecha, 'FMDD/FMMM'));
  end if;
end;
$$;

-- 5. Qué meses se pueden elegir, cuánto se puede pasar en cada uno y qué compras quedarían afuera.
create function public.consultar_inicio_stock(p_libro uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_libro public.libros; v_general uuid; v_abiertos date[]; v_meses jsonb; v_compras jsonb;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  select id into v_general from public.cuentas where libro_id = p_libro and rol = 'mercaderias';
  if v_libro.plan = 'negocio' and v_general is not null then
    select array_agg(m::date order by m) into v_abiertos
      from generate_series(date_trunc('month', v_libro.fecha_arranque::timestamp),
        date_trunc('month', finperz_privado.hoy_en_argentina()::timestamp), interval '1 month') m
      where not exists (select 1 from public.periodos z where z.libro_id = p_libro and z.mes = m::date and z.aprobado_por is not null);
  end if;
  select jsonb_agg(jsonb_build_object('mes', to_char(m, 'YYYY-MM'), 'fecha_inicio', greatest(m, v_libro.fecha_arranque)::text,
      'disponible_centavos', greatest(finperz_privado.disponible_stock_mes(v_libro, v_general, m), 0)::bigint::text,
      'tiene_conteo', exists (select 1 from public.conteos_stock k where k.libro_id = p_libro and k.mes = m and k.reemplazado_en is null),
      'mes_anterior_sin_contar', to_char(finperz_privado.mes_anterior_sin_contar(v_libro, v_general, m), 'YYYY-MM')) order by m)
    into v_meses from unnest(v_abiertos) m;
  select jsonb_object_agg(cuenta, por_mes) into v_compras from (
    select x.cuenta, jsonb_object_agg(to_char(x.mes, 'YYYY-MM'), x.importe::text) as por_mes from (
      select c.id as cuenta, date_trunc('month', a.fecha::timestamp)::date as mes, sum(r.debe - r.haber) as importe
      from public.cuentas c join public.renglones r on r.cuenta_id = c.id join public.asientos a on a.id = r.asiento_id
      where c.libro_id = p_libro and c.activa and c.imputable and c.tipo_gasto = 'mercaderia'
        and not exists (select 1 from public.pares_stock p where p.cuenta_compras_id = c.id)
      group by 1, 2) x
    where x.mes = any (v_abiertos) and x.importe <> 0 group by x.cuenta) y;
  return jsonb_build_object('mes_propuesto', to_char(v_abiertos[1], 'YYYY-MM'), 'meses', coalesce(v_meses, '[]'), 'compras_por_cuenta', coalesce(v_compras, '{}'));
end;
$$;

-- 6. Cambios en funciones que ya existen, cada uno sobre un texto que tiene que estar una sola vez.
do $parche$
declare v_def text; v_firma text; v_ancla text; v_nuevo text; v_funcion regprocedure;
begin
  for v_firma, v_ancla, v_nuevo in values
    ('finperz_privado.crear_cuenta_compra(jsonb)', $q$  if v_tipo.prefijo <> '' then$q$,
      $q$  if p_datos ? 'mes_inicio' and (v_tipo.codigo <> 'mercaderia' or not v_lleva) then
    raise sqlstate 'FZ400' using message = 'mes_inicio: solo va si la cuenta lleva stock.';
  end if;
  if v_tipo.prefijo <> '' then$q$),
    ('finperz_privado.crear_cuenta_compra(jsonb)', $q$v_nombre, p_datos->>'stock_inicial');$q$, $q$v_nombre, p_datos->>'stock_inicial', p_datos->>'mes_inicio');$q$),
    ('finperz_privado.llevar_stock_cuenta(jsonb)', $q$v_cuenta.nombre, p_datos->>'stock_inicial');$q$, $q$v_cuenta.nombre, p_datos->>'stock_inicial', p_datos->>'mes_inicio');$q$),
    ('finperz_privado.stock_del_mes(uuid,date)', $q$-- Un par nuevo vale desde el mes en que se creó, salvo$q$, $q$-- Un par vale desde su mes de inicio, salvo$q$),
    ('finperz_privado.stock_del_mes(uuid,date)', $q$date_trunc('month', p.creado_en at time zone 'America/Argentina/Buenos_Aires')::date <= p_mes$q$, $q$p.mes_inicio <= p_mes$q$),
    ('finperz_privado.registrar_conteo_stock(jsonb)', $q$    update public.conteos_stock set reemplazado_en = now()$q$,
      $q$    if v_fila.cuenta_stock_id = (finperz_privado.cuenta_por_rol(v_libro.id, 'mercaderias')).id then
      perform finperz_privado.exigir_pases_cubiertos(v_fila.cuenta_stock_id, v_fin);
    end if;
    update public.conteos_stock set reemplazado_en = now()$q$),
    ('finperz_privado.unir_par_general()', $q$(libro_id, cuenta_compras_id, cuenta_stock_id)
  select c.libro_id, c.id, s.id from public.cuentas c$q$, $q$(libro_id, cuenta_compras_id, cuenta_stock_id, mes_inicio)
  select c.libro_id, c.id, s.id, date_trunc('month', l.fecha_arranque::timestamp)::date from public.cuentas c join public.libros l on l.id = c.libro_id$q$),
    -- Quien carga un par sin mes sigue la misma regla que los pares que ya existían.
    ('finperz_privado.verificar_par_stock()', $q$  return new;$q$,
      $q$  if tg_op = 'INSERT' and new.mes_inicio is null then
    select case when c.rol = 'cmv' then date_trunc('month', l.fecha_arranque::timestamp)::date
        else date_trunc('month', coalesce(new.creado_en, now()) at time zone 'America/Argentina/Buenos_Aires')::date end into new.mes_inicio
      from public.cuentas c join public.libros l on l.id = c.libro_id where c.id = new.cuenta_compras_id;
  end if;
  return new;$q$),
    -- Una empresa reiniciada cuenta desde el primer mes de su libro nuevo, no desde el mes del libro archivado.
    ('finperz_privado.clonar_configuracion(uuid,uuid,uuid,uuid)', $q$pares_stock (libro_id, cuenta_compras_id, cuenta_stock_id, creado_en)$q$, $q$pares_stock (libro_id, cuenta_compras_id, cuenta_stock_id, creado_en, mes_inicio)$q$),
    ('finperz_privado.clonar_configuracion(uuid,uuid,uuid,uuid)', $q$creado_en
    from public.pares_stock$q$, $q$creado_en, date_trunc('month', v_nuevo.fecha_arranque::timestamp)::date
    from public.pares_stock$q$),
    ('finperz_privado.clonar_configuracion(uuid,uuid,uuid,uuid)', $q$do update set creado_en = excluded.creado_en$q$, $q$do update set creado_en = excluded.creado_en, mes_inicio = excluded.mes_inicio$q$),
    ('finperz_privado.fijar_fecha_arranque(uuid,date,boolean)', $q$  update public.libros set fecha_arranque = p_fecha where id = p_libro;$q$,
      $q$  update public.libros set fecha_arranque = p_fecha where id = p_libro;
  -- Solo en un libro sin asientos: adelantar el inicio de uno abierto no cambia desde cuándo cuenta cada cuenta.
  update public.pares_stock set mes_inicio = date_trunc('month', p_fecha::timestamp)::date
    where libro_id = p_libro and not exists (select 1 from public.asientos where libro_id = p_libro);$q$)
  loop
    v_def := pg_get_functiondef(v_firma::regprocedure);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception '#508: % no tiene el texto esperado: %', v_firma, v_ancla;
    end if;
    execute replace(v_def, v_ancla, v_nuevo);
  end loop;
  for v_funcion in select p.oid from pg_proc p where (p.pronamespace = 'finperz_privado'::regnamespace
      and p.proname in ('disponible_stock_mes', 'mes_anterior_sin_contar', 'abrir_stock', 'exigir_pases_cubiertos'))
    or p.oid = 'public.consultar_inicio_stock(uuid)'::regprocedure
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role, finperz_motor, finperz_mcp', v_funcion);
  end loop;
end;
$parche$;
grant execute on function public.consultar_inicio_stock(uuid) to authenticated;

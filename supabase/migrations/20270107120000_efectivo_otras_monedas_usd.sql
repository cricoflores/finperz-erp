-- #370 (363-A): «Efectivo en otras monedas» (1.1.01.02) pasa a dólares en libros nuevos y en
-- libros existentes solo si la cuenta no tuvo uso. Ningún renglón ni saldo cambia.

begin;

-- 1. Plan base de negocio y Mis finanzas: la cuenta nace en USD.
update finperz_privado.plan_base
set moneda = 'USD'
where codigo = '1.1.01.02' and plan in ('negocio', 'personal');

-- 2. Motivos por los que una cuenta concreta no puede pasar a USD (para la consulta y la migración).
create or replace function finperz_privado.motivos_efectivo_otras_monedas_pesos(p_cuenta uuid)
returns text[] language sql stable security definer set search_path = '' as $$
  select array_remove(array[
    case when exists (select 1 from public.renglones r where r.cuenta_id = p_cuenta) then 'tiene renglones' end,
    case when exists (select 1 from public.cuentas h where h.padre_id = p_cuenta) then 'tiene subcuentas' end,
    case when exists (select 1 from public.medios_pago m where m.cuenta_id = p_cuenta)
      then 'es destino de un medio de pago' end,
    case when exists (select 1 from public.reglas r where r.contrapartida_id = p_cuenta)
      then 'es contrapartida de una regla' end,
    case when exists (select 1 from public.mapas_cobro_nodos n where n.cuenta_id = p_cuenta)
      then 'se usa en el mapa de cobros' end,
    case when exists (select 1 from public.propuestas p
        where p.asiento_id is null and (p.cuenta_origen_id = p_cuenta or p.contrapartida_id = p_cuenta))
      or exists (select 1 from public.propuestas_personales p
        where p.estado = 'pendiente' and (p.cuenta_origen_id = p_cuenta or p.cuenta_destino_id = p_cuenta))
      then 'tiene propuestas pendientes' end
  ], null);
$$;

revoke all on function finperz_privado.motivos_efectivo_otras_monedas_pesos(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

create or replace function finperz_privado.cuenta_efectivo_otras_monedas_en_pesos(p_cuenta uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with recursive grupo as (
    select c.id, c.moneda from public.cuentas c where c.id = p_cuenta
    union all
    select h.id, h.moneda from public.cuentas h join grupo g on h.padre_id = g.id
  )
  select exists (
    select 1 from grupo g
    where g.moneda = 'ARS'
      or exists (select 1 from public.renglones r where r.cuenta_id = g.id and r.moneda = 'ARS')
  );
$$;

revoke all on function finperz_privado.cuenta_efectivo_otras_monedas_en_pesos(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

create or replace function finperz_privado.cuenta_efectivo_otras_monedas_con_usos(p_cuenta uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  with recursive grupo as (
    select c.id from public.cuentas c where c.id = p_cuenta
    union all
    select h.id from public.cuentas h join grupo g on h.padre_id = g.id
  ), ids as (select id from grupo)
  select exists (select 1 from public.medios_pago m join ids i on i.id = m.cuenta_id)
    or exists (select 1 from public.reglas r join ids i on i.id = r.contrapartida_id)
    or exists (select 1 from public.mapas_cobro_nodos n join ids i on i.id = n.cuenta_id)
    or exists (select 1 from public.propuestas p join ids i on i.id = p.cuenta_origen_id or i.id = p.contrapartida_id
      where p.asiento_id is null)
    or exists (select 1 from public.propuestas_personales p join ids i on i.id = p.cuenta_origen_id or i.id = p.cuenta_destino_id
      where p.estado = 'pendiente');
$$;

revoke all on function finperz_privado.cuenta_efectivo_otras_monedas_con_usos(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- 3. Libros existentes: se toman los bloqueos antes de evaluar motivos y solo pasa a USD la cuenta sin uso.
-- MIGRACION_CUENTAS_INICIO
lock table public.renglones, public.medios_pago, public.reglas, public.mapas_cobro_nodos,
  public.propuestas, public.propuestas_personales in share mode;
select c.id
from public.cuentas c
join public.libros l on l.id = c.libro_id
where l.plan in ('negocio', 'personal')
  and c.es_base
  and c.codigo = '1.1.01.02'
for update of c;
with actualizables as (
  select c.id
  from public.cuentas c
  join public.libros l on l.id = c.libro_id
  where l.plan in ('negocio', 'personal')
    and c.es_base
    and c.codigo = '1.1.01.02'
    and cardinality(finperz_privado.motivos_efectivo_otras_monedas_pesos(c.id)) = 0
)
update public.cuentas c
set moneda = 'USD'
from actualizables a
where c.id = a.id;
-- MIGRACION_CUENTAS_FIN

-- 4. Regla de subcuentas de 1.1.01.02: miran el plan base (aunque la madre ya tenga moneda NULL),
--    nacen en USD si no se indica moneda y pedir otra moneda se rechaza. Con renglones, no admite subcuentas.
create function finperz_privado.parchear_funcion_370(p_firma regprocedure, p_ancla text, p_nuevo text)
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma);
begin
  if (length(v_def) - length(replace(v_def, p_ancla, ''))) <> length(p_ancla) then
    raise exception 'Falta el ancla única en %', p_firma;
  end if;
  execute replace(v_def, p_ancla, p_nuevo);
end;
$$;

select finperz_privado.parchear_funcion_370('finperz_privado.crear_cuenta(uuid,text,text)'::regprocedure,
  $a$  v_codigo text;
  v_moneda text;
  v_id uuid;$a$,
  $a$  v_codigo text;
  v_moneda text;
  v_moneda_plan text;
  v_base_id uuid;
  v_id uuid;$a$);

select finperz_privado.parchear_funcion_370('finperz_privado.crear_cuenta(uuid,text,text)'::regprocedure,
  $a$  v_moneda := coalesce(nullif(btrim(p_moneda), ''), v_libro.moneda_base);
  if not exists (select 1 from public.monedas where codigo = v_moneda) then
    raise sqlstate 'FZ400' using message = 'moneda: elegí una moneda válida (ARS o USD).';
  end if;$a$,
  $a$  with recursive cadena as (
    select c.id, c.padre_id, c.es_base, c.codigo, 0 as nivel from public.cuentas c where c.id = p_padre
    union all
    select p.id, p.padre_id, p.es_base, p.codigo, x.nivel + 1 from public.cuentas p join cadena x on p.id = x.padre_id
  )
  select x.id, pb.moneda into v_base_id, v_moneda_plan
  from cadena x
  join finperz_privado.plan_base pb on pb.plan = v_libro.plan and pb.codigo = x.codigo
  where x.es_base
  order by x.nivel
  limit 1;
  if v_moneda_plan = 'USD' then
    if finperz_privado.cuenta_efectivo_otras_monedas_en_pesos(v_base_id)
      or finperz_privado.cuenta_efectivo_otras_monedas_con_usos(v_base_id) then
      raise sqlstate 'FZ409' using constraint = 'efectivo_otras_monedas_quedo_en_pesos',
        message = format('La cuenta %s quedó en pesos: no admite subcuentas nuevas. Los dólares van en una cuenta nueva bajo 1.1.01.',
          coalesce((select codigo from public.cuentas where id = v_base_id), v_padre.codigo));
    end if;
    if nullif(btrim(p_moneda), '') is not null and btrim(p_moneda) <> 'USD' then
      raise sqlstate 'FZ400' using message = format('moneda: las subcuentas de %s van en USD.', v_padre.codigo);
    end if;
    v_moneda := 'USD';
  else
    v_moneda := coalesce(nullif(btrim(p_moneda), ''), v_libro.moneda_base);
  end if;
  if not exists (select 1 from public.monedas where codigo = v_moneda) then
    raise sqlstate 'FZ400' using message = 'moneda: elegí una moneda válida (ARS o USD).';
  end if;$a$);

select finperz_privado.parchear_funcion_370('finperz_privado.convertir_en_agrupadora(uuid,date,text,jsonb)'::regprocedure,
  $a$  if (v_cuenta.moneda is not null and v_cuenta.moneda <> 'ARS') or v_libro.moneda_base <> 'ARS' then
    raise sqlstate 'FZ409' using message = 'Por ahora solo se pueden convertir en agrupadoras las cuentas en ARS.';
  end if;$a$,
  $a$  if exists (select 1 from finperz_privado.plan_base pb
      where pb.plan = v_libro.plan and pb.codigo = v_cuenta.codigo and pb.moneda = 'USD') then
    if v_cuenta.moneda is distinct from 'USD'
      or finperz_privado.cuenta_efectivo_otras_monedas_en_pesos(v_cuenta.id)
      or finperz_privado.cuenta_efectivo_otras_monedas_con_usos(v_cuenta.id) then
      raise sqlstate 'FZ409' using message = format(
        'La cuenta %s quedó en pesos: no admite subcuentas nuevas. Los dólares van en una cuenta nueva bajo 1.1.01.', v_cuenta.codigo);
    end if;
    if exists (select 1 from public.renglones where cuenta_id = p_cuenta) then
      raise sqlstate 'FZ409' using message = format('La cuenta %s tiene renglones: no admite subcuentas.', v_cuenta.codigo);
    end if;
  elsif (v_cuenta.moneda is not null and v_cuenta.moneda <> 'ARS') or v_libro.moneda_base <> 'ARS' then
    raise sqlstate 'FZ409' using message = 'Por ahora solo se pueden convertir en agrupadoras las cuentas en ARS.';
  end if;$a$);

select finperz_privado.parchear_funcion_370('finperz_privado.convertir_en_agrupadora(uuid,date,text,jsonb)'::regprocedure,
  $a$    values (v_libro.id, p_cuenta, v_codigo, v_nombre, v_cuenta.tipo, v_cuenta.naturaleza, 'ARS', v_tipo_subcuenta)$a$,
  $a$    values (v_libro.id, p_cuenta, v_codigo, v_nombre, v_cuenta.tipo, v_cuenta.naturaleza, coalesce(v_cuenta.moneda, 'ARS'), v_tipo_subcuenta)$a$);

drop function finperz_privado.parchear_funcion_370(regprocedure, text, text);

create or replace function finperz_privado.verificar_moneda_al_agrupar()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_moneda_plan text;
  v_base_id uuid;
begin
  if old.imputable then
    with recursive cadena as (
      select c.id, c.padre_id, c.es_base, c.codigo, 0 as nivel from public.cuentas c where c.id = old.id
      union all
      select p.id, p.padre_id, p.es_base, p.codigo, x.nivel + 1 from public.cuentas p join cadena x on p.id = x.padre_id
    )
    select x.id, pb.moneda into v_base_id, v_moneda_plan
    from cadena x join public.libros l on l.id = old.libro_id
      join finperz_privado.plan_base pb on pb.plan = l.plan and pb.codigo = x.codigo
    where x.es_base
    order by x.nivel
    limit 1;
    if v_moneda_plan is distinct from 'USD' then
      if old.moneda = 'ARS' and (select moneda_base from public.libros where id = old.libro_id) = 'ARS' then
        return new;
      end if;
      raise sqlstate 'FZ409' using message = 'Por ahora solo se pueden convertir en agrupadoras las cuentas en ARS.';
    end if;
    if old.moneda = 'USD' and not finperz_privado.cuenta_efectivo_otras_monedas_en_pesos(v_base_id)
      and not finperz_privado.cuenta_efectivo_otras_monedas_con_usos(v_base_id) then
      return new;
    end if;
    raise sqlstate 'FZ409' using message = 'Por ahora solo se pueden convertir en agrupadoras las cuentas en ARS.';
  end if;
  return new;
end;
$$;

-- 5. Consulta por libro: si 1.1.01.02 quedó en pesos y por qué. Respeta el permiso de ver.
create function public.estado_efectivo_otras_monedas(p_libro uuid)
returns table (
  libro_id uuid, cuenta_id uuid, codigo text, moneda text, quedo_en_pesos boolean,
  motivos text[], motivo text
) language sql stable security definer set search_path = '' as $$
  select l.id, c.id, c.codigo, c.moneda, v.en_pesos,
    case when v.en_pesos then finperz_privado.motivos_efectivo_otras_monedas_pesos(c.id) else '{}'::text[] end,
    case when v.en_pesos then nullif(array_to_string(finperz_privado.motivos_efectivo_otras_monedas_pesos(c.id), '; '), '') else null end
  from public.libros l
  join public.cuentas c on c.libro_id = l.id and c.codigo = '1.1.01.02' and c.es_base
  cross join lateral (select finperz_privado.cuenta_efectivo_otras_monedas_en_pesos(c.id) as en_pesos) v
  where l.id = p_libro and public.tiene_permiso(l.sujeto_id, 'ver');
$$;

revoke all on function public.estado_efectivo_otras_monedas(uuid) from public, anon, authenticated, service_role;
grant execute on function public.estado_efectivo_otras_monedas(uuid) to authenticated;

-- FRENO_SALIDA_DOLARES_INICIO
-- Freno temporal de salida de dólares en efectivo (#363): solo cuentas en otra moneda bajo
-- Disponibilidades (1.1.01), fuera de bancos y saldos a liquidar. Se retira con la ficha de venta de dólares.
create or replace function finperz_privado.cuenta_bloquea_salida_dolares(p_cuenta uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cuentas c
    join public.libros l on l.id = c.libro_id
    where c.id = p_cuenta
      and c.moneda is not null and c.moneda <> l.moneda_base
      and exists (
        with recursive cadena as (
          select c2.id, c2.padre_id, c2.codigo, c2.es_base from public.cuentas c2 where c2.id = c.id
          union all
          select p.id, p.padre_id, p.codigo, p.es_base from public.cuentas p join cadena a on p.id = a.padre_id
        )
        select 1 from cadena where codigo = '1.1.01' and es_base
      )
      and not finperz_privado.pertenece_a_rubro(c.id, c.libro_id, 'bancos_plataformas')
      and not finperz_privado.pertenece_a_rubro(c.id, c.libro_id, 'bancos_billeteras_personal')
      and not finperz_privado.pertenece_a_rubro(c.id, c.libro_id, 'saldos_a_liquidar')
  );
$$;

revoke all on function finperz_privado.cuenta_bloquea_salida_dolares(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

create or replace function public.bloquea_salida_dolares_efectivo(p_cuenta uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.cuentas c join public.libros l on l.id = c.libro_id
    where c.id = p_cuenta and public.tiene_permiso(l.sujeto_id, 'ver')
      and finperz_privado.cuenta_bloquea_salida_dolares(c.id)
  );
$$;

revoke all on function public.bloquea_salida_dolares_efectivo(uuid) from public, anon, authenticated, service_role;
grant execute on function public.bloquea_salida_dolares_efectivo(uuid) to authenticated;

create or replace function finperz_privado.rechazar_salida_dolares_efectivo()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_tipo text;
  v_cuenta public.cuentas;
begin
  if coalesce(new.haber, 0) = 0 then return new; end if;
  select tipo into v_tipo from public.asientos where id = new.asiento_id;
  if v_tipo = 'reversa' then return new; end if;
  select * into v_cuenta from public.cuentas where id = new.cuenta_id;
  if found and finperz_privado.cuenta_bloquea_salida_dolares(new.cuenta_id) then
    raise sqlstate 'FZ400' using message = format(
      'Renglón %s: todavía no se puede registrar la salida de dólares de la cuenta %s. No la cargues como si fueran pesos.',
      new.orden, v_cuenta.codigo);
  end if;
  return new;
end;
$$;

revoke all on function finperz_privado.rechazar_salida_dolares_efectivo()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

drop trigger if exists renglones_salida_moneda_extranjera on public.renglones;
create trigger renglones_salida_moneda_extranjera before insert on public.renglones
  for each row execute function finperz_privado.rechazar_salida_dolares_efectivo();
-- FRENO_SALIDA_DOLARES_FIN

commit;

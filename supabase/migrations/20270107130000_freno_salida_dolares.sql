-- #370 (363-A) · Freno temporal de salida de dólares en efectivo (#363).
-- Bloque propio para poder retirarlo con la ficha de venta de dólares.

begin;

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
        select 1 from cadena a
        join finperz_privado.plan_base pb on pb.plan = l.plan
        where a.es_base and a.codigo = pb.codigo and pb.nombre = 'Disponibilidades'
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

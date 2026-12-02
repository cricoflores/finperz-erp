-- F1-08: la restauración semanal compara los saldos con la base real sin la llave maestra y sin bypassrls.
-- El rol finperz_lectura_saldos no lee ninguna tabla: solo ejecuta esta función, que corre con los
-- permisos de su dueño (el dueño de las tablas) y devuelve los mismos saldos que ops/copias/datos.ts.
create function finperz_privado.saldos_para_restauracion(p_instante text)
returns table (libro_id text, cuenta text, debe text, haber text, original text)
language sql stable security definer set search_path = '' as $$
  select c.libro_id::text, c.codigo, sum(r.debe)::text, sum(r.haber)::text,
    coalesce(sum(case when r.debe > 0 then r.importe_original else -r.importe_original end), 0)::text
  from public.renglones r
    join public.asientos a on a.id = r.asiento_id
    join public.cuentas c on c.id = r.cuenta_id
  where p_instante is null or pg_catalog.pg_visible_in_snapshot(a.transaccion, p_instante::pg_catalog.pg_snapshot)
  group by c.libro_id, c.codigo
  order by 1, 2;
$$;

-- Sin login ni contraseña al crearse: Cristian le da login en el piloto (docs/operacion/copias.md).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'finperz_lectura_saldos') then
    create role finperz_lectura_saldos nologin noinherit;
  elsif exists (
    select 1 from pg_roles where rolname = 'finperz_lectura_saldos' and
      (rolsuper or rolbypassrls or rolinherit or rolcreaterole or rolcreatedb or rolreplication)
  ) then
    raise exception 'finperz_lectura_saldos debe ser un rol sin herencia ni privilegios administrativos';
  end if;
end;
$$;

alter role finperz_lectura_saldos set default_transaction_read_only = on;
grant usage on schema finperz_privado to finperz_lectura_saldos;
revoke all on all functions in schema finperz_privado
  from public, anon, authenticated, service_role, finperz_mcp, finperz_lectura_saldos;
grant execute on function finperz_privado.saldos_para_restauracion(text) to finperz_lectura_saldos;

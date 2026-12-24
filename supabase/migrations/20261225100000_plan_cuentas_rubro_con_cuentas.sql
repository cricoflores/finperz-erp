-- #304 · Plan de cuentas: un rubro con cuentas activas debajo no se desactiva.

begin;

-- 1. Lo inverso: una cuenta activa nueva (o reactivada) no puede quedar debajo de una cuenta inactiva.
create function finperz_privado.verificar_ancestros_activos()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_padre public.cuentas;
  v_actual uuid;
begin
  if not new.activa or new.padre_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.activa and old.padre_id is not distinct from new.padre_id then
    return new;
  end if;
  v_actual := new.padre_id;
  while v_actual is not null loop
    select * into v_padre from public.cuentas
      where id = v_actual and libro_id = new.libro_id for share;
    exit when not found;
    if not v_padre.activa then
      raise sqlstate 'FZ409' using
        constraint = case when tg_op = 'INSERT' then 'cuenta_padre_inactiva' else 'cuenta_ancestro_inactivo' end,
        message = format('Primero reactivá la cuenta de arriba: %s %s.', v_padre.codigo, v_padre.nombre);
    end if;
    v_actual := v_padre.padre_id;
  end loop;
  return new;
end;
$$;
revoke all on function finperz_privado.verificar_ancestros_activos() from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

create trigger cuentas_sin_ancestros_inactivos
  before insert or update of padre_id, activa on public.cuentas
  for each row execute function finperz_privado.verificar_ancestros_activos();

-- 2. Un rubro con cuentas activas debajo (en cualquier nivel) no se desactiva.
create function finperz_privado.verificar_subcuentas_al_desactivar()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.activa and not new.activa and exists (
    with recursive hijas as (
      select c.id, c.activa from public.cuentas c
      where c.libro_id = new.libro_id and c.padre_id = new.id
      union
      select c.id, c.activa from public.cuentas c
      join hijas h on c.padre_id = h.id
      where c.libro_id = new.libro_id
    )
    select 1 from hijas where activa
  ) then
    raise sqlstate 'FZ409' using constraint = 'cuenta_con_subcuentas_activas',
      message = 'Tiene cuentas activas adentro. Desactivá primero esas cuentas.';
  end if;
  return null;
end;
$$;
revoke all on function finperz_privado.verificar_subcuentas_al_desactivar() from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

create trigger cuentas_con_subcuentas_activas
  after update of activa on public.cuentas
  for each row execute function finperz_privado.verificar_subcuentas_al_desactivar();

commit;

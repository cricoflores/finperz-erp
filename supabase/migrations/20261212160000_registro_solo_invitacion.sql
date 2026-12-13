-- R1 (#130): registro solo por invitación, con un interruptor por instalación. Decisión de Cristian (#123).
-- Toda cuenta nueva de Auth nace con un insert en auth.users, sea por contraseña, por enlace de acceso
-- o por Google. Por eso la regla vive en un trigger de la base (G5) y vale igual para los tres caminos (G7).
-- Entrar, vincular Google a una cuenta existente o renovar la sesión no insertan: no se ven afectados.

-- 1. Interruptor por instalación: una sola fila. Lo cambia solo el operador con la conexión de
-- administración (ver docs/operacion/registro.md). Nace prendido en toda base donde se aplique.
create table finperz_privado.configuracion_instalacion (
  unica boolean primary key default true check (unica),
  registro_solo_invitacion boolean not null default true
);
insert into finperz_privado.configuracion_instalacion (unica, registro_solo_invitacion) values (true, true);

-- 2. Altas autorizadas: correos que el operador habilita sin invitación, por ejemplo la primera dueña
-- del piloto, que no tiene a nadie que la invite. Cada una habilita una sola cuenta nueva.
create table finperz_privado.altas_autorizadas (
  correo text primary key check (correo = lower(trim(correo)) and length(correo) between 3 and 254),
  autorizada_en timestamptz not null default now(),
  usada_en timestamptz
);

-- Ni la app, ni la API, ni el motor, ni el despachador de correos los ven ni los cambian.
alter table finperz_privado.configuracion_instalacion enable row level security;
alter table finperz_privado.altas_autorizadas enable row level security;
create policy configuracion_solo_del_operador on finperz_privado.configuracion_instalacion
  as restrictive for all to authenticated using (false) with check (false);
create policy altas_solo_del_operador on finperz_privado.altas_autorizadas
  as restrictive for all to authenticated using (false) with check (false);
revoke all on finperz_privado.configuracion_instalacion, finperz_privado.altas_autorizadas
  from public, anon, authenticated, service_role, finperz_motor, finperz_correos, finperz_mcp;

-- 3. El trigger. Corre como dueño de las tablas porque Auth inserta con su propio rol, que no ve las
-- invitaciones. Si el alta se rechaza, Auth deshace la cuenta entera: no queda nada a medias (G3).
create function finperz_privado.exigir_invitacion_al_registrar()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_correo text := lower(trim(new.email));
begin
  -- Sin la fila del interruptor, la regla queda prendida: ante la duda, registro cerrado.
  if not coalesce((select c.registro_solo_invitacion from finperz_privado.configuracion_instalacion c), true) then
    return new;
  end if;

  if exists (select 1 from public.invitaciones i where i.correo = v_correo and i.aceptada_por is null) then
    return new;
  end if;

  update finperz_privado.altas_autorizadas a set usada_en = now()
    where a.correo = v_correo and a.usada_en is null;
  if found then
    return new;
  end if;

  raise insufficient_privilege using constraint = 'registro_solo_invitacion',
    message = 'El registro es solo por invitación: este correo no tiene una invitación pendiente.';
end;
$$;

revoke all on function finperz_privado.exigir_invitacion_al_registrar() from public, anon, authenticated, service_role, finperz_mcp;

create trigger registro_solo_invitacion before insert on auth.users
  for each row execute function finperz_privado.exigir_invitacion_al_registrar();

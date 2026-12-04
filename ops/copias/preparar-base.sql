-- Prepara una base vacía para restaurar una copia de FINPERZ.
-- Se niega a seguir si la base ya tiene tablas o esquemas de FINPERZ: nunca se restaura encima de datos.
do $$
begin
  if exists (
    select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p') and n.nspname in ('public', 'auth', 'finperz_privado', 'supabase_migrations')
  ) or exists (select 1 from pg_catalog.pg_namespace where nspname in ('auth', 'finperz_privado', 'supabase_migrations')) then
    raise exception 'La base de destino no está vacía. Restaurá solo en una base nueva y desechable.';
  end if;
end;
$$;

-- La copia trae su propio esquema public; el que crea Postgres en una base nueva está vacío.
drop schema if exists public;

-- Los roles son globales del servidor: pg_dump no los copia y las políticas de RLS los nombran.
-- Se crean sin login ni contraseña; si ya existen (por ejemplo, en un Supabase local), no se tocan.
do $$
declare
  v_rol text;
begin
  foreach v_rol in array array[
    'anon', 'authenticated', 'service_role', 'supabase_auth_admin',
    'finperz_motor', 'finperz_cotizador', 'finperz_aprobador', 'finperz_mcp', 'finperz_lectura_saldos'
  ] loop
    if not exists (select 1 from pg_roles where rolname = v_rol) then
      execute format('create role %I nologin noinherit', v_rol);
    end if;
  end loop;
end;
$$;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create extension if not exists "uuid-ossp" with schema extensions;
create extension if not exists btree_gist with schema extensions;

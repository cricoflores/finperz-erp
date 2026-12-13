-- R1 (#129): ingresar con Google manteniendo el segundo factor (TOTP) obligatorio.
-- Extiende el trigger de alta en auth.users para asignar actor_tipo = 'persona'
-- únicamente a los proveedores 'email' y 'google' (ningún otro), manteniendo
-- set search_path = '' y respetando un actor_tipo ya presente.

create or replace function finperz_privado.identificar_alta_por_correo()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.raw_app_meta_data->>'provider' in ('email', 'google')
     and not (new.raw_app_meta_data ? 'actor_tipo') then
    new.raw_app_meta_data := new.raw_app_meta_data || '{"actor_tipo":"persona"}'::jsonb;
  end if;
  return new;
end;
$$;

revoke all on function finperz_privado.identificar_alta_por_correo()
  from public, anon, authenticated, service_role, finperz_mcp;

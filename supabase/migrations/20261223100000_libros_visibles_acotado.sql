-- #229: la función evaluaba el permiso sobre cada libro de la base cuando Postgres leía libros antes que membresías.
-- Ahora parte de las membresías propias. Tiene que quedar estrictamente equivalente a
--   select l.id from public.libros l where public.tiene_permiso(l.sujeto_id, 'ver') order by l.id
-- Si cambia tiene_permiso(), cambia acá también: lo compara tests/garantias/libros-visibles.test.ts.
create or replace function public.libros_visibles_ids()
returns uuid[] language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_jwt jsonb := auth.jwt();
  v_credencial uuid;
  v_agente uuid;
  v_libros uuid[];
begin
  if v_jwt->>'aal' <> 'aal2' then return '{}'::uuid[]; end if;
  -- Una credencial o un agente mal formados dan error, igual que en tiene_permiso(): también fuera de MCP y sin aal.
  -- Excepción a la equivalencia con el cuerpo anterior: dan error siempre, aunque no haya membresías ni sub.
  -- Antes, en ese caso, salía vacío o error según el plan que eligiera Postgres.
  v_credencial := nullif(v_jwt->>'credencial_id', '')::uuid;
  v_agente := nullif(v_jwt->>'agente_id', '')::uuid;
  if v_uid is null or coalesce(v_jwt->>'aal' = 'aal2', false) is not true then return '{}'::uuid[]; end if;

  if v_jwt->>'canal' = 'mcp' then
    -- La credencial alcanza un solo sujeto: se la busca por su id, sin recorrer las membresías del creador.
    with propios as materialized (
      select m.sujeto_id
      from finperz_privado.credenciales_mcp c
      join public.membresias m on m.sujeto_id = c.sujeto_id and m.usuario_id = v_uid and 'ver' = any(m.permisos)
      where c.id = v_credencial and c.creador_id = v_uid
        and finperz_privado.en_ambito_mcp(c.sujeto_id)
    )
    select array_agg(l.id order by l.id) into v_libros
    from propios p join public.libros l on l.sujeto_id = p.sujeto_id;
  elsif v_jwt->>'credencial_id' is null and v_jwt->>'agente_id' is null then
    with propios as materialized (
      select m.sujeto_id from public.membresias m
      where m.usuario_id = v_uid and 'ver' = any(m.permisos)
    )
    select array_agg(l.id order by l.id) into v_libros
    from propios p join public.libros l on l.sujeto_id = p.sujeto_id;
  end if;
  return coalesce(v_libros, '{}'::uuid[]);
end;
$$;

revoke all on function public.libros_visibles_ids() from public, anon, authenticated, service_role, finperz_mcp;
grant execute on function public.libros_visibles_ids() to authenticated;

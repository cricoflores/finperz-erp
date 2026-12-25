-- #368 (corrección): la propina que frena se decide por venta y con la regla única de la base,
-- para cualquier mes listado. La lectura queda acotada a propuestas del libro y exige permiso de ver.
create function public.consultar_propinas_fudo_que_frenan(p_libro uuid, p_propuestas uuid[])
returns uuid[] language plpgsql stable security definer set search_path = '' as $$
declare
  v_ids uuid[];
begin
  if not exists (select 1 from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver')) then
    raise no_data_found;
  end if;
  if p_propuestas is null or cardinality(p_propuestas) > 500 then
    raise sqlstate 'FZ400' using message = 'propuestas: indicá hasta 500 propuestas.';
  end if;
  select coalesce(array_agg(p.id order by p.id), '{}'::uuid[]) into v_ids
  from public.propuestas p
  where p.libro_id = p_libro and p.id = any(p_propuestas)
    and finperz_privado.propina_fudo_frena(p);
  return v_ids;
end;
$$;

revoke all on function public.consultar_propinas_fudo_que_frenan(uuid, uuid[])
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.consultar_propinas_fudo_que_frenan(uuid, uuid[]) to authenticated;

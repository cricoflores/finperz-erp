-- Issue #120: función de solo lectura acotada al mismo sujeto (opción A aprobada por Cristian)
-- para mostrar el nombre (y correo en detalle/tooltip) de quien confirmó un asiento,
-- sin abrir RLS en tablas de usuarios, cuestionarios, invitaciones ni membresías.

create function public.identidad_miembro_sujeto(p_sujeto uuid, p_usuario uuid)
returns table (nombre text, correo text)
language sql stable security definer set search_path = '' as $$
  select
    coalesce(
      nullif(btrim(c.nombre), ''),
      nullif(btrim(u.raw_user_meta_data->>'nombre'), ''),
      nullif(btrim(u.raw_user_meta_data->>'full_name'), '')
    ) as nombre,
    coalesce(
      nullif(lower(btrim(u.email)), ''),
      (select inv.correo from public.invitaciones inv
        where inv.sujeto_id = p_sujeto and inv.aceptada_por = u.id
        limit 1)
    ) as correo
  from auth.users u
    left join public.cuestionarios c on c.usuario_id = u.id
  where u.id = p_usuario
    and public.tiene_permiso(p_sujeto, 'ver')
    and (
      exists (
        select 1 from public.membresias m
        where m.sujeto_id = p_sujeto and m.usuario_id = p_usuario
      )
      or exists (
        select 1 from public.asientos a
          join public.libros l on l.id = a.libro_id
        where l.sujeto_id = p_sujeto
          and (a.registrado_por = p_usuario or a.aprobado_por = p_usuario)
      )
    );
$$;

revoke all on function public.identidad_miembro_sujeto(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.identidad_miembro_sujeto(uuid, uuid) to authenticated;

-- R1.2 (#184): rendimiento de lectura. Policies RLS cacheadas por sentencia (InitPlan)
-- e índices para asientos, propuestas y arqueos. No aflojan permisos: libros_visibles_ids()
-- devuelve exactamente los libros visibles para la sesión actual (aal2, ámbito MCP y permiso ver).

create function public.libros_visibles_ids()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(l.id order by l.id), '{}'::uuid[])
  from public.membresias m
  join public.libros l on l.sujeto_id = m.sujeto_id
  where m.usuario_id = auth.uid()
    and public.tiene_permiso(l.sujeto_id, 'ver')
$$;

revoke all on function public.libros_visibles_ids() from public, anon, authenticated, service_role, finperz_mcp;
grant execute on function public.libros_visibles_ids() to authenticated;

drop policy libros_visibles on public.libros;
create policy libros_visibles on public.libros for select to authenticated
  using (id = any(((select public.libros_visibles_ids())::uuid[])));

drop policy cuentas_visibles on public.cuentas;
create policy cuentas_visibles on public.cuentas for select to authenticated
  using (libro_id = any(((select public.libros_visibles_ids())::uuid[])));

drop policy renglones_visibles on public.renglones;
create policy renglones_visibles on public.renglones for select to authenticated
  using (exists (
    select 1 from public.cuentas c
    where c.id = renglones.cuenta_id
      and c.libro_id = any(((select public.libros_visibles_ids())::uuid[]))
  ));

drop policy asientos_visibles on public.asientos;
create policy asientos_visibles on public.asientos for select to authenticated
  using (libro_id = any(((select public.libros_visibles_ids())::uuid[])));

drop policy importaciones_visibles on public.importaciones;
create policy importaciones_visibles on public.importaciones for select to authenticated
  using (libro_id = any(((select public.libros_visibles_ids())::uuid[])));

drop policy reglas_visibles on public.reglas;
create policy reglas_visibles on public.reglas for select to authenticated
  using (libro_id = any(((select public.libros_visibles_ids())::uuid[])));

drop policy propuestas_visibles on public.propuestas;
create policy propuestas_visibles on public.propuestas for select to authenticated
  using (libro_id = any(((select public.libros_visibles_ids())::uuid[])));

create index asientos_por_libro_fecha on public.asientos (libro_id, fecha, numero);
create index propuestas_por_asiento on public.propuestas (asiento_id) where asiento_id is not null;
create index propuestas_fudo_inicio on public.propuestas (libro_id, fecha)
  where fudo_tipo in ('venta', 'anulacion') and not descartada and not requiere_ia;
create index arqueos_caja_por_libro_fecha on public.arqueos_caja (libro_id, fecha, registrado_en, id);

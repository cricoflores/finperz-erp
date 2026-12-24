-- #342: si el inicio del libro se adelanta, volver a subir el mismo archivo de Fudo trae solo los días que se habían salteado (#331).
-- La importación nueva reemplaza a la anterior como vigente; las dos quedan, y lo ya cargado se reconoce por su clave (#312).

-- 1. Una sola importación vigente por archivo. La clave foránea exige que la nueva sea del mismo libro, formato y huella;
--    es diferida porque la anterior se marca antes de crear la nueva, así nunca hay dos vigentes.
alter table public.importaciones
  add column reemplazada_por uuid,
  add constraint importaciones_reemplazo_solo_fudo
    check (reemplazada_por is null or formato in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja')),
  add constraint importaciones_id_archivo_unica unique (id, libro_id, formato, huella),
  add constraint importaciones_reemplazada_por_fk foreign key (reemplazada_por, libro_id, formato, huella)
    references public.importaciones (id, libro_id, formato, huella) deferrable initially deferred,
  drop constraint importaciones_huella_unica;
create unique index importaciones_huella_unica on public.importaciones (libro_id, formato, huella)
  where reemplazada_por is null;
comment on column public.importaciones.reemplazada_por is
  'Importación posterior del mismo archivo que trajo los días habilitados al adelantar el inicio. Vacía: es la vigente.';

-- 2. Lo único que cambia en una importación es esa marca, de vacía a una importación que todavía no existe. Como la clave foránea
--    exige que exista al terminar, la nueva se crea en la misma transacción: no se puede apuntar después a otra ya registrada.
create or replace function finperz_privado.rechazar_cambio_importacion()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.reemplazada_por is null and new.reemplazada_por is not null
     and to_jsonb(new) - 'reemplazada_por' = to_jsonb(old) - 'reemplazada_por'
     and not exists (select 1 from public.importaciones i where i.id = new.reemplazada_por) then
    return new;
  end if;
  raise restrict_violation using constraint = 'importaciones_inmutables',
    message = 'Una importación registrada no se cambia ni se borra.';
end;
$$;
create trigger importaciones_nacen_vigentes before insert on public.importaciones
  for each row when (new.reemplazada_por is not null) execute function finperz_privado.rechazar_cambio_importacion();

-- 3. Días que la importación vigente de este archivo salteó y que el inicio actual ya deja entrar. Vacío: no hay nada para reprocesar.
create function finperz_privado.dias_fudo_habilitados(p_libro uuid, p_formato text, p_huella text)
returns date[] language sql stable set search_path = '' as $$
  select coalesce(array_agg((d->>'fecha')::date), '{}')
  from public.importaciones i
    join public.libros l on l.id = i.libro_id
    cross join jsonb_array_elements(coalesce(i.fudo_resumen->'dias_anteriores_inicio', '[]'::jsonb)) d
  where i.libro_id = p_libro and i.formato = p_formato and i.huella = p_huella and i.reemplazada_por is null
    and (d->>'fecha')::date >= l.fecha_arranque;
$$;

create function finperz_privado.parchear_funcion_342(p_firma regprocedure, p_pares text[])
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma); i integer;
begin
  for i in 1..array_length(p_pares, 1) loop
    if (length(v_def) - length(replace(v_def, p_pares[i][1], ''))) <> length(p_pares[i][1]) then
      raise exception 'Falta el ancla única % en %', i, p_firma; end if;
    v_def := replace(v_def, p_pares[i][1], p_pares[i][2]);
  end loop;
  execute v_def;
end;
$$;

-- El libro ya está bloqueado cuando se busca la vigente: dos subidas a la vez pasan de a una.
select finperz_privado.parchear_funcion_342('finperz_privado.importar_fudo(uuid,jsonb)'::regprocedure, array[
  array[$q$i.formato = v_formato and i.huella = p_datos->>'huella') then$q$,
    $q$i.formato = v_formato and i.huella = p_datos->>'huella' and i.reemplazada_por is null)
    and cardinality(finperz_privado.dias_fudo_habilitados(p_libro, v_formato, p_datos->>'huella')) = 0 then$q$]
]);

-- La anterior se marca recién cuando ya se sabe que hay algo para cargar. Si algo falla después, se deshace todo junto.
select finperz_privado.parchear_funcion_342('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure, array[
  array[$q$formato = v_formato and huella = v_huella;
  if found then$q$,
    $q$formato = v_formato and huella = v_huella and reemplazada_por is null;
  if found and cardinality(finperz_privado.dias_fudo_habilitados(p_libro, v_formato, v_huella)) = 0 then$q$],
  array[$q$  insert into public.importaciones
    (libro_id, formato,$q$, $q$  v_id := gen_random_uuid();
  update public.importaciones set reemplazada_por = v_id where id = v_anterior.id;
  insert into public.importaciones
    (id, libro_id, formato,$q$],
  array[$q$    p_libro, v_formato, v_huella, v_nombre,$q$, $q$    v_id, p_libro, v_formato, v_huella, v_nombre,$q$],
  array[$q$          'filas_sin_importe_legible', p_datos->'filas_sin_importe_legible') end
  )
  returning id into v_id;$q$, $q$          'filas_sin_importe_legible', p_datos->'filas_sin_importe_legible') end
  );$q$]
]);

-- Una venta pagada en partes, antes y después del inicio anterior: la parte habilitada entra (con su propina) si todo lo cargado de esa
-- venta es otra fila de este mismo archivo. Sin esto quedaría afuera como pago que no coincide. Los demás archivos no cambian.
select finperz_privado.parchear_funcion_342('finperz_privado.preparar_importacion_fudo(uuid,jsonb)'::regprocedure, array[
  array[$q$v_arranque date; v_error text;$q$, $q$v_arranque date; v_error text; v_habilitados date[]; v_reprocesa boolean;$q$],
  array[$q$  return (
    with crudas as ($q$, $q$  v_habilitados := finperz_privado.dias_fudo_habilitados(p_libro, v_formato, p_datos->>'huella');
  v_reprocesa := cardinality(v_habilitados) > 0;
  return (
    with crudas as ($q$],
  array[$q$select distinct fudo_venta_id from existentes where fudo_tipo in ('venta', 'consumo_interno') and fudo_venta_id is not null$q$,
    $q$select fudo_venta_id, bool_and(v_reprocesa and coalesce(fudo_clave in (select clave from coincidencias where not cancelado and clave is not null), false)) as en_archivo
      from existentes where fudo_tipo in ('venta', 'consumo_interno') and fudo_venta_id is not null group by fudo_venta_id$q$],
  array[$q$select distinct fudo_venta_id from existentes where fudo_tipo = 'anulacion' and fudo_venta_id is not null$q$,
    $q$select fudo_venta_id, bool_and(v_reprocesa and coalesce(fudo_clave in (select clave from coincidencias where not cancelado and clave is not null), false)) as en_archivo
      from existentes where fudo_tipo = 'anulacion' and fudo_venta_id is not null group by fudo_venta_id$q$],
  array[$q$vc.fudo_venta_id is not null as existe_venta, an.fudo_venta_id is not null as existe_anulacion,$q$,
    $q$vc.fudo_venta_id is not null and not (vc.en_archivo and f.fecha = any(v_habilitados)) as existe_venta,
        an.fudo_venta_id is not null and not (an.en_archivo and f.fecha = any(v_habilitados)) as existe_anulacion,$q$]
]);

-- 4. Los demás formatos conservan su control de archivo repetido; «on conflict» tiene que nombrar la condición del índice parcial.
select finperz_privado.parchear_funcion_342(f, array[
  array['on conflict (libro_id, formato, huella) do nothing', 'on conflict (libro_id, formato, huella) where reemplazada_por is null do nothing']])
from unnest(array['finperz_privado.importar_csv(uuid,jsonb)', 'finperz_privado.importar_creditos_mp(uuid,jsonb)',
  'finperz_privado.importar_movimientos_mp(uuid,jsonb)']::regprocedure[]) f;

drop function finperz_privado.parchear_funcion_342(regprocedure, text[]);
revoke all on function finperz_privado.dias_fudo_habilitados(uuid, text, text)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

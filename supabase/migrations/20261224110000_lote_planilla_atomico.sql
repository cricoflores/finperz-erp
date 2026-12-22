-- R1.4d (#236): guardar cambios de cuenta y confirmar el lote de planilla en un solo comando SQL.
-- Orden de bloqueo: claves_idempotencia (ejecutar_comando) -> libros -> propuestas ORDER BY id.
-- Solo persona con permiso para confirmar; el comando queda fuera de las excepciones de la IA (G8).

create function finperz_privado.guardar_y_confirmar_lote_planilla(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_importacion uuid;
  v_huella text;
  v_asignaciones jsonb := coalesce(p_datos->'asignaciones', '[]'::jsonb);
  v_lote_ids uuid[] := '{}';
  v_huella_actual text;
  v_ids uuid[] := '{}';
  v_esperadas uuid[] := '{}';
  v_pedidas uuid[];
  v_asignacion record;
  v_confirmacion jsonb;
  v_indice integer;
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver')
    for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);

  v_importacion := (p_datos->>'importacion_id')::uuid;
  v_huella := p_datos->>'huella';
  if jsonb_typeof(v_asignaciones) <> 'array' then
    raise sqlstate 'FZ400' using message = 'Las asignaciones del lote no tienen el formato esperado.';
  end if;

  perform 1 from public.propuestas p join public.importaciones i on i.id = p.importacion_id
    where p.libro_id = p_libro and p.importacion_id = v_importacion
      and p.estado = 'pendiente' and not p.descartada
      and i.libro_id = p_libro and i.formato = 'planilla_generica'
    order by p.id
    for update of p;

  select coalesce(array_agg(p.id order by p.id), '{}'),
         md5(string_agg(p.id::text || ':' || coalesce(p.contrapartida_id::text, '-'), ',' order by p.id))
    into v_lote_ids, v_huella_actual
  from public.propuestas p join public.importaciones i on i.id = p.importacion_id
    where p.libro_id = p_libro and p.importacion_id = v_importacion
      and p.estado = 'pendiente' and not p.descartada
      and i.libro_id = p_libro and i.formato = 'planilla_generica';
  if cardinality(v_lote_ids) = 0 or v_huella_actual is distinct from v_huella then
    raise sqlstate 'FZ409' using message = 'El lote cambió mientras lo mirabas. Actualizá la bandeja y confirmá de nuevo.';
  end if;

  if exists (
    select 1 from jsonb_array_elements(v_asignaciones) a
    where not (((a->>'id')::uuid) = any(v_lote_ids))
  ) then
    raise sqlstate 'FZ400' using message = 'Una de las filas elegidas no pertenece a este lote. Actualizá la bandeja.';
  end if;

  -- Si una fila viniera repetida, gana la última (igual que el Map anterior del motor).
  with asignaciones as (
    select distinct on ((a->>'id')::uuid) (a->>'id')::uuid as id, (a->>'cuenta')::uuid as cuenta
    from jsonb_array_elements(v_asignaciones) with ordinality as t(a, orden)
    order by (a->>'id')::uuid, orden desc
  ), esperadas as (
    select p.id, coalesce(a.cuenta, p.contrapartida_id) as cuenta
    from public.propuestas p join public.importaciones i on i.id = p.importacion_id
    left join asignaciones a on a.id = p.id
    where p.libro_id = p_libro and p.importacion_id = v_importacion
      and p.estado = 'pendiente' and not p.descartada
      and i.libro_id = p_libro and i.formato = 'planilla_generica'
  )
  select coalesce(array_agg(e.id order by e.id), '{}'),
         coalesce(array_agg(e.cuenta order by e.id), '{}')
    into v_ids, v_esperadas
  from esperadas e
  where e.cuenta is not null;
  if cardinality(v_ids) = 0 then
    raise sqlstate 'FZ400' using message = 'No hay filas con cuenta para confirmar en este lote.';
  end if;

  if p_datos ? 'propuestas' then
    if jsonb_typeof(p_datos->'propuestas') is distinct from 'array' then
      raise sqlstate 'FZ400' using message = 'Indicá las filas a confirmar en una lista.';
    end if;
    v_pedidas := array(select valor::uuid from jsonb_array_elements_text(p_datos->'propuestas') as t(valor) order by 1);
    if v_pedidas is distinct from v_ids then
      raise sqlstate 'FZ409' using message = 'El lote cambió mientras lo mirabas. Actualizá la bandeja y confirmá de nuevo.';
    end if;
  end if;

  for v_asignacion in
    select distinct on ((a->>'id')::uuid) (a->>'id')::uuid as id, (a->>'cuenta')::uuid as cuenta
    from jsonb_array_elements(v_asignaciones) with ordinality as t(a, orden)
    order by (a->>'id')::uuid, orden desc
  loop
    perform finperz_privado.corregir_propuesta(v_asignacion.id, v_asignacion.cuenta,
      null, null, null, false, null, null, null);
  end loop;

  v_confirmacion := finperz_privado.confirmar_lote_planilla(p_libro, v_importacion, to_jsonb(v_ids));
  for v_indice in 1..cardinality(v_ids) loop
    if not exists (
      select 1 from public.propuestas p
      where p.id = v_ids[v_indice] and p.libro_id = p_libro
        and p.asiento_id is not null and p.contrapartida_id = v_esperadas[v_indice]
    ) then
      raise sqlstate 'FZ409' using message = 'El lote cambió mientras lo mirabas. Actualizá la bandeja y confirmá de nuevo.';
    end if;
  end loop;
  return jsonb_build_object('confirmadas', (v_confirmacion->>'confirmadas')::integer);
end;
$$;

-- Despachador: suma guardar_y_confirmar_lote_planilla sobre la versión que dejó #244, sin habilitarlo a la IA.
do $migracion$
declare
  v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_ancla text := $a$    when 'guardar_menu_empresa' then
      respuesta := finperz_privado.guardar_menu_empresa((p_datos->>'libro_id')::uuid, p_datos);
    else
      raise invalid_parameter_value;
  end case;$a$;
  v_nuevo text := $n$    when 'guardar_menu_empresa' then
      respuesta := finperz_privado.guardar_menu_empresa((p_datos->>'libro_id')::uuid, p_datos);
    when 'guardar_y_confirmar_lote_planilla' then
      respuesta := finperz_privado.guardar_y_confirmar_lote_planilla((p_datos->>'libro_id')::uuid, p_datos);
    else
      raise invalid_parameter_value;
  end case;$n$;
begin
  if (length(v_def) - length(replace(v_def, v_ancla, ''))) <> length(v_ancla) then
    raise exception 'No se encontró el bloque del despachador esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_ancla, v_nuevo);
end
$migracion$;

revoke all on function finperz_privado.guardar_y_confirmar_lote_planilla(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

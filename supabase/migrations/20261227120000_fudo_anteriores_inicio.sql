-- #331: las filas de Fudo anteriores al inicio del libro se saltean y se avisan; ya no frenan el archivo.
-- Se separan en preparar_importacion_fudo, antes de convertir importes, comparar pagos y validar. Quedan en su propio campo,
-- aparte de los días de mes cerrado, y guardadas en importaciones.fudo_resumen.
create function finperz_privado.parchear_funcion_331(p_firma regprocedure, p_pares text[])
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
select finperz_privado.parchear_funcion_331('finperz_privado.preparar_importacion_fudo(uuid,jsonb)'::regprocedure, array[
  array[$q$  v_formato text := p_datos->>'formato';
begin$q$, $q$  v_formato text := p_datos->>'formato'; v_arranque date; v_anteriores jsonb;
begin$q$],
  array[$q$  return (
    with filas as ($q$, $q$  select fecha_arranque into v_arranque from public.libros where id = p_libro;
  -- Un importe mal escrito en una fila anterior no frena nada: esa fila no entra y solo no suma.
  select coalesce(jsonb_agg(jsonb_build_object('fecha', d.fecha::text, 'renglones', d.renglones,
    'motivo', format('Anterior al inicio del libro (%s)', to_char(v_arranque, 'DD/MM/YYYY')),
    'entradas_centavos', d.entradas::text, 'salidas_centavos', d.salidas::text) order by d.fecha), '[]'::jsonb) into v_anteriores
  from (
    select x.fecha, count(*)::integer as renglones, coalesce(sum(x.importe) filter (where not x.sale), 0) as entradas,
      coalesce(sum(x.importe) filter (where x.sale), 0) as salidas
    from (
      select (f->>'fecha')::date as fecha,
        coalesce(f->>'sentido' = 'salida' or (v_formato = 'fudo_ventas' and f->>'tipo_movimiento' = 'anulacion'), false) as sale,
        case when f->>'importe' ~ '^[0-9]{1,18}$' then (f->>'importe')::numeric else 0 end as importe
      from jsonb_array_elements(p_datos->'filas') f
    ) x
    where x.fecha < v_arranque group by x.fecha
  ) d;
  -- Se sacan acá y no en la consulta que sigue, para no cambiarle el plan: un archivo sin filas anteriores tarda lo mismo que antes.
  if v_anteriores <> '[]'::jsonb then
    p_datos := p_datos || jsonb_build_object(
      'filas', (select coalesce(jsonb_agg(f order by n), '[]'::jsonb)
        from jsonb_array_elements(p_datos->'filas') with ordinality x(f, n) where ((f->>'fecha')::date < v_arranque) is not true),
      'cancelados', (select coalesce(jsonb_agg(f order by n), '[]'::jsonb)
        from jsonb_array_elements(coalesce(p_datos->'cancelados', '[]'::jsonb)) with ordinality x(f, n) where ((f->>'fecha')::date < v_arranque) is not true));
  end if;
  return (
    with filas as ($q$],
  array[$q$    select jsonb_build_object(
      'filas_nuevas',$q$, $q$    select jsonb_build_object(
      'dias_anteriores_inicio', v_anteriores,
      'filas_anteriores_inicio', (select coalesce(sum((d->>'renglones')::integer), 0)::integer from jsonb_array_elements(v_anteriores) d),
      'filas_nuevas',$q$]
]);
select finperz_privado.parchear_funcion_331('finperz_privado.importar_fudo(uuid,jsonb)'::regprocedure, array[
  array[$q$v_propinas text := '0';$q$, $q$v_propinas text := '0'; v_anteriores jsonb;$q$],
  array[$q$  if jsonb_array_length(v_previo->'filas_nuevas') = 0 then
    return jsonb_build_object($q$, $q$  v_anteriores := jsonb_build_object('dias_anteriores_inicio', v_previo->'dias_anteriores_inicio',
    'filas_anteriores_inicio', v_previo->'filas_anteriores_inicio');
  if jsonb_array_length(v_previo->'filas_nuevas') = 0 then
    return v_anteriores || case when (v_previo->>'filas_anteriores_inicio')::integer < jsonb_array_length(p_datos->'filas') then '{}'::jsonb
      else jsonb_build_object('aviso', format('Todas las filas del archivo son anteriores al inicio del libro (%s): quedan cubiertas por los saldos de apertura. No se creó ninguna propuesta.',
        (select to_char(fecha_arranque, 'DD/MM/YYYY') from public.libros where id = p_libro))) end || jsonb_build_object($q$],
  array[$q$jsonb_set(p_datos, '{filas}', v_previo->'filas_nuevas'));$q$,
    $q$p_datos || v_anteriores || jsonb_build_object('filas', v_previo->'filas_nuevas'));
  if (v_resultado->>'id') is null and (v_previo->>'filas_anteriores_inicio')::integer > 0 then
    v_resultado := v_resultado || jsonb_build_object('aviso',
      'Todos los renglones nuevos desde el inicio del libro pertenecen a períodos cerrados. No se importó ningún renglón nuevo.');
  end if;$q$],
  array[$q$  return v_resultado || jsonb_build_object($q$, $q$  return v_resultado || v_anteriores || jsonb_build_object($q$]
]);
-- El importador bloqueado conserva su guarda por fecha_arranque: si una fila anterior llegara hasta ahí, no entra.
select finperz_privado.parchear_funcion_331('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure, array[
  array[$q$      'dias_rechazados', coalesce(v_anterior.fudo_resumen->'dias_rechazados', '[]'::jsonb),$q$,
    $q$      'dias_rechazados', coalesce(v_anterior.fudo_resumen->'dias_rechazados', '[]'::jsonb),
      'dias_anteriores_inicio', coalesce(v_anterior.fudo_resumen->'dias_anteriores_inicio', '[]'::jsonb),
      'filas_anteriores_inicio', coalesce(v_anterior.fudo_resumen->'filas_anteriores_inicio', '0'::jsonb),$q$],
  array[$q$    jsonb_build_object('dias_rechazados', v_rechazados, 'propuestas_anteriores', v_cantidad)$q$,
    $q$    jsonb_build_object('dias_rechazados', v_rechazados, 'propuestas_anteriores', v_cantidad)
      || case when coalesce((p_datos->>'filas_anteriores_inicio')::integer, 0) = 0 then '{}'::jsonb
        else jsonb_build_object('dias_anteriores_inicio', p_datos->'dias_anteriores_inicio',
          'filas_anteriores_inicio', p_datos->'filas_anteriores_inicio') end$q$]
]);
drop function finperz_privado.parchear_funcion_331(regprocedure, text[]);
revoke all on function finperz_privado.preparar_importacion_fudo(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
revoke all on function finperz_privado.importar_fudo_en_libro_bloqueado(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

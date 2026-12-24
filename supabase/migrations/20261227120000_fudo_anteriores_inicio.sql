-- #331: las filas de Fudo anteriores al inicio del libro se saltean y se avisan; ya no frenan el archivo.
-- preparar_importacion_fudo las aparta en la misma consulta que reconoce lo ya cargado. Quedan en su propio campo, aparte de los
-- días de mes cerrado, y guardadas en importaciones.fudo_resumen.
create or replace function finperz_privado.preparar_importacion_fudo(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_formato text := p_datos->>'formato'; v_arranque date; v_error text;
begin
  if jsonb_typeof(p_datos->'filas') is distinct from 'array' or jsonb_array_length(p_datos->'filas') not between 1 and 5000 then raise sqlstate 'FZ400' using message = 'El archivo tiene que traer entre 1 y 5000 movimientos.'; end if;
  if v_formato not in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja') then raise sqlstate 'FZ400' using message = 'Formato de Fudo no reconocido.'; end if;
  select fecha_arranque into v_arranque from public.libros where id = p_libro;
  -- El lector marca los importes y propinas que no sirven sin conocer el inicio del libro: desde esa fecha frenan el archivo.
  select f->>'error_formato' into v_error from jsonb_array_elements(p_datos->'filas') with ordinality x(f, n)
    where f->>'error_formato' is not null and ((f->>'fecha')::date < v_arranque) is not true order by n limit 1;
  if found then raise sqlstate 'FZ400' using message = v_error; end if;
  return (
    with crudas as (
      select f as raw, false as cancelado from jsonb_array_elements(p_datos->'filas') f
      union all
      select f as raw, true as cancelado from jsonb_array_elements(coalesce(p_datos->'cancelados', '[]'::jsonb)) f
    ), filas as (
      -- Un importe o una propina mal escritos no cortan la consulta: si la fila es anterior no importan y, si no, los rechaza el importador.
      select raw, cancelado, coalesce((raw->>'fecha')::date < v_arranque, false) as anterior,
        case when raw->>'importe' ~ '^-?[0-9]{1,18}$' then (raw->>'importe')::bigint else 0 end as importe,
        coalesce(raw->>'importe' !~ '^[0-9]{1,18}$', true) or coalesce((raw->>'importe_ilegible')::boolean, false) as importe_ilegible,
        case when raw->>'propina' ~ '^-?[0-9]{1,18}$' then (raw->>'propina')::bigint else 0 end as propina
      from crudas
    ), campos as (
      select raw, cancelado, anterior, importe_ilegible, v_formato as formato, (raw->>'linea')::integer as linea,
        case when v_formato = 'fudo_ventas' and raw->>'tipo_movimiento' = 'anulacion' then 'anulacion'
             when v_formato = 'fudo_ventas' then 'venta'
             else nullif(btrim(coalesce(raw->>'tipo_movimiento', '')), '') end as tipo,
        nullif(btrim(coalesce(raw->>'venta_id', '')), '') as venta_id, (raw->>'fecha')::date as fecha,
        lower(btrim(coalesce(raw->>'medio_pago', ''))) as medio_norm, raw->>'medio_pago' as medio_pago,
        importe,
        case when v_formato = 'fudo_ventas' and (raw->>'sentido' = 'salida' or raw->>'tipo_movimiento' = 'anulacion')
          then -importe else importe end as importe_firmado,
        raw->>'sentido' as sentido, nullif(btrim(coalesce(raw->'detalle'->>'pago_id', '')), '') as pago_id,
        public.normalizar_nombre(coalesce(nullif(btrim(coalesce(raw->'detalle'->>'comentario', '')), ''), raw->>'concepto', '')) as comentario_norm,
        lower(btrim(coalesce(raw->'detalle'->>'caja', ''))) as caja_norm, propina,
        nullif(btrim(coalesce(raw->'detalle'->>'hoja', '')), '') is not null as tiene_hoja
      from filas
    ), numeradas as (
      select c.*, row_number() over (
        partition by cancelado,
          case when v_formato = 'fudo_ventas' then concat_ws('|', tipo, venta_id, fecha, medio_norm, importe_firmado)
               when v_formato = 'fudo_gastos' then concat_ws('|', venta_id, fecha, medio_norm, importe)
               else concat_ws('|', fecha, sentido, importe, comentario_norm, caja_norm) end
        order by linea, raw::text) as k,
        row_number() over (order by linea, cancelado, raw::text) as fila_orden
      from campos c
    ), claves as (
      select n.*, case
        when (v_formato = 'fudo_ventas' and n.venta_id is null) or (v_formato = 'fudo_gastos' and n.venta_id is null)
          or (v_formato = 'fudo_movimientos_caja' and n.venta_id is null and not n.tiene_hoja) then null
        when v_formato = 'fudo_ventas' then encode(sha256(convert_to('v1:ventas|' || coalesce(n.tipo, '') || '|' ||
          coalesce(n.venta_id, '') || '|' || n.fecha::text || '|' || n.medio_norm || '|' || n.importe_firmado::text || '|' || n.k::text, 'UTF8')), 'hex')
        when v_formato = 'fudo_gastos' and n.pago_id is not null then encode(sha256(convert_to('v1:gastos:pago|' || n.pago_id, 'UTF8')), 'hex')
        when v_formato = 'fudo_gastos' then encode(sha256(convert_to('v1:gastos:comp|' || coalesce(n.venta_id, '') || '|' || n.fecha::text || '|' ||
          n.medio_norm || '|' || n.importe::text || '|' || n.k::text, 'UTF8')), 'hex')
        when n.venta_id is not null then encode(sha256(convert_to('v1:caja:id|' || n.venta_id, 'UTF8')), 'hex')
        else encode(sha256(convert_to('v1:caja:comp|' || n.fecha::text || '|' || n.sentido || '|' || n.importe::text || '|' ||
          n.comentario_norm || '|' || n.caja_norm || '|' || n.k::text, 'UTF8')), 'hex')
      end as clave, case
        when (v_formato = 'fudo_ventas' and n.venta_id is null) or (v_formato = 'fudo_gastos' and n.venta_id is null)
          or (v_formato = 'fudo_movimientos_caja' and n.venta_id is null and not n.tiene_hoja) then null
        when v_formato = 'fudo_gastos' then encode(sha256(convert_to('v1:gastos:comp|' || coalesce(n.venta_id, '') || '|' || n.fecha::text || '|' ||
          n.medio_norm || '|' || n.importe::text || '|' || n.k::text, 'UTF8')), 'hex')
        when v_formato = 'fudo_movimientos_caja' then encode(sha256(convert_to('v1:caja:comp|' || n.fecha::text || '|' || n.sentido || '|' || n.importe::text || '|' ||
          n.comentario_norm || '|' || n.caja_norm || '|' || n.k::text, 'UTF8')), 'hex')
        else null
      end as clave_alt
      from numeradas n
    ), existentes as materialized (
      select p.id, p.fudo_clave, p.fudo_tipo, p.fudo_venta_id, p.fecha, p.importe, p.sentido,
        nullif(btrim(coalesce(p.fudo_detalle->>'pago_id', '')), '') as pago_id,
        nullif(btrim(coalesce(p.fudo_detalle->>'pago_id', '')), '') is null as pago_id_vacio,
        public.normalizar_nombre(coalesce(nullif(btrim(coalesce(p.fudo_detalle->>'comentario', '')), ''), p.concepto)) as comentario_norm,
        lower(btrim(coalesce(p.fudo_detalle->>'caja', ''))) as caja_norm,
        lower(btrim(coalesce(m.nombre, ''))) as medio_norm
      from public.propuestas p
      left join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p_libro
      where p.libro_id = p_libro
    ), existentes_gastos as materialized (
      select * from existentes where fudo_tipo = 'gasto'
    ), existentes_movimientos as materialized (
      select * from existentes where fudo_tipo = 'movimiento_caja'
    ), coincidencias as materialized (
      select f.*, ec.id is not null as coincide_clave, ea.id is not null as coincide_alt,
        (ea.id is not null and ea.pago_id_vacio) as coincide_alt_sin_pago
      from claves f
      left join existentes ec on ec.fudo_clave = f.clave
      left join existentes ea on ea.fudo_clave = f.clave_alt
    ), ventas_cargadas as materialized (
      select distinct fudo_venta_id from existentes where fudo_tipo in ('venta', 'consumo_interno') and fudo_venta_id is not null
    ), anulaciones_cargadas as materialized (
      select distinct fudo_venta_id from existentes where fudo_tipo = 'anulacion' and fudo_venta_id is not null
    ), movimientos_cargados as materialized (
      select distinct fudo_venta_id from existentes where fudo_tipo = 'movimiento_caja' and fudo_venta_id is not null
    ), pagos_cargados as materialized (
      select distinct pago_id from existentes where fudo_tipo = 'gasto' and pago_id is not null
    ), gastos_candidatos as (
      select f.fila_orden, e.id from coincidencias f join existentes_gastos e on e.fudo_clave = f.clave
        where f.formato = 'fudo_gastos' and f.pago_id is not null
      union
      select f.fila_orden, e.id from coincidencias f join existentes_gastos e on e.pago_id = f.pago_id
        where f.formato = 'fudo_gastos' and f.pago_id is not null
    ), gastos_primero as (
      select distinct on (fila_orden) fila_orden, id from gastos_candidatos order by fila_orden, id
    ), gastos_match as (
      select gp.fila_orden, e.fudo_venta_id, e.fecha, e.importe, e.medio_norm
      from gastos_primero gp join existentes_gastos e on e.id = gp.id
    ), caja_candidatos as (
      select f.fila_orden, e.id from coincidencias f join existentes_movimientos e on e.fudo_clave = f.clave
        where f.formato = 'fudo_movimientos_caja' and f.venta_id is not null
      union
      select f.fila_orden, e.id from coincidencias f join existentes_movimientos e on e.fudo_venta_id = f.venta_id
        where f.formato = 'fudo_movimientos_caja' and f.venta_id is not null
    ), caja_primero as (
      select distinct on (fila_orden) fila_orden, id from caja_candidatos order by fila_orden, id
    ), caja_match as (
      select cp.fila_orden, e.fecha, e.importe, e.sentido, e.comentario_norm, e.caja_norm
      from caja_primero cp join existentes_movimientos e on e.id = cp.id
    ), ventas_libres as materialized (
      -- Una venta anterior se reconoce sin la fecha: por su Id, tipo, medio e importe. No cuentan los pagos que el archivo trae iguales
      -- en otra fila, así un pago dividido entre antes y después del inicio no da un aviso falso.
      select distinct e.fudo_venta_id, case when e.fudo_tipo = 'anulacion' then 'anulacion' else 'venta' end as tipo, e.medio_norm,
        case when e.sentido = 'salida' then -e.importe else e.importe end as importe_firmado
      from existentes e
      where v_formato = 'fudo_ventas' and exists (select 1 from coincidencias where anterior)
        and e.fudo_tipo in ('venta', 'consumo_interno', 'anulacion') and e.fudo_venta_id is not null
        and not exists (select 1 from coincidencias c where c.clave = e.fudo_clave and not c.anterior and not c.cancelado)
    ), base as (
      select f.*, f.anterior and case v_formato when 'fudo_ventas' then vl.fudo_venta_id is not null
          when 'fudo_gastos' then pc.pago_id is not null else mc.fudo_venta_id is not null end as anterior_cargada,
        vc.fudo_venta_id is not null as existe_venta, an.fudo_venta_id is not null as existe_anulacion,
        mc.fudo_venta_id is not null as existe_movimiento_venta, pc.pago_id is not null as existe_pago_id,
        gm.fila_orden is not null as existe_gasto_match, gm.fudo_venta_id as gm_venta_id, gm.fecha as gm_fecha,
        gm.importe as gm_importe, gm.medio_norm as gm_medio_norm, cm.fila_orden is not null as existe_caja_match,
        cm.fecha as cm_fecha, cm.importe as cm_importe, cm.sentido as cm_sentido,
        cm.comentario_norm as cm_comentario_norm, cm.caja_norm as cm_caja_norm
      from coincidencias f
      left join ventas_cargadas vc on vc.fudo_venta_id = f.venta_id
      left join anulaciones_cargadas an on an.fudo_venta_id = f.venta_id
      left join movimientos_cargados mc on mc.fudo_venta_id = f.venta_id
      left join pagos_cargados pc on pc.pago_id = f.pago_id
      left join gastos_match gm on gm.fila_orden = f.fila_orden
      left join caja_match cm on cm.fila_orden = f.fila_orden
      left join ventas_libres vl on f.anterior and vl.fudo_venta_id = f.venta_id and vl.tipo = f.tipo
        and vl.medio_norm = f.medio_norm and vl.importe_firmado = f.importe_firmado
    ), clasificados as (
      select b.*, case
        -- #331, regla única: lo anterior al inicio se avisa si ya está en el libro y, si no, se excluye; vigente o cancelado.
        when b.anterior then case when b.anterior_cargada then 'diferencia' when b.cancelado then 'omitida' else 'anterior' end
        when b.clave is null then case when b.cancelado then 'omitida' else 'nueva' end
        when b.cancelado then case
          when b.formato = 'fudo_ventas' then case when b.coincide_clave then 'diferencia' else 'omitida' end
          when b.formato = 'fudo_gastos' then case when b.coincide_clave or b.coincide_alt or (b.pago_id is not null and b.existe_pago_id) then 'diferencia' else 'omitida' end
          else case when b.coincide_clave or b.coincide_alt or (b.venta_id is not null and b.existe_movimiento_venta) then 'diferencia' else 'omitida' end
        end
        when b.formato = 'fudo_ventas' then case
          when b.coincide_clave then 'ya'
          when b.tipo = 'venta' and b.existe_venta then 'diferencia'
          when b.tipo = 'anulacion' and b.existe_anulacion then 'diferencia'
          else 'nueva' end
        when b.formato = 'fudo_gastos' then case
          when b.pago_id is not null then case
            when b.existe_gasto_match then case when b.gm_venta_id = b.venta_id and b.gm_fecha = b.fecha
              and b.gm_importe = b.importe and b.gm_medio_norm = b.medio_norm then 'ya' else 'diferencia' end
            when b.coincide_alt_sin_pago then 'ya'
            else 'nueva' end
          else case when b.coincide_clave then 'ya' else 'nueva' end
        end
        when b.venta_id is not null then case
          when b.existe_caja_match then case when b.cm_fecha = b.fecha and b.cm_importe = b.importe
            and b.cm_sentido = b.sentido and b.cm_comentario_norm = b.comentario_norm and b.cm_caja_norm = b.caja_norm then 'ya' else 'diferencia' end
          else 'nueva' end
        else case when b.coincide_clave then 'ya' else 'nueva' end
      end as estado
      from base b
    ), resultados as (
      select c.*, case when c.estado = 'nueva' then case
          when c.formato = 'fudo_ventas' and c.propina > 0 and c.existe_venta
            then jsonb_set(c.raw || jsonb_build_object('fudo_clave', c.clave), '{propina}', '"0"'::jsonb)
          else c.raw || jsonb_build_object('fudo_clave', c.clave) end end as fila_nueva,
        case when c.estado = 'diferencia' then jsonb_build_object('formato', v_formato, 'tipo', c.tipo,
          'id', c.venta_id, 'pago_id', c.pago_id, 'fecha', c.fecha, 'medio_pago', c.medio_pago,
          'importe_centavos', (case when v_formato = 'fudo_ventas' then c.importe_firmado else c.importe end)::text,
          'cancelado', c.cancelado) || case when c.anterior then '{"anterior_inicio": true}'::jsonb else '{}'::jsonb end
          || case when c.anterior and c.importe_ilegible then '{"importe_ilegible": true}'::jsonb else '{}'::jsonb end end as diferencia
      from clasificados c
    ), anteriores as (
      select fecha, count(*)::integer as renglones, (count(*) filter (where importe_ilegible))::integer as ilegibles,
        coalesce(sum(abs(importe::numeric)) filter (where not importe_ilegible and not sale), 0) as entradas,
        coalesce(sum(abs(importe::numeric)) filter (where not importe_ilegible and sale), 0) as salidas
      from (select r.*, coalesce(r.sentido = 'salida' or (v_formato = 'fudo_ventas' and r.tipo = 'anulacion'), false) as sale
        from resultados r where r.estado = 'anterior') x
      group by fecha
    )
    select jsonb_build_object(
      'dias_anteriores_inicio', (select coalesce(jsonb_agg(jsonb_build_object('fecha', d.fecha::text, 'renglones', d.renglones,
        'motivo', format('Anterior al inicio del libro (%s)', to_char(v_arranque, 'DD/MM/YYYY')),
        'entradas_centavos', d.entradas::text, 'salidas_centavos', d.salidas::text) order by d.fecha), '[]'::jsonb) from anteriores d),
      'filas_anteriores_inicio', (select coalesce(sum(renglones), 0)::integer from anteriores),
      'filas_sin_importe_legible', (select coalesce(sum(ilegibles), 0)::integer from anteriores),
      'filas_nuevas', coalesce(jsonb_agg(fila_nueva order by fila_orden) filter (where estado = 'nueva'), '[]'::jsonb),
      'ya_importadas', (count(*) filter (where estado = 'ya'))::integer,
      'pagos_no_coinciden', coalesce(jsonb_agg(diferencia order by fila_orden) filter (where estado = 'diferencia'), '[]'::jsonb)
    ) from resultados
  );
end;
$$;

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
select finperz_privado.parchear_funcion_331('finperz_privado.importar_fudo(uuid,jsonb)'::regprocedure, array[
  array[$q$v_propinas text := '0';$q$, $q$v_propinas text := '0'; v_anteriores jsonb;$q$],
  array[$q$  if jsonb_array_length(v_previo->'filas_nuevas') = 0 then
    return jsonb_build_object($q$, $q$  v_anteriores := jsonb_build_object('dias_anteriores_inicio', v_previo->'dias_anteriores_inicio',
    'filas_anteriores_inicio', v_previo->'filas_anteriores_inicio', 'filas_sin_importe_legible', v_previo->'filas_sin_importe_legible');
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
      'filas_anteriores_inicio', coalesce(v_anterior.fudo_resumen->'filas_anteriores_inicio', '0'::jsonb),
      'filas_sin_importe_legible', coalesce(v_anterior.fudo_resumen->'filas_sin_importe_legible', '0'::jsonb),$q$],
  array[$q$    jsonb_build_object('dias_rechazados', v_rechazados, 'propuestas_anteriores', v_cantidad)$q$,
    $q$    jsonb_build_object('dias_rechazados', v_rechazados, 'propuestas_anteriores', v_cantidad)
      || case when coalesce((p_datos->>'filas_anteriores_inicio')::integer, 0) = 0 then '{}'::jsonb
        else jsonb_build_object('dias_anteriores_inicio', p_datos->'dias_anteriores_inicio',
          'filas_anteriores_inicio', p_datos->'filas_anteriores_inicio',
          'filas_sin_importe_legible', p_datos->'filas_sin_importe_legible') end$q$]
]);
drop function finperz_privado.parchear_funcion_331(regprocedure, text[]);
revoke all on function finperz_privado.preparar_importacion_fudo(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
revoke all on function finperz_privado.importar_fudo_en_libro_bloqueado(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

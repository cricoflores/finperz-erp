-- #312: Fudo reconoce pagos ya importados por clave natural; lo ya cargado no se duplica ni se toca.
begin;
alter table public.propuestas add column fudo_clave text check (fudo_clave is null or fudo_clave ~ '^[0-9a-f]{64}$');
-- BACKFILL_FUDO_CLAVE_INICIO
alter table public.propuestas disable trigger propuestas_confirmadas_inmutables;
with base as (
  select p.id, p.libro_id, p.importacion_id, p.linea, p.fecha, p.sentido, p.importe, p.concepto, i.formato, i.importado_en,
    case when p.fudo_tipo = 'anulacion' then 'anulacion' else 'venta' end as tipo_venta,
    p.fudo_venta_id, p.fudo_detalle, p.fudo_clave, lower(btrim(coalesce(m.nombre, ''))) as medio_norm,
    nullif(btrim(coalesce(p.fudo_detalle->>'pago_id', '')), '') as pago_id,
    case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -p.importe else p.importe end as importe_firmado,
    public.normalizar_nombre(coalesce(nullif(btrim(coalesce(p.fudo_detalle->>'comentario', '')), ''), p.concepto)) as comentario_norm,
    lower(btrim(coalesce(p.fudo_detalle->>'caja', ''))) as caja_norm
  from public.propuestas p join public.importaciones i on i.id = p.importacion_id and i.libro_id = p.libro_id
    left join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p.libro_id
  where i.formato in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja')
), numeradas as (
  select b.*, row_number() over (partition by b.formato, b.importacion_id,
    case when b.formato = 'fudo_ventas' then concat_ws('|', b.tipo_venta, b.fudo_venta_id, b.fecha, b.medio_norm, b.importe_firmado)
         when b.formato = 'fudo_gastos' then concat_ws('|', b.fudo_venta_id, b.fecha, b.medio_norm, b.importe)
         else concat_ws('|', b.fecha, b.sentido, b.importe, b.comentario_norm, b.caja_norm) end
    order by b.linea, b.id) as k from base b
), con_clave as (
  select n.*, case
    when n.formato = 'fudo_ventas' and nullif(btrim(coalesce(n.fudo_venta_id, '')), '') is null then null
    when n.formato = 'fudo_gastos' and nullif(btrim(coalesce(n.fudo_venta_id, '')), '') is null then null
    when n.formato = 'fudo_movimientos_caja' and nullif(btrim(coalesce(n.fudo_venta_id, '')), '') is null
      and nullif(btrim(coalesce(n.fudo_detalle->>'hoja', '')), '') is null then null
    when n.formato = 'fudo_ventas' then encode(sha256(convert_to('v1:ventas|' || n.tipo_venta || '|' ||
      coalesce(n.fudo_venta_id, '') || '|' || n.fecha::text || '|' || n.medio_norm || '|' || n.importe_firmado::text || '|' || n.k::text, 'UTF8')), 'hex')
    when n.formato = 'fudo_gastos' and n.pago_id is not null then encode(sha256(convert_to('v1:gastos:pago|' || n.pago_id, 'UTF8')), 'hex')
    when n.formato = 'fudo_gastos' then encode(sha256(convert_to('v1:gastos:comp|' || coalesce(n.fudo_venta_id, '') || '|' ||
      n.fecha::text || '|' || n.medio_norm || '|' || n.importe::text || '|' || n.k::text, 'UTF8')), 'hex')
    when nullif(btrim(coalesce(n.fudo_venta_id, '')), '') is not null then encode(sha256(convert_to('v1:caja:id|' || btrim(n.fudo_venta_id), 'UTF8')), 'hex')
    else encode(sha256(convert_to('v1:caja:comp|' || n.fecha::text || '|' || n.sentido || '|' || n.importe::text || '|' ||
      n.comentario_norm || '|' || n.caja_norm || '|' || n.k::text, 'UTF8')), 'hex')
  end as clave from numeradas n
), historica as (
  -- Si una base previa ya tenía duplicados, la más antigua recibe la clave y la repetida queda en null.
  select c.id, c.clave, row_number() over (partition by c.libro_id, c.clave
    order by (c.fudo_clave is not null) desc, c.importado_en, c.importacion_id, c.linea, c.id) as rn from con_clave c
)
update public.propuestas p set fudo_clave = h.clave from historica h where p.id = h.id and h.rn = 1 and h.clave is not null and p.fudo_clave is null;
alter table public.propuestas enable trigger propuestas_confirmadas_inmutables;
-- BACKFILL_FUDO_CLAVE_FIN
create unique index propuestas_fudo_clave_unica on public.propuestas (libro_id, fudo_clave) where fudo_clave is not null;
create index propuestas_fudo_venta_id on public.propuestas (libro_id, fudo_venta_id) where fudo_venta_id is not null;
create index propuestas_fudo_pago_id on public.propuestas (libro_id, (fudo_detalle->>'pago_id')) where (fudo_detalle->>'pago_id') is not null;
-- Clasifica cada fila del archivo en ya estaba, no coincide o nueva (con su fudo_clave).
create or replace function finperz_privado.preparar_importacion_fudo(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_formato text := p_datos->>'formato';
begin
  if jsonb_typeof(p_datos->'filas') is distinct from 'array' or jsonb_array_length(p_datos->'filas') not between 1 and 5000 then raise sqlstate 'FZ400' using message = 'El archivo tiene que traer entre 1 y 5000 movimientos.'; end if;
  if v_formato not in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja') then raise sqlstate 'FZ400' using message = 'Formato de Fudo no reconocido.'; end if;
  return (
    with filas as (
      select f as raw, false as cancelado from jsonb_array_elements(p_datos->'filas') f
      union all
      select f as raw, true as cancelado from jsonb_array_elements(coalesce(p_datos->'cancelados', '[]'::jsonb)) f
    ), campos as (
      select raw, cancelado, v_formato as formato, (raw->>'linea')::integer as linea,
        case when v_formato = 'fudo_ventas' and raw->>'tipo_movimiento' = 'anulacion' then 'anulacion'
             when v_formato = 'fudo_ventas' then 'venta'
             else nullif(btrim(coalesce(raw->>'tipo_movimiento', '')), '') end as tipo,
        nullif(btrim(coalesce(raw->>'venta_id', '')), '') as venta_id, (raw->>'fecha')::date as fecha,
        lower(btrim(coalesce(raw->>'medio_pago', ''))) as medio_norm, raw->>'medio_pago' as medio_pago,
        (raw->>'importe')::bigint as importe,
        case when v_formato = 'fudo_ventas' and (raw->>'sentido' = 'salida' or raw->>'tipo_movimiento' = 'anulacion')
          then -(raw->>'importe')::bigint else (raw->>'importe')::bigint end as importe_firmado,
        raw->>'sentido' as sentido, nullif(btrim(coalesce(raw->'detalle'->>'pago_id', '')), '') as pago_id,
        public.normalizar_nombre(coalesce(nullif(btrim(coalesce(raw->'detalle'->>'comentario', '')), ''), raw->>'concepto', '')) as comentario_norm,
        lower(btrim(coalesce(raw->'detalle'->>'caja', ''))) as caja_norm, coalesce((raw->>'propina')::bigint, 0) as propina,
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
        p.fudo_detalle->>'pago_id' as pago_id,
        nullif(btrim(coalesce(p.fudo_detalle->>'pago_id', '')), '') is null as pago_id_vacio,
        public.normalizar_nombre(coalesce(nullif(btrim(coalesce(p.fudo_detalle->>'comentario', '')), ''), p.concepto)) as comentario_norm,
        lower(btrim(coalesce(p.fudo_detalle->>'caja', ''))) as caja_norm,
        lower(btrim(coalesce(m.nombre, ''))) as medio_norm
      from public.propuestas p
      left join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p_libro
      where p.libro_id = p_libro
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
      select f.fila_orden, e.id from coincidencias f join existentes e on e.fudo_tipo = 'gasto' and e.fudo_clave = f.clave
        where f.formato = 'fudo_gastos' and f.pago_id is not null
      union
      select f.fila_orden, e.id from coincidencias f join existentes e on e.fudo_tipo = 'gasto' and e.pago_id = f.pago_id
        where f.formato = 'fudo_gastos' and f.pago_id is not null
    ), gastos_primero as (
      select distinct on (fila_orden) fila_orden, id from gastos_candidatos order by fila_orden, id
    ), gastos_match as (
      select gp.fila_orden, e.fudo_venta_id, e.fecha, e.importe, e.medio_norm
      from gastos_primero gp join existentes e on e.id = gp.id
    ), caja_candidatos as (
      select f.fila_orden, e.id from coincidencias f join existentes e on e.fudo_tipo = 'movimiento_caja' and e.fudo_clave = f.clave
        where f.formato = 'fudo_movimientos_caja' and f.venta_id is not null
      union
      select f.fila_orden, e.id from coincidencias f join existentes e on e.fudo_tipo = 'movimiento_caja' and e.fudo_venta_id = f.venta_id
        where f.formato = 'fudo_movimientos_caja' and f.venta_id is not null
    ), caja_primero as (
      select distinct on (fila_orden) fila_orden, id from caja_candidatos order by fila_orden, id
    ), caja_match as (
      select cp.fila_orden, e.fecha, e.importe, e.sentido, e.comentario_norm, e.caja_norm
      from caja_primero cp join existentes e on e.id = cp.id
    ), base as (
      select f.*, vc.fudo_venta_id is not null as existe_venta, an.fudo_venta_id is not null as existe_anulacion,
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
    ), clasificados as (
      select b.*, case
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
          'cancelado', c.cancelado) end as diferencia
      from clasificados c
    )
    select jsonb_build_object(
      'filas_nuevas', coalesce(jsonb_agg(fila_nueva order by fila_orden) filter (where estado = 'nueva'), '[]'::jsonb),
      'ya_importadas', (count(*) filter (where estado = 'ya'))::integer,
      'pagos_no_coinciden', coalesce(jsonb_agg(diferencia order by fila_orden) filter (where estado = 'diferencia'), '[]'::jsonb)
    ) from resultados
  );
end;
$$;
create or replace function finperz_privado.importar_fudo(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid; v_formato text := p_datos->>'formato'; v_previo jsonb; v_resultado jsonb; v_propinas text := '0';
begin
  select sujeto_id into v_sujeto from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_sujeto);
  if p_datos ? 'cancelados' then
    if jsonb_typeof(p_datos->'cancelados') is distinct from 'array' then raise sqlstate 'FZ400' using message = 'cancelados: tiene que ser una lista de hasta 5000 elementos.'; end if;
    if jsonb_array_length(p_datos->'cancelados') > 5000 then raise sqlstate 'FZ400' using message = 'cancelados: tiene que ser una lista de hasta 5000 elementos.'; end if;
  end if;
  perform 1 from public.libros where id = p_libro for no key update;
  if v_formato not in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja') then raise sqlstate 'FZ400' using message = 'Formato de Fudo no reconocido.'; end if;
  if exists (select 1 from public.importaciones i where i.libro_id = p_libro and i.formato = v_formato and i.huella = p_datos->>'huella') then
    return finperz_privado.importar_fudo_en_libro_bloqueado(p_libro, p_datos);
  end if;
  v_previo := finperz_privado.preparar_importacion_fudo(p_libro, p_datos);
  if jsonb_array_length(v_previo->'filas_nuevas') = 0 then
    return jsonb_build_object('id', null, 'formato', v_formato, 'propuestas', 0, 'clasificadas', 0, 'repetida', false,
      'dias_rechazados', '[]'::jsonb, 'medios_nuevos', '[]'::jsonb, 'medios_pendientes', '[]'::jsonb,
      'ya_importadas', (v_previo->>'ya_importadas')::integer, 'pagos_no_coinciden', v_previo->'pagos_no_coinciden', 'total_propinas_centavos', '0');
  end if;
  v_resultado := finperz_privado.importar_fudo_en_libro_bloqueado(p_libro, jsonb_set(p_datos, '{filas}', v_previo->'filas_nuevas'));
  if (v_resultado->>'id') is not null then
    select coalesce(sum(fudo_propina), 0)::text into v_propinas from public.propuestas
      where libro_id = p_libro and importacion_id = (v_resultado->>'id')::uuid;
  end if;
  return v_resultado || jsonb_build_object('ya_importadas', (v_previo->>'ya_importadas')::integer,
    'pagos_no_coinciden', v_previo->'pagos_no_coinciden', 'total_propinas_centavos', v_propinas);
end;
$$;
-- El importador bloqueado solo suma la columna fudo_clave a cada propuesta nueva.
create function finperz_privado.parchear_funcion_312(p_firma regprocedure, p_ancla text, p_nuevo text)
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma);
begin
  if (length(v_def) - length(replace(v_def, p_ancla, ''))) <> length(p_ancla) then raise exception 'Falta el ancla única en %', p_firma; end if;
  execute replace(v_def, p_ancla, p_nuevo);
end;
$$;
select finperz_privado.parchear_funcion_312('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure,
  $a$      f->'detalle' as detalle,
      coalesce((f->>'requiere_ia')::boolean, false) as requiere_ia$a$,
  $a$      f->'detalle' as detalle,
      f->>'fudo_clave' as fudo_clave,
      coalesce((f->>'requiere_ia')::boolean, false) as requiere_ia$a$);
select finperz_privado.parchear_funcion_312('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure,
  $a$      medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id, fudo_canal_origen, fudo_detalle, requiere_ia,
      sucursal_id, turno_id
    )
    values (
      p_libro, v_id, v_fila.linea, v_fila.fecha, btrim(v_fila.concepto), v_fila.sentido, v_fila.importe::bigint,
      v_cuenta_origen, v_contrapartida, v_regla.id, v_cliente_cuenta,
      v_medio_id, v_fudo_tipo, v_fila.propina::bigint, v_fila.venta_id, v_fila.canal_origen,
      v_fila.detalle, v_requiere_ia, v_dim.sucursal_id, v_dim.turno_id
    );$a$,
  $a$      medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id, fudo_canal_origen, fudo_detalle, requiere_ia,
      sucursal_id, turno_id, fudo_clave
    )
    values (
      p_libro, v_id, v_fila.linea, v_fila.fecha, btrim(v_fila.concepto), v_fila.sentido, v_fila.importe::bigint,
      v_cuenta_origen, v_contrapartida, v_regla.id, v_cliente_cuenta,
      v_medio_id, v_fudo_tipo, v_fila.propina::bigint, v_fila.venta_id, v_fila.canal_origen,
      v_fila.detalle, v_requiere_ia, v_dim.sucursal_id, v_dim.turno_id, v_fila.fudo_clave
    );$a$);
drop function finperz_privado.parchear_funcion_312(regprocedure, text, text);
revoke all on function finperz_privado.preparar_importacion_fudo(uuid, jsonb) from public, anon, authenticated, service_role;
commit;

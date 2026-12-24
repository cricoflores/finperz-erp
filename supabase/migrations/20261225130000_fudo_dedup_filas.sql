-- #312: Fudo reconoce pagos ya importados por clave natural; lo ya cargado no se duplica ni se toca.
begin;
alter table public.propuestas add column fudo_clave text check (fudo_clave is null or fudo_clave ~ '^[0-9a-f]{64}$');
-- BACKFILL_FUDO_CLAVE_INICIO
alter table public.propuestas disable trigger propuestas_confirmadas_inmutables;
with base as (
  select p.id, p.libro_id, p.importacion_id, p.linea, p.fecha, p.sentido, p.importe, p.concepto, i.formato, i.importado_en,
    p.fudo_tipo, p.fudo_venta_id, p.fudo_detalle, p.fudo_clave, lower(btrim(coalesce(m.nombre, ''))) as medio_norm,
    nullif(btrim(coalesce(p.fudo_detalle->>'pago_id', '')), '') as pago_id,
    case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -p.importe else p.importe end as importe_firmado,
    public.normalizar_nombre(coalesce(nullif(btrim(coalesce(p.fudo_detalle->>'comentario', '')), ''), p.concepto)) as comentario_norm,
    lower(btrim(coalesce(p.fudo_detalle->>'caja', ''))) as caja_norm
  from public.propuestas p join public.importaciones i on i.id = p.importacion_id and i.libro_id = p.libro_id
    left join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p.libro_id
  where i.formato in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja')
), numeradas as (
  select b.*, row_number() over (partition by b.formato, b.importacion_id,
    case when b.formato = 'fudo_ventas' then concat_ws('|', b.fudo_tipo, b.fudo_venta_id, b.fecha, b.medio_norm, b.importe_firmado)
         when b.formato = 'fudo_gastos' then concat_ws('|', b.fudo_venta_id, b.fecha, b.medio_norm, b.importe)
         else concat_ws('|', b.fecha, b.sentido, b.importe, b.comentario_norm, b.caja_norm) end
    order by b.linea, b.id) as k from base b
), con_clave as (
  select n.*, case
    when n.formato = 'fudo_ventas' then encode(sha256(convert_to('v1:ventas|' || coalesce(n.fudo_tipo, '') || '|' ||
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
update public.propuestas p set fudo_clave = h.clave from historica h where p.id = h.id and h.rn = 1 and p.fudo_clave is null;
alter table public.propuestas enable trigger propuestas_confirmadas_inmutables;
-- BACKFILL_FUDO_CLAVE_FIN
create unique index propuestas_fudo_clave_unica on public.propuestas (libro_id, fudo_clave) where fudo_clave is not null;
-- Clasifica cada fila del archivo en ya estaba, no coincide o nueva (con su fudo_clave).
create function finperz_privado.preparar_importacion_fudo(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_formato text := p_datos->>'formato';
  v_fila record; v_existente record;
  v_estado text; v_clave text; v_clave_alt text; v_nueva jsonb;
  v_nuevas jsonb := '[]'::jsonb; v_dif jsonb := '[]'::jsonb; v_ya integer := 0;
begin
  if jsonb_typeof(p_datos->'filas') is distinct from 'array' or jsonb_array_length(p_datos->'filas') not between 1 and 5000 then raise sqlstate 'FZ400' using message = 'El archivo tiene que traer entre 1 y 5000 movimientos.'; end if;
  if v_formato not in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja') then raise sqlstate 'FZ400' using message = 'Formato de Fudo no reconocido.'; end if;
  for v_fila in
    select * from (
      with todas as (
        select f as raw, false as cancelado from jsonb_array_elements(p_datos->'filas') as f
        union all
        select f as raw, true as cancelado from jsonb_array_elements(coalesce(p_datos->'cancelados', '[]'::jsonb)) as f
      ), campos as (
        select raw, cancelado, (raw->>'linea')::integer as linea, nullif(btrim(coalesce(raw->>'tipo_movimiento', '')), '') as tipo,
          nullif(btrim(coalesce(raw->>'venta_id', '')), '') as venta_id, (raw->>'fecha')::date as fecha,
          lower(btrim(coalesce(raw->>'medio_pago', ''))) as medio_norm, raw->>'medio_pago' as medio_pago,
          (raw->>'importe')::bigint as importe,
          case when v_formato = 'fudo_ventas' and (raw->>'sentido' = 'salida' or raw->>'tipo_movimiento' = 'anulacion')
            then -(raw->>'importe')::bigint else (raw->>'importe')::bigint end as importe_firmado,
          raw->>'sentido' as sentido, nullif(btrim(coalesce(raw->'detalle'->>'pago_id', '')), '') as pago_id,
          public.normalizar_nombre(coalesce(nullif(btrim(coalesce(raw->'detalle'->>'comentario', '')), ''), raw->>'concepto', '')) as comentario_norm,
          lower(btrim(coalesce(raw->'detalle'->>'caja', ''))) as caja_norm, coalesce((raw->>'propina')::bigint, 0) as propina,
          nullif(btrim(coalesce(raw->'detalle'->>'hoja', '')), '') is not null as tiene_hoja
        from todas
      ), numeradas as (
        select c.*, row_number() over (partition by
          case when v_formato = 'fudo_ventas' then concat_ws('|', tipo, venta_id, fecha, medio_norm, importe_firmado)
               when v_formato = 'fudo_gastos' then concat_ws('|', venta_id, fecha, medio_norm, importe)
               else concat_ws('|', fecha, sentido, importe, comentario_norm, caja_norm) end
          order by linea, raw::text) as k from campos c
      ) select * from numeradas order by linea, cancelado
    ) as ordenadas
  loop
    if (v_formato = 'fudo_ventas' and v_fila.venta_id is null) or (v_formato = 'fudo_gastos' and v_fila.venta_id is null)
       or (v_formato = 'fudo_movimientos_caja' and v_fila.venta_id is null and not v_fila.tiene_hoja) then
      v_clave := null; v_clave_alt := null;
    elsif v_formato = 'fudo_ventas' then
      v_clave := encode(sha256(convert_to('v1:ventas|' || coalesce(v_fila.tipo, '') || '|' || coalesce(v_fila.venta_id, '') || '|' ||
        v_fila.fecha::text || '|' || v_fila.medio_norm || '|' || v_fila.importe_firmado::text || '|' || v_fila.k::text, 'UTF8')), 'hex');
      v_clave_alt := null;
    elsif v_formato = 'fudo_gastos' then
      v_clave_alt := encode(sha256(convert_to('v1:gastos:comp|' || coalesce(v_fila.venta_id, '') || '|' || v_fila.fecha::text || '|' ||
        v_fila.medio_norm || '|' || v_fila.importe::text || '|' || v_fila.k::text, 'UTF8')), 'hex');
      v_clave := case when v_fila.pago_id is not null
        then encode(sha256(convert_to('v1:gastos:pago|' || v_fila.pago_id, 'UTF8')), 'hex') else v_clave_alt end;
    else
      v_clave_alt := encode(sha256(convert_to('v1:caja:comp|' || v_fila.fecha::text || '|' || v_fila.sentido || '|' || v_fila.importe::text || '|' ||
        v_fila.comentario_norm || '|' || v_fila.caja_norm || '|' || v_fila.k::text, 'UTF8')), 'hex');
      v_clave := case when v_fila.venta_id is not null
        then encode(sha256(convert_to('v1:caja:id|' || v_fila.venta_id, 'UTF8')), 'hex') else v_clave_alt end;
    end if;
    if v_clave is null then v_estado := case when v_fila.cancelado then 'omitida' else 'nueva' end;
    elsif v_fila.cancelado then
      v_estado := case
        when v_formato = 'fudo_ventas' then case when exists (select 1 from public.propuestas p where p.libro_id = p_libro and p.fudo_clave = v_clave)
          then 'diferencia' else 'omitida' end
        when v_formato = 'fudo_gastos' then case when exists (select 1 from public.propuestas p where p.libro_id = p_libro
          and (p.fudo_clave in (v_clave, v_clave_alt) or (v_fila.pago_id is not null and p.fudo_detalle->>'pago_id' = v_fila.pago_id)))
          then 'diferencia' else 'omitida' end
        else case when exists (select 1 from public.propuestas p where p.libro_id = p_libro
          and (p.fudo_clave in (v_clave, v_clave_alt) or (v_fila.venta_id is not null and p.fudo_tipo = 'movimiento_caja'
            and p.fudo_venta_id = v_fila.venta_id))) then 'diferencia' else 'omitida' end
      end;
    elsif v_formato = 'fudo_ventas' then
      v_estado := case
        when exists (select 1 from public.propuestas p where p.libro_id = p_libro and p.fudo_clave = v_clave) then 'ya'
        when v_fila.tipo = 'venta' and exists (select 1 from public.propuestas p where p.libro_id = p_libro
          and p.fudo_tipo = 'venta' and p.fudo_venta_id = v_fila.venta_id) then 'diferencia'
        else 'nueva' end;
    elsif v_formato = 'fudo_gastos' then
      if v_fila.pago_id is not null then
        select p.fudo_venta_id, p.fecha, p.importe, lower(btrim(coalesce(m.nombre, ''))) as medio_norm into v_existente
          from public.propuestas p left join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p_libro
          where p.libro_id = p_libro and p.fudo_tipo = 'gasto'
            and (p.fudo_clave = v_clave or p.fudo_detalle->>'pago_id' = v_fila.pago_id) order by p.id limit 1;
        if found then
          v_estado := case when v_existente.fudo_venta_id = v_fila.venta_id and v_existente.fecha = v_fila.fecha
            and v_existente.importe = v_fila.importe and v_existente.medio_norm = v_fila.medio_norm then 'ya' else 'diferencia' end;
        elsif exists (select 1 from public.propuestas p where p.libro_id = p_libro and p.fudo_clave = v_clave_alt
          and nullif(btrim(coalesce(p.fudo_detalle->>'pago_id', '')), '') is null) then v_estado := 'ya';
        else v_estado := 'nueva'; end if;
      else
        v_estado := case when exists (select 1 from public.propuestas p where p.libro_id = p_libro and p.fudo_clave = v_clave)
          then 'ya' else 'nueva' end;
      end if;
    elsif v_fila.venta_id is not null then
      select p.fecha, p.importe, p.sentido,
        public.normalizar_nombre(coalesce(nullif(btrim(coalesce(p.fudo_detalle->>'comentario', '')), ''), p.concepto)) as comentario_norm,
        lower(btrim(coalesce(p.fudo_detalle->>'caja', ''))) as caja_norm into v_existente from public.propuestas p
        where p.libro_id = p_libro and p.fudo_tipo = 'movimiento_caja'
          and (p.fudo_clave = v_clave or p.fudo_venta_id = v_fila.venta_id) order by p.id limit 1;
      if found then
        v_estado := case when v_existente.fecha = v_fila.fecha and v_existente.importe = v_fila.importe
          and v_existente.sentido = v_fila.sentido and v_existente.comentario_norm = v_fila.comentario_norm
          and v_existente.caja_norm = v_fila.caja_norm then 'ya' else 'diferencia' end;
      else v_estado := 'nueva'; end if;
    else
      v_estado := case when exists (select 1 from public.propuestas p where p.libro_id = p_libro and p.fudo_clave = v_clave)
        then 'ya' else 'nueva' end;
    end if;
    if v_estado = 'ya' then v_ya := v_ya + 1;
    elsif v_estado = 'nueva' then
      v_nueva := v_fila.raw || jsonb_build_object('fudo_clave', v_clave);
      -- Propina una vez por venta: si la venta ya estaba cargada, no se vuelve a sumar.
      if v_formato = 'fudo_ventas' and v_fila.propina > 0 and exists (select 1 from public.propuestas p
        where p.libro_id = p_libro and p.fudo_tipo = 'venta' and p.fudo_venta_id = v_fila.venta_id) then
        v_nueva := jsonb_set(v_nueva, '{propina}', '"0"'::jsonb);
      end if;
      v_nuevas := v_nuevas || jsonb_build_array(v_nueva);
    elsif v_estado = 'diferencia' then
      v_dif := v_dif || jsonb_build_array(jsonb_build_object('formato', v_formato, 'tipo', v_fila.tipo,
        'id', v_fila.venta_id, 'pago_id', v_fila.pago_id, 'fecha', v_fila.fecha, 'medio_pago', v_fila.medio_pago,
        'importe_centavos', (case when v_formato = 'fudo_ventas' then v_fila.importe_firmado else v_fila.importe end)::text,
        'cancelado', v_fila.cancelado));
    end if;
  end loop;
  return jsonb_build_object('filas_nuevas', v_nuevas, 'ya_importadas', v_ya, 'pagos_no_coinciden', v_dif);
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

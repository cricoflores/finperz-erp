-- #222: confirmar el lote de resúmenes de ventas solo si sigue siendo el que la persona leyó.
-- `huella_esperada` es opcional: sin ese dato, el comando hace lo mismo que antes.

-- 1. Huella del alcance: propuestas y neto de los días indicados. La usan la pantalla y el control, así no se separan.
-- Corre con los permisos de quien llama: la seguridad por fila sigue decidiendo qué propuestas ve.
create function public.huella_resumenes_ventas_fudo_lote(p_libro uuid, p_fechas jsonb)
returns text language sql stable set search_path = '' as $$
  select coalesce(md5(string_agg(p.id || ':' ||
    case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -p.importe else p.importe end, ',' order by p.id)), '')
  from public.propuestas p
  where p.libro_id = p_libro and p.fudo_tipo in ('venta', 'anulacion') and p.asiento_id is null and not p.descartada
    and p.fecha in (select f::date from jsonb_array_elements_text(p_fechas) f);
$$;

-- 2. Mismo comando, con el control en la misma transacción. La confirmación sigue en la función de dos argumentos.
create function finperz_privado.confirmar_resumenes_ventas_fudo_lote(p_libro uuid, p_mes date, p_huella text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_fechas jsonb;
  v_respuesta jsonb;
begin
  if p_huella is null then
    return finperz_privado.confirmar_resumenes_ventas_fudo_lote(p_libro, p_mes);
  end if;
  select sujeto_id into v_sujeto from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_sujeto);
  -- Bloquea el libro (las importaciones esperan) y las propuestas del mes (nadie las corrige) antes de mirar.
  perform finperz_privado.exigir_periodo_abierto(p_libro, p_mes);
  perform 1 from public.propuestas
    where libro_id = p_libro and fecha between p_mes and (p_mes + interval '1 month')::date - 1
      and fudo_tipo in ('venta', 'anulacion') and asiento_id is null and not descartada
    order by fecha, importacion_id, linea for update;
  v_fechas := finperz_privado.analizar_resumen_ventas_fudo_lote(p_libro, p_mes)->'elegibles';
  if public.huella_resumenes_ventas_fudo_lote(p_libro, v_fechas) = p_huella then
    v_respuesta := finperz_privado.confirmar_resumenes_ventas_fudo_lote(p_libro, p_mes);
  end if;
  -- Un medio de pago o un reporte de Mercado Pago pueden cambiar qué días entran sin tocar las propuestas.
  if v_respuesta->'fechas' is distinct from v_fechas then
    raise sqlstate 'FZ409' using constraint = 'resumen_lote_cambio',
      message = 'El lote cambió mientras lo mirabas y no se confirmó nada. Revisá los datos y volvé a confirmar.';
  end if;
  return v_respuesta;
end;
$$;

-- 3. Despachador: el comando recibe la huella. Un reintento con la misma clave se responde antes de llegar acá.
do $migracion$
declare
  v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_anterior text := $a$        (p_datos->>'libro_id')::uuid, ((p_datos->>'mes') || '-01')::date);
$a$;
  v_nuevo text := $n$        (p_datos->>'libro_id')::uuid, ((p_datos->>'mes') || '-01')::date, p_datos->>'huella_esperada');
$n$;
  v_llamada text := 'respuesta := finperz_privado.confirmar_resumenes_ventas_fudo_lote(' || chr(10);
begin
  if (length(v_def) - length(replace(v_def, v_llamada || v_anterior, ''))) <> length(v_llamada || v_anterior) then
    raise exception 'No se encontró el bloque de confirmar_resumenes_ventas_fudo_lote esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_llamada || v_anterior, v_llamada || v_nuevo);
end
$migracion$;

revoke all on function finperz_privado.confirmar_resumenes_ventas_fudo_lote(uuid, date, text),
  public.huella_resumenes_ventas_fudo_lote(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.huella_resumenes_ventas_fudo_lote(uuid, jsonb) to authenticated;

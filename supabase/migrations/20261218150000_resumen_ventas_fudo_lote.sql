-- R1.1 (#166): confirmar en lote los resúmenes diarios de ventas de Fudo sin observaciones.
-- Solo una persona con permiso confirmar_propuestas; la IA no lo tiene permitido (G5/G8).
-- Reutiliza finperz_privado.confirmar_resumen_ventas_fudo día por día, en orden cronológico (G3/G4).

-- 1. Elegibilidad calculada en el servidor dentro de la transacción.
create function finperz_privado.analizar_resumen_ventas_fudo_lote(p_libro uuid, p_mes date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_libro public.libros;
  v_avisos jsonb;
  v_elegibles jsonb := '[]'::jsonb;
  v_observados jsonb := '[]'::jsonb;
  v_dia record;
  v_observado boolean;
begin
  select * into strict v_libro from public.libros where id = p_libro;
  v_avisos := coalesce(public.consultar_desvio_mp(p_libro, p_mes, null)->'avisos', '[]'::jsonb);
  for v_dia in
    select p.fecha,
      bool_or(p.requiere_ia) as requiere_ia,
      bool_or(coalesce(p.fudo_propina, 0) > 0
        and coalesce((p.fudo_detalle->>'propina_fudo_revisada')::boolean, false) is not true) as propina_pendiente,
      bool_or(p.medio_pago_id is null or not exists (
        select 1 from public.medios_pago mp
        where mp.id = p.medio_pago_id and mp.libro_id = p_libro and mp.estado = 'asignado'
          and (
            (mp.tipo_destino = 'cuenta' and finperz_privado.cuenta_para_propuestas(v_libro, mp.cuenta_id))
            or (mp.tipo_destino = 'cuenta_corriente_clientes'
              and p.cliente_cuenta_id is not null
              and exists (
                select 1 from public.cuentas c
                where c.id = p.cliente_cuenta_id and c.libro_id = p_libro
                  and c.tipo_cuenta = 'cc_clientes' and c.activa and c.imputable and c.moneda = v_libro.moneda_base
              ))
          )
      )) as medio_invalido
    from public.propuestas p
    where p.libro_id = p_libro and p.fecha between p_mes and (p_mes + interval '1 month')::date - 1
      and p.fudo_tipo in ('venta', 'anulacion') and p.asiento_id is null and not p.descartada
    group by p.fecha
    order by p.fecha
  loop
    -- aviso_bandeja de la Bandeja es una anulación con requiere_ia: ya queda excluida por requiere_ia.
    -- «esperando_importacion» no es un desvío real: solo falta el reporte MP y R1.1 no exige MP para cerrar.
    v_observado := v_dia.requiere_ia or v_dia.propina_pendiente or v_dia.medio_invalido
      or exists (
        select 1 from jsonb_array_elements(v_avisos) a
        where a->>'fecha' = v_dia.fecha::text
          and (a->>'resultado' like 'desvio_mp%' or a->>'resultado' like 'posible_cruce_%')
      );
    if v_observado then
      v_observados := v_observados || to_jsonb(v_dia.fecha::text);
    else
      v_elegibles := v_elegibles || to_jsonb(v_dia.fecha::text);
    end if;
  end loop;
  return jsonb_build_object('mes', to_char(p_mes, 'YYYY-MM'), 'elegibles', v_elegibles, 'observados', v_observados);
end;
$$;

-- 2. Consulta de solo lectura para la pantalla de Bandeja (cantidad de días y aparte los observados).
create function public.consultar_resumenes_ventas_fudo_lote(p_libro uuid, p_mes date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_libro public.libros;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  if p_mes is null or extract(day from p_mes) <> 1 then
    raise sqlstate 'FZ400' using message = 'mes: indicá un mes válido en formato AAAA-MM.';
  end if;
  return finperz_privado.analizar_resumen_ventas_fudo_lote(p_libro, p_mes);
end;
$$;

-- 3. Comando atómico del lote. Un asiento resumen por día mediante la función existente.
create function finperz_privado.confirmar_resumenes_ventas_fudo_lote(p_libro uuid, p_mes date)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_plan jsonb;
  v_fechas text[] := '{}';
  v_resultado jsonb;
  v_resultados jsonb := '[]'::jsonb;
  v_fecha_txt text;
begin
  select * into v_contexto from finperz_privado.contexto_actor();
  if v_contexto.actor_tipo is distinct from 'persona' then
    raise insufficient_privilege using constraint = 'resumen_lote_solo_persona',
      message = 'Confirmar los resúmenes de ventas en lote está reservado a una persona.';
  end if;
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if p_mes is null or extract(day from p_mes) <> 1 then
    raise sqlstate 'FZ400' using message = 'mes: indicá un mes válido en formato AAAA-MM.';
  end if;
  perform finperz_privado.exigir_periodo_abierto(v_libro.id, p_mes);
  v_plan := finperz_privado.analizar_resumen_ventas_fudo_lote(p_libro, p_mes);
  for v_fecha_txt in
    select f.value from jsonb_array_elements_text(v_plan->'elegibles') with ordinality as f(value, orden)
    order by f.orden
  loop
    v_resultado := finperz_privado.confirmar_resumen_ventas_fudo(p_libro, v_fecha_txt::date);
    v_fechas := array_append(v_fechas, v_fecha_txt);
    v_resultados := v_resultados || jsonb_build_array(v_resultado);
  end loop;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_resumenes_ventas_fudo_lote', jsonb_build_object(
    'libro_id', p_libro, 'mes', to_char(p_mes, 'YYYY-MM'),
    'fechas', to_jsonb(v_fechas), 'confirmados', cardinality(v_fechas),
    'observados', v_plan->'observados', 'asientos', v_resultados));
  return jsonb_build_object(
    'libro_id', p_libro, 'mes', to_char(p_mes, 'YYYY-MM'),
    'confirmados', cardinality(v_fechas), 'fechas', to_jsonb(v_fechas),
    'asientos', v_resultados, 'observados', v_plan->'observados');
end;
$$;

-- 4. Despachador: nuevo comando solo alcanzable por persona con permiso (no se agrega a la lista de la IA ni al MCP).
do $migracion$
declare
  v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_anterior text := $a$    when 'confirmar_resumen_ventas_fudo' then
      respuesta := finperz_privado.confirmar_resumen_ventas_fudo((p_datos->>'libro_id')::uuid, (p_datos->>'fecha')::date);$a$;
  v_nuevo text := $n$    when 'confirmar_resumen_ventas_fudo' then
      respuesta := finperz_privado.confirmar_resumen_ventas_fudo((p_datos->>'libro_id')::uuid, (p_datos->>'fecha')::date);
    when 'confirmar_resumenes_ventas_fudo_lote' then
      respuesta := finperz_privado.confirmar_resumenes_ventas_fudo_lote(
        (p_datos->>'libro_id')::uuid, ((p_datos->>'mes') || '-01')::date);$n$;
begin
  if (length(v_def) - length(replace(v_def, v_anterior, ''))) <> length(v_anterior) then
    raise exception 'No se encontró el bloque de confirmar_resumen_ventas_fudo esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_anterior, v_nuevo);
end
$migracion$;

revoke all on function finperz_privado.analizar_resumen_ventas_fudo_lote(uuid, date),
  finperz_privado.confirmar_resumenes_ventas_fudo_lote(uuid, date)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
revoke all on function public.consultar_resumenes_ventas_fudo_lote(uuid, date)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.consultar_resumenes_ventas_fudo_lote(uuid, date) to authenticated;

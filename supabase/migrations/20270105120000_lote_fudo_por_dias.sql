-- #366 (333-A): lote de ventas de Fudo por días elegidos y propinas que no frenan. El asiento no cambia.

-- 1. La única regla de qué propina frena. Se calcula al leer, según el medio de hoy; el orden de los casos importa.
create function finperz_privado.propina_fudo_frena(p_venta public.propuestas)
returns boolean language sql stable set search_path = '' as $$
  select case
    when coalesce(p_venta.fudo_propina, 0) <= 0
      or coalesce((p_venta.fudo_detalle->>'propina_fudo_revisada')::boolean, false) then false
    when p_venta.fudo_tipo = 'anulacion' or p_venta.sentido = 'salida' then true
    -- Medios mezclados: la misma venta de Fudo tiene otro renglón con otro medio, aunque ya esté confirmado.
    -- Los descartados no cuentan, salvo los de un día cerrado por neto cero, que son pagos válidos; gastos y movimientos de caja tampoco, porque usan otra numeración.
    when exists (
      select 1 from public.propuestas o
      where o.libro_id = p_venta.libro_id and o.fudo_venta_id = p_venta.fudo_venta_id
        and o.fudo_tipo in ('venta', 'anulacion', 'consumo_interno')
        and (not o.descartada or o.motivo_descarte = 'neto_cero_del_dia')
        and o.medio_pago_id is distinct from p_venta.medio_pago_id
    ) then true
    else coalesce((
      select case
        when m.estado = 'pendiente' then false -- Frena por el medio; la propina se mira al asignarlo.
        when m.tipo_destino <> 'cuenta' then true
        when c.tipo_cuenta = 'billetera_mp'
          or exists (select 1 from public.billeteras_mp b where b.libro_id = m.libro_id
            and c.id in (b.cuenta_acreditar_id, b.cuenta_disponible_id))
          or exists (select 1 from public.mapas_cobro_nodos n where n.libro_id = m.libro_id
            and n.canal = 'mercado_pago' and n.orden = 1 and n.cuenta_id = c.id) then true -- 1: «QR y Point a acreditar».
        -- Efectivo, apps de delivery, tarjetas y bancos se informan. Lo que no se reconoce frena.
        when c.rol = 'caja' or c.tipo_cuenta in ('plataforma_delivery', 'pasarela_cobro') then false
        -- La cuenta general «Bancos y plataformas» también puede ser el destino de Mercado Pago: ahí decide el nombre del medio.
        else m.nombre ~* 'mercado[\s._-]*pago' or not finperz_privado.pertenece_a_rubro(c.id, m.libro_id, 'bancos_plataformas')
      end
      from public.medios_pago m left join public.cuentas c on c.id = m.cuenta_id
      where m.id = p_venta.medio_pago_id and m.libro_id = p_venta.libro_id
    ), false)
  end;
$$;

-- 2. Una sola lectura: días con sus motivos, totales del conjunto y huella. Sin días, todos los pendientes del mes.
create function finperz_privado.analizar_dias_fudo(p_libro uuid, p_mes date, p_dias date[])
returns jsonb language sql stable set search_path = '' as $$
  with ventas as materialized (
    select p.id, p.fecha, p.medio_pago_id, m.nombre as medio, m.canal, p.cliente_cuenta_id, p.sucursal_id, p.turno_id,
      case when m.tipo_destino = 'cuenta_corriente_clientes' then p.cliente_cuenta_id else m.cuenta_id end as cuenta_id,
      s.signo * p.importe as importe, s.signo * coalesce(p.fudo_propina, 0) as propina,
      finperz_privado.propina_fudo_frena(p) as frena, p.requiere_ia as en_revision,
      coalesce(m.estado = 'asignado' and (m.tipo_destino = 'cuenta_corriente_clientes'
        or (m.tipo_destino = 'cuenta' and finperz_privado.cuenta_para_propuestas(l, m.cuenta_id))), false) as medio_listo,
      coalesce(m.tipo_destino = 'cuenta_corriente_clientes', false) and not exists (
        select 1 from public.cuentas c where c.id = p.cliente_cuenta_id and c.libro_id = p_libro
          and c.tipo_cuenta = 'cc_clientes' and c.activa and c.imputable and c.moneda = l.moneda_base) as falta_cliente
    from public.propuestas p
    join public.libros l on l.id = p.libro_id
    cross join lateral (
      select case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -1 else 1 end as signo) s
    left join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p.libro_id
    where p.libro_id = p_libro and p.fecha between p_mes and (p_mes + interval '1 month')::date - 1
      and (p_dias is null or p.fecha = any(p_dias))
      and p.fudo_tipo in ('venta', 'anulacion') and p.asiento_id is null and not p.descartada
  ),
  desvios as materialized (
    select (a->>'fecha')::date as fecha, a->>'billetera_id' as billetera_id, a->>'resultado' as resultado
    from jsonb_array_elements(public.consultar_desvio_mp(p_libro, p_mes, null)->'avisos') a
  ),
  -- Lo que está en revisión no suma. La fila sin fecha es el conjunto entero.
  por_medio as (
    select v.fecha, jsonb_agg(jsonb_build_object('medio_pago_id', v.medio_pago_id, 'medio', v.medio, 'cuenta_id', v.cuenta_id,
      'cuenta', c.nombre, 'total_centavos', v.total::text) order by v.medio, c.codigo, v.cuenta_id) as medios
    from (select fecha, medio_pago_id, medio, cuenta_id, sum(importe) as total from ventas where not en_revision
      group by grouping sets ((fecha, medio_pago_id, medio, cuenta_id), (medio_pago_id, medio, cuenta_id))) v
    left join public.cuentas c on c.id = v.cuenta_id and c.libro_id = p_libro
    group by v.fecha
  ),
  -- Misma apertura que el asiento: si todas las cuentas netean en cero, ese día no lo genera.
  con_asiento as (
    select fecha from ventas where not en_revision group by fecha, cuenta_id having sum(importe) <> 0
    union
    select fecha from ventas where not en_revision group by fecha, canal, sucursal_id, turno_id having sum(importe) <> 0
  ),
  dias as (
    select v.fecha, count(*) filter (where not v.en_revision) as ventas, count(*) filter (where v.en_revision) as en_revision,
      coalesce(sum(v.importe) filter (where not v.en_revision), 0) as total,
      coalesce(sum(v.propina) filter (where not v.en_revision), 0) as propinas,
      array_remove(array[
        case when bool_or(not v.medio_listo) then 'medio_sin_asignar' end,
        case when bool_or(v.frena) then 'propina_sin_revisar' end,
        case when bool_or(v.falta_cliente) then 'cliente_sin_elegir' end,
        case when bool_or(v.en_revision) then 'venta_en_revision' end,
        -- «esperando_importacion» no es un desvío: solo falta el reporte de Mercado Pago.
        case when exists (select 1 from desvios d where d.fecha = v.fecha
          and (d.resultado like 'desvio_mp%' or d.resultado like 'posible_cruce_%')) then 'desvio_mp' end
      ], null) as motivos,
      v.fecha in (select fecha from con_asiento) as genera_asiento
    from ventas v group by v.fecha
  )
  select jsonb_build_object(
    'mes', to_char(p_mes, 'YYYY-MM'),
    'dias', coalesce((select jsonb_agg(jsonb_build_object('fecha', d.fecha, 'ventas', d.ventas, 'en_revision', d.en_revision,
      'total_centavos', d.total::text, 'propinas_centavos', d.propinas::text, 'medios', coalesce(m.medios, '[]'),
      'listo', d.motivos = '{}', 'motivos', d.motivos, 'genera_asiento', d.genera_asiento) order by d.fecha)
      from dias d left join por_medio m on m.fecha = d.fecha), '[]'),
    'conjunto', (select jsonb_build_object('dias', count(*), 'ventas', coalesce(sum(ventas), 0),
      'asientos', count(*) filter (where motivos = '{}' and genera_asiento),
      'total_centavos', coalesce(sum(total), 0)::text, 'propinas_centavos', coalesce(sum(propinas), 0)::text,
      'medios', coalesce((select medios from por_medio where fecha is null), '[]'),
      'canales', coalesce((select jsonb_agg(jsonb_build_object('canal', canal, 'total_centavos', total::text) order by canal desc)
        from (select canal, sum(importe) as total from ventas where not en_revision group by canal) c), '[]')) from dias),
    'huella', md5(jsonb_build_array(
      (select jsonb_agg(jsonb_build_array(id, importe, fecha, medio_pago_id, cuenta_id, canal, cliente_cuenta_id,
        sucursal_id, turno_id, propina, frena, en_revision) order by id) from ventas),
      (select jsonb_agg(jsonb_build_array(fecha, billetera_id, resultado) order by fecha, billetera_id, resultado)
        from desvios where fecha in (select fecha from dias)))::text));
$$;

-- «ventas» cuenta renglones pendientes (cada venta y cada anulación), no tickets; «asientos», solo días listos que lo generan.
create function public.consultar_alcance_lote_fudo(p_libro uuid, p_mes date, p_dias date[] default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver')) then
    raise no_data_found;
  end if;
  if p_mes is null or extract(day from p_mes) <> 1 then
    raise sqlstate 'FZ400' using message = 'mes: indicá un mes válido en formato AAAA-MM.';
  end if;
  return finperz_privado.analizar_dias_fudo(p_libro, p_mes, p_dias);
end;
$$;

-- 3. El lote del mes conserva su contrato y usa los mismos motivos.
create or replace function finperz_privado.analizar_resumen_ventas_fudo_lote(p_libro uuid, p_mes date)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_elegibles jsonb := '[]'::jsonb;
  v_observados jsonb := '[]'::jsonb;
  v_dia jsonb;
  v_observado boolean;
begin
  for v_dia in select jsonb_array_elements(finperz_privado.analizar_dias_fudo(p_libro, p_mes, null)->'dias') loop
    v_observado := not (v_dia->>'listo')::boolean;
    if v_observado then
      v_observados := v_observados || (v_dia->'fecha');
    else
      v_elegibles := v_elegibles || (v_dia->'fecha');
    end if;
  end loop;
  return jsonb_build_object('mes', to_char(p_mes, 'YYYY-MM'), 'elegibles', v_elegibles, 'observados', v_observados);
end;
$$;

-- 4. Confirmar los días elegidos: todos o ninguno, y solo lo que la persona vio.
create function finperz_privado.confirmar_lote_fudo(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_dias date[];
  v_mes date;
  v_fuera integer;
  v_alcance jsonb;
  v_dia date;
  v_analisis jsonb;
  v_resultados jsonb := '[]'::jsonb;
begin
  if (select actor_tipo from finperz_privado.contexto_actor()) is distinct from 'persona' then
    raise insufficient_privilege using constraint = 'resumen_lote_solo_persona',
      message = 'Confirmar los resúmenes de ventas en lote está reservado a una persona.';
  end if;
  select sujeto_id into v_sujeto from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_sujeto);

  select array_agg(d::date order by d::date), date_trunc('month', min(d::date)::timestamp)::date into v_dias, v_mes
    from jsonb_array_elements_text(p_datos->'dias') d;
  if coalesce(cardinality(v_dias), 0) not between 1 and 31 or exists (
    select 1 from unnest(v_dias) d group by d
    having count(*) > 1 or d is null or date_trunc('month', d::timestamp)::date <> v_mes
  ) then
    raise sqlstate 'FZ400' using message = 'dias: elegí entre 1 y 31 días del mismo mes, sin repetir.';
  end if;
  select count(*) into v_fuera from unnest(v_dias) d
    where not coalesce(p_datos->'dias_a_la_vista', '[]'::jsonb) ? d::text;
  if v_fuera > 0 and (p_datos->>'confirma_fuera_de_vista')::boolean is not true then
    raise sqlstate 'FZ409' using constraint = 'lote_fudo_fuera_de_vista',
      message = format('Elegiste %s que no están a la vista. Confirmá que también van; no se confirmó nada.',
        case when v_fuera = 1 then '1 día' else v_fuera || ' días' end);
  end if;

  -- Toma el libro (las importaciones esperan) y las ventas elegidas (nadie las corrige). Recién ahí recalcula.
  perform finperz_privado.exigir_periodo_abierto(p_libro, v_mes);
  perform 1 from public.propuestas
    where libro_id = p_libro and fecha = any(v_dias)
      and fudo_tipo in ('venta', 'anulacion') and asiento_id is null and not descartada
    order by fecha, importacion_id, linea for update;
  v_alcance := finperz_privado.analizar_dias_fudo(p_libro, v_mes, v_dias);
  foreach v_dia in array v_dias loop
    select d into v_analisis from jsonb_array_elements(v_alcance->'dias') d where d->>'fecha' = v_dia::text;
    if not found then
      raise sqlstate 'FZ409' using constraint = 'lote_fudo_dia_no_listo',
        message = format('El %s no tiene ventas pendientes: ya se confirmó o no hay nada cargado. No se confirmó ningún día.',
          to_char(v_dia, 'DD/MM/YYYY'));
    elsif not (v_analisis->>'listo')::boolean then
      raise sqlstate 'FZ409' using constraint = 'lote_fudo_dia_no_listo',
        message = format('El %s no está listo: %s. No se confirmó ningún día.', to_char(v_dia, 'DD/MM/YYYY'), (
          select string_agg(case m when 'medio_sin_asignar' then 'hay un medio de pago sin asignar'
            when 'propina_sin_revisar' then 'hay una propina sin revisar'
            when 'cliente_sin_elegir' then 'falta elegir un cliente de cuenta corriente'
            when 'venta_en_revision' then 'hay una venta en revisión'
            else 'hay un desvío con Mercado Pago' end, '; ' order by orden)
          from jsonb_array_elements_text(v_analisis->'motivos') with ordinality t(m, orden)));
    end if;
  end loop;
  if v_alcance->>'huella' is distinct from p_datos->>'huella_esperada' then
    raise sqlstate 'FZ409' using constraint = 'resumen_lote_cambio',
      message = 'El lote cambió mientras lo mirabas y no se confirmó nada. Revisá los datos y volvé a confirmar.';
  end if;

  foreach v_dia in array v_dias loop
    v_resultados := v_resultados || finperz_privado.confirmar_resumen_ventas_fudo(p_libro, v_dia);
  end loop;
  perform finperz_privado.auditar(v_sujeto, 'confirmar_lote_fudo', jsonb_build_object(
    'libro_id', p_libro, 'fechas', to_jsonb(v_dias), 'huella', v_alcance->'huella', 'conjunto', v_alcance->'conjunto',
    'dias_fuera_de_vista', v_fuera, 'confirma_fuera_de_vista', v_fuera > 0, 'asientos', v_resultados));
  return jsonb_build_object('libro_id', p_libro, 'mes', to_char(v_mes, 'YYYY-MM'), 'confirmados', cardinality(v_dias),
    'fechas', to_jsonb(v_dias), 'asientos', v_resultados);
end;
$$;

-- 5. La regla de propinas en el resumen de un día y en los controles del asistente; el comando nuevo en el despachador
-- (no entra en la lista de la IA).
do $migracion$
declare
  v_cambios text[][] := array[
    ['finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)', $a$    if coalesce(v_prop.fudo_propina, 0) > 0
       and coalesce((v_prop.fudo_detalle->>'propina_fudo_revisada')::boolean, false) is not true then$a$,
      $n$    if finperz_privado.propina_fudo_frena(v_prop) then$n$],
    ['finperz_privado.fallas_previas_dia_fudo(uuid,date)', $a$      or (coalesce(p.fudo_propina, 0) > 0
        and coalesce((p.fudo_detalle->>'propina_fudo_revisada')::boolean, false) is not true)$a$,
      $n$      or finperz_privado.propina_fudo_frena(p)$n$],
    ['public.ejecutar_comando(uuid,text,jsonb)', $a$    when 'confirmar_resumenes_ventas_fudo_lote' then$a$,
      $n$    when 'confirmar_lote_fudo' then
      respuesta := finperz_privado.confirmar_lote_fudo((p_datos->>'libro_id')::uuid, p_datos);
    when 'confirmar_resumenes_ventas_fudo_lote' then$n$]
  ];
  v_def text;
begin
  for i in 1 .. array_length(v_cambios, 1) loop
    v_def := pg_get_functiondef(v_cambios[i][1]::regprocedure);
    if length(v_def) - length(replace(v_def, v_cambios[i][2], '')) <> length(v_cambios[i][2]) then
      raise exception 'No se encontró el cambio esperado para %', v_cambios[i][1];
    end if;
    execute replace(v_def, v_cambios[i][2], v_cambios[i][3]);
  end loop;
end
$migracion$;

revoke all on function finperz_privado.propina_fudo_frena(public.propuestas),
  finperz_privado.analizar_dias_fudo(uuid, date, date[]), finperz_privado.confirmar_lote_fudo(uuid, jsonb),
  public.consultar_alcance_lote_fudo(uuid, date, date[])
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.consultar_alcance_lote_fudo(uuid, date, date[]) to authenticated;

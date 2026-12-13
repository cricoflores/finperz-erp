-- R1-F: la pantalla, la preparación y el bloqueo usan los mismos controles.
create function finperz_privado.cierre_usa_fudo(p_libro uuid, p_mes date)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.libros l join public.estructuras_negocio e on e.sujeto_id = l.sujeto_id
    where l.id = p_libro and e.estructura->>'punto_venta' = 'fudo'
  ) or exists (
    select 1 from public.propuestas p
    where p.libro_id = p_libro and p.fecha >= p_mes and p.fecha < p_mes + interval '1 month'
      and p.fudo_tipo in ('venta', 'anulacion', 'gasto', 'movimiento_caja', 'consumo_interno')
  );
$$;

create function finperz_privado.caja_cierre_fudo(p_libro uuid, p_mes date, p_fecha_arqueo date default null)
returns jsonb language sql stable set search_path = '' as $$
  with caja as (
    select c.id from public.cuentas c where c.libro_id = p_libro and c.rol = 'caja'
  ), renglones_libro as materialized (
    select a.fecha, a.numero, a.id as asiento_id, a.motivo, r.orden, a.tipo,
      r.debe - r.haber as importe
    from public.renglones r join public.asientos a on a.id = r.asiento_id
    where a.libro_id = p_libro and r.cuenta_id = (select id from caja)
      and a.fecha < p_mes + interval '1 month'
  ), apertura as (
    select coalesce(sum(importe), 0) as saldo
    from renglones_libro where fecha < p_mes or tipo = 'apertura'
  ), renglones_fudo as materialized (
    select p.fecha, i.nombre_archivo, p.linea, p.concepto, p.asiento_id,
      case when p.sentido = 'salida' or p.fudo_tipo = 'anulacion' then -p.importe else p.importe end as importe
    from public.propuestas p
    join public.importaciones i on i.id = p.importacion_id and i.libro_id = p_libro
    left join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p_libro
    where p.libro_id = p_libro and p.fecha >= p_mes and p.fecha < p_mes + interval '1 month'
      and (not p.descartada or p.motivo_descarte = 'neto_cero_del_dia')
      and (
        p.fudo_tipo = 'movimiento_caja'
        or (p.fudo_tipo = 'gasto' and coalesce(
          case p.fudo_detalle->>'de_caja' when 'true' then true when 'false' then false end,
          (case when p.medio_pago_id is null then i.cuenta_origen_id else m.cuenta_id end) = (select id from caja)
        ))
        or (p.fudo_tipo in ('venta', 'anulacion') and (
          case when p.asiento_id is not null or p.motivo_descarte = 'neto_cero_del_dia'
            then p.cuenta_origen_id else m.cuenta_id end
        ) = (select id from caja))
      )
  ), diario_libro as (
    select fecha, sum(importe) as neto from renglones_libro
    where fecha >= p_mes and tipo <> 'apertura' group by fecha
  ), diario_fudo as (
    select fecha, sum(importe) as neto from renglones_fudo group by fecha
  ), arqueos as (
    -- Un recuento posterior del mismo día sustituye al anterior.
    select distinct on (q.fecha) q.fecha, q.saldo_contado_centavos as saldo, q.diferencia_centavos,
      nullif(btrim(q.motivo), '') is not null as tiene_motivo
    from public.arqueos_caja q
    where q.libro_id = p_libro and q.fecha >= p_mes and q.fecha < p_mes + interval '1 month'
      and (p_fecha_arqueo is null or q.fecha < p_fecha_arqueo)
    order by q.fecha, q.registrado_en desc, q.id desc
  ), acumulado as (
    select d.fecha::date as fecha, q.saldo as arqueo, q.tiene_motivo, q.diferencia_centavos,
      max(q.fecha) filter (where q.tiene_motivo) over (order by d.fecha) as desde_arqueo,
      max(q.fecha) filter (where q.tiene_motivo) over (order by d.fecha rows between unbounded preceding and 1 preceding)
        as antes_del_arqueo,
      ap.saldo + sum(coalesce(l.neto, 0)) over (order by d.fecha) as libro,
      ap.saldo + sum(coalesce(f.neto, 0)) over (order by d.fecha) as fudo_acumulado
    from generate_series(
      p_mes::timestamp, coalesce(p_fecha_arqueo::timestamp, p_mes + interval '1 month - 1 day'), interval '1 day'
    ) d(fecha)
    cross join apertura ap
    left join diario_libro l on l.fecha = d.fecha::date
    left join diario_fudo f on f.fecha = d.fecha::date
    left join arqueos q on q.fecha = d.fecha::date
  ), saldos as (
    -- Un conteo sin motivo puede confirmar el saldo de Fudo, pero no cambiarlo.
    select hoy.fecha, hoy.libro, coalesce(hoy.tiene_motivo, false) as con_arqueo,
      case when ancla.fecha is null then hoy.fudo_acumulado
        else ancla.arqueo + hoy.fudo_acumulado - ancla.fudo_acumulado end as fudo,
      not hoy.tiene_motivo and (
        hoy.diferencia_centavos <> 0
        or hoy.arqueo <> hoy.fudo_acumulado + coalesce(anterior.arqueo - anterior.fudo_acumulado, 0)
      ) as falta_motivo
    from acumulado hoy
    left join acumulado ancla on ancla.fecha = hoy.desde_arqueo
    left join acumulado anterior on anterior.fecha = hoy.antes_del_arqueo
  ), primero as (
    select * from saldos where libro <> fudo order by fecha limit 1
  ), ultimo as (
    select * from saldos order by fecha desc limit 1
  )
  select jsonb_build_object(
    'estado', case when not exists (select 1 from caja) then 'esperando'
      when exists (select 1 from primero) then 'advertencia' else 'ok' end,
    'cuenta_id', (select id from caja),
    'libro_centavos', (select libro::text from ultimo),
    'fudo_centavos', (select fudo::text from ultimo),
    'diferencia_centavos', (select (libro - fudo)::text from ultimo),
    'fechas_sin_motivo', (select coalesce(jsonb_agg(fecha order by fecha), '[]') from saldos where falta_motivo),
    'primer_dia', (select jsonb_build_object(
      'fecha', fecha::text, 'libro_centavos', libro::text, 'fudo_centavos', fudo::text,
      'con_arqueo', con_arqueo, 'diferencia_centavos', (libro - fudo)::text,
      'renglones_fudo', (select coalesce(jsonb_agg(jsonb_build_object(
        'archivo', f.nombre_archivo, 'linea', f.linea, 'concepto', f.concepto,
        'importe_centavos', f.importe::text, 'asiento_id', f.asiento_id
      ) order by f.nombre_archivo, f.linea), '[]') from renglones_fudo f where f.fecha = primero.fecha),
      'renglones_libro', (select coalesce(jsonb_agg(jsonb_build_object(
        'asiento_id', l.asiento_id, 'numero', l.numero, 'motivo', l.motivo, 'importe_centavos', l.importe::text
      ) order by l.numero, l.orden), '[]') from renglones_libro l where l.fecha = primero.fecha and l.tipo <> 'apertura')
    ) from primero)
  );
$$;

create function finperz_privado.control_cierre_fudo(p_libro uuid, p_mes date, p_control text)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_hasta date := (p_mes + interval '1 month')::date;
  v_libro_ventas numeric;
  v_fudo_ventas numeric;
  v_medios text[];
  v_pendientes integer;
  v_costos integer;
  v_arqueos_faltantes jsonb;
begin
  case p_control
    when 'caja' then
      return finperz_privado.caja_cierre_fudo(p_libro, p_mes) - 'fechas_sin_motivo';
    when 'ventas' then
      select coalesce(sum(r.haber - r.debe), 0) into v_libro_ventas
      from public.renglones r
      join public.asientos a on a.id = r.asiento_id
      join public.cuentas c on c.id = r.cuenta_id and c.libro_id = p_libro
      where a.libro_id = p_libro and a.fecha >= p_mes and a.fecha < v_hasta
        and c.rol in ('ventas_salon', 'ventas_delivery') and a.tipo <> 'apertura';

      select coalesce(sum(case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -p.importe else p.importe end), 0),
        coalesce(array_agg(distinct coalesce(m.nombre, 'Sin medio de pago') order by coalesce(m.nombre, 'Sin medio de pago'))
          filter (where (m.id is null or m.estado = 'pendiente') and not p.descartada), '{}')
      into v_fudo_ventas, v_medios
      from public.propuestas p
      left join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p_libro
      where p.libro_id = p_libro and p.fecha >= p_mes and p.fecha < v_hasta
        and p.fudo_tipo in ('venta', 'anulacion')
        and (not p.descartada or p.motivo_descarte = 'neto_cero_del_dia');

      return jsonb_build_object(
        'estado', case when cardinality(v_medios) > 0 then 'esperando'
          when v_libro_ventas <> v_fudo_ventas then 'advertencia' else 'ok' end,
        'libro_centavos', v_libro_ventas::text, 'fudo_centavos', v_fudo_ventas::text,
        'diferencia_centavos', (v_libro_ventas - v_fudo_ventas)::text, 'medios_pendientes', v_medios);
    when 'bandeja' then
      select count(*) into v_pendientes from public.propuestas p
      where p.libro_id = p_libro and p.fecha >= p_mes and p.fecha < v_hasta
        and p.asiento_id is null and not p.descartada;
      select count(*) into v_costos from public.costos_fudo_pendientes c
      where c.libro_id = p_libro and c.fecha >= p_mes and c.fecha < v_hasta;
      return jsonb_build_object(
        'estado', case when v_pendientes > 0 or v_costos > 0 then 'esperando' else 'ok' end,
        'propuestas', v_pendientes, 'costos', v_costos);
    when 'arqueos' then
      v_arqueos_faltantes := finperz_privado.caja_cierre_fudo(p_libro, p_mes)->'fechas_sin_motivo';
      return jsonb_build_object(
        'estado', case when jsonb_array_length(v_arqueos_faltantes) > 0 then 'advertencia' else 'ok' end,
        'fechas_sin_motivo', v_arqueos_faltantes);
    else raise invalid_parameter_value;
  end case;
end;
$$;

create function public.consultar_control_cierre_fudo(p_libro uuid, p_mes date, p_control text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_libro public.libros;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  if p_mes is null or p_mes < date_trunc('month', v_libro.fecha_arranque::timestamp)::date or extract(day from p_mes) <> 1 then
    raise sqlstate 'FZ400' using message = 'Elegí un mes desde el inicio del libro.';
  end if;
  return finperz_privado.control_cierre_fudo(p_libro, p_mes, p_control);
end;
$$;

create function finperz_privado.exigir_controles_cierre_fudo(p_libro uuid, p_mes date)
returns void language plpgsql stable set search_path = '' as $$
declare
  v_control text;
  v_faltan text[] := '{}';
begin
  for v_control in select unnest(array['caja', 'ventas', 'bandeja', 'arqueos']) loop
    if finperz_privado.control_cierre_fudo(p_libro, p_mes, v_control)->>'estado' is distinct from 'ok' then
      v_faltan := array_append(v_faltan, v_control);
    end if;
  end loop;
  if cardinality(v_faltan) > 0 then
    raise sqlstate 'FZ409' using constraint = 'cierre_fudo_controles',
      message = format('Todavía no se puede cerrar: revisá %s.', array_to_string(v_faltan, ', '));
  end if;
end;
$$;

create or replace function finperz_privado.preparar_cierre(p_libro uuid, p_mes date, p_resultado text, p_actor_tipo text, p_canal text)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_periodo public.periodos;
  v_es_fudo boolean;
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  if not (public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas')
      or public.tiene_permiso(v_libro.sujeto_id, 'aprobar_cierre')) then
    raise insufficient_privilege;
  end if;
  if p_mes is null or p_mes < date_trunc('month', v_libro.fecha_arranque::timestamp)::date or extract(day from p_mes) <> 1 then
    raise sqlstate 'FZ400' using message = 'Elegí un mes desde el inicio del libro.';
  end if;
  select * into v_periodo from public.periodos where libro_id = p_libro and mes = p_mes;
  v_es_fudo := finperz_privado.cierre_usa_fudo(p_libro, p_mes);
  if v_periodo.id is not null and (not v_es_fudo or v_periodo.aprobado_por is not null) then
    raise sqlstate 'FZ409' using message = 'El período ya tiene un pedido de cierre.';
  end if;

  if v_es_fudo then
    perform finperz_privado.exigir_controles_cierre_fudo(p_libro, p_mes);
    p_resultado := 'ok';
    if v_periodo.resultado_control = 'ok' then return v_periodo.id; end if;
  end if;

  insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal)
  values (p_libro, p_mes, p_resultado, auth.uid(), p_actor_tipo, p_canal)
  on conflict (libro_id, mes) do update set
    resultado_control = excluded.resultado_control, preparado_por = excluded.preparado_por,
    preparado_en = excluded.preparado_en, preparado_actor_tipo = excluded.preparado_actor_tipo, preparado_canal = excluded.preparado_canal
  returning * into v_periodo;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'preparar_cierre',
    jsonb_build_object('periodo_id', v_periodo.id, 'libro_id', p_libro, 'mes', p_mes)
      || case when v_es_fudo then jsonb_build_object('controles_fudo', p_resultado)
        else jsonb_build_object('control_de_ejemplo', p_resultado) end);
  return v_periodo.id;
end;
$$;

-- Serializar la importación con la aprobación antes de leer los períodos.
-- Conservar el importador anterior y sus validaciones de formato, permisos e idempotencia.
alter function finperz_privado.importar_fudo(uuid, jsonb) rename to importar_fudo_en_libro_bloqueado;

create function finperz_privado.importar_fudo(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
begin
  select sujeto_id into v_sujeto from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_sujeto);
  perform 1 from public.libros where id = p_libro for no key update;
  return finperz_privado.importar_fudo_en_libro_bloqueado(p_libro, p_datos);
end;
$$;

-- El comando de arqueo ya toma el bloqueo del libro al exigir un período abierto.
-- Comparar también con Fudo antes de aceptar un conteo, incluso si coincide con el libro.
create function finperz_privado.exigir_motivo_arqueo_fudo()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_mes date := date_trunc('month', new.fecha::timestamp)::date;
  v_esperado numeric;
begin
  if length(btrim(coalesce(new.motivo, ''))) between 1 and 300
    or not finperz_privado.cierre_usa_fudo(new.libro_id, v_mes) then
    return new;
  end if;
  v_esperado := (finperz_privado.caja_cierre_fudo(new.libro_id, v_mes, new.fecha)->>'fudo_centavos')::numeric;
  if new.saldo_contado_centavos <> v_esperado then
    raise sqlstate 'FZ400' using
      constraint = 'arqueo_caja_motivo_obligatorio',
      message = 'motivo: toda diferencia de arqueo de caja contra Fudo exige un motivo (hasta 300 caracteres).';
  end if;
  return new;
end;
$$;

create trigger arqueos_caja_motivo_fudo before insert on public.arqueos_caja
  for each row execute function finperz_privado.exigir_motivo_arqueo_fudo();

-- Recalcular dentro del bloqueo evita aprobar un pedido que dejó de cuadrar.
create function finperz_privado.validar_bloqueo_cierre_fudo()
returns trigger language plpgsql set search_path = '' as $$
begin
  if finperz_privado.cierre_usa_fudo(new.libro_id, new.mes) then
    perform finperz_privado.exigir_controles_cierre_fudo(new.libro_id, new.mes);
  end if;
  return new;
end;
$$;

create trigger periodos_controles_fudo before update of aprobado_por on public.periodos
  for each row when (old.aprobado_por is null and new.aprobado_por is not null)
  execute function finperz_privado.validar_bloqueo_cierre_fudo();

revoke all on function
  finperz_privado.cierre_usa_fudo(uuid, date),
  finperz_privado.caja_cierre_fudo(uuid, date, date),
  finperz_privado.importar_fudo(uuid, jsonb),
  finperz_privado.importar_fudo_en_libro_bloqueado(uuid, jsonb),
  finperz_privado.exigir_motivo_arqueo_fudo(),
  finperz_privado.control_cierre_fudo(uuid, date, text),
  finperz_privado.exigir_controles_cierre_fudo(uuid, date),
  finperz_privado.validar_bloqueo_cierre_fudo(),
  public.consultar_control_cierre_fudo(uuid, date, text)
from public, anon, authenticated, service_role;
grant execute on function public.consultar_control_cierre_fudo(uuid, date, text) to authenticated;

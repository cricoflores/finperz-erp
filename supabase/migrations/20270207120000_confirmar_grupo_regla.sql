-- #483: confirmar juntos los movimientos de Fudo que tomaron la cuenta de una misma regla. Todo o nada, y solo una persona.

-- Única definición de qué pendientes van «Por regla» y cuáles de esos todavía no se pueden confirmar.
-- Lo que no está acá (propinas, salidas a personas, clientes y proveedores, stock directo, corregidas a mano) va «De a uno».
create function finperz_privado.propuestas_grupos_regla(p_libro uuid)
returns table (id uuid, regla_id uuid, contrapartida_id uuid, sentido text, motivo_bloqueo text)
language sql stable set search_path = '' as $$
  select p.id, p.regla_id, p.contrapartida_id, p.sentido, case
    when exists (select 1 from public.periodos pe where pe.libro_id = p.libro_id and pe.aprobado_por is not null
      and pe.mes = date_trunc('month', p.fecha::timestamp)::date)
      then format('El período %s está cerrado. Para corregir, registrá una reversa en un mes abierto.', to_char(p.fecha, 'MM/YYYY'))
    when p.fecha < l.fecha_arranque then 'La fecha es anterior al inicio del libro.'
    when p.sucursal_id is null and not p.comun_confirmado and c.tipo in ('ingreso', 'egreso')
      and (select count(*) from public.sucursales s where s.libro_id = p_libro and s.activa) >= 2 then 'Falta elegir la sucursal.'
    when p.turno_id is null and c.tipo in ('ingreso', 'egreso')
      and (select count(*) from public.turnos t where t.libro_id = p_libro and t.activa) >= 2 then 'Falta elegir el turno.'
    when mp.estado = 'pendiente' then 'Falta asignar el medio de pago.'
    when o.id = c.id then 'La cuenta contable es la misma que la del medio de pago.'
    when not (o.activa and c.activa) then format('La cuenta %s está desactivada.', case when c.activa then o.codigo else c.codigo end)
    when not (o.imputable and c.imputable) then format('La cuenta %s ya no recibe movimientos.', case when c.imputable then o.codigo else c.codigo end)
    when o.moneda <> l.moneda_base or c.moneda <> l.moneda_base
      then format('La cuenta %s es de otra moneda.', case when c.moneda = l.moneda_base then o.codigo else c.codigo end)
    end
  from public.propuestas p
    join public.libros l on l.id = p.libro_id
    join public.cuentas c on c.id = p.contrapartida_id
    join public.cuentas o on o.id = p.cuenta_origen_id
    left join public.medios_pago mp on mp.id = p.medio_pago_id
  where p.libro_id = p_libro and p.asiento_id is null and not p.descartada
    and p.fudo_tipo in ('gasto', 'movimiento_caja') and p.regla_id is not null and p.corregida_por is null
    -- Propinas.
    and c.rol is distinct from 'propinas'
    and not (p.fudo_tipo = 'movimiento_caja' and p.sentido = 'salida' and finperz_privado.normalizar_texto_mp(
      coalesce(nullif(btrim(p.fudo_detalle->>'comentario'), ''), p.concepto)) like '%propina%')
    -- Movimientos de una persona: retiros, socios, capital y sueldos. Una subcuenta hecha a mano no tiene rol: vale el de sus madres.
    and num_nonnulls(p.socio_id, p.beneficiario_retiro_id, p.clasificacion_retiro) = 0
    and num_nonnulls(c.socio_id, c.beneficiario_retiro_id) = 0
    and p.contrapartida_id <> all (array(
      with recursive de_personas as (
        select m.id from public.cuentas m where m.libro_id = p_libro and m.rol in ('retiros_titular', 'cuentas_particulares', 'socios',
          'deudas_socios', 'capital', 'anticipos_utilidades', 'utilidades_a_pagar', 'adelantos_personal', 'sueldos_y_jornales', 'sueldos_a_pagar')
        union select h.id from public.cuentas h join de_personas m on h.padre_id = m.id where h.libro_id = p_libro
      ) select d.id from de_personas d))
    -- Clientes y proveedores.
    and p.cliente_cuenta_id is null
    and (c.tipo_cuenta is null or c.tipo_cuenta not in ('cc_clientes', 'proveedores'))
    and mp.tipo_destino is distinct from 'cuenta_corriente_clientes'
    -- Una cuenta de stock no recibe gastos; su cuenta de compras entra normal.
    and p.contrapartida_id <> all (array(select s.id from public.cuentas s where s.libro_id = p_libro and finperz_privado.es_cuenta_stock(s.id)))
$$;

-- Un grupo por regla, cuenta y sentido: nunca suma entradas con salidas. La huella cubre todo lo confirmable, no solo lo visible.
create function finperz_privado.grupos_regla(p_libro uuid)
returns table (regla_id uuid, contrapartida_id uuid, sentido text, ultima date, grupo jsonb)
language sql stable set search_path = '' as $$
  select x.regla_id, x.contrapartida_id, x.sentido, x.ultima, x.datos || jsonb_build_object(
    'regla_id', x.regla_id, 'contrapartida_id', x.contrapartida_id, 'sentido', x.sentido,
    'regla_campo', r.campo, 'regla_patron', r.patron, 'regla_activa', r.activa, 'regla_tiene_dos_sentidos',
    min(x.sentido) over (partition by x.regla_id) <> max(x.sentido) over (partition by x.regla_id),
    'cuenta_codigo', c.codigo, 'cuenta_nombre', c.nombre)
  from (
    select g.regla_id, g.contrapartida_id, g.sentido, max(p.fecha) as ultima, jsonb_build_object(
      'total_cantidad', count(*), 'total_centavos', sum(p.importe)::text,
      'confirmables_cantidad', count(*) filter (where g.motivo_bloqueo is null),
      'confirmables_centavos', coalesce(sum(p.importe) filter (where g.motivo_bloqueo is null), 0)::text,
      'excluidos_cantidad', count(g.motivo_bloqueo),
      'huella_grupo', encode(sha256(convert_to(coalesce(string_agg(concat_ws('|', p.id, p.regla_id, p.contrapartida_id, p.cuenta_origen_id,
        p.importe, p.fecha, p.sentido, coalesce(p.sucursal_id::text, '-'), coalesce(p.turno_id::text, '-'), p.comun_confirmado,
        coalesce(p.corregida_por::text, '-')), E'\n' order by p.id) filter (where g.motivo_bloqueo is null), ''), 'UTF8')), 'hex')) as datos
    from finperz_privado.propuestas_grupos_regla(p_libro) g join public.propuestas p on p.id = g.id
    group by g.regla_id, g.contrapartida_id, g.sentido
  ) x join public.reglas r on r.id = x.regla_id join public.cuentas c on c.id = x.contrapartida_id
$$;

-- La tanda que se muestra: hasta 50 confirmables, los más nuevos primero y los destildados (p_pospuestos) al final para que la siguiente
-- muestre otros. La usan el detalle y la confirmación: con la misma huella y los mismos destildados da siempre la misma.
create function finperz_privado.tanda_grupo_regla(p_libro uuid, p_regla uuid, p_contrapartida uuid, p_sentido text, p_pospuestos uuid[])
returns table (id uuid, orden bigint)
language sql stable set search_path = '' as $$
  select p.id, row_number() over (order by coalesce(p.id = any(p_pospuestos), false), p.fecha desc, p.importacion_id desc, p.linea desc, p.id) as orden
  from finperz_privado.propuestas_grupos_regla(p_libro) g join public.propuestas p on p.id = g.id
  where g.regla_id = p_regla and g.contrapartida_id = p_contrapartida and g.sentido = p_sentido and g.motivo_bloqueo is null
  order by orden limit 50
$$;

-- Lo que ya se muestra «Por regla», para no repetirlo «De a uno».
create function public.propuestas_en_grupos_regla(p_libro uuid)
returns setof uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver')) then raise no_data_found; end if;
  return query select g.id from finperz_privado.propuestas_grupos_regla(p_libro) g;
end;
$$;

create function public.listar_grupos_regla(p_libro uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver')) then raise no_data_found; end if;
  return (select coalesce(jsonb_agg(g.grupo order by g.ultima desc, g.regla_id, g.contrapartida_id, g.sentido), '[]')
    from finperz_privado.grupos_regla(p_libro) g);
end;
$$;

create function public.detalle_grupo_regla(p_libro uuid, p_regla uuid, p_contrapartida uuid, p_sentido text, p_pospuestos uuid[] default '{}')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_grupo jsonb;
begin
  if not exists (select 1 from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver')) then raise no_data_found; end if;
  if cardinality(p_pospuestos) > 500 then
    raise sqlstate 'FZ400' using message = 'pospuestos: se admiten hasta 500 movimientos.';
  end if;
  select g.grupo into v_grupo from finperz_privado.grupos_regla(p_libro) g
    where g.regla_id = p_regla and g.contrapartida_id = p_contrapartida and g.sentido = p_sentido;
  if not found then raise no_data_found; end if;
  return v_grupo || jsonb_build_object(
    'confirmables_total', v_grupo->'confirmables_cantidad',
    'confirmables', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'fecha', p.fecha, 'comentario', p.fudo_detalle->>'comentario',
        'concepto', p.concepto, 'cuenta_origen_nombre', o.nombre, 'importe_centavos', p.importe::text) order by t.orden), '[]')
      from finperz_privado.tanda_grupo_regla(p_libro, p_regla, p_contrapartida, p_sentido, p_pospuestos) t
        join public.propuestas p on p.id = t.id join public.cuentas o on o.id = p.cuenta_origen_id),
    'excluidos', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'fecha', p.fecha, 'comentario', p.fudo_detalle->>'comentario',
        'importe_centavos', p.importe::text, 'motivo', g.motivo_bloqueo) order by p.fecha desc, p.importacion_id desc, p.linea desc, p.id), '[]')
      from finperz_privado.propuestas_grupos_regla(p_libro) g join public.propuestas p on p.id = g.id
      where g.regla_id = p_regla and g.contrapartida_id = p_contrapartida and g.sentido = p_sentido and g.motivo_bloqueo is not null));
end;
$$;

create function finperz_privado.confirmar_grupo_regla(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_ids uuid[]; v_pospuestos uuid[] := '{}'; v_total numeric; v_asientos jsonb; v_respuesta jsonb;
  v_regla uuid; v_cuenta uuid; v_sentido text := p_datos->>'sentido';
begin
  perform finperz_privado.exigir_persona_regla();
  if num_nulls(p_datos->>'libro_id', p_datos->>'regla_id', p_datos->>'contrapartida_id') > 0
    or v_sentido is null or v_sentido not in ('entrada', 'salida') or coalesce(p_datos->>'huella_grupo', '') = '' then
    raise sqlstate 'FZ400' using message = 'Indicá el libro, la regla, la cuenta, el sentido y la huella del grupo.';
  end if;
  if jsonb_typeof(p_datos->'propuestas_ids') is distinct from 'array' then
    raise sqlstate 'FZ400' using message = 'propuestas_ids: elegí entre 1 y 50 movimientos.';
  end if;
  if jsonb_array_length(p_datos->'propuestas_ids') not between 1 and 50 then
    raise sqlstate 'FZ400' using message = 'propuestas_ids: elegí entre 1 y 50 movimientos.';
  end if;
  v_ids := array(select distinct valor::uuid from jsonb_array_elements_text(p_datos->'propuestas_ids') valor where valor is not null);
  if cardinality(v_ids) <> jsonb_array_length(p_datos->'propuestas_ids') then
    raise sqlstate 'FZ400' using message = 'propuestas_ids: elegí entre 1 y 50 movimientos, sin repetir.';
  end if;
  if p_datos->>'pospuestos' is not null then
    if jsonb_typeof(p_datos->'pospuestos') <> 'array' then raise sqlstate 'FZ400' using message = 'pospuestos: tiene que ser una lista.'; end if;
    if jsonb_array_length(p_datos->'pospuestos') > 500 then
      raise sqlstate 'FZ400' using message = 'pospuestos: se admiten hasta 500 movimientos.';
    end if;
    v_pospuestos := array(select valor::uuid from jsonb_array_elements_text(p_datos->'pospuestos') valor);
  end if;
  v_regla := (p_datos->>'regla_id')::uuid;
  v_cuenta := (p_datos->>'contrapartida_id')::uuid;

  -- Mismo orden que aplicar_regla_pendientes: libro, regla, cuentas y propuestas.
  select * into v_libro from public.libros where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  perform 1 from public.reglas where id = v_regla and libro_id = v_libro.id for share;
  if not found then raise no_data_found; end if;
  perform 1 from public.cuentas where libro_id = v_libro.id and (id = v_cuenta or id in (select p.cuenta_origen_id from public.propuestas p
    where p.libro_id = v_libro.id and p.regla_id = v_regla and p.asiento_id is null)) order by id for share;
  perform 1 from public.propuestas where libro_id = v_libro.id and (id = any(v_ids)
    or (regla_id = v_regla and contrapartida_id = v_cuenta and sentido = v_sentido and asiento_id is null)) order by id for update;

  -- Con todo tomado se vuelve a mirar: tiene que ser exactamente el grupo que vio la persona.
  if (select g.grupo->>'huella_grupo' from finperz_privado.grupos_regla(v_libro.id) g
      where g.regla_id = v_regla and g.contrapartida_id = v_cuenta and g.sentido = v_sentido) is distinct from p_datos->>'huella_grupo' then
    raise sqlstate 'FZ409' using constraint = 'grupo_regla_cambio',
      message = 'El grupo cambió mientras lo mirabas. No se confirmó ninguno.';
  end if;
  if (select count(*) from finperz_privado.propuestas_grupos_regla(v_libro.id) g where g.id = any(v_ids) and g.motivo_bloqueo is null
      and g.regla_id = v_regla and g.contrapartida_id = v_cuenta and g.sentido = v_sentido) <> cardinality(v_ids) then
    raise sqlstate 'FZ409' using constraint = 'grupo_regla_no_confirmable',
      message = 'Alguno de los movimientos elegidos no se puede confirmar con este grupo. No se confirmó ninguno.';
  end if;

  -- Solo lo que estuvo a la vista: la misma tanda de 50 que devolvió el detalle.
  if (select count(*) from finperz_privado.tanda_grupo_regla(v_libro.id, v_regla, v_cuenta, v_sentido, v_pospuestos) t
      where t.id = any(v_ids)) <> cardinality(v_ids) then
    raise sqlstate 'FZ409' using constraint = 'grupo_regla_fuera_de_tanda',
      message = 'Alguno de los movimientos elegidos no estaba entre los que se mostraron. No se confirmó ninguno.';
  end if;

  select sum(importe) into v_total from public.propuestas where id = any(v_ids);
  v_asientos := finperz_privado.confirmar_propuestas(v_libro.id, to_jsonb(v_ids))->'asientos';
  v_respuesta := jsonb_build_object('regla_id', v_regla, 'contrapartida_id', v_cuenta, 'sentido', v_sentido,
    'confirmadas', cardinality(v_ids), 'total_centavos', v_total::text, 'asientos', v_asientos);
  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_grupo_regla', v_respuesta || jsonb_build_object('libro_id', v_libro.id));
  return v_respuesta;
end;
$$;

revoke all on function finperz_privado.propuestas_grupos_regla(uuid), finperz_privado.grupos_regla(uuid), finperz_privado.confirmar_grupo_regla(jsonb),
  finperz_privado.tanda_grupo_regla(uuid, uuid, uuid, text, uuid[]), public.propuestas_en_grupos_regla(uuid),
  public.listar_grupos_regla(uuid), public.detalle_grupo_regla(uuid, uuid, uuid, text, uuid[])
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.listar_grupos_regla(uuid), public.propuestas_en_grupos_regla(uuid), public.detalle_grupo_regla(uuid, uuid, uuid, text, uuid[]) to authenticated;

-- Agregados sobre funciones compartidas: cada texto buscado tiene que estar una sola vez; el resto queda igual.
do $p$
declare v_funcion regprocedure; v_def text; v_ancla text; v_nuevo text;
begin
  for v_funcion, v_ancla, v_nuevo in values
    -- El libro va antes que las propuestas, como en el resto de las operaciones: sin esto se cruzaban y Postgres cortaba una (40P01).
    ('finperz_privado.confirmar_propuestas(uuid,jsonb)'::regprocedure,
      $a$select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');$a$,
      $b$select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;$b$),
    ('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure, $a$    if p_operacion = 'aplicar_regla_pendientes' then
$a$, $b$    if p_operacion = 'confirmar_grupo_regla' then
      perform finperz_privado.exigir_persona_regla();
      select * into v_libro from public.libros where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver');
      if not found then raise no_data_found; end if;
      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
    end if;
    if p_operacion = 'aplicar_regla_pendientes' then
$b$),
    ('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure, $a$    when 'aplicar_regla_pendientes' then respuesta$a$,
      $b$    when 'confirmar_grupo_regla' then respuesta := finperz_privado.confirmar_grupo_regla(p_datos);
    when 'aplicar_regla_pendientes' then respuesta$b$)
  loop
    v_def := pg_get_functiondef(v_funcion);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception 'Falta el ancla única en %: %', v_funcion, v_ancla;
    end if;
    execute replace(v_def, v_ancla, v_nuevo);
  end loop;
end;
$p$;

-- #464: al enseñar una regla se puede aplicar a lo que ya está pendiente, sin confirmar nada.
-- Un solo criterio para los importadores, la vista previa y la aplicación. Va en public porque analizar_planilla corre con
-- el rol de la persona. Sin «set search_path» a propósito: Postgres la integra a la consulta y no paga una llamada por fila y regla.
create function public.coincide_regla(p_campo text, p_sentido_regla text, p_patron text, p_concepto text, p_sentido text, p_detalle jsonb)
returns boolean language sql immutable parallel safe as $$
  select (p_sentido_regla is null or p_sentido_regla = p_sentido) and case p_campo
    when 'concepto' then position(p_patron in pg_catalog.lower(p_concepto)) > 0
    when 'proveedor' then p_patron = pg_catalog.lower(pg_catalog.btrim(p_detalle->>'proveedor'))
    when 'comentario' then position(p_patron in pg_catalog.lower(p_detalle->>'comentario')) > 0
    else false end
$$;
revoke all on function public.coincide_regla(text, text, text, text, text, jsonb) from public, anon, service_role;
grant execute on function public.coincide_regla(text, text, text, text, text, jsonb) to authenticated;

-- La validación al enseñar usa el mismo cuerpo. Compara contra el propio renglón, así que el sentido coincide siempre.
create or replace function finperz_privado.coincide_regla(p_campo text, p_patron text, p_concepto text, p_detalle jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select public.coincide_regla(p_campo, '', p_patron, p_concepto, '', p_detalle)
$$;

-- Pendientes que alcanza una regla. «elegible» es lo que cambia; lo corregido a mano solo se cuenta.
-- Quedan afuera los archivos que no usan reglas al importar (Mercado Pago, ventas), las salidas a personas y las propinas.
create function finperz_privado.pendientes_de_regla(p_regla uuid)
returns table (id uuid, contrapartida_id uuid, regla_id uuid, elegible boolean)
language sql stable set search_path = '' as $$
  select p.id, p.contrapartida_id, p.regla_id, p.corregida_por is null
  from public.reglas r
    join public.cuentas c on c.id = r.contrapartida_id and c.libro_id = r.libro_id
    join public.propuestas p on p.libro_id = r.libro_id
    join public.importaciones i on i.id = p.importacion_id
  where r.id = p_regla and r.activa and p.asiento_id is null and not p.descartada
    and i.formato in ('csv_generico', 'planilla_generica', 'fudo_gastos', 'fudo_movimientos_caja')
    and (p.fudo_tipo is null or p.fudo_tipo in ('gasto', 'movimiento_caja'))
    and public.coincide_regla(r.campo, r.sentido, r.patron, p.concepto, p.sentido, p.fudo_detalle)
    and p.cuenta_origen_id <> r.contrapartida_id
    and (p.corregida_por is not null or p.regla_id is distinct from r.id or p.contrapartida_id is distinct from r.contrapartida_id)
    and (not p.comun_confirmado or c.rol is not distinct from 'cmv')
    and not exists (select 1 from public.periodos pe where pe.libro_id = p.libro_id and pe.aprobado_por is not null
      and pe.mes = date_trunc('month', p.fecha::timestamp)::date)
    and not (p.fudo_tipo is not distinct from 'movimiento_caja' and p.sentido = 'salida' and finperz_privado.normalizar_texto_mp(
      coalesce(nullif(btrim(p.fudo_detalle->>'comentario'), ''), p.concepto)) like '%propina%')
$$;

-- Ver la muestra y aplicar son de una persona en la app o la API: ni agentes, ni MCP, ni credenciales, ni procesos.
create function finperz_privado.exigir_persona_regla()
returns void language plpgsql stable set search_path = '' as $$
begin
  if (select actor_tipo <> 'persona' or canal not in ('app', 'api') from finperz_privado.contexto_actor())
    or auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege using constraint = 'regla_pendientes_solo_persona',
      message = 'Solo una persona puede ver o aplicar una regla sobre los pendientes.';
  end if;
end;
$$;

-- p_ensenada es la propuesta con la que se enseñó la regla: no cuenta como corregida a mano que quedó afuera.
create function public.previsualizar_aplicacion_regla(p_regla uuid, p_ensenada uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform finperz_privado.exigir_persona_regla();
  if not exists (select 1 from public.reglas r join public.libros l on l.id = r.libro_id
    where r.id = p_regla and public.tiene_permiso(l.sujeto_id, 'ver') and public.tiene_permiso(l.sujeto_id, 'confirmar_propuestas')) then
    raise no_data_found;
  end if;
  return (
    with alcance as materialized (select * from finperz_privado.pendientes_de_regla(p_regla))
    select jsonb_build_object(
      'cantidad', count(*) filter (where a.elegible),
      'omitidas_corregidas', count(*) filter (where not a.elegible and a.id is distinct from p_ensenada),
      'huella_pendientes', encode(sha256(convert_to(coalesce(string_agg(concat_ws('|', a.id,
        coalesce(a.contrapartida_id::text, '-'), coalesce(a.regla_id::text, '-')), E'\n' order by a.id) filter (where a.elegible), ''), 'UTF8')), 'hex'),
      'muestra', (select coalesce(jsonb_agg(to_jsonb(m)), '[]') from (
        select p.id, p.fecha, p.concepto, p.sentido, p.importe::text as importe, p.contrapartida_id, c.codigo as cuenta_codigo, c.nombre as cuenta_nombre
        from alcance x join public.propuestas p on p.id = x.id left join public.cuentas c on c.id = p.contrapartida_id
        where x.elegible order by p.fecha desc, p.id limit 20) m))
    from alcance a);
end;
$$;

create function finperz_privado.aplicar_regla_pendientes(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_regla public.reglas;
  v_ids uuid[]; v_antes jsonb;
begin
  perform finperz_privado.exigir_persona_regla();
  -- El libro va primero: ordena esto con las importaciones, los cierres y las otras correcciones de reglas.
  select * into v_libro from public.libros where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_regla from public.reglas where id = (p_datos->>'regla_id')::uuid and libro_id = v_libro.id for share;
  if not found then raise no_data_found; end if;
  if not v_regla.activa then
    raise sqlstate 'FZ409' using message = 'La regla ya no está activa. No se cambió ningún pendiente.';
  end if;
  perform 1 from public.cuentas where id = v_regla.contrapartida_id for share;
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_regla.contrapartida_id) then
    raise sqlstate 'FZ409' using message = 'La cuenta de la regla ya no se puede usar. No se cambió ningún pendiente.';
  end if;

  perform 1 from public.propuestas where id in (select a.id from finperz_privado.pendientes_de_regla(v_regla.id) a where a.elegible)
    order by id for update;
  -- Con las filas ya tomadas, se vuelve a mirar: tiene que ser exactamente lo que vio la persona.
  if public.previsualizar_aplicacion_regla(v_regla.id)->>'huella_pendientes' is distinct from p_datos->>'huella_pendientes' then
    raise sqlstate 'FZ409' using constraint = 'regla_pendientes_cambiaron',
      message = 'La Bandeja cambió mientras la mirabas. No se cambió ningún pendiente.';
  end if;
  select coalesce(array_agg(a.id), '{}'), coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'contrapartida_id', a.contrapartida_id,
      'regla_id', a.regla_id) order by a.id), '[]')
    into v_ids, v_antes from finperz_privado.pendientes_de_regla(v_regla.id) a where a.elegible;
  update public.propuestas set contrapartida_id = v_regla.contrapartida_id, regla_id = v_regla.id where id = any(v_ids);
  perform finperz_privado.auditar(v_libro.sujeto_id, 'aplicar_regla_pendientes', jsonb_build_object('libro_id', v_libro.id,
    'regla_id', v_regla.id, 'contrapartida_id', v_regla.contrapartida_id, 'antes', v_antes));
  return jsonb_build_object('regla_id', v_regla.id, 'aplicadas', cardinality(v_ids));
end;
$$;
revoke all on function finperz_privado.exigir_persona_regla(), finperz_privado.pendientes_de_regla(uuid), finperz_privado.aplicar_regla_pendientes(jsonb),
  public.previsualizar_aplicacion_regla(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.previsualizar_aplicacion_regla(uuid, uuid) to authenticated;

-- Agregados sobre funciones compartidas: cada texto buscado tiene que estar una sola vez; el resto queda igual.
do $p$
declare v_funcion regprocedure; v_def text; v_ancla text; v_nuevo text;
begin
  for v_funcion, v_ancla, v_nuevo in values
    ('finperz_privado.importar_csv(uuid,jsonb)'::regprocedure, $a$position(r.patron in lower(v_fila.concepto)) > 0$a$,
      $b$public.coincide_regla(r.campo, r.sentido, r.patron, v_fila.concepto, v_fila.sentido, null)$b$),
    ('public.analizar_planilla(uuid,jsonb,integer[])'::regprocedure, $a$position(r.patron in lower(c.concepto)) > 0$a$,
      $b$public.coincide_regla(r.campo, r.sentido, r.patron, c.concepto, c.sentido, null)$b$),
    ('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure, $a$    -- Espeja coincide_regla (campos, comparación y desempate) inlineado por rendimiento.
$a$, ''),
    ('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure, $a$        and (r.sentido is null or r.sentido = b.sentido)
        and case r.campo
          when 'concepto' then position(r.patron in b.concepto_lower) > 0
          when 'proveedor' then r.patron = b.proveedor_lower
          when 'comentario' then position(r.patron in b.comentario_lower) > 0
          else false end$a$, $b$        and public.coincide_regla(r.campo, r.sentido, r.patron, b.concepto, b.sentido, b.detalle)$b$),
    ('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)'::regprocedure, $a$      lower(r.concepto) as concepto_lower,
      lower(btrim(r.detalle->>'proveedor')) as proveedor_lower,
      lower(r.detalle->>'comentario') as comentario_lower,
$a$, ''),
    ('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure, $a$  if v_pedido.respuesta is not null then
$a$, $b$  if v_pedido.respuesta is not null then
    if p_operacion = 'aplicar_regla_pendientes' then
      select * into v_libro from public.libros where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver');
      if not found then raise no_data_found; end if;
      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
    end if;
    -- La corrección guardada trae la muestra de otros pendientes: se vuelve a validar en el libro de la regla.
    if p_operacion = 'corregir_propuesta' and v_pedido.respuesta ? 'vista_previa' then
      perform finperz_privado.exigir_persona_regla();
      select l.* into v_libro from public.reglas r join public.libros l on l.id = r.libro_id
        where r.id = (v_pedido.respuesta->>'regla_id')::uuid and public.tiene_permiso(l.sujeto_id, 'ver');
      if not found then raise no_data_found; end if;
      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
    end if;
$b$),
    ('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure, $a$    when 'corregir_propuesta' then
$a$, $b$    when 'aplicar_regla_pendientes' then respuesta := finperz_privado.aplicar_regla_pendientes(p_datos);
    when 'corregir_propuesta' then
$b$),
    ('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure, $a$      raise invalid_parameter_value;
  end case;
$a$, $b$      raise invalid_parameter_value;
  end case;
  if p_operacion = 'corregir_propuesta' and respuesta->>'regla_id' is not null then
    respuesta := respuesta || jsonb_build_object('vista_previa',
      public.previsualizar_aplicacion_regla((respuesta->>'regla_id')::uuid, (p_datos->>'propuesta_id')::uuid));
  end if;
$b$)
  loop
    v_def := pg_get_functiondef(v_funcion);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception 'Falta el ancla única en %: %', v_funcion, v_ancla;
    end if;
    execute replace(v_def, v_ancla, v_nuevo);
  end loop;
end;
$p$;

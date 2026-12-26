-- #383 (Propinas B): activar o desactivar propinas por empresa (base, sin pantalla).
-- La opción vive en libros; nadie decide por la columna salvo propinas_activadas(uuid).
-- La migración solo escribe las columnas nuevas: no toca asientos, renglones, propuestas ni movimientos.

-- 1. Estado de la opción en el libro.
alter table public.libros
  add column propinas_estado text not null default 'sin_responder'
    check (propinas_estado in ('sin_responder', 'activadas', 'desactivadas')),
  add column propinas_origen text check (propinas_origen in ('detectada', 'dueno')),
  add column propinas_por uuid references public.usuarios(id),
  add column propinas_en timestamptz,
  add constraint libros_propinas_coherente check (
    (propinas_estado = 'sin_responder' and propinas_origen is null and propinas_por is null and propinas_en is null)
    or (propinas_estado = 'activadas' and propinas_origen = 'detectada' and propinas_por is null and propinas_en is null)
    or (propinas_estado in ('activadas', 'desactivadas') and propinas_origen = 'dueno'
      and propinas_por is not null and propinas_en is not null)
  );

-- Empresas existentes: solo lee rastros; sin rastro queda sin_responder (funciona como hoy y se pregunta una vez).
update public.libros l set propinas_estado = 'activadas', propinas_origen = 'detectada'
where l.plan = 'negocio' and (
  exists (select 1 from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where c.libro_id = l.id and c.rol = 'propinas')
  or exists (select 1 from public.propuestas p where p.libro_id = l.id and p.fudo_tipo = 'propina_mp'
    and (p.asiento_id is not null or not p.descartada))
  or exists (select 1 from public.propuestas p where p.libro_id = l.id and p.fudo_propina > 0)
);

-- 2. La única lectura de la opción. Devuelve falso solo con desactivadas.
create function public.propinas_activadas(p_libro uuid)
returns boolean language sql stable set search_path = '' as $$
  select coalesce((select l.propinas_estado <> 'desactivadas' from public.libros l where l.id = p_libro), true);
$$;

-- 3. Guarda de la columna: igual que la llave de la IA, solo dueño como persona; el comando audita.
create function finperz_privado.verificar_cambio_propinas()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_ctx record;
begin
  if (old.propinas_estado, old.propinas_origen, old.propinas_por, old.propinas_en)
     is not distinct from (new.propinas_estado, new.propinas_origen, new.propinas_por, new.propinas_en) then
    return new;
  end if;
  select * into v_ctx from finperz_privado.contexto_actor();
  if v_ctx.actor_tipo <> 'persona' or v_ctx.canal not in ('app', 'api') or not public.es_dueno(new.sujeto_id) then
    raise insufficient_privilege using constraint = 'propinas_solo_dueno',
      message = 'Solo el dueño, como persona, cambia la opción de propinas.';
  end if;
  return new;
end;
$$;
create trigger libros_propinas_solo_dueno before update of propinas_estado, propinas_origen, propinas_por, propinas_en
  on public.libros for each row execute function finperz_privado.verificar_cambio_propinas();

-- 4. Con la opción apagada la base rechaza cualquier renglón nuevo en la cuenta de Propinas
-- (asiento manual, API, asistente, reversas y repartos). Toma el libro compartido para serializar con apagar.
create function finperz_privado.verificar_renglon_propinas()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_libro uuid; v_rol text;
begin
  select c.libro_id, c.rol into v_libro, v_rol from public.cuentas c where c.id = new.cuenta_id;
  if v_rol is distinct from 'propinas' then return new; end if;
  perform 1 from public.libros l where l.id = v_libro for share;
  if not public.propinas_activadas(v_libro) then
    raise sqlstate 'FZ409' using constraint = 'propinas_desactivadas',
      message = 'Las propinas están desactivadas en este libro: activalas antes de registrar un movimiento en Propinas.';
  end if;
  return new;
end;
$$;
create trigger renglones_propinas_activas before insert on public.renglones
  for each row execute function finperz_privado.verificar_renglon_propinas();

-- 5. Comando: solo dueño como persona; apagar valida saldo y pendientes; encender reevalúa Revisar sin asentar.
create function finperz_privado.configurar_propinas(p_libro uuid, p_activar boolean)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_ctx record; v_cta_id uuid;
  v_debe bigint; v_haber bigint; v_saldo bigint;
  v_n integer; v_total bigint; v_n_caja integer; v_total_caja bigint;
  v_anterior jsonb; v_estado text;
begin
  if p_activar is null then
    raise sqlstate 'FZ400' using message = 'activar: indicá si las propinas quedan activadas o desactivadas.';
  end if;
  select * into v_libro from public.libros l
    where l.id = p_libro and public.tiene_permiso(l.sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  select * into v_ctx from finperz_privado.contexto_actor();
  if v_ctx.actor_tipo <> 'persona' or v_ctx.canal not in ('app', 'api') or not public.es_dueno(v_libro.sujeto_id) then
    raise insufficient_privilege using constraint = 'propinas_solo_dueno',
      message = 'Solo el dueño, como persona, cambia la opción de propinas.';
  end if;
  if v_libro.plan = 'personal' then
    raise sqlstate 'FZ400' using message = 'Mis finanzas no tiene la opción de propinas.';
  end if;
  v_estado := case when p_activar then 'activadas' else 'desactivadas' end;
  if v_libro.propinas_origen = 'dueno' and v_libro.propinas_estado = v_estado then
    return jsonb_build_object('libro_id', p_libro, 'estado', v_libro.propinas_estado, 'origen', v_libro.propinas_origen,
      'por', v_libro.propinas_por, 'en', v_libro.propinas_en, 'activadas', public.propinas_activadas(p_libro), 'cambiado', false);
  end if;
  if not p_activar then
    select c.id into v_cta_id from public.cuentas c where c.libro_id = p_libro and c.rol = 'propinas' limit 1;
    if v_cta_id is not null then
      select coalesce(sum(r.debe), 0), coalesce(sum(r.haber), 0) into v_debe, v_haber
        from public.renglones r join public.asientos a on a.id = r.asiento_id
        where a.libro_id = p_libro and r.cuenta_id = v_cta_id;
      v_saldo := v_haber - v_debe;
      if v_saldo > 0 then
        raise sqlstate 'FZ409' using constraint = 'propinas_saldo_a_favor',
          message = format('No se pueden desactivar las propinas: la cuenta Propinas a distribuir tiene %s a favor (saldo acreedor). Repartí o corregí ese saldo antes.',
            finperz_privado.pesos_texto(v_saldo));
      elsif v_saldo < 0 then
        raise sqlstate 'FZ409' using constraint = 'propinas_saldo_deudor',
          message = format('No se pueden desactivar las propinas: la cuenta Propinas a distribuir tiene %s de saldo deudor. Compensalo con próximas propinas o corregí antes.',
            finperz_privado.pesos_texto(-v_saldo));
      end if;
    end if;
    select count(*)::int, coalesce(sum(p.importe), 0) into v_n, v_total
      from public.propuestas p
      where p.libro_id = p_libro and p.fudo_tipo = 'propina_mp'
        and p.asiento_id is null and not p.descartada;
    if v_n > 0 then
      raise sqlstate 'FZ409' using constraint = 'propinas_pendientes_mp',
        message = format('No se pueden desactivar las propinas: hay %s %s de Mercado Pago pendientes por %s. Confirmalas o marcalas como «No es propina» antes.',
          v_n, case when v_n = 1 then 'propina' else 'propinas' end, finperz_privado.pesos_texto(v_total));
    end if;
    select count(*)::int, coalesce(sum(p.importe), 0) into v_n_caja, v_total_caja
      from public.propuestas p
      where p.libro_id = p_libro and p.fudo_tipo is distinct from 'propina_mp'
        and p.asiento_id is null and not p.descartada
        and v_cta_id is not null and (p.contrapartida_id = v_cta_id or p.cuenta_origen_id = v_cta_id);
    if v_n_caja > 0 then
      raise sqlstate 'FZ409' using constraint = 'propinas_salidas_caja_pendientes',
        message = format('No se pueden desactivar las propinas: hay %s %s de caja contra Propinas pendientes por %s. Confirmalas o corregilas antes.',
          v_n_caja, case when v_n_caja = 1 then 'salida' else 'salidas' end, finperz_privado.pesos_texto(v_total_caja));
    end if;
  end if;
  v_anterior := jsonb_build_object('estado', v_libro.propinas_estado, 'origen', v_libro.propinas_origen,
    'por', v_libro.propinas_por, 'en', v_libro.propinas_en);
  update public.libros set propinas_estado = v_estado, propinas_origen = 'dueno',
    propinas_por = auth.uid(), propinas_en = now() where id = p_libro returning * into v_libro;
  -- Encender reevalúa lo que está en Revisar y nadie tocó; no asienta y no propone en meses cerrados.
  if p_activar and v_anterior->>'estado' = 'desactivadas' then
    perform finperz_privado.reevaluar_movimientos_mp(p_libro);
  end if;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'configurar_propinas', jsonb_build_object(
    'libro_id', p_libro, 'anterior', v_anterior, 'nuevo', v_estado, 'por', auth.uid(), 'en', v_libro.propinas_en));
  return jsonb_build_object('libro_id', p_libro, 'estado', v_libro.propinas_estado, 'origen', v_libro.propinas_origen,
    'por', v_libro.propinas_por, 'en', v_libro.propinas_en, 'activadas', public.propinas_activadas(p_libro), 'cambiado', true);
end;
$$;

-- 6. Parches de las funciones que leen la opción (se conservan rescate y marcas de #398 y la regla de #366).
create function finperz_privado.parchear_funcion_383(p_firma regprocedure, p_cambios text[]) returns void
language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma); v_par text[];
begin
  foreach v_par slice 1 in array p_cambios loop
    if cardinality(string_to_array(v_def, v_par[1])) <> 2 then raise exception 'Fragmento no encontrado una sola vez: %', v_par[1]; end if;
    v_def := replace(v_def, v_par[1], v_par[2]);
  end loop;
  execute v_def;
end;
$$;

select finperz_privado.parchear_funcion_383('finperz_privado.propina_fudo_frena(public.propuestas)', array[
  array[$q$  select case
    when coalesce(p_venta.fudo_propina, 0) <= 0$q$, $q$  select case
    when not public.propinas_activadas(p_venta.libro_id) then false
    when coalesce(p_venta.fudo_propina, 0) <= 0$q$]]);

select finperz_privado.parchear_funcion_383('finperz_privado.reevaluar_movimientos_mp(uuid)', array[
  array[$q$        when q.unica then (v_cuentas->>'propinas')::uuid when o.cuenta is not null then o.cuenta else x.base_cuenta end as cuenta,
      case when f.seguro then 'cruzada' when f.id is not null then 'de_a_una'
        when e.entra is not null then case when e.unico then 'lista' else 'revisar' end
        when q.unica then 'de_a_una' when o.cuenta is not null then 'lista' else x.base_condicion end as cond,
      case when f.seguro then 'Ya estaba cargado por Fudo.' when f.id is not null then 'Posible duplicado: Fudo cargó el mismo importe ese día.'
        when e.entra is not null then case when not e.unico then 'Hay más de un pase posible entre tus cuentas.' end
        when q.unica then case when not q.previo then 'El cobro todavía no figura acreditado.' end
        when o.cuenta is null then x.base_aviso end as nota,
      case when q.unica then q.cobro else x.venta_id end as venta, case when q.unica then 'propina_mp' end as tipo_propuesta, f.id is not null as dudosa$q$,
    $q$        when q.unica and public.propinas_activadas(p_libro) then (v_cuentas->>'propinas')::uuid when o.cuenta is not null then o.cuenta else x.base_cuenta end as cuenta,
      case when f.seguro then 'cruzada' when f.id is not null then 'de_a_una'
        when e.entra is not null then case when e.unico then 'lista' else 'revisar' end
        when q.unica then case when public.propinas_activadas(p_libro) then 'de_a_una' else 'revisar' end
        when o.cuenta is not null then 'lista' else x.base_condicion end as cond,
      case when f.seguro then 'Ya estaba cargado por Fudo.' when f.id is not null then 'Posible duplicado: Fudo cargó el mismo importe ese día.'
        when e.entra is not null then case when not e.unico then 'Hay más de un pase posible entre tus cuentas.' end
        when q.unica then case when not public.propinas_activadas(p_libro) then 'Entró plata sin venta: las propinas están desactivadas.'
          when not q.previo then 'El cobro todavía no figura acreditado.' end
        when o.cuenta is null then x.base_aviso end as nota,
      case when q.unica and public.propinas_activadas(p_libro) then q.cobro else x.venta_id end as venta,
      case when q.unica and public.propinas_activadas(p_libro) then 'propina_mp' end as tipo_propuesta, f.id is not null as dudosa$q$]]);

select finperz_privado.parchear_funcion_383('finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)', array[
  array[$q$  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if v_propuesta.asiento_id is not null then
    raise sqlstate 'FZ409' using message = 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.';
  end if;$q$,
    $q$  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if v_propuesta.asiento_id is not null then
    raise sqlstate 'FZ409' using message = 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.';
  end if;
  if v_propuesta.fudo_tipo is distinct from 'propina_mp' and exists (select 1 from public.cuentas c
    where c.id = p_cuenta and c.libro_id = v_libro.id and c.rol = 'propinas') then
    perform 1 from public.libros l where l.id = v_libro.id for share;
    if not public.propinas_activadas(v_libro.id) then
      raise sqlstate 'FZ409' using constraint = 'propinas_desactivadas',
        message = 'Las propinas están desactivadas en este libro: activalas antes de asignar una propuesta a Propinas.';
    end if;
  end if;$q$]]);

select finperz_privado.parchear_funcion_383('finperz_privado.importar_movimientos_mp(uuid,jsonb)', array[
  array[$q$  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');$q$,
    $q$  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;$q$],
  array[$q$  if not finperz_privado.cuenta_para_propuestas(v_libro, v_cta_propinas.id) then
    raise sqlstate 'FZ409' using message = 'El libro necesita la cuenta de Propinas a distribuir activa e imputable.';
  end if;$q$,
    $q$  if public.propinas_activadas(p_libro) then
    if not finperz_privado.cuenta_para_propuestas(v_libro, v_cta_propinas.id) then
      raise sqlstate 'FZ409' using message = 'El libro necesita la cuenta de Propinas a distribuir activa e imputable.';
    end if;
  end if;$q$],
  array[$q$      select coalesce(max(linea), 1) + 1 into v_linea from public.propuestas where importacion_id = v_pend.importacion_id;
      insert into public.propuestas (
        libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
        cuenta_origen_id, contrapartida_id, fudo_tipo, fudo_detalle$q$,
    $q$      select coalesce(max(linea), 1) + 1 into v_linea from public.propuestas where importacion_id = v_pend.importacion_id;
      if not public.propinas_activadas(p_libro) then continue; end if;
      insert into public.propuestas (
        libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
        cuenta_origen_id, contrapartida_id, fudo_tipo, fudo_detalle$q$],
  array[$q$    elsif cardinality(v_candidatos) > 1 then
      -- Más de un candidato: revisión sin sugerencia (numerando en la importación destino para evitar 23505).$q$,
    $q$    elsif cardinality(v_candidatos) > 1 then
      if not public.propinas_activadas(p_libro) then continue; end if;
      -- Más de un candidato: revisión sin sugerencia (numerando en la importación destino para evitar 23505).$q$]]);

select finperz_privado.parchear_funcion_383('finperz_privado.importar_fudo_en_libro_bloqueado(uuid,jsonb)', array[
  array['  v_propinas_ok := finperz_privado.cuenta_para_propuestas(v_libro, v_propinas_id);',
    '  v_propinas_ok := public.propinas_activadas(p_libro) and finperz_privado.cuenta_para_propuestas(v_libro, v_propinas_id);'],
  array[$q$       and r.concepto_norm like '%propina%' and v_propinas_ok, false) as es_propina_caja,$q$,
    $q$       and r.concepto_norm like '%propina%' and (v_propinas_ok or not public.propinas_activadas(p_libro)), false) as es_propina_caja,$q$],
  array[$q$          when b.es_propina_caja then v_propinas_id$q$,
    $q$          when b.es_propina_caja and v_propinas_ok then v_propinas_id$q$]]);

select finperz_privado.parchear_funcion_383('finperz_privado.confirmar_propuestas(uuid,jsonb)', array[
  array[$q$      if v_contexto.actor_tipo <> 'persona' then
        raise insufficient_privilege using
          constraint = 'propina_mp_solo_persona',
          message = 'Las propinas de Mercado Pago solo las confirma una persona.';
      end if;$q$,
    $q$      if v_contexto.actor_tipo <> 'persona' then
        raise insufficient_privilege using
          constraint = 'propina_mp_solo_persona',
          message = 'Las propinas de Mercado Pago solo las confirma una persona.';
      end if;
      if not public.propinas_activadas(p_libro) then
        raise sqlstate 'FZ409' using constraint = 'propinas_desactivadas',
          message = 'Las propinas están desactivadas en este libro: activalas antes de confirmar una propina.';
      end if;$q$]]);

-- 7. Alta de empresa nueva: acepta la respuesta opcional de propinas; sin la respuesta queda sin_responder.
select finperz_privado.parchear_funcion_383('finperz_privado.responder_negocio(jsonb)', array[
  array[$q$  if public.correo_verificado() is null then raise insufficient_privilege; end if;$q$,
    $q$  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  if p_datos ? 'propinas_activadas' and jsonb_typeof(p_datos->'propinas_activadas') is distinct from 'boolean' then
    raise sqlstate 'FZ400' using message = 'propinas_activadas: respondé sí o no.';
  end if;$q$],
  array[$q$    insert into public.libros (sujeto_id, nombre, fecha_arranque) values (v_sujeto, 'Negocio', v_hoy) returning id into v_libro;$q$,
    $q$    insert into public.libros (sujeto_id, nombre, fecha_arranque, propinas_estado, propinas_origen, propinas_por, propinas_en)
    values (v_sujeto, 'Negocio', v_hoy,
      case when p_datos ? 'propinas_activadas' then case when (p_datos->>'propinas_activadas')::boolean then 'activadas' else 'desactivadas' end else 'sin_responder' end,
      case when p_datos ? 'propinas_activadas' then 'dueno' end,
      case when p_datos ? 'propinas_activadas' then auth.uid() end,
      case when p_datos ? 'propinas_activadas' then now() end)
    returning id into v_libro;$q$],
  array[$q$    select id into strict v_libro from public.libros where sujeto_id = v_sujeto;$q$,
    $q$    select id into strict v_libro from public.libros where sujeto_id = v_sujeto;
    if p_datos ? 'propinas_activadas' then
      update public.libros set propinas_estado = case when (p_datos->>'propinas_activadas')::boolean then 'activadas' else 'desactivadas' end,
        propinas_origen = 'dueno', propinas_por = auth.uid(), propinas_en = now() where id = v_libro;
    end if;$q$],
  array[$q$    'socios', jsonb_array_length(v_socios), 'uso_mixto', jsonb_array_length(v_mixtas),
    'invitaciones_pendientes', v_invitaciones));$q$,
    $q$    'socios', jsonb_array_length(v_socios), 'uso_mixto', jsonb_array_length(v_mixtas),
    'invitaciones_pendientes', v_invitaciones, 'propinas_activadas', p_datos->'propinas_activadas'));$q$]]);

-- 8. Despachador: suma configurar_propinas; la IA y MCP reciben rechazo explícito de dueño.
select finperz_privado.parchear_funcion_383('public.ejecutar_comando(uuid,text,jsonb)', array[
  array[$q$  if v_actor_tipo <> 'persona' and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then
    if v_canal = 'mcp' and p_operacion = 'cambiar_llave_ia' then$q$,
    $q$  if v_actor_tipo <> 'persona' and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then
    if p_operacion = 'configurar_propinas' then
      raise insufficient_privilege using constraint = 'propinas_solo_dueno',
        message = 'Solo el dueño, como persona, cambia la opción de propinas.';
    end if;
    if v_canal = 'mcp' and p_operacion = 'cambiar_llave_ia' then$q$],
  array[$q$    when 'configurar_mapeo_caja_fudo' then respuesta := finperz_privado.configurar_mapeo_caja_fudo((p_datos->>'libro_id')::uuid, p_datos);$q$,
    $q$    when 'configurar_propinas' then
      respuesta := finperz_privado.configurar_propinas((p_datos->>'libro_id')::uuid, (p_datos->>'activar')::boolean);
    when 'configurar_mapeo_caja_fudo' then respuesta := finperz_privado.configurar_mapeo_caja_fudo((p_datos->>'libro_id')::uuid, p_datos);$q$]]);

drop function finperz_privado.parchear_funcion_383(regprocedure, text[]);

revoke all on function public.propinas_activadas(uuid) from public, anon, service_role, finperz_mcp, finperz_motor;
grant execute on function public.propinas_activadas(uuid) to authenticated;
revoke all on function finperz_privado.verificar_cambio_propinas(), finperz_privado.verificar_renglon_propinas(),
  finperz_privado.configurar_propinas(uuid, boolean) from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

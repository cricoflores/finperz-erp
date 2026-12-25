-- #373 (358-B1) · La persona titular ve por qué «Mis finanzas» no coincide con su negocio y confirma la corrección.
-- Esta migración no corrige ni marca libros existentes, y nada de acá escribe en el libro del negocio.

-- 1. Quién puede ver y confirmar: la persona titular del negocio y de su «Mis finanzas». Otro dueño recibe siempre el mismo
-- rechazo, haya o no descalce y esté o no activada «Mis finanzas» de quien es titular.
create function finperz_privado.exigir_titular_descalce(p_libro uuid)
returns void language plpgsql stable set search_path = '' as $$
declare v_actor record; v_sujeto uuid;
begin
  select * into v_actor from finperz_privado.contexto_actor();
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  if v_actor.actor_tipo is distinct from 'persona' then raise insufficient_privilege; end if;
  if v_actor.canal is not distinct from 'mcp' then raise insufficient_privilege; end if;
  if auth.jwt()->>'credencial_id' is not null then raise insufficient_privilege; end if;
  select sujeto_id into v_sujeto from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_sujeto) then raise insufficient_privilege; end if;
  if not exists (select 1 from finperz_privado.mis_finanzas_del_titular(p_libro) where propio) then
    raise sqlstate 'FZ409' using constraint = 'descalce_solo_titular',
      message = 'Esto lo ve y lo confirma solamente la persona titular del negocio, con «Mis finanzas» activada.';
  end if;
end;
$$;

-- 2. La única regla de qué no coincide, por qué y si se puede corregir. La usan la consulta y el comando.
--   A: la apertura (con su stock) nunca entró: la diferencia es justo ese importe y no hay saldo inicial ni ajuste vigente.
--   B: apertura negativa anterior a #372: a la inversión le falta justo ese importe o, si nunca entró nada, una parte. Nadie le cargó
--      movimientos a mano, ni a ella ni al Capital del negocio.
--   C: cualquier otra. Solo se informa, y mientras haya una no se corrige ninguna.
create function finperz_privado.descalces_del_titular(p_libro uuid)
returns jsonb language sql stable set search_path = '' as $$
  with apertura as (
    select a.id from public.asientos a
    where a.libro_id = p_libro and a.tipo in ('apertura', 'complemento_apertura')
      and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)
  ), espejos as (
    select e.rol, e.cuenta, e.saldo, e.esperado, e.esperado - e.saldo as diferencia,
      finperz_privado.fecha_ajuste_espejo(e.cuenta, e.rol) as fecha,
      (select coalesce(sum(case e.rol when 'deudas_con_negocios' then r.debe - r.haber else r.haber - r.debe end), 0)::bigint
        from public.renglones r join public.cuentas c on c.id = r.cuenta_id
        where r.asiento_id in (select id from apertura) and c.rol = case e.rol when 'inversion_negocios' then 'capital'
          when 'prestamos_a_negocios' then 'deudas_socios' else 'socios' end) as abierto,
      propios.iniciales, propios.a_mano,
      -- Sin cuenta espejo, `espejo_sin_entrar` dice solo si el Capital del negocio no tiene nada fuera de la apertura y las vinculadas.
      finperz_privado.espejo_sin_entrar(p_libro, null, 'inversion_negocios') as capital_limpio
    from finperz_privado.espejos_del_negocio(p_libro, array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios']) e,
      -- El motivo lo puede escribir cualquiera: un ajuste es del sistema, y el saldo inicial es el primer asiento de la cuenta.
      lateral (select count(*) filter (where x.inicial or x.ajuste) as iniciales,
          count(*) filter (where not (x.ajuste and x.actor_tipo = 'proceso') and not (x.inicial and (x.orden = 1 or x.actor_tipo = 'proceso'))) as a_mano
        from (select a.actor_tipo, a.motivo like 'Ajuste de %' as ajuste,
            a.motivo like any (array['Inversión inicial en %', 'Préstamo inicial a %', 'Deuda inicial con %']) as inicial,
            row_number() over (order by a.numero) as orden
          from public.asientos a
          where a.id in (select asiento_id from public.renglones where cuenta_id = (e.cuenta).id)
            and a.operacion_id is null and a.revierte_a is null
            and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)) x) propios
    where e.saldo <> e.esperado
  ), causas as (
    select e.*, row_number() over (order by array_position(array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios'], e.rol)) as orden,
      case when e.abierto > 0 and e.diferencia = e.abierto and e.iniciales = 0 then 'A'
        when e.rol = 'inversion_negocios' and e.abierto < 0 and e.a_mano = 0 and e.capital_limpio
          and (e.diferencia = -e.abierto or (e.iniciales = 0 and e.diferencia > 0 and e.diferencia < -e.abierto)) then 'B'
        else 'C' end as causa
    from espejos e
  )
  select jsonb_build_object(
    'libro_id', p_libro,
    'puede_corregir', coalesce(bool_and(causa <> 'C'), false),
    'mensaje', case when count(*) = 0 then '«Mis finanzas» ya coincide con este negocio.'
      when bool_or(causa = 'C') then 'No se puede corregir desde acá: hay una diferencia sin explicación. '
        || string_agg(format('«%s»: hoy $ %s, se esperaba $ %s%s.', (cuenta).nombre, finperz_privado.formato_pesos_ar(saldo),
          finperz_privado.formato_pesos_ar(esperado), case causa when 'C' then ' (sin explicación)' else '' end), ' ' order by orden)
        || ' Revisá los movimientos de esas cuentas en los dos libros.'
      else 'Revisá los importes y la fecha antes de confirmar.' end,
    'cuentas', coalesce(jsonb_agg(jsonb_build_object('rol', rol,
      'concepto', case rol when 'inversion_negocios' then 'inversión' when 'prestamos_a_negocios' then 'préstamo' else 'deuda' end,
      'cuenta', (cuenta).nombre, 'antes_centavos', saldo::text, 'despues_centavos', esperado::text,
      'diferencia_centavos', diferencia::text, 'fecha', fecha, 'causa', causa, 'se_puede_corregir', causa <> 'C') order by orden), '[]'),
    'huella', encode(sha256(convert_to(jsonb_build_array(p_libro, (select jsonb_agg(id order by id) from apertura),
      jsonb_agg(jsonb_build_array((cuenta).id, saldo, esperado, fecha, causa) order by orden))::text, 'UTF8')), 'hex'))
  from causas;
$$;

create function public.consultar_descalce_espejo(p_libro uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform finperz_privado.exigir_titular_descalce(p_libro);
  return finperz_privado.descalces_del_titular(p_libro);
end;
$$;

-- 3. La corrección confirmada. «Cambió» queda guardado con su clave: para volver a confirmar hace falta una clave nueva.
create function finperz_privado.corregir_descalce_espejo(p_libro uuid, p_huella text, p_canal text)
returns jsonb language plpgsql set search_path = '' as $$
declare v_descalce jsonb; v_cuenta jsonb; v_ajustes jsonb := '[]';
begin
  perform finperz_privado.exigir_titular_descalce(p_libro);
  -- Siempre negocio y después personal. Lo que se corrige se calcula recién con los dos libros tomados.
  perform 1 from public.libros where id = p_libro for update;
  perform finperz_privado.bloquear_mis_finanzas(p_libro);
  perform finperz_privado.exigir_titular_descalce(p_libro);
  v_descalce := finperz_privado.descalces_del_titular(p_libro);
  if v_descalce->'cuentas' = '[]' then return v_descalce || '{"estado": "ya_coincide"}'; end if;
  if not (v_descalce->>'puede_corregir')::boolean then
    raise exception using errcode = 'FZ409', constraint = 'descalce_sin_explicacion', message = v_descalce->>'mensaje';
  end if;
  if v_descalce->>'huella' is distinct from p_huella then
    return v_descalce || jsonb_build_object('estado', 'cambio',
      'mensaje', 'Los datos cambiaron desde que los miraste. No se corrigió nada: revisá los importes y la fecha, y confirmá de nuevo.');
  end if;

  for v_cuenta in select value from jsonb_array_elements(v_descalce->'cuentas') loop
    v_ajustes := v_ajustes || finperz_privado.ajustar_mis_finanzas(p_libro, array[v_cuenta->>'rol'],
      case v_cuenta->>'causa' when 'B' then 'la apertura con capital negativo' end, p_canal);
  end loop;
  if finperz_privado.descalces_del_titular(p_libro)->'cuentas' <> '[]' then
    raise sqlstate 'FZ409' using constraint = 'espejo_no_ajustado',
      message = 'No se pudo completar la corrección: los saldos no quedaron iguales en los dos libros.';
  end if;
  -- Solo en la auditoría personal: la del negocio la leen otras personas.
  perform finperz_privado.auditar(l.sujeto_id, 'corregir_descalce_espejo', jsonb_build_object('libro_id', l.id, 'negocio_libro_id', p_libro,
    'correcciones', (select jsonb_agg(jsonb_build_object('rol', c.value->>'rol', 'causa', c.value->>'causa', 'asiento_id', a.value->>'asiento_id') order by c.ordinality)
      from jsonb_array_elements(v_descalce->'cuentas') with ordinality c join jsonb_array_elements(v_ajustes) with ordinality a using (ordinality))))
  from finperz_privado.mis_finanzas_del_titular(p_libro) m join public.libros l on l.id = m.personal_libro_id;
  return jsonb_build_object('estado', 'corregido', 'libro_id', p_libro, 'mis_finanzas', v_ajustes);
end;
$$;

-- 4. La rama en `ejecutar_comando`, con un ancla propia para que se integre antes o después de otras.
do $parche$
declare
  v_def text := pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure);
  c_ancla constant text := $q$    when 'inicializar_mis_finanzas' then$q$;
begin
  if length(v_def) - length(replace(v_def, c_ancla, '')) <> length(c_ancla) then
    raise exception 'Falta el ancla única % en ejecutar_comando', c_ancla;
  end if;
  execute replace(v_def, c_ancla, $q$    when 'corregir_descalce_espejo' then
      respuesta := finperz_privado.corregir_descalce_espejo((p_datos->>'libro_id')::uuid, p_datos->>'huella', v_canal);
$q$ || c_ancla);
end;
$parche$;

revoke all on function finperz_privado.exigir_titular_descalce(uuid), finperz_privado.descalces_del_titular(uuid),
  finperz_privado.corregir_descalce_espejo(uuid, text, text), public.consultar_descalce_espejo(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.consultar_descalce_espejo(uuid) to authenticated;

alter table public.movimientos_mp
  add column no_es_propina_por uuid references public.usuarios(id),
  add column no_es_propina_en timestamptz,
  add column revisar_manual_en timestamptz;
create table public.tandas_propinas_mp (
  id uuid primary key default gen_random_uuid(), libro_id uuid not null references public.libros,
  creada_por uuid not null references public.usuarios(id), creada_en timestamptz not null default now(),
  cantidad integer not null check (cantidad between 1 and 500),
  total_centavos bigint not null check (total_centavos >= 0),
  huella text not null check (huella ~ '^[0-9a-f]{32}$'));
alter table public.tandas_propinas_mp enable row level security;
revoke all on public.tandas_propinas_mp from public, anon, authenticated, service_role;
grant select on public.tandas_propinas_mp to authenticated;
create policy tandas_propinas_mp_visibles on public.tandas_propinas_mp for select to authenticated
  using (libro_id = any ((select public.libros_visibles_ids())::uuid[]));
create trigger tandas_propinas_mp_inmutables_truncate before truncate on public.tandas_propinas_mp
  for each statement execute function finperz_privado.rechazar_vaciado();
create function finperz_privado.rechazar_cambio_tanda_propinas() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise restrict_violation using constraint = 'tandas_propinas_mp_inmutables',
    message = 'Una tanda de propinas registrada no se cambia ni se borra.';
end;
$$;
create trigger tandas_propinas_mp_inmutables before update or delete on public.tandas_propinas_mp
  for each row execute function finperz_privado.rechazar_cambio_tanda_propinas();
alter table public.propuestas add column tanda_propina_id uuid references public.tandas_propinas_mp(id);
create function finperz_privado.rescatar_propinas_mp(p_libro uuid) returns void
language plpgsql set search_path = '' as $$
begin
  update public.movimientos_mp m set estado_r1 = 'para_r2', condicion = 'revisar', propuesta_id = null, venta_pasarela_id = null,
      aviso = 'Fijate si ya lo cargaste a mano', no_es_propina_en = coalesce(m.no_es_propina_en, now())
    from public.propuestas p where p.libro_id = p_libro and p.id = m.propuesta_id and p.fudo_tipo = 'propina_mp'
      and p.descartada and p.motivo_descarte = 'no_es_propina' and m.estado_r1 = 'descartada_r2';
  update public.movimientos_mp m set estado_r1 = 'para_r2', condicion = 'revisar', propuesta_id = null, venta_pasarela_id = null,
      aviso = 'Fijate si ya lo cargaste a mano', revisar_manual_en = coalesce(m.revisar_manual_en, now())
    from public.propuestas p join public.asientos r on r.libro_id = p.libro_id and r.revierte_a = p.asiento_id
    where p.libro_id = p_libro and p.id = m.propuesta_id and p.fudo_tipo = 'propina_mp' and p.asiento_id is not null;
end;
$$;
create function finperz_privado.rescatar_propina_revertida() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.movimientos_mp m set estado_r1 = 'para_r2', condicion = 'revisar', propuesta_id = null, venta_pasarela_id = null,
      aviso = 'Fijate si ya lo cargaste a mano', revisar_manual_en = coalesce(m.revisar_manual_en, now())
    from public.propuestas p where p.libro_id = new.libro_id and p.id = m.propuesta_id and p.asiento_id = new.revierte_a
      and p.fudo_tipo = 'propina_mp';
  return new;
end;
$$;
create trigger asientos_rescatan_propina_revertida after insert on public.asientos for each row
  when (new.revierte_a is not null) execute function finperz_privado.rescatar_propina_revertida();
do $rescate$ declare v_libro uuid; begin
  for v_libro in select id from public.libros loop perform finperz_privado.rescatar_propinas_mp(v_libro); end loop;
end $rescate$;
drop function finperz_privado.descartar_propina_mp(uuid, uuid);
create function finperz_privado.descartar_propina_mp(p_libro uuid, p_propuesta uuid, p_respuesta text, p_cuenta uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare v_libro public.libros; v_prop public.propuestas; v_mov public.movimientos_mp;
  v_billetera public.billeteras_mp; v_cuenta uuid; v_estado text;
begin
  if p_respuesta is null or p_respuesta not in ('era_venta', 'era_otra_cosa', 'no_se') then
    raise sqlstate 'FZ400' using message = 'respuesta: indicá si era una venta, era otra cosa o no sé.';
  end if;
  if p_respuesta = 'era_otra_cosa' and p_cuenta is null then
    raise sqlstate 'FZ400' using message = 'cuenta_id: elegí la cuenta a la que corresponde.';
  end if;
  if p_respuesta <> 'era_otra_cosa' and p_cuenta is not null then
    raise sqlstate 'FZ400' using message = 'cuenta_id: solo se indica cuando era otra cosa.';
  end if;
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_prop from public.propuestas where id = p_propuesta and libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  if v_prop.asiento_id is not null then
    raise sqlstate 'FZ409' using message = 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.';
  end if;
  if v_prop.descartada and v_prop.motivo_descarte is distinct from 'reclasificada_mp' then
    raise sqlstate 'FZ409' using message = 'La propuesta ya fue respondida.';
  end if;
  if v_prop.corregida_por is not null and v_prop.fudo_tipo is distinct from 'propina_mp' then
    raise sqlstate 'FZ409' using message = 'La propuesta ya fue respondida.';
  end if;
  if v_prop.fudo_tipo is distinct from 'propina_mp' then
    raise sqlstate 'FZ400' using message = 'Solo se puede marcar «no es propina» sobre una propuesta de movimientos de Mercado Pago.';
  end if;
  if p_respuesta = 'no_se' then
    update public.propuestas set descartada = true, motivo_descarte = 'no_es_propina',
        corregida_por = auth.uid(), corregida_en = now(), regla_id = null where id = p_propuesta;
    update public.movimientos_mp set condicion = 'revisar', propuesta_id = null, venta_pasarela_id = null,
        estado_r1 = 'para_r2', aviso = null, no_es_propina_por = auth.uid(), no_es_propina_en = now()
      where libro_id = p_libro and propuesta_id = p_propuesta;
    v_estado := 'para_r2';
  else
    select * into v_mov from public.movimientos_mp where libro_id = p_libro and propuesta_id = p_propuesta for update;
    if not found then raise sqlstate 'FZ409' using message = 'La propuesta no tiene un movimiento de Mercado Pago vinculado.'; end if;
    if p_respuesta = 'era_venta' then
      select * into v_billetera from public.billeteras_mp where id = v_mov.billetera_mp_id and libro_id = p_libro;
      v_cuenta := v_billetera.cuenta_acreditar_id;
    else v_cuenta := p_cuenta;
    end if;
    if not finperz_privado.cuenta_para_propuestas(v_libro, v_cuenta) then
      raise sqlstate 'FZ409' using message = 'La cuenta elegida no está activa, no es imputable o no es de la moneda del libro.';
    end if;
    if exists (select 1 from public.cuentas c where c.id = v_cuenta and c.libro_id = p_libro and c.rol = 'propinas') then
      raise sqlstate 'FZ400' using message = 'Esa es la cuenta de Propinas: si era propina, confirmala como propina.';
    end if;
    if v_cuenta = v_prop.cuenta_origen_id then
      raise sqlstate 'FZ400' using message = 'La cuenta contable no puede ser la misma cuenta o medio de pago de origen.';
    end if;
    update public.propuestas set fudo_tipo = null, contrapartida_id = v_cuenta,
        corregida_por = auth.uid(), corregida_en = now(), regla_id = null where id = p_propuesta;
    update public.movimientos_mp set venta_pasarela_id = null, aviso = null,
        no_es_propina_por = auth.uid(), no_es_propina_en = now() where id = v_mov.id;
    v_estado := v_mov.estado_r1;
  end if;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'descartar_propina_mp', jsonb_build_object(
    'libro_id', p_libro, 'propuesta_id', p_propuesta, 'respuesta', p_respuesta, 'cuenta_id', v_cuenta));
  return jsonb_build_object('id', p_propuesta, 'respuesta', p_respuesta, 'descartada', p_respuesta = 'no_se',
    'estado_r1', v_estado, 'contrapartida_id', case when p_respuesta = 'no_se' then null else v_cuenta end);
end;
$$;
create function finperz_privado.lote_propinas_mp(p_libro uuid) returns jsonb
language sql stable set search_path = '' as $$
with candidatos as (
  select p.id as propuesta_id, p.fecha, p.importe, p.concepto, p.contrapartida_id, m.id as movimiento_id,
    m.operacion_mp_id, m.billetera_mp_id, m.condicion, m.estado_r1, m.venta_pasarela_id,
    m.no_es_propina_en, m.revisar_manual_en, p.fudo_tipo
  from public.propuestas p
  left join public.movimientos_mp m on m.libro_id = p.libro_id and m.propuesta_id = p.id
  where p.libro_id = p_libro and p.fudo_tipo = 'propina_mp' and p.asiento_id is null
    and not p.descartada and p.corregida_por is null
  union all
  select null::uuid, m.fecha, m.monto_neto_centavos, m.tipo_transaccion, null::uuid, m.id,
    m.operacion_mp_id, m.billetera_mp_id, m.condicion, m.estado_r1, m.venta_pasarela_id,
    m.no_es_propina_en, m.revisar_manual_en, null::text
  from public.movimientos_mp m where m.libro_id = p_libro and m.condicion = 'revisar' and m.estado_r1 = 'para_r2'
    and m.propuesta_id is null and m.no_es_propina_en is null and m.revisar_manual_en is null
    and m.monto_neto_centavos > 0
    and (finperz_privado.normalizar_texto_mp(m.tipo_transaccion) like 'transferencia recibida%'
      or finperz_privado.normalizar_texto_mp(m.tipo_transaccion) ~ '\ypropinas?\y')
), coincidencias as (
  select c.movimiento_id, w.id, w.estado, coalesce(w.devuelto_centavos, 0) as devuelto, w.operacion_id
  from candidatos c join public.ventas_pasarela w on w.libro_id = p_libro and w.billetera_mp_id = c.billetera_mp_id
    and w.pasarela = 'mercado_pago' and w.tipo_operacion is distinct from 'account_fund'
    and w.estado in ('approved', 'refunded', 'charged_back')
    and (coalesce(w.aprobada_en, w.creada_en) at time zone 'America/Argentina/Buenos_Aires')::date = c.fecha
    and exists (select 1 from unnest(array[8, 10, 12]) pr where abs(c.importe * 100 - w.bruto_centavos * pr) <= 50)
), revisados as (
  select c.*, v.estado as estado_cobro, coalesce(v.devuelto_centavos, 0) as devuelto_cobro,
    (select count(*) from coincidencias k where k.movimiento_id = c.movimiento_id and k.estado = 'approved') as n_aprobados,
    (select count(*) from coincidencias k where k.movimiento_id = c.movimiento_id
      and (k.estado in ('refunded', 'charged_back') or k.devuelto > 0)) as n_devueltos,
    case when v.id is not null then exists (select 1 from public.movimientos_mp a where a.libro_id = p_libro
      and a.billetera_mp_id = c.billetera_mp_id and a.operacion_mp_id = v.operacion_id and a.monto_neto_centavos > 0)
      else false end as acreditado,
    exists (select 1 from public.periodos pe where pe.libro_id = p_libro and pe.aprobado_por is not null
      and pe.mes = date_trunc('month', c.fecha::timestamp)::date) as mes_cerrado
  from candidatos c left join public.ventas_pasarela v on v.id = c.venta_pasarela_id
), evaluados as (
  select r.*,
    case when r.propuesta_id is null then
      case when r.mes_cerrado then 'Mes cerrado' when r.n_devueltos > 0 then 'Cobro con devolución'
        when r.n_aprobados > 1 then 'Dos cobros posibles'
        when r.n_aprobados = 1 and not r.acreditado then 'Cobro sin acreditar'
        else 'No tiene propuesta de propina' end
    else case when r.movimiento_id is null then 'Sin movimiento vinculado'
        when r.no_es_propina_en is not null or r.revisar_manual_en is not null then 'Lo resolvió una persona'
        when r.condicion is null then 'Formato viejo sin cobro'
        when r.condicion <> 'de_a_una' then 'La condición no es de a una'
        when r.venta_pasarela_id is null then 'Formato viejo sin cobro'
        when r.estado_cobro is distinct from 'approved' then case when r.estado_cobro in ('refunded', 'charged_back')
          then 'Cobro con devolución' else 'El cobro no está aprobado' end
        when r.devuelto_cobro <> 0 then 'Cobro con devolución'
        when r.n_aprobados <> 1 then case when r.n_aprobados > 1 then 'Dos cobros posibles' else 'Cobro sin acreditar' end
        when not r.acreditado then 'Cobro sin acreditar'
        when r.mes_cerrado then 'Mes cerrado'
        when not exists (select 1 from public.cuentas cta where cta.id = r.contrapartida_id
          and cta.libro_id = p_libro and cta.rol = 'propinas' and cta.imputable and cta.activa) then
          'La cuenta de propinas no está disponible'
        else null end
    end as motivo
  from revisados r
), fuera as (
  select * from evaluados where motivo is not null and (propuesta_id is not null or motivo <> 'No tiene propuesta de propina')
)
select jsonb_build_object(
  'elegibles', coalesce((select jsonb_agg(jsonb_build_object('propuesta_id', propuesta_id, 'movimiento_id', movimiento_id,
      'operacion_mp_id', operacion_mp_id, 'fecha', to_char(fecha, 'YYYY-MM-DD'), 'importe_centavos', importe::text,
      'concepto', concepto, 'contrapartida_id', contrapartida_id, 'venta_pasarela_id', venta_pasarela_id)
      order by fecha, operacion_mp_id, propuesta_id) from evaluados where motivo is null), '[]'::jsonb),
  'cantidad', (select count(*) from evaluados where motivo is null),
  'total_centavos', (select coalesce(sum(importe), 0)::text from evaluados where motivo is null),
  'fuera', coalesce((select jsonb_agg(jsonb_build_object('propuesta_id', propuesta_id, 'movimiento_id', movimiento_id,
      'operacion_mp_id', operacion_mp_id, 'fecha', to_char(fecha, 'YYYY-MM-DD'), 'importe_centavos', importe::text,
      'motivo', motivo) order by fecha, operacion_mp_id, propuesta_id) from fuera), '[]'::jsonb),
  'huella', (select coalesce(md5(string_agg(propuesta_id::text || ':' || movimiento_id::text || ':' || importe::text || ':'
      || coalesce(contrapartida_id::text, '') || ':' || coalesce(venta_pasarela_id::text, ''), ','
      order by propuesta_id, movimiento_id)), md5('')) from evaluados where motivo is null));
$$;
create function public.consultar_lote_propinas_mp(p_libro uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver')) then
    raise no_data_found;
  end if;
  return finperz_privado.lote_propinas_mp(p_libro);
end;
$$;
create function finperz_privado.confirmar_lote_propinas_mp(p_libro uuid, p_movimientos jsonb, p_huella text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_contexto record; v_movs uuid[]; v_lote jsonb; v_propuestas uuid[];
  v_tanda uuid; v_total bigint; v_cantidad integer; v_actualizadas integer; v_respuesta jsonb;
begin
  if jsonb_typeof(p_movimientos) is distinct from 'array' or jsonb_array_length(p_movimientos) not between 1 and 500 then
    raise sqlstate 'FZ400' using message = 'movimientos: elegí entre 1 y 500 propinas.';
  end if;
  select array(select distinct (x #>> '{}')::uuid from jsonb_array_elements(p_movimientos) x) into v_movs;
  if cardinality(v_movs) <> jsonb_array_length(p_movimientos) then
    raise sqlstate 'FZ400' using message = 'movimientos: no repitas una misma propina.';
  end if;
  if p_huella is null or p_huella !~ '^[0-9a-f]{32}$' then
    raise sqlstate 'FZ400' using message = 'huella: volvé a consultar el grupo de propinas y enviá su huella.';
  end if;
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();
  if v_contexto.actor_tipo <> 'persona' then
    raise insufficient_privilege using constraint = 'propinas_mp_lote_solo_persona',
      message = 'Las propinas de Mercado Pago las confirma una persona.';
  end if;
  perform 1 from public.propuestas p where p.libro_id = p_libro and p.fudo_tipo = 'propina_mp' and p.asiento_id is null
      and not p.descartada and p.corregida_por is null order by p.fecha, p.importacion_id, p.linea for update;
  if exists (select 1 from public.movimientos_mp m join public.propuestas p on p.id = m.propuesta_id
    where m.libro_id = p_libro and m.id = any(v_movs) and p.asiento_id is not null) then
    raise sqlstate 'FZ409' using constraint = 'propinas_mp_lote_ya_confirmada',
      message = 'Alguna de las propinas elegidas ya está confirmada.';
  end if;
  v_lote := finperz_privado.lote_propinas_mp(p_libro);
  if v_lote->>'huella' is distinct from p_huella then
    raise sqlstate 'FZ409' using constraint = 'lote_propinas_mp_cambio',
      message = 'El grupo de propinas cambió mientras lo mirabas. Actualizá y volvé a confirmar.';
  end if;
  if (select count(*) from jsonb_array_elements(v_lote->'elegibles') e
      where (e->>'movimiento_id')::uuid = any(v_movs)) <> cardinality(v_movs) then
    raise sqlstate 'FZ409' using constraint = 'lote_propinas_mp_cambio',
      message = 'Las propinas elegidas ya no están disponibles. Actualizá y volvé a confirmar.';
  end if;
  select array_agg(p.id order by p.fecha, p.importacion_id, p.linea), coalesce(sum(p.importe), 0)
    into v_propuestas, v_total from public.movimientos_mp m join public.propuestas p on p.id = m.propuesta_id
    where m.libro_id = p_libro and m.id = any(v_movs);
  v_cantidad := cardinality(v_propuestas);
  if v_cantidad <> cardinality(v_movs) then
    raise sqlstate 'FZ409' using constraint = 'lote_propinas_mp_cambio',
      message = 'Las propinas elegidas ya no están disponibles. Actualizá y volvé a confirmar.';
  end if;
  insert into public.tandas_propinas_mp (libro_id, creada_por, cantidad, total_centavos, huella)
    values (p_libro, auth.uid(), v_cantidad, v_total, p_huella) returning id into v_tanda;
  update public.propuestas set tanda_propina_id = v_tanda where id = any(v_propuestas);
  get diagnostics v_actualizadas = row_count;
  if v_actualizadas <> v_cantidad then
    raise sqlstate 'FZ409' using constraint = 'lote_propinas_mp_cambio',
      message = 'Las propinas elegidas ya no están disponibles. Actualizá y volvé a confirmar.';
  end if;
  v_respuesta := finperz_privado.confirmar_propuestas(p_libro, to_jsonb(v_propuestas));
  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_lote_propinas_mp', jsonb_build_object(
    'libro_id', p_libro, 'tanda_id', v_tanda, 'propuestas', to_jsonb(v_propuestas), 'cantidad', v_cantidad, 'total_centavos', v_total));
  return v_respuesta || jsonb_build_object('tanda_id', v_tanda, 'cantidad', v_cantidad, 'total_centavos', v_total::text);
end;
$$;
do $migracion$
declare
  v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_viejo text := $a$    when 'descartar_propina_mp' then
      respuesta := finperz_privado.descartar_propina_mp((p_datos->>'libro_id')::uuid, (p_datos->>'propuesta_id')::uuid);$a$;
  v_nuevo text := $n$    when 'descartar_propina_mp' then
      respuesta := finperz_privado.descartar_propina_mp((p_datos->>'libro_id')::uuid, (p_datos->>'propuesta_id')::uuid,
        p_datos->>'respuesta', nullif(p_datos->>'cuenta_id', '')::uuid);
    when 'confirmar_lote_propinas_mp' then
      respuesta := finperz_privado.confirmar_lote_propinas_mp((p_datos->>'libro_id')::uuid, p_datos->'movimientos', p_datos->>'huella');$n$;
begin
  if (length(v_def) - length(replace(v_def, v_viejo, ''))) <> length(v_viejo) then
    raise exception 'No se encontró el bloque de descartar_propina_mp esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_viejo, v_nuevo);
end $migracion$;
-- Reevaluación: rescata lo pendiente de rescate y no vuelve a tocar lo respondido ni lo rescatado a mano.
do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.reevaluar_movimientos_mp(uuid)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_viejo text := $a$  select * into strict v_sujeto from public.sujetos where id = v_libro.sujeto_id;$a$;
  v_nuevo text := $n$  select * into strict v_sujeto from public.sujetos where id = v_libro.sujeto_id;
  perform finperz_privado.rescatar_propinas_mp(p_libro);$n$;
  v_filtro text := $a$    where m.libro_id = p_libro and m.condicion is not null and m.estado_r1 = 'para_r2'$a$;
  v_filtro_nuevo text := $n$    where m.libro_id = p_libro and m.condicion is not null and m.estado_r1 = 'para_r2'
      and m.no_es_propina_en is null and m.revisar_manual_en is null$n$;
begin
  if (length(v_def) - length(replace(v_def, v_viejo, ''))) <> length(v_viejo) then
    raise exception 'No se encontró el inicio de reevaluar_movimientos_mp esperado';
  end if;
  if (length(v_def) - length(replace(v_def, v_filtro, ''))) <> length(v_filtro) then
    raise exception 'No se encontró el filtro de vivos en reevaluar_movimientos_mp';
  end if;
  execute replace(replace(v_def, v_viejo, v_nuevo), v_filtro, v_filtro_nuevo);
end $migracion$;
revoke all on function public.consultar_lote_propinas_mp(uuid) from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.consultar_lote_propinas_mp(uuid) to authenticated;
revoke all on function finperz_privado.descartar_propina_mp(uuid, uuid, text, uuid), finperz_privado.lote_propinas_mp(uuid),
  finperz_privado.confirmar_lote_propinas_mp(uuid, jsonb, text), finperz_privado.rescatar_propinas_mp(uuid),
  finperz_privado.rescatar_propina_revertida(), finperz_privado.rechazar_cambio_tanda_propinas()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

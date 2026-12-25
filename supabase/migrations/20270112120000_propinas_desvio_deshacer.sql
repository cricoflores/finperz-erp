-- #367 (333-B): propinas de Mercado Pago en grupo, confirmar el resto, día con desvío y deshacer un resumen.

-- 1. Dos registros que solo suman. «desvios_aceptados» es el único lugar donde se guarda un desvío aceptado:
-- hoy lo usa Fudo y después Mercado Pago (parte 4 de #326), con su propio «origen».
create table public.respuestas_propina_fudo (
  id uuid primary key default gen_random_uuid(), libro_id uuid not null references public.libros(id),
  propuesta_id uuid not null references public.propuestas(id), tanda_id uuid not null,
  respuesta text not null check (respuesta in ('si', 'no', 'no_se')),
  propina_centavos bigint not null check (propina_centavos > 0),
  respondida_por uuid not null references public.usuarios(id), respondida_en timestamptz not null default now(),
  unique (tanda_id, propuesta_id));
create index respuestas_propina_fudo_libro on public.respuestas_propina_fudo (libro_id, propuesta_id);
create table public.desvios_aceptados (
  id uuid primary key default gen_random_uuid(), libro_id uuid not null references public.libros(id),
  fecha date not null, origen text not null check (origen in ('fudo', 'mercado_pago')),
  billetera_mp_id uuid references public.billeteras_mp(id), cuenta_id uuid references public.cuentas(id),
  diferencia_centavos bigint not null check (diferencia_centavos <> 0),
  asiento_id uuid references public.asientos(id), -- Vacío si aceptar no generó asiento.
  aceptado_por uuid not null references public.usuarios(id), aceptado_en timestamptz not null default now(),
  constraint desvios_aceptados_un_lugar check (num_nonnulls(billetera_mp_id, cuenta_id) = 1));
create index desvios_aceptados_libro on public.desvios_aceptados (libro_id, fecha);
create function finperz_privado.rechazar_cambio_registro() returns trigger language plpgsql set search_path = '' as $$
begin
  raise restrict_violation using constraint = tg_table_name || '_inmutables',
    message = 'Lo que respondió o aceptó una persona no se cambia ni se borra.';
end;
$$;
do $tablas$
declare v_tabla text;
begin
  foreach v_tabla in array array['respuestas_propina_fudo', 'desvios_aceptados'] loop
    execute format('alter table public.%I enable row level security', v_tabla);
    execute format('revoke all on public.%I from public, anon, authenticated, service_role', v_tabla);
    execute format('grant select on public.%I to authenticated', v_tabla);
    execute format('create policy %I on public.%I for select to authenticated
      using (libro_id = any ((select public.libros_visibles_ids())::uuid[]))', v_tabla || '_visibles', v_tabla);
    execute format('create trigger %I before update or delete on public.%I
      for each row execute function finperz_privado.rechazar_cambio_registro()', v_tabla || '_inmutables', v_tabla);
    execute format('create trigger %I before truncate on public.%I
      for each statement execute function finperz_privado.rechazar_cambio_registro()', v_tabla || '_inmutables_truncate', v_tabla);
  end loop;
end $tablas$;

-- 2. Propinas de Fudo cobradas por Mercado Pago. Las mezcladas con otro medio se revisan de a una.
create function finperz_privado.motivo_no_propina_mp(p_venta public.propuestas) returns text
language sql stable set search_path = '' as $$
  select case
    when p_venta.asiento_id is not null then 'ya está confirmada'
    when p_venta.fudo_tipo is distinct from 'venta' or p_venta.sentido = 'salida' or p_venta.descartada then 'está anulada o descartada'
    when p_venta.requiere_ia then 'figura eliminada o anulada en Fudo y sigue en revisión: revisala aparte'
    when coalesce(p_venta.fudo_propina, 0) <= 0 then 'no tiene propina'
    when coalesce((p_venta.fudo_detalle->>'propina_fudo_revisada')::boolean, false) then 'ya tiene la propina revisada'
    when not exists (
      select 1 from public.medios_pago m join public.cuentas c on c.id = m.cuenta_id
      where m.id = p_venta.medio_pago_id and m.libro_id = p_venta.libro_id and m.estado = 'asignado' and m.tipo_destino = 'cuenta'
        and (c.tipo_cuenta = 'billetera_mp'
          or exists (select 1 from public.billeteras_mp b where b.libro_id = m.libro_id
            and c.id in (b.cuenta_acreditar_id, b.cuenta_disponible_id))
          or exists (select 1 from public.mapas_cobro_nodos n where n.libro_id = m.libro_id
            and n.canal = 'mercado_pago' and n.orden = 1 and n.cuenta_id = c.id)
          or (m.nombre ~* 'mercado[\s._-]*pago' and c.rol is distinct from 'caja'
            and coalesce(c.tipo_cuenta, '') not in ('plataforma_delivery', 'pasarela_cobro')))
    ) then 'no se cobró por Mercado Pago'
    -- Una anulación que una persona descartó no cuenta: la venta sigue vigente. La de un día que dio cero sí.
    when exists (
      select 1 from public.propuestas x where x.libro_id = p_venta.libro_id and x.fudo_venta_id = p_venta.fudo_venta_id
        and x.fudo_tipo = 'anulacion' and x.medio_pago_id = p_venta.medio_pago_id
        and (not x.descartada or x.motivo_descarte = 'neto_cero_del_dia')
    ) then 'tiene su anulación en otro renglón: revisala aparte'
    when exists (
      select 1 from public.propuestas o where o.libro_id = p_venta.libro_id and o.fudo_venta_id = p_venta.fudo_venta_id
        and o.fudo_tipo in ('venta', 'anulacion', 'consumo_interno')
        and (not o.descartada or o.motivo_descarte = 'neto_cero_del_dia')
        and o.medio_pago_id is distinct from p_venta.medio_pago_id
    ) then 'mezcla Mercado Pago con otro medio: revisala aparte'
  end;
$$;

-- Sin ventas elegidas trae todas las que se pueden responder juntas; con ventas, solo esas y su huella.
create function public.consultar_propinas_fudo(p_libro uuid, p_ventas uuid[] default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver')) then
    raise no_data_found;
  end if;
  return (select jsonb_build_object('cantidad', count(*), 'propinas_centavos', coalesce(sum(fudo_propina), 0)::text,
      'ventas', coalesce(jsonb_agg(jsonb_build_object('id', id, 'fecha', fecha, 'linea', linea, 'concepto', concepto,
        'importe_centavos', importe::text, 'propina_centavos', fudo_propina::text) order by fecha, linea, id), '[]'),
      'huella', md5(coalesce(jsonb_agg(jsonb_build_array(id, fecha, importe, fudo_propina, medio_pago_id) order by id), '[]')::text))
    from public.propuestas p
    where p.libro_id = p_libro and p.fudo_tipo = 'venta' and p.fudo_propina > 0 and (p_ventas is null or p.id = any(p_ventas))
      and finperz_privado.motivo_no_propina_mp(p) is null);
end;
$$;
revoke all on function public.consultar_propinas_fudo(uuid, uuid[]) from public, anon, service_role;
grant execute on function public.consultar_propinas_fudo(uuid, uuid[]) to authenticated;

create function finperz_privado.resolver_propinas_mp(p_libro uuid, p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_ventas uuid[] := array(select jsonb_array_elements_text(p_datos->'ventas')::uuid);
  v_respuesta text := p_datos->>'respuesta';
  v_tanda uuid := gen_random_uuid();
  v_venta record;
  v_vistas integer := 0;
  v_alcance jsonb;
begin
  if (select actor_tipo from finperz_privado.contexto_actor()) is distinct from 'persona' then
    raise insufficient_privilege using constraint = 'propinas_fudo_solo_persona',
      message = 'Las propinas de Fudo las responde una persona.';
  end if;
  select sujeto_id into v_sujeto from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_sujeto);
  if cardinality(v_ventas) not between 1 and 500 or coalesce(v_respuesta, '') not in ('si', 'no', 'no_se') then
    raise sqlstate 'FZ400' using message = 'Elegí entre 1 y 500 ventas y respondé «sí», «no» o «no sé».';
  end if;
  for v_venta in
    select p.fecha, p.linea, finperz_privado.motivo_no_propina_mp(p) as motivo from public.propuestas p
    where p.libro_id = p_libro and p.id = any(v_ventas) order by p.id for update
  loop
    v_vistas := v_vistas + 1;
    if v_venta.motivo is not null then
      raise sqlstate 'FZ409' using constraint = 'propinas_fudo_venta_no_corresponde',
        message = format('La venta de la línea %s del %s %s. No se guardó ninguna respuesta.',
          v_venta.linea, to_char(v_venta.fecha, 'DD/MM/YYYY'), v_venta.motivo);
    end if;
  end loop;
  if v_vistas <> cardinality(v_ventas) then
    raise sqlstate 'FZ400' using message = 'Hay ventas repetidas o que no son de este libro. No se guardó ninguna respuesta.';
  end if;
  v_alcance := public.consultar_propinas_fudo(p_libro, v_ventas);
  if v_alcance->>'huella' is distinct from p_datos->>'huella_esperada' then
    raise sqlstate 'FZ409' using constraint = 'propinas_fudo_cambio',
      message = 'Las ventas cambiaron mientras las mirabas y no se guardó nada. Revisalas y volvé a responder.';
  end if;

  insert into public.respuestas_propina_fudo (libro_id, propuesta_id, tanda_id, respuesta, propina_centavos, respondida_por)
    select libro_id, id, v_tanda, v_respuesta, fudo_propina, auth.uid() from public.propuestas where id = any(v_ventas);
  -- «No» y «no sé» solo quedan anotadas: la venta sigue pendiente.
  if v_respuesta = 'si' then
    update public.propuestas set fudo_detalle = coalesce(fudo_detalle, '{}') || '{"propina_fudo_revisada": true}',
      corregida_por = auth.uid(), corregida_en = now() where id = any(v_ventas);
  end if;
  perform finperz_privado.auditar(v_sujeto, 'resolver_propinas_mp', jsonb_build_object('libro_id', p_libro, 'tanda_id', v_tanda,
    'respuesta', v_respuesta, 'ventas', to_jsonb(v_ventas), 'propinas_centavos', v_alcance->'propinas_centavos'));
  return jsonb_build_object('libro_id', p_libro, 'tanda_id', v_tanda, 'respuesta', v_respuesta,
    'ventas', v_vistas, 'propinas_centavos', v_alcance->'propinas_centavos');
end;
$$;

-- 3. El día con ventas en revisión o con desvío. Las reglas del asiento siguen en confirmar_resumen_ventas_fudo.
create function finperz_privado.confirmar_dia_fudo(p_libro uuid, p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_fecha date := (p_datos->>'fecha')::date;
  v_sujeto uuid;
  v_res jsonb;
  v_desvios jsonb;
  v_aceptados jsonb := coalesce(nullif(p_datos->'desvios_aceptados', 'null'), '[]');
begin
  if (p_datos ? 'desvios_aceptados' or p_datos ? 'huella_esperada')
     and (select actor_tipo from finperz_privado.contexto_actor()) is distinct from 'persona' then
    if p_datos ? 'desvios_aceptados' then
      raise insufficient_privilege using constraint = 'desvio_solo_persona', message = 'Un desvío lo acepta una persona, de a un día.';
    end if;
    raise insufficient_privilege using constraint = 'resumen_huella_solo_persona',
      message = 'Confirmar el día tal como se lo vio en pantalla es de una persona: un asistente confirma sin «huella_esperada».';
  end if;
  if auth.jwt()->>'actor_tipo' = 'ia' then -- El permiso del agente se bloquea antes que el libro, como en el resumen.
    perform finperz_privado.exigir_permiso_resumen_agente(p_libro);
  end if;
  select sujeto_id into v_sujeto from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_sujeto);
  perform finperz_privado.exigir_periodo_abierto(p_libro, v_fecha); -- Toma el libro: las importaciones esperan.
  if p_datos ? 'huella_esperada' then
    perform 1 from public.propuestas where libro_id = p_libro and fecha = v_fecha and fudo_tipo in ('venta', 'anulacion')
      and asiento_id is null and not descartada order by importacion_id, linea for update;
    if finperz_privado.analizar_dias_fudo(p_libro, date_trunc('month', v_fecha::timestamp)::date, array[v_fecha])->>'huella'
       is distinct from p_datos->>'huella_esperada' then
      raise sqlstate 'FZ409' using constraint = 'resumen_dia_cambio',
        message = 'El día cambió mientras lo mirabas y no se confirmó nada. Revisá los datos y volvé a confirmar.';
    end if;
  end if;

  -- El desvío se mira antes de confirmar: un día que da cero descarta sus ventas y después ya no se vería.
  if v_fecha is not null then -- Sin fecha, el rechazo claro lo da el resumen.
    v_desvios := finperz_privado.desvios_del_dia(public.consultar_desvio_mp(p_libro, date_trunc('month', v_fecha::timestamp)::date, null), v_fecha);
  end if;
  v_res := finperz_privado.confirmar_resumen_ventas_fudo(p_libro, v_fecha);
  if (v_res->>'propuestas')::integer = 0 then return v_res; end if;
  -- Si se rechaza acá, se deshace todo: no queda el asiento ni el descarte.
  if v_aceptados = '[]' and v_desvios <> '[]' then
    raise sqlstate 'FZ409' using constraint = 'resumen_dia_con_desvio',
      message = format('El %s tiene una diferencia con los cobros (%s) y no se confirmó. Revisala o aceptala para confirmar el día igual.',
        to_char(v_fecha, 'DD/MM/YYYY'), (select string_agg(format('%s: %s', d->>'billetera',
          finperz_privado.pesos_texto((d->>'diferencia_centavos')::bigint)), '; ') from jsonb_array_elements(v_desvios) d));
  elsif (select jsonb_agg(jsonb_build_array(d->'billetera_id', d->'diferencia_centavos') order by d->>'billetera_id') from jsonb_array_elements(v_aceptados) d)
    is distinct from (select jsonb_agg(jsonb_build_array(d->'billetera_id', d->'diferencia_centavos') order by d->>'billetera_id') from jsonb_array_elements(v_desvios) d) then
    raise sqlstate 'FZ409' using constraint = 'resumen_desvio_cambio',
      message = 'La diferencia cambió desde que la viste y no se confirmó nada. Mirala de nuevo antes de aceptarla.';
  end if;
  insert into public.desvios_aceptados (libro_id, fecha, origen, billetera_mp_id, cuenta_id, diferencia_centavos, asiento_id, aceptado_por)
    select p_libro, v_fecha, 'fudo', case when d->>'canal' = 'mp' then (d->>'billetera_id')::uuid end,
      case when d->>'canal' <> 'mp' then (d->>'billetera_id')::uuid end, (d->>'diferencia_centavos')::bigint,
      (v_res->>'asiento_id')::uuid, auth.uid() from jsonb_array_elements(v_desvios) d;
  if v_desvios <> '[]' then
    perform finperz_privado.auditar(v_sujeto, 'aceptar_desvio', jsonb_build_object(
      'libro_id', p_libro, 'fecha', v_fecha, 'origen', 'fudo', 'asiento_id', v_res->'asiento_id', 'desvios', v_desvios));
  end if;
  return v_res || jsonb_build_object('desvios_aceptados', v_desvios, 'pendientes_revision_centavos', (
    select coalesce(sum(case when fudo_tipo = 'anulacion' or sentido = 'salida' then -importe else importe end), 0)::text
    from public.propuestas where libro_id = p_libro and fecha = v_fecha and fudo_tipo in ('venta', 'anulacion')
      and asiento_id is null and not descartada));
end;
$$;
-- Los avisos que frenan el día, con la diferencia que la persona tiene que ver.
create function finperz_privado.desvios_del_dia(p_desvio jsonb, p_fecha date) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('billetera_id', a->'billetera_id', 'billetera', a->'billetera', 'canal', a->'canal',
    'diferencia_centavos', a->'detalle'->'diferencia_centavos') order by a->>'billetera_id'), '[]')
  from jsonb_array_elements(p_desvio->'avisos') a
  where a->>'fecha' = p_fecha::text and (a->>'resultado' like 'desvio\_mp%' or a->>'resultado' like 'posible\_cruce\_%');
$$;

-- 4. Deshacer un resumen que confirmó una persona, con el mismo comando que ya deshace el de un asistente.
-- Una fila abre la protección de las ventas solo para ese asiento y dentro de esa transacción.
create table finperz_privado.resumenes_deshechos (
  asiento_id uuid primary key references public.asientos(id), deshecho_por uuid not null references public.usuarios(id),
  transaccion xid8 not null default pg_current_xact_id());
alter table finperz_privado.resumenes_deshechos enable row level security;
create policy resumenes_deshechos_solo_interno on finperz_privado.resumenes_deshechos
  as restrictive for all to authenticated using (false) with check (false);
revoke all on finperz_privado.resumenes_deshechos from public, anon, authenticated, service_role;
create trigger resumenes_deshechos_inmutables before update or delete on finperz_privado.resumenes_deshechos
  for each row execute function finperz_privado.rechazar_cambio_registro();
create function finperz_privado.es_resumen_fudo(p_asiento uuid) returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from public.propuestas where asiento_id = p_asiento and fudo_tipo in ('venta', 'anulacion'));
$$;

revoke all on function finperz_privado.rechazar_cambio_registro(), finperz_privado.motivo_no_propina_mp(public.propuestas),
  finperz_privado.resolver_propinas_mp(uuid, jsonb), finperz_privado.confirmar_dia_fudo(uuid, jsonb),
  finperz_privado.desvios_del_dia(jsonb, date), finperz_privado.es_resumen_fudo(uuid) from public, anon, authenticated, service_role;

-- 5. Cambios puntuales sobre las funciones vigentes: cada texto tiene que estar una sola vez.
do $cambios$
declare
  v_cambio record;
  v_def text;
begin
  for v_cambio in select * from (values
    (1, 'finperz_privado.analizar_dias_fudo(uuid,date,date[])', $a$a->>'resultado' as resultado
$a$, $b$a->>'resultado' as resultado,
      a->'detalle'->>'diferencia_centavos' as diferencia
$b$),
    (2, 'finperz_privado.analizar_dias_fudo(uuid,date,date[])', $a$  desvios as materialized (
    select$a$, $b$  desvio as materialized (select public.consultar_desvio_mp(p_libro, p_mes, null) as mes),
  desvios as materialized (
    select$b$),
    (3, 'finperz_privado.analizar_dias_fudo(uuid,date,date[])', $a$jsonb_array_elements(public.consultar_desvio_mp(p_libro, p_mes, null)->'avisos') a$a$,
      $b$desvio, jsonb_array_elements(mes->'avisos') a$b$),
    (4, 'finperz_privado.analizar_dias_fudo(uuid,date,date[])', $a$as total,
      coalesce(sum(v.propina)$a$, $b$as total,
      coalesce(sum(v.importe) filter (where v.en_revision), 0) as total_en_revision,
      coalesce(sum(v.propina)$b$),
    (5, 'finperz_privado.analizar_dias_fudo(uuid,date,date[])', $a$'en_revision', d.en_revision,
$a$, $b$'en_revision', d.en_revision,
      'en_revision_centavos', d.total_en_revision::text, 'desvios', finperz_privado.desvios_del_dia((select mes from desvio), d.fecha),
$b$),
    (6, 'finperz_privado.analizar_dias_fudo(uuid,date,date[])', $a$jsonb_build_array(fecha, billetera_id, resultado)$a$,
      $b$jsonb_build_array(fecha, billetera_id, resultado, diferencia)$b$),
    (7, 'finperz_privado.rechazar_cambio_propuesta()', $a$  raise restrict_violation using$a$, $b$  if tg_op = 'UPDATE' and new.asiento_id is null
     and (to_jsonb(new) - 'asiento_id' - 'estado') = (to_jsonb(old) - 'asiento_id' - 'estado')
     and exists (
       select 1 from finperz_privado.resumenes_deshechos r join public.asientos a on a.revierte_a = r.asiento_id
       where r.asiento_id = old.asiento_id and r.transaccion = pg_current_xact_id() and a.transaccion = pg_current_xact_id()
     ) then
    return new;
  end if;
  raise restrict_violation using$b$),
    (8, 'finperz_privado.revertir_asiento(uuid,date,text,text,text)', $a$
  if v_original.tipo = 'reversa' then$a$, $b$  if finperz_privado.es_resumen_fudo(p_asiento) and not exists (select 1 from public.asientos where revierte_a = p_asiento)
     and not exists (select 1 from public.resumenes_agente where asiento_id = p_asiento)
     and not exists (select 1 from finperz_privado.resumenes_deshechos where asiento_id = p_asiento and transaccion = pg_current_xact_id()) then
    raise sqlstate 'FZ409' using constraint = 'resumen_fudo_reversa_propia',
      message = 'Un resumen de ventas de Fudo se deshace con «revertir resumen de ventas»: va con la fecha del día y devuelve las ventas a la bandeja.';
  end if;

  if v_original.tipo = 'reversa' then$b$),
    (9, 'public.revertir_resumen_ventas_fudo(uuid,uuid,date,text)', $a$  if not found then raise no_data_found; end if;
$a$, $b$  if not found then
    select a.libro_id, a.fecha, (select min(r.registrado_en) from public.asientos r where r.revierte_a = a.id)
      into v_resumen.libro_id, v_resumen.fecha, v_resumen.revertido_en
      from public.asientos a where a.id = p_asiento
        and exists (select 1 from public.libros l where l.id = a.libro_id and public.tiene_permiso(l.sujeto_id, 'ver'))
        and (finperz_privado.es_resumen_fudo(a.id) or exists (select 1 from finperz_privado.resumenes_deshechos d where d.asiento_id = a.id))
      for update of a;
    if not found then raise no_data_found; end if;
  end if;
$b$),
    (10, 'public.revertir_resumen_ventas_fudo(uuid,uuid,date,text)', $a$  update public.resumenes_agente set revertido_en = $a$,
      $b$  if v_resumen.id is null then
    insert into finperz_privado.resumenes_deshechos (asiento_id, deshecho_por) values (p_asiento, auth.uid());
  end if;
  update public.resumenes_agente set revertido_en = $b$),
    (11, 'public.revertir_resumen_ventas_fudo(uuid,uuid,date,text)', $a$format('Reversa del resumen de ventas Fudo %s confirmado por el agente "%s"',
      to_char(v_resumen.fecha, 'DD/MM/YYYY'), v_resumen.agente_nombre)$a$, $b$format('Reversa del resumen de ventas Fudo %s',
      to_char(v_resumen.fecha, 'DD/MM/YYYY')) || coalesce(format(' confirmado por el agente "%s"', nullif(v_resumen.agente_nombre, '')), '')$b$),
    (12, 'public.ejecutar_comando(uuid,text,jsonb)', $a$      respuesta := finperz_privado.confirmar_resumen_ventas_fudo((p_datos->>'libro_id')::uuid, (p_datos->>'fecha')::date);
$a$, $b$      respuesta := finperz_privado.confirmar_dia_fudo((p_datos->>'libro_id')::uuid, p_datos);
    when 'resolver_propinas_mp' then
      respuesta := finperz_privado.resolver_propinas_mp((p_datos->>'libro_id')::uuid, p_datos);
$b$),
    -- A3: si una persona deshizo un resumen de ese día, el asistente no lo vuelve a confirmar.
    (13, 'finperz_privado.fallas_previas_dia_fudo(uuid,date)', $a$fecha = p_fecha and revertido_en is not null
  ) then$a$, $b$fecha = p_fecha and revertido_en is not null
  ) or exists (
    select 1 from finperz_privado.resumenes_deshechos d join public.asientos a on a.id = d.asiento_id
    where a.libro_id = p_libro and a.fecha = p_fecha
  ) then$b$)
  ) c(orden, firma, antes, despues) order by orden loop
    v_def := pg_get_functiondef(v_cambio.firma::regprocedure);
    if (length(v_def) - length(replace(v_def, v_cambio.antes, ''))) <> length(v_cambio.antes) then
      raise exception 'La función % no tiene el texto esperado (cambio %)', v_cambio.firma, v_cambio.orden;
    end if;
    execute replace(v_def, v_cambio.antes, v_cambio.despues);
  end loop;
end $cambios$;

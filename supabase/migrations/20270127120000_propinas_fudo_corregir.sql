-- #385: corregir una propina de Fudo, con snapshot de cuentas del resumen y protecciones. Sin pantalla ni versión.
alter table public.propuestas
  add column cuenta_cobro_resumen_id uuid, add column cuenta_venta_resumen_id uuid,
  add constraint propuestas_cuentas_resumen_fk foreign key (libro_id, cuenta_cobro_resumen_id) references public.cuentas (libro_id, id),
  add constraint propuestas_cuentas_resumen_venta_fk foreign key (libro_id, cuenta_venta_resumen_id) references public.cuentas (libro_id, id),
  add constraint propuestas_cuentas_resumen_juntas check ((cuenta_cobro_resumen_id is null) = (cuenta_venta_resumen_id is null)),
  add constraint propuestas_cuentas_resumen_con_asiento check (cuenta_cobro_resumen_id is null or asiento_id is not null);
do $p$
declare v_def text := pg_get_functiondef('finperz_privado.rechazar_cambio_propuesta()'::regprocedure);
  v_a text := $a$     and (to_jsonb(new) - 'asiento_id' - 'estado') = (to_jsonb(old) - 'asiento_id' - 'estado')$a$;
  v_b text := $b$     and new.cuenta_cobro_resumen_id is null and new.cuenta_venta_resumen_id is null
     and (to_jsonb(new) - 'asiento_id' - 'estado' - 'cuenta_cobro_resumen_id' - 'cuenta_venta_resumen_id') = (to_jsonb(old) - 'asiento_id' - 'estado' - 'cuenta_cobro_resumen_id' - 'cuenta_venta_resumen_id')$b$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> 2 * length(v_a) then raise exception 'Falta ancla de rechazar_cambio_propuesta'; end if;
  execute replace(v_def, v_a, v_b);
end;
$p$;
do $p$
declare v_def text := pg_get_functiondef('finperz_privado.confirmar_resumen_ventas_fudo(uuid,date)'::regprocedure);
  v_c text[][] := array[
    [$a$  v_ids uuid[] := '{}';$a$, $a$  v_ids uuid[] := '{}'; v_cobros uuid[] := '{}'; v_ventas uuid[] := '{}'; v_motivo_omitida text;$a$],
    [$a$    if v_prop.requiere_ia then$a$, $a$    if finperz_privado.anulacion_fudo_espera_deshacer(v_prop) then
      v_omitidas_revision := v_omitidas_revision + 1; if v_linea_omitida is null then v_linea_omitida := v_prop.linea; end if;
      v_motivo_omitida := 'Deshacé primero la corrección de la venta.'; continue;
    end if;
    if v_prop.requiere_ia then$a$],
    [$a$    v_ids := array_append(v_ids, v_prop.id);$a$, $a$    v_ids := array_append(v_ids, v_prop.id);
    v_cobros := array_append(v_cobros, v_cuenta_cobro); v_ventas := array_append(v_ventas, v_cuenta_venta);$a$],
    [$a$        message = format('La propuesta de la línea %s requiere revisión antes de confirmar el resumen diario.', v_linea_omitida);$a$,
     $a$        message = coalesce(v_motivo_omitida, format('La propuesta de la línea %s requiere revisión antes de confirmar el resumen diario.', v_linea_omitida));$a$],
    [$a$  update public.propuestas set asiento_id = v_asiento.id where id = any(v_ids);$a$,
     $a$  update public.propuestas p set asiento_id = v_asiento.id, cuenta_cobro_resumen_id = x.cobro_id, cuenta_venta_resumen_id = x.venta_id
  from unnest(v_ids, v_cobros, v_ventas) as x(id, cobro_id, venta_id) where p.id = x.id;$a$]
  ];
begin
  for i in 1 .. array_length(v_c, 1) loop
    if length(v_def) - length(replace(v_def, v_c[i][1], '')) <> length(v_c[i][1]) then raise exception 'Falta ancla % en confirmar_resumen_ventas_fudo', i; end if;
    v_def := replace(v_def, v_c[i][1], v_c[i][2]);
  end loop;
  execute v_def;
end;
$p$;
do $p$
declare v_def text := pg_get_functiondef('public.revertir_resumen_ventas_fudo(uuid,uuid,date,text)'::regprocedure);
  v_a text := $a$  select r.* into v_resumen from public.resumenes_agente r$a$;
  v_b text := $b$  select l.id into v_libro.id from public.libros l
    where l.id = coalesce((select r.libro_id from public.resumenes_agente r where r.asiento_id = p_asiento), (select a.libro_id from public.asientos a where a.id = p_asiento))
      and public.tiene_permiso(l.sujeto_id, 'ver');
  if v_libro.id is null then raise no_data_found; end if;
  select * into strict v_libro from public.libros where id = v_libro.id for no key update;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select r.* into v_resumen from public.resumenes_agente r$b$;
  v_c text := $c$  update public.propuestas set asiento_id = null where asiento_id = p_asiento;$c$;
  v_d text := $d$  if exists (
    select 1 from public.correcciones_propina c join public.propuestas p on p.id = c.propuesta_id and p.libro_id = c.libro_id
    where c.libro_id = v_libro.id and c.origen = 'fudo' and c.caso_fudo in ('era_consumo','incluia_propina') and p.asiento_id = p_asiento
      and not exists (select 1 from public.correcciones_propina d where d.anterior_id = c.id)
  ) then
    raise sqlstate 'FZ409' using constraint = 'resumen_fudo_con_correccion_propina',
      message = 'El resumen tiene una corrección de propina vigente: deshacela antes de revertir el resumen.';
  end if;
  update public.propuestas set asiento_id = null, cuenta_cobro_resumen_id = null, cuenta_venta_resumen_id = null where asiento_id = p_asiento;$d$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta ancla 1 de revertir_resumen_ventas_fudo'; end if;
  v_def := replace(v_def, v_a, v_b);
  if length(v_def) - length(replace(v_def, v_c, '')) <> length(v_c) then raise exception 'Falta ancla 2 de revertir_resumen_ventas_fudo'; end if;
  execute replace(v_def, v_c, v_d);
end;
$p$;
alter table public.correcciones_propina
  drop constraint correcciones_propina_destino_check,
  add constraint correcciones_propina_destino_check check (destino in ('venta', 'cuenta', 'propina', 'revisar', 'deshacer')),
  add column caso_fudo text check (caso_fudo in ('era_consumo', 'incluia_propina', 'deshacer')),
  add column fudo_venta_id text check (fudo_venta_id is null or length(btrim(fudo_venta_id)) between 1 and 120),
  add constraint correcciones_propina_fudo_campos check (origen <> 'fudo' or (propuesta_id is not null and movimiento_mp_id is null
    and fudo_venta_id is not null and caso_fudo in ('era_consumo', 'incluia_propina', 'deshacer'))),
  add constraint correcciones_propina_mp_sin_caso_fudo check (origen <> 'mp' or caso_fudo is null),
  add constraint correcciones_propina_fudo_destino check (origen <> 'fudo' or (caso_fudo = 'era_consumo' and destino = 'venta')
    or (caso_fudo = 'incluia_propina' and destino = 'propina') or (caso_fudo = 'deshacer' and destino = 'deshacer')),
  add constraint correcciones_propina_fudo_asientos check (origen <> 'fudo' or (asiento_nuevo_id is not null
    and asiento_vigente_id is not null and reversa_id is null and asiento_corregido_id is null));
create index correcciones_propina_fudo_venta on public.correcciones_propina (libro_id, fudo_venta_id, propuesta_id, corregida_en, id) where origen = 'fudo';
alter table public.respuestas_propina_fudo
  alter column tanda_id drop not null,
  drop constraint respuestas_propina_fudo_respuesta_check,
  add constraint respuestas_propina_fudo_respuesta_check check (respuesta in ('si', 'no', 'no_se', 'era_consumo', 'incluia_propina')),
  add column motivo text check (motivo is null or length(btrim(motivo)) between 1 and 300);
create function finperz_privado.anulacion_fudo_espera_deshacer(p_prop public.propuestas)
returns boolean language sql stable set search_path = '' as $$
  select p_prop.fudo_tipo = 'anulacion' and exists (select 1 from public.correcciones_propina c
    where c.libro_id = p_prop.libro_id and c.origen = 'fudo' and c.fudo_venta_id = p_prop.fudo_venta_id
      and c.caso_fudo in ('era_consumo', 'incluia_propina') and not exists (select 1 from public.correcciones_propina d where d.anterior_id = c.id));
$$;
do $p$
declare v_def text := pg_get_functiondef('finperz_privado.analizar_dias_fudo(uuid,date,date[])'::regprocedure);
  v_a text := $a$      finperz_privado.propina_fudo_frena(p) as frena, p.requiere_ia as en_revision,$a$;
  v_b text := $b$      finperz_privado.propina_fudo_frena(p) as frena, p.requiere_ia or finperz_privado.anulacion_fudo_espera_deshacer(p) as en_revision,$b$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta ancla en analizar_dias_fudo'; end if;
  execute replace(v_def, v_a, v_b);
end;
$p$;
create or replace function finperz_privado.exigir_cadena_correccion_propina() returns trigger language plpgsql set search_path = '' as $$
declare v_ant public.correcciones_propina;
begin
  if new.origen = 'fudo' then
    if new.caso_fudo = 'deshacer' and new.anterior_id is null then
      raise sqlstate 'FZ400' using constraint = 'correcciones_propina_deshacer_con_anterior', message = 'Una corrección de deshacer tiene que indicar la corrección que deshace.';
    end if;
    if exists (select 1 from public.propuestas p where p.id = new.propuesta_id and p.libro_id = new.libro_id)
      and not exists (select 1 from public.propuestas p where p.id = new.propuesta_id and p.libro_id = new.libro_id and p.fudo_venta_id = new.fudo_venta_id) then
      raise sqlstate 'FZ400' using constraint = 'correcciones_propina_fudo_venta', message = 'La corrección de Fudo tiene que corresponder a una venta de este libro.';
    end if;
  end if;
  if new.anterior_id is not null then
    select * into v_ant from public.correcciones_propina c where c.id = new.anterior_id and c.libro_id = new.libro_id;
    if found then
      if v_ant.origen is distinct from new.origen then
        raise sqlstate 'FZ400' using constraint = 'correcciones_propina_cadena_mismo_origen', message = 'Una corrección encadenada tiene que ser del mismo origen que la anterior.';
      elsif new.origen = 'mp' and v_ant.movimiento_mp_id is distinct from new.movimiento_mp_id then
        raise sqlstate 'FZ400' using constraint = 'correcciones_propina_cadena_mismo_movimiento', message = 'Una corrección encadenada tiene que ser del mismo movimiento que la anterior.';
      elsif new.origen = 'fudo' and (new.caso_fudo <> 'deshacer' or v_ant.caso_fudo not in ('era_consumo', 'incluia_propina')
        or v_ant.propuesta_id is distinct from new.propuesta_id or v_ant.fudo_venta_id is distinct from new.fudo_venta_id) then
        raise sqlstate 'FZ400' using constraint = 'correcciones_propina_cadena_fudo', message = 'Una corrección encadenada de Fudo solo puede deshacer una corrección de la misma venta.';
      end if;
    end if;
  end if;
  return new;
end;
$$;
create or replace function finperz_privado.exigir_fudo_correccion_unica() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.origen = 'fudo' and new.anterior_id is null and new.caso_fudo in ('era_consumo', 'incluia_propina') and exists (
    select 1 from public.correcciones_propina c where c.libro_id = new.libro_id and c.origen = 'fudo' and c.fudo_venta_id = new.fudo_venta_id
      and c.caso_fudo = new.caso_fudo and c.anterior_id is null and not exists (select 1 from public.correcciones_propina d where d.anterior_id = c.id)
  ) then
    raise sqlstate 'FZ409' using constraint = 'correccion_propina_fudo_ya_vigente', message = 'Ya hay una corrección vigente de ese caso para la venta: deshacela antes de cargar otra.';
  end if;
  return new;
end;
$$;
create trigger correcciones_propina_fudo_unica before insert on public.correcciones_propina for each row execute function finperz_privado.exigir_fudo_correccion_unica();
create or replace function finperz_privado.frenar_reversa_propina_mp() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from finperz_privado.correcciones_en_curso c where c.asiento_id = new.revierte_a and c.xact = pg_current_xact_id()) then return new; end if;
  if exists (select 1 from public.correcciones_propina c where c.asiento_nuevo_id = new.revierte_a and c.origen = 'fudo') then
    raise sqlstate 'FZ409' using constraint = 'asiento_propina_fudo_usar_deshacer', message = 'Este asiento de corrección de propina de Fudo no se revierte aparte: usá Deshacer.';
  end if;
  if exists (select 1 from public.propuestas p where p.asiento_id = new.revierte_a and p.fudo_tipo = 'propina_mp')
    or exists (select 1 from public.movimientos_mp m join public.propuestas p on p.id = m.propuesta_id and p.libro_id = m.libro_id
      where p.asiento_id = new.revierte_a and m.par_traspaso_id is null and (m.no_es_propina_en is not null or m.estado_r1 = 'confirmada_otra_cuenta'))
    or exists (select 1 from public.correcciones_propina c where c.asiento_nuevo_id = new.revierte_a) then
    raise sqlstate 'FZ409' using constraint = 'asiento_propina_mp_usar_corregir', message = 'Este asiento de Mercado Pago no se revierte aparte: usá Corregir.';
  end if;
  return new;
end;
$$;
do $p$
declare v_def text := pg_get_functiondef('finperz_privado.propina_fudo_frena(public.propuestas)'::regprocedure);
  v_a text := $a$    when coalesce(p_venta.fudo_propina, 0) <= 0
      or coalesce((p_venta.fudo_detalle->>'propina_fudo_revisada')::boolean, false) then false$a$;
  v_b text := $b$    when coalesce(p_venta.fudo_propina, 0) <= 0
      or coalesce((p_venta.fudo_detalle->>'propina_fudo_revisada')::boolean, false)
      or (select r.respuesta from public.respuestas_propina_fudo r where r.libro_id = p_venta.libro_id and r.propuesta_id = p_venta.id
          order by r.respondida_en desc, r.id desc limit 1) in ('era_consumo', 'incluia_propina') then false$b$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta ancla de propina_fudo_frena'; end if;
  execute replace(v_def, v_a, v_b);
end;
$p$;
do $p$
declare v_def text := pg_get_functiondef('finperz_privado.motivo_no_propina_mp(public.propuestas)'::regprocedure);
  v_a text := $a$    when p_venta.requiere_ia then 'figura eliminada o anulada en Fudo y sigue en revisión: revisala aparte'$a$;
  v_b text := $b$    when p_venta.requiere_ia then 'figura eliminada o anulada en Fudo y sigue en revisión: revisala aparte'
    when (select r.respuesta from public.respuestas_propina_fudo r where r.libro_id = p_venta.libro_id and r.propuesta_id = p_venta.id
      order by r.respondida_en desc, r.id desc limit 1) in ('era_consumo', 'incluia_propina') then 'ya tiene guardada una respuesta de corrección de propina'$b$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta ancla de motivo_no_propina_mp'; end if;
  execute replace(v_def, v_a, v_b);
end;
$p$;
do $p$
declare v_def text := pg_get_functiondef('finperz_privado.venta_fudo_de_movimiento_mp(uuid)'::regprocedure);
  v_a text := $a$        coalesce(sum((
          select coalesce(sum(cp.importe_centavos), 0) from public.correcciones_propina cp
          where cp.libro_id = p.libro_id and cp.origen = 'fudo' and cp.propuesta_id = p.id
        )), 0)::bigint as propina_corregida$a$;
  v_b text := $b$        coalesce(sum((
          select coalesce(sum(cp.importe_centavos), 0) from public.correcciones_propina cp
          where cp.libro_id = p.libro_id and cp.origen = 'fudo' and cp.propuesta_id = p.id and cp.caso_fudo = 'era_consumo'
            and not exists (select 1 from public.correcciones_propina d where d.anterior_id = cp.id)
        )), 0)::bigint as propina_corregida$b$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta ancla de venta_fudo_de_movimiento_mp'; end if;
  execute replace(v_def, v_a, v_b);
end;
$p$;
create function finperz_privado.cuentas_resumen_fudo(p_libro uuid, p_prop public.propuestas)
returns table (cobro_id uuid, venta_id uuid, bloqueo text) language plpgsql stable set search_path = '' as $$
declare v_msg constant text := 'Este día se confirmó antes de que la app guardara cómo se registró cada venta. No podemos corregir su propina automáticamente: revisalo con tu contador.';
  v_n integer; v_venta uuid; v_cobro uuid; v_medio public.medios_pago;
begin
  if p_prop.cuenta_cobro_resumen_id is not null and p_prop.cuenta_venta_resumen_id is not null then
    return query select p_prop.cuenta_cobro_resumen_id, p_prop.cuenta_venta_resumen_id, null::text; return;
  end if;
  select * into v_medio from public.medios_pago m where m.id = p_prop.medio_pago_id and m.libro_id = p_libro;
  if v_medio.id is null or exists (select 1 from public.asientos a where a.id = p_prop.asiento_id and a.libro_id = p_libro and v_medio.actualizado_en >= a.registrado_en)
    or exists (select 1 from public.propuestas a where a.libro_id = p_libro and a.asiento_id = p_prop.asiento_id and (a.fudo_tipo = 'anulacion' or a.sentido = 'salida')) then
    return query select null::uuid, null::uuid, v_msg; return;
  end if;
  select count(distinct r.cuenta_id), (array_agg(distinct r.cuenta_id))[1] into v_n, v_venta from public.renglones r join public.cuentas c on c.id = r.cuenta_id and c.libro_id = p_libro
  where r.asiento_id = p_prop.asiento_id and c.rol in ('ventas_salon', 'ventas_delivery');
  v_cobro := case when v_medio.tipo_destino = 'cuenta_corriente_clientes' then p_prop.cliente_cuenta_id else p_prop.cuenta_origen_id end;
  if v_n <> 1 or v_cobro is null or not exists (select 1 from public.renglones r where r.asiento_id = p_prop.asiento_id and r.cuenta_id = v_cobro) then
    return query select null::uuid, null::uuid, v_msg; return;
  end if;
  return query select v_cobro, v_venta, null::text;
end;
$$;
create function finperz_privado.bloqueo_fudo(p_cod text, p_msg text, p_huella text, p_prop public.propuestas, p_caso text, p_sin boolean default false)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('bloqueo_codigo', p_cod, 'bloqueo', p_msg, 'huella', p_huella, 'propuesta_id', p_prop.id,
    'caso', p_caso, 'fudo_venta_id', p_prop.fudo_venta_id, 'sin_asiento', p_sin, 'asientos_previstos', '[]'::jsonb);
$$;
create function finperz_privado.datos_correccion_propina_fudo(p_libro uuid, p_propuesta uuid, p_caso text, p_importe bigint, p_correccion uuid, p_cuenta uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare v_libro public.libros; v_prop public.propuestas; v_corr public.correcciones_propina; v_base public.asientos; v_modo text; v_fecha date; v_importe bigint; v_cobro uuid; v_venta uuid; v_propinas uuid; v_debe uuid; v_haber uuid;
  v_saldo bigint; v_saldo_fin bigint; v_delta bigint := 0; v_anul boolean; v_tot_a bigint; v_tot_b bigint; v_tope bigint; v_sin boolean := false; v_resp text; v_mp_op text; v_mp_imp bigint; v_aviso_mp text; v_aviso_deudor text; v_aviso_sin text; v_prev jsonb := '[]'::jsonb; v_h0 text; v_msg text;
begin
  select * into v_libro from public.libros where id = p_libro; if not found then raise no_data_found; end if;
  if p_caso is null or p_caso not in ('era_consumo', 'incluia_propina', 'deshacer') then raise sqlstate 'FZ400' using message = 'caso: indicá era_consumo, incluia_propina o deshacer.'; end if;
  if (p_caso = 'deshacer') <> (p_correccion is not null) then raise sqlstate 'FZ400' using message = case when p_caso = 'deshacer' then 'correccion_id: indicá la corrección que querés deshacer.' else 'correccion_id: solo se indica para deshacer.' end; end if;
  if (p_caso = 'incluia_propina') <> (p_importe is not null) then raise sqlstate 'FZ400' using message = case when p_caso = 'incluia_propina' then 'importe_centavos: escribí cuánto del consumo era propina.' else 'importe_centavos: solo se indica cuando el consumo incluía propina.' end; end if;
  if p_caso = 'incluia_propina' and p_importe <= 0 then raise sqlstate 'FZ400' using message = 'importe_centavos: escribí un importe mayor a cero.'; end if;
  if p_cuenta is not null then raise sqlstate 'FZ400' using message = 'cuenta_id: todavía no se permite elegir una cuenta al corregir una propina de Fudo.'; end if;
  if p_propuesta is null and p_correccion is not null then select c.propuesta_id into p_propuesta from public.correcciones_propina c where c.id = p_correccion and c.libro_id = p_libro and c.origen = 'fudo'; end if;
  select * into v_prop from public.propuestas p where p.id = p_propuesta and p.libro_id = p_libro; if not found then raise no_data_found; end if;
  v_h0 := md5(jsonb_build_array(p_libro, p_propuesta, p_caso, p_importe, p_correccion, p_cuenta)::text);
  if not public.propinas_activadas(p_libro) then return finperz_privado.bloqueo_fudo('propinas_desactivadas', 'Las propinas están desactivadas en este libro: activalas antes de corregir una propina.', v_h0, v_prop, p_caso); end if;
  v_importe := case when p_caso = 'incluia_propina' then p_importe when p_caso = 'era_consumo' then coalesce(v_prop.fudo_propina, 0) else 0 end;
  select exists (select 1 from public.propuestas a where a.libro_id = p_libro and a.fudo_venta_id = v_prop.fudo_venta_id and a.id <> v_prop.id
      and a.fudo_tipo = 'anulacion' and (not a.descartada or a.motivo_descarte = 'neto_cero_del_dia')),
    coalesce(sum(c.importe_centavos) filter (where c.caso_fudo = 'era_consumo'), 0)::bigint,
    coalesce(sum(c.importe_centavos) filter (where c.caso_fudo = 'incluia_propina'), 0)::bigint
  into v_anul, v_tot_a, v_tot_b from public.correcciones_propina c where c.libro_id = p_libro and c.origen = 'fudo' and c.fudo_venta_id = v_prop.fudo_venta_id
    and c.caso_fudo in ('era_consumo', 'incluia_propina') and c.anterior_id is null and not exists (select 1 from public.correcciones_propina d where d.anterior_id = c.id);
  if p_caso = 'deshacer' then
    select * into v_corr from public.correcciones_propina c where c.id = p_correccion and c.libro_id = p_libro and c.origen = 'fudo' and c.caso_fudo in ('era_consumo', 'incluia_propina');
    if not found or v_corr.propuesta_id <> v_prop.id then return finperz_privado.bloqueo_fudo('propina_fudo_correccion_no_corresponde', 'La corrección indicada no corresponde a esta venta.', v_h0, v_prop, p_caso); end if;
    if exists (select 1 from public.correcciones_propina d where d.anterior_id = v_corr.id) then return finperz_privado.bloqueo_fudo('propina_fudo_ya_deshecha', 'La corrección ya se deshizo.', v_h0, v_prop, p_caso); end if;
    select * into v_base from public.asientos a where a.id = v_corr.asiento_nuevo_id and a.libro_id = p_libro;
    if not found then raise sqlstate 'FZ409' using message = 'No se encontró el asiento de la corrección.'; end if;
    v_importe := v_corr.importe_centavos;
    select (select r.cuenta_id from public.renglones r where r.asiento_id = v_base.id and r.haber > 0 order by r.orden limit 1),
      (select r.cuenta_id from public.renglones r where r.asiento_id = v_base.id and r.debe > 0 order by r.orden limit 1) into v_debe, v_haber;
    select r.cuenta_id into v_venta from public.renglones r join public.cuentas c on c.id = r.cuenta_id and c.libro_id = p_libro
      where r.asiento_id = v_base.id and c.rol in ('ventas_salon', 'ventas_delivery') limit 1;
    if v_venta is null then raise sqlstate 'FZ409' using message = 'No se encontró la cuenta de Ventas de la corrección.'; end if;
  else
    if v_prop.fudo_tipo <> 'venta' or v_prop.sentido <> 'entrada' or v_prop.descartada or v_prop.requiere_ia or v_prop.fudo_venta_id is null then
      return finperz_privado.bloqueo_fudo('propina_fudo_venta_no_corresponde', 'Solo se puede corregir una venta de Fudo vigente y fuera de revisión.', v_h0, v_prop, p_caso);
    end if;
    if v_anul then return finperz_privado.bloqueo_fudo('propina_fudo_venta_anulada', 'La venta tiene una anulación: no se corrige una venta anulada.', v_h0, v_prop, p_caso); end if;
    if exists (select 1 from public.propuestas o where o.libro_id = p_libro and o.fudo_venta_id = v_prop.fudo_venta_id and o.id <> v_prop.id
        and o.fudo_tipo in ('venta', 'consumo_interno') and not o.descartada) then
      return finperz_privado.bloqueo_fudo('propina_fudo_venta_varios_pagos', 'Esta venta tiene varios pagos o medios: por ahora no se puede corregir su propina. Deshacer una corrección anterior sí se permite.', v_h0, v_prop, p_caso);
    end if;
    if (p_caso = 'era_consumo' and v_tot_a > 0) or (p_caso = 'incluia_propina' and v_tot_b > 0) then
      return finperz_privado.bloqueo_fudo('propina_fudo_caso_ya_corregido', 'Ya hay una corrección vigente de ese caso para la venta: deshacela antes de cargar otra.', v_h0, v_prop, p_caso);
    end if;
    if p_caso = 'era_consumo' and v_importe <= 0 then
      return finperz_privado.bloqueo_fudo('propina_fudo_sin_propina_marcada', 'Esta venta no tiene propina marcada: para pasar consumo a propinas usá «El consumo incluía propina».', v_h0, v_prop, p_caso);
    end if;
    if p_caso = 'incluia_propina' then
      v_tope := greatest(0, v_prop.importe - v_tot_b);
      if v_importe > v_tope then return finperz_privado.bloqueo_fudo('propina_fudo_tope', format('El importe supera el consumo asentado que queda disponible (%s).', finperz_privado.pesos_texto(v_tope)), v_h0, v_prop, p_caso); end if;
    end if;
    if v_prop.asiento_id is null then
      v_sin := true;
      if exists (select 1 from public.periodos pe where pe.libro_id = p_libro and pe.mes = date_trunc('month', v_prop.fecha::timestamp)::date and pe.aprobado_por is null) then
        return finperz_privado.bloqueo_fudo('periodo_con_cierre_preparado', 'El período tiene un cierre preparado. Descartá el cierre antes de corregir.', v_h0, v_prop, p_caso, true);
      end if;
    else
      select * into v_base from public.asientos a where a.id = v_prop.asiento_id and a.libro_id = p_libro; if not found then raise no_data_found; end if;
      select f.cobro_id, f.venta_id, f.bloqueo into v_cobro, v_venta, v_msg from finperz_privado.cuentas_resumen_fudo(p_libro, v_prop) f;
      if v_msg is not null then return finperz_privado.bloqueo_fudo('propina_fudo_dia_anterior', v_msg, v_h0, v_prop, p_caso); end if;
      if not finperz_privado.cuenta_para_propuestas(v_libro, v_cobro) or not finperz_privado.cuenta_para_propuestas(v_libro, v_venta) then
        return finperz_privado.bloqueo_fudo('propina_fudo_cuenta_no_disponible', 'La cuenta que usó el resumen ya no está activa o no es imputable: no se reemplaza por la de hoy.', v_h0, v_prop, p_caso);
      end if;
      if p_caso = 'incluia_propina' then
        select id into v_propinas from public.cuentas where libro_id = p_libro and rol = 'propinas' limit 1;
        if v_propinas is null or not finperz_privado.cuenta_para_propuestas(v_libro, v_propinas) then
          return finperz_privado.bloqueo_fudo('propina_fudo_sin_cuenta_propinas', 'La cuenta de Propinas a distribuir no está activa o no es imputable.', v_h0, v_prop, p_caso);
        end if;
        v_debe := v_venta; v_haber := v_propinas;
      else v_debe := v_cobro; v_haber := v_venta; end if;
    end if;
  end if;
  if p_caso = 'deshacer' and (not finperz_privado.cuenta_para_propuestas(v_libro, v_debe) or not finperz_privado.cuenta_para_propuestas(v_libro, v_haber)) then
    return finperz_privado.bloqueo_fudo('propina_fudo_cuenta_no_disponible', 'La cuenta que usó la corrección ya no está activa o no es imputable: no se reemplaza por la de hoy.', v_h0, v_prop, p_caso);
  end if;
  if not v_sin then
    if exists (select 1 from public.periodos pe where pe.libro_id = p_libro and pe.mes = date_trunc('month', coalesce(v_base.fecha, v_prop.fecha)::timestamp)::date and pe.aprobado_por is not null) then
      v_modo := 'cerrado'; v_fecha := finperz_privado.primer_dia_abierto(p_libro, coalesce(v_base.fecha, v_prop.fecha));
    else v_modo := 'abierto'; v_fecha := coalesce(v_base.fecha, v_prop.fecha); end if;
    if exists (select 1 from public.periodos pe where pe.libro_id = p_libro and pe.mes = date_trunc('month', v_fecha::timestamp)::date and pe.aprobado_por is null) then
      return finperz_privado.bloqueo_fudo('periodo_con_cierre_preparado', 'El período tiene un cierre preparado. Descartá el cierre antes de corregir.', v_h0, v_prop, p_caso);
    end if;
  end if;
  select coalesce(sum(r.haber - r.debe), 0)::bigint into v_saldo from public.renglones r join public.cuentas c on c.id = r.cuenta_id and c.libro_id = p_libro and c.rol = 'propinas';
  if not v_sin then
    if exists (select 1 from public.cuentas c where c.libro_id = p_libro and c.rol = 'propinas' and c.id = v_haber) then v_delta := v_delta + v_importe; end if;
    if exists (select 1 from public.cuentas c where c.libro_id = p_libro and c.rol = 'propinas' and c.id = v_debe) then v_delta := v_delta - v_importe; end if;
    v_prev := jsonb_build_array(jsonb_build_object('tipo', case when p_caso = 'deshacer' then 'deshacer' else 'nuevo' end,
      'fecha', v_fecha::text, 'debe_cuenta_id', v_debe, 'haber_cuenta_id', v_haber, 'importe_centavos', v_importe::text, 'cita_asiento', v_base.numero));
  end if;
  v_saldo_fin := v_saldo + v_delta;
  if v_saldo_fin < 0 then v_aviso_deudor := format('Propinas a distribuir queda con %s entregados de más; se compensa con las próximas propinas.', finperz_privado.pesos_texto(-v_saldo_fin)); end if;
  if v_sin then
    v_aviso_sin := case when p_caso = 'era_consumo'
      then format('Respuesta guardada. No genera asiento; se conserva la anterior. Al confirmar el día se asientan %s. Los %s no entran solos a Ventas: después de confirmarlo, volvé a “Corregir esta propina”.', finperz_privado.pesos_texto(v_prop.importe), finperz_privado.pesos_texto(v_prop.fudo_propina))
      else 'Respuesta guardada. No genera asiento; se conserva la anterior. Después de confirmar el día, corregí esta venta para pasar la propina.' end;
  end if;
  if p_caso <> 'deshacer' and v_prop.fudo_venta_id is not null then
    select m.operacion_mp_id, m.monto_neto_centavos into v_mp_op, v_mp_imp from public.movimientos_mp m where m.libro_id = p_libro and m.estado_r1 = 'confirmada_propina'
      and exists (select 1 from finperz_privado.venta_fudo_de_movimiento_mp(m.id) f where f.identificada and f.propuesta_id = v_prop.id)
    order by m.fecha, m.operacion_mp_id limit 1;
    if found then v_aviso_mp := format('Esta venta ya tiene %s en Propinas por Mercado Pago%s. Corregí también ese movimiento para que no quede dos veces.',
      finperz_privado.pesos_texto(v_mp_imp), case when v_mp_op is not null then format(' (operación %s)', v_mp_op) else '' end); end if;
  end if;
  select r.respuesta into v_resp from public.respuestas_propina_fudo r where r.libro_id = p_libro and r.propuesta_id = v_prop.id order by r.respondida_en desc, r.id desc limit 1;
  return jsonb_build_object('bloqueo_codigo', null, 'bloqueo', null, 'huella', md5(jsonb_build_array(p_libro, p_propuesta, p_caso, p_correccion, p_importe, p_cuenta,
    v_prop.asiento_id, v_prop.importe, v_prop.fudo_propina, v_prop.descartada, v_anul, case when p_caso = 'deshacer' then v_corr.id end, v_modo, v_fecha, v_debe, v_haber, v_cobro, v_venta,
    v_tot_a, v_tot_b, v_saldo, public.propinas_activadas(p_libro))::text), 'propuesta_id', v_prop.id, 'caso', p_caso,
    'fudo_venta_id', v_prop.fudo_venta_id, 'modo_mes', case when v_sin then 'sin_asiento' else v_modo end, 'sin_asiento', v_sin,
    'fecha_asiento', v_fecha::text, 'importe_centavos', v_importe::text, 'cuenta_cobro_id', v_cobro, 'cuenta_venta_id', v_venta,
    'debe_cuenta_id', v_debe, 'haber_cuenta_id', v_haber, 'asiento_base_id', case when v_sin then null else v_base.id end, 'asiento_base_numero', case when v_sin then null else v_base.numero end,
    'anterior_id', case when p_caso = 'deshacer' then v_corr.id end, 'asientos_previstos', v_prev,
    'saldo_propinas_antes', v_saldo::text, 'saldo_propinas_despues', v_saldo_fin::text, 'queda_deudor', v_saldo_fin < 0,
    'aviso_mp', v_aviso_mp, 'aviso_deudor', v_aviso_deudor, 'aviso_sin_asiento', v_aviso_sin, 'respuesta_anterior', v_resp);
end;
$$;
create function public.previsualizar_correccion_propina_fudo(p_libro uuid, p_propuesta uuid, p_caso text, p_importe_centavos bigint default null, p_correccion uuid default null, p_cuenta uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_libro public.libros; v_ctx record; v_d jsonb;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  select * into v_ctx from finperz_privado.contexto_actor();
  if v_ctx.actor_tipo <> 'persona' or v_ctx.canal = 'mcp' or auth.jwt()->>'credencial_id' is not null then raise insufficient_privilege using constraint = 'propina_fudo_corregir_solo_persona', message = 'Solo una persona puede corregir una propina de Fudo.'; end if;
  select * into v_libro from public.libros l where l.id = p_libro and public.tiene_permiso(l.sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  v_d := finperz_privado.datos_correccion_propina_fudo(p_libro, p_propuesta, p_caso, p_importe_centavos, p_correccion, p_cuenta);
  return jsonb_build_object('propuesta_id', v_d->'propuesta_id', 'caso', v_d->'caso', 'puede_confirmar', (v_d->>'bloqueo_codigo') is null,
    'bloqueo_codigo', v_d->'bloqueo_codigo', 'bloqueo', v_d->'bloqueo', 'huella', v_d->>'huella', 'modo_mes', v_d->>'modo_mes', 'fecha_asiento', v_d->'fecha_asiento',
    'importe_centavos', v_d->'importe_centavos', 'sin_asiento', (v_d->>'sin_asiento')::boolean, 'cuenta_cobro_id', v_d->'cuenta_cobro_id',
    'cuenta_venta_id', v_d->'cuenta_venta_id', 'asientos_previstos', coalesce(v_d->'asientos_previstos', '[]'::jsonb),
    'saldo_propinas', jsonb_build_object('antes', v_d->>'saldo_propinas_antes', 'despues', v_d->>'saldo_propinas_despues', 'queda_deudor', (v_d->>'queda_deudor')::boolean),
    'aviso_mp', v_d->'aviso_mp', 'aviso_deudor', v_d->'aviso_deudor', 'aviso_sin_asiento', v_d->'aviso_sin_asiento', 'aviso', coalesce(v_d->'aviso_mp', v_d->'aviso_deudor', v_d->'aviso_sin_asiento'),
    'respuesta_anterior', v_d->'respuesta_anterior', 'anterior_id', v_d->'anterior_id', 'asiento_base_id', v_d->'asiento_base_id',
    'asiento_base_numero', v_d->'asiento_base_numero', 'historial', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'caso', c.caso_fudo,
      'destino', c.destino, 'importe_centavos', c.importe_centavos::text, 'motivo', c.motivo, 'corregida_por', c.corregida_por,
      'corregida_en', c.corregida_en, 'anterior_id', c.anterior_id, 'asiento_nuevo_id', c.asiento_nuevo_id) order by c.corregida_en, c.id)
      from public.correcciones_propina c where c.libro_id = p_libro and c.origen = 'fudo' and c.fudo_venta_id = v_d->>'fudo_venta_id'), '[]'::jsonb));
end;
$$;
create function finperz_privado.corregir_propina_fudo(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_libro public.libros; v_ctx record; v_prop public.propuestas; v_d jsonb; v_prop_id uuid; v_caso text; v_importe bigint;
  v_correccion uuid; v_cuenta uuid; v_motivo text; v_huella text; v_codigo text; v_fecha date; v_debe uuid; v_haber uuid; v_asiento_id uuid; v_id uuid; v_anterior uuid; v_destino text; v_importe_real bigint;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  select * into v_ctx from finperz_privado.contexto_actor();
  if v_ctx.actor_tipo <> 'persona' or v_ctx.canal = 'mcp' or auth.jwt()->>'credencial_id' is not null then raise insufficient_privilege using constraint = 'propina_fudo_corregir_solo_persona', message = 'Solo una persona puede corregir una propina de Fudo.'; end if;
  v_prop_id := nullif(p_datos->>'propuesta_id', '')::uuid; v_caso := p_datos->>'caso';
  if nullif(p_datos->>'importe_centavos', '') is not null then
    if p_datos->>'importe_centavos' !~ '^[0-9]{1,18}$' then raise sqlstate 'FZ400' using message = 'importe_centavos: indicá centavos enteros no negativos.'; end if;
    v_importe := (p_datos->>'importe_centavos')::bigint;
  end if;
  v_correccion := nullif(p_datos->>'correccion_id', '')::uuid; v_cuenta := nullif(p_datos->>'cuenta_id', '')::uuid;
  v_motivo := nullif(btrim(coalesce(p_datos->>'motivo', '')), ''); v_huella := p_datos->>'huella';
  if v_motivo is null or length(v_motivo) > 300 then raise sqlstate 'FZ400' using message = 'motivo: indicá entre 1 y 300 caracteres.'; end if;
  if v_huella is null or v_huella !~ '^[0-9a-f]{32}$' then raise sqlstate 'FZ400' using message = 'huella: volvé a mirar la vista previa y enviá su huella.'; end if;
  select * into v_libro from public.libros l where l.id = p_libro and public.tiene_permiso(l.sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if v_prop_id is null and v_correccion is not null then select c.propuesta_id into v_prop_id from public.correcciones_propina c where c.id = v_correccion and c.libro_id = p_libro and c.origen = 'fudo'; end if;
  if v_prop_id is null then raise sqlstate 'FZ400' using message = 'propuesta_id: indicá la venta de Fudo.'; end if;
  select p.fudo_venta_id into v_prop.fudo_venta_id from public.propuestas p where p.id = v_prop_id and p.libro_id = p_libro; if not found then raise no_data_found; end if;
  perform 1 from public.propuestas p where p.libro_id = p_libro and (p.id = v_prop_id or (v_prop.fudo_venta_id is not null and p.fudo_venta_id = v_prop.fudo_venta_id)) order by p.id for update;
  select * into v_prop from public.propuestas p where p.id = v_prop_id and p.libro_id = p_libro;
  v_d := finperz_privado.datos_correccion_propina_fudo(p_libro, v_prop_id, v_caso, v_importe, v_correccion, v_cuenta);
  if v_d->>'bloqueo_codigo' is not null then raise sqlstate 'FZ409' using constraint = v_d->>'bloqueo_codigo', message = coalesce(v_d->>'bloqueo', 'No se puede corregir esta propina.'); end if;
  if v_huella is distinct from (v_d->>'huella') then raise sqlstate 'FZ409' using constraint = 'correccion_propina_cambio', message = 'La vista previa cambió mientras la mirabas. Actualizá y volvé a confirmar.'; end if;
  v_importe_real := (v_d->>'importe_centavos')::bigint;
  if (v_d->>'sin_asiento')::boolean then
    insert into public.respuestas_propina_fudo (libro_id, propuesta_id, tanda_id, respuesta, propina_centavos, motivo, respondida_por)
    values (p_libro, v_prop.id, null, v_caso, v_importe_real, v_motivo, auth.uid());
    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propina_fudo', jsonb_build_object('libro_id', p_libro, 'propuesta_id', v_prop.id,
      'caso', v_caso, 'sin_asiento', true, 'propina_centavos', v_importe_real::text, 'motivo', v_motivo, 'respuesta_anterior', v_d->'respuesta_anterior'));
    return jsonb_build_object('id', null, 'propuesta_id', v_prop.id, 'caso', v_caso, 'sin_asiento', true, 'importe_centavos', v_importe_real::text,
      'respuesta', v_caso, 'aviso', v_d->>'aviso_sin_asiento', 'respuesta_anterior', v_d->'respuesta_anterior', 'saldo_propinas', jsonb_build_object(
        'antes', v_d->>'saldo_propinas_antes', 'despues', v_d->>'saldo_propinas_despues', 'queda_deudor', (v_d->>'queda_deudor')::boolean));
  end if;
  v_fecha := (v_d->>'fecha_asiento')::date; v_debe := (v_d->>'debe_cuenta_id')::uuid; v_haber := (v_d->>'haber_cuenta_id')::uuid;
  v_anterior := nullif(v_d->>'anterior_id', '')::uuid;
  v_destino := case when v_caso = 'era_consumo' then 'venta' when v_caso = 'incluia_propina' then 'propina' else 'deshacer' end;
  insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
  values (p_libro, v_fecha, 'manual', left(case when v_caso = 'deshacer'
      then format('Reversa por deshacer de propina Fudo de la venta %s (cita asiento %s): %s', v_prop.fudo_venta_id, v_d->>'asiento_base_numero', v_motivo)
      else format('%s de la venta %s (cita asiento %s): %s', case when v_caso = 'era_consumo' then 'Corrección de propina Fudo (era consumo)' else 'Corrección de propina Fudo (incluía propina)' end,
        v_prop.fudo_venta_id, v_d->>'asiento_base_numero', v_motivo) end, 300), auth.uid(), v_ctx.actor_tipo, v_ctx.canal) returning id into v_asiento_id;
  insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
  values (v_asiento_id, 1, v_debe, v_importe_real, 0, v_libro.moneda_base), (v_asiento_id, 2, v_haber, 0, v_importe_real, v_libro.moneda_base);
  if v_prop.sucursal_id is not null or v_prop.turno_id is not null then insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, turno_id, actualizado_por)
    select r.id, p_libro, v_prop.sucursal_id, v_prop.turno_id, auth.uid() from public.renglones r
    where r.asiento_id = v_asiento_id and r.cuenta_id = (v_d->>'cuenta_venta_id')::uuid limit 1; end if;
  insert into public.correcciones_propina (libro_id, origen, propuesta_id, anterior_id, fudo_venta_id, asiento_nuevo_id, asiento_vigente_id,
    destino, caso_fudo, importe_centavos, motivo, corregida_por)
  values (p_libro, 'fudo', v_prop.id, v_anterior, v_prop.fudo_venta_id, v_asiento_id, v_asiento_id, v_destino, v_caso, v_importe_real, v_motivo, auth.uid()) returning id into v_id;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propina_fudo', jsonb_build_object('libro_id', p_libro, 'propuesta_id', v_prop.id,
    'correccion_id', v_id, 'anterior_id', v_anterior, 'caso', v_caso, 'importe_centavos', v_importe_real::text, 'modo_mes', v_d->>'modo_mes',
    'fecha_asiento', v_fecha::text, 'asiento_nuevo_id', v_asiento_id, 'motivo', v_motivo));
  return jsonb_build_object('id', v_id, 'propuesta_id', v_prop.id, 'caso', v_caso, 'destino', v_destino, 'sin_asiento', false,
    'importe_centavos', v_importe_real::text, 'modo_mes', v_d->>'modo_mes', 'fecha_asiento', v_fecha::text, 'asiento_nuevo_id', v_asiento_id,
    'asiento_vigente_id', v_asiento_id, 'anterior_id', v_anterior, 'cuentas', jsonb_build_object('debe', v_debe, 'haber', v_haber),
    'saldo_propinas', jsonb_build_object('antes', v_d->>'saldo_propinas_antes', 'despues', v_d->>'saldo_propinas_despues', 'queda_deudor', (v_d->>'queda_deudor')::boolean),
    'aviso_mp', v_d->'aviso_mp', 'aviso_deudor', v_d->'aviso_deudor');
end;
$$;
do $p$
declare v_def text := pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure);
  v_a text := $a$    when 'corregir_propina_mp' then
      respuesta := finperz_privado.corregir_propina_mp((p_datos->>'libro_id')::uuid, p_datos);$a$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta ancla dispatch corregir_propina_mp'; end if;
  v_def := replace(v_def, v_a, v_a || $n$
    when 'corregir_propina_fudo' then
      respuesta := finperz_privado.corregir_propina_fudo((p_datos->>'libro_id')::uuid, p_datos);$n$);
  v_a := $a$    if p_operacion = 'corregir_propina_mp' then$a$;
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta ancla reintento en ejecutar_comando'; end if;
  v_def := replace(v_def, v_a, $b$    if p_operacion = 'corregir_propina_fudo' and ((select actor_tipo from finperz_privado.contexto_actor()) <> 'persona'
      or (select canal from finperz_privado.contexto_actor()) = 'mcp' or auth.jwt()->>'credencial_id' is not null) then
      raise insufficient_privilege using constraint = 'propina_fudo_corregir_solo_persona', message = 'Solo una persona puede corregir una propina de Fudo.';
    end if;
    if p_operacion in ('corregir_propina_mp', 'corregir_propina_fudo') then$b$);
  execute v_def;
end;
$p$;
revoke all on function public.previsualizar_correccion_propina_fudo(uuid, uuid, text, bigint, uuid, uuid),
  finperz_privado.datos_correccion_propina_fudo(uuid, uuid, text, bigint, uuid, uuid), finperz_privado.corregir_propina_fudo(uuid, jsonb),
  finperz_privado.cuentas_resumen_fudo(uuid, public.propuestas), finperz_privado.bloqueo_fudo(text, text, text, public.propuestas, text, boolean),
  finperz_privado.exigir_cadena_correccion_propina(), finperz_privado.exigir_fudo_correccion_unica(), finperz_privado.frenar_reversa_propina_mp(),
  finperz_privado.rechazar_cambio_correccion_propina(), finperz_privado.exigir_referencias_correccion_propina(),
  finperz_privado.proteger_movimiento_relacionado_mp(), finperz_privado.proteger_venta_relacionada_correccion(),
  finperz_privado.venta_fudo_de_movimiento_mp(uuid), finperz_privado.propina_fudo_frena(public.propuestas), finperz_privado.motivo_no_propina_mp(public.propuestas),
  finperz_privado.anulacion_fudo_espera_deshacer(public.propuestas)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp, finperz_correos, finperz_lectura_saldos, finperz_cotizador, finperz_aprobador;
grant execute on function public.previsualizar_correccion_propina_fudo(uuid, uuid, text, bigint, uuid, uuid) to authenticated;

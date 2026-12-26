-- #384-B (parte de #384): corregir una propina de Mercado Pago ya confirmada.
-- Sin versión ni pantalla. Los códigos de cuenta se resuelven por rol.
-- 1. Integridad de la tabla y cadena de correcciones.
alter table public.correcciones_propina
  add constraint correcciones_propina_mp_movimiento check (origen <> 'mp' or movimiento_mp_id is not null);
create function finperz_privado.exigir_cadena_correccion_propina() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.anterior_id is not null and exists (select 1 from public.correcciones_propina a
      where a.id = new.anterior_id and a.libro_id = new.libro_id)
    and not exists (select 1 from public.correcciones_propina a
      where a.id = new.anterior_id and a.libro_id = new.libro_id and a.movimiento_mp_id is not distinct from new.movimiento_mp_id) then
    raise sqlstate 'FZ400' using constraint = 'correcciones_propina_cadena_mismo_movimiento',
      message = 'Una corrección encadenada tiene que ser del mismo movimiento que la anterior.';
  end if;
  return new;
end;
$$;
create trigger correcciones_propina_cadena_mismo_movimiento before insert on public.correcciones_propina
  for each row execute function finperz_privado.exigir_cadena_correccion_propina();
-- 2. Freno a la reversa común y rescate histórico repetible.
create function finperz_privado.frenar_reversa_propina_mp() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from finperz_privado.correcciones_en_curso c
      where c.asiento_id = new.revierte_a and c.xact = pg_current_xact_id()) then return new; end if;
  if exists (select 1 from public.propuestas p where p.asiento_id = new.revierte_a and p.fudo_tipo = 'propina_mp')
    or exists (select 1 from public.movimientos_mp m join public.propuestas p on p.id = m.propuesta_id and p.libro_id = m.libro_id
      where p.asiento_id = new.revierte_a and m.par_traspaso_id is null
        and (m.no_es_propina_en is not null or m.estado_r1 = 'confirmada_otra_cuenta'))
    or exists (select 1 from public.correcciones_propina c where c.asiento_nuevo_id = new.revierte_a) then
    raise sqlstate 'FZ409' using constraint = 'asiento_propina_mp_usar_corregir',
      message = 'Este asiento de Mercado Pago no se revierte aparte: usá Corregir.';
  end if;
  return new;
end;
$$;
create trigger asientos_frenar_reversa_propina before insert on public.asientos
  for each row when (new.revierte_a is not null) execute function finperz_privado.frenar_reversa_propina_mp();
do $parche$
declare v_def text := pg_get_functiondef('finperz_privado.rescatar_propina_revertida()'::regprocedure);
  v_a text := $a$      and p.fudo_tipo = 'propina_mp';$a$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta el ancla de rescatar_propina_revertida'; end if;
  execute replace(v_def, v_a, $n$      and p.fudo_tipo = 'propina_mp'
      and not exists (select 1 from finperz_privado.correcciones_en_curso c
        where c.asiento_id = new.revierte_a and c.xact = pg_current_xact_id());$n$);
end;
$parche$;
do $parche$
declare v_def text := pg_get_functiondef('finperz_privado.rescatar_propinas_mp(uuid)'::regprocedure);
  v_a text := $a$    where p.libro_id = p_libro and p.id = m.propuesta_id and p.fudo_tipo = 'propina_mp' and p.asiento_id is not null;$a$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta el ancla de rescatar_propinas_mp'; end if;
  execute replace(v_def, v_a, $n$    where p.libro_id = p_libro and p.id = m.propuesta_id and p.fudo_tipo = 'propina_mp' and p.asiento_id is not null
      and m.estado_r1 is distinct from 'corregida';$n$);
end;
$parche$;
do $parche$
declare v_def text := pg_get_functiondef('finperz_privado.descartar_propina_mp(uuid,uuid,text,uuid)'::regprocedure);
  v_decl text := $a$declare v_libro public.libros; v_prop public.propuestas; v_mov public.movimientos_mp;$a$;
  v_branch text := $a$  if p_respuesta = 'no_se' then$a$;
  v_ret text := $a$'estado_r1', v_estado, 'contrapartida_id', case when p_respuesta = 'no_se' then null else v_cuenta end);$a$;
  v_before text := $n$  select jsonb_build_object('identificada', f.identificada, 'numero', f.numero,
      'propuesta_id', f.propuesta_id, 'propina_marcada_centavos', f.propina_marcada_centavos::text)
    into v_venta_fudo
    from finperz_privado.venta_fudo_de_movimiento_mp((select x.id from public.movimientos_mp x
      where x.libro_id = p_libro and x.propuesta_id = p_propuesta limit 1)) f;
  if p_respuesta = 'no_se' then$n$;
begin
  if length(v_def) - length(replace(v_def, 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.', '')) <> length('La propuesta ya está confirmada. Para corregirla, revertí su asiento.') then raise exception 'Falta el mensaje de descartar_propina_mp'; end if;
  v_def := replace(v_def, 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.',
    'La propuesta ya está confirmada. Para cambiarla, usá Corregir.');
  if length(v_def) - length(replace(v_def, v_decl, '')) <> length(v_decl) or length(v_def) - length(replace(v_def, v_branch, '')) <> length(v_branch)
    or length(v_def) - length(replace(v_def, v_ret, '')) <> length(v_ret) then raise exception 'Falta el bloque de descartar_propina_mp'; end if;
  v_def := replace(v_def, v_decl, v_decl || ' v_venta_fudo jsonb;');
  v_def := replace(v_def, v_branch, v_before);
  v_def := replace(v_def, v_ret,
    $n$'estado_r1', v_estado, 'contrapartida_id', case when p_respuesta = 'no_se' then null else v_cuenta end,
    'venta_fudo', v_venta_fudo);$n$);
  execute v_def;
end;
$parche$;
-- RESCATE_PROPINAS_MP_INICIO
do $rescate$
declare v_rescatadas integer;
begin
  update public.movimientos_mp m
    set estado_r1 = 'para_r2', condicion = 'revisar', propuesta_id = null, venta_pasarela_id = null,
      aviso = 'Fijate si ya lo cargaste a mano', revisar_manual_en = coalesce(m.revisar_manual_en, now())
  from public.propuestas p
  where p.id = m.propuesta_id and p.libro_id = m.libro_id and m.no_es_propina_en is not null and p.asiento_id is not null
    and m.estado_r1 is distinct from 'corregida'
    and exists (select 1 from public.asientos r where r.libro_id = p.libro_id and r.revierte_a = p.asiento_id);
  get diagnostics v_rescatadas = row_count;
  raise notice 'Propinas MP: rescate de % fila(s) a para_r2.', v_rescatadas;
end;
$rescate$;
-- RESCATE_PROPINAS_MP_FIN
-- 3. Cálculo compartido de la vista previa y el comando.
create function finperz_privado.datos_correccion_propina_mp(p_libro uuid, p_movimiento uuid, p_destino text, p_cuenta uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_libro public.libros; v_mov public.movimientos_mp; v_prop public.propuestas; v_ult public.correcciones_propina;
  v_bill public.billeteras_mp; v_asi public.asientos; v_cta public.cuentas; v_ult_id uuid;
  v_asiento_billetera uuid; v_asiento_vigente uuid; v_cuenta_vigente uuid; v_cuenta_billetera uuid;
  v_cuenta_debe uuid; v_cuenta_nueva uuid; v_cobro uuid; v_importe bigint; v_modo text; v_fecha date; v_fecha_billetera date;
  v_vigente_pase boolean := false; v_es_pase boolean := false; v_hay_reversa boolean := false; v_hay_nuevo boolean := false;
  v_rev_debe uuid; v_rev_haber uuid; v_new_debe uuid; v_new_haber uuid; v_vigente_sin_nuevo uuid;
  v_rol_v boolean; v_rol_n boolean; v_rol_d boolean; v_rol_b boolean; v_toca_propinas boolean;
  v_saldo_antes bigint; v_saldo_despues bigint; v_delta bigint := 0; v_previstos jsonb := '[]'::jsonb;
  v_huella text; v_codigo text; v_bloqueo text;
begin
  select * into strict v_libro from public.libros where id = p_libro;
  if p_destino is null or p_destino not in ('venta', 'cuenta', 'propina', 'revisar') then raise sqlstate 'FZ400' using message = 'destino: indicá venta, cuenta, propina o revisar.'; end if;
  if (p_destino = 'cuenta') <> (p_cuenta is not null) then raise sqlstate 'FZ400' using message = 'cuenta_id: solo se indica cuando el destino es cuenta.'; end if;
  select * into v_mov from public.movimientos_mp m where m.id = p_movimiento and m.libro_id = p_libro;
  if not found then raise no_data_found; end if;
  select * into v_ult from public.correcciones_propina c where c.libro_id = p_libro and c.movimiento_mp_id = p_movimiento
    and not exists (select 1 from public.correcciones_propina n where n.anterior_id = c.id) limit 1;
  select * into v_prop from public.propuestas p where p.id = v_mov.propuesta_id and p.libro_id = p_libro;
  select * into v_bill from public.billeteras_mp b where b.id = v_mov.billetera_mp_id and b.libro_id = p_libro;
  if v_mov.par_traspaso_id is not null then
    return jsonb_build_object('bloqueo_codigo', 'propina_mp_corregir_pase', 'bloqueo', 'Un pase entre billeteras no se corrige como propina.',
      'huella', md5(p_movimiento::text || p_destino || coalesce(p_cuenta::text, '')), 'asientos_previstos', '[]'::jsonb);
  end if;
  if v_prop.id is null or v_prop.asiento_id is null or v_mov.estado_r1 not in ('confirmada_propina', 'confirmada_otra_cuenta', 'corregida')
    or (v_prop.fudo_tipo is distinct from 'propina_mp' and v_mov.no_es_propina_en is null)
    or (v_ult.id is not null and (v_ult.destino = 'revisar' or v_ult.asiento_vigente_id is null))
    or v_bill.id is null or v_prop.contrapartida_id is null then
    return jsonb_build_object('bloqueo_codigo', 'propina_mp_no_corregible', 'bloqueo', 'Este movimiento no tiene una propina confirmada que se pueda corregir.',
      'huella', md5(p_movimiento::text || p_destino || coalesce(p_cuenta::text, '')), 'asientos_previstos', '[]'::jsonb);
  end if;
  v_importe := v_prop.importe; v_cuenta_billetera := v_bill.cuenta_disponible_id;
  v_asiento_billetera := v_prop.asiento_id; v_asiento_vigente := v_prop.asiento_id;
  v_cobro := v_mov.venta_pasarela_id;
  if v_ult.id is not null then
    v_ult_id := v_ult.id; v_asiento_billetera := v_ult.asiento_billetera_id; v_asiento_vigente := v_ult.asiento_vigente_id;
    v_cobro := coalesce(v_cobro, v_ult.venta_pasarela_id);
  end if;
  select * into v_asi from public.asientos a where a.id = v_asiento_vigente and a.libro_id = p_libro;
  if v_asi.id is null then
    return jsonb_build_object('bloqueo_codigo', 'propina_mp_no_corregible', 'bloqueo', 'No se encontró el asiento vigente.',
      'huella', md5(p_movimiento::text || p_destino || coalesce(p_cuenta::text, '')), 'asientos_previstos', '[]'::jsonb);
  end if;
  select
    (select r.cuenta_id from public.renglones r where r.asiento_id = v_asi.id and r.debe > 0 order by r.orden limit 1),
    (select r.cuenta_id from public.renglones r where r.asiento_id = v_asi.id and r.haber > 0 order by r.orden limit 1)
  into v_cuenta_debe, v_cuenta_vigente;
  if v_cuenta_debe is null or v_cuenta_vigente is null then
    return jsonb_build_object('bloqueo_codigo', 'propina_mp_no_corregible', 'bloqueo', 'No se encontraron los renglones del asiento vigente.',
      'huella', md5(p_movimiento::text || p_destino || coalesce(p_cuenta::text, '')), 'asientos_previstos', '[]'::jsonb);
  end if;
  v_vigente_pase := v_cuenta_debe is distinct from v_cuenta_billetera;
  select fecha into v_fecha_billetera from public.asientos where id = v_asiento_billetera and libro_id = p_libro;
  if p_destino = 'cuenta' then
    select * into v_cta from public.cuentas c where c.id = p_cuenta and c.libro_id = p_libro;
    if v_cta.id is null or not finperz_privado.cuenta_para_propuestas(v_libro, p_cuenta) then raise sqlstate 'FZ400' using message = 'La cuenta elegida no está activa, no es imputable o no es de la moneda del libro.'; end if;
    if v_cta.rol = 'propinas' then raise sqlstate 'FZ400' using message = 'Para pasar a Propinas usá el destino propina.'; end if;
    if p_cuenta = v_cuenta_billetera then raise sqlstate 'FZ400' using message = 'La cuenta elegida no puede ser la propia billetera.'; end if;
    v_cuenta_nueva := p_cuenta;
  elsif p_destino = 'venta' then
    v_cuenta_nueva := v_bill.cuenta_acreditar_id;
    if not finperz_privado.cuenta_para_propuestas(v_libro, v_cuenta_nueva) then raise sqlstate 'FZ409' using message = 'La cuenta de acreditación de la billetera no está activa o no es imputable.'; end if;
  elsif p_destino = 'propina' then
    select id into v_cuenta_nueva from public.cuentas c where c.libro_id = p_libro and c.rol = 'propinas' limit 1;
    if v_cuenta_nueva is null or not finperz_privado.cuenta_para_propuestas(v_libro, v_cuenta_nueva) then raise sqlstate 'FZ409' using message = 'La cuenta de Propinas a distribuir no está activa o no es imputable.'; end if;
  end if;
  if exists (select 1 from public.periodos pe where pe.libro_id = p_libro
      and pe.mes = date_trunc('month', v_asi.fecha::timestamp)::date and pe.aprobado_por is not null) then
    v_modo := 'cerrado'; v_fecha := finperz_privado.primer_dia_abierto(p_libro, v_asi.fecha);
  else v_modo := 'abierto'; v_fecha := v_asi.fecha; end if;
  if exists (select 1 from public.periodos pe where pe.libro_id = p_libro
      and pe.mes = date_trunc('month', v_fecha::timestamp)::date and pe.aprobado_por is null) then
    v_codigo := 'periodo_con_cierre_preparado'; v_bloqueo := 'El período tiene un cierre preparado. Descartá el cierre antes de corregir.';
  end if;
  if p_destino = 'revisar' and exists (select 1 from public.periodos pe where pe.libro_id = p_libro
      and pe.mes = date_trunc('month', v_fecha_billetera::timestamp)::date and pe.aprobado_por is not null) then
    v_codigo := 'periodo_cerrado'; v_bloqueo := 'No se puede responder «No sé»: el mes del asiento que movió la billetera está cerrado.';
  end if;
  if p_destino <> 'revisar' and v_cuenta_nueva = v_cuenta_vigente then
    v_codigo := 'propina_mp_misma_cuenta'; v_bloqueo := 'La cuenta nueva es la misma que la vigente.';
  end if;
  if v_modo = 'abierto' then
    v_hay_reversa := true; v_rev_debe := v_cuenta_vigente; v_rev_haber := v_cuenta_debe;
  end if;
  if p_destino <> 'revisar' then
    if v_modo = 'cerrado' then
      v_hay_nuevo := true; v_new_debe := v_cuenta_vigente; v_new_haber := v_cuenta_nueva; v_es_pase := true;
    elsif v_vigente_pase then
      if v_cuenta_nueva is distinct from v_cuenta_debe then
        v_hay_nuevo := true; v_new_debe := v_cuenta_debe; v_new_haber := v_cuenta_nueva; v_es_pase := true;
      else
        select a.id into v_vigente_sin_nuevo from public.asientos a
        where a.libro_id = p_libro
          and (a.id = v_prop.asiento_id or exists (select 1 from public.correcciones_propina c
            where c.libro_id = p_libro and c.movimiento_mp_id = p_movimiento and c.asiento_nuevo_id = a.id))
          and a.id <> v_asiento_vigente
          and not exists (select 1 from public.asientos r where r.libro_id = p_libro and r.revierte_a = a.id)
        order by a.numero desc limit 1;
        if v_vigente_sin_nuevo is null then
          return jsonb_build_object('bloqueo_codigo', 'propina_mp_no_corregible', 'bloqueo', 'No se encontró el asiento anterior al pase.',
            'huella', md5(p_movimiento::text || p_destino || coalesce(p_cuenta::text, '')), 'asientos_previstos', '[]'::jsonb);
        end if;
      end if;
    else
      v_hay_nuevo := true; v_new_debe := v_cuenta_billetera; v_new_haber := v_cuenta_nueva; v_es_pase := false;
    end if;
  end if;
  select exists (select 1 from public.cuentas c where c.id = v_cuenta_vigente and c.libro_id = p_libro and c.rol = 'propinas'),
    exists (select 1 from public.cuentas c where c.id = v_cuenta_nueva and c.libro_id = p_libro and c.rol = 'propinas'),
    exists (select 1 from public.cuentas c where c.id = v_cuenta_debe and c.libro_id = p_libro and c.rol = 'propinas'),
    exists (select 1 from public.cuentas c where c.id = v_cuenta_billetera and c.libro_id = p_libro and c.rol = 'propinas')
    into v_rol_v, v_rol_n, v_rol_d, v_rol_b;
  v_toca_propinas := v_rol_n
    or (v_hay_reversa and (v_rol_v or v_rol_d))
    or (v_hay_nuevo and case when v_modo = 'cerrado' then v_rol_v when v_vigente_pase then v_rol_d else v_rol_b end);
  if not public.propinas_activadas(p_libro) and v_toca_propinas then
    v_codigo := 'propinas_desactivadas'; v_bloqueo := 'Las propinas están desactivadas en este libro: activalas antes de corregir una propina.';
  end if;
  if v_hay_reversa then
    v_delta := (case when v_rol_d then v_importe else 0 end) - (case when v_rol_v then v_importe else 0 end);
  end if;
  if v_hay_nuevo then
    v_delta := v_delta + (case when v_rol_n then v_importe else 0 end)
      - (case when v_modo = 'cerrado' then (case when v_rol_v then v_importe else 0 end)
        when v_vigente_pase then (case when v_rol_d then v_importe else 0 end) else (case when v_rol_b then v_importe else 0 end) end);
  end if;
  select coalesce(sum(r.haber - r.debe), 0)::bigint into v_saldo_antes
    from public.renglones r join public.cuentas c on c.id = r.cuenta_id and c.libro_id = p_libro and c.rol = 'propinas';
  v_saldo_despues := v_saldo_antes + v_delta;
  if v_hay_reversa then
    v_previstos := v_previstos || jsonb_build_array(jsonb_build_object('tipo', 'reversa', 'fecha', v_asi.fecha::text,
      'debe_cuenta_id', v_rev_debe, 'haber_cuenta_id', v_rev_haber, 'importe_centavos', v_importe::text, 'cita_asiento', v_asi.numero));
  end if;
  if v_hay_nuevo then
    v_previstos := v_previstos || jsonb_build_array(jsonb_build_object('tipo', case when v_es_pase then 'pase' else 'nuevo' end,
      'fecha', v_fecha::text, 'debe_cuenta_id', v_new_debe, 'haber_cuenta_id', v_new_haber, 'importe_centavos', v_importe::text,
      'cita_asiento', case when v_modo = 'cerrado' then v_asi.numero end));
  end if;
  v_huella := md5(jsonb_build_array(p_movimiento, v_asiento_vigente, v_asiento_billetera, v_cuenta_vigente,
    p_destino, v_cuenta_nueva, v_fecha, v_modo, v_es_pase, v_saldo_antes, public.propinas_activadas(p_libro))::text);
  return jsonb_build_object('bloqueo_codigo', v_codigo, 'bloqueo', v_bloqueo, 'huella', v_huella, 'movimiento_id', p_movimiento,
    'propuesta_id', v_prop.id, 'anterior_id', v_ult_id, 'venta_pasarela_id', v_cobro, 'asiento_billetera_id', v_asiento_billetera,
    'asiento_vigente_id', v_asiento_vigente, 'cuenta_vigente_id', v_cuenta_vigente, 'cuenta_nueva_id', v_cuenta_nueva,
    'importe_centavos', v_importe::text, 'modo_mes', v_modo, 'fecha_asiento', v_fecha::text, 'fecha_vigente', v_asi.fecha::text,
    'numero_vigente', v_asi.numero, 'es_pase_entre_cuentas', v_es_pase, 'hay_reversa', v_hay_reversa, 'hay_nuevo', v_hay_nuevo,
    'vigente_sin_nuevo_id', v_vigente_sin_nuevo, 'reversa_debe_id', v_rev_debe, 'reversa_haber_id', v_rev_haber,
    'nuevo_debe_id', v_new_debe, 'nuevo_haber_id', v_new_haber, 'saldo_propinas_antes', v_saldo_antes::text,
    'saldo_propinas_despues', v_saldo_despues::text, 'queda_deudor', v_saldo_despues < 0, 'asientos_previstos', v_previstos);
end;
$$;
-- 4. Vista previa pública y comando.
create function public.previsualizar_correccion_propina_mp(p_libro uuid, p_movimiento uuid, p_destino text, p_cuenta uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_libro public.libros; v_ctx record; v_d jsonb;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  select * into v_ctx from finperz_privado.contexto_actor();
  if v_ctx.actor_tipo <> 'persona' or v_ctx.canal = 'mcp' or auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege using constraint = 'propina_mp_corregir_solo_persona',
      message = 'Solo una persona puede corregir una propina de Mercado Pago.';
  end if;
  select * into v_libro from public.libros l where l.id = p_libro and public.tiene_permiso(l.sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  v_d := finperz_privado.datos_correccion_propina_mp(p_libro, p_movimiento, p_destino, p_cuenta);
  return jsonb_build_object('movimiento_id', p_movimiento, 'puede_confirmar', (v_d->>'bloqueo_codigo') is null,
    'bloqueo', v_d->'bloqueo', 'huella', v_d->>'huella', 'modo_mes', v_d->>'modo_mes', 'fecha_asiento', v_d->>'fecha_asiento',
    'asientos_previstos', v_d->'asientos_previstos', 'saldo_propinas', jsonb_build_object('antes', v_d->>'saldo_propinas_antes',
      'despues', v_d->>'saldo_propinas_despues', 'queda_deudor', (v_d->>'queda_deudor')::boolean),
    'billetera_descalce_centavos', case when p_destino = 'revisar' then coalesce(v_d->>'importe_centavos', '0') else '0' end,
    'venta_fudo', (select jsonb_build_object('identificada', f.identificada, 'numero', f.numero, 'propuesta_id', f.propuesta_id,
      'propina_marcada_centavos', f.propina_marcada_centavos::text) from finperz_privado.venta_fudo_de_movimiento_mp(p_movimiento) f),
    'historial', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'destino', c.destino, 'cuenta_anterior_id', c.cuenta_anterior_id,
      'cuenta_nueva_id', c.cuenta_nueva_id, 'importe_centavos', c.importe_centavos::text, 'motivo', c.motivo,
      'corregida_por', c.corregida_por, 'corregida_en', c.corregida_en, 'es_pase_entre_cuentas', c.es_pase_entre_cuentas,
      'asiento_vigente_id', c.asiento_vigente_id) order by c.corregida_en, c.id) from public.correcciones_propina c
      where c.libro_id = p_libro and c.movimiento_mp_id = p_movimiento), '[]'::jsonb),
    'cuenta_vigente_id', v_d->>'cuenta_vigente_id', 'cuenta_nueva_id', v_d->>'cuenta_nueva_id',
    'es_pase_entre_cuentas', (v_d->>'es_pase_entre_cuentas')::boolean);
end;
$$;
create function finperz_privado.corregir_propina_mp(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros; v_ctx record; v_mov public.movimientos_mp; v_prop public.propuestas; v_d jsonb;
  v_mov_id uuid; v_destino text; v_cuenta uuid; v_motivo text; v_huella text; v_codigo text;
  v_reversa_id uuid; v_nuevo_id uuid; v_vigente_id uuid; v_id uuid; v_marker uuid; v_fecha date;
  v_importe bigint; v_es_pase boolean; v_saldo_antes bigint; v_saldo_despues bigint; v_asiento_billetera_id uuid;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  select * into v_ctx from finperz_privado.contexto_actor();
  if v_ctx.actor_tipo <> 'persona' or v_ctx.canal = 'mcp' or auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege using constraint = 'propina_mp_corregir_solo_persona',
      message = 'Solo una persona puede corregir una propina de Mercado Pago.';
  end if;
  v_mov_id := coalesce(nullif(p_datos->>'movimiento_id', ''), nullif(p_datos->>'movimiento_mp_id', ''))::uuid;
  v_destino := p_datos->>'destino'; v_cuenta := nullif(p_datos->>'cuenta_id', '')::uuid;
  v_motivo := nullif(btrim(coalesce(p_datos->>'motivo', '')), ''); v_huella := p_datos->>'huella';
  if v_mov_id is null then raise sqlstate 'FZ400' using message = 'movimiento_id: indicá el movimiento de Mercado Pago.'; end if;
  if v_motivo is null or length(v_motivo) > 300 then raise sqlstate 'FZ400' using message = 'motivo: indicá entre 1 y 300 caracteres.'; end if;
  if v_huella is null or v_huella !~ '^[0-9a-f]{32}$' then raise sqlstate 'FZ400' using message = 'huella: volvé a mirar la vista previa y enviá su huella.'; end if;
  select * into v_libro from public.libros l where l.id = p_libro and public.tiene_permiso(l.sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_mov from public.movimientos_mp m where m.id = v_mov_id and m.libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  select p.* into v_prop from public.propuestas p where p.id = v_mov.propuesta_id and p.libro_id = p_libro;
  v_d := finperz_privado.datos_correccion_propina_mp(p_libro, v_mov_id, v_destino, v_cuenta);
  v_codigo := v_d->>'bloqueo_codigo';
  if v_codigo is not null then raise sqlstate 'FZ409' using constraint = v_codigo, message = coalesce(v_d->>'bloqueo', 'No se puede corregir esta propina.'); end if;
  if v_huella is distinct from v_d->>'huella' then raise sqlstate 'FZ409' using constraint = 'correccion_propina_cambio', message = 'La vista previa cambió mientras la mirabas. Actualizá y volvé a confirmar.'; end if;
  v_importe := (v_d->>'importe_centavos')::bigint; v_es_pase := (v_d->>'es_pase_entre_cuentas')::boolean;
  v_fecha := (v_d->>'fecha_asiento')::date;
  if (v_d->>'hay_reversa')::boolean then
    v_marker := (v_d->>'asiento_vigente_id')::uuid;
    insert into finperz_privado.correcciones_en_curso (asiento_id) values (v_marker)
      on conflict (asiento_id) do update set xact = pg_current_xact_id();
    insert into public.asientos (libro_id, fecha, tipo, motivo, revierte_a, registrado_por, actor_tipo, canal)
    values (p_libro, (v_d->>'fecha_vigente')::date, 'reversa',
      left(format('Reversa de corrección de propina MP del asiento %s: %s', v_d->>'numero_vigente', v_motivo), 300),
      v_marker, auth.uid(), v_ctx.actor_tipo, v_ctx.canal) returning id into v_reversa_id;
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
    select v_reversa_id, orden, cuenta_id, haber, debe, moneda, importe_original, cotizacion_id, cotizacion_millonesimas
      from public.renglones where asiento_id = v_marker order by orden;
  end if;
  if (v_d->>'hay_nuevo')::boolean then
    insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (p_libro, v_fecha, 'manual',
      left(format('%s del asiento %s: %s', case when v_es_pase then 'Pase por corrección de propina MP' else 'Corrección de propina MP' end,
        v_d->>'numero_vigente', v_motivo), 300), auth.uid(), v_ctx.actor_tipo, v_ctx.canal) returning id into v_nuevo_id;
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values (v_nuevo_id, 1, (v_d->>'nuevo_debe_id')::uuid, v_importe, 0, v_libro.moneda_base),
      (v_nuevo_id, 2, (v_d->>'nuevo_haber_id')::uuid, 0, v_importe, v_libro.moneda_base);
  end if;
  v_vigente_id := case when v_destino = 'revisar' then null
    else coalesce(v_nuevo_id, nullif(v_d->>'vigente_sin_nuevo_id', '')::uuid) end;
  v_asiento_billetera_id := case when v_nuevo_id is not null and not v_es_pase then v_nuevo_id
    else (v_d->>'asiento_billetera_id')::uuid end;
  insert into public.correcciones_propina (libro_id, origen, movimiento_mp_id, propuesta_id, anterior_id, venta_pasarela_id,
    asiento_billetera_id, asiento_corregido_id, reversa_id, asiento_nuevo_id, asiento_vigente_id, es_pase_entre_cuentas,
    destino, cuenta_anterior_id, cuenta_nueva_id, importe_centavos, motivo, corregida_por)
  values (p_libro, 'mp', v_mov_id, (v_d->>'propuesta_id')::uuid, nullif(v_d->>'anterior_id', '')::uuid,
    nullif(v_d->>'venta_pasarela_id', '')::uuid, v_asiento_billetera_id,
    case when v_reversa_id is not null then (v_d->>'asiento_vigente_id')::uuid end, v_reversa_id, v_nuevo_id, v_vigente_id,
    v_es_pase, v_destino, (v_d->>'cuenta_vigente_id')::uuid,
    case when v_destino = 'revisar' then null else (v_d->>'cuenta_nueva_id')::uuid end,
    v_importe, v_motivo, auth.uid()) returning id into v_id;
  if v_destino = 'revisar' then
    update public.movimientos_mp set estado_r1 = 'para_r2', condicion = case when linea is null then null else 'revisar' end,
      propuesta_id = null, venta_pasarela_id = null, aviso = null, no_es_propina_por = auth.uid(),
      no_es_propina_en = coalesce(no_es_propina_en, now()), revisar_manual_en = coalesce(revisar_manual_en, now()) where id = v_mov_id;
  else
    update public.movimientos_mp set estado_r1 = 'corregida',
      venta_pasarela_id = case when v_destino = 'propina' then coalesce(venta_pasarela_id, (v_d->>'venta_pasarela_id')::uuid) else null end,
      aviso = null where id = v_mov_id;
  end if;
  if v_marker is not null then
    delete from finperz_privado.correcciones_en_curso where asiento_id = v_marker and xact = pg_current_xact_id();
  end if;
  v_saldo_antes := (v_d->>'saldo_propinas_antes')::bigint; v_saldo_despues := (v_d->>'saldo_propinas_despues')::bigint;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propina_mp', jsonb_build_object(
    'libro_id', p_libro, 'movimiento_id', v_mov_id, 'propuesta_id', v_d->>'propuesta_id', 'correccion_id', v_id,
    'destino', v_destino, 'cuenta_nueva_id', v_d->>'cuenta_nueva_id', 'importe_centavos', v_importe::text,
    'modo_mes', v_d->>'modo_mes', 'fecha_asiento', v_fecha::text, 'reversa_id', v_reversa_id, 'asiento_nuevo_id', v_nuevo_id,
    'asiento_vigente_id', v_vigente_id, 'asiento_billetera_id', v_asiento_billetera_id, 'es_pase_entre_cuentas', v_es_pase,
    'motivo', v_motivo));
  return jsonb_build_object('id', v_id, 'movimiento_id', v_mov_id, 'propuesta_id', v_d->>'propuesta_id',
    'estado_r1', case when v_destino = 'revisar' then 'para_r2' else 'corregida' end, 'destino', v_destino,
    'cuenta_nueva_id', v_d->>'cuenta_nueva_id', 'importe_centavos', v_importe::text, 'modo_mes', v_d->>'modo_mes',
    'fecha_asiento', v_fecha::text, 'reversa_id', v_reversa_id, 'asiento_nuevo_id', v_nuevo_id, 'asiento_vigente_id', v_vigente_id,
    'asiento_billetera_id', v_asiento_billetera_id, 'es_pase_entre_cuentas', v_es_pase,
    'saldo_propinas', jsonb_build_object('antes', v_saldo_antes::text, 'despues', v_saldo_despues::text, 'queda_deudor', v_saldo_despues < 0));
end;
$$;
-- 5. Despachador y desvío de MP.
do $parche$
declare v_def text := pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure);
  v_a text := $a$    when 'confirmar_lote_propinas_mp' then
      respuesta := finperz_privado.confirmar_lote_propinas_mp((p_datos->>'libro_id')::uuid, p_datos->'movimientos', p_datos->>'huella');$a$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta el ancla de confirmar_lote_propinas_mp en ejecutar_comando'; end if;
  execute replace(v_def, v_a, v_a || $n$
    when 'corregir_propina_mp' then
      respuesta := finperz_privado.corregir_propina_mp((p_datos->>'libro_id')::uuid, p_datos);$n$);
end;
$parche$;
do $parche$
declare v_def text := pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure);
  v_a text := $a$  if v_pedido.respuesta is not null then$a$;
  v_n text := $n$  if v_pedido.respuesta is not null then
    if p_operacion = 'corregir_propina_mp' then
      select l.* into v_libro from public.libros l
        where l.id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(l.sujeto_id, 'ver');
      if not found then raise no_data_found; end if;
      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
    end if;$n$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta el ancla única de respuesta guardada en ejecutar_comando'; end if;
  execute replace(v_def, v_a, v_n);
end;
$parche$;
do $parche$
declare v_def text := pg_get_functiondef('public.consultar_desvio_mp(uuid,date,uuid)'::regprocedure);
  v_a text := $a$    mp_propinas as (
      select case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI' and v_cuenta_delivery is not null then v_cuenta_delivery else m.billetera_mp_id end as clave,
        m.fecha, sum(m.monto_neto_centavos)::bigint as importe
      from public.movimientos_mp m
      join public.propuestas p on p.id = m.propuesta_id and p.libro_id = p_libro
      left join public.ventas_pasarela v on v.id = m.venta_pasarela_id and v.libro_id = p_libro
      where m.libro_id = p_libro and p.fudo_tipo = 'propina_mp' and not p.descartada and m.fecha between v_desde and v_hasta
      group by 1, 2
    ),$a$;
begin
  if length(v_def) - length(replace(v_def, v_a, '')) <> length(v_a) then raise exception 'Falta el CTE mp_propinas en consultar_desvio_mp'; end if;
  execute replace(v_def, v_a, $n$    mp_propinas as (
      select case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI' and v_cuenta_delivery is not null then v_cuenta_delivery else m.billetera_mp_id end as clave,
        m.fecha, sum(m.monto_neto_centavos)::bigint as importe
      from public.movimientos_mp m
      left join public.propuestas p on p.id = m.propuesta_id and p.libro_id = p_libro
      left join public.ventas_pasarela v on v.id = m.venta_pasarela_id and v.libro_id = p_libro
      left join lateral (select c.cuenta_nueva_id from public.correcciones_propina c
        where c.libro_id = m.libro_id and c.movimiento_mp_id = m.id
          and not exists (select 1 from public.correcciones_propina n where n.anterior_id = c.id) limit 1) corr on true
      where m.libro_id = p_libro and m.fecha between v_desde and v_hasta
        and ((corr.cuenta_nueva_id is not null and exists (select 1 from public.cuentas c
              where c.id = corr.cuenta_nueva_id and c.libro_id = p_libro and c.rol = 'propinas'))
          or (not exists (select 1 from public.correcciones_propina c2 where c2.libro_id = m.libro_id and c2.movimiento_mp_id = m.id)
            and p.fudo_tipo = 'propina_mp' and not p.descartada
            and (p.contrapartida_id is null
              or exists (select 1 from public.cuentas c where c.id = p.contrapartida_id and c.libro_id = p_libro and c.rol = 'propinas'))))
      group by 1, 2
    ),$n$);
end;
$parche$;
revoke all on function public.previsualizar_correccion_propina_mp(uuid, uuid, text, uuid),
  finperz_privado.datos_correccion_propina_mp(uuid, uuid, text, uuid), finperz_privado.corregir_propina_mp(uuid, jsonb),
  finperz_privado.exigir_cadena_correccion_propina(), finperz_privado.frenar_reversa_propina_mp()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp, finperz_correos,
    finperz_lectura_saldos, finperz_cotizador, finperz_aprobador;
grant execute on function public.previsualizar_correccion_propina_mp(uuid, uuid, text, uuid) to authenticated;

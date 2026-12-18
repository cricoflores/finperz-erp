-- Reversa de apertura · Parte 2/3: reversa de operación incluida_en_apertura (B1, B3, B4, B5).
-- Marca única asiento_correccion_id, corrección personal interna contra 3.1.01 Patrimonio inicial,
-- orden de bloqueo negocio → personal, fecha con primer mes abierto y retiro de rv7.

-- 1. Marca de corrección en operaciones vinculadas (sin estado nuevo y sin exponerla en la vista comercial).
alter table public.operaciones_vinculadas
  add column asiento_correccion_id uuid unique references public.asientos,
  add constraint operaciones_vinculadas_correccion_en_apertura check (
    asiento_correccion_id is null
    or (estado_espejo = 'incluida_en_apertura' and personal_libro_id is not null)
  );

create or replace function finperz_privado.proteger_operacion_vinculada()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise restrict_violation using constraint = 'operaciones_vinculadas_inmutables',
      message = 'Una operación vinculada no se borra. Para corregirla, registrá una reversa.';
  end if;
  -- Transición 1: al activar Mis finanzas, una operación sin_libro_personal pasa a pendiente_personal
  -- (si ocurrió desde fecha_arranque) o a incluida_en_apertura (si ocurrió antes de fecha_arranque).
  if old.estado_espejo = 'sin_libro_personal'
     and new.estado_espejo in ('pendiente_personal', 'incluida_en_apertura')
     and old.personal_libro_id is null
     and new.personal_libro_id is not null
     and new.asiento_personal_id is null
     and (new.id, new.tipo, new.negocio_sujeto_id, new.negocio_libro_id, new.persona_usuario_id,
          new.asiento_negocio_id, new.monto_total_centavos, new.monto_ganancia_centavos, new.monto_devolucion_centavos)
         is not distinct from
         (old.id, old.tipo, old.negocio_sujeto_id, old.negocio_libro_id, old.persona_usuario_id,
          old.asiento_negocio_id, old.monto_total_centavos, old.monto_ganancia_centavos, old.monto_devolucion_centavos)
     and old.asiento_correccion_id is null and new.asiento_correccion_id is null then
    return new;
  end if;
  -- Transición 2: la dueña confirma la pata personal de una operación pendiente_personal (en retiro puede elegir reparto).
  if old.estado_espejo = 'pendiente_personal'
     and new.estado_espejo = 'completo'
     and new.asiento_personal_id is not null
     and (new.id, new.tipo, new.negocio_sujeto_id, new.negocio_libro_id, new.persona_usuario_id,
          new.personal_libro_id, new.asiento_negocio_id, new.monto_total_centavos)
         is not distinct from
         (old.id, old.tipo, old.negocio_sujeto_id, old.negocio_libro_id, old.persona_usuario_id,
          old.personal_libro_id, old.asiento_negocio_id, old.monto_total_centavos)
     and old.asiento_correccion_id is null and new.asiento_correccion_id is null
     and (
       old.tipo = 'retiro'
       or (new.monto_ganancia_centavos = old.monto_ganancia_centavos
           and new.monto_devolucion_centavos = old.monto_devolucion_centavos)
     ) then
    return new;
  end if;
  -- Transición 3: la corrección personal de una operación incluida_en_apertura se marca una sola vez,
  -- sin cambiar ninguna otra columna y con el asiento de la misma operación ya revertida en el negocio.
  if old.asiento_correccion_id is null
     and new.asiento_correccion_id is not null
     and old.estado_espejo = 'incluida_en_apertura'
     and new.estado_espejo = 'incluida_en_apertura'
     and old.personal_libro_id is not null
     and (new.id, new.tipo, new.negocio_sujeto_id, new.negocio_libro_id, new.persona_usuario_id,
          new.personal_libro_id, new.asiento_negocio_id, new.asiento_personal_id, new.monto_total_centavos,
          new.monto_ganancia_centavos, new.monto_devolucion_centavos, new.estado_espejo,
          new.creado_en, new.creado_por)
         is not distinct from
         (old.id, old.tipo, old.negocio_sujeto_id, old.negocio_libro_id, old.persona_usuario_id,
          old.personal_libro_id, old.asiento_negocio_id, old.asiento_personal_id, old.monto_total_centavos,
          old.monto_ganancia_centavos, old.monto_devolucion_centavos, old.estado_espejo,
          old.creado_en, old.creado_por)
     and exists (
       select 1 from public.asientos a
       where a.id = new.asiento_correccion_id
         and a.libro_id = old.personal_libro_id
         and a.tipo = 'manual'
         and a.revierte_a is null
         and a.actor_tipo = 'proceso'
         and a.operacion_id = old.id
     )
     and exists (
       select 1 from public.asientos rev
       where rev.revierte_a = old.asiento_negocio_id
     ) then
    return new;
  end if;
  raise restrict_violation using constraint = 'operaciones_vinculadas_inmutables',
    message = 'Una operación vinculada no se edita. Para cambiarla, registrá una reversa.';
end;
$$;

-- 2. Fecha personal: máximo entre la fecha base y el arranque; salta solo meses aprobados (listo_para_cerrar cuenta abierto).
create or replace function finperz_privado.primera_fecha_abierta_personal(
  p_libro_personal uuid,
  p_fecha_base date
)
returns date language plpgsql stable set search_path = '' as $$
declare
  v_fecha date;
  v_mes date;
begin
  select greatest(p_fecha_base, l.fecha_arranque) into v_fecha
  from public.libros l where l.id = p_libro_personal;
  if v_fecha is null then
    raise sqlstate 'FZ400' using message = 'Libro personal inexistente.';
  end if;
  v_mes := date_trunc('month', v_fecha::timestamp)::date;
  while exists (
    select 1 from public.periodos p
    where p.libro_id = p_libro_personal and p.mes = v_mes and p.aprobado_por is not null
  ) loop
    v_mes := (v_mes + interval '1 month')::date;
    v_fecha := v_mes;
  end loop;
  return v_fecha;
end;
$$;

revoke all on function finperz_privado.primera_fecha_abierta_personal(uuid, date)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- 3. Corrección personal automática al revertir en el negocio una operación incluida en la apertura.
create or replace function finperz_privado.corregir_reversa_apertura()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_op public.operaciones_vinculadas;
  v_libro_personal public.libros;
  v_patrimonio public.cuentas;
  v_espejo public.cuentas;
  v_rol text;
  v_monto bigint;
  v_fecha date;
  v_fecha_orig date;
  v_motivo text;
  v_nombre text;
  v_debe uuid;
  v_haber uuid;
  v_asiento public.asientos;
  v_sujeto_personal uuid;
  c_error constant text := 'No se pudo completar la reversa. Avisale al titular del negocio.';
begin
  if new.revierte_a is null then
    return new;
  end if;

  select * into v_op
  from public.operaciones_vinculadas ov
  where ov.asiento_negocio_id = new.revierte_a
    and ov.estado_espejo = 'incluida_en_apertura'
    and ov.personal_libro_id is not null;
  if not found then
    return new;
  end if;

  -- Retiro 100 % ganancia: devolución $ 0, no se asienta nada y la marca queda vacía.
  if v_op.tipo = 'retiro' and v_op.monto_devolucion_centavos = 0 then
    return new;
  end if;

  begin
    -- Orden único de bloqueo: negocio → personal; recién después se calcula la fecha.
    perform 1 from public.libros where id = v_op.negocio_libro_id for update;
    select * into strict v_libro_personal
    from public.libros where id = v_op.personal_libro_id for update;
    v_fecha := finperz_privado.primera_fecha_abierta_personal(v_op.personal_libro_id, new.fecha);

    v_patrimonio := finperz_privado.cuenta_por_rol(v_op.personal_libro_id, 'patrimonio_inicial');
    if v_patrimonio.id is null or not v_patrimonio.activa or not v_patrimonio.imputable then
      raise exception 'patrimonio_inicial no disponible';
    end if;

    v_rol := case
      when v_op.tipo in ('aporte', 'retiro') then 'inversion_negocios'
      when v_op.tipo in ('prestamo_a_negocio', 'devolucion_prestamo_a_negocio') then 'prestamos_a_negocios'
      else 'deudas_con_negocios'
    end;
    select c.* into v_espejo
    from public.cuentas c
    join public.cuentas p on p.id = c.padre_id
    where c.libro_id = v_op.personal_libro_id
      and c.negocio_id = v_op.negocio_sujeto_id
      and p.rol = v_rol;
    if v_espejo.id is null or not v_espejo.activa then
      raise exception 'cuenta espejo no disponible';
    end if;

    v_monto := case when v_op.tipo = 'retiro'
      then v_op.monto_devolucion_centavos else v_op.monto_total_centavos end;
    if v_monto <= 0 then
      raise exception 'monto inválido';
    end if;

    if v_op.tipo in ('aporte', 'prestamo_a_negocio', 'devolucion_prestamo_de_negocio') then
      v_debe := v_patrimonio.id;
      v_haber := v_espejo.id;
    else
      v_debe := v_espejo.id;
      v_haber := v_patrimonio.id;
    end if;

    v_nombre := case v_op.tipo
      when 'aporte' then 'el aporte'
      when 'retiro' then 'el retiro'
      when 'prestamo_a_negocio' then 'el préstamo al negocio'
      when 'devolucion_prestamo_a_negocio' then 'la devolución del préstamo al negocio'
      when 'prestamo_de_negocio' then 'el préstamo del negocio'
      else 'la devolución del préstamo del negocio' end;
    select a.fecha into v_fecha_orig from public.asientos a where a.id = new.revierte_a;
    v_motivo := left(format('Corrección de la apertura: se revirtió en el negocio %s del %s',
      v_nombre, to_char(v_fecha_orig, 'DD/MM/YYYY')), 300);

    insert into public.asientos (
      libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por, operacion_id
    ) values (
      v_op.personal_libro_id, v_fecha, 'manual', v_motivo, new.registrado_por,
      'proceso', new.canal, null, v_op.id
    ) returning * into v_asiento;

    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values
      (v_asiento.id, 1, v_debe, v_monto, 0, v_libro_personal.moneda_base),
      (v_asiento.id, 2, v_haber, 0, v_monto, v_libro_personal.moneda_base);

    update public.operaciones_vinculadas
    set asiento_correccion_id = v_asiento.id
    where id = v_op.id;

    select l.sujeto_id into v_sujeto_personal
    from public.libros l where l.id = v_op.personal_libro_id;
    insert into public.auditoria (sujeto_id, actor_id, actor_tipo, canal, accion, detalle)
    values (
      v_sujeto_personal, new.registrado_por, 'proceso', new.canal, 'corregir_reversa_apertura',
      jsonb_build_object(
        'operacion_id', v_op.id,
        'asiento_negocio_id', v_op.asiento_negocio_id,
        'asiento_reversa_id', new.id,
        'asiento_correccion_id', v_asiento.id
      )
    );
  exception when others then
    raise sqlstate 'FZ409' using constraint = 'reversa_apertura_no_completada', message = c_error;
  end;
  return new;
end;
$$;

create trigger asientos_corregir_reversa_apertura
  after insert on public.asientos
  for each row when (new.revierte_a is not null)
  execute function finperz_privado.corregir_reversa_apertura();

revoke all on function finperz_privado.corregir_reversa_apertura()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- 4. Retiro del rechazo provisorio rv7: la reversa de incluida_en_apertura ya se corrige sola.
drop trigger if exists asientos_proteger_operacion_incluida_en_apertura on public.asientos;
drop function if exists finperz_privado.proteger_operacion_incluida_en_apertura();

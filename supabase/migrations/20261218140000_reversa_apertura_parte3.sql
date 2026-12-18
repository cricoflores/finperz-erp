-- Reversa de apertura · Parte 3/3: f13 opción a (operación anterior al arranque cargada tras activar).
-- Marca asiento_ajuste_apertura_id, unifica dueña y contador en incluida_en_apertura y registra
-- el asiento de ajuste interno contra 3.1.01 Patrimonio inicial con el trigger de operaciones vinculadas.

-- 1. Marca de ajuste en operaciones vinculadas (sin estado nuevo y sin exponerla en la vista comercial).
alter table public.operaciones_vinculadas
  add column asiento_ajuste_apertura_id uuid unique references public.asientos,
  add constraint operaciones_vinculadas_ajuste_en_apertura check (
    asiento_ajuste_apertura_id is null
    or (estado_espejo = 'incluida_en_apertura' and personal_libro_id is not null)
  ),
  add constraint operaciones_vinculadas_correccion_y_ajuste_distintos check (
    asiento_correccion_id is null
    or asiento_ajuste_apertura_id is null
    or asiento_correccion_id <> asiento_ajuste_apertura_id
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
     and old.asiento_correccion_id is null and new.asiento_correccion_id is null
     and old.asiento_ajuste_apertura_id is null and new.asiento_ajuste_apertura_id is null then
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
     and old.asiento_ajuste_apertura_id is null and new.asiento_ajuste_apertura_id is null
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
          new.creado_en, new.creado_por, new.asiento_ajuste_apertura_id)
         is not distinct from
         (old.id, old.tipo, old.negocio_sujeto_id, old.negocio_libro_id, old.persona_usuario_id,
          old.personal_libro_id, old.asiento_negocio_id, old.asiento_personal_id, old.monto_total_centavos,
          old.monto_ganancia_centavos, old.monto_devolucion_centavos, old.estado_espejo,
          old.creado_en, old.creado_por, old.asiento_ajuste_apertura_id)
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
  -- Transición 4: el ajuste de apertura f13 se fija una sola vez dentro de la misma transacción del alta,
  -- sin cambiar ninguna otra columna y con el asiento de ajuste de esa operación en el libro personal.
  if old.asiento_ajuste_apertura_id is null
     and new.asiento_ajuste_apertura_id is not null
     and old.asiento_correccion_id is null and new.asiento_correccion_id is null
     and old.estado_espejo = 'incluida_en_apertura'
     and new.estado_espejo = 'incluida_en_apertura'
     and old.personal_libro_id is not null
     and old.xmin::text = pg_current_xact_id()::text
     and (new.id, new.tipo, new.negocio_sujeto_id, new.negocio_libro_id, new.persona_usuario_id,
          new.personal_libro_id, new.asiento_negocio_id, new.asiento_personal_id, new.monto_total_centavos,
          new.monto_ganancia_centavos, new.monto_devolucion_centavos, new.estado_espejo,
          new.creado_en, new.creado_por, new.asiento_correccion_id)
         is not distinct from
         (old.id, old.tipo, old.negocio_sujeto_id, old.negocio_libro_id, old.persona_usuario_id,
          old.personal_libro_id, old.asiento_negocio_id, old.asiento_personal_id, old.monto_total_centavos,
          old.monto_ganancia_centavos, old.monto_devolucion_centavos, old.estado_espejo,
          old.creado_en, old.creado_por, old.asiento_correccion_id)
     and exists (
       select 1 from public.asientos a
       where a.id = new.asiento_ajuste_apertura_id
         and a.libro_id = old.personal_libro_id
         and a.tipo = 'manual'
         and a.revierte_a is null
         and a.actor_tipo = 'proceso'
         and a.operacion_id = old.id
     ) then
    return new;
  end if;
  raise restrict_violation using constraint = 'operaciones_vinculadas_inmutables',
    message = 'Una operación vinculada no se edita. Para cambiarla, registrá una reversa.';
end;
$$;

-- 2. Ajuste de apertura f13: asiento espejo interno contra 3.1.01 Patrimonio inicial.
create or replace function finperz_privado.ajustar_apertura_operacion()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_libro_personal public.libros;
  v_patrimonio public.cuentas;
  v_padre public.cuentas;
  v_espejo public.cuentas;
  v_rol text;
  v_monto bigint;
  v_fecha date;
  v_fecha_orig date;
  v_motivo text;
  v_negocio_nombre text;
  v_canal text;
  v_debe uuid;
  v_haber uuid;
  v_asiento public.asientos;
  v_sujeto_personal uuid;
  v_codigo text;
  c_error constant text := 'No se pudo completar la operación. Avisale al titular del negocio.';
begin
  if new.estado_espejo <> 'incluida_en_apertura'
     or new.personal_libro_id is null
     or new.asiento_ajuste_apertura_id is not null then
    return new;
  end if;

  -- Retiro 100 % ganancia: devolución $ 0, no se asienta nada y la marca queda vacía.
  if new.tipo = 'retiro' and new.monto_devolucion_centavos = 0 then
    return new;
  end if;

  begin
    -- Orden único de bloqueo: negocio → personal; recién después se calcula la fecha.
    perform 1 from public.libros where id = new.negocio_libro_id for update;
    select * into strict v_libro_personal
    from public.libros where id = new.personal_libro_id for update;
    select a.fecha into strict v_fecha_orig
    from public.asientos a where a.id = new.asiento_negocio_id;
    v_fecha := finperz_privado.primera_fecha_abierta_personal(new.personal_libro_id, v_fecha_orig);

    v_patrimonio := finperz_privado.cuenta_por_rol(new.personal_libro_id, 'patrimonio_inicial');
    if v_patrimonio.id is null or not v_patrimonio.activa or not v_patrimonio.imputable then
      raise exception 'patrimonio_inicial no disponible';
    end if;

    v_rol := case
      when new.tipo in ('aporte', 'retiro') then 'inversion_negocios'
      when new.tipo in ('prestamo_a_negocio', 'devolucion_prestamo_a_negocio') then 'prestamos_a_negocios'
      else 'deudas_con_negocios'
    end;
    v_padre := finperz_privado.cuenta_por_rol(new.personal_libro_id, v_rol);
    if v_padre.id is null or not v_padre.activa then
      raise exception 'rubro espejo no disponible';
    end if;
    select * into v_espejo
    from public.cuentas c
    where c.libro_id = new.personal_libro_id
      and c.padre_id = v_padre.id
      and c.negocio_id = new.negocio_sujeto_id;
    if v_espejo.id is null then
      select nombre into strict v_negocio_nombre from public.sujetos where id = new.negocio_sujeto_id;
      v_codigo := finperz_privado.siguiente_codigo(v_padre);
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, negocio_id)
      values (
        new.personal_libro_id, v_padre.id, v_codigo,
        case v_rol
          when 'inversion_negocios' then 'Inversión en '
          when 'prestamos_a_negocios' then 'Préstamo a '
          else 'Deuda con ' end || v_negocio_nombre,
        v_padre.tipo, v_padre.naturaleza, v_libro_personal.moneda_base, new.negocio_sujeto_id
      ) returning * into v_espejo;
    end if;
    if not v_espejo.activa then
      raise exception 'cuenta espejo no disponible';
    end if;

    v_monto := case when new.tipo = 'retiro'
      then new.monto_devolucion_centavos else new.monto_total_centavos end;
    if v_monto <= 0 then
      raise exception 'monto inválido';
    end if;

    if new.tipo in ('aporte', 'prestamo_a_negocio', 'devolucion_prestamo_de_negocio') then
      v_debe := v_espejo.id;
      v_haber := v_patrimonio.id;
    else
      v_debe := v_patrimonio.id;
      v_haber := v_espejo.id;
    end if;

    v_motivo := left(format('Ajuste de la apertura: %s del %s',
      case new.tipo
        when 'aporte' then 'aporte en el negocio'
        when 'retiro' then 'retiro en el negocio'
        when 'prestamo_a_negocio' then 'préstamo al negocio'
        when 'devolucion_prestamo_a_negocio' then 'devolución del préstamo al negocio'
        when 'prestamo_de_negocio' then 'préstamo del negocio'
        else 'devolución del préstamo del negocio' end,
      to_char(v_fecha_orig, 'DD/MM/YYYY')), 300);

    select canal into strict v_canal from finperz_privado.contexto_actor();

    insert into public.asientos (
      libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por, operacion_id
    ) values (
      new.personal_libro_id, v_fecha, 'manual', v_motivo, new.creado_por,
      'proceso', v_canal, null, new.id
    ) returning * into v_asiento;

    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values
      (v_asiento.id, 1, v_debe, v_monto, 0, v_libro_personal.moneda_base),
      (v_asiento.id, 2, v_haber, 0, v_monto, v_libro_personal.moneda_base);

    update public.operaciones_vinculadas
    set asiento_ajuste_apertura_id = v_asiento.id
    where id = new.id;

    select l.sujeto_id into strict v_sujeto_personal
    from public.libros l where l.id = new.personal_libro_id;
    insert into public.auditoria (sujeto_id, actor_id, actor_tipo, canal, accion, detalle)
    values (
      v_sujeto_personal, new.creado_por, 'proceso', v_canal, 'ajustar_apertura_operacion',
      jsonb_build_object(
        'operacion_id', new.id,
        'asiento_negocio_id', new.asiento_negocio_id,
        'asiento_ajuste_apertura_id', v_asiento.id
      )
    );
  exception when others then
    raise sqlstate 'FZ409' using constraint = 'ajuste_apertura_no_completado', message = c_error;
  end;
  return new;
end;
$$;

create trigger operaciones_vinculadas_ajustar_apertura
  after insert on public.operaciones_vinculadas
  for each row when (new.estado_espejo = 'incluida_en_apertura')
  execute function finperz_privado.ajustar_apertura_operacion();

revoke all on function finperz_privado.ajustar_apertura_operacion()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- 3. Unificar los dos caminos de registrar_operacion_vinculada: sacar S11 y entrar directo en la apertura.
do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.registrar_operacion_vinculada(jsonb,text,text)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_s11 text := $a$    -- S11 (provisorio): con Mis finanzas activa, una operación con fecha anterior al arranque
    -- no debe dejar propuesta contra Banco (igual que cuando la carga la dueña). Sin filtrar datos personales al contador (G5).
    if v_fecha < v_personal_libro.fecha_arranque then
      if v_es_dueno_negocio then
        raise sqlstate 'FZ409' using constraint = 'operacion_vinculada_anterior_arranque_personal',
          message = format('La fecha es anterior al inicio del libro (%s).', to_char(v_personal_libro.fecha_arranque, 'DD/MM/YYYY'));
      else
        raise sqlstate 'FZ409' using constraint = 'operacion_vinculada_anterior_arranque_personal',
          message = 'Esta operación con el titular tiene fecha anterior al inicio habilitado y no se puede registrar todavía. Avisale al titular para cargarla.';
      end if;
    end if;$a$;
  v_s11_nvo text := $n$    -- f13 (opción a): la operación anterior al arranque personal se suma a la apertura.$n$;
  v_rama text := $a$  -- Decidir la pata personal según quién opera y si hay libro personal.
  if v_personal_libro.id is null then
    v_estado_espejo := 'sin_libro_personal';
  elsif v_es_dueno_negocio and nullif(p_datos->>'cuenta_personal_id', '') is not null then$a$;
  v_rama_nvo text := $n$  -- Decidir la pata personal según quién opera y si hay libro personal.
  if v_personal_libro.id is null then
    v_estado_espejo := 'sin_libro_personal';
  elsif v_fecha < v_personal_libro.fecha_arranque then
    -- f13 (opción a): operación anterior al arranque personal cargada tras activar Mis finanzas.
    -- Entra directa en la apertura sin tocar cuentas propias ni crear propuesta; el trigger registra el ajuste.
    v_estado_espejo := 'incluida_en_apertura';
  elsif v_es_dueno_negocio and nullif(p_datos->>'cuenta_personal_id', '') is not null then$n$;
begin
  if (length(v_def) - length(replace(v_def, v_s11, ''))) <> length(v_s11) then
    raise exception 'No se encontró el bloque S11 esperado para %', v_funcion;
  end if;
  v_def := replace(v_def, v_s11, v_s11_nvo);
  if (length(v_def) - length(replace(v_def, v_rama, ''))) <> length(v_rama) then
    raise exception 'No se encontró la rama de estado esperada para %', v_funcion;
  end if;
  execute replace(v_def, v_rama, v_rama_nvo);
end
$migracion$;

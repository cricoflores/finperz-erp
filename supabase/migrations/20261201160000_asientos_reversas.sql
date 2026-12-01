-- F1-04: asientos, renglones con importes, reversas y registro de actor, canal y aprobador.
-- Los rechazos con mensaje para la persona usan dos SQLSTATE propios:
--   FZ400 = datos de entrada que no se pueden registrar; FZ409 = choca con lo ya registrado.

create function finperz_privado.hoy_en_argentina()
returns date language sql stable set search_path = '' as $$
  select (now() at time zone 'America/Argentina/Buenos_Aires')::date;
$$;

create table public.asientos (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  numero integer not null check (numero > 0),
  fecha date not null,
  tipo text not null check (tipo in ('apertura', 'manual', 'reversa')),
  motivo text not null check (length(trim(motivo)) between 1 and 300),
  revierte_a uuid,
  registrado_por uuid not null references public.usuarios,
  actor_tipo text not null check (actor_tipo in ('persona', 'ia', 'proceso')),
  canal text not null check (canal in ('app', 'api', 'mcp', 'tarea_programada')),
  aprobado_por uuid references public.usuarios,
  registrado_en timestamptz not null default now(),
  transaccion xid8 not null default pg_current_xact_id(),
  constraint asientos_numero_por_libro unique (libro_id, numero),
  unique (libro_id, id),
  constraint asientos_una_reversa unique (revierte_a),
  constraint asientos_reversa_mismo_libro foreign key (libro_id, revierte_a) references public.asientos (libro_id, id),
  constraint asientos_reversa_con_origen check ((tipo = 'reversa') = (revierte_a is not null)),
  constraint asientos_ia_con_aprobacion check ((actor_tipo = 'ia') = (aprobado_por is not null))
);

-- F1-03 dejó el renglón con solo la cuenta. Acá se completa; una base con renglones previos no migra.
alter table public.cotizaciones add constraint cotizaciones_id_valor unique (id, valor_millonesimas);

alter table public.renglones
  add column asiento_id uuid not null references public.asientos,
  add column orden integer not null check (orden between 1 and 1001),
  add column debe bigint not null default 0 check (debe >= 0),
  add column haber bigint not null default 0 check (haber >= 0),
  add column moneda text not null references public.monedas,
  add column importe_original bigint check (importe_original > 0),
  add column cotizacion_id bigint,
  add column cotizacion_millonesimas bigint,
  add constraint renglones_orden_unico unique (asiento_id, orden),
  add constraint renglones_un_lado check ((debe = 0) <> (haber = 0)),
  add constraint renglones_cotizacion_fk foreign key (cotizacion_id, cotizacion_millonesimas)
    references public.cotizaciones (id, valor_millonesimas),
  -- En moneda extranjera: importe original, cotización usada y equivalente en pesos redondeado
  -- una vez al centavo, con los empates alejándose de cero (igual que Dinero.aPesos).
  add constraint renglones_equivalente_en_pesos check (
    (moneda = 'ARS' and importe_original is null and cotizacion_id is null and cotizacion_millonesimas is null)
    or (moneda <> 'ARS' and importe_original is not null and cotizacion_id is not null
      and debe + haber = round(importe_original::numeric * cotizacion_millonesimas / 1000000))
  );

-- Numera correlativo por libro. El bloqueo del libro ordena a quienes registran a la vez,
-- y un asiento que no llega a confirmarse no consume número.
create function finperz_privado.preparar_asiento()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.libros where id = new.libro_id for no key update;
  new.numero := coalesce((select max(numero) from public.asientos where libro_id = new.libro_id), 0) + 1;
  new.transaccion := pg_current_xact_id();
  new.registrado_en := now();
  return new;
end;
$$;

create trigger asientos_preparar before insert on public.asientos
  for each row execute function finperz_privado.preparar_asiento();

-- Un asiento que viene de la IA queda con la persona que lo aprobó, y esa persona tiene permiso.
create function finperz_privado.verificar_aprobador()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.aprobado_por is not null and not exists (
    select 1 from public.membresias m join public.libros l on l.sujeto_id = m.sujeto_id
    where l.id = new.libro_id and m.usuario_id = new.aprobado_por and 'confirmar_propuestas' = any(m.permisos)
  ) then
    raise insufficient_privilege using message = 'Quien aprueba un asiento de la IA necesita el permiso confirmar_propuestas.';
  end if;
  return new;
end;
$$;

create trigger asientos_aprobador_habilitado before insert on public.asientos
  for each row execute function finperz_privado.verificar_aprobador();

-- Ningún asiento antes del arranque del libro.
create function finperz_privado.verificar_fecha_desde_arranque()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_arranque date;
begin
  select fecha_arranque into v_arranque from public.libros where id = new.libro_id;
  if new.fecha < v_arranque then
    raise check_violation using constraint = 'asientos_desde_arranque',
      message = format('La fecha es anterior al inicio del libro (%s)', to_char(v_arranque, 'DD/MM/YYYY'));
  end if;
  return new;
end;
$$;

create trigger asientos_desde_arranque before insert on public.asientos
  for each row execute function finperz_privado.verificar_fecha_desde_arranque();

-- Una sola apertura vigente por libro, con la fecha de arranque. Si la apertura se revirtió, se carga otra.
-- Se llama "regla" para correr después de asientos_preparar, que ya bloqueó el libro.
create function finperz_privado.verificar_apertura()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_arranque date;
  v_vigente integer;
begin
  if new.tipo = 'apertura' then
    select fecha_arranque into v_arranque from public.libros where id = new.libro_id for no key update;
    if new.fecha <> v_arranque then
      raise check_violation using constraint = 'asientos_apertura_en_arranque',
        message = format('La apertura va con la fecha de inicio del libro (%s)', to_char(v_arranque, 'DD/MM/YYYY'));
    end if;
    select a.numero into v_vigente from public.asientos a
      where a.libro_id = new.libro_id and a.tipo = 'apertura'
        and not exists (select 1 from public.asientos r where r.revierte_a = a.id)
      limit 1;
    if found then
      raise check_violation using constraint = 'asientos_apertura_unica',
        message = format('El libro ya tiene un asiento de apertura (n.º %s). Para corregirlo, revertilo primero', v_vigente);
    end if;
  end if;
  return new;
end;
$$;

create trigger asientos_regla_apertura before insert on public.asientos
  for each row execute function finperz_privado.verificar_apertura();

-- G1: un asiento registrado no se edita ni se borra, ni por la API ni con SQL directo.
create function finperz_privado.rechazar_cambio_asiento()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise restrict_violation using constraint = 'asientos_inmutables',
    message = 'Un asiento registrado no se edita ni se borra. Para corregirlo, registrá su reversa.';
end;
$$;

create trigger asientos_inmutables before update or delete on public.asientos
  for each row execute function finperz_privado.rechazar_cambio_asiento();
create trigger asientos_inmutables_truncate before truncate on public.asientos
  for each statement execute function finperz_privado.rechazar_cambio_asiento();
create trigger renglones_inmutables before update or delete on public.renglones
  for each row execute function finperz_privado.rechazar_cambio_asiento();
create trigger renglones_inmutables_truncate before truncate on public.renglones
  for each statement execute function finperz_privado.rechazar_cambio_asiento();

-- Un renglón solo entra en la misma transacción que creó su asiento, en una cuenta activa
-- del mismo libro y en la moneda de la cuenta. La cuenta queda bloqueada hasta confirmar.
create function finperz_privado.preparar_renglon()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_asiento public.asientos;
  v_cuenta public.cuentas;
begin
  select * into v_asiento from public.asientos where id = new.asiento_id;
  if found and v_asiento.transaccion <> pg_current_xact_id() then
    raise restrict_violation using constraint = 'asientos_inmutables',
      message = 'Un asiento registrado no admite renglones nuevos. Para corregirlo, registrá su reversa.';
  end if;

  select * into v_cuenta from public.cuentas where id = new.cuenta_id for share;
  if found and v_cuenta.moneda is not null then
    if v_cuenta.libro_id <> v_asiento.libro_id then
      raise sqlstate 'FZ400' using message = format('Renglón %s: la cuenta no pertenece al libro del asiento.', new.orden);
    end if;
    if not v_cuenta.activa then
      raise sqlstate 'FZ400' using message = format('Renglón %s: la cuenta %s está desactivada.', new.orden, v_cuenta.codigo);
    end if;
    if new.moneda <> v_cuenta.moneda then
      raise sqlstate 'FZ400' using message = format('Renglón %s: la cuenta %s está en %s.', new.orden, v_cuenta.codigo, v_cuenta.moneda);
    end if;
  end if;

  if new.cotizacion_id is not null and not exists (
    select 1 from public.cotizaciones c join public.libros l on l.sujeto_id = c.sujeto_id
    where c.id = new.cotizacion_id and l.id = v_asiento.libro_id
      and c.moneda_origen = new.moneda and c.moneda_destino = l.moneda_base
  ) then
    raise sqlstate 'FZ400' using message = format('Renglón %s: la cotización no corresponde a este libro y moneda.', new.orden);
  end if;
  return new;
end;
$$;

create trigger renglones_preparar before insert on public.renglones
  for each row execute function finperz_privado.preparar_renglon();

-- G3: al confirmar la transacción, cada asiento nuevo tiene al menos dos renglones y debe = haber en pesos.
create function finperz_privado.verificar_cuadre()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_cantidad bigint;
  v_debe numeric;
  v_haber numeric;
begin
  select count(*), coalesce(sum(debe), 0), coalesce(sum(haber), 0) into v_cantidad, v_debe, v_haber
    from public.renglones where asiento_id = new.id;
  if v_cantidad < 2 or v_debe <> v_haber or v_debe = 0 then
    raise check_violation using constraint = 'asientos_cuadran',
      message = format('El asiento no cuadra: debe %s y haber %s centavos en %s renglones.', v_debe, v_haber, v_cantidad);
  end if;
  return null;
end;
$$;

create constraint trigger asientos_cuadran after insert on public.asientos
  deferrable initially deferred for each row execute function finperz_privado.verificar_cuadre();

-- Desactivar una cuenta exige saldo cero, en pesos y en su moneda de origen.
create function finperz_privado.verificar_saldo_al_desactivar()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_pesos numeric;
  v_original numeric;
begin
  if old.activa and not new.activa then
    select coalesce(sum(debe) - sum(haber), 0),
      coalesce(sum(case when debe > 0 then importe_original else -importe_original end), 0)
      into v_pesos, v_original
      from public.renglones where cuenta_id = new.id;
    if v_pesos <> 0 or v_original <> 0 then
      raise check_violation using constraint = 'cuentas_saldo_cero_al_desactivar',
        message = 'La cuenta tiene saldo distinto de cero. Dejala en cero antes de desactivarla.';
    end if;
  end if;
  return new;
end;
$$;

create trigger cuentas_saldo_cero_al_desactivar before update of activa on public.cuentas
  for each row execute function finperz_privado.verificar_saldo_al_desactivar();

alter table public.asientos enable row level security;
revoke all on public.asientos from public, anon, authenticated, service_role;
grant select on public.asientos to authenticated;
create policy asientos_visibles on public.asientos for select to authenticated
  using (exists (select 1 from public.libros l where l.id = asientos.libro_id));

create function finperz_privado.registrar_asiento(
  p_libro uuid, p_fecha date, p_tipo text, p_motivo text, p_renglones jsonb, p_actor_tipo text, p_canal text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_asiento public.asientos;
  v_renglon record;
  v_cuenta public.cuentas;
  v_importe bigint;
  v_pesos bigint;
  v_tasa bigint;
  v_tasas bigint[] := '{}';
  v_dif_pesos numeric := 0;
  v_dif_convertidos numeric := 0;
  v_saldo_original numeric := 0;
  v_ultimo integer := 0;
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'confirmar_propuestas');
  if not found then raise insufficient_privilege; end if;
  if p_tipo is null or p_tipo not in ('apertura', 'manual') then raise invalid_parameter_value; end if;
  if jsonb_typeof(p_renglones) is distinct from 'array' or jsonb_array_length(p_renglones) not between 2 and 1000 then
    raise sqlstate 'FZ400' using message = 'El asiento lleva entre 2 y 1000 renglones.';
  end if;

  p_fecha := coalesce(p_fecha, finperz_privado.hoy_en_argentina());
  if p_fecha < v_libro.fecha_arranque then
    raise sqlstate 'FZ400' using message = format('La fecha es anterior al inicio del libro (%s)', to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
  end if;

  insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
  values (p_libro, p_fecha, p_tipo, trim(p_motivo), auth.uid(), p_actor_tipo, p_canal)
  returning * into v_asiento;

  for v_renglon in
    select e.orden::integer as orden, r.cuenta_id, r.debe, r.haber, r.cotizacion_id
    from jsonb_array_elements(p_renglones) with ordinality as e(valor, orden),
      jsonb_to_record(e.valor) as r(cuenta_id uuid, debe text, haber text, cotizacion_id text)
    order by e.orden
  loop
    v_ultimo := v_renglon.orden;
    if (v_renglon.debe is null) = (v_renglon.haber is null)
      or coalesce(v_renglon.debe, v_renglon.haber) !~ '^[0-9]{1,18}$'
      or coalesce(v_renglon.debe, v_renglon.haber)::bigint = 0 then
      raise sqlstate 'FZ400' using message = format('Renglón %s: lleva un importe mayor que cero en el debe o en el haber.', v_renglon.orden);
    end if;
    v_importe := coalesce(v_renglon.debe, v_renglon.haber)::bigint;

    select * into v_cuenta from public.cuentas where id = v_renglon.cuenta_id and libro_id = p_libro;
    if not found or not v_cuenta.imputable then
      raise sqlstate 'FZ400' using message = format('Renglón %s: la cuenta no es imputable en este libro.', v_renglon.orden);
    end if;

    if v_cuenta.moneda = v_libro.moneda_base then
      if v_renglon.cotizacion_id is not null then
        raise sqlstate 'FZ400' using message = format('Renglón %s: la cuenta %s está en %s y no lleva cotización.',
          v_renglon.orden, v_cuenta.codigo, v_cuenta.moneda);
      end if;
      v_tasa := null;
      v_pesos := v_importe;
      v_dif_pesos := v_dif_pesos + case when v_renglon.debe is not null then v_pesos else -v_pesos end;
    else
      select valor_millonesimas into v_tasa from public.cotizaciones
        where v_renglon.cotizacion_id ~ '^[0-9]{1,18}$' and id = v_renglon.cotizacion_id::bigint
          and sujeto_id = v_libro.sujeto_id and moneda_origen = v_cuenta.moneda and moneda_destino = v_libro.moneda_base;
      if not found then
        raise sqlstate 'FZ400' using message = format('Renglón %s: la cuenta %s está en %s y lleva la cotización usada de este sujeto.',
          v_renglon.orden, v_cuenta.codigo, v_cuenta.moneda);
      end if;
      v_pesos := round(v_importe::numeric * v_tasa / 1000000)::bigint;
      v_tasas := array_append(v_tasas, v_tasa);
      v_dif_convertidos := v_dif_convertidos + case when v_renglon.debe is not null then v_pesos else -v_pesos end;
      v_saldo_original := v_saldo_original + case when v_renglon.debe is not null then v_importe else -v_importe end;
    end if;

    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
    values (v_asiento.id, v_renglon.orden, v_cuenta.id,
      case when v_renglon.debe is not null then v_pesos else 0 end,
      case when v_renglon.haber is not null then v_pesos else 0 end,
      v_cuenta.moneda, case when v_tasa is not null then v_importe end,
      case when v_tasa is not null then v_renglon.cotizacion_id::bigint end, v_tasa);
  end loop;

  -- Regla de redondeo (nota del Experto Contable en el issue #29): si los renglones convertidos
  -- usan una misma cotización y cuadran en su moneda de origen, y los renglones en pesos cuadran
  -- entre sí, una diferencia de 1 centavo solo puede venir del redondeo de cada conversión.
  -- Esa diferencia va a la cuenta 5.6.02 Diferencias de redondeo. Cualquier otra diferencia rechaza.
  if v_dif_pesos + v_dif_convertidos <> 0 then
    if v_dif_pesos = 0 and abs(v_dif_convertidos) = 1 and v_saldo_original = 0
      and cardinality(v_tasas) >= 2 and (select count(distinct t) from unnest(v_tasas) as t) = 1 then
      select * into v_cuenta from public.cuentas where libro_id = p_libro and codigo = '5.6.02';
      if not found or not v_cuenta.imputable or v_cuenta.moneda <> v_libro.moneda_base then
        raise sqlstate 'FZ400' using message = 'El asiento descuadra 1 centavo por redondeo y el libro no tiene la cuenta 5.6.02 Diferencias de redondeo.';
      end if;
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      values (v_asiento.id, v_ultimo + 1, v_cuenta.id,
        case when v_dif_convertidos < 0 then 1 else 0 end,
        case when v_dif_convertidos > 0 then 1 else 0 end, v_cuenta.moneda);
    else
      raise sqlstate 'FZ400' using message = format('El asiento no cuadra: la diferencia entre debe y haber es de %s centavos.',
        v_dif_pesos + v_dif_convertidos);
    end if;
  end if;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'registrar_asiento',
    jsonb_build_object('libro_id', p_libro, 'asiento_id', v_asiento.id, 'numero', v_asiento.numero));
  return jsonb_build_object('id', v_asiento.id, 'numero', v_asiento.numero);
end;
$$;

create function finperz_privado.revertir_asiento(
  p_asiento uuid, p_fecha date, p_motivo text, p_actor_tipo text, p_canal text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_original public.asientos;
  v_sujeto uuid;
  v_reversa public.asientos;
  v_fecha date;
  v_arranque date;
begin
  select * into v_original from public.asientos a
    where a.id = p_asiento and exists (
      select 1 from public.libros l where l.id = a.libro_id and public.tiene_permiso(l.sujeto_id, 'ver')
    )
    for update;
  if not found then raise no_data_found; end if;
  select sujeto_id into v_sujeto from public.libros where id = v_original.libro_id;
  if not public.tiene_permiso(v_sujeto, 'confirmar_propuestas') then raise insufficient_privilege; end if;

  if v_original.tipo = 'reversa' then
    raise sqlstate 'FZ409' using message = 'Una reversa no se revierte. Registrá un asiento nuevo con la corrección.';
  end if;
  select * into v_reversa from public.asientos where revierte_a = p_asiento;
  if found then
    raise sqlstate 'FZ409' using message = format('El asiento %s ya se revirtió con el asiento %s.', v_original.numero, v_reversa.numero);
  end if;
  v_fecha := coalesce(p_fecha, finperz_privado.hoy_en_argentina());
  select fecha_arranque into v_arranque from public.libros where id = v_original.libro_id;
  if v_fecha < v_arranque then
    raise sqlstate 'FZ400' using message = format('La fecha es anterior al inicio del libro (%s)', to_char(v_arranque, 'DD/MM/YYYY'));
  end if;
  if v_fecha < v_original.fecha then
    raise sqlstate 'FZ400' using message = format('La reversa no puede ser anterior al asiento que revierte (%s).', to_char(v_original.fecha, 'DD/MM/YYYY'));
  end if;

  insert into public.asientos (libro_id, fecha, tipo, motivo, revierte_a, registrado_por, actor_tipo, canal)
  values (v_original.libro_id, v_fecha, 'reversa',
    coalesce(nullif(trim(p_motivo), ''), format('Reversa del asiento %s', v_original.numero)),
    p_asiento, auth.uid(), p_actor_tipo, p_canal)
  returning * into v_reversa;

  insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
  select v_reversa.id, orden, cuenta_id, haber, debe, moneda, importe_original, cotizacion_id, cotizacion_millonesimas
  from public.renglones where asiento_id = p_asiento order by orden;

  perform finperz_privado.auditar(v_sujeto, 'revertir_asiento',
    jsonb_build_object('libro_id', v_original.libro_id, 'asiento_id', v_reversa.id, 'numero', v_reversa.numero, 'revierte_a', p_asiento));
  return jsonb_build_object('id', v_reversa.id, 'numero', v_reversa.numero);
end;
$$;

create or replace function public.ejecutar_comando(p_clave uuid, p_operacion text, p_datos jsonb)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  if p_operacion = 'guardar_cotizacion_manual' and (p_datos ? 'origen' or p_datos ? 'fuente') then
    raise invalid_parameter_value;
  end if;
  if p_operacion = 'crear_sujeto' and p_datos->>'cuit' ~ '^[0-9]{2}-[0-9]{8}-[0-9]$' then
    p_datos := jsonb_set(p_datos, '{cuit}', to_jsonb(replace(p_datos->>'cuit', '-', '')));
  end if;

  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
  values (auth.uid(), p_clave, p_operacion, p_datos) on conflict do nothing;
  select * into strict v_pedido from finperz_privado.claves_idempotencia
    where usuario_id = auth.uid() and clave = p_clave for update;

  if v_pedido.operacion <> p_operacion or v_pedido.datos <> p_datos then
    raise unique_violation using message = 'Clave de idempotencia reutilizada con otros datos';
  end if;
  if v_pedido.respuesta is not null then
    return query select v_pedido.respuesta, true;
    return;
  end if;

  case p_operacion
    when 'crear_sujeto' then
      respuesta := jsonb_build_object('id', finperz_privado.crear_sujeto(
        p_datos->>'nombre', p_datos->>'tipo', p_datos->>'cuit', p_datos->>'condicion',
        p_datos->>'categoria', (p_datos->>'desde')::date));
    when 'cambiar_condicion_fiscal' then
      perform finperz_privado.cambiar_condicion_fiscal(
        v_sujeto, p_datos->>'condicion', p_datos->>'categoria', (p_datos->>'desde')::date);
      respuesta := '{}';
    when 'invitar_contador' then
      respuesta := jsonb_build_object('id', finperz_privado.invitar_contador(v_sujeto, p_datos->>'correo'));
    when 'aceptar_invitacion' then
      respuesta := jsonb_build_object('sujeto_id', finperz_privado.aceptar_invitacion((p_datos->>'invitacion_id')::uuid));
    when 'cambiar_permisos_contador' then
      if jsonb_typeof(p_datos->'permisos') is distinct from 'array' then raise invalid_parameter_value; end if;
      perform finperz_privado.cambiar_permisos_contador(
        v_sujeto, (p_datos->>'usuario_id')::uuid, array(select jsonb_array_elements_text(p_datos->'permisos')));
      respuesta := '{}';
    when 'cargar_plan_gastronomia' then
      perform finperz_privado.cargar_plan_gastronomia((p_datos->>'libro_id')::uuid);
      respuesta := '{}';
    when 'borrar_cuenta', 'desactivar_cuenta' then
      perform finperz_privado.modificar_cuenta(
        (p_datos->>'libro_id')::uuid, (p_datos->>'cuenta_id')::uuid, p_operacion = 'borrar_cuenta');
      respuesta := '{}';
    when 'guardar_cotizacion_manual' then
      respuesta := jsonb_build_object('id', finperz_privado.guardar_cotizacion_manual(
        v_sujeto, (p_datos->>'fecha')::date, p_datos->>'tipo', p_datos->>'valor_millonesimas'));
    -- Hasta F1-07, la única puerta es la API y actúa una persona.
    when 'registrar_asiento' then
      respuesta := finperz_privado.registrar_asiento((p_datos->>'libro_id')::uuid, (p_datos->>'fecha')::date,
        p_datos->>'tipo', p_datos->>'motivo', p_datos->'renglones', 'persona', 'api');
    when 'revertir_asiento' then
      respuesta := finperz_privado.revertir_asiento((p_datos->>'asiento_id')::uuid, (p_datos->>'fecha')::date,
        p_datos->>'motivo', 'persona', 'api');
    else
      raise invalid_parameter_value;
  end case;

  update finperz_privado.claves_idempotencia set respuesta = ejecutar_comando.respuesta
    where usuario_id = auth.uid() and clave = p_clave;
  repetido := false;
  return next;
end;
$$;

revoke all on all functions in schema finperz_privado from public, anon, authenticated, service_role;

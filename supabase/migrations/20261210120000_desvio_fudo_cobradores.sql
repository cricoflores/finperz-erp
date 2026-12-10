-- R1-B2 (#84, especificación v4): desvío Fudo-cobradores.
-- Importador del reporte de ventas de Mercado Pago (MP como gestor de cobros), tabla genérica por pasarela,
-- tolerancia por negocio y aviso de desvío calculado al leer. No genera asientos ni propuestas.
-- Todos los ejemplos de las pruebas son inventados.

-- 1. Tolerancia del desvío por negocio, en centavos. Por defecto 0 (Fudo y MP en bruto tienen que coincidir).
alter table public.libros
  add column tolerancia_desvio_mp_centavos bigint not null default 0
    constraint libros_tolerancia_desvio_mp_no_negativa check (tolerancia_desvio_mp_centavos >= 0);

-- 2. Nuevo formato de importación: el reporte de ventas de Mercado Pago.
alter table public.importaciones
  drop constraint importaciones_formato_check,
  add constraint importaciones_formato_check
    check (formato in ('csv_generico', 'mercado_pago_r0', 'mercado_pago_movimientos', 'mercado_pago_ventas',
      'fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja'));

-- Las filas del reporte de ventas viven en public.ventas_pasarela (no generan propuestas).
create or replace function finperz_privado.verificar_importacion_completa()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_cantidad bigint;
begin
  if new.formato = 'mercado_pago_movimientos' then
    select count(*) into v_cantidad from public.movimientos_mp where importacion_id = new.id;
    if v_cantidad > new.filas then
      raise check_violation using constraint = 'importaciones_completas',
        message = format('La importación de Mercado Pago declara %s filas y tiene %s movimientos.', new.filas, v_cantidad);
    end if;
    return null;
  end if;
  if new.formato = 'mercado_pago_ventas' then
    select count(*) into v_cantidad from public.ventas_pasarela where importacion_id = new.id;
    if v_cantidad > new.filas then
      raise check_violation using constraint = 'importaciones_completas',
        message = format('La importación de ventas de Mercado Pago declara %s filas y tiene %s pagos.', new.filas, v_cantidad);
    end if;
    return null;
  end if;
  select count(*) into v_cantidad from public.propuestas where importacion_id = new.id;
  if v_cantidad <> new.filas then
    raise check_violation using constraint = 'importaciones_completas',
      message = format('La importación declara %s filas y tiene %s propuestas.', new.filas, v_cantidad);
  end if;
  return null;
end;
$$;

-- 3. Pagos de pasarelas de cobro (MP hoy; Getnet y Payway la reusan en R2). Sin datos personales del comprador.
create table public.ventas_pasarela (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros (id) on delete cascade,
  pasarela text not null check (pasarela in ('mercado_pago')),
  billetera_mp_id uuid references public.billeteras_mp (id) on delete restrict,
  cuenta_acreditar_id uuid not null references public.cuentas (id),
  importacion_id uuid not null references public.importaciones (id) on delete cascade,
  actualizada_por_importacion_id uuid references public.importaciones (id) on delete set null,
  operacion_id text not null check (length(btrim(operacion_id)) between 1 and 120),
  creada_en timestamptz not null,
  aprobada_en timestamptz,
  liberada_en timestamptz,
  estado text not null check (length(btrim(estado)) between 1 and 60),
  tipo_operacion text check (tipo_operacion is null or length(btrim(tipo_operacion)) between 1 and 60),
  bruto_centavos bigint not null,
  comision_centavos bigint,
  financiacion_centavos bigint,
  neto_centavos bigint,
  devuelto_centavos bigint,
  contracargo_id text check (contracargo_id is null or length(btrim(contracargo_id)) between 1 and 120),
  tipo_pago text check (tipo_pago is null or length(btrim(tipo_pago)) between 1 and 60),
  sub_unidad text check (sub_unidad is null or length(btrim(sub_unidad)) between 1 and 120),
  local_id text check (local_id is null or length(btrim(local_id)) between 1 and 120),
  caja_id text check (caja_id is null or length(btrim(caja_id)) between 1 and 120),
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  constraint ventas_pasarela_billetera_mp check (pasarela <> 'mercado_pago' or billetera_mp_id is not null),
  constraint ventas_pasarela_operacion_unica unique (libro_id, pasarela, operacion_id)
);

comment on table public.ventas_pasarela is
  'Pagos del reporte de ventas de una pasarela de cobro. En R1 solo alimenta el aviso de desvío Fudo-cobradores.';
comment on column public.ventas_pasarela.operacion_id is 'MP: operation_id (clave de duplicado por libro y pasarela).';
comment on column public.ventas_pasarela.creada_en is 'MP: date_created. Define el día de operación en hora argentina.';
comment on column public.ventas_pasarela.aprobada_en is 'MP: date_approved. Si no está vacío, el pago fue aprobado y suma al total MP.';
comment on column public.ventas_pasarela.liberada_en is 'MP: date_released.';
comment on column public.ventas_pasarela.estado is 'MP: status.';
comment on column public.ventas_pasarela.tipo_operacion is 'MP: operation_type.';
comment on column public.ventas_pasarela.bruto_centavos is 'MP: transaction_amount.';
comment on column public.ventas_pasarela.comision_centavos is 'MP: mercadopago_fee.';
comment on column public.ventas_pasarela.financiacion_centavos is 'MP: financing_fee.';
comment on column public.ventas_pasarela.neto_centavos is 'MP: net_received_amount, tal como viene (lo concilia R2).';
comment on column public.ventas_pasarela.devuelto_centavos is 'MP: amount_refunded.';
comment on column public.ventas_pasarela.contracargo_id is 'MP: chargeback_id.';
comment on column public.ventas_pasarela.tipo_pago is 'MP: payment_type.';
comment on column public.ventas_pasarela.sub_unidad is 'MP: sub_unit.';
comment on column public.ventas_pasarela.local_id is 'MP: store_id.';
comment on column public.ventas_pasarela.caja_id is 'MP: pos_id.';

alter table public.ventas_pasarela enable row level security;
revoke all on public.ventas_pasarela from public, anon, authenticated, service_role;
grant select on public.ventas_pasarela to authenticated;
create policy ventas_pasarela_visibles on public.ventas_pasarela for select to authenticated
  using (exists (select 1 from public.libros l where l.id = ventas_pasarela.libro_id));

create trigger ventas_pasarela_inmutables_truncate before truncate on public.ventas_pasarela
  for each statement execute function finperz_privado.rechazar_vaciado();

-- 4. Lectura validada de cada campo del reporte (los importes llegan en centavos como texto).
create function finperz_privado.momento_mp(p_valor text, p_linea integer, p_clave text, p_obligatorio boolean)
returns timestamptz language plpgsql stable set search_path = '' as $$
begin
  if p_valor is null or btrim(p_valor) = '' then
    if p_obligatorio then
      raise sqlstate 'FZ400' using message = format('Línea %s: falta %s.', p_linea, p_clave);
    end if;
    return null;
  end if;
  if p_valor !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]{1,6})?(Z|[+-][0-9]{2}:[0-9]{2})$' then
    raise sqlstate 'FZ400' using message = format('Línea %s: %s tiene que ser una fecha y hora con huso.', p_linea, p_clave);
  end if;
  begin
    return p_valor::timestamptz;
  exception when others then
    raise sqlstate 'FZ400' using message = format('Línea %s: la fecha de %s no existe.', p_linea, p_clave);
  end;
end;
$$;

create function finperz_privado.importe_mp(p_valor text, p_linea integer, p_clave text, p_obligatorio boolean)
returns bigint language plpgsql immutable set search_path = '' as $$
begin
  if p_valor is null then
    if p_obligatorio then
      raise sqlstate 'FZ400' using message = format('Línea %s: falta %s.', p_linea, p_clave);
    end if;
    return null;
  end if;
  if p_valor !~ '^-?[0-9]{1,18}$' then
    raise sqlstate 'FZ400' using message = format('Línea %s: %s tiene que venir en centavos enteros.', p_linea, p_clave);
  end if;
  return p_valor::bigint;
end;
$$;

create function finperz_privado.texto_mp(p_valor text, p_linea integer, p_clave text, p_maximo integer)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if p_valor is null or btrim(p_valor) = '' then return null; end if;
  if length(btrim(p_valor)) > p_maximo then
    raise sqlstate 'FZ400' using message = format('Línea %s: %s supera los %s caracteres.', p_linea, p_clave, p_maximo);
  end if;
  return btrim(p_valor);
end;
$$;

-- 5. Importador del reporte de ventas de MP (Alcance 1-4 de la v4). Solo persona; idempotente por operación (G4);
-- los días de un mes cerrado se rechazan con aviso, igual que Fudo (R1.7). No crea asientos ni propuestas.
create function finperz_privado.importar_ventas_mp(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_billetera public.billeteras_mp;
  v_huella text := p_datos->>'huella';
  v_nombre text := btrim(coalesce(p_datos->>'nombre_archivo', ''));
  v_claves_guardadas constant text[] := array[
    'linea', 'operacion_id', 'creada_en', 'aprobada_en', 'liberada_en', 'estado', 'tipo_operacion',
    'bruto_centavos', 'comision_centavos', 'financiacion_centavos', 'neto_centavos', 'devuelto_centavos',
    'contracargo_id', 'tipo_pago', 'sub_unidad', 'local_id', 'caja_id'];
  v_clave_extra text;
  v_anterior uuid;
  v_raw jsonb;
  v_orden bigint;
  v_linea integer;
  v_op text;
  v_creada timestamptz;
  v_dia date;
  v_cerrados jsonb := '{}'::jsonb;
  v_abiertas jsonb := '[]'::jsonb;
  v_rechazados jsonb;
  v_importacion_id uuid;
  v_id uuid;
  v_actual public.ventas_pasarela;
  v_nueva public.ventas_pasarela;
  v_insertadas integer := 0;
  v_actualizadas integer := 0;
  v_sin_cambios integer := 0;
  v_cambios jsonb := '[]'::jsonb;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();
  if v_contexto.actor_tipo <> 'persona' then
    raise insufficient_privilege using constraint = 'ventas_mp_solo_persona',
      message = 'El reporte de ventas de Mercado Pago lo importa una persona.';
  end if;

  select * into v_billetera from public.billeteras_mp
    where id = (p_datos->>'billetera_id')::uuid and libro_id = p_libro;
  if not found then
    raise sqlstate 'FZ400' using message = 'billetera_id: elegí una billetera de Mercado Pago configurada en este libro.';
  end if;

  if jsonb_typeof(p_datos->'filas') is distinct from 'array' or jsonb_array_length(p_datos->'filas') not between 1 and 5000 then
    raise sqlstate 'FZ400' using message = 'El reporte de ventas de Mercado Pago tiene que traer entre 1 y 5000 pagos.';
  end if;
  if exists (select 1 from jsonb_array_elements(p_datos->'filas') f where jsonb_typeof(f) <> 'object') then
    raise sqlstate 'FZ400' using message = 'Cada pago del reporte de ventas tiene que ser un objeto.';
  end if;

  -- Sin datos personales: solo entran los campos que B2 guarda (counterpart_*, buyer_*, bin y last_four_digits nunca).
  select k into v_clave_extra
    from jsonb_array_elements(p_datos->'filas') f, jsonb_object_keys(f) k
    where k <> all (v_claves_guardadas)
    order by k limit 1;
  if v_clave_extra is not null then
    raise sqlstate 'FZ400' using constraint = 'ventas_pasarela_sin_datos_personales',
      message = format('El reporte de ventas trae el campo %s, que no se guarda: solo se aceptan los campos del pago, sin datos personales.', v_clave_extra);
  end if;

  select id into v_anterior from public.importaciones
    where libro_id = p_libro and formato = 'mercado_pago_ventas' and huella = v_huella;
  if v_anterior is not null then
    return jsonb_build_object(
      'id', v_anterior, 'insertadas', 0, 'actualizadas', 0, 'sin_cambios', 0, 'repetida', true,
      'cambios', '[]'::jsonb, 'dias_rechazados', '[]'::jsonb,
      'aviso', 'Este reporte de ventas de Mercado Pago ya se importó. No se duplicó ningún pago.');
  end if;

  -- Primera pasada: validar y separar los días de meses cerrados.
  for v_raw, v_orden in
    select f, o from jsonb_array_elements(p_datos->'filas') with ordinality as x(f, o)
  loop
    v_linea := case when coalesce(v_raw->>'linea', '') ~ '^[0-9]{1,6}$' then (v_raw->>'linea')::integer else (v_orden + 1)::integer end;
    v_op := finperz_privado.texto_mp(v_raw->>'operacion_id', v_linea, 'operation_id', 120);
    if v_op is null then
      raise sqlstate 'FZ400' using message = format('Línea %s: falta operation_id.', v_linea);
    end if;
    if finperz_privado.texto_mp(v_raw->>'estado', v_linea, 'status', 60) is null then
      raise sqlstate 'FZ400' using message = format('Línea %s: falta status.', v_linea);
    end if;
    perform finperz_privado.importe_mp(v_raw->>'bruto_centavos', v_linea, 'transaction_amount', true);
    perform finperz_privado.importe_mp(v_raw->>'comision_centavos', v_linea, 'mercadopago_fee', false);
    perform finperz_privado.importe_mp(v_raw->>'financiacion_centavos', v_linea, 'financing_fee', false);
    perform finperz_privado.importe_mp(v_raw->>'neto_centavos', v_linea, 'net_received_amount', false);
    perform finperz_privado.importe_mp(v_raw->>'devuelto_centavos', v_linea, 'amount_refunded', false);
    perform finperz_privado.momento_mp(v_raw->>'aprobada_en', v_linea, 'date_approved', false);
    perform finperz_privado.momento_mp(v_raw->>'liberada_en', v_linea, 'date_released', false);
    perform finperz_privado.texto_mp(v_raw->>'tipo_operacion', v_linea, 'operation_type', 60);
    perform finperz_privado.texto_mp(v_raw->>'tipo_pago', v_linea, 'payment_type', 60);
    perform finperz_privado.texto_mp(v_raw->>'contracargo_id', v_linea, 'chargeback_id', 120);
    perform finperz_privado.texto_mp(v_raw->>'sub_unidad', v_linea, 'sub_unit', 120);
    perform finperz_privado.texto_mp(v_raw->>'local_id', v_linea, 'store_id', 120);
    perform finperz_privado.texto_mp(v_raw->>'caja_id', v_linea, 'pos_id', 120);
    v_creada := finperz_privado.momento_mp(v_raw->>'creada_en', v_linea, 'date_created', true);

    -- Día de operación: date_created en hora argentina.
    v_dia := (v_creada at time zone 'America/Argentina/Buenos_Aires')::date;
    if v_dia < v_libro.fecha_arranque then
      raise sqlstate 'FZ400' using message = format('Línea %s: la fecha es anterior al inicio del libro (%s).',
        v_linea, to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
    end if;
    if exists (
      select 1 from public.periodos p
      where p.libro_id = p_libro and p.mes = date_trunc('month', v_dia::timestamp)::date and p.aprobado_por is not null
    ) then
      v_cerrados := v_cerrados || jsonb_build_object(v_dia::text, coalesce((v_cerrados->>(v_dia::text))::integer, 0) + 1);
      continue;
    end if;
    v_abiertas := v_abiertas || jsonb_build_array(v_raw || jsonb_build_object('linea', v_linea));
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object(
      'fecha', e.dia, 'renglones', e.cantidad::integer,
      'motivo', format('Período cerrado (%s)', to_char(e.dia::date, 'MM/YYYY'))
    ) order by e.dia), '[]'::jsonb)
    into v_rechazados
    from jsonb_each_text(v_cerrados) as e(dia, cantidad);

  if jsonb_array_length(v_abiertas) = 0 then
    return jsonb_build_object(
      'id', null, 'insertadas', 0, 'actualizadas', 0, 'sin_cambios', 0, 'repetida', false,
      'cambios', '[]'::jsonb, 'dias_rechazados', v_rechazados,
      'aviso', 'Todos los días del reporte pertenecen a períodos cerrados. No se importó ningún pago.');
  end if;

  insert into public.importaciones
    (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
  values (p_libro, 'mercado_pago_ventas', v_huella, v_nombre, v_billetera.cuenta_acreditar_id,
    jsonb_array_length(v_abiertas), auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
  returning id into v_importacion_id;

  -- Segunda pasada: alta o actualización por operación (única por libro y pasarela, G4).
  for v_raw in select f from jsonb_array_elements(v_abiertas) f loop
    v_linea := (v_raw->>'linea')::integer;
    v_nueva := null;
    v_nueva.libro_id := p_libro;
    v_nueva.pasarela := 'mercado_pago';
    v_nueva.billetera_mp_id := v_billetera.id;
    v_nueva.cuenta_acreditar_id := v_billetera.cuenta_acreditar_id;
    v_nueva.operacion_id := btrim(v_raw->>'operacion_id');
    v_nueva.creada_en := finperz_privado.momento_mp(v_raw->>'creada_en', v_linea, 'date_created', true);
    v_nueva.aprobada_en := finperz_privado.momento_mp(v_raw->>'aprobada_en', v_linea, 'date_approved', false);
    v_nueva.liberada_en := finperz_privado.momento_mp(v_raw->>'liberada_en', v_linea, 'date_released', false);
    v_nueva.estado := btrim(v_raw->>'estado');
    v_nueva.tipo_operacion := finperz_privado.texto_mp(v_raw->>'tipo_operacion', v_linea, 'operation_type', 60);
    v_nueva.bruto_centavos := finperz_privado.importe_mp(v_raw->>'bruto_centavos', v_linea, 'transaction_amount', true);
    v_nueva.comision_centavos := finperz_privado.importe_mp(v_raw->>'comision_centavos', v_linea, 'mercadopago_fee', false);
    v_nueva.financiacion_centavos := finperz_privado.importe_mp(v_raw->>'financiacion_centavos', v_linea, 'financing_fee', false);
    v_nueva.neto_centavos := finperz_privado.importe_mp(v_raw->>'neto_centavos', v_linea, 'net_received_amount', false);
    v_nueva.devuelto_centavos := finperz_privado.importe_mp(v_raw->>'devuelto_centavos', v_linea, 'amount_refunded', false);
    v_nueva.contracargo_id := finperz_privado.texto_mp(v_raw->>'contracargo_id', v_linea, 'chargeback_id', 120);
    v_nueva.tipo_pago := finperz_privado.texto_mp(v_raw->>'tipo_pago', v_linea, 'payment_type', 60);
    v_nueva.sub_unidad := finperz_privado.texto_mp(v_raw->>'sub_unidad', v_linea, 'sub_unit', 120);
    v_nueva.local_id := finperz_privado.texto_mp(v_raw->>'local_id', v_linea, 'store_id', 120);
    v_nueva.caja_id := finperz_privado.texto_mp(v_raw->>'caja_id', v_linea, 'pos_id', 120);

    v_id := null;
    insert into public.ventas_pasarela (
      libro_id, pasarela, billetera_mp_id, cuenta_acreditar_id, importacion_id, operacion_id,
      creada_en, aprobada_en, liberada_en, estado, tipo_operacion,
      bruto_centavos, comision_centavos, financiacion_centavos, neto_centavos, devuelto_centavos,
      contracargo_id, tipo_pago, sub_unidad, local_id, caja_id)
    values (
      p_libro, 'mercado_pago', v_nueva.billetera_mp_id, v_nueva.cuenta_acreditar_id, v_importacion_id, v_nueva.operacion_id,
      v_nueva.creada_en, v_nueva.aprobada_en, v_nueva.liberada_en, v_nueva.estado, v_nueva.tipo_operacion,
      v_nueva.bruto_centavos, v_nueva.comision_centavos, v_nueva.financiacion_centavos, v_nueva.neto_centavos,
      v_nueva.devuelto_centavos, v_nueva.contracargo_id, v_nueva.tipo_pago, v_nueva.sub_unidad, v_nueva.local_id, v_nueva.caja_id)
    on conflict on constraint ventas_pasarela_operacion_unica do nothing
    returning id into v_id;

    if v_id is not null then
      v_insertadas := v_insertadas + 1;
      continue;
    end if;

    select * into strict v_actual from public.ventas_pasarela
      where libro_id = p_libro and pasarela = 'mercado_pago' and operacion_id = v_nueva.operacion_id
      for update;
    if v_actual.billetera_mp_id is distinct from v_billetera.id then
      raise sqlstate 'FZ409' using constraint = 'ventas_pasarela_operacion_inmutable',
        message = format('Línea %s: la operación %s ya se importó en otra billetera.', v_linea, v_nueva.operacion_id);
    end if;
    if v_actual.creada_en <> v_nueva.creada_en or v_actual.bruto_centavos <> v_nueva.bruto_centavos then
      raise sqlstate 'FZ409' using constraint = 'ventas_pasarela_operacion_inmutable',
        message = format('Línea %s: la operación %s ya se importó con otra fecha de creación o con otro monto bruto.',
          v_linea, v_nueva.operacion_id);
    end if;
    if (v_actual.aprobada_en, v_actual.liberada_en, v_actual.estado, v_actual.tipo_operacion,
        v_actual.comision_centavos, v_actual.financiacion_centavos, v_actual.neto_centavos, v_actual.devuelto_centavos,
        v_actual.contracargo_id, v_actual.tipo_pago, v_actual.sub_unidad, v_actual.local_id, v_actual.caja_id)
       is not distinct from
       (v_nueva.aprobada_en, v_nueva.liberada_en, v_nueva.estado, v_nueva.tipo_operacion,
        v_nueva.comision_centavos, v_nueva.financiacion_centavos, v_nueva.neto_centavos, v_nueva.devuelto_centavos,
        v_nueva.contracargo_id, v_nueva.tipo_pago, v_nueva.sub_unidad, v_nueva.local_id, v_nueva.caja_id) then
      v_sin_cambios := v_sin_cambios + 1;
      continue;
    end if;

    update public.ventas_pasarela
      set aprobada_en = v_nueva.aprobada_en, liberada_en = v_nueva.liberada_en, estado = v_nueva.estado,
          tipo_operacion = v_nueva.tipo_operacion, comision_centavos = v_nueva.comision_centavos,
          financiacion_centavos = v_nueva.financiacion_centavos, neto_centavos = v_nueva.neto_centavos,
          devuelto_centavos = v_nueva.devuelto_centavos, contracargo_id = v_nueva.contracargo_id,
          tipo_pago = v_nueva.tipo_pago, sub_unidad = v_nueva.sub_unidad, local_id = v_nueva.local_id,
          caja_id = v_nueva.caja_id, actualizada_por_importacion_id = v_importacion_id, actualizado_en = now()
      where id = v_actual.id;
    v_actualizadas := v_actualizadas + 1;
    v_cambios := v_cambios || jsonb_build_array(jsonb_build_object(
      'operacion_id', v_actual.operacion_id, 'estado_anterior', v_actual.estado, 'estado_nuevo', v_nueva.estado));
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_ventas_mp', jsonb_build_object(
    'libro_id', p_libro, 'importacion_id', v_importacion_id, 'billetera_id', v_billetera.id,
    'insertadas', v_insertadas, 'actualizadas', v_actualizadas, 'sin_cambios', v_sin_cambios,
    'cambios', v_cambios, 'dias_rechazados', v_rechazados));

  return jsonb_build_object(
    'id', v_importacion_id, 'insertadas', v_insertadas, 'actualizadas', v_actualizadas, 'sin_cambios', v_sin_cambios,
    'repetida', false, 'cambios', v_cambios, 'dias_rechazados', v_rechazados,
    'aviso', case when jsonb_array_length(v_rechazados) > 0
      then 'Algunos días del reporte pertenecen a períodos cerrados y no se importaron.' else null end);
end;
$$;

-- 6. Tolerancia del desvío MP: solo una persona con permiso de confirmar, auditada (G7/G8).
create function finperz_privado.fijar_tolerancia_desvio_mp(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_nueva bigint;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();
  if v_contexto.actor_tipo <> 'persona' then
    raise insufficient_privilege using constraint = 'tolerancia_desvio_mp_solo_persona',
      message = 'La tolerancia del desvío de Mercado Pago la cambia una persona.';
  end if;
  if coalesce(p_datos->>'tolerancia_centavos', '') !~ '^[0-9]{1,17}$' then
    raise sqlstate 'FZ400' using message = 'tolerancia_pesos: indicá un importe en pesos, 0 o mayor.';
  end if;
  v_nueva := (p_datos->>'tolerancia_centavos')::bigint;

  update public.libros set tolerancia_desvio_mp_centavos = v_nueva where id = p_libro;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'fijar_tolerancia_desvio_mp', jsonb_build_object(
    'libro_id', p_libro, 'anterior_centavos', v_libro.tolerancia_desvio_mp_centavos::text, 'nueva_centavos', v_nueva::text));
  return jsonb_build_object('libro_id', p_libro, 'tolerancia_centavos', v_nueva::text,
    'anterior_centavos', v_libro.tolerancia_desvio_mp_centavos::text);
end;
$$;

-- 7. Aviso de desvío Fudo-cobradores (Alcance 5-8 de la v4). Se calcula al leer: no se guarda ni se duplica.
-- Por día de operación (hora argentina) y por billetera: Total Fudo (medios que van a la cuenta «a acreditar»,
-- más su propina) contra Total MP (bruto de todo pago que fue aprobado), con cruce contra el arqueo de caja.
create function public.consultar_desvio_mp(p_libro uuid, p_mes date, p_billetera uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_desde date;
  v_hasta date;
  v_tol bigint;
  v_dia record;
  v_total_fudo bigint;
  v_dif bigint;
  v_resumen_en timestamptz;
  v_total_arqueos integer;
  v_validos integer;
  v_dif_caja bigint;
  v_arqueos jsonb;
  v_resultado text;
  v_mensaje text;
  v_monto bigint;
  v_nota text;
  v_detalle jsonb;
  v_avisos jsonb := '[]'::jsonb;
  v_sin_aviso jsonb := '[]'::jsonb;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  if p_mes is null or extract(day from p_mes) <> 1 then raise invalid_parameter_value; end if;
  if p_billetera is not null and not exists (
    select 1 from public.billeteras_mp b where b.id = p_billetera and b.libro_id = p_libro
  ) then
    raise no_data_found;
  end if;
  v_desde := p_mes;
  v_hasta := (p_mes + interval '1 month')::date - 1;
  v_tol := v_libro.tolerancia_desvio_mp_centavos;

  for v_dia in
    with billeteras as (
      select b.id, b.nombre, b.cuenta_acreditar_id from public.billeteras_mp b
      where b.libro_id = p_libro and (p_billetera is null or b.id = p_billetera)
    ),
    fudo_dias as (
      select distinct p.fecha from public.propuestas p
      where p.libro_id = p_libro and p.fecha between v_desde and v_hasta
        and p.fudo_tipo in ('venta', 'anulacion') and not p.descartada
    ),
    fudo as (
      select b.id as billetera_id, p.fecha,
        sum(case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -1 else 1 end * p.importe)::bigint as importe,
        sum(case when p.fudo_tipo = 'anulacion' or p.sentido = 'salida' then -1 else 1 end
          * coalesce(p.fudo_propina, 0))::bigint as propinas
      from public.propuestas p
      join public.medios_pago m on m.id = p.medio_pago_id
      join billeteras b on m.tipo_destino = 'cuenta' and m.cuenta_id = b.cuenta_acreditar_id
      where p.libro_id = p_libro and p.fecha between v_desde and v_hasta
        and p.fudo_tipo in ('venta', 'anulacion') and not p.descartada
      group by 1, 2
    ),
    mp_filas as (
      select v.billetera_mp_id as billetera_id, v.importacion_id, v.aprobada_en, v.bruto_centavos,
        v.devuelto_centavos, v.contracargo_id,
        (v.creada_en at time zone 'America/Argentina/Buenos_Aires')::date as dia
      from public.ventas_pasarela v
      join billeteras b on b.id = v.billetera_mp_id
      where v.libro_id = p_libro and v.pasarela = 'mercado_pago'
        and v.creada_en >= (v_desde - 2)::timestamp at time zone 'UTC'
        and v.creada_en < (v_hasta + 3)::timestamp at time zone 'UTC'
    ),
    mp as (
      select f.billetera_id, f.dia as fecha,
        coalesce(sum(f.bruto_centavos) filter (where f.aprobada_en is not null), 0)::bigint as bruto,
        coalesce(sum(f.devuelto_centavos) filter (where f.aprobada_en is not null), 0)::bigint as devuelto,
        coalesce(jsonb_agg(distinct f.contracargo_id) filter (where f.contracargo_id is not null), '[]'::jsonb) as contracargos
      from mp_filas f
      where f.dia between v_desde and v_hasta
      group by 1, 2
    ),
    -- Cada importación cubre del primer al último día de operación que trae.
    mp_cobertura as (
      select f.billetera_id, f.importacion_id, min(f.dia) as desde, max(f.dia) as hasta
      from mp_filas f group by 1, 2
    ),
    dias as (
      select billetera_id, fecha from fudo
      union
      select billetera_id, fecha from mp
    )
    select d.billetera_id, b.nombre as billetera, d.fecha,
      coalesce(f.importe, 0)::bigint as fudo_importe,
      coalesce(f.propinas, 0)::bigint as fudo_propinas,
      coalesce(m.bruto, 0)::bigint as mp_bruto,
      coalesce(m.devuelto, 0)::bigint as devuelto,
      coalesce(m.contracargos, '[]'::jsonb) as contracargos,
      exists (select 1 from fudo_dias fd where fd.fecha = d.fecha) as hay_fudo,
      exists (select 1 from mp_cobertura c
        where c.billetera_id = d.billetera_id and d.fecha between c.desde and c.hasta) as hay_mp
    from dias d
    join billeteras b on b.id = d.billetera_id
    left join fudo f on f.billetera_id = d.billetera_id and f.fecha = d.fecha
    left join mp m on m.billetera_id = d.billetera_id and m.fecha = d.fecha
    order by d.fecha, b.nombre, d.billetera_id
  loop
    v_total_fudo := v_dia.fudo_importe + v_dia.fudo_propinas;
    v_dif := v_total_fudo - v_dia.mp_bruto;
    v_nota := null;
    v_dif_caja := null;
    v_arqueos := '[]'::jsonb;
    v_resultado := null;

    if not (v_dia.hay_fudo and v_dia.hay_mp) then
      if (v_dia.hay_fudo and v_total_fudo = 0) or (v_dia.hay_mp and v_dia.mp_bruto = 0) then
        continue;
      end if;
      v_resultado := 'esperando_importacion';
      if v_dia.hay_fudo then
        v_monto := v_total_fudo;
        v_mensaje := format('Esperando importación: Fudo registra %s cobrados con %s y falta el reporte de ventas de Mercado Pago de ese día.',
          finperz_privado.pesos_texto(v_total_fudo), v_dia.billetera);
      else
        v_monto := v_dia.mp_bruto;
        v_mensaje := format('Esperando importación: el reporte de ventas de %s trae %s y falta la importación de Fudo de ese día.',
          v_dia.billetera, finperz_privado.pesos_texto(v_dia.mp_bruto));
      end if;
    elsif abs(v_dif) <= v_tol then
      v_resultado := 'sin_aviso';
    else
      -- Resumen Fudo del día: el último asiento resumen confirmado de sus ventas y anulaciones.
      select max(a.registrado_en) into v_resumen_en
        from public.propuestas p join public.asientos a on a.id = p.asiento_id
        where p.libro_id = p_libro and p.fecha = v_dia.fecha and p.fudo_tipo in ('venta', 'anulacion');

      with arq as (
        select q.id, q.diferencia_centavos, q.registrado_en,
          (v_resumen_en is not null and q.registrado_en > v_resumen_en) as valido
        from public.arqueos_caja q
        where q.libro_id = p_libro and q.fecha = v_dia.fecha
      )
      select count(*)::integer, count(*) filter (where valido)::integer,
        sum(diferencia_centavos) filter (where valido)::bigint,
        coalesce(jsonb_agg(jsonb_build_object(
          'arqueo_id', id, 'diferencia_centavos', diferencia_centavos::text,
          'registrado_en', registrado_en, 'posterior_al_resumen', valido) order by registrado_en, id), '[]'::jsonb)
        into v_total_arqueos, v_validos, v_dif_caja, v_arqueos
        from arq;

      v_monto := abs(v_dif);
      if v_total_arqueos = 0 then
        v_resultado := 'desvio_mp_sin_arqueo';
        v_mensaje := format('Desvío Mercado Pago de %s en %s, sin arqueo para cruzar.',
          finperz_privado.pesos_texto(v_monto), v_dia.billetera);
      elsif v_validos = 0 then
        v_resultado := 'desvio_mp_arqueo_anterior';
        v_mensaje := format('Desvío Mercado Pago de %s en %s: el arqueo del día se registró antes del resumen Fudo y no sirve para cruzar.',
          finperz_privado.pesos_texto(v_monto), v_dia.billetera);
      elsif v_dif > 0 and v_dif_caja > 0 and abs(v_dif - v_dif_caja) <= v_tol then
        v_resultado := 'posible_cruce_efectivo_como_mp';
        v_mensaje := format('Posible medio cruzado: efectivo cargado como Mercado Pago (%s) por %s. Sobra efectivo en el arqueo por %s.',
          v_dia.billetera, finperz_privado.pesos_texto(v_monto), finperz_privado.pesos_texto(v_dif_caja));
      elsif v_dif < 0 and v_dif_caja < 0 and abs(v_dif - v_dif_caja) <= v_tol then
        v_resultado := 'posible_cruce_mp_como_efectivo';
        v_mensaje := format('Posible medio cruzado: Mercado Pago (%s) cargado como efectivo por %s. Falta efectivo en el arqueo por %s.',
          v_dia.billetera, finperz_privado.pesos_texto(v_monto), finperz_privado.pesos_texto(abs(v_dif_caja)));
      else
        v_resultado := 'desvio_mp';
        v_mensaje := format('Desvío Mercado Pago de %s en %s. La diferencia de caja (%s) no lo explica.',
          finperz_privado.pesos_texto(v_monto), v_dia.billetera, finperz_privado.pesos_texto(v_dif_caja));
      end if;
    end if;

    if v_dia.devuelto > 0 and abs(abs(v_dif) - v_dia.devuelto) <= v_tol then
      v_nota := 'La diferencia del día es igual a las devoluciones de Mercado Pago.';
    end if;

    v_detalle := jsonb_build_object(
      'total_fudo_centavos', v_total_fudo::text,
      'propinas_fudo_centavos', v_dia.fudo_propinas::text,
      'total_mp_centavos', v_dia.mp_bruto::text,
      'diferencia_centavos', v_dif::text,
      'devoluciones_centavos', v_dia.devuelto::text,
      'contracargos', v_dia.contracargos,
      'diferencia_caja_centavos', v_dif_caja::text,
      'arqueos', v_arqueos,
      'hay_fudo', v_dia.hay_fudo,
      'hay_reporte_mp', v_dia.hay_mp,
      'nota', v_nota,
      'lineas', jsonb_build_array(
        format('Total Fudo: %s', finperz_privado.pesos_texto(v_total_fudo)),
        format('Propinas Fudo en MP: %s', finperz_privado.pesos_texto(v_dia.fudo_propinas)),
        format('Total MP: %s', finperz_privado.pesos_texto(v_dia.mp_bruto)),
        format('Devoluciones: %s', finperz_privado.pesos_texto(v_dia.devuelto)),
        format('Contracargos: %s', jsonb_array_length(v_dia.contracargos))));

    if v_resultado = 'sin_aviso' then
      v_sin_aviso := v_sin_aviso || jsonb_build_array(jsonb_build_object(
        'fecha', v_dia.fecha::text, 'billetera_id', v_dia.billetera_id, 'billetera', v_dia.billetera, 'detalle', v_detalle));
    else
      v_avisos := v_avisos || jsonb_build_array(jsonb_build_object(
        'fecha', v_dia.fecha::text, 'billetera_id', v_dia.billetera_id, 'billetera', v_dia.billetera,
        'resultado', v_resultado, 'mensaje', v_mensaje, 'monto_centavos', v_monto::text, 'detalle', v_detalle));
    end if;
  end loop;

  return jsonb_build_object(
    'libro_id', p_libro, 'mes', to_char(p_mes, 'YYYY-MM'),
    'tolerancia_centavos', v_tol::text, 'avisos', v_avisos, 'sin_aviso', v_sin_aviso);
end;
$$;

-- 8. Despachador de comandos: suma importar_ventas_mp y fijar_tolerancia_desvio_mp (solo persona).
create or replace function public.ejecutar_comando(p_clave uuid, p_operacion text, p_datos jsonb)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
  v_actor_tipo text;
  v_canal text;
  v_libro public.libros;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  select actor_tipo, canal into v_actor_tipo, v_canal from finperz_privado.contexto_actor();
  if v_canal = 'mcp' then
    if v_actor_tipo <> 'ia' then raise insufficient_privilege; end if;
    if p_operacion in ('preparar_cierre', 'confirmar_propuestas', 'registrar_asiento') then
      select * into v_libro from public.libros
        where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver');
      if not found then raise no_data_found; end if;

      if p_operacion = 'confirmar_propuestas' then
        perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
      elsif p_operacion = 'preparar_cierre' then
        if not (public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas')
          or public.tiene_permiso(v_libro.sujeto_id, 'aprobar_cierre')) then raise insufficient_privilege; end if;
      else
        if not public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas') then raise insufficient_privilege; end if;
        perform finperz_privado.exigir_periodo_abierto(v_libro.id,
          coalesce((p_datos->>'fecha')::date, finperz_privado.hoy_en_argentina()));
      end if;
    end if;
  elsif auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege;
  end if;
  -- Criterio 6 (#86): importar_creditos_mp queda deshabilitada en R1 para cualquier actor (el código queda para R2).
  if p_operacion = 'importar_creditos_mp' then
    raise sqlstate 'FZ409' using
      constraint = 'importar_creditos_mp_deshabilitado_r1',
      message = 'La importación de créditos de Mercado Pago está deshabilitada en R1 y se habilita en R2 con la liquidación completa.';
  end if;
  if v_actor_tipo <> 'persona' and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then
    if v_canal = 'mcp' and p_operacion = 'cambiar_llave_ia' then
      raise insufficient_privilege using constraint = 'llave_ia_solo_dueno',
        message = 'Solo el dueño, como persona, cambia la llave de confirmación de la IA.';
    end if;
    if v_canal = 'mcp' and p_operacion = 'corregir_propuesta' and p_datos ? 'ensenar_regla' then
      raise insufficient_privilege using constraint = 'reglas_aprobadas_por_persona',
        message = 'Una regla la aprueba una persona con permiso para confirmar propuestas.';
    end if;
    if p_operacion not in ('proponer_equivalencia', 'asignar_equivalencia', 'resolver_venta_fudo', 'descartar_anulacion_consumo_interno') then
      raise insufficient_privilege;
    end if;
  end if;
  if v_actor_tipo <> 'persona' and p_operacion = 'asignar_equivalencia' then
    raise insufficient_privilege using constraint = 'equivalencia_producto_solo_persona',
      message = 'La equivalencia de un producto la confirma una persona.';
  end if;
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
    if p_operacion in ('crear_producto', 'editar_producto', 'fijar_costo', 'asignar_equivalencia',
        'proponer_equivalencia', 'importar_productos_fudo', 'costear_venta_fudo') then
      select * into v_libro from public.libros
        where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver');
      if not found then raise no_data_found; end if;
      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
    end if;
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
    when 'preparar_cierre' then
      respuesta := jsonb_build_object('id', finperz_privado.preparar_cierre(
        (p_datos->>'libro_id')::uuid, (p_datos->>'mes')::date, p_datos->>'resultado_control',
        v_actor_tipo, v_canal));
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
    when 'registrar_asiento' then
      respuesta := finperz_privado.registrar_asiento((p_datos->>'libro_id')::uuid, (p_datos->>'fecha')::date,
        p_datos->>'tipo', p_datos->>'motivo', p_datos->'renglones', v_actor_tipo, v_canal);
    when 'revertir_asiento' then
      respuesta := finperz_privado.revertir_asiento((p_datos->>'asiento_id')::uuid, (p_datos->>'fecha')::date,
        p_datos->>'motivo', v_actor_tipo, v_canal);
    when 'importar_archivo' then
      respuesta := finperz_privado.importar_csv((p_datos->>'libro_id')::uuid, p_datos);
    when 'corregir_propuesta' then
      respuesta := finperz_privado.corregir_propuesta(
        (p_datos->>'propuesta_id')::uuid,
        nullif(p_datos->>'contrapartida_id', '')::uuid,
        p_datos->>'ensenar_regla',
        nullif(p_datos->>'cliente_cuenta_id', '')::uuid,
        case when coalesce(p_datos->>'costo_centavos', '') ~ '^[0-9]{1,18}$' then (p_datos->>'costo_centavos')::bigint else null end,
        coalesce((p_datos->>'aprobar_revision_propina')::boolean, false)
      );
    when 'confirmar_propuestas' then
      respuesta := finperz_privado.confirmar_propuestas((p_datos->>'libro_id')::uuid, p_datos->'propuestas');
    when 'confirmar_resumen_ventas_fudo' then
      respuesta := finperz_privado.confirmar_resumen_ventas_fudo((p_datos->>'libro_id')::uuid, (p_datos->>'fecha')::date);
    when 'registrar_arqueo_caja' then
      respuesta := finperz_privado.registrar_arqueo_caja((p_datos->>'libro_id')::uuid, p_datos);
    when 'importar_movimientos_mp' then
      respuesta := finperz_privado.importar_movimientos_mp((p_datos->>'libro_id')::uuid, p_datos);
    when 'importar_ventas_mp' then
      respuesta := finperz_privado.importar_ventas_mp((p_datos->>'libro_id')::uuid, p_datos);
    when 'fijar_tolerancia_desvio_mp' then
      respuesta := finperz_privado.fijar_tolerancia_desvio_mp((p_datos->>'libro_id')::uuid, p_datos);
    when 'descartar_propina_mp' then
      respuesta := finperz_privado.descartar_propina_mp((p_datos->>'libro_id')::uuid, (p_datos->>'propuesta_id')::uuid);
    when 'resolver_venta_fudo' then
      respuesta := finperz_privado.resolver_venta_fudo(
        (p_datos->>'libro_id')::uuid, (p_datos->>'propuesta_id')::uuid, p_datos->>'decision', p_datos->>'motivo');
    when 'descartar_anulacion_consumo_interno' then
      respuesta := finperz_privado.descartar_anulacion_consumo_interno(
        (p_datos->>'libro_id')::uuid, (p_datos->>'propuesta_id')::uuid, p_datos->>'motivo');
    when 'cambiar_llave_ia' then
      respuesta := finperz_privado.cambiar_llave_ia((p_datos->>'libro_id')::uuid, p_datos->>'modo');
    when 'responder_vos' then
      respuesta := finperz_privado.responder_vos(p_datos);
    when 'responder_finanzas' then
      respuesta := finperz_privado.responder_finanzas(p_datos);
    when 'responder_negocio' then
      respuesta := finperz_privado.responder_negocio(p_datos);
      if respuesta->'avisos' ? 'Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible: no armamos cuentas de IVA.' then
        respuesta := jsonb_set(respuesta, '{avisos}', (
          select jsonb_agg(case when aviso = 'Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible: no armamos cuentas de IVA.'
            then 'Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible.' else aviso end order by orden)
          from jsonb_array_elements_text(respuesta->'avisos') with ordinality as x(aviso, orden)
        ));
      end if;
    when 'completar_datos_fiscales' then
      respuesta := finperz_privado.completar_datos_fiscales(v_sujeto, p_datos->'fiscal');
    when 'guardar_mapa_cobro' then
      respuesta := finperz_privado.guardar_mapa_cobro((p_datos->>'libro_id')::uuid, coalesce(p_datos->'destinos', '{}'::jsonb));
    when 'convertir_en_agrupadora' then
      respuesta := finperz_privado.convertir_en_agrupadora((p_datos->>'cuenta_id')::uuid, (p_datos->>'fecha')::date,
        p_datos->>'motivo', p_datos->'subcuentas');
    when 'guardar_stock_inicial' then
      respuesta := finperz_privado.guardar_stock_inicial((p_datos->>'libro_id')::uuid, p_datos, v_canal);
    when 'guardar_estructura' then
      respuesta := finperz_privado.guardar_estructura(v_sujeto, p_datos);
    when 'fijar_fecha_arranque' then
      respuesta := jsonb_build_object('libro_id', p_datos->>'libro_id', 'fecha_arranque', p_datos->>'fecha_arranque',
        'avisos', to_jsonb(finperz_privado.fijar_fecha_arranque((p_datos->>'libro_id')::uuid, (p_datos->>'fecha_arranque')::date,
          coalesce(p_datos->'confirma_condicion_desde_arranque' = 'true'::jsonb, false))));
    when 'abrir_libro' then
      respuesta := finperz_privado.abrir_libro((p_datos->>'libro_id')::uuid, p_datos, v_canal);
    when 'emitir_invitaciones' then
      respuesta := finperz_privado.emitir_invitaciones(v_sujeto);
    when 'configurar_medio_pago' then
      respuesta := finperz_privado.configurar_medio_pago((p_datos->>'libro_id')::uuid, p_datos);
    when 'importar_fudo' then
      respuesta := finperz_privado.importar_fudo((p_datos->>'libro_id')::uuid, p_datos);
    when 'crear_cuenta' then
      if p_datos ? 'cuenta_id' and p_datos ? 'tipo_cuenta' then
        raise sqlstate 'FZ400' using message = 'Indicá tipo_cuenta o cuenta_id, no ambos.';
      elsif p_datos ? 'tipo_cuenta' then
        respuesta := finperz_privado.crear_cuenta_por_tipo(
          (p_datos->>'libro_id')::uuid,
          p_datos->>'tipo_cuenta',
          p_datos->>'nombre',
          p_datos->>'moneda',
          coalesce((p_datos->>'cobra_qr_point')::boolean, false)
        );
      else
        respuesta := finperz_privado.crear_cuenta((p_datos->>'cuenta_id')::uuid, p_datos->>'nombre', p_datos->>'moneda');
      end if;
    when 'renombrar_cuenta' then
      respuesta := finperz_privado.renombrar_cuenta((p_datos->>'cuenta_id')::uuid, p_datos->>'nombre');
    when 'configurar_billetera_mp' then
      respuesta := finperz_privado.configurar_billetera_mp((p_datos->>'libro_id')::uuid, p_datos);
    when 'crear_producto', 'editar_producto', 'fijar_costo', 'asignar_equivalencia',
        'proponer_equivalencia', 'importar_productos_fudo', 'costear_venta_fudo' then
      respuesta := finperz_privado.operar_productos(p_operacion, (p_datos->>'libro_id')::uuid, p_datos);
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
revoke all on function public.consultar_desvio_mp(uuid, date, uuid) from public, anon, authenticated, service_role;
grant execute on function public.consultar_desvio_mp(uuid, date, uuid) to authenticated;

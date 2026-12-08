-- R1-A: medios de pago por libro/negocio (normalización para cualquier punto de venta)
-- e importador determinista de Fudo (Ventas, Gastos, Movimientos de caja) con G3, G4, G5, G6, G8 y R1.7.

create table public.medios_pago (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  nombre text not null check (length(btrim(nombre)) between 1 and 120),
  nombre_normalizado text generated always as (lower(btrim(nombre))) stored,
  tipo_destino text check (tipo_destino in ('cuenta', 'cuenta_corriente_clientes')),
  cuenta_id uuid references public.cuentas,
  canal text check (canal in ('salon', 'delivery')),
  estado text generated always as (
    case
      when tipo_destino is null or canal is null then 'pendiente'
      else 'asignado'
    end
  ) stored,
  creado_en timestamptz not null default now(),
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid references public.usuarios,
  unique (libro_id, nombre_normalizado),
  constraint medios_pago_destino_completo check (
    (tipo_destino is null and cuenta_id is null and canal is null)
    or (tipo_destino = 'cuenta' and cuenta_id is not null and canal is not null)
    or (tipo_destino = 'cuenta_corriente_clientes' and cuenta_id is null and canal is not null)
  )
);

create index medios_pago_por_libro on public.medios_pago (libro_id, estado, nombre_normalizado);

alter table public.medios_pago enable row level security;
revoke all on public.medios_pago from public, anon, authenticated, service_role;
grant select on public.medios_pago to authenticated;
create policy medios_pago_visibles on public.medios_pago for select to authenticated
  using (exists (select 1 from public.libros l where l.id = medios_pago.libro_id));

create trigger medios_pago_inmutables_truncate before truncate on public.medios_pago
  for each statement execute function finperz_privado.rechazar_vaciado();

create function finperz_privado.verificar_cuenta_medio_pago()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros;
begin
  if new.cuenta_id is null then return new; end if;
  select * into strict v_libro from public.libros where id = new.libro_id;
  if not finperz_privado.cuenta_para_propuestas(v_libro, new.cuenta_id) then
    raise sqlstate 'FZ400' using constraint = 'medios_pago_cuenta_valida',
      message = 'La cuenta de destino del medio de pago tiene que ser imputable, activa y en la moneda del libro.';
  end if;
  return new;
end;
$$;

create trigger medios_pago_verificar_cuenta before insert or update of cuenta_id, libro_id on public.medios_pago
  for each row execute function finperz_privado.verificar_cuenta_medio_pago();

-- Extensión de importaciones y propuestas para los tres archivos de Fudo.
alter table public.importaciones
  drop constraint importaciones_formato_check,
  add constraint importaciones_formato_check
    check (formato in ('csv_generico', 'mercado_pago_r0', 'fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja')),
  add column fudo_resumen jsonb;

alter table public.propuestas
  drop constraint propuestas_linea_check,
  add constraint propuestas_linea_check check (linea >= 2),
  add column medio_pago_id uuid references public.medios_pago,
  add column fudo_tipo text check (fudo_tipo in ('venta', 'anulacion', 'gasto', 'movimiento_caja')),
  add column fudo_propina bigint not null default 0 check (fudo_propina >= 0),
  add column fudo_venta_id text check (length(btrim(fudo_venta_id)) between 1 and 120),
  add column fudo_canal_origen text check (length(btrim(fudo_canal_origen)) between 1 and 80),
  add column fudo_detalle jsonb,
  add column requiere_ia boolean not null default false;

create index propuestas_por_medio_pago on public.propuestas (libro_id, medio_pago_id) where asiento_id is null;

create function finperz_privado.configurar_medio_pago(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_nombre text := btrim(coalesce(p_datos->>'nombre', ''));
  v_tipo text := p_datos->>'tipo_destino';
  v_cuenta uuid := nullif(p_datos->>'cuenta_id', '')::uuid;
  v_canal text := p_datos->>'canal';
  v_medio public.medios_pago;
  v_venta_cuenta uuid;
  v_caja uuid;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);

  if length(v_nombre) not between 1 and 120 then
    raise sqlstate 'FZ400' using message = 'Indicá un nombre de medio de pago de entre 1 y 120 caracteres.';
  end if;
  if v_tipo not in ('cuenta', 'cuenta_corriente_clientes') then
    raise sqlstate 'FZ400' using message = 'Elegí un destino válido: cuenta contable o cuenta corriente de clientes.';
  end if;
  if v_canal not in ('salon', 'delivery') then
    raise sqlstate 'FZ400' using message = 'Elegí un canal válido: salón o delivery.';
  end if;
  if v_tipo = 'cuenta' then
    if v_cuenta is null or not finperz_privado.cuenta_para_propuestas(v_libro, v_cuenta) then
      raise sqlstate 'FZ400' using message = 'La cuenta de destino tiene que ser imputable, activa y en la moneda del libro.';
    end if;
  else
    if v_cuenta is not null then
      raise sqlstate 'FZ400' using message = 'Cuenta corriente de clientes no lleva cuenta fija: usa subcuenta por persona.';
    end if;
  end if;

  insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal, actualizado_en, actualizado_por)
  values (p_libro, v_nombre, v_tipo, v_cuenta, v_canal, now(), auth.uid())
  on conflict (libro_id, nombre_normalizado) do update
    set nombre = excluded.nombre,
        tipo_destino = excluded.tipo_destino,
        cuenta_id = excluded.cuenta_id,
        canal = excluded.canal,
        actualizado_en = now(),
        actualizado_por = auth.uid()
  returning * into v_medio;

  -- Recalcula propuestas pendientes de este medio para que reflejen su destino y canal actuales,
  -- respetando las correcciones manuales (corregida_por is not null).
  if v_tipo = 'cuenta' then
    select id into v_venta_cuenta from public.cuentas
      where libro_id = p_libro and codigo = case when v_canal = 'delivery' then '4.1.02' else '4.1.01' end
        and imputable and activa and moneda = v_libro.moneda_base;
    update public.propuestas
      set cuenta_origen_id = v_cuenta,
          contrapartida_id = case
            when fudo_tipo in ('venta', 'anulacion') and corregida_por is null and not requiere_ia
              then v_venta_cuenta
            else contrapartida_id
          end
      where libro_id = p_libro and medio_pago_id = v_medio.id and asiento_id is null;
  else
    -- Al pasar a cuenta corriente de clientes se invalida el destino anterior;
    -- confirmar_propuestas bloquea estas propuestas hasta la subcuenta de la ficha B.
    select id into v_caja from public.cuentas where libro_id = p_libro and codigo = '1.1.01';
    update public.propuestas
      set cuenta_origen_id = coalesce(v_caja, cuenta_origen_id),
          contrapartida_id = case
            when fudo_tipo in ('venta', 'anulacion') and corregida_por is null
              then null
            else contrapartida_id
          end
      where libro_id = p_libro and medio_pago_id = v_medio.id and asiento_id is null;
  end if;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'configurar_medio_pago', jsonb_build_object(
    'libro_id', p_libro, 'medio_pago_id', v_medio.id, 'nombre', v_medio.nombre,
    'tipo_destino', v_medio.tipo_destino, 'cuenta_id', v_medio.cuenta_id, 'canal', v_medio.canal));

  return jsonb_build_object(
    'id', v_medio.id,
    'libro_id', v_medio.libro_id,
    'nombre', v_medio.nombre,
    'tipo_destino', v_medio.tipo_destino,
    'cuenta_id', v_medio.cuenta_id,
    'canal', v_medio.canal,
    'estado', v_medio.estado
  );
end;
$$;

create function finperz_privado.importar_fudo(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_formato text := p_datos->>'formato';
  v_huella text := p_datos->>'huella';
  v_nombre text := btrim(coalesce(p_datos->>'nombre_archivo', ''));
  v_caja uuid;
  v_anterior public.importaciones;
  v_id uuid;
  v_fila record;
  v_medio public.medios_pago;
  v_medio_nombre text;
  v_medio_id uuid;
  v_cuenta_origen uuid;
  v_contrapartida uuid;
  v_regla public.reglas;
  v_venta_salon uuid;
  v_venta_delivery uuid;
  v_abiertas jsonb := '[]'::jsonb;
  v_rechazados jsonb := '[]'::jsonb;
  v_medios_nuevos text[] := '{}';
  v_medios_pendientes text[] := '{}';
  v_cantidad integer;
  v_clasificadas integer := 0;
  v_mes date;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();

  if v_formato not in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja') then
    raise sqlstate 'FZ400' using message = 'Formato de Fudo no reconocido.';
  end if;
  select id into v_caja from public.cuentas where libro_id = p_libro and codigo = '1.1.01';
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_caja) then
    raise sqlstate 'FZ409' using message = 'El libro necesita la cuenta 1.1.01 Caja activa e imputable.';
  end if;

  -- G4: el mismo archivo (libro + formato + huella) no se duplica y devuelve aviso con 0 nuevas y el resumen original.
  select * into v_anterior from public.importaciones
    where libro_id = p_libro and formato = v_formato and huella = v_huella;
  if found then
    return jsonb_build_object(
      'id', v_anterior.id,
      'formato', v_formato,
      'propuestas', 0,
      'propuestas_anteriores', v_anterior.filas,
      'clasificadas', 0,
      'repetida', true,
      'dias_rechazados', coalesce(v_anterior.fudo_resumen->'dias_rechazados', '[]'::jsonb),
      'medios_nuevos', '[]'::jsonb,
      'medios_pendientes', '[]'::jsonb,
      'aviso', format('Este archivo ya se importó el %s (%s propuestas). No se creó ninguna propuesta nueva.',
        to_char(v_anterior.importado_en at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY'),
        v_anterior.filas)
    );
  end if;

  if jsonb_typeof(p_datos->'filas') is distinct from 'array' or jsonb_array_length(p_datos->'filas') not between 1 and 5000 then
    raise sqlstate 'FZ400' using message = 'El archivo tiene que traer entre 1 y 5000 movimientos.';
  end if;

  -- Valida fechas y separa días en meses cerrados (R1.7).
  for v_fila in
    select (f->>'linea')::integer as linea, (f->>'fecha')::date as fecha, f as raw
    from jsonb_array_elements(p_datos->'filas') as f
  loop
    if v_fila.fecha < v_libro.fecha_arranque then
      raise sqlstate 'FZ400' using message = format('Línea %s: la fecha es anterior al inicio del libro (%s).',
        v_fila.linea, to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
    end if;
    v_mes := date_trunc('month', v_fila.fecha::timestamp)::date;
    if exists (
      select 1 from public.periodos p
      where p.libro_id = p_libro and p.mes = v_mes and p.aprobado_por is not null
    ) then
      continue;
    end if;
    v_abiertas := v_abiertas || jsonb_build_array(v_fila.raw);
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object(
    'fecha', d.fecha::text,
    'renglones', d.renglones,
    'motivo', format('Período cerrado (%s)', to_char(d.fecha, 'MM/YYYY'))
  ) order by d.fecha), '[]'::jsonb)
  into v_rechazados
  from (
    select (f->>'fecha')::date as fecha, count(*)::integer as renglones
    from jsonb_array_elements(p_datos->'filas') as f
    where exists (
      select 1 from public.periodos p
      where p.libro_id = p_libro
        and p.mes = date_trunc('month', ((f->>'fecha')::date)::timestamp)::date
        and p.aprobado_por is not null
    )
    group by 1
  ) d;

  v_cantidad := jsonb_array_length(v_abiertas);
  if v_cantidad = 0 then
    return jsonb_build_object(
      'id', null,
      'formato', v_formato,
      'propuestas', 0,
      'clasificadas', 0,
      'repetida', false,
      'dias_rechazados', v_rechazados,
      'medios_nuevos', '[]'::jsonb,
      'medios_pendientes', '[]'::jsonb,
      'aviso', 'Todos los días del archivo pertenecen a períodos cerrados. No se importó ningún renglón.'
    );
  end if;

  insert into public.importaciones
    (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal, fudo_resumen)
  values (
    p_libro, v_formato, v_huella, v_nombre, v_caja, v_cantidad, auth.uid(), v_contexto.actor_tipo, v_contexto.canal,
    jsonb_build_object('dias_rechazados', v_rechazados, 'propuestas_anteriores', v_cantidad)
  )
  returning id into v_id;

  select id into v_venta_salon from public.cuentas
    where libro_id = p_libro and codigo = '4.1.01' and imputable and activa and moneda = v_libro.moneda_base;
  select id into v_venta_delivery from public.cuentas
    where libro_id = p_libro and codigo = '4.1.02' and imputable and activa and moneda = v_libro.moneda_base;

  for v_fila in
    select
      (f->>'linea')::integer as linea,
      (f->>'fecha')::date as fecha,
      f->>'concepto' as concepto,
      f->>'sentido' as sentido,
      f->>'importe' as importe,
      coalesce(f->>'propina', '0') as propina,
      nullif(btrim(coalesce(f->>'medio_pago', '')), '') as medio_pago,
      f->>'tipo_movimiento' as tipo_movimiento,
      nullif(btrim(coalesce(f->>'venta_id', '')), '') as venta_id,
      nullif(btrim(coalesce(f->>'canal_origen', '')), '') as canal_origen,
      f->'detalle' as detalle,
      coalesce((f->>'requiere_ia')::boolean, false) as requiere_ia
    from jsonb_array_elements(v_abiertas) as f
  loop
    if v_fila.importe is null or v_fila.importe !~ '^[0-9]{1,18}$' or v_fila.importe::bigint <= 0 then
      raise sqlstate 'FZ400' using message = format('Línea %s: el importe no es válido.', v_fila.linea);
    end if;
    if v_fila.propina !~ '^[0-9]{1,18}$' then
      raise sqlstate 'FZ400' using message = format('Línea %s: la propina no es válida.', v_fila.linea);
    end if;

    v_medio := null;
    v_medio_id := null;
    v_medio_nombre := v_fila.medio_pago;
    if v_medio_nombre is not null then
      select * into v_medio from public.medios_pago
        where libro_id = p_libro and nombre_normalizado = lower(v_medio_nombre);
      if not found then
        insert into public.medios_pago (libro_id, nombre)
        values (p_libro, v_medio_nombre)
        returning * into v_medio;
        v_medios_nuevos := array_append(v_medios_nuevos, v_medio.nombre);
      end if;
      v_medio_id := v_medio.id;
      if v_medio.estado = 'pendiente' and not (v_medio.nombre = any(v_medios_pendientes)) then
        v_medios_pendientes := array_append(v_medios_pendientes, v_medio.nombre);
      end if;
    end if;

    v_cuenta_origen := v_caja;
    v_contrapartida := null;
    v_regla := null;

    if v_formato = 'fudo_ventas' then
      if v_medio.id is not null and v_medio.estado = 'asignado' and v_medio.tipo_destino = 'cuenta' then
        v_cuenta_origen := v_medio.cuenta_id;
        if not v_fila.requiere_ia then
          v_contrapartida := case when v_medio.canal = 'delivery' then v_venta_delivery else v_venta_salon end;
          if v_contrapartida is not null then v_clasificadas := v_clasificadas + 1; end if;
        end if;
      end if;
    else
      if v_medio.id is not null and v_medio.estado = 'asignado' and v_medio.tipo_destino = 'cuenta' then
        v_cuenta_origen := v_medio.cuenta_id;
      end if;
      select * into v_regla from public.reglas r
        where r.libro_id = p_libro and r.activa and position(r.patron in lower(v_fila.concepto)) > 0
        order by length(r.patron) desc, r.aprobada_en, r.id limit 1;
      if found then
        v_contrapartida := v_regla.contrapartida_id;
        v_clasificadas := v_clasificadas + 1;
      end if;
    end if;

    insert into public.propuestas (
      libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
      cuenta_origen_id, contrapartida_id, regla_id,
      medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id, fudo_canal_origen, fudo_detalle, requiere_ia
    )
    values (
      p_libro, v_id, v_fila.linea, v_fila.fecha, btrim(v_fila.concepto), v_fila.sentido, v_fila.importe::bigint,
      v_cuenta_origen, v_contrapartida, v_regla.id,
      v_medio_id, v_fila.tipo_movimiento, v_fila.propina::bigint, v_fila.venta_id, v_fila.canal_origen,
      v_fila.detalle, v_fila.requiere_ia
    );
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_fudo', jsonb_build_object(
    'importacion_id', v_id, 'libro_id', p_libro, 'formato', v_formato, 'huella', v_huella,
    'filas', v_cantidad, 'dias_rechazados', jsonb_array_length(v_rechazados),
    'medios_nuevos', to_jsonb(v_medios_nuevos)));

  return jsonb_build_object(
    'id', v_id,
    'formato', v_formato,
    'propuestas', v_cantidad,
    'clasificadas', v_clasificadas,
    'repetida', false,
    'dias_rechazados', v_rechazados,
    'medios_nuevos', to_jsonb(v_medios_nuevos),
    'medios_pendientes', to_jsonb(v_medios_pendientes)
  );
end;
$$;

-- Bloqueo en el motor para propuestas cuyo medio de pago está pendiente o usa cuenta corriente de clientes.
create or replace function finperz_privado.confirmar_propuestas(p_libro uuid, p_ids jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_ids uuid[];
  v_propuesta public.propuestas;
  v_medio public.medios_pago;
  v_asiento public.asientos;
  v_aprobador uuid;
  v_resultado jsonb := '[]';
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  select * into v_contexto from finperz_privado.contexto_actor();
  if jsonb_typeof(p_ids) is distinct from 'array' or jsonb_array_length(p_ids) not between 1 and 500 then
    raise sqlstate 'FZ400' using message = 'Elegí entre 1 y 500 propuestas.';
  end if;
  v_ids := array(select distinct (valor #>> '{}')::uuid from jsonb_array_elements(p_ids) as valor);
  -- Bloquea en un orden fijo para que dos lotes con propuestas en común no se crucen.
  perform 1 from public.propuestas where libro_id = p_libro and id = any(v_ids) order by id for update;
  if (select count(*) from public.propuestas where libro_id = p_libro and id = any(v_ids)) <> cardinality(v_ids) then
    raise no_data_found;
  end if;

  for v_propuesta in
    select * from public.propuestas where id = any(v_ids) order by fecha, importacion_id, linea
  loop
    if v_propuesta.asiento_id is not null then
      raise sqlstate 'FZ409' using message = format('La propuesta de la línea %s ya está confirmada.', v_propuesta.linea);
    end if;
    perform finperz_privado.exigir_confirmacion(v_propuesta);
    if v_propuesta.medio_pago_id is not null then
      select * into v_medio from public.medios_pago where id = v_propuesta.medio_pago_id;
      if v_medio.estado = 'pendiente' then
        raise sqlstate 'FZ409' using
          constraint = 'propuestas_medio_pago_asignado',
          message = format('La propuesta de la línea %s usa el medio de pago "%s", que todavía está pendiente de asignar. Asignalo en Medios de pago antes de confirmar.',
            v_propuesta.linea, v_medio.nombre);
      end if;
      if v_medio.tipo_destino = 'cuenta_corriente_clientes' then
        raise sqlstate 'FZ409' using
          constraint = 'propuestas_cuenta_corriente_pendiente',
          message = format('La propuesta de la línea %s usa "%s" (cuenta corriente de clientes), que espera subcuenta por persona y no puede confirmarse contra Caja.',
            v_propuesta.linea, v_medio.nombre);
      end if;
    end if;
    -- Decisión técnica (ficha A, #85): las ventas y anulaciones de Fudo (incluidas las marcadas requiere_ia)
    -- se registran en el asiento resumen diario de la ficha B y no se pueden confirmar individualmente.
    if v_propuesta.fudo_tipo in ('venta', 'anulacion') then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_fudo_ventas_resumen_diario',
        message = format('La propuesta de la línea %s es una venta o anulación de Fudo: se registran en el asiento resumen del día (ficha B) y no se pueden confirmar individualmente.',
          v_propuesta.linea);
    end if;
    if v_propuesta.contrapartida_id is null then
      raise sqlstate 'FZ400' using message = format('La propuesta de la línea %s no tiene cuenta. Corregila antes de confirmar.',
        v_propuesta.linea);
    end if;
    v_aprobador := case when v_contexto.actor_tipo = 'ia'
      then (select aprobada_por from public.reglas where id = v_propuesta.regla_id) end;

    insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por)
    values (p_libro, v_propuesta.fecha, 'automatico', v_propuesta.concepto, auth.uid(),
      v_contexto.actor_tipo, v_contexto.canal, v_aprobador)
    returning * into v_asiento;
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values
      (v_asiento.id, 1, case when v_propuesta.sentido = 'entrada' then v_propuesta.cuenta_origen_id else v_propuesta.contrapartida_id end,
        v_propuesta.importe, 0, v_libro.moneda_base),
      (v_asiento.id, 2, case when v_propuesta.sentido = 'entrada' then v_propuesta.contrapartida_id else v_propuesta.cuenta_origen_id end,
        0, v_propuesta.importe, v_libro.moneda_base);
    update public.propuestas set asiento_id = v_asiento.id where id = v_propuesta.id;
    v_resultado := v_resultado || jsonb_build_array(jsonb_build_object(
      'propuesta_id', v_propuesta.id, 'asiento_id', v_asiento.id, 'numero', v_asiento.numero));
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_propuestas', jsonb_build_object(
    'libro_id', p_libro, 'asientos', v_resultado));
  return jsonb_build_object('asientos', v_resultado);
end;
$$;

-- Despachador de comandos actualizado con configurar_medio_pago e importar_fudo.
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
  if v_actor_tipo <> 'persona' and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then
    if v_canal = 'mcp' and p_operacion = 'cambiar_llave_ia' then
      raise insufficient_privilege using constraint = 'llave_ia_solo_dueno',
        message = 'Solo el dueño, como persona, cambia la llave de confirmación de la IA.';
    end if;
    if v_canal = 'mcp' and p_operacion = 'corregir_propuesta' and p_datos ? 'ensenar_regla' then
      raise insufficient_privilege using constraint = 'reglas_aprobadas_por_persona',
        message = 'Una regla la aprueba una persona con permiso para confirmar propuestas.';
    end if;
    raise insufficient_privilege;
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
      respuesta := finperz_privado.corregir_propuesta((p_datos->>'propuesta_id')::uuid,
        (p_datos->>'contrapartida_id')::uuid, p_datos->>'ensenar_regla');
    when 'confirmar_propuestas' then
      respuesta := finperz_privado.confirmar_propuestas((p_datos->>'libro_id')::uuid, p_datos->'propuestas');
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
    when 'importar_creditos_mp' then
      respuesta := finperz_privado.importar_creditos_mp((p_datos->>'libro_id')::uuid, p_datos);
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

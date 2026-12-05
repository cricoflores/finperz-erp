-- R0-D: valuación inicial por libro y alta diferida sin tocar el asiento de apertura.
alter table public.asientos
  add column apertura_complementada_id uuid,
  drop constraint asientos_tipo_check,
  add constraint asientos_tipo_check check (
    tipo in ('apertura', 'manual', 'reversa', 'automatico', 'reclasificacion', 'complemento_apertura')
  ),
  add constraint asientos_complemento_con_apertura check (
    (tipo = 'complemento_apertura') = (apertura_complementada_id is not null)
  ),
  add constraint asientos_complemento_mismo_libro foreign key (libro_id, apertura_complementada_id)
    references public.asientos (libro_id, id),
  add constraint asientos_un_complemento_por_apertura unique (apertura_complementada_id);

create table public.stock_inicial (
  libro_id uuid primary key references public.libros,
  modo text not null check (modo in ('detalle', 'total', 'despues')),
  total_centavos bigint not null check (total_centavos >= 0),
  items jsonb not null check (jsonb_typeof(items) = 'array'),
  criterio_valuacion text check (criterio_valuacion in ('ultimo_costo_con_iva', 'ultimo_costo_sin_iva')),
  asiento_complementario_id uuid,
  check ((modo = 'detalle') = (jsonb_array_length(items) > 0)),
  check ((modo = 'despues' and total_centavos = 0 and asiento_complementario_id is null)
    or (modo <> 'despues' and criterio_valuacion is not null)),
  foreign key (libro_id, asiento_complementario_id) references public.asientos (libro_id, id)
);
alter table public.stock_inicial enable row level security;
revoke all on public.stock_inicial from public, anon, authenticated, service_role;
grant select on public.stock_inicial to authenticated;
create policy stock_inicial_visible on public.stock_inicial for select to authenticated
  using (exists (select 1 from public.libros l where l.id = stock_inicial.libro_id));

create function finperz_privado.verificar_apertura_complementada()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (
    select 1 from public.asientos a where a.id = new.apertura_complementada_id and a.tipo = 'apertura'
      and a.fecha = new.fecha and not exists (select 1 from public.asientos r where r.revierte_a = a.id)
  ) then
    raise sqlstate 'FZ409' using message = 'El complemento tiene que apuntar a una apertura vigente y usar su fecha.';
  end if;
  return new;
end;
$$;
create trigger asientos_regla_complemento before insert on public.asientos
  for each row when (new.tipo = 'complemento_apertura')
  execute function finperz_privado.verificar_apertura_complementada();

create function finperz_privado.saldo_stock_en_apertura(p_apertura uuid)
returns numeric language sql stable set search_path = '' as $$
  select coalesce(sum(r.debe - r.haber), 0)
  from public.renglones r join public.cuentas c on c.id = r.cuenta_id
  where r.asiento_id = p_apertura and c.codigo = '1.3.01';
$$;

-- E arma la apertura completa. Si D ya guardó el stock, la apertura tiene que respetar ese saldo.
create function finperz_privado.verificar_stock_en_apertura()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_total bigint;
begin
  select total_centavos into v_total from public.stock_inicial
    where libro_id = new.libro_id and asiento_complementario_id is null;
  if found and finperz_privado.saldo_stock_en_apertura(new.id) <> v_total then
    raise sqlstate 'FZ409' using message = 'La apertura tiene que dejar 1.3.01 por el valor del stock inicial guardado.';
  end if;
  return null;
end;
$$;
create constraint trigger asientos_stock_en_apertura after insert on public.asientos
  deferrable initially deferred for each row when (new.tipo = 'apertura')
  execute function finperz_privado.verificar_stock_en_apertura();

-- Vale también para una diferencia aceptada con motivo. La aprobación y el stock toman el bloqueo del libro.
create function finperz_privado.exigir_stock_para_cerrar()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.stock_inicial s join public.libros l on l.id = s.libro_id
    where l.id = new.libro_id and s.modo = 'despues'
      and new.mes = date_trunc('month', l.fecha_arranque::timestamp)::date
  ) then
    raise sqlstate 'FZ409' using message = 'Falta el stock inicial.';
  end if;
  return new;
end;
$$;
create trigger periodos_exigir_stock before update of aprobado_por on public.periodos
  for each row when (old.aprobado_por is null and new.aprobado_por is not null)
  execute function finperz_privado.exigir_stock_para_cerrar();

create function finperz_privado.guardar_stock_inicial(p_libro uuid, p_stock jsonb, p_canal text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_actual public.stock_inicial;
  v_apertura uuid;
  v_complemento uuid;
  v_mercaderia uuid;
  v_capital uuid;
  v_modo text := p_stock->>'modo';
  v_criterio text;
  v_items jsonb := '[]';
  v_item record;
  v_cantidad numeric;
  v_costo bigint;
  v_subtotal numeric;
  v_total numeric := 0;
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  if not exists (select 1 from public.sujetos where id = v_libro.sujeto_id
    and clase = 'negocio' and tipo_negocio is distinct from 'servicios') then
    raise sqlstate 'FZ409' using message = 'El stock inicial solo se carga en un libro de negocio con mercadería.';
  end if;
  perform finperz_privado.exigir_periodo_abierto(p_libro, v_libro.fecha_arranque);
  select * into v_actual from public.stock_inicial where libro_id = p_libro;
  select a.id into v_apertura from public.asientos a
    where a.libro_id = p_libro and a.tipo = 'apertura'
      and not exists (select 1 from public.asientos r where r.revierte_a = a.id);
  if v_apertura is not null and v_actual.modo is distinct from 'despues' then
    raise sqlstate 'FZ409' using message = 'La apertura ya está registrada y no tiene stock inicial pendiente.';
  end if;

  select case f.condicion when 'monotributo' then 'ultimo_costo_con_iva' else 'ultimo_costo_sin_iva' end
    into v_criterio
    from public.sujetos s join public.condiciones_fiscales f on f.contribuyente_id = s.contribuyente_id
    where s.id = v_libro.sujeto_id and f.desde <= finperz_privado.hoy_en_argentina()
      and (f.hasta is null or f.hasta > finperz_privado.hoy_en_argentina());
  if v_modo is distinct from 'despues' and v_criterio is null then
    raise sqlstate 'FZ409' using message = 'Completá tus datos fiscales para fijar el criterio de valuación del stock inicial.';
  end if;

  if v_modo = 'detalle' then
    if jsonb_typeof(p_stock->'items') is distinct from 'array'
      or jsonb_array_length(p_stock->'items') not between 1 and 1000 then
      raise sqlstate 'FZ400' using message = 'items: incluí entre 1 y 1000 insumos.';
    end if;
    for v_item in select item, orden from jsonb_array_elements(p_stock->'items') with ordinality as i(item, orden)
    loop
      if length(trim(coalesce(v_item.item->>'insumo', ''))) not between 1 and 120
        or coalesce(v_item.item->>'unidad', '') not in ('u', 'kg', 'g', 'l', 'ml') then
        raise sqlstate 'FZ400' using message = format('items[%s]: indicá un insumo y una unidad válida.', v_item.orden - 1);
      end if;
      if jsonb_typeof(v_item.item->'cantidad') is distinct from 'string'
        or coalesce(v_item.item->>'cantidad', '') !~ '^[0-9]{1,12}(,[0-9]{1,3})?$' then
        raise sqlstate 'FZ400' using message = format('items[%s].cantidad: debe ser no negativa y tener hasta tres decimales.', v_item.orden - 1);
      end if;
      if jsonb_typeof(v_item.item->'costo_unitario_centavos') is distinct from 'string'
        or coalesce(v_item.item->>'costo_unitario_centavos', '') !~ '^[0-9]{1,18}$' then
        raise sqlstate 'FZ400' using message = format('items[%s].costo_unitario_centavos: indicá centavos enteros.', v_item.orden - 1);
      end if;
      v_cantidad := replace(v_item.item->>'cantidad', ',', '.')::numeric * 1000;
      v_costo := (v_item.item->>'costo_unitario_centavos')::bigint;
      -- Las cantidades se guardan en milésimas enteras; se redondea cada producto al centavo (mitades hacia arriba).
      v_subtotal := div(v_cantidad * v_costo + 500, 1000);
      v_total := v_total + v_subtotal;
      v_items := v_items || jsonb_build_array(jsonb_build_object(
        'insumo', trim(v_item.item->>'insumo'), 'unidad', v_item.item->>'unidad',
        'cantidad_milesimas', v_cantidad::bigint::text, 'costo_unitario_centavos', v_costo::text,
        'subtotal_centavos', v_subtotal::text));
    end loop;
  elsif v_modo = 'total' then
    if jsonb_typeof(p_stock->'total_centavos') is distinct from 'string'
      or coalesce(p_stock->>'total_centavos', '') !~ '^[0-9]{1,18}$' then
      raise sqlstate 'FZ400' using message = 'total_centavos: indicá centavos enteros no negativos.';
    end if;
    v_total := (p_stock->>'total_centavos')::bigint;
  elsif v_modo is distinct from 'despues' then
    raise sqlstate 'FZ400' using message = 'modo: elegí detalle, total o despues.';
  end if;
  if v_total > 999999999999999999 then
    raise sqlstate 'FZ400' using message = 'El total del stock excede el máximo de 18 dígitos en centavos.';
  end if;

  if v_apertura is not null and v_modo <> 'despues' then
    if finperz_privado.saldo_stock_en_apertura(v_apertura) <> 0 then
      raise sqlstate 'FZ409' using message = 'El asiento de apertura ya tiene saldo en 1.3.01.';
    end if;
    -- Un conteo que confirma cero resuelve el pendiente sin renglones en cero.
    if v_total > 0 then
      select id into v_mercaderia from public.cuentas
        where libro_id = p_libro and codigo = '1.3.01' and activa and imputable and moneda = 'ARS'
          and tipo = 'activo' and naturaleza = 'deudora';
      select id into v_capital from public.cuentas
        where libro_id = p_libro and codigo = '3.1.01' and activa and imputable and moneda = 'ARS'
          and tipo = 'patrimonio' and naturaleza = 'acreedora';
      if v_mercaderia is null or v_capital is null then
        raise sqlstate 'FZ409' using message = 'El complemento requiere las cuentas activas 1.3.01 y 3.1.01 en ARS.';
      end if;
      insert into public.asientos (libro_id, fecha, tipo, motivo, apertura_complementada_id, registrado_por, actor_tipo, canal)
      values (p_libro, v_libro.fecha_arranque, 'complemento_apertura', 'Stock inicial',
        v_apertura, auth.uid(), 'persona', p_canal)
      returning id into v_complemento;
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      values (v_complemento, 1, v_mercaderia, v_total::bigint, 0, 'ARS'),
             (v_complemento, 2, v_capital, 0, v_total::bigint, 'ARS');
    end if;
  end if;

  insert into public.stock_inicial (libro_id, modo, total_centavos, items, criterio_valuacion, asiento_complementario_id)
  values (p_libro, v_modo, v_total::bigint, v_items, v_criterio, v_complemento)
  on conflict (libro_id) do update set modo = excluded.modo, total_centavos = excluded.total_centavos,
    items = excluded.items, criterio_valuacion = excluded.criterio_valuacion,
    asiento_complementario_id = excluded.asiento_complementario_id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'guardar_stock_inicial',
    jsonb_build_object('libro_id', p_libro, 'modo', v_modo, 'total_centavos', v_total::text,
      'criterio_valuacion', v_criterio, 'asiento_complementario_id', v_complemento));
  return jsonb_build_object('libro_id', p_libro, 'modo', v_modo, 'total_centavos', v_total::text,
    'items', v_items, 'criterio_valuacion', v_criterio, 'asiento_complementario_id', v_complemento);
end;
$$;

revoke all on function finperz_privado.verificar_apertura_complementada(),
  finperz_privado.saldo_stock_en_apertura(uuid), finperz_privado.verificar_stock_en_apertura(),
  finperz_privado.exigir_stock_para_cerrar(), finperz_privado.guardar_stock_inicial(uuid, jsonb, text)
from public, anon, authenticated, service_role, finperz_mcp;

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
        -- El período bloqueado devuelve el mismo rechazo a las tres puertas. La IA no registra asientos manuales.
        if not public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas') then raise insufficient_privilege; end if;
        perform finperz_privado.exigir_periodo_abierto(v_libro.id,
          coalesce((p_datos->>'fecha')::date, finperz_privado.hoy_en_argentina()));
      end if;
    end if;
  elsif auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege;
  end if;
  -- La IA actúa con los permisos de su usuario: puede preparar un cierre y confirmar propuestas según la llave.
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
    when 'emitir_invitaciones' then
      respuesta := finperz_privado.emitir_invitaciones(v_sujeto);
    else
      raise invalid_parameter_value;
  end case;

  update finperz_privado.claves_idempotencia set respuesta = ejecutar_comando.respuesta
    where usuario_id = auth.uid() and clave = p_clave;
  repetido := false;
  return next;
end;
$$;

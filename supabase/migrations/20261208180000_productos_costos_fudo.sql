-- R1-B-P. En R1 el costo se expresa en la moneda base del libro, por unidad.
create function public.normalizar_nombre_producto(p_nombre text)
returns text language sql immutable strict set search_path = '' as $$
  -- Recomponer la eñe antes de quitar las marcas de acento.
  select lower(btrim(regexp_replace(regexp_replace(
    regexp_replace(normalize(p_nombre, NFD), U&'[Nn]\0303', 'ñ', 'g'),
    U&'[\0300-\036F]', '', 'g'), '[[:space:]]+', ' ', 'g')));
$$;

create table public.productos (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  codigo_fudo text check (length(btrim(codigo_fudo)) between 1 and 120),
  nombre text not null check (length(btrim(nombre)) between 1 and 160),
  nombre_normalizado text generated always as (public.normalizar_nombre_producto(nombre)) stored
    check (nombre_normalizado <> ''),
  categoria text check (length(btrim(categoria)) between 1 and 160),
  subcategoria text check (length(btrim(subcategoria)) between 1 and 160),
  tipo text not null default 'producto' check (tipo in ('producto')),
  unidad text not null default 'unidad' check (unidad in ('unidad')),
  activo boolean not null default true,
  costo_de_componentes boolean not null default false,
  sugiere_combo_fudo boolean not null default false,
  unique (libro_id, id),
  unique (libro_id, codigo_fudo),
  constraint productos_nombre_unico unique (libro_id, nombre_normalizado)
);

create table public.costos_producto (
  libro_id uuid not null,
  producto_id uuid not null,
  vigente_desde date not null,
  costo_centavos bigint not null check (costo_centavos >= 0),
  origen text not null default 'manual' check (origen in ('manual')),
  primary key (libro_id, producto_id, vigente_desde),
  foreign key (libro_id, producto_id) references public.productos (libro_id, id)
);

create table public.productos_equivalencias (
  libro_id uuid not null references public.libros,
  fuente text not null default 'fudo' check (fuente in ('fudo')),
  nombre text not null check (length(btrim(nombre)) between 1 and 160),
  nombre_normalizado text generated always as (public.normalizar_nombre_producto(nombre)) stored
    check (nombre_normalizado <> ''),
  producto_id uuid,
  producto_propuesto_id uuid,
  check (num_nonnulls(producto_id, producto_propuesto_id) > 0),
  unique (libro_id, fuente, nombre_normalizado),
  foreign key (libro_id, producto_id) references public.productos (libro_id, id),
  foreign key (libro_id, producto_propuesto_id) references public.productos (libro_id, id)
);

-- Bandeja de costos separada de las propuestas de asientos. Solo se guardan ventas pendientes.
create table public.costos_fudo_pendientes (
  libro_id uuid not null references public.libros,
  venta_id text not null check (length(btrim(venta_id)) between 1 and 120),
  fecha date not null,
  adiciones jsonb not null check (jsonb_typeof(adiciones) = 'array'),
  faltantes jsonb not null check (jsonb_typeof(faltantes) = 'array' and faltantes <> '[]'::jsonb),
  primary key (libro_id, fecha, venta_id)
);

alter table public.productos enable row level security;
alter table public.costos_producto enable row level security;
alter table public.productos_equivalencias enable row level security;
alter table public.costos_fudo_pendientes enable row level security;

revoke all on public.productos, public.costos_producto, public.productos_equivalencias,
  public.costos_fudo_pendientes from public, anon, authenticated, service_role;
grant select on public.productos, public.costos_producto, public.productos_equivalencias,
  public.costos_fudo_pendientes to authenticated;

create policy productos_visibles on public.productos for select to authenticated
  using (exists (select 1 from public.libros l where l.id = productos.libro_id));
create policy costos_producto_visibles on public.costos_producto for select to authenticated
  using (exists (select 1 from public.libros l where l.id = costos_producto.libro_id));
create policy productos_equivalencias_visibles on public.productos_equivalencias for select to authenticated
  using (exists (select 1 from public.libros l where l.id = productos_equivalencias.libro_id));
create policy costos_fudo_pendientes_visibles on public.costos_fudo_pendientes for select to authenticated
  using (exists (select 1 from public.libros l where l.id = costos_fudo_pendientes.libro_id));

create function finperz_privado.rechazar_cambio_costo_producto()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise sqlstate 'FZ409' using message = 'El historial de costos no se modifica. Agregá un costo con otra vigencia.';
end;
$$;

create trigger costos_producto_inmutables before update or delete on public.costos_producto
  for each row execute function finperz_privado.rechazar_cambio_costo_producto();
create trigger costos_producto_no_vaciar before truncate on public.costos_producto
  for each statement execute function finperz_privado.rechazar_cambio_costo_producto();

create function finperz_privado.validar_linea_costo_fudo(p_linea jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(length(btrim(p_linea->>'nombre')) between 1 and 160
    and p_linea->>'cantidad_milesimas' ~ '^[1-9][0-9]{0,17}$'
    and p_linea->>'costo_fudo_centavos' ~ '^[0-9]{1,18}$', false);
$$;

-- Ventas y modificadores conservan los importes de Fudo por renglón. Al usar el costo
-- por unidad de la lista, se redondea cada renglón al centavo, con mitades hacia arriba.
create function finperz_privado.calcular_costo_fudo(p_libro uuid, p_fecha date, p_adiciones jsonb)
returns table (costo_centavos bigint, faltantes jsonb)
language sql stable set search_path = '' as $$
  with adiciones as (
    select a.linea, a.orden, p.id, coalesce(p.costo_de_componentes, false) as combo,
      case
        when p.sugiere_combo_fudo and not p.costo_de_componentes then 'combo_sin_confirmar'
        when p.costo_de_componentes and (a.linea->>'cantidad_milesimas')::bigint > 1000 then 'combo_cantidad_mayor_a_uno'
        when p.costo_de_componentes and a.linea->'modificadores' = '[]'::jsonb then 'sin_componentes'
      end as impedimento
    from jsonb_array_elements(p_adiciones) with ordinality as a(linea, orden)
    left join public.productos_equivalencias e on e.libro_id = p_libro and e.fuente = 'fudo'
      and e.nombre_normalizado = public.normalizar_nombre_producto(a.linea->>'nombre')
    left join public.productos p on p.libro_id = p_libro and p.id = e.producto_id
  ), renglones as (
    select a.linea, a.orden, 0 as orden_mod, a.id, a.impedimento
    from adiciones a where not a.combo or a.impedimento is not null
    union all
    select m.linea, a.orden, m.orden, e.producto_id, null
    from adiciones a
    cross join lateral jsonb_array_elements(a.linea->'modificadores') with ordinality as m(linea, orden)
    left join public.productos_equivalencias e on e.libro_id = p_libro and e.fuente = 'fudo'
      and e.nombre_normalizado = public.normalizar_nombre_producto(m.linea->>'nombre')
    where a.impedimento is null
  ), valuados as (
    select r.orden, r.orden_mod, r.linea->>'nombre' as nombre,
      case when r.id is null then 'sin_equivalencia'
        when r.impedimento is not null then r.impedimento
        when (r.linea->>'costo_fudo_centavos')::bigint = 0 and c.costo_centavos is null then 'sin_costo'
      end as motivo,
      coalesce(nullif((r.linea->>'costo_fudo_centavos')::bigint, 0),
        div(c.costo_centavos::numeric * (r.linea->>'cantidad_milesimas')::bigint + 500, 1000)) as importe
    from renglones r
    left join lateral (
      select c.costo_centavos from public.costos_producto c
      where c.libro_id = p_libro and c.producto_id = r.id and c.vigente_desde <= p_fecha
      order by c.vigente_desde desc limit 1
    ) c on true
  )
  select case when count(motivo) = 0 then coalesce(sum(importe), 0)::bigint end,
    coalesce(jsonb_agg(jsonb_build_object('nombre', nombre, 'motivo', motivo, 'es_modificador', orden_mod > 0)
      order by orden, orden_mod) filter (where motivo is not null), '[]'::jsonb)
  from valuados;
$$;

create function finperz_privado.actualizar_pendientes_costos_fudo(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_pendiente public.costos_fudo_pendientes;
  v_faltantes jsonb;
begin
  for v_pendiente in select * from public.costos_fudo_pendientes where libro_id = p_libro loop
    select faltantes into v_faltantes from finperz_privado.calcular_costo_fudo(
      p_libro, v_pendiente.fecha, v_pendiente.adiciones);
    if v_faltantes = '[]'::jsonb then
      delete from public.costos_fudo_pendientes
        where libro_id = p_libro and fecha = v_pendiente.fecha and venta_id = v_pendiente.venta_id;
    elsif v_faltantes <> v_pendiente.faltantes then
      update public.costos_fudo_pendientes set faltantes = v_faltantes
        where libro_id = p_libro and fecha = v_pendiente.fecha and venta_id = v_pendiente.venta_id;
    end if;
  end loop;
end;
$$;

create function finperz_privado.operar_productos(p_operacion text, p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_producto uuid := (p_datos->>'producto_id')::uuid;
  v_fecha date;
  v_costo bigint;
  v_faltantes jsonb;
  v_ret jsonb;
  v_filas integer;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);

  if (v_producto is not null or p_operacion in ('editar_producto', 'fijar_costo', 'proponer_equivalencia', 'asignar_equivalencia'))
    and not exists (select 1 from public.productos where libro_id = p_libro and id = v_producto) then
    raise sqlstate 'FZ400' using message = 'Elegí un producto de este libro.';
  end if;

  case p_operacion
    when 'crear_producto' then
      insert into public.productos (libro_id, codigo_fudo, nombre, categoria, subcategoria, activo, costo_de_componentes)
      values (p_libro, p_datos->>'codigo_fudo', p_datos->>'nombre', p_datos->>'categoria', p_datos->>'subcategoria',
        coalesce((p_datos->>'activo')::boolean, true), coalesce((p_datos->>'costo_de_componentes')::boolean, false))
      returning id into v_producto;
    when 'editar_producto' then
      update public.productos p set
        codigo_fudo = case when p_datos ? 'codigo_fudo' then p_datos->>'codigo_fudo' else p.codigo_fudo end,
        nombre = coalesce(p_datos->>'nombre', p.nombre),
        categoria = case when p_datos ? 'categoria' then p_datos->>'categoria' else p.categoria end,
        subcategoria = case when p_datos ? 'subcategoria' then p_datos->>'subcategoria' else p.subcategoria end,
        activo = coalesce((p_datos->>'activo')::boolean, p.activo),
        costo_de_componentes = coalesce((p_datos->>'costo_de_componentes')::boolean, p.costo_de_componentes),
        sugiere_combo_fudo = case when p_datos->>'costo_de_componentes' is not null then false else p.sugiere_combo_fudo end
      where p.libro_id = p_libro and p.id = v_producto;
      if not found then raise invalid_parameter_value; end if;
    when 'fijar_costo' then
      if not coalesce(p_datos->>'costo_centavos' ~ '^[0-9]{1,18}$', false) then
        raise sqlstate 'FZ400' using message = 'Ingresá el costo por unidad en centavos enteros.';
      end if;
      insert into public.costos_producto (libro_id, producto_id, vigente_desde, costo_centavos)
      values (p_libro, v_producto, (p_datos->>'vigente_desde')::date, (p_datos->>'costo_centavos')::bigint);
    when 'proponer_equivalencia' then
      insert into public.productos_equivalencias (libro_id, nombre, producto_propuesto_id)
      values (p_libro, p_datos->>'nombre', v_producto)
      on conflict (libro_id, fuente, nombre_normalizado) do update
        set producto_propuesto_id = excluded.producto_propuesto_id;
    when 'asignar_equivalencia' then
      insert into public.productos_equivalencias (libro_id, nombre, producto_id)
      values (p_libro, p_datos->>'nombre', v_producto)
      on conflict (libro_id, fuente, nombre_normalizado) do update
        set producto_id = excluded.producto_id, producto_propuesto_id = null;
    when 'importar_productos_fudo' then
      insert into public.productos (libro_id, codigo_fudo, nombre, categoria, subcategoria, sugiere_combo_fudo)
      select p_libro, f.codigo_fudo, f.nombre, f.categoria, f.subcategoria, f.sugiere_combo
      from jsonb_to_recordset(p_datos->'productos') as f(
        codigo_fudo text, nombre text, categoria text, subcategoria text, sugiere_combo boolean)
      on conflict (libro_id, codigo_fudo) do nothing;
      get diagnostics v_filas = row_count;
      v_ret := jsonb_build_object('creados', v_filas, 'repetidos', jsonb_array_length(p_datos->'productos') - v_filas);
    when 'costear_venta_fudo' then
      v_fecha := (p_datos->>'fecha')::date;
      if v_fecha is null or not coalesce(length(btrim(p_datos->>'venta_id')) between 1 and 120, false) then
        raise sqlstate 'FZ400' using message = 'Indicá la venta de Fudo y su fecha.';
      end if;
      if v_libro.moneda_base <> 'ARS' then
        raise sqlstate 'FZ400' using message = 'La exportación de Fudo en pesos requiere un libro en ARS.';
      end if;
      perform finperz_privado.exigir_periodo_abierto(p_libro, v_fecha);
      if v_fecha < v_libro.fecha_arranque then
        raise sqlstate 'FZ400' using message = 'La venta es anterior a la fecha de arranque del libro.';
      end if;
      if jsonb_typeof(p_datos->'adiciones') is distinct from 'array' or exists (
        select 1 from jsonb_array_elements(p_datos->'adiciones') a
        where not finperz_privado.validar_linea_costo_fudo(a)
          or jsonb_typeof(a->'modificadores') is distinct from 'array'
      ) or exists (
        select 1 from jsonb_array_elements(p_datos->'adiciones') a, jsonb_array_elements(a->'modificadores') m
        where not finperz_privado.validar_linea_costo_fudo(m)
      ) then
        raise sqlstate 'FZ400' using message = 'Revisá los costos en centavos y las cantidades en milésimas de las adiciones.';
      end if;

      select costo_centavos, faltantes into v_costo, v_faltantes
      from finperz_privado.calcular_costo_fudo(p_libro, v_fecha, p_datos->'adiciones');
      if v_costo is null then
        insert into public.costos_fudo_pendientes (libro_id, venta_id, fecha, adiciones, faltantes)
        values (p_libro, p_datos->>'venta_id', v_fecha, p_datos->'adiciones', v_faltantes)
        on conflict (libro_id, fecha, venta_id) do update
          set adiciones = excluded.adiciones, faltantes = excluded.faltantes;
      else
        delete from public.costos_fudo_pendientes
          where libro_id = p_libro and fecha = v_fecha and venta_id = p_datos->>'venta_id';
      end if;
      v_ret := jsonb_build_object('venta_id', p_datos->>'venta_id', 'fecha', v_fecha, 'moneda', v_libro.moneda_base,
        'costo_centavos', v_costo::text, 'estado', case when v_costo is null then 'esperando' else 'valuado' end,
        'faltantes', v_faltantes);
    else raise invalid_parameter_value;
  end case;

  if p_operacion in ('fijar_costo', 'asignar_equivalencia', 'editar_producto') then
    perform finperz_privado.actualizar_pendientes_costos_fudo(p_libro);
  end if;
  perform finperz_privado.auditar(v_libro.sujeto_id, p_operacion, jsonb_strip_nulls(jsonb_build_object(
    'libro_id', p_libro, 'producto_id', v_producto, 'nombre', p_datos->>'nombre',
    'cambio', p_datos - 'adiciones' - 'productos' - 'libro_id' - 'producto_id', 'resultado', v_ret)));
  return coalesce(v_ret, jsonb_build_object('id', v_producto));
end;
$$;

create function finperz_privado.exigir_costos_fudo_resueltos()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.aprobado_por is not null and old.aprobado_por is null and exists (
    select 1 from public.costos_fudo_pendientes
    where libro_id = new.libro_id and fecha >= new.mes and fecha < new.mes + interval '1 month'
  ) then
    raise sqlstate 'FZ409' using message = 'Hay ventas de Fudo esperando costo. Resolvelas en la bandeja antes de cerrar.';
  end if;
  return new;
end;
$$;

create trigger periodos_costos_fudo_resueltos before update of aprobado_por on public.periodos
  for each row execute function finperz_privado.exigir_costos_fudo_resueltos();

revoke all on function public.normalizar_nombre_producto(text) from public, anon, authenticated, service_role;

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
    if p_operacion not in ('proponer_equivalencia', 'asignar_equivalencia') then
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
    when 'crear_cuenta' then
      respuesta := finperz_privado.crear_cuenta((p_datos->>'cuenta_id')::uuid, p_datos->>'nombre');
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

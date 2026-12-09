-- R1-A3b (#102): mapas_cobro apunta a cuentas por cuenta_id (tabla de nodos con FK a public.cuentas),
-- no por código. Cambiar código o nombre de una cuenta no altera a qué cuenta apunta un nodo.

-- 1. Tabla de nodos del mapa de cobro (Opción A).
-- Permite nodos sin cuenta (Venta, Liquidación, «Banco por definir») con cuenta_id null.
-- Si un nodo migrado tenía un código sin coincidencia en public.cuentas, queda con cuenta_id null
-- y guarda el código anterior en codigo_sin_resolver para generar aviso en la bandeja.
create table public.mapas_cobro_nodos (
  libro_id uuid not null references public.mapas_cobro (libro_id) on delete cascade,
  canal text not null check (btrim(canal) <> ''),
  orden integer not null check (orden >= 0),
  nombre text not null check (btrim(nombre) <> ''),
  cuenta_id uuid references public.cuentas (id) on delete restrict,
  codigo_sin_resolver text,
  primary key (libro_id, canal, orden),
  check (cuenta_id is null or codigo_sin_resolver is null)
);

create index mapas_cobro_nodos_cuenta_idx
  on public.mapas_cobro_nodos (cuenta_id)
  where cuenta_id is not null;

alter table public.mapas_cobro_nodos enable row level security;
revoke all on public.mapas_cobro_nodos from public, anon, authenticated, service_role;
grant select on public.mapas_cobro_nodos to authenticated;
create policy mapas_cobro_nodos_visibles on public.mapas_cobro_nodos for select to authenticated
  using (exists (select 1 from public.libros l where l.id = mapas_cobro_nodos.libro_id));

-- Verifica que si el nodo apunta a una cuenta, esa cuenta pertenezca al mismo libro y siga activa.
-- El bloqueo FOR SHARE sobre la fila de cuentas cierra la carrera con un archivo concurrente.
create function finperz_privado.verificar_nodo_mapa_cobro()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_activa boolean;
begin
  if new.cuenta_id is not null then
    select c.activa into v_activa
    from public.cuentas c
    where c.id = new.cuenta_id and c.libro_id = new.libro_id
    for share;
    if not found then
      raise sqlstate 'FZ400' using
        constraint = 'mapas_cobro_nodos_cuenta_mismo_libro',
        message = 'La cuenta del nodo tiene que pertenecer al mismo libro del mapa de cobro.';
    end if;
    if not v_activa then
      raise sqlstate 'FZ409' using
        constraint = 'mapas_cobro_nodos_cuenta_inactiva',
        message = 'El mapa de cobro no puede apuntar a una cuenta archivada.';
    end if;
  end if;
  return new;
end;
$$;

create trigger mapas_cobro_nodos_verificar_cuenta
  before insert or update of libro_id, cuenta_id on public.mapas_cobro_nodos
  for each row execute function finperz_privado.verificar_nodo_mapa_cobro();

-- 2. Proteger cuentas usadas en el mapa de cobro: borrar o archivar (desactivar) da 409 (FZ409).
create function finperz_privado.proteger_cuenta_en_mapa_cobro()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (tg_op = 'DELETE' or (tg_op = 'UPDATE' and old.activa and not new.activa))
     and exists (select 1 from public.mapas_cobro_nodos where libro_id = old.libro_id and cuenta_id = old.id) then
    raise sqlstate 'FZ409' using
      constraint = 'mapas_cobro_nodos_cuenta_en_uso',
      message = 'Esta cuenta está usada en el mapa de cobro. Actualizá el mapa antes de borrarla o archivarla.';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger cuentas_proteger_mapa_cobro
  before delete or update of activa on public.cuentas
  for each row execute function finperz_privado.proteger_cuenta_en_mapa_cobro();

create or replace function finperz_privado.modificar_cuenta(p_libro uuid, p_cuenta uuid, p_borrar boolean)
returns void language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_accion text;
begin
  -- Toma el mismo bloqueo del libro que guardar_mapa_cobro para serializar archivo y guardado del mapa.
  select sujeto_id into v_sujeto from public.libros where id = p_libro and public.es_dueno(sujeto_id) for no key update;
  if not found then raise insufficient_privilege; end if;

  if exists (select 1 from public.mapas_cobro_nodos where libro_id = p_libro and cuenta_id = p_cuenta) then
    raise sqlstate 'FZ409' using
      constraint = 'mapas_cobro_nodos_cuenta_en_uso',
      message = 'Esta cuenta está usada en el mapa de cobro. Actualizá el mapa antes de borrarla o archivarla.';
  end if;

  if p_borrar then
    delete from public.cuentas where id = p_cuenta and libro_id = p_libro;
    v_accion := 'borrar_cuenta';
  else
    update public.cuentas set activa = false where id = p_cuenta and libro_id = p_libro;
    v_accion := 'desactivar_cuenta';
  end if;

  if not found then raise no_data_found; end if;
  perform finperz_privado.auditar(v_sujeto, v_accion, jsonb_build_object('libro_id', p_libro, 'cuenta_id', p_cuenta));
end;
$$;

-- 3. Nodos por cuenta_id y lectura por JOIN con public.cuentas (código y nombre actuales).
drop function finperz_privado.nodo_cobro(text, text);
create function finperz_privado.nodo_cobro(p_nombre text, p_cuenta_id uuid default null)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('nombre', p_nombre, 'cuenta_id', p_cuenta_id)
$$;

create function finperz_privado.caminos_mapa_cobro(p_libro uuid)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce((
    select jsonb_agg(
      jsonb_build_object(
        'canal', cam.elem->>'canal',
        'nombre', cam.elem->>'nombre',
        'nodos', coalesce((
          select jsonb_agg(
            jsonb_build_object(
              'nombre', n.nombre,
              'cuenta_id', n.cuenta_id,
              'cuenta_codigo', c.codigo,
              'cuenta_nombre', c.nombre
            )
            order by n.orden
          )
          from public.mapas_cobro_nodos n
          left join public.cuentas c on c.id = n.cuenta_id
          where n.libro_id = m.libro_id and n.canal = cam.elem->>'canal'
        ), '[]'::jsonb),
        'flechas', coalesce(cam.elem->'flechas', '[]'::jsonb)
      )
      order by cam.orden
    )
    from public.mapas_cobro m,
      lateral jsonb_array_elements(m.caminos) with ordinality as cam(elem, orden)
    where m.libro_id = p_libro
  ), '[]'::jsonb)
$$;

-- 4. guardar_mapa_cobro guarda los nodos en public.mapas_cobro_nodos por cuenta_id
-- y devuelve los caminos con código y nombre actuales por JOIN.
create or replace function finperz_privado.guardar_mapa_cobro(p_libro uuid, p_destinos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_estructura jsonb;
  v_bancos jsonb;
  v_cobros jsonb;
  v_delivery jsonb;
  v_canales text[];
  v_canal text;
  v_fuente text;
  v_venta jsonb;
  v_banco text;
  v_nodo_banco jsonb;
  v_cuenta_caja public.cuentas;
  v_cuenta_bancos public.cuentas;
  v_cuenta_saldos public.cuentas;
  v_cuenta_mp_qr public.cuentas;
  v_cuenta_ventas_delivery public.cuentas;
  v_cuenta_retiros public.cuentas;
  v_billetera jsonb;
  v_acreditar jsonb;
  v_liquidacion jsonb := finperz_privado.nodo_cobro('Liquidación');
  v_nodos jsonb;
  v_controles jsonb;
  v_caminos_meta jsonb := '[]';
  v_caminos_con_nodos jsonb := '[]';
  v_camino jsonb;
  v_titulo text;
  v_cuenta record;
  v_cuenta_canal public.cuentas;
  v_mixta record;
begin
  select * into v_libro from public.libros where id = p_libro and public.es_dueno(sujeto_id);
  if not found then raise insufficient_privilege; end if;
  -- El mismo orden de bloqueo que guardar_estructura: primero las respuestas, después el libro.
  select estructura into v_estructura from public.estructuras_negocio
    where sujeto_id = v_libro.sujeto_id for update;
  if v_estructura is null then
    raise sqlstate 'FZ409' using message = 'Completá Tu estructura antes de armar el mapa de cobro.';
  end if;
  perform 1 from public.libros where id = p_libro for no key update;

  v_cuenta_caja := finperz_privado.cuenta_por_rol(p_libro, 'caja');
  v_cuenta_bancos := finperz_privado.cuenta_por_rol(p_libro, 'bancos_plataformas');
  v_cuenta_saldos := finperz_privado.cuenta_por_rol(p_libro, 'saldos_a_liquidar');
  v_cuenta_ventas_delivery := finperz_privado.cuenta_por_rol(p_libro, 'ventas_delivery');
  v_cuenta_retiros := finperz_privado.cuenta_por_rol(p_libro, 'retiros_titular');
  v_billetera := finperz_privado.nodo_cobro('Mercado Pago disponible', v_cuenta_bancos.id);

  v_bancos := v_estructura->'bancos';
  v_cobros := v_estructura->'cobros';
  v_delivery := v_estructura->'delivery';
  v_fuente := case when v_estructura->>'punto_venta' = 'fudo' then 'fudo' else 'venta_manual' end;
  v_venta := finperz_privado.nodo_cobro(case when v_fuente = 'fudo' then 'Venta en Fudo' else 'Venta cargada a mano' end);
  v_canales := array(
    select canal from unnest(array['efectivo', 'transferencia', 'mercado_pago', 'payway', 'getnet', 'nave',
      'pedidosya', 'rappi', 'uber_eats', 'mercado_pago_delivery']) as x(canal)
    where v_cobros ? canal or v_delivery ? canal
      or (canal = 'mercado_pago' and v_cobros ?| array['mercado_pago_qr', 'mercado_pago_point'])
  );
  if jsonb_typeof(p_destinos) is distinct from 'object' or exists (
    select 1 from jsonb_each_text(p_destinos) as d(canal, banco)
    where not (d.canal = any(v_canales)) or d.canal = 'mercado_pago_delivery' or not (v_bancos ? d.banco)
  ) then
    raise sqlstate 'FZ400' using message = 'Elegí un banco de Tu estructura y un canal del mapa para cada destino.';
  end if;

  if (exists (select 1 from finperz_privado.catalogo_cuentas_cobro() c where c.canal = any(v_canales))
      or 'mercado_pago' = any(v_canales))
    and v_cuenta_saldos.id is not null
    and exists (
      select 1 from public.renglones r
      where r.cuenta_id = v_cuenta_saldos.id
      having sum(r.debe) <> sum(r.haber)
    ) then
    raise sqlstate 'FZ409' using message = format(
      '%s tiene saldo. Repartilo con convertir_en_agrupadora antes de armar el mapa.', v_cuenta_saldos.codigo);
  end if;

  for v_cuenta in select * from finperz_privado.catalogo_cuentas_cobro() c where c.canal = any(v_canales) order by c.codigo loop
    perform finperz_privado.asegurar_cuenta_cobro(p_libro, v_cuenta.canal);
  end loop;

  if 'mercado_pago' = any(v_canales) and v_cuenta_saldos.id is not null then
    select c.* into v_cuenta_mp_qr
      from public.billeteras_mp b
      join public.cuentas c on c.id = b.cuenta_acreditar_id
      where b.libro_id = p_libro and c.libro_id = p_libro and c.activa and c.imputable
      order by b.actualizada_en desc, b.id
      limit 1;
    if not found then
      select * into v_cuenta_mp_qr from public.cuentas
        where libro_id = p_libro and padre_id = v_cuenta_saldos.id and not es_base and activa
        order by codigo limit 1;
    end if;
    if not found then
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
      values (p_libro, v_cuenta_saldos.id, finperz_privado.siguiente_codigo(v_cuenta_saldos),
        'Mercado Pago QR y Point a acreditar', v_cuenta_saldos.tipo, v_cuenta_saldos.naturaleza, 'ARS')
      returning * into v_cuenta_mp_qr;
    end if;
  end if;

  foreach v_canal in array v_canales loop
    v_banco := coalesce(p_destinos->>v_canal, v_bancos->>0);
    v_nodo_banco := finperz_privado.nodo_cobro(coalesce(v_banco, 'Banco por definir'),
      case when v_banco is not null and v_banco = v_bancos->>0 then v_cuenta_bancos.id end);
    if v_canal = 'efectivo' then
      v_titulo := 'Efectivo';
      v_nodos := jsonb_build_array(v_venta, finperz_privado.nodo_cobro('Caja', v_cuenta_caja.id), v_nodo_banco);
      v_controles := jsonb_build_array(
        finperz_privado.control_cobro('Caja contada contra el efectivo de ventas', 'R1', v_fuente, 'conteo_caja'),
        finperz_privado.control_cobro('Depósitos de caja contra el extracto del banco', 'R2', 'depositos_caja', 'extracto_bancario'));
    elsif v_canal = 'transferencia' then
      v_titulo := 'Transferencias';
      v_nodos := jsonb_build_array(v_venta, v_nodo_banco);
      v_controles := jsonb_build_array(
        finperz_privado.control_cobro('Transferencias de ventas contra el extracto del banco', 'R2', v_fuente, 'extracto_bancario'));
    elsif v_canal = 'mercado_pago' then
      v_titulo := 'Mercado Pago · QR y Point';
      v_nodos := jsonb_build_array(v_venta, finperz_privado.nodo_cobro('QR y Point a acreditar', coalesce(v_cuenta_mp_qr.id, v_cuenta_saldos.id)), v_billetera, v_nodo_banco);
      v_controles := jsonb_build_array(
        finperz_privado.control_cobro('Cobros con punto de venta contra el reporte de Mercado Pago', 'R2', v_fuente, 'reporte_mercado_pago'),
        finperz_privado.control_cobro('Liberaciones contra el saldo disponible de la billetera', 'R2', 'reporte_mercado_pago', 'saldo_disponible_mp'),
        finperz_privado.control_cobro('Retiros de la billetera contra el extracto del banco', 'R2', 'reporte_mercado_pago', 'extracto_bancario'));
    else
      select * into strict v_cuenta from finperz_privado.catalogo_cuentas_cobro() where canal = v_canal;
      v_cuenta_canal := finperz_privado.cuenta_por_rol(p_libro, v_cuenta.rol);
      v_titulo := replace(v_cuenta.nombre, ' a acreditar', '');
      v_acreditar := finperz_privado.nodo_cobro(v_cuenta.nombre, v_cuenta_canal.id);
      if v_canal in ('payway', 'getnet', 'nave') then
        v_nodos := jsonb_build_array(v_venta, v_acreditar, v_liquidacion, v_nodo_banco);
        v_controles := jsonb_build_array(
          finperz_privado.control_cobro('Ventas contra lotes del procesador, día por día', 'R2', v_fuente, 'lotes_' || v_canal),
          finperz_privado.control_cobro('Cuadre de la liquidación y tope de arancel', 'R2', 'liquidacion_' || v_canal),
          finperz_privado.control_cobro('Neto del procesador contra lo acreditado en el banco', 'R2', 'liquidacion_' || v_canal, 'extracto_bancario'));
      else
        v_nodos := jsonb_build_array(finperz_privado.nodo_cobro('Venta en ' || v_titulo, v_cuenta_ventas_delivery.id), v_acreditar, v_liquidacion,
          case when v_canal = 'mercado_pago_delivery' then v_billetera else v_nodo_banco end);
        v_controles := jsonb_build_array(
          finperz_privado.control_cobro('Ventas contra el reporte de la plataforma', 'R2', 'ventas_libro', 'reporte_' || v_canal),
          finperz_privado.control_cobro('Cuadre y antigüedad de lo pendiente de la plataforma', 'R2', 'liquidacion_' || v_canal),
          case when v_canal = 'mercado_pago_delivery'
            then finperz_privado.control_cobro('Neto de Delivery contra créditos de su origen en la billetera', 'R2', 'liquidacion_' || v_canal, 'reporte_mercado_pago')
            else finperz_privado.control_cobro('Neto de la plataforma contra lo acreditado en el banco', 'R2', 'liquidacion_' || v_canal, 'extracto_bancario')
          end);
      end if;
    end if;
    v_camino := finperz_privado.camino_cobro(v_canal, v_titulo, v_nodos, v_controles);
    v_caminos_con_nodos := v_caminos_con_nodos || jsonb_build_array(v_camino);
    v_caminos_meta := v_caminos_meta || jsonb_build_array(v_camino - 'nodos');
  end loop;

  for v_mixta in select orden, nombre from public.cuentas_uso_mixto where sujeto_id = v_libro.sujeto_id order by orden loop
    v_nodos := jsonb_build_array(finperz_privado.nodo_cobro(v_mixta.nombre), finperz_privado.nodo_cobro('Negocio o cuenta particular', v_cuenta_retiros.id));
    v_controles := jsonb_build_array(finperz_privado.control_cobro('Todos los movimientos clasificados', 'R2', 'bandeja_uso_mixto'));
    v_camino := finperz_privado.camino_cobro('uso_mixto_' || v_mixta.orden, v_mixta.nombre, v_nodos, v_controles);
    v_caminos_con_nodos := v_caminos_con_nodos || jsonb_build_array(v_camino);
    v_caminos_meta := v_caminos_meta || jsonb_build_array(v_camino - 'nodos');
  end loop;

  insert into public.mapas_cobro (libro_id, caminos) values (p_libro, v_caminos_meta)
    on conflict (libro_id) do update set caminos = excluded.caminos;

  delete from public.mapas_cobro_nodos where libro_id = p_libro;
  insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id, codigo_sin_resolver)
  select p_libro,
    cam.elem->>'canal',
    (nodo.ord - 1)::integer,
    nodo.elem->>'nombre',
    nullif(nodo.elem->>'cuenta_id', '')::uuid,
    null
  from jsonb_array_elements(v_caminos_con_nodos) as cam(elem),
    lateral jsonb_array_elements(cam.elem->'nodos') with ordinality as nodo(elem, ord);

  perform finperz_privado.auditar(v_libro.sujeto_id, 'guardar_mapa_cobro', jsonb_build_object('libro_id', p_libro));
  return jsonb_build_object('libro_id', p_libro, 'caminos', finperz_privado.caminos_mapa_cobro(p_libro));
end;
$$;

-- 5. Migración de mapas existentes (de cuenta_codigo en jsonb a cuenta_id en public.mapas_cobro_nodos).
-- Un nodo viejo cuyo código no coincide con ninguna cuenta del libro queda en cuenta_id = null,
-- conserva codigo_sin_resolver (genera aviso en la bandeja de pendientes), se cuenta en la migración
-- y se audita por libro.
create function finperz_privado.migrar_mapas_cobro_a_cuenta_id()
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_mapa record;
  v_cam record;
  v_nodo record;
  v_cuenta_id uuid;
  v_codigo_viejo text;
  v_migrados integer := 0;
  v_sin_coincidencia integer := 0;
  v_sin_coincidencia_libro integer;
  v_codigos_perdidos text[];
  v_sujeto uuid;
  v_actor uuid;
begin
  for v_mapa in
    select libro_id, caminos
    from public.mapas_cobro
    where exists (
      select 1 from jsonb_array_elements(caminos) as c(elem) where c.elem ? 'nodos'
    )
    order by libro_id
  loop
    v_sin_coincidencia_libro := 0;
    v_codigos_perdidos := '{}';

    delete from public.mapas_cobro_nodos where libro_id = v_mapa.libro_id;

    for v_cam in
      select elem, ord
      from jsonb_array_elements(v_mapa.caminos) with ordinality as c(elem, ord)
      order by ord
    loop
      for v_nodo in
        select elem, ord
        from jsonb_array_elements(coalesce(v_cam.elem->'nodos', '[]'::jsonb)) with ordinality as n(elem, ord)
        order by ord
      loop
        v_cuenta_id := null;
        v_codigo_viejo := nullif(btrim(coalesce(v_nodo.elem->>'cuenta_codigo', '')), '');

        if nullif(v_nodo.elem->>'cuenta_id', '') is not null then
          select id into v_cuenta_id from public.cuentas
            where libro_id = v_mapa.libro_id and id = (v_nodo.elem->>'cuenta_id')::uuid and activa;
          if v_cuenta_id is null and v_codigo_viejo is null then
            select codigo into v_codigo_viejo from public.cuentas
              where libro_id = v_mapa.libro_id and id = (v_nodo.elem->>'cuenta_id')::uuid;
            v_codigo_viejo := coalesce(v_codigo_viejo, v_nodo.elem->>'cuenta_id');
          end if;
        elsif v_codigo_viejo is not null then
          select id into v_cuenta_id from public.cuentas
            where libro_id = v_mapa.libro_id and codigo = v_codigo_viejo and activa;
        end if;

        if v_cuenta_id is not null then
          insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id, codigo_sin_resolver)
          values (v_mapa.libro_id, v_cam.elem->>'canal', (v_nodo.ord - 1)::integer,
            v_nodo.elem->>'nombre', v_cuenta_id, null);
          v_migrados := v_migrados + 1;
        elsif v_codigo_viejo is not null then
          insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id, codigo_sin_resolver)
          values (v_mapa.libro_id, v_cam.elem->>'canal', (v_nodo.ord - 1)::integer,
            v_nodo.elem->>'nombre', null, v_codigo_viejo);
          v_sin_coincidencia := v_sin_coincidencia + 1;
          v_sin_coincidencia_libro := v_sin_coincidencia_libro + 1;
          v_codigos_perdidos := array_append(v_codigos_perdidos, v_codigo_viejo);
        else
          insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id, codigo_sin_resolver)
          values (v_mapa.libro_id, v_cam.elem->>'canal', (v_nodo.ord - 1)::integer,
            v_nodo.elem->>'nombre', null, null);
        end if;
      end loop;
    end loop;

    update public.mapas_cobro
      set caminos = coalesce((
        select jsonb_agg(c.elem - 'nodos' order by c.ord)
        from jsonb_array_elements(v_mapa.caminos) with ordinality as c(elem, ord)
      ), '[]'::jsonb)
      where libro_id = v_mapa.libro_id;

    if v_sin_coincidencia_libro > 0 then
      select sujeto_id into v_sujeto from public.libros where id = v_mapa.libro_id;
      select usuario_id into v_actor from public.membresias
        where sujeto_id = v_sujeto and rol = 'dueño' limit 1;
      if v_actor is not null then
        insert into public.auditoria (sujeto_id, actor_id, actor_tipo, canal, accion, detalle)
        values (v_sujeto, v_actor, 'proceso', 'tarea_programada', 'migrar_mapas_cobro_cuenta_id', jsonb_build_object(
          'libro_id', v_mapa.libro_id,
          'nodos_sin_coincidencia', v_sin_coincidencia_libro,
          'codigos', to_jsonb(v_codigos_perdidos)
        ));
      end if;
    end if;
  end loop;

  raise notice 'Migración mapas_cobro_nodos: % nodos con cuenta migrados, % nodos sin coincidencia de código.',
    v_migrados, v_sin_coincidencia;
  return jsonb_build_object('migrados', v_migrados, 'sin_coincidencia', v_sin_coincidencia);
end;
$$;

revoke all on function
  finperz_privado.verificar_nodo_mapa_cobro(),
  finperz_privado.proteger_cuenta_en_mapa_cobro(),
  finperz_privado.nodo_cobro(text, uuid),
  finperz_privado.caminos_mapa_cobro(uuid),
  finperz_privado.migrar_mapas_cobro_a_cuenta_id()
from public, anon, authenticated, service_role;

-- MIGRAR_MAPAS_COBRO_CUENTA_ID_INICIO
do $$
begin
  perform finperz_privado.migrar_mapas_cobro_a_cuenta_id();
end;
$$;
-- MIGRAR_MAPAS_COBRO_CUENTA_ID_FIN

-- R1-A4 (#100): catálogo de tipos de cuenta (11 tipos, 4 activos en R1),
-- columna tipo_cuenta inmutable en cuentas, alta por tipo, par MP atómico en un solo comando
-- y validación de billeteras_mp por tipo de cuenta.

-- 1. Catálogo de tipos de cuenta (propuesta #86, sección 2).
create table public.tipos_cuenta (
  codigo text primary key,
  nombre text not null check (length(btrim(nombre)) between 1 and 80),
  modulo text not null check (length(btrim(modulo)) between 1 and 80),
  rubro_rol text references finperz_privado.plan_base(rol),
  rubro_secundario_rol text references finperz_privado.plan_base(rol),
  rubro_codigo text not null,
  rubro_secundario_codigo text,
  ronda text not null check (ronda in ('R1', 'R2', 'posterior')),
  activo boolean not null default false,
  requiere_plazo boolean not null default false,
  admite_par_cobro boolean not null default false,
  orden smallint not null unique check (orden > 0),
  check (not activo or rubro_rol is not null),
  check (not admite_par_cobro or rubro_secundario_rol is not null)
);

insert into public.tipos_cuenta (
  codigo, nombre, modulo, rubro_rol, rubro_secundario_rol,
  rubro_codigo, rubro_secundario_codigo, ronda, activo, requiere_plazo, admite_par_cobro, orden
) values
  ('billetera_mp',        'Billetera (Mercado Pago)',    'Billeteras',       'bancos_plataformas', 'saldos_a_liquidar', '1.1.01.03', '1.1.01.06', 'R1',        true,  false, true,  1),
  ('plataforma_delivery', 'Plataforma de delivery',      'Delivery',         'saldos_a_liquidar',  null,                '1.1.01.06', null,        'R1',        true,  false, false, 2),
  ('pasarela_cobro',      'Pasarela de cobro',           'Cobros/pasarelas', 'saldos_a_liquidar',  null,                '1.1.01.06', null,        'R1',        true,  false, false, 3),
  ('cc_clientes',         'Cuenta corriente de cliente', 'Clientes',         'cc_clientes',        null,                '1.1.03.01', null,        'R1',        true,  false, false, 4),
  ('proveedores',         'Proveedores',                 'Proveedores',      'proveedores',        null,                '2.1.01.01', null,        'R2',        false, false, false, 5),
  ('bancos',              'Bancos',                      'Bancos',           'bancos_plataformas', null,                '1.1.01.03', null,        'R2',        false, false, false, 6),
  ('tarjetas_credito',    'Tarjetas de crédito',         'Tarjetas',         'tarjetas_credito',   null,                '2.1.02',    null,        'posterior', false, false, false, 7),
  ('ecommerce',           'E-commerce',                  'E-commerce',       'saldos_a_liquidar',  null,                '1.1.01.06', null,        'posterior', false, false, false, 8),
  ('inversiones',         'Inversiones',                 'Inversiones',      null,                 null,                '1.1.02',    '1.2.03',    'posterior', false, true,  false, 9),
  ('cheques_cartera',     'Cheques en cartera',          'Cheques',          null,                 null,                '1.1.01.05', '1.1.03.02', 'posterior', false, true,  false, 10),
  ('cheques_emitidos',    'Cheques emitidos',            'Cheques',          'bancos_plataformas', null,                '1.1.01.03', '2.1.01.03', 'posterior', false, true,  false, 11);

alter table public.tipos_cuenta enable row level security;
revoke all on public.tipos_cuenta from public, anon, authenticated, service_role;
grant select on public.tipos_cuenta to authenticated;
create policy tipos_cuenta_para_sesion_verificada on public.tipos_cuenta for select to authenticated
  using ((select auth.jwt()->>'aal') = 'aal2' and (select auth.uid()) is not null);

create trigger tipos_cuenta_inmutables_truncate before truncate on public.tipos_cuenta
  for each statement execute function finperz_privado.rechazar_vaciado();

-- 2. Columna tipo_cuenta en plan_base y en public.cuentas.
alter table finperz_privado.plan_base
  add column tipo_cuenta text references public.tipos_cuenta(codigo);

update finperz_privado.plan_base set tipo_cuenta = case
  when rol in ('cobro_payway', 'cobro_getnet', 'cobro_nave') then 'pasarela_cobro'
  when rol in ('mp_delivery_a_acreditar', 'cobro_pedidosya', 'cobro_rappi', 'cobro_uber_eats') then 'plataforma_delivery'
  when rol = 'cc_clientes' then 'cc_clientes'
  else null
end;

alter table public.cuentas
  add column tipo_cuenta text references public.tipos_cuenta(codigo);

-- 3. Migración de cuentas existentes (base y propias) sin perder datos.
alter table public.cuentas disable trigger cuentas_base_inmutables;

update public.cuentas c
set tipo_cuenta = p.tipo_cuenta
from finperz_privado.plan_base p
where c.es_base and p.codigo = c.codigo and p.tipo_cuenta is not null;

update public.cuentas c
set tipo_cuenta = 'billetera_mp'
where c.tipo_cuenta is null
  and exists (select 1 from public.billeteras_mp b where b.cuenta_disponible_id = c.id);

update public.cuentas c
set tipo_cuenta = 'pasarela_cobro'
where c.tipo_cuenta is null
  and exists (select 1 from public.billeteras_mp b where b.cuenta_acreditar_id = c.id);

-- B5/B7: tipar cuentas QR inequívocas de Mercado Pago y dejar sin resolver (con conteo y aviso
-- en la bandeja vía codigo_sin_resolver, igual que #102) las cuentas ambiguas bajo saldos_a_liquidar.
create or replace function finperz_privado.migrar_tipos_cuenta_qr()
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_qr_tipadas integer := 0;
  v_qr_ambiguos integer := 0;
  v_libro record;
  v_sujeto uuid;
  v_actor uuid;
begin
  -- Criterio inequívoco: cuenta propia activa bajo saldos_a_liquidar referenciada por el nodo QR
  -- del mapa (canal = 'mercado_pago', orden = 1) con el nombre exacto que creaba guardar_mapa_cobro
  -- antes de A4 ('Mercado Pago QR y Point a acreditar'). Las atadas a billeteras_mp ya se tiparon arriba.
  update public.cuentas c
  set tipo_cuenta = 'pasarela_cobro'
  where c.tipo_cuenta is null
    and not c.es_base
    and c.activa
    and lower(btrim(c.nombre)) = 'mercado pago qr y point a acreditar'
    and exists (
      select 1
      from public.mapas_cobro_nodos n
      join public.cuentas p on p.id = c.padre_id
      where n.libro_id = c.libro_id
        and n.canal = 'mercado_pago'
        and n.orden = 1
        and n.cuenta_id = c.id
        and p.libro_id = c.libro_id
        and p.rol = 'saldos_a_liquidar'
    );
  get diagnostics v_qr_tipadas = row_count;

  -- Cualquier otra cuenta propia bajo saldos_a_liquidar en el nodo QR que siga con tipo_cuenta null
  -- es ambigua (ej. delivery propia creada antes del mapa o cuenta renombrada): no se tipa, se deja
  -- como está, se marca el nodo sin resolver para avisar en la bandeja y se cuenta en auditoría.
  for v_libro in
    with ambiguos as (
      select n.libro_id, n.canal, n.orden, c.codigo
      from public.mapas_cobro_nodos n
      join public.cuentas c on c.id = n.cuenta_id
      join public.cuentas p on p.id = c.padre_id
      where n.canal = 'mercado_pago'
        and n.orden = 1
        and c.libro_id = n.libro_id
        and not c.es_base
        and c.tipo_cuenta is null
        and p.libro_id = c.libro_id
        and p.rol = 'saldos_a_liquidar'
    ),
    actualizados as (
      update public.mapas_cobro_nodos n
      set cuenta_id = null,
          codigo_sin_resolver = a.codigo
      from ambiguos a
      where n.libro_id = a.libro_id
        and n.canal = a.canal
        and n.orden = a.orden
      returning a.libro_id, a.codigo
    )
    select libro_id, count(*)::integer as cantidad, array_agg(codigo order by codigo) as codigos
    from actualizados
    group by libro_id
    order by libro_id
  loop
    v_qr_ambiguos := v_qr_ambiguos + v_libro.cantidad;
    select sujeto_id into v_sujeto from public.libros where id = v_libro.libro_id;
    select usuario_id into v_actor from public.membresias
      where sujeto_id = v_sujeto and rol = 'dueño' limit 1;
    if v_actor is not null then
      insert into public.auditoria (sujeto_id, actor_id, actor_tipo, canal, accion, detalle)
      values (v_sujeto, v_actor, 'proceso', 'tarea_programada', 'migrar_tipos_cuenta', jsonb_build_object(
        'libro_id', v_libro.libro_id,
        'nodos_qr_ambiguos', v_libro.cantidad,
        'codigos', to_jsonb(v_libro.codigos)
      ));
    end if;
  end loop;

  raise notice 'Migración tipos_cuenta (nodos QR): % cuentas tipadas como pasarela_cobro, % nodos ambiguos sin resolver.',
    v_qr_tipadas, v_qr_ambiguos;
  return jsonb_build_object('tipadas', v_qr_tipadas, 'ambiguos', v_qr_ambiguos);
end;
$$;

revoke all on function finperz_privado.migrar_tipos_cuenta_qr()
  from public, anon, authenticated, service_role;

select finperz_privado.migrar_tipos_cuenta_qr();

alter table public.cuentas enable trigger cuentas_base_inmutables;

-- 4. Triggers de cuentas: asignar/validar tipo_cuenta al insertar y hacerlo inmutable al actualizar.
create or replace function finperz_privado.pertenece_a_rubro(p_cuenta uuid, p_libro uuid, p_rol text)
returns boolean language sql stable set search_path = '' as $$
  with recursive ancestros as (
    select id, padre_id, rol from public.cuentas where id = p_cuenta and libro_id = p_libro
    union all
    select p.id, p.padre_id, p.rol from public.cuentas p
    join ancestros a on a.padre_id = p.id
    where p.libro_id = p_libro
  )
  select exists (select 1 from ancestros where rol = p_rol);
$$;

create or replace function finperz_privado.clasificar_cuenta_nueva()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_plan finperz_privado.plan_base;
  v_padre public.cuentas;
  v_tipo public.tipos_cuenta;
begin
  select * into v_plan from finperz_privado.plan_base where codigo = new.codigo;
  if found then
    if v_plan.padre is distinct from new.codigo_padre or v_plan.tipo <> new.tipo or v_plan.naturaleza <> new.naturaleza then
      raise sqlstate 'FZ409' using constraint = 'cuentas_codigo_del_plan_base',
        message = format('El código %s es del plan base: va bajo %s, con tipo %s y naturaleza %s.',
          new.codigo, coalesce(v_plan.padre, 'la raíz'), v_plan.tipo, v_plan.naturaleza);
    end if;
    new.es_base := true;
    new.nombre_original := v_plan.nombre;
    new.subcuentas := v_plan.subcuentas;
    new.rol := v_plan.rol;
    new.tipo_cuenta := v_plan.tipo_cuenta;
  else
    new.es_base := false;
    new.nombre_original := null;
    new.subcuentas := null;
    new.rol := null;
  end if;

  if new.padre_id is not null then
    select * into v_padre from public.cuentas where id = new.padre_id and libro_id = new.libro_id;
    if v_padre.subcuentas = 'no' then
      raise sqlstate 'FZ409' using constraint = 'cuentas_base_sin_subcuentas',
        message = format('La cuenta %s (%s) es del plan base y no admite subcuentas.', v_padre.codigo, v_padre.nombre);
    end if;
  end if;

  if not new.es_base and new.tipo_cuenta is not null then
    select * into v_tipo from public.tipos_cuenta where codigo = new.tipo_cuenta;
    if not found or not v_tipo.activo then
      raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_inactivo',
        message = format('El tipo de cuenta «%s» todavía no está habilitado.', coalesce(v_tipo.nombre, new.tipo_cuenta));
    end if;
    if new.padre_id is null or not finperz_privado.pertenece_a_rubro(new.padre_id, new.libro_id, v_tipo.rubro_rol) then
      raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_en_su_rubro',
        message = format('Una cuenta de tipo «%s» tiene que colgar de su rubro.', v_tipo.nombre);
    end if;
  end if;
  return new;
end;
$$;

create or replace function finperz_privado.proteger_cuenta_base()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.es_base then
      raise sqlstate 'FZ409' using constraint = 'cuentas_base_inmutables',
        message = format('La cuenta %s es del plan base: no se borra.', old.codigo);
    end if;
    return old;
  end if;
  if (new.es_base, new.nombre_original, new.subcuentas, new.rol)
    is distinct from (old.es_base, old.nombre_original, old.subcuentas, old.rol) then
    raise sqlstate 'FZ409' using constraint = 'cuentas_base_inmutables',
      message = 'El origen de una cuenta (base o propia) no se cambia.';
  end if;
  if new.tipo_cuenta is distinct from old.tipo_cuenta then
    raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_inmutable',
      message = 'El tipo de una cuenta no se cambia.';
  end if;
  if old.es_base and (new.codigo, new.padre_id, new.tipo, new.libro_id)
    is distinct from (old.codigo, old.padre_id, old.tipo, old.libro_id) then
    raise sqlstate 'FZ409' using constraint = 'cuentas_base_inmutables',
      message = format('La cuenta %s es del plan base: no cambia de código, de rubro ni de tipo. Podés renombrarla.', old.codigo);
  end if;
  return new;
end;
$$;

drop trigger cuentas_base_inmutables on public.cuentas;
create trigger cuentas_base_inmutables before update of codigo, padre_id, tipo, libro_id, es_base, nombre_original, subcuentas, rol, tipo_cuenta
  or delete on public.cuentas for each row execute function finperz_privado.proteger_cuenta_base();

-- 5. configurar_billetera_mp (via trigger de billeteras_mp) valida por tipo_cuenta, no por código.
create or replace function finperz_privado.verificar_cuentas_billetera_mp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_acreditar public.cuentas;
  v_disponible public.cuentas;
begin
  select * into strict v_libro from public.libros where id = new.libro_id;
  select * into v_acreditar from public.cuentas where id = new.cuenta_acreditar_id and libro_id = new.libro_id;
  select * into v_disponible from public.cuentas where id = new.cuenta_disponible_id and libro_id = new.libro_id;
  if v_acreditar.id is null or v_disponible.id is null
      or v_acreditar.tipo_cuenta is distinct from 'pasarela_cobro'
      or v_disponible.tipo_cuenta is distinct from 'billetera_mp'
      or not finperz_privado.cuenta_para_propuestas(v_libro, new.cuenta_acreditar_id)
      or not finperz_privado.cuenta_para_propuestas(v_libro, new.cuenta_disponible_id) then
    raise sqlstate 'FZ400' using constraint = 'billeteras_mp_cuentas_validas', message =
      'La billetera necesita una cuenta de tipo pasarela de cobro para acreditar y una de tipo billetera MP como disponible: imputables, activas y en la moneda del libro.';
  end if;
  return new;
end;
$$;

-- 5b. Cerrar el alta genérica por padre (crear_cuenta con cuenta_id) en rubros con tipo del catálogo.
-- En esos rubros (activos o inactivos) solo corresponde el alta por tipo.
create or replace function finperz_privado.crear_cuenta(p_padre uuid, p_nombre text, p_moneda text default null)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_padre public.cuentas;
  v_saldo numeric;
  v_codigo text;
  v_moneda text;
  v_id uuid;
begin
  select l.* into v_libro from public.libros l join public.cuentas c on c.libro_id = l.id
    where c.id = p_padre and public.tiene_permiso(l.sujeto_id, 'ver') for no key update of l;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  select * into strict v_padre from public.cuentas where id = p_padre for update;

  if exists (
    select 1 from public.tipos_cuenta t
    where t.rubro_rol is not null
      and finperz_privado.pertenece_a_rubro(p_padre, v_libro.id, t.rubro_rol)
  ) then
    if exists (
      select 1 from public.tipos_cuenta t
      where t.activo and t.rubro_rol is not null
        and finperz_privado.pertenece_a_rubro(p_padre, v_libro.id, t.rubro_rol)
    ) then
      raise sqlstate 'FZ409' using constraint = 'cuentas_rubro_exige_tipo',
        message = format('En el rubro %s las cuentas nuevas se crean desde el alta por tipo.', v_padre.codigo);
    else
      raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_inactivo',
        message = format('El rubro %s corresponde a un tipo de cuenta que todavía no está habilitado en esta versión.', v_padre.codigo);
    end if;
  end if;

  if length(btrim(coalesce(p_nombre, ''))) not between 1 and 120 then
    raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 120 caracteres.';
  end if;
  v_moneda := coalesce(nullif(btrim(p_moneda), ''), v_libro.moneda_base);
  if not exists (select 1 from public.monedas where codigo = v_moneda) then
    raise sqlstate 'FZ400' using message = 'moneda: elegí una moneda válida (ARS o USD).';
  end if;
  if not v_padre.activa then
    raise sqlstate 'FZ409' using message = format('La cuenta %s está desactivada: no admite subcuentas nuevas.', v_padre.codigo);
  end if;
  if v_padre.imputable then
    select coalesce(sum(debe) - sum(haber), 0) into v_saldo from public.renglones where cuenta_id = p_padre;
    if v_saldo <> 0 then
      raise sqlstate 'FZ409' using message = format(
        'La cuenta %s tiene saldo: convertila en agrupadora para repartirlo entre sus subcuentas.', v_padre.codigo);
    end if;
  end if;

  v_codigo := finperz_privado.siguiente_codigo(v_padre);
  insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
  values (v_libro.id, p_padre, v_codigo, btrim(p_nombre), v_padre.tipo, v_padre.naturaleza, v_moneda)
  returning id into v_id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'crear_cuenta', jsonb_build_object(
    'libro_id', v_libro.id, 'cuenta_id', v_id, 'padre_id', p_padre, 'codigo', v_codigo,
    'nombre', btrim(p_nombre), 'moneda', v_moneda));
  return jsonb_build_object('id', v_id, 'codigo', v_codigo, 'nombre', btrim(p_nombre), 'moneda', v_moneda);
end;
$$;

-- 5c. guardar_mapa_cobro (#103 + M1 + B6 + B8): recuerda por cuenta_id la última cuenta QR vinculada
-- cuando invalidar_mapa_cobro() borra mapas_cobro al cambiar Tu estructura, sin bloquear archivo/borrado.
create table finperz_privado.mapas_cobro_qr_previo (
  libro_id uuid primary key references public.libros (id) on delete cascade,
  cuenta_id uuid references public.cuentas (id) on delete set null
);
alter table finperz_privado.mapas_cobro_qr_previo enable row level security;
revoke all on finperz_privado.mapas_cobro_qr_previo from public, anon, authenticated, service_role;
create policy mapas_cobro_qr_previo_solo_por_comando on finperz_privado.mapas_cobro_qr_previo
  as restrictive for all to authenticated using (false) with check (false);

create or replace function finperz_privado.invalidar_mapa_cobro()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into finperz_privado.mapas_cobro_qr_previo (libro_id, cuenta_id)
  select n.libro_id, n.cuenta_id
  from public.mapas_cobro_nodos n
  join public.libros l on l.id = n.libro_id
  where l.sujeto_id = new.sujeto_id
    and n.canal = 'mercado_pago'
    and n.orden = 1
    and n.cuenta_id is not null
  on conflict (libro_id) do update set cuenta_id = excluded.cuenta_id;

  delete from public.mapas_cobro where libro_id in (select id from public.libros where sujeto_id = new.sujeto_id);
  return null;
end;
$$;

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
      select c.* into v_cuenta_mp_qr
        from public.mapas_cobro_nodos n
        join public.cuentas c on c.id = n.cuenta_id
        where n.libro_id = p_libro and n.canal = 'mercado_pago' and n.orden = 1
          and c.libro_id = p_libro and c.activa and c.imputable and not c.es_base
          and c.tipo_cuenta = 'pasarela_cobro'
        limit 1;
    end if;
    if not found then
      select c.* into v_cuenta_mp_qr
        from finperz_privado.mapas_cobro_qr_previo q
        join public.cuentas c on c.id = q.cuenta_id
        where q.libro_id = p_libro
          and c.libro_id = p_libro and c.activa and c.imputable and not c.es_base
          and c.tipo_cuenta = 'pasarela_cobro'
        limit 1;
    end if;
    if not found then
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
      values (p_libro, v_cuenta_saldos.id, finperz_privado.siguiente_codigo(v_cuenta_saldos),
        'Mercado Pago QR y Point a acreditar', v_cuenta_saldos.tipo, v_cuenta_saldos.naturaleza, 'ARS', 'pasarela_cobro')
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

  if 'mercado_pago' = any(v_canales) and v_cuenta_mp_qr.id is not null then
    insert into finperz_privado.mapas_cobro_qr_previo (libro_id, cuenta_id)
    values (p_libro, v_cuenta_mp_qr.id)
    on conflict (libro_id) do update set cuenta_id = excluded.cuenta_id;
  end if;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'guardar_mapa_cobro', jsonb_build_object('libro_id', p_libro));
  return jsonb_build_object('libro_id', p_libro, 'caminos', finperz_privado.caminos_mapa_cobro(p_libro));
end;
$$;

-- 5d. Cerrar la creación de subcuentas sin tipo en convertir_en_agrupadora en los rubros con tipo del catálogo
-- (activos e inactivos). Se conserva la reclasificación hacia hijas del plan base que ya tienen tipo activo.
create or replace function finperz_privado.convertir_en_agrupadora(p_cuenta uuid, p_fecha date, p_motivo text, p_subcuentas jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_cuenta public.cuentas;
  v_asiento uuid;
  v_saldo numeric;
  v_total numeric;
  v_item record;
  v_codigo text;
  v_nombre text;
  v_hija uuid;
  v_importe bigint;
  v_ids jsonb := '[]';
  v_contexto record;
begin
  select l.* into v_libro from public.libros l join public.cuentas c on c.libro_id = l.id
    where c.id = p_cuenta and public.es_dueno(l.sujeto_id) for no key update of l;
  if not found then raise insufficient_privilege; end if;
  select * into strict v_cuenta from public.cuentas where id = p_cuenta for update;

  if exists (
    select 1 from public.tipos_cuenta t
    where t.rubro_rol is not null
      and finperz_privado.pertenece_a_rubro(p_cuenta, v_libro.id, t.rubro_rol)
  ) then
    if not exists (
      select 1 from public.tipos_cuenta t
      where t.activo and t.rubro_rol is not null
        and finperz_privado.pertenece_a_rubro(p_cuenta, v_libro.id, t.rubro_rol)
    ) then
      raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_inactivo',
        message = format('El rubro %s corresponde a un tipo de cuenta que todavía no está habilitado en esta versión.', v_cuenta.codigo);
    elsif jsonb_typeof(p_subcuentas) = 'array' and exists (
      select 1 from jsonb_array_elements(p_subcuentas) x
      where nullif(btrim(x->>'codigo'), '') is null
         or exists (
           select 1 from finperz_privado.plan_base pb
           left join public.tipos_cuenta tc on tc.codigo = pb.tipo_cuenta
           where pb.codigo = btrim(x->>'codigo') and pb.padre = v_cuenta.codigo
             and (pb.tipo_cuenta is null or not coalesce(tc.activo, false))
         )
    ) then
      raise sqlstate 'FZ409' using constraint = 'cuentas_rubro_exige_tipo',
        message = format('En el rubro %s las cuentas nuevas se crean desde el alta por tipo.', v_cuenta.codigo);
    end if;
  end if;

  if (v_cuenta.moneda is not null and v_cuenta.moneda <> 'ARS') or v_libro.moneda_base <> 'ARS' then
    raise sqlstate 'FZ409' using message = 'Por ahora solo se pueden convertir en agrupadoras las cuentas en ARS.';
  end if;
  if v_cuenta.subcuentas is distinct from 'opcional' or not v_cuenta.imputable or not v_cuenta.activa then
    raise sqlstate 'FZ409' using message = 'Elegí una cuenta base activa, todavía imputable, que admita subcuentas.';
  end if;
  if p_fecha is null or p_fecha < v_libro.fecha_arranque or length(btrim(coalesce(p_motivo, ''))) not between 1 and 300 then
    raise sqlstate 'FZ400' using message = 'Indicá una fecha desde el inicio del libro y el motivo de la reclasificación.';
  end if;
  perform finperz_privado.exigir_periodo_abierto(v_libro.id, p_fecha);

  if jsonb_typeof(p_subcuentas) is distinct from 'array' or jsonb_array_length(p_subcuentas) not between 1 and 20
    or exists (select 1 from jsonb_array_elements(p_subcuentas) x
      where coalesce(x->>'importe', '') !~ '^[0-9]{1,18}$' or length(btrim(coalesce(x->>'nombre', ''))) not between 1 and 120) then
    raise sqlstate 'FZ400' using message = 'Indicá entre 1 y 20 subcuentas, con nombre y el importe en centavos de ARS.';
  end if;
  select coalesce(sum(debe) - sum(haber), 0) into v_saldo from public.renglones where cuenta_id = p_cuenta;
  select sum((x->>'importe')::bigint) into v_total from jsonb_array_elements(p_subcuentas) x;
  if v_saldo < 0 then
    raise sqlstate 'FZ409' using message = format(
      'El saldo de %s es acreedor. La reclasificación de esta ficha requiere un saldo deudor o cero.', v_cuenta.codigo);
  end if;
  if v_total <> v_saldo then
    raise sqlstate 'FZ400' using message = format('El reparto tiene que sumar el saldo de la cuenta: %s centavos.', v_saldo);
  end if;

  if v_saldo > 0 then
    select * into v_contexto from finperz_privado.contexto_actor();
    insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (v_libro.id, p_fecha, 'reclasificacion', btrim(p_motivo), auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
    returning id into v_asiento;
    -- Último movimiento del mayor del padre, mientras todavía es imputable.
    insert into public.renglones (asiento_id, orden, cuenta_id, haber, moneda)
    values (v_asiento, 1, p_cuenta, v_saldo::bigint, 'ARS');
  end if;

  for v_item in select datos, orden::integer from jsonb_array_elements(p_subcuentas) with ordinality as x(datos, orden)
  loop
    v_codigo := nullif(btrim(v_item.datos->>'codigo'), '');
    v_nombre := btrim(v_item.datos->>'nombre');
    if v_codigo is not null then
      if not exists (select 1 from finperz_privado.plan_base
          where codigo = v_codigo and padre = v_cuenta.codigo and nombre = v_nombre)
        or exists (select 1 from public.cuentas where libro_id = v_libro.id and codigo = v_codigo) then
        raise sqlstate 'FZ400' using message = format(
          'Subcuenta %s: elegí una subcuenta del plan base de %s, sin repetirla, o dejá el código vacío para una cuenta propia.',
          v_item.orden, v_cuenta.codigo);
      end if;
    else
      v_codigo := finperz_privado.siguiente_codigo(
        (select c from public.cuentas c where c.id = p_cuenta));
    end if;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    values (v_libro.id, p_cuenta, v_codigo, v_nombre, v_cuenta.tipo, v_cuenta.naturaleza, 'ARS')
    returning id into v_hija;
    v_ids := v_ids || jsonb_build_array(jsonb_build_object('id', v_hija, 'codigo', v_codigo));
    v_importe := (v_item.datos->>'importe')::bigint;
    if v_importe > 0 then
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, moneda)
      values (v_asiento, v_item.orden + 1, v_hija, v_importe, 'ARS');
    end if;
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'convertir_en_agrupadora',
    jsonb_build_object('cuenta_id', p_cuenta, 'asiento_id', v_asiento, 'saldo_centavos', v_saldo::text, 'subcuentas', v_ids));
  return jsonb_build_object('cuenta_id', p_cuenta, 'asiento_id', v_asiento, 'subcuentas', v_ids);
end;
$$;

-- 6. Alta de cuenta por tipo (y par MP atómico en un solo comando).
create or replace function finperz_privado.crear_cuenta_por_tipo(
  p_libro uuid,
  p_tipo_cuenta text,
  p_nombre text,
  p_moneda text default null,
  p_cobra_qr_point boolean default false
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_tipo public.tipos_cuenta;
  v_nombre text := btrim(coalesce(p_nombre, ''));
  v_moneda text;
  v_padre public.cuentas;
  v_padre_disp public.cuentas;
  v_padre_acred public.cuentas;
  v_saldo numeric;
  v_codigo text;
  v_codigo_disp text;
  v_codigo_acred text;
  v_id uuid;
  v_id_disp uuid;
  v_id_acred uuid;
  v_billetera public.billeteras_mp;
  v_nombre_disp text;
  v_nombre_acred text;
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;

  select * into v_tipo from public.tipos_cuenta where codigo = p_tipo_cuenta;
  if not found then
    raise sqlstate 'FZ400' using message = 'tipo_cuenta: elegí un tipo de cuenta válido.';
  end if;
  if not v_tipo.activo then
    raise sqlstate 'FZ409' using constraint = 'tipos_cuenta_inactivo',
      message = format('El tipo de cuenta «%s» todavía no está habilitado en esta versión.', v_tipo.nombre);
  end if;

  if length(v_nombre) not between 1 and 120 then
    raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 120 caracteres.';
  end if;
  v_moneda := coalesce(nullif(btrim(p_moneda), ''), v_libro.moneda_base);
  if not exists (select 1 from public.monedas where codigo = v_moneda) then
    raise sqlstate 'FZ400' using message = 'moneda: elegí una moneda válida (ARS o USD).';
  end if;

  if coalesce(p_cobra_qr_point, false) then
    if not v_tipo.admite_par_cobro then
      raise sqlstate 'FZ400' using message = 'cobra_qr_point: solo corresponde a una billetera (Mercado Pago).';
    end if;
    if length(v_nombre) > 80 then
      raise sqlstate 'FZ400' using message = 'nombre: para una billetera con QR o Point indicá hasta 80 caracteres.';
    end if;
    if v_moneda <> v_libro.moneda_base then
      raise sqlstate 'FZ400' using message = format('moneda: una billetera con QR o Point usa la moneda del libro (%s).', v_libro.moneda_base);
    end if;

    v_padre_disp := finperz_privado.cuenta_por_rol(p_libro, v_tipo.rubro_rol);
    v_padre_acred := finperz_privado.cuenta_por_rol(p_libro, v_tipo.rubro_secundario_rol);
    if v_padre_disp.id is null or v_padre_acred.id is null then
      raise sqlstate 'FZ409' using message = 'El libro no tiene los rubros base necesarios para crear la billetera.';
    end if;

    -- Bloqueo en orden determinista por id para evitar deadlocks.
    perform 1 from public.cuentas where id in (v_padre_disp.id, v_padre_acred.id) order by id for update;
    select * into strict v_padre_disp from public.cuentas where id = v_padre_disp.id;
    select * into strict v_padre_acred from public.cuentas where id = v_padre_acred.id;

    if not v_padre_disp.activa then
      raise sqlstate 'FZ409' using message = format('La cuenta %s está desactivada: no admite subcuentas nuevas.', v_padre_disp.codigo);
    end if;
    if not v_padre_acred.activa then
      raise sqlstate 'FZ409' using message = format('La cuenta %s está desactivada: no admite subcuentas nuevas.', v_padre_acred.codigo);
    end if;
    if v_padre_disp.imputable then
      select coalesce(sum(debe) - sum(haber), 0) into v_saldo from public.renglones where cuenta_id = v_padre_disp.id;
      if v_saldo <> 0 then
        raise sqlstate 'FZ409' using message = format(
          'La cuenta %s tiene saldo: convertila en agrupadora para repartirlo entre sus subcuentas.', v_padre_disp.codigo);
      end if;
    end if;
    if v_padre_acred.imputable then
      select coalesce(sum(debe) - sum(haber), 0) into v_saldo from public.renglones where cuenta_id = v_padre_acred.id;
      if v_saldo <> 0 then
        raise sqlstate 'FZ409' using message = format(
          'La cuenta %s tiene saldo: convertila en agrupadora para repartirlo entre sus subcuentas.', v_padre_acred.codigo);
      end if;
    end if;

    if exists (select 1 from public.billeteras_mp where libro_id = p_libro and nombre_normalizado = lower(v_nombre)) then
      raise sqlstate 'FZ409' using constraint = 'billeteras_mp_nombre_duplicado',
        message = format('Ya existe una billetera con el nombre «%s» en este libro.', v_nombre);
    end if;

    v_codigo_disp := finperz_privado.siguiente_codigo(v_padre_disp);
    v_codigo_acred := finperz_privado.siguiente_codigo(v_padre_acred);
    v_nombre_disp := v_nombre || ' · disponible';
    v_nombre_acred := v_nombre || ' · a acreditar';

    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
    values (p_libro, v_padre_disp.id, v_codigo_disp, v_nombre_disp, v_padre_disp.tipo, v_padre_disp.naturaleza, v_moneda, 'billetera_mp')
    returning id into v_id_disp;

    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
    values (p_libro, v_padre_acred.id, v_codigo_acred, v_nombre_acred, v_padre_acred.tipo, v_padre_acred.naturaleza, v_moneda, 'pasarela_cobro')
    returning id into v_id_acred;

    insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id, actualizada_en, actualizada_por)
    values (p_libro, v_nombre, v_id_acred, v_id_disp, now(), auth.uid())
    returning * into v_billetera;

    perform finperz_privado.auditar(v_libro.sujeto_id, 'crear_cuenta', jsonb_build_object(
      'libro_id', p_libro, 'tipo_cuenta', v_tipo.codigo, 'par_mp', true,
      'cuenta_disponible_id', v_id_disp, 'codigo_disponible', v_codigo_disp, 'nombre_disponible', v_nombre_disp,
      'cuenta_acreditar_id', v_id_acred, 'codigo_acreditar', v_codigo_acred, 'nombre_acreditar', v_nombre_acred,
      'billetera_id', v_billetera.id, 'moneda', v_moneda));

    return jsonb_build_object(
      'id', v_id_disp,
      'codigo', v_codigo_disp,
      'nombre', v_nombre_disp,
      'moneda', v_moneda,
      'tipo_cuenta', 'billetera_mp',
      'cuenta_disponible', jsonb_build_object(
        'id', v_id_disp, 'codigo', v_codigo_disp, 'nombre', v_nombre_disp, 'moneda', v_moneda, 'tipo_cuenta', 'billetera_mp'
      ),
      'cuenta_acreditar', jsonb_build_object(
        'id', v_id_acred, 'codigo', v_codigo_acred, 'nombre', v_nombre_acred, 'moneda', v_moneda, 'tipo_cuenta', 'pasarela_cobro'
      ),
      'billetera_mp', jsonb_build_object(
        'id', v_billetera.id, 'nombre', v_billetera.nombre,
        'cuenta_acreditar_id', v_billetera.cuenta_acreditar_id,
        'cuenta_disponible_id', v_billetera.cuenta_disponible_id
      )
    );
  end if;

  v_padre := finperz_privado.cuenta_por_rol(p_libro, v_tipo.rubro_rol);
  if v_padre.id is null then
    raise sqlstate 'FZ409' using message = 'El libro no tiene el rubro base para este tipo de cuenta.';
  end if;
  select * into strict v_padre from public.cuentas where id = v_padre.id for update;

  if not v_padre.activa then
    raise sqlstate 'FZ409' using message = format('La cuenta %s está desactivada: no admite subcuentas nuevas.', v_padre.codigo);
  end if;
  if v_padre.imputable then
    select coalesce(sum(debe) - sum(haber), 0) into v_saldo from public.renglones where cuenta_id = v_padre.id;
    if v_saldo <> 0 then
      raise sqlstate 'FZ409' using message = format(
        'La cuenta %s tiene saldo: convertila en agrupadora para repartirlo entre sus subcuentas.', v_padre.codigo);
    end if;
  end if;

  v_codigo := finperz_privado.siguiente_codigo(v_padre);
  insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
  values (p_libro, v_padre.id, v_codigo, v_nombre, v_padre.tipo, v_padre.naturaleza, v_moneda, v_tipo.codigo)
  returning id into v_id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'crear_cuenta', jsonb_build_object(
    'libro_id', p_libro, 'cuenta_id', v_id, 'padre_id', v_padre.id, 'codigo', v_codigo,
    'nombre', v_nombre, 'moneda', v_moneda, 'tipo_cuenta', v_tipo.codigo));

  return jsonb_build_object('id', v_id, 'codigo', v_codigo, 'nombre', v_nombre, 'moneda', v_moneda, 'tipo_cuenta', v_tipo.codigo);
end;
$$;

-- 6b. filas_de_apertura (B3): para cobro:mercado_pago usa la cuenta del nodo QR del mapa (#103),
-- luego la cuenta_acreditar_id de billeteras_mp, y por último una pasarela_cobro propia bajo 1.1.01.06.
-- Nunca «la propia de menor código» sin mirar tipo_cuenta.
create or replace function finperz_privado.filas_de_apertura(p_libro uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_sujeto public.sujetos;
  v_estructura jsonb;
  v_filas jsonb := '[]';
  v_usados text[] := '{}';
  v_resultado record;
  v_item record;
  v_cuenta jsonb;
  v_stock public.stock_inicial;
  v_caja public.cuentas;
  v_bancos public.cuentas;
  v_saldos public.cuentas;
  v_mp_qr public.cuentas;
  v_mercaderias public.cuentas;
  v_socios public.cuentas;
  v_tarjetas public.cuentas;
  v_canal_cta public.cuentas;
begin
  select s.* into strict v_sujeto from public.sujetos s join public.libros l on l.sujeto_id = s.id where l.id = p_libro;
  select estructura into v_estructura from public.estructuras_negocio where sujeto_id = v_sujeto.id;
  v_estructura := coalesce(v_estructura, '{}');

  v_caja := finperz_privado.cuenta_por_rol(p_libro, 'caja');
  v_bancos := finperz_privado.cuenta_por_rol(p_libro, 'bancos_plataformas');
  v_saldos := finperz_privado.cuenta_por_rol(p_libro, 'saldos_a_liquidar');
  v_mercaderias := finperz_privado.cuenta_por_rol(p_libro, 'mercaderias');
  v_socios := finperz_privado.cuenta_por_rol(p_libro, 'socios');
  v_tarjetas := finperz_privado.cuenta_por_rol(p_libro, 'tarjetas_credito');

  v_usados := array[v_caja.codigo];
  v_filas := v_filas || jsonb_build_array(jsonb_build_object(
    'codigo', v_caja.codigo, 'cuenta_id', v_caja.id, 'nueva', v_caja.id is null, 'renombrar', false,
    'clave', 'caja', 'nombre', coalesce(v_caja.nombre, 'Caja'), 'padre', v_caja.codigo_padre,
    'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));

  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'banco', v_bancos.codigo, null, v_usados);
  v_filas := v_filas || v_resultado.filas;
  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'billetera', v_bancos.codigo, null, v_resultado.usados);
  v_filas := v_filas || v_resultado.filas;
  v_usados := v_resultado.usados;

  -- Una "a acreditar" por procesador, una para Mercado Pago QR y Point y una por app (Glovo queda anotado).
  for v_item in
    select c.canal, c.codigo, c.nombre, c.rol from finperz_privado.catalogo_cuentas_cobro() c
    where (c.canal in ('payway', 'getnet', 'nave') and coalesce(v_estructura->'cobros', '[]') ? c.canal)
       or (c.canal not in ('payway', 'getnet', 'nave') and coalesce(v_estructura->'delivery', '[]') ? c.canal)
    order by c.codigo
  loop
    v_canal_cta := finperz_privado.cuenta_por_rol(p_libro, v_item.rol);
    v_filas := v_filas || jsonb_build_array(jsonb_build_object(
      'codigo', coalesce(v_canal_cta.codigo, v_item.codigo), 'cuenta_id', v_canal_cta.id,
      'nueva', v_canal_cta.id is null, 'renombrar', false,
      'clave', 'cobro:' || v_item.canal, 'nombre', v_item.nombre, 'padre', v_saldos.codigo,
      'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
  end loop;

  if coalesce(v_estructura->'cobros', '[]') ?| array['mercado_pago_qr', 'mercado_pago_point'] then
    select c.* into v_mp_qr
      from public.mapas_cobro_nodos n
      join public.cuentas c on c.id = n.cuenta_id
      where n.libro_id = p_libro and n.canal = 'mercado_pago' and n.orden = 1
        and c.libro_id = p_libro and c.activa and c.imputable and c.tipo_cuenta = 'pasarela_cobro'
      limit 1;
    if not found then
      select c.* into v_mp_qr
        from public.billeteras_mp b
        join public.cuentas c on c.id = b.cuenta_acreditar_id
        where b.libro_id = p_libro and c.libro_id = p_libro and c.activa and c.imputable
          and c.tipo_cuenta = 'pasarela_cobro'
        order by b.actualizada_en desc, b.id
        limit 1;
    end if;
    if found then
      v_filas := v_filas || jsonb_build_array(jsonb_build_object(
        'codigo', v_mp_qr.codigo, 'cuenta_id', v_mp_qr.id, 'nueva', false, 'renombrar', false,
        'clave', 'cobro:mercado_pago', 'nombre', v_mp_qr.nombre, 'padre', v_saldos.codigo,
        'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
    elsif v_saldos.imputable then
      v_filas := v_filas || jsonb_build_array(jsonb_build_object(
        'codigo', v_saldos.codigo, 'cuenta_id', v_saldos.id, 'nueva', false, 'renombrar', false,
        'clave', 'cobro:mercado_pago', 'nombre', 'Mercado Pago QR y Point a acreditar', 'padre', v_saldos.codigo_padre,
        'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
    else
      v_cuenta := finperz_privado.cuenta_para_fila(p_libro, v_saldos.codigo, null, 'Mercado Pago QR y Point a acreditar', v_usados);
      v_filas := v_filas || jsonb_build_array(v_cuenta || jsonb_build_object(
        'clave', 'cobro:mercado_pago', 'nombre', 'Mercado Pago QR y Point a acreditar', 'padre', v_saldos.codigo,
        'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
    end if;
  end if;

  if v_sujeto.tipo_negocio is distinct from 'servicios' then
    select * into v_stock from public.stock_inicial where libro_id = p_libro;
    v_filas := v_filas || jsonb_build_array(jsonb_build_object(
      'codigo', v_mercaderias.codigo, 'cuenta_id', v_mercaderias.id, 'nueva', v_mercaderias.id is null, 'renombrar', false,
      'clave', 'stock', 'nombre', coalesce(v_mercaderias.nombre, 'Mercaderías e insumos'), 'padre', v_mercaderias.codigo_padre,
      'carga', 'fijo', 'lado', 'debe', 'uso_mixto', false,
      'stock_modo', v_stock.modo, 'fijo_centavos', coalesce(v_stock.total_centavos, 0)::text));
  end if;

  -- Cuenta particular de cada socio de una persona jurídica (bajo el rubro de socios, desde .50).
  for v_item in
    select x.id, x.orden, x.nombre from public.socios x join public.contribuyentes c on c.id = x.contribuyente_id
    where c.id = v_sujeto.contribuyente_id and c.tipo = 'persona_juridica' order by x.orden
  loop
    v_cuenta := finperz_privado.cuenta_por_codigo(p_libro, v_socios.codigo || '.' || lpad((49 + v_item.orden)::text, 2, '0'));
    v_filas := v_filas || jsonb_build_array(v_cuenta || jsonb_build_object(
      'clave', 'socio:' || v_item.orden, 'nombre', left('Cuenta particular – ' || v_item.nombre, 120), 'padre', v_socios.codigo,
      'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false, 'socio_id', v_item.id));
  end loop;

  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'tarjeta', v_tarjetas.codigo, null, v_usados);
  return v_filas || v_resultado.filas;
end;
$$;

-- 6c. abrir_libro (B2 y B4): solo la billetera Mercado Pago de la apertura se crea por el alta por tipo (par MP),
-- reutilizando la cuenta a acreditar de cobro:mercado_pago si el mapa ya la creó (sin duplicarla),
-- o creando el par MP atómico completo si no existe. Las demás billeteras (Ualá, MODO, etc.) no reciben tipo billetera_mp.
create or replace function finperz_privado.abrir_libro(p_libro uuid, p_datos jsonb, p_canal text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_sujeto public.sujetos;
  v_fecha date;
  v_stock public.stock_inicial;
  v_criterio text;
  v_condicion text;
  v_avisos text[];
  v_filas jsonb;
  v_fila jsonb;
  v_por_clave jsonb := '{}';
  v_importes jsonb := '{}';
  v_detalle jsonb := '{}';
  v_codigos text[];
  v_item record;
  v_tarjeta jsonb;
  v_lado text;
  v_formato text;
  v_importe numeric;
  v_deuda numeric;
  v_cuenta public.cuentas;
  v_padre public.cuentas;
  v_cuenta_id uuid;
  v_alta_mp jsonb;
  v_mp_acred public.cuentas;
  v_ids jsonb := '{}';
  v_asiento public.asientos;
  v_lineas jsonb := '[]';
  v_renglones jsonb := '[]';
  v_renglon jsonb;
  v_orden integer := 0;
  v_saldo numeric := 0;
  v_capital numeric;
  v_resultados numeric;
  v_falta numeric;
  v_cotizacion public.cotizaciones;
  v_pesos numeric;
  v_nuevas jsonb := '[]';
  v_renombradas jsonb := '[]';
  v_invitaciones jsonb;
  v_mp_acred_creada uuid := null;
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for update;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  select * into strict v_sujeto from public.sujetos where id = v_libro.sujeto_id;
  if v_sujeto.clase <> 'negocio' then
    raise sqlstate 'FZ409' using message = 'La apertura se arma en el libro de un negocio.';
  end if;
  if exists (select 1 from public.asientos where libro_id = p_libro) then
    raise sqlstate 'FZ409' using message = 'El libro ya está abierto.';
  end if;
  if not exists (select 1 from public.estructuras_negocio where sujeto_id = v_sujeto.id and estructura is not null)
    or not exists (select 1 from public.mapas_cobro where libro_id = p_libro) then
    raise sqlstate 'FZ409' using message = 'Antes de abrir el libro completá Tu estructura y Tu mapa.';
  end if;
  select * into v_stock from public.stock_inicial where libro_id = p_libro;
  if v_sujeto.tipo_negocio is distinct from 'servicios' and v_stock.libro_id is null then
    raise sqlstate 'FZ409' using message = 'Antes de abrir el libro completá Tu stock (o elegí cargarlo después).';
  end if;

  if jsonb_typeof(p_datos->'fecha_arranque') is distinct from 'string'
    or p_datos->>'fecha_arranque' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise sqlstate 'FZ400' using message = 'fecha_arranque: indicá la fecha en formato AAAA-MM-DD.';
  end if;
  v_fecha := (p_datos->>'fecha_arranque')::date;
  if p_datos ? 'confirma_condicion_desde_arranque'
    and jsonb_typeof(p_datos->'confirma_condicion_desde_arranque') is distinct from 'boolean' then
    raise sqlstate 'FZ400' using message = 'confirma_condicion_desde_arranque: va true o false.';
  end if;
  v_avisos := finperz_privado.fijar_fecha_arranque(p_libro, v_fecha,
    coalesce((p_datos->>'confirma_condicion_desde_arranque')::boolean, false));
  if v_stock.modo is not null and v_stock.modo <> 'despues' then
    v_criterio := finperz_privado.criterio_de_valuacion(v_sujeto.id, v_fecha);
    if v_criterio is null then
      raise sqlstate 'FZ409' using message = 'Completá tus datos fiscales: el stock se valúa según tu condición a la fecha de arranque.';
    end if;
    if v_criterio is distinct from v_stock.criterio_valuacion then
      select condicion into v_condicion from public.condiciones_fiscales
        where contribuyente_id = v_sujeto.contribuyente_id and desde <= v_fecha and (hasta is null or hasta > v_fecha);
      raise sqlstate 'FZ409' using message = format(
        'No se puede abrir el libro: el stock se valuó %s IVA y a la fecha de arranque (%s) eras %s. Fijá la fecha de arranque y volvé a guardar Tu stock.',
        case when v_stock.criterio_valuacion = 'ultimo_costo_con_iva' then 'con' else 'sin' end, to_char(v_fecha, 'DD/MM/YYYY'),
        case v_condicion when 'monotributo' then 'monotributista' else replace(v_condicion, '_', ' ') end);
    end if;
  end if;

  v_filas := finperz_privado.filas_de_apertura(p_libro);
  select jsonb_object_agg(f->>'clave', f), array_agg(f->>'codigo') into v_por_clave, v_codigos
    from jsonb_array_elements(v_filas) as f;

  if jsonb_typeof(coalesce(p_datos->'saldos', '[]')) <> 'array' or jsonb_typeof(coalesce(p_datos->'tarjetas', '[]')) <> 'array'
    or jsonb_typeof(coalesce(p_datos->'otras', '[]')) <> 'array' then
    raise sqlstate 'FZ400' using message = 'saldos, tarjetas y otras van como listas.';
  end if;
  for v_item in select e.valor, e.i - 1 as i from jsonb_array_elements(coalesce(p_datos->'saldos', '[]')) with ordinality e(valor, i) loop
    v_fila := v_por_clave->(v_item.valor->>'fila');
    if v_fila is null or v_fila->>'carga' <> 'saldo' then
      raise sqlstate 'FZ400' using message = format('saldos[%s].fila: no es una fila de tu apertura.', v_item.i);
    end if;
    if v_importes ? (v_fila->>'clave') then
      raise sqlstate 'FZ400' using message = format('saldos[%s].fila: está repetida.', v_item.i);
    end if;
    v_formato := '^[0-9]{1,18}$';
    if v_fila ? 'socio_id' then v_formato := '^-?[0-9]{1,18}$'; end if;
    if jsonb_typeof(v_item.valor->'centavos') is distinct from 'string' or v_item.valor->>'centavos' !~ v_formato then
      raise sqlstate 'FZ400' using message = format(case when v_fila ? 'socio_id'
        then 'saldos[%s].centavos: indicá centavos enteros (con signo menos si la sociedad le debe al socio).'
        else 'saldos[%s].centavos: indicá centavos enteros no negativos.' end, v_item.i);
    end if;
    v_importes := v_importes || jsonb_build_object(v_fila->>'clave', v_item.valor->>'centavos');
  end loop;

  for v_item in select e.valor, e.i - 1 as i from jsonb_array_elements(coalesce(p_datos->'tarjetas', '[]')) with ordinality e(valor, i) loop
    v_fila := v_por_clave->(v_item.valor->>'fila');
    if v_fila is null or v_fila->>'carga' <> 'tarjeta' then
      raise sqlstate 'FZ400' using message = format('tarjetas[%s].fila: no es una tarjeta de tu apertura.', v_item.i);
    end if;
    if v_importes ? (v_fila->>'clave') then
      raise sqlstate 'FZ400' using message = format('tarjetas[%s].fila: está repetida.', v_item.i);
    end if;
    if v_item.valor ? 'total_declarado_centavos' then
      if jsonb_typeof(v_item.valor->'total_declarado_centavos') is distinct from 'string'
        or v_item.valor->>'total_declarado_centavos' !~ '^[0-9]{1,18}$' then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s].total_declarado_centavos: indicá centavos enteros no negativos.', v_item.i);
      end if;
      if jsonb_typeof(v_item.valor->'motivo') is distinct from 'string' or length(btrim(v_item.valor->>'motivo')) not between 1 and 300 then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s].motivo: si cargás solo el total, contá por qué (hasta 300 caracteres).', v_item.i);
      end if;
      if v_item.valor ?| array['resumen_saldo_centavos', 'resumen_pagado', 'consumos_posteriores_centavos', 'cuotas'] then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s]: cargá el total con motivo o el detalle, no los dos.', v_item.i);
      end if;
      v_tarjeta := jsonb_build_object('total_declarado_centavos', v_item.valor->>'total_declarado_centavos',
        'motivo', btrim(v_item.valor->>'motivo'), 'cuotas', '[]'::jsonb);
    else
      if jsonb_typeof(v_item.valor->'resumen_saldo_centavos') is distinct from 'string'
        or v_item.valor->>'resumen_saldo_centavos' !~ '^[0-9]{1,18}$' then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s].resumen_saldo_centavos: indicá el saldo del último resumen cerrado en centavos.', v_item.i);
      end if;
      if jsonb_typeof(v_item.valor->'resumen_pagado') is distinct from 'boolean' then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s].resumen_pagado: indicá si el último resumen cerrado ya se pagó.', v_item.i);
      end if;
      if jsonb_typeof(coalesce(v_item.valor->'consumos_posteriores_centavos', '"0"')) <> 'string'
        or coalesce(v_item.valor->>'consumos_posteriores_centavos', '0') !~ '^[0-9]{1,18}$' then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s].consumos_posteriores_centavos: indicá centavos enteros no negativos.', v_item.i);
      end if;
      if not finperz_privado.cuotas_de_tarjeta_validas(coalesce(v_item.valor->'cuotas', '[]')) then
        raise sqlstate 'FZ400' using message = format(
          'tarjetas[%s].cuotas: hasta 100 compras, cada una con importe_cuota_centavos (mayor que cero) y faltan (de 1 a 120).', v_item.i);
      end if;
      v_tarjeta := jsonb_build_object('resumen_saldo_centavos', v_item.valor->>'resumen_saldo_centavos',
        'resumen_pagado', v_item.valor->'resumen_pagado',
        'consumos_posteriores_centavos', coalesce(v_item.valor->>'consumos_posteriores_centavos', '0'),
        'cuotas', coalesce(v_item.valor->'cuotas', '[]'));
    end if;
    begin
      v_deuda := finperz_privado.total_tarjeta_apertura((v_tarjeta->>'resumen_saldo_centavos')::bigint,
        (v_tarjeta->>'resumen_pagado')::boolean, (v_tarjeta->>'consumos_posteriores_centavos')::bigint,
        v_tarjeta->'cuotas', (v_tarjeta->>'total_declarado_centavos')::bigint);
    exception when numeric_value_out_of_range then
      raise sqlstate 'FZ400' using message = format('tarjetas[%s]: la deuda excede el máximo de 18 dígitos en centavos.', v_item.i);
    end;
    v_importes := v_importes || jsonb_build_object(v_fila->>'clave', v_deuda::text);
    v_detalle := v_detalle || jsonb_build_object(v_fila->>'clave', v_tarjeta);
  end loop;
  if v_por_clave ? 'stock' then
    v_importes := v_importes || jsonb_build_object('stock', v_por_clave->'stock'->>'fijo_centavos');
  end if;

  for v_fila in select f from jsonb_array_elements(v_filas) f loop
    if (v_fila->>'nueva')::boolean then
      if (v_fila->>'clave' like 'cobro:%' and v_fila->>'clave' <> 'cobro:mercado_pago') or v_fila->>'clave' in ('caja', 'stock') then
        raise sqlstate 'FZ409' using message = format('Falta la cuenta %s: volvé a guardar Tu mapa.', v_fila->>'codigo');
      end if;
      select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_fila->>'padre';
      if not found then
        raise sqlstate 'FZ409' using message = format('Falta el rubro %s en el plan del libro.', v_fila->>'padre');
      end if;
      if v_fila->>'clave' like 'billetera:%' and lower(btrim(v_fila->>'nombre')) = 'mercado pago' then
        v_mp_acred := null;
        if v_por_clave ? 'cobro:mercado_pago' and nullif(v_por_clave->'cobro:mercado_pago'->>'cuenta_id', '') is not null then
          select c.* into v_mp_acred from public.cuentas c
          where c.id = (v_por_clave->'cobro:mercado_pago'->>'cuenta_id')::uuid
            and c.libro_id = p_libro and c.tipo_cuenta = 'pasarela_cobro'
            and c.activa and c.imputable and c.moneda = v_libro.moneda_base
            and not exists (
              select 1 from public.billeteras_mp b
              where b.libro_id = p_libro
                and (b.cuenta_acreditar_id = c.id or b.cuenta_disponible_id = c.id)
            );
        end if;
        if v_mp_acred.id is not null then
          v_alta_mp := finperz_privado.crear_cuenta_por_tipo(
            p_libro, 'billetera_mp', v_fila->>'nombre', 'ARS', false
          );
          v_cuenta_id := (v_alta_mp->>'id')::uuid;
          if not exists (
            select 1 from public.billeteras_mp
            where libro_id = p_libro and nombre_normalizado = lower(left(btrim(v_fila->>'nombre'), 80))
          ) then
            perform finperz_privado.configurar_billetera_mp(p_libro, jsonb_build_object(
              'nombre', left(btrim(v_fila->>'nombre'), 80),
              'cuenta_acreditar_id', v_mp_acred.id,
              'cuenta_disponible_id', v_cuenta_id
            ));
          end if;
          v_nuevas := v_nuevas || jsonb_build_array(jsonb_build_object(
            'codigo', v_alta_mp->>'codigo', 'nombre', v_alta_mp->>'nombre',
            'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false
          ));
        else
          v_alta_mp := finperz_privado.crear_cuenta_por_tipo(
            p_libro, 'billetera_mp', left(btrim(v_fila->>'nombre'), 80), 'ARS', true
          );
          v_cuenta_id := (v_alta_mp->'cuenta_disponible'->>'id')::uuid;
          v_mp_acred_creada := (v_alta_mp->'cuenta_acreditar'->>'id')::uuid;
          v_nuevas := v_nuevas || jsonb_build_array(
            jsonb_build_object(
              'codigo', v_alta_mp->'cuenta_disponible'->>'codigo',
              'nombre', v_alta_mp->'cuenta_disponible'->>'nombre',
              'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false
            ),
            jsonb_build_object(
              'codigo', v_alta_mp->'cuenta_acreditar'->>'codigo',
              'nombre', v_alta_mp->'cuenta_acreditar'->>'nombre',
              'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false
            )
          );
        end if;
      elsif v_fila->>'clave' = 'cobro:mercado_pago' then
        if v_mp_acred_creada is not null then
          v_cuenta_id := v_mp_acred_creada;
        else
          v_alta_mp := finperz_privado.crear_cuenta_por_tipo(
            p_libro, 'pasarela_cobro', v_fila->>'nombre', 'ARS', false
          );
          v_cuenta_id := (v_alta_mp->>'id')::uuid;
          v_nuevas := v_nuevas || jsonb_build_array(jsonb_build_object(
            'codigo', v_alta_mp->>'codigo', 'nombre', v_alta_mp->>'nombre',
            'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false
          ));
        end if;
      else
        insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, socio_id)
        values (p_libro, v_padre.id, v_fila->>'codigo', v_fila->>'nombre', v_padre.tipo, v_padre.naturaleza, 'ARS',
          (v_fila->>'socio_id')::uuid)
        returning id into v_cuenta_id;
        v_nuevas := v_nuevas || jsonb_build_array(jsonb_build_object('codigo', v_fila->>'codigo', 'nombre', v_fila->>'nombre',
          'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false));
      end if;
    else
      v_cuenta_id := (v_fila->>'cuenta_id')::uuid;
      select * into v_cuenta from public.cuentas where id = v_cuenta_id;
      if not v_cuenta.imputable or not v_cuenta.activa or v_cuenta.moneda <> 'ARS' then
        raise sqlstate 'FZ409' using message = format('Revisá la cuenta %s: tiene que estar activa, ser imputable y estar en ARS.', v_cuenta.codigo);
      end if;
      if v_fila ? 'socio_id' and v_cuenta.socio_id is distinct from (v_fila->>'socio_id')::uuid then
        raise sqlstate 'FZ409' using message = format('La cuenta %s ya existe y no es la cuenta particular de ese socio.', v_cuenta.codigo);
      end if;
      if (v_fila->>'renombrar')::boolean then
        update public.cuentas set nombre = v_fila->>'nombre' where id = v_cuenta_id;
        v_renombradas := v_renombradas || jsonb_build_array(jsonb_build_object(
          'codigo', v_cuenta.codigo, 'antes', v_cuenta.nombre, 'ahora', v_fila->>'nombre'));
      end if;
    end if;
    v_ids := v_ids || jsonb_build_object(v_fila->>'clave', v_cuenta_id);

    v_importe := coalesce((v_importes->>(v_fila->>'clave'))::numeric, 0);
    if v_importe <> 0 then
      v_lado := case when (v_importe > 0) = (v_fila->>'lado' = 'debe') then 'debe' else 'haber' end;
      v_importe := abs(v_importe);
      v_orden := v_orden + 1;
      v_saldo := v_saldo + case when v_lado = 'debe' then v_importe else -v_importe end;
      v_renglones := v_renglones || jsonb_build_array(jsonb_build_object('orden', v_orden, 'cuenta_id', v_cuenta_id,
        'lado', v_lado, 'pesos', v_importe::text));
      v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('fila', v_fila->>'clave', 'codigo', v_fila->>'codigo',
        'nombre', v_fila->>'nombre', v_lado || '_centavos', v_importe::text, 'moneda', 'ARS', 'uso_mixto', v_fila->'uso_mixto')
        || case when v_detalle ? (v_fila->>'clave') then jsonb_build_object('detalle', v_detalle->(v_fila->>'clave')) else '{}' end);
    end if;
  end loop;

  for v_item in select e.valor, e.i - 1 as i from jsonb_array_elements(coalesce(p_datos->'otras', '[]')) with ordinality e(valor, i) loop
    select * into v_cuenta from public.cuentas where libro_id = p_libro and codigo = v_item.valor->>'cuenta_codigo'
      and imputable and activa and tipo in ('activo', 'pasivo') and rol is distinct from 'mercaderias';
    if not found or v_cuenta.codigo = any(v_codigos) then
      raise sqlstate 'FZ400' using message = format(
        'otras[%s].cuenta_codigo: elegí una cuenta imputable de activo o pasivo que no esté entre las filas de la apertura.', v_item.i);
    end if;
    if exists (select 1 from jsonb_array_elements(v_lineas) l where l->>'codigo' = v_cuenta.codigo) then
      raise sqlstate 'FZ400' using message = format('otras[%s].cuenta_codigo: está repetida.', v_item.i);
    end if;
    if jsonb_typeof(v_item.valor->'centavos') is distinct from 'string' or v_item.valor->>'centavos' !~ '^[0-9]{1,18}$' then
      raise sqlstate 'FZ400' using message = format('otras[%s].centavos: indicá centavos enteros no negativos.', v_item.i);
    end if;
    v_importe := (v_item.valor->>'centavos')::numeric;
    continue when v_importe = 0;
    v_cotizacion := null;
    v_pesos := v_importe;
    if v_cuenta.moneda <> v_libro.moneda_base then
      select * into v_cotizacion from public.cotizaciones
        where sujeto_id = v_sujeto.id and moneda_origen = v_cuenta.moneda and moneda_destino = v_libro.moneda_base
          and tipo = 'BNA vendedor' and fecha <= v_fecha - 1 and fecha >= v_fecha - 7
        order by fecha desc, id desc limit 1;
      if not found then
        raise sqlstate 'FZ409' using message = format(
          'Falta la cotización BNA vendedor para la cuenta %s en %s: no hay ninguna entre el %s y el %s (los 7 días antes del arranque). Cargala automática o manual y volvé a abrir el libro.',
          v_cuenta.codigo, v_cuenta.moneda, to_char(v_fecha - 7, 'DD/MM/YYYY'), to_char(v_fecha - 1, 'DD/MM/YYYY'));
      end if;
      v_avisos := array_append(v_avisos, format('La cuenta %s se convirtió con la cotización BNA vendedor del %s %s (%s).',
        v_cuenta.codigo, (array['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'])[extract(isodow from v_cotizacion.fecha)],
        to_char(v_cotizacion.fecha, 'DD/MM/YYYY'), v_cotizacion.fuente));
      v_pesos := round(v_importe * v_cotizacion.valor_millonesimas / 1000000);
    end if;
    v_orden := v_orden + 1;
    v_saldo := v_saldo + case when v_cuenta.naturaleza = 'deudora' then v_pesos else -v_pesos end;
    v_renglones := v_renglones || jsonb_build_array(jsonb_build_object('orden', v_orden, 'cuenta_id', v_cuenta.id,
      'lado', case when v_cuenta.naturaleza = 'deudora' then 'debe' else 'haber' end, 'pesos', v_pesos::text,
      'moneda', v_cuenta.moneda, 'original', case when v_cotizacion.id is not null then v_importe::text end,
      'cotizacion_id', v_cotizacion.id, 'cotizacion', v_cotizacion.valor_millonesimas));
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('fila', 'otra', 'codigo', v_cuenta.codigo, 'nombre', v_cuenta.nombre,
      case when v_cuenta.naturaleza = 'deudora' then 'debe_centavos' else 'haber_centavos' end, v_pesos::text,
      'moneda', v_cuenta.moneda) || case when v_cotizacion.id is null then '{}' else jsonb_build_object(
        'importe_original_centavos', v_importe::text, 'cotizacion', jsonb_build_object('id', v_cotizacion.id::text,
          'fecha', v_cotizacion.fecha, 'tipo', v_cotizacion.tipo, 'fuente', v_cotizacion.fuente, 'origen', v_cotizacion.origen,
          'valor_millonesimas', v_cotizacion.valor_millonesimas::text)) end);
  end loop;

  if v_orden = 0 then
    raise sqlstate 'FZ400' using message = 'Cargá al menos un saldo para abrir el libro.';
  end if;

  if p_datos ? 'resultados_anteriores' then
    if jsonb_typeof(p_datos->'resultados_anteriores') is distinct from 'object'
      or coalesce(p_datos->'resultados_anteriores'->>'capital_centavos', '') !~ '^-?[0-9]{1,18}$'
      or coalesce(p_datos->'resultados_anteriores'->>'resultados_centavos', '') !~ '^-?[0-9]{1,18}$'
      or jsonb_typeof(p_datos->'resultados_anteriores'->'capital_centavos') <> 'string'
      or jsonb_typeof(p_datos->'resultados_anteriores'->'resultados_centavos') <> 'string' then
      raise sqlstate 'FZ400' using message = 'resultados_anteriores: indicá capital_centavos y resultados_centavos en centavos enteros.';
    end if;
    v_capital := (p_datos->'resultados_anteriores'->>'capital_centavos')::numeric;
    v_resultados := (p_datos->'resultados_anteriores'->>'resultados_centavos')::numeric;
    v_falta := v_saldo - v_capital - v_resultados;
    if v_falta <> 0 then
      raise sqlstate 'FZ400' using message = format('La apertura no cuadra por %s. %s',
        finperz_privado.pesos_texto(abs(v_falta)),
        case when v_falta > 0
          then format('Al haber le falta: lo que asignaste entre Capital y Resultados es menor que la diferencia. Sumá %s a alguna de las dos.',
            finperz_privado.pesos_texto(v_falta))
          else format('Al haber le sobra: lo que asignaste entre Capital y Resultados es mayor que la diferencia. Restá %s a alguna de las dos.',
            finperz_privado.pesos_texto(-v_falta)) end);
    end if;
  else
    v_capital := v_saldo;
    v_resultados := 0;
  end if;

  for v_item in select * from (values ('capital', 'capital', v_capital), ('resultados_acumulados', 'resultados', v_resultados)) as x(rol, fila, importe) where x.importe <> 0 loop
    v_cuenta := finperz_privado.cuenta_por_rol(p_libro, v_item.rol);
    if v_cuenta.id is null or not v_cuenta.imputable or not v_cuenta.activa or v_cuenta.tipo <> 'patrimonio' or v_cuenta.moneda <> 'ARS' then
      raise sqlstate 'FZ409' using message = format('Falta la cuenta de %s activa en ARS en el plan del libro.', v_item.fila);
    end if;
    v_orden := v_orden + 1;
    v_renglones := v_renglones || jsonb_build_array(jsonb_build_object('orden', v_orden, 'cuenta_id', v_cuenta.id,
      'lado', case when v_item.importe > 0 then 'haber' else 'debe' end, 'pesos', abs(v_item.importe)::text));
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('fila', v_item.fila,
      'codigo', v_cuenta.codigo, 'nombre', v_cuenta.nombre,
      case when v_item.importe > 0 then 'haber_centavos' else 'debe_centavos' end, abs(v_item.importe)::text, 'moneda', 'ARS'));
  end loop;

  insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
  values (p_libro, v_fecha, 'apertura', 'Apertura del libro', auth.uid(), 'persona', p_canal)
  returning * into v_asiento;
  for v_renglon in select r from jsonb_array_elements(v_renglones) r loop
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
    values (v_asiento.id, (v_renglon->>'orden')::integer, (v_renglon->>'cuenta_id')::uuid,
      case when v_renglon->>'lado' = 'debe' then (v_renglon->>'pesos')::bigint else 0 end,
      case when v_renglon->>'lado' = 'haber' then (v_renglon->>'pesos')::bigint else 0 end,
      coalesce(v_renglon->>'moneda', 'ARS'), (v_renglon->>'original')::bigint,
      (v_renglon->>'cotizacion_id')::bigint, (v_renglon->>'cotizacion')::bigint);
  end loop;

  update public.cuentas_uso_mixto u set cuenta_id = (v_ids->>(f->>'clave'))::uuid
    from jsonb_array_elements(v_filas) f
    where u.sujeto_id = v_sujeto.id and (f->>'clave') = u.tipo || ':' || (f->>'nombre')
      and lower(btrim(u.nombre)) = lower(f->>'nombre');

  insert into public.aperturas (libro_id, asiento_id, fecha_arranque, lineas, abierta_por)
  values (p_libro, v_asiento.id, v_fecha, v_lineas, auth.uid());
  insert into public.aperturas_tarjeta (libro_id, cuenta_id, resumen_saldo_centavos, resumen_pagado,
    consumos_posteriores_centavos, cuotas, total_declarado_centavos, motivo)
  select p_libro, (v_ids->>d.clave)::uuid, (d.t->>'resumen_saldo_centavos')::bigint, (d.t->>'resumen_pagado')::boolean,
    (d.t->>'consumos_posteriores_centavos')::bigint, d.t->'cuotas', (d.t->>'total_declarado_centavos')::bigint, d.t->>'motivo'
  from jsonb_each(v_detalle) d(clave, t);
  v_invitaciones := finperz_privado.emitir_invitaciones(v_sujeto.id);

  perform finperz_privado.auditar(v_sujeto.id, 'abrir_libro', jsonb_build_object('libro_id', p_libro,
    'asiento_id', v_asiento.id, 'fecha_arranque', v_fecha, 'cuentas_nuevas', v_nuevas, 'cuentas_renombradas', v_renombradas));
  return jsonb_build_object('libro_id', p_libro, 'fecha_arranque', v_fecha, 'asiento_id', v_asiento.id,
    'numero', v_asiento.numero, 'lineas', v_lineas, 'cuentas_nuevas', v_nuevas, 'cuentas_renombradas', v_renombradas,
    'invitaciones_emitidas', v_invitaciones->'emitidas', 'avisos', to_jsonb(v_avisos));
end;
$$;

-- 7. Consulta de tipos activos de R1 con próximos códigos libres para la vista previa de alta.
create or replace function public.listar_tipos_cuenta(p_libro uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_resultado jsonb := '[]'::jsonb;
  v_tipo record;
  v_padre public.cuentas;
  v_padre_sec public.cuentas;
  v_cod_prim text;
  v_cod_sec text;
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;

  for v_tipo in select * from public.tipos_cuenta where activo order by orden loop
    v_padre := finperz_privado.cuenta_por_rol(p_libro, v_tipo.rubro_rol);
    v_cod_prim := case when v_padre.id is not null then finperz_privado.siguiente_codigo(v_padre) else null end;
    v_cod_sec := null;
    if v_tipo.admite_par_cobro and v_tipo.rubro_secundario_rol is not null then
      v_padre_sec := finperz_privado.cuenta_por_rol(p_libro, v_tipo.rubro_secundario_rol);
      v_cod_sec := case when v_padre_sec.id is not null then finperz_privado.siguiente_codigo(v_padre_sec) else null end;
    end if;
    v_resultado := v_resultado || jsonb_build_array(jsonb_build_object(
      'codigo', v_tipo.codigo,
      'nombre', v_tipo.nombre,
      'modulo', v_tipo.modulo,
      'admite_par_cobro', v_tipo.admite_par_cobro,
      'siguiente_codigo', v_cod_prim,
      'siguiente_codigo_secundario', v_cod_sec
    ));
  end loop;
  return v_resultado;
end;
$$;

-- 8. Actualizar ejecutar_comando para despachar crear_cuenta por tipo o por padre,
-- conservando exactamente todos los comandos vigentes de main.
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
revoke all on function public.listar_tipos_cuenta(uuid) from public, anon, authenticated, service_role;
grant execute on function public.listar_tipos_cuenta(uuid) to authenticated;

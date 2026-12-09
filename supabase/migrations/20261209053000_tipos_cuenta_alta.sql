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

-- 5c. guardar_mapa_cobro (#103 + M1): en el respaldo sin billetera toma solo cuentas tipo pasarela_cobro
-- y al crear la cuenta de MP QR le asigna tipo_cuenta = 'pasarela_cobro'.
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
          and tipo_cuenta = 'pasarela_cobro'
        order by codigo limit 1;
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

  perform finperz_privado.auditar(v_libro.sujeto_id, 'guardar_mapa_cobro', jsonb_build_object('libro_id', p_libro));
  return jsonb_build_object('libro_id', p_libro, 'caminos', finperz_privado.caminos_mapa_cobro(p_libro));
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

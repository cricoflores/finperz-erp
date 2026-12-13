-- R1b (#92): Mis finanzas mínima.
-- Plan base personal separado (columna plan en plan_base), tipos de cuenta activos por clase,
-- libro personal por sujeto (reusando cuestionario R0), presupuestos mensuales sin arrastre,
-- propuestas personales (chat + retiros espejo iniciados por contador) y operaciones vinculadas
-- persona-negocio (aporte, retiro ganancia/devolución y préstamos en unipersonal).

-- 1. Columna negocio_id en cuentas (vínculo de espejo) y operacion_id en asientos.
-- Nota: public.sujetos ya tiene clase ('negocio' | 'personal') y titular_id desde 20261204120000_cuestionario_entrada.sql.
alter table public.cuentas
  add column negocio_id uuid references public.sujetos(id);

create unique index cuentas_personal_negocio_rol_unico
  on public.cuentas (libro_id, padre_id, negocio_id)
  where negocio_id is not null;

alter table public.asientos
  add column operacion_id uuid;

create index asientos_por_operacion on public.asientos (operacion_id) where operacion_id is not null;

-- Permite fijar operacion_id únicamente una vez y dentro de la misma transacción que creó el asiento (G1 intacta).
create or replace function finperz_privado.proteger_asiento_inmutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE'
     and old.transaccion = pg_current_xact_id()
     and old.operacion_id is null
     and new.operacion_id is not null
     and (new.id, new.libro_id, new.numero, new.fecha, new.tipo, new.motivo, new.revierte_a,
          new.registrado_por, new.actor_tipo, new.canal, new.aprobado_por, new.registrado_en, new.transaccion)
         is not distinct from
         (old.id, old.libro_id, old.numero, old.fecha, old.tipo, old.motivo, old.revierte_a,
          old.registrado_por, old.actor_tipo, old.canal, old.aprobado_por, old.registrado_en, old.transaccion) then
    return new;
  end if;
  raise restrict_violation using constraint = 'asientos_inmutables',
    message = 'Un asiento registrado no se edita ni se borra. Para corregirlo, registrá su reversa.';
end;
$$;

drop trigger asientos_inmutables on public.asientos;
create trigger asientos_inmutables before update or delete on public.asientos
  for each row execute function finperz_privado.proteger_asiento_inmutable();

-- 2. Columna plan ('negocio' | 'personal') en finperz_privado.plan_base con clave (plan, codigo).
alter table finperz_privado.plan_base
  add column plan text not null default 'negocio' check (plan in ('negocio', 'personal'));

alter table finperz_privado.plan_base
  drop constraint plan_base_padre_fkey,
  drop constraint plan_base_pkey,
  add constraint plan_base_pkey primary key (plan, codigo),
  add constraint plan_base_padre_fkey foreign key (plan, padre) references finperz_privado.plan_base (plan, codigo);

-- Rol para Deudas con socios en el plan del negocio (2.1.06.03) para préstamos en unipersonal.
update finperz_privado.plan_base
set rol = 'deudas_socios'
where plan = 'negocio' and codigo = '2.1.06.03';

-- Plan base personal reducido (propuesta del Arquitecto #92, comentarios 7533687313 y 7534479365).
-- Mismo código, mismo rubro del 1 al 3; 4 y 5 propios del plan personal.
insert into finperz_privado.plan_base (
  plan, codigo, nombre, padre, tipo, naturaleza, moneda, subcuentas, semilla, canal, rol, es_iva, digitos_propias
)
select
  'personal',
  modelo.codigo,
  modelo.nombre,
  nullif(regexp_replace(modelo.codigo, '\.?[0-9]+$', ''), ''),
  rubro.tipo,
  coalesce(modelo.naturaleza, rubro.naturaleza),
  modelo.moneda,
  modelo.subcuentas,
  modelo.semilla,
  null::text,
  modelo.rol,
  false,
  2
from (values
  -- 1 ACTIVO
  ('1',           'ACTIVO',                      null::text, null::text, 'rubro',    true, null::text),
  ('1.1',         'Activo corriente',            null,       null,       'rubro',    true, null),
  ('1.1.01',      'Disponibilidades',            null,       null,       'rubro',    true, null),
  ('1.1.01.01',   'Efectivo',                    null,       null,       'no',       true, 'efectivo_personal'),
  ('1.1.01.02',   'Efectivo en otras monedas',   null,       null,       'opcional', true, null),
  ('1.1.01.03',   'Bancos y billeteras',         null,       null,       'opcional', true, 'bancos_billeteras_personal'),
  ('1.1.02',      'Inversiones de corto plazo',  null,       null,       'opcional', true, 'inversiones_corto_plazo'),
  ('1.1.04',      'Préstamos a mis negocios',    null,       null,       'opcional', true, 'prestamos_a_negocios'),
  ('1.2',         'Activo no corriente',         null,       null,       'rubro',    true, null),
  ('1.2.03',      'Inversiones de largo plazo',  null,       null,       'opcional', true, 'inversiones_largo_plazo'),
  ('1.2.06',      'Inversión en mis negocios',   null,       null,       'opcional', true, 'inversion_negocios'),
  -- 2 PASIVO
  ('2',           'PASIVO',                      null,       null,       'rubro',    true, null),
  ('2.1',         'Pasivo corriente',            null,       null,       'rubro',    true, null),
  ('2.1.02',      'Tarjetas de crédito',         null,       null,       'opcional', true, 'tarjetas_credito_personal'),
  ('2.1.05',      'Préstamos de corto plazo',    null,       null,       'opcional', true, 'prestamos_corto_plazo'),
  ('2.1.06',      'Otras deudas',                null,       null,       'rubro',    true, null),
  ('2.1.06.03',   'Deudas con mis negocios',     null,       null,       'opcional', true, 'deudas_con_negocios'),
  ('2.2',         'Pasivo no corriente',         null,       null,       'rubro',    true, null),
  ('2.2.01',      'Préstamos de largo plazo',    null,       null,       'opcional', true, 'prestamos_largo_plazo'),
  -- 3 PATRIMONIO NETO
  ('3',           'PATRIMONIO NETO',             null,       null,       'rubro',    true, null),
  ('3.1',         'Capital',                     null,       null,       'rubro',    true, null),
  ('3.1.01',      'Patrimonio inicial',          null,       null,       'no',       true, 'patrimonio_inicial'),
  ('3.2',         'Resultados',                  null,       null,       'rubro',    true, null),
  ('3.2.01',      'Resultados acumulados',       null,       null,       'no',       true, 'resultados_acumulados_personal'),
  ('3.2.02',      'Resultado del ejercicio',     null,       null,       'no',       true, 'resultado_ejercicio_personal'),
  -- 4 INGRESOS
  ('4',           'INGRESOS',                    null,       null,       'rubro',    true, null),
  ('4.1',         'Ingresos personales',         null,       null,       'rubro',    true, 'ingresos_personales'),
  ('4.1.01',      'Sueldo',                      null,       null,       'no',       true, 'ing_sueldo'),
  ('4.1.02',      'Honorarios y trabajos',       null,       null,       'no',       true, 'ing_honorarios'),
  ('4.1.03',      'Alquileres cobrados',         null,       null,       'no',       true, 'ing_alquileres'),
  ('4.1.04',      'Otros ingresos',              null,       null,       'no',       true, 'ing_otros'),
  ('4.1.05',      'Ganancias de mis negocios',   null,       null,       'no',       true, 'ganancias_negocios'),
  ('4.2',         'Otros ingresos',              null,       null,       'rubro',    true, null),
  ('4.2.01',      'Intereses y rendimientos',    null,       null,       'no',       true, 'ing_intereses'),
  -- 5 EGRESOS
  ('5',           'EGRESOS',                     null,       null,       'rubro',    true, null),
  ('5.1',         'Gastos personales',           null,       null,       'rubro',    true, 'gastos_personales'),
  ('5.1.01',      'Súper y almacén',             null,       null,       'no',       true, null),
  ('5.1.02',      'Vivienda',                    null,       null,       'no',       true, null),
  ('5.1.03',      'Servicios',                   null,       null,       'no',       true, null),
  ('5.1.04',      'Hogar',                       null,       null,       'no',       true, null),
  ('5.1.05',      'Transporte',                  null,       null,       'no',       true, null),
  ('5.1.06',      'Salud',                       null,       null,       'no',       true, null),
  ('5.1.07',      'Educación',                   null,       null,       'no',       true, null),
  ('5.1.08',      'Salidas',                     null,       null,       'no',       true, null),
  ('5.1.09',      'Ropa y cuidado personal',     null,       null,       'no',       true, null),
  ('5.1.10',      'Impuestos y tasas',           null,       null,       'no',       true, null),
  ('5.1.11',      'Otros gastos',                null,       null,       'no',       true, null),
  ('5.2',         'Gastos financieros',          null,       null,       'rubro',    true, null),
  ('5.2.01',      'Intereses y comisiones',      null,       null,       'no',       true, null),
  ('5.2.02',      'Gastos bancarios',            null,       null,       'no',       true, null),
  ('5.2.03',      'Diferencia de cambio',        null,       null,       'no',       true, null)
) as modelo(codigo, nombre, naturaleza, moneda, subcuentas, semilla, rol)
join (values
  ('1', 'activo',     'deudora'),
  ('2', 'pasivo',     'acreedora'),
  ('3', 'patrimonio', 'acreedora'),
  ('4', 'ingreso',    'acreedora'),
  ('5', 'egreso',     'deudora')
) as rubro(prefijo, tipo, naturaleza) on rubro.prefijo = left(modelo.codigo, 1);

-- 3. Tipos de cuenta activos por clase (negocio / personal) y tipos nuevos personales.
alter table public.tipos_cuenta
  add column disponible_negocio boolean not null default true,
  add column activo_personal boolean not null default false,
  add column rubro_personal_rol text references finperz_privado.plan_base(rol),
  add column rubro_personal_secundario_rol text references finperz_privado.plan_base(rol);

update public.tipos_cuenta set
  activo_personal = true,
  rubro_personal_rol = 'bancos_billeteras_personal'
where codigo = 'bancos';

update public.tipos_cuenta set
  activo_personal = true,
  rubro_personal_rol = 'tarjetas_credito_personal'
where codigo = 'tarjetas_credito';

update public.tipos_cuenta set
  activo_personal = true,
  rubro_personal_rol = 'inversiones_corto_plazo',
  rubro_personal_secundario_rol = 'inversiones_largo_plazo'
where codigo = 'inversiones';

insert into public.tipos_cuenta (
  codigo, nombre, modulo, rubro_rol, rubro_secundario_rol,
  rubro_codigo, rubro_secundario_codigo, ronda, activo, requiere_plazo, admite_par_cobro, orden,
  disponible_negocio, activo_personal, rubro_personal_rol, rubro_personal_secundario_rol
) values
  ('billetera_personal', 'Billetera personal', 'Billeteras', null, null,
   '1.1.01.03', null, 'R1', false, false, false, 12,
   false, true, 'bancos_billeteras_personal', null),
  ('prestamo_personal', 'Préstamo personal', 'Préstamos', null, null,
   '2.1.05', '2.2.01', 'R1', false, true, false, 13,
   false, true, 'prestamos_corto_plazo', 'prestamos_largo_plazo');

-- 4. Funciones de plan base adaptadas a plan ('negocio' | 'personal').
create or replace function finperz_privado.plan_de_libro(p_libro uuid)
returns text language sql stable set search_path = '' as $$
  select case when l.nombre = 'Personal' then 'personal' else 'negocio' end
  from public.libros l
  where l.id = p_libro;
$$;

create or replace function finperz_privado.clasificar_cuenta_nueva()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_plan_libro text := coalesce(finperz_privado.plan_de_libro(new.libro_id), 'negocio');
  v_plan finperz_privado.plan_base;
  v_padre public.cuentas;
  v_tipo public.tipos_cuenta;
begin
  select * into v_plan from finperz_privado.plan_base
  where plan = v_plan_libro and codigo = new.codigo;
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
    if v_plan_libro = 'personal' then
      if not found or not v_tipo.activo_personal then
        raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_inactivo',
          message = format('El tipo de cuenta «%s» no corresponde a Mis finanzas.', coalesce(v_tipo.nombre, new.tipo_cuenta));
      end if;
      if new.padre_id is null or not (
        finperz_privado.pertenece_a_rubro(new.padre_id, new.libro_id, v_tipo.rubro_personal_rol)
        or (v_tipo.rubro_personal_secundario_rol is not null
            and finperz_privado.pertenece_a_rubro(new.padre_id, new.libro_id, v_tipo.rubro_personal_secundario_rol))
      ) then
        raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_en_su_rubro',
          message = format('Una cuenta de tipo «%s» tiene que colgar de su rubro.', v_tipo.nombre);
      end if;
    else
      if not found or not v_tipo.activo then
        raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_inactivo',
          message = format('El tipo de cuenta «%s» todavía no está habilitado.', coalesce(v_tipo.nombre, new.tipo_cuenta));
      end if;
      if new.padre_id is null or not finperz_privado.pertenece_a_rubro(new.padre_id, new.libro_id, v_tipo.rubro_rol) then
        raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_en_su_rubro',
          message = format('Una cuenta de tipo «%s» tiene que colgar de su rubro.', v_tipo.nombre);
      end if;
    end if;
  end if;
  return new;
end;
$$;

create or replace function finperz_privado.siguiente_codigo(p_padre public.cuentas)
returns text language plpgsql stable set search_path = '' as $$
declare
  v_plan_libro text := coalesce(finperz_privado.plan_de_libro(p_padre.libro_id), 'negocio');
  v_digitos smallint;
  v_max integer;
  v_numero integer;
begin
  select coalesce(pb.digitos_propias, 2) into v_digitos
  from (select 1) x
  left join finperz_privado.plan_base pb on pb.plan = v_plan_libro and pb.rol = p_padre.rol;
  v_max := case when v_digitos = 3 then 999 else 99 end;

  select greatest(coalesce(max(split_part(substr(x.codigo, length(p_padre.codigo) + 2), '.', 1)::integer), 49), 49) + 1
    into v_numero
  from (
    select codigo from public.cuentas where libro_id = p_padre.libro_id and padre_id = p_padre.id
    union all
    select codigo from finperz_privado.plan_base where plan = v_plan_libro and padre = p_padre.codigo
  ) x
  where substr(x.codigo, length(p_padre.codigo) + 2) ~ '^[0-9]{1,3}$';

  if v_numero > v_max then
    raise sqlstate 'FZ409' using message = format('No quedan códigos libres bajo %s.', p_padre.codigo);
  end if;
  return p_padre.codigo || '.' || lpad(v_numero::text, v_digitos, '0');
end;
$$;

create or replace function finperz_privado.cargar_plan_gastronomia(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_es_monotributo boolean := false;
  v_cuenta finperz_privado.plan_base;
  v_padre public.cuentas;
begin
  select sujeto_id into v_sujeto from public.libros
  where id = p_libro and public.es_dueno(sujeto_id) for update;
  if not found then raise insufficient_privilege; end if;
  if exists (select 1 from public.cuentas where libro_id = p_libro) then
    raise unique_violation using message = 'El libro ya tiene un plan de cuentas.';
  end if;

  select exists (
    select 1
    from public.sujetos s
    join public.condiciones_fiscales cf on cf.contribuyente_id = s.contribuyente_id
    where s.id = v_sujeto and cf.hasta is null and cf.condicion = 'monotributo'
  ) into v_es_monotributo;

  for v_cuenta in
    select * from finperz_privado.plan_base where plan = 'negocio' and semilla order by codigo
  loop
    v_padre := null;
    select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_cuenta.padre;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
    values (
      p_libro,
      v_padre.id,
      v_cuenta.codigo,
      v_cuenta.nombre,
      v_cuenta.tipo,
      v_cuenta.naturaleza,
      case when v_padre.id is not null then coalesce(v_cuenta.moneda, 'ARS') end,
      not (v_cuenta.es_iva and v_es_monotributo)
    );
  end loop;

  perform finperz_privado.auditar(v_sujeto, 'cargar_plan_gastronomia', jsonb_build_object('libro_id', p_libro));
end;
$$;

create or replace function finperz_privado.cargar_plan_personal(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_cuenta finperz_privado.plan_base;
  v_padre public.cuentas;
begin
  select * into v_libro from public.libros
  where id = p_libro and nombre = 'Personal' and public.es_dueno(sujeto_id) for update;
  if not found then raise insufficient_privilege; end if;
  if exists (select 1 from public.cuentas where libro_id = p_libro) then
    raise unique_violation using message = 'El libro personal ya tiene un plan de cuentas.';
  end if;

  for v_cuenta in
    select * from finperz_privado.plan_base where plan = 'personal' and semilla order by codigo
  loop
    v_padre := null;
    select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_cuenta.padre;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
    values (
      p_libro,
      v_padre.id,
      v_cuenta.codigo,
      v_cuenta.nombre,
      v_cuenta.tipo,
      v_cuenta.naturaleza,
      case when v_padre.id is not null then coalesce(v_cuenta.moneda, 'ARS') end,
      true
    );
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'cargar_plan_personal', jsonb_build_object('libro_id', p_libro));
end;
$$;

-- Actualizar crear_cuenta_por_tipo para soportar libro Personal (con plazo corto/largo) sin tocar el flujo de Negocio.
create or replace function finperz_privado.crear_cuenta_personal_por_tipo(
  p_libro uuid,
  p_tipo_cuenta text,
  p_nombre text,
  p_moneda text default null,
  p_plazo text default null
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_tipo public.tipos_cuenta;
  v_nombre text := btrim(coalesce(p_nombre, ''));
  v_moneda text;
  v_rol_padre text;
  v_padre public.cuentas;
  v_saldo numeric;
  v_codigo text;
  v_id uuid;
begin
  select * into v_libro from public.libros
    where id = p_libro and nombre = 'Personal' and public.es_dueno(sujeto_id) for no key update;
  if not found then raise insufficient_privilege; end if;

  select * into v_tipo from public.tipos_cuenta where codigo = p_tipo_cuenta;
  if not found or not v_tipo.activo_personal then
    raise sqlstate 'FZ409' using constraint = 'tipos_cuenta_personal_inactivo',
      message = format('El tipo de cuenta «%s» no está habilitado en Mis finanzas.', coalesce(v_tipo.nombre, p_tipo_cuenta));
  end if;

  if length(v_nombre) not between 1 and 120 then
    raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 120 caracteres.';
  end if;
  v_moneda := coalesce(nullif(btrim(p_moneda), ''), v_libro.moneda_base);
  if not exists (select 1 from public.monedas where codigo = v_moneda) then
    raise sqlstate 'FZ400' using message = 'moneda: elegí una moneda válida (ARS o USD).';
  end if;

  if v_tipo.requiere_plazo then
    if coalesce(p_plazo, 'corto') not in ('corto', 'largo') then
      raise sqlstate 'FZ400' using message = 'plazo: elegí corto o largo.';
    end if;
    v_rol_padre := case when coalesce(p_plazo, 'corto') = 'largo'
      then v_tipo.rubro_personal_secundario_rol
      else v_tipo.rubro_personal_rol end;
  else
    v_rol_padre := v_tipo.rubro_personal_rol;
  end if;

  v_padre := finperz_privado.cuenta_por_rol(p_libro, v_rol_padre);
  if v_padre.id is null then
    raise sqlstate 'FZ409' using message = 'El libro personal no tiene el rubro base para este tipo de cuenta.';
  end if;
  select * into strict v_padre from public.cuentas where id = v_padre.id for update;

  if v_padre.imputable then
    select coalesce(sum(debe) - sum(haber), 0) into v_saldo from public.renglones where cuenta_id = v_padre.id;
    if v_saldo <> 0 then
      raise sqlstate 'FZ409' using message = 'Este rubro ya tiene movimientos directos.';
    end if;
  end if;

  v_codigo := finperz_privado.siguiente_codigo(v_padre);
  insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
  values (p_libro, v_padre.id, v_codigo, v_nombre, v_padre.tipo, v_padre.naturaleza, v_moneda, v_tipo.codigo)
  returning id into v_id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'crear_cuenta_personal', jsonb_build_object(
    'libro_id', p_libro, 'cuenta_id', v_id, 'padre_id', v_padre.id, 'codigo', v_codigo,
    'nombre', v_nombre, 'moneda', v_moneda, 'tipo_cuenta', v_tipo.codigo, 'plazo', coalesce(p_plazo, 'corto')));

  return jsonb_build_object(
    'id', v_id, 'codigo', v_codigo, 'nombre', v_nombre, 'moneda', v_moneda, 'tipo_cuenta', v_tipo.codigo
  );
end;
$$;

-- 5. Tablas de R1b: presupuestos_personales, operaciones_vinculadas y propuestas_personales.
create table public.presupuestos_personales (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  cuenta_id uuid not null references public.cuentas,
  mes date not null check (mes = date_trunc('month', mes)::date),
  monto_centavos bigint not null check (monto_centavos > 0),
  actualizado_en timestamptz not null default now(),
  actualizado_por uuid not null references public.usuarios,
  unique (libro_id, cuenta_id, mes)
);

create index presupuestos_personales_libro_mes on public.presupuestos_personales (libro_id, mes);

alter table public.presupuestos_personales enable row level security;
revoke all on public.presupuestos_personales from public, anon, authenticated, service_role;
grant select on public.presupuestos_personales to authenticated;
create policy presupuestos_personales_solo_dueno on public.presupuestos_personales
  for select to authenticated
  using (exists (
    select 1 from public.libros l
    where l.id = presupuestos_personales.libro_id and public.es_dueno(l.sujeto_id)
  ));

create trigger presupuestos_personales_sin_vaciado before truncate on public.presupuestos_personales
  for each statement execute function finperz_privado.rechazar_vaciado();

create table public.operaciones_vinculadas (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in (
    'aporte', 'retiro', 'prestamo_a_negocio', 'prestamo_de_negocio',
    'devolucion_prestamo_a_negocio', 'devolucion_prestamo_de_negocio'
  )),
  negocio_sujeto_id uuid not null references public.sujetos,
  negocio_libro_id uuid not null references public.libros,
  persona_usuario_id uuid not null references public.usuarios,
  personal_libro_id uuid references public.libros,
  asiento_negocio_id uuid not null unique references public.asientos,
  asiento_personal_id uuid unique references public.asientos,
  monto_total_centavos bigint not null check (monto_total_centavos > 0),
  monto_ganancia_centavos bigint not null default 0 check (monto_ganancia_centavos >= 0),
  monto_devolucion_centavos bigint not null default 0 check (monto_devolucion_centavos >= 0),
  estado_espejo text not null check (estado_espejo in ('completo', 'pendiente_personal', 'sin_libro_personal')),
  creado_en timestamptz not null default now(),
  creado_por uuid not null references public.usuarios,
  constraint operaciones_vinculadas_reparto_retiro check (
    (tipo = 'retiro' and monto_ganancia_centavos + monto_devolucion_centavos = monto_total_centavos)
    or (tipo <> 'retiro' and monto_ganancia_centavos = 0 and monto_devolucion_centavos = 0)
  ),
  constraint operaciones_vinculadas_completo_con_asiento check (
    (estado_espejo = 'completo') = (asiento_personal_id is not null)
  )
);

create index operaciones_vinculadas_negocio on public.operaciones_vinculadas (negocio_sujeto_id, creado_en desc);
create index operaciones_vinculadas_personal on public.operaciones_vinculadas (personal_libro_id, creado_en desc)
  where personal_libro_id is not null;

alter table public.operaciones_vinculadas enable row level security;
revoke all on public.operaciones_vinculadas from public, anon, authenticated, service_role;
grant select on public.operaciones_vinculadas to authenticated;
create policy operaciones_vinculadas_visibles on public.operaciones_vinculadas
  for select to authenticated
  using (
    public.tiene_permiso(negocio_sujeto_id, 'ver')
    or (
      personal_libro_id is not null
      and exists (
        select 1 from public.libros l
        where l.id = operaciones_vinculadas.personal_libro_id and public.es_dueno(l.sujeto_id)
      )
    )
  );

create or replace function finperz_privado.proteger_operacion_vinculada()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    raise restrict_violation using constraint = 'operaciones_vinculadas_inmutables',
      message = 'Una operación vinculada no se borra. Para corregirla, registrá una reversa.';
  end if;
  -- Solo se permite completar la pata personal de una operación que quedó pendiente_personal.
  if old.estado_espejo <> 'pendiente_personal'
     or new.estado_espejo <> 'completo'
     or new.asiento_personal_id is null
     or (new.id, new.tipo, new.negocio_sujeto_id, new.negocio_libro_id, new.persona_usuario_id,
         new.asiento_negocio_id, new.monto_total_centavos, new.monto_ganancia_centavos, new.monto_devolucion_centavos)
        is distinct from
        (old.id, old.tipo, old.negocio_sujeto_id, old.negocio_libro_id, old.persona_usuario_id,
         old.asiento_negocio_id, old.monto_total_centavos, old.monto_ganancia_centavos, old.monto_devolucion_centavos) then
    raise restrict_violation using constraint = 'operaciones_vinculadas_inmutables',
      message = 'Una operación vinculada no se edita. Para cambiarla, registrá una reversa.';
  end if;
  return new;
end;
$$;

create trigger operaciones_vinculadas_inmutables
  before update or delete on public.operaciones_vinculadas
  for each row execute function finperz_privado.proteger_operacion_vinculada();

create trigger operaciones_vinculadas_sin_vaciado before truncate on public.operaciones_vinculadas
  for each statement execute function finperz_privado.rechazar_vaciado();

create table public.propuestas_personales (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  origen text not null check (origen in ('chat', 'espejo_contador')),
  texto_original text not null check (length(btrim(texto_original)) between 1 and 400),
  fecha date not null,
  tipo_movimiento text not null check (tipo_movimiento in (
    'gasto', 'ingreso', 'transferencia', 'pago_tarjeta', 'retiro_espejo'
  )),
  monto_centavos bigint not null check (monto_centavos > 0),
  cuenta_origen_id uuid references public.cuentas,
  cuenta_destino_id uuid references public.cuentas,
  operacion_vinculada_id uuid references public.operaciones_vinculadas,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'confirmada', 'descartada')),
  asiento_id uuid unique references public.asientos,
  creada_por uuid not null references public.usuarios,
  actor_tipo text not null check (actor_tipo in ('persona', 'ia', 'proceso')),
  creada_en timestamptz not null default now(),
  confirmada_por uuid references public.usuarios,
  confirmada_en timestamptz
);

create index propuestas_personales_libro_estado on public.propuestas_personales (libro_id, estado, fecha desc);

alter table public.propuestas_personales enable row level security;
revoke all on public.propuestas_personales from public, anon, authenticated, service_role;
grant select on public.propuestas_personales to authenticated;
create policy propuestas_personales_solo_dueno on public.propuestas_personales
  for select to authenticated
  using (exists (
    select 1 from public.libros l
    where l.id = propuestas_personales.libro_id and public.es_dueno(l.sujeto_id)
  ));

create trigger propuestas_personales_sin_vaciado before truncate on public.propuestas_personales
  for each statement execute function finperz_privado.rechazar_vaciado();

-- 6. Ayudante interno: asegura cuentas espejo de un negocio unipersonal en el libro personal.
create or replace function finperz_privado.asegurar_cuentas_espejo_negocio(
  p_libro_personal uuid,
  p_negocio_sujeto uuid
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_negocio public.sujetos;
  v_libro_personal public.libros;
  v_padre_inv public.cuentas;
  v_padre_pres public.cuentas;
  v_padre_deuda public.cuentas;
  v_inv_id uuid;
  v_pres_id uuid;
  v_deuda_id uuid;
  v_codigo text;
begin
  select * into strict v_libro_personal from public.libros where id = p_libro_personal;
  select * into strict v_negocio from public.sujetos where id = p_negocio_sujeto;

  v_padre_inv := finperz_privado.cuenta_por_rol(p_libro_personal, 'inversion_negocios');
  v_padre_pres := finperz_privado.cuenta_por_rol(p_libro_personal, 'prestamos_a_negocios');
  v_padre_deuda := finperz_privado.cuenta_por_rol(p_libro_personal, 'deudas_con_negocios');

  select id into v_inv_id from public.cuentas
  where libro_id = p_libro_personal and padre_id = v_padre_inv.id and negocio_id = p_negocio_sujeto;
  if v_inv_id is null then
    v_codigo := finperz_privado.siguiente_codigo(v_padre_inv);
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, negocio_id)
    values (p_libro_personal, v_padre_inv.id, v_codigo, 'Inversión en ' || v_negocio.nombre,
            v_padre_inv.tipo, v_padre_inv.naturaleza, v_libro_personal.moneda_base, p_negocio_sujeto)
    returning id into v_inv_id;
  end if;

  select id into v_pres_id from public.cuentas
  where libro_id = p_libro_personal and padre_id = v_padre_pres.id and negocio_id = p_negocio_sujeto;
  if v_pres_id is null then
    v_codigo := finperz_privado.siguiente_codigo(v_padre_pres);
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, negocio_id)
    values (p_libro_personal, v_padre_pres.id, v_codigo, 'Préstamo a ' || v_negocio.nombre,
            v_padre_pres.tipo, v_padre_pres.naturaleza, v_libro_personal.moneda_base, p_negocio_sujeto)
    returning id into v_pres_id;
  end if;

  select id into v_deuda_id from public.cuentas
  where libro_id = p_libro_personal and padre_id = v_padre_deuda.id and negocio_id = p_negocio_sujeto;
  if v_deuda_id is null then
    v_codigo := finperz_privado.siguiente_codigo(v_padre_deuda);
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, negocio_id)
    values (p_libro_personal, v_padre_deuda.id, v_codigo, 'Deuda con ' || v_negocio.nombre,
            v_padre_deuda.tipo, v_padre_deuda.naturaleza, v_libro_personal.moneda_base, p_negocio_sujeto)
    returning id into v_deuda_id;
  end if;

  return jsonb_build_object(
    'inversion_id', v_inv_id,
    'prestamo_id', v_pres_id,
    'deuda_id', v_deuda_id
  );
end;
$$;

-- 7. Comando: inicializar_mis_finanzas (crea sujeto + libro personal y arma cuentas desde cuestionario R0).
create or replace function finperz_privado.inicializar_mis_finanzas(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_usuario uuid := auth.uid();
  v_sujeto_id uuid;
  v_libro_id uuid;
  v_cuest public.cuestionarios;
  v_nombre text;
  v_item jsonb;
  v_tipo_cuest text;
  v_nombre_cta text;
  v_tipo_codigo text;
  v_creadas integer := 0;
  v_negocio record;
begin
  if v_usuario is null or coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
    raise insufficient_privilege;
  end if;

  -- Si la persona ya tiene su sujeto personal (creado por cuestionario o antes), lo reusamos.
  select s.id, l.id into v_sujeto_id, v_libro_id
  from public.sujetos s
  join public.membresias m on m.sujeto_id = s.id and m.usuario_id = v_usuario and m.rol = 'dueño'
  left join public.libros l on l.sujeto_id = s.id and l.nombre = 'Personal'
  where s.clase = 'personal' and s.titular_id = v_usuario
  limit 1;

  select * into v_cuest from public.cuestionarios where usuario_id = v_usuario;

  if v_sujeto_id is null then
    v_nombre := coalesce(nullif(btrim(p_datos->>'nombre'), ''), nullif(btrim(v_cuest.nombre), ''), 'Mis finanzas');
    insert into public.usuarios (id) values (v_usuario) on conflict do nothing;
    insert into public.sujetos (nombre, tipo, clase, titular_id)
    values (v_nombre, 'persona_humana', 'personal', v_usuario)
    returning id into v_sujeto_id;

    insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (v_sujeto_id, v_usuario, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
  end if;

  if v_libro_id is null then
    insert into public.libros (sujeto_id, nombre, moneda_base, fecha_arranque)
    values (v_sujeto_id, 'Personal', 'ARS', finperz_privado.hoy_en_argentina())
    returning id into v_libro_id;
  end if;

  if not exists (select 1 from public.cuentas where libro_id = v_libro_id) then
    perform finperz_privado.cargar_plan_personal(v_libro_id);
  end if;

  -- Reusar cuentas_personales del cuestionario de puesta en marcha R0 (criterio aprobado por Cristian).
  if v_cuest.usuario_id is not null and jsonb_typeof(v_cuest.finanzas->'cuentas_personales') = 'array' then
    for v_item in select * from jsonb_array_elements(v_cuest.finanzas->'cuentas_personales') loop
      v_tipo_cuest := v_item->>'tipo';
      v_nombre_cta := btrim(coalesce(v_item->>'nombre', ''));
      if v_nombre_cta = '' then continue; end if;
      v_tipo_codigo := case v_tipo_cuest
        when 'banco' then 'bancos'
        when 'billetera' then 'billetera_personal'
        when 'tarjeta' then 'tarjetas_credito'
        when 'inversion' then 'inversiones'
        else null
      end;
      if v_tipo_codigo is not null and not exists (
        select 1 from public.cuentas
        where libro_id = v_libro_id and tipo_cuenta = v_tipo_codigo and lower(btrim(nombre)) = lower(v_nombre_cta)
      ) then
        perform finperz_privado.crear_cuenta_personal_por_tipo(v_libro_id, v_tipo_codigo, v_nombre_cta, 'ARS', 'corto');
        v_creadas := v_creadas + 1;
      end if;
    end loop;
  end if;

  perform finperz_privado.auditar(v_sujeto_id, 'inicializar_mis_finanzas', jsonb_build_object(
    'libro_id', v_libro_id, 'cuentas_desde_cuestionario', v_creadas));

  -- Asegurar cuentas espejo para cada negocio unipersonal del que esta persona es dueña.
  for v_negocio in
    select s.id
    from public.sujetos s
    join public.membresias m on m.sujeto_id = s.id and m.usuario_id = v_usuario and m.rol = 'dueño'
    where s.clase = 'negocio' and s.tipo = 'persona_humana'
  loop
    perform finperz_privado.asegurar_cuentas_espejo_negocio(v_libro_id, v_negocio.id);
  end loop;

  return jsonb_build_object(
    'sujeto_id', v_sujeto_id,
    'libro_id', v_libro_id,
    'cuentas_desde_cuestionario', v_creadas
  );
end;
$$;

-- 8. Comando: crear_categoria_gasto_personal (cuenta propia bajo 5.1 Gastos personales).
create or replace function finperz_privado.crear_categoria_gasto_personal(p_libro uuid, p_nombre text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_padre public.cuentas;
  v_nombre text := btrim(coalesce(p_nombre, ''));
  v_codigo text;
  v_id uuid;
begin
  select * into v_libro from public.libros
    where id = p_libro and nombre = 'Personal' and public.es_dueno(sujeto_id) for no key update;
  if not found then raise insufficient_privilege; end if;

  if length(v_nombre) not between 1 and 80 then
    raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 80 caracteres.';
  end if;

  v_padre := finperz_privado.cuenta_por_rol(p_libro, 'gastos_personales');
  if v_padre.id is null then
    raise sqlstate 'FZ409' using message = 'El libro personal no tiene el rubro de gastos personales.';
  end if;
  select * into strict v_padre from public.cuentas where id = v_padre.id for update;

  v_codigo := finperz_privado.siguiente_codigo(v_padre);
  insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
  values (p_libro, v_padre.id, v_codigo, v_nombre, v_padre.tipo, v_padre.naturaleza, v_libro.moneda_base)
  returning id into v_id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'crear_categoria_gasto_personal', jsonb_build_object(
    'libro_id', p_libro, 'cuenta_id', v_id, 'codigo', v_codigo, 'nombre', v_nombre));

  return jsonb_build_object('id', v_id, 'codigo', v_codigo, 'nombre', v_nombre);
end;
$$;

-- 9. Comando: fijar_presupuesto_personal (mensual sin arrastre, solo cuentas 5.x imputables).
create or replace function finperz_privado.fijar_presupuesto_personal(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_cuenta public.cuentas;
  v_mes date;
  v_monto bigint;
  v_id uuid;
begin
  select * into v_libro from public.libros
    where id = p_libro and nombre = 'Personal' and public.es_dueno(sujeto_id) for no key update;
  if not found then raise insufficient_privilege; end if;

  if coalesce(p_datos->>'mes', '') !~ '^[0-9]{4}-[0-9]{2}$' then
    raise sqlstate 'FZ400' using message = 'mes: indicá el mes con formato AAAA-MM.';
  end if;
  v_mes := ((p_datos->>'mes') || '-01')::date;

  if coalesce(p_datos->>'monto_centavos', '') !~ '^[0-9]{1,18}$' then
    raise sqlstate 'FZ400' using message = 'monto_centavos: indicá un importe entero positivo en centavos.';
  end if;
  v_monto := (p_datos->>'monto_centavos')::bigint;
  if v_monto <= 0 then
    raise sqlstate 'FZ400' using message = 'monto_centavos: el presupuesto tiene que ser mayor a cero.';
  end if;

  select * into v_cuenta from public.cuentas
  where id = (p_datos->>'cuenta_id')::uuid and libro_id = p_libro and activa;
  if not found or not v_cuenta.imputable or v_cuenta.tipo <> 'egreso' then
    raise sqlstate 'FZ400' using message = 'cuenta_id: elegí una categoría de gasto activa del libro personal.';
  end if;

  insert into public.presupuestos_personales (libro_id, cuenta_id, mes, monto_centavos, actualizado_en, actualizado_por)
  values (p_libro, v_cuenta.id, v_mes, v_monto, now(), auth.uid())
  on conflict (libro_id, cuenta_id, mes)
  do update set monto_centavos = excluded.monto_centavos, actualizado_en = now(), actualizado_por = auth.uid()
  returning id into v_id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'fijar_presupuesto_personal', jsonb_build_object(
    'libro_id', p_libro, 'presupuesto_id', v_id, 'cuenta_id', v_cuenta.id,
    'mes', to_char(v_mes, 'YYYY-MM'), 'monto_centavos', v_monto::text));

  return jsonb_build_object(
    'id', v_id,
    'libro_id', p_libro,
    'cuenta_id', v_cuenta.id,
    'mes', to_char(v_mes, 'YYYY-MM'),
    'monto_centavos', v_monto::text
  );
end;
$$;

-- 10. Comando: registrar_movimiento_personal (gasto, ingreso, pago_tarjeta, transferencia).
create or replace function finperz_privado.registrar_movimiento_personal(
  p_libro uuid,
  p_datos jsonb,
  p_actor_tipo text,
  p_canal text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_tipo text := p_datos->>'tipo_movimiento';
  v_fecha date := coalesce((p_datos->>'fecha')::date, finperz_privado.hoy_en_argentina());
  v_monto bigint;
  v_descripcion text := btrim(coalesce(p_datos->>'descripcion', ''));
  v_origen public.cuentas;
  v_destino public.cuentas;
  v_debe_id uuid;
  v_haber_id uuid;
  v_asiento jsonb;
begin
  select * into v_libro from public.libros
    where id = p_libro and nombre = 'Personal' and public.es_dueno(sujeto_id) for no key update;
  if not found then raise insufficient_privilege; end if;

  if v_tipo not in ('gasto', 'ingreso', 'pago_tarjeta', 'transferencia') then
    raise sqlstate 'FZ400' using message = 'tipo_movimiento: elegí gasto, ingreso, pago_tarjeta o transferencia.';
  end if;
  if coalesce(p_datos->>'monto_centavos', '') !~ '^[0-9]{1,18}$' or (p_datos->>'monto_centavos')::bigint <= 0 then
    raise sqlstate 'FZ400' using message = 'monto_centavos: indicá un importe mayor a cero.';
  end if;
  v_monto := (p_datos->>'monto_centavos')::bigint;

  select * into v_origen from public.cuentas where id = (p_datos->>'cuenta_origen_id')::uuid and libro_id = p_libro and activa;
  select * into v_destino from public.cuentas where id = (p_datos->>'cuenta_destino_id')::uuid and libro_id = p_libro and activa;
  if v_origen.id is null or v_destino.id is null or not v_origen.imputable or not v_destino.imputable then
    raise sqlstate 'FZ400' using message = 'Elegí cuentas activas del libro personal.';
  end if;
  if v_origen.id = v_destino.id then
    raise sqlstate 'FZ400' using message = 'Las dos cuentas tienen que ser distintas.';
  end if;

  if v_tipo = 'gasto' then
    -- destino = categoría de gasto (egreso), origen = medio de pago (activo o pasivo tarjeta)
    if v_destino.tipo <> 'egreso' or v_origen.tipo not in ('activo', 'pasivo') then
      raise sqlstate 'FZ400' using message = 'Un gasto necesita una categoría de gasto y un medio de pago.';
    end if;
    v_debe_id := v_destino.id;
    v_haber_id := v_origen.id;
  elsif v_tipo = 'ingreso' then
    -- destino = cuenta donde entra (activo), origen = categoría de ingreso (ingreso)
    if v_destino.tipo <> 'activo' or v_origen.tipo <> 'ingreso' then
      raise sqlstate 'FZ400' using message = 'Un ingreso necesita una categoría de ingreso y la cuenta donde entra la plata.';
    end if;
    v_debe_id := v_destino.id;
    v_haber_id := v_origen.id;
  elsif v_tipo = 'pago_tarjeta' then
    -- destino = tarjeta (pasivo 2.1.02), origen = banco/billetera/efectivo (activo)
    if v_destino.tipo <> 'pasivo' or v_origen.tipo <> 'activo' then
      raise sqlstate 'FZ400' using message = 'Un pago de tarjeta baja la tarjeta desde una cuenta de efectivo, banco o billetera.';
    end if;
    v_debe_id := v_destino.id;
    v_haber_id := v_origen.id;
  else
    -- transferencia / pago de préstamo: entre cuentas patrimoniales (activo/pasivo), nunca gasto ni ingreso
    if v_destino.tipo not in ('activo', 'pasivo') or v_origen.tipo not in ('activo', 'pasivo') then
      raise sqlstate 'FZ400' using message = 'Un movimiento entre cuentas usa cuentas propias (no categorías de gasto ni ingreso).';
    end if;
    v_debe_id := v_destino.id;
    v_haber_id := v_origen.id;
  end if;

  if v_descripcion = '' then
    v_descripcion := v_destino.nombre || ' · ' || v_origen.nombre;
  end if;

  v_asiento := finperz_privado.registrar_asiento(
    p_libro,
    v_fecha,
    'manual',
    left(v_descripcion, 300),
    jsonb_build_array(
      jsonb_build_object('cuenta_id', v_debe_id, 'debe', v_monto::text),
      jsonb_build_object('cuenta_id', v_haber_id, 'haber', v_monto::text)
    ),
    p_actor_tipo,
    p_canal
  );

  return jsonb_build_object(
    'asiento_id', v_asiento->>'id',
    'numero', (v_asiento->>'numero')::integer,
    'tipo_movimiento', v_tipo,
    'monto_centavos', v_monto::text
  );
end;
$$;

-- 11. Comandos de propuestas personales (G8: IA o chat solo proponen; persona confirma).
create or replace function finperz_privado.proponer_movimiento_personal(
  p_libro uuid,
  p_datos jsonb,
  p_actor_tipo text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_tipo text := p_datos->>'tipo_movimiento';
  v_fecha date := coalesce((p_datos->>'fecha')::date, finperz_privado.hoy_en_argentina());
  v_monto bigint;
  v_texto text := btrim(coalesce(p_datos->>'texto_original', ''));
  v_origen uuid := nullif(p_datos->>'cuenta_origen_id', '')::uuid;
  v_destino uuid := nullif(p_datos->>'cuenta_destino_id', '')::uuid;
  v_id uuid;
begin
  select * into v_libro from public.libros
    where id = p_libro and nombre = 'Personal' and public.es_dueno(sujeto_id);
  if not found then raise insufficient_privilege; end if;

  if v_tipo not in ('gasto', 'ingreso', 'pago_tarjeta', 'transferencia') then
    raise sqlstate 'FZ400' using message = 'tipo_movimiento inválido.';
  end if;
  if coalesce(p_datos->>'monto_centavos', '') !~ '^[0-9]{1,18}$' or (p_datos->>'monto_centavos')::bigint <= 0 then
    raise sqlstate 'FZ400' using message = 'monto_centavos: indicá un importe mayor a cero.';
  end if;
  v_monto := (p_datos->>'monto_centavos')::bigint;
  if length(v_texto) not between 1 and 400 then
    raise sqlstate 'FZ400' using message = 'texto_original: indicá entre 1 y 400 caracteres.';
  end if;
  if v_origen is not null and not exists (select 1 from public.cuentas where id = v_origen and libro_id = p_libro and activa and imputable) then
    raise sqlstate 'FZ400' using message = 'cuenta_origen_id no corresponde a este libro.';
  end if;
  if v_destino is not null and not exists (select 1 from public.cuentas where id = v_destino and libro_id = p_libro and activa and imputable) then
    raise sqlstate 'FZ400' using message = 'cuenta_destino_id no corresponde a este libro.';
  end if;

  insert into public.propuestas_personales (
    libro_id, origen, texto_original, fecha, tipo_movimiento, monto_centavos,
    cuenta_origen_id, cuenta_destino_id, estado, creada_por, actor_tipo
  ) values (
    p_libro, 'chat', v_texto, v_fecha, v_tipo, v_monto,
    v_origen, v_destino, 'pendiente', auth.uid(), p_actor_tipo
  )
  returning id into v_id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'proponer_movimiento_personal', jsonb_build_object(
    'libro_id', p_libro, 'propuesta_id', v_id, 'tipo_movimiento', v_tipo, 'monto_centavos', v_monto::text));

  return jsonb_build_object(
    'id', v_id,
    'estado', 'pendiente',
    'tipo_movimiento', v_tipo,
    'monto_centavos', v_monto::text
  );
end;
$$;

create or replace function finperz_privado.confirmar_propuesta_personal(
  p_libro uuid,
  p_datos jsonb,
  p_actor_tipo text,
  p_canal text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_prop public.propuestas_personales;
  v_origen_id uuid;
  v_destino_id uuid;
  v_res jsonb;
  v_asiento_id uuid;
  v_op public.operaciones_vinculadas;
  v_negocio public.sujetos;
  v_cuentas_espejo jsonb;
  v_cta_ganancias public.cuentas;
  v_renglones jsonb := '[]'::jsonb;
begin
  if p_actor_tipo <> 'persona' then
    raise insufficient_privilege using message = 'Solo una persona puede confirmar propuestas de Mis finanzas.';
  end if;

  select * into v_libro from public.libros
    where id = p_libro and nombre = 'Personal' and public.es_dueno(sujeto_id) for no key update;
  if not found then raise insufficient_privilege; end if;

  select * into v_prop from public.propuestas_personales
  where id = (p_datos->>'propuesta_id')::uuid and libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  if v_prop.estado <> 'pendiente' then
    raise sqlstate 'FZ409' using message = 'La propuesta ya fue resuelta.';
  end if;

  if v_prop.tipo_movimiento = 'retiro_espejo' then
    select * into strict v_op from public.operaciones_vinculadas where id = v_prop.operacion_vinculada_id for update;
    select * into strict v_negocio from public.sujetos where id = v_op.negocio_sujeto_id;
    v_destino_id := coalesce(nullif(p_datos->>'cuenta_destino_id', '')::uuid, v_prop.cuenta_destino_id);
    if v_destino_id is null or not exists (
      select 1 from public.cuentas where id = v_destino_id and libro_id = p_libro and activa and imputable and tipo = 'activo'
    ) then
      raise sqlstate 'FZ400' using message = 'Elegí la cuenta personal donde entró la plata.';
    end if;

    v_cuentas_espejo := finperz_privado.asegurar_cuentas_espejo_negocio(p_libro, v_negocio.id);
    v_cta_ganancias := finperz_privado.cuenta_por_rol(p_libro, 'ganancias_negocios');

    v_renglones := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_destino_id, 'debe', v_op.monto_total_centavos::text)
    );
    if v_op.monto_ganancia_centavos > 0 then
      v_renglones := v_renglones || jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cta_ganancias.id, 'haber', v_op.monto_ganancia_centavos::text)
      );
    end if;
    if v_op.monto_devolucion_centavos > 0 then
      v_renglones := v_renglones || jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'inversion_id', 'haber', v_op.monto_devolucion_centavos::text)
      );
    end if;

    v_res := finperz_privado.registrar_asiento(
      p_libro, v_prop.fecha, 'manual', left(v_prop.texto_original, 300), v_renglones, p_actor_tipo, p_canal
    );
    v_asiento_id := (v_res->>'id')::uuid;

    update public.asientos set operacion_id = v_op.id where id = v_asiento_id;

    update public.operaciones_vinculadas
    set asiento_personal_id = v_asiento_id, estado_espejo = 'completo'
    where id = v_op.id;
  else
    v_origen_id := coalesce(nullif(p_datos->>'cuenta_origen_id', '')::uuid, v_prop.cuenta_origen_id);
    v_destino_id := coalesce(nullif(p_datos->>'cuenta_destino_id', '')::uuid, v_prop.cuenta_destino_id);
    v_res := finperz_privado.registrar_movimiento_personal(
      p_libro,
      jsonb_build_object(
        'tipo_movimiento', v_prop.tipo_movimiento,
        'fecha', v_prop.fecha::text,
        'monto_centavos', v_prop.monto_centavos::text,
        'cuenta_origen_id', v_origen_id,
        'cuenta_destino_id', v_destino_id,
        'descripcion', v_prop.texto_original
      ),
      p_actor_tipo,
      p_canal
    );
    v_asiento_id := (v_res->>'asiento_id')::uuid;
  end if;

  update public.propuestas_personales
  set estado = 'confirmada', asiento_id = v_asiento_id, confirmada_por = auth.uid(), confirmada_en = now()
  where id = v_prop.id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_propuesta_personal', jsonb_build_object(
    'libro_id', p_libro, 'propuesta_id', v_prop.id, 'asiento_id', v_asiento_id));

  return jsonb_build_object('propuesta_id', v_prop.id, 'asiento_id', v_asiento_id, 'estado', 'confirmada');
end;
$$;

create or replace function finperz_privado.descartar_propuesta_personal(p_libro uuid, p_propuesta_id uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_prop public.propuestas_personales;
begin
  select * into v_libro from public.libros
    where id = p_libro and nombre = 'Personal' and public.es_dueno(sujeto_id) for no key update;
  if not found then raise insufficient_privilege; end if;

  select * into v_prop from public.propuestas_personales
  where id = p_propuesta_id and libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  if v_prop.estado <> 'pendiente' then
    raise sqlstate 'FZ409' using message = 'La propuesta ya fue resuelta.';
  end if;

  update public.propuestas_personales
  set estado = 'descartada', confirmada_por = auth.uid(), confirmada_en = now()
  where id = v_prop.id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'descartar_propuesta_personal', jsonb_build_object(
    'libro_id', p_libro, 'propuesta_id', v_prop.id));

  return jsonb_build_object('propuesta_id', v_prop.id, 'estado', 'descartada');
end;
$$;

-- 12. Comando: registrar_operacion_vinculada (asientos espejo persona-negocio).
-- Reglas aprobadas por Cristian (#92 comentarios 7534443855, 7534479365 y 7534631747):
-- - Solo persona_humana (unipersonal); sociedades rechazadas con FZ409.
-- - Ganancia disponible = resultados acumulados (3.2.01) + resultado neto (4.x - 5.x) - retiros como ganancia previos.
-- - Inversión disponible = saldo capital (3.1.01) - retiros como devolución previos. Nunca queda negativa (FZ409).
-- - Si opera el dueño de ambos libros y eligió cuenta personal: dos patas en la misma transacción (G3) con operacion_id.
-- - Si opera el contador del negocio (permiso confirmar_propuestas, no es dueño del libro personal):
--   asienta solo la pata del negocio y deja propuesta pendiente en la bandeja de Mis finanzas del dueño (G5 + G8).
create or replace function finperz_privado.registrar_operacion_vinculada(
  p_datos jsonb,
  p_actor_tipo text,
  p_canal text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_tipo text := p_datos->>'tipo';
  v_negocio_libro public.libros;
  v_negocio_sujeto public.sujetos;
  v_dueno_usuario uuid;
  v_personal_libro public.libros;
  v_es_dueno_negocio boolean;
  v_fecha date := coalesce((p_datos->>'fecha')::date, finperz_privado.hoy_en_argentina());
  v_monto bigint;
  v_ganancia bigint := 0;
  v_devolucion bigint := 0;
  v_ganancia_disp bigint;
  v_inversion_disp bigint;
  v_cta_negocio public.cuentas;
  v_cta_personal public.cuentas;
  v_cta_capital public.cuentas;
  v_cta_retiros public.cuentas;
  v_cta_socios public.cuentas;
  v_cta_deudas_socios public.cuentas;
  v_cta_ganancias public.cuentas;
  v_cuentas_espejo jsonb;
  v_op_id uuid := gen_random_uuid();
  v_asiento_neg jsonb;
  v_asiento_neg_id uuid;
  v_asiento_per jsonb;
  v_asiento_per_id uuid;
  v_estado_espejo text;
  v_prop_id uuid;
  v_motivo text := btrim(coalesce(p_datos->>'motivo', ''));
  v_renglones_neg jsonb;
  v_renglones_per jsonb;
begin
  if p_actor_tipo <> 'persona' then
    raise insufficient_privilege using message = 'Solo una persona puede registrar operaciones entre el negocio y Mis finanzas.';
  end if;

  if v_tipo not in (
    'aporte', 'retiro', 'prestamo_a_negocio', 'prestamo_de_negocio',
    'devolucion_prestamo_a_negocio', 'devolucion_prestamo_de_negocio'
  ) then
    raise sqlstate 'FZ400' using message = 'tipo: elegí aporte, retiro o préstamo válido.';
  end if;

  if coalesce(p_datos->>'monto_centavos', '') !~ '^[0-9]{1,18}$' or (p_datos->>'monto_centavos')::bigint <= 0 then
    raise sqlstate 'FZ400' using message = 'monto_centavos: indicá un importe mayor a cero.';
  end if;
  v_monto := (p_datos->>'monto_centavos')::bigint;

  select * into v_negocio_libro from public.libros
  where id = (p_datos->>'negocio_libro_id')::uuid and nombre = 'Negocio'
    and public.tiene_permiso(sujeto_id, 'confirmar_propuestas') for no key update;
  if not found then raise insufficient_privilege; end if;

  select * into strict v_negocio_sujeto from public.sujetos where id = v_negocio_libro.sujeto_id;
  if v_negocio_sujeto.tipo <> 'persona_humana' then
    raise sqlstate 'FZ409' using constraint = 'operaciones_vinculadas_solo_unipersonal',
      message = 'Las operaciones espejo persona-negocio en esta versión son solo para negocios unipersonales.';
  end if;

  select m.usuario_id into v_dueno_usuario
  from public.membresias m
  where m.sujeto_id = v_negocio_sujeto.id and m.rol = 'dueño'
  order by m.usuario_id limit 1;

  v_es_dueno_negocio := public.es_dueno(v_negocio_sujeto.id);

  select * into v_cta_negocio from public.cuentas
  where id = (p_datos->>'cuenta_negocio_id')::uuid and libro_id = v_negocio_libro.id and activa and imputable;
  if not found then
    raise sqlstate 'FZ400' using message = 'cuenta_negocio_id: elegí una cuenta activa del negocio.';
  end if;

  v_cta_capital := finperz_privado.cuenta_por_rol(v_negocio_libro.id, 'capital');
  v_cta_retiros := finperz_privado.cuenta_por_rol(v_negocio_libro.id, 'retiros_titular');
  v_cta_socios := finperz_privado.cuenta_por_rol(v_negocio_libro.id, 'socios');
  v_cta_deudas_socios := finperz_privado.cuenta_por_rol(v_negocio_libro.id, 'deudas_socios');

  -- Buscar libro personal del dueño del negocio (con privilegio definer solo para chequear existencia si es contador).
  select l.* into v_personal_libro
  from public.sujetos s
  join public.membresias m on m.sujeto_id = s.id and m.usuario_id = v_dueno_usuario and m.rol = 'dueño'
  join public.libros l on l.sujeto_id = s.id and l.nombre = 'Personal'
  where s.clase = 'personal'
  limit 1;

  if v_tipo = 'retiro' then
    -- Calcular ganancia disponible e inversión disponible del negocio (G6: todo en bigint).
    select
      coalesce(sum(case when c.rol = 'resultados_acumulados' or c.tipo = 'ingreso' then r.haber - r.debe
                        when c.tipo = 'egreso' then -(r.debe - r.haber)
                        else 0 end), 0)::bigint
      - coalesce((
          select sum(ov.monto_ganancia_centavos)::bigint
          from public.operaciones_vinculadas ov
          where ov.negocio_libro_id = v_negocio_libro.id
            and ov.tipo = 'retiro'
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
        ), 0)
    into v_ganancia_disp
    from public.renglones r
    join public.cuentas c on c.id = r.cuenta_id
    where c.libro_id = v_negocio_libro.id;

    select
      coalesce(sum(r.haber - r.debe), 0)::bigint
      - coalesce((
          select sum(ov.monto_devolucion_centavos)::bigint
          from public.operaciones_vinculadas ov
          where ov.negocio_libro_id = v_negocio_libro.id
            and ov.tipo = 'retiro'
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
        ), 0)
    into v_inversion_disp
    from public.renglones r
    where r.cuenta_id = v_cta_capital.id;

    if p_datos ? 'monto_ganancia_centavos' or p_datos ? 'monto_devolucion_centavos' then
      v_ganancia := coalesce((p_datos->>'monto_ganancia_centavos')::bigint, 0);
      v_devolucion := coalesce((p_datos->>'monto_devolucion_centavos')::bigint, 0);
      if v_ganancia < 0 or v_devolucion < 0 or v_ganancia + v_devolucion <> v_monto then
        raise sqlstate 'FZ400' using message = 'El reparto entre ganancia y devolución tiene que sumar el total del retiro.';
      end if;
    else
      v_ganancia := least(v_monto, greatest(v_ganancia_disp, 0));
      v_devolucion := v_monto - v_ganancia;
    end if;

    if v_ganancia > greatest(v_ganancia_disp, 0) then
      raise sqlstate 'FZ409' using constraint = 'retiro_supera_ganancia_disponible',
        message = 'Lo retirado como ganancia supera la ganancia disponible del negocio.';
    end if;
    if v_devolucion > greatest(v_inversion_disp, 0) then
      raise sqlstate 'FZ409' using constraint = 'retiro_supera_inversion_disponible',
        message = 'La devolución supera lo que pusiste en el negocio: la inversión no puede quedar negativa.';
    end if;

    v_renglones_neg := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_cta_retiros.id, 'debe', v_monto::text),
      jsonb_build_object('cuenta_id', v_cta_negocio.id, 'haber', v_monto::text)
    );
    if v_motivo = '' then v_motivo := 'Retiro del titular · ' || v_negocio_sujeto.nombre; end if;

  elsif v_tipo = 'aporte' then
    v_renglones_neg := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_cta_negocio.id, 'debe', v_monto::text),
      jsonb_build_object('cuenta_id', v_cta_capital.id, 'haber', v_monto::text)
    );
    if v_motivo = '' then v_motivo := 'Aporte del titular · ' || v_negocio_sujeto.nombre; end if;

  elsif v_tipo = 'prestamo_a_negocio' then
    v_renglones_neg := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_cta_negocio.id, 'debe', v_monto::text),
      jsonb_build_object('cuenta_id', v_cta_deudas_socios.id, 'haber', v_monto::text)
    );
    if v_motivo = '' then v_motivo := 'Préstamo del titular a ' || v_negocio_sujeto.nombre; end if;

  elsif v_tipo = 'devolucion_prestamo_a_negocio' then
    v_renglones_neg := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_cta_deudas_socios.id, 'debe', v_monto::text),
      jsonb_build_object('cuenta_id', v_cta_negocio.id, 'haber', v_monto::text)
    );
    if v_motivo = '' then v_motivo := 'Devolución de préstamo al titular · ' || v_negocio_sujeto.nombre; end if;

  elsif v_tipo = 'prestamo_de_negocio' then
    v_renglones_neg := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_cta_socios.id, 'debe', v_monto::text),
      jsonb_build_object('cuenta_id', v_cta_negocio.id, 'haber', v_monto::text)
    );
    if v_motivo = '' then v_motivo := 'Préstamo de ' || v_negocio_sujeto.nombre || ' al titular'; end if;

  else -- devolucion_prestamo_de_negocio
    v_renglones_neg := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_cta_negocio.id, 'debe', v_monto::text),
      jsonb_build_object('cuenta_id', v_cta_socios.id, 'haber', v_monto::text)
    );
    if v_motivo = '' then v_motivo := 'Devolución de préstamo a ' || v_negocio_sujeto.nombre; end if;
  end if;

  -- Asiento en el negocio.
  v_asiento_neg := finperz_privado.registrar_asiento(
    v_negocio_libro.id, v_fecha, 'manual', left(v_motivo, 300), v_renglones_neg, p_actor_tipo, p_canal
  );
  v_asiento_neg_id := (v_asiento_neg->>'id')::uuid;

  update public.asientos set operacion_id = v_op_id where id = v_asiento_neg_id;

  -- Decidir la pata personal según quién opera y si hay libro personal.
  if v_personal_libro.id is null then
    v_estado_espejo := 'sin_libro_personal';
  elsif v_es_dueno_negocio and nullif(p_datos->>'cuenta_personal_id', '') is not null then
    select * into v_cta_personal from public.cuentas
    where id = (p_datos->>'cuenta_personal_id')::uuid
      and libro_id = v_personal_libro.id and activa and imputable and tipo = 'activo';
    if not found then
      raise sqlstate 'FZ400' using message = 'cuenta_personal_id: elegí una cuenta personal activa.';
    end if;

    v_cuentas_espejo := finperz_privado.asegurar_cuentas_espejo_negocio(v_personal_libro.id, v_negocio_sujeto.id);
    v_cta_ganancias := finperz_privado.cuenta_por_rol(v_personal_libro.id, 'ganancias_negocios');

    if v_tipo = 'retiro' then
      v_renglones_per := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cta_personal.id, 'debe', v_monto::text)
      );
      if v_ganancia > 0 then
        v_renglones_per := v_renglones_per || jsonb_build_array(
          jsonb_build_object('cuenta_id', v_cta_ganancias.id, 'haber', v_ganancia::text)
        );
      end if;
      if v_devolucion > 0 then
        v_renglones_per := v_renglones_per || jsonb_build_array(
          jsonb_build_object('cuenta_id', v_cuentas_espejo->>'inversion_id', 'haber', v_devolucion::text)
        );
      end if;
    elsif v_tipo = 'aporte' then
      v_renglones_per := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'inversion_id', 'debe', v_monto::text),
        jsonb_build_object('cuenta_id', v_cta_personal.id, 'haber', v_monto::text)
      );
    elsif v_tipo = 'prestamo_a_negocio' then
      v_renglones_per := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'prestamo_id', 'debe', v_monto::text),
        jsonb_build_object('cuenta_id', v_cta_personal.id, 'haber', v_monto::text)
      );
    elsif v_tipo = 'devolucion_prestamo_a_negocio' then
      v_renglones_per := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cta_personal.id, 'debe', v_monto::text),
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'prestamo_id', 'haber', v_monto::text)
      );
    elsif v_tipo = 'prestamo_de_negocio' then
      v_renglones_per := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cta_personal.id, 'debe', v_monto::text),
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'deuda_id', 'haber', v_monto::text)
      );
    else -- devolucion_prestamo_de_negocio
      v_renglones_per := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'deuda_id', 'debe', v_monto::text),
        jsonb_build_object('cuenta_id', v_cta_personal.id, 'haber', v_monto::text)
      );
    end if;

    v_asiento_per := finperz_privado.registrar_asiento(
      v_personal_libro.id, v_fecha, 'manual', left(v_motivo, 300), v_renglones_per, p_actor_tipo, p_canal
    );
    v_asiento_per_id := (v_asiento_per->>'id')::uuid;

    update public.asientos set operacion_id = v_op_id where id = v_asiento_per_id;

    v_estado_espejo := 'completo';
  else
    -- El contador (u otro operador sin acceso al libro personal) NO crea el asiento personal:
    -- deja propuesta pendiente en Mis finanzas del dueño (G5 + G8).
    v_estado_espejo := 'pendiente_personal';
  end if;

  insert into public.operaciones_vinculadas (
    id, tipo, negocio_sujeto_id, negocio_libro_id, persona_usuario_id, personal_libro_id,
    asiento_negocio_id, asiento_personal_id, monto_total_centavos,
    monto_ganancia_centavos, monto_devolucion_centavos, estado_espejo, creado_por
  ) values (
    v_op_id, v_tipo, v_negocio_sujeto.id, v_negocio_libro.id, v_dueno_usuario, v_personal_libro.id,
    v_asiento_neg_id, v_asiento_per_id, v_monto,
    v_ganancia, v_devolucion, v_estado_espejo, auth.uid()
  );

  if v_estado_espejo = 'pendiente_personal' and v_tipo = 'retiro' then
    insert into public.propuestas_personales (
      libro_id, origen, texto_original, fecha, tipo_movimiento, monto_centavos,
      operacion_vinculada_id, estado, creada_por, actor_tipo
    ) values (
      v_personal_libro.id, 'espejo_contador', 'Retiro de ' || v_negocio_sujeto.nombre,
      v_fecha, 'retiro_espejo', v_monto, v_op_id, 'pendiente', auth.uid(), p_actor_tipo
    )
    returning id into v_prop_id;
  end if;

  perform finperz_privado.auditar(v_negocio_sujeto.id, 'registrar_operacion_vinculada', jsonb_build_object(
    'operacion_id', v_op_id, 'tipo', v_tipo, 'estado_espejo', v_estado_espejo,
    'monto_total_centavos', v_monto::text, 'monto_ganancia_centavos', v_ganancia::text,
    'monto_devolucion_centavos', v_devolucion::text));

  return jsonb_build_object(
    'operacion_id', v_op_id,
    'tipo', v_tipo,
    'asiento_negocio_id', v_asiento_neg_id,
    'asiento_personal_id', v_asiento_per_id,
    'estado_espejo', v_estado_espejo,
    'monto_total_centavos', v_monto::text,
    'monto_ganancia_centavos', v_ganancia::text,
    'monto_devolucion_centavos', v_devolucion::text,
    'propuesta_personal_id', case when v_es_dueno_negocio then v_prop_id else null end
  );
end;
$$;

-- 13. Cambio puntual sobre public.ejecutar_comando (sin pisar migraciones paralelas).
do $migracion$
declare
  v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_ia_ant text := $a$    if p_operacion not in ('proponer_equivalencia', 'asignar_equivalencia', 'resolver_venta_fudo', 'descartar_anulacion_consumo_interno') then$a$;
  v_ia_nvo text := $n$    if p_operacion not in ('proponer_equivalencia', 'asignar_equivalencia', 'resolver_venta_fudo', 'descartar_anulacion_consumo_interno', 'proponer_movimiento_personal') then$n$;
  v_when_ant text := $a$    when 'guardar_tablero_inicio' then
      respuesta := finperz_privado.guardar_tablero_inicio((p_datos->>'libro_id')::uuid, p_datos);$a$;
  v_when_nvo text := $n$    when 'guardar_tablero_inicio' then
      respuesta := finperz_privado.guardar_tablero_inicio((p_datos->>'libro_id')::uuid, p_datos);
    when 'inicializar_mis_finanzas' then
      respuesta := finperz_privado.inicializar_mis_finanzas(p_datos);
    when 'crear_cuenta_personal' then
      respuesta := finperz_privado.crear_cuenta_personal_por_tipo(
        (p_datos->>'libro_id')::uuid, p_datos->>'tipo_cuenta', p_datos->>'nombre',
        p_datos->>'moneda', p_datos->>'plazo');
    when 'crear_categoria_gasto_personal' then
      respuesta := finperz_privado.crear_categoria_gasto_personal((p_datos->>'libro_id')::uuid, p_datos->>'nombre');
    when 'fijar_presupuesto_personal' then
      respuesta := finperz_privado.fijar_presupuesto_personal((p_datos->>'libro_id')::uuid, p_datos);
    when 'registrar_movimiento_personal' then
      respuesta := finperz_privado.registrar_movimiento_personal((p_datos->>'libro_id')::uuid, p_datos, v_actor_tipo, v_canal);
    when 'proponer_movimiento_personal' then
      respuesta := finperz_privado.proponer_movimiento_personal((p_datos->>'libro_id')::uuid, p_datos, v_actor_tipo);
    when 'confirmar_propuesta_personal' then
      respuesta := finperz_privado.confirmar_propuesta_personal((p_datos->>'libro_id')::uuid, p_datos, v_actor_tipo, v_canal);
    when 'descartar_propuesta_personal' then
      respuesta := finperz_privado.descartar_propuesta_personal((p_datos->>'libro_id')::uuid, (p_datos->>'propuesta_id')::uuid);
    when 'registrar_operacion_vinculada' then
      respuesta := finperz_privado.registrar_operacion_vinculada(p_datos, v_actor_tipo, v_canal);$n$;
begin
  if (length(v_def) - length(replace(v_def, v_ia_ant, ''))) <> length(v_ia_ant) then
    raise exception 'No se encontró el bloque IA esperado para %', v_funcion;
  end if;
  v_def := replace(v_def, v_ia_ant, v_ia_nvo);
  if (length(v_def) - length(replace(v_def, v_when_ant, ''))) <> length(v_when_ant) then
    raise exception 'No se encontró el bloque when esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_when_ant, v_when_nvo);
end
$migracion$;

revoke all on all functions in schema finperz_privado from public, anon, authenticated, service_role;

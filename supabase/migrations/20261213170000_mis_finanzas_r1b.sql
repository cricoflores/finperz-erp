-- R1b (#92): Mis finanzas mínima.
-- Plan base personal separado (columna plan en plan_base), tipos de cuenta activos por clase,
-- libro personal por sujeto (reusando cuestionario R0), presupuestos mensuales sin arrastre,
-- propuestas personales (chat + retiros espejo iniciados por contador) y operaciones vinculadas
-- persona-negocio (aporte, retiro ganancia/devolución y préstamos en unipersonal).

-- 1. Columna negocio_id en cuentas (vínculo de espejo) y operacion_id en asientos.
-- Nota: public.sujetos ya tiene clase ('negocio' | 'personal') y titular_id desde 20261204120000_cuestionario_entrada.sql.
alter table public.libros
  add column plan text not null default 'negocio' check (plan in ('negocio', 'personal'));

update public.libros l
set plan = 'personal'
from public.sujetos s
where s.id = l.sujeto_id and (s.clase = 'personal' or l.nombre = 'Personal');

create or replace function finperz_privado.fijar_plan_libro()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.sujetos where id = new.sujeto_id and clase = 'personal') then
    new.plan := 'personal';
  end if;
  return new;
end;
$$;

create trigger libros_fijar_plan before insert on public.libros
  for each row execute function finperz_privado.fijar_plan_libro();

alter table public.cuentas
  add column negocio_id uuid references public.sujetos(id),
  add constraint cuentas_libro_id_id_unique unique (libro_id, id);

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
  select l.plan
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
    where id = p_libro and plan = 'personal' and public.es_dueno(sujeto_id) for no key update;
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
  unique (libro_id, cuenta_id, mes),
  constraint presupuestos_personales_cuenta_mismo_libro foreign key (libro_id, cuenta_id)
    references public.cuentas (libro_id, id)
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
  estado_espejo text not null check (estado_espejo in ('completo', 'pendiente_personal', 'sin_libro_personal', 'incluida_en_apertura')),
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
create policy operaciones_vinculadas_solo_titular on public.operaciones_vinculadas
  for select to authenticated
  using (
    personal_libro_id is not null
    and exists (
      select 1 from public.libros l
      where l.id = operaciones_vinculadas.personal_libro_id and public.es_dueno(l.sujeto_id)
    )
  );

-- Consulta comercial acotada para quien tiene permiso 'ver' en el negocio (p. ej. el contador):
-- no expone personal_libro_id, asiento_personal_id, estado_espejo ni reparto ganancia/devolución (G5).
create or replace function public.operaciones_vinculadas_comerciales(p_negocio_libro_id uuid)
returns table (
  id uuid,
  negocio_libro_id uuid,
  tipo text,
  asiento_negocio_id uuid,
  monto_total_centavos bigint,
  creado_en timestamptz,
  creado_por uuid
)
language plpgsql security definer stable set search_path = '' as $$
declare
  v_sujeto_id uuid;
begin
  select l.sujeto_id into v_sujeto_id
  from public.libros l
  where l.id = p_negocio_libro_id and l.plan = 'negocio';

  if v_sujeto_id is null or not public.tiene_permiso(v_sujeto_id, 'ver') then
    return;
  end if;

  return query
  select
    ov.id,
    ov.negocio_libro_id,
    ov.tipo,
    ov.asiento_negocio_id,
    ov.monto_total_centavos,
    ov.creado_en,
    ov.creado_por
  from public.operaciones_vinculadas ov
  where ov.negocio_libro_id = p_negocio_libro_id
  order by ov.creado_en desc;
end;
$$;

revoke all on function public.operaciones_vinculadas_comerciales(uuid) from public, anon, authenticated, service_role;
grant execute on function public.operaciones_vinculadas_comerciales(uuid) to authenticated;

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
          old.asiento_negocio_id, old.monto_total_centavos, old.monto_ganancia_centavos, old.monto_devolucion_centavos) then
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
     and (
       old.tipo = 'retiro'
       or (new.monto_ganancia_centavos = old.monto_ganancia_centavos
           and new.monto_devolucion_centavos = old.monto_devolucion_centavos)
     ) then
    return new;
  end if;
  raise restrict_violation using constraint = 'operaciones_vinculadas_inmutables',
    message = 'Una operación vinculada no se edita. Para cambiarla, registrá una reversa.';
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
    'gasto', 'ingreso', 'transferencia', 'pago_tarjeta',
    'retiro_espejo', 'aporte_espejo',
    'prestamo_a_negocio_espejo', 'devolucion_prestamo_a_negocio_espejo',
    'prestamo_de_negocio_espejo', 'devolucion_prestamo_de_negocio_espejo'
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

-- Decisión del CEO (#141): cuando se revierte el asiento del negocio de una operación vinculada,
-- su propuesta personal pendiente se descarta sola en la misma transacción y queda auditada.
-- Si la propuesta ya estaba confirmada, no se toca y se corrige con su propia reversa.
create or replace function finperz_privado.descartar_propuesta_por_reversa_negocio()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_prop record;
begin
  if new.revierte_a is null then
    return new;
  end if;

  for v_prop in
    select pr.id as propuesta_id, pr.libro_id, l.sujeto_id, ov.id as operacion_id
    from public.operaciones_vinculadas ov
    join public.propuestas_personales pr on pr.operacion_vinculada_id = ov.id
    join public.libros l on l.id = pr.libro_id
    where ov.asiento_negocio_id = new.revierte_a
      and pr.estado = 'pendiente'
    for update of pr
  loop
    update public.propuestas_personales
    set estado = 'descartada',
        confirmada_por = new.registrado_por,
        confirmada_en = now()
    where id = v_prop.propuesta_id;

    perform finperz_privado.auditar(
      v_prop.sujeto_id,
      'descartar_propuesta_personal',
      jsonb_build_object(
        'libro_id', v_prop.libro_id,
        'propuesta_id', v_prop.propuesta_id,
        'operacion_vinculada_id', v_prop.operacion_id,
        'asiento_reversa_id', new.id,
        'motivo', 'descartada porque se revirtió el asiento del negocio'
      )
    );
  end loop;

  return new;
end;
$$;

create trigger asientos_descartar_propuesta_espejo_por_reversa
  after insert on public.asientos
  for each row execute function finperz_privado.descartar_propuesta_por_reversa_negocio();

-- 6. Ayudantes internos: cuentas espejo (espejando capital vigente al crearse) y cálculo único de disponibles.
create or replace function finperz_privado.texto_propuesta_espejo(p_tipo text, p_nombre_negocio text)
returns text language sql immutable set search_path = '' as $$
  select case p_tipo
    when 'retiro' then 'Retiro de ' || p_nombre_negocio
    when 'aporte' then 'Aporte a ' || p_nombre_negocio
    when 'prestamo_a_negocio' then 'Préstamo a ' || p_nombre_negocio
    when 'devolucion_prestamo_a_negocio' then 'Devolución de préstamo de ' || p_nombre_negocio
    when 'prestamo_de_negocio' then 'Préstamo recibido de ' || p_nombre_negocio
    when 'devolucion_prestamo_de_negocio' then 'Devolución de préstamo a ' || p_nombre_negocio
    else 'Operación con ' || p_nombre_negocio
  end;
$$;

-- Formato argentino ($ 100.000,00) para mensajes de error en pesos.
create or replace function finperz_privado.formato_pesos_ar(p_centavos bigint)
returns text language sql immutable set search_path = '' as $$
  select translate(to_char(coalesce(p_centavos, 0) / 100.0, 'FM999,999,999,990.00'), ',.', '.,');
$$;

-- Corte efectivo de apertura S9/S9b por libro de negocio: guarda el último numero de asiento
-- confirmado bajo el bloqueo FOR UPDATE del libro al crear la apertura personal, evitando depender
-- del identificador de transacción (xid8) en activaciones concurrentes.
create table finperz_privado.aperturas_espejo (
  negocio_libro_id uuid not null references public.libros(id),
  rol_espejo text not null check (rol_espejo in ('inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios')),
  personal_libro_id uuid not null references public.libros(id),
  corte_numero_asiento integer not null check (corte_numero_asiento > 0),
  creada_en timestamptz not null default now(),
  primary key (negocio_libro_id, rol_espejo)
);

alter table finperz_privado.aperturas_espejo enable row level security;
revoke all on table finperz_privado.aperturas_espejo from public, anon, authenticated, service_role;
create policy aperturas_espejo_solo_interno on finperz_privado.aperturas_espejo
  as restrictive for all to authenticated using (false) with check (false);

create or replace function finperz_privado.asegurar_cuentas_espejo_negocio(
  p_libro_personal uuid,
  p_negocio_sujeto uuid
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_negocio public.sujetos;
  v_libro_personal public.libros;
  v_libro_negocio public.libros;
  v_padre_inv public.cuentas;
  v_padre_pres public.cuentas;
  v_padre_deuda public.cuentas;
  v_cta_patrimonio public.cuentas;
  v_cta_capital_neg public.cuentas;
  v_cta_deudas_socios_neg public.cuentas;
  v_cta_socios_neg public.cuentas;
  v_inv_id uuid;
  v_pres_id uuid;
  v_deuda_id uuid;
  v_codigo text;
  v_capital_vigente bigint := 0;
  v_prestamo_vigente bigint := 0;
  v_deuda_vigente bigint := 0;
  v_corte_inv integer := 0;
  v_corte_pres integer := 0;
  v_corte_deuda integer := 0;
begin
  select * into strict v_libro_personal from public.libros where id = p_libro_personal;
  select * into strict v_negocio from public.sujetos where id = p_negocio_sujeto;

  select * into v_libro_negocio
  from public.libros
  where sujeto_id = p_negocio_sujeto and plan = 'negocio'
  limit 1;

  v_padre_inv := finperz_privado.cuenta_por_rol(p_libro_personal, 'inversion_negocios');
  v_padre_pres := finperz_privado.cuenta_por_rol(p_libro_personal, 'prestamos_a_negocios');
  v_padre_deuda := finperz_privado.cuenta_por_rol(p_libro_personal, 'deudas_con_negocios');
  v_cta_patrimonio := finperz_privado.cuenta_por_rol(p_libro_personal, 'patrimonio_inicial');

  select id into v_inv_id from public.cuentas
  where libro_id = p_libro_personal and padre_id = v_padre_inv.id and negocio_id = p_negocio_sujeto;
  if v_inv_id is null then
    v_codigo := finperz_privado.siguiente_codigo(v_padre_inv);
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, negocio_id)
    values (p_libro_personal, v_padre_inv.id, v_codigo, 'Inversión en ' || v_negocio.nombre,
            v_padre_inv.tipo, v_padre_inv.naturaleza, v_libro_personal.moneda_base, p_negocio_sujeto)
    returning id into v_inv_id;

    -- Espejar capital vigente del negocio (3.1.01 - devoluciones ya hechas) contra 3.1.01 Patrimonio inicial personal
    -- para que Inversión en X arranque sincronizada y nunca quede negativa en el primer retiro.
    if v_libro_negocio.id is not null then
      v_cta_capital_neg := finperz_privado.cuenta_por_rol(v_libro_negocio.id, 'capital');
      if v_cta_capital_neg.id is not null then
        -- Excluir aportes y devoluciones que todavía tienen propuesta espejo pendiente
        -- (sin_libro_personal o pendiente_personal) para que no se cuenten dos veces al confirmar.
        select
          coalesce(sum(r.haber - r.debe), 0)::bigint
          - coalesce((
              select sum(ov.monto_devolucion_centavos)::bigint
              from public.operaciones_vinculadas ov
              where ov.negocio_libro_id = v_libro_negocio.id
                and ov.tipo = 'retiro'
                and ov.estado_espejo in ('completo', 'incluida_en_apertura')
                and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
            ), 0)
          - coalesce((
              select sum(ov.monto_total_centavos)::bigint
              from public.operaciones_vinculadas ov
              where ov.negocio_libro_id = v_libro_negocio.id
                and ov.tipo = 'aporte'
                and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')
                and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
            ), 0),
          coalesce(max(a.numero), 0)::integer
        into v_capital_vigente, v_corte_inv
        from public.renglones r
        join public.asientos a on a.id = r.asiento_id
        where r.cuenta_id = v_cta_capital_neg.id;

        if v_capital_vigente > 0 and v_cta_patrimonio.id is not null then
          perform finperz_privado.registrar_asiento(
            p_libro_personal,
            greatest(v_libro_personal.fecha_arranque, finperz_privado.hoy_en_argentina()),
            'manual',
            left('Inversión inicial en ' || v_negocio.nombre, 300),
            jsonb_build_array(
              jsonb_build_object('cuenta_id', v_inv_id, 'debe', v_capital_vigente::text),
              jsonb_build_object('cuenta_id', v_cta_patrimonio.id, 'haber', v_capital_vigente::text)
            ),
            'persona',
            'app'
          );
        end if;

        -- Arquitecto + N1: guardar el corte de capital siempre que la cuenta tenga movimientos al activar,
        -- aunque el saldo vigente dé $0, para impedir revertir manualmente asientos absorbidos por la apertura.
        if v_corte_inv > 0 then
          insert into finperz_privado.aperturas_espejo (
            negocio_libro_id, rol_espejo, personal_libro_id, corte_numero_asiento
          ) values (
            v_libro_negocio.id, 'inversion_negocios', p_libro_personal, v_corte_inv
          ) on conflict do nothing;
        end if;
      end if;
    end if;
  end if;

  select id into v_pres_id from public.cuentas
  where libro_id = p_libro_personal and padre_id = v_padre_pres.id and negocio_id = p_negocio_sujeto;
  if v_pres_id is null then
    v_codigo := finperz_privado.siguiente_codigo(v_padre_pres);
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, negocio_id)
    values (p_libro_personal, v_padre_pres.id, v_codigo, 'Préstamo a ' || v_negocio.nombre,
            v_padre_pres.tipo, v_padre_pres.naturaleza, v_libro_personal.moneda_base, p_negocio_sujeto)
    returning id into v_pres_id;

    -- S9: espejar préstamos anteriores al arranque (2.1.06.03 del negocio menos pendientes) contra 3.1.01 personal.
    if v_libro_negocio.id is not null and v_cta_patrimonio.id is not null then
      v_cta_deudas_socios_neg := finperz_privado.cuenta_por_rol(v_libro_negocio.id, 'deudas_socios');
      if v_cta_deudas_socios_neg.id is not null then
        select
          coalesce(sum(r.haber - r.debe), 0)::bigint
          - coalesce((
              select sum(ov.monto_total_centavos)::bigint
              from public.operaciones_vinculadas ov
              where ov.negocio_libro_id = v_libro_negocio.id
                and ov.tipo = 'prestamo_a_negocio'
                and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')
                and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
            ), 0)
          + coalesce((
              select sum(ov.monto_total_centavos)::bigint
              from public.operaciones_vinculadas ov
              where ov.negocio_libro_id = v_libro_negocio.id
                and ov.tipo = 'devolucion_prestamo_a_negocio'
                and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')
                and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
            ), 0),
          coalesce(max(a.numero), 0)::integer
        into v_prestamo_vigente, v_corte_pres
        from public.renglones r
        join public.asientos a on a.id = r.asiento_id
        where r.cuenta_id = v_cta_deudas_socios_neg.id;

        if v_prestamo_vigente > 0 then
          perform finperz_privado.registrar_asiento(
            p_libro_personal,
            greatest(v_libro_personal.fecha_arranque, finperz_privado.hoy_en_argentina()),
            'manual',
            left('Préstamo inicial a ' || v_negocio.nombre, 300),
            jsonb_build_array(
              jsonb_build_object('cuenta_id', v_pres_id, 'debe', v_prestamo_vigente::text),
              jsonb_build_object('cuenta_id', v_cta_patrimonio.id, 'haber', v_prestamo_vigente::text)
            ),
            'persona',
            'app'
          );
        end if;

        -- N1 (Experto Contable): guardar el corte siempre que la cuenta tenga movimientos al activar,
        -- aunque el saldo vigente dé $0 (p. ej. préstamo devuelto del todo antes de activar).
        if v_corte_pres > 0 then
          insert into finperz_privado.aperturas_espejo (
            negocio_libro_id, rol_espejo, personal_libro_id, corte_numero_asiento
          ) values (
            v_libro_negocio.id, 'prestamos_a_negocios', p_libro_personal, v_corte_pres
          ) on conflict do nothing;
        end if;
      end if;
    end if;
  end if;

  select id into v_deuda_id from public.cuentas
  where libro_id = p_libro_personal and padre_id = v_padre_deuda.id and negocio_id = p_negocio_sujeto;
  if v_deuda_id is null then
    v_codigo := finperz_privado.siguiente_codigo(v_padre_deuda);
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, negocio_id)
    values (p_libro_personal, v_padre_deuda.id, v_codigo, 'Deuda con ' || v_negocio.nombre,
            v_padre_deuda.tipo, v_padre_deuda.naturaleza, v_libro_personal.moneda_base, p_negocio_sujeto)
    returning id into v_deuda_id;

    -- S9b: espejar deudas anteriores al arranque (1.1.04 del negocio menos pendientes) contra 3.1.01 personal.
    if v_libro_negocio.id is not null and v_cta_patrimonio.id is not null then
      v_cta_socios_neg := finperz_privado.cuenta_por_rol(v_libro_negocio.id, 'socios');
      if v_cta_socios_neg.id is not null then
        select
          coalesce(sum(r.debe - r.haber), 0)::bigint
          - coalesce((
              select sum(ov.monto_total_centavos)::bigint
              from public.operaciones_vinculadas ov
              where ov.negocio_libro_id = v_libro_negocio.id
                and ov.tipo = 'prestamo_de_negocio'
                and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')
                and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
            ), 0)
          + coalesce((
              select sum(ov.monto_total_centavos)::bigint
              from public.operaciones_vinculadas ov
              where ov.negocio_libro_id = v_libro_negocio.id
                and ov.tipo = 'devolucion_prestamo_de_negocio'
                and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')
                and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
            ), 0),
          coalesce(max(a.numero), 0)::integer
        into v_deuda_vigente, v_corte_deuda
        from public.renglones r
        join public.asientos a on a.id = r.asiento_id
        where r.cuenta_id = v_cta_socios_neg.id;

        if v_deuda_vigente > 0 then
          perform finperz_privado.registrar_asiento(
            p_libro_personal,
            greatest(v_libro_personal.fecha_arranque, finperz_privado.hoy_en_argentina()),
            'manual',
            left('Deuda inicial con ' || v_negocio.nombre, 300),
            jsonb_build_array(
              jsonb_build_object('cuenta_id', v_cta_patrimonio.id, 'debe', v_deuda_vigente::text),
              jsonb_build_object('cuenta_id', v_deuda_id, 'haber', v_deuda_vigente::text)
            ),
            'persona',
            'app'
          );
        end if;

        -- N1 (Experto Contable): guardar el corte siempre que la cuenta tenga movimientos al activar,
        -- aunque el saldo vigente dé $0 (p. ej. deuda devuelta del todo antes de activar).
        if v_corte_deuda > 0 then
          insert into finperz_privado.aperturas_espejo (
            negocio_libro_id, rol_espejo, personal_libro_id, corte_numero_asiento
          ) values (
            v_libro_negocio.id, 'deudas_con_negocios', p_libro_personal, v_corte_deuda
          ) on conflict do nothing;
        end if;
      end if;
    end if;
  end if;

  return jsonb_build_object(
    'inversion_id', v_inv_id,
    'prestamo_id', v_pres_id,
    'deuda_id', v_deuda_id
  );
end;
$$;

-- Fuente única de cálculo de disponibles para retiros y devoluciones de préstamo (G6 en bigint).
-- Usa el saldo real de 3.1.02 del negocio (descontando también retiros manuales por fuera de operaciones_vinculadas)
-- y topea devoluciones contra el saldo personal de Inversión en X / Préstamo / Deuda para que nunca queden negativos.
create or replace function finperz_privado.disponibles_negocio_para_retiro(
  p_negocio_libro_id uuid,
  p_personal_libro_id uuid default null,
  p_excluir_operacion_id uuid default null
)
returns table (
  ganancia_disponible bigint,
  inversion_negocio_disponible bigint,
  inversion_personal_saldo bigint,
  inversion_disponible bigint,
  prestamo_a_negocio_disponible bigint,
  prestamo_de_negocio_disponible bigint
)
language plpgsql stable set search_path = '' as $$
declare
  v_negocio_sujeto_id uuid;
  v_cta_capital public.cuentas;
  v_cta_retiros public.cuentas;
  v_cta_socios public.cuentas;
  v_cta_deudas_socios public.cuentas;
  v_resultado_neto bigint := 0;
  v_saldo_3_1_02 bigint := 0;
  v_vinc_total bigint := 0;
  v_vinc_ganancia bigint := 0;
  v_vinc_devolucion bigint := 0;
  v_retiros_externos bigint := 0;
  v_asiento_excluido uuid;
  v_monto_excluido bigint := 0;
  v_inv_neg bigint := 0;
  v_inv_per bigint;
  v_pres_neg bigint := 0;
  v_pres_per bigint;
  v_deuda_neg bigint := 0;
  v_deuda_per bigint;
  v_padre_inv public.cuentas;
  v_padre_pres public.cuentas;
  v_padre_deuda public.cuentas;
begin
  select sujeto_id into strict v_negocio_sujeto_id from public.libros where id = p_negocio_libro_id;

  v_cta_capital := finperz_privado.cuenta_por_rol(p_negocio_libro_id, 'capital');
  v_cta_retiros := finperz_privado.cuenta_por_rol(p_negocio_libro_id, 'retiros_titular');
  v_cta_socios := finperz_privado.cuenta_por_rol(p_negocio_libro_id, 'socios');
  v_cta_deudas_socios := finperz_privado.cuenta_por_rol(p_negocio_libro_id, 'deudas_socios');

  if p_excluir_operacion_id is not null then
    select asiento_negocio_id, monto_total_centavos into v_asiento_excluido, v_monto_excluido
    from public.operaciones_vinculadas
    where id = p_excluir_operacion_id and tipo = 'retiro';
    v_monto_excluido := coalesce(v_monto_excluido, 0);
  end if;

  select coalesce(sum(
    case
      when c.rol = 'resultados_acumulados' or c.tipo = 'ingreso' then r.haber - r.debe
      when c.tipo = 'egreso' then -(r.debe - r.haber)
      else 0
    end
  ), 0)::bigint
  into v_resultado_neto
  from public.renglones r
  join public.cuentas c on c.id = r.cuenta_id
  where c.libro_id = p_negocio_libro_id;

  if v_cta_retiros.id is not null then
    select coalesce(sum(r.debe - r.haber), 0)::bigint into v_saldo_3_1_02
    from public.renglones r
    where r.cuenta_id = v_cta_retiros.id
      and (v_asiento_excluido is null or r.asiento_id <> v_asiento_excluido);
  end if;

  select
    coalesce(sum(ov.monto_total_centavos), 0)::bigint,
    coalesce(sum(ov.monto_ganancia_centavos), 0)::bigint,
    coalesce(sum(ov.monto_devolucion_centavos), 0)::bigint
  into v_vinc_total, v_vinc_ganancia, v_vinc_devolucion
  from public.operaciones_vinculadas ov
  where ov.negocio_libro_id = p_negocio_libro_id
    and ov.tipo = 'retiro'
    and (p_excluir_operacion_id is null or ov.id <> p_excluir_operacion_id)
    and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id);

  v_retiros_externos := greatest(v_saldo_3_1_02 - v_vinc_total, 0);
  ganancia_disponible := greatest(v_resultado_neto - v_vinc_ganancia - v_retiros_externos, 0);

  if v_cta_capital.id is not null then
    select coalesce(sum(r.haber - r.debe), 0)::bigint - v_vinc_devolucion
    into v_inv_neg
    from public.renglones r
    where r.cuenta_id = v_cta_capital.id;
  end if;
  inversion_negocio_disponible := greatest(v_inv_neg, 0);

  if v_cta_deudas_socios.id is not null then
    select coalesce(sum(r.haber - r.debe), 0)::bigint into v_pres_neg
    from public.renglones r where r.cuenta_id = v_cta_deudas_socios.id;
  end if;
  if v_cta_socios.id is not null then
    select coalesce(sum(r.debe - r.haber), 0)::bigint into v_deuda_neg
    from public.renglones r where r.cuenta_id = v_cta_socios.id;
  end if;

  if p_personal_libro_id is not null then
    v_padre_inv := finperz_privado.cuenta_por_rol(p_personal_libro_id, 'inversion_negocios');
    v_padre_pres := finperz_privado.cuenta_por_rol(p_personal_libro_id, 'prestamos_a_negocios');
    v_padre_deuda := finperz_privado.cuenta_por_rol(p_personal_libro_id, 'deudas_con_negocios');

    select coalesce(sum(r.debe - r.haber), 0)::bigint into v_inv_per
    from public.cuentas c
    left join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_personal_libro_id and c.padre_id = v_padre_inv.id and c.negocio_id = v_negocio_sujeto_id;

    select coalesce(sum(r.debe - r.haber), 0)::bigint into v_pres_per
    from public.cuentas c
    left join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_personal_libro_id and c.padre_id = v_padre_pres.id and c.negocio_id = v_negocio_sujeto_id;

    select coalesce(sum(r.haber - r.debe), 0)::bigint into v_deuda_per
    from public.cuentas c
    left join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_personal_libro_id and c.padre_id = v_padre_deuda.id and c.negocio_id = v_negocio_sujeto_id;

    inversion_personal_saldo := coalesce(v_inv_per, 0);
    inversion_disponible := greatest(least(inversion_negocio_disponible, inversion_personal_saldo), 0);
    prestamo_a_negocio_disponible := greatest(least(greatest(v_pres_neg, 0), coalesce(v_pres_per, 0)), 0);
    prestamo_de_negocio_disponible := greatest(least(greatest(v_deuda_neg, 0), coalesce(v_deuda_per, 0)), 0);
  else
    inversion_personal_saldo := inversion_negocio_disponible;
    inversion_disponible := inversion_negocio_disponible;
    prestamo_a_negocio_disponible := greatest(v_pres_neg, 0);
    prestamo_de_negocio_disponible := greatest(v_deuda_neg, 0);
  end if;

  return next;
end;
$$;

create or replace function public.disponibles_negocio_personal(p_negocio_libro_id uuid)
returns table (
  ganancia_disponible bigint,
  inversion_negocio_disponible bigint,
  inversion_personal_saldo bigint,
  inversion_disponible bigint,
  prestamo_a_negocio_disponible bigint,
  prestamo_de_negocio_disponible bigint
)
language plpgsql security definer stable set search_path = '' as $$
declare
  v_sujeto_id uuid;
  v_personal_libro_id uuid;
begin
  select l.sujeto_id into v_sujeto_id
  from public.libros l
  where l.id = p_negocio_libro_id and l.plan = 'negocio';

  if v_sujeto_id is null or not public.es_dueno(v_sujeto_id) then
    return;
  end if;

  select l.id into v_personal_libro_id
  from public.sujetos s
  join public.membresias m on m.sujeto_id = s.id and m.usuario_id = auth.uid() and m.rol = 'dueño'
  join public.libros l on l.sujeto_id = s.id and l.plan = 'personal'
  where s.clase = 'personal'
    and exists (select 1 from public.cuentas c where c.libro_id = l.id)
  limit 1;

  return query
  select d.*
  from finperz_privado.disponibles_negocio_para_retiro(p_negocio_libro_id, v_personal_libro_id, null) d;
end;
$$;

revoke all on function public.disponibles_negocio_personal(uuid) from public, anon, authenticated, service_role;
grant execute on function public.disponibles_negocio_personal(uuid) to authenticated;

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
  v_fecha_arranque date;
  v_negocio record;
  v_negocios_bloqueados uuid[] := '{}';
  v_negocios_nuevos uuid[] := '{}';
  v_negocio_id uuid;
begin
  if v_usuario is null or coalesce(auth.jwt()->>'aal', '') <> 'aal2' then
    raise insufficient_privilege;
  end if;

  -- Serializar inicializaciones concurrentes y coordinar con altas de negocio del mismo titular
  -- (crear_sujeto, responder_negocio, guardar_estructura) antes de tomar cualquier bloqueo de libro:
  -- evita dos primeras activaciones en paralelo y cierra la ventana de alta de negocio durante la activación (B1/B2).
  perform finperz_privado.coordinar_altas_del_titular();

  -- Bloquear primero los libros de los negocios unipersonales de la persona (ordenados por id)
  -- antes de crear o tomar el libro personal: evita carreras con registrar_operacion_vinculada
  -- del contador, respeta el orden negocio -> personal (sin deadlocks) y repite hasta estabilizar
  -- por si un negocio nuevo se confirmó mientras esperábamos el lock de un negocio anterior (Codex v9/v10).
  loop
    select coalesce(array_agg(sub.sujeto_id order by sub.libro_id), '{}'::uuid[])
    into v_negocios_nuevos
    from (
      select s.id as sujeto_id, l.id as libro_id
      from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      join public.membresias m on m.sujeto_id = s.id and m.usuario_id = v_usuario and m.rol = 'dueño'
      where l.plan = 'negocio'
        and s.clase = 'negocio'
        and s.tipo = 'persona_humana'
        and not (s.id = any(v_negocios_bloqueados))
      order by l.id
      for update of l
    ) sub;

    exit when cardinality(v_negocios_nuevos) = 0;
    v_negocios_bloqueados := v_negocios_bloqueados || v_negocios_nuevos;
  end loop;

  -- Si la persona ya tiene su sujeto personal (creado por cuestionario o antes), lo reusamos.
  select s.id, l.id into v_sujeto_id, v_libro_id
  from public.sujetos s
  join public.membresias m on m.sujeto_id = s.id and m.usuario_id = v_usuario and m.rol = 'dueño'
  left join public.libros l on l.sujeto_id = s.id and l.plan = 'personal'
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
    insert into public.libros (sujeto_id, nombre, plan, moneda_base, fecha_arranque)
    values (v_sujeto_id, 'Personal', 'personal', 'ARS', finperz_privado.hoy_en_argentina())
    returning id, fecha_arranque into v_libro_id, v_fecha_arranque;
  else
    select fecha_arranque into strict v_fecha_arranque from public.libros where id = v_libro_id for update; -- resguardo de serialización (m1b): bloquea el libro personal existente para evitar carreras en inicializaciones concurrentes
  end if;

  if not exists (select 1 from public.cuentas where libro_id = v_libro_id) then
    -- Ventana R0 -> activación: si R0 creó el libro personal antes (sin plan), la fecha de arranque real
    -- se fija en hoy al activar Mis finanzas, antes de clasificar M4 y de abrir saldos.
    if v_fecha_arranque <> finperz_privado.hoy_en_argentina() then
      v_fecha_arranque := finperz_privado.hoy_en_argentina();
      update public.libros set fecha_arranque = v_fecha_arranque where id = v_libro_id;
    end if;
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

  -- M4: si había operaciones vinculadas cargadas cuando todavía no existía libro personal:
  -- - las anteriores a fecha_arranque ya están reflejadas en los saldos iniciales de la persona,
  --   quedan marcadas incluida_en_apertura y entran en la apertura de Inversión en X sin generar propuesta contra Banco;
  -- - las de fecha_arranque en adelante pasan a pendiente_personal con propuesta en la bandeja del dueño.
  for v_negocio in
    select ov.id, ov.tipo, ov.monto_total_centavos, ov.creado_por, ov.negocio_sujeto_id, a.fecha, s.nombre as negocio_nombre
    from public.operaciones_vinculadas ov
    join public.asientos a on a.id = ov.asiento_negocio_id
    join public.sujetos s on s.id = ov.negocio_sujeto_id
    where ov.persona_usuario_id = v_usuario
      and ov.negocio_sujeto_id = any(v_negocios_bloqueados)
      and ov.estado_espejo = 'sin_libro_personal'
      and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
  loop
    if v_negocio.fecha < v_fecha_arranque then
      -- Solo marcar incluida_en_apertura si la cuenta espejo correspondiente todavía no existe
      -- (asegurar_cuentas_espejo_negocio la abrirá con este monto en esta misma transacción).
      if not exists (
        select 1
        from public.cuentas c
        join public.cuentas p on p.id = c.padre_id
        where c.libro_id = v_libro_id
          and c.negocio_id = v_negocio.negocio_sujeto_id
          and p.rol = case
            when v_negocio.tipo in ('aporte', 'retiro') then 'inversion_negocios'
            when v_negocio.tipo in ('prestamo_a_negocio', 'devolucion_prestamo_a_negocio') then 'prestamos_a_negocios'
            when v_negocio.tipo in ('prestamo_de_negocio', 'devolucion_prestamo_de_negocio') then 'deudas_con_negocios'
          end
      ) then
        update public.operaciones_vinculadas
        set personal_libro_id = v_libro_id, estado_espejo = 'incluida_en_apertura'
        where id = v_negocio.id;
      end if;
    else
      update public.operaciones_vinculadas
      set personal_libro_id = v_libro_id, estado_espejo = 'pendiente_personal'
      where id = v_negocio.id;

      insert into public.propuestas_personales (
        libro_id, origen, texto_original, fecha, tipo_movimiento, monto_centavos,
        operacion_vinculada_id, estado, creada_por, actor_tipo
      ) values (
        v_libro_id, 'espejo_contador',
        finperz_privado.texto_propuesta_espejo(v_negocio.tipo, v_negocio.negocio_nombre),
        v_negocio.fecha, v_negocio.tipo || '_espejo', v_negocio.monto_total_centavos,
        v_negocio.id, 'pendiente', v_negocio.creado_por, 'persona'
      );
    end if;
  end loop;

  -- Asegurar cuentas espejo únicamente para los negocios efectivamente bloqueados en el paso 1
  -- (después de clasificar M4 para que lo anterior al arranque entre en la apertura sin doble conteo).
  foreach v_negocio_id in array v_negocios_bloqueados loop
    perform finperz_privado.asegurar_cuentas_espejo_negocio(v_libro_id, v_negocio_id);
  end loop;

  return jsonb_build_object(
    'sujeto_id', v_sujeto_id,
    'libro_id', v_libro_id,
    'cuentas_desde_cuestionario', v_creadas
  );
end;
$$;

-- 7b. Comando: registrar_saldos_iniciales_personales (decisión de Cristian en #141).
-- Registra la apertura única del libro personal (saldos iniciales de cuentas propias contra 3.1.01 Patrimonio inicial).
create or replace function finperz_privado.registrar_saldos_iniciales_personales(
  p_libro uuid,
  p_datos jsonb,
  p_actor_tipo text,
  p_canal text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_cta_patrimonio public.cuentas;
  v_item jsonb;
  v_cuenta public.cuentas;
  v_monto bigint;
  v_vistos uuid[] := '{}';
  v_total_activos bigint := 0;
  v_total_pasivos bigint := 0;
  v_neto bigint;
  v_renglones jsonb := '[]'::jsonb;
  v_asiento jsonb;
begin
  if p_actor_tipo <> 'persona' then
    raise insufficient_privilege using message = 'Solo una persona puede cargar los saldos iniciales de Mis finanzas.';
  end if;

  select * into v_libro from public.libros
    where id = p_libro and plan = 'personal' and public.es_dueno(sujeto_id) for no key update;
  if not found then raise insufficient_privilege; end if;

  if jsonb_typeof(p_datos->'saldos') is distinct from 'array' or jsonb_array_length(p_datos->'saldos') = 0 then
    raise sqlstate 'FZ400' using message = 'saldos: indicá al menos una cuenta con saldo inicial mayor a cero.';
  end if;

  for v_item in select * from jsonb_array_elements(p_datos->'saldos') loop
    if coalesce(v_item->>'monto_centavos', '') !~ '^[0-9]{1,18}$' or (v_item->>'monto_centavos')::bigint <= 0 then
      raise sqlstate 'FZ400' using message = 'saldos: cada importe tiene que ser mayor a cero.';
    end if;
    v_monto := (v_item->>'monto_centavos')::bigint;

    select * into v_cuenta from public.cuentas
    where id = (v_item->>'cuenta_id')::uuid and libro_id = p_libro and activa and imputable;
    if not found then
      raise sqlstate 'FZ400' using message = 'saldos: elegí cuentas activas del libro personal.';
    end if;
    if v_cuenta.negocio_id is not null or v_cuenta.tipo not in ('activo', 'pasivo') then
      raise sqlstate 'FZ409' using constraint = 'saldos_iniciales_cuenta_invalida',
        message = 'Los saldos iniciales solo se cargan sobre tus cuentas personales (efectivo, bancos, billeteras, tarjetas, inversiones o préstamos).';
    end if;
    if v_cuenta.id = any(v_vistos) then
      raise sqlstate 'FZ400' using message = 'saldos: no repitas la misma cuenta.';
    end if;
    v_vistos := array_append(v_vistos, v_cuenta.id);

    if v_cuenta.tipo = 'activo' then
      v_total_activos := v_total_activos + v_monto;
      v_renglones := v_renglones || jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cuenta.id, 'debe', v_monto::text)
      );
    else
      v_total_pasivos := v_total_pasivos + v_monto;
      v_renglones := v_renglones || jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cuenta.id, 'haber', v_monto::text)
      );
    end if;
  end loop;

  v_neto := v_total_activos - v_total_pasivos;
  if v_neto <> 0 then
    v_cta_patrimonio := finperz_privado.cuenta_por_rol(p_libro, 'patrimonio_inicial');
    if v_cta_patrimonio.id is null then
      raise sqlstate 'FZ409' using message = 'El libro personal no tiene la cuenta de patrimonio inicial.';
    end if;
    if v_neto > 0 then
      v_renglones := v_renglones || jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cta_patrimonio.id, 'haber', v_neto::text)
      );
    else
      v_renglones := v_renglones || jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cta_patrimonio.id, 'debe', (-v_neto)::text)
      );
    end if;
  end if;

  v_asiento := finperz_privado.registrar_asiento(
    p_libro,
    v_libro.fecha_arranque,
    'apertura',
    'Saldos iniciales de Mis finanzas',
    v_renglones,
    p_actor_tipo,
    p_canal
  );

  perform finperz_privado.auditar(v_libro.sujeto_id, 'registrar_saldos_iniciales_personales', jsonb_build_object(
    'libro_id', p_libro, 'asiento_id', v_asiento->>'id', 'cuentas', array_length(v_vistos, 1)));

  return jsonb_build_object(
    'asiento_id', v_asiento->>'id',
    'numero', (v_asiento->>'numero')::integer,
    'cuentas', array_length(v_vistos, 1)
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
    where id = p_libro and plan = 'personal' and public.es_dueno(sujeto_id) for no key update;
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
    where id = p_libro and plan = 'personal' and public.es_dueno(sujeto_id) for no key update;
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
    where id = p_libro and plan = 'personal' and public.es_dueno(sujeto_id) for no key update;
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
  if v_origen.negocio_id is not null or v_destino.negocio_id is not null
     or v_origen.rol = 'ganancias_negocios' or v_destino.rol = 'ganancias_negocios' then
    raise sqlstate 'FZ409' using constraint = 'movimiento_personal_cuenta_reservada',
      message = 'Las cuentas espejo de tus negocios y Ganancias de mis negocios solo se mueven por operaciones vinculadas.';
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
    where id = p_libro and plan = 'personal' and public.es_dueno(sujeto_id);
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
  if v_origen is not null then
    if not exists (select 1 from public.cuentas where id = v_origen and libro_id = p_libro and activa and imputable) then
      raise sqlstate 'FZ400' using message = 'cuenta_origen_id no corresponde a este libro.';
    end if;
    if exists (select 1 from public.cuentas where id = v_origen and (negocio_id is not null or rol = 'ganancias_negocios')) then
      raise sqlstate 'FZ409' using constraint = 'movimiento_personal_cuenta_reservada',
        message = 'Las cuentas espejo de tus negocios y Ganancias de mis negocios solo se mueven por operaciones vinculadas.';
    end if;
  end if;
  if v_destino is not null then
    if not exists (select 1 from public.cuentas where id = v_destino and libro_id = p_libro and activa and imputable) then
      raise sqlstate 'FZ400' using message = 'cuenta_destino_id no corresponde a este libro.';
    end if;
    if exists (select 1 from public.cuentas where id = v_destino and (negocio_id is not null or rol = 'ganancias_negocios')) then
      raise sqlstate 'FZ409' using constraint = 'movimiento_personal_cuenta_reservada',
        message = 'Las cuentas espejo de tus negocios y Ganancias de mis negocios solo se mueven por operaciones vinculadas.';
    end if;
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
  v_negocio_libro_id uuid;
  v_prop public.propuestas_personales;
  v_origen_id uuid;
  v_destino_id uuid;
  v_cta_personal_id uuid;
  v_res jsonb;
  v_asiento_id uuid;
  v_op public.operaciones_vinculadas;
  v_negocio public.sujetos;
  v_cuentas_espejo jsonb;
  v_cta_ganancias public.cuentas;
  v_disp record;
  v_ganancia bigint;
  v_devolucion bigint;
  v_saldo_cuenta bigint;
  v_renglones jsonb := '[]'::jsonb;
begin
  if p_actor_tipo <> 'persona' then
    raise insufficient_privilege using message = 'Solo una persona puede confirmar propuestas de Mis finanzas.';
  end if;

  if not exists (
    select 1 from public.libros
    where id = p_libro and plan = 'personal' and public.es_dueno(sujeto_id)
  ) then
    raise insufficient_privilege;
  end if;

  -- Si la propuesta es espejo de una operación vinculada, bloqueamos primero el libro del negocio
  -- y después el personal (mismo orden que registrar_operacion_vinculada) para evitar carreras y deadlocks.
  select ov.negocio_libro_id into v_negocio_libro_id
  from public.propuestas_personales pr
  join public.operaciones_vinculadas ov on ov.id = pr.operacion_vinculada_id
  where pr.id = (p_datos->>'propuesta_id')::uuid
    and pr.libro_id = p_libro;

  if v_negocio_libro_id is not null then
    perform 1 from public.libros where id = v_negocio_libro_id for update;
  end if;

  select * into v_libro from public.libros
    where id = p_libro and plan = 'personal' and public.es_dueno(sujeto_id) for update;
  if not found then raise insufficient_privilege; end if;

  select * into v_prop from public.propuestas_personales
  where id = (p_datos->>'propuesta_id')::uuid and libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  if v_prop.estado <> 'pendiente' then
    raise sqlstate 'FZ409' using message = 'La propuesta ya fue resuelta.';
  end if;

  if v_prop.tipo_movimiento in (
    'retiro_espejo', 'aporte_espejo',
    'prestamo_a_negocio_espejo', 'devolucion_prestamo_a_negocio_espejo',
    'prestamo_de_negocio_espejo', 'devolucion_prestamo_de_negocio_espejo'
  ) then
    select * into strict v_op from public.operaciones_vinculadas where id = v_prop.operacion_vinculada_id for update;
    select * into strict v_negocio from public.sujetos where id = v_op.negocio_sujeto_id;

    v_cta_personal_id := coalesce(
      nullif(p_datos->>'cuenta_personal_id', '')::uuid,
      nullif(p_datos->>'cuenta_destino_id', '')::uuid,
      nullif(p_datos->>'cuenta_origen_id', '')::uuid,
      v_prop.cuenta_destino_id,
      v_prop.cuenta_origen_id
    );
    if v_cta_personal_id is null or not exists (
      select 1 from public.cuentas
      where id = v_cta_personal_id and libro_id = p_libro and activa and imputable
        and tipo = 'activo' and negocio_id is null
    ) then
      raise sqlstate 'FZ400' using message = 'Elegí una cuenta personal propia (efectivo, banco o billetera) para completar la operación.';
    end if;

    v_cuentas_espejo := finperz_privado.asegurar_cuentas_espejo_negocio(p_libro, v_negocio.id);

    if v_prop.tipo_movimiento = 'retiro_espejo' then
      v_cta_ganancias := finperz_privado.cuenta_por_rol(p_libro, 'ganancias_negocios');
      select * into v_disp
      from finperz_privado.disponibles_negocio_para_retiro(v_op.negocio_libro_id, p_libro, v_op.id);

      if p_datos ? 'monto_ganancia_centavos' or p_datos ? 'monto_devolucion_centavos' then
        v_ganancia := coalesce((p_datos->>'monto_ganancia_centavos')::bigint, 0);
        v_devolucion := coalesce((p_datos->>'monto_devolucion_centavos')::bigint, 0);
        if v_ganancia < 0 or v_devolucion < 0 or v_ganancia + v_devolucion <> v_op.monto_total_centavos then
          raise sqlstate 'FZ400' using message = 'El reparto entre ganancia y devolución tiene que sumar el total del retiro.';
        end if;
      else
        v_ganancia := v_op.monto_ganancia_centavos;
        v_devolucion := v_op.monto_devolucion_centavos;
      end if;

      if v_ganancia > v_disp.ganancia_disponible then
        raise sqlstate 'FZ409' using constraint = 'retiro_supera_ganancia_disponible',
          message = format('Lo retirado como ganancia supera la ganancia disponible ($ %s).',
            finperz_privado.formato_pesos_ar(v_disp.ganancia_disponible));
      end if;
      if v_devolucion > v_disp.inversion_disponible then
        raise sqlstate 'FZ409' using constraint = 'retiro_supera_inversion_disponible',
          message = format('La devolución supera tu inversión disponible ($ %s): la inversión no puede quedar negativa.',
            finperz_privado.formato_pesos_ar(v_disp.inversion_disponible));
      end if;

      v_renglones := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cta_personal_id, 'debe', v_op.monto_total_centavos::text)
      );
      if v_ganancia > 0 then
        v_renglones := v_renglones || jsonb_build_array(
          jsonb_build_object('cuenta_id', v_cta_ganancias.id, 'haber', v_ganancia::text)
        );
      end if;
      if v_devolucion > 0 then
        v_renglones := v_renglones || jsonb_build_array(
          jsonb_build_object('cuenta_id', v_cuentas_espejo->>'inversion_id', 'haber', v_devolucion::text)
        );
      end if;

    elsif v_prop.tipo_movimiento = 'aporte_espejo' then
      v_renglones := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'inversion_id', 'debe', v_op.monto_total_centavos::text),
        jsonb_build_object('cuenta_id', v_cta_personal_id, 'haber', v_op.monto_total_centavos::text)
      );

    elsif v_prop.tipo_movimiento = 'prestamo_a_negocio_espejo' then
      v_renglones := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'prestamo_id', 'debe', v_op.monto_total_centavos::text),
        jsonb_build_object('cuenta_id', v_cta_personal_id, 'haber', v_op.monto_total_centavos::text)
      );

    elsif v_prop.tipo_movimiento = 'devolucion_prestamo_a_negocio_espejo' then
      select coalesce(sum(r.debe - r.haber), 0)::bigint into v_saldo_cuenta
      from public.renglones r where r.cuenta_id = (v_cuentas_espejo->>'prestamo_id')::uuid;
      if v_op.monto_total_centavos > greatest(v_saldo_cuenta, 0) then
        raise sqlstate 'FZ409' using constraint = 'devolucion_supera_prestamo_a_negocio',
          message = format('La devolución supera el préstamo vigente al negocio ($ %s).',
            finperz_privado.formato_pesos_ar(greatest(v_saldo_cuenta, 0)));
      end if;
      v_renglones := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cta_personal_id, 'debe', v_op.monto_total_centavos::text),
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'prestamo_id', 'haber', v_op.monto_total_centavos::text)
      );

    elsif v_prop.tipo_movimiento = 'prestamo_de_negocio_espejo' then
      v_renglones := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cta_personal_id, 'debe', v_op.monto_total_centavos::text),
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'deuda_id', 'haber', v_op.monto_total_centavos::text)
      );

    else -- devolucion_prestamo_de_negocio_espejo
      select coalesce(sum(r.haber - r.debe), 0)::bigint into v_saldo_cuenta
      from public.renglones r where r.cuenta_id = (v_cuentas_espejo->>'deuda_id')::uuid;
      if v_op.monto_total_centavos > greatest(v_saldo_cuenta, 0) then
        raise sqlstate 'FZ409' using constraint = 'devolucion_supera_prestamo_de_negocio',
          message = format('La devolución supera la deuda vigente con el negocio ($ %s).',
            finperz_privado.formato_pesos_ar(greatest(v_saldo_cuenta, 0)));
      end if;
      v_renglones := jsonb_build_array(
        jsonb_build_object('cuenta_id', v_cuentas_espejo->>'deuda_id', 'debe', v_op.monto_total_centavos::text),
        jsonb_build_object('cuenta_id', v_cta_personal_id, 'haber', v_op.monto_total_centavos::text)
      );
    end if;

    v_res := finperz_privado.registrar_asiento(
      p_libro, greatest(v_prop.fecha, v_libro.fecha_arranque), 'manual', left(v_prop.texto_original, 300), v_renglones, p_actor_tipo, p_canal
    );
    v_asiento_id := (v_res->>'id')::uuid;

    update public.asientos set operacion_id = v_op.id where id = v_asiento_id;

    if v_prop.tipo_movimiento = 'retiro_espejo' then
      update public.operaciones_vinculadas
      set asiento_personal_id = v_asiento_id,
          estado_espejo = 'completo',
          monto_ganancia_centavos = v_ganancia,
          monto_devolucion_centavos = v_devolucion
      where id = v_op.id;
    else
      update public.operaciones_vinculadas
      set asiento_personal_id = v_asiento_id, estado_espejo = 'completo'
      where id = v_op.id;
    end if;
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
    where id = p_libro and plan = 'personal' and public.es_dueno(sujeto_id) for no key update;
  if not found then raise insufficient_privilege; end if;

  select * into v_prop from public.propuestas_personales
  where id = p_propuesta_id and libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  if v_prop.estado <> 'pendiente' then
    raise sqlstate 'FZ409' using message = 'La propuesta ya fue resuelta.';
  end if;
  if v_prop.operacion_vinculada_id is not null or v_prop.origen = 'espejo_contador' then
    raise sqlstate 'FZ409' using constraint = 'propuesta_espejo_no_descartable',
      message = 'Una operación vinculada con el negocio no se puede descartar desde Mis finanzas. Si fue un error, revertí el asiento en el negocio.';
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
  v_disp record;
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
  where id = (p_datos->>'negocio_libro_id')::uuid and plan = 'negocio'
    and public.tiene_permiso(sujeto_id, 'confirmar_propuestas') for update;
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

  -- La cuenta del negocio en operaciones con el titular tiene que ser un medio de pago disponible
  -- (caja, banco o billetera disponible; nunca ingresos, egresos ni créditos a liquidar).
  select * into v_cta_negocio from public.cuentas
  where id = (p_datos->>'cuenta_negocio_id')::uuid
    and libro_id = v_negocio_libro.id
    and activa
    and imputable
    and tipo = 'activo'
    and (
      codigo ~ '^1\.1\.01\.(01|02|03|04)(\.|$)'
      or rol in ('caja', 'bancos_plataformas')
    );
  if not found then
    raise sqlstate 'FZ400' using message = 'cuenta_negocio_id: elegí un medio de pago activo del negocio (caja, banco o billetera disponible).';
  end if;

  v_cta_capital := finperz_privado.cuenta_por_rol(v_negocio_libro.id, 'capital');
  v_cta_retiros := finperz_privado.cuenta_por_rol(v_negocio_libro.id, 'retiros_titular');
  v_cta_socios := finperz_privado.cuenta_por_rol(v_negocio_libro.id, 'socios');
  v_cta_deudas_socios := finperz_privado.cuenta_por_rol(v_negocio_libro.id, 'deudas_socios');

  -- Buscar libro personal ACTIVO (con plan cargado, S10) del dueño del negocio y bloquearlo después del negocio (orden negocio -> personal).
  -- Si la persona contestó «Sí» en R0 pero todavía no activó Mis finanzas, el libro tiene 0 cuentas y se trata como inactivo
  -- (sin_libro_personal) hasta la activación explícita (decisión 5b).
  select l.* into v_personal_libro
  from public.sujetos s
  join public.membresias m on m.sujeto_id = s.id and m.usuario_id = v_dueno_usuario and m.rol = 'dueño'
  join public.libros l on l.sujeto_id = s.id and l.plan = 'personal'
  where s.clase = 'personal'
    and exists (select 1 from public.cuentas c where c.libro_id = l.id)
  limit 1;

  -- Resguardo defensivo de serialización (orden negocio -> personal): el bloqueo del negocio arriba
  -- ya serializa las carreras de retiros/espejos entre sí; bloquear el libro personal evita carreras
  -- con otros comandos personales simultáneos sin riesgo de deadlock.
  if v_personal_libro.id is not null then
    select * into strict v_personal_libro
    from public.libros
    where id = v_personal_libro.id
    for update;

    -- S11 (provisorio): con Mis finanzas activa, una operación con fecha anterior al arranque
    -- no debe dejar propuesta contra Banco (igual que cuando la carga la dueña). Sin filtrar datos personales al contador (G5).
    if v_fecha < v_personal_libro.fecha_arranque then
      if v_es_dueno_negocio then
        raise sqlstate 'FZ409' using constraint = 'operacion_vinculada_anterior_arranque_personal',
          message = format('La fecha es anterior al inicio del libro (%s).', to_char(v_personal_libro.fecha_arranque, 'DD/MM/YYYY'));
      else
        raise sqlstate 'FZ409' using constraint = 'operacion_vinculada_anterior_arranque_personal',
          message = 'Esta operación con el titular tiene fecha anterior al inicio habilitado y no se puede registrar todavía. Avisale al titular para cargarla.';
      end if;
    end if;
  end if;

  if v_personal_libro.id is not null and v_es_dueno_negocio then
    v_cuentas_espejo := finperz_privado.asegurar_cuentas_espejo_negocio(v_personal_libro.id, v_negocio_sujeto.id);
  end if;

  select * into v_disp
  from finperz_privado.disponibles_negocio_para_retiro(
    v_negocio_libro.id,
    case when v_es_dueno_negocio then v_personal_libro.id else null end,
    null
  );

  if v_tipo = 'retiro' then
    if p_datos ? 'monto_ganancia_centavos' or p_datos ? 'monto_devolucion_centavos' then
      v_ganancia := coalesce((p_datos->>'monto_ganancia_centavos')::bigint, 0);
      v_devolucion := coalesce((p_datos->>'monto_devolucion_centavos')::bigint, 0);
      if v_ganancia < 0 or v_devolucion < 0 or v_ganancia + v_devolucion <> v_monto then
        raise sqlstate 'FZ400' using message = 'El reparto entre ganancia y devolución tiene que sumar el total del retiro.';
      end if;
    else
      v_ganancia := least(v_monto, v_disp.ganancia_disponible);
      v_devolucion := v_monto - v_ganancia;
    end if;

    if v_ganancia > v_disp.ganancia_disponible then
      raise sqlstate 'FZ409' using constraint = 'retiro_supera_ganancia_disponible',
        message = format('Lo retirado como ganancia supera la ganancia disponible ($ %s).',
          finperz_privado.formato_pesos_ar(v_disp.ganancia_disponible));
    end if;
    if v_devolucion > v_disp.inversion_disponible then
      raise sqlstate 'FZ409' using constraint = 'retiro_supera_inversion_disponible',
        message = format('La devolución supera tu inversión disponible ($ %s): la inversión no puede quedar negativa.',
          finperz_privado.formato_pesos_ar(v_disp.inversion_disponible));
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
    if v_monto > v_disp.prestamo_a_negocio_disponible then
      raise sqlstate 'FZ409' using constraint = 'devolucion_supera_prestamo_a_negocio',
        message = format('La devolución supera el préstamo vigente al negocio ($ %s).',
          finperz_privado.formato_pesos_ar(v_disp.prestamo_a_negocio_disponible));
    end if;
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
    if v_monto > v_disp.prestamo_de_negocio_disponible then
      raise sqlstate 'FZ409' using constraint = 'devolucion_supera_prestamo_de_negocio',
        message = format('La devolución supera la deuda vigente con el negocio ($ %s).',
          finperz_privado.formato_pesos_ar(v_disp.prestamo_de_negocio_disponible));
    end if;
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
      and libro_id = v_personal_libro.id and activa and imputable and tipo = 'activo' and negocio_id is null;
    if not found then
      raise sqlstate 'FZ400' using message = 'cuenta_personal_id: elegí una cuenta personal propia activa.';
    end if;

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

  if v_estado_espejo = 'pendiente_personal' then
    insert into public.propuestas_personales (
      libro_id, origen, texto_original, fecha, tipo_movimiento, monto_centavos,
      operacion_vinculada_id, estado, creada_por, actor_tipo
    ) values (
      v_personal_libro.id, 'espejo_contador',
      finperz_privado.texto_propuesta_espejo(v_tipo, v_negocio_sujeto.nombre),
      greatest(v_fecha, v_personal_libro.fecha_arranque), v_tipo || '_espejo', v_monto, v_op_id, 'pendiente', auth.uid(), p_actor_tipo
    )
    returning id into v_prop_id;
  end if;

  perform finperz_privado.auditar(v_negocio_sujeto.id, 'registrar_operacion_vinculada', jsonb_build_object(
    'operacion_id', v_op_id, 'tipo', v_tipo, 'monto_total_centavos', v_monto::text));

  return jsonb_build_object(
    'operacion_id', v_op_id,
    'tipo', v_tipo,
    'asiento_negocio_id', v_asiento_neg_id,
    'asiento_personal_id', case when v_es_dueno_negocio then v_asiento_per_id else null end,
    'estado_espejo', case when v_es_dueno_negocio then v_estado_espejo else null end,
    'monto_total_centavos', v_monto::text,
    'monto_ganancia_centavos', case when v_es_dueno_negocio then v_ganancia::text else null end,
    'monto_devolucion_centavos', case when v_es_dueno_negocio then v_devolucion::text else null end,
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
  v_ia_nvo text := $n$    if p_operacion not in ('proponer_equivalencia', 'asignar_equivalencia', 'resolver_venta_fudo', 'descartar_anulacion_consumo_interno') and p_operacion <> 'proponer_movimiento_personal' then$n$;
  v_when_ant text := $a$    when 'guardar_tablero_inicio' then
      respuesta := finperz_privado.guardar_tablero_inicio((p_datos->>'libro_id')::uuid, p_datos);$a$;
  v_when_nvo text := $n$    when 'guardar_tablero_inicio' then
      respuesta := finperz_privado.guardar_tablero_inicio((p_datos->>'libro_id')::uuid, p_datos);
    when 'inicializar_mis_finanzas' then
      respuesta := finperz_privado.inicializar_mis_finanzas(p_datos);
    when 'registrar_saldos_iniciales_personales' then
      respuesta := finperz_privado.registrar_saldos_iniciales_personales(
        (p_datos->>'libro_id')::uuid, p_datos, v_actor_tipo, v_canal);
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

-- Decisión del CEO (#141, punto 3 del Experto Contable): una operación marcada incluida_en_apertura
-- ya quedó absorbida en la apertura de Mis finanzas; no se puede revertir en el negocio todavía.
-- Dependencia de lock (nota del Arquitecto): esta función lee operaciones_vinculadas sin FOR UPDATE;
-- la serialización frente a inicializar_mis_finanzas depende del bloqueo FOR UPDATE sobre public.libros
-- del negocio al inicio de inicializar_mis_finanzas (M1) y del trigger asientos_preparar
-- (20261201160000_asientos_reversas.sql, FOR NO KEY UPDATE del libro), que corre antes por orden
-- alfabético de triggers (asientos_preparar < asientos_proteger_*). Renombrar triggers rompe la garantía.
create or replace function finperz_privado.proteger_operacion_incluida_en_apertura()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (
    select 1
    from public.operaciones_vinculadas ov
    where ov.asiento_negocio_id = new.revierte_a
      and ov.estado_espejo = 'incluida_en_apertura'
  ) then
    raise sqlstate 'FZ409' using constraint = 'operacion_incluida_en_apertura_sin_reversa',
      message = 'Esta operación con el titular no se puede revertir todavía. Avisale al titular para corregirla.';
  end if;
  return new;
end;
$$;

create trigger asientos_proteger_operacion_incluida_en_apertura
  before insert on public.asientos
  for each row when (new.revierte_a is not null)
  execute function finperz_privado.proteger_operacion_incluida_en_apertura();

revoke all on function finperz_privado.proteger_operacion_incluida_en_apertura() from public, anon, authenticated, service_role, finperz_mcp;

-- Codex #2 / Experto #4 (rv8) + P1 lista permitida: rechazar la reversa de un asiento personal sobre
-- cuentas espejo que no sea ov.asiento_personal_id (protege las tres aperturas: Inversión, Préstamo y Deuda)
-- y rechazar la reversa de un aporte o préstamo si dejaría la inversión o el préstamo vigente por debajo de cero.
-- En aportes, si quien revierte no es el titular, devuelve un mensaje genérico sin fecha ni monto (G5).
-- Dependencia de lock: igual que rv7, la serialización depende del trigger asientos_preparar
-- (FOR NO KEY UPDATE sobre public.libros), que corre antes por orden alfabético.
-- También lee finperz_privado.aperturas_espejo (corte de apertura por libro para Inversión, Préstamo y Deuda).
create or replace function finperz_privado.proteger_reversa_saldo_espejo()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_op public.operaciones_vinculadas;
  v_disp record;
  v_dev record;
  v_padre public.cuentas;
  v_saldo_per bigint := 0;
  v_es_titular boolean;
  v_neg_sujeto_id uuid;
  v_neto_cap bigint := 0;
  v_neto_pres bigint := 0;
  v_neto_deuda bigint := 0;
  v_orig_numero integer;
begin
  -- Lista permitida en libro personal (P1): una reversa de un asiento personal que toca una cuenta espejo
  -- solo se acepta si ese asiento es ov.asiento_personal_id de una operación vinculada.
  if exists (
    select 1
    from public.libros l
    join public.renglones r on r.asiento_id = new.revierte_a
    join public.cuentas c on c.id = r.cuenta_id
    join public.cuentas p on p.id = c.padre_id
    where l.id = new.libro_id
      and l.plan = 'personal'
      and c.negocio_id is not null
      and p.rol in ('inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios')
  ) and not exists (
    select 1
    from public.operaciones_vinculadas ov
    where ov.asiento_personal_id = new.revierte_a
  ) then
    raise sqlstate 'FZ409' using constraint = 'reversa_espejo_personal_no_permitida',
      message = 'No se puede revertir manualmente este asiento sobre una cuenta vinculada a un negocio.';
  end if;

  select * into v_op
  from public.operaciones_vinculadas
  where asiento_negocio_id = new.revierte_a
     or asiento_personal_id = new.revierte_a
  limit 1;

  if not found then
    -- Resguardo comercial para asientos manuales de préstamos/deudas con el titular (Codex vuelta 6):
    -- si un asiento manual en un negocio unipersonal aumentó deudas_socios (2.1.06.03) o socios (1.1.04)
    -- y ya tiene devoluciones registradas, revertirlo dejaría el saldo vigente por debajo de cero.
    select l.sujeto_id into v_neg_sujeto_id
    from public.libros l
    join public.sujetos s on s.id = l.sujeto_id
    where l.id = new.libro_id
      and l.plan = 'negocio'
      and s.clase = 'negocio'
      and s.tipo = 'persona_humana';

    if v_neg_sujeto_id is not null then
      select
        coalesce(sum(case when c.rol = 'capital' then r.haber - r.debe else 0 end), 0)::bigint,
        coalesce(sum(case when c.rol = 'deudas_socios' then r.haber - r.debe else 0 end), 0)::bigint,
        coalesce(sum(case when c.rol = 'socios' then r.debe - r.haber else 0 end), 0)::bigint
      into v_neto_cap, v_neto_pres, v_neto_deuda
      from public.renglones r
      join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = new.revierte_a
        and c.rol in ('capital', 'deudas_socios', 'socios');

      if v_neto_cap > 0 or v_neto_pres > 0 or v_neto_deuda > 0 then
        v_es_titular := public.es_dueno(v_neg_sujeto_id);
        select * into v_disp
        from finperz_privado.disponibles_negocio_para_retiro(new.libro_id, null, null);

        if v_neto_cap > 0 and v_disp.inversion_negocio_disponible < v_neto_cap then
          select a.fecha, ov2.monto_devolucion_centavos as monto
          into v_dev
          from public.operaciones_vinculadas ov2
          join public.asientos a on a.id = ov2.asiento_negocio_id
          where ov2.negocio_libro_id = new.libro_id
            and ov2.tipo = 'retiro'
            and ov2.monto_devolucion_centavos > 0
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov2.asiento_negocio_id)
          order by a.fecha desc, a.numero desc
          limit 1;

          raise sqlstate 'FZ409' using constraint = 'reversa_deja_inversion_negativa',
            message = case
              when not v_es_titular then
                'No se puede revertir este aporte todavía: hay retiros posteriores de este negocio que dependen de él. Revertí primero esos y volvé a intentar.'
              when v_dev.fecha is not null then
                format('No se puede revertir este aporte porque dejaría la inversión por debajo de cero. Revertí primero la devolución del %s ($ %s).',
                  to_char(v_dev.fecha, 'DD/MM/YYYY'), finperz_privado.formato_pesos_ar(v_dev.monto))
              else
                'No se puede revertir este aporte porque dejaría la inversión por debajo de cero. Revertí primero la devolución correspondiente.'
            end;
        end if;

        if v_neto_pres > 0 and v_disp.prestamo_a_negocio_disponible < v_neto_pres then
          select a.fecha, ov2.monto_total_centavos as monto
          into v_dev
          from public.operaciones_vinculadas ov2
          join public.asientos a on a.id = ov2.asiento_negocio_id
          where ov2.negocio_libro_id = new.libro_id
            and ov2.tipo = 'devolucion_prestamo_a_negocio'
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov2.asiento_negocio_id)
          order by a.fecha desc, a.numero desc
          limit 1;

          raise sqlstate 'FZ409' using constraint = 'reversa_deja_prestamo_negativo',
            message = case
              when not v_es_titular then
                'No se puede revertir este préstamo todavía: hay devoluciones posteriores de este negocio que dependen de él. Revertí primero esas y volvé a intentar.'
              when v_dev.fecha is not null then
                format('No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo del %s ($ %s).',
                  to_char(v_dev.fecha, 'DD/MM/YYYY'), finperz_privado.formato_pesos_ar(v_dev.monto))
              else
                'No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo correspondiente.'
            end;
        end if;

        if v_neto_deuda > 0 and v_disp.prestamo_de_negocio_disponible < v_neto_deuda then
          select a.fecha, ov2.monto_total_centavos as monto
          into v_dev
          from public.operaciones_vinculadas ov2
          join public.asientos a on a.id = ov2.asiento_negocio_id
          where ov2.negocio_libro_id = new.libro_id
            and ov2.tipo = 'devolucion_prestamo_de_negocio'
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov2.asiento_negocio_id)
          order by a.fecha desc, a.numero desc
          limit 1;

          raise sqlstate 'FZ409' using constraint = 'reversa_deja_deuda_negativa',
            message = case
              when not v_es_titular then
                'No se puede revertir este préstamo todavía: hay devoluciones posteriores de este negocio que dependen de él. Revertí primero esas y volvé a intentar.'
              when v_dev.fecha is not null then
                format('No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo del %s ($ %s).',
                  to_char(v_dev.fecha, 'DD/MM/YYYY'), finperz_privado.formato_pesos_ar(v_dev.monto))
              else
                'No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo correspondiente.'
            end;
        end if;
      end if;

      -- Resguardo de apertura (Codex v7/v8, Experto N1, Arquitecto): si un asiento manual sobre
      -- capital (3.1.01), deudas_socios (2.1.06.03) o socios (1.1.04) quedó dentro del corte efectivo
      -- (numero <= corte_numero_asiento) tomado bajo el bloqueo FOR UPDATE del libro al abrir Mis finanzas,
      -- rechazar su reversa para no descuadrar ambos libros.
      if v_neto_cap <> 0 or v_neto_pres <> 0 or v_neto_deuda <> 0 then
        v_es_titular := public.es_dueno(v_neg_sujeto_id);
        select a.numero into v_orig_numero
        from public.asientos a
        where a.id = new.revierte_a;

        if v_neto_cap <> 0 and exists (
          select 1
          from finperz_privado.aperturas_espejo ae
          where ae.negocio_libro_id = new.libro_id
            and ae.rol_espejo = 'inversion_negocios'
            and v_orig_numero <= ae.corte_numero_asiento
        ) then
          raise sqlstate 'FZ409' using constraint = 'capital_manual_en_apertura_sin_reversa',
            message = case
              when not v_es_titular then
                'Esta operación con el titular no se puede revertir todavía. Avisale al titular para corregirla.'
              else
                'Esta operación ya fue incluida en la apertura de Mis finanzas y no se puede revertir manualmente todavía.'
            end;
        end if;

        if v_neto_pres <> 0 and exists (
          select 1
          from finperz_privado.aperturas_espejo ae
          where ae.negocio_libro_id = new.libro_id
            and ae.rol_espejo = 'prestamos_a_negocios'
            and v_orig_numero <= ae.corte_numero_asiento
        ) then
          raise sqlstate 'FZ409' using constraint = 'prestamo_manual_en_apertura_sin_reversa',
            message = case
              when not v_es_titular then
                'Esta operación con el titular no se puede revertir todavía. Avisale al titular para corregirla.'
              else
                'Esta operación ya fue incluida en la apertura de Mis finanzas y no se puede revertir manualmente todavía.'
            end;
        end if;

        if v_neto_deuda <> 0 and exists (
          select 1
          from finperz_privado.aperturas_espejo ae
          where ae.negocio_libro_id = new.libro_id
            and ae.rol_espejo = 'deudas_con_negocios'
            and v_orig_numero <= ae.corte_numero_asiento
        ) then
          raise sqlstate 'FZ409' using constraint = 'deuda_manual_en_apertura_sin_reversa',
            message = case
              when not v_es_titular then
                'Esta operación con el titular no se puede revertir todavía. Avisale al titular para corregirla.'
              else
                'Esta operación ya fue incluida en la apertura de Mis finanzas y no se puede revertir manualmente todavía.'
            end;
        end if;
      end if;
    end if;

    return new;
  end if;

  if v_op.tipo not in ('aporte', 'prestamo_a_negocio', 'prestamo_de_negocio') then
    return new;
  end if;

  v_es_titular := coalesce(auth.uid() = v_op.persona_usuario_id, false);

  if v_op.asiento_negocio_id = new.revierte_a then
    select * into v_disp
    from finperz_privado.disponibles_negocio_para_retiro(v_op.negocio_libro_id, null, null);

    if v_op.tipo = 'aporte' and v_disp.inversion_negocio_disponible < v_op.monto_total_centavos then
      select a.fecha, ov2.monto_devolucion_centavos as monto
      into v_dev
      from public.operaciones_vinculadas ov2
      join public.asientos a on a.id = ov2.asiento_negocio_id
      where ov2.negocio_libro_id = v_op.negocio_libro_id
        and ov2.tipo = 'retiro'
        and ov2.monto_devolucion_centavos > 0
        and not exists (select 1 from public.asientos rev where rev.revierte_a = ov2.asiento_negocio_id)
      order by a.fecha desc, a.numero desc
      limit 1;

      raise sqlstate 'FZ409' using constraint = 'reversa_deja_inversion_negativa',
        message = case
          when not v_es_titular then
            'No se puede revertir este aporte todavía: hay retiros posteriores de este negocio que dependen de él. Revertí primero esos y volvé a intentar.'
          when v_dev.fecha is not null then
            format('No se puede revertir este aporte porque dejaría la inversión por debajo de cero. Revertí primero la devolución del %s ($ %s).',
              to_char(v_dev.fecha, 'DD/MM/YYYY'), finperz_privado.formato_pesos_ar(v_dev.monto))
          else
            'No se puede revertir este aporte porque dejaría la inversión por debajo de cero. Revertí primero la devolución correspondiente.'
        end;
    elsif v_op.tipo = 'prestamo_a_negocio' and v_disp.prestamo_a_negocio_disponible < v_op.monto_total_centavos then
      select a.fecha, ov2.monto_total_centavos as monto
      into v_dev
      from public.operaciones_vinculadas ov2
      join public.asientos a on a.id = ov2.asiento_negocio_id
      where ov2.negocio_libro_id = v_op.negocio_libro_id
        and ov2.tipo = 'devolucion_prestamo_a_negocio'
        and not exists (select 1 from public.asientos rev where rev.revierte_a = ov2.asiento_negocio_id)
      order by a.fecha desc, a.numero desc
      limit 1;

      raise sqlstate 'FZ409' using constraint = 'reversa_deja_prestamo_negativo',
        message = case when v_dev.fecha is not null then
          format('No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo del %s ($ %s).',
            to_char(v_dev.fecha, 'DD/MM/YYYY'), finperz_privado.formato_pesos_ar(v_dev.monto))
        else
          'No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo correspondiente.'
        end;
    elsif v_op.tipo = 'prestamo_de_negocio' and v_disp.prestamo_de_negocio_disponible < v_op.monto_total_centavos then
      select a.fecha, ov2.monto_total_centavos as monto
      into v_dev
      from public.operaciones_vinculadas ov2
      join public.asientos a on a.id = ov2.asiento_negocio_id
      where ov2.negocio_libro_id = v_op.negocio_libro_id
        and ov2.tipo = 'devolucion_prestamo_de_negocio'
        and not exists (select 1 from public.asientos rev where rev.revierte_a = ov2.asiento_negocio_id)
      order by a.fecha desc, a.numero desc
      limit 1;

      raise sqlstate 'FZ409' using constraint = 'reversa_deja_deuda_negativa',
        message = case when v_dev.fecha is not null then
          format('No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo del %s ($ %s).',
            to_char(v_dev.fecha, 'DD/MM/YYYY'), finperz_privado.formato_pesos_ar(v_dev.monto))
        else
          'No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo correspondiente.'
        end;
    end if;
  else
    -- Pata personal: verificar el saldo de la cuenta espejo personal correspondiente.
    if v_op.tipo = 'aporte' then
      v_padre := finperz_privado.cuenta_por_rol(v_op.personal_libro_id, 'inversion_negocios');
      select coalesce(sum(r.debe - r.haber), 0)::bigint into v_saldo_per
      from public.cuentas c
      left join public.renglones r on r.cuenta_id = c.id
      where c.libro_id = v_op.personal_libro_id and c.padre_id = v_padre.id and c.negocio_id = v_op.negocio_sujeto_id;

      if v_saldo_per < v_op.monto_total_centavos then
        select a.fecha, ov2.monto_devolucion_centavos as monto
        into v_dev
        from public.operaciones_vinculadas ov2
        join public.asientos a on a.id = ov2.asiento_negocio_id
        where ov2.negocio_libro_id = v_op.negocio_libro_id
          and ov2.tipo = 'retiro'
          and ov2.monto_devolucion_centavos > 0
          and not exists (select 1 from public.asientos rev where rev.revierte_a = ov2.asiento_personal_id)
        order by a.fecha desc, a.numero desc
        limit 1;

        raise sqlstate 'FZ409' using constraint = 'reversa_deja_inversion_negativa',
          message = case
            when not v_es_titular then
              'No se puede revertir este aporte todavía: hay retiros posteriores de este negocio que dependen de él. Revertí primero esos y volvé a intentar.'
            when v_dev.fecha is not null then
              format('No se puede revertir este aporte porque dejaría la inversión por debajo de cero. Revertí primero la devolución del %s ($ %s).',
                to_char(v_dev.fecha, 'DD/MM/YYYY'), finperz_privado.formato_pesos_ar(v_dev.monto))
            else
              'No se puede revertir este aporte porque dejaría la inversión por debajo de cero. Revertí primero la devolución correspondiente.'
          end;
      end if;
    elsif v_op.tipo = 'prestamo_a_negocio' then
      v_padre := finperz_privado.cuenta_por_rol(v_op.personal_libro_id, 'prestamos_a_negocios');
      select coalesce(sum(r.debe - r.haber), 0)::bigint into v_saldo_per
      from public.cuentas c
      left join public.renglones r on r.cuenta_id = c.id
      where c.libro_id = v_op.personal_libro_id and c.padre_id = v_padre.id and c.negocio_id = v_op.negocio_sujeto_id;

      if v_saldo_per < v_op.monto_total_centavos then
        select a.fecha, ov2.monto_total_centavos as monto
        into v_dev
        from public.operaciones_vinculadas ov2
        join public.asientos a on a.id = ov2.asiento_negocio_id
        where ov2.negocio_libro_id = v_op.negocio_libro_id
          and ov2.tipo = 'devolucion_prestamo_a_negocio'
          and not exists (select 1 from public.asientos rev where rev.revierte_a = ov2.asiento_personal_id)
        order by a.fecha desc, a.numero desc
        limit 1;

        raise sqlstate 'FZ409' using constraint = 'reversa_deja_prestamo_negativo',
          message = case when v_dev.fecha is not null then
            format('No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo del %s ($ %s).',
              to_char(v_dev.fecha, 'DD/MM/YYYY'), finperz_privado.formato_pesos_ar(v_dev.monto))
          else
            'No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo correspondiente.'
          end;
      end if;
    elsif v_op.tipo = 'prestamo_de_negocio' then
      v_padre := finperz_privado.cuenta_por_rol(v_op.personal_libro_id, 'deudas_con_negocios');
      select coalesce(sum(r.haber - r.debe), 0)::bigint into v_saldo_per
      from public.cuentas c
      left join public.renglones r on r.cuenta_id = c.id
      where c.libro_id = v_op.personal_libro_id and c.padre_id = v_padre.id and c.negocio_id = v_op.negocio_sujeto_id;

      if v_saldo_per < v_op.monto_total_centavos then
        select a.fecha, ov2.monto_total_centavos as monto
        into v_dev
        from public.operaciones_vinculadas ov2
        join public.asientos a on a.id = ov2.asiento_negocio_id
        where ov2.negocio_libro_id = v_op.negocio_libro_id
          and ov2.tipo = 'devolucion_prestamo_de_negocio'
          and not exists (select 1 from public.asientos rev where rev.revierte_a = ov2.asiento_personal_id)
        order by a.fecha desc, a.numero desc
        limit 1;

        raise sqlstate 'FZ409' using constraint = 'reversa_deja_deuda_negativa',
          message = case when v_dev.fecha is not null then
            format('No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo del %s ($ %s).',
              to_char(v_dev.fecha, 'DD/MM/YYYY'), finperz_privado.formato_pesos_ar(v_dev.monto))
          else
            'No se puede revertir este préstamo porque dejaría el saldo vigente por debajo de cero. Revertí primero la devolución de préstamo correspondiente.'
          end;
      end if;
    end if;
  end if;

  return new;
end;
$$;

create trigger asientos_proteger_reversa_saldo_espejo
  before insert on public.asientos
  for each row when (new.revierte_a is not null)
  execute function finperz_privado.proteger_reversa_saldo_espejo();

revoke all on function finperz_privado.proteger_reversa_saldo_espejo() from public, anon, authenticated, service_role, finperz_mcp;

revoke all on all functions in schema finperz_privado from public, anon, authenticated, service_role;

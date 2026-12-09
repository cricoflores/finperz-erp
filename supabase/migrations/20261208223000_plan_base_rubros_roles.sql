-- R1-A3 (#99): plan base por rubros (corriente / no corriente), roles en vez de códigos fijos,
-- cuentas propias desde 50 (050-999 en clientes y proveedores), moneda en crear_cuenta,
-- IVA inactivo en monotributistas y migración 1 a 1 por id de libros existentes.

-- 1. Columnas nuevas en plan_base y cuentas.
alter table finperz_privado.plan_base
  add column rol text unique,
  add column es_iva boolean not null default false,
  add column digitos_propias smallint not null default 2 check (digitos_propias in (2, 3));

alter table public.cuentas
  add column rol text;

create unique index cuentas_libro_rol_unico on public.cuentas (libro_id, rol) where rol is not null;

-- 2. Nuevo árbol del plan base (decisiones 1-4 y 3 ajustes del Experto Contable).
delete from finperz_privado.plan_base;

insert into finperz_privado.plan_base (
  codigo, nombre, padre, tipo, naturaleza, moneda, subcuentas, semilla, canal, rol, es_iva, digitos_propias
)
select
  modelo.codigo,
  modelo.nombre,
  nullif(regexp_replace(modelo.codigo, '\.?[0-9]+$', ''), ''),
  rubro.tipo,
  coalesce(modelo.naturaleza, rubro.naturaleza),
  modelo.moneda,
  modelo.subcuentas,
  modelo.semilla,
  modelo.canal,
  modelo.rol,
  modelo.es_iva,
  modelo.digitos_propias
from (values
  -- 1 ACTIVO
  ('1',           'ACTIVO',                                                  null::text, null::text, 'rubro',    true,  null::text,              null::text,                false, 2),
  ('1.1',         'Activo corriente',                                        null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('1.1.01',      'Disponibilidades',                                        null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('1.1.01.01',   'Efectivo en poder (caja)',                                null,       null,       'no',       true,  null,                    'caja',                    false, 2),
  ('1.1.01.02',   'Efectivo en otras monedas',                               null,       null,       'opcional', true,  null,                    null,                      false, 2),
  ('1.1.01.03',   'Bancos y plataformas',                                    null,       null,       'opcional', true,  null,                    'bancos_plataformas',      false, 2),
  ('1.1.01.04',   'Cajas de locales',                                        null,       null,       'opcional', true,  null,                    null,                      false, 2),
  ('1.1.01.05',   'Valores a depositar (cheques al día)',                    null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('1.1.01.06',   'Saldos a liquidar',                                       null,       null,       'opcional', true,  null,                    'saldos_a_liquidar',       false, 2),
  ('1.1.01.06.01','Payway a acreditar',                                      null,       null,       'no',       false, 'payway',                'cobro_payway',            false, 2),
  ('1.1.01.06.02','Getnet a acreditar',                                      null,       null,       'no',       false, 'getnet',                'cobro_getnet',            false, 2),
  ('1.1.01.06.03','Nave a acreditar',                                        null,       null,       'no',       false, 'nave',                  'cobro_nave',              false, 2),
  ('1.1.01.06.04','Mercado Pago Delivery a acreditar',                       null,       null,       'no',       false, 'mercado_pago_delivery', 'mp_delivery_a_acreditar', false, 2),
  ('1.1.01.06.05','PedidosYa a acreditar',                                   null,       null,       'no',       false, 'pedidosya',             'cobro_pedidosya',         false, 2),
  ('1.1.01.06.06','Rappi a acreditar',                                       null,       null,       'no',       false, 'rappi',                 'cobro_rappi',             false, 2),
  ('1.1.01.06.07','Uber Eats a acreditar',                                   null,       null,       'no',       false, 'uber_eats',             'cobro_uber_eats',         false, 2),
  ('1.1.02',      'Inversiones de corto plazo',                              null,       null,       'opcional', true,  null,                    null,                      false, 2),
  ('1.1.03',      'Créditos por ventas',                                     null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('1.1.03.01',   'Cuentas corrientes de clientes',                          null,       null,       'opcional', true,  null,                    'cc_clientes',             false, 3),
  ('1.1.03.02',   'Cheques diferidos en cartera',                            null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('1.1.04',      'Préstamos y cuentas de socios',                           null,       null,       'opcional', true,  null,                    'socios',                  false, 2),
  ('1.1.05',      'Otros créditos',                                          null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('1.1.05.01',   'Adelantos al personal',                                   null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('1.1.05.02',   'Retenciones y percepciones de IIBB (SIRCREB)',            null,       null,       'no',       true,  null,                    'sircreb',                 false, 2),
  ('1.1.05.03',   'Retenciones y percepciones de IVA y Ganancias',           null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('1.1.05.04',   'IVA crédito fiscal',                                      null,       null,       'no',       true,  null,                    null,                      true,  2),
  ('1.1.05.05',   'IVA saldo técnico',                                       null,       null,       'no',       true,  null,                    null,                      true,  2),
  ('1.1.05.06',   'IVA libre disponibilidad',                                null,       null,       'no',       true,  null,                    null,                      true,  2),
  ('1.1.06',      'Bienes de cambio',                                        null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('1.1.06.01',   'Mercaderías e insumos',                                   null,       null,       'opcional', true,  null,                    'mercaderias',             false, 2),
  ('1.2',         'Activo no corriente',                                     null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('1.2.01',      'Bienes de uso',                                           null,       null,       'opcional', true,  null,                    null,                      false, 2),
  ('1.2.02',      'Amortización acumulada',                                  'acreedora',null,       'opcional', true,  null,                    'amortizacion_acumulada',  false, 2),
  ('1.2.03',      'Inversiones de largo plazo',                              null,       null,       'opcional', true,  null,                    null,                      false, 2),
  ('1.2.04',      'Intangibles',                                             null,       null,       'opcional', true,  null,                    null,                      false, 2),
  ('1.2.05',      'Depósitos en garantía',                                   null,       null,       'no',       true,  null,                    null,                      false, 2),
  -- 2 PASIVO
  ('2',           'PASIVO',                                                  null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('2.1',         'Pasivo corriente',                                        null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('2.1.01',      'Deudas comerciales',                                      null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('2.1.01.01',   'Proveedores',                                             null,       null,       'opcional', true,  null,                    'proveedores',             false, 3),
  ('2.1.01.02',   'Servicios y gastos devengados a pagar',                   null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.01.03',   'Cheques diferidos emitidos a pagar',                      null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.02',      'Tarjetas de crédito a pagar',                             null,       null,       'opcional', true,  null,                    'tarjetas_credito',        false, 2),
  ('2.1.03',      'Remuneraciones y cargas sociales',                        null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('2.1.03.01',   'Sueldos y jornales a pagar',                              null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.03.02',   'Cargas sociales a pagar',                                 null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.03.03',   'SAC a pagar (provisión)',                                 null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.03.04',   'Vacaciones a pagar (provisión)',                          null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.04',      'Deudas fiscales',                                         null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('2.1.04.01',   'Monotributo a pagar',                                     null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.04.02',   'Tasa municipal a pagar',                                  null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.04.03',   'IIBB a pagar',                                            null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.04.04',   'IVA débito fiscal',                                       null,       null,       'no',       true,  null,                    null,                      true,  2),
  ('2.1.04.05',   'IVA a pagar',                                             null,       null,       'no',       true,  null,                    null,                      true,  2),
  ('2.1.05',      'Préstamos de corto plazo',                                null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('2.1.05.01',   'Intereses a pagar',                                       null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.06',      'Otras deudas',                                            null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('2.1.06.01',   'Propinas a distribuir',                                   null,       null,       'no',       true,  null,                    'propinas',                false, 2),
  ('2.1.06.02',   'Señas de clientes',                                       null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('2.1.06.03',   'Deudas con socios',                                       null,       null,       'opcional', true,  null,                    null,                      false, 2),
  ('2.2',         'Pasivo no corriente',                                     null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('2.2.01',      'Préstamos de largo plazo',                                null,       null,       'opcional', true,  null,                    null,                      false, 2),
  -- 3 PATRIMONIO NETO
  ('3',           'PATRIMONIO NETO',                                         null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('3.1',         'Capital',                                                 null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('3.1.01',      'Capital del titular',                                     null,       null,       'no',       true,  null,                    'capital',                 false, 2),
  ('3.1.02',      'Cuenta particular del titular (retiros y aportes)',       null,       null,       'no',       true,  null,                    'retiros_titular',         false, 2),
  ('3.2',         'Resultados',                                              null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('3.2.01',      'Resultados acumulados',                                   null,       null,       'no',       true,  null,                    'resultados_acumulados',   false, 2),
  ('3.2.02',      'Resultado del ejercicio',                                 null,       null,       'no',       true,  null,                    null,                      false, 2),
  -- 4 INGRESOS
  ('4',           'INGRESOS',                                                null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('4.1',         'Ventas',                                                  null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('4.1.01',      'Ventas de salón',                                         null,       null,       'no',       true,  null,                    'ventas_salon',            false, 2),
  ('4.1.02',      'Ventas por delivery y apps',                              null,       null,       'no',       true,  null,                    'ventas_delivery',         false, 2),
  ('4.1.03',      'Descuentos y promociones de apps',                        'deudora',  null,       'no',       true,  null,                    'descuentos_apps',         false, 2),
  -- 5 EGRESOS
  ('5',           'EGRESOS',                                                 null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('5.1',         'Costo de ventas',                                         null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('5.1.01',      'Costo de mercadería vendida',                             null,       null,       'no',       true,  null,                    'cmv',                     false, 2),
  ('5.2',         'Gastos de personal',                                      null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('5.2.01',      'Sueldos y jornales',                                      null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.2.02',      'Cargas sociales',                                         null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.2.03',      'SAC y vacaciones',                                        null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.2.04',      'Personal eventual',                                       null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3',         'Gastos de funcionamiento',                                null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('5.3.01',      'Alquiler',                                                null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3.02',      'Energía eléctrica',                                       null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3.03',      'Gas, agua e internet',                                    null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3.04',      'Mantenimiento y limpieza',                                null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3.05',      'Comisiones de tarjetas, QR y apps',                       null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3.06',      'Gastos bancarios e impuesto a débitos y créditos',        null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3.07',      'Gastos varios',                                           null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3.08',      'Amortizaciones',                                          null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3.09',      'Publicidad y promociones',                                null,       null,       'no',       true,  null,                    'publicidad',              false, 2),
  ('5.3.10',      'Honorarios',                                              null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3.11',      'Software y suscripciones',                                null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.3.12',      'Seguros',                                                 null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.4',         'Impuestos',                                               null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('5.4.01',      'Monotributo – componente impositivo',                     null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.4.02',      'Monotributo – aportes del titular',                       null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.4.03',      'IIBB – régimen simplificado',                             null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.4.04',      'Tasa municipal',                                          null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.5',         'Resultados financieros',                                  null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('5.5.01',      'Intereses de préstamos',                                  null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.5.02',      'Intereses y cargos de tarjetas',                          null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.5.03',      'Diferencia de cambio',                                    null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.5.04',      'Costo financiero de ventas con tarjeta',                  null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.6',         'Otros resultados',                                        null,       null,       'rubro',    true,  null,                    null,                      false, 2),
  ('5.6.01',      'Diferencias de caja',                                     null,       null,       'no',       true,  null,                    null,                      false, 2),
  ('5.6.02',      'Diferencias de redondeo',                                 null,       null,       'no',       true,  null,                    'redondeo',                false, 2)
) as modelo(codigo, nombre, naturaleza, moneda, subcuentas, semilla, canal, rol, es_iva, digitos_propias)
join (values
  ('1', 'activo', 'deudora'),
  ('2', 'pasivo', 'acreedora'),
  ('3', 'patrimonio', 'acreedora'),
  ('4', 'ingreso', 'acreedora'),
  ('5', 'egreso', 'deudora')
) as rubro(raiz, tipo, naturaleza) on rubro.raiz = split_part(modelo.codigo, '.', 1);

-- 3. Funciones de búsqueda por rol (sin códigos fijos).
create function finperz_privado.cuenta_por_rol(p_libro uuid, p_rol text)
returns public.cuentas language sql stable set search_path = '' as $$
  select * from public.cuentas where libro_id = p_libro and rol = p_rol;
$$;

create function finperz_privado.es_rol_o_descendiente(p_cuenta uuid, p_libro uuid, p_rol text)
returns boolean language sql stable set search_path = '' as $$
  with recursive arbol as (
    select id, padre_id, es_base, imputable, true as es_raiz
    from public.cuentas
    where libro_id = p_libro and rol = p_rol
    union all
    select c.id, c.padre_id, c.es_base, c.imputable, false
    from public.cuentas c
    join arbol a on c.padre_id = a.id
    where c.libro_id = p_libro
  )
  select exists (
    select 1 from arbol where id = p_cuenta and imputable and (es_raiz or not es_base)
  );
$$;

-- 4. Triggers de cuentas: propagación y protección de rol, y validación de socio por rol.
create or replace function finperz_privado.clasificar_cuenta_nueva()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_plan finperz_privado.plan_base;
  v_padre public.cuentas;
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
  if old.es_base and (new.codigo, new.padre_id, new.tipo, new.libro_id)
    is distinct from (old.codigo, old.padre_id, old.tipo, old.libro_id) then
    raise sqlstate 'FZ409' using constraint = 'cuentas_base_inmutables',
      message = format('La cuenta %s es del plan base: no cambia de código, de rubro ni de tipo. Podés renombrarla.', old.codigo);
  end if;
  return new;
end;
$$;

drop trigger cuentas_base_inmutables on public.cuentas;
create trigger cuentas_base_inmutables before update of codigo, padre_id, tipo, libro_id, es_base, nombre_original, subcuentas, rol
  or delete on public.cuentas for each row execute function finperz_privado.proteger_cuenta_base();

create or replace function finperz_privado.verificar_cuenta_socio()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      join public.contribuyentes c on c.id = s.contribuyente_id
      join public.socios x on x.contribuyente_id = c.id
      join public.cuentas padre on padre.id = new.padre_id and padre.libro_id = l.id and padre.rol = 'socios'
    where l.id = new.libro_id and x.id = new.socio_id and c.tipo = 'persona_juridica'
      and new.tipo = 'activo' and new.codigo = padre.codigo || '.' || lpad((49 + x.orden)::text, 2, '0')
  ) then
    raise check_violation using constraint = 'cuentas_socio_de_persona_juridica',
      message = 'La cuenta particular de un socio va bajo el rubro de socios (desde .50 según su orden), en un negocio de su persona jurídica.';
  end if;
  return new;
end;
$$;

-- 5. siguiente_codigo (desde 50; 050-999 en clientes y proveedores) y crear_cuenta con moneda.
create or replace function finperz_privado.siguiente_codigo(p_padre public.cuentas)
returns text language plpgsql stable set search_path = '' as $$
declare
  v_digitos smallint;
  v_max integer;
  v_numero integer;
begin
  select coalesce(pb.digitos_propias, 2) into v_digitos
  from (select 1) x left join finperz_privado.plan_base pb on pb.rol = p_padre.rol;
  v_max := case when v_digitos = 3 then 999 else 99 end;

  select greatest(coalesce(max(split_part(substr(x.codigo, length(p_padre.codigo) + 2), '.', 1)::integer), 49), 49) + 1
    into v_numero
  from (
    select codigo from public.cuentas where libro_id = p_padre.libro_id and padre_id = p_padre.id
    union all
    select codigo from finperz_privado.plan_base where padre = p_padre.codigo
  ) x
  where substr(x.codigo, length(p_padre.codigo) + 2) ~ '^[0-9]{1,3}$';

  if v_numero > v_max then
    raise sqlstate 'FZ409' using message = format('No quedan códigos libres bajo %s.', p_padre.codigo);
  end if;
  return p_padre.codigo || '.' || lpad(v_numero::text, v_digitos, '0');
end;
$$;

drop function finperz_privado.crear_cuenta(uuid, text);

create function finperz_privado.crear_cuenta(p_padre uuid, p_nombre text, p_moneda text default null)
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

-- 6. cargar_plan_gastronomia: crea cuentas de IVA inactivas en libros de monotributista.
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

  for v_cuenta in select * from finperz_privado.plan_base where semilla order by codigo loop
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

-- 7. Catálogo de cobros y funciones de cobro / MP / apertura / stock / Fudo / asientos por rol.
drop function finperz_privado.catalogo_cuentas_cobro();
create function finperz_privado.catalogo_cuentas_cobro()
returns table (canal text, codigo text, nombre text, padre text, rol text)
language sql stable set search_path = '' as $$
  select canal, codigo, nombre, padre, rol from finperz_privado.plan_base where canal is not null
$$;

create or replace function finperz_privado.cuenta_por_canal_mp(p_canal text)
returns text language sql stable set search_path = '' as $$
  select case p_canal
    when 'qr_point' then 'saldos_a_liquidar'
    when 'delivery' then (select rol from finperz_privado.catalogo_cuentas_cobro() where canal = 'mercado_pago_delivery')
  end
$$;

drop function finperz_privado.asegurar_cuenta_cobro(uuid, text, text, text);
create function finperz_privado.asegurar_cuenta_cobro(p_libro uuid, p_canal text)
returns public.cuentas language plpgsql set search_path = '' as $$
declare
  v_plan finperz_privado.plan_base;
  v_padre public.cuentas;
  v_cuenta public.cuentas;
begin
  select * into strict v_plan from finperz_privado.plan_base where canal = p_canal;
  v_padre := finperz_privado.cuenta_por_rol(p_libro, 'saldos_a_liquidar');
  if v_padre.id is null then
    raise sqlstate 'FZ409' using message = 'Falta el rubro de saldos a liquidar en el plan del libro.';
  end if;

  v_cuenta := finperz_privado.cuenta_por_rol(p_libro, v_plan.rol);
  if v_cuenta.id is not null then
    if v_cuenta.padre_id is distinct from v_padre.id or not v_cuenta.activa or v_cuenta.naturaleza <> 'deudora'
      or not v_cuenta.imputable or v_cuenta.moneda <> 'ARS' then
      raise sqlstate 'FZ409' using message = format('Revisá la cuenta %s del plan antes de usarla en el mapa.', v_cuenta.codigo);
    end if;
    return v_cuenta;
  end if;

  insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
  values (p_libro, v_padre.id, v_plan.codigo, v_plan.nombre, v_padre.tipo, 'deudora', 'ARS')
  returning * into v_cuenta;
  return v_cuenta;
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
  v_caminos jsonb := '[]';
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
  v_billetera := finperz_privado.nodo_cobro('Mercado Pago disponible', v_cuenta_bancos.codigo);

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
    select * into v_cuenta_mp_qr from public.cuentas
      where libro_id = p_libro and padre_id = v_cuenta_saldos.id and not es_base and activa
      order by codigo limit 1;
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
      case when v_banco is not null and v_banco = v_bancos->>0 then v_cuenta_bancos.codigo end);
    if v_canal = 'efectivo' then
      v_titulo := 'Efectivo';
      v_nodos := jsonb_build_array(v_venta, finperz_privado.nodo_cobro('Caja', v_cuenta_caja.codigo), v_nodo_banco);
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
      v_nodos := jsonb_build_array(v_venta, finperz_privado.nodo_cobro('QR y Point a acreditar', coalesce(v_cuenta_mp_qr.codigo, v_cuenta_saldos.codigo)), v_billetera, v_nodo_banco);
      v_controles := jsonb_build_array(
        finperz_privado.control_cobro('Cobros con punto de venta contra el reporte de Mercado Pago', 'R2', v_fuente, 'reporte_mercado_pago'),
        finperz_privado.control_cobro('Liberaciones contra el saldo disponible de la billetera', 'R2', 'reporte_mercado_pago', 'saldo_disponible_mp'),
        finperz_privado.control_cobro('Retiros de la billetera contra el extracto del banco', 'R2', 'reporte_mercado_pago', 'extracto_bancario'));
    else
      select * into strict v_cuenta from finperz_privado.catalogo_cuentas_cobro() where canal = v_canal;
      v_cuenta_canal := finperz_privado.cuenta_por_rol(p_libro, v_cuenta.rol);
      v_titulo := replace(v_cuenta.nombre, ' a acreditar', '');
      v_acreditar := finperz_privado.nodo_cobro(v_cuenta.nombre, coalesce(v_cuenta_canal.codigo, v_cuenta.codigo));
      if v_canal in ('payway', 'getnet', 'nave') then
        v_nodos := jsonb_build_array(v_venta, v_acreditar, v_liquidacion, v_nodo_banco);
        v_controles := jsonb_build_array(
          finperz_privado.control_cobro('Ventas contra lotes del procesador, día por día', 'R2', v_fuente, 'lotes_' || v_canal),
          finperz_privado.control_cobro('Cuadre de la liquidación y tope de arancel', 'R2', 'liquidacion_' || v_canal),
          finperz_privado.control_cobro('Neto del procesador contra lo acreditado en el banco', 'R2', 'liquidacion_' || v_canal, 'extracto_bancario'));
      else
        v_nodos := jsonb_build_array(finperz_privado.nodo_cobro('Venta en ' || v_titulo, v_cuenta_ventas_delivery.codigo), v_acreditar, v_liquidacion,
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
    v_caminos := v_caminos || jsonb_build_array(finperz_privado.camino_cobro(v_canal, v_titulo, v_nodos, v_controles));
  end loop;

  for v_mixta in select orden, nombre from public.cuentas_uso_mixto where sujeto_id = v_libro.sujeto_id order by orden loop
    v_nodos := jsonb_build_array(finperz_privado.nodo_cobro(v_mixta.nombre), finperz_privado.nodo_cobro('Negocio o cuenta particular', v_cuenta_retiros.codigo));
    v_controles := jsonb_build_array(finperz_privado.control_cobro('Todos los movimientos clasificados', 'R2', 'bandeja_uso_mixto'));
    v_caminos := v_caminos || jsonb_build_array(finperz_privado.camino_cobro('uso_mixto_' || v_mixta.orden, v_mixta.nombre, v_nodos, v_controles));
  end loop;

  insert into public.mapas_cobro (libro_id, caminos) values (p_libro, v_caminos)
    on conflict (libro_id) do update set caminos = excluded.caminos;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'guardar_mapa_cobro', jsonb_build_object('libro_id', p_libro));
  return jsonb_build_object('libro_id', p_libro, 'caminos', v_caminos);
end;
$$;

create or replace function finperz_privado.verificar_cuentas_billetera_mp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros;
begin
  select * into strict v_libro from public.libros where id = new.libro_id;
  if not (finperz_privado.es_rol_o_descendiente(new.cuenta_acreditar_id, new.libro_id, 'saldos_a_liquidar')
      and finperz_privado.cuenta_para_propuestas(v_libro, new.cuenta_acreditar_id)
      and finperz_privado.es_rol_o_descendiente(new.cuenta_disponible_id, new.libro_id, 'bancos_plataformas')
      and finperz_privado.cuenta_para_propuestas(v_libro, new.cuenta_disponible_id)) then
    raise sqlstate 'FZ400' using constraint = 'billeteras_mp_cuentas_validas', message =
      'La billetera usa Saldos a liquidar (o una subcuenta propia) para acreditar y Bancos y plataformas (o una subcuenta propia) como disponible: imputables, activas y en la moneda del libro.';
  end if;
  return new;
end;
$$;

create or replace function finperz_privado.importar_creditos_mp(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_billetera_mp public.billeteras_mp;
  v_cuenta_disp public.cuentas;
  v_cuenta_saldos public.cuentas;
  v_cuenta_deliv public.cuentas;
  v_billetera uuid;
  v_acreditar uuid;
  v_propias_saldos integer;
  v_anterior public.importaciones;
  v_fila record;
  v_contrapartida uuid;
  v_codigo text;
  v_canal text;
  v_id uuid;
  v_contexto record;
  v_cantidad integer := jsonb_array_length(p_datos->'filas');
  v_clasificadas integer;
  v_repetida boolean;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);

  if p_datos->>'billetera_id' is not null then
    select * into v_billetera_mp from public.billeteras_mp
      where id = (p_datos->>'billetera_id')::uuid and libro_id = p_libro;
    if not found then
      raise sqlstate 'FZ400' using message = 'billetera_id: elegí una billetera de Mercado Pago configurada en este libro.';
    end if;
    v_billetera := v_billetera_mp.cuenta_disponible_id;
    v_acreditar := v_billetera_mp.cuenta_acreditar_id;
    if not finperz_privado.cuenta_para_propuestas(v_libro, v_billetera)
      or not finperz_privado.cuenta_para_propuestas(v_libro, v_acreditar) then
      raise sqlstate 'FZ409' using message = format(
        'Las cuentas de la billetera «%s» ya no son imputables: elegí una subcuenta en su configuración.', v_billetera_mp.nombre);
    end if;
  else
    -- Sin billetera elegida, usa la base disponible (si no tiene hijas) y la base a acreditar (o su única hija propia).
    v_cuenta_disp := finperz_privado.cuenta_por_rol(p_libro, 'bancos_plataformas');
    v_billetera := v_cuenta_disp.id;
    if not finperz_privado.cuenta_para_propuestas(v_libro, v_billetera) then
      raise sqlstate 'FZ409' using message = case when v_cuenta_disp.cantidad_hijas > 0
        then format('La cuenta %s tiene subcuentas: importá el reporte eligiendo la billetera de Mercado Pago.', v_cuenta_disp.codigo)
        else 'El libro necesita la cuenta de bancos y plataformas activa e imputable.' end;
    end if;

    v_cuenta_saldos := finperz_privado.cuenta_por_rol(p_libro, finperz_privado.cuenta_por_canal_mp('qr_point'));
    if v_cuenta_saldos.imputable then
      v_acreditar := v_cuenta_saldos.id;
    else
      select count(*)::integer into v_propias_saldos from public.cuentas
        where libro_id = p_libro and padre_id = v_cuenta_saldos.id and not es_base and imputable and activa;
      if v_propias_saldos = 1 then
        select id into v_acreditar from public.cuentas
          where libro_id = p_libro and padre_id = v_cuenta_saldos.id and not es_base and imputable and activa;
      else
        v_acreditar := v_cuenta_saldos.id;
      end if;
    end if;
  end if;
  if v_cantidad is null or v_cantidad not between 1 and 5000 then
    raise sqlstate 'FZ400' using message = 'El reporte tiene que traer entre 1 y 5000 créditos.';
  end if;

  select * into v_contexto from finperz_privado.contexto_actor();
  insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal,
    billetera_mp_id, cuenta_acreditar_mp_id)
  values (p_libro, 'mercado_pago_r0', p_datos->>'huella', btrim(p_datos->>'nombre_archivo'), v_billetera, v_cantidad,
    auth.uid(), v_contexto.actor_tipo, v_contexto.canal, v_billetera_mp.id, case when v_billetera_mp.id is not null then v_acreditar end)
  on conflict (libro_id, formato, huella) do nothing returning id into v_id;
  v_repetida := v_id is null;
  if v_repetida then
    select * into strict v_anterior from public.importaciones
    where libro_id = p_libro and formato = 'mercado_pago_r0' and huella = p_datos->>'huella';
    if (v_anterior.cuenta_origen_id, v_anterior.billetera_mp_id) is distinct from (v_billetera, v_billetera_mp.id) then
      raise sqlstate 'FZ409' using message = 'Ese reporte ya se importó con otra billetera de Mercado Pago, o sin elegir billetera.';
    end if;
    v_id := v_anterior.id;
    v_cantidad := v_anterior.filas;
  else
    v_cuenta_deliv := finperz_privado.cuenta_por_rol(p_libro, finperz_privado.cuenta_por_canal_mp('delivery'));
    for v_fila in
      select e.orden::integer + 1 as linea, r.operacion_id, r.fecha, r.punto_venta, r.referencia_pedido, r.importe
      from jsonb_array_elements(p_datos->'filas') with ordinality e(valor, orden),
        jsonb_to_record(e.valor) as r(operacion_id text, fecha date, punto_venta text, referencia_pedido text, importe text)
    loop
      if v_fila.fecha < v_libro.fecha_arranque or coalesce(v_fila.importe, '') !~ '^[0-9]{1,18}$'
        or v_fila.importe::bigint <= 0 or length(btrim(coalesce(v_fila.operacion_id, ''))) not between 1 and 120 then
        raise sqlstate 'FZ400' using message = format('Línea %s: revisá el identificador, la fecha y el importe del crédito.', v_fila.linea);
      end if;
      v_canal := case
        when nullif(btrim(v_fila.punto_venta), '') is not null and nullif(btrim(v_fila.referencia_pedido), '') is null then 'qr_point'
        when nullif(btrim(v_fila.referencia_pedido), '') is not null and nullif(btrim(v_fila.punto_venta), '') is null then 'delivery'
      end;
      v_contrapartida := null;
      if v_canal = 'qr_point' then
        v_contrapartida := v_acreditar;
      elsif v_canal = 'delivery' then
        v_contrapartida := v_cuenta_deliv.id;
      end if;
      if v_canal is not null and not finperz_privado.cuenta_para_propuestas(v_libro, v_contrapartida) then
        select codigo into v_codigo from public.cuentas where id = v_contrapartida;
        if exists (select 1 from public.cuentas where id = v_contrapartida and cantidad_hijas > 0) then
          raise sqlstate 'FZ409' using message = format(
            'Línea %s: la cuenta %s tiene subcuentas; importá el reporte eligiendo la billetera de Mercado Pago.', v_fila.linea, v_codigo);
        end if;
        raise sqlstate 'FZ409' using message = format('Línea %s: falta configurar la cuenta %s en el mapa del libro.',
          v_fila.linea, coalesce(v_codigo, finperz_privado.cuenta_por_canal_mp(v_canal)));
      end if;
      insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
        cuenta_origen_id, contrapartida_id, operacion_mp, canal_mp)
      values (p_libro, v_id, v_fila.linea, v_fila.fecha, 'Crédito Mercado Pago ' || btrim(v_fila.operacion_id),
        'entrada', v_fila.importe::bigint, v_billetera, v_contrapartida, btrim(v_fila.operacion_id), v_canal);
    end loop;
    perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_creditos_mp', jsonb_build_object(
      'libro_id', p_libro, 'importacion_id', v_id, 'filas', v_cantidad, 'billetera_id', v_billetera_mp.id));
  end if;
  select count(*) into v_clasificadas from public.propuestas where importacion_id = v_id and canal_mp is not null;
  return jsonb_build_object('id', v_id, 'propuestas', v_cantidad, 'clasificadas', v_clasificadas, 'repetida', v_repetida);
end;
$$;

create or replace function finperz_privado.verificar_contrapartida_mp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_importacion public.importaciones;
  v_qr boolean;
begin
  if tg_op = 'UPDATE' and old.operacion_mp is not null and (old.operacion_mp, old.canal_mp) is distinct from (new.operacion_mp, new.canal_mp) then
    raise sqlstate 'FZ409' using message = 'El origen informado por Mercado Pago se conserva.';
  end if;
  if new.operacion_mp is null then return new; end if;
  select * into v_importacion from public.importaciones where id = new.importacion_id;
  if new.cuenta_origen_id is distinct from v_importacion.cuenta_origen_id then
    raise sqlstate 'FZ409' using constraint = 'propuestas_mp_de_su_billetera',
      message = 'Un crédito de Mercado Pago solo mueve la cuenta disponible de su billetera.';
  end if;
  if new.contrapartida_id is null then return new; end if;
  v_qr := case when v_importacion.cuenta_acreditar_mp_id is not null
    then new.contrapartida_id = v_importacion.cuenta_acreditar_mp_id
    else finperz_privado.es_rol_o_descendiente(new.contrapartida_id, new.libro_id, finperz_privado.cuenta_por_canal_mp('qr_point')) end;
  if not ((coalesce(new.canal_mp, 'qr_point') = 'qr_point' and v_qr)
    or (coalesce(new.canal_mp, 'delivery') = 'delivery'
      and finperz_privado.es_rol_o_descendiente(new.contrapartida_id, new.libro_id, finperz_privado.cuenta_por_canal_mp('delivery')))) then
    raise sqlstate 'FZ409' using message = 'El crédito de Mercado Pago solo cancela una cuenta a acreditar de su origen.';
  end if;
  return new;
end;
$$;

drop function if exists finperz_privado.base_o_hija(uuid, uuid, text);

-- 8. Stock inicial, apertura, Fudo, medios de pago y asientos por rol.
create or replace function finperz_privado.saldo_stock_en_apertura(p_apertura uuid)
returns numeric language sql stable set search_path = '' as $$
  select coalesce(sum(r.debe - r.haber), 0)
  from public.renglones r join public.cuentas c on c.id = r.cuenta_id
  where r.asiento_id = p_apertura and c.rol = 'mercaderias';
$$;

create or replace function finperz_privado.guardar_stock_inicial(p_libro uuid, p_stock jsonb, p_canal text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_actual public.stock_inicial;
  v_apertura uuid;
  v_complemento uuid;
  v_mercaderia public.cuentas;
  v_capital public.cuentas;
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

  v_criterio := coalesce(finperz_privado.criterio_de_valuacion(v_libro.sujeto_id, v_libro.fecha_arranque),
    case when v_apertura is null then finperz_privado.criterio_de_valuacion(v_libro.sujeto_id, finperz_privado.hoy_en_argentina()) end);
  if v_modo is distinct from 'despues' and v_criterio is null then
    raise sqlstate 'FZ409' using message = case when v_apertura is null
      then 'Completá tus datos fiscales para fijar el criterio de valuación del stock inicial.'
      else 'No hay condición fiscal vigente a la fecha de arranque: revisá tus datos fiscales para valuar el stock inicial.' end;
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
    v_mercaderia := finperz_privado.cuenta_por_rol(p_libro, 'mercaderias');
    v_capital := finperz_privado.cuenta_por_rol(p_libro, 'capital');
    if finperz_privado.saldo_stock_en_apertura(v_apertura) <> 0 then
      raise sqlstate 'FZ409' using message = format('El asiento de apertura ya tiene saldo en %s.', coalesce(v_mercaderia.codigo, 'mercaderías'));
    end if;
    if v_total > 0 then
      if v_mercaderia.id is null or not v_mercaderia.activa or not v_mercaderia.imputable or v_mercaderia.moneda <> 'ARS'
        or v_mercaderia.tipo <> 'activo' or v_mercaderia.naturaleza <> 'deudora'
        or v_capital.id is null or not v_capital.activa or not v_capital.imputable or v_capital.moneda <> 'ARS'
        or v_capital.tipo <> 'patrimonio' or v_capital.naturaleza <> 'acreedora' then
        raise sqlstate 'FZ409' using message = 'El complemento requiere las cuentas activas de mercaderías y capital en ARS.';
      end if;
      insert into public.asientos (libro_id, fecha, tipo, motivo, apertura_complementada_id, registrado_por, actor_tipo, canal)
      values (p_libro, v_libro.fecha_arranque, 'complemento_apertura', 'Stock inicial',
        v_apertura, auth.uid(), 'persona', p_canal)
      returning id into v_complemento;
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      values (v_complemento, 1, v_mercaderia.id, v_total::bigint, 0, 'ARS'),
             (v_complemento, 2, v_capital.id, 0, v_total::bigint, 'ARS');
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

create or replace function finperz_privado.cuenta_para_fila(
  p_libro uuid, p_padre text, p_primera text, p_nombre text, p_usados text[]
)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_cuenta public.cuentas;
  v_numero integer := 50;
  v_codigo text;
begin
  select * into v_cuenta from public.cuentas
    where libro_id = p_libro and codigo_padre = p_padre and lower(nombre) = lower(btrim(p_nombre))
      and not (codigo = any(p_usados))
    order by codigo limit 1;
  if found then
    return jsonb_build_object('codigo', v_cuenta.codigo, 'cuenta_id', v_cuenta.id, 'nueva', false, 'renombrar', false);
  end if;
  if p_primera is not null and not (p_primera = any(p_usados)) then
    select * into v_cuenta from public.cuentas
      where libro_id = p_libro and codigo = p_primera and position('(ejemplo)' in nombre) > 0;
    if found then
      return jsonb_build_object('codigo', p_primera, 'cuenta_id', v_cuenta.id, 'nueva', false, 'renombrar', true);
    end if;
  end if;
  loop
    if v_numero > 99 then
      raise sqlstate 'FZ409' using message = format('No quedan códigos libres en el rubro %s.', p_padre);
    end if;
    v_codigo := p_padre || '.' || lpad(v_numero::text, 2, '0');
    exit when not (v_codigo = any(p_usados))
      and not exists (select 1 from public.cuentas where libro_id = p_libro and codigo = v_codigo);
    v_numero := v_numero + 1;
  end loop;
  return jsonb_build_object('codigo', v_codigo, 'cuenta_id', null, 'nueva', true, 'renombrar', false);
end;
$$;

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
    select * into v_mp_qr from public.cuentas
      where libro_id = p_libro and padre_id = v_saldos.id and not es_base and activa
      order by codigo limit 1;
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
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, socio_id)
      values (p_libro, v_padre.id, v_fila->>'codigo', v_fila->>'nombre', v_padre.tipo, v_padre.naturaleza, 'ARS',
        (v_fila->>'socio_id')::uuid)
      returning id into v_cuenta_id;
      v_nuevas := v_nuevas || jsonb_build_array(jsonb_build_object('codigo', v_fila->>'codigo', 'nombre', v_fila->>'nombre',
        'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false));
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

create or replace function finperz_privado.configurar_medio_pago(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_nombre text := btrim(coalesce(p_datos->>'nombre', ''));
  v_tipo text := p_datos->>'tipo_destino';
  v_cuenta uuid := nullif(p_datos->>'cuenta_id', '')::uuid;
  v_canal text := p_datos->>'canal';
  v_medio public.medios_pago;
  v_venta public.cuentas;
  v_venta_cuenta uuid;
  v_caja public.cuentas;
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

  if v_tipo = 'cuenta' then
    v_venta := finperz_privado.cuenta_por_rol(p_libro, case when v_canal = 'delivery' then 'ventas_delivery' else 'ventas_salon' end);
    if v_venta.imputable and v_venta.activa and v_venta.moneda = v_libro.moneda_base then
      v_venta_cuenta := v_venta.id;
    end if;
    update public.propuestas
      set cuenta_origen_id = v_cuenta,
          contrapartida_id = case
            when fudo_tipo in ('venta', 'anulacion') and corregida_por is null and not requiere_ia
              then v_venta_cuenta
            else contrapartida_id
          end
      where libro_id = p_libro and medio_pago_id = v_medio.id and asiento_id is null;
  else
    v_caja := finperz_privado.cuenta_por_rol(p_libro, 'caja');
    update public.propuestas
      set cuenta_origen_id = coalesce(v_caja.id, cuenta_origen_id),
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

create or replace function finperz_privado.importar_fudo(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_formato text := p_datos->>'formato';
  v_huella text := p_datos->>'huella';
  v_nombre text := btrim(coalesce(p_datos->>'nombre_archivo', ''));
  v_caja_cta public.cuentas;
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
  v_cta_salon public.cuentas;
  v_cta_delivery public.cuentas;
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
  v_caja_cta := finperz_privado.cuenta_por_rol(p_libro, 'caja');
  v_caja := v_caja_cta.id;
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_caja) then
    raise sqlstate 'FZ409' using message = 'El libro necesita la cuenta de caja activa e imputable.';
  end if;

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

  v_cta_salon := finperz_privado.cuenta_por_rol(p_libro, 'ventas_salon');
  if v_cta_salon.imputable and v_cta_salon.activa and v_cta_salon.moneda = v_libro.moneda_base then
    v_venta_salon := v_cta_salon.id;
  end if;
  v_cta_delivery := finperz_privado.cuenta_por_rol(p_libro, 'ventas_delivery');
  if v_cta_delivery.imputable and v_cta_delivery.activa and v_cta_delivery.moneda = v_libro.moneda_base then
    v_venta_delivery := v_cta_delivery.id;
  end if;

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

create or replace function finperz_privado.registrar_asiento(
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

  if v_dif_pesos + v_dif_convertidos <> 0 then
    if v_dif_pesos = 0 and abs(v_dif_convertidos) = 1 and v_saldo_original = 0
      and cardinality(v_tasas) >= 2 and (select count(distinct t) from unnest(v_tasas) as t) = 1 then
      v_cuenta := finperz_privado.cuenta_por_rol(p_libro, 'redondeo');
      if v_cuenta.id is null or not v_cuenta.imputable or not v_cuenta.activa or v_cuenta.moneda <> v_libro.moneda_base then
        raise sqlstate 'FZ400' using message = 'El asiento descuadra 1 centavo por redondeo y el libro no tiene la cuenta de Diferencias de redondeo activa.';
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

-- 9. Actualizar ejecutar_comando para pasar moneda a crear_cuenta.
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
      respuesta := finperz_privado.crear_cuenta((p_datos->>'cuenta_id')::uuid, p_datos->>'nombre', p_datos->>'moneda');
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

-- 10. Migración de libros existentes: 1 a 1 por id, sin borrar nada.
--     Agrupadoras que se aplanan quedan inactivas con saldo cero bajo su raíz; cuentas propias pasan a 50+.
-- MIGRAR_LIBROS_A3_INICIO
do $$
declare
  v_libro record;
  v_es_monotributo boolean;
  v_plan finperz_privado.plan_base;
  v_cta record;
  v_padre_id uuid;
  v_padre_cod text;
  v_raiz_1 uuid;
  v_raiz_2 uuid;
  v_archivo_1 integer;
  v_archivo_2 integer;
  v_nuevo_cod text;
  v_en_uso boolean;
  v_nombre_ejemplo text;
  v_padre_nuevo public.cuentas;
  v_mapa_base text[][];
  v_par text[];
  v_viejo text;
  v_nuevo text;
begin
  if not exists (
    select 1 from public.libros l
    where exists (select 1 from public.cuentas c where c.libro_id = l.id)
      and not exists (select 1 from public.cuentas c where c.libro_id = l.id and c.rol = 'caja')
  ) then
    return;
  end if;

  alter table public.cuentas drop constraint cuentas_padre_fk;
  alter table public.cuentas drop constraint cuentas_codigo_hijo;
  alter table public.cuentas drop constraint cuentas_moneda_imputable;
  alter table public.cuentas disable trigger cuentas_base_inmutables;
  alter table public.cuentas disable trigger cuentas_fijar_padre;
  alter table public.cuentas disable trigger cuentas_plan_base;
  alter table public.cuentas disable trigger cuentas_actualizar_hijas;
  alter table public.cuentas disable trigger cuentas_socio_de_persona_juridica;
  alter table public.cuentas disable trigger cuentas_saldo_cero_al_desactivar;
  alter table public.cuentas disable trigger cuentas_moneda_al_agrupar;
  alter table public.cuentas disable trigger cuentas_saldo_propio_cero;

  v_mapa_base := array[
    array['1', '1'],
    array['1.1', '1.1.01'],
    array['1.1.01', '1.1.01.01'],
    array['1.2.01.01', '1.1.01.06.01'],
    array['1.2.01.02', '1.1.01.06.02'],
    array['1.2.01.03', '1.1.01.06.03'],
    array['1.2.05.01', '1.1.01.06.04'],
    array['1.2.05.02', '1.1.01.06.05'],
    array['1.2.05.03', '1.1.01.06.06'],
    array['1.2.05.04', '1.1.01.06.07'],
    array['1.2.08', '1.1.04'],
    array['1.2.03', '1.1.05.01'],
    array['1.2.04', '1.1.05.02'],
    array['1.2.07', '1.1.05.03'],
    array['1.3', '1.1.06'],
    array['1.3.01', '1.1.06.01'],
    array['1.4.01', '1.2.01'],
    array['1.4.02', '1.2.02'],
    array['2', '2'],
    array['2.1', '2.1.01'],
    array['2.1.01', '2.1.01.01'],
    array['2.1.02', '2.1.01.02'],
    array['2.2', '2.1.02'],
    array['2.3', '2.1.03'],
    array['2.3.01', '2.1.03.01'],
    array['2.3.02', '2.1.03.02'],
    array['2.3.03', '2.1.03.03'],
    array['2.3.04', '2.1.03.04'],
    array['2.5', '2.1.04'],
    array['2.5.01', '2.1.04.01'],
    array['2.5.02', '2.1.04.02'],
    array['2.4', '2.1.05'],
    array['2.4.02', '2.1.05.01'],
    array['2.6', '2.1.06'],
    array['2.6.01', '2.1.06.01']
  ];

  for v_libro in
    select l.id, l.sujeto_id, l.moneda_base
    from public.libros l
    where exists (select 1 from public.cuentas c where c.libro_id = l.id)
      and not exists (select 1 from public.cuentas c where c.libro_id = l.id and c.rol = 'caja')
  loop
    select exists (
      select 1
      from public.sujetos s
      join public.condiciones_fiscales cf on cf.contribuyente_id = s.contribuyente_id
      where s.id = v_libro.sujeto_id and cf.hasta is null and cf.condicion = 'monotributo'
    ) into v_es_monotributo;

    create temp table if not exists _mig_cuentas (
      id uuid primary key,
      viejo_codigo text not null,
      viejo_padre_id uuid,
      viejo_nombre text not null,
      viejo_nombre_original text,
      viejo_es_base boolean not null,
      viejo_hijas integer not null,
      es_base_nueva boolean not null default false,
      nuevo_codigo text,
      nuevo_padre_codigo text,
      migrada boolean not null default false
    ) on commit drop;
    truncate _mig_cuentas;

    insert into _mig_cuentas (id, viejo_codigo, viejo_padre_id, viejo_nombre, viejo_nombre_original, viejo_es_base, viejo_hijas)
    select id, codigo, padre_id, nombre, nombre_original, es_base, cantidad_hijas
    from public.cuentas where libro_id = v_libro.id;

    -- Liberar códigos para evitar colisiones durante el intercambio (ej. 1.2.02 <-> 1.4.02).
    update public.cuentas
    set codigo = '~' || codigo, codigo_padre = null, rol = null
    where libro_id = v_libro.id;

    -- Mapear 1 a 1 las cuentas base conocidas de activo y pasivo.
    foreach v_par slice 1 in array v_mapa_base loop
      v_viejo := v_par[1];
      v_nuevo := v_par[2];
      select * into strict v_plan from finperz_privado.plan_base where codigo = v_nuevo;
      update _mig_cuentas set nuevo_codigo = v_nuevo, nuevo_padre_codigo = v_plan.padre, es_base_nueva = true, migrada = true
      where viejo_codigo = v_viejo and viejo_es_base;
    end loop;

    -- Mapear 1 a 1 las cuentas base de PN (3.*), Ingresos (4.*) y Egresos (5.*) que conservan código.
    -- Solo cuentas base: una propia cuyo código coincida con una base nueva (ej. 5.3.09) se renumera a 50+ sin pisarse.
    update _mig_cuentas m
    set nuevo_codigo = p.codigo, nuevo_padre_codigo = p.padre, es_base_nueva = true, migrada = true
    from finperz_privado.plan_base p
    where not m.migrada and m.viejo_es_base and p.codigo = m.viejo_codigo and split_part(m.viejo_codigo, '.', 1) in ('3', '4', '5');

    -- Aplicar códigos nuevos a las base mapeadas (conservando su id y su nombre actual).
    update public.cuentas c
    set codigo = m.nuevo_codigo,
        es_base = true,
        nombre_original = p.nombre,
        subcuentas = p.subcuentas,
        rol = p.rol,
        naturaleza = p.naturaleza
    from _mig_cuentas m
    join finperz_privado.plan_base p on p.codigo = m.nuevo_codigo
    where c.id = m.id and m.es_base_nueva;

    -- Insertar cuentas base semilla nuevas que el libro todavía no tenía.
    for v_plan in select * from finperz_privado.plan_base where semilla order by codigo loop
      if not exists (select 1 from public.cuentas where libro_id = v_libro.id and codigo = v_plan.codigo) then
        insert into public.cuentas (libro_id, padre_id, codigo_padre, codigo, nombre, tipo, naturaleza, moneda, activa, es_base, nombre_original, subcuentas, rol)
        values (
          v_libro.id, null, null, v_plan.codigo, v_plan.nombre, v_plan.tipo, v_plan.naturaleza,
          case when v_plan.padre is not null then coalesce(v_plan.moneda, 'ARS') end,
          not (v_plan.es_iva and v_es_monotributo),
          true, v_plan.nombre, v_plan.subcuentas, v_plan.rol
        );
      end if;
    end loop;

    -- Enlazar padre_id y codigo_padre de todas las base del libro.
    update public.cuentas c
    set padre_id = p_cta.id, codigo_padre = p_cta.codigo
    from finperz_privado.plan_base pb
    left join public.cuentas p_cta on p_cta.libro_id = v_libro.id and p_cta.codigo = pb.padre
    where c.libro_id = v_libro.id and c.es_base and pb.codigo = c.codigo;

    select id into strict v_raiz_1 from public.cuentas where libro_id = v_libro.id and codigo = '1';
    select id into strict v_raiz_2 from public.cuentas where libro_id = v_libro.id and codigo = '2';
    v_archivo_1 := 99;
    v_archivo_2 := 99;

    -- Resolver cuentas que se aplanan o dejan de ser base (1.1.02, 1.1.03, 1.2, 1.2.01, 1.2.02, 1.2.05, 1.4, 2.2.01, 2.4.01).
    -- Solo se archivan como inactivas las agrupadoras aplanadas o los ejemplos sin tocar: sin movimientos, sin renombrar y sin uso.
    for v_cta in
      select m.id, m.viejo_codigo, m.viejo_nombre, m.viejo_nombre_original, m.viejo_hijas, c.tipo, c.moneda
      from _mig_cuentas m
      join public.cuentas c on c.id = m.id
      where not m.migrada
        and m.viejo_es_base
        and m.viejo_codigo in ('1.1.02', '1.1.03', '1.2', '1.2.01', '1.2.02', '1.2.05', '1.4', '2.2.01', '2.4.01')
      order by m.viejo_codigo
    loop
      v_nombre_ejemplo := case v_cta.viejo_codigo
        when '1.1.02' then 'Banco – cuenta corriente (ejemplo)'
        when '1.1.03' then 'Billetera virtual (ejemplo)'
        when '1.2.01' then 'Tarjetas de débito y crédito a acreditar'
        when '1.2.02' then 'QR y billeteras a acreditar'
        when '2.2.01' then 'Tarjeta (ejemplo) – Titular A'
        when '2.4.01' then 'Préstamo en USD (ejemplo)'
      end;
      v_en_uso := (
        (v_nombre_ejemplo is not null and v_cta.viejo_nombre is distinct from v_nombre_ejemplo)
        or (v_cta.viejo_nombre_original is not null and v_cta.viejo_nombre is distinct from v_cta.viejo_nombre_original)
        or exists (select 1 from public.renglones where cuenta_id = v_cta.id)
        or exists (select 1 from public.medios_pago where libro_id = v_libro.id and cuenta_id = v_cta.id)
        or exists (
          select 1 from public.billeteras_mp
          where libro_id = v_libro.id and (cuenta_acreditar_id = v_cta.id or cuenta_disponible_id = v_cta.id)
        )
        or exists (
          select 1
          from public.mapas_cobro mc,
               jsonb_array_elements(mc.caminos) as camino,
               jsonb_array_elements(coalesce(camino->'nodos', '[]'::jsonb)) as nodo
          where mc.libro_id = v_libro.id
            and nodo->>'cuenta_codigo' = v_cta.viejo_codigo
        )
        or exists (select 1 from public.aperturas_tarjeta where libro_id = v_libro.id and cuenta_id = v_cta.id)
        or exists (select 1 from public.importaciones where libro_id = v_libro.id and cuenta_origen_id = v_cta.id)
        or exists (
          select 1 from public.propuestas
          where libro_id = v_libro.id and (cuenta_origen_id = v_cta.id or contrapartida_id = v_cta.id)
        )
        or exists (select 1 from public.reglas where libro_id = v_libro.id and contrapartida_id = v_cta.id)
      );
      if v_cta.viejo_hijas = 0 and v_en_uso and v_cta.viejo_codigo in ('1.1.02', '1.1.03', '1.2.01', '1.2.02', '2.2.01', '2.4.01') then
        v_padre_cod := case
          when v_cta.viejo_codigo in ('1.1.02', '1.1.03') then '1.1.01.03'
          when v_cta.viejo_codigo in ('1.2.01', '1.2.02') then '1.1.01.06'
          when v_cta.viejo_codigo = '2.2.01' then '2.1.02'
          when v_cta.viejo_codigo = '2.4.01' then '2.1.05'
        end;
        select * into strict v_padre_nuevo from public.cuentas where libro_id = v_libro.id and codigo = v_padre_cod;
        v_nuevo_cod := finperz_privado.siguiente_codigo(v_padre_nuevo);
        update public.cuentas
        set padre_id = v_padre_nuevo.id, codigo_padre = v_padre_nuevo.codigo, codigo = v_nuevo_cod,
            es_base = false, nombre_original = null, subcuentas = null, rol = null
        where id = v_cta.id;
        update _mig_cuentas set nuevo_codigo = v_nuevo_cod, nuevo_padre_codigo = v_padre_nuevo.codigo, migrada = true
        where id = v_cta.id;
      else
        if v_cta.tipo = 'activo' then
          v_nuevo_cod := '1.' || v_archivo_1::text;
          v_padre_id := v_raiz_1;
          v_padre_cod := '1';
          v_archivo_1 := v_archivo_1 - 1;
        else
          v_nuevo_cod := '2.' || v_archivo_2::text;
          v_padre_id := v_raiz_2;
          v_padre_cod := '2';
          v_archivo_2 := v_archivo_2 - 1;
        end if;
        update public.cuentas
        set padre_id = v_padre_id, codigo_padre = v_padre_cod, codigo = v_nuevo_cod,
            es_base = false, nombre_original = null, subcuentas = null, rol = null, activa = false
        where id = v_cta.id;
        update _mig_cuentas set nuevo_codigo = v_nuevo_cod, nuevo_padre_codigo = v_padre_cod, migrada = true
        where id = v_cta.id;
      end if;
    end loop;

    -- Migrar todas las cuentas propias restantes (ordenadas por profundidad del viejo código) a 50+ (050+ en clientes/proveedores).
    for v_cta in
      select m.id, m.viejo_codigo, m.viejo_padre_id, c.socio_id
      from _mig_cuentas m
      join public.cuentas c on c.id = m.id
      where not m.migrada
      order by length(m.viejo_codigo) - length(replace(m.viejo_codigo, '.', '')), m.viejo_codigo
    loop
      -- Determinar el nuevo padre: si colgaba de la vieja 1.1 o de una agrupadora aplanada, redirigir al nuevo rubro.
      select case
        when pm.viejo_codigo in ('1.1', '1.1.02', '1.1.03') then '1.1.01.03'
        when pm.viejo_codigo in ('1.2.01', '1.2.02', '1.2.05') then '1.1.01.06'
        when pm.viejo_codigo = '1.2' then '1.1.05'
        when pm.viejo_codigo = '1.4' then '1.2.01'
        else pm.nuevo_codigo
      end into v_padre_cod
      from _mig_cuentas pm where pm.id = v_cta.viejo_padre_id;

      select * into strict v_padre_nuevo from public.cuentas where libro_id = v_libro.id and codigo = v_padre_cod;
      if v_cta.socio_id is not null then
        select v_padre_nuevo.codigo || '.' || lpad((49 + s.orden)::text, 2, '0') into v_nuevo_cod
        from public.socios s where s.id = v_cta.socio_id;
      else
        v_nuevo_cod := finperz_privado.siguiente_codigo(v_padre_nuevo);
      end if;

      update public.cuentas
      set padre_id = v_padre_nuevo.id, codigo_padre = v_padre_nuevo.codigo, codigo = v_nuevo_cod,
          es_base = false, nombre_original = null, subcuentas = null, rol = null
      where id = v_cta.id;
      update _mig_cuentas set nuevo_codigo = v_nuevo_cod, nuevo_padre_codigo = v_padre_nuevo.codigo, migrada = true
      where id = v_cta.id;
    end loop;

    -- Recalcular cantidad_hijas y moneda según imputable.
    update public.cuentas c
    set cantidad_hijas = (select count(*)::integer from public.cuentas h where h.padre_id = c.id),
        moneda = case
          when c.padre_id is null or exists (select 1 from public.cuentas h where h.padre_id = c.id) then null
          else coalesce(c.moneda, v_libro.moneda_base)
        end
    where c.libro_id = v_libro.id;

    -- Actualizar referencias de cuenta_codigo en el mapa de cobros guardado para este libro.
    -- Si la cuenta vieja era una agrupadora aplanada (archivada inactiva), redirigir al destino activo de A3.
    update public.mapas_cobro mc
    set caminos = coalesce((
      select jsonb_agg(
        case
          when jsonb_typeof(camino->'nodos') = 'array' then
            jsonb_set(
              camino,
              '{nodos}',
              coalesce((
                select jsonb_agg(
                  case
                    when nodo ? 'cuenta_codigo' and nodo->>'cuenta_codigo' is not null then
                      jsonb_set(
                        nodo,
                        '{cuenta_codigo}',
                        to_jsonb(coalesce(
                          (
                            select case
                              when c.activa then m.nuevo_codigo
                              when m.viejo_codigo in ('1.1.02', '1.1.03') then '1.1.01.03'
                              when m.viejo_codigo = '1.2.02' then coalesce(
                                (
                                  select h.nuevo_codigo
                                  from _mig_cuentas h
                                  join public.cuentas hc on hc.id = h.id
                                  where h.viejo_padre_id = m.id and hc.activa
                                  order by h.nuevo_codigo
                                  limit 1
                                ),
                                '1.1.01.06'
                              )
                              when m.viejo_codigo in ('1.2.01', '1.2.05') then '1.1.01.06'
                              when m.viejo_codigo = '1.2' then '1.1.05'
                              when m.viejo_codigo = '1.4' then '1.2.01'
                              else m.nuevo_codigo
                            end
                            from _mig_cuentas m
                            join public.cuentas c on c.id = m.id
                            where m.viejo_codigo = nodo->>'cuenta_codigo'
                          ),
                          nodo->>'cuenta_codigo'
                        ))
                      )
                    else nodo
                  end
                  order by nodo_ord
                )
                from jsonb_array_elements(camino->'nodos') with ordinality as n(nodo, nodo_ord)
              ), '[]'::jsonb)
            )
          else camino
        end
        order by camino_ord
      )
      from jsonb_array_elements(mc.caminos) with ordinality as c(camino, camino_ord)
    ), '[]'::jsonb)
    where mc.libro_id = v_libro.id;
  end loop;

  alter table public.cuentas enable trigger cuentas_base_inmutables;
  alter table public.cuentas enable trigger cuentas_fijar_padre;
  alter table public.cuentas enable trigger cuentas_plan_base;
  alter table public.cuentas enable trigger cuentas_actualizar_hijas;
  alter table public.cuentas enable trigger cuentas_socio_de_persona_juridica;
  alter table public.cuentas enable trigger cuentas_saldo_cero_al_desactivar;
  alter table public.cuentas enable trigger cuentas_moneda_al_agrupar;
  alter table public.cuentas enable trigger cuentas_saldo_propio_cero;
  alter table public.cuentas add constraint cuentas_padre_fk
    foreign key (libro_id, padre_id, codigo_padre, tipo)
    references public.cuentas (libro_id, id, codigo, tipo) on delete restrict;
  alter table public.cuentas add constraint cuentas_codigo_hijo check (
    (padre_id is null and codigo_padre is null) or
    (padre_id is not null and codigo_padre is not null and starts_with(codigo, codigo_padre || '.'))
  );
  alter table public.cuentas add constraint cuentas_moneda_imputable check (imputable = (moneda is not null));
end;
$$;
-- MIGRAR_LIBROS_A3_FIN

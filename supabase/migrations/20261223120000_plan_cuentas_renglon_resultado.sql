-- EERR 1 (#241): plan de cuentas ampliado y renglón de resultado por cuenta.
-- Suma 3 rubros y 9 cuentas al plan de negocio, agrega renglon_resultado a plan_base y cuentas,
-- y hereda el renglón en subcuentas propias. No toca asientos, renglones, planes personales ni el cálculo de Resultado.

begin;

-- 0. Antes de tocar nada, abortar si algún libro ya tiene una cuenta propia en uno de los 12 códigos nuevos.
do $prechequeo$
declare
  v_colisiones text;
begin
  select string_agg(format('libro %s código %s', c.libro_id, c.codigo), ', ' order by c.libro_id, c.codigo)
    into v_colisiones
  from public.cuentas c
  where not c.es_base
    and c.codigo in ('4.2', '4.2.01', '4.2.02', '4.3', '4.3.01', '5.1.02', '5.1.03',
      '5.3.13', '5.3.14', '5.3.15', '5.7', '5.7.01');
  if v_colisiones is not null then
    raise exception using message = format(
      'No se puede ampliar el plan base: hay cuentas propias en códigos reservados (%s). Conciliá o renombrá esas cuentas antes de migrar.',
      v_colisiones);
  end if;
end
$prechequeo$;

-- 1. Columnas nuevas (se completan antes de agregar los CHECK).
alter table finperz_privado.plan_base add column renglon_resultado text;
alter table public.cuentas add column renglon_resultado text;

-- 2. Rubros y cuentas nuevas en el plan de negocio.
insert into finperz_privado.plan_base (plan, codigo, padre, nombre, tipo, naturaleza, subcuentas, semilla)
values
  ('negocio', '4.2', '4', 'Otros ingresos', 'ingreso', 'acreedora', 'rubro', true),
  ('negocio', '4.2.01', '4.2', 'Otros ingresos operativos', 'ingreso', 'acreedora', 'no', true),
  ('negocio', '4.2.02', '4.2', 'Intereses ganados', 'ingreso', 'acreedora', 'no', true),
  ('negocio', '4.3', '4', 'Ingresos extraordinarios', 'ingreso', 'acreedora', 'rubro', true),
  ('negocio', '4.3.01', '4.3', 'Ingresos extraordinarios', 'ingreso', 'acreedora', 'no', true),
  ('negocio', '5.1.02', '5.1', 'Descartables y envases', 'egreso', 'deudora', 'no', true),
  ('negocio', '5.1.03', '5.1', 'Otros costos de venta', 'egreso', 'deudora', 'no', true),
  ('negocio', '5.3.13', '5.3', 'Viáticos y movilidad', 'egreso', 'deudora', 'no', true),
  ('negocio', '5.3.14', '5.3', 'Librería y papelería', 'egreso', 'deudora', 'no', true),
  ('negocio', '5.3.15', '5.3', 'Reparaciones', 'egreso', 'deudora', 'no', true),
  ('negocio', '5.7', '5', 'Gastos extraordinarios', 'egreso', 'deudora', 'rubro', true),
  ('negocio', '5.7.01', '5.7', 'Gastos extraordinarios', 'egreso', 'deudora', 'no', true);

-- 3. Renglón fijo de cada cuenta de ingreso o egreso del plan de negocio.
update finperz_privado.plan_base set renglon_resultado = case
  when codigo in ('4', '4.1', '4.1.01') then 'ventas_salon'
  when codigo = '4.1.02' then 'ventas_delivery'
  when codigo = '4.1.03' then 'descuentos_apps'
  when codigo in ('4.2', '4.2.01') then 'otros_ingresos_op'
  when codigo = '4.2.02' then 'intereses_ganados'
  when codigo in ('4.3', '4.3.01') then 'ingresos_extraordinarios'
  when codigo in ('5', '5.3', '5.3.01', '5.3.02', '5.3.03', '5.3.04', '5.3.07',
    '5.3.10', '5.3.11', '5.3.12', '5.3.13', '5.3.14', '5.3.15') then 'administrativos'
  when codigo in ('5.1', '5.1.01') then 'cmv_mercaderia'
  when codigo = '5.1.02' then 'cmv_descartables'
  when codigo = '5.1.03' then 'cmv_otros'
  when codigo in ('5.2', '5.2.01', '5.2.02', '5.2.03', '5.2.04') then 'personal'
  when codigo = '5.3.05' then 'comisiones_venta'
  when codigo = '5.3.06' then 'bancarios'
  when codigo = '5.3.08' then 'depreciaciones'
  when codigo = '5.3.09' then 'comercializacion'
  when codigo in ('5.4', '5.4.01', '5.4.02', '5.4.03') then 'impuestos'
  when codigo = '5.4.04' then 'impuestos_directos_venta'
  when codigo in ('5.5', '5.5.01', '5.5.02', '5.5.03', '5.5.04') then 'financieros'
  when codigo in ('5.6', '5.6.01', '5.6.02') then 'diferencias_caja'
  when codigo in ('5.7', '5.7.01') then 'gastos_extraordinarios'
end
where plan = 'negocio' and tipo in ('ingreso', 'egreso');

-- 4. CHECK de códigos válidos y de tipo: solo ingreso/egreso de negocio puede tener renglón.
alter table finperz_privado.plan_base add constraint plan_base_renglon_resultado check (
  (plan = 'negocio' and tipo in ('ingreso', 'egreso') and renglon_resultado is not null
    and renglon_resultado in ('ventas_salon', 'ventas_delivery', 'otros_ingresos_op', 'descuentos_apps',
      'comisiones_venta', 'impuestos_directos_venta', 'cmv_mercaderia', 'cmv_descartables', 'cmv_otros',
      'personal', 'administrativos', 'comercializacion', 'bancarios', 'diferencias_caja', 'depreciaciones',
      'financieros', 'intereses_ganados', 'impuestos', 'gastos_extraordinarios', 'ingresos_extraordinarios'))
  or ((plan <> 'negocio' or tipo not in ('ingreso', 'egreso')) and renglon_resultado is null)
);
alter table public.cuentas add constraint cuentas_renglon_resultado check (
  renglon_resultado is null or (tipo in ('ingreso', 'egreso')
    and renglon_resultado in ('ventas_salon', 'ventas_delivery', 'otros_ingresos_op', 'descuentos_apps',
      'comisiones_venta', 'impuestos_directos_venta', 'cmv_mercaderia', 'cmv_descartables', 'cmv_otros',
      'personal', 'administrativos', 'comercializacion', 'bancarios', 'diferencias_caja', 'depreciaciones',
      'financieros', 'intereses_ganados', 'impuestos', 'gastos_extraordinarios', 'ingresos_extraordinarios'))
);

-- 5. Herencia del renglón al insertar cuentas: base desde plan_base, propia desde el padre.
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
    if new.rol in ('anticipos_utilidades', 'utilidades_a_pagar') then
      new.moneda := null;
    end if;
    new.tipo_cuenta := v_plan.tipo_cuenta;
    new.renglon_resultado := v_plan.renglon_resultado;
  else
    new.es_base := false;
    new.nombre_original := null;
    new.subcuentas := null;
    new.rol := null;
    new.renglon_resultado := null;
  end if;

  if new.padre_id is not null then
    select * into v_padre from public.cuentas where id = new.padre_id and libro_id = new.libro_id;
    if not new.es_base then
      new.renglon_resultado := v_padre.renglon_resultado;
    end if;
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

-- 6. Libros de negocio ya abiertos: base desde el plan y cuentas propias heredando del padre.
update public.cuentas c set renglon_resultado = pb.renglon_resultado
from public.libros l, finperz_privado.plan_base pb
where c.libro_id = l.id and l.plan = 'negocio' and c.es_base
  and pb.plan = 'negocio' and pb.codigo = c.codigo;

insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
select padre.libro_id, padre.id, pb.codigo, pb.nombre, pb.tipo, pb.naturaleza, 'ARS', true
from finperz_privado.plan_base pb
join public.cuentas padre on padre.codigo = pb.padre
join public.libros l on l.id = padre.libro_id and l.plan = 'negocio'
where pb.plan = 'negocio' and pb.codigo in ('4.2', '4.3', '5.7')
  and not exists (select 1 from public.cuentas ex where ex.libro_id = padre.libro_id and ex.codigo = pb.codigo);

insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
select padre.libro_id, padre.id, pb.codigo, pb.nombre, pb.tipo, pb.naturaleza, 'ARS', true
from finperz_privado.plan_base pb
join public.cuentas padre on padre.codigo = pb.padre
join public.libros l on l.id = padre.libro_id and l.plan = 'negocio'
where pb.plan = 'negocio' and pb.codigo in ('4.2.01', '4.2.02', '4.3.01', '5.1.02', '5.1.03', '5.3.13', '5.3.14', '5.3.15', '5.7.01')
  and not exists (select 1 from public.cuentas ex where ex.libro_id = padre.libro_id and ex.codigo = pb.codigo);

with recursive herencia as (
  select c.id, c.renglon_resultado
  from public.cuentas c join public.libros l on l.id = c.libro_id
  where l.plan = 'negocio' and c.es_base
  union all
  select h.id, a.renglon_resultado
  from public.cuentas h join herencia a on h.padre_id = a.id
  join public.libros l on l.id = h.libro_id
  where l.plan = 'negocio' and not h.es_base
)
update public.cuentas c set renglon_resultado = h.renglon_resultado
from herencia h
where c.id = h.id and not c.es_base;

commit;

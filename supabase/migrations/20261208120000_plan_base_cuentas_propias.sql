-- R1-A2 (#95): plan base inmutable y cuentas propias.
-- Una sola fuente para el plan base: la semilla, el catálogo de cobros y las cuentas que crea la apertura.
-- Debajo, el negocio agrega cuentas propias con código automático. Las billeteras de Mercado Pago eligen
-- su cuenta a acreditar (1.2.02 o una hija) y su cuenta disponible (1.1.03 o una hija).

-- 1. El plan base. La clave primaria es el código: un código base significa lo mismo en todos los planes (R1b).
--    subcuentas: «rubro» agrupa desde el principio; «opcional» es imputable y admite subcuentas; «no» no las admite.
create table finperz_privado.plan_base (
  codigo text primary key check (codigo ~ '^[1-9](\.[0-9]{1,2})*$'),
  padre text references finperz_privado.plan_base,
  nombre text not null check (length(btrim(nombre)) between 1 and 120),
  tipo text not null check (tipo in ('activo', 'pasivo', 'patrimonio', 'ingreso', 'egreso')),
  naturaleza text not null check (naturaleza in ('deudora', 'acreedora')),
  moneda text references public.monedas,
  subcuentas text not null check (subcuentas in ('rubro', 'opcional', 'no')),
  semilla boolean not null,
  canal text unique,
  constraint plan_base_padre_por_codigo check (
    (padre is null and position('.' in codigo) = 0) or (padre is not null and starts_with(codigo, padre || '.'))
  )
);

alter table finperz_privado.plan_base enable row level security;
revoke all on finperz_privado.plan_base from public, anon, authenticated, service_role;
create policy plan_base_solo_por_comando on finperz_privado.plan_base
  as restrictive for all to authenticated using (false) with check (false);

insert into finperz_privado.plan_base (codigo, nombre, padre, tipo, naturaleza, moneda, subcuentas, semilla, canal)
select modelo.codigo, modelo.nombre,
  nullif(regexp_replace(modelo.codigo, '\.?[0-9]+$', ''), ''),
  rubro.tipo,
  case when modelo.codigo = '1.4.02' then 'acreedora' else rubro.naturaleza end,
  modelo.moneda,
  case
    when modelo.codigo in ('1.1.03', '1.2.01', '1.2.02', '1.2.05', '1.2.08') then 'opcional'
    when modelo.codigo !~ '^[0-9]+\.[0-9]+\.' then 'rubro'
    else 'no'
  end,
  modelo.semilla, modelo.canal
from (values
  ('1', 'ACTIVO', true, null, null),
  ('1.1', 'Disponibilidades', true, null, null),
  ('1.1.01', 'Caja', true, null, null),
  ('1.1.02', 'Banco – cuenta corriente (ejemplo)', true, null, null),
  ('1.1.03', 'Billetera virtual (ejemplo)', true, null, null),
  ('1.2', 'Créditos', true, null, null),
  ('1.2.01', 'Tarjetas de débito y crédito a acreditar', true, null, null),
  ('1.2.01.01', 'Payway a acreditar', false, null, 'payway'),
  ('1.2.01.02', 'Getnet a acreditar', false, null, 'getnet'),
  ('1.2.01.03', 'Nave a acreditar', false, null, 'nave'),
  ('1.2.02', 'QR y billeteras a acreditar', true, null, null),
  ('1.2.03', 'Adelantos al personal', true, null, null),
  ('1.2.04', 'IIBB – retenciones y percepciones a recuperar (incluye SIRCREB)', true, null, null),
  ('1.2.05', 'Apps de delivery a acreditar', false, null, null),
  ('1.2.05.01', 'Mercado Pago Delivery a acreditar', false, null, 'mercado_pago_delivery'),
  ('1.2.05.02', 'PedidosYa a acreditar', false, null, 'pedidosya'),
  ('1.2.05.03', 'Rappi a acreditar', false, null, 'rappi'),
  ('1.2.05.04', 'Uber Eats a acreditar', false, null, 'uber_eats'),
  ('1.2.07', 'Retenciones de IVA y Ganancias a recuperar', true, null, null),
  ('1.2.08', 'Cuentas particulares de socios', false, null, null),
  ('1.3', 'Bienes de cambio', true, null, null),
  ('1.3.01', 'Mercaderías e insumos', true, null, null),
  ('1.4', 'Bienes de uso', true, null, null),
  ('1.4.01', 'Instalaciones y equipamiento', true, null, null),
  ('1.4.02', 'Amortización acumulada', true, null, null),
  ('2', 'PASIVO', true, null, null),
  ('2.1', 'Deudas comerciales', true, null, null),
  ('2.1.01', 'Proveedores', true, null, null),
  ('2.1.02', 'Servicios y gastos devengados a pagar', true, null, null),
  ('2.2', 'Tarjetas de crédito', true, null, null),
  ('2.2.01', 'Tarjeta (ejemplo) – Titular A', true, null, null),
  ('2.3', 'Remuneraciones y cargas sociales', true, null, null),
  ('2.3.01', 'Sueldos y jornales a pagar', true, null, null),
  ('2.3.02', 'Cargas sociales a pagar', true, null, null),
  ('2.3.03', 'SAC a pagar (provisión)', true, null, null),
  ('2.3.04', 'Vacaciones a pagar (provisión)', true, null, null),
  ('2.4', 'Préstamos', true, null, null),
  ('2.4.01', 'Préstamo en USD (ejemplo)', true, 'USD', null),
  ('2.4.02', 'Intereses a pagar', true, null, null),
  ('2.5', 'Deudas fiscales', true, null, null),
  ('2.5.01', 'Monotributo a pagar', true, null, null),
  ('2.5.02', 'Tasa municipal a pagar', true, null, null),
  ('2.6', 'Otras deudas', true, null, null),
  ('2.6.01', 'Propinas a distribuir', true, null, null),
  ('3', 'PATRIMONIO NETO', true, null, null),
  ('3.1', 'Capital', true, null, null),
  ('3.1.01', 'Capital del titular', true, null, null),
  ('3.1.02', 'Cuenta particular del titular (retiros y aportes)', true, null, null),
  ('3.2', 'Resultados', true, null, null),
  ('3.2.01', 'Resultados acumulados', true, null, null),
  ('3.2.02', 'Resultado del ejercicio', true, null, null),
  ('4', 'INGRESOS', true, null, null),
  ('4.1', 'Ventas', true, null, null),
  ('4.1.01', 'Ventas de salón', true, null, null),
  ('4.1.02', 'Ventas por delivery y apps', true, null, null),
  ('5', 'EGRESOS', true, null, null),
  ('5.1', 'Costo de ventas', true, null, null),
  ('5.1.01', 'Costo de mercadería vendida', true, null, null),
  ('5.2', 'Gastos de personal', true, null, null),
  ('5.2.01', 'Sueldos y jornales', true, null, null),
  ('5.2.02', 'Cargas sociales', true, null, null),
  ('5.2.03', 'SAC y vacaciones', true, null, null),
  ('5.2.04', 'Personal eventual', true, null, null),
  ('5.3', 'Gastos de funcionamiento', true, null, null),
  ('5.3.01', 'Alquiler', true, null, null),
  ('5.3.02', 'Energía eléctrica', true, null, null),
  ('5.3.03', 'Gas, agua e internet', true, null, null),
  ('5.3.04', 'Mantenimiento y limpieza', true, null, null),
  ('5.3.05', 'Comisiones de tarjetas, QR y apps', true, null, null),
  ('5.3.06', 'Gastos bancarios e impuesto a débitos y créditos', true, null, null),
  ('5.3.07', 'Gastos varios', true, null, null),
  ('5.3.08', 'Amortizaciones', true, null, null),
  ('5.4', 'Impuestos', true, null, null),
  ('5.4.01', 'Monotributo – componente impositivo', true, null, null),
  ('5.4.02', 'Monotributo – aportes del titular', true, null, null),
  ('5.4.03', 'IIBB – régimen simplificado', true, null, null),
  ('5.4.04', 'Tasa municipal', true, null, null),
  ('5.5', 'Resultados financieros', true, null, null),
  ('5.5.01', 'Intereses de préstamos', true, null, null),
  ('5.5.02', 'Intereses y cargos de tarjetas', true, null, null),
  ('5.5.03', 'Diferencia de cambio', true, null, null),
  ('5.5.04', 'Costo financiero de ventas con tarjeta', true, null, null),
  ('5.6', 'Otros resultados', true, null, null),
  ('5.6.01', 'Diferencias de caja', true, null, null),
  ('5.6.02', 'Diferencias de redondeo', true, null, null)
) as modelo(codigo, nombre, semilla, moneda, canal)
join (values
  ('1', 'activo', 'deudora'), ('2', 'pasivo', 'acreedora'), ('3', 'patrimonio', 'acreedora'),
  ('4', 'ingreso', 'acreedora'), ('5', 'egreso', 'deudora')
) as rubro(raiz, tipo, naturaleza) on rubro.raiz = split_part(modelo.codigo, '.', 1);

-- 2. Cada cuenta del libro sabe si es base, con qué nombre nació y si admite subcuentas.
alter table public.cuentas
  add column es_base boolean not null default false,
  add column nombre_original text,
  add column subcuentas text check (subcuentas in ('rubro', 'opcional', 'no')),
  add constraint cuentas_base_con_origen check (
    (es_base and nombre_original is not null and subcuentas is not null)
    or (not es_base and nombre_original is null and subcuentas is null)
  );

-- Los libros existentes se marcan por código, con el mismo padre y el mismo tipo del plan base.
update public.cuentas c
  set es_base = true, nombre_original = p.nombre, subcuentas = p.subcuentas
  from finperz_privado.plan_base p
  where p.codigo = c.codigo and p.padre is not distinct from c.codigo_padre and p.tipo = c.tipo;

-- 3. Alta: el código decide si la cuenta es base. Una base solo va bajo su padre del plan, con su tipo.
--    Una cuenta propia nunca cuelga de una base que no admite subcuentas.
create function finperz_privado.clasificar_cuenta_nueva()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_plan finperz_privado.plan_base;
  v_padre public.cuentas;
begin
  select * into v_plan from finperz_privado.plan_base where codigo = new.codigo;
  if found then
    if v_plan.padre is distinct from new.codigo_padre or v_plan.tipo <> new.tipo then
      raise sqlstate 'FZ409' using constraint = 'cuentas_codigo_del_plan_base',
        message = format('El código %s es del plan base: va bajo %s, con tipo %s.', new.codigo, coalesce(v_plan.padre, 'la raíz'), v_plan.tipo);
    end if;
    new.es_base := true;
    new.nombre_original := v_plan.nombre;
    new.subcuentas := v_plan.subcuentas;
  else
    new.es_base := false;
    new.nombre_original := null;
    new.subcuentas := null;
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

-- Corre después de cuentas_fijar_padre (orden alfabético), con codigo_padre ya resuelto.
create trigger cuentas_plan_base before insert on public.cuentas
  for each row execute function finperz_privado.clasificar_cuenta_nueva();

-- 4. Bloqueo en la base: una cuenta base no cambia de código, padre, tipo ni libro, y no se borra.
--    Las marcas de origen no cambian en ninguna cuenta.
create function finperz_privado.proteger_cuenta_base()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    if old.es_base then
      raise sqlstate 'FZ409' using constraint = 'cuentas_base_inmutables',
        message = format('La cuenta %s es del plan base: no se borra.', old.codigo);
    end if;
    return old;
  end if;
  if (new.es_base, new.nombre_original, new.subcuentas) is distinct from (old.es_base, old.nombre_original, old.subcuentas) then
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

-- El nombre empieza con «base» para correr antes que cuentas_fijar_padre y responder 409.
create trigger cuentas_base_inmutables before update of codigo, padre_id, tipo, libro_id, es_base, nombre_original, subcuentas
  or delete on public.cuentas for each row execute function finperz_privado.proteger_cuenta_base();

-- 5. Una base que admite subcuentas conserva al menos una hija una vez convertida (antes: solo 1.2.01 y 1.2.05).
create or replace function finperz_privado.actualizar_hijas_cuenta()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.cuentas set cantidad_hijas = cantidad_hijas + 1, moneda = null where id = new.padre_id;
  else
    update public.cuentas as padre
      set cantidad_hijas = padre.cantidad_hijas - 1,
          moneda = case when padre.padre_id is not null and padre.cantidad_hijas = 1 then libro.moneda_base end
      from public.libros as libro
      where padre.id = old.padre_id and libro.id = padre.libro_id
        and (padre.cantidad_hijas > 1 or padre.subcuentas is distinct from 'opcional');
    if not found and old.padre_id is not null then
      raise sqlstate 'FZ409' using message = 'La cuenta base necesita conservar al menos una subcuenta.';
    end if;
  end if;
  return null;
end;
$$;

-- 6. La semilla y el catálogo de cobros salen del plan base.
create or replace function finperz_privado.catalogo_cuentas_cobro()
returns table (canal text, codigo text, nombre text, padre text)
language sql stable set search_path = '' as $$
  select canal, codigo, nombre, padre from finperz_privado.plan_base where canal is not null
$$;

create or replace function finperz_privado.cuenta_por_canal_mp(p_canal text)
returns text language sql stable set search_path = '' as $$
  select case p_canal when 'qr_point' then '1.2.02' when 'delivery' then (
    select codigo from finperz_privado.catalogo_cuentas_cobro() where canal = 'mercado_pago_delivery'
  ) end
$$;

create or replace function finperz_privado.cargar_plan_gastronomia(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_cuenta finperz_privado.plan_base;
  v_padre public.cuentas;
begin
  select sujeto_id into v_sujeto from public.libros
  where id = p_libro and public.es_dueno(sujeto_id) for update;
  if not found then raise insufficient_privilege; end if;
  if exists (select 1 from public.cuentas where libro_id = p_libro) then
    raise unique_violation using message = 'El libro ya tiene un plan de cuentas.';
  end if;

  for v_cuenta in select * from finperz_privado.plan_base where semilla order by codigo loop
    v_padre := null;
    select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_cuenta.padre;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    values (p_libro, v_padre.id, v_cuenta.codigo, v_cuenta.nombre, v_cuenta.tipo, v_cuenta.naturaleza,
      case when v_padre.id is not null then coalesce(v_cuenta.moneda, 'ARS') end);
  end loop;

  perform finperz_privado.auditar(v_sujeto, 'cargar_plan_gastronomia', jsonb_build_object('libro_id', p_libro));
end;
$$;

-- 7. «Base o hija»: la base mientras no tenga hijas; si las tiene, solo sus descendientes imputables.
create function finperz_privado.base_o_hija(p_cuenta uuid, p_libro uuid, p_codigo text)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.cuentas c
    where c.id = p_cuenta and c.libro_id = p_libro and c.imputable
      and (c.codigo = p_codigo or starts_with(c.codigo, p_codigo || '.'))
  );
$$;

-- El siguiente código libre bajo un padre: nunca reusa uno del libro ni uno reservado por el plan base.
create function finperz_privado.siguiente_codigo(p_padre public.cuentas)
returns text language plpgsql stable set search_path = '' as $$
declare
  v_numero integer;
begin
  select coalesce(max(split_part(substr(x.codigo, length(p_padre.codigo) + 2), '.', 1)::integer), 0) + 1 into v_numero
  from (
    select codigo from public.cuentas where libro_id = p_padre.libro_id and padre_id = p_padre.id
    union all
    select codigo from finperz_privado.plan_base where padre = p_padre.codigo
  ) x
  where substr(x.codigo, length(p_padre.codigo) + 2) ~ '^[0-9]{1,2}$';
  if v_numero > 99 then
    raise sqlstate 'FZ409' using message = format('No quedan códigos libres bajo %s.', p_padre.codigo);
  end if;
  return p_padre.codigo || '.' || lpad(v_numero::text, 2, '0');
end;
$$;

-- 8. crear_cuenta: una cuenta propia con el siguiente código libre, bajo un rubro, una base que admite
--    subcuentas o una cuenta propia. El bloqueo de las bases sin subcuentas está en cuentas_plan_base.
create function finperz_privado.crear_cuenta(p_padre uuid, p_nombre text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_padre public.cuentas;
  v_saldo numeric;
  v_codigo text;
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
  values (v_libro.id, p_padre, v_codigo, btrim(p_nombre), v_padre.tipo, v_padre.naturaleza, v_libro.moneda_base)
  returning id into v_id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'crear_cuenta', jsonb_build_object(
    'libro_id', v_libro.id, 'cuenta_id', v_id, 'padre_id', p_padre, 'codigo', v_codigo, 'nombre', btrim(p_nombre)));
  return jsonb_build_object('id', v_id, 'codigo', v_codigo, 'nombre', btrim(p_nombre));
end;
$$;

-- 9. renombrar_cuenta: base o propia. El código y los asientos no cambian; el nombre original queda.
create function finperz_privado.renombrar_cuenta(p_cuenta uuid, p_nombre text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_cuenta public.cuentas;
begin
  select l.* into v_libro from public.libros l join public.cuentas c on c.libro_id = l.id
    where c.id = p_cuenta and public.tiene_permiso(l.sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  if length(btrim(coalesce(p_nombre, ''))) not between 1 and 120 then
    raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 120 caracteres.';
  end if;
  select * into strict v_cuenta from public.cuentas where id = p_cuenta for update;

  update public.cuentas set nombre = btrim(p_nombre) where id = p_cuenta;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'renombrar_cuenta', jsonb_build_object(
    'libro_id', v_libro.id, 'cuenta_id', p_cuenta, 'codigo', v_cuenta.codigo,
    'nombre_anterior', v_cuenta.nombre, 'nombre', btrim(p_nombre)));
  return jsonb_build_object('id', p_cuenta, 'codigo', v_cuenta.codigo, 'nombre', btrim(p_nombre),
    'nombre_original', v_cuenta.nombre_original);
end;
$$;

-- 10. convertir_en_agrupadora sirve para cualquier base que admita subcuentas, con el mismo tratamiento
--     del saldo. Una subcuenta con código elige una hija del plan base; sin código, es una cuenta propia.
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

-- 11. Billeteras de Mercado Pago: cada una elige su cuenta a acreditar y su cuenta disponible.
create table public.billeteras_mp (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  nombre text not null check (length(btrim(nombre)) between 1 and 80),
  nombre_normalizado text generated always as (lower(btrim(nombre))) stored,
  cuenta_acreditar_id uuid not null references public.cuentas,
  cuenta_disponible_id uuid not null references public.cuentas,
  actualizada_en timestamptz not null default now(),
  actualizada_por uuid references public.usuarios,
  unique (libro_id, nombre_normalizado),
  constraint billeteras_mp_acreditar_unica unique (cuenta_acreditar_id),
  constraint billeteras_mp_disponible_unica unique (cuenta_disponible_id)
);

alter table public.billeteras_mp enable row level security;
revoke all on public.billeteras_mp from public, anon, authenticated, service_role;
grant select on public.billeteras_mp to authenticated;
create policy billeteras_mp_visibles on public.billeteras_mp for select to authenticated
  using (exists (select 1 from public.libros l where l.id = billeteras_mp.libro_id));

create trigger billeteras_mp_inmutables_truncate before truncate on public.billeteras_mp
  for each statement execute function finperz_privado.rechazar_vaciado();

create function finperz_privado.verificar_cuentas_billetera_mp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros;
begin
  select * into strict v_libro from public.libros where id = new.libro_id;
  if not (finperz_privado.base_o_hija(new.cuenta_acreditar_id, new.libro_id, '1.2.02')
      and finperz_privado.cuenta_para_propuestas(v_libro, new.cuenta_acreditar_id)
      and finperz_privado.base_o_hija(new.cuenta_disponible_id, new.libro_id, '1.1.03')
      and finperz_privado.cuenta_para_propuestas(v_libro, new.cuenta_disponible_id)) then
    raise sqlstate 'FZ400' using constraint = 'billeteras_mp_cuentas_validas', message =
      'La billetera usa 1.2.02 o una subcuenta para acreditar y 1.1.03 o una subcuenta como disponible: imputables, activas y en la moneda del libro.';
  end if;
  return new;
end;
$$;

create trigger billeteras_mp_verificar_cuentas before insert or update of libro_id, cuenta_acreditar_id, cuenta_disponible_id
  on public.billeteras_mp for each row execute function finperz_privado.verificar_cuentas_billetera_mp();

create function finperz_privado.configurar_billetera_mp(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_nombre text := btrim(coalesce(p_datos->>'nombre', ''));
  v_acreditar uuid := (p_datos->>'cuenta_acreditar_id')::uuid;
  v_disponible uuid := (p_datos->>'cuenta_disponible_id')::uuid;
  v_otra text;
  v_billetera public.billeteras_mp;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if length(v_nombre) not between 1 and 80 then
    raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 80 caracteres.';
  end if;
  select nombre into v_otra from public.billeteras_mp
    where libro_id = p_libro and nombre_normalizado <> lower(v_nombre)
      and (cuenta_acreditar_id in (v_acreditar, v_disponible) or cuenta_disponible_id in (v_acreditar, v_disponible));
  if found then
    raise sqlstate 'FZ409' using message = format('Esa cuenta ya es de la billetera «%s»: cada billetera usa sus propias cuentas.', v_otra);
  end if;

  insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id, actualizada_en, actualizada_por)
  values (p_libro, v_nombre, v_acreditar, v_disponible, now(), auth.uid())
  on conflict (libro_id, nombre_normalizado) do update
    set nombre = excluded.nombre, cuenta_acreditar_id = excluded.cuenta_acreditar_id,
        cuenta_disponible_id = excluded.cuenta_disponible_id, actualizada_en = now(), actualizada_por = auth.uid()
  returning * into v_billetera;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'configurar_billetera_mp', jsonb_build_object(
    'libro_id', p_libro, 'billetera_id', v_billetera.id, 'nombre', v_billetera.nombre,
    'cuenta_acreditar_id', v_billetera.cuenta_acreditar_id, 'cuenta_disponible_id', v_billetera.cuenta_disponible_id));
  return jsonb_build_object('id', v_billetera.id, 'nombre', v_billetera.nombre,
    'cuenta_acreditar_id', v_billetera.cuenta_acreditar_id, 'cuenta_disponible_id', v_billetera.cuenta_disponible_id);
end;
$$;

-- 12. La importación de créditos guarda la billetera elegida y su cuenta a acreditar.
alter table public.importaciones
  add column billetera_mp_id uuid references public.billeteras_mp,
  add column cuenta_acreditar_mp_id uuid references public.cuentas,
  add constraint importaciones_billetera_mp check (
    (billetera_mp_id is null and cuenta_acreditar_mp_id is null) or formato = 'mercado_pago_r0'
  );

create or replace function finperz_privado.importar_creditos_mp(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_billetera_mp public.billeteras_mp;
  v_billetera uuid;
  v_acreditar uuid;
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
    -- Sin billetera elegida, el libro usa las bases 1.1.03 y 1.2.02 mientras no tengan hijas.
    select id into v_billetera from public.cuentas where libro_id = p_libro and codigo = '1.1.03';
    if not finperz_privado.cuenta_para_propuestas(v_libro, v_billetera) then
      raise sqlstate 'FZ409' using message = case when exists (
        select 1 from public.cuentas where id = v_billetera and cantidad_hijas > 0)
        then 'La billetera 1.1.03 tiene subcuentas: importá el reporte eligiendo la billetera de Mercado Pago.'
        else 'El libro necesita la billetera 1.1.03 activa e imputable.' end;
    end if;
    select id into v_acreditar from public.cuentas where libro_id = p_libro and codigo = finperz_privado.cuenta_por_canal_mp('qr_point');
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
        select id into v_contrapartida from public.cuentas
          where libro_id = p_libro and codigo = finperz_privado.cuenta_por_canal_mp(v_canal);
      end if;
      if v_canal is not null and not finperz_privado.cuenta_para_propuestas(v_libro, v_contrapartida) then
        select codigo into v_codigo from public.cuentas where id = v_contrapartida;
        v_codigo := coalesce(v_codigo, finperz_privado.cuenta_por_canal_mp(v_canal));
        if exists (select 1 from public.cuentas where id = v_contrapartida and cantidad_hijas > 0) then
          raise sqlstate 'FZ409' using message = format(
            'Línea %s: la cuenta %s tiene subcuentas; importá el reporte eligiendo la billetera de Mercado Pago.', v_fila.linea, v_codigo);
        end if;
        raise sqlstate 'FZ409' using message = format('Línea %s: falta configurar la cuenta %s en el mapa del libro.',
          v_fila.linea, v_codigo);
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

-- 13. Un crédito de Mercado Pago mueve solo la cuenta disponible de su billetera y cancela solo la cuenta a
--     acreditar de su origen: la de su billetera, o la base 1.2.02 (o una hija) si se importó sin billetera.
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
    else finperz_privado.base_o_hija(new.contrapartida_id, new.libro_id, finperz_privado.cuenta_por_canal_mp('qr_point')) end;
  if not ((coalesce(new.canal_mp, 'qr_point') = 'qr_point' and v_qr)
    or (coalesce(new.canal_mp, 'delivery') = 'delivery'
      and finperz_privado.base_o_hija(new.contrapartida_id, new.libro_id, finperz_privado.cuenta_por_canal_mp('delivery')))) then
    raise sqlstate 'FZ409' using message = 'El crédito de Mercado Pago solo cancela una cuenta a acreditar de su origen.';
  end if;
  return new;
end;
$$;

drop trigger propuestas_contrapartida_mp on public.propuestas;
create trigger propuestas_contrapartida_mp
  before insert or update of contrapartida_id, operacion_mp, canal_mp, cuenta_origen_id, importacion_id
  on public.propuestas for each row execute function finperz_privado.verificar_contrapartida_mp();

-- 14. Despachador de comandos con crear_cuenta, renombrar_cuenta y configurar_billetera_mp.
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
    when 'crear_cuenta' then
      respuesta := finperz_privado.crear_cuenta((p_datos->>'cuenta_id')::uuid, p_datos->>'nombre');
    when 'renombrar_cuenta' then
      respuesta := finperz_privado.renombrar_cuenta((p_datos->>'cuenta_id')::uuid, p_datos->>'nombre');
    when 'configurar_billetera_mp' then
      respuesta := finperz_privado.configurar_billetera_mp((p_datos->>'libro_id')::uuid, p_datos);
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

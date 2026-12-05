-- R0-E: primer día y apertura (paso 7). Abrir el libro fija la fecha real de arranque, arma el
-- asiento de apertura con las respuestas, crea las cuentas que faltan y emite las invitaciones.

-- 1. Nota del CEO: el complemento de stock no se revierte (como la reclasificación de 1.2.01).
-- Si se revirtiera, 1.3.01 volvería a cero y el stock inicial quedaría trabado.
create function finperz_privado.proteger_complemento_apertura()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.asientos where id = new.revierte_a and tipo = 'complemento_apertura') then
    raise sqlstate 'FZ409' using constraint = 'asientos_complemento_sin_reversa',
      message = 'El complemento de stock de la apertura no se revierte: el stock quedaría trabado. Corregilo con un asiento de ajuste.';
  end if;
  return new;
end;
$$;
create trigger asientos_complemento_sin_reversa before insert on public.asientos
  for each row when (new.revierte_a is not null) execute function finperz_privado.proteger_complemento_apertura();

-- 2. La fecha de arranque solo cambia mientras el libro no tiene asientos ni meses.
create function finperz_privado.exigir_arranque_sin_movimientos()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.asientos where libro_id = new.id)
    or exists (select 1 from public.periodos where libro_id = new.id) then
    raise sqlstate 'FZ409' using constraint = 'libros_arranque_fijo',
      message = 'La fecha de arranque no cambia cuando el libro ya tiene asientos o meses.';
  end if;
  return new;
end;
$$;
create trigger libros_arranque_fijo before update of fecha_arranque on public.libros
  for each row when (old.fecha_arranque is distinct from new.fecha_arranque)
  execute function finperz_privado.exigir_arranque_sin_movimientos();

-- 3. Uso mixto: la cuenta entra entera al libro del negocio. Banco y billetera van al activo; la tarjeta, al pasivo.
alter table public.cuentas_uso_mixto add column cuenta_id uuid references public.cuentas;

create function finperz_privado.verificar_cuenta_uso_mixto()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.cuenta_id is not null and not exists (
    select 1 from public.cuentas c join public.libros l on l.id = c.libro_id
    where c.id = new.cuenta_id and l.sujeto_id = new.sujeto_id and c.imputable
      and c.tipo = case when new.tipo = 'tarjeta' then 'pasivo' else 'activo' end
  ) then
    raise check_violation using constraint = 'cuentas_uso_mixto_en_su_negocio',
      message = 'La cuenta de uso mixto vive en el libro de su negocio: en el activo si es banco o billetera, en el pasivo si es tarjeta.';
  end if;
  return new;
end;
$$;
create trigger cuentas_uso_mixto_en_su_negocio before insert or update of cuenta_id, sujeto_id, tipo
  on public.cuentas_uso_mixto for each row execute function finperz_privado.verificar_cuenta_uso_mixto();

-- 4. Cuenta particular de cada socio (definición del Experto y del Arquitecto en #62): en cada negocio de
-- una persona jurídica, 1.2.08.NN en el activo, con NN = socios.orden. Es deudora pero admite saldo
-- acreedor (la base no controla el signo). Si un socio se da de baja, su cuenta queda (G1): la clave
-- foránea impide borrarlo mientras tenga cuenta.
alter table public.cuentas add column socio_id uuid references public.socios;
alter table public.cuentas add constraint cuentas_un_socio_por_libro unique (libro_id, socio_id);

create function finperz_privado.verificar_cuenta_socio()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      join public.contribuyentes c on c.id = s.contribuyente_id
      join public.socios x on x.contribuyente_id = c.id
    where l.id = new.libro_id and x.id = new.socio_id and c.tipo = 'persona_juridica'
      and new.tipo = 'activo' and new.codigo = '1.2.08.' || lpad(x.orden::text, 2, '0')
  ) then
    raise check_violation using constraint = 'cuentas_socio_de_persona_juridica',
      message = 'La cuenta particular de un socio va en 1.2.08.NN (NN es su orden), en un negocio de su persona jurídica.';
  end if;
  return new;
end;
$$;
create trigger cuentas_socio_de_persona_juridica before insert or update of socio_id, libro_id, codigo, tipo
  on public.cuentas for each row when (new.socio_id is not null) execute function finperz_privado.verificar_cuenta_socio();

-- 5. La apertura de cada libro, con el detalle de cada fila (por ejemplo, las cuotas de una tarjeta).
create table public.aperturas (
  libro_id uuid primary key references public.libros,
  asiento_id uuid not null,
  fecha_arranque date not null,
  lineas jsonb not null check (jsonb_typeof(lineas) = 'array'),
  abierta_por uuid not null references public.usuarios,
  abierta_en timestamptz not null default now(),
  foreign key (libro_id, asiento_id) references public.asientos (libro_id, id)
);
alter table public.aperturas enable row level security;
revoke all on public.aperturas from public, anon, authenticated, service_role;
grant select on public.aperturas to authenticated;
create policy aperturas_visibles on public.aperturas for select to authenticated
  using (exists (select 1 from public.libros l where l.id = aperturas.libro_id));

-- Deuda de apertura de cada tarjeta (definición del Experto en #62): último resumen cerrado si no se pagó,
-- más los consumos en un pago posteriores, más todas las cuotas que no entraron en ningún resumen cerrado,
-- cada una por su importe. Si solo se tiene el total, se acepta con motivo. Todo en bigint (G6).
create function finperz_privado.cuotas_de_tarjeta_validas(p_cuotas jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select jsonb_typeof(p_cuotas) = 'array' and jsonb_array_length(p_cuotas) <= 100 and not exists (
    select 1 from jsonb_array_elements(p_cuotas) c
    where jsonb_typeof(c) <> 'object' or jsonb_typeof(c->'importe_cuota_centavos') is distinct from 'string'
      or c->>'importe_cuota_centavos' !~ '^[0-9]{1,18}$' or (c->>'importe_cuota_centavos')::numeric = 0
      or jsonb_typeof(c->'faltan') is distinct from 'number' or c->>'faltan' !~ '^[0-9]{1,3}$'
      or (c->>'faltan')::integer not between 1 and 120);
$$;

create function finperz_privado.total_tarjeta_apertura(
  p_resumen bigint, p_pagado boolean, p_consumos bigint, p_cuotas jsonb, p_declarado bigint)
returns bigint language sql immutable set search_path = '' as $$
  select coalesce(p_declarado, (case when p_pagado then 0 else p_resumen end) + p_consumos
    + coalesce((select sum((c->>'importe_cuota_centavos')::numeric * (c->>'faltan')::integer)
        from jsonb_array_elements(p_cuotas) c), 0)::bigint);
$$;

create table public.aperturas_tarjeta (
  libro_id uuid not null references public.aperturas,
  cuenta_id uuid not null references public.cuentas,
  resumen_saldo_centavos bigint check (resumen_saldo_centavos >= 0),
  resumen_pagado boolean,
  consumos_posteriores_centavos bigint check (consumos_posteriores_centavos >= 0),
  cuotas jsonb not null default '[]' check (finperz_privado.cuotas_de_tarjeta_validas(cuotas)),
  total_declarado_centavos bigint check (total_declarado_centavos >= 0),
  motivo text check (length(btrim(motivo)) between 1 and 300),
  total_centavos bigint not null generated always as (finperz_privado.total_tarjeta_apertura(
    resumen_saldo_centavos, resumen_pagado, consumos_posteriores_centavos, cuotas, total_declarado_centavos)) stored,
  primary key (libro_id, cuenta_id),
  constraint aperturas_tarjeta_detalle_o_total check (
    (total_declarado_centavos is not null and motivo is not null and cuotas = '[]'
      and resumen_saldo_centavos is null and resumen_pagado is null and consumos_posteriores_centavos is null)
    or (total_declarado_centavos is null and motivo is null and resumen_saldo_centavos is not null
      and resumen_pagado is not null and consumos_posteriores_centavos is not null))
);
alter table public.aperturas_tarjeta enable row level security;
revoke all on public.aperturas_tarjeta from public, anon, authenticated, service_role;
grant select on public.aperturas_tarjeta to authenticated;
create policy aperturas_tarjeta_visibles on public.aperturas_tarjeta for select to authenticated
  using (exists (select 1 from public.libros l where l.id = aperturas_tarjeta.libro_id));

-- 6. Nota del CEO: el stock se valúa con la condición fiscal vigente a la fecha de arranque del libro.
-- Antes de abrir el libro, si la fecha provisoria no tiene condición (datos fiscales cargados después),
-- se usa la de hoy: la apertura vuelve a verificar el criterio con la fecha real.
create or replace function finperz_privado.guardar_stock_inicial(p_libro uuid, p_stock jsonb, p_canal text)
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

-- Último costo con IVA si es monotributo y sin IVA si no, según la condición vigente en esa fecha.
create function finperz_privado.criterio_de_valuacion(p_sujeto uuid, p_fecha date)
returns text language sql stable set search_path = '' as $$
  select case f.condicion when 'monotributo' then 'ultimo_costo_con_iva' else 'ultimo_costo_sin_iva' end
  from public.sujetos s join public.condiciones_fiscales f on f.contribuyente_id = s.contribuyente_id
  where s.id = p_sujeto and f.desde <= p_fecha and (f.hasta is null or f.hasta > p_fecha);
$$;

-- 7. Las filas de la apertura salen de las respuestas. Cada fila dice qué cuenta usa: una existente,
-- la del modelo renombrada (1.1.02, 1.1.03 y 2.2.01) o una nueva con el código que sigue.
create function finperz_privado.pesos_texto(p_centavos numeric)
returns text language sql immutable set search_path = '' as $$
  select case when p_centavos < 0 then '− ' else '' end || '$ '
    || regexp_replace(div(abs(p_centavos), 100)::text, '(\d)(?=(\d{3})+$)', '\1.', 'g')
    || ',' || lpad(mod(abs(p_centavos), 100)::text, 2, '0');
$$;

create function finperz_privado.cuenta_para_fila(p_libro uuid, p_padre text, p_primera text, p_nombre text, p_usados text[])
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_cuenta public.cuentas;
  v_numero integer := 1;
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

create function finperz_privado.cuenta_por_codigo(p_libro uuid, p_codigo text)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('codigo', p_codigo, 'cuenta_id', c.id, 'nueva', c.id is null, 'renombrar', false)
  from (select 1) x left join public.cuentas c on c.libro_id = p_libro and c.codigo = p_codigo;
$$;

-- Bancos, billeteras o tarjetas de Tu estructura, más las de uso mixto del mismo tipo (sin repetir nombre).
create function finperz_privado.filas_de_cuentas(
  p_libro uuid, p_sujeto uuid, p_estructura jsonb, p_tipo text, p_padre text, p_primera text, p_usados text[],
  out filas jsonb, out usados text[]
)
language plpgsql stable set search_path = '' as $$
declare
  v_item record;
  v_cuenta jsonb;
begin
  filas := '[]';
  usados := p_usados;
  for v_item in
    with nombres as (
      select btrim(x.nombre) as nombre, false as mixta, x.orden::integer as orden
        from jsonb_array_elements_text(coalesce(p_estructura->(p_tipo || 's'), '[]'))
          with ordinality as x(nombre, orden)
      union all
      select btrim(u.nombre), true, 1000 + u.orden from public.cuentas_uso_mixto u
        where u.sujeto_id = p_sujeto and u.tipo = p_tipo
    )
    select (array_agg(nombre order by orden))[1] as nombre, bool_or(mixta) as mixta
    from nombres group by lower(nombre) order by min(orden)
  loop
    v_cuenta := finperz_privado.cuenta_para_fila(p_libro, p_padre, p_primera, v_item.nombre, usados);
    usados := usados || (v_cuenta->>'codigo');
    filas := filas || jsonb_build_array(v_cuenta || jsonb_build_object(
      'clave', p_tipo || ':' || v_item.nombre, 'nombre', v_item.nombre, 'padre', p_padre,
      'carga', case when p_tipo = 'tarjeta' then 'tarjeta' else 'saldo' end,
      'lado', case when p_tipo = 'tarjeta' then 'haber' else 'debe' end, 'uso_mixto', v_item.mixta));
  end loop;
end;
$$;

create function finperz_privado.filas_de_apertura(p_libro uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_sujeto public.sujetos;
  v_estructura jsonb;
  v_filas jsonb := '[]';
  v_usados text[] := array['1.1.01'];
  v_resultado record;
  v_item record;
  v_cuenta jsonb;
  v_stock public.stock_inicial;
begin
  select s.* into strict v_sujeto from public.sujetos s join public.libros l on l.sujeto_id = s.id where l.id = p_libro;
  select estructura into v_estructura from public.estructuras_negocio where sujeto_id = v_sujeto.id;
  v_estructura := coalesce(v_estructura, '{}');

  v_filas := v_filas || jsonb_build_array(finperz_privado.cuenta_por_codigo(p_libro, '1.1.01') || jsonb_build_object(
    'clave', 'caja', 'nombre', 'Caja', 'padre', '1.1', 'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'banco', '1.1', '1.1.02', v_usados);
  v_filas := v_filas || v_resultado.filas;
  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'billetera', '1.1', '1.1.03', v_resultado.usados);
  v_filas := v_filas || v_resultado.filas;
  v_usados := v_resultado.usados;

  -- Una "a acreditar" por procesador, una para Mercado Pago QR y Point y una por app (Glovo queda anotado).
  for v_item in
    select c.canal, c.codigo, c.nombre from finperz_privado.catalogo_cuentas_cobro() c
    where c.padre = '1.2.01' and coalesce(v_estructura->'cobros', '[]') ? c.canal
    union all
    select 'mercado_pago', '1.2.02', 'Mercado Pago QR y Point a acreditar'
    where coalesce(v_estructura->'cobros', '[]') ?| array['mercado_pago_qr', 'mercado_pago_point']
    union all
    select c.canal, c.codigo, c.nombre from finperz_privado.catalogo_cuentas_cobro() c
    where c.padre = '1.2.05' and coalesce(v_estructura->'delivery', '[]') ? c.canal
    order by 2
  loop
    v_filas := v_filas || jsonb_build_array(finperz_privado.cuenta_por_codigo(p_libro, v_item.codigo) || jsonb_build_object(
      'clave', 'cobro:' || v_item.canal, 'nombre', v_item.nombre, 'padre', left(v_item.codigo, 6),
      'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
  end loop;

  if v_sujeto.tipo_negocio is distinct from 'servicios' then
    select * into v_stock from public.stock_inicial where libro_id = p_libro;
    v_filas := v_filas || jsonb_build_array(finperz_privado.cuenta_por_codigo(p_libro, '1.3.01') || jsonb_build_object(
      'clave', 'stock', 'nombre', 'Mercaderías e insumos', 'padre', '1.3', 'carga', 'fijo', 'lado', 'debe', 'uso_mixto', false,
      'stock_modo', v_stock.modo, 'fijo_centavos', coalesce(v_stock.total_centavos, 0)::text));
  end if;

  -- Cuenta particular de cada socio de una persona jurídica (1.2.08.NN, NN = orden del socio).
  for v_item in
    select x.id, x.orden, x.nombre from public.socios x join public.contribuyentes c on c.id = x.contribuyente_id
    where c.id = v_sujeto.contribuyente_id and c.tipo = 'persona_juridica' order by x.orden
  loop
    v_cuenta := finperz_privado.cuenta_por_codigo(p_libro, '1.2.08.' || lpad(v_item.orden::text, 2, '0'));
    v_filas := v_filas || jsonb_build_array(v_cuenta || jsonb_build_object(
      'clave', 'socio:' || v_item.orden, 'nombre', left('Cuenta particular – ' || v_item.nombre, 120), 'padre', '1.2.08',
      'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false, 'socio_id', v_item.id));
  end loop;

  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'tarjeta', '2.2', '2.2.01', v_usados);
  return v_filas || v_resultado.filas;
end;
$$;

-- 8. La fecha real de arranque se fija en el paso 7, mientras el libro no tiene asientos. El cuestionario
-- registra la condición fiscal desde el día en que se responde. Si es la única y empieza después del
-- arranque, su «desde» se corre al arranque solo si la persona confirma que era la misma ese día
-- (definición del Experto en #62); queda auditado. Con más de una condición, se rechaza.
create function finperz_privado.fijar_fecha_arranque(p_libro uuid, p_fecha date, p_confirma boolean)
returns text[] language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_sujeto public.sujetos;
  v_condicion public.condiciones_fiscales;
  v_cantidad integer;
  v_avisos text[] := '{}';
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for update;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  select * into strict v_sujeto from public.sujetos where id = v_libro.sujeto_id;
  if v_sujeto.clase <> 'negocio' then
    raise sqlstate 'FZ409' using message = 'La apertura se arma en el libro de un negocio.';
  end if;
  if p_fecha is null then
    raise sqlstate 'FZ400' using message = 'fecha_arranque: indicá la fecha en formato AAAA-MM-DD.';
  end if;
  if exists (select 1 from public.asientos where libro_id = p_libro) then
    raise sqlstate 'FZ409' using message = 'El libro ya está abierto.';
  end if;
  update public.libros set fecha_arranque = p_fecha where id = p_libro;

  if v_sujeto.contribuyente_id is not null then
    perform 1 from public.contribuyentes where id = v_sujeto.contribuyente_id for update;
    select * into v_condicion from public.condiciones_fiscales
      where contribuyente_id = v_sujeto.contribuyente_id and desde <= p_fecha and (hasta is null or hasta > p_fecha);
    if not found then
      select count(*) into v_cantidad from public.condiciones_fiscales where contribuyente_id = v_sujeto.contribuyente_id;
      if v_cantidad = 1 then
        select * into v_condicion from public.condiciones_fiscales
          where contribuyente_id = v_sujeto.contribuyente_id and desde > p_fecha and hasta is null;
      end if;
      if v_cantidad > 0 and v_condicion.contribuyente_id is null then
        raise sqlstate 'FZ409' using message = 'Tu historia fiscal no cubre la fecha de arranque. Revisá tus datos fiscales.';
      end if;
      if v_cantidad > 0 then
        if p_confirma is not true then
          raise sqlstate 'FZ409' using constraint = 'condicion_desde_arranque_confirmada', message = format(
            '¿Tu condición fiscal era la misma el %s? Confirmalo o cargá la condición anterior.', to_char(p_fecha, 'DD/MM/YYYY'));
        end if;
        perform finperz_privado.exigir_dueno_del_contribuyente(v_sujeto.contribuyente_id);
        update public.condiciones_fiscales set desde = p_fecha
          where contribuyente_id = v_condicion.contribuyente_id and desde = v_condicion.desde;
        perform finperz_privado.auditar(v_sujeto.id, 'correr_condicion_fiscal', jsonb_build_object(
          'contribuyente_id', v_condicion.contribuyente_id, 'condicion', v_condicion.condicion,
          'desde_anterior', v_condicion.desde, 'desde_nuevo', p_fecha, 'confirmado', true));
        v_avisos := array_append(v_avisos, format('Tu condición fiscal rige desde la fecha de arranque (%s).',
          to_char(p_fecha, 'DD/MM/YYYY')));
      end if;
    end if;
  end if;
  perform finperz_privado.auditar(v_sujeto.id, 'fijar_fecha_arranque',
    jsonb_build_object('libro_id', p_libro, 'anterior', v_libro.fecha_arranque, 'fecha_arranque', p_fecha));
  return v_avisos;
end;
$$;

-- 9. Abrir el libro: una sola operación (G3), solo la persona dueña y solo una vez.
create function finperz_privado.abrir_libro(p_libro uuid, p_datos jsonb, p_canal text)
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

  -- La fecha real de arranque, con la condición fiscal que rige ese día.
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

  -- Saldos de las filas: centavos enteros, sin negativos. La cuenta particular de un socio admite saldo
  -- acreedor: con signo menos va al haber.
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

  -- Tarjetas: último resumen cerrado (si no se pagó) + consumos posteriores + cuotas que faltan, o el total con motivo.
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
    -- La misma cuenta que guarda la tabla: la base suma (G6).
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

  -- Las cuentas de las filas: el rubro de los socios, las del modelo con su nombre y las nuevas.
  if exists (select 1 from jsonb_array_elements(v_filas) f where f->>'padre' = '1.2.08')
    and not exists (select 1 from public.cuentas where libro_id = p_libro and codigo = '1.2.08') then
    select * into v_padre from public.cuentas where libro_id = p_libro and codigo = '1.2' and not imputable;
    if not found then raise sqlstate 'FZ409' using message = 'Falta el rubro 1.2 en el plan del libro.'; end if;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    values (p_libro, v_padre.id, '1.2.08', 'Cuentas particulares de socios', 'activo', 'deudora', 'ARS');
    v_nuevas := v_nuevas || jsonb_build_array(jsonb_build_object('codigo', '1.2.08', 'nombre', 'Cuentas particulares de socios',
      'tipo', 'activo', 'naturaleza', 'deudora', 'moneda', null, 'agrupadora', true));
  end if;
  for v_fila in select f from jsonb_array_elements(v_filas) f loop
    if (v_fila->>'nueva')::boolean then
      if v_fila->>'clave' like 'cobro:%' or v_fila->>'clave' in ('caja', 'stock') then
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

    -- Un importe negativo (solo en la cuenta de un socio) va del otro lado.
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

  -- Otras cuentas de activo o pasivo del plan (préstamos, sueldos, bienes de uso), en la moneda de cada cuenta.
  for v_item in select e.valor, e.i - 1 as i from jsonb_array_elements(coalesce(p_datos->'otras', '[]')) with ordinality e(valor, i) loop
    select * into v_cuenta from public.cuentas where libro_id = p_libro and codigo = v_item.valor->>'cuenta_codigo'
      and imputable and activa and tipo in ('activo', 'pasivo') and codigo <> '1.3.01';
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
      -- La última cotización BNA vendedor hasta el día anterior al arranque, de como mucho 7 días antes
      -- (decisión del CEO en el PR #72: el día anterior puede no ser hábil). Se guardan su fecha y su
      -- fuente. Sin cotización en esos 7 días, la cuenta no se registra.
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

  -- La diferencia va a 3.1.01 Capital. Si separa resultados anteriores (3.2.01), tienen que sumar la diferencia.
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
  for v_item in select * from (values ('3.1.01', v_capital), ('3.2.01', v_resultados)) as x(codigo, importe) where x.importe <> 0 loop
    select * into v_cuenta from public.cuentas where libro_id = p_libro and codigo = v_item.codigo
      and imputable and activa and tipo = 'patrimonio' and moneda = 'ARS';
    if not found then
      raise sqlstate 'FZ409' using message = format('Falta la cuenta %s activa en ARS en el plan del libro.', v_item.codigo);
    end if;
    v_orden := v_orden + 1;
    v_renglones := v_renglones || jsonb_build_array(jsonb_build_object('orden', v_orden, 'cuenta_id', v_cuenta.id,
      'lado', case when v_item.importe > 0 then 'haber' else 'debe' end, 'pesos', abs(v_item.importe)::text));
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('fila', case when v_item.codigo = '3.1.01' then 'capital' else 'resultados' end,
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

  -- Cada cuenta de uso mixto queda vinculada a la cuenta donde vive.
  update public.cuentas_uso_mixto u set cuenta_id = (v_ids->>(f->>'clave'))::uuid
    from jsonb_array_elements(v_filas) f
    where u.sujeto_id = v_sujeto.id and (f->>'clave') = u.tipo || ':' || (f->>'nombre')
      and lower(btrim(u.nombre)) = lower(f->>'nombre');

  insert into public.aperturas (libro_id, asiento_id, fecha_arranque, lineas, abierta_por)
  values (p_libro, v_asiento.id, v_fecha, v_lineas, auth.uid());
  -- El detalle de cada tarjeta queda para el control del primer resumen (R3).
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

-- Lo que la pantalla del primer día necesita: las filas antes de abrir, o la apertura registrada.
create function public.consultar_apertura(p_libro uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_sujeto public.sujetos;
  v_apertura public.aperturas;
  v_pendientes text[] := '{}';
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  select * into strict v_sujeto from public.sujetos where id = v_libro.sujeto_id;
  if v_sujeto.clase <> 'negocio' then
    raise sqlstate 'FZ409' using message = 'La apertura se arma en el libro de un negocio.';
  end if;
  select * into v_apertura from public.aperturas where libro_id = p_libro;
  if found then
    return jsonb_build_object('libro_id', p_libro, 'abierto', true, 'fecha_arranque', v_apertura.fecha_arranque,
      'asiento_id', v_apertura.asiento_id, 'lineas', v_apertura.lineas,
      'tarjetas', coalesce((select jsonb_agg(jsonb_build_object('codigo', c.codigo, 'nombre', c.nombre,
          'resumen_saldo_centavos', t.resumen_saldo_centavos::text, 'resumen_pagado', t.resumen_pagado,
          'consumos_posteriores_centavos', t.consumos_posteriores_centavos::text, 'cuotas', t.cuotas,
          'total_declarado_centavos', t.total_declarado_centavos::text, 'motivo', t.motivo,
          'total_centavos', t.total_centavos::text) order by c.codigo)
        from public.aperturas_tarjeta t join public.cuentas c on c.id = t.cuenta_id where t.libro_id = p_libro), '[]'));
  end if;
  if not exists (select 1 from public.estructuras_negocio where sujeto_id = v_sujeto.id and estructura is not null) then
    v_pendientes := array_append(v_pendientes, 'estructura');
  end if;
  if not exists (select 1 from public.mapas_cobro where libro_id = p_libro) then
    v_pendientes := array_append(v_pendientes, 'mapa');
  end if;
  if v_sujeto.tipo_negocio is distinct from 'servicios'
    and not exists (select 1 from public.stock_inicial where libro_id = p_libro) then
    v_pendientes := array_append(v_pendientes, 'stock');
  end if;
  return jsonb_build_object('libro_id', p_libro, 'abierto', false, 'fecha_arranque_provisoria', v_libro.fecha_arranque,
    'pendientes', to_jsonb(v_pendientes),
    'filas', coalesce((select jsonb_agg(f - 'cuenta_id' - 'renombrar' - 'socio_id' order by o)
      from jsonb_array_elements(finperz_privado.filas_de_apertura(p_libro)) with ordinality x(f, o)), '[]'));
end;
$$;

revoke all on function finperz_privado.proteger_complemento_apertura(), finperz_privado.exigir_arranque_sin_movimientos(),
  finperz_privado.verificar_cuenta_uso_mixto(), finperz_privado.verificar_cuenta_socio(),
  finperz_privado.guardar_stock_inicial(uuid, jsonb, text), finperz_privado.criterio_de_valuacion(uuid, date),
  finperz_privado.pesos_texto(numeric), finperz_privado.cuenta_para_fila(uuid, text, text, text, text[]),
  finperz_privado.cuenta_por_codigo(uuid, text),
  finperz_privado.filas_de_cuentas(uuid, uuid, jsonb, text, text, text, text[]),
  finperz_privado.filas_de_apertura(uuid), finperz_privado.fijar_fecha_arranque(uuid, date, boolean),
  finperz_privado.abrir_libro(uuid, jsonb, text)
from public, anon, authenticated, service_role, finperz_mcp;
revoke all on function public.consultar_apertura(uuid) from public, anon, authenticated, service_role;
grant execute on function public.consultar_apertura(uuid) to authenticated;

-- 10. El despachador de comandos, con la fecha de arranque y la apertura.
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
    when 'fijar_fecha_arranque' then
      respuesta := jsonb_build_object('libro_id', p_datos->>'libro_id', 'fecha_arranque', p_datos->>'fecha_arranque',
        'avisos', to_jsonb(finperz_privado.fijar_fecha_arranque((p_datos->>'libro_id')::uuid, (p_datos->>'fecha_arranque')::date,
          coalesce(p_datos->'confirma_condicion_desde_arranque' = 'true'::jsonb, false))));
    when 'abrir_libro' then
      respuesta := finperz_privado.abrir_libro((p_datos->>'libro_id')::uuid, p_datos, v_canal);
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

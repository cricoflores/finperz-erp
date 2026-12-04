-- R0-C: una agrupadora conserva sus renglones históricos, pero no recibe imputaciones nuevas.
alter table public.renglones drop constraint renglones_cuenta_fk, drop column cuenta_imputable,
  add constraint renglones_cuenta_fk foreign key (cuenta_id) references public.cuentas (id) on delete restrict;

create function finperz_privado.verificar_cuenta_imputable()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_imputable boolean;
begin
  select imputable into v_imputable from public.cuentas where id = new.cuenta_id for share;
  if found and not v_imputable then
    raise sqlstate 'FZ400' using constraint = 'renglones_cuenta_imputable',
      message = format('Renglón %s: la cuenta no es imputable en este libro.', new.orden);
  end if;
  return new;
end;
$$;

create trigger renglones_verificar_imputable before insert on public.renglones
  for each row execute function finperz_privado.verificar_cuenta_imputable();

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
        and (padre.cantidad_hijas > 1 or padre.codigo not in ('1.2.01', '1.2.05'));
    if not found and old.padre_id is not null then
      raise sqlstate 'FZ409' using message = 'La agrupadora de cobros necesita conservar al menos una subcuenta.';
    end if;
  end if;
  return null;
end;
$$;

create function finperz_privado.verificar_moneda_al_agrupar()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.imputable and (old.moneda <> 'ARS' or
    (select moneda_base from public.libros where id = old.libro_id) <> 'ARS') then
    raise sqlstate 'FZ409' using message = 'Por ahora solo se pueden convertir en agrupadoras las cuentas en ARS.';
  end if;
  return new;
end;
$$;

create trigger cuentas_moneda_al_agrupar before update of cantidad_hijas on public.cuentas
  for each row when (old.cantidad_hijas = 0 and new.cantidad_hijas > 0)
  execute function finperz_privado.verificar_moneda_al_agrupar();

create function finperz_privado.exigir_saldo_propio_cero()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.cuentas where id = new.id and cantidad_hijas > 0)
    and (select coalesce(sum(debe) - sum(haber), 0) from public.renglones where cuenta_id = new.id) <> 0 then
    raise check_violation using constraint = 'cuentas_saldo_propio_cero',
      message = 'La cuenta tiene saldo; reclasificalo a las subcuentas en la misma operación.';
  end if;
  return null;
end;
$$;

create constraint trigger cuentas_saldo_propio_cero after update of cantidad_hijas on public.cuentas
  deferrable initially deferred for each row when (old.cantidad_hijas = 0 and new.cantidad_hijas > 0)
  execute function finperz_privado.exigir_saldo_propio_cero();

alter table public.asientos drop constraint asientos_tipo_check,
  add constraint asientos_tipo_check check (tipo in ('apertura', 'manual', 'reversa', 'automatico', 'reclasificacion'));

create function finperz_privado.proteger_reclasificacion()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.revierte_a is not null and exists (
    select 1 from public.asientos where id = new.revierte_a and tipo = 'reclasificacion'
  ) then
    raise sqlstate 'FZ409' using message = 'La reclasificación no se revierte. Corregí el reparto con un asiento entre subcuentas.';
  end if;
  return new;
end;
$$;

create trigger asientos_reclasificacion_sin_reversa before insert on public.asientos
  for each row execute function finperz_privado.proteger_reclasificacion();

-- Los códigos se asignan por canal, de forma independiente del orden de las respuestas.
create function finperz_privado.catalogo_cuentas_cobro()
returns table (canal text, codigo text, nombre text, padre text)
language sql immutable set search_path = '' as $$
  values
    ('payway', '1.2.01.01', 'Payway a acreditar', '1.2.01'),
    ('getnet', '1.2.01.02', 'Getnet a acreditar', '1.2.01'),
    ('nave', '1.2.01.03', 'Nave a acreditar', '1.2.01'),
    ('mercado_pago_delivery', '1.2.05.01', 'Mercado Pago Delivery a acreditar', '1.2.05'),
    ('pedidosya', '1.2.05.02', 'PedidosYa a acreditar', '1.2.05'),
    ('rappi', '1.2.05.03', 'Rappi a acreditar', '1.2.05'),
    ('uber_eats', '1.2.05.04', 'Uber Eats a acreditar', '1.2.05')
$$;

create function finperz_privado.asegurar_cuenta_cobro(p_libro uuid, p_codigo text, p_nombre text, p_padre text)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_padre public.cuentas;
  v_cuenta public.cuentas;
begin
  select * into v_padre from public.cuentas where libro_id = p_libro and codigo = p_padre;
  if not found then
    raise sqlstate 'FZ409' using message = format('Falta el rubro %s en el plan del libro.', p_padre);
  end if;

  select * into v_cuenta from public.cuentas where libro_id = p_libro and codigo = p_codigo;
  if found then
    if v_cuenta.padre_id is distinct from v_padre.id or not v_cuenta.activa or v_cuenta.naturaleza <> 'deudora'
      or (p_codigo <> '1.2.05' and (not v_cuenta.imputable or v_cuenta.moneda <> 'ARS')) then
      raise sqlstate 'FZ409' using message = format('Revisá la cuenta %s del plan antes de usarla en el mapa.', p_codigo);
    end if;
    return v_cuenta.id;
  end if;
  insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
  values (p_libro, v_padre.id, p_codigo, p_nombre, v_padre.tipo, 'deudora', 'ARS') returning id into v_cuenta.id;
  return v_cuenta.id;
end;
$$;

-- Backfill de las dos hojas del modelo en libros que ya tienen esos rubros. No cambia
-- los códigos, los IDs ni los movimientos de cuentas que ya existan.
insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
select c.libro_id, c.id, modelo.codigo, modelo.nombre, c.tipo, 'deudora', 'ARS'
from public.cuentas c join (values
  ('1.2', 'activo', '1.2.07', 'Retenciones de IVA y Ganancias a recuperar'),
  ('5.5', 'egreso', '5.5.04', 'Costo financiero de ventas con tarjeta')
) as modelo(padre, tipo, codigo, nombre) on c.codigo = modelo.padre and c.tipo = modelo.tipo
where not c.imputable
  and not exists (select 1 from public.cuentas x where x.libro_id = c.libro_id and x.codigo = modelo.codigo);

create function finperz_privado.convertir_en_agrupadora(p_cuenta uuid, p_fecha date, p_motivo text, p_subcuentas jsonb)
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
  if v_cuenta.codigo <> '1.2.01' or not v_cuenta.imputable or not v_cuenta.activa then
    raise sqlstate 'FZ409' using message = 'Elegí una cuenta 1.2.01 activa que todavía sea imputable.';
  end if;
  if p_fecha is null or p_fecha < v_libro.fecha_arranque or length(btrim(coalesce(p_motivo, ''))) not between 1 and 300 then
    raise sqlstate 'FZ400' using message = 'Indicá una fecha desde el inicio del libro y el motivo de la reclasificación.';
  end if;
  perform finperz_privado.exigir_periodo_abierto(v_libro.id, p_fecha);

  if jsonb_typeof(p_subcuentas) is distinct from 'array' or jsonb_array_length(p_subcuentas) not between 1 and 3
    or exists (select 1 from jsonb_array_elements(p_subcuentas) x
      where coalesce(x->>'importe', '') !~ '^[0-9]{1,18}$') then
    raise sqlstate 'FZ400' using message = 'Indicá entre una y tres subcuentas, con los importes en centavos de ARS.';
  end if;
  select coalesce(sum(debe) - sum(haber), 0) into v_saldo from public.renglones where cuenta_id = p_cuenta;
  select sum((x->>'importe')::bigint) into v_total from jsonb_array_elements(p_subcuentas) x;
  if v_saldo < 0 then
    raise sqlstate 'FZ409' using message = 'El saldo de 1.2.01 es acreedor. La reclasificación de esta ficha requiere un saldo deudor o cero.';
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
    v_codigo := v_item.datos->>'codigo';
    select nombre into v_nombre from finperz_privado.catalogo_cuentas_cobro()
      where codigo = v_codigo and padre = '1.2.01';
    if not found or v_nombre is distinct from v_item.datos->>'nombre'
      or exists (select 1 from public.cuentas where libro_id = v_libro.id and codigo = v_codigo) then
      raise sqlstate 'FZ400' using message = format('Subcuenta %s: elegí un procesador del catálogo, sin repetirlo.', v_item.orden);
    end if;
    v_hija := finperz_privado.asegurar_cuenta_cobro(v_libro.id, v_codigo, v_nombre, '1.2.01');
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

create or replace function finperz_privado.cargar_plan_gastronomia(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_cuenta record;
  v_padre public.cuentas;
begin
  select sujeto_id into v_sujeto from public.libros
  where id = p_libro and public.es_dueno(sujeto_id) for update;
  if not found then raise insufficient_privilege; end if;
  if exists (select 1 from public.cuentas where libro_id = p_libro) then
    raise unique_violation using message = 'El libro ya tiene un plan de cuentas.';
  end if;

  for v_cuenta in
    select * from (values
      ('1', 'ACTIVO', null, 'activo', 'deudora', null),
      ('1.1', 'Disponibilidades', '1', null, null, null),
      ('1.1.01', 'Caja', '1.1', null, null, null),
      ('1.1.02', 'Banco – cuenta corriente (ejemplo)', '1.1', null, null, null),
      ('1.1.03', 'Billetera virtual (ejemplo)', '1.1', null, null, null),
      ('1.2', 'Créditos', '1', null, null, null),
      ('1.2.01', 'Tarjetas de débito y crédito a acreditar', '1.2', null, null, null),
      ('1.2.02', 'QR y billeteras a acreditar', '1.2', null, null, null),
      ('1.2.03', 'Adelantos al personal', '1.2', null, null, null),
      ('1.2.04', 'IIBB – retenciones y percepciones a recuperar (incluye SIRCREB)', '1.2', null, null, null),
      ('1.2.07', 'Retenciones de IVA y Ganancias a recuperar', '1.2', null, null, null),
      ('1.3', 'Bienes de cambio', '1', null, null, null),
      ('1.3.01', 'Mercaderías e insumos', '1.3', null, null, null),
      ('1.4', 'Bienes de uso', '1', null, null, null),
      ('1.4.01', 'Instalaciones y equipamiento', '1.4', null, null, null),
      ('1.4.02', 'Amortización acumulada', '1.4', null, 'acreedora', null),
      ('2', 'PASIVO', null, 'pasivo', 'acreedora', null),
      ('2.1', 'Deudas comerciales', '2', null, null, null),
      ('2.1.01', 'Proveedores', '2.1', null, null, null),
      ('2.1.02', 'Servicios y gastos devengados a pagar', '2.1', null, null, null),
      ('2.2', 'Tarjetas de crédito', '2', null, null, null),
      ('2.2.01', 'Tarjeta (ejemplo) – Titular A', '2.2', null, null, null),
      ('2.3', 'Remuneraciones y cargas sociales', '2', null, null, null),
      ('2.3.01', 'Sueldos y jornales a pagar', '2.3', null, null, null),
      ('2.3.02', 'Cargas sociales a pagar', '2.3', null, null, null),
      ('2.3.03', 'SAC a pagar (provisión)', '2.3', null, null, null),
      ('2.3.04', 'Vacaciones a pagar (provisión)', '2.3', null, null, null),
      ('2.4', 'Préstamos', '2', null, null, null),
      ('2.4.01', 'Préstamo en USD (ejemplo)', '2.4', null, null, 'USD'),
      ('2.4.02', 'Intereses a pagar', '2.4', null, null, null),
      ('2.5', 'Deudas fiscales', '2', null, null, null),
      ('2.5.01', 'Monotributo a pagar', '2.5', null, null, null),
      ('2.5.02', 'Tasa municipal a pagar', '2.5', null, null, null),
      ('2.6', 'Otras deudas', '2', null, null, null),
      ('2.6.01', 'Propinas a distribuir', '2.6', null, null, null),
      ('3', 'PATRIMONIO NETO', null, 'patrimonio', 'acreedora', null),
      ('3.1', 'Capital', '3', null, null, null),
      ('3.1.01', 'Capital del titular', '3.1', null, null, null),
      ('3.1.02', 'Cuenta particular del titular (retiros y aportes)', '3.1', null, null, null),
      ('3.2', 'Resultados', '3', null, null, null),
      ('3.2.01', 'Resultados acumulados', '3.2', null, null, null),
      ('3.2.02', 'Resultado del ejercicio', '3.2', null, null, null),
      ('4', 'INGRESOS', null, 'ingreso', 'acreedora', null),
      ('4.1', 'Ventas', '4', null, null, null),
      ('4.1.01', 'Ventas de salón', '4.1', null, null, null),
      ('4.1.02', 'Ventas por delivery y apps', '4.1', null, null, null),
      ('5', 'EGRESOS', null, 'egreso', 'deudora', null),
      ('5.1', 'Costo de ventas', '5', null, null, null),
      ('5.1.01', 'Costo de mercadería vendida', '5.1', null, null, null),
      ('5.2', 'Gastos de personal', '5', null, null, null),
      ('5.2.01', 'Sueldos y jornales', '5.2', null, null, null),
      ('5.2.02', 'Cargas sociales', '5.2', null, null, null),
      ('5.2.03', 'SAC y vacaciones', '5.2', null, null, null),
      ('5.2.04', 'Personal eventual', '5.2', null, null, null),
      ('5.3', 'Gastos de funcionamiento', '5', null, null, null),
      ('5.3.01', 'Alquiler', '5.3', null, null, null),
      ('5.3.02', 'Energía eléctrica', '5.3', null, null, null),
      ('5.3.03', 'Gas, agua e internet', '5.3', null, null, null),
      ('5.3.04', 'Mantenimiento y limpieza', '5.3', null, null, null),
      ('5.3.05', 'Comisiones de tarjetas, QR y apps', '5.3', null, null, null),
      ('5.3.06', 'Gastos bancarios e impuesto a débitos y créditos', '5.3', null, null, null),
      ('5.3.07', 'Gastos varios', '5.3', null, null, null),
      ('5.3.08', 'Amortizaciones', '5.3', null, null, null),
      ('5.4', 'Impuestos', '5', null, null, null),
      ('5.4.01', 'Monotributo – componente impositivo', '5.4', null, null, null),
      ('5.4.02', 'Monotributo – aportes del titular', '5.4', null, null, null),
      ('5.4.03', 'IIBB – régimen simplificado', '5.4', null, null, null),
      ('5.4.04', 'Tasa municipal', '5.4', null, null, null),
      ('5.5', 'Resultados financieros', '5', null, null, null),
      ('5.5.01', 'Intereses de préstamos', '5.5', null, null, null),
      ('5.5.02', 'Intereses y cargos de tarjetas', '5.5', null, null, null),
      ('5.5.03', 'Diferencia de cambio', '5.5', null, null, null),
      ('5.5.04', 'Costo financiero de ventas con tarjeta', '5.5', null, null, null),
      ('5.6', 'Otros resultados', '5', null, null, null),
      ('5.6.01', 'Diferencias de caja', '5.6', null, null, null),
      ('5.6.02', 'Diferencias de redondeo', '5.6', null, null, null)
    ) as modelo(codigo, nombre, padre, tipo, naturaleza, moneda)
    order by codigo
  loop
    select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_cuenta.padre;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
    values (p_libro, v_padre.id, v_cuenta.codigo, v_cuenta.nombre,
      coalesce(v_cuenta.tipo, v_padre.tipo), coalesce(v_cuenta.naturaleza, v_padre.naturaleza),
      case when v_padre.id is not null then coalesce(v_cuenta.moneda, 'ARS') end);
  end loop;

  perform finperz_privado.auditar(v_sujeto, 'cargar_plan_gastronomia', jsonb_build_object('libro_id', p_libro));
end;
$$;

-- Cada flecha guarda el mismo control que lee el tablero, con la fuente y el recorrido futuros.
create table public.mapas_cobro (
  libro_id uuid primary key references public.libros,
  caminos jsonb not null check (jsonb_typeof(caminos) = 'array')
);
alter table public.mapas_cobro enable row level security;
revoke all on public.mapas_cobro from public, anon, authenticated, service_role;
grant select on public.mapas_cobro to authenticated;
create policy mapas_cobro_visibles on public.mapas_cobro for select to authenticated
  using (exists (select 1 from public.libros l where l.id = mapas_cobro.libro_id));

create function finperz_privado.invalidar_mapa_cobro()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  delete from public.mapas_cobro where libro_id in (select id from public.libros where sujeto_id = new.sujeto_id);
  return null;
end;
$$;

create trigger estructuras_invalidar_mapa after update of estructura on public.estructuras_negocio
  for each row when (old.estructura is distinct from new.estructura)
  execute function finperz_privado.invalidar_mapa_cobro();

create function finperz_privado.nodo_cobro(p_nombre text, p_cuenta text default null)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('nombre', p_nombre, 'cuenta_codigo', p_cuenta)
$$;

create function finperz_privado.control_cobro(p_titulo text, p_recorrido text, variadic p_fuentes text[])
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('titulo', p_titulo, 'recorrido', p_recorrido, 'fuentes', to_jsonb(p_fuentes), 'estado', 'pendiente')
$$;

create function finperz_privado.camino_cobro(p_canal text, p_nombre text, p_nodos jsonb, p_controles jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object('canal', p_canal, 'nombre', p_nombre, 'nodos', p_nodos, 'flechas', coalesce((
    select jsonb_agg(c.control || jsonb_build_object('id', p_canal || ':' || c.orden, 'desde', c.orden - 1, 'hasta', c.orden)
      order by c.orden)
    from jsonb_array_elements(p_controles) with ordinality as c(control, orden)
  ), '[]'::jsonb))
$$;

create function finperz_privado.guardar_mapa_cobro(p_libro uuid, p_destinos jsonb)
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
  v_billetera jsonb := finperz_privado.nodo_cobro('Mercado Pago disponible', '1.1.03');
  v_acreditar jsonb;
  v_liquidacion jsonb := finperz_privado.nodo_cobro('Liquidación');
  v_nodos jsonb;
  v_controles jsonb;
  v_caminos jsonb := '[]';
  v_titulo text;
  v_cuenta record;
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
  if exists (
    select 1 from finperz_privado.catalogo_cuentas_cobro() c where c.padre = '1.2.05' and c.canal = any(v_canales)
  ) then
    perform finperz_privado.asegurar_cuenta_cobro(p_libro, '1.2.05', 'Apps de delivery a acreditar', '1.2');
  end if;
  if v_cobros ?| array['payway', 'getnet', 'nave'] and exists (
    select 1 from public.cuentas c join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_libro and c.codigo = '1.2.01' group by c.id having sum(r.debe) <> sum(r.haber)
  ) then
    raise sqlstate 'FZ409' using message = '1.2.01 tiene saldo. Repartilo con convertir_en_agrupadora antes de armar el mapa.';
  end if;
  for v_cuenta in select * from finperz_privado.catalogo_cuentas_cobro() c where c.canal = any(v_canales) order by c.codigo loop
    perform finperz_privado.asegurar_cuenta_cobro(p_libro, v_cuenta.codigo, v_cuenta.nombre, v_cuenta.padre);
  end loop;

  foreach v_canal in array v_canales loop
    v_banco := coalesce(p_destinos->>v_canal, v_bancos->>0);
    v_nodo_banco := finperz_privado.nodo_cobro(coalesce(v_banco, 'Banco por definir'),
      case when v_banco is not null and v_banco = v_bancos->>0 then '1.1.02' end);
    if v_canal = 'efectivo' then
      v_titulo := 'Efectivo';
      v_nodos := jsonb_build_array(v_venta, finperz_privado.nodo_cobro('Caja', '1.1.01'), v_nodo_banco);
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
      v_nodos := jsonb_build_array(v_venta, finperz_privado.nodo_cobro('QR y Point a acreditar', '1.2.02'), v_billetera, v_nodo_banco);
      v_controles := jsonb_build_array(
        finperz_privado.control_cobro('Cobros con punto de venta contra el reporte de Mercado Pago', 'R2', v_fuente, 'reporte_mercado_pago'),
        finperz_privado.control_cobro('Liberaciones contra el saldo disponible de la billetera', 'R2', 'reporte_mercado_pago', 'saldo_disponible_mp'),
        finperz_privado.control_cobro('Retiros de la billetera contra el extracto del banco', 'R2', 'reporte_mercado_pago', 'extracto_bancario'));
    else
      select * into strict v_cuenta from finperz_privado.catalogo_cuentas_cobro() where canal = v_canal;
      v_titulo := replace(v_cuenta.nombre, ' a acreditar', '');
      v_acreditar := finperz_privado.nodo_cobro(v_cuenta.nombre, v_cuenta.codigo);
      if v_cuenta.padre = '1.2.01' then
        v_nodos := jsonb_build_array(v_venta, v_acreditar, v_liquidacion, v_nodo_banco);
        v_controles := jsonb_build_array(
          finperz_privado.control_cobro('Ventas contra lotes del procesador, día por día', 'R2', v_fuente, 'lotes_' || v_canal),
          finperz_privado.control_cobro('Cuadre de la liquidación y tope de arancel', 'R2', 'liquidacion_' || v_canal),
          finperz_privado.control_cobro('Neto del procesador contra lo acreditado en el banco', 'R2', 'liquidacion_' || v_canal, 'extracto_bancario'));
      else
        v_nodos := jsonb_build_array(finperz_privado.nodo_cobro('Venta en ' || v_titulo, '4.1.02'), v_acreditar, v_liquidacion,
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
    v_nodos := jsonb_build_array(finperz_privado.nodo_cobro(v_mixta.nombre), finperz_privado.nodo_cobro('Negocio o cuenta particular', '3.1.02'));
    v_controles := jsonb_build_array(finperz_privado.control_cobro('Todos los movimientos clasificados', 'R2', 'bandeja_uso_mixto'));
    v_caminos := v_caminos || jsonb_build_array(finperz_privado.camino_cobro('uso_mixto_' || v_mixta.orden, v_mixta.nombre, v_nodos, v_controles));
  end loop;

  insert into public.mapas_cobro (libro_id, caminos) values (p_libro, v_caminos)
    on conflict (libro_id) do update set caminos = excluded.caminos;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'guardar_mapa_cobro', jsonb_build_object('libro_id', p_libro));
  return jsonb_build_object('libro_id', p_libro, 'caminos', v_caminos);
end;
$$;

-- Los créditos del reporte inventado entran a la bandeja existente. El origen de la
-- billetera es común. Una señal inequívoca limita la contrapartida a su canal.
alter table public.importaciones drop constraint importaciones_formato_check,
  add constraint importaciones_formato_check check (formato in ('csv_generico', 'mercado_pago_r0'));
alter table public.propuestas
  add column operacion_mp text check (length(btrim(operacion_mp)) between 1 and 120),
  add column canal_mp text check (canal_mp in ('qr_point', 'delivery')),
  add constraint propuestas_canal_mp_con_operacion check (canal_mp is null or operacion_mp is not null);
create unique index propuestas_operacion_mp_unica on public.propuestas (libro_id, operacion_mp) where operacion_mp is not null;

create function finperz_privado.cuenta_por_canal_mp(p_canal text)
returns text language sql immutable set search_path = '' as $$
  select case p_canal when 'qr_point' then '1.2.02' when 'delivery' then (
    select codigo from finperz_privado.catalogo_cuentas_cobro() where canal = 'mercado_pago_delivery'
  ) end
$$;

create function finperz_privado.verificar_contrapartida_mp()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_codigo text;
begin
  if tg_op = 'UPDATE' and old.operacion_mp is not null and (old.operacion_mp, old.canal_mp) is distinct from (new.operacion_mp, new.canal_mp) then
    raise sqlstate 'FZ409' using message = 'El origen informado por Mercado Pago se conserva.';
  end if;
  if new.operacion_mp is null or new.contrapartida_id is null then return new; end if;
  select codigo into v_codigo from public.cuentas where id = new.contrapartida_id and libro_id = new.libro_id;
  if v_codigo is null or
    (new.canal_mp is not null and v_codigo <> finperz_privado.cuenta_por_canal_mp(new.canal_mp)) or
    (new.canal_mp is null and v_codigo not in (
      finperz_privado.cuenta_por_canal_mp('qr_point'), finperz_privado.cuenta_por_canal_mp('delivery'))) then
    raise sqlstate 'FZ409' using message = 'El crédito de Mercado Pago solo cancela una cuenta a acreditar de su origen.';
  end if;
  return new;
end;
$$;

create trigger propuestas_contrapartida_mp before insert or update of contrapartida_id, operacion_mp, canal_mp
  on public.propuestas for each row execute function finperz_privado.verificar_contrapartida_mp();

create function finperz_privado.importar_creditos_mp(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_billetera uuid;
  v_fila record;
  v_contrapartida uuid;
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
  select id into v_billetera from public.cuentas where libro_id = p_libro and codigo = '1.1.03';
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_billetera) then
    raise sqlstate 'FZ409' using message = 'El libro necesita la billetera 1.1.03 activa e imputable.';
  end if;
  if v_cantidad is null or v_cantidad not between 1 and 5000 then
    raise sqlstate 'FZ400' using message = 'El reporte tiene que traer entre 1 y 5000 créditos.';
  end if;

  select * into v_contexto from finperz_privado.contexto_actor();
  insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
  values (p_libro, 'mercado_pago_r0', p_datos->>'huella', btrim(p_datos->>'nombre_archivo'), v_billetera, v_cantidad,
    auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
  on conflict (libro_id, formato, huella) do nothing returning id into v_id;
  v_repetida := v_id is null;
  if v_repetida then
    select id, filas into strict v_id, v_cantidad from public.importaciones
    where libro_id = p_libro and formato = 'mercado_pago_r0' and huella = p_datos->>'huella';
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
      if v_canal is not null then
        select id into v_contrapartida from public.cuentas
          where libro_id = p_libro and codigo = finperz_privado.cuenta_por_canal_mp(v_canal);
        if not finperz_privado.cuenta_para_propuestas(v_libro, v_contrapartida) then
          raise sqlstate 'FZ409' using message = format('Línea %s: falta configurar la cuenta %s en el mapa del libro.',
            v_fila.linea, finperz_privado.cuenta_por_canal_mp(v_canal));
        end if;
      end if;
      insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
        cuenta_origen_id, contrapartida_id, operacion_mp, canal_mp)
      values (p_libro, v_id, v_fila.linea, v_fila.fecha, 'Crédito Mercado Pago ' || btrim(v_fila.operacion_id),
        'entrada', v_fila.importe::bigint, v_billetera, v_contrapartida, btrim(v_fila.operacion_id), v_canal);
    end loop;
    perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_creditos_mp', jsonb_build_object(
      'libro_id', p_libro, 'importacion_id', v_id, 'filas', v_cantidad));
  end if;
  select count(*) into v_clasificadas from public.propuestas where importacion_id = v_id and canal_mp is not null;
  return jsonb_build_object('id', v_id, 'propuestas', v_cantidad, 'clasificadas', v_clasificadas, 'repetida', v_repetida);
end;
$$;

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
            then 'Guardamos que sos responsable inscripto. El modelo para liquidar IVA todavía no está disponible.' else aviso end order by orden)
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
    when 'guardar_estructura' then
      respuesta := finperz_privado.guardar_estructura(v_sujeto, p_datos);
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

revoke all on function
  finperz_privado.verificar_cuenta_imputable(),
  finperz_privado.verificar_moneda_al_agrupar(),
  finperz_privado.exigir_saldo_propio_cero(),
  finperz_privado.proteger_reclasificacion(),
  finperz_privado.catalogo_cuentas_cobro(),
  finperz_privado.asegurar_cuenta_cobro(uuid, text, text, text),
  finperz_privado.convertir_en_agrupadora(uuid, date, text, jsonb),
  finperz_privado.invalidar_mapa_cobro(),
  finperz_privado.nodo_cobro(text, text),
  finperz_privado.control_cobro(text, text, text[]),
  finperz_privado.camino_cobro(text, text, jsonb, jsonb),
  finperz_privado.guardar_mapa_cobro(uuid, jsonb),
  finperz_privado.cuenta_por_canal_mp(text),
  finperz_privado.verificar_contrapartida_mp(),
  finperz_privado.importar_creditos_mp(uuid, jsonb)
from public, anon, authenticated, service_role, finperz_mcp;

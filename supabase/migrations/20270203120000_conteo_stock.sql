-- #474 · Conteo de stock de fin de mes, en pesos y por cuenta. Costo = lo que había + lo comprado − lo que quedó.
-- Las compras ya están en el gasto: el asiento de ajuste lleva solo la diferencia de stock.

alter table public.asientos drop constraint asientos_tipo_check, add constraint asientos_tipo_check check (tipo in (
  'apertura', 'manual', 'reversa', 'automatico', 'reclasificacion', 'complemento_apertura', 'ajuste_stock'));

-- 1. Un renglón por cuenta contada. Al corregir se agrega otro y el anterior queda como historia.
create table public.conteos_stock (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  mes date not null check (extract(day from mes) = 1),
  cuenta_compras_id uuid not null,
  cuenta_stock_id uuid not null,
  inicial bigint not null,
  compras bigint not null,
  final bigint not null check (final >= 0),
  costo bigint not null generated always as (inicial + compras - final) stored check (costo >= 0),
  asiento_ajuste_id uuid,
  criterio_valuacion text,
  detalle jsonb,
  registrado_por uuid not null references public.usuarios,
  registrado_en timestamptz not null default now(),
  reemplazado_en timestamptz,
  foreign key (libro_id, cuenta_compras_id) references public.cuentas (libro_id, id),
  foreign key (libro_id, cuenta_stock_id) references public.cuentas (libro_id, id),
  foreign key (libro_id, asiento_ajuste_id) references public.asientos (libro_id, id)
);
create unique index conteos_stock_vigente on public.conteos_stock (libro_id, mes, cuenta_compras_id) where reemplazado_en is null;
create unique index conteos_stock_ajuste_vigente on public.conteos_stock (asiento_ajuste_id) where reemplazado_en is null;
create trigger conteos_stock_no_borrar before delete on public.conteos_stock
  for each row execute function finperz_privado.rechazar_cambio_registro();
create trigger conteos_stock_inmutables_truncate before truncate on public.conteos_stock
  for each statement execute function finperz_privado.rechazar_vaciado();
alter table public.conteos_stock enable row level security;
revoke all on public.conteos_stock from public, anon, authenticated, service_role;
grant select on public.conteos_stock to authenticated;
create policy conteos_stock_visibles on public.conteos_stock for select to authenticated
  using (libro_id = any ((select public.libros_visibles_ids())::uuid[]));

-- 2. El mes por cuenta de stock, siempre desde el mayor.
--    Había: el saldo al empezar, la apertura y los pasajes entre cuentas de stock (el traspaso inicial de un par nuevo).
--    Comprado: lo demás del mes en Compras y lo cargado directo en Stock.
--    Un ajuste o su reversa pasa de una a la otra: en la suma de las dos da cero y nunca es una compra.
create function finperz_privado.stock_del_mes(p_libro uuid, p_mes date) returns table (
  cuenta_compras_id uuid, cuenta_stock_id uuid, codigo text, nombre text, contable boolean,
  inicial numeric, compras numeric, saldo numeric, conteo public.conteos_stock, situacion text)
language sql stable set search_path = '' as $$
  with stock as (
    select s.* from public.cuentas s where s.libro_id = p_libro and s.imputable and finperz_privado.es_cuenta_stock(s.id)
  )
  select c.id, s.id, s.codigo, finperz_privado.nombre_sin_prefijo(s.nombre),
    c.id is not null and ((c.activa and s.activa) or k.id is not null or exists (select 1 from public.periodos z
      where z.libro_id = p_libro and z.mes = p_mes and z.aprobado_por is not null)),
    m.inicial, m.compras, m.saldo, k,
    case when k.id is null then 'falta'
      when (k.inicial, k.compras, k.final) is distinct from (m.inicial, m.compras, m.saldo) then 'revisar'
      -- Contado antes del último día: falta lo que se usó hasta fin de mes.
      when (k.registrado_en at time zone 'America/Argentina/Buenos_Aires')::date < (p_mes + interval '1 month')::date - 1 then 'revisar' else 'contado' end
  from stock s
  left join public.pares_stock p on p.cuenta_stock_id = s.id
  left join public.cuentas c on c.id = p.cuenta_compras_id
  left join public.conteos_stock k on k.libro_id = p_libro and k.mes = p_mes and k.cuenta_compras_id = c.id and k.reemplazado_en is null
  cross join lateral (
    select coalesce(sum(x.importe) filter (where x.es_stock and (x.fecha < p_mes or x.ya_estaba)), 0) as inicial,
      coalesce(sum(x.importe) filter (where x.fecha >= p_mes and not (x.es_stock and x.ya_estaba)), 0) as compras,
      coalesce(sum(x.importe) filter (where x.es_stock), 0) as saldo, count(*) filter (where x.es_stock) as movimientos
    from (
      select r.debe - r.haber as importe, r.cuenta_id = s.id as es_stock, a.fecha,
        coalesce(o.tipo, a.tipo) in ('apertura', 'complemento_apertura') or not exists (select 1 from public.renglones otro
          where otro.asiento_id = a.id and otro.cuenta_id not in (select id from stock)) as ya_estaba
      from public.renglones r join public.asientos a on a.id = r.asiento_id left join public.asientos o on o.id = a.revierte_a
      where r.cuenta_id in (s.id, c.id) and a.fecha < p_mes + interval '1 month' and (r.cuenta_id = s.id or a.fecha >= p_mes)
    ) x
  ) m
  -- Un par nuevo vale desde el mes en que se creó, salvo que ya tuviera stock cargado. El general vale siempre.
  where (m.inicial <> 0 or m.compras <> 0 or m.saldo <> 0)
    and (c.id is null or c.rol = 'cmv' or m.movimientos > 0
      or date_trunc('month', p.creado_en at time zone 'America/Argentina/Buenos_Aires')::date <= p_mes);
$$;

create function finperz_privado.resumen_stock_mes(p_libro uuid, p_mes date) returns jsonb
language sql stable set search_path = '' as $$
  with d as (select * from finperz_privado.stock_del_mes(p_libro, p_mes)),
  t as (select * from d where contable)
  select jsonb_build_object('mes', to_char(p_mes, 'YYYY-MM'),
    -- Lo que la persona tenía a la vista: si algo cambia mientras cuenta, el conteo no entra.
    'huella', (select encode(sha256(convert_to(coalesce(string_agg(concat_ws('|', cuenta_stock_id, inicial, compras, saldo, (conteo).id),
      ',' order by cuenta_stock_id), ''), 'UTF8')), 'hex') from t),
    'cuentas', coalesce((select jsonb_agg(jsonb_build_object('cuenta_compras_id', cuenta_compras_id, 'cuenta_stock_id', cuenta_stock_id,
      'codigo', codigo, 'nombre', nombre, 'inicial_centavos', inicial::text, 'compras_centavos', compras::text,
      'contado_centavos', (conteo).final::text, 'costo_centavos', case when situacion = 'contado' then (conteo).costo::text end,
      'situacion', situacion, 'asiento_ajuste_id', (conteo).asiento_ajuste_id) order by codigo) from t), '[]'),
    -- El costo del mes se informa recién cuando todas las cuentas están contadas y al día.
    'total', (select jsonb_build_object('inicial_centavos', coalesce(sum(inicial), 0)::text, 'compras_centavos', coalesce(sum(compras), 0)::text,
      'contado_centavos', case when bool_and((conteo).id is not null) then sum((conteo).final)::text end,
      'costo_centavos', case when bool_and(situacion = 'contado') then sum((conteo).costo)::text end) from t),
    -- Sin una cuenta de compras activa no hay contra qué ajustar: se avisa y no se cuenta.
    'sin_contar', coalesce((select jsonb_agg(jsonb_build_object('cuenta_stock_id', cuenta_stock_id, 'codigo', codigo, 'nombre', nombre,
      'saldo_centavos', saldo::text, 'motivo', case when cuenta_compras_id is null then 'sin_cuenta_de_compras' else 'cuenta_desactivada' end)
      order by codigo) from d where not contable), '[]'));
$$;

create function finperz_privado.exigir_mes_stock(p_libro public.libros, p_mes date) returns void
language plpgsql stable set search_path = '' as $$
begin
  if p_mes is null or extract(day from p_mes) <> 1 or p_mes < date_trunc('month', p_libro.fecha_arranque::timestamp)::date
    or p_mes > finperz_privado.hoy_en_argentina() then
    raise sqlstate 'FZ400' using message = 'mes: elegí un mes desde el inicio del libro hasta el actual.';
  end if;
end;
$$;

create function public.consultar_stock_mes(p_libro uuid, p_mes date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_libro public.libros;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_mes_stock(v_libro, p_mes);
  return finperz_privado.resumen_stock_mes(p_libro, p_mes);
end;
$$;

-- 3. Registrar o corregir. Bloquea el libro y después las cuentas, en orden; el cierre y los asientos toman el mismo libro.
create function finperz_privado.libro_para_conteo(p_libro uuid) returns public.libros
language plpgsql set search_path = '' as $$
declare v_libro public.libros;
begin
  if (select actor_tipo <> 'persona' or canal not in ('app', 'api') from finperz_privado.contexto_actor())
    or auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege using constraint = 'conteo_stock_solo_persona', message = 'El conteo de stock lo registra una persona.';
  end if;
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  if not public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas') then raise insufficient_privilege; end if;
  return v_libro;
end;
$$;

create function finperz_privado.registrar_conteo_stock(p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_libro public.libros := finperz_privado.libro_para_conteo((p_datos->>'libro_id')::uuid);
  v_mes date := (p_datos->>'mes')::date;
  v_fin date := (v_mes + interval '1 month')::date - 1;
  v_conteos jsonb := p_datos->'conteos';
  v_actor record; v_fila record; v_final text; v_dif bigint; v_asiento uuid; v_vistas integer := 0; v_igual boolean;
begin
  perform finperz_privado.exigir_mes_stock(v_libro, v_mes);
  perform finperz_privado.exigir_periodo_abierto(v_libro.id, v_mes);
  perform 1 from public.cuentas c where c.id in (select unnest(array[p.cuenta_compras_id, p.cuenta_stock_id])
    from public.pares_stock p where p.libro_id = v_libro.id) order by c.id for no key update;
  if finperz_privado.resumen_stock_mes(v_libro.id, v_mes)->>'huella' is distinct from p_datos->>'huella' then
    raise sqlstate 'FZ409' using constraint = 'conteo_stock_cambio',
      message = 'Las compras o el stock cambiaron mientras contabas. Actualizá la lista y revisá el conteo.';
  end if;
  select * into v_actor from finperz_privado.contexto_actor();

  for v_fila in select * from finperz_privado.stock_del_mes(v_libro.id, v_mes) where contable order by codigo loop
    v_vistas := v_vistas + 1;
    select e->>'contado' into v_final from jsonb_array_elements(v_conteos) e where (e->>'cuenta_compras_id')::uuid = v_fila.cuenta_compras_id;
    if v_final is null or v_final !~ '^[0-9]{1,18}$' then
      raise sqlstate 'FZ400' using constraint = 'conteo_stock_incompleto',
        message = format('conteos: indicá en centavos cuánto quedó en %s. Si no quedó nada, poné 0.', v_fila.nombre);
    end if;
    if v_fila.inicial + v_fila.compras < 0 then
      raise sqlstate 'FZ409' using constraint = 'conteo_stock_negativo',
        message = format('En %s se devolvió más que lo que había más lo comprado. Revisá esa devolución antes de contar.', v_fila.nombre);
    end if;
    if v_final::numeric > v_fila.inicial + v_fila.compras then
      raise sqlstate 'FZ409' using constraint = 'conteo_stock_de_mas',
        message = format('En %s quedó más que lo que había más lo comprado. Revisá el conteo o faltan compras.', v_fila.nombre);
    end if;
    -- Los mismos importes: no hay nada que hacer, salvo dejar en orden un conteo anticipado, que conserva su ajuste.
    v_igual := v_final::numeric = v_fila.saldo and ((v_fila.conteo).inicial, (v_fila.conteo).compras, (v_fila.conteo).final)
      is not distinct from (v_fila.inicial, v_fila.compras, v_fila.saldo);
    continue when v_igual and (v_fila.situacion = 'contado' or finperz_privado.hoy_en_argentina() < v_fin);

    if not v_igual and exists (select 1 from public.asientos a where a.id = (v_fila.conteo).asiento_ajuste_id
      and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)) then
      perform finperz_privado.revertir_asiento((v_fila.conteo).asiento_ajuste_id, v_fin,
        format('Se corrige el conteo de stock de %s', v_fila.nombre), v_actor.actor_tipo, v_actor.canal);
    end if;
    select v_final::bigint - coalesce(sum(r.debe) - sum(r.haber), 0) into v_dif
      from public.renglones r join public.asientos a on a.id = r.asiento_id where r.cuenta_id = v_fila.cuenta_stock_id and a.fecha <= v_fin;
    v_asiento := case when v_igual then (v_fila.conteo).asiento_ajuste_id end;
    if v_dif <> 0 then
      insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      values (v_libro.id, v_fin, 'ajuste_stock', format('Ajuste por conteo de stock: %s', v_fila.nombre), auth.uid(), v_actor.actor_tipo, v_actor.canal)
      returning id into v_asiento;
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda) values
        (v_asiento, 1, case when v_dif > 0 then v_fila.cuenta_stock_id else v_fila.cuenta_compras_id end, abs(v_dif), 0, 'ARS'),
        (v_asiento, 2, case when v_dif > 0 then v_fila.cuenta_compras_id else v_fila.cuenta_stock_id end, 0, abs(v_dif), 'ARS');
    end if;
    update public.conteos_stock set reemplazado_en = now() where id = (v_fila.conteo).id;
    insert into public.conteos_stock (libro_id, mes, cuenta_compras_id, cuenta_stock_id, inicial, compras, final, asiento_ajuste_id, criterio_valuacion, registrado_por)
    values (v_libro.id, v_mes, v_fila.cuenta_compras_id, v_fila.cuenta_stock_id, v_fila.inicial::bigint, v_fila.compras::bigint, v_final::bigint, v_asiento,
      (select i.criterio_valuacion from public.stock_inicial i where i.libro_id = v_libro.id), auth.uid());
    perform finperz_privado.auditar(v_libro.sujeto_id, 'registrar_conteo_stock', jsonb_build_object('libro_id', v_libro.id, 'mes', v_mes,
      'cuenta_compras_id', v_fila.cuenta_compras_id, 'inicial', v_fila.inicial::text, 'compras', v_fila.compras::text, 'final', v_final,
      'asiento_ajuste_id', v_asiento, 'reemplaza_a', (v_fila.conteo).id));
  end loop;
  if v_vistas = 0 or jsonb_array_length(v_conteos) <> v_vistas then
    raise sqlstate 'FZ400' using constraint = 'conteo_stock_cuenta_ajena',
      message = 'conteos: mandá una vez cada cuenta de la lista del mes, y ninguna otra.';
  end if;
  return finperz_privado.resumen_stock_mes(v_libro.id, v_mes);
end;
$$;

-- 4. Control del cierre: avisa, nunca frena. Los controles que frenan son los de siempre.
create function finperz_privado.control_stock(p_libro uuid, p_mes date) returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object('estado', case when bool_and(contable and situacion = 'contado') is not false then 'ok' else 'advertencia' end,
    'falta_contar', coalesce(jsonb_agg(nombre order by codigo) filter (where contable and situacion = 'falta'), '[]'),
    'revisar', coalesce(jsonb_agg(nombre order by codigo) filter (where contable and situacion = 'revisar'), '[]'),
    'sin_cuenta_de_compras', coalesce(jsonb_agg(nombre order by codigo) filter (where not contable), '[]'))
  from finperz_privado.stock_del_mes(p_libro, p_mes);
$$;

-- 5. Agregados a funciones que ya existen, cada uno junto a un texto que tiene que estar una sola vez.
do $parche$
declare
  v_def text; v_firma text; v_ancla text; v_agregado text; v_funcion regprocedure;
begin
  for v_firma, v_ancla, v_agregado in values
    ('public.ejecutar_comando(uuid,text,jsonb)', $q$    when 'reactivar_cuenta' then$q$,
      $q$    when 'registrar_conteo_stock' then respuesta := finperz_privado.registrar_conteo_stock(p_datos);
$q$),
    -- Repetir una clave devuelve lo guardado solo si la persona todavía puede asentar.
    ('public.ejecutar_comando(uuid,text,jsonb)', $q$    if p_operacion = 'confirmar_introduccion' then$q$,
      $q$    if p_operacion = 'registrar_conteo_stock' then
      perform finperz_privado.libro_para_conteo((p_datos->>'libro_id')::uuid);
    end if;
$q$),
    ('finperz_privado.control_cierre_fudo(uuid,date,text)', $q$    else raise invalid_parameter_value;$q$,
      $q$    when 'stock' then
      return finperz_privado.control_stock(p_libro, p_mes);
$q$),
    -- Llevar stock después de contar: el ajuste del mes no achica lo que había; el conteo queda para revisar.
    ('finperz_privado.abrir_stock(public.libros,uuid,text,text)', $q$
      into v_habia, v_hay$q$,
      $q$ - coalesce(sum(r.debe - r.haber) filter (where r.asiento_id in (select x.id from public.asientos x
          left join public.asientos o on o.id = x.revierte_a
          where x.libro_id = p_libro.id and x.fecha >= v_fecha and coalesce(o.tipo, x.tipo) = 'ajuste_stock')), 0)$q$),
    -- Si el libro empieza el último día del mes, el ajuste tiene esa misma fecha y tampoco achica lo que había.
    ('finperz_privado.abrir_stock(public.libros,uuid,text,text)', $q$ and a.fecha <= v_fecha), 0)$q$,
      $q$ and not (a.fecha = v_fecha and a.tipo = 'ajuste_stock')$q$)
  loop
    v_def := pg_get_functiondef(v_firma::regprocedure);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception '#474: % no tiene el texto esperado', v_firma;
    end if;
    execute replace(v_def, v_ancla, v_agregado || v_ancla);
  end loop;
  for v_funcion in select p.oid from pg_proc p where (p.pronamespace = 'finperz_privado'::regnamespace and p.proname in (
    'stock_del_mes', 'resumen_stock_mes', 'exigir_mes_stock', 'libro_para_conteo', 'registrar_conteo_stock', 'control_stock'))
    or p.oid = 'public.consultar_stock_mes(uuid,date)'::regprocedure
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role, finperz_motor, finperz_mcp', v_funcion);
  end loop;
end;
$parche$;
grant execute on function public.consultar_stock_mes(uuid, date) to authenticated;

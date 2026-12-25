-- #354: el reporte de cobros de Mercado Pago propone comisiones y devoluciones. Nunca crea ventas y nada se asienta solo.
-- Se recalcula junto con los movimientos (#344): por eso subir Movimientos o Cobros primero da el mismo resultado.

-- Vacío si el archivo no trae esas columnas o es de antes: podía ser de Delivery sin que se sepa, y no se propone hasta que venga en otro.
alter table public.ventas_pasarela
  add column marketplace_fee_centavos bigint, add column shipping_cost_centavos bigint, add column coupon_fee_centavos bigint,
  add constraint ventas_pasarela_detalle_completo check (num_nonnulls(marketplace_fee_centavos, shipping_cost_centavos, coupon_fee_centavos) in (0, 3));
-- El detalle es todo o nada. Sin la columna, el renglón no trae la clave (o trae el cargo en null); una celda vacía viene como marketplace null o cargo '0'.
create function finperz_privado.trae_detalle_mp(p_fila jsonb) returns boolean language sql immutable set search_path = '' as $$
  select p_fila ? 'marketplace' and num_nonnulls(p_fila->>'marketplace_fee_centavos', p_fila->>'shipping_cost_centavos', p_fila->>'coupon_fee_centavos') = 3;
$$;
-- La calcula la base, así no puede quedar vieja ni venir mal en el pedido.
alter table public.ventas_pasarela add column cuadra_identidad boolean not null generated always as (estado <> 'approved' or coalesce(
  bruto_centavos + coalesce(comision_centavos, 0) + coalesce(marketplace_fee_centavos, 0) + coalesce(shipping_cost_centavos, 0)
    + coalesce(coupon_fee_centavos, 0) + coalesce(financiacion_centavos, 0) = neto_centavos, false)) stored;
comment on column public.ventas_pasarela.cuadra_identidad is 'Bruto más todos los cargos da el neto. Si no, no se propone la comisión.';

alter table public.propuestas
  add column mp_cobro_clave text, add column mp_condicion text check (mp_condicion in ('lista', 'de_a_una')), add column mp_aviso text,
  add constraint propuestas_mp_cobro_con_condicion check ((mp_cobro_clave is null) = (mp_condicion is null));
create unique index propuestas_mp_cobro_unica on public.propuestas (libro_id, mp_cobro_clave) where mp_cobro_clave is not null;
comment on column public.propuestas.mp_cobro_clave is 'Efecto de un cobro de MP, una sola vez por libro: comision:<op>, devolucion:<op> o reclasif_delivery:<movimiento>.';

-- La misma fecha o, si su mes está cerrado, el primer día del primer mes abierto que sigue.
create function finperz_privado.primer_dia_abierto(p_libro uuid, p_fecha date) returns date language sql stable set search_path = '' as $$
  with cerrados as (select mes from public.periodos
    where libro_id = p_libro and aprobado_por is not null and mes >= date_trunc('month', p_fecha::timestamp)::date)
  select case when date_trunc('month', p_fecha::timestamp)::date in (select mes from cerrados) then (
    select min((c.mes + interval '1 month')::date) from cerrados c where (c.mes + interval '1 month')::date not in (select mes from cerrados))
    else p_fecha end;
$$;

-- La llama reevaluar_movimientos_mp, con el libro ya tomado y los permisos controlados. Sin «nestloop», por lo mismo que aquella.
create function finperz_privado.proponer_cobros_mp(p_libro uuid) returns void
language plpgsql set search_path = '' set enable_nestloop = off as $$
declare
  v_libro public.libros; v_cuentas jsonb; v_libres uuid[]; v_cambios bigint;
begin
  select * into strict v_libro from public.libros where id = p_libro;
  perform finperz_privado.asegurar_cuenta_cobro(p_libro, 'mercado_pago_delivery')
    where (finperz_privado.cuenta_por_rol(p_libro, 'mp_delivery_a_acreditar')).id is null
      and (finperz_privado.cuenta_por_rol(p_libro, 'saldos_a_liquidar')).id is not null
      and exists (select 1 from public.ventas_pasarela where libro_id = p_libro and upper(btrim(marketplace)) = 'MELI');
  select jsonb_object_agg(coalesce(rol, renglon_resultado), id) into v_cuentas from public.cuentas where libro_id = p_libro
    and (rol in ('mp_delivery_a_acreditar', 'ventas_salon', 'ventas_delivery') or (es_base and imputable and renglon_resultado = 'comisiones_venta'));

  -- Las que nadie tocó, también las retiradas. Las demás quedan fijas; si alguien está justo con una, no se la espera ni se la pisa.
  select coalesce(array_agg(id), '{}') into v_libres from (select id from public.propuestas
    where libro_id = p_libro and mp_cobro_clave is not null and asiento_id is null and corregida_por is null
      and (not descartada or motivo_descarte = 'reclasificada_mp') for no key update skip locked) z;

  with fijas as materialized (
    select mp_cobro_clave as clave, importe, descartada, substring(mp_cobro_clave from '^devolucion(?:\.\d+)?:(.*)$') as devuelta
    from public.propuestas where libro_id = p_libro and mp_cobro_clave is not null and id <> all (v_libres)
  ), cobros as materialized (
    select v.*, d.es as delivery, case when d.es then (v_cuentas->>'mp_delivery_a_acreditar')::uuid else b.cuenta_acreditar_id end as liq,
      (coalesce(v.aprobada_en, v.creada_en) at time zone 'America/Argentina/Buenos_Aires')::date as dia,
      least(v.bruto_centavos, case when v.estado = 'approved' then coalesce(v.devuelto_centavos, 0)
        else coalesce(nullif(v.devuelto_centavos, 0), v.bruto_centavos) end) as devuelto
    from public.ventas_pasarela v join public.billeteras_mp b on b.id = v.billetera_mp_id
    cross join lateral (select coalesce(upper(btrim(v.marketplace)) = 'MELI', false) as es) d
    where v.libro_id = p_libro and v.pasarela = 'mercado_pago' and v.marketplace_fee_centavos is not null
      and v.tipo_operacion is distinct from 'account_fund' and v.estado in ('approved', 'refunded', 'charged_back')
  ), anuladas as (
    -- Fila 24: lo que Fudo ya anuló, por cuenta, importe y día de la venta. También si el día dio cero y el resumen las descartó.
    select a.cuenta_origen_id as liq, a.importe, coalesce(o.fecha, a.fecha) as dia, count(*) as cuantas
    from public.propuestas a left join (select fudo_venta_id, min(fecha) as fecha from public.propuestas
      where libro_id = p_libro and fudo_tipo = 'venta' and fudo_venta_id is not null group by 1) o on o.fudo_venta_id = a.fudo_venta_id
    where a.libro_id = p_libro and a.fudo_tipo = 'anulacion' and (not a.descartada or a.motivo_descarte = 'neto_cero_del_dia')
      and not exists (select 1 from public.asientos r where r.libro_id = p_libro and r.revierte_a = a.asiento_id)
    group by 1, 2, 3
  ), devueltos as (
    select c.*, f.cuantas as fijas, c.devuelto - coalesce(f.importe, 0) as resta, s.fecha as salida,
      row_number() over (partition by c.liq, c.devuelto, c.dia order by f.cuantas nulls first, c.operacion_id) as orden
    from cobros c left join (select devuelta, sum(importe) as importe, count(*) as cuantas from fijas
      where devuelta is not null group by 1) f on f.devuelta = c.operacion_id
    left join (select billetera_mp_id, operacion_mp_id, max(fecha) as fecha from public.movimientos_mp
      where libro_id = p_libro and condicion is not null and monto_neto_centavos < 0 group by 1, 2) s
      on s.billetera_mp_id = c.billetera_mp_id and s.operacion_mp_id = c.operacion_id
    where c.devuelto > 0
  ), efectos as (
    -- Filas 19 a 22, 30 y 31: todos los cargos en un asiento; sale del neto que informa Mercado Pago, nunca de una tasa.
    select 'comision:' || operacion_id as clave, importacion_id, dia as fecha, format('MP %s · Comisión y cargos', operacion_id) as concepto,
      neto_centavos - bruto_centavos as monto, liq as origen, (v_cuentas->>'comisiones_venta')::uuid as contra, 'lista' as condicion, null as aviso
    from cobros where estado = 'approved' and cuadra_identidad and neto_centavos <> bruto_centavos
    union all
    -- Filas 23 a 27. Si la devolución crece después de confirmada, se propone solo lo que falta.
    select 'devolucion' || coalesce('.' || (d.fijas + 1), '') || ':' || d.operacion_id, d.importacion_id, coalesce(d.salida, d.dia),
      format('MP %s · %s', d.operacion_id, case when d.estado = 'charged_back' then 'Contracargo' else 'Devolución' end), -d.resta, d.liq,
      (v_cuentas->>case when d.delivery then 'ventas_delivery' else 'ventas_salon' end)::uuid, 'de_a_una',
      concat_ws(' ', 'Fudo no la anuló: resta de tus ventas.', case when d.salida is null then 'Lleva la fecha del cobro: todavía no figura la salida.' end,
        case when d.estado <> 'approved' and k.clave is not null then 'La comisión ya estaba confirmada: si te la devolvieron, revertila.' end)
    from devueltos d left join anuladas a on a.liq = d.liq and a.importe = d.devuelto and a.dia = d.dia
    left join fijas k on k.clave = 'comision:' || d.operacion_id and not k.descartada
    where d.resta > 0 and d.orden > coalesce(a.cuantas, 0)
    union all
    -- Fila 34: el movimiento de Delivery ya se confirmó contra la cuenta de QR.
    select 'reclasif_delivery:' || m.id, c.importacion_id, m.fecha, format('MP %s · Pasa a Delivery a acreditar', c.operacion_id),
      m.monto_neto_centavos, b.cuenta_acreditar_id, c.liq, 'de_a_una', 'El movimiento se había confirmado contra la cuenta de QR.'
    from public.movimientos_mp m join cobros c on c.billetera_mp_id = m.billetera_mp_id and c.operacion_id = m.operacion_mp_id and c.delivery
    join public.billeteras_mp b on b.id = m.billetera_mp_id
    join public.propuestas p on p.id = m.propuesta_id and p.asiento_id is not null and p.contrapartida_id = b.cuenta_acreditar_id
    where m.libro_id = p_libro and not exists (select 1 from public.asientos r where r.libro_id = p_libro and r.revierte_a = p.asiento_id)
  ), finales as (
    select e.*, f.abierta, case when f.abierta <> e.fecha then concat_ws(' ', e.aviso, format('Es del %s, un mes cerrado: va al primer día abierto.',
        to_char(e.fecha, 'DD/MM/YYYY'))) else e.aviso end as nota, coalesce(u.ultima, 1) + row_number() over (partition by e.importacion_id order by e.clave) as linea
    from efectos e
    join (select fecha, finperz_privado.primer_dia_abierto(p_libro, fecha) as abierta from (select distinct fecha from efectos) x) f on f.fecha = e.fecha
    join public.cuentas o on o.id = e.origen and o.libro_id = p_libro and o.imputable and o.activa and o.moneda = v_libro.moneda_base
    join public.cuentas h on h.id = e.contra and h.libro_id = p_libro and h.imputable and h.activa and h.moneda = v_libro.moneda_base
    left join (select importacion_id, max(linea) as ultima from public.propuestas where libro_id = p_libro group by 1) u on u.importacion_id = e.importacion_id
    where not exists (select 1 from fijas k where k.clave = e.clave)
  ), altas as (
    insert into public.propuestas as p (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id,
      mp_cobro_clave, mp_condicion, mp_aviso)
    select p_libro, importacion_id, linea, abierta, left(concepto, 200), case when monto > 0 then 'entrada' else 'salida' end, abs(monto), origen, contra,
      clave, condicion, nota from finales
    on conflict (libro_id, mp_cobro_clave) where mp_cobro_clave is not null do update set fecha = excluded.fecha, concepto = excluded.concepto,
        sentido = excluded.sentido, importe = excluded.importe, cuenta_origen_id = excluded.cuenta_origen_id,
        contrapartida_id = excluded.contrapartida_id, mp_aviso = excluded.mp_aviso, descartada = false, motivo_descarte = null
      where (p.fecha, p.concepto, p.sentido, p.importe, p.cuenta_origen_id, p.contrapartida_id, p.mp_aviso, p.descartada) is distinct from
        (excluded.fecha, excluded.concepto, excluded.sentido, excluded.importe, excluded.cuenta_origen_id, excluded.contrapartida_id, excluded.mp_aviso, false)
    returning p.id
  ), retiradas as (
    update public.propuestas p set descartada = true, motivo_descarte = 'reclasificada_mp'
      where p.libro_id = p_libro and p.id = any (v_libres) and not p.descartada and not exists (select 1 from finales f where f.clave = p.mp_cobro_clave)
    returning p.id
  )
  select (select count(*) from altas) + (select count(*) from retiradas) into v_cambios;
  if v_cambios > 0 then
    perform finperz_privado.auditar(v_libro.sujeto_id, 'proponer_cobros_mp', jsonb_build_object('libro_id', p_libro, 'cambios', v_cambios));
  end if;
end;
$$;

-- Cómo están hoy los cobros de un archivo.
create function finperz_privado.conteos_cobros_mp(p_libro uuid, p_billetera uuid, p_filas jsonb) returns jsonb
language sql stable set search_path = '' set enable_nestloop = off as $$
  with cobros as materialized (
    select v.*, coalesce(upper(btrim(v.marketplace)) = 'MELI', false) as delivery, v.neto_centavos - v.bruto_centavos as cargos,
      v.tipo_operacion is not distinct from 'account_fund' as fondeo, m.op is not null as acreditado,
      a.detalle and v.marketplace_fee_centavos is not null as con_detalle
    from public.ventas_pasarela v
    join (select btrim(f->>'operacion_id') as op, bool_and(finperz_privado.trae_detalle_mp(f)) as detalle from jsonb_array_elements(p_filas) f group by 1) a on a.op = v.operacion_id
    left join (select distinct operacion_mp_id as op from public.movimientos_mp
      where libro_id = p_libro and billetera_mp_id = p_billetera and monto_neto_centavos > 0) m on m.op = v.operacion_id
    where v.libro_id = p_libro and v.billetera_mp_id = p_billetera and v.pasarela = 'mercado_pago'
  ), vigentes as (select * from cobros where estado = 'approved' and not fondeo
  ), vivas as (
    select p.mp_cobro_clave as clave, p.importe, p.mp_aviso like '%mes cerrado%' as cerrado from public.propuestas p
    left join public.movimientos_mp m on m.libro_id = p_libro and p.mp_cobro_clave = 'reclasif_delivery:' || m.id
    join cobros c on c.operacion_id = coalesce(m.operacion_mp_id, substring(p.mp_cobro_clave from '^(?:comision|devolucion(?:\.\d+)?):(.*)$'))
    where p.libro_id = p_libro and p.mp_cobro_clave is not null and not p.descartada
  )
  select (select jsonb_build_object('vigentes', count(*), 'cruzados', count(*) filter (where acreditado),
      'a_acreditar', count(*) filter (where not acreditado),
      'a_acreditar_qr_centavos', coalesce(sum(neto_centavos) filter (where not acreditado and not delivery), 0)::text,
      'a_acreditar_delivery_centavos', coalesce(sum(neto_centavos) filter (where not acreditado and delivery), 0)::text,
      'comision_qr_centavos', coalesce(-sum(cargos) filter (where cuadra_identidad and not delivery), 0)::text,
      'comision_delivery_centavos', coalesce(-sum(cargos) filter (where cuadra_identidad and delivery), 0)::text,
      'no_cuadran', count(*) filter (where not cuadra_identidad),
      'operaciones_no_cuadran', to_jsonb((array_agg(operacion_id order by operacion_id) filter (where not cuadra_identidad))[1:50])) from vigentes)
    || (select jsonb_build_object('fondeos', count(*) filter (where fondeo), 'rechazados', count(*) filter (where not fondeo and estado = 'rejected'),
      'cancelados', count(*) filter (where not fondeo and estado = 'cancelled'),
      'sin_detalle', count(*) filter (where not fondeo and not con_detalle and estado in ('approved', 'refunded', 'charged_back')),
      'devueltos', count(*) filter (where not fondeo and estado in ('refunded', 'charged_back')),
      'otros', count(*) filter (where not fondeo and estado not in ('approved', 'rejected', 'cancelled', 'refunded', 'charged_back'))) from cobros)
    || (select jsonb_build_object('comisiones', count(*) filter (where clave like 'comision:%'),
      'comisiones_mes_cerrado', count(*) filter (where clave like 'comision:%' and cerrado),
      'devoluciones', count(*) filter (where clave like 'devolucion%'),
      'devolucion_centavos', coalesce(sum(importe) filter (where clave like 'devolucion%'), 0)::text,
      'reclasificaciones', count(*) filter (where clave like 'reclasif_delivery:%')) from vivas);
$$;

create function finperz_privado.parchear_funcion_354(p_firma regprocedure, p_cambios text[]) returns void
language plpgsql set search_path = '' as $$
declare
  v_def text := pg_get_functiondef(p_firma); v_par text[];
begin
  foreach v_par slice 1 in array p_cambios loop
    if cardinality(string_to_array(v_def, v_par[1])) <> 2 then raise exception 'Fragmento no encontrado una sola vez: %', v_par[1]; end if;
    v_def := replace(v_def, v_par[1], v_par[2]);
  end loop;
  execute v_def;
end;
$$;
select finperz_privado.parchear_funcion_354('finperz_privado.importar_ventas_mp(uuid,jsonb)', array[
  array[$q$'sub_unidad', 'local_id', 'caja_id'];$q$,
    $q$'sub_unidad', 'local_id', 'caja_id', 'marketplace', 'marketplace_fee_centavos', 'shipping_cost_centavos', 'coupon_fee_centavos'];$q$],
  array[$q$    v_creada := finperz_privado.momento_mp($q$, $q$    perform finperz_privado.importe_mp(v_raw->>(k || '_centavos'), v_linea, k, false) from unnest(array['marketplace_fee', 'shipping_cost', 'coupon_fee']) k;
    perform finperz_privado.texto_mp(v_raw->>'marketplace', v_linea, 'marketplace', 60);
    v_creada := finperz_privado.momento_mp($q$],
  -- Filas 32 y 33: de un mes cerrado entra solo lo que tiene algo para proponer en el mes abierto, o el cobro que ya estaba.
  array[$q$p.aprobado_por is not null
    ) then$q$, $q$p.aprobado_por is not null
    ) and not (finperz_privado.trae_detalle_mp(v_raw) and (v_raw->>'estado' in ('refunded', 'charged_back')
        or coalesce((v_raw->>'devuelto_centavos')::bigint, 0) <> 0
        or (v_raw->>'estado' = 'approved' and coalesce(v_raw->>'neto_centavos' <> v_raw->>'bruto_centavos', false)))
      or exists (select 1 from public.ventas_pasarela v where v.libro_id = p_libro and v.pasarela = 'mercado_pago' and v.operacion_id = v_op)
    ) then$q$],
  array[$q$    v_id := null;
$q$, $q$    if finperz_privado.trae_detalle_mp(v_raw) then
      v_nueva.marketplace := finperz_privado.texto_mp(v_raw->>'marketplace', v_linea, 'marketplace', 60);
      v_nueva.marketplace_fee_centavos := (v_raw->>'marketplace_fee_centavos')::bigint;
      v_nueva.shipping_cost_centavos := (v_raw->>'shipping_cost_centavos')::bigint;
      v_nueva.coupon_fee_centavos := (v_raw->>'coupon_fee_centavos')::bigint;
    end if;
    v_id := null;
$q$],
  array['sub_unidad, local_id, caja_id)', 'sub_unidad, local_id, caja_id, marketplace, marketplace_fee_centavos, shipping_cost_centavos, coupon_fee_centavos)'],
  array[$q$v_nueva.local_id, v_nueva.caja_id)
    on conflict$q$, $q$v_nueva.local_id, v_nueva.caja_id,
      v_nueva.marketplace, v_nueva.marketplace_fee_centavos, v_nueva.shipping_cost_centavos, v_nueva.coupon_fee_centavos)
    on conflict$q$],
  -- Un archivo incompleto no borra lo que ya se sabía: ni el detalle ni los otros importes que entran en la cuenta.
  array[$q$    if v_actual.billetera_mp_id is distinct$q$, $q$    if v_nueva.marketplace_fee_centavos is null then
      v_nueva.marketplace := v_actual.marketplace; v_nueva.marketplace_fee_centavos := v_actual.marketplace_fee_centavos;
      v_nueva.shipping_cost_centavos := v_actual.shipping_cost_centavos; v_nueva.coupon_fee_centavos := v_actual.coupon_fee_centavos;
    end if;
    v_nueva.comision_centavos := coalesce(v_nueva.comision_centavos, v_actual.comision_centavos);
    v_nueva.financiacion_centavos := coalesce(v_nueva.financiacion_centavos, v_actual.financiacion_centavos);
    v_nueva.neto_centavos := coalesce(v_nueva.neto_centavos, v_actual.neto_centavos);
    -- Lo devuelto solo vale para el mismo estado: una parcial de antes no puede tapar la devolución total.
    v_nueva.devuelto_centavos := coalesce(v_nueva.devuelto_centavos, case when v_nueva.estado = v_actual.estado then v_actual.devuelto_centavos end);
    if v_actual.billetera_mp_id is distinct$q$],
  array['v_actual.local_id, v_actual.caja_id)', $q$v_actual.local_id, v_actual.caja_id,
        v_actual.marketplace, v_actual.marketplace_fee_centavos, v_actual.shipping_cost_centavos, v_actual.coupon_fee_centavos)$q$],
  array['v_nueva.local_id, v_nueva.caja_id) then', $q$v_nueva.local_id, v_nueva.caja_id,
        v_nueva.marketplace, v_nueva.marketplace_fee_centavos, v_nueva.shipping_cost_centavos, v_nueva.coupon_fee_centavos) then$q$],
  array['caja_id = v_nueva.caja_id, actualizada_por', $q$caja_id = v_nueva.caja_id, marketplace = v_nueva.marketplace,
          marketplace_fee_centavos = v_nueva.marketplace_fee_centavos, shipping_cost_centavos = v_nueva.shipping_cost_centavos,
          coupon_fee_centavos = v_nueva.coupon_fee_centavos, actualizada_por$q$],
  -- El mismo archivo completa solo lo que estaba vacío de cobros importados antes, sin tocar estado ni importes ya guardados.
  array[$q$  if v_anterior is not null then
$q$, $q$  if v_anterior is not null then
    update public.ventas_pasarela v set marketplace = finperz_privado.texto_mp(f->>'marketplace', o::integer + 1, 'marketplace', 60),
        marketplace_fee_centavos = finperz_privado.importe_mp(f->>'marketplace_fee_centavos', o::integer + 1, 'marketplace_fee', false),
        shipping_cost_centavos = finperz_privado.importe_mp(f->>'shipping_cost_centavos', o::integer + 1, 'shipping_cost', false),
        coupon_fee_centavos = finperz_privado.importe_mp(f->>'coupon_fee_centavos', o::integer + 1, 'coupon_fee', false),
        actualizada_por_importacion_id = v_anterior, actualizado_en = now()
      from jsonb_array_elements(p_datos->'filas') with ordinality as x(f, o)
      where v.libro_id = p_libro and v.billetera_mp_id = v_billetera.id and v.pasarela = 'mercado_pago' and v.operacion_id = btrim(f->>'operacion_id')
        and v.marketplace_fee_centavos is null and finperz_privado.trae_detalle_mp(f) and v.bruto_centavos::text = f->>'bruto_centavos';
    get diagnostics v_actualizadas = row_count;
    if v_actualizadas > 0 then
      perform finperz_privado.reevaluar_movimientos_mp(p_libro);
      perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_ventas_mp', jsonb_build_object('libro_id', p_libro,
        'importacion_id', v_anterior, 'billetera_id', v_billetera.id, 'completadas', v_actualizadas));
    end if;
$q$],
  array[$q$'actualizadas', 0, 'sin_cambios', 0, 'repetida', true$q$, $q$'actualizadas', v_actualizadas, 'sin_cambios', 0, 'repetida', true$q$],
  array[$q$No se duplicó ningún pago.');$q$, $q$No se duplicó ningún pago.',
      'resumen', finperz_privado.conteos_cobros_mp(p_libro, v_billetera.id, p_datos->'filas'));$q$],
  array[$q$y no se importaron.' else null end);$q$, $q$y no se importaron.' else null end,
    'resumen', finperz_privado.conteos_cobros_mp(p_libro, v_billetera.id, p_datos->'filas'));$q$]]);

-- Se engancha al final de lo que ya recalcula cada subida. De paso, un socio sin lugar en el plan no deja sin cuenta a los demás.
select finperz_privado.parchear_funcion_354('finperz_privado.reevaluar_movimientos_mp(uuid)', array[
  array['v_cambios bigint;', 'v_cambios bigint; v_socio uuid;'],
  array[$q$  begin
    perform finperz_privado.asegurar_subcuenta_persona(p_libro, 'socios', s.id, null) from public.socios s
$q$, $q$  for v_socio in select s.id from public.socios s
$q$],
  array[$q$finperz_privado.normalizar_texto_mp(s.nombre));
  exception$q$, $q$finperz_privado.normalizar_texto_mp(s.nombre)) order by s.orden
  loop begin
    perform finperz_privado.asegurar_subcuenta_persona(p_libro, 'socios', v_socio, null);
  exception$q$],
  array[$q$quedan a revisar.
  end;$q$, $q$quedan a revisar.
  end; end loop;$q$],
  array[$q$  if v_cambios > 0 then$q$, $q$  perform finperz_privado.proponer_cobros_mp(p_libro);
  if v_cambios > 0 then$q$]]);

-- Un cobro relacionado tampoco se cambia de libro ni de billetera.
select finperz_privado.parchear_funcion_354('finperz_privado.proteger_venta_relacionada_mp()', array[
  array['no se puede borrar.', 'no se puede borrar ni cambiar de libro o billetera.'],
  array['return old;', $q$return case when tg_op = 'DELETE' then old else new end;$q$]]);
create trigger ventas_pasarela_relacionada_fija before update of id, libro_id, billetera_mp_id on public.ventas_pasarela for each row
  when ((old.id, old.libro_id, old.billetera_mp_id) is distinct from (new.id, new.libro_id, new.billetera_mp_id))
  execute function finperz_privado.proteger_venta_relacionada_mp();
drop function finperz_privado.parchear_funcion_354(regprocedure, text[]);

revoke all on function finperz_privado.primer_dia_abierto(uuid, date), finperz_privado.proponer_cobros_mp(uuid),
  finperz_privado.conteos_cobros_mp(uuid, uuid, jsonb), finperz_privado.trae_detalle_mp(jsonb) from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

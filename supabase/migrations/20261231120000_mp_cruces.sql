-- #344: relaciona los movimientos de Mercado Pago con lo que el libro ya conoce: Fudo, pases propios, propinas y nombres conocidos.
-- Se recalcula todo lo pendiente que nadie tocó cada vez que un archivo de Movimientos, de Cobros o de Fudo trae algo nuevo: por eso
-- el orden de subida no cambia el resultado. Repetir un archivo no recalcula. Nada se asienta solo y ningún renglón crea ventas.

alter table public.movimientos_mp
  drop constraint movimientos_mp_condicion_check, drop constraint movimientos_mp_condicion_con_propuesta,
  add constraint movimientos_mp_condicion_check check (condicion in ('lista', 'de_a_una', 'revisar', 'cruzada')),
  add constraint movimientos_mp_condicion_con_propuesta check (condicion is null
    or (condicion in ('revisar', 'cruzada') and propuesta_id is null) or (condicion in ('lista', 'de_a_una') and propuesta_id is not null));
comment on column public.movimientos_mp.condicion is
  'Cómo se confirma. «cruzada»: ya lo había cargado Fudo. Vacía en los renglones del formato sin saldos.';
comment on column public.movimientos_mp.venta_pasarela_id is
  'Cobro de su misma operación o, en una propina, el cobro al que corresponde. Del mismo libro y billetera: lo cuidan dos triggers.';

create index movimientos_mp_por_operacion on public.movimientos_mp (libro_id, billetera_mp_id, operacion_mp_id);
create index movimientos_mp_por_dia on public.movimientos_mp (libro_id, billetera_mp_id, fecha);

-- Quien llama ya tiene tomado el libro y controló los permisos. Sin «nestloop»: Postgres cree que hay pocos renglones y, con miles,
-- compararía todos contra todos.
create function finperz_privado.reevaluar_movimientos_mp(p_libro uuid) returns void
language plpgsql set search_path = '' set enable_nestloop = off as $$
declare
  v_libro public.libros; v_sujeto public.sujetos; v_negocio text; v_cuentas jsonb; v_pendientes uuid[]; v_cambios bigint;
begin
  select * into strict v_libro from public.libros where id = p_libro;
  select * into strict v_sujeto from public.sujetos where id = v_libro.sujeto_id;
  v_negocio := finperz_privado.normalizar_texto_mp(v_sujeto.nombre);
  -- Las cuentas que se crean la primera vez que hacen falta, en sentencias aparte: la consulta de abajo tiene que verlas.
  perform finperz_privado.asegurar_cuenta_cobro(p_libro, 'mercado_pago_delivery')
    where (finperz_privado.cuenta_por_rol(p_libro, 'mp_delivery_a_acreditar')).id is null
      and (finperz_privado.cuenta_por_rol(p_libro, 'saldos_a_liquidar')).id is not null and exists (
    select 1 from public.movimientos_mp m join public.ventas_pasarela v on v.libro_id = m.libro_id
      and v.billetera_mp_id = m.billetera_mp_id and v.operacion_id = m.operacion_mp_id
    where m.libro_id = p_libro and m.condicion is not null and upper(btrim(v.marketplace)) = 'MELI');
  begin
    perform finperz_privado.asegurar_subcuenta_persona(p_libro, 'socios', s.id, null) from public.socios s
      where s.contribuyente_id = v_sujeto.contribuyente_id and (finperz_privado.cuenta_por_rol(p_libro, 'socios')).id is not null and exists (select 1 from public.movimientos_mp m
        where m.libro_id = p_libro and m.condicion is not null and m.monto_neto_centavos < 0
          and finperz_privado.normalizar_texto_mp(m.tipo_transaccion) = 'transferencia enviada ' || finperz_privado.normalizar_texto_mp(s.nombre));
  exception when sqlstate 'FZ409' or unique_violation then
    null; -- Rubro lleno o código tomado en este instante: el archivo entra igual y esos renglones quedan a revisar.
  end;
  select jsonb_object_agg(coalesce(rol, renglon_resultado), id) into v_cuentas from public.cuentas where libro_id = p_libro
    and (rol in ('sircreb', 'mp_delivery_a_acreditar', 'propinas') or (es_base and imputable and renglon_resultado = 'intereses_ganados'));

  -- Lo pendiente que nadie corrigió ni descartó. Si alguien está justo con una propuesta, cuenta como tocada: no se espera ni se pisa.
  select coalesce(array_agg(id), '{}') into v_pendientes from (select p.id from public.propuestas p
    where p.libro_id = p_libro and p.asiento_id is null and p.corregida_por is null and not p.descartada
      and p.id in (select propuesta_id from public.movimientos_mp where libro_id = p_libro and condicion is not null)
    for no key update skip locked) z;

  with alias as (
    select b.id as billetera, finperz_privado.normalizar_texto_mp(a) as nombre
    from public.billeteras_mp b, unnest(b.alias_propios) a where b.libro_id = p_libro and btrim(a) <> ''
  ), vivos as materialized (
    -- Lo que sigue pendiente en meses abiertos. Un pase queda quieto si está cerrado el mes de cualquiera de sus puntas.
    select m.*, b.cuenta_disponible_id as disponible, v.id as venta_id, k.condicion as base_condicion, k.aviso as base_aviso,
      case k.destino when 'a_liquidar' then b.cuenta_acreditar_id when 'delivery' then (v_cuentas->>'mp_delivery_a_acreditar')::uuid
        else (v_cuentas->>k.destino)::uuid end as base_cuenta,
      t.tipo, coalesce(substring(t.tipo from '^transferencia (?:enviada|recibida) (.+)$'), '') as nombre
    from public.movimientos_mp m
    join public.billeteras_mp b on b.id = m.billetera_mp_id and b.libro_id = p_libro
    left join public.ventas_pasarela v on v.libro_id = p_libro and v.pasarela = 'mercado_pago'
      and v.billetera_mp_id = m.billetera_mp_id and v.operacion_id = m.operacion_mp_id
    cross join lateral (select finperz_privado.normalizar_texto_mp(m.tipo_transaccion) as tipo) t
    cross join lateral finperz_privado.clasificar_movimiento_mp(m.tipo_transaccion, m.monto_neto_centavos, v) k
    where m.libro_id = p_libro and m.condicion is not null and m.estado_r1 = 'para_r2'
      and case when m.condicion in ('lista', 'de_a_una') then m.propuesta_id = any (v_pendientes) else m.propuesta_id is null end
      and not exists (select 1 from public.periodos c
        join public.movimientos_mp y on y.libro_id = p_libro and y.id in (m.id, m.par_traspaso_id)
        where c.libro_id = p_libro and c.mes = date_trunc('month', y.fecha::timestamp)::date and c.aprobado_por is not null)
  ), fudo as (
    -- Fila 13: misma cuenta, fecha, importe y sentido. Es seguro solo si hay uno de cada lado.
    select x.id, count(*) = 1 and (select count(*) from public.movimientos_mp o where o.libro_id = p_libro
        and o.billetera_mp_id = x.billetera_mp_id and o.fecha = x.fecha and o.monto_neto_centavos = x.monto_neto_centavos) = 1 as seguro
    from vivos x join public.propuestas p on p.libro_id = p_libro and p.fudo_tipo <> 'propina_mp' and not p.descartada
      and p.cuenta_origen_id = x.disponible and p.fecha = x.fecha and p.importe = abs(x.monto_neto_centavos)
      and p.sentido = case when x.monto_neto_centavos > 0 then 'entrada' else 'salida' end
      and not exists (select 1 from public.asientos r where r.libro_id = p_libro and r.revierte_a = p.asiento_id)
    group by x.id, x.billetera_mp_id, x.fecha, x.monto_neto_centavos
  ), libres as (
    select x.*, x.nombre = v_negocio or x.nombre in (select a.nombre from alias a) as propio
    from vivos x where not exists (select 1 from fudo f where f.id = x.id)
  ), pases as (
    -- Fila 8: entre dos billeteras del libro, importe opuesto y hasta un día de diferencia, como en R1.
    select e.id as entra, s.id as sale, s.disponible as cuenta,
      count(*) over (partition by e.id) = 1 and count(*) over (partition by s.id) = 1 as unico
    from libres e join libres s on s.billetera_mp_id <> e.billetera_mp_id and s.monto_neto_centavos = -e.monto_neto_centavos
      and abs(s.fecha - e.fecha) <= 1 and s.tipo like 'transferencia enviada%' and (s.propio or s.nombre = '')
    where e.tipo like 'transferencia recibida%' and e.propio
  ), candidatos as (
    -- Filas 5 y 6: cobro aprobado del mismo día y billetera, sin propina, con 8, 10 o 12 % al medio peso.
    select x.id, v.id as cobro, coalesce(previo.acredita, false) as previo,
      exists (select 1 from public.movimientos_mp a where a.libro_id = p_libro and a.billetera_mp_id = v.billetera_mp_id
        and a.operacion_mp_id = v.operacion_id and a.monto_neto_centavos > 0) as acreditado
    from libres x join public.ventas_pasarela v on v.libro_id = p_libro and v.billetera_mp_id = x.billetera_mp_id
      and v.pasarela = 'mercado_pago' and v.estado = 'approved' and v.tipo_operacion is distinct from 'account_fund'
      and (coalesce(v.aprobada_en, v.creada_en) at time zone 'America/Argentina/Buenos_Aires')::date = x.fecha
      and exists (select 1 from unnest(array[8, 10, 12]) p where abs(x.monto_neto_centavos * 100 - v.bruto_centavos * p) <= 50)
    -- El renglón anterior es el de arriba en su archivo o, si aquel ya se había cargado con otro, el único que deja el mismo saldo.
    left join lateral (select bool_and(a.operacion_mp_id = v.operacion_id and a.monto_neto_centavos > 0 and count_a = 1
          and finperz_privado.normalizar_texto_mp(a.tipo_transaccion) ~ '^(liquidacion|acreditacion)') as acredita
      from (select o.*, count(*) over () as count_a from public.movimientos_mp o
        where o.libro_id = p_libro and o.billetera_mp_id = x.billetera_mp_id and o.fecha = x.fecha and o.id <> x.id
          and o.saldo_centavos = x.saldo_centavos - x.monto_neto_centavos
          and case when exists (select 1 from public.movimientos_mp z where z.importacion_id = x.importacion_id and z.linea = x.linea - 1)
            then o.importacion_id = x.importacion_id and o.linea = x.linea - 1
            else o.importacion_id <> x.importacion_id end) a) previo on true
    where x.monto_neto_centavos > 0 and x.id not in (select entra from pases)
      and (x.tipo ~ '^(transferencia recibida .*)?\ypropinas?\y' or (x.tipo like 'transferencia recibida%' and (
        x.nombre in (select a.nombre from alias a where a.billetera = x.billetera_mp_id)
        or (x.nombre = v_negocio and not exists (select 1 from alias a where a.billetera = x.billetera_mp_id)))))
      and not exists (select 1 from public.ventas_pasarela o where o.libro_id = p_libro and o.operacion_id = x.operacion_mp_id)
      and not exists (select 1 from public.movimientos_mp o where o.libro_id = p_libro and o.venta_pasarela_id = v.id
        and o.operacion_mp_id <> v.operacion_id and o.estado_r1 <> 'descartada_r2' and o.id not in (select id from vivos))
  ), propinas as (
    select c.*, count(*) over (partition by id) = 1 and count(*) over (partition by cobro) = 1 as unica
    from candidatos c where previo or (not acreditado and not exists (select 1 from candidatos o where o.id = c.id and o.previo))
  ), conocidos as (
    -- Filas 9, 10 y 12: nombre completo idéntico y un solo resultado entre las tres listas juntas.
    select n.nombre, min(n.cuenta::text)::uuid as cuenta from (
      select finperz_privado.normalizar_texto_mp(coalesce(s.nombre, t.nombre, c.nombre)) as nombre, c.id as cuenta
      from public.cuentas c join public.cuentas r on r.id = c.padre_id
      left join public.socios s on s.id = c.socio_id and r.rol = 'socios'
      left join public.beneficiarios_retiros t on t.id = c.beneficiario_retiro_id and r.rol = 'cuentas_particulares' and t.orden = 0
      where c.libro_id = p_libro and c.imputable and c.activa and (s.id is not null or t.id is not null
        or finperz_privado.es_rol_o_descendiente(c.id, p_libro, 'proveedores') and c.rol is distinct from 'proveedores'
        or (finperz_privado.es_rol_o_descendiente(c.id, p_libro, 'bancos_plataformas') and c.tipo_cuenta is distinct from 'billetera_mp'
          and not exists (select 1 from public.billeteras_mp b where b.libro_id = p_libro and b.cuenta_disponible_id = c.id)))
    ) n group by n.nombre having count(*) = 1
  ), elegidos as (
    select x.*, coalesce(e.unico, false) as con_par, case when e.unico then coalesce(nullif(e.entra, x.id), e.sale) end as par,
      case when x.id = e.sale and e.unico then e.entra else x.id end as dueno,
      case when f.id is not null then x.base_cuenta when e.entra is not null then case when e.unico then e.cuenta end
        when q.unica then (v_cuentas->>'propinas')::uuid when o.cuenta is not null then o.cuenta else x.base_cuenta end as cuenta,
      case when f.seguro then 'cruzada' when f.id is not null then 'de_a_una'
        when e.entra is not null then case when e.unico then 'lista' else 'revisar' end
        when q.unica then 'de_a_una' when o.cuenta is not null then 'lista' else x.base_condicion end as cond,
      case when f.seguro then 'Ya estaba cargado por Fudo.' when f.id is not null then 'Posible duplicado: Fudo cargó el mismo importe ese día.'
        when e.entra is not null then case when not e.unico then 'Hay más de un pase posible entre tus cuentas.' end
        when q.unica then case when not q.previo then 'El cobro todavía no figura acreditado.' end
        when o.cuenta is null then x.base_aviso end as nota,
      case when q.unica then q.cobro else x.venta_id end as venta, case when q.unica then 'propina_mp' end as tipo_propuesta, f.id is not null as dudosa
    from vivos x left join fudo f on f.id = x.id
    left join (select distinct on (id) * from (select entra as id, * from pases union all select sale, * from pases) z order by id) e on e.id = x.id
    left join (select distinct on (id) * from propinas order by id, unica desc) q on q.id = x.id and q.unica
    left join libres l on l.id = x.id
    left join conocidos o on x.tipo = 'transferencia enviada ' || o.nombre and x.monto_neto_centavos < 0 and not l.propio
  ), finales as (
    select e.*, case when e.cond in ('lista', 'de_a_una') and h.id is null and not e.dudosa then 'revisar' else e.cond end as final,
      case when e.cond in ('lista', 'de_a_una') and h.id is null and not e.dudosa
        then 'Falta una cuenta activa del plan para proponer este movimiento.' else e.nota end as nota_final, h.id as cuenta_final
    from elegidos e left join public.cuentas h on h.id = e.cuenta and h.libro_id = p_libro
      and h.imputable and h.activa and h.moneda = v_libro.moneda_base
  ), altas as (
    -- Una propuesta no se borra: la que deja de corresponder se retira y, si vuelve a corresponder, se reactiva la misma.
    insert into public.propuestas as p (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, fudo_tipo)
    select p_libro, importacion_id, linea, fecha, left(format('MP %s · %s', operacion_mp_id, tipo_transaccion), 200),
      case when monto_neto_centavos > 0 then 'entrada' else 'salida' end, abs(monto_neto_centavos), disponible, cuenta_final, tipo_propuesta
      from finales where final in ('lista', 'de_a_una') and dueno = id
    on conflict (importacion_id, linea) do update set contrapartida_id = excluded.contrapartida_id, fudo_tipo = excluded.fudo_tipo,
        descartada = false, motivo_descarte = null
      where (p.contrapartida_id, p.fudo_tipo, p.descartada) is distinct from (excluded.contrapartida_id, excluded.fudo_tipo, false)
        and p.asiento_id is null and p.corregida_por is null
    returning p.id, p.importacion_id, p.linea
  ), retiradas as (
    update public.propuestas p set descartada = true, motivo_descarte = 'reclasificada_mp' from finales f
      where p.libro_id = p_libro and p.importacion_id = f.importacion_id and p.linea = f.linea and p.id = any (select propuesta_id from vivos)
        and not (f.final in ('lista', 'de_a_una') and f.dueno = f.id)
  ), cambiados as (
    update public.movimientos_mp m set venta_pasarela_id = f.venta, condicion = f.final, aviso = f.nota_final, par_traspaso_id = f.par,
        propuesta_id = n.propuesta
      from finales f join vivos d on d.id = f.dueno
      left join altas a on a.importacion_id = d.importacion_id and a.linea = d.linea
      left join public.propuestas p on p.libro_id = p_libro and p.importacion_id = d.importacion_id and p.linea = d.linea
      cross join lateral (select case when f.final in ('lista', 'de_a_una') then coalesce(a.id, p.id) end as propuesta) n
      where m.libro_id = p_libro and m.id = f.id and (m.venta_pasarela_id, m.condicion, m.aviso, m.par_traspaso_id, m.propuesta_id)
        is distinct from (f.venta, f.final, f.nota_final, f.par, n.propuesta)
    returning m.id
  )
  select (select count(*) from altas) + (select count(*) from cambiados) into v_cambios;
  if v_cambios > 0 then
    perform finperz_privado.auditar(v_libro.sujeto_id, 'reevaluar_movimientos_mp', jsonb_build_object('libro_id', p_libro, 'cambios', v_cambios));
  end if;
end;
$$;

-- Cómo está hoy cada archivo: lo guardado en la importación es la foto del día en que se subió.
create function finperz_privado.conteos_movimientos_mp(p_importacion uuid) returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('propuestas', count(distinct propuesta_id), 'a_revisar', count(*) filter (where condicion = 'revisar'),
    'traspasos', count(par_traspaso_id), 'ya_en_fudo', count(*) filter (where condicion = 'cruzada'))
  from public.movimientos_mp where importacion_id = p_importacion;
$$;

create function finperz_privado.parchear_funcion_344(p_firma regprocedure, p_cambios text[]) returns void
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
-- El permiso se mira antes que las líneas en los dos formatos.
select finperz_privado.parchear_funcion_344('finperz_privado.importar_movimientos_mp(uuid,jsonb)', array[
  array[$q$  perform finperz_privado.exigir_lineas_mp(p_datos);
$q$, ''],
  array[$q$  select * into v_contexto from finperz_privado.contexto_actor();
$q$, $q$  select * into v_contexto from finperz_privado.contexto_actor();
  perform finperz_privado.exigir_lineas_mp(p_datos);
$q$]]);
select finperz_privado.parchear_funcion_344('finperz_privado.importar_reporte_movimientos_mp(uuid,jsonb)', array[
  array[$q$  select * into v_billetera from public.billeteras_mp$q$, $q$  perform finperz_privado.exigir_lineas_mp(p_datos);
  select * into v_billetera from public.billeteras_mp$q$],
  array['v_id uuid; v_aviso text;', $q$v_id uuid; v_aviso text; v_conteos jsonb := '{"ya_en_fudo": 0}';$q$],
  array[$q$'resumen', v_anterior.mp_resumen,$q$,
    $q$'resumen', v_anterior.mp_resumen || (finperz_privado.conteos_movimientos_mp(v_anterior.id) - array['traspasos', 'ya_en_fudo']),$q$],
  array[$q$    perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_movimientos_mp'$q$,
    $q$    perform finperz_privado.reevaluar_movimientos_mp(p_libro);
    v_conteos := finperz_privado.conteos_movimientos_mp(v_id);
    v_resumen := v_resumen || (v_conteos - array['traspasos', 'ya_en_fudo']);
    perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_movimientos_mp'$q$],
  array[$q$'resumen', v_resumen, 'aviso', v_aviso);$q$, $q$'resumen', v_resumen, 'aviso', v_aviso) || (v_conteos - 'a_revisar');$q$]]);
-- Cobros toma el libro desde el principio, como Movimientos y Fudo: si no, dos subidas a la vez podrían trabarse entre sí.
select finperz_privado.parchear_funcion_344('finperz_privado.importar_ventas_mp(uuid,jsonb)', array[
  array[$q$public.tiene_permiso(sujeto_id, 'ver');$q$, $q$public.tiene_permiso(sujeto_id, 'ver') for no key update;$q$],
  array[$q$  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_ventas_mp'$q$,
    $q$  perform finperz_privado.reevaluar_movimientos_mp(p_libro);
  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_ventas_mp'$q$]]);
select finperz_privado.parchear_funcion_344('finperz_privado.importar_fudo(uuid,jsonb)', array[
  array[$q$  return v_resultado || v_anteriores$q$, $q$  perform finperz_privado.reevaluar_movimientos_mp(p_libro);
  return v_resultado || v_anteriores$q$]]);

-- El código de la cuenta particular de un socio es 49 + su número. Si lo ocupa otra cuenta, va el próximo libre del rubro, dejando
-- para el final los números de otros socios. La guarda acepta otro código solo en ese caso; los demás rubros siguen igual.
select finperz_privado.parchear_funcion_344('finperz_privado.asegurar_subcuenta_persona(uuid,text,uuid,uuid)', array[
  array[$q$    v_codigo := v_padre.codigo || '.' || lpad((49 + v_orden)::text, 2, '0');
    v_etiqueta := case p_rol_padre$q$, $q$    v_codigo := v_padre.codigo || '.' || lpad((49 + v_orden)::text, 2, '0');
    if p_rol_padre = 'socios' and exists (select 1 from public.cuentas where libro_id = p_libro and codigo = v_codigo) then
      select min(v_padre.codigo || '.' || n) into v_codigo from (select n from generate_series(50, 99) n
        where not exists (select 1 from public.cuentas c where c.libro_id = p_libro and c.codigo = v_padre.codigo || '.' || n)
        order by exists (select 1 from public.socios yo join public.socios s on s.contribuyente_id = yo.contribuyente_id
          where yo.id = p_socio_id and s.orden = n - 49), n limit 1) libre;
      if v_codigo is null then
        raise sqlstate 'FZ409' using message = format('No quedan códigos libres bajo %s.', v_padre.codigo);
      end if;
    end if;
    v_etiqueta := case p_rol_padre$q$]]);
select finperz_privado.parchear_funcion_344('finperz_privado.verificar_cuenta_socio()', array[
  array[$q$and new.codigo = padre.codigo || '.' || lpad((49 + x.orden)::text, 2, '0')$q$,
    $q$and (new.codigo = padre.codigo || '.' || lpad((49 + x.orden)::text, 2, '0')
        or (padre.rol = 'socios' and new.codigo in (select padre.codigo || '.' || n from generate_series(50, 99) n) and exists (select 1 from public.cuentas o
          where o.libro_id = l.id and o.id <> new.id and o.codigo = padre.codigo || '.' || lpad((49 + x.orden)::text, 2, '0'))))$q$]]);
drop function finperz_privado.parchear_funcion_344(regprocedure, text[]);

-- Con la pantalla vieja alguien puede corregir o descartar una propuesta que una subida ya retiró: se rechaza, igual que confirmarla.
create function finperz_privado.cuidar_propuesta_reclasificada() returns trigger language plpgsql set search_path = '' as $$
begin
  raise sqlstate 'FZ409' using message = 'Esta propuesta cambió con la última subida. Actualizá la pantalla para ver cómo quedó.';
end;
$$;
create trigger propuestas_reclasificada_no_se_toca before update on public.propuestas for each row
  when (old.descartada and old.motivo_descarte = 'reclasificada_mp' and (new.corregida_en is distinct from old.corregida_en
    or (new.descartada and new.motivo_descarte is distinct from old.motivo_descarte)))
  execute function finperz_privado.cuidar_propuesta_reclasificada();

revoke all on function finperz_privado.reevaluar_movimientos_mp(uuid), finperz_privado.conteos_movimientos_mp(uuid),
  finperz_privado.cuidar_propuesta_reclasificada() from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

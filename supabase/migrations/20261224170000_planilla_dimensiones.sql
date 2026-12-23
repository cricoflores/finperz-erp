-- EERR 4b (#266): sucursal, turno y compra común con motivo en planilla genérica y su lote.
begin;

drop function public.analizar_planilla(uuid, jsonb, integer[]);
create function public.analizar_planilla(p_libro uuid, p_filas jsonb, p_incluir integer[])
returns table (linea integer, estado text, motivo text, igual_a integer, entra boolean, cuenta_id uuid,
  contrapartida_id uuid, regla_id uuid, huella_fila text, previas bigint,
  sucursal_id uuid, turno_id uuid, comun_confirmado boolean, motivo_comun text)
language sql stable set search_path = '' as $$
  with libro as materialized (
    select l.id, l.fecha_arranque, l.moneda_base,
      coalesce((select string_agg(format('«%s»', s.nombre), ', ' order by s.orden) from public.sucursales s
        where s.libro_id = l.id and s.activa), '') as sucursales_ok,
      coalesce((select string_agg(format('«%s»', t.nombre), ', ' order by t.orden) from public.turnos t
        where t.libro_id = l.id and t.activa), '') as turnos_ok
    from public.libros l where l.id = p_libro and public.tiene_permiso(l.sujeto_id, 'ver')
  ), filas as materialized (
    select f.*, public.normalizar_nombre(f.cuenta) as clave,
      case when public.normalizar_nombre(coalesce(f.sucursal, '')) in ('', 'total') then null
        else public.normalizar_nombre(f.sucursal) end as suc_clave,
      case when public.normalizar_nombre(coalesce(f.turno, '')) in ('', 'total') then null
        else public.normalizar_nombre(f.turno) end as tur_clave,
      coalesce(f.comun_confirmado, f.comun, f.marca, f.compra_comun, false) as es_comun,
      nullif(btrim(coalesce(f.motivo_comun, '')), '') as motivo_com
    from libro, jsonb_to_recordset(p_filas) as f(linea integer, fecha date, concepto text, sentido text,
      importe bigint, cuenta text, motivo text, sucursal text, turno text, comun_confirmado boolean,
      comun boolean, marca boolean, compra_comun boolean, motivo_comun text)
  ), nombres as (
    select c.id, public.normalizar_nombre(c.nombre) as clave from public.cuentas c where c.libro_id = p_libro
    union select c.id, public.normalizar_nombre(c.codigo) from public.cuentas c where c.libro_id = p_libro
    union select mp.cuenta_id, public.normalizar_nombre(mp.nombre) from public.medios_pago mp
      where mp.libro_id = p_libro and mp.estado = 'asignado' and mp.tipo_destino = 'cuenta'
  ), candidatas as (
    select n.clave, c.id, d.dinero, case
      when not c.imputable then 'agrupa varias cuentas. Poné en tu planilla la cuenta puntual.'
      when not d.dinero then 'no es una cuenta de dinero ni una tarjeta. Poné con qué se pagó o dónde se cobró.'
      when not c.activa then 'está desactivada. Reactivala o poné otra cuenta.'
      when c.moneda <> l.moneda_base then format('está en %s y la planilla se importa en %s.', c.moneda, l.moneda_base)
    end as falla
    from libro l, nombres n join public.cuentas c on c.id = n.id,
      lateral (select c.codigo ~ '^(1\.1\.01|2\.1\.02)\.' as dinero) d
    where n.clave in (select f.clave from filas f)
  ), resueltas as (
    select c.clave, count(*) filter (where c.falla is null) as buenas,
      (array_agg(c.id) filter (where c.falla is null))[1] as cuenta_id,
      (array_agg(c.falla order by c.dinero desc))[1] as falla
    from candidatas c group by c.clave
  ), revisadas as (
    select f.*, r.cuenta_id,
      case when suc.id is not null and suc.activa then suc.id end as sucursal_id,
      case when tur.id is not null and tur.activa then tur.id end as turno_id,
      nullif(concat_ws(' ', f.motivo, case
        when coalesce(f.clave, '') = '' or r.buenas = 1 then null
        when r.clave is null then format('No existe una cuenta de dinero ni un medio de pago con cuenta asignada que se llame «%s».', f.cuenta)
        when r.buenas > 1 then format('Hay más de una cuenta que coincide con «%s». Poné el código de la cuenta.', f.cuenta)
        else format('«%s» %s', f.cuenta, r.falla)
      end, case
        when f.fecha < l.fecha_arranque then format('La fecha es anterior al inicio del libro (%s): queda cubierta por los saldos de apertura.',
          to_char(l.fecha_arranque, 'DD/MM/YYYY'))
        when exists (select 1 from public.periodos pe where pe.libro_id = p_libro and pe.aprobado_por is not null
          and pe.mes = date_trunc('month', f.fecha::timestamp)::date)
          then 'Ese mes ya está cerrado; la corrección va como reversa en un mes abierto.'
      end, case
        when f.suc_clave is not null and (suc.id is null or not suc.activa) then format(
          'La sucursal «%s» no existe o está desactivada. Sucursales aceptadas: %s.',
          btrim(f.sucursal), case when l.sucursales_ok = '' then 'vacío/«Total»' else l.sucursales_ok || ' o vacío/«Total»' end)
      end, case
        when f.tur_clave is not null and (tur.id is null or not tur.activa) then format(
          'El turno «%s» no existe o está desactivado. Turnos aceptados: %s.',
          btrim(f.turno), case when l.turnos_ok = '' then 'vacío/«Total»' else l.turnos_ok || ' o vacío/«Total»' end)
      end, case when f.es_comun and f.suc_clave is not null
        then 'Una compra común no puede tener sucursal. Dejá Sucursal vacía o «Total».' end, case
        when f.es_comun and (f.motivo_com is null or length(f.motivo_com) > 300)
          then 'La compra común necesita un motivo de 1 a 300 caracteres.' end, case
        when not f.es_comun and f.motivo_com is not null
          then 'Indicá que la compra es común para cargar un motivo.' end), '') as problema
    from libro l, filas f left join resueltas r on r.clave = f.clave
      left join public.sucursales suc on suc.libro_id = p_libro and suc.nombre_normalizado = f.suc_clave
      left join public.turnos tur on tur.libro_id = p_libro and tur.nombre_normalizado = f.tur_clave
  ), con_huella as (
    select r.*, case when r.problema is null then encode(sha256(convert_to(concat_ws('|', p_libro,
      to_char(r.fecha, 'YYYY-MM-DD'), lower(btrim(regexp_replace(r.concepto, '\s+', ' ', 'g'))), r.sentido, r.importe,
      r.cuenta_id), 'UTF8')), 'hex') end as huella
    from revisadas r
  ), existentes as (
    select p.huella_fila, count(*) as todas, count(*) filter (where case when p.asiento_id is null then not p.descartada
      else not exists (select 1 from public.asientos rev where rev.revierte_a = p.asiento_id) end) as vigentes
    from public.propuestas p
    where p.libro_id = p_libro and p.huella_fila in (select h.huella from con_huella h) group by p.huella_fila
  ), numeradas as (
    select h.*, coalesce(e.todas, 0) as todas, coalesce(e.vigentes, 0) as vigentes,
      row_number() over misma as k, first_value(h.linea) over misma as primera
    from con_huella h left join existentes e on e.huella_fila = h.huella
    window misma as (partition by h.huella order by h.linea)
  ), clasificadas as (
    select n.*, case when n.problema is not null then 'con_problema' when n.k <= n.vigentes then 'ya_importada'
      when n.k >= 2 then 'repetida_en_archivo' else 'lista' end as estado
    from numeradas n
  )
  select c.linea, c.estado, c.problema, case when c.estado = 'repetida_en_archivo' then c.primera end,
    c.estado = 'lista' or (c.estado <> 'con_problema' and c.linea = any(p_incluir)),
    case when c.problema is null then c.cuenta_id end, regla.contrapartida_id, regla.id, c.huella, c.todas,
    case when c.es_comun then null else c.sucursal_id end, c.turno_id, c.es_comun,
    case when c.es_comun then c.motivo_com end
  from clasificadas c left join lateral (
    select r.id, r.contrapartida_id from public.reglas r
    where c.problema is null and r.libro_id = p_libro and r.activa and r.campo = 'concepto'
      and position(r.patron in lower(c.concepto)) > 0
    order by length(r.patron) desc, r.aprobada_en, r.id limit 1
  ) regla on regla.contrapartida_id <> c.cuenta_id
  order by c.linea;
$$;

create function finperz_privado.parchear_funcion_266(p_firma regprocedure, p_ancla text, p_nuevo text)
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma);
begin
  if (length(v_def) - length(replace(v_def, p_ancla, ''))) <> length(p_ancla) then
    raise exception 'Falta el ancla única en %', p_firma;
  end if;
  execute replace(v_def, p_ancla, p_nuevo);
end;
$$;

select finperz_privado.parchear_funcion_266('finperz_privado.importar_planilla(uuid,jsonb)'::regprocedure,
  $a$    insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
      cuenta_origen_id, contrapartida_id, regla_id, huella_fila)
    select p_libro, v_id, f.linea, f.fecha, btrim(f.concepto), f.sentido, f.importe,
      a.cuenta_id, a.contrapartida_id, a.regla_id, a.huella_fila
    from jsonb_to_recordset(v_analisis) as a(linea integer, entra boolean, cuenta_id uuid, contrapartida_id uuid,
        regla_id uuid, huella_fila text)$a$,
  $a$    insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
      cuenta_origen_id, contrapartida_id, regla_id, huella_fila, sucursal_id, turno_id, comun_confirmado, motivo_comun)
    select p_libro, v_id, f.linea, f.fecha, btrim(f.concepto), f.sentido, f.importe,
      a.cuenta_id, a.contrapartida_id, a.regla_id, a.huella_fila,
      a.sucursal_id, a.turno_id, coalesce(a.comun_confirmado, false), a.motivo_comun
    from jsonb_to_recordset(v_analisis) as a(linea integer, entra boolean, cuenta_id uuid, contrapartida_id uuid,
        regla_id uuid, huella_fila text, sucursal_id uuid, turno_id uuid, comun_confirmado boolean, motivo_comun text)$a$);

select finperz_privado.parchear_funcion_266('finperz_privado.verificar_dimension_propuesta()'::regprocedure,
  $a$  if new.comun_confirmado and (v_cuenta.id is null or v_cuenta.rol is distinct from 'cmv') then raise sqlstate 'FZ400' using message = 'La compra común solo vale para mercadería (5.1.01).'; end if;$a$,
  $a$  if new.comun_confirmado and (v_cuenta.id is null or v_cuenta.rol is distinct from 'cmv')
     and not (new.asiento_id is null and exists (select 1 from public.importaciones i
       where i.id = new.importacion_id and i.libro_id = new.libro_id and i.formato = 'planilla_generica')) then
    raise sqlstate 'FZ400' using message = 'La compra común solo vale para mercadería (5.1.01).';
  end if;$a$);

select finperz_privado.parchear_funcion_266('finperz_privado.guardar_y_confirmar_lote_planilla(uuid,jsonb)'::regprocedure,
  $a$         md5(string_agg(p.id::text || ':' || coalesce(p.contrapartida_id::text, '-'), ',' order by p.id))$a$,
  $a$         md5(string_agg(concat_ws(':', p.id::text, coalesce(p.contrapartida_id::text, '-'),
           coalesce(p.sucursal_id::text, '-'), coalesce(p.turno_id::text, '-'), p.comun_confirmado::text,
           coalesce(p.motivo_comun, '-')), ',' order by p.id))$a$);

select finperz_privado.parchear_funcion_266('finperz_privado.guardar_y_confirmar_lote_planilla(uuid,jsonb)'::regprocedure,
  $a$  for v_asignacion in
    select distinct on ((a->>'id')::uuid) (a->>'id')::uuid as id, (a->>'cuenta')::uuid as cuenta
    from jsonb_array_elements(v_asignaciones) with ordinality as t(a, orden)
    order by (a->>'id')::uuid, orden desc
  loop
    perform finperz_privado.corregir_propuesta(v_asignacion.id, v_asignacion.cuenta,
      null, null, null, false, null, null, null);
  end loop;$a$,
  $a$  for v_asignacion in
    select distinct on ((a->>'id')::uuid) (a->>'id')::uuid as id, nullif(a->>'cuenta', '')::uuid as cuenta, a as datos,
      (a ? 'sucursal_id' or a ? 'turno_id' or a ? 'comun_confirmado' or a ? 'motivo_comun') as tiene_dims
    from jsonb_array_elements(v_asignaciones) with ordinality as t(a, orden)
    order by (a->>'id')::uuid, orden desc
  loop
    if v_asignacion.cuenta is not null or v_asignacion.tiene_dims then
      perform finperz_privado.corregir_propuesta(v_asignacion.id, v_asignacion.cuenta,
        null, null, null, false, null, null, null, v_asignacion.datos);
    end if;
  end loop;$a$);

select finperz_privado.parchear_funcion_266('finperz_privado.guardar_y_confirmar_lote_planilla(uuid,jsonb)'::regprocedure,
  $a$  v_confirmacion := finperz_privado.confirmar_lote_planilla(p_libro, v_importacion, to_jsonb(v_ids));$a$,
  $a$  if exists (select 1 from public.propuestas p join public.cuentas c on c.id = p.contrapartida_id
    where p.id = any(v_ids) and c.tipo not in ('ingreso', 'egreso')
      and (p.sucursal_id is not null or p.turno_id is not null or p.comun_confirmado or p.motivo_comun is not null)) then
    raise sqlstate 'FZ400' using message = 'Sucursal, turno y compra común solo van en una cuenta de resultado.';
  end if;
  v_confirmacion := finperz_privado.confirmar_lote_planilla(p_libro, v_importacion, to_jsonb(v_ids));$a$);

select finperz_privado.parchear_funcion_266('finperz_privado.confirmar_lote_planilla(uuid,uuid,jsonb)'::regprocedure,
  $a$  -- confirmar_propuestas admite hasta 500 por vez; todas las tandas van en esta misma transacción.
  for v_desde in 1..cardinality(v_con_cuenta) by 500 loop$a$,
  $a$  if exists (select 1 from public.propuestas p join public.cuentas c on c.id = p.contrapartida_id
    where p.id = any(v_con_cuenta) and c.tipo not in ('ingreso', 'egreso')
      and (p.sucursal_id is not null or p.turno_id is not null or p.comun_confirmado or p.motivo_comun is not null)) then
    raise sqlstate 'FZ400' using message = 'Sucursal, turno y compra común solo van en una cuenta de resultado.';
  end if;
  -- confirmar_propuestas admite hasta 500 por vez; todas las tandas van en esta misma transacción.
  for v_desde in 1..cardinality(v_con_cuenta) by 500 loop$a$);

select finperz_privado.parchear_funcion_266('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure,
  $a$      'importar_fudo', 'confirmar_resumen_ventas_fudo')$a$,
  $a$      'importar_fudo', 'importar_planilla', 'confirmar_resumen_ventas_fudo')$a$);

drop function finperz_privado.parchear_funcion_266(regprocedure,text,text);
revoke all on function public.analizar_planilla(uuid, jsonb, integer[])
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.analizar_planilla(uuid, jsonb, integer[]) to authenticated;
commit;

-- R1.4b (#219): importar movimientos desde una planilla con la cuenta en cada fila. Entran siempre como
-- propuestas pendientes (G8); lo que no va queda afuera con su motivo y lo ya importado se reconoce por fila.

-- 1. Formato nuevo. Solo la planilla puede no tener una única cuenta de origen en la cabecera.
alter table public.importaciones
  drop constraint importaciones_formato_check,
  add constraint importaciones_formato_check
    check (formato in ('csv_generico', 'mercado_pago_r0', 'mercado_pago_movimientos', 'mercado_pago_ventas',
      'fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja', 'planilla_generica')),
  alter column cuenta_origen_id drop not null,
  add constraint importaciones_cuenta_origen_requerida
    check (cuenta_origen_id is not null or formato = 'planilla_generica');

-- Una planilla sin títulos empieza en la fila 1; los demás formatos siguen desde la 2.
alter table public.propuestas
  add column huella_fila text check (huella_fila ~ '^[0-9a-f]{64}$'),
  drop constraint propuestas_linea_check,
  add constraint propuestas_linea_check check (linea >= 2 or (linea = 1 and huella_fila is not null));
create index propuestas_huella_fila on public.propuestas (libro_id, huella_fila) where huella_fila is not null;

-- 2. Análisis único para la vista previa y la importación. Corre con los permisos de quien llama (RLS).
create function public.normalizar_nombre(p_texto text)
returns text language sql immutable set search_path = '' as $$
  select btrim(regexp_replace(regexp_replace(normalize(lower(p_texto), NFD), '[\u0300-\u036f]', '', 'g'), '\s+', ' ', 'g'));
$$;

create function public.analizar_planilla(p_libro uuid, p_filas jsonb, p_incluir integer[])
returns table (linea integer, estado text, motivo text, igual_a integer, entra boolean, cuenta_id uuid,
  contrapartida_id uuid, regla_id uuid, huella_fila text, previas bigint)
language sql stable set search_path = '' as $$
  with libro as materialized (
    select l.id, l.fecha_arranque, l.moneda_base from public.libros l
    where l.id = p_libro and public.tiene_permiso(l.sujeto_id, 'ver')
  ), filas as materialized (
    select f.*, public.normalizar_nombre(f.cuenta) as clave
    from libro, jsonb_to_recordset(p_filas) as f(linea integer, fecha date, concepto text, sentido text,
      importe bigint, cuenta text, motivo text)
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
    select f.*, r.cuenta_id, nullif(concat_ws(' ', f.motivo, case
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
      end), '') as problema
    from libro l, filas f left join resueltas r on r.clave = f.clave
  ), con_huella as (
    select r.*, case when r.problema is null then encode(sha256(convert_to(concat_ws('|', p_libro,
      to_char(r.fecha, 'YYYY-MM-DD'), lower(btrim(regexp_replace(r.concepto, '\s+', ' ', 'g'))), r.sentido, r.importe,
      r.cuenta_id), 'UTF8')), 'hex') end as huella
    from revisadas r
  ), existentes as (
    -- Cuentan las pendientes y las confirmadas vigentes; una descartada o con asiento revertido no bloquea.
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
    case when c.problema is null then c.cuenta_id end, regla.contrapartida_id, regla.id, c.huella, c.todas
  from clasificadas c left join lateral (
    select r.id, r.contrapartida_id from public.reglas r
    where c.problema is null and r.libro_id = p_libro and r.activa and r.campo = 'concepto'
      and position(r.patron in lower(c.concepto)) > 0
    order by length(r.patron) desc, r.aprobada_en, r.id limit 1
  ) regla on regla.contrapartida_id <> c.cuenta_id
  order by c.linea;
$$;

-- 3. Importación parcial en una sola transacción: vuelve a analizar todo, sin confiar en la vista previa.
create function finperz_privado.importar_planilla(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_id uuid;
  v_analisis jsonb;
  v_conteos jsonb;
  v_importadas integer;
  v_seleccion text;
begin
  -- Bloquea el libro: ni un cierre de mes ni otra importación se cruzan entre el análisis y el alta.
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();

  select coalesce(jsonb_agg(to_jsonb(a) order by a.linea), '[]'), count(*) filter (where a.entra),
    string_agg(a.linea || ':' || a.previas, ',' order by a.linea) filter (where a.entra),
    jsonb_build_object('ya_importadas', count(*) filter (where a.estado = 'ya_importada'),
      'repetidas_en_archivo', count(*) filter (where a.estado = 'repetida_en_archivo'),
      'con_problema', count(*) filter (where a.estado = 'con_problema'))
    into v_analisis, v_importadas, v_seleccion, v_conteos
  from public.analizar_planilla(p_libro, p_datos->'filas',
    array(select valor::integer from jsonb_array_elements_text(p_datos->'incluir_lineas') as valor)) a;

  if v_importadas > 0 then
    -- La huella suma mapeo y selección (con las copias previas de cada fila) para no frenar otro intento legítimo.
    insert into public.importaciones (libro_id, formato, huella, nombre_archivo, filas, importado_por, actor_tipo, canal)
    values (p_libro, 'planilla_generica', encode(sha256(convert_to(
        concat_ws('|', p_datos->>'huella', p_datos->'lectura', v_seleccion), 'UTF8')), 'hex'),
      btrim(p_datos->>'nombre_archivo'), v_importadas, auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
    returning id into v_id;
    insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
      cuenta_origen_id, contrapartida_id, regla_id, huella_fila)
    select p_libro, v_id, f.linea, f.fecha, btrim(f.concepto), f.sentido, f.importe,
      a.cuenta_id, a.contrapartida_id, a.regla_id, a.huella_fila
    from jsonb_to_recordset(v_analisis) as a(linea integer, entra boolean, cuenta_id uuid, contrapartida_id uuid,
        regla_id uuid, huella_fila text)
      join jsonb_to_recordset(p_datos->'filas') as f(linea integer, fecha date, concepto text, sentido text, importe bigint)
        on f.linea = a.linea
    where a.entra;
  end if;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_planilla', v_conteos || jsonb_build_object(
    'importacion_id', v_id, 'libro_id', p_libro, 'huella_archivo', p_datos->>'huella', 'importadas', v_importadas));
  return jsonb_build_object('id', v_id, 'importadas', v_importadas, 'analisis', (
    select coalesce(jsonb_agg(fila - '{huella_fila,previas}'::text[]), '[]') from jsonb_array_elements(v_analisis) fila));
end;
$$;

-- 4. Lote: confirma lo pendiente que ya tiene cuenta contable y deja intacto el resto.
create function finperz_privado.confirmar_lote_planilla(p_libro uuid, p_importacion uuid, p_ids jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_pedidas uuid[] := array(select distinct valor::uuid from jsonb_array_elements_text(p_ids) as valor);
  v_pendientes integer;
  v_con_cuenta uuid[];
  v_asientos jsonb := '[]';
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if p_importacion is not null and not exists (select 1 from public.importaciones
    where id = p_importacion and libro_id = p_libro and formato = 'planilla_generica') then raise no_data_found; end if;

  select count(*), coalesce(array_agg(p.id order by p.fecha, p.linea, p.id) filter (where p.contrapartida_id is not null), '{}')
    into v_pendientes, v_con_cuenta
  from public.propuestas p join public.importaciones i on i.id = p.importacion_id
  where p.libro_id = p_libro and i.formato = 'planilla_generica' and p.asiento_id is null and not p.descartada
    and (p_importacion is null or p.importacion_id = p_importacion) and (p_ids is null or p.id = any(v_pedidas));
  if p_ids is not null and v_pendientes <> cardinality(v_pedidas) then
    raise sqlstate 'FZ409' using message = 'Alguna de las filas elegidas ya no está pendiente en este lote. Actualizá la bandeja.';
  end if;

  -- confirmar_propuestas admite hasta 500 por vez; todas las tandas van en esta misma transacción.
  for v_desde in 1..cardinality(v_con_cuenta) by 500 loop
    v_asientos := v_asientos || (finperz_privado.confirmar_propuestas(p_libro,
      to_jsonb(v_con_cuenta[v_desde:v_desde + 499]))->'asientos');
  end loop;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_lote_planilla', jsonb_build_object('libro_id', p_libro,
    'importacion_id', p_importacion, 'confirmadas', cardinality(v_con_cuenta), 'sin_cuenta', v_pendientes - cardinality(v_con_cuenta)));
  return jsonb_build_object('confirmadas', cardinality(v_con_cuenta), 'asientos', v_asientos,
    'sin_cuenta', v_pendientes - cardinality(v_con_cuenta));
end;
$$;

create function finperz_privado.descartar_propuesta_planilla(p_libro uuid, p_propuesta uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_propuesta public.propuestas;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select p.* into v_propuesta from public.propuestas p join public.importaciones i on i.id = p.importacion_id
    where p.id = p_propuesta and p.libro_id = p_libro and i.formato = 'planilla_generica' for update of p;
  if not found then raise no_data_found; end if;
  if v_propuesta.asiento_id is not null or v_propuesta.descartada then
    raise sqlstate 'FZ409' using message = 'Solo se descarta una fila pendiente. Si ya está confirmada, revertí su asiento.';
  end if;
  update public.propuestas set descartada = true, motivo_descarte = 'descartada_en_planilla' where id = p_propuesta;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'descartar_propuesta_planilla', jsonb_build_object(
    'libro_id', p_libro, 'propuesta_id', p_propuesta, 'importacion_id', v_propuesta.importacion_id));
  return jsonb_build_object('id', p_propuesta, 'descartada', true);
end;
$$;

-- 5. Cambios puntuales: guarda de pase contra sí misma y comandos nuevos. No se suman a la lista de la IA:
-- ejecutar_comando se los rechaza a cualquier actor que no sea persona (G8).
do $migracion$
declare
  v_funcion regprocedure;
  v_def text;
  v_ancla text;
  v_antes text;
  v_despues text;
begin
  for v_funcion, v_ancla, v_antes, v_despues in values
    ('finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)'::regprocedure,
      '  if v_patron is not null and position(v_patron in lower(v_propuesta.concepto)) = 0 then',
      $n$  if p_cuenta = v_propuesta.cuenta_origen_id then
    raise sqlstate 'FZ400' using message = 'La cuenta contable no puede ser la misma cuenta o medio de pago de origen.';
  end if;
$n$, ''),
    ('finperz_privado.confirmar_propuestas(uuid,jsonb)'::regprocedure,
      '    perform finperz_privado.exigir_confirmacion(v_propuesta);', '', $n$
    if v_propuesta.contrapartida_id = v_propuesta.cuenta_origen_id then
      raise sqlstate 'FZ400' using message = format(
        'Línea %s: La cuenta contable no puede ser la misma cuenta o medio de pago de origen.', v_propuesta.linea);
    end if;$n$),
    ('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure, $a$    when 'confirmar_resumenes_ventas_fudo_lote' then$a$,
      $n$    when 'importar_planilla' then
      respuesta := finperz_privado.importar_planilla((p_datos->>'libro_id')::uuid, p_datos);
    when 'confirmar_lote_planilla' then
      respuesta := finperz_privado.confirmar_lote_planilla(
        (p_datos->>'libro_id')::uuid, (p_datos->>'importacion_id')::uuid, p_datos->'propuestas');
    when 'descartar_propuesta_planilla' then
      respuesta := finperz_privado.descartar_propuesta_planilla(
        (p_datos->>'libro_id')::uuid, (p_datos->>'propuesta_id')::uuid);
$n$, '')
  loop
    v_def := pg_get_functiondef(v_funcion);
    if (length(v_def) - length(replace(v_def, v_ancla, ''))) <> length(v_ancla) then
      raise exception 'No se encontró el cambio esperado para %', v_funcion;
    end if;
    execute replace(v_def, v_ancla, v_antes || v_ancla || v_despues);
  end loop;
end
$migracion$;

revoke all on function finperz_privado.importar_planilla(uuid, jsonb), finperz_privado.confirmar_lote_planilla(uuid, uuid, jsonb),
  finperz_privado.descartar_propuesta_planilla(uuid, uuid), public.normalizar_nombre(text),
  public.analizar_planilla(uuid, jsonb, integer[]) from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.normalizar_nombre(text), public.analizar_planilla(uuid, jsonb, integer[]) to authenticated;

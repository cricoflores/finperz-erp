-- #343: reporte de movimientos de Mercado Pago con bloque de saldos. Guarda cada renglón con su posición, su clave por
-- billetera y su condición (lista, de a una, revisar). Nada se asienta al importar y ningún renglón crea ventas.
-- El formato viejo, sin saldos, sigue por el camino de R1; lo que acá queda para revisar lo relaciona #344.

alter table public.importaciones add column mp_resumen jsonb;
comment on column public.importaciones.mp_resumen is 'MP: saldos del archivo, conteos, días de mes cerrado y días anteriores al inicio del libro.';

alter table public.ventas_pasarela add column if not exists marketplace text
  check (marketplace is null or length(btrim(marketplace)) between 1 and 60);
comment on column public.ventas_pasarela.marketplace is 'MP: marketplace. «MELI» es Delivery. Vacío hasta que lo complete el reporte de cobros.';

alter table public.movimientos_mp
  add column linea integer check (linea >= 1),
  add column mp_clave text check (mp_clave ~ '^[0-9a-f]{64}$'),
  add column venta_pasarela_id uuid,
  add column condicion text check (condicion in ('lista', 'de_a_una', 'revisar')),
  add constraint movimientos_mp_condicion_con_propuesta check (
    condicion is null or (condicion = 'revisar' and propuesta_id is null) or (condicion <> 'revisar' and propuesta_id is not null));
create unique index movimientos_mp_importacion_linea_unica on public.movimientos_mp (importacion_id, linea) where linea is not null;
comment on column public.movimientos_mp.linea is 'Posición del renglón en el archivo. Vacía en lo importado antes de #343.';
comment on column public.movimientos_mp.venta_pasarela_id is
  'Cobro conocido al importar, del mismo libro y billetera. La cuidan dos triggers: una clave foránea taparía el control que impide vaciar ventas_pasarela.';
comment on column public.movimientos_mp.condicion is 'Cómo se confirma. Vacía en los renglones del formato sin saldos.';

-- Cumplen el papel de la clave foránea en los dos sentidos. El cobro queda tomado para que no se borre mientras se lo relaciona.
create function finperz_privado.exigir_venta_del_movimiento_mp() returns trigger language plpgsql set search_path = '' as $$
begin
  perform 1 from public.ventas_pasarela v
    where v.id = new.venta_pasarela_id and v.libro_id = new.libro_id and v.billetera_mp_id = new.billetera_mp_id for key share;
  if not found then
    raise foreign_key_violation using constraint = 'movimientos_mp_venta_pasarela_fk', table = 'movimientos_mp', schema = 'public',
      message = 'El cobro relacionado tiene que existir en el mismo libro y en la misma billetera.';
  end if;
  return new;
end;
$$;
create trigger movimientos_mp_venta_del_libro before insert or update of venta_pasarela_id, libro_id, billetera_mp_id
  on public.movimientos_mp for each row when (new.venta_pasarela_id is not null)
  execute function finperz_privado.exigir_venta_del_movimiento_mp();

create function finperz_privado.proteger_venta_relacionada_mp() returns trigger language plpgsql set search_path = '' as $$
begin
  -- Si se borra el libro entero, sus movimientos se van con él.
  if exists (select 1 from public.movimientos_mp m join public.libros l on l.id = m.libro_id where m.venta_pasarela_id = old.id) then
    raise foreign_key_violation using constraint = 'movimientos_mp_venta_pasarela_fk', table = 'ventas_pasarela', schema = 'public',
      message = 'El cobro está relacionado con un movimiento de Mercado Pago: no se puede borrar.';
  end if;
  return old;
end;
$$;
create trigger ventas_pasarela_relacionada before delete on public.ventas_pasarela
  for each row execute function finperz_privado.proteger_venta_relacionada_mp();
create index movimientos_mp_venta_pasarela on public.movimientos_mp (venta_pasarela_id) where venta_pasarela_id is not null;

-- Cada renglón ocupa una sola posición. El formato viejo puede no traerla: vale el orden del archivo.
create function finperz_privado.exigir_lineas_mp(p_datos jsonb) returns void language plpgsql immutable set search_path = '' as $$
begin
  if jsonb_typeof(p_datos->'filas') = 'array' and (
    select count(*) <> count(distinct x.linea) or min(x.linea) < 2 from (
      select coalesce((f->>'linea')::integer, case when not p_datos ? 'resumen' then n::integer + 1 end) as linea
      from jsonb_array_elements(p_datos->'filas') with ordinality as e(f, n)) x
  ) then
    raise sqlstate 'FZ400' using message = 'El reporte de Mercado Pago trae una línea repetida o sin número. No se importó nada.';
  end if;
end;
$$;

-- El renglón se reconoce por billetera, fecha, tipo, operación, importe con signo y número de repetición dentro del archivo.
create function finperz_privado.clave_movimiento_mp(
  p_billetera uuid, p_fecha date, p_tipo text, p_operacion text, p_monto bigint, p_repeticion bigint
) returns text language sql stable set search_path = '' as $$
  select encode(sha256(convert_to('v1:mp_mov|' || p_billetera::text || '|' || to_char(p_fecha, 'YYYY-MM-DD') || '|' || lower(btrim(p_tipo))
    || '|' || coalesce(btrim(p_operacion), '') || '|' || p_monto::text || '|' || p_repeticion::text, 'UTF8')), 'hex');
$$;

-- BACKFILL_MP_CLAVE_INICIO
update public.movimientos_mp m
  set mp_clave = finperz_privado.clave_movimiento_mp(m.billetera_mp_id, m.fecha, m.tipo_transaccion, m.operacion_mp_id, m.monto_neto_centavos, r.k)
  from (
    select id, row_number() over (
      partition by importacion_id, billetera_mp_id, fecha, lower(btrim(tipo_transaccion)), btrim(operacion_mp_id), monto_neto_centavos
      order by creado_en, id) as k
    from public.movimientos_mp
  ) r
  where r.id = m.id and m.mp_clave is null;
-- BACKFILL_MP_CLAVE_FIN
alter table public.movimientos_mp
  alter column mp_clave set not null,
  drop constraint movimientos_mp_operacion_unica,
  add constraint movimientos_mp_clave_unica unique (libro_id, billetera_mp_id, mp_clave);

-- Criterios contables de #326, filas 1 a 4, 7, 11 y 14 a 16. Lo que no se reconoce va a revisar: nunca se adivina.
create function finperz_privado.clasificar_movimiento_mp(
  p_tipo text, p_monto bigint, p_venta public.ventas_pasarela, out destino text, out condicion text, out aviso text
) language plpgsql immutable set search_path = '' as $$
declare
  v_tipo text := finperz_privado.normalizar_texto_mp(p_tipo);
  v_a_liquidar text := case when upper(btrim(p_venta.marketplace)) = 'MELI' then 'delivery' else 'a_liquidar' end;
begin
  condicion := 'revisar';
  if p_monto = 0 then
    aviso := 'El renglón no mueve plata.';
  elsif v_tipo ~ '\y(prestamos?|mercado credito)\y' or (p_monto < 0 and v_tipo ~ '\ycuotas?\y') then
    aviso := case when p_monto < 0 then 'Parece cuota de préstamo: separá capital e intereses.' else 'Parece un préstamo recibido.' end;
  elsif v_tipo ~ '^retencion' and p_monto < 0 then
    if v_tipo ~ '\y(ganancias|iva|suss|seguridad social|sellos|cheques?|debitos?|creditos?|monotributo)\y' then
      aviso := 'Es una retención de otro impuesto: elegí la cuenta.';
    elsif v_tipo !~ '\y(iibb|ingresos brutos|sircreb)\y' then
      aviso := 'Retención sin impuesto identificado: puede ser plata retenida por un reclamo.';
    else
      destino := 'sircreb'; condicion := 'de_a_una';
      aviso := 'Retención: la norma y la alícuota están a validar.';
    end if;
  elsif v_tipo ~ '^rendimiento' and p_monto > 0 then
    destino := 'intereses_ganados'; condicion := 'lista';
  elsif v_tipo ~ '^(retiro|extraccion)' then
    aviso := 'Retiro sin destino identificado.';
  elsif v_tipo ~ '^transferencia' or p_venta.tipo_operacion = 'account_fund' then
    aviso := 'Falta identificar de quién viene o a quién va.';
  elsif p_monto > 0 and v_tipo ~ '^(liquidacion|acreditacion)(( de)? (dinero|ventas?|cobros?|qr|point|delivery))?$' then
    destino := v_a_liquidar; condicion := 'lista';
  elsif p_monto < 0 and v_tipo ~ '\y(devolucion|reembolso|contracargo|reclamo|cancelad|anulad)' then
    if -p_monto <= p_venta.bruto_centavos
      and (p_venta.estado in ('refunded', 'charged_back') or p_venta.devuelto_centavos > 0 or p_venta.contracargo_id is not null) then
      destino := v_a_liquidar; condicion := 'lista';
    else
      aviso := 'Parece una devolución: falta conocer el cobro o su estado.';
    end if;
  else
    aviso := 'Tipo de movimiento desconocido.';
  end if;
end;
$$;

create function finperz_privado.importar_reporte_movimientos_mp(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_contexto record; v_billetera public.billeteras_mp; v_anterior public.importaciones;
  v_saldos jsonb; v_cuentas jsonb; v_filas jsonb; v_resumen jsonb; v_id uuid; v_aviso text;
begin
  -- El libro queda tomado: dos subidas simultáneas se ordenan y la segunda ve lo que cargó la primera.
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();
  if v_contexto.actor_tipo <> 'persona' then
    raise insufficient_privilege using constraint = 'movimientos_mp_solo_persona',
      message = 'El reporte de movimientos de Mercado Pago lo importa una persona.';
  end if;
  select * into v_billetera from public.billeteras_mp where id = (p_datos->>'billetera_id')::uuid and libro_id = p_libro;
  if not found then
    raise sqlstate 'FZ400' using message = 'billetera_id: elegí una billetera de Mercado Pago configurada en este libro.';
  end if;
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_billetera.cuenta_disponible_id) then
    raise sqlstate 'FZ409' using message = 'La cuenta disponible de la billetera no está activa ni es imputable.';
  end if;

  select * into v_anterior from public.importaciones
    where libro_id = p_libro and formato = 'mercado_pago_movimientos' and huella = p_datos->>'huella' and reemplazada_por is null;
  if found then
    select format('Este archivo ya se importó en %s el %s.', c.nombre,
        to_char(v_anterior.importado_en at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY')) into v_aviso
      from public.cuentas c where c.id = v_anterior.cuenta_origen_id;
    if v_anterior.cuenta_origen_id <> v_billetera.cuenta_disponible_id then
      raise sqlstate 'FZ409' using message = v_aviso || ' Revisá la cuenta elegida o el archivo.';
    end if;
    return jsonb_build_object('id', v_anterior.id, 'insertadas', 0, 'propuestas', 0, 'traspasos', 0, 'repetida', true,
      'importado_en', v_anterior.importado_en, 'resumen', v_anterior.mp_resumen, 'aviso', v_aviso || ' No se creó ninguna propuesta nueva.');
  end if;

  if jsonb_typeof(p_datos->'filas') is distinct from 'array' or jsonb_array_length(p_datos->'filas') not between 1 and 5000 then
    raise sqlstate 'FZ400' using message = 'El reporte de Mercado Pago tiene que traer entre 1 y 5000 movimientos.';
  end if;
  -- Del pedido se guardan solo los cuatro saldos, y los cuatro tienen que ser enteros.
  select jsonb_object_agg(k, (p_datos->'resumen'->>k)::bigint::text) into v_saldos
    from unnest(array['saldo_inicial_centavos', 'creditos_centavos', 'debitos_centavos', 'saldo_final_centavos']) k
    where p_datos->'resumen'->>k ~ '^-?\d{1,18}$';
  if v_saldos is null or not v_saldos ?& array['saldo_inicial_centavos', 'creditos_centavos', 'debitos_centavos', 'saldo_final_centavos'] then
    raise sqlstate 'FZ400' using
      message = 'El saldo de Mercado Pago no cierra: falta alguno de los cuatro saldos o no es un importe válido. No se importó nada.';
  end if;
  if ((v_saldos->>'saldo_inicial_centavos')::numeric
      + (select sum((f->>'monto_neto_centavos')::numeric) from jsonb_array_elements(p_datos->'filas') f))
    is distinct from (v_saldos->>'saldo_final_centavos')::numeric then
    raise sqlstate 'FZ400' using message = 'El saldo de Mercado Pago no cierra. No se importó nada.';
  end if;
  -- Los débitos se comparan sin signo: el reporte los trae negativos, y en positivo dicen lo mismo.
  if (select (sum(greatest(m, 0)), sum(greatest(-m, 0))) is distinct from
        ((v_saldos->>'creditos_centavos')::numeric, abs((v_saldos->>'debitos_centavos')::numeric))
      from (select (f->>'monto_neto_centavos')::numeric as m from jsonb_array_elements(p_datos->'filas') f) x) then
    raise sqlstate 'FZ400' using
      message = 'Los créditos o débitos del reporte de Mercado Pago no coinciden con la suma de sus movimientos. No se importó nada.';
  end if;

  -- Cuentas que se pueden proponer. La de Delivery se crea la primera vez que un cobro la necesita, en una sentencia
  -- aparte: la consulta que sigue tiene que verla.
  if exists (select 1 from public.ventas_pasarela v
      join jsonb_array_elements(p_datos->'filas') f on btrim(f->>'operacion_mp_id') = v.operacion_id
      where v.libro_id = p_libro and v.billetera_mp_id = v_billetera.id and upper(btrim(v.marketplace)) = 'MELI') then
    perform finperz_privado.asegurar_cuenta_cobro(p_libro, 'mercado_pago_delivery');
  end if;
  select jsonb_object_agg(x.destino, x.id) into v_cuentas from (
    select 'a_liquidar' as destino, v_billetera.cuenta_acreditar_id as id
    union all select case rol when 'mp_delivery_a_acreditar' then 'delivery' else rol end, id from public.cuentas
      where libro_id = p_libro and rol in ('sircreb', 'mp_delivery_a_acreditar')
    union all select renglon_resultado, id from public.cuentas
      where libro_id = p_libro and es_base and imputable and renglon_resultado = 'intereses_ganados'
  ) x where finperz_privado.cuenta_para_propuestas(v_libro, x.id);

  with crudas as (
    select (f->>'linea')::integer as linea, (f->>'fecha')::date as fecha, btrim(f->>'tipo_transaccion') as tipo,
      btrim(f->>'operacion_mp_id') as operacion, nullif(btrim(f->>'contraparte'), '') as contraparte,
      (f->>'monto_neto_centavos')::bigint as monto, (f->>'saldo_centavos')::bigint as saldo
    from jsonb_array_elements(p_datos->'filas') f
  ), claves as (
    select c.*, finperz_privado.clave_movimiento_mp(v_billetera.id, fecha, tipo, operacion, monto,
      row_number() over (partition by fecha, lower(tipo), operacion, monto order by linea)) as clave
    from crudas c
  ), marcadas as (
    select c.*, case
      when exists (select 1 from public.movimientos_mp m
        where m.libro_id = p_libro and m.billetera_mp_id = v_billetera.id and m.mp_clave = c.clave) then 'ya_cargada'
      when c.fecha < v_libro.fecha_arranque then 'anterior'
      when exists (select 1 from public.periodos p where p.libro_id = p_libro
        and p.mes = date_trunc('month', c.fecha::timestamp)::date and p.aprobado_por is not null) then 'cerrada'
      else 'nueva' end as situacion
    from claves c
  )
  select jsonb_agg(to_jsonb(m) || jsonb_build_object('venta_id', v.id, 'cuenta_id', v_cuentas->>k.destino,
      'condicion', case when v_cuentas->>k.destino is null then 'revisar' else k.condicion end,
      'aviso', case when k.destino is not null and v_cuentas->>k.destino is null
        then 'Falta una cuenta activa del plan para proponer este movimiento.' else k.aviso end) order by m.linea)
    into v_filas
    from marcadas m
    left join public.ventas_pasarela v on v.libro_id = p_libro and v.pasarela = 'mercado_pago'
      and v.billetera_mp_id = v_billetera.id and v.operacion_id = m.operacion
    cross join lateral finperz_privado.clasificar_movimiento_mp(m.tipo, m.monto, v) k;

  with filas as (
    select * from jsonb_to_recordset(v_filas) as x(fecha date, monto bigint, situacion text, cuenta_id uuid)
  ), dias as (
    select situacion, jsonb_agg(jsonb_build_object('fecha', fecha, 'renglones', n, 'neto_centavos', neto::text, 'motivo',
        case situacion when 'cerrada' then format('Período cerrado (%s)', to_char(fecha, 'MM/YYYY'))
          else format('Anterior al inicio del libro (%s)', to_char(v_libro.fecha_arranque, 'DD/MM/YYYY')) end) order by fecha) as detalle
    from (select situacion, fecha, count(*) as n, sum(monto) as neto from filas
      where situacion in ('cerrada', 'anterior') group by situacion, fecha) d
    group by situacion
  )
  select v_saldos || jsonb_build_object('leidas', count(*), 'nuevas', count(*) filter (where situacion = 'nueva'),
      'ya_cargadas', count(*) filter (where situacion = 'ya_cargada'),
      'propuestas', count(*) filter (where situacion = 'nueva' and cuenta_id is not null),
      'a_revisar', count(*) filter (where situacion = 'nueva' and cuenta_id is null),
      'dias_rechazados', coalesce((select detalle from dias where situacion = 'cerrada'), '[]'::jsonb),
      'efecto_saldo_centavos', coalesce(sum(monto) filter (where situacion = 'cerrada'), 0)::text,
      'filas_anteriores_inicio', count(*) filter (where situacion = 'anterior'),
      'dias_anteriores_inicio', coalesce((select detalle from dias where situacion = 'anterior'), '[]'::jsonb))
    into v_resumen from filas;
  v_aviso := nullif(concat_ws(' ',
    case when v_resumen->'dias_rechazados' <> '[]'::jsonb
      then 'Hay renglones de períodos cerrados que no se importaron: el saldo del libro puede diferir del de Mercado Pago.' end,
    case when v_resumen->'dias_anteriores_inicio' <> '[]'::jsonb
      then format('Los renglones anteriores al inicio del libro (%s) no se importaron: quedan cubiertos por los saldos de apertura.',
        to_char(v_libro.fecha_arranque, 'DD/MM/YYYY')) end), '');

  -- Si no entra ni estaba cargado ningún renglón, no se guarda el archivo: se puede volver a subir.
  if v_resumen->>'nuevas' <> '0' or v_resumen->>'ya_cargadas' <> '0' then
    insert into public.importaciones
      (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal, mp_resumen)
    values (p_libro, 'mercado_pago_movimientos', p_datos->>'huella', btrim(p_datos->>'nombre_archivo'), v_billetera.cuenta_disponible_id,
      jsonb_array_length(v_filas), auth.uid(), v_contexto.actor_tipo, v_contexto.canal, v_resumen)
    returning id into v_id;
    insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
    select p_libro, v_id, linea, fecha, left(format('MP %s · %s', operacion, tipo), 200),
      case when monto > 0 then 'entrada' else 'salida' end, abs(monto), v_billetera.cuenta_disponible_id, cuenta_id
      from jsonb_to_recordset(v_filas) as x(linea integer, fecha date, tipo text, operacion text, monto bigint, situacion text, cuenta_id uuid)
      where situacion = 'nueva' and cuenta_id is not null;
    insert into public.movimientos_mp (libro_id, billetera_mp_id, importacion_id, operacion_mp_id, fecha, tipo_transaccion, contraparte,
      monto_neto_centavos, saldo_centavos, estado_r1, linea, mp_clave, venta_pasarela_id, condicion, aviso, propuesta_id)
    select p_libro, v_billetera.id, v_id, x.operacion, x.fecha, x.tipo, x.contraparte,
      x.monto, x.saldo, 'para_r2', x.linea, x.clave, x.venta_id, x.condicion, x.aviso, p.id
      from jsonb_to_recordset(v_filas) as x(linea integer, fecha date, tipo text, operacion text, contraparte text, monto bigint,
        saldo bigint, clave text, situacion text, venta_id uuid, cuenta_id uuid, condicion text, aviso text)
      left join public.propuestas p on p.importacion_id = v_id and p.linea = x.linea and x.cuenta_id is not null
      where x.situacion = 'nueva';
    perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_movimientos_mp', jsonb_build_object(
      'libro_id', p_libro, 'billetera_id', v_billetera.id, 'importacion_id', v_id, 'resumen', v_resumen));
  end if;
  return jsonb_build_object('id', v_id, 'insertadas', v_resumen->'nuevas', 'propuestas', v_resumen->'propuestas', 'traspasos', 0,
    'repetida', false, 'resumen', v_resumen, 'aviso', v_aviso);
end;
$$;

-- El importador de R1 deriva los archivos con saldos y, en los demás, solo cambia la clave de duplicado y guarda la posición.
do $parche$
declare
  v_def text := pg_get_functiondef('finperz_privado.importar_movimientos_mp(uuid,jsonb)'::regprocedure);
  v_par text[];
begin
  foreach v_par slice 1 in array array[
    array[$q$begin
  select * into v_libro from public.libros$q$, $q$begin
  perform finperz_privado.exigir_lineas_mp(p_datos);
  if p_datos ? 'resumen' then return finperz_privado.importar_reporte_movimientos_mp(p_libro, p_datos); end if;
  select * into v_libro from public.libros$q$],
    array[$q$ else null end as saldo_centavos
    from jsonb_array_elements(p_datos->'filas') as f
$q$, $q$ else null end as saldo_centavos,
      coalesce((f->>'linea')::integer, n::integer + 1) as linea,
      row_number() over (partition by (f->>'fecha')::date, lower(btrim(f->>'tipo_transaccion')), btrim(f->>'operacion_mp_id'),
        (f->>'monto_neto_centavos')::bigint order by n) as k
    from jsonb_array_elements(p_datos->'filas') with ordinality as x(f, n) order by n
$q$],
    array[$q$monto_neto_centavos, saldo_centavos, estado_r1
    )$q$, $q$monto_neto_centavos, saldo_centavos, estado_r1, linea, mp_clave
    )$q$],
    array[$q$v_fila.saldo_centavos, 'para_r2'
$q$, $q$v_fila.saldo_centavos, 'para_r2', v_fila.linea,
      finperz_privado.clave_movimiento_mp(v_billetera.id, v_fila.fecha, v_fila.tipo_transaccion, v_fila.operacion_mp_id, v_fila.monto_neto_centavos, v_fila.k)
$q$],
    array['on conflict (libro_id, operacion_mp_id) do nothing', 'on conflict (libro_id, billetera_mp_id, mp_clave) do nothing'],
    array['unicidad por (libro_id, operacion_mp_id)', 'unicidad por (libro_id, billetera_mp_id, mp_clave)']
  ] loop
    if cardinality(string_to_array(v_def, v_par[1])) <> 2 then raise exception 'Fragmento no encontrado una sola vez: %', v_par[1]; end if;
    v_def := replace(v_def, v_par[1], v_par[2]);
  end loop;
  execute v_def;
end;
$parche$;

revoke all on function finperz_privado.exigir_venta_del_movimiento_mp(), finperz_privado.proteger_venta_relacionada_mp(),
  finperz_privado.exigir_lineas_mp(jsonb), finperz_privado.clave_movimiento_mp(uuid, date, text, text, bigint, bigint),
  finperz_privado.clasificar_movimiento_mp(text, bigint, public.ventas_pasarela),
  finperz_privado.importar_reporte_movimientos_mp(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

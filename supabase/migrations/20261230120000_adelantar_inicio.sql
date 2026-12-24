-- #347 (parte 2 de #329): adelantar la fecha de inicio de un libro de negocio ya abierto.
-- La apertura vieja no se edita ni se borra: se revierte con su misma fecha y se crea otra al día nuevo, todo en una transacción.

-- 1. La autorización. Es una fila que solo vale para la transacción que la escribió, para ese libro y para esos asientos.
-- No es una variable de sesión, que cualquiera podría fijar: ningún rol de la aplicación llega a esta tabla ni a su esquema.
create table finperz_privado.cambios_arranque (
  libro_id uuid primary key references public.libros (id),
  transaccion xid8 not null default pg_current_xact_id(),
  asientos uuid[] not null
);
-- Qué apertura se reemplazó, con su detalle completo.
create table finperz_privado.aperturas_reemplazadas (
  asiento_id uuid primary key references public.asientos (id),
  libro_id uuid not null references public.libros (id),
  complemento_id uuid references public.asientos (id),
  fecha_arranque date not null,
  lineas jsonb not null,
  tarjetas jsonb not null,
  reemplazada_por uuid not null references public.usuarios (id),
  reemplazada_en timestamptz not null default now(),
  orden bigint generated always as identity
);
create index aperturas_reemplazadas_libro on finperz_privado.aperturas_reemplazadas (libro_id, orden desc);
alter table finperz_privado.cambios_arranque enable row level security;
alter table finperz_privado.aperturas_reemplazadas enable row level security;
create policy cambios_arranque_solo_por_comando on finperz_privado.cambios_arranque
  as restrictive for all to authenticated using (false) with check (false);
create policy aperturas_reemplazadas_solo_por_comando on finperz_privado.aperturas_reemplazadas
  as restrictive for all to authenticated using (false) with check (false);
revoke all on finperz_privado.cambios_arranque, finperz_privado.aperturas_reemplazadas
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

create function finperz_privado.cambio_arranque_autorizado(p_libro uuid, p_asiento uuid default null)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from finperz_privado.cambios_arranque
    where libro_id = p_libro and transaccion = pg_current_xact_id()
      and (p_asiento is null or p_asiento = any(asientos)));
$$;

-- Las filas de la apertura, reconociendo las cuentas que ya creó la apertura anterior aunque hoy tengan otro nombre:
-- sin esto, el cambio daría de alta una cuenta repetida (por ejemplo, «Mercado Pago · disponible»).
create function finperz_privado.filas_para_cambio(p_libro uuid)
returns jsonb language sql stable set search_path = '' as $$
  with filas as (
    select f, o from jsonb_array_elements(finperz_privado.filas_de_apertura(p_libro)) with ordinality x(f, o)
  ), anteriores as (
    select l->>'fila' as clave, l->>'codigo' as codigo, x.orden from (
      select lineas, 9223372036854775807 as orden from public.aperturas where libro_id = p_libro
      union all select lineas, orden from finperz_privado.aperturas_reemplazadas where libro_id = p_libro
    ) x cross join jsonb_array_elements(x.lineas) l
  )
  select jsonb_agg(case when c.id is null then f
    else f || jsonb_build_object('codigo', c.codigo, 'cuenta_id', c.id, 'nueva', false, 'renombrar', false) end order by o)
  from filas left join lateral (
    select c.id, c.codigo from public.cuentas c
      left join anteriores a on a.codigo = c.codigo and a.clave = f->>'clave'
    where (f->>'nueva')::boolean and c.libro_id = p_libro
      and (a.codigo is not null or (c.codigo_padre = f->>'padre' and lower(c.nombre) = lower(left(btrim(f->>'nombre') || ' · disponible', 120))))
      and not exists (select 1 from filas otra where otra.f->>'cuenta_id' = c.id::text)
    order by a.orden desc nulls last, c.codigo limit 1
  ) c on true;
$$;

-- 2. Las protecciones que ya existen se abren solo con esa autorización. Fuera de ella, cada una sigue igual.
create function finperz_privado.parchear_funcion_347(p_firma regprocedure, p_pares text[])
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma); i integer;
begin
  for i in 1..array_length(p_pares, 1) loop
    if (length(v_def) - length(replace(v_def, p_pares[i][1], ''))) <> length(p_pares[i][1]) then
      raise exception 'Falta el ancla única % en %', i, p_firma; end if;
    v_def := replace(v_def, p_pares[i][1], p_pares[i][2]);
  end loop;
  execute v_def;
end;
$$;

select finperz_privado.parchear_funcion_347('finperz_privado.proteger_asiento_de_apertura()', array[
  array[$q$where asiento_id = new.revierte_a) then$q$,
    $q$where asiento_id = new.revierte_a)
    and not finperz_privado.cambio_arranque_autorizado(new.libro_id, new.revierte_a) then$q$]]);
select finperz_privado.parchear_funcion_347('finperz_privado.proteger_complemento_apertura()', array[
  array[$q$and tipo = 'complemento_apertura') then$q$,
    $q$and tipo = 'complemento_apertura')
    and not finperz_privado.cambio_arranque_autorizado(new.libro_id, new.revierte_a) then$q$]]);
-- El piso de lo ya devuelto se controla con la apertura nueva puesta (exigir_piso_del_titular), no a mitad de camino.
select finperz_privado.parchear_funcion_347('finperz_privado.proteger_reversa_saldo_espejo()', array[
  array[$q$  -- Bloqueo explícito del libro del negocio solo$q$,
    $q$  if finperz_privado.cambio_arranque_autorizado(new.libro_id, new.revierte_a) then return new; end if;
  -- Bloqueo explícito del libro del negocio solo$q$]]);
select finperz_privado.parchear_funcion_347('finperz_privado.exigir_arranque_sin_movimientos()', array[
  array[$q$  if exists (select 1 from public.asientos where libro_id = new.id)$q$,
    $q$  if new.fecha_arranque < old.fecha_arranque and finperz_privado.cambio_arranque_autorizado(new.id)
    and not exists (select 1 from public.periodos where libro_id = new.id) then return new; end if;
  if exists (select 1 from public.asientos where libro_id = new.id)$q$]]);
-- La apertura no desglosa empleados en Sueldos a pagar; la reversa de una apertura reemplazada, tampoco.
select finperz_privado.parchear_funcion_347('finperz_privado.verificar_persona_en_sueldos_a_pagar()', array[
  array[$q$if new.tipo = 'apertura' then$q$,
    $q$if new.tipo = 'apertura'
    or exists (select 1 from finperz_privado.aperturas_reemplazadas where asiento_id = new.revierte_a) then$q$]]);
select finperz_privado.parchear_funcion_347('finperz_privado.fijar_fecha_arranque(uuid,date,boolean)', array[
  array[$q$if exists (select 1 from public.asientos where libro_id = p_libro) then$q$,
    $q$if exists (select 1 from public.asientos where libro_id = p_libro) and not finperz_privado.cambio_arranque_autorizado(p_libro) then$q$]]);
-- El cambio usa la misma apertura de siempre: mismas cuentas, cotización y cuadre. El stock se guarda ya con la fecha nueva.
select finperz_privado.parchear_funcion_347('finperz_privado.abrir_libro(uuid,jsonb,text)', array[
  array[$q$  v_nombre_mp_disp text;
begin$q$, $q$  v_nombre_mp_disp text;
  v_cambio boolean := finperz_privado.cambio_arranque_autorizado(p_libro);
begin$q$],
  array[$q$if exists (select 1 from public.asientos where libro_id = p_libro) then$q$,
    $q$if exists (select 1 from public.asientos where libro_id = p_libro) and not v_cambio then$q$],
  array[$q$is distinct from 'servicios' and v_stock.libro_id is null then
    perform finperz_privado.guardar_stock_inicial(p_libro, jsonb_build_object('modo', 'despues'), p_canal);$q$,
    $q$is distinct from 'servicios' and (v_stock.libro_id is null or v_cambio) then
    perform finperz_privado.guardar_stock_inicial(p_libro,
      case when v_cambio then p_datos->'stock' else jsonb_build_object('modo', 'despues') end, p_canal);$q$],
  array[$q$v_filas := finperz_privado.filas_de_apertura(p_libro);$q$,
    $q$v_filas := case when v_cambio then finperz_privado.filas_para_cambio(p_libro) else finperz_privado.filas_de_apertura(p_libro) end;$q$],
  array[$q$Cargala automática o manual y volvé a abrir el libro.',$q$, $q$Cargala automática o manual y volvé a %s.',$q$],
  array[$q$to_char(v_fecha - 7, 'DD/MM/YYYY'), to_char(v_fecha - 1, 'DD/MM/YYYY'));$q$,
    $q$to_char(v_fecha - 7, 'DD/MM/YYYY'), to_char(v_fecha - 1, 'DD/MM/YYYY'),
          case when v_cambio then 'intentar' else 'abrir el libro' end);$q$],
  array[$q$v_invitaciones := finperz_privado.emitir_invitaciones(v_sujeto.id);$q$,
    $q$if not v_cambio then v_invitaciones := finperz_privado.emitir_invitaciones(v_sujeto.id); end if;$q$]]);
-- El control de caja arranca de la apertura vigente: la reemplazada y su reversa se anulan el mismo día y no son movimientos.
select finperz_privado.parchear_funcion_347('finperz_privado.caja_cierre_fudo(uuid,date,date)', array[
  array[$q$and r.cuenta_id = (select id from caja)
      and a.fecha < p_mes + interval '1 month'$q$,
    $q$and r.cuenta_id = (select id from caja)
      and a.fecha < p_mes + interval '1 month'
      and not (a.tipo = 'apertura' and exists (select 1 from public.asientos x where x.revierte_a = a.id and x.fecha = a.fecha))
      and not (a.revierte_a is not null and exists (select 1 from public.asientos x
        where x.id = a.revierte_a and x.tipo = 'apertura' and x.fecha = a.fecha))$q$]]);
select finperz_privado.parchear_funcion_347('public.ejecutar_comando(uuid,text,jsonb)', array[
  array[$q$    when 'inicializar_mis_finanzas' then$q$, $q$    when 'adelantar_fecha_arranque' then
      respuesta := finperz_privado.adelantar_fecha_arranque((p_datos->>'libro_id')::uuid, p_datos, v_canal);
    when 'inicializar_mis_finanzas' then$q$]]);
drop function finperz_privado.parchear_funcion_347(regprocedure, text[]);

-- 3. Qué bloquea y qué falta. Lo usan el comando y la vista previa, con el libro ya bloqueado.
create function finperz_privado.revisar_cambio_inicio(p_libro public.libros, p_datos jsonb, p_filas jsonb)
returns table (bloqueos jsonb, faltantes jsonb) language plpgsql stable set search_path = '' as $$
declare
  v_apertura public.aperturas; v_sujeto public.sujetos; v_fecha date;
begin
  bloqueos := '[]'; faltantes := '[]';
  select * into strict v_sujeto from public.sujetos where id = p_libro.sujeto_id;
  select * into v_apertura from public.aperturas where libro_id = p_libro.id;
  if v_apertura.libro_id is null then
    bloqueos := bloqueos || jsonb_build_object('codigo', 'libro_sin_abrir', 'mensaje', case when v_sujeto.clase = 'negocio'
      then 'El libro todavía no está abierto: cambiá la fecha desde Primer día.'
      else 'El cambio de fecha de inicio solo aplica al libro de un negocio.' end);
    return next; return;
  end if;
  if exists (select 1 from public.periodos where libro_id = p_libro.id) then
    bloqueos := bloqueos || jsonb_build_object('codigo', 'meses_cerrados', 'mensaje',
      'No se puede cambiar la fecha de inicio: este libro ya tiene meses cerrados o listos para cerrar.');
  end if;
  if exists (select 1 from finperz_privado.aperturas_espejo where negocio_libro_id = p_libro.id)
    or exists (select 1 from public.cuentas where negocio_id = p_libro.sujeto_id)
    or exists (select 1 from public.operaciones_vinculadas where negocio_libro_id = p_libro.id and personal_libro_id is not null) then
    bloqueos := bloqueos || jsonb_build_object('codigo', 'vinculado_mis_finanzas', 'mensaje',
      'Este negocio está vinculado a «Mis finanzas»: todavía no se puede cambiar su fecha de inicio.');
  end if;

  if coalesce(p_datos->>'fecha_arranque', '') = '' then
    faltantes := faltantes || jsonb_build_object('campo', 'fecha_arranque', 'nombre', 'la fecha nueva');
  else
    if p_datos->>'fecha_arranque' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise sqlstate 'FZ400' using message = 'fecha_arranque: indicá la fecha en formato AAAA-MM-DD.';
    end if;
    v_fecha := (p_datos->>'fecha_arranque')::date;
    if v_fecha >= p_libro.fecha_arranque then
      bloqueos := bloqueos || jsonb_build_object('codigo', 'fecha_no_anterior', 'mensaje', format(
        'La nueva fecha de inicio tiene que ser anterior al inicio actual (%s).', to_char(p_libro.fecha_arranque, 'DD/MM/YYYY')));
    end if;
  end if;
  -- Vacío no es cero: se vuelve a declarar cada fila y cada cuenta que tuvo saldo en la apertura vigente.
  faltantes := faltantes || coalesce((
    with declaradas as (
      select 'fila' as campo, d->>'fila' as valor from jsonb_array_elements(
        case jsonb_typeof(p_datos->'saldos') when 'array' then p_datos->'saldos' else '[]' end
        || case jsonb_typeof(p_datos->'tarjetas') when 'array' then p_datos->'tarjetas' else '[]' end) d
      union select 'cuenta_codigo', d->>'cuenta_codigo' from jsonb_array_elements(
        case jsonb_typeof(p_datos->'otras') when 'array' then p_datos->'otras' else '[]' end) d
    ), pedidas as (
      select 'fila' as campo, f->>'clave' as valor, f->>'nombre' as nombre, o
        from jsonb_array_elements(p_filas) with ordinality x(f, o) where f->>'carga' in ('saldo', 'tarjeta')
      union all
      select 'cuenta_codigo', l->>'codigo', l->>'nombre', 1000 + o from jsonb_array_elements(v_apertura.lineas) with ordinality x(l, o)
        where l->>'fila' not in ('capital', 'resultados', 'stock')
          and not exists (select 1 from jsonb_array_elements(p_filas) f where f->>'codigo' = l->>'codigo')
    )
    select jsonb_agg(jsonb_build_object('campo', p.campo, 'valor', p.valor, 'nombre', p.nombre) order by o)
      from pedidas p where not exists (select 1 from declaradas d where d.campo = p.campo and d.valor = p.valor)), '[]');
  if v_sujeto.tipo_negocio is distinct from 'servicios' and p_datos->'stock'->>'modo' is null then
    faltantes := faltantes || jsonb_build_object('campo', 'stock', 'nombre', 'el stock inicial (o elegí cargarlo después)');
  end if;
  if exists (select 1 from jsonb_array_elements(v_apertura.lineas) l where l->>'fila' = 'resultados')
    and jsonb_typeof(p_datos->'resultados_anteriores') is distinct from 'object' then
    faltantes := faltantes || jsonb_build_object('campo', 'resultados_anteriores', 'nombre', 'el reparto entre Capital y Resultados');
  end if;
  return next;
end;
$$;

-- Los retiros y devoluciones ya registrados no se tocan: el capital y los préstamos nuevos tienen que alcanzar para lo ya devuelto.
create function finperz_privado.exigir_piso_del_titular(p_libro uuid)
returns void language plpgsql stable set search_path = '' as $$
declare v_que text;
begin
  select string_agg(x.que, ' y ' order by x.que) into v_que from (
    select case o.tipo when 'retiro' then 'el capital' else 'el préstamo' end as que
    from (
      select ov.tipo, case ov.tipo when 'retiro' then 'capital'
          when 'devolucion_prestamo_a_negocio' then 'deudas_socios' else 'socios' end as rol,
        sum(case when ov.tipo = 'retiro' then ov.monto_devolucion_centavos else 0 end) as devuelto
      from public.operaciones_vinculadas ov
      where ov.negocio_libro_id = p_libro
        and ov.tipo in ('retiro', 'devolucion_prestamo_a_negocio', 'devolucion_prestamo_de_negocio')
        and not exists (select 1 from public.asientos r where r.revierte_a = ov.asiento_negocio_id)
      group by ov.tipo
    ) o cross join lateral (
      select coalesce(sum(case when o.rol = 'socios' then r.debe - r.haber else r.haber - r.debe end), 0) as saldo
      from public.renglones r where r.cuenta_id = (finperz_privado.cuenta_por_rol(p_libro, o.rol)).id
    ) s where (o.tipo <> 'retiro' or o.devuelto > 0) and s.saldo < o.devuelto
  ) x;
  if v_que is not null then
    raise sqlstate 'FZ409' using constraint = 'cambio_inicio_deja_negativo',
      message = format('Con estos saldos, lo ya devuelto supera %s. Revisá los saldos iniciales.', v_que);
  end if;
end;
$$;

-- 4. El comando. Todo o nada: cualquier error deshace la transacción entera.
create function finperz_privado.adelantar_fecha_arranque(p_libro uuid, p_datos jsonb, p_canal text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_vieja public.aperturas;
  v_revision record; v_complemento uuid; v_nueva jsonb;
  c_motivo constant text := 'Cambio de la fecha de inicio: se reemplaza la apertura';
begin
  -- Primero el libro, como las importaciones, las confirmaciones y los cierres; recién después se lee.
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for update;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  select * into v_revision from finperz_privado.revisar_cambio_inicio(v_libro, p_datos, finperz_privado.filas_para_cambio(p_libro));
  if v_revision.bloqueos <> '[]' then
    raise exception using errcode = case v_revision.bloqueos->0->>'codigo' when 'fecha_no_anterior' then 'FZ400' else 'FZ409' end,
      constraint = v_revision.bloqueos->0->>'codigo', message = v_revision.bloqueos->0->>'mensaje';
  elsif v_revision.faltantes <> '[]' then
    raise sqlstate 'FZ400' using message = format('Falta declarar: %s. Si no había nada, cargá 0.',
      (select string_agg(f->>'nombre', ', ' order by o) from jsonb_array_elements(v_revision.faltantes) with ordinality x(f, o)));
  end if;

  select * into strict v_vieja from public.aperturas where libro_id = p_libro;
  select asiento_complementario_id into v_complemento from public.stock_inicial where libro_id = p_libro;
  insert into finperz_privado.cambios_arranque (libro_id, asientos)
    values (p_libro, array_remove(array[v_vieja.asiento_id, v_complemento], null));
  insert into finperz_privado.aperturas_reemplazadas (asiento_id, libro_id, complemento_id, fecha_arranque, lineas, tarjetas, reemplazada_por)
    values (v_vieja.asiento_id, p_libro, v_complemento, v_vieja.fecha_arranque, v_vieja.lineas,
      coalesce((select jsonb_agg(to_jsonb(t)) from public.aperturas_tarjeta t where t.libro_id = p_libro), '[]'), auth.uid());
  if v_complemento is not null then
    perform finperz_privado.revertir_asiento(v_complemento, v_vieja.fecha_arranque, c_motivo, 'persona', p_canal);
  end if;
  perform finperz_privado.revertir_asiento(v_vieja.asiento_id, v_vieja.fecha_arranque, c_motivo, 'persona', p_canal);
  delete from public.aperturas_tarjeta where libro_id = p_libro;
  delete from public.aperturas where libro_id = p_libro;

  v_nueva := finperz_privado.abrir_libro(p_libro, p_datos - 'inicializar_pendientes', p_canal);
  perform finperz_privado.exigir_piso_del_titular(p_libro);
  delete from finperz_privado.cambios_arranque where libro_id = p_libro;
  v_nueva := v_nueva - 'invitaciones_emitidas' || jsonb_build_object('fecha_anterior', v_vieja.fecha_arranque,
    'asiento_reemplazado_id', v_vieja.asiento_id, 'complemento_reemplazado_id', v_complemento);
  perform finperz_privado.auditar(v_libro.sujeto_id, 'adelantar_fecha_arranque', v_nueva
    - array['lineas', 'avisos', 'cuentas_nuevas', 'cuentas_renombradas', 'numero']);
  return v_nueva;
end;
$$;

-- Saldo por cuenta de un grupo de asientos; positivo del lado natural de la cuenta.
create function finperz_privado.saldos_de_asientos(p_asientos uuid[])
returns table (codigo text, nombre text, tipo text, moneda text, centavos numeric, original numeric)
language sql stable set search_path = '' as $$
  select c.codigo, c.nombre, c.tipo, c.moneda, sum(s.signo * (r.debe - r.haber)),
    case when c.moneda <> 'ARS' then sum(s.signo * sign(r.debe - r.haber) * r.importe_original) end
  from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    cross join lateral (select case c.naturaleza when 'deudora' then 1 else -1 end as signo) s
  where r.asiento_id = any(p_asientos) group by c.id;
$$;

-- 5. La vista previa hace el cambio de verdad dentro de una subtransacción y la deshace: muestra exactamente lo que daría el comando.
create function public.previsualizar_cambio_inicio(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros; v_anterior finperz_privado.aperturas_reemplazadas;
  v_actor record; v_revision record; v_vieja uuid[];
  v_filas jsonb; v_nueva jsonb; v_ahora jsonb; v_cuentas jsonb; v_diferencias jsonb;
  v_mensaje text; v_restriccion text;
begin
  select * into v_actor from finperz_privado.contexto_actor();
  if public.correo_verificado() is null or v_actor.actor_tipo <> 'persona' or v_actor.canal = 'mcp'
    or auth.jwt()->>'credencial_id' is not null then raise insufficient_privilege; end if;
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for update;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  v_filas := finperz_privado.filas_para_cambio(p_libro);
  select * into v_revision from finperz_privado.revisar_cambio_inicio(v_libro, p_datos, v_filas);
  select array_remove(array[a.asiento_id, s.asiento_complementario_id], null) into v_vieja
    from public.aperturas a left join public.stock_inicial s on s.libro_id = a.libro_id where a.libro_id = p_libro;

  if v_revision.bloqueos = '[]' and v_revision.faltantes = '[]' then
    begin
      v_nueva := finperz_privado.adelantar_fecha_arranque(p_libro, p_datos, v_actor.canal);
      select jsonb_agg(to_jsonb(n)) into v_ahora from finperz_privado.saldos_de_asientos(array[(v_nueva->>'asiento_id')::uuid]) n;
      raise sqlstate 'FZ001';
    exception
      when sqlstate 'FZ001' then null;
      when sqlstate 'FZ409' or sqlstate 'FZ400' then
        get stacked diagnostics v_mensaje = message_text, v_restriccion = constraint_name;
        v_revision.bloqueos := jsonb_build_array(jsonb_build_object(
          'codigo', coalesce(nullif(v_restriccion, ''), 'saldos'), 'mensaje', v_mensaje));
        v_nueva := null; v_ahora := null;
    end;
  end if;
  select jsonb_agg(jsonb_build_object('codigo', codigo, 'nombre', coalesce(n.nombre, v.nombre), 'moneda', coalesce(n.moneda, v.moneda),
      'antes_centavos', coalesce(v.centavos, 0)::text, 'antes_original_centavos', v.original::text,
      'ahora_centavos', case when v_nueva is not null then coalesce(n.centavos, 0)::text end, 'ahora_original_centavos', n.original::text)
      order by codigo) into v_cuentas
    from finperz_privado.saldos_de_asientos(v_vieja) v
    full join jsonb_to_recordset(v_ahora) as n(codigo text, nombre text, moneda text, centavos numeric, original numeric) using (codigo);

  -- Si el inicio ya se adelantó y se cargó algún día sumado, compara el saldo calculado del día anterior con la apertura reemplazada.
  select * into v_anterior from finperz_privado.aperturas_reemplazadas where libro_id = p_libro order by orden desc limit 1;
  if exists (select 1 from public.asientos where libro_id = p_libro and fecha < v_anterior.fecha_arranque
    and tipo not in ('apertura', 'complemento_apertura')) then
    select jsonb_agg(jsonb_build_object('codigo', codigo, 'nombre', coalesce(c.nombre, a.nombre),
        'calculado_centavos', coalesce(c.centavos, 0)::text, 'apertura_anterior_centavos', coalesce(a.centavos, 0)::text,
        'diferencia_centavos', (coalesce(c.centavos, 0) - coalesce(a.centavos, 0))::text) order by codigo) into v_diferencias
      from finperz_privado.saldos_de_asientos(array(select id from public.asientos
        where libro_id = p_libro and fecha < v_anterior.fecha_arranque)) c
      full join finperz_privado.saldos_de_asientos(array[v_anterior.asiento_id, v_anterior.complemento_id]) a using (codigo)
      where coalesce(c.tipo, a.tipo) in ('activo', 'pasivo') and coalesce(c.centavos, 0) <> coalesce(a.centavos, 0);
  end if;
  return jsonb_build_object('libro_id', p_libro, 'fecha_anterior', v_libro.fecha_arranque, 'fecha_arranque', p_datos->'fecha_arranque',
    'puede_confirmar', v_nueva is not null, 'bloqueos', v_revision.bloqueos, 'faltantes', v_revision.faltantes,
    'filas', coalesce((select jsonb_agg(f - 'cuenta_id' - 'renombrar' - 'socio_id' order by o)
      from jsonb_array_elements(v_filas) with ordinality x(f, o)), '[]'),
    'cuentas', coalesce(v_cuentas, '[]'), 'avisos', coalesce(v_nueva->'avisos', '[]'),
    'diferencias_apertura_anterior', coalesce(v_diferencias, '[]'));
end;
$$;

revoke all on function finperz_privado.cambio_arranque_autorizado(uuid, uuid), finperz_privado.filas_para_cambio(uuid),
  finperz_privado.revisar_cambio_inicio(public.libros, jsonb, jsonb), finperz_privado.exigir_piso_del_titular(uuid),
  finperz_privado.adelantar_fecha_arranque(uuid, jsonb, text), finperz_privado.saldos_de_asientos(uuid[]),
  public.previsualizar_cambio_inicio(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.previsualizar_cambio_inicio(uuid, jsonb) to authenticated;

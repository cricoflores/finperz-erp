-- F1-06: importación idempotente, bandeja de propuestas, reglas aprendidas y llave de la IA por libro.
-- G8 vive en la base: la IA actúa en nombre del usuario y con sus permisos (actor_tipo = 'ia'), con la
-- llave apagada no confirma nada y con la llave prendida solo confirma lo que sale de una regla vigente
-- aprobada por una persona.

alter table public.libros add column llave_ia text not null default 'modo_aprobacion'
  check (llave_ia in ('modo_aprobacion', 'reglas_aprobadas'));

alter table public.asientos drop constraint asientos_tipo_check,
  add constraint asientos_tipo_check check (tipo in ('apertura', 'manual', 'reversa', 'automatico'));

create table public.importaciones (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  formato text not null check (formato in ('csv_generico')),
  huella text not null check (huella ~ '^[0-9a-f]{64}$'),
  nombre_archivo text not null check (length(trim(nombre_archivo)) between 1 and 200),
  cuenta_origen_id uuid not null references public.cuentas,
  filas integer not null check (filas between 1 and 5000),
  importado_por uuid not null references public.usuarios,
  actor_tipo text not null check (actor_tipo in ('persona', 'ia', 'proceso')),
  canal text not null check (canal in ('app', 'api', 'mcp', 'tarea_programada')),
  importado_en timestamptz not null default now(),
  constraint importaciones_huella_unica unique (libro_id, formato, huella)
);

create table public.reglas (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  patron text not null check (patron = lower(btrim(patron)) and length(patron) between 2 and 120),
  contrapartida_id uuid not null references public.cuentas,
  aprobada_por uuid not null references public.usuarios,
  aprobada_en timestamptz not null default now(),
  activa boolean not null default true
);

create unique index reglas_patron_vigente on public.reglas (libro_id, patron) where activa;

create table public.propuestas (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros,
  importacion_id uuid not null references public.importaciones,
  linea integer not null check (linea between 2 and 5002),
  fecha date not null,
  concepto text not null check (length(btrim(concepto)) between 1 and 200),
  sentido text not null check (sentido in ('entrada', 'salida')),
  importe bigint not null check (importe > 0),
  cuenta_origen_id uuid not null references public.cuentas,
  contrapartida_id uuid references public.cuentas,
  regla_id uuid references public.reglas,
  corregida_por uuid references public.usuarios,
  corregida_en timestamptz,
  asiento_id uuid unique references public.asientos,
  estado text generated always as (case when asiento_id is null then 'pendiente' else 'confirmada' end) stored,
  unique (importacion_id, linea),
  constraint propuestas_regla_con_cuenta check (regla_id is null or contrapartida_id is not null),
  constraint propuestas_correccion_completa check ((corregida_por is null) = (corregida_en is null)),
  constraint propuestas_corregida_sin_regla check (corregida_por is null or regla_id is null)
);

create index propuestas_por_libro on public.propuestas (libro_id, estado, fecha, linea);

alter table public.importaciones enable row level security;
alter table public.reglas enable row level security;
alter table public.propuestas enable row level security;
revoke all on public.importaciones, public.reglas, public.propuestas from public, anon, authenticated, service_role;
grant select on public.importaciones, public.reglas, public.propuestas to authenticated;
create policy importaciones_visibles on public.importaciones for select to authenticated
  using (exists (select 1 from public.libros l where l.id = importaciones.libro_id));
create policy reglas_visibles on public.reglas for select to authenticated
  using (exists (select 1 from public.libros l where l.id = reglas.libro_id));
create policy propuestas_visibles on public.propuestas for select to authenticated
  using (exists (select 1 from public.libros l where l.id = propuestas.libro_id));

-- G3: una importación se confirma solo con todas sus propuestas. Un error tragado a mitad no deja nada.
create function finperz_privado.verificar_importacion_completa()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_cantidad bigint;
begin
  select count(*) into v_cantidad from public.propuestas where importacion_id = new.id;
  if v_cantidad <> new.filas then
    raise check_violation using constraint = 'importaciones_completas',
      message = format('La importación declara %s filas y tiene %s propuestas.', new.filas, v_cantidad);
  end if;
  return null;
end;
$$;

create constraint trigger importaciones_completas after insert on public.importaciones
  deferrable initially deferred for each row execute function finperz_privado.verificar_importacion_completa();

create function finperz_privado.rechazar_vaciado()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise restrict_violation using constraint = tg_table_name || '_inmutables',
    message = 'Las importaciones, propuestas y reglas no se vacían.';
end;
$$;

-- G4: una importación registrada no se borra ni se cambia, así su huella sigue frenando el archivo repetido.
create function finperz_privado.rechazar_cambio_importacion()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise restrict_violation using constraint = 'importaciones_inmutables',
    message = 'Una importación registrada no se cambia ni se borra.';
end;
$$;

create trigger importaciones_inmutables before update or delete on public.importaciones
  for each row execute function finperz_privado.rechazar_cambio_importacion();
create trigger importaciones_inmutables_truncate before truncate on public.importaciones
  for each statement execute function finperz_privado.rechazar_vaciado();

-- Una propuesta no se borra; una confirmada no se cambia (se corrige revirtiendo su asiento).
create function finperz_privado.rechazar_cambio_propuesta()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and old.asiento_id is null then return new; end if;
  raise restrict_violation using constraint = 'propuestas_confirmadas_inmutables',
    message = 'Una propuesta confirmada no se cambia y ninguna propuesta se borra.';
end;
$$;

create trigger propuestas_confirmadas_inmutables before update or delete on public.propuestas
  for each row execute function finperz_privado.rechazar_cambio_propuesta();
create trigger propuestas_inmutables_truncate before truncate on public.propuestas
  for each statement execute function finperz_privado.rechazar_vaciado();

-- Una regla la aprueba una persona con permiso, en su propia sesión. Después solo se desactiva.
create function finperz_privado.verificar_regla()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_sujeto uuid;
begin
  if tg_op = 'INSERT' then
    select sujeto_id into v_sujeto from public.libros where id = new.libro_id;
    if (select actor_tipo from finperz_privado.contexto_actor()) <> 'persona'
      or new.aprobada_por is distinct from auth.uid()
      or not public.tiene_permiso(v_sujeto, 'confirmar_propuestas') then
      raise insufficient_privilege using constraint = 'reglas_aprobadas_por_persona',
        message = 'Una regla la aprueba una persona con permiso para confirmar propuestas.';
    end if;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.activa and not new.activa
    and (new.libro_id, new.patron, new.contrapartida_id, new.aprobada_por, new.aprobada_en)
      is not distinct from (old.libro_id, old.patron, old.contrapartida_id, old.aprobada_por, old.aprobada_en) then
    return new;
  end if;
  raise restrict_violation using constraint = 'reglas_aprobadas_inmutables',
    message = 'Una regla aprobada no se cambia ni se borra; se desactiva y se enseña otra.';
end;
$$;

create trigger reglas_aprobadas_por_persona before insert on public.reglas
  for each row execute function finperz_privado.verificar_regla();
create trigger reglas_aprobadas_inmutables before update or delete on public.reglas
  for each row execute function finperz_privado.verificar_regla();
create trigger reglas_inmutables_truncate before truncate on public.reglas
  for each statement execute function finperz_privado.rechazar_vaciado();

-- La llave de la IA la cambia solo el dueño, como persona, aunque se escriba la columna por otro camino.
create function finperz_privado.verificar_cambio_llave_ia()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if (select actor_tipo from finperz_privado.contexto_actor()) <> 'persona' or not public.es_dueno(new.sujeto_id) then
    raise insufficient_privilege using constraint = 'llave_ia_solo_dueno',
      message = 'Solo el dueño, como persona, cambia la llave de confirmación de la IA.';
  end if;
  return new;
end;
$$;

create trigger libros_llave_ia_solo_dueno before update of llave_ia on public.libros
  for each row execute function finperz_privado.verificar_cambio_llave_ia();

-- G5 y G8: cada condición en su función, para poder sacarla de a una en los controles negativos.
create function finperz_privado.exigir_permiso_confirmar(p_sujeto uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if not public.tiene_permiso(p_sujeto, 'confirmar_propuestas') then
    raise insufficient_privilege using constraint = 'propuestas_permiso_confirmar',
      message = 'No tenés permiso para confirmar propuestas.';
  end if;
end;
$$;

create function finperz_privado.exigir_llave_ia(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if (select llave_ia from public.libros where id = p_libro) is distinct from 'reglas_aprobadas' then
    raise insufficient_privilege using constraint = 'ia_llave_apagada',
      message = 'La llave del libro está en modo aprobación: la IA no confirma propuestas.';
  end if;
end;
$$;

create function finperz_privado.exigir_regla_aprobada(p_propuesta public.propuestas)
returns void language plpgsql set search_path = '' as $$
begin
  if p_propuesta.regla_id is null or not exists (
    select 1 from public.reglas r
    where r.id = p_propuesta.regla_id and r.libro_id = p_propuesta.libro_id and r.activa
      and r.contrapartida_id = p_propuesta.contrapartida_id
  ) then
    raise insufficient_privilege using constraint = 'ia_sin_regla_aprobada',
      message = format('La IA solo confirma propuestas que salen de una regla vigente aprobada por una persona (línea %s).',
        p_propuesta.linea);
  end if;
end;
$$;

create function finperz_privado.exigir_confirmacion(p_propuesta public.propuestas)
returns void language plpgsql set search_path = '' as $$
declare
  v_actor text;
begin
  select actor_tipo into v_actor from finperz_privado.contexto_actor();
  perform finperz_privado.exigir_permiso_confirmar((select sujeto_id from public.libros where id = p_propuesta.libro_id));
  if v_actor = 'persona' then return; end if;
  if v_actor <> 'ia' then
    raise insufficient_privilege using constraint = 'propuestas_actor_confirmar',
      message = 'Confirma una persona, o la IA con la llave del libro prendida.';
  end if;
  perform finperz_privado.exigir_llave_ia(p_propuesta.libro_id);
  perform finperz_privado.exigir_regla_aprobada(p_propuesta);
end;
$$;

-- La confirmación se vuelve a exigir en la base al marcar la propuesta, por cualquier camino.
create function finperz_privado.verificar_confirmacion_propuesta()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.asiento_id is null and new.asiento_id is not null then
    perform finperz_privado.exigir_confirmacion(new);
  end if;
  return new;
end;
$$;

create trigger propuestas_confirmacion_g8 before update of asiento_id on public.propuestas
  for each row execute function finperz_privado.verificar_confirmacion_propuesta();

create function finperz_privado.cuenta_para_propuestas(p_libro public.libros, p_cuenta uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.cuentas c
    where c.id = p_cuenta and c.libro_id = p_libro.id and c.imputable and c.activa and c.moneda = p_libro.moneda_base
  );
$$;

create function finperz_privado.importar_csv(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_id uuid;
  v_anterior public.importaciones;
  v_fila record;
  v_regla public.reglas;
  v_cantidad integer;
  v_clasificadas integer := 0;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();
  if not finperz_privado.cuenta_para_propuestas(v_libro, (p_datos->>'cuenta_id')::uuid) then
    raise sqlstate 'FZ400' using message = 'La cuenta de origen tiene que ser imputable, activa y en pesos en este libro.';
  end if;
  v_cantidad := jsonb_array_length(p_datos->'filas');
  if v_cantidad not between 1 and 5000 then
    raise sqlstate 'FZ400' using message = 'El archivo tiene que traer entre 1 y 5000 movimientos.';
  end if;

  insert into public.importaciones
    (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
  values (p_libro, p_datos->>'formato', p_datos->>'huella', btrim(p_datos->>'nombre_archivo'),
    (p_datos->>'cuenta_id')::uuid, v_cantidad, auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
  on conflict (libro_id, formato, huella) do nothing
  returning id into v_id;

  -- G4: el mismo archivo en el mismo libro no crea nada y avisa.
  if v_id is null then
    select * into strict v_anterior from public.importaciones
      where libro_id = p_libro and formato = p_datos->>'formato' and huella = p_datos->>'huella';
    return jsonb_build_object('id', v_anterior.id, 'propuestas', v_anterior.filas, 'repetida', true,
      'aviso', format('Este archivo ya se importó el %s. No se creó ninguna propuesta nueva.',
        to_char(v_anterior.importado_en at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY')));
  end if;

  for v_fila in
    select (f->>'linea')::integer as linea, (f->>'fecha')::date as fecha, f->>'concepto' as concepto,
      f->>'sentido' as sentido, f->>'importe' as importe
    from jsonb_array_elements(p_datos->'filas') as f
  loop
    if v_fila.fecha < v_libro.fecha_arranque then
      raise sqlstate 'FZ400' using message = format('Línea %s: la fecha es anterior al inicio del libro (%s)',
        v_fila.linea, to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
    end if;
    if v_fila.importe is null or v_fila.importe !~ '^[0-9]{1,18}$' then
      raise sqlstate 'FZ400' using message = format('Línea %s: el importe no es válido.', v_fila.linea);
    end if;
    -- Clasifica la regla vigente con el texto más largo contenido en el concepto; empata la más antigua.
    select * into v_regla from public.reglas r
      where r.libro_id = p_libro and r.activa and position(r.patron in lower(v_fila.concepto)) > 0
      order by length(r.patron) desc, r.aprobada_en, r.id limit 1;
    if found then v_clasificadas := v_clasificadas + 1; end if;
    insert into public.propuestas
      (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, regla_id)
    values (p_libro, v_id, v_fila.linea, v_fila.fecha, btrim(v_fila.concepto), v_fila.sentido, v_fila.importe::bigint,
      (p_datos->>'cuenta_id')::uuid, v_regla.contrapartida_id, v_regla.id);
    v_regla := null;
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_archivo', jsonb_build_object(
    'importacion_id', v_id, 'libro_id', p_libro, 'formato', p_datos->>'formato', 'huella', p_datos->>'huella',
    'filas', v_cantidad));
  return jsonb_build_object('id', v_id, 'propuestas', v_cantidad, 'clasificadas', v_clasificadas, 'repetida', false);
end;
$$;

create function finperz_privado.corregir_propuesta(p_propuesta uuid, p_cuenta uuid, p_patron text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_propuesta public.propuestas;
  v_libro public.libros;
  v_regla uuid;
  v_patron text := lower(btrim(p_patron));
begin
  select p.* into v_propuesta from public.propuestas p
    where p.id = p_propuesta and exists (
      select 1 from public.libros l where l.id = p.libro_id and public.tiene_permiso(l.sujeto_id, 'ver')
    ) for update;
  if not found then raise no_data_found; end if;
  select * into strict v_libro from public.libros where id = v_propuesta.libro_id;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if v_propuesta.asiento_id is not null then
    raise sqlstate 'FZ409' using message = 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.';
  end if;
  if not finperz_privado.cuenta_para_propuestas(v_libro, p_cuenta) then
    raise sqlstate 'FZ400' using message = 'La cuenta tiene que ser imputable, activa y en pesos en este libro.';
  end if;
  if v_patron is not null and position(v_patron in lower(v_propuesta.concepto)) = 0 then
    raise sqlstate 'FZ400' using message = 'La regla tiene que aparecer en el concepto de la propuesta.';
  end if;

  update public.propuestas set contrapartida_id = p_cuenta, regla_id = null, corregida_por = auth.uid(), corregida_en = now()
    where id = p_propuesta;
  if v_patron is not null then
    update public.reglas set activa = false where libro_id = v_libro.id and patron = v_patron and activa;
    insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por)
    values (v_libro.id, v_patron, p_cuenta, auth.uid()) returning id into v_regla;
  end if;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
    'propuesta_id', p_propuesta, 'contrapartida_id', p_cuenta, 'regla_id', v_regla, 'patron', v_patron));
  return jsonb_build_object('id', p_propuesta, 'regla_id', v_regla);
end;
$$;

create function finperz_privado.confirmar_propuestas(p_libro uuid, p_ids jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_ids uuid[];
  v_propuesta public.propuestas;
  v_asiento public.asientos;
  v_aprobador uuid;
  v_resultado jsonb := '[]';
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  select * into v_contexto from finperz_privado.contexto_actor();
  if jsonb_typeof(p_ids) is distinct from 'array' or jsonb_array_length(p_ids) not between 1 and 500 then
    raise sqlstate 'FZ400' using message = 'Elegí entre 1 y 500 propuestas.';
  end if;
  v_ids := array(select distinct (valor #>> '{}')::uuid from jsonb_array_elements(p_ids) as valor);
  -- Bloquea en un orden fijo para que dos lotes con propuestas en común no se crucen.
  perform 1 from public.propuestas where libro_id = p_libro and id = any(v_ids) order by id for update;
  if (select count(*) from public.propuestas where libro_id = p_libro and id = any(v_ids)) <> cardinality(v_ids) then
    raise no_data_found;
  end if;

  for v_propuesta in
    select * from public.propuestas where id = any(v_ids) order by fecha, importacion_id, linea
  loop
    if v_propuesta.asiento_id is not null then
      raise sqlstate 'FZ409' using message = format('La propuesta de la línea %s ya está confirmada.', v_propuesta.linea);
    end if;
    perform finperz_privado.exigir_confirmacion(v_propuesta);
    if v_propuesta.contrapartida_id is null then
      raise sqlstate 'FZ400' using message = format('La propuesta de la línea %s no tiene cuenta. Corregila antes de confirmar.',
        v_propuesta.linea);
    end if;
    v_aprobador := case when v_contexto.actor_tipo = 'ia'
      then (select aprobada_por from public.reglas where id = v_propuesta.regla_id) end;

    insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por)
    values (p_libro, v_propuesta.fecha, 'automatico', v_propuesta.concepto, auth.uid(),
      v_contexto.actor_tipo, v_contexto.canal, v_aprobador)
    returning * into v_asiento;
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values
      (v_asiento.id, 1, case when v_propuesta.sentido = 'entrada' then v_propuesta.cuenta_origen_id else v_propuesta.contrapartida_id end,
        v_propuesta.importe, 0, v_libro.moneda_base),
      (v_asiento.id, 2, case when v_propuesta.sentido = 'entrada' then v_propuesta.contrapartida_id else v_propuesta.cuenta_origen_id end,
        0, v_propuesta.importe, v_libro.moneda_base);
    update public.propuestas set asiento_id = v_asiento.id where id = v_propuesta.id;
    v_resultado := v_resultado || jsonb_build_array(jsonb_build_object(
      'propuesta_id', v_propuesta.id, 'asiento_id', v_asiento.id, 'numero', v_asiento.numero));
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_propuestas', jsonb_build_object(
    'libro_id', p_libro, 'asientos', v_resultado));
  return jsonb_build_object('asientos', v_resultado);
end;
$$;

create function finperz_privado.cambiar_llave_ia(p_libro uuid, p_modo text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
begin
  if p_modo is null or p_modo not in ('modo_aprobacion', 'reglas_aprobadas') then raise invalid_parameter_value; end if;
  update public.libros set llave_ia = p_modo
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') returning sujeto_id into v_sujeto;
  if not found then raise no_data_found; end if;
  perform finperz_privado.auditar(v_sujeto, 'cambiar_llave_ia', jsonb_build_object('libro_id', p_libro, 'modo', p_modo));
  return jsonb_build_object('libro_id', p_libro, 'llave_ia', p_modo);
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
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  select actor_tipo, canal into v_actor_tipo, v_canal from finperz_privado.contexto_actor();
  -- La IA actúa con los permisos de su usuario: puede preparar un cierre y confirmar propuestas según la llave.
  if v_actor_tipo <> 'persona' and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then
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

-- #420 · Condición fiscal: al guardar se aceptan solo monotributo con categoría A a K,
-- responsable_inscripto o exento. La regla vale en motor y base, sin modificar filas existentes.

-- 1. Validación común para las funciones que escriben una vigencia.
create or replace function finperz_privado.validar_condicion_fiscal(p_condicion text, p_categoria text)
returns table (condicion text, categoria text) language plpgsql immutable set search_path = '' as $$
declare
  v_condicion text := nullif(trim(p_condicion), '');
  v_categoria text := nullif(trim(p_categoria), '');
begin
  if v_condicion is null or v_condicion not in ('monotributo', 'responsable_inscripto', 'exento') then
    raise sqlstate 'FZ400' using message = 'condicion: elegí monotributo, responsable_inscripto o exento.';
  end if;
  if v_condicion <> 'monotributo' and v_categoria is not null then
    raise sqlstate 'FZ400' using message = 'categoria: la categoría es solo para Monotributo.';
  end if;
  if v_condicion = 'monotributo' and (v_categoria is null or v_categoria !~ '^[A-K]$') then
    raise sqlstate 'FZ400' using message = 'categoria: elegí la categoría del monotributo, de la A a la K.';
  end if;
  return query select v_condicion, v_categoria;
end;
$$;

-- 2. Restricción en la tabla: trigger solo en alta y en cambio de condición o categoría.
-- Un update de hasta, desde o actividad sobre una fila vieja no vuelve a validarla.
create or replace function finperz_privado.verificar_condicion_fiscal_valida()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.condicion is null or new.condicion not in ('monotributo', 'responsable_inscripto', 'exento') then
    raise check_violation using constraint = 'condiciones_fiscales_condicion_valida',
      message = 'condicion: elegí monotributo, responsable_inscripto o exento.';
  end if;
  if new.condicion <> 'monotributo' and new.categoria is not null then
    raise check_violation using constraint = 'condiciones_fiscales_categoria_valida',
      message = 'categoria: la categoría es solo para Monotributo.';
  end if;
  if new.condicion = 'monotributo' and (new.categoria is null or new.categoria !~ '^[A-K]$') then
    raise check_violation using constraint = 'condiciones_fiscales_categoria_valida',
      message = 'categoria: elegí la categoría del monotributo, de la A a la K.';
  end if;
  return new;
end;
$$;

drop trigger if exists condiciones_fiscales_valida on public.condiciones_fiscales;
create trigger condiciones_fiscales_valida
  before insert or update of condicion, categoria on public.condiciones_fiscales
  for each row execute function finperz_privado.verificar_condicion_fiscal_valida();

-- 3. Las dos funciones que escriben una vigencia nueva. La validación va después de los permisos
-- y antes de escribir: un rechazo no crea ni cierra ninguna vigencia.
create or replace function finperz_privado.cambiar_condicion_fiscal(p_sujeto uuid, p_condicion text, p_categoria text, p_desde date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_contribuyente uuid;
  v_actual public.condiciones_fiscales;
  v_condicion text;
  v_categoria text;
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  perform finperz_privado.coordinar_altas_del_titular();

  select c.id into strict v_contribuyente
    from public.contribuyentes c join public.sujetos s on s.contribuyente_id = c.id
    where s.id = p_sujeto for update of c;
  perform finperz_privado.exigir_dueno_del_contribuyente(v_contribuyente);

  select condicion, categoria into v_condicion, v_categoria
    from finperz_privado.validar_condicion_fiscal(p_condicion, p_categoria);

  select * into strict v_actual from public.condiciones_fiscales
    where contribuyente_id = v_contribuyente and hasta is null;
  if p_desde <= v_actual.desde then raise invalid_parameter_value; end if;

  update public.condiciones_fiscales set hasta = p_desde
    where contribuyente_id = v_contribuyente and desde = v_actual.desde;
  insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde)
  values (v_contribuyente, v_condicion, v_categoria, p_desde);

  perform finperz_privado.auditar(p_sujeto, 'cambiar_condicion_fiscal',
    jsonb_build_object('contribuyente_id', v_contribuyente, 'condicion_anterior', v_actual.condicion,
      'categoria_anterior', v_actual.categoria, 'condicion', v_condicion, 'categoria', v_categoria, 'desde', p_desde));
end;
$$;

create or replace function finperz_privado.crear_sujeto(p_nombre text, p_tipo text, p_cuit text, p_condicion text, p_categoria text, p_desde date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_contribuyente uuid;
  v_sujeto uuid;
  v_condicion text;
  v_categoria text;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;

  select condicion, categoria into v_condicion, v_categoria
    from finperz_privado.validar_condicion_fiscal(p_condicion, p_categoria);

  perform finperz_privado.coordinar_altas_del_titular();
  insert into public.usuarios (id) values (auth.uid()) on conflict do nothing;
  v_contribuyente := finperz_privado.contribuyente_del_dueno(auth.uid(), p_cuit, p_tipo);
  if v_contribuyente is null then
    insert into public.contribuyentes (cuit, tipo, forma, titular_id)
    values (p_cuit, p_tipo, case when p_tipo = 'persona_humana' then 'persona_humana' end,
      case when p_tipo = 'persona_humana' then auth.uid() end)
    returning id into v_contribuyente;
  else
    perform 1 from public.contribuyentes where id = v_contribuyente for update;
    perform finperz_privado.exigir_dueno_del_contribuyente(v_contribuyente);
  end if;
  insert into public.sujetos (nombre, tipo, cuit, clase, contribuyente_id, titular_id)
  values (trim(p_nombre), p_tipo, p_cuit, 'negocio', v_contribuyente, case when p_tipo = 'persona_humana' then auth.uid() end)
  returning id into v_sujeto;
  insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
  values (v_sujeto, auth.uid(), 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
  insert into public.libros (sujeto_id, nombre, fecha_arranque) values (v_sujeto, 'Negocio', p_desde);
  perform finperz_privado.registrar_condicion_inicial(
    v_contribuyente, v_condicion, v_categoria, null, p_desde);

  perform finperz_privado.auditar(v_sujeto, 'crear_sujeto',
    jsonb_build_object('libros', array['Negocio'], 'contribuyente_id', v_contribuyente,
      'condicion', v_condicion, 'categoria', v_categoria, 'desde', p_desde));
  return v_sujeto;
end;
$$;

-- 4. Permisos explícitos: estas funciones no se llaman directo desde los roles de la aplicación.
revoke all on function finperz_privado.validar_condicion_fiscal(text, text),
  finperz_privado.verificar_condicion_fiscal_valida(),
  finperz_privado.crear_sujeto(text, text, text, text, text, date),
  finperz_privado.cambiar_condicion_fiscal(uuid, text, text, date)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- 5. Opcional de #419: el libro de Mis finanzas se bloquea antes del contribuyente en el adelanto,
-- igual que al abrir el libro y previsualizar, para evitar la espera cruzada entre dos negocios del CUIT.
do $parche$
declare
  v_def text := pg_get_functiondef('finperz_privado.adelantar_fecha_arranque(uuid,jsonb,text)'::regprocedure);
  c_ancla constant text := $q$  perform 1 from public.contribuyentes c join public.sujetos s on s.contribuyente_id = c.id
    where s.id = v_libro.sujeto_id for update of c;
  perform finperz_privado.bloquear_mis_finanzas(p_libro);$q$;
  c_nuevo constant text := $q$  perform finperz_privado.bloquear_mis_finanzas(p_libro);
  perform 1 from public.contribuyentes c join public.sujetos s on s.contribuyente_id = c.id
    where s.id = v_libro.sujeto_id for update of c;$q$;
begin
  if length(v_def) - length(replace(v_def, c_ancla, '')) <> length(c_ancla) then
    raise exception 'Falta el ancla única del orden de bloqueos en adelantar_fecha_arranque';
  end if;
  execute replace(v_def, c_ancla, c_nuevo);
end;
$parche$;

-- 6. Conteo de solo lectura: informa cuántas filas existentes no se reconocen, sin modificarlas ni mostrar datos.
do $conteo$
declare
  v_no_reconocidas bigint;
begin
  select count(*) into v_no_reconocidas
  from public.condiciones_fiscales
  where condicion not in ('monotributo', 'responsable_inscripto', 'exento')
     or (condicion = 'monotributo' and (categoria is null or categoria !~ '^[A-K]$'))
     or (condicion <> 'monotributo' and categoria is not null);
  raise notice 'Migración condicion_fiscal_valida: % fila(s) existente(s) con condición o categoría no reconocida (sin modificar).', v_no_reconocidas;
end;
$conteo$;

-- Consulta manual del mismo conteo, por si el cliente oculta los avisos:
-- select count(*) from public.condiciones_fiscales
-- where condicion not in ('monotributo', 'responsable_inscripto', 'exento')
--    or (condicion = 'monotributo' and (categoria is null or categoria !~ '^[A-K]$'))
--    or (condicion <> 'monotributo' and categoria is not null);

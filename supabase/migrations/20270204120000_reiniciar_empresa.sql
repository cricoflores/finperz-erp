-- #476 (458-B1a): empezar de cero. La empresa se archiva, no se borra: ningún asiento, importación, cierre ni auditoría cambia.
-- Lo anotado en «Mis finanzas» se revierte con la fecha de cada asiento, todo en una transacción.

-- 1. Nace apagado. Lo prende el operador por SQL, igual que el registro por invitación.
alter table finperz_privado.configuracion_instalacion add column permitir_reinicio_empresa boolean not null default false;
alter table public.sujetos add column archivado_en timestamptz;
alter table public.contribuyentes add column archivado_en timestamptz;
alter table public.invitaciones add column revocada_en timestamptz;

-- El CUIT de un contribuyente archivado se puede volver a cargar.
drop index public.contribuyentes_un_cuit_por_titular;
create unique index contribuyentes_un_cuit_por_titular on public.contribuyentes (titular_id, cuit)
  where titular_id is not null and cuit is not null and archivado_en is null;

-- 2. Quién, cuándo y modo. La misma fila autoriza las reversas: vale solo para su transacción y para esos asientos.
create table finperz_privado.reinicios_empresa (
  sujeto_id uuid primary key references public.sujetos (id),
  usuario_id uuid not null references public.usuarios (id),
  modo text not null constraint reinicios_empresa_modo_valido check (modo = 'todo'),
  reiniciado_en timestamptz not null default now(),
  transaccion xid8 not null default pg_current_xact_id(),
  asientos uuid[] not null
);
alter table finperz_privado.reinicios_empresa enable row level security;
create policy reinicios_empresa_solo_por_comando on finperz_privado.reinicios_empresa
  as restrictive for all to authenticated using (false) with check (false);
revoke all on finperz_privado.reinicios_empresa from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

create function finperz_privado.reinicio_autorizado(p_asiento uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (select 1 from finperz_privado.reinicios_empresa r join public.sujetos s on s.id = r.sujeto_id
    where r.transaccion = pg_current_xact_id() and p_asiento = any(r.asientos) and s.archivado_en is not null);
$$;

create function public.sujeto_vigente(p_sujeto uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sujetos where id = p_sujeto and archivado_en is null);
$$;

-- 3. Un pedido que esperaba el libro mientras se archivaba no escribe en la empresa archivada.
-- En asientos corre después de asientos_preparar, que es quien espera el libro. La auditoría cubre al resto de los comandos.
create function finperz_privado.rechazar_empresa_archivada()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_sujeto uuid;
begin
  if tg_table_name = 'auditoria' then v_sujeto := new.sujeto_id;
  else select sujeto_id into v_sujeto from public.libros where id = new.libro_id; end if;
  if exists (select 1 from public.sujetos where id = v_sujeto and archivado_en is not null) then
    raise sqlstate 'FZ409' using constraint = 'empresa_archivada', message = 'La empresa se reinició: ya no admite cambios.';
  end if;
  return new;
end;
$$;
create trigger asientos_rechazar_archivada before insert on public.asientos
  for each row execute function finperz_privado.rechazar_empresa_archivada();
create trigger auditoria_rechazar_archivada before insert on public.auditoria
  for each row execute function finperz_privado.rechazar_empresa_archivada();
create trigger importaciones_rechazar_archivada before insert or update on public.importaciones
  for each row execute function finperz_privado.rechazar_empresa_archivada();
create trigger periodos_rechazar_archivada before insert or update on public.periodos
  for each row execute function finperz_privado.rechazar_empresa_archivada();
create trigger terceros_rechazar_archivada before insert or update on public.terceros
  for each row execute function finperz_privado.rechazar_empresa_archivada();
create trigger conteos_stock_rechazar_archivada before insert or update on public.conteos_stock
  for each row execute function finperz_privado.rechazar_empresa_archivada();

-- 4. Repetir una clave vieja no devuelve lo guardado de una empresa archivada.
-- Mira los campos de identificador («id» y los que terminan en «_id»): un motivo o un nombre que mencione uno no cuenta.
create function finperz_privado.rechazar_repeticion_archivada(p_datos jsonb, p_respuesta jsonb)
returns void language plpgsql stable set search_path = '' as $$
begin
  if exists (
    with ids as (select distinct m[1]::uuid as id from regexp_matches(p_datos::text || p_respuesta::text,
      '"(?:[a-z_]+_)?id": "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"', 'gi') m),
    libros as (
      select id from ids union select libro_id from public.asientos join ids using (id) union select libro_id from public.cuentas join ids using (id)
      union select libro_id from public.propuestas join ids using (id) union select libro_id from public.reglas join ids using (id)
      union select libro_id from public.periodos join ids using (id) union select libro_id from public.importaciones join ids using (id)),
    sujetos as (
      select id from ids union select l.sujeto_id from public.libros l join libros using (id)
      union select sujeto_id from public.invitaciones join ids using (id) union select sujeto_id from public.agentes join ids using (id)
      union select sujeto_id from finperz_privado.credenciales_mcp join ids using (id)
      union select sujeto_id from public.permisos_agente join ids using (id))
    select 1 from public.sujetos s join sujetos using (id) where s.archivado_en is not null
  ) then raise insufficient_privilege; end if;
end;
$$;

-- 5. Qué pasaría: la misma revisión sirve para la consulta previa y para el comando.
create function finperz_privado.revisar_reinicio_empresa(p_sujeto uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_motivos jsonb := '[]';
  v_asientos uuid[];
  v_libros uuid[];
  v_manuales integer;
  v_meses text;
  v_cuentas text;
begin
  if not coalesce((select permitir_reinicio_empresa from finperz_privado.configuracion_instalacion), false) then
    v_motivos := v_motivos || jsonb_build_object('codigo', 'deshabilitado', 'mensaje', 'Empezar de cero no está habilitado en esta instalación.');
  end if;
  select coalesce(array_agg(libro_id order by libro_id), '{}') into v_libros from (
    select libro_id from public.cuentas where negocio_id = p_sujeto
    union select personal_libro_id from public.operaciones_vinculadas where negocio_sujeto_id = p_sujeto and personal_libro_id is not null) l;
  if exists (select 1 from public.libros where id = any(v_libros) and not public.es_dueno(sujeto_id)) then
    -- No se cuenta nada de un libro ajeno.
    return jsonb_build_object('asientos', '[]'::jsonb, 'motivos', v_motivos || jsonb_build_object('codigo', 'mis_finanzas_de_otra_persona',
      'mensaje', 'Lo de esta empresa está anotado en «Mis finanzas» de otra persona. La tiene que reiniciar esa persona.'));
  end if;
  with vinculados as (
    select unnest(array[asiento_personal_id, asiento_correccion_id, asiento_ajuste_apertura_id]) as id
    from public.operaciones_vinculadas where negocio_sujeto_id = p_sujeto
  ), espejo as (
    select r.asiento_id as id, p.rol from public.cuentas c join public.cuentas p on p.id = c.padre_id
      join public.renglones r on r.cuenta_id = c.id where c.negocio_id = p_sujeto
  ), vivos as (
    select a.id, a.libro_id, a.fecha, a.numero, a.id not in (select v.id from vinculados v where v.id is not null) and exists (
        select 1 from espejo e where e.id = a.id and not finperz_privado.es_asiento_sistema_espejo(a, p_sujeto, e.rol)) as a_mano
    from public.asientos a
    where a.id in (select id from vinculados union select id from espejo) and a.libro_id = any(v_libros)
      and a.revierte_a is null and not exists (select 1 from public.asientos r where r.revierte_a = a.id)
  )
  -- De la más nueva a la más vieja: cada paso deja las cuentas como ya estuvieron.
  select coalesce(array_agg(v.id order by v.libro_id, v.numero desc), '{}'), count(*) filter (where v.a_mano),
    (select string_agg(to_char(m.mes, 'MM/YYYY'), ', ' order by m.mes) from (select distinct p.mes from public.periodos p join vivos on vivos.libro_id = p.libro_id
      and p.mes = date_trunc('month', vivos.fecha::timestamp)::date where p.aprobado_por is not null) m),
    (select string_agg(distinct format('«%s»', c.nombre), ', ') from public.renglones r join vivos on vivos.id = r.asiento_id
      join public.cuentas c on c.id = r.cuenta_id where not c.activa)
    into v_asientos, v_manuales, v_meses, v_cuentas from vivos v;
  if v_meses is not null then
    v_motivos := v_motivos || jsonb_build_object('codigo', 'mes_personal_cerrado',
      'mensaje', format('Hay movimientos para dar vuelta en meses cerrados de «Mis finanzas»: %s.', v_meses));
  end if;
  if v_manuales > 0 then
    v_motivos := v_motivos || jsonb_build_object('codigo', 'carga_a_mano',
      'mensaje', format('Hay cargas a mano en las cuentas de esta empresa en «Mis finanzas»: %s. Revertilas primero.', v_manuales));
  end if;
  if v_cuentas is not null then
    v_motivos := v_motivos || jsonb_build_object('codigo', 'cuenta_desactivada',
      'mensaje', format('Hay cuentas desactivadas de «Mis finanzas» en lo que hay que dar vuelta: %s. Reactivalas primero.', v_cuentas));
  end if;
  return jsonb_build_object('motivos', v_motivos, 'asientos', to_jsonb(v_asientos), 'libros', to_jsonb(v_libros), 'propuestas', (
    select coalesce(jsonb_agg(pr.id), '[]') from public.propuestas_personales pr
      left join public.operaciones_vinculadas ov on ov.id = pr.operacion_vinculada_id
    where pr.estado = 'pendiente' and (ov.negocio_sujeto_id = p_sujeto
      or exists (select 1 from public.cuentas c where c.id in (pr.cuenta_origen_id, pr.cuenta_destino_id) and c.negocio_id = p_sujeto))));
end;
$$;

create function finperz_privado.exigir_persona_reinicio(p_sujeto uuid)
returns void language plpgsql stable set search_path = '' as $$
begin
  if public.correo_verificado() is null or auth.jwt()->>'credencial_id' is not null or auth.jwt()->>'agente_id' is not null
    or not exists (select 1 from finperz_privado.contexto_actor() c where c.actor_tipo = 'persona' and c.canal = 'app') then
    raise insufficient_privilege using constraint = 'reinicio_solo_dueno_app',
      message = 'Empezar de cero lo hace el dueño, desde la app.';
  end if;
  if p_sujeto is not null and not (public.es_dueno(p_sujeto)
    and exists (select 1 from public.sujetos where id = p_sujeto and clase = 'negocio')) then
    raise insufficient_privilege;
  end if;
end;
$$;

create function public.previsualizar_reinicio_empresa(p_sujeto uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_revision jsonb;
begin
  if p_sujeto is null then raise insufficient_privilege; end if;
  perform finperz_privado.exigir_persona_reinicio(p_sujeto);
  v_revision := finperz_privado.revisar_reinicio_empresa(p_sujeto);
  return jsonb_build_object('puede', v_revision->'motivos' = '[]'::jsonb, 'motivos', v_revision->'motivos',
    'sale_de_la_app', (select jsonb_build_object(
      'asientos', (select count(*) from public.asientos where libro_id = any(l.ids)),
      'importaciones', (select count(*) from public.importaciones where libro_id = any(l.ids)),
      'propuestas_pendientes', (select count(*) from public.propuestas where libro_id = any(l.ids) and estado = 'pendiente' and not descartada),
      'meses_cerrados', (select count(*) from public.periodos where libro_id = any(l.ids) and aprobado_por is not null),
      'otras_personas', (select count(*) from public.membresias where sujeto_id = p_sujeto and usuario_id <> auth.uid()),
      'invitaciones_pendientes', (select count(*) from public.invitaciones where sujeto_id = p_sujeto and aceptada_por is null and revocada_en is null),
      'credenciales', (select count(*) from finperz_privado.credenciales_mcp where sujeto_id = p_sujeto and revocada_en is null))
      from (select array_agg(id) as ids from public.libros where sujeto_id = p_sujeto) l),
    'mis_finanzas', jsonb_build_object('asientos_a_revertir', jsonb_array_length(v_revision->'asientos'),
      'propuestas_a_descartar', coalesce(jsonb_array_length(v_revision->'propuestas'), 0)));
end;
$$;

-- 6. El comando.
create function finperz_privado.reiniciar_empresa(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
  v_nombre text;
  v_segundo_factor timestamptz := to_timestamp((auth.jwt()->>'segundo_factor_en')::double precision);
  v_revision jsonb;
  v_asiento record;
  v_personal uuid;
  v_detalle jsonb;
begin
  if v_sujeto is null then raise insufficient_privilege; end if;
  perform finperz_privado.exigir_persona_reinicio(v_sujeto);
  -- Un minuto de margen hacia adelante por la diferencia de relojes con Auth.
  if (v_segundo_factor between now() - interval '5 minutes' and now() + interval '1 minute') is not true then
    raise insufficient_privilege using constraint = 'reinicio_segundo_factor_reciente',
      message = 'Verificá de nuevo el segundo factor: tiene que ser de hace 5 minutos o menos.';
  end if;
  if p_datos->>'modo' is distinct from 'todo' then
    raise sqlstate 'FZ400' using message = 'modo: por ahora solo se puede empezar de cero con todo.';
  end if;
  select nombre into strict v_nombre from public.sujetos where id = v_sujeto;
  if p_datos->>'nombre' is distinct from v_nombre then
    raise sqlstate 'FZ400' using message = 'nombre: escribí el nombre exacto de la empresa.';
  end if;
  -- Orden único de bloqueo: altas del titular, libro del negocio y después libro personal.
  perform finperz_privado.coordinar_altas_del_titular();
  perform 1 from public.libros where sujeto_id = v_sujeto order by id for update;
  v_revision := finperz_privado.revisar_reinicio_empresa(v_sujeto);
  perform 1 from public.libros where v_revision->'libros' ? id::text order by id for update;
  -- Recién ahora nadie más escribe: se vuelve a mirar todo.
  perform finperz_privado.exigir_persona_reinicio(v_sujeto);
  v_revision := finperz_privado.revisar_reinicio_empresa(v_sujeto);
  if v_revision->'motivos' <> '[]'::jsonb then
    raise sqlstate 'FZ409' using constraint = 'reinicio_no_permitido',
      message = (select string_agg(m->>'mensaje', ' ') from jsonb_array_elements(v_revision->'motivos') m);
  end if;

  v_detalle := jsonb_build_object('sujeto_id', v_sujeto, 'modo', 'todo', 'asientos_revertidos', jsonb_array_length(v_revision->'asientos'),
    'propuestas_descartadas', jsonb_array_length(v_revision->'propuestas'));
  perform finperz_privado.auditar(v_sujeto, 'reiniciar_empresa', v_detalle);
  update public.sujetos set archivado_en = now() where id = v_sujeto;
  insert into finperz_privado.reinicios_empresa (sujeto_id, usuario_id, modo, asientos)
    values (v_sujeto, auth.uid(), 'todo', array(select jsonb_array_elements_text(v_revision->'asientos')::uuid));

  for v_asiento in select a.id, a.fecha from jsonb_array_elements_text(v_revision->'asientos') with ordinality x(id, orden)
    join public.asientos a on a.id = x.id::uuid order by x.orden loop
    perform finperz_privado.revertir_asiento(v_asiento.id, v_asiento.fecha, left(format('Reinicio de %s', v_nombre), 300), 'persona', 'app');
  end loop;
  update public.cuentas set activa = false where negocio_id = v_sujeto and activa;
  update public.propuestas_personales set estado = 'descartada', confirmada_por = auth.uid(), confirmada_en = now()
    where v_revision->'propuestas' ? id::text;
  for v_personal in select sujeto_id from public.libros where v_revision->'libros' ? id::text loop
    perform finperz_privado.auditar(v_personal, 'reiniciar_empresa', v_detalle);
  end loop;

  update public.invitaciones set revocada_en = now() where sujeto_id = v_sujeto and aceptada_por is null;
  perform 1 from public.agentes where sujeto_id = v_sujeto order by id for update;
  update public.permisos_agente set revocado_en = statement_timestamp(), revocado_por = auth.uid(), motivo_revocacion = 'baja_agente'
    where sujeto_id = v_sujeto and revocado_en is null;
  update finperz_privado.credenciales_mcp set revocada_en = statement_timestamp() where sujeto_id = v_sujeto and revocada_en is null;
  update public.agentes set baja_en = statement_timestamp(), baja_por = auth.uid() where sujeto_id = v_sujeto and baja_en is null;

  update public.contribuyentes c set archivado_en = now() from public.sujetos s
    where s.id = v_sujeto and c.id = s.contribuyente_id
      and not exists (select 1 from public.sujetos o where o.contribuyente_id = c.id and o.archivado_en is null);
  -- La introducción de esta empresa vuelve a empezar, y también la del dueño que no quedó en ninguna. La de otra empresa activa no se toca.
  update public.cuestionarios set sujeto_id = null, negocio = null, introduccion_confirmada_en = null, actualizado_en = now()
    where sujeto_id = v_sujeto or (usuario_id = auth.uid() and sujeto_id is null and introduccion_confirmada_en is not null);
  return v_detalle;
end;
$$;

-- 7. La empresa archivada no se ve ni se opera, y sus pedidos viejos no se repiten. Cada cambio va sobre la definición vigente.
do $parche$
declare
  v_firma text;
  v_de text;
  v_a text;
  v_def text;
begin
  for v_firma, v_de, v_a in values
    ('public.tiene_permiso(uuid,text)', 'from public.membresias m',
      'from public.membresias m join public.sujetos s on s.id = m.sujeto_id and s.archivado_en is null'),
    ('public.es_dueno(uuid)', 'from public.membresias m',
      'from public.membresias m join public.sujetos s on s.id = m.sujeto_id and s.archivado_en is null'),
    ('public.libros_visibles_ids()', 'where c.id = v_credencial and',
      'join public.sujetos s on s.id = c.sujeto_id and s.archivado_en is null
      where c.id = v_credencial and'),
    ('public.libros_visibles_ids()', 'select m.sujeto_id from public.membresias m',
      'select m.sujeto_id from public.membresias m join public.sujetos s on s.id = m.sujeto_id and s.archivado_en is null'),
    ('finperz_privado.mis_finanzas_del_titular(uuid)', 'n.tipo = ''persona_humana''', 'n.tipo = ''persona_humana'' and n.archivado_en is null'),
    ('finperz_privado.inicializar_mis_finanzas(jsonb)', 'and s.tipo = ''persona_humana''', 'and s.tipo = ''persona_humana'' and s.archivado_en is null'),
    ('finperz_privado.exigir_dueno_del_contribuyente(uuid)', 'and not public.es_dueno(s.id)', 'and s.archivado_en is null and not public.es_dueno(s.id)'),
    ('finperz_privado.contribuyente_del_dueno(uuid,text,text)', 'where p_cuit is not null and', 'where p_cuit is not null and c.archivado_en is null and'),
    ('finperz_privado.contribuyente_del_dueno(uuid,text,text)', 'where s.contribuyente_id = c.id and', 'where s.contribuyente_id = c.id and s.archivado_en is null and'),
    -- Una credencial creada mientras se archivaba tampoco sirve.
    ('public.canjear_credencial_mcp(text)', 'where c.hash = p_hash', 'where c.hash = p_hash and public.sujeto_vigente(c.sujeto_id)'),
    ('public.motivo_credencial_mcp(text)', 'when not finperz_privado.credencial_mcp_sin_revocar(c.revocada_en) then',
      'when not finperz_privado.credencial_mcp_sin_revocar(c.revocada_en) or not public.sujeto_vigente(c.sujeto_id) then'),
    ('public.revocar_credencial_mcp(uuid,uuid,uuid)', 'where c.id = p_id and c.sujeto_id = p_sujeto and',
      'where c.id = p_id and c.sujeto_id = p_sujeto and public.sujeto_vigente(p_sujeto) and'),
    ('finperz_privado.exigir_invitacion_emitida(public.invitaciones)', 'p_invitacion.enviada_en is null then',
      'p_invitacion.enviada_en is null or p_invitacion.revocada_en is not null or not public.sujeto_vigente(p_invitacion.sujeto_id) then'),
    ('finperz_privado.exigir_invitacion_al_registrar()', 'and i.aceptada_por is null', 'and i.aceptada_por is null and i.revocada_en is null'),
    ('public.tomar_correos_salientes(integer)', 'where s.enviado_en is null and',
      'where not exists (select 1 from public.invitaciones i where i.id = s.invitacion_id and i.revocada_en is not null) and s.enviado_en is null and'),
    -- Única excepción a la protección: los asientos de esta empresa, ya archivada, dentro de su propio reinicio.
    ('finperz_privado.proteger_reversa_saldo_espejo()', 'if finperz_privado.cambio_arranque_autorizado(new.libro_id, new.revierte_a) then',
      'if finperz_privado.reinicio_autorizado(new.revierte_a) then return new; end if;
  if finperz_privado.cambio_arranque_autorizado(new.libro_id, new.revierte_a) then'),
    ('finperz_privado.respuesta_credencial_mcp(uuid,text,jsonb)', 'return v_pedido.respuesta;',
      'perform finperz_privado.rechazar_repeticion_archivada(v_pedido.datos, v_pedido.respuesta);
  return v_pedido.respuesta;'),
    ('public.ejecutar_comando(uuid,text,jsonb)', '  if v_pedido.respuesta is not null then
',
      '  if v_pedido.respuesta is not null then
    if p_operacion = ''reiniciar_empresa'' then perform finperz_privado.exigir_persona_reinicio(null);
    else perform finperz_privado.rechazar_repeticion_archivada(v_pedido.datos, v_pedido.respuesta); end if;
'),
    ('public.ejecutar_comando(uuid,text,jsonb)', '    when ''reactivar_cuenta'' then',
      '    when ''reiniciar_empresa'' then respuesta := finperz_privado.reiniciar_empresa(p_datos);
    when ''reactivar_cuenta'' then')
  loop
    v_def := pg_get_functiondef(v_firma::regprocedure);
    if length(v_def) - length(replace(v_def, v_de, '')) <> length(v_de) then
      raise exception '#476: % no tiene el texto esperado', v_firma;
    end if;
    execute replace(v_def, v_de, v_a);
  end loop;
end;
$parche$;

alter policy invitaciones_visibles on public.invitaciones using (
  public.es_dueno(sujeto_id) or (aceptada_por is null and revocada_en is null and enviada_en is not null
    and correo = (select public.correo_verificado())));
alter policy operaciones_vinculadas_solo_titular on public.operaciones_vinculadas using (
  personal_libro_id is not null and public.sujeto_vigente(negocio_sujeto_id) and exists (
    select 1 from public.libros l where l.id = operaciones_vinculadas.personal_libro_id and public.es_dueno(l.sujeto_id)));

revoke all on function finperz_privado.reinicio_autorizado(uuid), finperz_privado.rechazar_empresa_archivada(),
  finperz_privado.rechazar_repeticion_archivada(jsonb, jsonb), finperz_privado.revisar_reinicio_empresa(uuid),
  finperz_privado.exigir_persona_reinicio(uuid), finperz_privado.reiniciar_empresa(jsonb),
  public.sujeto_vigente(uuid), public.previsualizar_reinicio_empresa(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.sujeto_vigente(uuid), public.previsualizar_reinicio_empresa(uuid) to authenticated;

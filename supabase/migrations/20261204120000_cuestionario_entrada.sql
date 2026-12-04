-- R0-A: cuestionario de entrada (pasos 1 a 3), datos del sujeto, rol profesional, invitaciones que se
-- emiten al abrir el libro y una cola de correo que despacha un programa aparte (ops/correos/).
-- Decisiones del CEO aprobadas por Cristian en el issue #58.

-- 1. El rol del contador pasa a ser "profesional", con su especialidad. Los permisos no cambian.
alter table public.membresias drop constraint membresias_rol_check;
alter table public.membresias add column especialidad text
  check (especialidad in ('contador', 'estudio_contable', 'liquidador_de_sueldos', 'asesor'));
update public.membresias set rol = 'profesional', especialidad = 'contador' where rol = 'contador';
alter table public.membresias
  add constraint membresias_rol_check check (rol in ('dueño', 'profesional', 'lectura')),
  add constraint membresias_especialidad_profesional check ((rol = 'profesional') = (especialidad is not null));

-- 2. Una invitación lleva los permisos y la especialidad que eligió el dueño, y queda pendiente hasta
-- que se emite. Mientras no se emitió, la persona invitada no la ve ni la puede aceptar.
alter table public.invitaciones
  add column permisos text[] not null default array['ver'] check (
    array_position(permisos, null) is null and permisos <@ array['ver', 'confirmar_propuestas', 'aprobar_cierre']
    and 'ver' = any(permisos)
  ),
  add column especialidad text not null default 'contador'
    check (especialidad in ('contador', 'estudio_contable', 'liquidador_de_sueldos', 'asesor')),
  add column enviada_en timestamptz;
-- Las invitaciones de la fase 1 se mandaron al crearse.
update public.invitaciones set enviada_en = now();

drop policy invitaciones_visibles on public.invitaciones;
create policy invitaciones_visibles on public.invitaciones for select to authenticated
  using (public.es_dueno(sujeto_id) or (
    aceptada_por is null and enviada_en is not null and correo = (select public.correo_verificado())
  ));

create function finperz_privado.exigir_invitacion_emitida(p_invitacion public.invitaciones)
returns void language plpgsql set search_path = '' as $$
begin
  -- Mismo rechazo que una invitación inexistente: no revela que el dueño ya la cargó.
  if p_invitacion.enviada_en is null then raise insufficient_privilege; end if;
end;
$$;

-- 3. Cola de correo. La base deja el pedido en la misma transacción que la invitación (G3); un programa
-- aparte lo envía con un rol mínimo, sin la llave maestra (G5). El motor nunca manda correos.
create table finperz_privado.correos_salientes (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo = 'invitacion'),
  invitacion_id uuid not null references public.invitaciones,
  destinatario text not null check (destinatario = lower(btrim(destinatario)) and length(destinatario) between 3 and 254),
  creado_en timestamptz not null default now(),
  tomado_hasta timestamptz,
  intentos integer not null default 0 check (intentos between 0 and 5),
  enviado_en timestamptz,
  ultimo_error text check (length(ultimo_error) <= 300)
);
create index correos_salientes_pendientes on finperz_privado.correos_salientes (id) where enviado_en is null;

alter table finperz_privado.correos_salientes enable row level security;
create policy correos_solo_por_el_despachador on finperz_privado.correos_salientes
  as restrictive for all to authenticated using (false) with check (false);
revoke all on finperz_privado.correos_salientes from public, anon, authenticated, service_role;

create function finperz_privado.encolar_invitacion(p_invitacion uuid)
returns void language sql set search_path = '' as $$
  insert into finperz_privado.correos_salientes (tipo, invitacion_id, destinatario)
  select 'invitacion', id, correo from public.invitaciones where id = p_invitacion;
$$;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'finperz_correos') then
    create role finperz_correos nologin noinherit;
  elsif exists (
    select 1 from pg_roles where rolname = 'finperz_correos' and
      (rolsuper or rolbypassrls or rolinherit or rolcreaterole or rolcreatedb or rolreplication)
  ) then
    raise exception 'finperz_correos debe ser un rol sin herencia ni privilegios administrativos';
  end if;
end;
$$;
grant usage on schema public to finperz_correos;

-- El despachador toma un lote con un plazo, manda cada correo fuera de la transacción y lo marca.
create function public.tomar_correos_salientes(p_limite integer)
returns table (id bigint, tipo text, destinatario text)
language sql security definer set search_path = '' as $$
  update finperz_privado.correos_salientes c
    set tomado_hasta = now() + interval '5 minutes', intentos = c.intentos + 1
  where c.id in (
    select s.id from finperz_privado.correos_salientes s
    where s.enviado_en is null and s.intentos < 5 and (s.tomado_hasta is null or s.tomado_hasta < now())
    order by s.id limit greatest(least(p_limite, 50), 1)
    for update skip locked
  )
  returning c.id, c.tipo, c.destinatario;
$$;

create function public.marcar_correo_enviado(p_id bigint)
returns void language sql security definer set search_path = '' as $$
  update finperz_privado.correos_salientes
    set enviado_en = now(), tomado_hasta = null, ultimo_error = null
  where id = p_id and enviado_en is null;
$$;

create function public.registrar_error_correo(p_id bigint, p_error text)
returns void language sql security definer set search_path = '' as $$
  update finperz_privado.correos_salientes
    set tomado_hasta = null, ultimo_error = left(coalesce(p_error, 'sin detalle'), 300)
  where id = p_id and enviado_en is null;
$$;

revoke all on function public.tomar_correos_salientes(integer), public.marcar_correo_enviado(bigint),
  public.registrar_error_correo(bigint, text) from public, anon, authenticated, service_role, finperz_mcp;
grant execute on function public.tomar_correos_salientes(integer), public.marcar_correo_enviado(bigint),
  public.registrar_error_correo(bigint, text) to finperz_correos;

-- Las funciones de invitación de la fase 1, con el rol profesional, los permisos elegidos y la cola.
create or replace function finperz_privado.invitar_contador(p_sujeto uuid, p_correo text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_correo text := lower(trim(p_correo));
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  if v_correo = public.correo_verificado() or v_correo !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise invalid_parameter_value;
  end if;

  insert into public.invitaciones (sujeto_id, correo, invitada_por, enviada_en)
  values (p_sujeto, v_correo, auth.uid(), now())
  on conflict (sujeto_id, correo) do update
    set correo = excluded.correo, enviada_en = coalesce(invitaciones.enviada_en, now())
    where invitaciones.aceptada_por is null
  returning id into v_id;
  if v_id is null then raise unique_violation; end if;

  perform finperz_privado.encolar_invitacion(v_id);
  perform finperz_privado.auditar(p_sujeto, 'invitar_contador', jsonb_build_object('invitacion_id', v_id));
  return v_id;
end;
$$;

create or replace function finperz_privado.aceptar_invitacion(p_invitacion uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_invitacion public.invitaciones;
begin
  select * into v_invitacion from public.invitaciones
    where id = p_invitacion and correo = public.correo_verificado() for update;
  if not found then raise insufficient_privilege; end if;
  perform finperz_privado.exigir_invitacion_emitida(v_invitacion);
  if v_invitacion.aceptada_por = auth.uid() then return v_invitacion.sujeto_id; end if;
  if v_invitacion.aceptada_por is not null then raise insufficient_privilege; end if;

  insert into public.usuarios (id) values (auth.uid()) on conflict do nothing;
  insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
  values (v_invitacion.sujeto_id, auth.uid(), 'profesional', array(
    select permiso from unnest(array['ver', 'confirmar_propuestas', 'aprobar_cierre']) as permiso
    where permiso = any(v_invitacion.permisos)
  ), v_invitacion.especialidad)
  on conflict (sujeto_id, usuario_id) do nothing;

  update public.invitaciones set aceptada_por = auth.uid() where id = p_invitacion;
  perform finperz_privado.auditar(v_invitacion.sujeto_id, 'aceptar_invitacion', jsonb_build_object('invitacion_id', p_invitacion));
  return v_invitacion.sujeto_id;
end;
$$;

create or replace function finperz_privado.cambiar_permisos_contador(p_sujeto uuid, p_usuario uuid, p_permisos text[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_anteriores text[];
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  if p_permisos is null or array_position(p_permisos, null) is not null
    or not p_permisos <@ array['ver', 'confirmar_propuestas', 'aprobar_cierre'] then
    raise invalid_parameter_value;
  end if;

  select permisos into v_anteriores from public.membresias
    where sujeto_id = p_sujeto and usuario_id = p_usuario and rol = 'profesional' for update;
  if not found then raise no_data_found; end if;

  update public.membresias set permisos = array(
    select permiso from unnest(array['ver', 'confirmar_propuestas', 'aprobar_cierre']) as permiso
    where permiso = any(p_permisos) or (permiso = 'ver' and cardinality(p_permisos) > 0)
  ) where sujeto_id = p_sujeto and usuario_id = p_usuario;

  perform finperz_privado.auditar(p_sujeto, 'cambiar_permisos_contador',
    (select jsonb_build_object('usuario_id', p_usuario, 'anteriores', v_anteriores, 'actuales', permisos)
     from public.membresias where sujeto_id = p_sujeto and usuario_id = p_usuario));
end;
$$;

create or replace function finperz_privado.exigir_permiso_cierre(p_sujeto uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  perform 1 from public.membresias
    where sujeto_id = p_sujeto and usuario_id = auth.uid()
      and rol in ('dueño', 'profesional') and 'aprobar_cierre' = any(permisos)
    for share;
  if not found then raise insufficient_privilege; end if;
end;
$$;

-- 4. Oficina, negocios y contribuyente (propuesta del Arquitecto aprobada por Cristian, PR #66).
-- El sujeto sigue siendo lo que se comparte (membresías, RLS, credenciales, auditoría), pero ahora es un
-- negocio o el libro personal de una persona. Los datos fiscales de un CUIT viven en su contribuyente,
-- que puede tener varios negocios. La "oficina" no es una tabla: es lo que cada usuario ve.
create table public.contribuyentes (
  id uuid primary key default gen_random_uuid(),
  cuit text check (cuit ~ '^[0-9]{11}$'),
  tipo text not null check (tipo in ('persona_humana', 'persona_juridica')),
  forma text check (forma in ('persona_humana', 'sociedad_de_hecho', 'sas', 'srl', 'sa', 'sau', 'otra')),
  titular text check (length(btrim(titular)) between 1 and 80),
  titular_id uuid references public.usuarios,
  razon_social text check (length(btrim(razon_social)) between 1 and 160),
  regimen_iibb text check (regimen_iibb in ('simplificado_cordoba', 'contribuyente_local', 'convenio_multilateral')),
  cierre_ejercicio text check (cierre_ejercicio ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  -- El semáforo del monotributo es solo un dato. Su cálculo, que suma todos los negocios del CUIT, llega después.
  semaforo_monotributo boolean not null default false,
  unique (id, tipo),
  constraint contribuyentes_cuit_digito_valido check (finperz_privado.cuit_con_digito_valido(cuit)),
  constraint contribuyentes_cuit_prefijo check (cuit is null
    or (tipo = 'persona_humana' and left(cuit, 2) in ('20', '23', '24', '27'))
    or (tipo = 'persona_juridica' and left(cuit, 2) in ('30', '33', '34'))),
  constraint contribuyentes_forma_tipo check (forma is null or (forma = 'persona_humana') = (tipo = 'persona_humana')),
  constraint contribuyentes_cierre_persona_humana check (
    forma is distinct from 'persona_humana' or cierre_ejercicio is null or cierre_ejercicio = '12-31'),
  constraint contribuyentes_semaforo_persona_humana check (not semaforo_monotributo or tipo = 'persona_humana'),
  constraint contribuyentes_titular_persona_humana check (titular_id is null or tipo = 'persona_humana')
);
create unique index contribuyentes_un_cuit_por_titular on public.contribuyentes (titular_id, cuit)
  where titular_id is not null and cuit is not null;

-- El CUIT del sujeto pasa a ser opcional: con "Después", el negocio muestra "Faltan tus datos fiscales".
alter table public.sujetos
  alter column cuit drop not null,
  add column clase text not null default 'negocio' check (clase in ('negocio', 'personal')),
  add column contribuyente_id uuid,
  add column titular_id uuid references public.usuarios,
  add column tipo_negocio text check (tipo_negocio in ('gastronomia', 'comercio', 'servicios', 'otro')),
  add constraint sujetos_contribuyente_fk foreign key (contribuyente_id, tipo) references public.contribuyentes (id, tipo);
create index sujetos_por_contribuyente on public.sujetos (contribuyente_id);

-- Un negocio toma el tipo y el CUIT de su contribuyente: hay un solo lugar donde se cargan.
create function finperz_privado.fijar_datos_del_contribuyente()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.clase = 'negocio' and new.contribuyente_id is not null then
    select tipo, cuit into new.tipo, new.cuit from public.contribuyentes where id = new.contribuyente_id;
  end if;
  return new;
end;
$$;

create trigger sujetos_datos_del_contribuyente before insert or update of contribuyente_id, cuit, tipo, clase
  on public.sujetos for each row execute function finperz_privado.fijar_datos_del_contribuyente();

alter table public.condiciones_fiscales
  add column actividad text check (actividad in ('venta_de_bienes', 'servicios')),
  add constraint condiciones_actividad_monotributo check (condicion = 'monotributo' or actividad is null);

-- Una sociedad no puede ser monotributista (el tipo del negocio es el de su contribuyente).
create function finperz_privado.verificar_monotributo_persona_humana()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.condicion = 'monotributo'
    and exists (select 1 from public.sujetos where id = new.sujeto_id and tipo <> 'persona_humana') then
    raise check_violation using constraint = 'condiciones_monotributo_persona_humana',
      message = 'Una sociedad no puede ser monotributista: elegí responsable inscripto o exento.';
  end if;
  return new;
end;
$$;

create trigger condiciones_monotributo_persona_humana before insert or update of condicion, sujeto_id
  on public.condiciones_fiscales for each row execute function finperz_privado.verificar_monotributo_persona_humana();

-- 5. Socios (del contribuyente), personas que retiran y cuentas de uso mixto (del negocio).
-- En la A solo se guardan, validados. Sus cuentas contables se crean en la ficha E, con el Experto Contable.
create table public.socios (
  id uuid primary key default gen_random_uuid(),
  contribuyente_id uuid not null references public.contribuyentes,
  orden integer not null check (orden between 1 and 50),
  nombre text not null check (length(btrim(nombre)) between 1 and 120),
  cuit text not null check (
    cuit ~ '^[0-9]{11}$' and finperz_privado.cuit_con_digito_valido(cuit)
    and left(cuit, 2) in ('20', '23', '24', '27', '30', '33', '34')
  ),
  -- Porcentaje en centésimos de punto: 6000 = 60 %. Entero, sin flotantes.
  porcentaje_centesimos integer not null check (porcentaje_centesimos between 1 and 10000),
  unique (contribuyente_id, orden),
  unique (contribuyente_id, cuit)
);

create table public.beneficiarios_retiros (
  id uuid primary key default gen_random_uuid(),
  sujeto_id uuid not null references public.sujetos,
  orden integer not null check (orden between 1 and 20),
  nombre text not null check (length(btrim(nombre)) between 1 and 120),
  unique (sujeto_id, orden)
);

create table public.cuentas_uso_mixto (
  id uuid primary key default gen_random_uuid(),
  sujeto_id uuid not null references public.sujetos,
  orden integer not null check (orden between 1 and 20),
  tipo text not null check (tipo in ('banco', 'billetera', 'tarjeta')),
  nombre text not null check (length(btrim(nombre)) between 1 and 80),
  unique (sujeto_id, orden)
);

-- Uso mixto y personas que retiran existen solo en un negocio a nombre de una persona humana.
create function finperz_privado.exigir_sujeto_persona_humana()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.sujetos where id = new.sujeto_id and clase = 'negocio' and tipo = 'persona_humana') then
    raise check_violation using constraint = 'solo_persona_humana',
      message = case tg_table_name
        when 'cuentas_uso_mixto' then 'Las cuentas de uso mixto son solo para un negocio a tu nombre.'
        else 'Las personas que retiran sin ser socias son solo para un negocio a tu nombre.' end;
  end if;
  return new;
end;
$$;

create trigger cuentas_uso_mixto_persona_humana before insert or update of sujeto_id on public.cuentas_uso_mixto
  for each row execute function finperz_privado.exigir_sujeto_persona_humana();
create trigger beneficiarios_persona_humana before insert or update of sujeto_id on public.beneficiarios_retiros
  for each row execute function finperz_privado.exigir_sujeto_persona_humana();

-- Una sociedad tiene los socios mínimos de su forma y sus porcentajes suman exactamente 100 %.
-- Se verifica al confirmar la transacción, cuando ya están todos los socios cargados.
create function finperz_privado.minimo_de_socios(p_forma text)
returns integer language sql immutable set search_path = '' as $$
  select case when p_forma in ('srl', 'sa', 'sociedad_de_hecho') then 2 when p_forma in ('sas', 'sau', 'otra') then 1 else 0 end;
$$;

-- 6000 → "60"; 3350 → "33,5"; 3333 → "33,33".
create function finperz_privado.porcentaje_texto(p_centesimos bigint)
returns text language sql immutable set search_path = '' as $$
  select (p_centesimos / 100)::text || case when p_centesimos % 100 = 0 then ''
    else ',' || rtrim(lpad((p_centesimos % 100)::text, 2, '0'), '0') end;
$$;

create function finperz_privado.mensaje_porcentajes(p_total bigint)
returns text language sql immutable set search_path = '' as $$
  select format('Los porcentajes de los socios suman %s %%: %s %s %%.', finperz_privado.porcentaje_texto(p_total),
    case when p_total < 10000 then 'falta' else 'sobra' end, finperz_privado.porcentaje_texto(abs(10000 - p_total)));
$$;

create function finperz_privado.verificar_socios()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_contribuyente public.contribuyentes;
  v_cantidad integer;
  v_total bigint;
begin
  if tg_table_name = 'contribuyentes' then
    select * into v_contribuyente from public.contribuyentes where id = new.id;
  elsif tg_op = 'DELETE' then
    select * into v_contribuyente from public.contribuyentes where id = old.contribuyente_id;
  else
    select * into v_contribuyente from public.contribuyentes where id = new.contribuyente_id;
  end if;
  if not found then return null; end if;
  select count(*), coalesce(sum(porcentaje_centesimos), 0) into v_cantidad, v_total
    from public.socios where contribuyente_id = v_contribuyente.id;
  if v_contribuyente.tipo = 'persona_humana' and v_cantidad > 0 then
    raise check_violation using constraint = 'socios_completos',
      message = 'Un negocio a tu nombre no tiene socios.';
  end if;
  if v_contribuyente.forma is not null and v_contribuyente.forma <> 'persona_humana' then
    if v_cantidad < finperz_privado.minimo_de_socios(v_contribuyente.forma) then
      raise check_violation using constraint = 'socios_completos',
        message = format('Una %s necesita al menos %s socios.', upper(v_contribuyente.forma),
          finperz_privado.minimo_de_socios(v_contribuyente.forma));
    end if;
    if v_total <> 10000 then
      raise check_violation using constraint = 'socios_completos',
        message = finperz_privado.mensaje_porcentajes(v_total);
    end if;
  end if;
  return null;
end;
$$;

create constraint trigger socios_completos after insert or update or delete on public.socios
  deferrable initially deferred for each row execute function finperz_privado.verificar_socios();
create constraint trigger contribuyentes_socios_completos after insert or update of forma on public.contribuyentes
  deferrable initially deferred for each row execute function finperz_privado.verificar_socios();

alter table public.contribuyentes enable row level security;
alter table public.socios enable row level security;
alter table public.beneficiarios_retiros enable row level security;
alter table public.cuentas_uso_mixto enable row level security;
revoke all on public.contribuyentes, public.socios, public.beneficiarios_retiros, public.cuentas_uso_mixto
  from public, anon, authenticated, service_role;
grant select on public.contribuyentes, public.socios, public.beneficiarios_retiros, public.cuentas_uso_mixto to authenticated;
-- El contribuyente y sus socios los ve quien ve alguno de sus negocios (la RLS de sujetos decide).
create policy contribuyentes_visibles on public.contribuyentes for select to authenticated
  using (exists (select 1 from public.sujetos s where s.contribuyente_id = contribuyentes.id));
create policy socios_visibles on public.socios for select to authenticated
  using (exists (select 1 from public.sujetos s where s.contribuyente_id = socios.contribuyente_id));
create policy beneficiarios_visibles on public.beneficiarios_retiros for select to authenticated
  using (public.tiene_permiso(sujeto_id, 'ver'));
create policy cuentas_uso_mixto_visibles on public.cuentas_uso_mixto for select to authenticated
  using (public.tiene_permiso(sujeto_id, 'ver'));

-- Busca el contribuyente del CUIT entre los negocios de los que el usuario es dueño, para reusarlo.
create function finperz_privado.contribuyente_del_dueno(p_usuario uuid, p_cuit text, p_tipo text)
returns uuid language sql stable set search_path = '' as $$
  select c.id from public.contribuyentes c
  where p_cuit is not null and c.cuit = p_cuit and c.tipo = p_tipo and exists (
    select 1 from public.sujetos s join public.membresias m on m.sujeto_id = s.id and m.rol = 'dueño'
    where s.contribuyente_id = c.id and m.usuario_id = p_usuario)
  order by c.id limit 1;
$$;

-- El alta de la fase 1 crea (o reusa) el contribuyente y el negocio, con un solo libro.
create or replace function finperz_privado.crear_sujeto(p_nombre text, p_tipo text, p_cuit text, p_condicion text, p_categoria text, p_desde date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_contribuyente uuid;
  v_sujeto uuid;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;

  insert into public.usuarios (id) values (auth.uid()) on conflict do nothing;
  v_contribuyente := finperz_privado.contribuyente_del_dueno(auth.uid(), p_cuit, p_tipo);
  if v_contribuyente is null then
    insert into public.contribuyentes (cuit, tipo, forma, titular_id)
    values (p_cuit, p_tipo, case when p_tipo = 'persona_humana' then 'persona_humana' end,
      case when p_tipo = 'persona_humana' then auth.uid() end)
    returning id into v_contribuyente;
  end if;
  insert into public.sujetos (nombre, tipo, cuit, clase, contribuyente_id, titular_id)
  values (trim(p_nombre), p_tipo, p_cuit, 'negocio', v_contribuyente, case when p_tipo = 'persona_humana' then auth.uid() end)
  returning id into v_sujeto;
  insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
  values (v_sujeto, auth.uid(), 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
  insert into public.libros (sujeto_id, nombre, fecha_arranque) values (v_sujeto, 'Negocio', p_desde);
  insert into public.condiciones_fiscales (sujeto_id, condicion, categoria, desde)
  values (v_sujeto, trim(p_condicion), trim(p_categoria), p_desde);

  perform finperz_privado.auditar(v_sujeto, 'crear_sujeto',
    jsonb_build_object('libros', array['Negocio'], 'contribuyente_id', v_contribuyente,
      'condicion', p_condicion, 'categoria', p_categoria, 'desde', p_desde));
  return v_sujeto;
end;
$$;

-- Datos de la fase 1: un contribuyente por sujeto (o el mismo, si el dueño repite el CUIT), y cada libro
-- Personal pasa a un sujeto personal de su dueño. Los asientos no se tocan (G1): solo cambia el sujeto
-- del libro. Si el dueño ya tiene un libro personal, el segundo libro Personal se borra solo si está vacío
-- (lo creaba el alta automáticamente); si tiene datos, la migración se detiene para revisarlo a mano.
create function finperz_privado.migrar_datos_f1()
returns void language plpgsql set search_path = '' as $$
declare
  v_sujeto public.sujetos;
  v_libro public.libros;
  v_dueno uuid;
  v_contribuyente uuid;
  v_personal uuid;
begin
  for v_sujeto in select * from public.sujetos where clase = 'negocio' and contribuyente_id is null order by id loop
    select usuario_id into v_dueno from public.membresias
      where sujeto_id = v_sujeto.id and rol = 'dueño' order by usuario_id limit 1;
    v_contribuyente := finperz_privado.contribuyente_del_dueno(v_dueno, v_sujeto.cuit, v_sujeto.tipo);
    if v_contribuyente is null then
      insert into public.contribuyentes (cuit, tipo, forma, titular_id)
      values (v_sujeto.cuit, v_sujeto.tipo, case when v_sujeto.tipo = 'persona_humana' then 'persona_humana' end,
        case when v_sujeto.tipo = 'persona_humana' then v_dueno end)
      returning id into v_contribuyente;
    end if;
    update public.sujetos set contribuyente_id = v_contribuyente,
      titular_id = case when tipo = 'persona_humana' then v_dueno end
      where id = v_sujeto.id;

    for v_libro in select * from public.libros where sujeto_id = v_sujeto.id and nombre = 'Personal' loop
      if v_dueno is null then
        raise exception 'El sujeto % tiene un libro Personal sin dueño: revisalo a mano.', v_sujeto.id;
      end if;
      select id into v_personal from public.sujetos where clase = 'personal' and titular_id = v_dueno;
      if found then
        begin
          delete from public.libros where id = v_libro.id;
        exception when foreign_key_violation then
          raise exception 'El libro Personal % tiene datos y su dueño ya tiene un libro personal: revisalo a mano.', v_libro.id;
        end;
      else
        insert into public.sujetos (nombre, tipo, clase, titular_id)
        values ('Finanzas personales', 'persona_humana', 'personal', v_dueno) returning id into v_personal;
        insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
        values (v_personal, v_dueno, 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
        update public.libros set sujeto_id = v_personal where id = v_libro.id;
      end if;
    end loop;
  end loop;
end;
$$;

select finperz_privado.migrar_datos_f1();

-- Con los datos acomodados: negocio con contribuyente, personal con titular, un libro por sujeto.
alter table public.sujetos
  add constraint sujetos_clase_contribuyente check ((clase = 'negocio') = (contribuyente_id is not null)),
  add constraint sujetos_personal_titular check (
    clase <> 'personal' or (titular_id is not null and tipo = 'persona_humana' and cuit is null));
create unique index sujetos_un_personal_por_usuario on public.sujetos (titular_id) where clase = 'personal';
alter table public.libros add constraint libros_un_libro_por_sujeto unique (sujeto_id);

-- 6. Cuestionario de entrada: uno por usuario. Los pasos 1 y 2 pasan antes de que exista el sujeto.
create table public.cuestionarios (
  usuario_id uuid primary key references public.usuarios,
  nombre text check (length(btrim(nombre)) between 1 and 80),
  profesionales jsonb not null default '[]'
    check (jsonb_typeof(profesionales) = 'array' and jsonb_array_length(profesionales) <= 5),
  finanzas jsonb check (jsonb_typeof(finanzas) = 'object'),
  negocio jsonb check (jsonb_typeof(negocio) = 'object'),
  sujeto_id uuid unique references public.sujetos,
  actualizado_en timestamptz not null default now()
);

alter table public.cuestionarios enable row level security;
revoke all on public.cuestionarios from public, anon, authenticated, service_role;
grant select on public.cuestionarios to authenticated;
-- Solo lo ve quien lo responde. Por MCP, solo si la credencial es del sujeto que se creó con él.
create policy cuestionario_propio on public.cuestionarios for select to authenticated
  using (usuario_id = (select auth.uid()) and (select auth.jwt()->>'aal') = 'aal2' and (
    (select auth.jwt()->>'credencial_id') is null or (sujeto_id is not null and public.tiene_permiso(sujeto_id, 'ver'))
  ));

-- 7. Respuestas del cuestionario. Todas pasan por ejecutar_comando (persona, idempotencia, auditoría).
create function finperz_privado.texto_obligatorio(p_valor text, p_maximo integer, p_mensaje text)
returns text language plpgsql immutable set search_path = '' as $$
begin
  if p_valor is null or length(btrim(p_valor)) not between 1 and p_maximo then
    raise sqlstate 'FZ400' using message = p_mensaje;
  end if;
  return btrim(p_valor);
end;
$$;

create function finperz_privado.cuestionario_abierto()
returns public.cuestionarios language plpgsql set search_path = '' as $$
declare
  v_cuestionario public.cuestionarios;
begin
  select * into v_cuestionario from public.cuestionarios where usuario_id = auth.uid() for update;
  if found and v_cuestionario.sujeto_id is not null then
    raise sqlstate 'FZ409' using message = 'Tu negocio ya está creado con este cuestionario. Los cambios se hacen desde su configuración.';
  end if;
  return v_cuestionario;
end;
$$;

-- Paso 1: nombre y profesionales. La respuesta es la misma exista o no el correo como usuario:
-- acá no se busca a nadie. La invitación se crea al confirmar el paso 3 y sale al abrir el libro.
create function finperz_privado.responder_vos(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_propio text := public.correo_verificado();
  v_nombre text;
  v_profesional jsonb;
  v_correo text;
  v_correos text[] := '{}';
  v_especialidad text;
  v_lista jsonb := '[]';
  v_orden integer := 0;
begin
  if v_propio is null then raise insufficient_privilege; end if;
  perform finperz_privado.cuestionario_abierto();
  v_nombre := finperz_privado.texto_obligatorio(p_datos->>'nombre', 80, 'nombre: contanos cómo te llamás (hasta 80 caracteres).');
  if jsonb_typeof(coalesce(p_datos->'profesionales', '[]')) <> 'array' or jsonb_array_length(coalesce(p_datos->'profesionales', '[]')) > 5 then
    raise sqlstate 'FZ400' using message = 'profesionales: podés invitar hasta 5 profesionales.';
  end if;
  for v_profesional in select * from jsonb_array_elements(coalesce(p_datos->'profesionales', '[]')) loop
    v_orden := v_orden + 1;
    v_correo := lower(btrim(v_profesional->>'correo'));
    if v_correo is null or v_correo !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' or length(v_correo) > 254 then
      raise sqlstate 'FZ400' using message = format('profesionales[%s].correo: revisá el email.', v_orden - 1);
    end if;
    if v_correo = v_propio then
      raise sqlstate 'FZ400' using message = format('profesionales[%s].correo: tiene que ser distinto del tuyo.', v_orden - 1);
    end if;
    if v_correo = any(v_correos) then
      raise sqlstate 'FZ400' using message = format('profesionales[%s].correo: ya lo cargaste.', v_orden - 1);
    end if;
    v_especialidad := coalesce(v_profesional->>'especialidad', 'contador');
    if v_especialidad not in ('contador', 'estudio_contable', 'liquidador_de_sueldos', 'asesor') then
      raise sqlstate 'FZ400' using message = format('profesionales[%s].especialidad: elegí contador, estudio_contable, liquidador_de_sueldos o asesor.', v_orden - 1);
    end if;
    v_correos := array_append(v_correos, v_correo);
    v_lista := v_lista || jsonb_build_array(jsonb_build_object(
      'correo', v_correo, 'especialidad', v_especialidad,
      'permisos', to_jsonb(array['ver']
        || case when coalesce((v_profesional->>'confirmar_propuestas')::boolean, false) then array['confirmar_propuestas'] else '{}'::text[] end
        || case when coalesce((v_profesional->>'aprobar_cierre')::boolean, false) then array['aprobar_cierre'] else '{}'::text[] end)));
  end loop;

  insert into public.usuarios (id) values (auth.uid()) on conflict do nothing;
  insert into public.cuestionarios (usuario_id, nombre, profesionales) values (auth.uid(), v_nombre, v_lista)
  on conflict (usuario_id) do update set nombre = excluded.nombre, profesionales = excluded.profesionales, actualizado_en = now();
  return jsonb_build_object('paso', 'vos', 'profesionales', jsonb_array_length(v_lista),
    'aviso', case when jsonb_array_length(v_lista) > 0 then
      'Cuando abras el libro le mandamos la invitación a cada profesional. La acepta desde su cuenta de finperz o creando su perfil de profesional.'
    end);
end;
$$;

-- Paso 2: finanzas personales y cuentas de uso mixto. Con "Sí" se crea el sujeto personal de la persona,
-- con su libro (uno por usuario). Con "No" no se crea nada personal: solo quedan anotadas las cuentas de
-- uso mixto, que entran al negocio en el paso 3.
create function finperz_privado.responder_finanzas(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_cuestionario public.cuestionarios;
  v_lleva boolean;
  v_cuenta jsonb;
  v_personales jsonb := '[]';
  v_mixtas jsonb := '[]';
  v_claves text[] := '{}';
  v_indice integer;
  v_personal uuid;
begin
  v_cuestionario := finperz_privado.cuestionario_abierto();
  if v_cuestionario.nombre is null then
    raise sqlstate 'FZ400' using message = 'Antes contanos cómo te llamás (paso 1).';
  end if;
  if jsonb_typeof(p_datos->'lleva_finanzas_personales') is distinct from 'boolean' then
    raise sqlstate 'FZ400' using message = 'lleva_finanzas_personales: respondé sí o no.';
  end if;
  v_lleva := (p_datos->>'lleva_finanzas_personales')::boolean;
  if not v_lleva and jsonb_array_length(coalesce(p_datos->'cuentas_personales', '[]')) > 0 then
    raise sqlstate 'FZ400' using message = 'cuentas_personales: si no llevás tus finanzas personales, no cargues cuentas personales.';
  end if;

  v_indice := -1;
  for v_cuenta in select * from jsonb_array_elements(coalesce(p_datos->'cuentas_personales', '[]')) loop
    v_indice := v_indice + 1;
    if v_cuenta->>'tipo' not in ('banco', 'billetera', 'inversion', 'tarjeta') or v_cuenta->>'tipo' is null then
      raise sqlstate 'FZ400' using message = format('cuentas_personales[%s].tipo: elegí banco, billetera, inversion o tarjeta.', v_indice);
    end if;
    v_personales := v_personales || jsonb_build_array(jsonb_build_object('tipo', v_cuenta->>'tipo',
      'nombre', finperz_privado.texto_obligatorio(v_cuenta->>'nombre', 80, format('cuentas_personales[%s].nombre: indicá el nombre.', v_indice))));
  end loop;

  v_indice := -1;
  for v_cuenta in select * from jsonb_array_elements(coalesce(p_datos->'uso_mixto', '[]')) loop
    v_indice := v_indice + 1;
    if v_indice >= 20 then raise sqlstate 'FZ400' using message = 'uso_mixto: podés marcar hasta 20 cuentas.'; end if;
    if v_cuenta->>'tipo' not in ('banco', 'billetera', 'tarjeta') or v_cuenta->>'tipo' is null then
      raise sqlstate 'FZ400' using message = format('uso_mixto[%s].tipo: elegí banco, billetera o tarjeta.', v_indice);
    end if;
    v_cuenta := jsonb_build_object('tipo', v_cuenta->>'tipo',
      'nombre', finperz_privado.texto_obligatorio(v_cuenta->>'nombre', 80, format('uso_mixto[%s].nombre: indicá el nombre.', v_indice)));
    if lower((v_cuenta->>'tipo') || ' ' || (v_cuenta->>'nombre')) = any(v_claves) then
      raise sqlstate 'FZ400' using message = format('uso_mixto[%s]: ya la marcaste.', v_indice);
    end if;
    v_claves := array_append(v_claves, lower((v_cuenta->>'tipo') || ' ' || (v_cuenta->>'nombre')));
    v_mixtas := v_mixtas || jsonb_build_array(v_cuenta);
  end loop;

  update public.cuestionarios set finanzas = jsonb_build_object(
      'lleva_finanzas_personales', v_lleva, 'cuentas_personales', v_personales, 'uso_mixto', v_mixtas),
    actualizado_en = now()
  where usuario_id = auth.uid();

  select id into v_personal from public.sujetos where clase = 'personal' and titular_id = auth.uid();
  if v_lleva and v_personal is null then
    insert into public.sujetos (nombre, tipo, clase, titular_id)
    values (v_cuestionario.nombre, 'persona_humana', 'personal', auth.uid()) returning id into v_personal;
    insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (v_personal, auth.uid(), 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
    -- La fecha de arranque real la fija la puesta en marcha; hasta entonces queda la de hoy.
    insert into public.libros (sujeto_id, nombre, fecha_arranque)
    values (v_personal, 'Personal', finperz_privado.hoy_en_argentina());
    perform finperz_privado.auditar(v_personal, 'crear_personal', jsonb_build_object('cuentas_personales', jsonb_array_length(v_personales)));
  end if;
  return jsonb_build_object('paso', 'finanzas', 'cuentas_personales', jsonb_array_length(v_personales),
    'uso_mixto', jsonb_array_length(v_mixtas), 'personal_id', case when v_lleva then v_personal end);
end;
$$;

create function finperz_privado.nombre_de_forma(p_forma text)
returns text language sql immutable set search_path = '' as $$
  select case p_forma when 'sociedad_de_hecho' then 'sociedad de hecho' when 'otra' then 'sociedad de esa forma'
    else upper(p_forma) end;
$$;

-- Paso 3: el negocio. Valida todo y, si lleva negocio, crea el sujeto, su libro, el plan "gastronomía",
-- los socios o las personas que retiran, las cuentas de uso mixto y las invitaciones pendientes.
-- La fecha de arranque real la fija la ficha E al abrir el libro; hasta entonces queda la de hoy.
create function finperz_privado.responder_negocio(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_cuestionario public.cuestionarios;
  v_humana boolean;
  v_forma text := p_datos->>'forma';
  v_fiscal jsonb := p_datos->'fiscal';
  v_item jsonb;
  v_indice integer;
  v_total bigint := 0;
  v_cuits text[] := '{}';
  v_cuit text;
  v_condicion text;
  v_cierre text;
  v_sujeto uuid;
  v_libro uuid;
  v_hoy date := finperz_privado.hoy_en_argentina();
  v_mixtas jsonb;
  v_avisos jsonb := '[]';
  v_pendientes jsonb := '[]';
  v_invitaciones integer;
  v_tipo text;
  v_contribuyente uuid;
  v_existente public.contribuyentes;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  v_cuestionario := finperz_privado.cuestionario_abierto();
  if v_cuestionario.nombre is null or v_cuestionario.finanzas is null then
    raise sqlstate 'FZ400' using message = 'Antes respondé quién sos (paso 1) y tus finanzas (paso 2).';
  end if;
  if jsonb_typeof(p_datos->'lleva_negocio') is distinct from 'boolean' then
    raise sqlstate 'FZ400' using message = 'lleva_negocio: respondé sí o no.';
  end if;
  if not (p_datos->>'lleva_negocio')::boolean then
    update public.cuestionarios set negocio = jsonb_build_object('lleva_negocio', false), actualizado_en = now()
      where usuario_id = auth.uid();
    return jsonb_build_object('paso', 'negocio', 'lleva_negocio', false, 'aviso',
      'Guardamos tus respuestas. En esta versión finperz lleva el libro del negocio: te avisamos cuando llegue el libro personal.');
  end if;

  if p_datos->>'tipo_negocio' is null or p_datos->>'tipo_negocio' not in ('gastronomia', 'comercio', 'servicios', 'otro') then
    raise sqlstate 'FZ400' using message = 'tipo_negocio: elegí gastronomia, comercio, servicios u otro.';
  end if;
  perform finperz_privado.texto_obligatorio(p_datos->>'nombre', 160, 'nombre: indicá cómo se llama el negocio (hasta 160 caracteres).');
  if v_forma is null or v_forma not in ('persona_humana', 'sociedad_de_hecho', 'sas', 'srl', 'sa', 'sau', 'otra') then
    raise sqlstate 'FZ400' using message = 'forma: elegí persona_humana, sociedad_de_hecho, sas, srl, sa, sau u otra.';
  end if;
  v_humana := v_forma = 'persona_humana';

  -- Socios: solo en sociedades, con el mínimo de su forma y porcentajes que suman 100 %.
  if v_humana and jsonb_array_length(coalesce(p_datos->'socios', '[]')) > 0 then
    raise sqlstate 'FZ400' using message = 'socios: un negocio a tu nombre no tiene socios. Si alguien más retira plata, cargalo en personas_que_retiran.';
  end if;
  if not v_humana and jsonb_array_length(coalesce(p_datos->'socios', '[]')) < finperz_privado.minimo_de_socios(v_forma) then
    raise sqlstate 'FZ400' using message = format('socios: una %s necesita al menos %s %s.', finperz_privado.nombre_de_forma(v_forma),
      finperz_privado.minimo_de_socios(v_forma), case finperz_privado.minimo_de_socios(v_forma) when 1 then 'socio' else 'socios' end);
  end if;
  v_indice := -1;
  for v_item in select * from jsonb_array_elements(coalesce(p_datos->'socios', '[]')) loop
    v_indice := v_indice + 1;
    perform finperz_privado.texto_obligatorio(v_item->>'nombre', 120, format('socios[%s].nombre: indicá el nombre.', v_indice));
    v_cuit := v_item->>'cuit';
    if v_cuit is null or v_cuit !~ '^[0-9]{11}$' or left(v_cuit, 2) not in ('20', '23', '24', '27', '30', '33', '34') then
      raise sqlstate 'FZ400' using message = format('socios[%s].cuit: indicá un CUIT o CUIL de 11 dígitos que empiece con 20, 23, 24, 27, 30, 33 o 34.', v_indice);
    end if;
    if not finperz_privado.cuit_con_digito_valido(v_cuit) then
      raise sqlstate 'FZ400' using message = format('socios[%s].cuit: el dígito verificador no es válido.', v_indice);
    end if;
    if v_cuit = any(v_cuits) then
      raise sqlstate 'FZ400' using message = format('socios[%s].cuit: ya cargaste a ese socio.', v_indice);
    end if;
    v_cuits := array_append(v_cuits, v_cuit);
    if jsonb_typeof(v_item->'porcentaje_centesimos') is distinct from 'number' or (v_item->>'porcentaje_centesimos') !~ '^[0-9]{1,5}$'
      or (v_item->>'porcentaje_centesimos')::integer not between 1 and 10000 then
      raise sqlstate 'FZ400' using message = format('socios[%s].porcentaje: tiene que ser mayor que 0 y hasta 100 %%.', v_indice);
    end if;
    v_total := v_total + (v_item->>'porcentaje_centesimos')::integer;
  end loop;
  if not v_humana and v_total <> 10000 then
    raise sqlstate 'FZ400' using message = 'socios: ' || finperz_privado.mensaje_porcentajes(v_total);
  end if;

  -- Personas que retiran y uso mixto: solo a nombre de una persona humana.
  if not v_humana and jsonb_array_length(coalesce(p_datos->'personas_que_retiran', '[]')) > 0 then
    raise sqlstate 'FZ400' using message = 'personas_que_retiran: en una sociedad, los que retiran son los socios.';
  end if;
  v_indice := -1;
  for v_item in select * from jsonb_array_elements(coalesce(p_datos->'personas_que_retiran', '[]')) loop
    v_indice := v_indice + 1;
    perform finperz_privado.texto_obligatorio(v_item->>'nombre', 120, format('personas_que_retiran[%s].nombre: indicá el nombre.', v_indice));
  end loop;
  v_mixtas := coalesce(v_cuestionario.finanzas->'uso_mixto', '[]');
  if not v_humana and jsonb_array_length(v_mixtas) > 0 then
    raise sqlstate 'FZ400' using message = 'uso_mixto: las cuentas de uso mixto son solo para un negocio a tu nombre. Sacalas en el paso 2.';
  end if;

  -- Datos fiscales: ahora o después.
  if p_datos->>'datos_fiscales' is null or p_datos->>'datos_fiscales' not in ('ahora', 'despues') then
    raise sqlstate 'FZ400' using message = 'datos_fiscales: elegí ahora o despues.';
  end if;
  if p_datos->>'datos_fiscales' = 'despues' then
    if v_fiscal is not null and v_fiscal <> 'null'::jsonb then
      raise sqlstate 'FZ400' using message = 'fiscal: si elegís cargarlos después, no mandes datos fiscales.';
    end if;
    v_fiscal := null;
  else
    if jsonb_typeof(v_fiscal) is distinct from 'object' then
      raise sqlstate 'FZ400' using message = 'fiscal: cargá los datos fiscales o elegí cargarlos después.';
    end if;
    v_cuit := v_fiscal->>'cuit';
    if v_cuit is null or v_cuit !~ '^[0-9]{11}$' then
      raise sqlstate 'FZ400' using message = 'fiscal.cuit: tiene que tener 11 dígitos, con o sin guiones.';
    end if;
    if v_humana and left(v_cuit, 2) not in ('20', '23', '24', '27') then
      raise sqlstate 'FZ400' using message = format(
        'fiscal.cuit: el CUIT de un negocio a tu nombre empieza con 20, 23, 24 o 27. El %s es de sociedades.', left(v_cuit, 2));
    end if;
    if not v_humana and left(v_cuit, 2) not in ('30', '33', '34') then
      raise sqlstate 'FZ400' using message = format(
        'fiscal.cuit: el CUIT de una sociedad empieza con 30, 33 o 34. El %s es de personas humanas.', left(v_cuit, 2));
    end if;
    if not finperz_privado.cuit_con_digito_valido(v_cuit) then
      raise sqlstate 'FZ400' using message = 'fiscal.cuit: el dígito verificador no es válido.';
    end if;
    perform finperz_privado.texto_obligatorio(v_fiscal->>'razon_social', 160, 'fiscal.razon_social: indicá la razón social.');
    v_condicion := v_fiscal->>'condicion_iva';
    if v_condicion is null or v_condicion not in ('monotributo', 'responsable_inscripto', 'exento') then
      raise sqlstate 'FZ400' using message = 'fiscal.condicion_iva: elegí monotributo, responsable_inscripto o exento.';
    end if;
    if v_condicion = 'monotributo' and not v_humana then
      raise sqlstate 'FZ400' using message = 'fiscal.condicion_iva: una sociedad no puede ser monotributista: elegí responsable inscripto o exento.';
    end if;
    if v_condicion = 'monotributo' then
      if v_fiscal->>'categoria' is null or v_fiscal->>'categoria' !~ '^[A-K]$' then
        raise sqlstate 'FZ400' using message = 'fiscal.categoria: elegí la categoría del monotributo, de la A a la K.';
      end if;
      if v_fiscal->>'actividad' is null or v_fiscal->>'actividad' not in ('venta_de_bienes', 'servicios') then
        raise sqlstate 'FZ400' using message = 'fiscal.actividad: elegí venta_de_bienes o servicios.';
      end if;
    elsif v_fiscal ? 'categoria' or v_fiscal ? 'actividad' then
      raise sqlstate 'FZ400' using message = 'fiscal.categoria: la categoría y la actividad son solo para el monotributo.';
    end if;
    if v_fiscal->>'regimen_iibb' is null
      or v_fiscal->>'regimen_iibb' not in ('simplificado_cordoba', 'contribuyente_local', 'convenio_multilateral') then
      raise sqlstate 'FZ400' using message = 'fiscal.regimen_iibb: elegí simplificado_cordoba, contribuyente_local o convenio_multilateral.';
    end if;
    v_cierre := coalesce(v_fiscal->>'cierre_ejercicio', case when v_humana then '12-31' end);
    if v_humana and v_cierre <> '12-31' then
      raise sqlstate 'FZ400' using message = 'fiscal.cierre_ejercicio: si el negocio está a tu nombre, el cierre es el 31 de diciembre.';
    end if;
    if v_cierre is null or v_cierre !~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
      or to_char(to_date('2024-' || v_cierre, 'YYYY-MM-DD'), 'MM-DD') <> v_cierre then
      raise sqlstate 'FZ400' using message = 'fiscal.cierre_ejercicio: indicá el día y el mes del cierre (MM-DD).';
    end if;
  end if;

  -- Todo validado. El contribuyente del CUIT se reusa si la persona ya es dueña de un negocio con ese
  -- CUIT; si no, se crea. Después va el negocio con su único libro, todo en la misma transacción.
  v_tipo := case when v_humana then 'persona_humana' else 'persona_juridica' end;
  v_contribuyente := finperz_privado.contribuyente_del_dueno(auth.uid(), v_fiscal->>'cuit', v_tipo);
  if v_contribuyente is null then
    insert into public.contribuyentes
      (cuit, tipo, forma, titular, titular_id, razon_social, regimen_iibb, cierre_ejercicio, semaforo_monotributo)
    values (v_fiscal->>'cuit', v_tipo, v_forma, case when v_humana then v_cuestionario.nombre end,
      case when v_humana then auth.uid() end, btrim(v_fiscal->>'razon_social'), v_fiscal->>'regimen_iibb', v_cierre,
      coalesce(v_condicion = 'monotributo', false))
    returning id into v_contribuyente;
  else
    -- Se completan los datos que falten (por ejemplo, de un alta de la fase 1) y se respetan los cargados.
    select * into v_existente from public.contribuyentes where id = v_contribuyente for update;
    if v_existente.forma is not null and v_existente.forma <> v_forma then
      raise sqlstate 'FZ409' using message = 'forma: ese CUIT ya está cargado con otra forma.';
    end if;
    if jsonb_array_length(coalesce(p_datos->'socios', '[]')) > 0
      and exists (select 1 from public.socios where contribuyente_id = v_contribuyente) then
      raise sqlstate 'FZ409' using message = 'socios: ese CUIT ya tiene sus socios cargados.';
    end if;
    update public.contribuyentes set forma = coalesce(forma, v_forma),
      titular = coalesce(titular, case when v_humana then v_cuestionario.nombre end),
      razon_social = coalesce(razon_social, btrim(v_fiscal->>'razon_social')),
      regimen_iibb = coalesce(regimen_iibb, v_fiscal->>'regimen_iibb'),
      cierre_ejercicio = coalesce(cierre_ejercicio, v_cierre),
      semaforo_monotributo = semaforo_monotributo or coalesce(v_condicion = 'monotributo', false)
    where id = v_contribuyente;
  end if;
  insert into public.socios (contribuyente_id, orden, nombre, cuit, porcentaje_centesimos)
  select v_contribuyente, orden::integer, btrim(socio->>'nombre'), socio->>'cuit', (socio->>'porcentaje_centesimos')::integer
  from jsonb_array_elements(coalesce(p_datos->'socios', '[]')) with ordinality as s(socio, orden);

  insert into public.sujetos (nombre, tipo, cuit, clase, contribuyente_id, titular_id, tipo_negocio)
  values (btrim(p_datos->>'nombre'), v_tipo, v_fiscal->>'cuit', 'negocio', v_contribuyente,
    case when v_humana then auth.uid() end, p_datos->>'tipo_negocio')
  returning id into v_sujeto;
  insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
  values (v_sujeto, auth.uid(), 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
  insert into public.libros (sujeto_id, nombre, fecha_arranque) values (v_sujeto, 'Negocio', v_hoy) returning id into v_libro;
  if v_fiscal is not null then
    insert into public.condiciones_fiscales (sujeto_id, condicion, categoria, actividad, desde)
    values (v_sujeto, v_condicion, v_fiscal->>'categoria', v_fiscal->>'actividad', v_hoy);
  end if;
  insert into public.beneficiarios_retiros (sujeto_id, orden, nombre)
  select v_sujeto, orden::integer, btrim(persona->>'nombre')
  from jsonb_array_elements(coalesce(p_datos->'personas_que_retiran', '[]')) with ordinality as p(persona, orden);
  insert into public.cuentas_uso_mixto (sujeto_id, orden, tipo, nombre)
  select v_sujeto, orden::integer, cuenta->>'tipo', cuenta->>'nombre'
  from jsonb_array_elements(v_mixtas) with ordinality as c(cuenta, orden);
  insert into public.invitaciones (sujeto_id, correo, invitada_por, permisos, especialidad)
  select v_sujeto, profesional->>'correo', auth.uid(),
    array(select jsonb_array_elements_text(profesional->'permisos')), profesional->>'especialidad'
  from jsonb_array_elements(v_cuestionario.profesionales) as profesional;
  get diagnostics v_invitaciones = row_count;
  perform finperz_privado.cargar_plan_gastronomia(v_libro);

  update public.cuestionarios set negocio = p_datos, sujeto_id = v_sujeto, actualizado_en = now()
    where usuario_id = auth.uid();

  if p_datos->>'tipo_negocio' <> 'gastronomia' then
    v_avisos := v_avisos || jsonb_build_array('Lo anotamos. Por ahora el plan modelo es de gastronomía: seguimos con ese plan y lo podés adaptar.');
  end if;
  if v_condicion = 'responsable_inscripto' then
    v_avisos := v_avisos || jsonb_build_array('Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible: no armamos cuentas de IVA.');
  end if;
  if jsonb_array_length(coalesce(p_datos->'personas_que_retiran', '[]')) > 0 then
    v_avisos := v_avisos || jsonb_build_array('Si comparten el resultado del negocio, consultá con tu contador la figura.');
  end if;
  if v_fiscal is null then
    v_pendientes := v_pendientes || jsonb_build_array(jsonb_build_object('codigo', 'datos_fiscales', 'texto', 'Faltan tus datos fiscales'));
  end if;
  if v_invitaciones > 0 then
    v_pendientes := v_pendientes || jsonb_build_array(jsonb_build_object('codigo', 'invitaciones',
      'texto', 'La invitación a tu profesional sale cuando abras el libro'));
  end if;

  perform finperz_privado.auditar(v_sujeto, 'crear_sujeto_desde_cuestionario', jsonb_build_object(
    'libro_id', v_libro, 'contribuyente_id', v_contribuyente, 'forma', v_forma, 'tipo_negocio', p_datos->>'tipo_negocio', 'datos_fiscales', p_datos->>'datos_fiscales',
    'socios', jsonb_array_length(coalesce(p_datos->'socios', '[]')), 'uso_mixto', jsonb_array_length(v_mixtas),
    'invitaciones_pendientes', v_invitaciones));
  return jsonb_build_object('paso', 'negocio', 'lleva_negocio', true, 'sujeto_id', v_sujeto, 'libro_id', v_libro,
    'contribuyente_id', v_contribuyente,
    'semaforo_monotributo', (select semaforo_monotributo from public.contribuyentes where id = v_contribuyente),
    'avisos', v_avisos, 'pendientes', v_pendientes);
end;
$$;

-- Emite las invitaciones pendientes del sujeto: las deja visibles para el invitado y encola el correo.
-- La ficha E la llama al abrir el libro. La respuesta no dice si los correos tienen usuario.
create function finperz_privado.emitir_invitaciones(p_sujeto uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_id uuid;
  v_cantidad integer := 0;
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  for v_id in
    update public.invitaciones set enviada_en = now()
    where sujeto_id = p_sujeto and enviada_en is null and aceptada_por is null
    returning id
  loop
    perform finperz_privado.encolar_invitacion(v_id);
    v_cantidad := v_cantidad + 1;
  end loop;
  perform finperz_privado.auditar(p_sujeto, 'emitir_invitaciones', jsonb_build_object('cantidad', v_cantidad));
  return jsonb_build_object('sujeto_id', p_sujeto, 'emitidas', v_cantidad);
end;
$$;

-- 8. El despachador de comandos, con las respuestas del cuestionario y la emisión de invitaciones.
create or replace function public.ejecutar_comando(p_clave uuid, p_operacion text, p_datos jsonb)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
  v_actor_tipo text;
  v_canal text;
  v_libro public.libros;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  select actor_tipo, canal into v_actor_tipo, v_canal from finperz_privado.contexto_actor();
  if v_canal = 'mcp' then
    if v_actor_tipo <> 'ia' then raise insufficient_privilege; end if;
    if p_operacion in ('preparar_cierre', 'confirmar_propuestas', 'registrar_asiento') then
      select * into v_libro from public.libros
        where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver');
      if not found then raise no_data_found; end if;

      if p_operacion = 'confirmar_propuestas' then
        perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
      elsif p_operacion = 'preparar_cierre' then
        if not (public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas')
          or public.tiene_permiso(v_libro.sujeto_id, 'aprobar_cierre')) then raise insufficient_privilege; end if;
      else
        -- El período bloqueado devuelve el mismo rechazo a las tres puertas. La IA no registra asientos manuales.
        if not public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas') then raise insufficient_privilege; end if;
        perform finperz_privado.exigir_periodo_abierto(v_libro.id,
          coalesce((p_datos->>'fecha')::date, finperz_privado.hoy_en_argentina()));
      end if;
    end if;
  elsif auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege;
  end if;
  -- La IA actúa con los permisos de su usuario: puede preparar un cierre y confirmar propuestas según la llave.
  if v_actor_tipo <> 'persona' and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then
    if v_canal = 'mcp' and p_operacion = 'cambiar_llave_ia' then
      raise insufficient_privilege using constraint = 'llave_ia_solo_dueno',
        message = 'Solo el dueño, como persona, cambia la llave de confirmación de la IA.';
    end if;
    if v_canal = 'mcp' and p_operacion = 'corregir_propuesta' and p_datos ? 'ensenar_regla' then
      raise insufficient_privilege using constraint = 'reglas_aprobadas_por_persona',
        message = 'Una regla la aprueba una persona con permiso para confirmar propuestas.';
    end if;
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
    when 'responder_vos' then
      respuesta := finperz_privado.responder_vos(p_datos);
    when 'responder_finanzas' then
      respuesta := finperz_privado.responder_finanzas(p_datos);
    when 'responder_negocio' then
      respuesta := finperz_privado.responder_negocio(p_datos);
    when 'emitir_invitaciones' then
      respuesta := finperz_privado.emitir_invitaciones(v_sujeto);
    else
      raise invalid_parameter_value;
  end case;

  update finperz_privado.claves_idempotencia set respuesta = ejecutar_comando.respuesta
    where usuario_id = auth.uid() and clave = p_clave;
  repetido := false;
  return next;
end;
$$;

revoke all on all functions in schema finperz_privado from public, anon, authenticated, service_role, finperz_mcp;

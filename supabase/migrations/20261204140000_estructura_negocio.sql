-- R0-B: la vigencia fiscal pertenece al contribuyente. Negocios del mismo CUIT comparten
-- esta historia, pero conservan libros, permisos y respuestas de estructura propios.
create extension if not exists btree_gist with schema extensions;

alter table public.condiciones_fiscales add column contribuyente_id uuid references public.contribuyentes;
drop policy condiciones_visibles on public.condiciones_fiscales;
drop trigger condiciones_monotributo_persona_humana on public.condiciones_fiscales;

-- Unir vigencias idénticas preserva su cobertura, incluso cuando iniciaban en fechas distintas.
-- Si el historial anterior discrepa, detener la migración para conciliarlo de forma explícita.
create temporary table vigencias_fiscales_r0b on commit drop as
select s.contribuyente_id, f.condicion, f.categoria, f.actividad,
  unnest(range_agg(daterange(f.desde, f.hasta))) as vigencia
from public.condiciones_fiscales f join public.sujetos s on s.id = f.sujeto_id
group by s.contribuyente_id, f.condicion, f.categoria, f.actividad;

do $$
begin
  if exists (select 1 from vigencias_fiscales_r0b where contribuyente_id is null) then
    raise exception 'Hay condiciones fiscales sin contribuyente. Revisalas antes de actualizar.';
  end if;
  if exists (
    select 1 from vigencias_fiscales_r0b a join vigencias_fiscales_r0b b
      on a.contribuyente_id = b.contribuyente_id and a.vigencia && b.vigencia
      and (a.condicion, a.categoria, a.actividad) is distinct from (b.condicion, b.categoria, b.actividad)
  ) then
    raise exception 'Hay vigencias fiscales incompatibles en negocios del mismo contribuyente. Concilialas antes de actualizar.';
  end if;
end;
$$;

delete from public.condiciones_fiscales;
alter table public.condiciones_fiscales
  drop column sujeto_id,
  alter column contribuyente_id set not null,
  add primary key (contribuyente_id, desde),
  add constraint condiciones_vigencias_sin_solapamiento exclude using gist (
    contribuyente_id extensions.gist_uuid_ops with =, daterange(desde, hasta) with &&
  );
create index condicion_fiscal_abierta on public.condiciones_fiscales (contribuyente_id) where hasta is null;
insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, actividad, desde, hasta)
select contribuyente_id, condicion, categoria, actividad, lower(vigencia), upper(vigencia) from vigencias_fiscales_r0b;

create policy condiciones_visibles on public.condiciones_fiscales for select to authenticated
  using (exists (select 1 from public.sujetos s where s.contribuyente_id = condiciones_fiscales.contribuyente_id));

create or replace function finperz_privado.verificar_monotributo_persona_humana()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.condicion = 'monotributo' and exists (
    select 1 from public.contribuyentes where id = new.contribuyente_id and tipo <> 'persona_humana'
  ) then
    raise check_violation using constraint = 'condiciones_monotributo_persona_humana',
      message = 'Una sociedad no puede ser monotributista: elegí responsable inscripto o exento.';
  end if;
  return new;
end;
$$;

create trigger condiciones_monotributo_persona_humana before insert or update of condicion, contribuyente_id
  on public.condiciones_fiscales for each row execute function finperz_privado.verificar_monotributo_persona_humana();

-- El alta o la reasignación de un negocio espera a que terminen los cambios de su contribuyente.
create or replace function finperz_privado.fijar_datos_del_contribuyente()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.clase = 'negocio' and new.contribuyente_id is not null then
    select tipo, cuit into new.tipo, new.cuit from public.contribuyentes where id = new.contribuyente_id for share;
  end if;
  return new;
end;
$$;

alter table public.sujetos
  drop constraint sujetos_contribuyente_fk,
  add constraint sujetos_contribuyente_fk foreign key (contribuyente_id, tipo)
    references public.contribuyentes (id, tipo) on update cascade;

create function finperz_privado.propagar_datos_del_contribuyente()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.tipo = 'persona_juridica' and exists (
    select 1 from public.condiciones_fiscales where contribuyente_id = new.id and condicion = 'monotributo'
  ) then
    raise check_violation using constraint = 'condiciones_monotributo_persona_humana',
      message = 'El contribuyente tiene una vigencia de monotributo.';
  end if;
  update public.sujetos set cuit = new.cuit, tipo = new.tipo, titular_id = new.titular_id
    where contribuyente_id = new.id and (cuit, tipo, titular_id) is distinct from (new.cuit, new.tipo, new.titular_id);
  return null;
end;
$$;

create trigger contribuyentes_propagar_datos after update of cuit, tipo on public.contribuyentes
  for each row when ((old.cuit, old.tipo) is distinct from (new.cuit, new.tipo))
  execute function finperz_privado.propagar_datos_del_contribuyente();

-- La creación de negocios y el alta fiscal de un mismo titular coordinan el reuso por CUIT.
create function finperz_privado.coordinar_altas_del_titular()
returns void language sql set search_path = '' as $$
  select pg_advisory_xact_lock(hashtextextended('finperz:contribuyente:' || auth.uid()::text, 0));
$$;

create function finperz_privado.exigir_dueno_del_contribuyente(p_contribuyente uuid)
returns void language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.sujetos s where s.contribuyente_id = p_contribuyente and not public.es_dueno(s.id)
  ) then
    raise insufficient_privilege;
  end if;
end;
$$;

create function finperz_privado.registrar_condicion_inicial(
  p_contribuyente uuid, p_condicion text, p_categoria text, p_actividad text, p_desde date
)
returns void language plpgsql set search_path = '' as $$
declare
  v_actual public.condiciones_fiscales;
begin
  perform 1 from public.contribuyentes where id = p_contribuyente for update;
  select * into v_actual from public.condiciones_fiscales where contribuyente_id = p_contribuyente and hasta is null;
  if not found then
    insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, actividad, desde)
    values (p_contribuyente, p_condicion, p_categoria, p_actividad, p_desde);
  elsif (v_actual.condicion, v_actual.categoria) is distinct from (p_condicion, p_categoria)
    or (p_actividad is not null and v_actual.actividad is not null and v_actual.actividad <> p_actividad) then
    raise sqlstate 'FZ409' using message = 'Ese CUIT ya tiene una condición fiscal vigente distinta. Usá la misma o actualizala para todo el contribuyente.';
  elsif p_actividad is not null and v_actual.actividad is null then
    update public.condiciones_fiscales set actividad = p_actividad
      where contribuyente_id = p_contribuyente and desde = v_actual.desde;
  end if;
end;
$$;

create or replace function finperz_privado.cambiar_condicion_fiscal(p_sujeto uuid, p_condicion text, p_categoria text, p_desde date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_contribuyente uuid;
  v_actual public.condiciones_fiscales;
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  perform finperz_privado.coordinar_altas_del_titular();

  select c.id into strict v_contribuyente
    from public.contribuyentes c join public.sujetos s on s.contribuyente_id = c.id
    where s.id = p_sujeto for update of c;
  perform finperz_privado.exigir_dueno_del_contribuyente(v_contribuyente);
  select * into strict v_actual from public.condiciones_fiscales
    where contribuyente_id = v_contribuyente and hasta is null;
  if p_desde <= v_actual.desde then raise invalid_parameter_value; end if;

  update public.condiciones_fiscales set hasta = p_desde
    where contribuyente_id = v_contribuyente and desde = v_actual.desde;
  insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde)
  values (v_contribuyente, trim(p_condicion), trim(p_categoria), p_desde);

  perform finperz_privado.auditar(p_sujeto, 'cambiar_condicion_fiscal',
    jsonb_build_object('contribuyente_id', v_contribuyente, 'condicion_anterior', v_actual.condicion,
      'categoria_anterior', v_actual.categoria, 'condicion', p_condicion, 'categoria', p_categoria, 'desde', p_desde));
end;
$$;

-- Un registro por negocio del recorrido. Los adicionales pueden tener libro con la configuración pendiente.
create table public.estructuras_negocio (
  sujeto_id uuid primary key references public.sujetos,
  cuestionario_id uuid not null references public.cuestionarios (usuario_id),
  negocio_configurado boolean not null default false,
  estructura jsonb check (estructura is null or negocio_configurado),
  actualizado_en timestamptz not null default now()
);
create index estructuras_por_cuestionario on public.estructuras_negocio (cuestionario_id);

alter table public.estructuras_negocio enable row level security;
revoke all on public.estructuras_negocio from public, anon, authenticated, service_role;
grant select (sujeto_id, negocio_configurado, estructura) on public.estructuras_negocio to authenticated;
create policy estructuras_visibles on public.estructuras_negocio for select to authenticated
  using (public.tiene_permiso(sujeto_id, 'ver'));

insert into public.estructuras_negocio (sujeto_id, cuestionario_id, negocio_configurado)
select sujeto_id, usuario_id, true from public.cuestionarios where sujeto_id is not null;

create or replace function finperz_privado.crear_sujeto(p_nombre text, p_tipo text, p_cuit text, p_condicion text, p_categoria text, p_desde date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_contribuyente uuid;
  v_sujeto uuid;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;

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
    v_contribuyente, trim(p_condicion), trim(p_categoria), null, p_desde);

  perform finperz_privado.auditar(v_sujeto, 'crear_sujeto',
    jsonb_build_object('libros', array['Negocio'], 'contribuyente_id', v_contribuyente,
      'condicion', p_condicion, 'categoria', p_categoria, 'desde', p_desde));
  return v_sujeto;
end;
$$;

create function finperz_privado.validar_datos_fiscales(v_fiscal jsonb, v_humana boolean)
returns text language plpgsql set search_path = '' as $$
declare
  v_cuit text;
  v_condicion text;
  v_cierre text;
begin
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
  return v_cierre;
end;
$$;

-- Completar un CUIT pendiente reusa el contribuyente del titular si ya existe.
-- Se conservan los sujetos y sus libros. Solo se reasignan los negocios del contribuyente provisional.
create function finperz_privado.completar_contribuyente(p_id uuid, p_fiscal jsonb, p_cierre text)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_original public.contribuyentes;
  v_destino public.contribuyentes;
  v_existente uuid;
  v_cuit text := p_fiscal->>'cuit';
begin
  select * into strict v_original from public.contribuyentes where id = p_id for update;
  perform finperz_privado.exigir_dueno_del_contribuyente(p_id);
  if v_original.cuit is not null and v_original.cuit <> v_cuit then
    raise sqlstate 'FZ409' using message = 'fiscal.cuit: el negocio ya está asociado a otro CUIT.';
  end if;
  v_existente := finperz_privado.contribuyente_del_dueno(auth.uid(), v_cuit, v_original.tipo);
  if v_original.cuit is null and v_existente is not null and v_existente <> p_id then
    perform finperz_privado.exigir_dueno_del_contribuyente(v_existente);
    select * into strict v_destino from public.contribuyentes where id = v_existente for update;
    if (v_original.forma is not null and v_destino.forma is not null and v_original.forma <> v_destino.forma)
      or exists (select 1 from public.condiciones_fiscales where contribuyente_id = p_id) then
      raise sqlstate 'FZ409' using message = 'Ese CUIT ya existe y este contribuyente tiene datos propios. Revisalos antes de unificarlos.';
    end if;
    if not exists (select 1 from public.socios where contribuyente_id = v_existente) then
      update public.socios set contribuyente_id = v_existente where contribuyente_id = p_id;
    elsif exists (select 1 from public.socios where contribuyente_id = p_id) then
      if exists (
        select cuit, nombre, porcentaje_centesimos from public.socios where contribuyente_id = p_id
        except
        select cuit, nombre, porcentaje_centesimos from public.socios where contribuyente_id = v_existente
      ) or (select count(*) from public.socios where contribuyente_id = p_id)
        <> (select count(*) from public.socios where contribuyente_id = v_existente) then
        raise sqlstate 'FZ409' using message = 'socios: ese CUIT ya tiene otros socios cargados.';
      end if;
      delete from public.socios where contribuyente_id = p_id;
    end if;
    update public.contribuyentes set forma = coalesce(forma, v_original.forma), titular = coalesce(titular, v_original.titular)
      where id = v_existente;
    update public.sujetos set contribuyente_id = v_existente where contribuyente_id = p_id;
    delete from public.contribuyentes where id = p_id;
    p_id := v_existente;
  end if;
  perform finperz_privado.registrar_condicion_inicial(
    p_id, p_fiscal->>'condicion_iva', p_fiscal->>'categoria', p_fiscal->>'actividad', finperz_privado.hoy_en_argentina());
  update public.contribuyentes set cuit = v_cuit,
    razon_social = coalesce(razon_social, btrim(p_fiscal->>'razon_social')),
    regimen_iibb = coalesce(regimen_iibb, p_fiscal->>'regimen_iibb'),
    cierre_ejercicio = coalesce(cierre_ejercicio, p_cierre),
    semaforo_monotributo = p_fiscal->>'condicion_iva' = 'monotributo'
    where id = p_id;
  return p_id;
end;
$$;

create function finperz_privado.completar_datos_fiscales(p_sujeto uuid, p_fiscal jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_negocio public.sujetos;
  v_cierre text;
  v_id uuid;
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  perform finperz_privado.coordinar_altas_del_titular();
  select * into strict v_negocio from public.sujetos where id = p_sujeto and clase = 'negocio';
  v_cierre := finperz_privado.validar_datos_fiscales(p_fiscal, v_negocio.tipo = 'persona_humana');
  v_id := finperz_privado.completar_contribuyente(v_negocio.contribuyente_id, p_fiscal, v_cierre);
  perform finperz_privado.auditar(p_sujeto, 'completar_datos_fiscales',
    jsonb_build_object('contribuyente_id', v_id));
  return jsonb_build_object('sujeto_id', p_sujeto, 'contribuyente_id', v_id);
end;
$$;

create or replace function finperz_privado.responder_negocio(p_datos jsonb)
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
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
  v_adicional boolean := v_sujeto is not null;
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
  perform finperz_privado.coordinar_altas_del_titular();
  if v_adicional then
    if not public.es_dueno(v_sujeto) then raise insufficient_privilege; end if;
    perform 1 from public.estructuras_negocio where sujeto_id = v_sujeto and cuestionario_id = auth.uid()
      and not negocio_configurado for update;
    if not found then
      raise sqlstate 'FZ409' using message = 'Este negocio no tiene un cuestionario pendiente.';
    end if;
    select * into v_cuestionario from public.cuestionarios where usuario_id = auth.uid();
    select contribuyente_id into v_contribuyente from public.sujetos where id = v_sujeto;
  else
    v_cuestionario := finperz_privado.cuestionario_abierto();
  end if;
  if v_cuestionario.nombre is null or v_cuestionario.finanzas is null then
    raise sqlstate 'FZ400' using message = 'Antes respondé quién sos (paso 1) y tus finanzas (paso 2).';
  end if;
  if jsonb_typeof(p_datos->'lleva_negocio') is distinct from 'boolean' then
    raise sqlstate 'FZ400' using message = 'lleva_negocio: respondé sí o no.';
  end if;
  if not (p_datos->>'lleva_negocio')::boolean then
    if v_adicional then
      raise sqlstate 'FZ400' using message = 'lleva_negocio: respondé para el negocio que elegiste configurar.';
    end if;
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
  v_mixtas := case when v_adicional then '[]' else coalesce(v_cuestionario.finanzas->'uso_mixto', '[]') end;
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
    v_cierre := finperz_privado.validar_datos_fiscales(v_fiscal, v_humana);
    v_condicion := v_fiscal->>'condicion_iva';
  end if;

  -- Todo validado. El contribuyente del CUIT se reusa si la persona ya es dueña de un negocio con ese
  -- CUIT; si no, se crea. Después va el negocio con su único libro, todo en la misma transacción.
  v_tipo := case when v_humana then 'persona_humana' else 'persona_juridica' end;
  if not v_adicional then
    v_contribuyente := finperz_privado.contribuyente_del_dueno(auth.uid(), v_fiscal->>'cuit', v_tipo);
  end if;
  if v_contribuyente is null then
    insert into public.contribuyentes (tipo, forma, titular, titular_id)
    values (v_tipo, v_forma, case when v_humana then v_cuestionario.nombre end,
      case when v_humana then auth.uid() end)
    returning id into v_contribuyente;
  else
    select * into strict v_existente from public.contribuyentes where id = v_contribuyente for update;
    perform finperz_privado.exigir_dueno_del_contribuyente(v_contribuyente);
    if (v_existente.tipo <> v_tipo and (v_existente.forma is not null or v_existente.cuit is not null))
      or (v_existente.forma is not null and v_existente.forma <> v_forma) then
      raise sqlstate 'FZ409' using message = 'forma: ese contribuyente ya está cargado con otra forma.';
    end if;
    update public.contribuyentes set tipo = v_tipo, forma = coalesce(forma, v_forma),
      titular_id = case when v_humana then auth.uid() end,
      titular = coalesce(titular, case when v_humana then v_cuestionario.nombre end)
      where id = v_contribuyente;
  end if;
  if v_fiscal is not null then
    v_contribuyente := finperz_privado.completar_contribuyente(v_contribuyente, v_fiscal, v_cierre);
  end if;

  if exists (select 1 from public.socios where contribuyente_id = v_contribuyente) then
    if exists (
      select cuit, btrim(nombre), porcentaje_centesimos from public.socios where contribuyente_id = v_contribuyente
      except
      select socio->>'cuit', btrim(socio->>'nombre'), (socio->>'porcentaje_centesimos')::integer
      from jsonb_array_elements(coalesce(p_datos->'socios', '[]')) as s(socio)
    ) or (select count(*) from public.socios where contribuyente_id = v_contribuyente)
        <> jsonb_array_length(coalesce(p_datos->'socios', '[]')) then
      raise sqlstate 'FZ409' using message = 'socios: ese contribuyente ya tiene otros socios cargados.';
    end if;
  else
    insert into public.socios (contribuyente_id, orden, nombre, cuit, porcentaje_centesimos)
    select v_contribuyente, orden::integer, btrim(socio->>'nombre'), socio->>'cuit', (socio->>'porcentaje_centesimos')::integer
    from jsonb_array_elements(coalesce(p_datos->'socios', '[]')) with ordinality as s(socio, orden);
  end if;

  if v_adicional then
    update public.sujetos set nombre = btrim(p_datos->>'nombre'), tipo_negocio = p_datos->>'tipo_negocio' where id = v_sujeto;
    select id into strict v_libro from public.libros where sujeto_id = v_sujeto;
  else
    insert into public.sujetos (nombre, tipo, clase, contribuyente_id, titular_id, tipo_negocio)
    values (btrim(p_datos->>'nombre'), v_tipo, 'negocio', v_contribuyente,
      case when v_humana then auth.uid() end, p_datos->>'tipo_negocio')
    returning id into v_sujeto;
    insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (v_sujeto, auth.uid(), 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
    insert into public.libros (sujeto_id, nombre, fecha_arranque) values (v_sujeto, 'Negocio', v_hoy) returning id into v_libro;
    perform finperz_privado.cargar_plan_gastronomia(v_libro);
  end if;
  insert into public.beneficiarios_retiros (sujeto_id, orden, nombre)
  select v_sujeto, orden::integer, btrim(persona->>'nombre')
  from jsonb_array_elements(coalesce(p_datos->'personas_que_retiran', '[]')) with ordinality as p(persona, orden);
  insert into public.cuentas_uso_mixto (sujeto_id, orden, tipo, nombre)
  select v_sujeto, orden::integer, cuenta->>'tipo', cuenta->>'nombre'
  from jsonb_array_elements(v_mixtas) with ordinality as c(cuenta, orden);
  if not v_adicional then
    insert into public.invitaciones (sujeto_id, correo, invitada_por, permisos, especialidad)
    select v_sujeto, profesional->>'correo', auth.uid(),
      array(select jsonb_array_elements_text(profesional->'permisos')), profesional->>'especialidad'
    from jsonb_array_elements(v_cuestionario.profesionales) as profesional;
    get diagnostics v_invitaciones = row_count;
    update public.cuestionarios set negocio = p_datos, sujeto_id = v_sujeto, actualizado_en = now()
      where usuario_id = auth.uid();
  else
    v_invitaciones := 0;
  end if;
  insert into public.estructuras_negocio (sujeto_id, cuestionario_id, negocio_configurado)
    values (v_sujeto, auth.uid(), true)
    on conflict (sujeto_id) do update set negocio_configurado = true, actualizado_en = now();

  if v_condicion is null then
    select condicion into v_condicion from public.condiciones_fiscales
      where contribuyente_id = v_contribuyente and hasta is null;
  end if;

  if p_datos->>'tipo_negocio' <> 'gastronomia' then
    v_avisos := v_avisos || jsonb_build_array('Lo anotamos. Por ahora el plan modelo es de gastronomía: seguimos con ese plan y lo podés adaptar.');
  end if;
  if v_condicion = 'responsable_inscripto' then
    v_avisos := v_avisos || jsonb_build_array('Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible: no armamos cuentas de IVA.');
  end if;
  if jsonb_array_length(coalesce(p_datos->'personas_que_retiran', '[]')) > 0 then
    v_avisos := v_avisos || jsonb_build_array('Si comparten el resultado del negocio, consultá con tu contador la figura.');
  end if;
  if v_condicion is null then
    v_pendientes := v_pendientes || jsonb_build_array(jsonb_build_object('codigo', 'datos_fiscales', 'texto', 'Faltan tus datos fiscales'));
  end if;
  if v_invitaciones > 0 then
    v_pendientes := v_pendientes || jsonb_build_array(jsonb_build_object('codigo', 'invitaciones',
      'texto', 'La invitación a tu profesional sale cuando abras el libro'));
  end if;

  perform finperz_privado.auditar(v_sujeto,
    case when v_adicional then 'configurar_negocio_pendiente' else 'crear_sujeto_desde_cuestionario' end, jsonb_build_object(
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

create function finperz_privado.agregar_negocios_del_cuestionario(
  p_principal public.sujetos, p_empresas jsonb, p_fecha date
)
returns void language plpgsql set search_path = '' as $$
declare
  v_primera integer := (p_empresas->>'primera')::integer;
  v_lista jsonb := p_empresas->'negocios';
  v_item record;
  v_cuit text;
  v_tipo text;
  v_contribuyente uuid;
  v_sujeto uuid;
  v_libro uuid;
begin
  if jsonb_typeof(v_lista) is distinct from 'array' then
    raise sqlstate 'FZ400' using message = 'empresas.negocios: indicá los negocios.';
  end if;
  if jsonb_array_length(v_lista) not between 2 and 5 or v_primera is null
    or v_primera not between 0 and jsonb_array_length(v_lista) - 1 then
    raise sqlstate 'FZ400' using message = 'empresas: cargá entre 2 y 5 negocios y elegí cuál configurás primero.';
  end if;

  for v_item in select negocio, orden::integer - 1 as indice
    from jsonb_array_elements(v_lista) with ordinality as lista(negocio, orden)
  loop
    perform finperz_privado.texto_obligatorio(v_item.negocio->>'nombre', 160, 'empresas.negocios.nombre: indicá el nombre de cada negocio.');
    v_cuit := v_item.negocio->>'cuit';
    if v_item.indice = v_primera then
      if v_item.negocio ? 'cuit' and v_cuit is distinct from p_principal.cuit then
        raise sqlstate 'FZ400' using message = 'empresas.primera: el negocio que configurás primero usa los datos fiscales del paso anterior.';
      end if;
      update public.sujetos set nombre = btrim(v_item.negocio->>'nombre') where id = p_principal.id;
      update public.cuestionarios
        set negocio = jsonb_set(negocio, '{nombre}', to_jsonb(btrim(v_item.negocio->>'nombre'))), actualizado_en = now()
        where usuario_id = auth.uid() and sujeto_id = p_principal.id;
      continue;
    end if;

    if not (v_item.negocio ? 'cuit') or (v_cuit is not null and v_cuit = p_principal.cuit) then
      v_contribuyente := p_principal.contribuyente_id;
      v_tipo := p_principal.tipo;
    else
      if v_cuit is not null and (v_cuit !~ '^[0-9]{11}$'
        or left(v_cuit, 2) not in ('20', '23', '24', '27', '30', '33', '34')
        or not finperz_privado.cuit_con_digito_valido(v_cuit)) then
        raise sqlstate 'FZ400' using message = format('empresas.negocios[%s].cuit: indicá un CUIT válido.', v_item.indice);
      end if;
      v_tipo := case when left(v_cuit, 2) in ('30', '33', '34') then 'persona_juridica' else 'persona_humana' end;
      v_contribuyente := finperz_privado.contribuyente_del_dueno(auth.uid(), v_cuit, v_tipo);
      if v_contribuyente is null then
        insert into public.contribuyentes (cuit, tipo, titular_id)
        values (v_cuit, v_tipo, case when v_tipo = 'persona_humana' then auth.uid() end)
        returning id into v_contribuyente;
      else
        perform finperz_privado.exigir_dueno_del_contribuyente(v_contribuyente);
      end if;
    end if;

    insert into public.sujetos (nombre, tipo, contribuyente_id, titular_id)
    values (btrim(v_item.negocio->>'nombre'), v_tipo, v_contribuyente,
      case when v_tipo = 'persona_humana' then auth.uid() end)
    returning id into v_sujeto;
    insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (v_sujeto, auth.uid(), 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
    insert into public.libros (sujeto_id, nombre, fecha_arranque) values (v_sujeto, 'Negocio', p_fecha) returning id into v_libro;
    perform finperz_privado.cargar_plan_gastronomia(v_libro);
    insert into public.estructuras_negocio (sujeto_id, cuestionario_id) values (v_sujeto, auth.uid());
    perform finperz_privado.auditar(v_sujeto, 'crear_negocio_pendiente',
      jsonb_build_object('libro_id', v_libro, 'contribuyente_id', v_contribuyente));
  end loop;
end;
$$;

create function finperz_privado.guardar_estructura(p_sujeto uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_negocio public.sujetos;
  v_registro public.estructuras_negocio;
  v_estructura jsonb := p_datos->'estructura';
  v_locales jsonb := v_estructura->'locales';
  v_reparto text := v_locales->>'reparto';
  v_cantidad integer := (v_locales->>'cantidad')::integer;
  v_lista jsonb := v_locales->'detalle';
  v_total bigint;
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  perform finperz_privado.coordinar_altas_del_titular();
  select * into strict v_negocio from public.sujetos where id = p_sujeto;
  select * into v_registro from public.estructuras_negocio where sujeto_id = p_sujeto and cuestionario_id = auth.uid() for update;
  if not found or not v_registro.negocio_configurado then
    raise sqlstate 'FZ409' using message = 'Antes completá Tu negocio para este libro.';
  end if;

  if v_cantidad is null or v_cantidad < 0 or jsonb_typeof(v_lista) is distinct from 'array' then
    raise sqlstate 'FZ400' using message = 'locales: indicá cuántos locales tenés.';
  end if;
  if v_cantidad > 1 then
    if jsonb_array_length(v_lista) <> v_cantidad or v_reparto is null or v_reparto not in ('ventas', 'iguales', 'fijo') then
      raise sqlstate 'FZ400' using message = 'locales: cargá el nombre de cada local y elegí cómo repartís los gastos.';
    end if;
    if v_reparto = 'fijo' then
      if exists (select 1 from jsonb_array_elements(v_lista) as local
        where jsonb_typeof(local->'porcentaje_centesimos') is distinct from 'number'
          or local->>'porcentaje_centesimos' !~ '^[0-9]{1,5}$'
          or (local->>'porcentaje_centesimos')::integer not between 0 and 10000) then
        raise sqlstate 'FZ400' using message = 'locales.detalle: indicá un porcentaje entre 0 y 100 % para cada local.';
      end if;
      select sum((local->>'porcentaje_centesimos')::integer) into v_total from jsonb_array_elements(v_lista) as local;
      if v_total <> 10000 then
        raise sqlstate 'FZ400' using message = format(
          'locales.detalle: los porcentajes suman %s %%: %s %s %%.', finperz_privado.porcentaje_texto(v_total),
          case when v_total < 10000 then 'falta' else 'sobra' end,
          finperz_privado.porcentaje_texto(abs(10000 - v_total)));
      end if;
    end if;
  elsif jsonb_array_length(v_lista) <> 0 or v_reparto is not null then
    raise sqlstate 'FZ400' using message = 'locales: el reparto y los nombres se cargan cuando hay más de un local.';
  end if;

  if p_datos ? 'empresas' then
    if v_registro.estructura is not null or not exists (
      select 1 from public.cuestionarios where usuario_id = auth.uid() and sujeto_id = p_sujeto
    ) then
      raise sqlstate 'FZ409' using message = 'Las empresas se eligen al guardar por primera vez la estructura del negocio principal.';
    end if;
    perform finperz_privado.agregar_negocios_del_cuestionario(v_negocio, p_datos->'empresas', finperz_privado.hoy_en_argentina());
  end if;
  update public.estructuras_negocio set estructura = v_estructura, actualizado_en = now() where sujeto_id = p_sujeto;
  perform finperz_privado.auditar(p_sujeto, 'guardar_estructura', jsonb_build_object('locales', v_cantidad));
  return jsonb_build_object('sujeto_id', p_sujeto);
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
    when 'completar_datos_fiscales' then
      respuesta := finperz_privado.completar_datos_fiscales(v_sujeto, p_datos->'fiscal');
    when 'guardar_estructura' then
      respuesta := finperz_privado.guardar_estructura(v_sujeto, p_datos);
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

-- Los permisos existentes de las puertas se conservan. Las funciones nuevas son internas al despachador.
revoke all on function
  finperz_privado.propagar_datos_del_contribuyente(),
  finperz_privado.coordinar_altas_del_titular(),
  finperz_privado.exigir_dueno_del_contribuyente(uuid),
  finperz_privado.registrar_condicion_inicial(uuid, text, text, text, date),
  finperz_privado.validar_datos_fiscales(jsonb, boolean),
  finperz_privado.completar_contribuyente(uuid, jsonb, text),
  finperz_privado.completar_datos_fiscales(uuid, jsonb),
  finperz_privado.agregar_negocios_del_cuestionario(public.sujetos, jsonb, date),
  finperz_privado.guardar_estructura(uuid, jsonb)
from public, anon, authenticated, service_role, finperz_mcp;

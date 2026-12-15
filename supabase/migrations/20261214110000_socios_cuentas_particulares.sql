-- #133: un socio de una sociedad y una persona que retira tienen cuentas y recorridos distintos.
begin;
-- Revisar antes de reclasificar una cuenta histórica, aunque su saldo neto sea cero (G1).
lock table public.cuentas in access exclusive mode;
do $$
begin
  if exists (
    select 1 from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    join public.libros l on l.id = c.libro_id
    where l.plan = 'negocio' and (c.codigo = '3.1.02' or starts_with(c.codigo, '3.1.02.'))
  ) then
    raise sqlstate 'FZ409' using message = 'Hay movimientos históricos en 3.1.02. Acordá con el Experto Contable cómo conservarlos antes de migrar.';
  end if;
end;
$$;

create or replace function finperz_privado.minimo_de_socios(p_forma text)
returns integer language sql immutable set search_path = '' as $$
  select case when p_forma in ('srl', 'sa', 'sociedad_de_hecho') then 2 when p_forma in ('sas', 'sau') then 1 else 0 end;
$$;

create function finperz_privado.error_cantidad_socios(p_forma text, p_cantidad integer)
returns text language sql immutable set search_path = '' as $$
  select case
    when p_forma = 'persona_humana' and p_cantidad > 0 then 'un negocio a tu nombre no tiene socios.'
    when p_forma = 'sau' and p_cantidad > 1 then 'una SAU tiene un solo accionista. Cargá al único accionista.'
    when p_forma = 'sau' and p_cantidad < finperz_privado.minimo_de_socios(p_forma)
      then 'cargá al único accionista de la SAU.'
    when p_forma = 'sas' and p_cantidad < finperz_privado.minimo_de_socios(p_forma)
      then 'Toda SAS tiene al menos un socio; si sos el único, cargate vos.'
    when p_cantidad < finperz_privado.minimo_de_socios(p_forma)
      then format('una %s necesita al menos 2 socios.', finperz_privado.nombre_de_forma(p_forma))
  end;
$$;

create function finperz_privado.nombre_para_retiros(p_nombre text)
returns text language sql immutable set search_path = '' as $$
  select lower(regexp_replace(p_nombre, '[[:space:]]+', '', 'g'));
$$;

create function finperz_privado.libro_con_retiros_particulares(p_libro uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.libros l join public.sujetos s on s.id = l.sujeto_id
    where l.id = p_libro and l.plan = 'negocio' and l.nombre = 'Negocio'
      and s.clase = 'negocio' and s.tipo = 'persona_humana'
  );
$$;

-- El orden 0 identifica al titular dentro de la misma tabla y no se muestra en «Además de vos».
alter table public.beneficiarios_retiros drop constraint beneficiarios_retiros_orden_check,
  add constraint beneficiarios_retiros_orden_check check (orden between 0 and 20);
alter table public.cuentas add column beneficiario_retiro_id uuid references public.beneficiarios_retiros,
  add constraint cuentas_un_beneficiario_por_libro unique (libro_id, beneficiario_retiro_id);

update finperz_privado.plan_base set nombre = 'Capital' where plan = 'negocio' and codigo = '3.1.01';
update finperz_privado.plan_base set nombre = 'Cuentas particulares (retiros y aportes)', rol = 'cuentas_particulares', subcuentas = 'rubro'
  where plan = 'negocio' and codigo = '3.1.02';
insert into finperz_privado.plan_base (plan, codigo, padre, nombre, tipo, naturaleza, moneda, subcuentas, semilla, rol)
values ('negocio', '3.1.02.01', '3.1.02', 'Cuenta particular del titular (retiros y aportes)', 'patrimonio', 'acreedora', 'ARS',
  'no', false, 'retiros_titular');

create function finperz_privado.codigo_cuenta_particular(p_orden integer)
returns text language sql stable set search_path = '' as $$
  select case when p_orden = 0 then codigo else codigo || '.' || (49 + p_orden)::text end
  from finperz_privado.plan_base
  where plan = 'negocio' and rol = case when p_orden = 0 then 'retiros_titular' else 'cuentas_particulares' end;
$$;

create function finperz_privado.crear_cuentas_particulares(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_rubro uuid;
begin
  select l.sujeto_id into strict v_sujeto from public.libros l where l.id = p_libro;
  v_rubro := (finperz_privado.cuenta_por_rol(p_libro, 'cuentas_particulares')).id;

  insert into public.beneficiarios_retiros (sujeto_id, orden, nombre)
  select s.id, 0, left(coalesce(t.titular, s.nombre), 120)
    from public.sujetos s left join public.contribuyentes t on t.id = s.contribuyente_id
    where s.id = v_sujeto
  on conflict (sujeto_id, orden) do nothing;

  insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, beneficiario_retiro_id)
  select p_libro, v_rubro, finperz_privado.codigo_cuenta_particular(b.orden),
    left('Cuenta particular – ' || b.nombre, 120), 'patrimonio', 'acreedora', 'ARS', b.id
  from public.beneficiarios_retiros b where b.sujeto_id = v_sujeto
  order by b.orden
  on conflict (libro_id, beneficiario_retiro_id) do nothing;
end;
$$;

-- Conservar el id de la vieja cuenta humana en .01: el mapa y las propuestas siguen
-- vinculados al titular. La cuenta vieja de una sociedad queda archivada.
alter table public.cuentas disable trigger cuentas_base_inmutables;

update public.cuentas set nombre = case when nombre = 'Capital del titular' then 'Capital' else nombre end,
  nombre_original = 'Capital'
where codigo = '3.1.01' and es_base
  and exists (select 1 from public.libros l where l.id = cuentas.libro_id and l.plan = 'negocio');

update public.cuentas set activa = false, rol = null
where codigo = '3.1.02' and not finperz_privado.libro_con_retiros_particulares(libro_id)
  and exists (select 1 from public.libros l where l.id = cuentas.libro_id and l.plan = 'negocio');

create temporary table titulares_a_migrar on commit drop as
select c.id as cuenta_id, c.libro_id, c.padre_id, l.sujeto_id, left(coalesce(t.titular, s.nombre), 120) as titular
from public.cuentas c join public.libros l on l.id = c.libro_id
join public.sujetos s on s.id = l.sujeto_id
left join public.contribuyentes t on t.id = s.contribuyente_id
where c.codigo = '3.1.02' and finperz_privado.libro_con_retiros_particulares(c.libro_id);

insert into public.beneficiarios_retiros (sujeto_id, orden, nombre)
select sujeto_id, 0, titular from pg_temp.titulares_a_migrar;

update public.cuentas c set codigo = '3.1.02.01', beneficiario_retiro_id = b.id,
  nombre = case when c.nombre = c.nombre_original then left('Cuenta particular – ' || b.nombre, 120) else c.nombre end
from pg_temp.titulares_a_migrar m join public.beneficiarios_retiros b on b.sujeto_id = m.sujeto_id and b.orden = 0
where c.id = m.cuenta_id;

insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda)
select libro_id, padre_id, '3.1.02', 'Cuentas particulares (retiros y aportes)', 'patrimonio', 'acreedora', 'ARS'
from pg_temp.titulares_a_migrar;

alter table public.cuentas disable trigger cuentas_fijar_padre;
update public.cuentas c set padre_id = rubro.id, codigo_padre = '3.1.02'
from pg_temp.titulares_a_migrar m join public.cuentas rubro on rubro.libro_id = m.libro_id and rubro.codigo = '3.1.02'
where c.id = m.cuenta_id;
alter table public.cuentas enable trigger cuentas_fijar_padre;
alter table public.cuentas enable trigger cuentas_base_inmutables;

update public.cuentas c set cantidad_hijas = cantidad_hijas - 1
from pg_temp.titulares_a_migrar m where c.id = m.padre_id;
update public.cuentas c set cantidad_hijas = 1, moneda = null
from pg_temp.titulares_a_migrar m where c.libro_id = m.libro_id and c.codigo = '3.1.02';

do $$
declare
  v_libro uuid;
begin
  for v_libro in select libro_id from pg_temp.titulares_a_migrar loop
    perform finperz_privado.crear_cuentas_particulares(v_libro);
  end loop;
end;
$$;

-- Un libro adicional ya reclasificado como sociedad puede archivar el plan provisorio al terminar el paso 3.
create function finperz_privado.puede_archivar_retiros_provisorios(p_libro uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.libros l join public.sujetos s on s.id = l.sujeto_id
    join public.estructuras_negocio e on e.sujeto_id = s.id
    where l.id = p_libro and l.plan = 'negocio' and s.tipo = 'persona_juridica' and not e.negocio_configurado
      and not exists (select 1 from public.aperturas a where a.libro_id = l.id)
      and not exists (select 1 from public.asientos a where a.libro_id = l.id)
  );
$$;

create function finperz_privado.verificar_cuenta_particular()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_codigo_rubro text;
begin
  select codigo into strict v_codigo_rubro from finperz_privado.plan_base
  where plan = 'negocio' and rol = 'cuentas_particulares';
  if finperz_privado.plan_de_libro(new.libro_id) = 'negocio'
    and (new.codigo = v_codigo_rubro or starts_with(new.codigo, v_codigo_rubro || '.')) then
    if not finperz_privado.libro_con_retiros_particulares(new.libro_id) then
      if tg_op = 'UPDATE' and not new.activa and new.rol is null and new.beneficiario_retiro_id is null
        and (new.codigo, new.libro_id, new.padre_id) is not distinct from (old.codigo, old.libro_id, old.padre_id)
        and finperz_privado.puede_archivar_retiros_provisorios(new.libro_id) then
        return new;
      end if;
      raise sqlstate 'FZ400' using message = format('La cuenta %s es solo para un negocio a tu nombre.', v_codigo_rubro);
    end if;
    if new.codigo <> v_codigo_rubro or new.beneficiario_retiro_id is not null then
      if not exists (
        select 1 from public.beneficiarios_retiros b join public.libros l on l.sujeto_id = b.sujeto_id
        where b.id = new.beneficiario_retiro_id and l.id = new.libro_id
          and new.codigo = finperz_privado.codigo_cuenta_particular(b.orden)
          and new.codigo_padre = v_codigo_rubro
      ) then
        raise sqlstate 'FZ400' using message = 'La subcuenta de retiro tiene que pertenecer a esa persona en el mismo negocio.';
      end if;
    end if;
  elsif new.beneficiario_retiro_id is not null then
    raise sqlstate 'FZ400' using message = format('La cuenta particular va bajo %s.', v_codigo_rubro);
  end if;
  return new;
end;
$$;

create trigger cuentas_retiro_por_persona
  before insert or update of codigo, libro_id, padre_id, activa, beneficiario_retiro_id on public.cuentas
  for each row execute function finperz_privado.verificar_cuenta_particular();

create or replace function finperz_privado.verificar_socios()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_contribuyente public.contribuyentes;
  v_cantidad integer;
  v_total bigint;
  v_error text;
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
  if v_contribuyente.forma is null and v_contribuyente.tipo <> 'persona_humana' then
    return null;
  end if;
  v_error := finperz_privado.error_cantidad_socios(
    coalesce(v_contribuyente.forma, 'persona_humana'), v_cantidad);
  if v_error is not null then
    raise check_violation using constraint = 'socios_completos',
      message = upper(left(v_error, 1)) || substr(v_error, 2);
  end if;
  if v_cantidad > 0 and v_total <> 10000 then
    raise check_violation using constraint = 'socios_completos',
      message = finperz_privado.mensaje_porcentajes(v_total);
  end if;
  return null;
end;
$$;

create or replace function finperz_privado.cargar_plan_gastronomia(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_aplican_retiros boolean;
  v_es_monotributo boolean := false;
  v_cuenta finperz_privado.plan_base;
  v_padre public.cuentas;
begin
  select sujeto_id into v_sujeto from public.libros
  where id = p_libro and plan = 'negocio' and public.es_dueno(sujeto_id) for update;
  if not found then raise insufficient_privilege; end if;
  if exists (select 1 from public.cuentas where libro_id = p_libro) then
    raise unique_violation using message = 'El libro ya tiene un plan de cuentas.';
  end if;

  select exists (
    select 1
    from public.sujetos s
    join public.condiciones_fiscales cf on cf.contribuyente_id = s.contribuyente_id
    where s.id = v_sujeto and cf.hasta is null and cf.condicion = 'monotributo'
  ) into v_es_monotributo;

  select finperz_privado.libro_con_retiros_particulares(p_libro) into v_aplican_retiros;
  for v_cuenta in
    select * from finperz_privado.plan_base
      where plan = 'negocio' and semilla and (rol is distinct from 'cuentas_particulares' or v_aplican_retiros) order by codigo
  loop
    v_padre := null;
    select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_cuenta.padre;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
    values (
      p_libro,
      v_padre.id,
      v_cuenta.codigo,
      v_cuenta.nombre,
      v_cuenta.tipo,
      v_cuenta.naturaleza,
      case when v_padre.id is not null then coalesce(v_cuenta.moneda, 'ARS') end,
      not (v_cuenta.es_iva and v_es_monotributo)
    );
  end loop;

  if v_aplican_retiros then
    perform finperz_privado.crear_cuentas_particulares(p_libro);
  end if;
  perform finperz_privado.auditar(v_sujeto, 'cargar_plan_gastronomia', jsonb_build_object('libro_id', p_libro));
end;
$$;

create or replace function finperz_privado.proteger_cuenta_base()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_rol_nuevo text;
begin
  if tg_op = 'DELETE' then
    if old.es_base then
      raise sqlstate 'FZ409' using constraint = 'cuentas_base_inmutables',
        message = format('La cuenta %s es del plan base: no se borra.', old.codigo);
    end if;
    return old;
  end if;
  v_rol_nuevo := new.rol;
  if (new.es_base, new.nombre_original, new.subcuentas) is distinct from (old.es_base, old.nombre_original, old.subcuentas)
    or (v_rol_nuevo is distinct from old.rol and not (
      not new.activa and v_rol_nuevo is null and new.beneficiario_retiro_id is null
      and exists (select 1 from finperz_privado.plan_base rubro where rubro.plan = 'negocio' and rubro.rol = 'cuentas_particulares'
        and (old.codigo = rubro.codigo or starts_with(old.codigo, rubro.codigo || '.')))
      and finperz_privado.puede_archivar_retiros_provisorios(old.libro_id)
    )) then
    raise sqlstate 'FZ409' using constraint = 'cuentas_base_inmutables',
      message = 'El origen de una cuenta (base o propia) no se cambia.';
  end if;
  if new.tipo_cuenta is distinct from old.tipo_cuenta then
    raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_inmutable',
      message = 'El tipo de una cuenta no se cambia.';
  end if;
  if old.es_base and (new.codigo, new.padre_id, new.tipo, new.libro_id)
    is distinct from (old.codigo, old.padre_id, old.tipo, old.libro_id) then
    raise sqlstate 'FZ409' using constraint = 'cuentas_base_inmutables',
      message = format('La cuenta %s es del plan base: no cambia de código, de rubro ni de tipo. Podés renombrarla.', old.codigo);
  end if;
  return new;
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
  v_socios jsonb := coalesce(p_datos->'socios', '[]');
  v_retiran jsonb := coalesce(p_datos->'personas_que_retiran', '[]');
  v_error text;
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

  -- Chequear el cruce primero, incluso si la forma jurídica impide una de las dos listas.
  if exists (
    select 1 from jsonb_array_elements(v_socios) as s(socio)
    cross join jsonb_array_elements(v_retiran) as p(persona)
    where finperz_privado.nombre_para_retiros(socio->>'nombre') = finperz_privado.nombre_para_retiros(persona->>'nombre')
      or replace(socio->>'cuit', '-', '') = replace(persona->>'cuit', '-', '')
  ) then
    raise sqlstate 'FZ400' using message = 'La misma persona no puede estar en socios y en personas que retiran.';
  end if;
  v_error := finperz_privado.error_cantidad_socios(v_forma, jsonb_array_length(v_socios));
  if v_error is not null then
    raise sqlstate 'FZ400' using message = 'socios: ' || v_error;
  end if;
  v_indice := -1;
  for v_item in select * from jsonb_array_elements(v_socios) loop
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
  if jsonb_array_length(v_socios) > 0 and v_total <> 10000 then
    raise sqlstate 'FZ400' using message = 'socios: ' || finperz_privado.mensaje_porcentajes(v_total);
  end if;

  -- Personas que retiran y uso mixto: solo a nombre de una persona humana.
  if not v_humana and jsonb_array_length(v_retiran) > 0 then
    raise sqlstate 'FZ400' using message = 'personas_que_retiran: en una sociedad, los que retiran son los socios.';
  end if;
  v_indice := -1;
  for v_item in select * from jsonb_array_elements(v_retiran) loop
    v_indice := v_indice + 1;
    perform finperz_privado.texto_obligatorio(v_item->>'nombre', 120, format('personas_que_retiran[%s].nombre: indicá el nombre.', v_indice));
  end loop;
  if exists (
    select 1 from jsonb_array_elements(v_retiran) as p(persona)
    group by finperz_privado.nombre_para_retiros(persona->>'nombre') having count(*) > 1
  ) then
    raise sqlstate 'FZ400' using message = 'personas_que_retiran: ya cargaste a esa persona.';
  end if;
  v_mixtas := case when v_adicional then '[]' else coalesce(v_cuestionario.finanzas->'uso_mixto', '[]') end;
  if not v_humana and jsonb_array_length(v_mixtas) > 0 then
    raise sqlstate 'FZ400' using message = 'uso_mixto: las cuentas de uso mixto son solo para un negocio a tu nombre. Sacalas en el paso 2.';
  end if;

  if p_datos ? 'personas_que_retiran' then
    select coalesce(jsonb_agg(persona - 'cuit' order by orden), '[]') into v_retiran
    from jsonb_array_elements(v_retiran) with ordinality as p(persona, orden);
    p_datos := jsonb_set(p_datos, '{personas_que_retiran}', v_retiran);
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
      from jsonb_array_elements(v_socios) as s(socio)
    ) or (select count(*) from public.socios where contribuyente_id = v_contribuyente)
        <> jsonb_array_length(v_socios) then
      raise sqlstate 'FZ409' using message = 'socios: ese contribuyente ya tiene otros socios cargados.';
    end if;
  else
    insert into public.socios (contribuyente_id, orden, nombre, cuit, porcentaje_centesimos)
    select v_contribuyente, orden::integer, btrim(socio->>'nombre'), socio->>'cuit', (socio->>'porcentaje_centesimos')::integer
    from jsonb_array_elements(v_socios) with ordinality as s(socio, orden);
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
  end if;
  insert into public.beneficiarios_retiros (sujeto_id, orden, nombre)
  select v_sujeto, orden::integer, btrim(persona->>'nombre')
  from jsonb_array_elements(v_retiran) with ordinality as p(persona, orden);
  if not v_adicional then
    perform finperz_privado.cargar_plan_gastronomia(v_libro);
  elsif v_humana then
    perform finperz_privado.crear_cuentas_particulares(v_libro);
  else
    update public.cuentas c set activa = false, rol = null, beneficiario_retiro_id = null
    from finperz_privado.plan_base rubro
    where c.libro_id = v_libro and rubro.plan = 'negocio' and rubro.rol = 'cuentas_particulares'
      and (c.codigo = rubro.codigo or starts_with(c.codigo, rubro.codigo || '.'))
      and (c.activa or c.rol is not null or c.beneficiario_retiro_id is not null);
    delete from public.beneficiarios_retiros where sujeto_id = v_sujeto and orden = 0;
  end if;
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
  if jsonb_array_length(v_retiran) > 0 then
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
    'socios', jsonb_array_length(v_socios), 'uso_mixto', jsonb_array_length(v_mixtas),
    'invitaciones_pendientes', v_invitaciones));
  return jsonb_build_object('paso', 'negocio', 'lleva_negocio', true, 'sujeto_id', v_sujeto, 'libro_id', v_libro,
    'contribuyente_id', v_contribuyente,
    'semaforo_monotributo', (select semaforo_monotributo from public.contribuyentes where id = v_contribuyente),
    'avisos', v_avisos, 'pendientes', v_pendientes);
end;
$$;

create or replace function finperz_privado.filas_de_apertura(p_libro uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_sujeto public.sujetos;
  v_estructura jsonb;
  v_filas jsonb := '[]';
  v_usados text[] := '{}';
  v_resultado record;
  v_item record;
  v_cuenta jsonb;
  v_stock public.stock_inicial;
  v_caja public.cuentas;
  v_bancos public.cuentas;
  v_saldos public.cuentas;
  v_mp_qr public.cuentas;
  v_mp_disp public.cuentas;
  v_mp_cant integer;
  v_mercaderias public.cuentas;
  v_socios public.cuentas;
  v_tarjetas public.cuentas;
  v_canal_cta public.cuentas;
  v_fila_bil jsonb;
  v_es_mp boolean;
  v_proveedores_mp text[];
begin
  select s.* into strict v_sujeto from public.sujetos s join public.libros l on l.sujeto_id = s.id where l.id = p_libro;
  select estructura into v_estructura from public.estructuras_negocio where sujeto_id = v_sujeto.id;
  v_estructura := coalesce(v_estructura, '{}');

  v_caja := finperz_privado.cuenta_por_rol(p_libro, 'caja');
  v_bancos := finperz_privado.cuenta_por_rol(p_libro, 'bancos_plataformas');
  v_saldos := finperz_privado.cuenta_por_rol(p_libro, 'saldos_a_liquidar');
  v_mercaderias := finperz_privado.cuenta_por_rol(p_libro, 'mercaderias');
  v_socios := finperz_privado.cuenta_por_rol(p_libro, 'socios');
  v_tarjetas := finperz_privado.cuenta_por_rol(p_libro, 'tarjetas_credito');

  -- Proveedores declarados estructuradamente en billeteras_proveedor (M8/M-d), si existe.
  select coalesce(array_agg(lower(btrim(k))), '{}'::text[]) into v_proveedores_mp
    from jsonb_each_text(coalesce(v_estructura->'billeteras_proveedor', '{}'::jsonb)) as e(k, v)
    where v = 'mercado_pago';

  -- M4: si el libro tiene exactamente una billetera MP previa creada antes de abrir, reutilizarla aunque tenga otro nombre.
  select count(*) into v_mp_cant
    from public.billeteras_mp b
    join public.cuentas c on c.id = b.cuenta_disponible_id
    where b.libro_id = p_libro and c.libro_id = p_libro and c.activa and c.imputable;
  if v_mp_cant = 1 then
    select c.* into v_mp_disp
      from public.billeteras_mp b
      join public.cuentas c on c.id = b.cuenta_disponible_id
      where b.libro_id = p_libro and c.libro_id = p_libro and c.activa and c.imputable
      limit 1;
  end if;

  v_usados := array[v_caja.codigo];
  v_filas := v_filas || jsonb_build_array(jsonb_build_object(
    'codigo', v_caja.codigo, 'cuenta_id', v_caja.id, 'nueva', v_caja.id is null, 'renombrar', false,
    'clave', 'caja', 'nombre', coalesce(v_caja.nombre, 'Caja'), 'padre', v_caja.codigo_padre,
    'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));

  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'banco', v_bancos.codigo, null, v_usados);
  v_filas := v_filas || v_resultado.filas;
  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'billetera', v_bancos.codigo, null, v_resultado.usados);

  for v_fila_bil in select f from jsonb_array_elements(v_resultado.filas) f loop
    v_es_mp := case
      when nullif(v_fila_bil->>'cuenta_id', '') is not null then
        exists (
          select 1 from public.cuentas c
          where c.id = (v_fila_bil->>'cuenta_id')::uuid and c.libro_id = p_libro
            and (
              c.tipo_cuenta = 'billetera_mp'
              or exists (
                select 1 from public.billeteras_mp b
                where b.libro_id = p_libro and b.cuenta_disponible_id = c.id
              )
            )
        )
      when v_estructura ? 'billeteras_proveedor' then
        lower(btrim(v_fila_bil->>'nombre')) = any(v_proveedores_mp)
      else
        lower(btrim(v_fila_bil->>'nombre')) = 'mercado pago'
    end;
    if v_es_mp and (v_fila_bil->>'nueva')::boolean and v_mp_disp.id is not null then
      -- M4: vincular la billetera MP previa del libro (ej. «MP Local Centro · disponible»).
      v_fila_bil := v_fila_bil || jsonb_build_object(
        'codigo', v_mp_disp.codigo,
        'cuenta_id', v_mp_disp.id,
        'nueva', false,
        'renombrar', false,
        'nombre', v_mp_disp.nombre,
        'es_mercado_pago', true
      );
    else
      v_fila_bil := v_fila_bil || jsonb_build_object('es_mercado_pago', v_es_mp);
    end if;
    v_filas := v_filas || jsonb_build_array(v_fila_bil);
  end loop;
  v_usados := v_resultado.usados;

  -- Una "a acreditar" por procesador, una para Mercado Pago QR y Point y una por app (Glovo queda anotado).
  for v_item in
    select c.canal, c.codigo, c.nombre, c.rol from finperz_privado.catalogo_cuentas_cobro() c
    where (c.canal in ('payway', 'getnet', 'nave') and coalesce(v_estructura->'cobros', '[]') ? c.canal)
       or (c.canal not in ('payway', 'getnet', 'nave') and coalesce(v_estructura->'delivery', '[]') ? c.canal)
    order by c.codigo
  loop
    v_canal_cta := finperz_privado.cuenta_por_rol(p_libro, v_item.rol);
    v_filas := v_filas || jsonb_build_array(jsonb_build_object(
      'codigo', coalesce(v_canal_cta.codigo, v_item.codigo), 'cuenta_id', v_canal_cta.id,
      'nueva', v_canal_cta.id is null, 'renombrar', false,
      'clave', 'cobro:' || v_item.canal, 'nombre', v_item.nombre, 'padre', v_saldos.codigo,
      'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
  end loop;

  if coalesce(v_estructura->'cobros', '[]') ?| array['mercado_pago_qr', 'mercado_pago_point'] then
    select c.* into v_mp_qr
      from public.mapas_cobro_nodos n
      join public.cuentas c on c.id = n.cuenta_id
      where n.libro_id = p_libro and n.canal = 'mercado_pago' and n.orden = 1
        and c.libro_id = p_libro and c.activa and c.imputable and c.tipo_cuenta = 'pasarela_cobro'
      limit 1;
    if not found then
      select c.* into v_mp_qr
        from public.billeteras_mp b
        join public.cuentas c on c.id = b.cuenta_acreditar_id
        where b.libro_id = p_libro and c.libro_id = p_libro and c.activa and c.imputable
          and c.tipo_cuenta = 'pasarela_cobro'
        order by b.actualizada_en desc, b.id
        limit 1;
    end if;
    if found then
      v_filas := v_filas || jsonb_build_array(jsonb_build_object(
        'codigo', v_mp_qr.codigo, 'cuenta_id', v_mp_qr.id, 'nueva', false, 'renombrar', false,
        'clave', 'cobro:mercado_pago', 'nombre', v_mp_qr.nombre, 'padre', v_saldos.codigo,
        'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
    elsif v_saldos.imputable then
      v_filas := v_filas || jsonb_build_array(jsonb_build_object(
        'codigo', v_saldos.codigo, 'cuenta_id', v_saldos.id, 'nueva', false, 'renombrar', false,
        'clave', 'cobro:mercado_pago', 'nombre', 'Mercado Pago QR y Point a acreditar', 'padre', v_saldos.codigo_padre,
        'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
    else
      v_cuenta := finperz_privado.cuenta_para_fila(p_libro, v_saldos.codigo, null, 'Mercado Pago QR y Point a acreditar', v_usados);
      v_filas := v_filas || jsonb_build_array(v_cuenta || jsonb_build_object(
        'clave', 'cobro:mercado_pago', 'nombre', 'Mercado Pago QR y Point a acreditar', 'padre', v_saldos.codigo,
        'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
    end if;
  end if;

  if v_sujeto.tipo_negocio is distinct from 'servicios' then
    select * into v_stock from public.stock_inicial where libro_id = p_libro;
    v_filas := v_filas || jsonb_build_array(jsonb_build_object(
      'codigo', v_mercaderias.codigo, 'cuenta_id', v_mercaderias.id, 'nueva', v_mercaderias.id is null, 'renombrar', false,
      'clave', 'stock', 'nombre', coalesce(v_mercaderias.nombre, 'Mercaderías e insumos'), 'padre', v_mercaderias.codigo_padre,
      'carga', 'fijo', 'lado', 'debe', 'uso_mixto', false,
      'stock_modo', v_stock.modo, 'fijo_centavos', coalesce(v_stock.total_centavos, 0)::text));
  end if;

  for v_item in
    select x.id, x.orden, x.nombre from public.socios x join public.contribuyentes c on c.id = x.contribuyente_id
    where c.id = v_sujeto.contribuyente_id and c.tipo = 'persona_juridica'
      and c.forma is distinct from 'otra' order by x.orden
  loop
    v_cuenta := finperz_privado.cuenta_por_codigo(p_libro, v_socios.codigo || '.' || lpad((49 + v_item.orden)::text, 2, '0'));
    v_filas := v_filas || jsonb_build_array(v_cuenta || jsonb_build_object(
      'clave', 'socio:' || v_item.orden, 'nombre', left('Cuenta particular – ' || v_item.nombre, 120), 'padre', v_socios.codigo,
      'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false, 'socio_id', v_item.id));
  end loop;

  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'tarjeta', v_tarjetas.codigo, null, v_usados);
  return v_filas || v_resultado.filas;
end;
$$;

-- #141: la ganancia también se reduce por los retiros netos de quienes no son titulares.
create or replace function finperz_privado.disponibles_negocio_para_retiro(
  p_negocio_libro_id uuid,
  p_personal_libro_id uuid default null,
  p_excluir_operacion_id uuid default null
)
returns table (
  ganancia_disponible bigint,
  inversion_negocio_disponible bigint,
  inversion_personal_saldo bigint,
  inversion_disponible bigint,
  prestamo_a_negocio_disponible bigint,
  prestamo_de_negocio_disponible bigint
)
language plpgsql stable set search_path = '' as $$
declare
  v_negocio_sujeto_id uuid;
  v_cta_capital public.cuentas;
  v_cta_retiros public.cuentas;
  v_cta_socios public.cuentas;
  v_cta_deudas_socios public.cuentas;
  v_resultado_neto bigint := 0;
  v_saldo_retiros_titular bigint := 0;
  v_vinc_total bigint := 0;
  v_vinc_ganancia bigint := 0;
  v_vinc_devolucion bigint := 0;
  v_retiros_externos_titular bigint;
  v_retiros_terceros bigint;
  v_retiros_externos bigint;
  v_asiento_excluido uuid;
  v_monto_excluido bigint := 0;
  v_inv_neg bigint := 0;
  v_inv_per bigint;
  v_pres_neg bigint := 0;
  v_pres_per bigint;
  v_deuda_neg bigint := 0;
  v_deuda_per bigint;
  v_padre_inv public.cuentas;
  v_padre_pres public.cuentas;
  v_padre_deuda public.cuentas;
begin
  select sujeto_id into strict v_negocio_sujeto_id from public.libros where id = p_negocio_libro_id;

  v_cta_capital := finperz_privado.cuenta_por_rol(p_negocio_libro_id, 'capital');
  v_cta_retiros := finperz_privado.cuenta_por_rol(p_negocio_libro_id, 'retiros_titular');
  v_cta_socios := finperz_privado.cuenta_por_rol(p_negocio_libro_id, 'socios');
  v_cta_deudas_socios := finperz_privado.cuenta_por_rol(p_negocio_libro_id, 'deudas_socios');

  if p_excluir_operacion_id is not null then
    select asiento_negocio_id, monto_total_centavos into v_asiento_excluido, v_monto_excluido
    from public.operaciones_vinculadas
    where id = p_excluir_operacion_id and tipo = 'retiro';
    v_monto_excluido := coalesce(v_monto_excluido, 0);
  end if;

  select coalesce(sum(
    case
      when c.rol = 'resultados_acumulados' or c.tipo = 'ingreso' then r.haber - r.debe
      when c.tipo = 'egreso' then -(r.debe - r.haber)
      else 0
    end
  ), 0)::bigint
  into v_resultado_neto
  from public.renglones r
  join public.cuentas c on c.id = r.cuenta_id
  where c.libro_id = p_negocio_libro_id;

  if v_cta_retiros.id is not null then
    select coalesce(sum(r.debe - r.haber), 0)::bigint into v_saldo_retiros_titular
    from public.renglones r
    where r.cuenta_id = v_cta_retiros.id
      and (v_asiento_excluido is null or r.asiento_id <> v_asiento_excluido);
  end if;

  select
    coalesce(sum(ov.monto_total_centavos), 0)::bigint,
    coalesce(sum(ov.monto_ganancia_centavos), 0)::bigint,
    coalesce(sum(ov.monto_devolucion_centavos), 0)::bigint
  into v_vinc_total, v_vinc_ganancia, v_vinc_devolucion
  from public.operaciones_vinculadas ov
  where ov.negocio_libro_id = p_negocio_libro_id
    and ov.tipo = 'retiro'
    and (p_excluir_operacion_id is null or ov.id <> p_excluir_operacion_id)
    and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id);

  v_retiros_externos_titular := greatest(v_saldo_retiros_titular - v_vinc_total, 0);

  -- El haber de una persona no compensa el debe de otra.
  select coalesce(sum(saldo.retiro), 0)::bigint into v_retiros_terceros
  from (
    select greatest(sum(r.debe - r.haber)::bigint, 0) as retiro
    from public.cuentas c join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_negocio_libro_id
      and c.padre_id = (finperz_privado.cuenta_por_rol(p_negocio_libro_id, 'cuentas_particulares')).id
      and c.rol is distinct from 'retiros_titular'
      and (v_asiento_excluido is null or r.asiento_id <> v_asiento_excluido)
    group by c.id
  ) saldo;

  v_retiros_externos := v_retiros_externos_titular + v_retiros_terceros;
  ganancia_disponible := greatest(v_resultado_neto - v_vinc_ganancia - v_retiros_externos, 0);

  if v_cta_capital.id is not null then
    select coalesce(sum(r.haber - r.debe), 0)::bigint - v_vinc_devolucion
    into v_inv_neg
    from public.renglones r
    where r.cuenta_id = v_cta_capital.id;
  end if;
  inversion_negocio_disponible := greatest(v_inv_neg, 0);

  if v_cta_deudas_socios.id is not null then
    select coalesce(sum(r.haber - r.debe), 0)::bigint into v_pres_neg
    from public.renglones r where r.cuenta_id = v_cta_deudas_socios.id;
  end if;
  if v_cta_socios.id is not null then
    select coalesce(sum(r.debe - r.haber), 0)::bigint into v_deuda_neg
    from public.renglones r where r.cuenta_id = v_cta_socios.id;
  end if;

  if p_personal_libro_id is not null then
    v_padre_inv := finperz_privado.cuenta_por_rol(p_personal_libro_id, 'inversion_negocios');
    v_padre_pres := finperz_privado.cuenta_por_rol(p_personal_libro_id, 'prestamos_a_negocios');
    v_padre_deuda := finperz_privado.cuenta_por_rol(p_personal_libro_id, 'deudas_con_negocios');

    select coalesce(sum(r.debe - r.haber), 0)::bigint into v_inv_per
    from public.cuentas c
    left join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_personal_libro_id and c.padre_id = v_padre_inv.id and c.negocio_id = v_negocio_sujeto_id;

    select coalesce(sum(r.debe - r.haber), 0)::bigint into v_pres_per
    from public.cuentas c
    left join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_personal_libro_id and c.padre_id = v_padre_pres.id and c.negocio_id = v_negocio_sujeto_id;

    select coalesce(sum(r.haber - r.debe), 0)::bigint into v_deuda_per
    from public.cuentas c
    left join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_personal_libro_id and c.padre_id = v_padre_deuda.id and c.negocio_id = v_negocio_sujeto_id;

    inversion_personal_saldo := coalesce(v_inv_per, 0);
    inversion_disponible := greatest(least(inversion_negocio_disponible, inversion_personal_saldo), 0);
    prestamo_a_negocio_disponible := greatest(least(greatest(v_pres_neg, 0), coalesce(v_pres_per, 0)), 0);
    prestamo_de_negocio_disponible := greatest(least(greatest(v_deuda_neg, 0), coalesce(v_deuda_per, 0)), 0);
  else
    inversion_personal_saldo := inversion_negocio_disponible;
    inversion_disponible := inversion_negocio_disponible;
    prestamo_a_negocio_disponible := greatest(v_pres_neg, 0);
    prestamo_de_negocio_disponible := greatest(v_deuda_neg, 0);
  end if;

  return next;
end;
$$;

revoke all on function finperz_privado.minimo_de_socios(text),
  finperz_privado.error_cantidad_socios(text, integer), finperz_privado.nombre_para_retiros(text),
  finperz_privado.libro_con_retiros_particulares(uuid), finperz_privado.codigo_cuenta_particular(integer),
  finperz_privado.crear_cuentas_particulares(uuid), finperz_privado.puede_archivar_retiros_provisorios(uuid),
  finperz_privado.verificar_cuenta_particular(), finperz_privado.verificar_socios(),
  finperz_privado.cargar_plan_gastronomia(uuid), finperz_privado.proteger_cuenta_base(),
  finperz_privado.responder_negocio(jsonb), finperz_privado.filas_de_apertura(uuid),
  finperz_privado.disponibles_negocio_para_retiro(uuid, uuid, uuid)
  from public, anon, authenticated, service_role, finperz_motor;

commit;

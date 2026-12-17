-- #134: R0 · Al registrar un retiro de una persona: ¿retiro, préstamo o sueldo? (v3 del Experto Contable).
-- Suma rubros no imputables 1.1.05.07 y 2.1.06.04, subcuentas por persona (.NN = 49 + orden),
-- tabla aparte inmutable con RLS para la persona de cada renglón de 2.1.03.01 (aprobación de Cristian #7655360951),
-- y comandos unificados registrar_salida_persona / proponer_salida_persona / corregir_propuesta.

begin;

-- 1. Rubros sin hijas nacen no imputables (1.1.05.07 y 2.1.06.04).
alter table public.cuentas
  alter column imputable set expression as (
    padre_id is not null and cantidad_hijas = 0
    and rol is distinct from 'anticipos_utilidades'
    and rol is distinct from 'utilidades_a_pagar'
  );

-- Si una cuenta nueva es 1.1.05.07 o 2.1.06.04, fijar moneda = null para cumplir cuentas_moneda_imputable.
do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.clasificar_cuenta_nueva()'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_ant text := $a$    new.subcuentas := v_plan.subcuentas;
    new.rol := v_plan.rol;$a$;
  v_nvo text := $n$    new.subcuentas := v_plan.subcuentas;
    new.rol := v_plan.rol;
    if new.rol in ('anticipos_utilidades', 'utilidades_a_pagar') then
      new.moneda := null;
    end if;$n$;
begin
  if (length(v_def) - length(replace(v_def, v_ant, ''))) <> length(v_ant) then
    raise exception 'No se encontró el bloque esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_ant, v_nvo);
end
$migracion$;

-- 2. Roles y rubros nuevos en plan_base (negocio) y en libros existentes, sin tocar asientos ni renglones (G1).
update finperz_privado.plan_base set rol = 'otros_creditos'
  where plan = 'negocio' and codigo = '1.1.05' and rol is null;
update finperz_privado.plan_base set rol = 'sueldos_a_pagar'
  where plan = 'negocio' and codigo = '2.1.03.01' and rol is null;
update finperz_privado.plan_base set rol = 'sueldos_y_jornales'
  where plan = 'negocio' and codigo = '5.2.01' and rol is null;

insert into finperz_privado.plan_base (
  plan, codigo, padre, nombre, tipo, naturaleza, moneda, subcuentas, semilla, rol, es_iva, digitos_propias
) values
  ('negocio', '1.1.05.07', '1.1.05', 'Anticipos de utilidades/dividendos', 'activo', 'deudora', 'ARS', 'rubro', true, 'anticipos_utilidades', false, 2),
  ('negocio', '2.1.06.04', '2.1.06', 'Utilidades/dividendos a pagar', 'pasivo', 'acreedora', 'ARS', 'rubro', true, 'utilidades_a_pagar', false, 2);

alter table public.cuentas disable trigger cuentas_base_inmutables;

update public.cuentas c
set rol = pb.rol
from finperz_privado.plan_base pb
join public.libros l on l.plan = pb.plan
where c.libro_id = l.id
  and pb.plan = 'negocio'
  and c.codigo = pb.codigo
  and pb.codigo in ('1.1.05', '2.1.03.01', '5.2.01')
  and c.rol is null;

alter table public.cuentas enable trigger cuentas_base_inmutables;

-- Sumar 1.1.05.07 y 2.1.06.04 (no imputables, moneda null) en todos los libros de negocio que ya tienen plan.
insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
select padre.libro_id, padre.id, pb.codigo, pb.nombre, pb.tipo, pb.naturaleza, null, true
from finperz_privado.plan_base pb
join public.cuentas padre on padre.codigo = pb.padre
join public.libros l on l.id = padre.libro_id and l.plan = 'negocio'
where pb.plan = 'negocio'
  and pb.codigo in ('1.1.05.07', '2.1.06.04')
  and not exists (
    select 1 from public.cuentas ex where ex.libro_id = padre.libro_id and ex.codigo = pb.codigo
  );

-- Las cuentas propias bajo 1.1.05 Otros créditos arrancan en .70 para no chocar con las subcuentas por persona .NN = 49 + orden (.50-.99).
create or replace function finperz_privado.siguiente_codigo(p_padre public.cuentas)
returns text language plpgsql stable set search_path = '' as $$
declare
  v_plan_libro text := coalesce(finperz_privado.plan_de_libro(p_padre.libro_id), 'negocio');
  v_digitos smallint;
  v_max integer;
  v_piso integer;
  v_numero integer;
begin
  select coalesce(pb.digitos_propias, 2) into v_digitos
  from (select 1) x
  left join finperz_privado.plan_base pb on pb.plan = v_plan_libro and pb.rol = p_padre.rol;
  v_max := case when v_digitos = 3 then 999 else 99 end;
  v_piso := case when v_plan_libro = 'negocio' and p_padre.rol = 'otros_creditos' then 69 else 49 end;

  select greatest(coalesce(max(split_part(substr(x.codigo, length(p_padre.codigo) + 2), '.', 1)::integer), v_piso), v_piso) + 1
    into v_numero
  from (
    select codigo from public.cuentas where libro_id = p_padre.libro_id and padre_id = p_padre.id
    union all
    select codigo from finperz_privado.plan_base where plan = v_plan_libro and padre = p_padre.codigo
  ) x
  where substr(x.codigo, length(p_padre.codigo) + 2) ~ '^[0-9]{1,3}$';

  if v_numero > v_max then
    raise sqlstate 'FZ409' using message = format('No quedan códigos libres bajo %s.', p_padre.codigo);
  end if;
  return p_padre.codigo || '.' || lpad(v_numero::text, v_digitos, '0');
end;
$$;

-- Al borrar la última hija de un rubro no imputable (sin moneda), el padre conserva moneda = null.
create or replace function finperz_privado.actualizar_hijas_cuenta()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    update public.cuentas set cantidad_hijas = cantidad_hijas + 1, moneda = null where id = new.padre_id;
  else
    update public.cuentas as padre
      set cantidad_hijas = padre.cantidad_hijas - 1,
          moneda = case when padre.padre_id is not null and padre.cantidad_hijas = 1
                         and coalesce(padre.rol, '') not in ('anticipos_utilidades', 'utilidades_a_pagar')
                       then libro.moneda_base end
      from public.libros as libro
      where padre.id = old.padre_id and libro.id = padre.libro_id
        and (padre.cantidad_hijas > 1 or padre.subcuentas is distinct from 'opcional');
    if not found and old.padre_id is not null then
      raise sqlstate 'FZ409' using message = 'La cuenta base necesita conservar al menos una subcuenta.';
    end if;
  end if;
  return null;
end;
$$;

-- Actualizar cargar_plan_gastronomia para que los rubros sin hijas nazcan con moneda null (imputable = false).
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
      case when v_padre.id is not null and coalesce(v_cuenta.rol, '') not in ('anticipos_utilidades', 'utilidades_a_pagar') then coalesce(v_cuenta.moneda, 'ARS') end,
      not (v_cuenta.es_iva and v_es_monotributo)
    );
  end loop;

  if v_aplican_retiros then
    perform finperz_privado.crear_cuentas_particulares(p_libro);
  end if;
  perform finperz_privado.auditar(v_sujeto, 'cargar_plan_gastronomia', jsonb_build_object('libro_id', p_libro));
end;
$$;

-- 3. Un socio o persona que retira puede tener una subcuenta por cada rubro que le corresponda.
alter table public.cuentas drop constraint if exists cuentas_un_socio_por_libro;
alter table public.cuentas drop constraint if exists cuentas_un_beneficiario_por_libro;

create unique index cuentas_un_socio_por_rubro
  on public.cuentas (libro_id, padre_id, socio_id)
  where socio_id is not null;

create unique index cuentas_un_beneficiario_por_rubro
  on public.cuentas (libro_id, padre_id, beneficiario_retiro_id)
  where beneficiario_retiro_id is not null;

alter table public.cuentas
  add constraint cuentas_persona_unica check (not (socio_id is not null and beneficiario_retiro_id is not null));

-- Actualizar crear_cuentas_particulares para usar el nuevo índice único (libro_id, padre_id, beneficiario_retiro_id).
create or replace function finperz_privado.crear_cuentas_particulares(p_libro uuid)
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
  on conflict (libro_id, padre_id, beneficiario_retiro_id) where beneficiario_retiro_id is not null do nothing;
end;
$$;

-- Validar subcuentas de socios (1.1.04.NN, 1.1.05.NN, 1.1.05.07.NN, 2.1.06.04.NN) solo en sociedades.
create or replace function finperz_privado.verificar_cuenta_socio()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      join public.contribuyentes c on c.id = s.contribuyente_id
      join public.socios x on x.contribuyente_id = c.id
      join public.cuentas padre on padre.id = new.padre_id and padre.libro_id = l.id
        and padre.rol in ('socios', 'otros_creditos', 'anticipos_utilidades', 'utilidades_a_pagar')
    where l.id = new.libro_id and x.id = new.socio_id and c.tipo = 'persona_juridica'
      and new.codigo = padre.codigo || '.' || lpad((49 + x.orden)::text, 2, '0')
      and (
        (padre.rol in ('socios', 'otros_creditos', 'anticipos_utilidades') and new.tipo = 'activo' and new.naturaleza = 'deudora')
        or (padre.rol = 'utilidades_a_pagar' and new.tipo = 'pasivo' and new.naturaleza = 'acreedora')
      )
  ) then
    raise check_violation using constraint = 'cuentas_socio_de_persona_juridica',
      message = 'La subcuenta de un socio solo puede crearse en una sociedad, bajo el rubro correspondiente y con su número de socio.';
  end if;
  return new;
end;
$$;

-- Nadie puede crear subcuentas bajo 1.1.05.07 o 2.1.06.04 en un libro a nombre propio ni sin socio_id.
create function finperz_privado.verificar_subcuenta_utilidades()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_padre public.cuentas;
begin
  if new.padre_id is null then
    return new;
  end if;
  select * into v_padre from public.cuentas where id = new.padre_id and libro_id = new.libro_id;
  if v_padre.rol in ('anticipos_utilidades', 'utilidades_a_pagar') then
    if not exists (
      select 1 from public.libros l
      join public.sujetos s on s.id = l.sujeto_id
      join public.contribuyentes c on c.id = s.contribuyente_id
      where l.id = new.libro_id and l.plan = 'negocio' and c.tipo = 'persona_juridica'
    ) then
      raise sqlstate 'FZ400' using constraint = 'utilidades_solo_en_sociedad',
        message = 'En un negocio a nombre propio no existen anticipos ni utilidades/dividendos a pagar.';
    end if;
    if new.socio_id is null then
      raise sqlstate 'FZ400' using constraint = 'utilidades_requieren_socio',
        message = 'Las subcuentas de anticipos y utilidades/dividendos a pagar deben estar ligadas a un socio.';
    end if;
  end if;
  return new;
end;
$$;

create trigger cuentas_utilidades_solo_sociedad
  before insert or update of codigo, libro_id, padre_id, socio_id on public.cuentas
  for each row execute function finperz_privado.verificar_subcuenta_utilidades();

-- Actualizar verificar_cuenta_particular para admitir también 1.1.05.NN (Préstamo a <persona>) solo para orden > 0.
create or replace function finperz_privado.verificar_cuenta_particular()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_codigo_rubro text;
  v_padre public.cuentas;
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
    select * into v_padre from public.cuentas where id = new.padre_id and libro_id = new.libro_id;
    if v_padre.rol = 'otros_creditos' and finperz_privado.libro_con_retiros_particulares(new.libro_id) then
      if not exists (
        select 1 from public.beneficiarios_retiros b join public.libros l on l.sujeto_id = b.sujeto_id
        where b.id = new.beneficiario_retiro_id and l.id = new.libro_id
          and b.orden > 0
          and new.tipo = 'activo' and new.naturaleza = 'deudora'
          and new.codigo = v_padre.codigo || '.' || lpad((49 + b.orden)::text, 2, '0')
      ) then
        raise sqlstate 'FZ400' using message = 'La subcuenta de préstamo a persona solo aplica a personas que retiran (no al titular), en el mismo negocio.';
      end if;
    else
      raise sqlstate 'FZ400' using message = format('La cuenta particular va bajo %s o préstamo bajo 1.1.05.', v_codigo_rubro);
    end if;
  end if;
  return new;
end;
$$;

-- 4. Tabla aparte inmutable con RLS para la persona de cada renglón de 2.1.03.01 (aprobación de Cristian #7655360951).
create table public.renglones_personas (
  renglon_id uuid primary key references public.renglones(id) on delete restrict,
  libro_id uuid not null references public.libros(id) on delete restrict,
  socio_id uuid references public.socios(id) on delete restrict,
  beneficiario_retiro_id uuid references public.beneficiarios_retiros(id) on delete restrict,
  creado_en timestamptz not null default now(),
  constraint renglones_personas_una_sola_persona check ((socio_id is not null) <> (beneficiario_retiro_id is not null))
);

create index renglones_personas_por_libro on public.renglones_personas (libro_id);

alter table public.renglones_personas enable row level security;
revoke all on public.renglones_personas from public, anon, authenticated, service_role;
grant select on public.renglones_personas to authenticated;
create policy renglones_personas_visibles on public.renglones_personas for select to authenticated
  using (exists (select 1 from public.libros l where l.id = renglones_personas.libro_id and public.tiene_permiso(l.sujeto_id, 'ver')));

create function finperz_privado.proteger_renglon_persona_inmutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  raise restrict_violation using constraint = 'renglones_personas_inmutables',
    message = 'La persona asociada a un renglón registrado no se edita ni se borra (G1).';
end;
$$;

create trigger renglones_personas_inmutables
  before update or delete on public.renglones_personas
  for each row execute function finperz_privado.proteger_renglon_persona_inmutable();

create function finperz_privado.validar_renglon_persona()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_asiento public.asientos;
  v_sujeto public.sujetos;
begin
  select a.* into v_asiento
  from public.renglones r
  join public.asientos a on a.id = r.asiento_id
  where r.id = new.renglon_id;

  if not found or v_asiento.libro_id <> new.libro_id then
    raise sqlstate 'FZ400' using constraint = 'renglones_personas_mismo_libro',
      message = 'El renglón y la persona tienen que pertenecer al mismo libro.';
  end if;

  if v_asiento.transaccion <> pg_current_xact_id() then
    raise restrict_violation using constraint = 'renglones_personas_misma_transaccion',
      message = 'Solo se puede asociar la persona de un renglón dentro de la misma transacción del asiento.';
  end if;

  select s.* into strict v_sujeto
  from public.libros l
  join public.sujetos s on s.id = l.sujeto_id
  where l.id = new.libro_id;

  if new.socio_id is not null then
    if not exists (
      select 1 from public.socios x
      join public.contribuyentes c on c.id = x.contribuyente_id
      where x.id = new.socio_id and c.id = v_sujeto.contribuyente_id and c.tipo = 'persona_juridica'
    ) then
      raise sqlstate 'FZ400' using constraint = 'renglones_personas_socio_valido',
        message = 'El socio tiene que pertenecer a esta sociedad.';
    end if;
  elsif new.beneficiario_retiro_id is not null then
    if not exists (
      select 1 from public.beneficiarios_retiros b
      where b.id = new.beneficiario_retiro_id and b.sujeto_id = v_sujeto.id and b.orden > 0
    ) or not finperz_privado.libro_con_retiros_particulares(new.libro_id) then
      raise sqlstate 'FZ400' using constraint = 'renglones_personas_beneficiario_valido',
        message = 'La persona tiene que estar cargada en este negocio y no puede ser el titular para sueldos.';
    end if;
  end if;

  return new;
end;
$$;

create trigger renglones_personas_validar
  before insert on public.renglones_personas
  for each row execute function finperz_privado.validar_renglon_persona();

-- Exigir persona guardada en todo renglón de 2.1.03.01 (Sueldos y jornales a pagar) al final de la transacción.
create function finperz_privado.verificar_persona_en_sueldos_a_pagar()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- En R0 la apertura no desglosa empleados: el saldo inicial de sueldos a pagar es global (el desglose queda para R4).
  if new.tipo = 'apertura' then
    return null;
  end if;
  if exists (
    select 1
    from public.renglones r
    join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = new.id
      and c.rol = 'sueldos_a_pagar'
      and not exists (
        select 1 from public.renglones_personas rp where rp.renglon_id = r.id
      )
  ) then
    raise sqlstate 'FZ400' using constraint = 'sueldos_a_pagar_requiere_persona',
      message = 'Todo movimiento en Sueldos y jornales a pagar (2.1.03.01) debe guardar la persona.';
  end if;
  return null;
end;
$$;

create constraint trigger asientos_sueldos_a_pagar_con_persona
  after insert on public.asientos
  deferrable initially deferred
  for each row execute function finperz_privado.verificar_persona_en_sueldos_a_pagar();

-- 5. Helper para asegurar (crear o reusar) la subcuenta de una persona sin duplicar (criterio 7).
create function finperz_privado.asegurar_subcuenta_persona(
  p_libro uuid,
  p_rol_padre text,
  p_socio_id uuid,
  p_beneficiario_id uuid
)
returns public.cuentas language plpgsql set search_path = '' as $$
declare
  v_padre public.cuentas;
  v_existente public.cuentas;
  v_nombre text;
  v_orden integer;
  v_codigo text;
  v_etiqueta text;
begin
  if (p_socio_id is not null) = (p_beneficiario_id is not null) then
    raise sqlstate 'FZ400' using message = 'Indicá una sola persona (socio o persona que retira).';
  end if;

  v_padre := finperz_privado.cuenta_por_rol(p_libro, p_rol_padre);
  if v_padre.id is null then
    raise sqlstate 'FZ409' using message = format('El libro no tiene el rubro %s en el plan de cuentas.', p_rol_padre);
  end if;

  if p_socio_id is not null then
    select * into v_existente
    from public.cuentas
    where libro_id = p_libro and padre_id = v_padre.id and socio_id = p_socio_id;
    if found then return v_existente; end if;

    select nombre, orden into strict v_nombre, v_orden from public.socios where id = p_socio_id;
    v_codigo := v_padre.codigo || '.' || lpad((49 + v_orden)::text, 2, '0');
    v_etiqueta := case p_rol_padre
      when 'anticipos_utilidades' then left('Anticipo de utilidades/dividendos – ' || v_nombre, 120)
      when 'utilidades_a_pagar' then left('Utilidades/dividendos a pagar – ' || v_nombre, 120)
      when 'otros_creditos' then left('Préstamo a ' || v_nombre, 120)
      else left('Cuenta particular – ' || v_nombre, 120)
    end;

    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, socio_id)
    values (p_libro, v_padre.id, v_codigo, v_etiqueta, v_padre.tipo, v_padre.naturaleza, 'ARS', p_socio_id)
    on conflict (libro_id, padre_id, socio_id) where socio_id is not null do nothing;

    select * into strict v_existente
    from public.cuentas
    where libro_id = p_libro and padre_id = v_padre.id and socio_id = p_socio_id;
    return v_existente;
  else
    select * into v_existente
    from public.cuentas
    where libro_id = p_libro and padre_id = v_padre.id and beneficiario_retiro_id = p_beneficiario_id;
    if found then return v_existente; end if;

    select nombre, orden into strict v_nombre, v_orden from public.beneficiarios_retiros where id = p_beneficiario_id;
    if p_rol_padre = 'cuentas_particulares' then
      v_codigo := finperz_privado.codigo_cuenta_particular(v_orden);
      v_etiqueta := left('Cuenta particular – ' || v_nombre, 120);
    elsif p_rol_padre = 'otros_creditos' then
      v_codigo := v_padre.codigo || '.' || lpad((49 + v_orden)::text, 2, '0');
      v_etiqueta := left('Préstamo a ' || v_nombre, 120);
    else
      raise sqlstate 'FZ400' using message = 'Esa opción no corresponde a una persona de un negocio a nombre propio.';
    end if;

    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, beneficiario_retiro_id)
    values (p_libro, v_padre.id, v_codigo, v_etiqueta, v_padre.tipo, v_padre.naturaleza, 'ARS', p_beneficiario_id)
    on conflict (libro_id, padre_id, beneficiario_retiro_id) where beneficiario_retiro_id is not null do nothing;

    select * into strict v_existente
    from public.cuentas
    where libro_id = p_libro and padre_id = v_padre.id and beneficiario_retiro_id = p_beneficiario_id;
    return v_existente;
  end if;
end;
$$;

-- Devuelve la subcuenta de la persona; si p_crear = false no la crea (devuelve la existente o el rubro padre) para proponer sin mutar cuentas (G8).
create function finperz_privado.cuenta_persona_para_salida(
  p_libro uuid,
  p_rol_padre text,
  p_socio_id uuid,
  p_beneficiario_id uuid,
  p_crear boolean
)
returns public.cuentas language plpgsql set search_path = '' as $$
declare
  v_padre public.cuentas;
  v_existente public.cuentas;
begin
  if p_crear then
    return finperz_privado.asegurar_subcuenta_persona(p_libro, p_rol_padre, p_socio_id, p_beneficiario_id);
  end if;
  v_padre := finperz_privado.cuenta_por_rol(p_libro, p_rol_padre);
  if v_padre.id is null then
    raise sqlstate 'FZ409' using message = format('El libro no tiene el rubro %s en el plan de cuentas.', p_rol_padre);
  end if;
  if p_socio_id is not null then
    select * into v_existente from public.cuentas
    where libro_id = p_libro and padre_id = v_padre.id and socio_id = p_socio_id;
  else
    select * into v_existente from public.cuentas
    where libro_id = p_libro and padre_id = v_padre.id and beneficiario_retiro_id = p_beneficiario_id;
  end if;
  if found then return v_existente; end if;
  return v_padre;
end;
$$;

-- 6. Resolución única en el motor de la tabla v3 del Experto Contable (G5, G7).
drop function if exists finperz_privado.resolver_salida_persona(uuid, uuid, uuid, text);
create function finperz_privado.resolver_salida_persona(
  p_libro uuid,
  p_socio_id uuid,
  p_beneficiario_id uuid,
  p_clasificacion text,
  p_crear_subcuenta boolean default true
)
returns table (
  cuenta_id uuid,
  requiere_persona_renglon boolean,
  nombre_persona text,
  clasificacion text,
  motivo_sugerido text
)
language plpgsql set search_path = '' as $$
declare
  v_sujeto public.sujetos;
  v_contrib public.contribuyentes;
  v_socio public.socios;
  v_benef public.beneficiarios_retiros;
  v_cta public.cuentas;
  v_clas text := nullif(btrim(p_clasificacion), '');
begin
  if (p_socio_id is not null) = (p_beneficiario_id is not null) then
    raise sqlstate 'FZ400' using message = 'Elegí una persona para registrar la salida.';
  end if;

  if v_clas is not null and v_clas not in ('retiro', 'anticipo_utilidades', 'prestamo', 'sueldo') then
    raise sqlstate 'FZ400' using constraint = 'clasificacion_salida_invalida',
      message = 'Opción no válida. Elegí una de las opciones disponibles para esta persona.';
  end if;

  select s.* into strict v_sujeto
  from public.libros l
  join public.sujetos s on s.id = l.sujeto_id
  where l.id = p_libro and l.plan = 'negocio';

  select * into v_contrib from public.contribuyentes where id = v_sujeto.contribuyente_id;

  if p_socio_id is not null then
    if coalesce(v_contrib.tipo, v_sujeto.tipo) <> 'persona_juridica' then
      raise sqlstate 'FZ400' using constraint = 'utilidades_solo_en_sociedad',
        message = 'En un negocio a nombre propio no hay socios ni anticipo de utilidades/dividendos.';
    end if;
    select * into v_socio from public.socios where id = p_socio_id and contribuyente_id = v_sujeto.contribuyente_id;
    if not found then
      raise sqlstate 'FZ400' using message = 'El socio elegido no pertenece a este negocio.';
    end if;
    if v_clas is null then
      raise sqlstate 'FZ400' using constraint = 'clasificacion_salida_requerida',
        message = format('Elegí qué es esto para %s: Anticipo de utilidades/dividendos, Préstamo o Sueldo.', v_socio.nombre);
    end if;
    if v_clas = 'retiro' then
      raise sqlstate 'FZ400' using constraint = 'clasificacion_salida_invalida',
        message = format('En una sociedad elegí Anticipo de utilidades/dividendos, Préstamo o Sueldo para %s.', v_socio.nombre);
    end if;

    if v_clas = 'anticipo_utilidades' then
      v_cta := finperz_privado.cuenta_persona_para_salida(p_libro, 'anticipos_utilidades', v_socio.id, null, p_crear_subcuenta);
      -- Dejar lista también 2.1.06.04.NN para R6 sin generar asientos de reparto (criterio 7).
      perform finperz_privado.cuenta_persona_para_salida(p_libro, 'utilidades_a_pagar', v_socio.id, null, p_crear_subcuenta);
      return query select v_cta.id, false, v_socio.nombre, v_clas,
        left('Anticipo de utilidades/dividendos – ' || v_socio.nombre, 200);
      return;
    elsif v_clas = 'prestamo' then
      v_cta := finperz_privado.cuenta_persona_para_salida(p_libro, 'otros_creditos', v_socio.id, null, p_crear_subcuenta);
      return query select v_cta.id, false, v_socio.nombre, v_clas,
        left('Préstamo a ' || v_socio.nombre, 200);
      return;
    else
      v_cta := finperz_privado.cuenta_por_rol(p_libro, 'sueldos_a_pagar');
      if v_cta.id is null or not v_cta.imputable then
        raise sqlstate 'FZ409' using message = 'El libro no tiene la cuenta Sueldos y jornales a pagar (2.1.03.01) imputable.';
      end if;
      return query select v_cta.id, true, v_socio.nombre, v_clas,
        left('Sueldo – ' || v_socio.nombre, 200);
      return;
    end if;
  else
    if not finperz_privado.libro_con_retiros_particulares(p_libro) then
      raise sqlstate 'FZ400' using message = 'Las personas que retiran solo aplican a un negocio a nombre propio.';
    end if;
    select * into v_benef from public.beneficiarios_retiros where id = p_beneficiario_id and sujeto_id = v_sujeto.id;
    if not found then
      raise sqlstate 'FZ400' using message = 'La persona elegida no pertenece a este negocio.';
    end if;

    if v_benef.orden = 0 then
      if v_clas is not null and v_clas <> 'retiro' then
        raise sqlstate 'FZ400' using constraint = 'titular_solo_retiro',
          message = format('Para el titular (%s) el movimiento siempre es retiro a su cuenta particular; no admite préstamo, sueldo ni anticipo.', v_benef.nombre);
      end if;
      v_cta := finperz_privado.cuenta_persona_para_salida(p_libro, 'cuentas_particulares', null, v_benef.id, p_crear_subcuenta);
      return query select v_cta.id, false, v_benef.nombre, 'retiro'::text,
        left('Retiro – ' || v_benef.nombre, 200);
      return;
    end if;

    if v_clas is null then
      raise sqlstate 'FZ400' using constraint = 'clasificacion_salida_requerida',
        message = format('Elegí qué es esto para %s: Retiro, Préstamo o Sueldo.', v_benef.nombre);
    end if;
    if v_clas = 'anticipo_utilidades' then
      raise sqlstate 'FZ400' using constraint = 'utilidades_solo_en_sociedad',
        message = 'En un negocio a nombre propio no corresponde anticipo de utilidades/dividendos. Elegí Retiro, Préstamo o Sueldo.';
    end if;

    if v_clas = 'retiro' then
      v_cta := finperz_privado.cuenta_persona_para_salida(p_libro, 'cuentas_particulares', null, v_benef.id, p_crear_subcuenta);
      return query select v_cta.id, false, v_benef.nombre, v_clas,
        left('Retiro – ' || v_benef.nombre, 200);
      return;
    elsif v_clas = 'prestamo' then
      v_cta := finperz_privado.cuenta_persona_para_salida(p_libro, 'otros_creditos', null, v_benef.id, p_crear_subcuenta);
      return query select v_cta.id, false, v_benef.nombre, v_clas,
        left('Préstamo a ' || v_benef.nombre, 200);
      return;
    else
      v_cta := finperz_privado.cuenta_por_rol(p_libro, 'sueldos_a_pagar');
      if v_cta.id is null or not v_cta.imputable then
        raise sqlstate 'FZ409' using message = 'El libro no tiene la cuenta Sueldos y jornales a pagar (2.1.03.01) imputable.';
      end if;
      return query select v_cta.id, true, v_benef.nombre, v_clas,
        left('Sueldo – ' || v_benef.nombre, 200);
      return;
    end if;
  end if;
end;
$$;

-- 7. Permitir socio_id / beneficiario_retiro_id opcionales por renglón en registrar_asiento (liquidación manual 5.2.01 / 2.1.03.01).
create or replace function finperz_privado.registrar_asiento(
  p_libro uuid, p_fecha date, p_tipo text, p_motivo text, p_renglones jsonb, p_actor_tipo text, p_canal text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_asiento public.asientos;
  v_renglon record;
  v_cuenta public.cuentas;
  v_renglon_id uuid;
  v_importe bigint;
  v_pesos bigint;
  v_tasa bigint;
  v_tasas bigint[] := '{}';
  v_dif_pesos numeric := 0;
  v_dif_convertidos numeric := 0;
  v_saldo_original numeric := 0;
  v_ultimo integer := 0;
  v_cta_dif public.cuentas;
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'confirmar_propuestas');
  if not found then raise insufficient_privilege; end if;
  if p_tipo is null or p_tipo not in ('apertura', 'manual') then raise invalid_parameter_value; end if;
  if jsonb_typeof(p_renglones) is distinct from 'array' or jsonb_array_length(p_renglones) not between 2 and 1000 then
    raise sqlstate 'FZ400' using message = 'El asiento lleva entre 2 y 1000 renglones.';
  end if;

  p_fecha := coalesce(p_fecha, finperz_privado.hoy_en_argentina());
  if p_fecha < v_libro.fecha_arranque then
    raise sqlstate 'FZ400' using message = format('La fecha es anterior al inicio del libro (%s)', to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
  end if;

  insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
  values (p_libro, p_fecha, p_tipo, trim(p_motivo), auth.uid(), p_actor_tipo, p_canal)
  returning * into v_asiento;

  for v_renglon in
    select e.orden::integer as orden, r.cuenta_id, r.debe, r.haber, r.cotizacion_id,
      r.socio_id, r.beneficiario_retiro_id
    from jsonb_array_elements(p_renglones) with ordinality as e(valor, orden),
      jsonb_to_record(e.valor) as r(
        cuenta_id uuid, debe text, haber text, cotizacion_id text,
        socio_id uuid, beneficiario_retiro_id uuid
      )
    order by e.orden
  loop
    v_ultimo := v_renglon.orden;
    if (v_renglon.debe is null) = (v_renglon.haber is null)
      or coalesce(v_renglon.debe, v_renglon.haber) !~ '^[0-9]{1,18}$'
      or coalesce(v_renglon.debe, v_renglon.haber)::bigint = 0 then
      raise sqlstate 'FZ400' using message = format('Renglón %s: lleva un importe mayor que cero en el debe o en el haber.', v_renglon.orden);
    end if;
    v_importe := coalesce(v_renglon.debe, v_renglon.haber)::bigint;

    select * into v_cuenta from public.cuentas where id = v_renglon.cuenta_id and libro_id = p_libro;
    if not found or not v_cuenta.imputable then
      raise sqlstate 'FZ400' using message = format('Renglón %s: la cuenta no es imputable en este libro.', v_renglon.orden);
    end if;

    if v_cuenta.moneda = v_libro.moneda_base then
      if v_renglon.cotizacion_id is not null then
        raise sqlstate 'FZ400' using message = format('Renglón %s: la cuenta %s está en %s y no lleva cotización.',
          v_renglon.orden, v_cuenta.codigo, v_cuenta.moneda);
      end if;
      v_tasa := null;
      v_pesos := v_importe;
      v_dif_pesos := v_dif_pesos + case when v_renglon.debe is not null then v_pesos else -v_pesos end;
    else
      select valor_millonesimas into v_tasa from public.cotizaciones
        where v_renglon.cotizacion_id ~ '^[0-9]{1,18}$' and id = v_renglon.cotizacion_id::bigint
          and sujeto_id = v_libro.sujeto_id and moneda_origen = v_cuenta.moneda and moneda_destino = v_libro.moneda_base;
      if not found then
        raise sqlstate 'FZ400' using message = format('Renglón %s: la cuenta %s está en %s y lleva la cotización usada de este sujeto.',
          v_renglon.orden, v_cuenta.codigo, v_cuenta.moneda);
      end if;
      v_pesos := round(v_importe::numeric * v_tasa / 1000000)::bigint;
      v_tasas := array_append(v_tasas, v_tasa);
      v_dif_convertidos := v_dif_convertidos + case when v_renglon.debe is not null then v_pesos else -v_pesos end;
      v_saldo_original := v_saldo_original + case when v_renglon.debe is not null then v_importe else -v_importe end;
    end if;

    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
    values (v_asiento.id, v_renglon.orden, v_cuenta.id,
      case when v_renglon.debe is not null then v_pesos else 0 end,
      case when v_renglon.haber is not null then v_pesos else 0 end,
      v_cuenta.moneda, case when v_tasa is not null then v_importe end,
      case when v_tasa is not null then v_renglon.cotizacion_id::bigint end, v_tasa)
    returning id into v_renglon_id;

    if v_renglon.socio_id is not null or v_renglon.beneficiario_retiro_id is not null then
      insert into public.renglones_personas (renglon_id, libro_id, socio_id, beneficiario_retiro_id)
      values (v_renglon_id, p_libro, v_renglon.socio_id, v_renglon.beneficiario_retiro_id);
    end if;
  end loop;

  if v_dif_pesos + v_dif_convertidos <> 0 then
    if v_dif_pesos = 0 and abs(v_dif_convertidos) = 1 and v_saldo_original = 0
      and cardinality(v_tasas) >= 2 and (select count(distinct t) from unnest(v_tasas) as t) = 1 then
      v_cuenta := finperz_privado.cuenta_por_rol(p_libro, 'redondeo');
      if v_cuenta.id is null or not v_cuenta.imputable or not v_cuenta.activa or v_cuenta.moneda <> v_libro.moneda_base then
        raise sqlstate 'FZ400' using message = 'El asiento descuadra 1 centavo por redondeo y el libro no tiene la cuenta de Diferencias de redondeo activa.';
      end if;
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      values (v_asiento.id, v_ultimo + 1, v_cuenta.id,
        case when v_dif_convertidos < 0 then 1 else 0 end,
        case when v_dif_convertidos > 0 then 1 else 0 end, v_cuenta.moneda);
    else
      raise sqlstate 'FZ400' using message = format('El asiento no cuadra: la diferencia entre debe y haber es de %s centavos.',
        v_dif_pesos + v_dif_convertidos);
    end if;
  end if;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'registrar_asiento',
    jsonb_build_object('libro_id', p_libro, 'asiento_id', v_asiento.id, 'numero', v_asiento.numero));
  return jsonb_build_object('id', v_asiento.id, 'numero', v_asiento.numero);
end;
$$;

-- Propagar renglones_personas al revertir un asiento (G1).
do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.revertir_asiento(uuid,date,text,text,text)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_anterior text := $a$  insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
  select v_reversa.id, orden, cuenta_id, haber, debe, moneda, importe_original, cotizacion_id, cotizacion_millonesimas
  from public.renglones where asiento_id = p_asiento order by orden;$a$;
  v_nuevo text := $n$  insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
  select v_reversa.id, orden, cuenta_id, haber, debe, moneda, importe_original, cotizacion_id, cotizacion_millonesimas
  from public.renglones where asiento_id = p_asiento order by orden;

  insert into public.renglones_personas (renglon_id, libro_id, socio_id, beneficiario_retiro_id)
  select r_rev.id, v_original.libro_id, rp.socio_id, rp.beneficiario_retiro_id
  from public.renglones r_orig
  join public.renglones_personas rp on rp.renglon_id = r_orig.id
  join public.renglones r_rev on r_rev.asiento_id = v_reversa.id and r_rev.orden = r_orig.orden
  where r_orig.asiento_id = p_asiento;$n$;
begin
  if (length(v_def) - length(replace(v_def, v_anterior, ''))) <> length(v_anterior) then
    raise exception 'No se encontró el bloque de renglones esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_anterior, v_nuevo);
end
$migracion$;

-- 8. Columnas en propuestas para clasificar salidas a una persona (bandeja y propuestas MCP).
alter table public.propuestas
  alter column importacion_id drop not null,
  add column socio_id uuid references public.socios(id),
  add column beneficiario_retiro_id uuid references public.beneficiarios_retiros(id),
  add column clasificacion_retiro text check (clasificacion_retiro in ('retiro', 'anticipo_utilidades', 'prestamo', 'sueldo')),
  add constraint propuestas_origen_o_persona check (
    importacion_id is not null or socio_id is not null or beneficiario_retiro_id is not null
  ),
  add constraint propuestas_una_sola_persona check (not (socio_id is not null and beneficiario_retiro_id is not null));

-- 9. Comando: registrar_salida_persona (solo personas, G7/G8).
create function finperz_privado.registrar_salida_persona(
  p_datos jsonb,
  p_actor_tipo text,
  p_canal text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro_id uuid := (p_datos->>'libro_id')::uuid;
  v_socio_id uuid := nullif(p_datos->>'socio_id', '')::uuid;
  v_benef_id uuid := nullif(p_datos->>'beneficiario_retiro_id', '')::uuid;
  v_clas text := p_datos->>'clasificacion';
  v_cuenta_medio_id uuid := (p_datos->>'cuenta_medio_id')::uuid;
  v_fecha date := nullif(p_datos->>'fecha', '')::date;
  v_monto_txt text := coalesce(p_datos->>'monto_centavos', '');
  v_motivo text := nullif(btrim(p_datos->>'motivo'), '');
  v_libro public.libros;
  v_cta_medio public.cuentas;
  v_res record;
  v_renglon_debe jsonb;
  v_asiento jsonb;
begin
  if p_actor_tipo <> 'persona' then
    raise insufficient_privilege using message = 'Solo una persona puede registrar directamente una salida a una persona. Usá proponer_salida_persona.';
  end if;

  select * into v_libro from public.libros
  where id = v_libro_id and plan = 'negocio' and public.tiene_permiso(sujeto_id, 'confirmar_propuestas')
  for no key update;
  if not found then raise insufficient_privilege; end if;

  if v_monto_txt !~ '^[0-9]{1,18}$' or v_monto_txt::bigint <= 0 then
    raise sqlstate 'FZ400' using message = 'monto_centavos: indicá un importe mayor a cero en centavos.';
  end if;

  select * into v_cta_medio from public.cuentas
  where id = v_cuenta_medio_id and libro_id = v_libro_id and activa and imputable
    and tipo = 'activo' and moneda = v_libro.moneda_base
    and (
      codigo ~ '^1\.1\.01\.(01|02|03|04)(\.|$)'
      or rol in ('caja', 'bancos_plataformas')
    );
  if not found then
    raise sqlstate 'FZ400' using message = 'cuenta_medio_id: elegí un medio de pago activo e imputable en pesos del libro (Caja, Banco o billetera disponible).';
  end if;

  select * into strict v_res
  from finperz_privado.resolver_salida_persona(v_libro_id, v_socio_id, v_benef_id, v_clas, true);

  v_renglon_debe := jsonb_build_object('cuenta_id', v_res.cuenta_id, 'debe', v_monto_txt);
  if v_res.requiere_persona_renglon then
    if v_socio_id is not null then
      v_renglon_debe := v_renglon_debe || jsonb_build_object('socio_id', v_socio_id);
    else
      v_renglon_debe := v_renglon_debe || jsonb_build_object('beneficiario_retiro_id', v_benef_id);
    end if;
  end if;

  v_asiento := finperz_privado.registrar_asiento(
    v_libro_id,
    v_fecha,
    'manual',
    coalesce(v_motivo, v_res.motivo_sugerido),
    jsonb_build_array(
      v_renglon_debe,
      jsonb_build_object('cuenta_id', v_cta_medio.id, 'haber', v_monto_txt)
    ),
    p_actor_tipo,
    p_canal
  );

  return v_asiento || jsonb_build_object(
    'cuenta_id', v_res.cuenta_id,
    'clasificacion', v_res.clasificacion
  );
end;
$$;

-- 10. Comando: proponer_salida_persona (habilitado para IA por MCP y personas; siempre queda pendiente hasta confirmación humana — G8).
create function finperz_privado.proponer_salida_persona(
  p_datos jsonb,
  p_actor_tipo text,
  p_canal text
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro_id uuid := (p_datos->>'libro_id')::uuid;
  v_socio_id uuid := nullif(p_datos->>'socio_id', '')::uuid;
  v_benef_id uuid := nullif(p_datos->>'beneficiario_retiro_id', '')::uuid;
  v_clas text := p_datos->>'clasificacion';
  v_cuenta_medio_id uuid := (p_datos->>'cuenta_medio_id')::uuid;
  v_fecha date := coalesce(nullif(p_datos->>'fecha', '')::date, finperz_privado.hoy_en_argentina());
  v_monto_txt text := coalesce(p_datos->>'monto_centavos', '');
  v_motivo text := nullif(btrim(p_datos->>'motivo'), '');
  v_libro public.libros;
  v_cta_medio public.cuentas;
  v_res record;
  v_propuesta_id uuid;
begin
  select * into v_libro from public.libros
  where id = v_libro_id and plan = 'negocio';
  if not found then raise insufficient_privilege; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);

  if v_fecha < v_libro.fecha_arranque then
    raise sqlstate 'FZ400' using message = format('La fecha es anterior al inicio del libro (%s)', to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
  end if;

  if v_monto_txt !~ '^[0-9]{1,18}$' or v_monto_txt::bigint <= 0 then
    raise sqlstate 'FZ400' using message = 'monto_centavos: indicá un importe mayor a cero en centavos.';
  end if;

  select * into v_cta_medio from public.cuentas
  where id = v_cuenta_medio_id and libro_id = v_libro_id and activa and imputable
    and tipo = 'activo' and moneda = v_libro.moneda_base
    and (
      codigo ~ '^1\.1\.01\.(01|02|03|04)(\.|$)'
      or rol in ('caja', 'bancos_plataformas')
    );
  if not found then
    raise sqlstate 'FZ400' using message = 'cuenta_medio_id: elegí un medio de pago activo e imputable en pesos del libro (Caja, Banco o billetera disponible).';
  end if;

  -- Validar la clasificación sin crear subcuentas en public.cuentas: se crean recién al confirmar (G8).
  select * into strict v_res
  from finperz_privado.resolver_salida_persona(v_libro_id, v_socio_id, v_benef_id, v_clas, false);

  insert into public.propuestas (
    libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
    cuenta_origen_id, contrapartida_id, socio_id, beneficiario_retiro_id, clasificacion_retiro, requiere_ia
  ) values (
    v_libro_id, null, 2, v_fecha, coalesce(v_motivo, v_res.motivo_sugerido), 'salida', v_monto_txt::bigint,
    v_cta_medio.id, v_res.cuenta_id, v_socio_id, v_benef_id, v_res.clasificacion, (p_actor_tipo = 'ia')
  )
  returning id into v_propuesta_id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'proponer_salida_persona', jsonb_build_object(
    'libro_id', v_libro_id, 'propuesta_id', v_propuesta_id, 'cuenta_id', v_res.cuenta_id,
    'clasificacion', v_res.clasificacion, 'actor_tipo', p_actor_tipo, 'canal', p_canal
  ));

  return jsonb_build_object(
    'id', v_propuesta_id,
    'estado', 'pendiente',
    'cuenta_id', v_res.cuenta_id,
    'clasificacion', v_res.clasificacion
  );
end;
$$;

-- 11. Extender corregir_propuesta y confirmar_propuestas para salidas asignadas a una persona en la bandeja.
drop function if exists finperz_privado.corregir_propuesta(uuid, uuid, text, uuid, bigint, boolean);
create or replace function finperz_privado.corregir_propuesta(
  p_propuesta uuid,
  p_cuenta uuid,
  p_patron text,
  p_cliente_cuenta uuid default null,
  p_costo_centavos bigint default null,
  p_aprobar_revision_propina boolean default false,
  p_socio_id uuid default null,
  p_beneficiario_id uuid default null,
  p_clasificacion_retiro text default null
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_propuesta public.propuestas;
  v_libro public.libros;
  v_contexto record;
  v_cta_propinas public.cuentas;
  v_cta_publicidad public.cuentas;
  v_cta_cmv public.cuentas;
  v_regla uuid;
  v_patron text := lower(btrim(p_patron));
  v_res record;
begin
  select p.* into v_propuesta from public.propuestas p
    where p.id = p_propuesta and exists (
      select 1 from public.libros l where l.id = p.libro_id and public.tiene_permiso(l.sujeto_id, 'ver')
    ) for update;
  if not found then raise no_data_found; end if;
  select * into strict v_libro from public.libros where id = v_propuesta.libro_id;
  select * into v_contexto from finperz_privado.contexto_actor();
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if v_propuesta.asiento_id is not null then
    raise sqlstate 'FZ409' using message = 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.';
  end if;

  if p_socio_id is not null or p_beneficiario_id is not null then
    if v_propuesta.sentido <> 'salida' then
      raise sqlstate 'FZ400' using message = 'Solo una salida de plata se puede clasificar como retiro, anticipo, préstamo o sueldo de una persona.';
    end if;
    select * into strict v_res
    from finperz_privado.resolver_salida_persona(v_libro.id, p_socio_id, p_beneficiario_id, p_clasificacion_retiro, true);

    update public.propuestas
      set contrapartida_id = v_res.cuenta_id,
          regla_id = null,
          socio_id = p_socio_id,
          beneficiario_retiro_id = p_beneficiario_id,
          clasificacion_retiro = v_res.clasificacion,
          corregida_por = auth.uid(),
          corregida_en = now()
      where id = p_propuesta;

    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
      'propuesta_id', p_propuesta, 'contrapartida_id', v_res.cuenta_id,
      'socio_id', p_socio_id, 'beneficiario_retiro_id', p_beneficiario_id,
      'clasificacion_retiro', v_res.clasificacion));
    return jsonb_build_object(
      'id', p_propuesta, 'contrapartida_id', v_res.cuenta_id, 'clasificacion_retiro', v_res.clasificacion);
  end if;

  if coalesce(p_aprobar_revision_propina, false) then
    if v_contexto.actor_tipo <> 'persona' then
      raise sqlstate '42501' using
        constraint = 'propuestas_fudo_propina_solo_persona',
        message = 'Solo una persona puede resolver una venta con propina en Fudo.';
    end if;
    if v_propuesta.fudo_tipo not in ('venta', 'anulacion') or coalesce(v_propuesta.fudo_propina, 0) <= 0 then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_fudo_propina_sin_revision',
        message = 'Esta propuesta no tiene una propina de Fudo pendiente de revisión.';
    end if;
    update public.propuestas
      set fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || jsonb_build_object('propina_fudo_revisada', true),
          corregida_por = auth.uid(),
          corregida_en = now()
      where id = p_propuesta;
    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
      'propuesta_id', p_propuesta,
      'aprobar_revision_propina', true,
      'fudo_propina', v_propuesta.fudo_propina::text));
    return jsonb_build_object(
      'id', p_propuesta,
      'propina_fudo_revisada', true,
      'fudo_propina', v_propuesta.fudo_propina::text);
  end if;

  if p_cliente_cuenta is not null then
    if v_propuesta.fudo_tipo not in ('venta', 'anulacion')
       or v_propuesta.medio_pago_id is null
       or not exists (
         select 1 from public.medios_pago mp
         where mp.id = v_propuesta.medio_pago_id and mp.tipo_destino = 'cuenta_corriente_clientes'
       ) then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_cliente_solo_cuenta_corriente',
        message = 'Solo se puede asignar una subcuenta de cliente a ventas en cuenta corriente.';
    end if;
    if not exists (
      select 1 from public.cuentas c
      where c.id = p_cliente_cuenta and c.libro_id = v_libro.id
        and c.tipo_cuenta = 'cc_clientes' and c.activa and c.imputable and c.moneda = v_libro.moneda_base
    ) then
      raise sqlstate 'FZ400' using message = 'Elegí una cuenta corriente de cliente activa e imputable de este libro.';
    end if;
    update public.propuestas set cliente_cuenta_id = p_cliente_cuenta, cuenta_origen_id = p_cliente_cuenta,
      corregida_por = auth.uid(), corregida_en = now()
      where id = p_propuesta;
    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
      'propuesta_id', p_propuesta, 'cliente_cuenta_id', p_cliente_cuenta));
    return jsonb_build_object('id', p_propuesta, 'cliente_cuenta_id', p_cliente_cuenta);
  end if;

  if p_costo_centavos is not null and v_propuesta.fudo_tipo = 'consumo_interno' then
    if p_costo_centavos <= 0 then
      raise sqlstate 'FZ400' using message = 'El costo del consumo interno tiene que ser mayor que cero.';
    end if;
    v_cta_publicidad := finperz_privado.cuenta_por_rol(v_libro.id, 'publicidad');
    v_cta_cmv := finperz_privado.cuenta_por_rol(v_libro.id, 'cmv');
    update public.propuestas
      set fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || jsonb_build_object('costo_centavos', p_costo_centavos::text),
          cuenta_origen_id = v_cta_cmv.id,
          contrapartida_id = v_cta_publicidad.id,
          corregida_por = auth.uid(), corregida_en = now()
      where id = p_propuesta;
    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
      'propuesta_id', p_propuesta, 'costo_centavos', p_costo_centavos::text));
    return jsonb_build_object('id', p_propuesta, 'costo_centavos', p_costo_centavos::text);
  end if;

  if v_propuesta.fudo_tipo = 'propina_mp' then
    v_cta_propinas := finperz_privado.cuenta_por_rol(v_libro.id, 'propinas');
    if p_cuenta is distinct from v_cta_propinas.id then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_mp_solo_propina_r1',
        message = 'En R1 los movimientos de Mercado Pago solo pueden confirmarse como propina o marcarse como «no es propina».';
    end if;
  end if;

  if not finperz_privado.cuenta_para_propuestas(v_libro, p_cuenta) then
    raise sqlstate 'FZ400' using message = 'La cuenta tiene que ser imputable, activa y en pesos en este libro.';
  end if;
  if v_patron is not null and position(v_patron in lower(v_propuesta.concepto)) = 0 then
    raise sqlstate 'FZ400' using message = 'La regla tiene que aparecer en el concepto de la propuesta.';
  end if;

  update public.propuestas
    set contrapartida_id = p_cuenta, regla_id = null,
        socio_id = null, beneficiario_retiro_id = null, clasificacion_retiro = null,
        corregida_por = auth.uid(), corregida_en = now()
    where id = p_propuesta;
  if v_patron is not null then
    update public.reglas set activa = false where libro_id = v_libro.id and campo = 'concepto' and patron = v_patron and activa;
    insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por)
    values (v_libro.id, v_patron, p_cuenta, auth.uid()) returning id into v_regla;
  end if;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
    'propuesta_id', p_propuesta, 'contrapartida_id', p_cuenta, 'regla_id', v_regla, 'patron', v_patron));
  return jsonb_build_object('id', p_propuesta, 'regla_id', v_regla);
end;
$$;

-- Cuenta destino real de una propuesta: para salidas a persona asegura (crea o reusa) su subcuenta recién al confirmar (G8).
create function finperz_privado.cuenta_destino_propuesta(p_propuesta public.propuestas)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_cuenta uuid;
begin
  if p_propuesta.socio_id is not null or p_propuesta.beneficiario_retiro_id is not null then
    select r.cuenta_id into strict v_cuenta
    from finperz_privado.resolver_salida_persona(
      p_propuesta.libro_id, p_propuesta.socio_id, p_propuesta.beneficiario_retiro_id,
      p_propuesta.clasificacion_retiro, true
    ) r;
    return v_cuenta;
  end if;
  return p_propuesta.contrapartida_id;
end;
$$;

-- En confirmar_propuestas: salidas a persona solo las confirma una persona (G8) y guardan renglones_personas si es sueldo.
do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.confirmar_propuestas(uuid,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_ant_g8 text := $a$    perform finperz_privado.exigir_confirmacion(v_propuesta);$a$;
  v_nvo_g8 text := $n$    if v_propuesta.socio_id is not null or v_propuesta.beneficiario_retiro_id is not null or v_propuesta.clasificacion_retiro is not null then
      if v_contexto.actor_tipo <> 'persona' then
        raise insufficient_privilege using
          constraint = 'propuesta_salida_persona_solo_persona',
          message = 'Solo una persona puede confirmar una salida asignada a una persona.';
      end if;
    end if;

    perform finperz_privado.exigir_confirmacion(v_propuesta);$n$;
  v_ant_ins text := $a$    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values
      (v_asiento.id, 1, case when v_propuesta.sentido = 'entrada' then v_propuesta.cuenta_origen_id else v_propuesta.contrapartida_id end,
        v_propuesta.importe, 0, v_libro.moneda_base),
      (v_asiento.id, 2, case when v_propuesta.sentido = 'entrada' then v_propuesta.contrapartida_id else v_propuesta.cuenta_origen_id end,
        0, v_propuesta.importe, v_libro.moneda_base);
    update public.propuestas set asiento_id = v_asiento.id where id = v_propuesta.id;$a$;
  v_nvo_ins text := $n$    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values
      (v_asiento.id, 1, case when v_propuesta.sentido = 'entrada' then v_propuesta.cuenta_origen_id else finperz_privado.cuenta_destino_propuesta(v_propuesta) end,
        v_propuesta.importe, 0, v_libro.moneda_base),
      (v_asiento.id, 2, case when v_propuesta.sentido = 'entrada' then finperz_privado.cuenta_destino_propuesta(v_propuesta) else v_propuesta.cuenta_origen_id end,
        0, v_propuesta.importe, v_libro.moneda_base);
    update public.propuestas set asiento_id = v_asiento.id,
        contrapartida_id = finperz_privado.cuenta_destino_propuesta(v_propuesta)
      where id = v_propuesta.id;

    if v_propuesta.clasificacion_retiro = 'sueldo'
       and (v_propuesta.socio_id is not null or v_propuesta.beneficiario_retiro_id is not null) then
      insert into public.renglones_personas (renglon_id, libro_id, socio_id, beneficiario_retiro_id)
      select r.id, p_libro, v_propuesta.socio_id, v_propuesta.beneficiario_retiro_id
      from public.renglones r
      where r.asiento_id = v_asiento.id and r.orden = 1;
    end if;$n$;
begin
  if (length(v_def) - length(replace(v_def, v_ant_g8, ''))) <> length(v_ant_g8) then
    raise exception 'No se encontró el bloque exigir_confirmacion esperado para %', v_funcion;
  end if;
  v_def := replace(v_def, v_ant_g8, v_nvo_g8);
  if (length(v_def) - length(replace(v_def, v_ant_ins, ''))) <> length(v_ant_ins) then
    raise exception 'No se encontró el bloque insert renglones esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_ant_ins, v_nvo_ins);
end
$migracion$;

-- 12. Parche puntual sobre public.ejecutar_comando: suma registrar_salida_persona, proponer_salida_persona
--     y los parámetros de persona en corregir_propuesta.
do $migracion$
declare
  v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_ia_ant text := $a$and p_operacion <> 'proponer_movimiento_personal'$a$;
  v_ia_nvo text := $n$and p_operacion not in ('proponer_movimiento_personal', 'proponer_salida_persona')$n$;
  v_corregir_ant text := $a$    when 'corregir_propuesta' then
      if p_datos ? 'campo_regla_fudo' or (p_datos->>'confirmar')::boolean is true then
        respuesta := finperz_privado.revisar_propuesta_bandeja(p_datos);
      else
        respuesta := finperz_privado.corregir_propuesta(
          (p_datos->>'propuesta_id')::uuid,
          nullif(p_datos->>'contrapartida_id', '')::uuid,
          p_datos->>'ensenar_regla',
          nullif(p_datos->>'cliente_cuenta_id', '')::uuid,
          case when coalesce(p_datos->>'costo_centavos', '') ~ '^[0-9]{1,18}$' then (p_datos->>'costo_centavos')::bigint else null end,
          coalesce((p_datos->>'aprobar_revision_propina')::boolean, false)
        );
      end if;$a$;
  v_corregir_nvo text := $n$    when 'corregir_propuesta' then
      if p_datos ? 'socio_id' or p_datos ? 'beneficiario_retiro_id' then
        respuesta := finperz_privado.corregir_propuesta(
          (p_datos->>'propuesta_id')::uuid,
          null,
          null,
          null,
          null,
          false,
          nullif(p_datos->>'socio_id', '')::uuid,
          nullif(p_datos->>'beneficiario_retiro_id', '')::uuid,
          p_datos->>'clasificacion_retiro'
        );
        if coalesce((p_datos->>'confirmar')::boolean, false) then
          respuesta := finperz_privado.confirmar_propuestas(
            (select libro_id from public.propuestas where id = (p_datos->>'propuesta_id')::uuid),
            jsonb_build_array(p_datos->>'propuesta_id')
          );
        end if;
      elsif p_datos ? 'campo_regla_fudo' or (p_datos->>'confirmar')::boolean is true then
        respuesta := finperz_privado.revisar_propuesta_bandeja(p_datos);
      else
        respuesta := finperz_privado.corregir_propuesta(
          (p_datos->>'propuesta_id')::uuid,
          nullif(p_datos->>'contrapartida_id', '')::uuid,
          p_datos->>'ensenar_regla',
          nullif(p_datos->>'cliente_cuenta_id', '')::uuid,
          case when coalesce(p_datos->>'costo_centavos', '') ~ '^[0-9]{1,18}$' then (p_datos->>'costo_centavos')::bigint else null end,
          coalesce((p_datos->>'aprobar_revision_propina')::boolean, false)
        );
      end if;$n$;
  v_when_ant text := $a$    when 'registrar_operacion_vinculada' then
      respuesta := finperz_privado.registrar_operacion_vinculada(p_datos, v_actor_tipo, v_canal);$a$;
  v_when_nvo text := $n$    when 'registrar_operacion_vinculada' then
      respuesta := finperz_privado.registrar_operacion_vinculada(p_datos, v_actor_tipo, v_canal);
    when 'registrar_salida_persona' then
      respuesta := finperz_privado.registrar_salida_persona(p_datos, v_actor_tipo, v_canal);
    when 'proponer_salida_persona' then
      respuesta := finperz_privado.proponer_salida_persona(p_datos, v_actor_tipo, v_canal);$n$;
begin
  if (length(v_def) - length(replace(v_def, v_ia_ant, ''))) <> length(v_ia_ant) then
    raise exception 'No se encontró el bloque IA esperado para %', v_funcion;
  end if;
  v_def := replace(v_def, v_ia_ant, v_ia_nvo);
  if (length(v_def) - length(replace(v_def, v_corregir_ant, ''))) <> length(v_corregir_ant) then
    raise exception 'No se encontró el bloque corregir_propuesta esperado para %', v_funcion;
  end if;
  v_def := replace(v_def, v_corregir_ant, v_corregir_nvo);
  if (length(v_def) - length(replace(v_def, v_when_ant, ''))) <> length(v_when_ant) then
    raise exception 'No se encontró el bloque when esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_when_ant, v_when_nvo);
end
$migracion$;

revoke all on function
  finperz_privado.cargar_plan_gastronomia(uuid),
  finperz_privado.siguiente_codigo(public.cuentas),
  finperz_privado.actualizar_hijas_cuenta(),
  finperz_privado.crear_cuentas_particulares(uuid),
  finperz_privado.verificar_cuenta_socio(),
  finperz_privado.verificar_subcuenta_utilidades(),
  finperz_privado.verificar_cuenta_particular(),
  finperz_privado.proteger_renglon_persona_inmutable(),
  finperz_privado.validar_renglon_persona(),
  finperz_privado.verificar_persona_en_sueldos_a_pagar(),
  finperz_privado.asegurar_subcuenta_persona(uuid, text, uuid, uuid),
  finperz_privado.cuenta_persona_para_salida(uuid, text, uuid, uuid, boolean),
  finperz_privado.resolver_salida_persona(uuid, uuid, uuid, text, boolean),
  finperz_privado.cuenta_destino_propuesta(public.propuestas),
  finperz_privado.registrar_asiento(uuid, date, text, text, jsonb, text, text),
  finperz_privado.registrar_salida_persona(jsonb, text, text),
  finperz_privado.proponer_salida_persona(jsonb, text, text),
  finperz_privado.corregir_propuesta(uuid, uuid, text, uuid, bigint, boolean, uuid, uuid, text)
  from public, anon, authenticated, service_role, finperz_motor;

commit;

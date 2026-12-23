-- #296 · Plan de cuentas A: cuentas mínimas protegidas, reactivar cuenta y desactivar cuentas de resultado.

begin;

create function finperz_privado.parchear_funcion_296(p_firma regprocedure, p_ancla text, p_nuevo text)
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma);
begin
  if (length(v_def) - length(replace(v_def, p_ancla, ''))) <> length(p_ancla) then
    raise exception 'Falta el ancla única en %', p_firma;
  end if;
  execute replace(v_def, p_ancla, p_nuevo);
end;
$$;

-- 1. Marca de cuenta mínima: solo en el plan de negocio; el plan personal queda igual (R1b).
alter table finperz_privado.plan_base add column es_minima boolean not null default false;
alter table public.cuentas add column es_minima boolean not null default false;

update finperz_privado.plan_base set es_minima = true
where plan = 'negocio' and codigo in (
  '1.1.01.01', '1.1.01.06', '1.1.05.02', '1.1.06.01', '2.1.02', '2.1.03.01',
  '2.1.06.01', '3.1.01', '3.1.02', '3.1.02.01', '3.2.01', '5.1.01', '5.5.03', '5.6.01', '5.6.02'
);

alter table public.cuentas disable trigger cuentas_base_inmutables;
update public.cuentas c set es_minima = true
from public.libros l, finperz_privado.plan_base pb
where c.libro_id = l.id and c.es_base and pb.plan = l.plan and pb.codigo = c.codigo and pb.es_minima;
alter table public.cuentas enable trigger cuentas_base_inmutables;

-- 2. Alta nueva: copia la marca desde el plan base; las cuentas propias quedan en false.
select finperz_privado.parchear_funcion_296('finperz_privado.clasificar_cuenta_nueva()'::regprocedure,
  $a$    new.rol := v_plan.rol;
    if new.rol in$a$,
  $a$    new.rol := v_plan.rol;
    new.es_minima := v_plan.es_minima;
    if new.rol in$a$);
select finperz_privado.parchear_funcion_296('finperz_privado.clasificar_cuenta_nueva()'::regprocedure,
  $a$    new.subcuentas := null;
    new.rol := null;
    new.renglon_resultado := null;$a$,
  $a$    new.subcuentas := null;
    new.rol := null;
    new.es_minima := false;
    new.renglon_resultado := null;$a$);

-- 3. Trigger de cuentas: es_minima inmutable; mínimas no se renombran, desactivan ni borran;
--    las demás cuentas base con rol de negocio no se desactivan ni borran, pero sí se renombran.
select finperz_privado.parchear_funcion_296('finperz_privado.proteger_cuenta_base()'::regprocedure,
  $a$declare
  v_rol_nuevo text;
begin$a$,
  $a$declare
  v_rol_nuevo text;
  v_archiva_retiros boolean := false;
begin$a$);
select finperz_privado.parchear_funcion_296('finperz_privado.proteger_cuenta_base()'::regprocedure,
  $a$  v_rol_nuevo := new.rol;$a$,
  $a$  v_rol_nuevo := new.rol;
  v_archiva_retiros := not new.activa and v_rol_nuevo is null and new.beneficiario_retiro_id is null
    and exists (select 1 from finperz_privado.plan_base rubro where rubro.plan = 'negocio' and rubro.rol = 'cuentas_particulares'
      and (old.codigo = rubro.codigo or starts_with(old.codigo, rubro.codigo || '.')))
    and finperz_privado.puede_archivar_retiros_provisorios(old.libro_id);$a$);
select finperz_privado.parchear_funcion_296('finperz_privado.proteger_cuenta_base()'::regprocedure,
  $a$    or (v_rol_nuevo is distinct from old.rol and not (
      not new.activa and v_rol_nuevo is null and new.beneficiario_retiro_id is null
      and exists (select 1 from finperz_privado.plan_base rubro where rubro.plan = 'negocio' and rubro.rol = 'cuentas_particulares'
        and (old.codigo = rubro.codigo or starts_with(old.codigo, rubro.codigo || '.')))
      and finperz_privado.puede_archivar_retiros_provisorios(old.libro_id)
    )) then$a$,
  $a$    or (v_rol_nuevo is distinct from old.rol and not v_archiva_retiros) then$a$);
select finperz_privado.parchear_funcion_296('finperz_privado.proteger_cuenta_base()'::regprocedure,
  $a$  end if;
  return new;
end;$a$,
  $a$  end if;
  if new.es_minima is distinct from old.es_minima then
    raise sqlstate 'FZ409' using constraint = 'cuentas_minimas_protegidas',
      message = 'La marca de cuenta mínima del plan base no se cambia.';
  end if;
  if old.es_minima then
    if new.nombre is distinct from old.nombre then
      raise sqlstate 'FZ409' using constraint = 'cuentas_minimas_protegidas',
        message = format('La cuenta %s es mínima del plan base: no se renombra.', old.codigo);
    end if;
    if old.activa and not new.activa and not v_archiva_retiros then
      raise sqlstate 'FZ409' using constraint = 'cuentas_minimas_protegidas',
        message = format('La cuenta %s es mínima del plan base: no se desactiva.', old.codigo);
    end if;
  end if;
  if old.es_base and not old.es_minima and old.rol is not null
    and finperz_privado.plan_de_libro(old.libro_id) = 'negocio'
    and exists (select 1 from finperz_privado.plan_base pb
      where pb.plan = 'negocio' and pb.codigo = old.codigo and pb.semilla and pb.rol is not null and not pb.es_minima)
    and old.activa and not new.activa then
    raise sqlstate 'FZ409' using constraint = 'cuentas_base_con_rol_protegidas',
      message = format('La app necesita la cuenta %s para funcionar: no se puede desactivar.', old.codigo);
  end if;
  return new;
end;$a$);

drop trigger cuentas_base_inmutables on public.cuentas;
create trigger cuentas_base_inmutables before update of codigo, padre_id, tipo, libro_id, es_base,
  nombre_original, subcuentas, rol, tipo_cuenta, es_minima, nombre, activa
  or delete on public.cuentas for each row execute function finperz_privado.proteger_cuenta_base();

-- 4. Refuerzo en comandos: renombrar y desactivar/borrar.
select finperz_privado.parchear_funcion_296('finperz_privado.renombrar_cuenta(uuid,text)'::regprocedure,
  $a$  select * into strict v_cuenta from public.cuentas where id = p_cuenta for update;

  update public.cuentas set nombre = btrim(p_nombre) where id = p_cuenta;$a$,
  $a$  select * into strict v_cuenta from public.cuentas where id = p_cuenta for update;
  if v_cuenta.es_minima then
    raise sqlstate 'FZ409' using constraint = 'cuentas_minimas_protegidas',
      message = format('La cuenta %s es mínima del plan base: no se renombra.', v_cuenta.codigo);
  end if;

  update public.cuentas set nombre = btrim(p_nombre) where id = p_cuenta;$a$);
select finperz_privado.parchear_funcion_296('finperz_privado.modificar_cuenta(uuid,uuid,boolean)'::regprocedure,
  $a$declare
  v_sujeto uuid;
  v_accion text;
begin$a$,
  $a$declare
  v_sujeto uuid;
  v_accion text;
  v_cuenta public.cuentas;
begin$a$);
select finperz_privado.parchear_funcion_296('finperz_privado.modificar_cuenta(uuid,uuid,boolean)'::regprocedure,
  $a$  if not found then raise insufficient_privilege; end if;

  if exists (select 1 from public.mapas_cobro_nodos where libro_id = p_libro and cuenta_id = p_cuenta) then$a$,
  $a$  if not found then raise insufficient_privilege; end if;
  select * into v_cuenta from public.cuentas where id = p_cuenta and libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  if v_cuenta.es_minima then
    raise sqlstate 'FZ409' using constraint = 'cuentas_minimas_protegidas',
      message = format('La cuenta %s es mínima del plan base: no se desactiva ni se borra.', v_cuenta.codigo);
  end if;
  if v_cuenta.es_base and not v_cuenta.es_minima and v_cuenta.rol is not null
    and finperz_privado.plan_de_libro(p_libro) = 'negocio'
    and exists (select 1 from finperz_privado.plan_base pb
      where pb.plan = 'negocio' and pb.codigo = v_cuenta.codigo and pb.semilla and pb.rol is not null and not pb.es_minima) then
    raise sqlstate 'FZ409' using constraint = 'cuentas_base_con_rol_protegidas',
      message = format('La app necesita la cuenta %s para funcionar: no se puede %s.', v_cuenta.codigo,
        case when p_borrar then 'desactivar ni borrar' else 'desactivar' end);
  end if;

  if exists (select 1 from public.mapas_cobro_nodos where libro_id = p_libro and cuenta_id = p_cuenta) then$a$);

-- 5. Desactivar cuentas de ingreso o egreso de negocio: sin movimientos en meses abiertos, propuestas ni reglas.
select finperz_privado.parchear_funcion_296('finperz_privado.verificar_saldo_al_desactivar()'::regprocedure,
  $a$  if old.activa and not new.activa then
    select coalesce(sum(debe) - sum(haber), 0),
      coalesce(sum(case when debe > 0 then importe_original else -importe_original end), 0)
      into v_pesos, v_original
      from public.renglones where cuenta_id = new.id;
    if v_pesos <> 0 or v_original <> 0 then
      raise check_violation using constraint = 'cuentas_saldo_cero_al_desactivar',
        message = 'La cuenta tiene saldo distinto de cero. Dejala en cero antes de desactivarla.';
    end if;
  end if;$a$,
  $a$  if old.activa and not new.activa then
    if new.tipo in ('ingreso', 'egreso') and finperz_privado.plan_de_libro(new.libro_id) = 'negocio' then
      if exists (
        select 1 from public.renglones r join public.asientos a on a.id = r.asiento_id
        where r.cuenta_id = new.id
          and not exists (select 1 from public.periodos p where p.libro_id = new.libro_id
            and p.mes = date_trunc('month', a.fecha)::date and p.aprobado_por is not null)
      ) then
        raise sqlstate 'FZ409' using constraint = 'cuenta_en_movimientos_abiertos',
          message = 'La cuenta tiene movimientos en meses abiertos. Cerrá esos meses antes de desactivarla.';
      end if;
      if exists (
        select 1 from public.propuestas p where p.libro_id = new.libro_id
          and p.estado = 'pendiente' and not p.descartada
          and (p.cuenta_origen_id = new.id or p.contrapartida_id = new.id or p.cliente_cuenta_id = new.id)
      ) then
        raise sqlstate 'FZ409' using constraint = 'cuenta_en_propuestas_pendientes',
          message = 'La cuenta tiene propuestas pendientes en la bandeja. Resolvelas antes de desactivarla.';
      end if;
      if exists (select 1 from public.reglas r where r.libro_id = new.libro_id and r.activa and r.contrapartida_id = new.id) then
        raise sqlstate 'FZ409' using constraint = 'cuenta_en_reglas_activas',
          message = 'La cuenta está usada en una regla activa. Desactivá la regla antes de desactivar la cuenta.';
      end if;
    else
      select coalesce(sum(debe) - sum(haber), 0),
        coalesce(sum(case when debe > 0 then importe_original else -importe_original end), 0)
        into v_pesos, v_original
        from public.renglones where cuenta_id = new.id;
      if v_pesos <> 0 or v_original <> 0 then
        raise check_violation using constraint = 'cuentas_saldo_cero_al_desactivar',
          message = 'La cuenta tiene saldo distinto de cero. Dejala en cero antes de desactivarla.';
      end if;
    end if;
  end if;$a$);

-- 5b. Propuestas pendientes y reglas activas de negocio no pueden apuntar a una cuenta de resultado inactiva.
create function finperz_privado.validar_cuenta_resultado_en_uso()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
  v_plan text;
  v_cuenta public.cuentas;
begin
  if tg_table_name = 'propuestas' then
    if new.asiento_id is not null or new.descartada then return new; end if;
    if tg_op = 'UPDATE' then
      if old.asiento_id is null and not old.descartada
        and new.cuenta_origen_id is not distinct from old.cuenta_origen_id
        and new.contrapartida_id is not distinct from old.contrapartida_id
        and new.cliente_cuenta_id is not distinct from old.cliente_cuenta_id then return new; end if;
    end if;
    v_ids := array_remove(array[new.cuenta_origen_id, new.contrapartida_id, new.cliente_cuenta_id], null);
  else
    if not new.activa then return new; end if;
    if tg_op = 'UPDATE' then
      if old.activa and new.contrapartida_id is not distinct from old.contrapartida_id then return new; end if;
    end if;
    v_ids := array[new.contrapartida_id];
  end if;
  if cardinality(v_ids) = 0 then return new; end if;
  select l.plan into v_plan from public.libros l where l.id = new.libro_id;
  if v_plan is distinct from 'negocio' then return new; end if;
  for v_cuenta in
    select c.* from public.cuentas c
    where c.libro_id = new.libro_id and c.id = any(v_ids) and c.tipo in ('ingreso', 'egreso')
    order by c.id for share
  loop
    if not v_cuenta.activa then
      raise sqlstate 'FZ409' using
        constraint = case when tg_table_name = 'propuestas' then 'cuenta_inactiva_en_propuesta' else 'cuenta_inactiva_en_regla' end,
        message = format('La cuenta %s está desactivada y no se puede usar en una %s.', v_cuenta.codigo,
          case when tg_table_name = 'propuestas' then 'propuesta pendiente' else 'regla activa' end);
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function finperz_privado.validar_cuenta_resultado_en_uso()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
create trigger propuestas_cuenta_resultado_activa
  before insert or update of cuenta_origen_id, contrapartida_id, cliente_cuenta_id, asiento_id, descartada
  on public.propuestas for each row execute function finperz_privado.validar_cuenta_resultado_en_uso();
create trigger reglas_cuenta_resultado_activa
  before insert or update of contrapartida_id, activa
  on public.reglas for each row execute function finperz_privado.validar_cuenta_resultado_en_uso();

-- 6. reactivar_cuenta: solo dueño, con auditoría; conserva código, nombre, renglón y rol.
create function finperz_privado.reactivar_cuenta(p_libro uuid, p_cuenta uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid;
  v_plan text;
  v_cuenta public.cuentas;
  v_padre public.cuentas;
begin
  select l.sujeto_id, l.plan into v_sujeto, v_plan from public.libros l
    where l.id = p_libro and public.es_dueno(l.sujeto_id) for no key update;
  if not found then raise insufficient_privilege; end if;
  select * into v_cuenta from public.cuentas where id = p_cuenta and libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  if v_cuenta.activa then
    raise sqlstate 'FZ409' using constraint = 'cuenta_ya_activa',
      message = format('La cuenta %s ya está activa.', v_cuenta.codigo);
  end if;
  if exists (select 1 from finperz_privado.plan_base pb
      where pb.plan = v_plan and pb.rol = 'cuentas_particulares'
        and (v_cuenta.codigo = pb.codigo or starts_with(v_cuenta.codigo, pb.codigo || '.'))) then
    raise sqlstate 'FZ409' using constraint = 'cuenta_particular_por_flujo',
      message = 'Las cuentas particulares se reactivan desde el flujo de socios, no desde esta acción.';
  end if;
  if v_cuenta.padre_id is not null then
    select * into v_padre from public.cuentas where id = v_cuenta.padre_id and libro_id = p_libro for share;
    if not found then raise no_data_found; end if;
    if not v_padre.activa then
      raise sqlstate 'FZ409' using constraint = 'cuenta_padre_inactiva',
        message = format('Primero reactivá la cuenta de arriba: %s %s.', v_padre.codigo, v_padre.nombre);
    end if;
  end if;
  if exists (select 1 from finperz_privado.plan_base pb
      where pb.plan = v_plan and pb.codigo = v_cuenta.codigo and pb.es_iva)
    and exists (select 1 from public.sujetos s join public.condiciones_fiscales cf on cf.contribuyente_id = s.contribuyente_id
      where s.id = v_sujeto and cf.hasta is null and cf.condicion = 'monotributo') then
    raise sqlstate 'FZ409' using constraint = 'cuenta_iva_en_monotributo',
      message = 'Las cuentas de IVA no se reactivan mientras la condición fiscal vigente sea monotributo.';
  end if;
  update public.cuentas set activa = true where id = p_cuenta and libro_id = p_libro;
  perform finperz_privado.auditar(v_sujeto, 'reactivar_cuenta', jsonb_build_object(
    'libro_id', p_libro, 'cuenta_id', p_cuenta, 'codigo', v_cuenta.codigo));
  return jsonb_build_object('id', p_cuenta, 'codigo', v_cuenta.codigo, 'nombre', v_cuenta.nombre, 'activa', true);
end;
$$;

revoke all on function finperz_privado.reactivar_cuenta(uuid, uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- 7. Lectura de protección del plan para el motor, acotada por permiso de ver.
create function public.proteccion_cuentas_plan(p_libro uuid)
returns table (cuenta_id uuid, proteccion text)
language sql stable security definer set search_path = '' as $$
  select c.id,
    case
      when c.es_minima then 'minima'
      when l.plan = 'negocio' and c.es_base and c.rol is not null
        and exists (select 1 from finperz_privado.plan_base pb
          where pb.plan = 'negocio' and pb.codigo = c.codigo and pb.semilla and pb.rol is not null and not pb.es_minima)
        then 'rol'
      else null
    end
  from public.cuentas c
  join public.libros l on l.id = c.libro_id
  where c.libro_id = p_libro and public.tiene_permiso(l.sujeto_id, 'ver');
$$;
revoke all on function public.proteccion_cuentas_plan(uuid) from public, anon, authenticated, service_role;
grant execute on function public.proteccion_cuentas_plan(uuid) to authenticated;

-- 8. Despachador: suma reactivar_cuenta, reservado a personas.
select finperz_privado.parchear_funcion_296('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure,
  $a$    when 'renombrar_cuenta' then
      respuesta := finperz_privado.renombrar_cuenta((p_datos->>'cuenta_id')::uuid, p_datos->>'nombre');$a$,
  $a$    when 'renombrar_cuenta' then
      respuesta := finperz_privado.renombrar_cuenta((p_datos->>'cuenta_id')::uuid, p_datos->>'nombre');
    when 'reactivar_cuenta' then respuesta := finperz_privado.reactivar_cuenta((p_datos->>'libro_id')::uuid, (p_datos->>'cuenta_id')::uuid);$a$);

drop function finperz_privado.parchear_funcion_296(regprocedure, text, text);

commit;

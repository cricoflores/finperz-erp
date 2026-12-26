-- #409 · El saldo inicial y los ajustes de «Mis finanzas» se reconocen por quién los creó, nunca por el texto del motivo.
-- Esta migración no corrige ni marca libros existentes.

-- 1. La única regla de qué asiento de una cuenta del negocio es del sistema (saldo inicial o ajuste, sin operación vinculada).
-- Los saldos iniciales anteriores a esta migración quedaron a nombre de la persona: se reconocen porque se guardaron en la misma
-- transacción que el corte de esa cuenta (los dos llevan su `now()`). Una carga a mano va siempre en una transacción propia.
create function finperz_privado.es_asiento_sistema_espejo(p_asiento public.asientos, p_negocio_id uuid, p_rol text)
returns boolean language sql stable set search_path = '' as $$
  select p_asiento.operacion_id is null and p_asiento.revierte_a is null
    and (p_asiento.actor_tipo = 'proceso' or (p_asiento.tipo = 'manual' and exists (
      select 1 from finperz_privado.aperturas_espejo ae join public.libros n on n.id = ae.negocio_libro_id
      where n.sujeto_id = p_negocio_id and n.plan = 'negocio' and ae.rol_espejo = p_rol
        and ae.personal_libro_id = p_asiento.libro_id and ae.creada_en = p_asiento.registrado_en)));
$$;
revoke all on function finperz_privado.es_asiento_sistema_espejo(public.asientos, uuid, text)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- 2. La fecha de un ajuste: la del primer asiento del sistema en esa cuenta o, si no tuvo, en la inversión del mismo negocio; sin ninguno,
-- el inicio del negocio. Nunca antes del inicio de «Mis finanzas» y, con ese mes cerrado, el primer día abierto.
create or replace function finperz_privado.fecha_ajuste_espejo(p_cuenta public.cuentas, p_rol text)
returns date language sql stable set search_path = '' as $$
  select finperz_privado.primera_fecha_abierta_personal(p_cuenta.libro_id, coalesce((
    select a.fecha from public.asientos a join public.renglones r on r.asiento_id = a.id join public.cuentas c on c.id = r.cuenta_id
      join public.cuentas p on p.id = c.padre_id
    where a.libro_id = p_cuenta.libro_id and c.negocio_id = p_cuenta.negocio_id and (c.id = p_cuenta.id or p.rol = 'inversion_negocios')
      and finperz_privado.es_asiento_sistema_espejo(a, p_cuenta.negocio_id, p.rol)
      and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)
    order by c.id = p_cuenta.id desc, a.numero limit 1),
    (select l.fecha_arranque from public.libros l where l.sujeto_id = p_cuenta.negocio_id and l.plan = 'negocio')));
$$;

-- 3. Cambios sobre las funciones vigentes.
create function finperz_privado.parchear_funcion_409(p_firma regprocedure, p_de text, p_a text)
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma);
begin
  if (length(v_def) - length(replace(v_def, p_de, ''))) <> length(p_de) then raise exception 'Falta el ancla única en %', p_firma; end if;
  execute replace(v_def, p_de, p_a);
end;
$$;

-- Los saldos iniciales nuevos ya nacen a nombre del sistema.
select finperz_privado.parchear_funcion_409('finperz_privado.asegurar_cuentas_espejo_negocio(uuid,uuid)', $q$'persona',$q$, $q$'proceso',$q$);
select finperz_privado.parchear_funcion_409('finperz_privado.descalces_del_titular(uuid)',
$q$      -- El motivo lo puede escribir cualquiera: un ajuste es del sistema, y el saldo inicial es el primer asiento de la cuenta.
      lateral (select count(*) filter (where x.inicial or x.ajuste) as iniciales,
          count(*) filter (where not (x.ajuste and x.actor_tipo = 'proceso') and not (x.inicial and (x.orden = 1 or x.actor_tipo = 'proceso'))) as a_mano
        from (select a.actor_tipo, a.motivo like 'Ajuste de %' as ajuste,
            a.motivo like any (array['Inversión inicial en %', 'Préstamo inicial a %', 'Deuda inicial con %']) as inicial,
            row_number() over (order by a.numero) as orden
          from public.asientos a$q$,
$q$      -- El motivo lo puede escribir cualquiera: lo que no creó el sistema es una carga a mano.
      lateral (select count(*) filter (where x.del_sistema) as iniciales, count(*) filter (where not x.del_sistema) as a_mano
        from (select finperz_privado.es_asiento_sistema_espejo(a, (e.cuenta).negocio_id, e.rol) as del_sistema
          from public.asientos a$q$);
drop function finperz_privado.parchear_funcion_409(regprocedure, text, text);

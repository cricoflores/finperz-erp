-- #520 · Complemento de pago de socio: disponibilidad personal en pesos en los otros dos caminos de aporte.
-- Parches aditivos por ancla única; nunca create or replace de funciones largas.

do $parche$
declare
  v_funcion regprocedure;
  v_def text;
  v_ancla text;
  v_nuevo text;
begin
  -- 1. confirmar_propuesta_personal: aporte_espejo solo desde disponibilidad personal en pesos.
  v_funcion := 'finperz_privado.confirmar_propuesta_personal(uuid,jsonb,text,text)'::regprocedure;
  v_def := pg_get_functiondef(v_funcion);
  v_ancla := E'\n    v_cuentas_espejo := finperz_privado.asegurar_cuentas_espejo_negocio(p_libro, v_negocio.id);\n';
  v_nuevo := E'\n    if v_prop.tipo_movimiento = \'aporte_espejo\'\n       and not finperz_privado.es_disponibilidad_personal_ars(v_cta_personal_id, p_libro) then\n      raise sqlstate \'FZ400\' using message = \'Elegí una cuenta personal propia en pesos (efectivo, banco o billetera disponible).\';\n    end if;\n'
    || v_ancla;
  if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
    raise exception '#520: no se encontró una única vez el ancla en %', v_funcion;
  end if;
  execute replace(v_def, v_ancla, v_nuevo);

  -- 2. registrar_operacion_vinculada: aporte solo desde disponibilidad personal en pesos.
  -- Ancla disjunta de #519 (zona de v_cta_negocio): queda en la zona de v_cta_personal.
  v_funcion := 'finperz_privado.registrar_operacion_vinculada(jsonb,text,text)'::regprocedure;
  v_def := pg_get_functiondef(v_funcion);
  v_ancla := E'\n    v_cta_ganancias := finperz_privado.cuenta_por_rol(v_personal_libro.id, \'ganancias_negocios\');\n';
  v_nuevo := E'\n    if v_tipo = \'aporte\'\n       and not finperz_privado.es_disponibilidad_personal_ars(v_cta_personal.id, v_personal_libro.id) then\n      raise sqlstate \'FZ400\' using message = \'cuenta_personal_id: elegí efectivo, banco o billetera personal en pesos.\';\n    end if;\n'
    || v_ancla;
  if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
    raise exception '#520: no se encontró una única vez el ancla en %', v_funcion;
  end if;
  execute replace(v_def, v_ancla, v_nuevo);
end;
$parche$;

-- Índice parcial: ubica los pagos de socio de un libro sin recorrer toda la auditoría del sujeto.
create index auditoria_pagos_socio_por_libro
  on public.auditoria (sujeto_id, (detalle->>'libro_id'))
  where accion = 'registrar_pago_socio';

-- Fuente única de asientos vigentes de pago de socio de un libro. Devuelve solo ids y exige permiso de ver (G5).
create function public.asientos_pago_socio(p_libro uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select distinct a.id
  from public.libros l
  join public.auditoria au
    on au.sujeto_id = l.sujeto_id
   and au.accion = 'registrar_pago_socio'
   and au.detalle->>'libro_id' = l.id::text
  join public.asientos a
    on a.id = (case when au.detalle->>'asiento_id' ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                    then (au.detalle->>'asiento_id')::uuid end)
   and a.libro_id = l.id
  where l.id = p_libro
    and public.tiene_permiso(l.sujeto_id, 'ver')
    and a.revierte_a is null
    and not exists (select 1 from public.asientos rv where rv.revierte_a = a.id)
$$;

revoke all on function public.asientos_pago_socio(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.asientos_pago_socio(uuid) to authenticated;

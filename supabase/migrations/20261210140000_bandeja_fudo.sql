-- Las reglas anteriores siguen buscando en el concepto completo. Las de la bandeja
-- de Fudo solo miran el campo que eligió la persona.
alter table public.reglas add column campo text not null default 'concepto'
  check (campo in ('concepto', 'proveedor', 'comentario'));

drop index public.reglas_patron_vigente;
create unique index reglas_patron_vigente on public.reglas (libro_id, campo, patron) where activa;

create function finperz_privado.coincide_regla(
  p_campo text, p_patron text, p_concepto text, p_detalle jsonb
)
returns boolean language sql immutable set search_path = '' as $$
  select case p_campo
    when 'concepto' then position(p_patron in lower(p_concepto)) > 0
    when 'proveedor' then p_patron = lower(btrim(p_detalle->>'proveedor'))
    when 'comentario' then position(p_patron in lower(p_detalle->>'comentario')) > 0
    else false
  end
$$;

revoke execute on function finperz_privado.coincide_regla(text, text, text, jsonb) from public;

create function finperz_privado.revisar_propuesta_bandeja(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_propuesta public.propuestas;
  v_libro public.libros;
  v_cuenta uuid := (p_datos->>'contrapartida_id')::uuid;
  v_campo text := p_datos->>'campo_regla_fudo';
  v_patron text := lower(btrim(p_datos->>'ensenar_regla'));
  v_regla uuid;
  v_respuesta jsonb;
begin
  select p.* into v_propuesta from public.propuestas p
    where p.id = (p_datos->>'propuesta_id')::uuid and exists (
      select 1 from public.libros l where l.id = p.libro_id and public.tiene_permiso(l.sujeto_id, 'ver')
    ) for update;
  if not found then raise no_data_found; end if;
  select * into strict v_libro from public.libros where id = v_propuesta.libro_id;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  perform finperz_privado.exigir_periodo_abierto(v_libro.id, v_propuesta.fecha);

  if (select actor_tipo from finperz_privado.contexto_actor()) is distinct from 'persona' then
    raise insufficient_privilege using constraint = 'reglas_aprobadas_por_persona',
      message = 'Solo una persona puede corregir y confirmar una propuesta de la bandeja.';
  end if;
  if v_propuesta.descartada then
    raise sqlstate 'FZ409' using message = 'La propuesta ya fue descartada.';
  end if;
  if v_campo is not null and (
    v_campo not in ('proveedor', 'comentario')
    or v_propuesta.fudo_tipo is null or v_propuesta.fudo_tipo not in ('gasto', 'movimiento_caja')
    or v_patron is null or length(v_patron) not between 2 and 120
    or finperz_privado.coincide_regla(v_campo, v_patron, v_propuesta.concepto, v_propuesta.fudo_detalle) is not true
  ) then
    raise sqlstate 'FZ400' using message = 'La regla tiene que coincidir con el proveedor o el comentario del renglón.';
  end if;

  v_respuesta := finperz_privado.corregir_propuesta(
    v_propuesta.id, v_cuenta, case when v_campo is null then v_patron end
  );
  if v_campo is not null then
    update public.reglas set activa = false
      where libro_id = v_libro.id and campo = v_campo and patron = v_patron and activa;
    insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por)
      values (v_libro.id, v_campo, v_patron, v_cuenta, auth.uid()) returning id into v_regla;
    perform finperz_privado.auditar(v_libro.sujeto_id, 'ensenar_regla_fudo', jsonb_build_object(
      'propuesta_id', v_propuesta.id, 'regla_id', v_regla, 'campo', v_campo, 'patron', v_patron,
      'contrapartida_id', v_cuenta));
    v_respuesta := v_respuesta || jsonb_build_object('regla_id', v_regla);
  end if;

  if (p_datos->>'confirmar')::boolean is true then
    perform finperz_privado.confirmar_propuestas(v_libro.id, jsonb_build_array(v_propuesta.id));
  end if;
  return v_respuesta;
end
$$;

revoke execute on function finperz_privado.revisar_propuesta_bandeja(jsonb) from public;

-- Cambios puntuales sobre funciones compartidas. Si una migración anterior cambia
-- alguno de estos fragmentos, esta migración debe adaptarse y no aplicarse a medias.
do $migracion$
declare
  v_funcion regprocedure;
  v_def text;
  v_anterior text;
  v_nuevo text;
begin
  for v_funcion, v_anterior, v_nuevo in values
    ('finperz_privado.importar_csv(uuid,jsonb)'::regprocedure,
      'and position(r.patron in lower(v_fila.concepto)) > 0',
      'and r.campo = ''concepto'' and position(r.patron in lower(v_fila.concepto)) > 0'),
    ('finperz_privado.importar_fudo(uuid,jsonb)'::regprocedure,
      'and position(r.patron in lower(v_fila.concepto)) > 0',
      'and finperz_privado.coincide_regla(r.campo, r.patron, v_fila.concepto, v_fila.detalle)'),
    ('finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean)'::regprocedure,
      'where libro_id = v_libro.id and patron = v_patron and activa',
      'where libro_id = v_libro.id and campo = ''concepto'' and patron = v_patron and activa'),
    ('finperz_privado.verificar_regla()'::regprocedure,
      'if tg_op = ''UPDATE'' and old.activa and not new.activa',
      'if tg_op = ''UPDATE'' and old.activa and not new.activa and new.campo = old.campo'),
    ('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure,
      '  if v_pedido.respuesta is not null then',
      $repetido$  if v_pedido.respuesta is not null then
    if p_operacion = 'corregir_propuesta'
       and (p_datos ? 'campo_regla_fudo' or (p_datos->>'confirmar')::boolean is true) then
      select l.* into v_libro from public.propuestas p join public.libros l on l.id = p.libro_id
        where p.id = (p_datos->>'propuesta_id')::uuid and public.tiene_permiso(l.sujeto_id, 'ver');
      if not found then raise no_data_found; end if;
      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
    end if;$repetido$),
    ('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure,
      $anterior$    when 'corregir_propuesta' then
      respuesta := finperz_privado.corregir_propuesta(
        (p_datos->>'propuesta_id')::uuid,
        nullif(p_datos->>'contrapartida_id', '')::uuid,
        p_datos->>'ensenar_regla',
        nullif(p_datos->>'cliente_cuenta_id', '')::uuid,
        case when coalesce(p_datos->>'costo_centavos', '') ~ '^[0-9]{1,18}$' then (p_datos->>'costo_centavos')::bigint else null end,
        coalesce((p_datos->>'aprobar_revision_propina')::boolean, false)
      );$anterior$,
      $nuevo$    when 'corregir_propuesta' then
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
      end if;$nuevo$)
  loop
    v_def := pg_get_functiondef(v_funcion);
    if (length(v_def) - length(replace(v_def, v_anterior, ''))) <> length(v_anterior) then
      raise exception 'No se encontró el cambio esperado para %', v_funcion;
    end if;
    execute replace(v_def, v_anterior, v_nuevo);
  end loop;
end
$migracion$;

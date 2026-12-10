-- R1-C2 (#116): las reglas de caja de la Bandeja guardan el sentido (entrada o salida) de la
-- propuesta que las enseñó y no se aplican al sentido contrario. Criterio del Experto Contable
-- y decisiones de Cristian en #116:
--   * proveedor y comentario: sentido obligatorio, tomado de propuestas.sentido (nunca del importe);
--   * concepto: sentido vacío, vale para los dos sentidos (no cambia lo que hoy proponen CSV y bancos);
--   * pueden convivir dos reglas del mismo campo y patrón, una por sentido;
--   * no se separa gasto de movimiento de caja.
alter table public.reglas add column sentido text check (sentido in ('entrada', 'salida'));

drop index public.reglas_patron_vigente;
create unique index reglas_patron_vigente on public.reglas (libro_id, campo, patron, coalesce(sentido, '')) where activa;

-- Completa el sentido de las reglas de proveedor y comentario que ya existen con el de la propuesta
-- que las enseñó, según la auditoría ensenar_regla_fudo. La que no tenga ese dato se desactiva:
-- no se adivina. Queda como función para poder probarla; solo la usa esta migración.
create function finperz_privado.completar_sentido_reglas()
returns void language plpgsql set search_path = '' as $$
begin
  update public.reglas r set sentido = p.sentido
    from public.auditoria a
      join public.propuestas p on p.id = (a.detalle->>'propuesta_id')::uuid
    where r.campo in ('proveedor', 'comentario') and r.sentido is null
      and a.accion = 'ensenar_regla_fudo' and a.detalle->>'regla_id' = r.id::text;
  update public.reglas set activa = false
    where campo in ('proveedor', 'comentario') and sentido is null and activa;
end
$$;

revoke execute on function finperz_privado.completar_sentido_reglas() from public;

-- Completar el sentido cambia reglas aprobadas: solo acá, con la protección apagada dentro de la migración.
alter table public.reglas disable trigger reglas_aprobadas_inmutables;
select finperz_privado.completar_sentido_reglas();
alter table public.reglas enable trigger reglas_aprobadas_inmutables;

alter table public.reglas add constraint reglas_sentido check (
  case when campo = 'concepto' then sentido is null else sentido is not null or not activa end
);

-- Cambios puntuales sobre funciones compartidas, con el mismo control que 20261210140000_bandeja_fudo.sql.
do $migracion$
declare
  v_funcion regprocedure;
  v_def text;
  v_anterior text;
  v_nuevo text;
begin
  for v_funcion, v_anterior, v_nuevo in values
    ('finperz_privado.importar_fudo(uuid,jsonb)'::regprocedure,
      'where r.libro_id = p_libro and r.activa and finperz_privado.coincide_regla(r.campo, r.patron, v_fila.concepto, v_fila.detalle)',
      'where r.libro_id = p_libro and r.activa and finperz_privado.coincide_regla(r.campo, r.patron, v_fila.concepto, v_fila.detalle)
            and (r.sentido is null or r.sentido = v_fila.sentido)'),
    ('finperz_privado.revisar_propuesta_bandeja(jsonb)'::regprocedure,
      'where libro_id = v_libro.id and campo = v_campo and patron = v_patron and activa;',
      'where libro_id = v_libro.id and campo = v_campo and patron = v_patron and sentido = v_propuesta.sentido and activa;'),
    ('finperz_privado.revisar_propuesta_bandeja(jsonb)'::regprocedure,
      $anterior$insert into public.reglas (libro_id, campo, patron, contrapartida_id, aprobada_por)
      values (v_libro.id, v_campo, v_patron, v_cuenta, auth.uid())$anterior$,
      $nuevo$insert into public.reglas (libro_id, campo, sentido, patron, contrapartida_id, aprobada_por)
      values (v_libro.id, v_campo, v_propuesta.sentido, v_patron, v_cuenta, auth.uid())$nuevo$),
    ('finperz_privado.revisar_propuesta_bandeja(jsonb)'::regprocedure,
      $anterior$'campo', v_campo, 'patron', v_patron,$anterior$,
      $nuevo$'campo', v_campo, 'sentido', v_propuesta.sentido, 'patron', v_patron,$nuevo$),
    -- G8: la IA solo confirma una propuesta si la regla que cita es del mismo sentido (o de concepto,
    -- que vale para los dos). Cubre las propuestas pendientes de antes de esta migración.
    ('finperz_privado.exigir_regla_aprobada(public.propuestas)'::regprocedure,
      'and r.contrapartida_id = p_propuesta.contrapartida_id',
      'and r.contrapartida_id = p_propuesta.contrapartida_id
      and (r.sentido is null or r.sentido = p_propuesta.sentido)'),
    ('finperz_privado.verificar_regla()'::regprocedure,
      'and new.campo = old.campo',
      'and new.campo = old.campo and new.sentido is not distinct from old.sentido')
  loop
    v_def := pg_get_functiondef(v_funcion);
    if (length(v_def) - length(replace(v_def, v_anterior, ''))) <> length(v_anterior) then
      raise exception 'No se encontró el cambio esperado para %', v_funcion;
    end if;
    execute replace(v_def, v_anterior, v_nuevo);
  end loop;
end
$migracion$;

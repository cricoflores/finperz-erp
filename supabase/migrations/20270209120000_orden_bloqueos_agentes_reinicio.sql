-- #497 (458-B2a) · Orden único de bloqueo entre los permisos de los agentes y empezar de cero:
-- libros → membresias → agentes → permisos_agente. Antes, otorgar o revocar un permiso y reiniciar la empresa a la vez podían trabarse
-- entre sí. Quien esperó vuelve a mirar todo con el libro ya bloqueado: si la empresa se archivó, el pedido se rechaza.
-- Además, la consulta previa cuenta también los arqueos, las cuentas propias, las sucursales y turnos, y los agentes.
do $parche$
declare
  v_firma text;
  v_de text;
  v_a text;
  v_def text;
begin
  for v_firma, v_de, v_a in values
    ('public.otorgar_permiso_agente(uuid,uuid,uuid,text)', 'where id = p_libro and public.tiene_permiso(sujeto_id, ''ver'');
  if not found then raise no_data_found; end if;
', 'where id = p_libro and public.tiene_permiso(sujeto_id, ''ver'') for key share;
  if not found then raise no_data_found; end if;
  -- Orden único: libro, membresía, agente y permiso. Se mira de nuevo quién es dueño con el libro ya bloqueado.
'),
    ('public.otorgar_permiso_agente(uuid,uuid,uuid,text)', 'where id = p_agente and sujeto_id = v_libro.sujeto_id for share;',
      'where id = p_agente and sujeto_id = v_libro.sujeto_id;'),
    ('public.otorgar_permiso_agente(uuid,uuid,uuid,text)', '  if v_agente.baja_en is not null then
    raise sqlstate ''FZ409'' using constraint = ''agente_dado_de_baja'', message = ''El agente está dado de baja.'';
  end if;
', ''),
    ('public.otorgar_permiso_agente(uuid,uuid,uuid,text)', '  if exists (
    select 1 from public.permisos_agente
', '  select * into strict v_agente from public.agentes where id = p_agente for share;
  if v_agente.baja_en is not null then
    raise sqlstate ''FZ409'' using constraint = ''agente_dado_de_baja'', message = ''El agente está dado de baja.'';
  end if;
  if exists (
    select 1 from public.permisos_agente
'),
    ('public.revocar_permiso_agente(uuid,uuid)', '-- Mismo orden de bloqueo que la confirmación: primero el permiso, después el libro.',
      '-- Orden único: primero el libro, después el permiso. Lo que se lee antes solo sirve para saber qué libro es y quién puede bloquearlo.'),
    ('public.revocar_permiso_agente(uuid,uuid)', 'public.tiene_permiso(p.sujeto_id, ''ver'') for update;', 'public.tiene_permiso(p.sujeto_id, ''ver'');'),
    ('public.revocar_permiso_agente(uuid,uuid)', '  perform 1 from public.libros where id = v_permiso.libro_id for no key update;
', '  perform 1 from public.libros where id = v_permiso.libro_id for update;
  if not public.tiene_permiso(v_permiso.sujeto_id, ''ver'') then raise no_data_found; end if;
  perform finperz_privado.exigir_dueno_permiso(v_permiso.sujeto_id);
  select * into strict v_permiso from public.permisos_agente where id = p_permiso for update;
'),
    ('finperz_privado.exigir_permiso_resumen_agente(uuid)', 'from public.libros where id = p_libro;', 'from public.libros where id = p_libro for key share;'),
    ('finperz_privado.reiniciar_empresa(jsonb)', '  perform 1 from public.agentes where sujeto_id = v_sujeto order by id for update;
', '  perform 1 from public.agentes where sujeto_id = v_sujeto order by id for update;
  perform 1 from public.permisos_agente where sujeto_id = v_sujeto order by id for update;
'),
    ('public.previsualizar_reinicio_empresa(uuid)', '      ''credenciales'', (', '      ''arqueos'', (select count(*) from public.arqueos_caja where libro_id = any(l.ids)),
      ''cuentas_propias'', (select count(*) from public.cuentas where libro_id = any(l.ids) and not es_base),
      ''sucursales_turnos'', (select count(*) from public.sucursales where libro_id = any(l.ids))
        + (select count(*) from public.turnos where libro_id = any(l.ids)),
      ''agentes'', (select count(*) from public.agentes where sujeto_id = p_sujeto and baja_en is null),
      ''credenciales'', (')
  loop
    v_def := pg_get_functiondef(v_firma::regprocedure);
    if array_length(string_to_array(v_def, v_de), 1) is distinct from 2 then
      raise exception '#497: % no tiene el texto esperado', v_firma;
    end if;
    execute replace(v_def, v_de, v_a);
  end loop;
end;
$parche$;

-- #480 (458-B1b) · Empezar de cero «Solo los movimientos»: la empresa se archiva y nace otra con la misma configuración, sin asientos.
-- Sigue apagado por la misma bandera. No se copia ni se borra ningún movimiento.

alter table public.sujetos add column reemplazado_por uuid references public.sujetos (id),
  add constraint sujetos_reemplazo_distinto check (reemplazado_por is distinct from id);
create unique index sujetos_reemplazado_por_unico on public.sujetos (reemplazado_por) where reemplazado_por is not null;

alter table finperz_privado.reinicios_empresa drop constraint reinicios_empresa_modo_valido,
  add constraint reinicios_empresa_modo_valido check (modo in ('todo', 'movimientos')),
  add column sujeto_nuevo_id uuid unique references public.sujetos (id),
  add column libro_nuevo_id uuid unique references public.libros (id),
  add constraint reinicios_empresa_nueva check ((modo = 'todo' and sujeto_nuevo_id is null and libro_nuevo_id is null)
    or (modo = 'movimientos' and sujeto_nuevo_id is not null and libro_nuevo_id is not null));

-- Verdadero solo para el libro que nace en este mismo reinicio y solo dentro de su transacción.
create function finperz_privado.reinicio_clonando(p_libro uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from finperz_privado.reinicios_empresa
    where libro_nuevo_id = p_libro and transaccion = pg_current_xact_id());
$$;

-- El id que le toca en el libro nuevo a una fila del viejo: siempre el mismo, así ninguna referencia necesita un mapa aparte.
create function finperz_privado.id_clonado(p_id uuid, p_libro_nuevo uuid) returns uuid
language sql immutable strict set search_path = '' as $$
  select overlay(overlay(md5(p_libro_nuevo::text || p_id::text) placing '4' from 13 for 1) placing '8' from 17 for 1)::uuid;
$$;

-- Los retiros provisorios que quedaron archivados al constituir una sociedad no pueden existir en un libro de sociedad.
create function finperz_privado.cuenta_pasa_al_reinicio(p_cuenta public.cuentas) returns boolean
language sql stable set search_path = '' as $$
  select finperz_privado.libro_con_retiros_particulares(p_cuenta.libro_id) or not exists (select 1 from finperz_privado.plan_base pb
    where pb.plan = 'negocio' and pb.rol = 'cuentas_particulares' and (p_cuenta.codigo = pb.codigo or starts_with(p_cuenta.codigo, pb.codigo || '.')));
$$;

-- La cuenta de la empresa archivada que en la nueva sigue sirviendo de destino: no quedó como grupo, ni en otra moneda, ni es de stock.
-- Es el criterio de cuenta_para_propuestas sin mirar si está activa: nace activa y se desactiva al final.
create function finperz_privado.cuenta_sirve_en_reinicio(p_cuenta uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.cuentas c join public.libros l on l.id = c.libro_id
    where c.id = p_cuenta and c.imputable and c.moneda = l.moneda_base and finperz_privado.cuenta_pasa_al_reinicio(c))
    and not finperz_privado.es_cuenta_stock(p_cuenta);
$$;

-- Lo que no pasa a la empresa nueva o queda ahí sin cuenta, con nombre, para mostrarlo antes de confirmar.
create function finperz_privado.por_completar_en_reinicio(p_sujeto uuid, p_libro uuid) returns jsonb
language sql stable set search_path = '' as $$
  with lista (grupo, nombre) as (
    select 'medios_pago', nombre from public.medios_pago where libro_id = p_libro
      and (estado = 'pendiente' or (cuenta_id is not null and not finperz_privado.cuenta_sirve_en_reinicio(cuenta_id)))
    union all select 'billeteras', nombre from public.billeteras_mp where libro_id = p_libro
      and not (finperz_privado.cuenta_sirve_en_reinicio(cuenta_acreditar_id) and finperz_privado.cuenta_sirve_en_reinicio(cuenta_disponible_id))
    union all select 'compra_habitual', nombre from public.terceros where libro_id = p_libro
      and cuenta_compra_habitual_id is not null and not finperz_privado.cuenta_sirve_en_reinicio(cuenta_compra_habitual_id)
    union all select 'uso_mixto', u.nombre from public.cuentas_uso_mixto u left join public.cuentas c on c.id = u.cuenta_id
      where u.sujeto_id = p_sujeto and c.imputable is not true
    union all select case when r.activa then 'reglas_sin_destino' else 'reglas_desactivadas' end, r.patron
      from public.reglas r join public.cuentas c on c.id = r.contrapartida_id
      where r.libro_id = p_libro and not (r.activa and finperz_privado.cuenta_pasa_al_reinicio(c) and not finperz_privado.es_cuenta_stock(c.id))
    union all select 'cuentas_provisorias', c.codigo || ' ' || c.nombre from public.cuentas c
      where c.libro_id = p_libro and not finperz_privado.cuenta_pasa_al_reinicio(c))
  select jsonb_object_agg(g.grupo, (select jsonb_build_object('cantidad', count(*), 'nombres', coalesce(jsonb_agg(l.nombre order by l.nombre), '[]'))
    from lista l where l.grupo = g.grupo))
  from unnest(array['medios_pago', 'billeteras', 'compra_habitual', 'uso_mixto', 'reglas_sin_destino', 'reglas_desactivadas', 'cuentas_provisorias']) g (grupo);
$$;

-- Copia la configuración de un libro a otro recién nacido. Los movimientos, los saldos y los cierres no se copian.
create function finperz_privado.clonar_configuracion(p_sujeto uuid, p_libro uuid, p_sujeto_nuevo uuid, p_libro_nuevo uuid) returns void
language plpgsql set search_path = '' as $$
declare
  v_nuevo public.libros;
  v_con_uso text[];
  v_cuenta uuid;
begin
  select * into strict v_nuevo from public.libros where id = p_libro_nuevo;

  insert into public.beneficiarios_retiros (id, sujeto_id, orden, nombre)
  select finperz_privado.id_clonado(id, p_libro_nuevo), p_sujeto_nuevo, orden, nombre
    from public.beneficiarios_retiros where sujeto_id = p_sujeto;

  -- Un medio o una billetera puede seguir apuntando a una cuenta que se desactivó después. Nace activa y se desactiva al final.
  -- Solo cuentan los que se van a copiar con esa cuenta: los demás quedan para elegir de nuevo.
  select coalesce(array_agg(distinct c.codigo), '{}') into v_con_uso from (
    select cuenta_id from public.medios_pago where libro_id = p_libro and finperz_privado.cuenta_sirve_en_reinicio(cuenta_id)
    union select unnest(array[cuenta_acreditar_id, cuenta_disponible_id]) from public.billeteras_mp where libro_id = p_libro
      and finperz_privado.cuenta_sirve_en_reinicio(cuenta_disponible_id) and finperz_privado.cuenta_sirve_en_reinicio(cuenta_acreditar_id)) u
    join public.cuentas usada on usada.id = u.cuenta_id
    join public.cuentas c on c.libro_id = p_libro and not c.activa
      and (usada.codigo = c.codigo or starts_with(usada.codigo, c.codigo || '.'));

  -- De arriba hacia abajo. Una cuenta con subcuentas nace con moneda, como al crearla, y la pierde con su primera subcuenta.
  -- Lo que cuelga de una cuenta en dólares del plan nace en dólares, porque así se agrupa, y después toma la moneda que tenía.
  -- La subcuenta original de un socio va antes que las adicionales: la base la exige.
  insert into public.cuentas (id, libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa, socio_id, tipo_cuenta, beneficiario_retiro_id)
  select finperz_privado.id_clonado(c.id, p_libro_nuevo), p_libro_nuevo, finperz_privado.id_clonado(c.padre_id, p_libro_nuevo),
      c.codigo, c.nombre, c.tipo, c.naturaleza,
      case when c.padre_id is not null then coalesce((select pb.moneda from finperz_privado.plan_base pb where pb.plan = v_nuevo.plan
        and pb.moneda <> v_nuevo.moneda_base and (pb.codigo = c.codigo or starts_with(c.codigo, pb.codigo || '.'))), c.moneda, v_nuevo.moneda_base) end,
      c.activa or c.codigo = any(v_con_uso), c.socio_id, c.tipo_cuenta, finperz_privado.id_clonado(c.beneficiario_retiro_id, p_libro_nuevo)
    from public.cuentas c left join public.socios s on s.id = c.socio_id
    where c.libro_id = p_libro and finperz_privado.cuenta_pasa_al_reinicio(c)
    order by cardinality(string_to_array(c.codigo, '.')),
      s.id is not null and c.codigo <> c.codigo_padre || '.' || lpad((49 + s.orden)::text, 2, '0'), c.codigo;
  -- Al nacer, la base le pone a cada cuenta el renglón del resultado de su rubro: un gasto comercial tiene otro.
  update public.cuentas n set tipo_gasto = c.tipo_gasto, moneda = c.moneda, renglon_resultado = c.renglon_resultado from public.cuentas c
    where c.libro_id = p_libro and n.id = finperz_privado.id_clonado(c.id, p_libro_nuevo)
      and (n.tipo_gasto, n.moneda, n.renglon_resultado) is distinct from (c.tipo_gasto, c.moneda, c.renglon_resultado);

  -- El par general ya nació con sus cuentas: solo recupera su fecha.
  insert into public.pares_stock (libro_id, cuenta_compras_id, cuenta_stock_id, creado_en)
  select p_libro_nuevo, finperz_privado.id_clonado(cuenta_compras_id, p_libro_nuevo), finperz_privado.id_clonado(cuenta_stock_id, p_libro_nuevo), creado_en
    from public.pares_stock where libro_id = p_libro
  on conflict (cuenta_compras_id) do update set creado_en = excluded.creado_en;

  -- La ficha ya nació con su cuenta corriente, con el nombre y el estado de la cuenta.
  update public.terceros n set contacto = t.contacto, cuit = t.cuit, creada_en = t.creada_en,
      cuenta_compra_habitual_id = case when finperz_privado.cuenta_sirve_en_reinicio(t.cuenta_compra_habitual_id)
        then finperz_privado.id_clonado(t.cuenta_compra_habitual_id, p_libro_nuevo) end
    from public.terceros t where t.libro_id = p_libro and n.cuenta_id = finperz_privado.id_clonado(t.cuenta_id, p_libro_nuevo);

  insert into public.cuentas_uso_mixto (sujeto_id, orden, tipo, nombre, cuenta_id)
  select p_sujeto_nuevo, u.orden, u.tipo, u.nombre, c.id from public.cuentas_uso_mixto u
    left join public.cuentas c on c.id = finperz_privado.id_clonado(u.cuenta_id, p_libro_nuevo) and c.imputable
    where u.sujeto_id = p_sujeto;
  insert into public.estructuras_negocio (sujeto_id, cuestionario_id, negocio_configurado, estructura)
  select p_sujeto_nuevo, cuestionario_id, negocio_configurado, estructura from public.estructuras_negocio where sujeto_id = p_sujeto;

  insert into public.sucursales (id, libro_id, nombre, orden, activa, creada_en)
  select finperz_privado.id_clonado(id, p_libro_nuevo), p_libro_nuevo, nombre, orden, activa, creada_en
    from public.sucursales where libro_id = p_libro;
  insert into public.turnos (id, libro_id, nombre, hora_desde, hora_hasta, orden, activa, creado_en)
  select finperz_privado.id_clonado(id, p_libro_nuevo), p_libro_nuevo, nombre, hora_desde, hora_hasta, orden, activa, creado_en
    from public.turnos where libro_id = p_libro;
  insert into public.mapeo_cajas_fudo (libro_id, caja_fudo, sucursal_id, turno_id)
  select p_libro_nuevo, caja_fudo, finperz_privado.id_clonado(sucursal_id, p_libro_nuevo), finperz_privado.id_clonado(turno_id, p_libro_nuevo)
    from public.mapeo_cajas_fudo where libro_id = p_libro;

  -- Un medio cuya cuenta ya no recibe movimientos queda pendiente de elegir otra: la base no acepta ese destino.
  insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal, actualizado_por)
  select p_libro_nuevo, m.nombre, case when v.sirve then m.tipo_destino end,
      case when v.sirve then finperz_privado.id_clonado(m.cuenta_id, p_libro_nuevo) end, case when v.sirve then m.canal end, m.actualizado_por
    from public.medios_pago m cross join lateral (select m.cuenta_id is null
      or finperz_privado.cuenta_sirve_en_reinicio(m.cuenta_id) as sirve) v
    where m.libro_id = p_libro;
  -- Una billetera no puede existir sin sus dos cuentas: si una ya no sirve, no se copia y la consulta previa lo avisa.
  insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id, alias_propios, actualizada_en, actualizada_por)
  select p_libro_nuevo, nombre, finperz_privado.id_clonado(cuenta_acreditar_id, p_libro_nuevo),
      finperz_privado.id_clonado(cuenta_disponible_id, p_libro_nuevo), alias_propios, actualizada_en, actualizada_por
    from public.billeteras_mp where libro_id = p_libro
      and finperz_privado.cuenta_sirve_en_reinicio(cuenta_acreditar_id) and finperz_privado.cuenta_sirve_en_reinicio(cuenta_disponible_id);
  insert into public.mapas_cobro (libro_id, caminos) select p_libro_nuevo, caminos from public.mapas_cobro where libro_id = p_libro;
  insert into public.mapas_cobro_nodos (libro_id, canal, orden, nombre, cuenta_id, codigo_sin_resolver)
  select p_libro_nuevo, canal, orden, nombre, finperz_privado.id_clonado(cuenta_id, p_libro_nuevo), codigo_sin_resolver
    from public.mapas_cobro_nodos where libro_id = p_libro;
  insert into public.cuentas_qr_ambiguas (libro_id, cuenta_id, codigo_anterior, registrada_en)
  select p_libro_nuevo, finperz_privado.id_clonado(cuenta_id, p_libro_nuevo), codigo_anterior, registrada_en
    from public.cuentas_qr_ambiguas where libro_id = p_libro;

  insert into public.productos (id, libro_id, codigo_fudo, nombre, categoria, subcategoria, tipo, unidad, activo, costo_de_componentes, sugiere_combo_fudo)
  select finperz_privado.id_clonado(id, p_libro_nuevo), p_libro_nuevo, codigo_fudo, nombre, categoria, subcategoria, tipo, unidad, activo,
      costo_de_componentes, sugiere_combo_fudo from public.productos where libro_id = p_libro;
  insert into public.costos_producto (libro_id, producto_id, vigente_desde, costo_centavos, origen)
  select p_libro_nuevo, finperz_privado.id_clonado(producto_id, p_libro_nuevo), vigente_desde, costo_centavos, origen
    from public.costos_producto where libro_id = p_libro;
  insert into public.productos_equivalencias (libro_id, fuente, nombre, producto_id, producto_propuesto_id)
  select p_libro_nuevo, fuente, nombre, finperz_privado.id_clonado(producto_id, p_libro_nuevo), finperz_privado.id_clonado(producto_propuesto_id, p_libro_nuevo)
    from public.productos_equivalencias where libro_id = p_libro;

  insert into public.reglas (libro_id, patron, campo, sentido, contrapartida_id, aprobada_por, aprobada_en)
  select p_libro_nuevo, r.patron, r.campo, r.sentido, c.id, r.aprobada_por, r.aprobada_en
    from public.reglas r join public.cuentas c on c.id = finperz_privado.id_clonado(r.contrapartida_id, p_libro_nuevo)
    -- Una regla que quedó apuntando a una cuenta de stock ya no se aplica, y la base no la acepta de nuevo.
    where r.libro_id = p_libro and r.activa and not finperz_privado.es_cuenta_stock(c.id);

  insert into public.tableros_inicio (usuario_id, libro_id, bloques, actualizado_en)
  select t.usuario_id, p_libro_nuevo, t.bloques, t.actualizado_en from public.tableros_inicio t
    join public.membresias m on m.usuario_id = t.usuario_id and m.sujeto_id = p_sujeto_nuevo where t.libro_id = p_libro;
  insert into public.menu_empresa (libro_id, items_ocultos, actualizado_por, actualizado_en)
  select p_libro_nuevo, items_ocultos, actualizado_por, actualizado_en from public.menu_empresa where libro_id = p_libro;

  -- De abajo hacia arriba y de a una: un grupo no se desactiva con cuentas activas adentro.
  for v_cuenta in select id from public.cuentas where libro_id = p_libro_nuevo and activa and codigo = any(v_con_uso)
    order by cardinality(string_to_array(codigo, '.')) desc, codigo desc
  loop
    update public.cuentas set activa = false where id = v_cuenta and activa;
  end loop;
end;
$$;

-- Se ajustan las funciones vigentes por texto exacto: si alguna cambió, la migración frena en lugar de pisarla.
do $parche$
declare
  v_firma text;
  v_de text;
  v_a text;
  v_def text;
begin
  for v_firma, v_de, v_a in values
    ('finperz_privado.verificar_regla()', 'or new.aprobada_por is distinct from auth.uid()',
      'or (new.aprobada_por is distinct from auth.uid() and not finperz_privado.reinicio_clonando(new.libro_id))'),
    ('finperz_privado.rechazar_repeticion_archivada(jsonb,jsonb)', 'union select libro_id from public.importaciones join ids using (id)',
      'union select libro_id from public.importaciones join ids using (id)
      union select libro_id from public.terceros join ids using (id) union select libro_id from public.conteos_stock join ids using (id)'),
    ('finperz_privado.reiniciar_empresa(jsonb)', '  v_detalle jsonb;
', '  v_detalle jsonb;
  v_modo text := p_datos->>''modo'';
  v_sujeto_nuevo uuid;
  v_libro public.libros;
  v_libro_nuevo uuid;
'),
    ('finperz_privado.reiniciar_empresa(jsonb)', 'if p_datos->>''modo'' is distinct from ''todo'' then
    raise sqlstate ''FZ400'' using message = ''modo: por ahora solo se puede empezar de cero con todo.'';',
      'if (v_modo in (''todo'', ''movimientos'')) is not true then
    raise sqlstate ''FZ400'' using message = ''modo: elegí «todo» o «movimientos».'';'),
    ('finperz_privado.reiniciar_empresa(jsonb)', '''modo'', ''todo'',', '''modo'', v_modo,'),
    -- La empresa nueva nace antes de archivar la vieja: el contribuyente nunca queda sin una empresa activa.
    ('finperz_privado.reiniciar_empresa(jsonb)', 'update public.sujetos set archivado_en = now() where id = v_sujeto;',
      'if v_modo = ''movimientos'' then
    insert into public.sujetos (nombre, tipo, cuit, clase, contribuyente_id, titular_id, tipo_negocio)
      select nombre, tipo, cuit, clase, contribuyente_id, titular_id, tipo_negocio from public.sujetos where id = v_sujeto
      returning id into v_sujeto_nuevo;
    -- Un cambio de permisos en curso termina antes: la copia, en otra sentencia, ya lee lo que quedó.
    perform 1 from public.membresias where sujeto_id = v_sujeto order by usuario_id for update;
    insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
      select v_sujeto_nuevo, usuario_id, rol, permisos, especialidad from public.membresias where sujeto_id = v_sujeto;
    select * into strict v_libro from public.libros where sujeto_id = v_sujeto;
    insert into public.libros (sujeto_id, nombre, moneda_base, plan, fecha_arranque, llave_ia, tolerancia_desvio_mp_centavos, propinas_estado,
        propinas_origen, propinas_por, propinas_en, propinas_detalle, mp_destino, sin_inscripcion_previa)
      values (v_sujeto_nuevo, v_libro.nombre, v_libro.moneda_base, v_libro.plan, finperz_privado.hoy_en_argentina(), v_libro.llave_ia,
        v_libro.tolerancia_desvio_mp_centavos, v_libro.propinas_estado, v_libro.propinas_origen, v_libro.propinas_por, v_libro.propinas_en,
        v_libro.propinas_detalle, v_libro.mp_destino, v_libro.sin_inscripcion_previa)
      returning id into v_libro_nuevo;
  end if;
  update public.sujetos set archivado_en = now(), reemplazado_por = v_sujeto_nuevo where id = v_sujeto;'),
    ('finperz_privado.reiniciar_empresa(jsonb)', '(sujeto_id, usuario_id, modo, asientos)', '(sujeto_id, usuario_id, modo, sujeto_nuevo_id, libro_nuevo_id, asientos)'),
    ('finperz_privado.reiniciar_empresa(jsonb)', 'values (v_sujeto, auth.uid(), ''todo'', array(select jsonb_array_elements_text(v_revision->''asientos'')::uuid));',
      'values (v_sujeto, auth.uid(), v_modo, v_sujeto_nuevo, v_libro_nuevo, array(select jsonb_array_elements_text(v_revision->''asientos'')::uuid));
  if v_modo = ''movimientos'' then
    perform finperz_privado.clonar_configuracion(v_sujeto, v_libro.id, v_sujeto_nuevo, v_libro_nuevo);
  end if;'),
    ('finperz_privado.reiniciar_empresa(jsonb)', '  -- La introducción de esta empresa vuelve a empezar',
      '  if v_modo = ''movimientos'' then
    -- La introducción sigue siendo la misma, ahora de la empresa nueva.
    update public.cuestionarios set sujeto_id = v_sujeto_nuevo, actualizado_en = now() where sujeto_id = v_sujeto;
    perform finperz_privado.auditar(v_sujeto_nuevo, ''reiniciar_empresa'',
      jsonb_build_object(''modo'', v_modo, ''sujeto_anterior_id'', v_sujeto, ''libro_nuevo_id'', v_libro_nuevo));
    return v_detalle || jsonb_build_object(''sujeto_nuevo_id'', v_sujeto_nuevo, ''libro_nuevo_id'', v_libro_nuevo);
  end if;
  -- La introducción de esta empresa vuelve a empezar'),
    ('finperz_privado.reiniciar_empresa(jsonb)', 'sujeto_id is null and introduccion_confirmada_en is not null);',
      'sujeto_id is null and introduccion_confirmada_en is not null
      and not exists (select 1 from public.membresias m join public.sujetos s on s.id = m.sujeto_id
        where m.usuario_id = auth.uid() and s.clase = ''negocio'' and s.archivado_en is null));'),
    ('public.previsualizar_reinicio_empresa(uuid)', '    ''mis_finanzas'', jsonb_build_object(',
      '    ''se_conserva'', (select jsonb_build_object(
      ''cuentas'', (select count(*) from public.cuentas c where c.libro_id = l.id and finperz_privado.cuenta_pasa_al_reinicio(c)),
      ''reglas_activas'', (select count(*) from public.reglas r join public.cuentas c on c.id = r.contrapartida_id where r.libro_id = l.id and r.activa
        and finperz_privado.cuenta_pasa_al_reinicio(c) and not finperz_privado.es_cuenta_stock(c.id)),
      ''productos'', (select count(*) from public.productos where libro_id = l.id),
      ''terceros'', (select count(*) from public.terceros where libro_id = l.id),
      ''otras_personas'', (select count(*) from public.membresias where sujeto_id = p_sujeto and usuario_id <> auth.uid()))
      from public.libros l where l.sujeto_id = p_sujeto),
    ''por_completar'', (select finperz_privado.por_completar_en_reinicio(p_sujeto, id) from public.libros where sujeto_id = p_sujeto),
    ''aviso_mis_finanzas'', case when jsonb_array_length(v_revision->''asientos'') > 0 then
      ''Los retiros, aportes y préstamos de esta empresa se dan vuelta en «Mis finanzas». Tu caja personal puede quedar distinta de la real hasta que los vuelvas a cargar o la ajustes.'' end,
    ''mis_finanzas'', jsonb_build_object(')
  loop
    v_def := pg_get_functiondef(v_firma::regprocedure);
    if length(v_def) - length(replace(v_def, v_de, '')) <> length(v_de) then
      raise exception '#480: % no tiene el texto esperado', v_firma;
    end if;
    execute replace(v_def, v_de, v_a);
  end loop;
end;
$parche$;

revoke all on function finperz_privado.reinicio_clonando(uuid), finperz_privado.id_clonado(uuid, uuid),
  finperz_privado.clonar_configuracion(uuid, uuid, uuid, uuid), finperz_privado.cuenta_pasa_al_reinicio(public.cuentas),
  finperz_privado.cuenta_sirve_en_reinicio(uuid), finperz_privado.por_completar_en_reinicio(uuid, uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

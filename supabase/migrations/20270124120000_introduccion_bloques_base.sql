alter table public.contribuyentes
  add column condicion_prevista text,
  add constraint contribuyentes_condicion_prevista_valida check (condicion_prevista is null or condicion_prevista = 'monotributo'),
  add constraint contribuyentes_condicion_prevista_situacion check (condicion_prevista is null or situacion_fiscal = 'despues'),
  add constraint contribuyentes_condicion_prevista_persona check (condicion_prevista is null or tipo = 'persona_humana');
alter table public.libros
  add column mp_destino text,
  add column propinas_detalle jsonb,
  add constraint libros_mp_destino_valido check (mp_destino is null or mp_destino in ('billetera', 'banco')),
  add constraint libros_propinas_detalle_valido check (propinas_detalle is null or (
    propinas_estado = 'activadas' and jsonb_typeof(propinas_detalle) = 'object'
    and propinas_detalle ?& array['medios', 'efectivo', 'en_caja']
    and propinas_detalle - 'medios' - 'efectivo' - 'en_caja' = '{}'::jsonb
    and jsonb_typeof(propinas_detalle->'medios') = 'array'
    and (propinas_detalle->'medios') <@ '["mercado_pago", "tarjeta", "transferencia", "delivery"]'::jsonb
    and jsonb_typeof(propinas_detalle->'efectivo') in ('boolean', 'null')
    and jsonb_typeof(propinas_detalle->'en_caja') in ('boolean', 'null')
    and (propinas_detalle->'en_caja' = 'null'::jsonb or propinas_detalle->'efectivo' = 'true'::jsonb)));
alter table public.cuestionarios
  add column introduccion jsonb not null default '{}'::jsonb check (jsonb_typeof(introduccion) = 'object'),
  add column introduccion_confirmada_en timestamptz;
create or replace function finperz_privado.limpiar_propinas_detalle() returns trigger language plpgsql set search_path = '' as $$
begin if old.propinas_estado = 'activadas' and new.propinas_estado <> 'activadas' then new.propinas_detalle := null; end if; return new; end;
$$;
create trigger libros_limpian_propinas_detalle before update of propinas_estado on public.libros for each row execute function finperz_privado.limpiar_propinas_detalle();
drop policy cuestionario_propio on public.cuestionarios;
create policy cuestionario_propio on public.cuestionarios for select to authenticated
  using (usuario_id = (select auth.uid()) and (select auth.jwt()->>'aal') = 'aal2'
    and (select auth.jwt()->>'credencial_id') is null
    and (select auth.jwt()->>'agente_id') is null);
create or replace function finperz_privado.validar_introduccion(p_datos jsonb, p_completa boolean)
returns void language plpgsql immutable set search_path = '' as $$
declare
  v_personal jsonb;
  v_empresa jsonb;
  v_cobros jsonb;
  v_propinas jsonb;
  v_solo boolean;
  v_hay_mp boolean;
  v_lista text[];
  v_texto text;
begin
  if jsonb_typeof(p_datos) is distinct from 'object' then
    raise sqlstate 'FZ400' using message = 'introduccion: mandá un objeto con las respuestas.';
  end if;
  if p_datos - 'nombre' - 'personal' - 'solo_personal' - 'empresa' <> '{}'::jsonb then
    raise sqlstate 'FZ400' using message = 'introduccion: hay un campo que no reconocemos.';
  end if;
  v_personal := p_datos->'personal';
  v_empresa := p_datos->'empresa';
  v_cobros := coalesce(v_empresa->'cobros', '{}'::jsonb);
  v_propinas := v_empresa->'propinas';
  if p_datos ? 'solo_personal' and jsonb_typeof(p_datos->'solo_personal') <> 'boolean' then
    raise sqlstate 'FZ400' using message = 'solo_personal: respondé sí o no.';
  end if;
  v_solo := coalesce((p_datos->>'solo_personal')::boolean, false);
  if p_datos ? 'nombre' and p_datos->'nombre' <> 'null'::jsonb then
    if jsonb_typeof(p_datos->'nombre') <> 'string' or length(btrim(p_datos->>'nombre')) not between 1 and 80 then
      raise sqlstate 'FZ400' using message = 'nombre: indicá tu nombre (hasta 80 caracteres).';
    end if;
  elsif p_completa then raise sqlstate 'FZ400' using message = 'nombre: contanos cómo te llamás.'; end if;
  if v_personal is not null and v_personal <> 'null'::jsonb then
    if jsonb_typeof(v_personal) <> 'object' or v_personal - 'activa' - 'bloques' <> '{}'::jsonb
      or (v_personal ? 'activa' and jsonb_typeof(v_personal->'activa') <> 'boolean')
      or (v_personal ? 'bloques' and jsonb_typeof(v_personal->'bloques') <> 'array') then
      raise sqlstate 'FZ400' using message = 'personal: mandá activa (sí o no) y bloques.';
    end if;
    select coalesce(array_agg(x), '{}') into v_lista from jsonb_array_elements_text(coalesce(v_personal->'bloques', '[]')) x;
    if exists (select 1 from unnest(v_lista) x where x not in ('efectivo', 'bancos', 'tarjetas'))
      or cardinality(v_lista) <> (select count(distinct x) from unnest(v_lista) x)
      or (not coalesce((v_personal->>'activa')::boolean, false) and cardinality(v_lista) > 0) then
      raise sqlstate 'FZ400' using message = 'personal.bloques: elegí efectivo, bancos o tarjetas sin repetir y solo si llevás finanzas personales.';
    end if;
  elsif p_completa and v_solo then raise sqlstate 'FZ400' using message = 'personal: elegí tus finanzas personales.'; end if;
  if v_solo and v_empresa is not null and v_empresa <> 'null'::jsonb then
    raise sqlstate 'FZ400' using message = 'empresa: si elegís solo finanzas personales, no cargues una empresa.';
  end if;
  if p_completa and (case when v_solo then not coalesce((v_personal->>'activa')::boolean, false)
    else v_empresa is null or v_empresa = 'null'::jsonb end) then
    raise sqlstate 'FZ400' using message = case when v_solo then 'personal: elegí tus finanzas personales.'
      else 'empresa: completá tu empresa o elegí solo finanzas personales.' end;
  end if;
  if v_empresa is not null and v_empresa <> 'null'::jsonb then
    if jsonb_typeof(v_empresa) <> 'object'
      or v_empresa - 'nombre' - 'forma' - 'tipo_negocio' - 'fiscal' - 'cobros' - 'mp_destino' - 'bancos' - 'propinas' <> '{}'::jsonb then
      raise sqlstate 'FZ400' using message = 'empresa: revisá los campos de la empresa.';
    end if;
    foreach v_texto in array array['nombre', 'forma', 'tipo_negocio', 'fiscal'] loop
      if v_empresa ? v_texto and v_empresa->v_texto <> 'null'::jsonb then
        if jsonb_typeof(v_empresa->v_texto) <> 'string' or length(btrim(v_empresa->>v_texto)) not between 1
          and (case when v_texto = 'nombre' then 160 else 80 end) then
          raise sqlstate 'FZ400' using message = format('empresa.%s: revisá el valor.', v_texto);
        end if;
      elsif p_completa then raise sqlstate 'FZ400' using message = format('empresa.%s: es obligatorio.', v_texto); end if;
    end loop;
    if (v_empresa->>'forma' is not null and v_empresa->>'forma' not in ('persona_humana', 'sociedad_de_hecho', 'sas', 'srl', 'sa', 'sau', 'otra'))
      or (v_empresa->>'tipo_negocio' is not null and v_empresa->>'tipo_negocio' not in ('gastronomia', 'comercio', 'servicios', 'otro'))
      or (v_empresa->>'fiscal' is not null and v_empresa->>'fiscal' not in ('monotributo', 'responsable_inscripto', 'exento', 'no_inscripto', 'despues')) then
      raise sqlstate 'FZ400' using message = 'empresa: elegí una forma, un tipo de negocio y una condición fiscal válidos.';
    end if;
    if v_empresa->>'fiscal' = 'monotributo' and v_empresa->>'forma' is not null and v_empresa->>'forma' <> 'persona_humana' then
      raise sqlstate 'FZ400' using message = 'Una sociedad no puede ser monotributista: elegí responsable inscripto o exento.';
    end if;
    if v_empresa->'cobros' is not null and v_empresa->'cobros' <> 'null'::jsonb then
      if jsonb_typeof(v_empresa->'cobros') <> 'object' or v_cobros - 'punto_venta' - 'medios' - 'delivery' <> '{}'::jsonb
        or (v_cobros ? 'punto_venta' and v_cobros->'punto_venta' <> 'null'::jsonb
          and (jsonb_typeof(v_cobros->'punto_venta') <> 'string' or v_cobros->>'punto_venta' not in ('fudo', 'cucina', 'maxirest', 'otro')))
        or (v_cobros ? 'medios' and (jsonb_typeof(v_cobros->'medios') <> 'array'
          or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(v_cobros->'medios') = 'array' then v_cobros->'medios' else '[]'::jsonb end) e where jsonb_typeof(e) <> 'string' or e#>>'{}' not in ('efectivo', 'transferencia', 'mercado_pago_qr', 'mercado_pago_point', 'payway', 'getnet', 'nave'))))
        or (v_cobros ? 'delivery' and (jsonb_typeof(v_cobros->'delivery') <> 'array'
          or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(v_cobros->'delivery') = 'array' then v_cobros->'delivery' else '[]'::jsonb end) e where jsonb_typeof(e) <> 'string' or e#>>'{}' not in ('rappi', 'pedidosya', 'mercado_pago_delivery', 'uber_eats')))) then
        raise sqlstate 'FZ400' using message = 'empresa.cobros: revisá cómo cobrás y el sistema de ventas.';
      end if;
    end if;
    v_hay_mp := coalesce(v_cobros->'medios', '[]') ?| array['mercado_pago_qr', 'mercado_pago_point']
      or coalesce(v_cobros->'delivery', '[]') ? 'mercado_pago_delivery';
    if v_empresa ? 'mp_destino' and v_empresa->'mp_destino' <> 'null'::jsonb then
      if jsonb_typeof(v_empresa->'mp_destino') <> 'string' or v_empresa->>'mp_destino' not in ('billetera', 'banco') or not v_hay_mp then
        raise sqlstate 'FZ400' using message = 'mp_destino: elegí billetera o banco solo si marcás Mercado Pago.';
      end if;
    elsif p_completa and v_hay_mp then
      raise sqlstate 'FZ400' using message = 'mp_destino: elegí si Mercado Pago cae en la billetera o directo en un banco.';
    end if;
    if jsonb_typeof(v_empresa->'bancos') <> 'array' or jsonb_array_length(case when jsonb_typeof(v_empresa->'bancos') = 'array' then v_empresa->'bancos' else '[]'::jsonb end) > 30
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(v_empresa->'bancos') = 'array' then v_empresa->'bancos' else '[]'::jsonb end) e where jsonb_typeof(e) <> 'string' or length(btrim(e#>>'{}')) not between 1 and 80)
      or (select count(distinct lower(btrim(x))) from jsonb_array_elements_text(case when jsonb_typeof(v_empresa->'bancos') = 'array' then v_empresa->'bancos' else '[]'::jsonb end) x) <> jsonb_array_length(case when jsonb_typeof(v_empresa->'bancos') = 'array' then v_empresa->'bancos' else '[]'::jsonb end) then
      raise sqlstate 'FZ400' using message = 'empresa.bancos: mandá hasta 30 nombres distintos de hasta 80 caracteres.';
    end if;
    if v_propinas is not null and v_propinas <> 'null'::jsonb then
      if jsonb_typeof(v_propinas) <> 'object' or v_propinas - 'recibe' - 'medios' - 'efectivo' - 'en_caja' <> '{}'::jsonb
        or jsonb_typeof(v_propinas->'recibe') is distinct from 'boolean'
        or (v_propinas ? 'medios' and (jsonb_typeof(v_propinas->'medios') <> 'array'
          or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(v_propinas->'medios') = 'array' then v_propinas->'medios' else '[]'::jsonb end) e where jsonb_typeof(e) <> 'string' or e#>>'{}' not in ('mercado_pago', 'tarjeta', 'transferencia', 'delivery'))))
        or (v_propinas ? 'efectivo' and jsonb_typeof(v_propinas->'efectivo') not in ('boolean', 'null'))
        or (v_propinas ? 'en_caja' and jsonb_typeof(v_propinas->'en_caja') not in ('boolean', 'null')) then
        raise sqlstate 'FZ400' using message = 'empresa.propinas: respondé si recibís propinas y por qué medios.';
      end if;
      if (not (v_propinas->>'recibe')::boolean and (jsonb_array_length(coalesce(v_propinas->'medios', '[]')) > 0
          or coalesce(v_propinas->'efectivo', 'null') <> 'null'::jsonb or coalesce(v_propinas->'en_caja', 'null') <> 'null'::jsonb))
        or (coalesce(v_propinas->'en_caja', 'null') <> 'null'::jsonb and coalesce(v_propinas->'efectivo', 'null') <> 'true'::jsonb) then
        raise sqlstate 'FZ400' using message = 'empresa.propinas: revisá medios, efectivo y caja.';
      end if;
    end if;
    if v_empresa ? 'bancos'
      and ((v_hay_mp and v_empresa->>'mp_destino' = 'billetera')
        or (v_propinas is not null and v_propinas <> 'null'::jsonb and (v_propinas->>'recibe')::boolean
          and coalesce(v_propinas->'medios', '[]') ? 'mercado_pago'))
      and exists (select 1 from jsonb_array_elements_text(case when jsonb_typeof(v_empresa->'bancos') = 'array' then v_empresa->'bancos' else '[]'::jsonb end) b where lower(btrim(b)) = 'mercado pago') then
      raise sqlstate 'FZ400' using message = 'empresa.bancos: Mercado Pago ya se usa como billetera; elegí otro nombre para el banco.';
    end if;
  end if;
end;
$$;
create or replace function finperz_privado.cargar_plan_negocio_por_bloques(p_libro uuid, p_bloques jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_sujeto uuid; v_cuenta finperz_privado.plan_base; v_padre public.cuentas; v_acred uuid; v_disp uuid; v_banco text;
  v_medios jsonb := coalesce(p_bloques->'cobros'->'medios', '[]'::jsonb);
  v_delivery jsonb := coalesce(p_bloques->'cobros'->'delivery', '[]'::jsonb);
  v_propinas jsonb := p_bloques->'propinas';
  v_wallet boolean;
  v_aplican_retiros boolean;
begin
  select sujeto_id into v_sujeto from public.libros where id = p_libro and plan = 'negocio' and public.es_dueno(sujeto_id) for update;
  if not found then raise insufficient_privilege; end if;
  if exists (select 1 from public.cuentas where libro_id = p_libro) then raise unique_violation using message = 'El libro ya tiene un plan de cuentas.'; end if;
  v_aplican_retiros := finperz_privado.libro_con_retiros_particulares(p_libro);
  v_wallet := ((v_medios ?| array['mercado_pago_qr', 'mercado_pago_point'] or v_delivery ? 'mercado_pago_delivery')
      and p_bloques->>'mp_destino' = 'billetera')
    or (v_propinas is not null and v_propinas <> 'null'::jsonb and (v_propinas->>'recibe')::boolean
      and coalesce(v_propinas->'medios', '[]') ? 'mercado_pago');
  for v_cuenta in
    select * from finperz_privado.plan_base
    where plan = 'negocio' and semilla and (rol is distinct from 'cuentas_particulares' or v_aplican_retiros) order by codigo
  loop
    select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_cuenta.padre;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
    values (p_libro, v_padre.id, v_cuenta.codigo, v_cuenta.nombre, v_cuenta.tipo, v_cuenta.naturaleza,
      case when v_padre.id is not null then coalesce(v_cuenta.moneda, 'ARS') end, not v_cuenta.es_iva);
  end loop;
  for v_cuenta in
    select p.* from finperz_privado.plan_base p where p.plan = 'negocio' and not p.semilla and p.canal is not null
      and ((p.canal in ('payway', 'getnet', 'nave') and v_medios ? p.canal)
        or (p.canal not in ('payway', 'getnet', 'nave') and v_delivery ? p.canal)) order by p.codigo
  loop
    select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_cuenta.padre;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
    values (p_libro, v_padre.id, v_cuenta.codigo, v_cuenta.nombre, v_cuenta.tipo, v_cuenta.naturaleza, coalesce(v_cuenta.moneda, 'ARS'), true);
  end loop;
  select * into v_padre from public.cuentas where libro_id = p_libro and rol = 'bancos_plataformas';
  for v_banco in select btrim(b) from jsonb_array_elements_text(coalesce(p_bloques->'bancos', '[]')) b loop
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa, tipo_cuenta)
    values (p_libro, v_padre.id, finperz_privado.siguiente_codigo(v_padre), v_banco, v_padre.tipo, v_padre.naturaleza, 'ARS', true, 'bancos');
  end loop;
  if v_medios ?| array['mercado_pago_qr', 'mercado_pago_point'] then
    select * into v_padre from public.cuentas where libro_id = p_libro and rol = 'saldos_a_liquidar';
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
    values (p_libro, v_padre.id, finperz_privado.siguiente_codigo(v_padre), 'Mercado Pago QR y Point a acreditar', v_padre.tipo, v_padre.naturaleza, 'ARS', 'pasarela_cobro')
    returning id into v_acred;
  end if;
  if v_wallet then
    select * into v_padre from public.cuentas where libro_id = p_libro and rol = 'bancos_plataformas';
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
    values (p_libro, v_padre.id, finperz_privado.siguiente_codigo(v_padre), 'Mercado Pago', v_padre.tipo, v_padre.naturaleza, 'ARS', 'billetera_mp')
    returning id into v_disp;
    if v_acred is not null and p_bloques->>'mp_destino' = 'billetera' then
      insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id, actualizada_por)
      values (p_libro, 'Mercado Pago', v_acred, v_disp, auth.uid());
    end if;
  end if;
  if v_aplican_retiros then perform finperz_privado.crear_cuentas_particulares(p_libro); end if;
  perform finperz_privado.auditar(v_sujeto, 'cargar_plan_negocio_por_bloques', jsonb_build_object('libro_id', p_libro));
end;
$$;
create or replace function finperz_privado.cargar_plan_personal_por_bloques(p_libro uuid, p_bloques jsonb)
returns void language plpgsql set search_path = '' as $$
declare
  v_libro public.libros; v_cuenta finperz_privado.plan_base; v_padre public.cuentas;
  v_lista jsonb := case when jsonb_typeof(p_bloques) = 'object' then coalesce(p_bloques->'bloques', '[]'::jsonb) else coalesce(p_bloques, '[]'::jsonb) end;
  v_bloques text[] := array(select jsonb_array_elements_text(v_lista));
begin
  select * into v_libro from public.libros where id = p_libro and plan = 'personal' and public.es_dueno(sujeto_id) for update;
  if not found then raise insufficient_privilege; end if;
  if exists (select 1 from public.cuentas where libro_id = p_libro) then raise unique_violation using message = 'El libro personal ya tiene un plan de cuentas.'; end if;
  for v_cuenta in select * from finperz_privado.plan_base where plan = 'personal' and semilla order by codigo loop
    select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_cuenta.padre;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
    values (p_libro, v_padre.id, v_cuenta.codigo, v_cuenta.nombre, v_cuenta.tipo, v_cuenta.naturaleza,
      case when v_padre.id is not null then coalesce(v_cuenta.moneda, 'ARS') end,
      case v_cuenta.rol when 'efectivo_personal' then 'efectivo' = any(v_bloques)
        when 'bancos_billeteras_personal' then 'bancos' = any(v_bloques)
        when 'tarjetas_credito_personal' then 'tarjetas' = any(v_bloques) else true end);
  end loop;
  perform finperz_privado.auditar(v_libro.sujeto_id, 'cargar_plan_personal_por_bloques', jsonb_build_object('libro_id', p_libro));
end;
$$;
create or replace function finperz_privado.guardar_introduccion(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare v_c public.cuestionarios;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  perform finperz_privado.validar_introduccion(p_datos, false);
  insert into public.usuarios (id) values (auth.uid()) on conflict do nothing;
  insert into public.cuestionarios (usuario_id) values (auth.uid()) on conflict do nothing;
  select * into v_c from public.cuestionarios where usuario_id = auth.uid() for update;
  if v_c.introduccion_confirmada_en is not null or v_c.sujeto_id is not null then
    raise sqlstate 'FZ409' using message = 'La introducción ya está confirmada.';
  end if;
  update public.cuestionarios set introduccion = p_datos, actualizado_en = now() where usuario_id = auth.uid();
  return jsonb_build_object('introduccion', p_datos, 'confirmada', false);
end;
$$;
create or replace function finperz_privado.confirmar_introduccion(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_c public.cuestionarios; v_nombre text; v_solo boolean; v_personal jsonb; v_personal_activo boolean; v_empresa jsonb;
  v_personal_sujeto uuid; v_personal_libro uuid; v_sujeto uuid; v_libro uuid; v_contribuyente uuid;
  v_forma text; v_humana boolean; v_tipo text; v_fiscal text; v_tipo_negocio text; v_cobros jsonb; v_medios jsonb;
  v_delivery jsonb; v_bancos jsonb; v_mp_destino text; v_hay_mp boolean; v_propinas jsonb;
  v_prop_estado text := 'sin_responder'; v_prop_origen text; v_prop_por uuid; v_prop_en timestamptz; v_prop_detalle jsonb;
  v_prop_medios jsonb := '[]'::jsonb; v_wallet boolean; v_billeteras jsonb; v_estructura jsonb;
  v_avisos jsonb := '[]'; v_pendientes jsonb := '[]'; v_respuesta jsonb; v_hoy date := finperz_privado.hoy_en_argentina();
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  perform finperz_privado.validar_introduccion(p_datos, true);
  perform finperz_privado.coordinar_altas_del_titular();
  insert into public.usuarios (id) values (auth.uid()) on conflict do nothing;
  insert into public.cuestionarios (usuario_id) values (auth.uid()) on conflict do nothing;
  select * into v_c from public.cuestionarios where usuario_id = auth.uid() for update;
  if v_c.introduccion_confirmada_en is not null or v_c.sujeto_id is not null then
    raise sqlstate 'FZ409' using message = 'La introducción ya está confirmada.';
  end if;
  v_nombre := btrim(p_datos->>'nombre');
  v_solo := coalesce((p_datos->>'solo_personal')::boolean, false);
  v_personal := p_datos->'personal';
  v_personal_activo := v_solo or coalesce((v_personal->>'activa')::boolean, false);
  v_empresa := p_datos->'empresa';
  select s.id, l.id into v_personal_sujeto, v_personal_libro
  from public.sujetos s left join public.libros l on l.sujeto_id = s.id and l.plan = 'personal'
  where s.clase = 'personal' and s.titular_id = auth.uid() limit 1;
  if v_personal_activo then
    if v_personal_sujeto is not null and not public.es_dueno(v_personal_sujeto) then raise insufficient_privilege; end if;
    if v_personal_libro is not null then perform 1 from public.libros where id = v_personal_libro for update; end if;
    if v_personal_sujeto is null then
      insert into public.sujetos (nombre, tipo, clase, titular_id) values (v_nombre, 'persona_humana', 'personal', auth.uid())
      returning id into v_personal_sujeto;
      insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (v_personal_sujeto, auth.uid(), 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
    end if;
    if v_personal_libro is null then
      insert into public.libros (sujeto_id, nombre, fecha_arranque) values (v_personal_sujeto, 'Personal', v_hoy) returning id into v_personal_libro;
      perform finperz_privado.cargar_plan_personal_por_bloques(v_personal_libro, coalesce(v_personal->'bloques', '[]'::jsonb));
    elsif not exists (select 1 from public.cuentas where libro_id = v_personal_libro) then
      perform finperz_privado.cargar_plan_personal_por_bloques(v_personal_libro, coalesce(v_personal->'bloques', '[]'::jsonb));
    end if;
  end if;
  if not v_solo then
    v_forma := v_empresa->>'forma'; v_humana := v_forma = 'persona_humana';
    v_tipo := case when v_humana then 'persona_humana' else 'persona_juridica' end;
    v_fiscal := v_empresa->>'fiscal'; v_tipo_negocio := v_empresa->>'tipo_negocio';
    v_cobros := coalesce(v_empresa->'cobros', '{}'::jsonb);
    v_medios := coalesce(v_cobros->'medios', '[]'::jsonb); v_delivery := coalesce(v_cobros->'delivery', '[]'::jsonb);
    select coalesce(jsonb_agg(btrim(b) order by n), '[]'::jsonb) into v_bancos
    from jsonb_array_elements_text(coalesce(v_empresa->'bancos', '[]'::jsonb)) with ordinality as x(b, n);
    v_hay_mp := v_medios ?| array['mercado_pago_qr', 'mercado_pago_point'] or v_delivery ? 'mercado_pago_delivery';
    v_mp_destino := case when v_hay_mp then v_empresa->>'mp_destino' else null end;
    v_propinas := v_empresa->'propinas';
    if v_propinas is not null and v_propinas <> 'null'::jsonb then
      v_prop_origen := 'dueno'; v_prop_por := auth.uid(); v_prop_en := now();
      if (v_propinas->>'recibe')::boolean then
        v_prop_estado := 'activadas'; v_prop_medios := coalesce(v_propinas->'medios', '[]'::jsonb);
        v_prop_detalle := jsonb_build_object('medios', v_prop_medios, 'efectivo', coalesce(v_propinas->'efectivo', 'null'::jsonb),
          'en_caja', coalesce(v_propinas->'en_caja', 'null'::jsonb));
      else v_prop_estado := 'desactivadas'; end if;
    end if;
    insert into public.contribuyentes (tipo, forma, titular, titular_id, situacion_fiscal, condicion_prevista)
    values (v_tipo, case when v_humana or v_forma = 'otra' then v_forma end,
      case when v_humana then left(v_nombre, 80) end, case when v_humana then auth.uid() end,
      case when v_fiscal in ('responsable_inscripto', 'exento') then 'declarada'
        when v_fiscal = 'no_inscripto' then 'no_inscripto' else 'despues' end,
      case when v_fiscal = 'monotributo' then 'monotributo' end)
    returning id into v_contribuyente;
    if v_fiscal in ('responsable_inscripto', 'exento') then
      perform finperz_privado.registrar_condicion_inicial(v_contribuyente, v_fiscal, null, null, v_hoy);
    end if;
    insert into public.sujetos (nombre, tipo, clase, contribuyente_id, titular_id, tipo_negocio)
    values (btrim(v_empresa->>'nombre'), v_tipo, 'negocio', v_contribuyente, case when v_humana then auth.uid() end, v_tipo_negocio)
    returning id into v_sujeto;
    insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
    values (v_sujeto, auth.uid(), 'dueño', array['ver', 'confirmar_propuestas', 'aprobar_cierre']);
    insert into public.libros (sujeto_id, nombre, fecha_arranque, mp_destino, propinas_estado, propinas_origen, propinas_por, propinas_en, propinas_detalle)
    values (v_sujeto, 'Negocio', v_hoy, v_mp_destino, v_prop_estado, v_prop_origen, v_prop_por, v_prop_en, v_prop_detalle)
    returning id into v_libro;
    v_wallet := (v_hay_mp and v_mp_destino = 'billetera') or (v_prop_estado = 'activadas' and v_prop_medios ? 'mercado_pago');
    v_billeteras := case when v_wallet then '["Mercado Pago"]'::jsonb else '[]'::jsonb end;
    v_estructura := jsonb_build_object('locales', jsonb_build_object('cantidad', 1, 'detalle', '[]'::jsonb),
      'punto_venta', coalesce(v_cobros->'punto_venta', 'null'::jsonb), 'quiere_probar_punto_venta', false,
      'bancos', v_bancos, 'billeteras', v_billeteras, 'tarjetas', '[]'::jsonb, 'cobros', v_medios,
      'ecommerce', '[]'::jsonb, 'delivery', v_delivery)
      || case when v_wallet then jsonb_build_object('billeteras_proveedor', jsonb_build_object('Mercado Pago', 'mercado_pago')) else '{}'::jsonb end;
    insert into public.estructuras_negocio (sujeto_id, cuestionario_id, negocio_configurado, estructura)
    values (v_sujeto, auth.uid(), true, v_estructura);
    perform finperz_privado.cargar_plan_negocio_por_bloques(v_libro, v_empresa);
    if v_tipo_negocio <> 'gastronomia' then
      v_avisos := v_avisos || jsonb_build_array('Lo anotamos. Por ahora el plan modelo es de gastronomía: seguimos con ese plan y lo podés adaptar.');
    end if;
    v_pendientes := v_pendientes || jsonb_build_array(jsonb_build_object('codigo', 'datos_fiscales', 'texto', 'Faltan tus datos fiscales'));
    if v_prop_estado = 'activadas' and (jsonb_array_length(v_prop_medios) = 0
      or coalesce(v_prop_detalle->'efectivo', 'null') = 'null'::jsonb
      or (v_prop_detalle->'efectivo' = 'true'::jsonb and coalesce(v_prop_detalle->'en_caja', 'null') = 'null'::jsonb)) then
      v_pendientes := v_pendientes || jsonb_build_array(jsonb_build_object('codigo', 'propinas', 'texto', 'Faltan detalles de propinas'));
    end if;
  end if;
  update public.cuestionarios set nombre = v_nombre,
    finanzas = jsonb_build_object('lleva_finanzas_personales', v_personal_activo, 'cuentas_personales', '[]'::jsonb, 'uso_mixto', '[]'::jsonb),
    negocio = case when v_solo then jsonb_build_object('lleva_negocio', false)
      else jsonb_build_object('lleva_negocio', true, 'nombre', btrim(v_empresa->>'nombre'), 'tipo_negocio', v_tipo_negocio) end,
    sujeto_id = v_sujeto, introduccion = p_datos, introduccion_confirmada_en = now(), actualizado_en = now()
  where usuario_id = auth.uid();
  v_respuesta := jsonb_build_object('modo', case when v_solo then 'solo_personal' else 'negocio' end,
    'personal', case when v_personal_activo then jsonb_build_object('sujeto_id', v_personal_sujeto, 'libro_id', v_personal_libro) else null end,
    'negocio', case when not v_solo then jsonb_build_object('sujeto_id', v_sujeto, 'libro_id', v_libro, 'contribuyente_id', v_contribuyente, 'mp_destino', v_mp_destino) else null end,
    'avisos', v_avisos, 'pendientes', v_pendientes);
  if v_sujeto is not null then perform finperz_privado.auditar(v_sujeto, 'confirmar_introduccion', v_respuesta - 'personal'); end if;
  if v_personal_activo then perform finperz_privado.auditar(v_personal_sujeto, 'confirmar_introduccion',
    jsonb_build_object('modo', v_respuesta->'modo', 'personal', v_respuesta->'personal')); end if;
  return v_respuesta;
end;
$$;
create or replace function finperz_privado.cuestionario_abierto()
returns public.cuestionarios language plpgsql set search_path = '' as $$
declare v_cuestionario public.cuestionarios;
begin
  select * into v_cuestionario from public.cuestionarios where usuario_id = auth.uid() for update;
  if found and (v_cuestionario.sujeto_id is not null or v_cuestionario.introduccion_confirmada_en is not null) then
    raise sqlstate 'FZ409' using message = 'Tu negocio ya está creado con este cuestionario. Los cambios se hacen desde su configuración.';
  end if;
  return v_cuestionario;
end;
$$;
create function finperz_privado.parchear_funcion_439(p_firma regprocedure, p_pares text[])
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma); i integer;
begin
  for i in 1..array_length(p_pares, 1) loop
    if length(v_def) - length(replace(v_def, p_pares[i][1], '')) <> length(p_pares[i][1]) then
      raise exception 'Falta el ancla única % en %', i, p_firma;
    end if;
    v_def := replace(v_def, p_pares[i][1], p_pares[i][2]);
  end loop;
  execute v_def;
end;
$$;
select finperz_privado.parchear_funcion_439('finperz_privado.completar_contribuyente(uuid,jsonb,text,uuid[],uuid[])', array[
  array[$q$  perform finperz_privado.registrar_condicion_inicial(
    p_id, p_fiscal->>'condicion_iva', p_fiscal->>'categoria', p_fiscal->>'actividad', v_desde);$q$,
  $q$  if not v_unificar and v_original.cuit is null and not exists (
    select 1 from public.aperturas a join public.libros l on l.id = a.libro_id
      join public.sujetos s on s.id = l.sujeto_id where s.contribuyente_id = p_id)
    and (select count(*) from public.condiciones_fiscales where contribuyente_id = p_id) = 1
    and exists (select 1 from public.condiciones_fiscales where contribuyente_id = p_id
      and hasta is null and condicion = p_fiscal->>'condicion_iva') then
    update public.condiciones_fiscales set desde = v_desde
      where contribuyente_id = p_id and hasta is null and condicion = p_fiscal->>'condicion_iva';
  end if;
  perform finperz_privado.registrar_condicion_inicial(
    p_id, p_fiscal->>'condicion_iva', p_fiscal->>'categoria', p_fiscal->>'actividad', v_desde);$q$],
  array[$q$    semaforo_monotributo = p_fiscal->>'condicion_iva' = 'monotributo',
    situacion_fiscal = 'declarada'$q$, $q$    semaforo_monotributo = p_fiscal->>'condicion_iva' = 'monotributo',
    situacion_fiscal = 'declarada', condicion_prevista = null$q$]]);
select finperz_privado.parchear_funcion_439('finperz_privado.registrar_condicion_inicial(uuid,text,text,text,date)', array[
  array[$q$  update public.contribuyentes set situacion_fiscal = 'declarada',
    semaforo_monotributo = p_condicion = 'monotributo'
    where id = p_contribuyente;$q$, $q$  update public.contribuyentes set situacion_fiscal = 'declarada',
    semaforo_monotributo = p_condicion = 'monotributo', condicion_prevista = null
    where id = p_contribuyente;$q$]]);
select finperz_privado.parchear_funcion_439('public.ejecutar_comando(uuid,text,jsonb)', array[
  array[$q$  select actor_tipo, canal into v_actor_tipo, v_canal from finperz_privado.contexto_actor();$q$,
  $q$  select actor_tipo, canal into v_actor_tipo, v_canal from finperz_privado.contexto_actor();
  if p_operacion in ('guardar_introduccion', 'confirmar_introduccion')
    and (v_actor_tipo is distinct from 'persona' or v_canal not in ('app', 'api') or auth.jwt()->>'credencial_id' is not null) then
    raise insufficient_privilege using constraint = 'introduccion_solo_persona',
      message = 'La introducción la confirma una persona desde la app o la API.';
  end if;$q$],
  array[$q$  if v_pedido.respuesta is not null then$q$,
  $q$  if v_pedido.respuesta is not null then
    if p_operacion = 'confirmar_introduccion' then
      if public.correo_verificado() is null then raise insufficient_privilege; end if;
      if v_pedido.respuesta->'negocio' is not null and v_pedido.respuesta->'negocio' <> 'null'::jsonb
        and not public.es_dueno((v_pedido.respuesta->'negocio'->>'sujeto_id')::uuid) then raise insufficient_privilege; end if;
      if v_pedido.respuesta->'personal' is not null and v_pedido.respuesta->'personal' <> 'null'::jsonb
        and not public.es_dueno((v_pedido.respuesta->'personal'->>'sujeto_id')::uuid) then raise insufficient_privilege; end if;
    end if;$q$],
  array[$q$    when 'responder_vos' then$q$,
  $q$    when 'guardar_introduccion' then
      respuesta := finperz_privado.guardar_introduccion(p_datos);
    when 'confirmar_introduccion' then
      respuesta := finperz_privado.confirmar_introduccion(p_datos);
    when 'responder_vos' then$q$]]);
drop function finperz_privado.parchear_funcion_439(regprocedure, text[]);
revoke all on function finperz_privado.validar_introduccion(jsonb, boolean),
  finperz_privado.cargar_plan_negocio_por_bloques(uuid, jsonb),
  finperz_privado.cargar_plan_personal_por_bloques(uuid, jsonb),
  finperz_privado.guardar_introduccion(jsonb), finperz_privado.confirmar_introduccion(jsonb), finperz_privado.limpiar_propinas_detalle()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

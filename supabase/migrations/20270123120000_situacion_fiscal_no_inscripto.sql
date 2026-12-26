-- #428 · Introducción A: seguir sin estar inscripto y completar la situación fiscal después.
-- La condición fiscal sigue admitiendo solo las tres de #420; «no inscripto» y «después» son estados del contribuyente.
alter table public.contribuyentes
  add column situacion_fiscal text not null default 'despues';
alter table public.libros
  add column sin_inscripcion_previa boolean not null default false;
-- 2. Relleno: los contribuyentes con alguna condición quedan declarados; los demás, «despues» aunque tengan CUIT.
-- Un semáforo prendido sin condición se apaga con aviso.
do $relleno$
declare
  v_sin_condicion_con_semaforo bigint;
begin
  update public.contribuyentes c set situacion_fiscal = 'declarada'
  where c.situacion_fiscal <> 'declarada'
    and exists (select 1 from public.condiciones_fiscales f where f.contribuyente_id = c.id);
  select count(*) into v_sin_condicion_con_semaforo
    from public.contribuyentes c
    where c.situacion_fiscal <> 'declarada' and c.semaforo_monotributo;
  if v_sin_condicion_con_semaforo > 0 then
    raise notice 'Migración situacion_fiscal_no_inscripto: % contribuyente(s) sin condición tenían el semáforo prendido (se apaga).', v_sin_condicion_con_semaforo;
    update public.contribuyentes set semaforo_monotributo = false
    where situacion_fiscal <> 'declarada' and semaforo_monotributo;
  end if;
end;
$relleno$;
alter table public.contribuyentes
  add constraint contribuyentes_situacion_fiscal_valida
    check (situacion_fiscal in ('declarada', 'no_inscripto', 'despues')),
  add constraint contribuyentes_no_inscripto_sin_cuit
    check (situacion_fiscal <> 'no_inscripto' or cuit is null),
  add constraint contribuyentes_situacion_sin_semaforo
    check (situacion_fiscal = 'declarada' or not semaforo_monotributo);
create or replace function finperz_privado.verificar_situacion_fiscal()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
  v_id uuid;
  v_situacion text;
  v_tiene boolean;
begin
  if tg_table_name = 'contribuyentes' then
    v_ids := array[new.id];
  elsif tg_op = 'DELETE' then
    v_ids := array[old.contribuyente_id];
  elsif tg_op = 'UPDATE' and old.contribuyente_id is distinct from new.contribuyente_id then
    v_ids := array[new.contribuyente_id, old.contribuyente_id];
  else
    v_ids := array[new.contribuyente_id];
  end if;
  foreach v_id in array v_ids loop
    select situacion_fiscal into v_situacion from public.contribuyentes where id = v_id;
    if found then
      select exists (select 1 from public.condiciones_fiscales where contribuyente_id = v_id) into v_tiene;
      if (v_situacion = 'declarada') <> v_tiene then
        raise sqlstate 'FZ409' using constraint = 'situacion_fiscal_coherente',
          message = case when v_tiene
            then 'No se puede dejar una condición fiscal en un contribuyente que no está declarado.'
            else 'Un contribuyente declarado necesita al menos una condición fiscal.' end;
      end if;
    end if;
  end loop;
  return null;
end;
$$;
create constraint trigger contribuyentes_situacion_fiscal_coherente
  after insert or update of situacion_fiscal on public.contribuyentes
  deferrable initially deferred for each row execute function finperz_privado.verificar_situacion_fiscal();
create constraint trigger condiciones_situacion_fiscal_coherente
  after insert or update of contribuyente_id or delete on public.condiciones_fiscales
  deferrable initially deferred for each row execute function finperz_privado.verificar_situacion_fiscal();
-- 4. Parches de funciones vigentes. Cada ancla se controla una sola vez.
create function finperz_privado.parchear_funcion_428(p_firma regprocedure, p_pares text[])
returns void language plpgsql set search_path = '' as $$
declare
  v_def text := pg_get_functiondef(p_firma);
  i integer;
begin
  for i in 1..array_length(p_pares, 1) loop
    if (length(v_def) - length(replace(v_def, p_pares[i][1], ''))) <> length(p_pares[i][1]) then
      raise exception 'Falta el ancla única % en %', i, p_firma;
    end if;
    v_def := replace(v_def, p_pares[i][1], p_pares[i][2]);
  end loop;
  execute v_def;
end;
$$;
-- La condición inicial declara al contribuyente y prende el semáforo solo para Monotributo.
select finperz_privado.parchear_funcion_428('finperz_privado.registrar_condicion_inicial(uuid,text,text,text,date)', array[
  array[$q$  elsif p_actividad is not null and v_actual.actividad is null then
    update public.condiciones_fiscales set actividad = p_actividad
      where contribuyente_id = p_contribuyente and desde = v_actual.desde;
  end if;
end;$q$, $q$  elsif p_actividad is not null and v_actual.actividad is null then
    update public.condiciones_fiscales set actividad = p_actividad
      where contribuyente_id = p_contribuyente and desde = v_actual.desde;
  end if;
  update public.contribuyentes set situacion_fiscal = 'declarada',
    semaforo_monotributo = p_condicion = 'monotributo'
    where id = p_contribuyente;
end;$q$]]);
-- La valoración sin condición usa el último costo con IVA, también antes de la primera condición de un no inscripto.
create or replace function finperz_privado.criterio_de_valuacion(p_sujeto uuid, p_fecha date)
returns text language sql stable set search_path = '' as $$
  select case
    when f.condicion is not null then case f.condicion when 'monotributo' then 'ultimo_costo_con_iva' else 'ultimo_costo_sin_iva' end
    when c.situacion_fiscal in ('no_inscripto', 'despues') then 'ultimo_costo_con_iva'
    when (l.sin_inscripcion_previa or exists (select 1 from public.aperturas a where a.libro_id = l.id))
      and p_fecha < (select min(f2.desde) from public.condiciones_fiscales f2 where f2.contribuyente_id = c.id)
      then 'ultimo_costo_con_iva'
  end
  from public.sujetos s
  join public.libros l on l.sujeto_id = s.id
  left join public.contribuyentes c on c.id = s.contribuyente_id
  left join public.condiciones_fiscales f on f.contribuyente_id = c.id
    and f.desde <= p_fecha and (f.hasta is null or f.hasta > p_fecha)
  where s.id = p_sujeto;
$$;
-- Sin inscripción previa no se corre la condición hacia atrás al fijar el arranque ni al confirmar un adelanto.
select finperz_privado.parchear_funcion_428('finperz_privado.fijar_fecha_arranque(uuid,date,boolean)', array[
  array[$q$    if not found then
      select count(*) into v_cantidad from public.condiciones_fiscales where contribuyente_id = v_sujeto.contribuyente_id;$q$,
    $q$    if not found and not v_libro.sin_inscripcion_previa then
      select count(*) into v_cantidad from public.condiciones_fiscales where contribuyente_id = v_sujeto.contribuyente_id;$q$]]);
select finperz_privado.parchear_funcion_428('finperz_privado.revisar_cambio_inicio(public.libros,jsonb,jsonb)', array[
  array[$q$              or (p_datos->'confirma_condicion_desde_arranque' = 'true'::jsonb and f.hasta is null and f.desde > v_fecha$q$,
    $q$              or (not p_libro.sin_inscripcion_previa and p_datos->'confirma_condicion_desde_arranque' = 'true'::jsonb and f.hasta is null and f.desde > v_fecha$q$]]);
-- Las cuentas de IVA nacen inactivas en todo libro nuevo; solo se reactivan con Responsable inscripto vigente.
select finperz_privado.parchear_funcion_428('finperz_privado.cargar_plan_gastronomia(uuid)', array[
  array[$q$  v_es_monotributo boolean := false;
$q$, ''],
  array[$q$  select exists (
    select 1
    from public.sujetos s
    join public.condiciones_fiscales cf on cf.contribuyente_id = s.contribuyente_id
    where s.id = v_sujeto and cf.hasta is null and cf.condicion = 'monotributo'
  ) into v_es_monotributo;

$q$, ''],
  array[$q$      not (v_cuenta.es_iva and v_es_monotributo)$q$, $q$      not v_cuenta.es_iva$q$]]);
select finperz_privado.parchear_funcion_428('finperz_privado.reactivar_cuenta(uuid,uuid)', array[
  array[$q$  if exists (select 1 from finperz_privado.plan_base pb
      where pb.plan = v_plan and pb.codigo = v_cuenta.codigo and pb.es_iva)
    and exists (select 1 from public.sujetos s join public.condiciones_fiscales cf on cf.contribuyente_id = s.contribuyente_id
      where s.id = v_sujeto and cf.hasta is null and cf.condicion = 'monotributo') then
    raise sqlstate 'FZ409' using constraint = 'cuenta_iva_en_monotributo',
      message = 'Las cuentas de IVA no se reactivan mientras la condición fiscal vigente sea monotributo.';
  end if;$q$, $q$  if exists (select 1 from finperz_privado.plan_base pb
      where pb.plan = v_plan and pb.codigo = v_cuenta.codigo and pb.es_iva)
    and not exists (select 1 from public.sujetos s join public.condiciones_fiscales cf on cf.contribuyente_id = s.contribuyente_id
      where s.id = v_sujeto and cf.condicion = 'responsable_inscripto'
        and cf.desde <= finperz_privado.hoy_en_argentina()
        and (cf.hasta is null or cf.hasta > finperz_privado.hoy_en_argentina())) then
    raise sqlstate 'FZ409' using constraint = 'cuenta_iva_en_monotributo',
      message = 'Las cuentas de IVA solo se reactivan con la condición fiscal vigente de responsable inscripto.';
  end if;$q$]]);
-- La condición anterior no se ofrece sobre días ya declarados sin inscripción.
select finperz_privado.parchear_funcion_428('finperz_privado.cargar_condicion_fiscal_anterior(uuid,text,text,date,date)', array[
  array[$q$  if not found then
    raise sqlstate 'FZ409' using message = 'Todavía no hay una condición fiscal cargada para este negocio: cargá primero los datos fiscales.';
  end if;$q$,
    $q$  if not found then
    raise sqlstate 'FZ409' using message = 'Todavía no hay una condición fiscal cargada para este negocio: cargá primero los datos fiscales.';
  end if;
  if exists (select 1 from public.libros l join public.sujetos s on s.id = l.sujeto_id
    where s.contribuyente_id = v_contribuyente and l.sin_inscripcion_previa) then
    raise sqlstate 'FZ409' using message = 'No se puede cargar una condición anterior: los días previos quedaron declarados sin inscripción.';
  end if;$q$]]);
-- Fecha de vigencia de los datos fiscales.
select finperz_privado.parchear_funcion_428('finperz_privado.validar_datos_fiscales(jsonb,boolean)', array[
  array[$q$  if jsonb_typeof(v_fiscal) is distinct from 'object' then
    raise sqlstate 'FZ400' using message = 'fiscal: cargá los datos fiscales o elegí cargarlos después.';
  end if;$q$,
    $q$  if jsonb_typeof(v_fiscal) is distinct from 'object' then
    raise sqlstate 'FZ400' using message = 'fiscal: cargá los datos fiscales o elegí cargarlos después.';
  end if;
  if v_fiscal ? 'desde' then
    if jsonb_typeof(v_fiscal->'desde') is distinct from 'string'
      or v_fiscal->>'desde' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise sqlstate 'FZ400' using message = 'fiscal.desde: indicá una fecha válida en formato AAAA-MM-DD.';
    end if;
    begin
      if to_char((v_fiscal->>'desde')::date, 'YYYY-MM-DD') <> v_fiscal->>'desde' then
        raise sqlstate 'FZ400' using message = 'fiscal.desde: indicá una fecha válida en formato AAAA-MM-DD.';
      end if;
    exception when others then
      raise sqlstate 'FZ400' using message = 'fiscal.desde: indicá una fecha válida en formato AAAA-MM-DD.';
    end;
  end if;$q$]]);
-- Contribuyente: bloquea libros de negocio (por id) y después contribuyentes (por id); si responder_negocio ya los bloqueó, no toma bloqueos nuevos.
drop function if exists finperz_privado.completar_contribuyente(uuid, jsonb, text);
create function finperz_privado.completar_contribuyente(p_id uuid, p_fiscal jsonb, p_cierre text, p_contribuyentes uuid[] default null, p_libros uuid[] default null)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_original public.contribuyentes;
  v_destino public.contribuyentes;
  v_existente uuid;
  v_unificar boolean;
  v_libros uuid[];
  v_cuit text := p_fiscal->>'cuit';
  v_cuit_previo text;
  v_desde date := coalesce(nullif(trim(p_fiscal->>'desde'), '')::date, finperz_privado.hoy_en_argentina());
begin
  select * into strict v_original from public.contribuyentes where id = p_id;
  v_cuit_previo := v_original.cuit;
  perform finperz_privado.exigir_dueno_del_contribuyente(p_id);
  if v_original.cuit is not null and v_original.cuit <> v_cuit then
    raise sqlstate 'FZ409' using message = 'fiscal.cuit: el negocio ya está asociado a otro CUIT.';
  end if;
  v_existente := finperz_privado.contribuyente_del_dueno(auth.uid(), v_cuit, v_original.tipo);
  v_unificar := v_original.cuit is null and v_existente is not null and v_existente <> p_id;
  select coalesce(array_agg(l.id order by l.id), '{}') into v_libros
    from public.libros l join public.sujetos s on s.id = l.sujeto_id
    where s.clase = 'negocio'
      and (s.contribuyente_id = p_id or (v_unificar and s.contribuyente_id = v_existente));
  if p_contribuyentes is not null then
    if array(select distinct x from unnest(p_contribuyentes) x where x is not null order by x)
      is distinct from array(select distinct x from unnest(case when v_unificar then array[p_id, v_existente] else array[p_id] end) x where x is not null order by x)
      or v_libros is distinct from array(select distinct x from unnest(coalesce(p_libros, '{}'::uuid[])) x where x is not null order by x) then
      raise sqlstate 'FZ409' using message = 'Tus datos fiscales cambiaron mientras los guardabas. Revisá el negocio y volvé a intentar.';
    end if;
  else
    perform 1 from public.libros where id = any(v_libros) order by id for update;
    perform 1 from public.contribuyentes
      where id = p_id or (v_unificar and id = v_existente) order by id for update;
  end if;
  select * into v_original from public.contribuyentes where id = p_id;
  if not found then
    raise sqlstate 'FZ409' using message = 'Tus datos fiscales cambiaron mientras los guardabas. Revisá el negocio y volvé a intentar.';
  end if;
  begin
    perform finperz_privado.exigir_dueno_del_contribuyente(p_id);
  exception when insufficient_privilege then
    raise sqlstate 'FZ409' using message = 'Tus datos fiscales cambiaron mientras los guardabas. Revisá el negocio y volvé a intentar.';
  end;
  if v_original.cuit is distinct from v_cuit_previo
    or (v_original.cuit is not null and v_original.cuit <> v_cuit)
    or finperz_privado.contribuyente_del_dueno(auth.uid(), v_cuit, v_original.tipo) is distinct from v_existente
    or (v_original.cuit is null and v_existente is not null and v_existente <> p_id) is distinct from v_unificar
    or (select coalesce(array_agg(l.id order by l.id), '{}')
        from public.libros l join public.sujetos s on s.id = l.sujeto_id
        where s.clase = 'negocio'
          and (s.contribuyente_id = p_id or (v_unificar and s.contribuyente_id = v_existente))) is distinct from v_libros then
    raise sqlstate 'FZ409' using message = 'Tus datos fiscales cambiaron mientras los guardabas. Revisá el negocio y volvé a intentar.';
  end if;
  if v_unificar then
    perform finperz_privado.exigir_dueno_del_contribuyente(v_existente);
    select * into strict v_destino from public.contribuyentes where id = v_existente;
    if v_original.situacion_fiscal = 'no_inscripto' and exists (
      select 1 from public.asientos a join public.libros l on l.id = a.libro_id
        join public.sujetos s on s.id = l.sujeto_id
      where s.contribuyente_id = p_id and a.tipo = 'apertura') then
      raise sqlstate 'FZ409' using message = 'Ese CUIT ya está cargado en otro negocio con su propia historia fiscal. Revisalo antes de unificar un libro ya abierto.';
    end if;
    if (v_original.forma is not null and v_destino.forma is not null and v_original.forma <> v_destino.forma)
      or exists (select 1 from public.condiciones_fiscales where contribuyente_id = p_id) then
      raise sqlstate 'FZ409' using message = 'Ese CUIT ya existe y este contribuyente tiene datos propios. Revisalos antes de unificarlos.';
    end if;
    if not exists (select 1 from public.socios where contribuyente_id = v_existente) then
      update public.socios set contribuyente_id = v_existente where contribuyente_id = p_id;
    elsif exists (select 1 from public.socios where contribuyente_id = p_id) then
      if exists (
        select cuit, nombre, porcentaje_centesimos from public.socios where contribuyente_id = p_id
        except
        select cuit, nombre, porcentaje_centesimos from public.socios where contribuyente_id = v_existente
      ) or (select count(*) from public.socios where contribuyente_id = p_id)
        <> (select count(*) from public.socios where contribuyente_id = v_existente) then
        raise sqlstate 'FZ409' using message = 'socios: ese CUIT ya tiene otros socios cargados.';
      end if;
      delete from public.socios where contribuyente_id = p_id;
    end if;
    update public.contribuyentes set forma = coalesce(forma, v_original.forma), titular = coalesce(titular, v_original.titular)
      where id = v_existente;
    update public.sujetos set contribuyente_id = v_existente where contribuyente_id = p_id;
    delete from public.contribuyentes where id = p_id;
    p_id := v_existente;
  elsif v_original.situacion_fiscal = 'no_inscripto' then
    update public.libros set sin_inscripcion_previa = true where id = any(v_libros);
  end if;
  perform finperz_privado.registrar_condicion_inicial(
    p_id, p_fiscal->>'condicion_iva', p_fiscal->>'categoria', p_fiscal->>'actividad', v_desde);
  update public.contribuyentes set cuit = v_cuit,
    razon_social = coalesce(razon_social, btrim(p_fiscal->>'razon_social')),
    regimen_iibb = coalesce(regimen_iibb, p_fiscal->>'regimen_iibb'),
    cierre_ejercicio = coalesce(cierre_ejercicio, p_cierre),
    semaforo_monotributo = p_fiscal->>'condicion_iva' = 'monotributo',
    situacion_fiscal = 'declarada'
    where id = p_id;
  return p_id;
end;
$$;

create or replace function finperz_privado.completar_datos_fiscales(p_sujeto uuid, p_fiscal jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_negocio public.sujetos;
  v_cierre text;
  v_id uuid;
  v_avisos jsonb := '[]';
begin
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  perform finperz_privado.coordinar_altas_del_titular();
  select * into strict v_negocio from public.sujetos where id = p_sujeto and clase = 'negocio';
  v_cierre := finperz_privado.validar_datos_fiscales(p_fiscal, v_negocio.tipo = 'persona_humana');
  v_id := finperz_privado.completar_contribuyente(v_negocio.contribuyente_id, p_fiscal, v_cierre);
  if p_fiscal->>'condicion_iva' = 'responsable_inscripto' and exists (
    select 1 from public.sujetos s
      join public.libros l on l.sujeto_id = s.id
      join public.aperturas a on a.libro_id = l.id
      join public.stock_inicial si on si.libro_id = l.id
      join public.condiciones_fiscales f on f.contribuyente_id = s.contribuyente_id
        and f.condicion = 'responsable_inscripto'
        and f.desde <= l.fecha_arranque and (f.hasta is null or f.hasta > l.fecha_arranque)
    where s.contribuyente_id = v_id and s.clase = 'negocio'
      and si.modo in ('detalle', 'total')
      and si.criterio_valuacion = 'ultimo_costo_con_iva' and coalesce(si.total_centavos, 0) > 0) then
    v_avisos := v_avisos || jsonb_build_array('Tu stock inicial se cargó por el total pagado. Como responsable inscripto puede corresponder otro valor: revisalo con tu contador. No lo cambiamos solo.');
  end if;
  perform finperz_privado.auditar(p_sujeto, 'completar_datos_fiscales',
    jsonb_build_object('contribuyente_id', v_id));
  return jsonb_build_object('sujeto_id', p_sujeto, 'contribuyente_id', v_id,
    'situacion_fiscal', 'declarada', 'avisos', v_avisos);
end;
$$;

-- Alta de negocio: acepta «no_inscripto» como tercera respuesta. Avisos y pendientes se distinguen por situación.
select finperz_privado.parchear_funcion_428('finperz_privado.responder_negocio(jsonb)', array[
  array[$q$  v_existente public.contribuyentes;
begin$q$, $q$  v_existente public.contribuyentes;
  v_otro uuid;
  v_bloqueados uuid[];
  v_libros_bloqueados uuid[];
begin$q$],
  array[$q$  -- Datos fiscales: ahora o después.
  if p_datos->>'datos_fiscales' is null or p_datos->>'datos_fiscales' not in ('ahora', 'despues') then
    raise sqlstate 'FZ400' using message = 'datos_fiscales: elegí ahora o despues.';
  end if;
  if p_datos->>'datos_fiscales' = 'despues' then
    if v_fiscal is not null and v_fiscal <> 'null'::jsonb then
      raise sqlstate 'FZ400' using message = 'fiscal: si elegís cargarlos después, no mandes datos fiscales.';
    end if;
    v_fiscal := null;
  else$q$, $q$  -- Datos fiscales: ahora, después o todavía no inscripto.
  if p_datos->>'datos_fiscales' is null or p_datos->>'datos_fiscales' not in ('ahora', 'despues', 'no_inscripto') then
    raise sqlstate 'FZ400' using message = 'datos_fiscales: elegí ahora, despues o no_inscripto.';
  end if;
  if p_datos->>'datos_fiscales' in ('despues', 'no_inscripto') then
    if v_fiscal is not null and v_fiscal <> 'null'::jsonb then
      raise sqlstate 'FZ400' using message = case when p_datos->>'datos_fiscales' = 'no_inscripto'
        then 'fiscal: si elegís que todavía no estás inscripto, no mandes datos fiscales.'
        else 'fiscal: si elegís cargarlos después, no mandes datos fiscales.' end;
    end if;
    v_fiscal := null;
  else$q$],
  array[$q$    insert into public.contribuyentes (tipo, forma, titular, titular_id)
    values (v_tipo, v_forma, case when v_humana then v_cuestionario.nombre end,
      case when v_humana then auth.uid() end)
    returning id into v_contribuyente;$q$, $q$    insert into public.contribuyentes (tipo, forma, titular, titular_id, situacion_fiscal)
    values (v_tipo, v_forma, case when v_humana then v_cuestionario.nombre end,
      case when v_humana then auth.uid() end,
      case when p_datos->>'datos_fiscales' = 'no_inscripto' then 'no_inscripto'
        when p_datos->>'datos_fiscales' = 'ahora' then 'declarada' else 'despues' end)
    returning id into v_contribuyente;
    v_bloqueados := array[v_contribuyente];
    v_libros_bloqueados := '{}'::uuid[];$q$],
  array[$q$    select * into strict v_existente from public.contribuyentes where id = v_contribuyente for update;
    perform finperz_privado.exigir_dueno_del_contribuyente(v_contribuyente);
    if (v_existente.tipo <> v_tipo and (v_existente.forma is not null or v_existente.cuit is not null))
      or (v_existente.forma is not null and v_existente.forma <> v_forma) then
      raise sqlstate 'FZ409' using message = 'forma: ese contribuyente ya está cargado con otra forma.';
    end if;
    update public.contribuyentes set tipo = v_tipo, forma = coalesce(forma, v_forma),
      titular_id = case when v_humana then auth.uid() end,
      titular = coalesce(titular, case when v_humana then v_cuestionario.nombre end)
      where id = v_contribuyente;$q$, $q$    v_otro := finperz_privado.contribuyente_del_dueno(auth.uid(), v_fiscal->>'cuit', v_tipo);
    select coalesce(array_agg(x order by x), '{}'::uuid[]) into v_bloqueados
      from (select distinct x from unnest(array[v_contribuyente, v_otro]) x where x is not null) d(x);
    select coalesce(array_agg(l.id order by l.id), '{}'::uuid[]) into v_libros_bloqueados
      from public.libros l join public.sujetos s on s.id = l.sujeto_id
      where s.clase = 'negocio' and s.contribuyente_id = any(v_bloqueados);
    perform 1 from public.libros where id = any(v_libros_bloqueados) order by id for update;
    perform 1 from public.contribuyentes c
      where c.id = any(v_bloqueados) order by c.id for update;
    select * into strict v_existente from public.contribuyentes where id = v_contribuyente;
    perform finperz_privado.exigir_dueno_del_contribuyente(v_contribuyente);
    if (v_existente.tipo <> v_tipo and (v_existente.forma is not null or v_existente.cuit is not null))
      or (v_existente.forma is not null and v_existente.forma <> v_forma) then
      raise sqlstate 'FZ409' using message = 'forma: ese contribuyente ya está cargado con otra forma.';
    end if;
    if p_datos->>'datos_fiscales' = 'no_inscripto'
      and (v_existente.situacion_fiscal = 'declarada' or v_existente.cuit is not null) then
      raise sqlstate 'FZ409' using message = 'situacion_fiscal: ese contribuyente ya tiene datos fiscales cargados.';
    end if;
    update public.contribuyentes set tipo = v_tipo, forma = coalesce(forma, v_forma),
      titular_id = case when v_humana then auth.uid() end,
      titular = coalesce(titular, case when v_humana then v_cuestionario.nombre end),
      situacion_fiscal = case when p_datos->>'datos_fiscales' = 'no_inscripto' then 'no_inscripto' else situacion_fiscal end
      where id = v_contribuyente;$q$],
  array[$q$  if v_fiscal is not null then
    v_contribuyente := finperz_privado.completar_contribuyente(v_contribuyente, v_fiscal, v_cierre);
  end if;$q$, $q$  if v_fiscal is not null then
    v_contribuyente := finperz_privado.completar_contribuyente(v_contribuyente, v_fiscal, v_cierre,
      v_bloqueados, v_libros_bloqueados);
  end if;$q$],
  array[$q$  if v_condicion is null then
    v_pendientes := v_pendientes || jsonb_build_array(jsonb_build_object('codigo', 'datos_fiscales', 'texto', 'Faltan tus datos fiscales'));
  end if;$q$, $q$  if v_condicion is null then
    v_pendientes := v_pendientes || jsonb_build_array(jsonb_build_object('codigo', 'datos_fiscales', 'texto', 'Faltan tus datos fiscales'));
    v_avisos := v_avisos || jsonb_build_array(case (select situacion_fiscal from public.contribuyentes where id = v_contribuyente)
      when 'no_inscripto' then 'Anotamos que todavía no estás inscripto. Podés seguir: registramos compras y ventas por el total. Cuando te inscribas, cargá tu condición y desde cuándo rige. Tu contador te puede orientar.'
      else 'Falta tu condición fiscal. Mientras tanto registramos por el total y sin cuentas de IVA. Completala cuando quieras.' end);
  end if;$q$]]);

drop function finperz_privado.parchear_funcion_428(regprocedure, text[]);

-- 5. Permisos: la firma nueva conserva el revoke de la vieja (20261204140000): nace sin ejecución para los roles de aplicación.
revoke all on function finperz_privado.verificar_situacion_fiscal()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
revoke all on function finperz_privado.completar_contribuyente(uuid, jsonb, text, uuid[], uuid[])
  from public, anon, authenticated, service_role, finperz_mcp;

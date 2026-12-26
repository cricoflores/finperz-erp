-- #395-A (parte de #395): cargar una condición fiscal anterior a la primera registrada.
-- La historia es del contribuyente (CUIT), no de un negocio. Solo la carga una persona dueña de todos sus negocios.
-- No se puede adelantar el inicio a un rango que incluya días como responsable inscripto hasta que exista el IVA.

-- 1. La carga de la condición anterior. Inserta por detrás de la primera vigencia, con "hasta" exclusivo.
create function finperz_privado.cargar_condicion_fiscal_anterior(
  p_sujeto uuid, p_condicion text, p_categoria text, p_desde date, p_primera_desde date
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_actor record;
  v_contribuyente uuid;
  v_primera public.condiciones_fiscales;
  v_condicion text := trim(p_condicion);
  v_categoria text := nullif(trim(p_categoria), '');
begin
  select * into v_actor from finperz_privado.contexto_actor();
  if public.correo_verificado() is null or v_actor.actor_tipo <> 'persona'
    or v_actor.canal = 'mcp' or auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege;
  end if;
  if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;
  perform finperz_privado.coordinar_altas_del_titular();

  select c.id into strict v_contribuyente
    from public.contribuyentes c join public.sujetos s on s.contribuyente_id = c.id
    where s.id = p_sujeto for update of c;
  perform finperz_privado.exigir_dueno_del_contribuyente(v_contribuyente);

  select * into strict v_primera from public.condiciones_fiscales
    where contribuyente_id = v_contribuyente order by desde limit 1;
  if v_primera.desde is distinct from p_primera_desde then
    raise sqlstate 'FZ409' using constraint = 'historia_fiscal_cambiada',
      message = 'Tu historia fiscal cambió. Revisala de nuevo.';
  end if;
  if p_desde is null or p_desde >= v_primera.desde then
    raise sqlstate 'FZ400' using message = 'desde: tiene que ser anterior a la primera condición fiscal registrada.';
  end if;
  if v_condicion is null or v_condicion = '' or length(v_condicion) > 80 then
    raise sqlstate 'FZ400' using message = 'condicion: indicá la condición fiscal (hasta 80 caracteres).';
  end if;
  if v_condicion not in ('monotributo', 'responsable_inscripto', 'exento') then
    raise sqlstate 'FZ400' using message = 'condicion: elegí monotributo, responsable_inscripto o exento.';
  end if;
  if length(coalesce(v_categoria, '')) > 40 then
    raise sqlstate 'FZ400' using message = 'categoria: indicá una categoría de hasta 40 caracteres.';
  end if;
  if v_condicion = 'monotributo' and (v_categoria is null or v_categoria !~ '^[A-K]$') then
    raise sqlstate 'FZ400' using message = 'categoria: elegí la categoría del monotributo, de la A a la K.';
  end if;
  if (v_condicion, v_categoria) is not distinct from (v_primera.condicion, v_primera.categoria) then
    raise sqlstate 'FZ409' using constraint = 'misma_condicion_fiscal',
      message = 'Ya es la misma condición fiscal: confirmá que era la misma al adelantar el inicio.';
  end if;

  insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde, hasta)
  values (v_contribuyente, v_condicion, v_categoria, p_desde, v_primera.desde);
  perform finperz_privado.auditar(p_sujeto, 'cargar_condicion_fiscal_anterior', jsonb_build_object(
    'contribuyente_id', v_contribuyente, 'condicion', v_condicion, 'categoria', v_categoria,
    'desde', p_desde, 'hasta', v_primera.desde));
end;
$$;

revoke all on function finperz_privado.cargar_condicion_fiscal_anterior(uuid, text, text, date, date)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- 2. La rama propia en el despachador, sin reescribir las demás.
do $parche$
declare
  v_def text := pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure);
  c_ancla constant text := $q$    when 'cambiar_condicion_fiscal' then$q$;
begin
  if length(v_def) - length(replace(v_def, c_ancla, '')) <> length(c_ancla) then
    raise exception 'Falta el ancla única % en ejecutar_comando', c_ancla;
  end if;
  execute replace(v_def, c_ancla, $q$    when 'cargar_condicion_fiscal_anterior' then
      perform finperz_privado.cargar_condicion_fiscal_anterior(v_sujeto,
        p_datos->>'condicion', p_datos->>'categoria', (p_datos->>'desde')::date, (p_datos->>'primera_desde')::date);
      respuesta := '{}';
$q$ || c_ancla);
end;
$parche$;

-- 3. Freno del adelanto: si cualquier día del rango [fecha nueva, inicio actual) cae en una vigencia
-- responsable inscripto, no se permite hasta que exista el IVA. "hasta" es exclusivo.
do $parche$
declare
  v_def text := pg_get_functiondef('finperz_privado.revisar_cambio_inicio(public.libros,jsonb,jsonb)'::regprocedure);
  c_ancla constant text := $q$    if v_fecha >= p_libro.fecha_arranque then
      bloqueos := bloqueos || jsonb_build_object('codigo', 'fecha_no_anterior', 'mensaje', format(
        'La nueva fecha de inicio tiene que ser anterior al inicio actual (%s).', to_char(p_libro.fecha_arranque, 'DD/MM/YYYY')));
    end if;$q$;
  c_nuevo constant text := c_ancla || $q$
    if v_fecha < p_libro.fecha_arranque and v_sujeto.contribuyente_id is not null and exists (
      select 1 from public.condiciones_fiscales f
      where f.contribuyente_id = v_sujeto.contribuyente_id and f.condicion = 'responsable_inscripto'
        and f.desde < p_libro.fecha_arranque and coalesce(f.hasta, 'infinity'::date) > v_fecha
    ) then
      bloqueos := bloqueos || jsonb_build_object('codigo', 'inicio_responsable_inscripto',
        'mensaje', 'No se puede adelantar el inicio: en alguno de los días que sumás eras Responsable Inscripto y el sistema todavía no lleva el IVA.');
    end if;$q$;
begin
  if length(v_def) - length(replace(v_def, c_ancla, '')) <> length(c_ancla) then
    raise exception 'Falta el ancla única del control de fecha en revisar_cambio_inicio';
  end if;
  execute replace(v_def, c_ancla, c_nuevo);
end;
$parche$;

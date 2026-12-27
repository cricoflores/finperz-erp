-- #450 · Una condición fiscal guardada que no es ninguna de las tres conocidas no se interpreta: mientras exista,
-- no se valúa el stock inicial ni se abre el libro. «Todavía no estoy inscripto» y «no cargada» no son un error y no frenan.
-- Lo ya registrado no se modifica.

-- 1. El predicado mira toda la historia, también las filas cerradas. La categoría no cambia la valuación: no se mira.
create function finperz_privado.contribuyente_tiene_condicion_no_reconocida(p_contribuyente uuid)
returns boolean language sql stable set search_path = '' as $$
  select p_contribuyente is not null and exists (
    select 1 from public.condiciones_fiscales f
    where f.contribuyente_id = p_contribuyente
      and (f.condicion is null or f.condicion not in ('monotributo', 'responsable_inscripto', 'exento'))
  );
$$;

create function finperz_privado.exigir_condicion_fiscal_reconocida(p_sujeto uuid)
returns void language plpgsql stable set search_path = '' as $$
declare v_contribuyente uuid;
begin
  select contribuyente_id into v_contribuyente from public.sujetos where id = p_sujeto;
  if finperz_privado.contribuyente_tiene_condicion_no_reconocida(v_contribuyente) then
    raise exception using errcode = 'FZ409', constraint = 'condicion_fiscal_no_reconocida',
      message = 'La condición fiscal guardada de este negocio tiene un error. Hasta corregirlo no se puede cargar el stock ni abrir el libro, y no se guardó nada. Pedile a quien te da soporte que la corrija y volvé a intentar.';
  end if;
end;
$$;

-- 2. El criterio de valuación deja de tomar cualquier texto como «sin IVA». Las demás ramas son las de #428.
create or replace function finperz_privado.criterio_de_valuacion(p_sujeto uuid, p_fecha date)
returns text language sql stable set search_path = '' as $$
  select case
    when finperz_privado.contribuyente_tiene_condicion_no_reconocida(c.id) then null
    when f.condicion = 'monotributo' then 'ultimo_costo_con_iva'
    when f.condicion in ('responsable_inscripto', 'exento') then 'ultimo_costo_sin_iva'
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

-- 3. Los frenos, antes de cualquier escritura. «Lo cargo después» no valúa nada y sigue permitido, con criterio vacío.
-- Adelantar el inicio de un libro ya abierto conserva su propio freno, por los días que se suman.
-- El segundo cambio conserva el rechazo por modo inválido ahora que el criterio también puede quedar vacío.
do $parche$
declare
  v_firma regprocedure; v_def text; v_par text[];
begin
  foreach v_par slice 1 in array array[
    array['finperz_privado.guardar_stock_inicial(uuid,jsonb,text)',
      $q$  v_criterio := coalesce(finperz_privado.criterio_de_valuacion(v_libro.sujeto_id, v_libro.fecha_arranque),$q$,
      $q$  if v_modo in ('detalle', 'total') then
    perform finperz_privado.exigir_condicion_fiscal_reconocida(v_libro.sujeto_id);
  end if;
  v_criterio := coalesce(finperz_privado.criterio_de_valuacion(v_libro.sujeto_id, v_libro.fecha_arranque),$q$],
    array['finperz_privado.guardar_stock_inicial(uuid,jsonb,text)',
      $q$  if v_modo is distinct from 'despues' and v_criterio is null then$q$,
      $q$  if v_modo in ('detalle', 'total') and v_criterio is null then$q$],
    array['finperz_privado.abrir_libro(uuid,jsonb,text)',
      $q$  if not v_cambio then perform finperz_privado.preparar_apertura_espejo(p_libro); end if;$q$,
      $q$  if not v_cambio then
    perform finperz_privado.exigir_condicion_fiscal_reconocida(v_sujeto.id);
    perform finperz_privado.preparar_apertura_espejo(p_libro);
  end if;$q$]] loop
    v_firma := v_par[1]::regprocedure;
    v_def := pg_get_functiondef(v_firma);
    if length(v_def) - length(replace(v_def, v_par[2], '')) <> length(v_par[2]) then
      raise exception 'Falta el ancla única % en %', v_par[2], v_firma;
    end if;
    execute replace(v_def, v_par[2], v_par[3]);
  end loop;
end;
$parche$;

-- 4. Son piezas internas de los comandos: ningún rol las llama directo.
revoke all on function finperz_privado.contribuyente_tiene_condicion_no_reconocida(uuid),
  finperz_privado.exigir_condicion_fiscal_reconocida(uuid), finperz_privado.criterio_de_valuacion(uuid, date),
  finperz_privado.guardar_stock_inicial(uuid, jsonb, text), finperz_privado.abrir_libro(uuid, jsonb, text)
from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

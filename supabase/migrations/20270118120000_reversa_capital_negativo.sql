-- #401-A · Con apertura negativa se puede revertir una carga a mano en Capital o un aporte vinculado, y el rechazo de una devolución explica
-- por qué. Lo disponible para devolver no cambia, y esta migración no corrige ni marca libros existentes.

-- 1. Lo que la persona titular tiene puesto: el Capital menos lo devuelto, sin contar lo que el negocio debía de más al arrancar.
create function finperz_privado.inversion_puesta(p_negocio_libro_id uuid)
returns bigint language sql stable set search_path = '' as $$
  select (select coalesce(sum(r.haber - r.debe), 0) from public.renglones r
      where r.cuenta_id = (finperz_privado.cuenta_por_rol(p_negocio_libro_id, 'capital')).id)::bigint
    - (select coalesce(sum(ov.monto_devolucion_centavos), 0) from public.operaciones_vinculadas ov
      where ov.negocio_libro_id = p_negocio_libro_id and ov.tipo = 'retiro'
        and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id))::bigint
    + greatest(-finperz_privado.capital_de_apertura(p_negocio_libro_id), 0);
$$;

-- 2. Contra qué se controla una reversa. Con una devolución vigente rige lo mismo que para devolver: si no, quedaría en pie una devolución que
-- nunca se habría permitido. Sin ninguna, vale lo puesto, que sale del Capital crudo: lo disponible ya viene recortado en cero y sumarle el
-- piso dejaría la inversión negativa.
create function finperz_privado.disponibles_para_reversa(p_negocio_libro_id uuid)
returns table (
  ganancia_disponible bigint,
  inversion_negocio_disponible bigint,
  inversion_personal_saldo bigint,
  inversion_disponible bigint,
  prestamo_a_negocio_disponible bigint,
  prestamo_de_negocio_disponible bigint
)
language sql stable set search_path = '' as $$
  select d.ganancia_disponible,
    case when exists (
      select 1 from public.operaciones_vinculadas ov
      where ov.negocio_libro_id = p_negocio_libro_id and ov.tipo = 'retiro' and ov.monto_devolucion_centavos > 0
        and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)
    ) then d.inversion_negocio_disponible else greatest(finperz_privado.inversion_puesta(p_negocio_libro_id), 0) end,
    d.inversion_personal_saldo, d.inversion_disponible, d.prestamo_a_negocio_disponible, d.prestamo_de_negocio_disponible
  from finperz_privado.disponibles_negocio_para_retiro(p_negocio_libro_id, null, null) d;
$$;

-- 3. Lo mismo para el aviso de «Mis finanzas» (#401-B). Vacío si no es titular o si el negocio no arrancó en negativo.
create function public.inversion_puesta_personal(p_negocio_libro_id uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select finperz_privado.inversion_puesta(l.id) from public.libros l
  where l.id = p_negocio_libro_id and l.plan = 'negocio' and public.es_dueno(l.sujeto_id) and finperz_privado.capital_de_apertura(l.id) < 0;
$$;

-- 4. Cambios sobre las funciones vigentes.
create function finperz_privado.parchear_funcion_401(p_firma regprocedure, p_pares text[])
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma); i integer;
begin
  for i in 1..array_length(p_pares, 1) loop
    if (length(v_def) - length(replace(v_def, p_pares[i][1], ''))) <> length(p_pares[i][1]) then
      raise exception 'Falta el ancla única % en %', i, p_firma; end if;
    v_def := replace(v_def, p_pares[i][1], p_pares[i][2]);
  end loop;
  execute v_def;
end;
$$;

select finperz_privado.parchear_funcion_401('finperz_privado.proteger_reversa_saldo_espejo()', array[
  array['finperz_privado.disponibles_negocio_para_retiro(new.libro_id, null, null)', 'finperz_privado.disponibles_para_reversa(new.libro_id)'],
  array['finperz_privado.disponibles_negocio_para_retiro(v_op.negocio_libro_id, null, null)',
    'finperz_privado.disponibles_para_reversa(v_op.negocio_libro_id)']]);

-- Rechaza lo mismo que el control que sigue y con el mismo código: solo cambia el texto, y solo para la persona titular cuando lo que limita
-- es cómo arrancó el negocio. Si lo que falta es ganancia, contesta el control de siempre.
select finperz_privado.parchear_funcion_401('finperz_privado.registrar_operacion_vinculada(jsonb,text,text)', array[
  array[$q$      v_devolucion := v_monto - v_ganancia;
    end if;
$q$, $q$      v_devolucion := v_monto - v_ganancia;
    end if;
    if v_es_dueno_negocio and v_ganancia <= v_disp.ganancia_disponible and v_devolucion > v_disp.inversion_disponible
      and v_disp.inversion_disponible = v_disp.inversion_negocio_disponible
      and finperz_privado.capital_de_apertura(v_negocio_libro.id) < 0 and finperz_privado.inversion_puesta(v_negocio_libro.id) > 0 then
      raise sqlstate 'FZ409' using constraint = 'retiro_supera_inversion_disponible',
        message = format('Pusiste $ %s. Hoy %s porque el negocio arrancó debiendo más de lo que tenía.',
          finperz_privado.formato_pesos_ar(finperz_privado.inversion_puesta(v_negocio_libro.id)),
          case when v_disp.inversion_disponible = 0 then 'no podés pedir devolución'
            else format('podés pedir hasta $ %s', finperz_privado.formato_pesos_ar(v_disp.inversion_disponible)) end);
    end if;
$q$]]);
drop function finperz_privado.parchear_funcion_401(regprocedure, text[]);

revoke all on function finperz_privado.inversion_puesta(uuid), finperz_privado.disponibles_para_reversa(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
revoke all on function public.inversion_puesta_personal(uuid) from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.inversion_puesta_personal(uuid) to authenticated;

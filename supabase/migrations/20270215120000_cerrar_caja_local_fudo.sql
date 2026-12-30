-- #519 · Cerrar la caja local en negocios con Fudo: Mis finanzas, salida a una persona y Libro diario.
-- Parches aditivos por ancla única sobre la última versión de cada función (nunca create or replace).

do $parche$
declare
  v_funcion regprocedure;
  v_def text;
  v_ancla text;
  v_nuevo text;
  v_mensaje text := 'La caja local se mueve solo desde Fudo y la Bandeja, o por arqueo. Para efectivo fuera de Fudo, usá Caja administración.';
begin
  -- 1. registrar_operacion_vinculada: cuenta_negocio_id de caja local en negocio con Fudo.
  v_funcion := 'finperz_privado.registrar_operacion_vinculada(jsonb,text,text)'::regprocedure;
  v_def := pg_get_functiondef(v_funcion);
  v_ancla := E'\n  v_cta_capital := finperz_privado.cuenta_por_rol(v_negocio_libro.id, \'capital\');\n';
  v_nuevo := E'\n  if v_cta_negocio.rol = \'caja\' and finperz_privado.cierre_usa_fudo(v_negocio_libro.id, date_trunc(\'month\', v_fecha::timestamp)::date) then\n    raise sqlstate \'FZ400\' using constraint = \'caja_local_solo_fudo\',\n      message = \'' || v_mensaje || E'\';\n  end if;\n'
    || E'\n  v_cta_capital := finperz_privado.cuenta_por_rol(v_negocio_libro.id, \'capital\');\n';
  if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
    raise exception '#519: no se encontró una única vez el ancla en %:%', v_funcion, v_ancla;
  end if;
  execute replace(v_def, v_ancla, v_nuevo);

  -- 2 y 3. registrar_salida_persona y proponer_salida_persona: cuenta_medio_id de caja local en negocio con Fudo.
  v_ancla := E'  if not found then\n    raise sqlstate \'FZ400\' using message = \'cuenta_medio_id: elegí un medio de pago activo e imputable en pesos del libro (Caja, Banco o billetera disponible).\';\n  end if;\n';
  v_nuevo := v_ancla
    || E'\n  if v_cta_medio.rol = \'caja\' and finperz_privado.cierre_usa_fudo(v_libro_id, date_trunc(\'month\', coalesce(v_fecha, finperz_privado.hoy_en_argentina())::timestamp)::date) then\n    raise sqlstate \'FZ400\' using constraint = \'caja_local_solo_fudo\',\n      message = \'' || v_mensaje || E'\';\n  end if;\n';
  foreach v_funcion in array array[
    'finperz_privado.registrar_salida_persona(jsonb,text,text)'::regprocedure,
    'finperz_privado.proponer_salida_persona(jsonb,text,text)'::regprocedure
  ] loop
    v_def := pg_get_functiondef(v_funcion);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception '#519: no se encontró una única vez el ancla en %', v_funcion;
    end if;
    execute replace(v_def, v_ancla, v_nuevo);
  end loop;

  -- 4. registrar_asiento: cualquier renglón con caja local en negocio con Fudo, solo en asientos manuales.
  v_funcion := 'finperz_privado.registrar_asiento(uuid,date,text,text,jsonb,text,text)'::regprocedure;
  v_def := pg_get_functiondef(v_funcion);
  v_ancla := E'    select * into v_cuenta from public.cuentas where id = v_renglon.cuenta_id and libro_id = p_libro;\n    if not found or not v_cuenta.imputable then\n      raise sqlstate \'FZ400\' using message = format(\'Renglón %s: la cuenta no es imputable en este libro.\', v_renglon.orden);\n    end if;\n';
  v_nuevo := v_ancla
    || E'\n    if v_libro.plan = \'negocio\' and p_tipo = \'manual\' and v_cuenta.rol = \'caja\'\n       and finperz_privado.cierre_usa_fudo(p_libro, date_trunc(\'month\', p_fecha::timestamp)::date) then\n      raise sqlstate \'FZ400\' using constraint = \'caja_local_solo_fudo\',\n        message = \'' || v_mensaje || E'\';\n    end if;\n';
  if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
    raise exception '#519: no se encontró una única vez el ancla en %', v_funcion;
  end if;
  execute replace(v_def, v_ancla, v_nuevo);
end;
$parche$;

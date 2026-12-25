-- #334: el rechazo del motor nombra la pantalla nueva «Configuración de Fudo».
do $$
declare
  v_firma regprocedure := 'finperz_privado.confirmar_propuestas(uuid,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_firma);
  v_viejo text := 'Asignalo en Medios de pago';
  v_nuevo text := 'Asignalo en Configuración de Fudo';
begin
  if (length(v_def) - length(replace(v_def, v_viejo, ''))) <> length(v_viejo) then
    raise exception 'Se esperaba una sola vez el texto viejo en %', v_firma;
  end if;
  execute replace(v_def, v_viejo, v_nuevo);
end;
$$;

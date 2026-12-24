-- #353: la apertura no se traba si el código de la cuenta de un socio lo ocupa otra cuenta.
-- La regla del código, una sola vez: 49 + el número del socio; si está ocupado, el próximo libre del rubro, dejando para el final los
-- números de otros socios. `p_reservados` son los códigos que ya se asignaron en el mismo armado y todavía no están en la base.
create function finperz_privado.codigo_libre_socio(p_libro uuid, p_rubro text, p_socio uuid, p_reservados text[] default '{}')
returns text language plpgsql stable set search_path = '' as $$
declare v_codigo text;
begin
  select p_rubro || '.' || lpad((49 + orden)::text, 2, '0') into v_codigo from public.socios where id = p_socio;
  if v_codigo = any(p_reservados) or exists (select 1 from public.cuentas where libro_id = p_libro and codigo = v_codigo) then
    select min(p_rubro || '.' || n) into v_codigo from (select n from generate_series(50, 99) n
      where (p_rubro || '.' || n = any(p_reservados)) is not true
        and not exists (select 1 from public.cuentas c where c.libro_id = p_libro and c.codigo = p_rubro || '.' || n)
      order by exists (select 1 from public.socios yo join public.socios s on s.contribuyente_id = yo.contribuyente_id
        where yo.id = p_socio and s.orden = n - 49), n limit 1) libre;
    if v_codigo is null then
      raise sqlstate 'FZ409' using message = format('No quedan códigos libres bajo %s.', p_rubro);
    end if;
  end if;
  return v_codigo;
end;
$$;
revoke all on function finperz_privado.codigo_libre_socio(uuid, text, uuid, text[])
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

create function finperz_privado.parchear_funcion_353(p_firma regprocedure, p_de text, p_a text)
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma);
begin
  if cardinality(string_to_array(v_def, p_de)) <> 2 then raise exception 'Fragmento no encontrado una sola vez en %', p_firma; end if;
  execute replace(v_def, p_de, p_a);
end;
$$;
-- La cuenta que se crea al importar usa la regla común en lugar de su copia.
select finperz_privado.parchear_funcion_353('finperz_privado.asegurar_subcuenta_persona(uuid,text,uuid,uuid)',
  $q$      select min(v_padre.codigo || '.' || n) into v_codigo from (select n from generate_series(50, 99) n
        where not exists (select 1 from public.cuentas c where c.libro_id = p_libro and c.codigo = v_padre.codigo || '.' || n)
        order by exists (select 1 from public.socios yo join public.socios s on s.contribuyente_id = yo.contribuyente_id
          where yo.id = p_socio_id and s.orden = n - 49), n limit 1) libre;
      if v_codigo is null then
        raise sqlstate 'FZ409' using message = format('No quedan códigos libres bajo %s.', v_padre.codigo);
      end if;
$q$, $q$      v_codigo := finperz_privado.codigo_libre_socio(p_libro, v_padre.codigo, p_socio_id);
$q$);
-- La apertura busca primero la cuenta del socio; si no tiene, la crea con la regla común.
select finperz_privado.parchear_funcion_353('finperz_privado.filas_de_apertura(uuid)',
  $q$    v_cuenta := finperz_privado.cuenta_por_codigo(p_libro, v_socios.codigo || '.' || lpad((49 + v_item.orden)::text, 2, '0'));
$q$, $q$    v_cuenta := finperz_privado.cuenta_por_codigo(p_libro, coalesce(
      (select c.codigo from public.cuentas c where c.libro_id = p_libro and c.padre_id = v_socios.id and c.socio_id = v_item.id),
      finperz_privado.codigo_libre_socio(p_libro, v_socios.codigo, v_item.id, v_usados)));
    v_usados := v_usados || (v_cuenta->>'codigo');
$q$);
drop function finperz_privado.parchear_funcion_353(regprocedure, text, text);

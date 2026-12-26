-- #400-A · Lo que falta anotar en «Mis finanzas» ya no entra solo al cargar el stock o cambiar el inicio: primero se muestra y se confirma.
-- `espejo_sin_entrar` queda: la usa `descalces_del_titular` para saber si el Capital del negocio tiene cargas a mano.

-- 1. Cualquier diferencia frena. Si la persona titular la puede confirmar en «Mis finanzas» (#373), se la manda ahí; si no, sigue como antes.
-- Que no sea titular se mira siempre primero: a otra persona no se le dice nada del libro personal.
create or replace function finperz_privado.revisar_espejo(p_libro uuid, p_roles text[])
returns jsonb language sql stable set search_path = '' as $$
  select case when not bool_and(e.titular) then jsonb_build_object('codigo', 'solo_otro_titular', 'mensaje',
      'Con tu usuario no se pueden cambiar los saldos iniciales de este negocio. Pedíselo a la otra persona titular.')
    when bool_or(e.saldo <> e.esperado) then (
      select case when (d.v->>'puede_corregir')::boolean then jsonb_build_object('codigo', 'espejo_pendiente_confirmar', 'mensaje',
          format('Antes de cambiar el inicio, confirmá %s en Mis finanzas.', (
            select regexp_replace(string_agg('tu ' || (c->>'concepto'), ', ' order by o), ', ([^,]*)$', ' y \1')
              || case when count(*) = 1 then ' pendiente' else ' pendientes' end
            from jsonb_array_elements(d.v->'cuentas') with ordinality x(c, o))))
        else jsonb_build_object('codigo', 'espejo_descalzado', 'mensaje',
          'Lo que figura en «Mis finanzas» ya no coincidía con este negocio. Revisá la inversión y los préstamos entre los dos antes de cambiar los saldos iniciales.')
        end from (select finperz_privado.descalces_del_titular(p_libro) as v) d)
    end from finperz_privado.espejos_del_negocio(p_libro, p_roles) e;
$$;

-- 2. El stock que quedó para después mira las tres cuentas, porque se confirman juntas, y antes de saber el importe: con $ 0 también frena.
do $parche$
declare
  v_firma constant regprocedure := 'finperz_privado.guardar_stock_inicial(uuid,jsonb,text)';
  v_def text := pg_get_functiondef(v_firma); v_par text[];
begin
  foreach v_par slice 1 in array array[
    array[$q$      perform finperz_privado.bloquear_mis_finanzas(p_libro);
      v_bloqueo := finperz_privado.revisar_espejo(p_libro, array['inversion_negocios']);
      if v_bloqueo is not null then
        raise exception using errcode = 'FZ409', constraint = v_bloqueo->>'codigo', message = v_bloqueo->>'mensaje';
      end if;
$q$, ''],
    array[$q$  if v_apertura is not null and v_modo <> 'despues' then
$q$, $q$  if v_apertura is not null and v_modo <> 'despues' then
    perform finperz_privado.bloquear_mis_finanzas(p_libro);
    v_bloqueo := finperz_privado.revisar_espejo(p_libro, array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios']);
    if v_bloqueo is not null then
      raise exception using errcode = 'FZ409', constraint = v_bloqueo->>'codigo',
        message = replace(v_bloqueo->>'mensaje', 'Antes de cambiar el inicio,', 'Antes de cargar el stock,');
    end if;
$q$]] loop
    if length(v_def) - length(replace(v_def, v_par[1], '')) <> length(v_par[1]) then
      raise exception 'Falta el ancla única % en %', v_par[1], v_firma; end if;
    v_def := replace(v_def, v_par[1], v_par[2]);
  end loop;
  execute v_def;
end;
$parche$;

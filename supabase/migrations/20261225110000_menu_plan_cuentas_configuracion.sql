-- #305 · Menú: «Plan de cuentas» pasa a Configuración, queda fijo y sale «Nueva cuenta».

begin;

-- 1. Empresas que tenían Plan de cuentas oculto: el ítem vuelve a verse y no deja un valor viejo guardado.
update public.menu_empresa
set items_ocultos = array_remove(items_ocultos, 'plan-cuentas')
where 'plan-cuentas' = any(items_ocultos);

-- 2. El catálogo de ítems ocultables ya no incluye «plan-cuentas».
create or replace function finperz_privado.catalogo_menu_ocultable()
returns text[] language sql immutable set search_path = '' as $$
  select array[
    'resumen',
    'cajas', 'bancos', 'plataformas-cobro', 'plataformas-venta', 'deliverys',
    'cheques-propios', 'cheques-terceros',
    'compras', 'arqueo', 'financieros-varios',
    'pos',
    'productos-reventa', 'productos-fabricacion',
    'diario', 'mayor', 'resultado',
    'fudo', 'importar-planilla', 'imp-bancos',
    'ia', 'agentes'
  ]::text[];
$$;
revoke all on function finperz_privado.catalogo_menu_ocultable()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- 3. La guarda reconoce «plan-cuentas» como ítem fijo y saca «nueva-cuenta», que ya no está en el menú.
do $migracion$
declare
  v_funcion regprocedure := 'finperz_privado.guardar_menu_empresa(uuid,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_ancla text := $a$array['inicio', 'bandeja', 'cierre', 'medios-pago', 'nueva-cuenta', 'personalizar-menu']$a$;
  v_nuevo text := $n$array['inicio', 'bandeja', 'cierre', 'medios-pago', 'plan-cuentas', 'sucursales-turnos', 'personalizar-menu']$n$;
begin
  if (length(v_def) - length(replace(v_def, v_ancla, ''))) <> length(v_ancla) then
    raise exception 'No se encontró el array reservado esperado en %', v_funcion;
  end if;
  execute replace(v_def, v_ancla, v_nuevo);
end
$migracion$;

commit;

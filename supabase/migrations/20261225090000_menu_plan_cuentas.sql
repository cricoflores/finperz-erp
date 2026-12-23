-- #299 · Plan de cuentas B: suma el ítem ocultable «plan-cuentas» al catálogo de Personalizar menú.
begin;

create or replace function finperz_privado.catalogo_menu_ocultable()
returns text[] language sql immutable set search_path = '' as $$
  select array[
    'resumen',
    'cajas', 'bancos', 'plataformas-cobro', 'plataformas-venta', 'deliverys',
    'cheques-propios', 'cheques-terceros',
    'compras', 'arqueo', 'financieros-varios',
    'pos',
    'productos-reventa', 'productos-fabricacion',
    'diario', 'mayor', 'resultado', 'plan-cuentas',
    'fudo', 'importar-planilla', 'imp-bancos',
    'ia', 'agentes'
  ]::text[];
$$;
revoke all on function finperz_privado.catalogo_menu_ocultable()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

commit;

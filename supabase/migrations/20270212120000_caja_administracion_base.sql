-- #514 · Caja administración: la plata que no pasa por la caja del local. Sin arqueo: ningún día puede cerrar en negativo.

-- 1. La cuenta en el plan de negocio. Se busca siempre por su rol, nunca por el código.
insert into finperz_privado.plan_base (plan, codigo, padre, nombre, tipo, naturaleza, moneda, subcuentas, semilla, rol, es_minima)
values ('negocio', '1.1.01.07', '1.1.01', 'Caja administración', 'activo', 'deudora', 'ARS', 'no', true, 'caja_admin', true);

-- Los negocios que ya tienen su plan la reciben. Si el 07 ya es de una cuenta propia, toma el primer código libre.
-- Fuera del 07 la base la clasifica como propia: se la marca del plan con el control de inmutables apagado.
alter table public.cuentas disable trigger cuentas_base_inmutables;
do $p$
declare
  v_rubro public.cuentas;
  v_cuenta uuid;
begin
  for v_rubro in
    select c.* from public.cuentas c join public.libros l on l.id = c.libro_id
    where l.plan = 'negocio' and c.codigo = '1.1.01'
      and not exists (select 1 from public.cuentas a where a.libro_id = c.libro_id and a.rol = 'caja_admin')
  loop
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
    select v_rubro.libro_id, v_rubro.id, min(libre.codigo), 'Caja administración', 'activo', 'deudora', 'ARS', true
    from (select '1.1.01.' || to_char(n, 'FM00') as codigo from generate_series(7, 99) n) libre
    where not exists (select 1 from public.cuentas x where x.libro_id = v_rubro.libro_id and x.codigo = libre.codigo)
    returning id into v_cuenta;
    update public.cuentas set es_base = true, nombre_original = 'Caja administración', subcuentas = 'no', rol = 'caja_admin', es_minima = true
      where id = v_cuenta and rol is null;
  end loop;
end;
$p$;
alter table public.cuentas enable trigger cuentas_base_inmutables;

-- Al reiniciar, la empresa nueva clasifica por código: si el 07 era de una cuenta propia, se cruzan los dos códigos.
create function finperz_privado.codigo_al_reiniciar(p_cuenta public.cuentas) returns text
language sql stable set search_path = '' as $$
  select coalesce((select case when p_cuenta.rol = 'caja_admin' then p.codigo
      when p_cuenta.codigo = p.codigo or starts_with(p_cuenta.codigo, p.codigo || '.') then
        (select a.codigo from public.cuentas a where a.libro_id = p_cuenta.libro_id and a.rol = 'caja_admin')
          || substr(p_cuenta.codigo, length(p.codigo) + 1)
      end from finperz_privado.plan_base p where p.plan = 'negocio' and p.rol = 'caja_admin'), p_cuenta.codigo);
$$;

-- 2. Un gasto de Fudo que «no sale de caja» nunca va a la caja del local: va a la caja administración.
create function finperz_privado.fuera_de_caja_local(p_libro uuid, p_cuenta uuid) returns uuid
language sql stable set search_path = '' as $$
  select coalesce((select a.id from public.cuentas l join public.cuentas a on a.libro_id = l.libro_id and a.rol = 'caja_admin'
    where l.libro_id = p_libro and l.id = p_cuenta and l.rol = 'caja'), p_cuenta);
$$;

-- Lo ya importado que sigue pendiente se corrige igual. Solo cambia la cuenta de origen: el control de cuentas de resultado
-- desactivadas mira la contrapartida, que no se toca, y una propuesta vieja no puede frenar la migración.
alter table public.propuestas disable trigger propuestas_cuenta_resultado_activa;
update public.propuestas p set cuenta_origen_id = finperz_privado.fuera_de_caja_local(p.libro_id, p.cuenta_origen_id)
from public.cuentas c
where c.id = p.cuenta_origen_id and c.libro_id = p.libro_id and c.rol = 'caja'
  and p.asiento_id is null and not p.descartada and p.fudo_tipo = 'gasto' and p.fudo_detalle->>'de_caja' = 'false';
alter table public.propuestas enable trigger propuestas_cuenta_resultado_activa;

-- 3. Cierre: saldo al terminar cada día. Varios movimientos del mismo día cuentan juntos.
create function finperz_privado.caja_admin_cierre(p_libro uuid, p_mes date) returns jsonb
language sql stable set search_path = '' as $$
  with cuenta as (
    select id from public.cuentas where libro_id = p_libro and rol = 'caja_admin'
  ), inicial as (
    select coalesce(sum(r.debe - r.haber), 0) as saldo
    from public.renglones r join public.asientos a on a.id = r.asiento_id
    where r.cuenta_id = (select id from cuenta) and a.fecha < p_mes
  ), movimientos as materialized (
    select a.id, a.numero, a.fecha, a.motivo, r.orden, r.debe - r.haber as importe,
      (select saldo from inicial) + sum(r.debe - r.haber) over (order by a.fecha, a.numero, r.orden) as saldo
    from public.renglones r join public.asientos a on a.id = r.asiento_id
    where r.cuenta_id = (select id from cuenta) and a.fecha >= p_mes and a.fecha < (p_mes + interval '1 month')::date
  ), dias as (
    (select distinct on (fecha) fecha, saldo from movimientos order by fecha, numero desc, orden desc)
    union all
    -- Si el mes ya empezó en negativo, el primer día cuenta aunque no tenga movimientos.
    select p_mes, saldo from inicial where saldo < 0 and not exists (select 1 from movimientos where fecha = p_mes)
  )
  select jsonb_build_object(
    'estado', case when exists (select 1 from dias where saldo < 0) then 'advertencia' else 'ok' end,
    'cuenta_id', (select id from cuenta),
    'saldo_inicial_centavos', (select saldo::text from inicial),
    'saldo_final_centavos', coalesce((select saldo from dias order by fecha desc limit 1), (select saldo from inicial))::text,
    'sin_movimientos', not exists (select 1 from movimientos),
    'dia_mas_bajo', (select jsonb_build_object('fecha', fecha, 'saldo_centavos', saldo::text) from dias order by saldo, fecha limit 1),
    'primer_dia_negativo', (select jsonb_build_object('fecha', fecha, 'saldo_centavos', saldo::text)
      from dias where saldo < 0 order by fecha limit 1),
    'movimientos', (select coalesce(jsonb_agg(jsonb_build_object(
      'asiento_id', id, 'numero', numero, 'fecha', fecha, 'motivo', motivo,
      'importe_centavos', importe::text, 'saldo_despues_centavos', saldo::text
    ) order by fecha, numero, orden), '[]') from movimientos));
$$;

-- El mismo aviso con Fudo y sin Fudo: qué día quedó en negativo y qué hacer. Sin días en negativo, no hay aviso.
create function finperz_privado.aviso_caja_admin_cierre(p_libro uuid, p_mes date) returns text
language sql stable set search_path = '' as $$
  select format('Caja administración quedó en negativo el %s. Revisá los movimientos de ese día en el Libro diario y anotá la plata que entró o revertí el pago mal cargado.',
    to_char((finperz_privado.caja_admin_cierre(p_libro, p_mes)#>>'{primer_dia_negativo,fecha}')::date, 'DD/MM/YYYY'))
  where finperz_privado.caja_admin_cierre(p_libro, p_mes)->>'estado' <> 'ok';
$$;

-- El cierre sin Fudo no tiene los otros controles, pero este sí.
create function finperz_privado.exigir_caja_admin_cierre(p_libro uuid, p_mes date) returns void
language plpgsql stable set search_path = '' as $$
declare
  v_aviso text := finperz_privado.aviso_caja_admin_cierre(p_libro, p_mes);
begin
  if v_aviso is not null then
    raise sqlstate 'FZ409' using constraint = 'cierre_caja_admin_negativa', message = 'Todavía no se puede cerrar: ' || v_aviso;
  end if;
end;
$$;

revoke all on function finperz_privado.codigo_al_reiniciar(public.cuentas), finperz_privado.fuera_de_caja_local(uuid, uuid),
  finperz_privado.caja_admin_cierre(uuid, date), finperz_privado.aviso_caja_admin_cierre(uuid, date),
  finperz_privado.exigir_caja_admin_cierre(uuid, date)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- 4. Cambios sobre la última versión de cada función. Si el texto no está una sola vez, la migración falla.
do $p$
declare
  v_funcion text; v_ancla text; v_nuevo text; v_def text;
begin
  for v_funcion, v_ancla, v_nuevo in values
    ('clonar_configuracion(uuid,uuid,uuid,uuid)',
      E'\n      c.codigo, c.nombre, c.tipo, c.naturaleza,',
      E'\n      finperz_privado.codigo_al_reiniciar(c), c.nombre, c.tipo, c.naturaleza,'),
    ('clonar_configuracion(uuid,uuid,uuid,uuid)', 'array_agg(distinct c.codigo)', 'array_agg(distinct finperz_privado.codigo_al_reiniciar(c))'),
    ('clonar_configuracion(uuid,uuid,uuid,uuid)',
      'c.activa or c.codigo = any(v_con_uso)', 'c.activa or finperz_privado.codigo_al_reiniciar(c) = any(v_con_uso)'),
    ('importar_fudo_en_libro_bloqueado(uuid,jsonb)',
      E'\n        when b.rama_b then v_caja\n',
      $n$
        when b.rama_b then v_caja
        when b.rama_d and b.tipo_movimiento = 'gasto' and b.detalle->>'de_caja' = 'false'
          then finperz_privado.fuera_de_caja_local(p_libro,
            case when b.medio_estado = 'asignado' and b.medio_tipo_destino = 'cuenta' then b.medio_cuenta_id else v_caja end)
$n$),
    ('configurar_medio_pago(uuid,jsonb)',
      'cuenta_origen_id = v_cuenta,',
      $n$cuenta_origen_id = case when fudo_tipo = 'gasto' and fudo_detalle->>'de_caja' = 'false'
            then finperz_privado.fuera_de_caja_local(p_libro, v_cuenta) else v_cuenta end,$n$),
    ('configurar_medio_pago(uuid,jsonb)',
      'cuenta_origen_id = coalesce(v_caja_cta.id, cuenta_origen_id),',
      $n$cuenta_origen_id = case when fudo_tipo = 'gasto' and fudo_detalle->>'de_caja' = 'false'
            then finperz_privado.fuera_de_caja_local(p_libro, coalesce(v_caja_cta.id, cuenta_origen_id))
            else coalesce(v_caja_cta.id, cuenta_origen_id) end,$n$),
    ('es_medio_pago_disponible(uuid,uuid)',
      $a$(a.rol in ('caja', 'bancos_plataformas')
          or (a.es_base and a.nombre_original = 'Cajas de locales'))$a$,
      $n$a.rol in ('caja_admin', 'bancos_plataformas')$n$),
    ('registrar_movimiento_tercero(jsonb)',
      'elegí Caja, una caja de local, un banco o Mercado Pago disponible, activo y en pesos.',
      'elegí Caja administración, un banco o Mercado Pago disponible, activo y en pesos. Para la caja local, cargalo en Fudo y asignalo en la Bandeja.'),
    ('registrar_operacion_vinculada(jsonb,text,text)', $a$rol in ('caja', 'bancos_plataformas')$a$, $n$rol in ('caja', 'caja_admin', 'bancos_plataformas')$n$),
    ('registrar_salida_persona(jsonb,text,text)', $a$rol in ('caja', 'bancos_plataformas')$a$, $n$rol in ('caja', 'caja_admin', 'bancos_plataformas')$n$),
    ('proponer_salida_persona(jsonb,text,text)', $a$rol in ('caja', 'bancos_plataformas')$a$, $n$rol in ('caja', 'caja_admin', 'bancos_plataformas')$n$),
    ('control_cierre_fudo(uuid,date,text)',
      E'\n    when ''ventas'', ''bandeja'' then\n',
      E'\n    when ''caja_admin'' then\n      return finperz_privado.caja_admin_cierre(p_libro, p_mes);\n    when ''ventas'', ''bandeja'' then\n'),
    ('exigir_controles_cierre_fudo(uuid,date)',
      $a$array['caja', 'ventas', 'bandeja', 'arqueos']$a$, $n$array['caja', 'caja_admin', 'ventas', 'bandeja', 'arqueos']$n$),
    ('exigir_controles_cierre_fudo(uuid,date)',
      'array_append(v_faltan, v_control)', $n$array_append(v_faltan, replace(v_control, 'caja_admin', 'caja administración'))$n$),
    ('exigir_controles_cierre_fudo(uuid,date)',
      $a$array_to_string(v_faltan, ', '))$a$,
      $n$array_to_string(v_faltan, ', ')) || coalesce(' ' || finperz_privado.aviso_caja_admin_cierre(p_libro, p_mes), '')$n$),
    ('preparar_cierre(uuid,date,text,text,text)',
      E'then return v_periodo.id; end if;\n  end if;\n',
      E'then return v_periodo.id; end if;\n  elsif v_libro.plan = ''negocio'' then\n    perform finperz_privado.exigir_caja_admin_cierre(p_libro, p_mes);\n  end if;\n'),
    ('validar_bloqueo_cierre_fudo()',
      E'(new.libro_id, new.mes);\n  end if;\n',
      E'(new.libro_id, new.mes);\n  elsif finperz_privado.plan_de_libro(new.libro_id) = ''negocio'' then\n    perform finperz_privado.exigir_caja_admin_cierre(new.libro_id, new.mes);\n  end if;\n')
  loop
    v_def := pg_get_functiondef(('finperz_privado.' || v_funcion)::regprocedure);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception '#514: no se encontró una única vez el texto a cambiar en %: «%».', v_funcion, v_ancla;
    end if;
    execute replace(v_def, v_ancla, v_nuevo);
  end loop;
end;
$p$;

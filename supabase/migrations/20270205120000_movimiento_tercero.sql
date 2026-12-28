-- #478 · Cobros, pagos y compras sin pagar sobre las fichas de clientes y proveedores. Solo base y motor.
-- Un movimiento es un asiento manual normal: nace con su asiento y se corrige con la reversa de siempre.

create function finperz_privado.es_medio_pago_disponible(p_cuenta uuid, p_libro uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.cuentas c
    where c.id = p_cuenta and c.libro_id = p_libro
      and c.activa and c.imputable and c.tipo = 'activo' and c.moneda = 'ARS'
      and (c.tipo_cuenta is null or c.tipo_cuenta in ('bancos', 'billetera_mp'))
      and exists (
        with recursive cadena as (
          select id, padre_id, rol, es_base, nombre_original from public.cuentas
          where id = c.id and libro_id = p_libro
          union all
          select p.id, p.padre_id, p.rol, p.es_base, p.nombre_original from public.cuentas p
          join cadena a on p.id = a.padre_id
          where p.libro_id = p_libro
        )
        select 1 from cadena a
        where (a.rol in ('caja', 'bancos_plataformas')
          or (a.es_base and a.nombre_original = 'Cajas de locales'))
          and (a.id = c.id or not c.es_base)
      )
      and not exists (select 1 from public.billeteras_mp b
        where b.libro_id = p_libro and b.cuenta_acreditar_id = c.id)
  );
$$;

create function finperz_privado.libro_para_movimiento_tercero(p_libro uuid) returns public.libros
language plpgsql set search_path = '' as $$
declare v_libro public.libros;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for update;
  if not found then raise no_data_found; end if;
  if not public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas') then raise insufficient_privilege; end if;
  if v_libro.plan <> 'negocio' then
    raise sqlstate 'FZ409' using constraint = 'tercero_solo_negocio', message = 'Los clientes y proveedores son de un negocio.';
  end if;
  return v_libro;
end;
$$;

create function finperz_privado.registrar_movimiento_tercero(p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_libro public.libros := finperz_privado.libro_para_movimiento_tercero((p_datos->>'libro_id')::uuid);
  v_tipo text := p_datos->>'tipo_movimiento';
  v_tercero_id uuid := (p_datos->>'tercero_id')::uuid;
  v_cuenta_id uuid := (p_datos->>'cuenta_id')::uuid;
  v_fecha date := coalesce(nullif(p_datos->>'fecha', '')::date, finperz_privado.hoy_en_argentina());
  v_importe_txt text := coalesce(p_datos->>'importe_centavos', '');
  v_importe bigint;
  v_motivo text := nullif(btrim(coalesce(p_datos->>'motivo', '')), '');
  v_confirmar boolean := coalesce((p_datos->>'confirmar_exceso')::boolean, false);
  v_tercero public.terceros;
  v_cuenta_tercero public.cuentas;
  v_cuenta public.cuentas;
  v_cuenta_tercero_id uuid;
  v_saldo numeric;
  v_deuda numeric;
  v_excedente numeric;
  v_saldo_nuevo numeric;
  v_renglones jsonb;
  v_actor record;
  v_asiento jsonb;
begin
  if v_tipo not in ('cobro', 'pago', 'compra_sin_pagar') then
    raise sqlstate 'FZ400' using message = 'tipo_movimiento: elegí cobro, pago o compra_sin_pagar.';
  end if;
  if v_importe_txt !~ '^[0-9]{1,18}$' or v_importe_txt::bigint <= 0 then
    raise sqlstate 'FZ400' using message = 'importe_centavos: indicá un importe mayor a cero en centavos.';
  end if;
  v_importe := v_importe_txt::bigint;
  if length(v_motivo) > 300 then
    raise sqlstate 'FZ400' using message = 'motivo: indicá hasta 300 caracteres.';
  end if;
  if v_fecha < v_libro.fecha_arranque then
    raise sqlstate 'FZ400' using message = format('La fecha es anterior al inicio del libro (%s)', to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
  end if;
  perform finperz_privado.exigir_periodo_abierto(v_libro.id, v_fecha);

  select cuenta_id into v_cuenta_tercero_id from public.terceros where id = v_tercero_id and libro_id = v_libro.id;
  if not found then raise no_data_found; end if;
  -- Orden único de bloqueo: primero el libro (ya bloqueado), después las cuentas por id y al final la ficha.
  perform 1 from public.cuentas where libro_id = v_libro.id and id in (v_cuenta_tercero_id, v_cuenta_id) order by id for update;
  select * into strict v_cuenta_tercero from public.cuentas where id = v_cuenta_tercero_id and libro_id = v_libro.id;
  select * into v_cuenta from public.cuentas where id = v_cuenta_id and libro_id = v_libro.id;
  select * into v_tercero from public.terceros where id = v_tercero_id and libro_id = v_libro.id for update;
  if not found then raise no_data_found; end if;

  if not v_tercero.activa or not v_cuenta_tercero.activa then
    raise sqlstate 'FZ409' using constraint = 'tercero_desactivado',
      message = format('%s está desactivado. Reactivalo antes de registrar movimientos.', v_tercero.nombre);
  end if;
  if (v_tipo = 'cobro' and v_tercero.rol <> 'cliente')
    or (v_tipo <> 'cobro' and v_tercero.rol <> 'proveedor') then
    raise sqlstate 'FZ409' using constraint = 'tercero_rol_movimiento',
      message = case v_tipo
        when 'cobro' then format('%s es proveedor: no se le puede registrar un cobro.', v_tercero.nombre)
        when 'pago' then format('%s es cliente: no se le puede registrar un pago a proveedor.', v_tercero.nombre)
        else format('%s es cliente: la compra sin pagar es solo para proveedores.', v_tercero.nombre) end;
  end if;

  if v_cuenta.id is null then
    raise sqlstate 'FZ400' using constraint = 'cuenta_movimiento_invalida',
      message = 'cuenta_id: la cuenta no es de este negocio.';
  end if;
  if not v_cuenta.activa or not v_cuenta.imputable or v_cuenta.moneda is distinct from 'ARS' then
    raise sqlstate 'FZ400' using constraint = 'cuenta_movimiento_invalida',
      message = 'cuenta_id: elegí una cuenta activa e imputable en pesos de este negocio.';
  end if;
  if v_tipo in ('cobro', 'pago') then
    if not finperz_privado.es_medio_pago_disponible(v_cuenta.id, v_libro.id) then
      raise sqlstate 'FZ400' using constraint = 'cuenta_movimiento_invalida',
        message = 'cuenta_id: elegí Caja, una caja de local, un banco o Mercado Pago disponible, activo y en pesos.';
    end if;
  else
    if finperz_privado.es_cuenta_stock(v_cuenta.id) then
      raise sqlstate 'FZ409' using constraint = 'cuenta_stock_no_es_destino',
        message = 'Es una cuenta de stock: la compra se carga en su cuenta de compras.';
    end if;
    if v_cuenta.tipo <> 'egreso' then
      raise sqlstate 'FZ400' using constraint = 'cuenta_movimiento_invalida',
        message = 'cuenta_id: elegí una cuenta de compras o de gasto activa e imputable en pesos de este negocio.';
    end if;
  end if;

  select coalesce(sum(debe) - sum(haber), 0) into v_saldo from public.renglones where cuenta_id = v_cuenta_tercero.id;
  if v_tipo in ('cobro', 'pago') then
    v_deuda := case when v_tipo = 'cobro' then greatest(v_saldo, 0) else greatest(-v_saldo, 0) end;
    if v_importe > v_deuda and not v_confirmar then
      v_excedente := v_importe - v_deuda;
      raise sqlstate 'FZ409' using constraint = 'tercero_exceso_sin_confirmar',
        message = format('%s supera %s: la deuda es de $ %s y el excedente es de $ %s. Confirmá el exceso para registrarlo como saldo a favor.',
          case when v_tipo = 'cobro' then 'El cobro' else 'El pago' end,
          case when v_tipo = 'cobro' then format('lo que debe %s', v_tercero.nombre)
            else format('lo que le debemos a %s', v_tercero.nombre) end,
          translate(to_char(v_deuda / 100.0, 'FM999,999,999,999,999,999,999,990.00'), ',.', '.,'),
          translate(to_char(v_excedente / 100.0, 'FM999,999,999,999,999,999,999,990.00'), ',.', '.,'));
    end if;
  end if;

  if v_tipo = 'cobro' then
    v_renglones := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_cuenta.id, 'debe', v_importe::text),
      jsonb_build_object('cuenta_id', v_cuenta_tercero.id, 'haber', v_importe::text));
    v_saldo_nuevo := v_saldo - v_importe;
  elsif v_tipo = 'pago' then
    v_renglones := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_cuenta_tercero.id, 'debe', v_importe::text),
      jsonb_build_object('cuenta_id', v_cuenta.id, 'haber', v_importe::text));
    v_saldo_nuevo := v_saldo + v_importe;
  else
    v_renglones := jsonb_build_array(
      jsonb_build_object('cuenta_id', v_cuenta.id, 'debe', v_importe::text),
      jsonb_build_object('cuenta_id', v_cuenta_tercero.id, 'haber', v_importe::text));
    v_saldo_nuevo := v_saldo - v_importe;
  end if;

  if v_motivo is null then
    v_motivo := case v_tipo
      when 'cobro' then format('Cobro de %s', v_tercero.nombre)
      when 'pago' then format('Pago a %s', v_tercero.nombre)
      else format('Compra sin pagar a %s', v_tercero.nombre) end;
  end if;
  select * into v_actor from finperz_privado.contexto_actor();
  v_asiento := finperz_privado.registrar_asiento(
    v_libro.id, v_fecha, 'manual', v_motivo, v_renglones, v_actor.actor_tipo, v_actor.canal);
  perform finperz_privado.auditar(v_libro.sujeto_id, 'registrar_movimiento_tercero', jsonb_build_object(
    'libro_id', v_libro.id, 'asiento_id', v_asiento->>'id', 'tercero_id', v_tercero.id, 'cuenta_id', v_cuenta.id,
    'tipo_movimiento', v_tipo, 'fecha', v_fecha, 'importe_centavos', v_importe::text));
  return v_asiento || jsonb_build_object(
    'tercero_id', v_tercero.id, 'tipo_movimiento', v_tipo, 'cuenta_id', v_cuenta.id,
    'cuenta_tercero_id', v_cuenta_tercero.id, 'fecha', v_fecha, 'importe_centavos', v_importe::text,
    'saldo_centavos', v_saldo_nuevo::text);
end;
$$;

revoke all on function finperz_privado.es_medio_pago_disponible(uuid, uuid),
  finperz_privado.libro_para_movimiento_tercero(uuid),
  finperz_privado.registrar_movimiento_tercero(jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- ejecutar_comando por agregado: despacho del comando y permiso vuelto a exigir al repetir la clave.
do $parche$
declare v_def text; v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_ancla text; v_nuevo text;
begin
  for v_ancla, v_nuevo in values
    ($a$    when 'reactivar_tercero' then respuesta := finperz_privado.reactivar_tercero(p_datos);
$a$, $b$    when 'reactivar_tercero' then respuesta := finperz_privado.reactivar_tercero(p_datos);
    when 'registrar_movimiento_tercero' then respuesta := finperz_privado.registrar_movimiento_tercero(p_datos);
$b$),
    ($a$    if p_operacion in ('crear_tercero', 'desactivar_tercero', 'reactivar_tercero') then
      perform finperz_privado.libro_para_terceros((p_datos->>'libro_id')::uuid);
    end if;
$a$, $b$    if p_operacion in ('crear_tercero', 'desactivar_tercero', 'reactivar_tercero') then
      perform finperz_privado.libro_para_terceros((p_datos->>'libro_id')::uuid);
    end if;
    if p_operacion = 'registrar_movimiento_tercero' then
      perform finperz_privado.libro_para_movimiento_tercero((p_datos->>'libro_id')::uuid);
    end if;
$b$)
  loop
    v_def := pg_get_functiondef(v_funcion);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception '#478: ejecutar_comando no tiene el texto esperado: %', v_ancla;
    end if;
    execute replace(v_def, v_ancla, v_nuevo);
  end loop;
end;
$parche$;

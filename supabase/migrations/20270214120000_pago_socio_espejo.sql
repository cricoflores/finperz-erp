-- «Un socio puso plata» (#517): gasto, proveedor o caja administración pagados con plata de un socio o del titular,
-- con su espejo en «Mis finanzas» en la misma transacción.

-- Regla única de cuenta personal en pesos: efectivo, bancos y billeteras. Nunca dólares, tarjetas, inversiones ni préstamos.
create function finperz_privado.es_disponibilidad_personal_ars(p_cuenta uuid, p_libro uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.cuentas c
    where c.id = p_cuenta and c.libro_id = p_libro and c.activa and c.imputable
      and c.tipo = 'activo' and c.moneda = 'ARS' and c.negocio_id is null
      and (finperz_privado.es_rol_o_descendiente(c.id, p_libro, 'efectivo_personal')
        or finperz_privado.es_rol_o_descendiente(c.id, p_libro, 'bancos_billeteras_personal'))
  );
$$;

-- Guarda del comando y de su repetición (G4/G5/G8). Bloquea primero el libro del negocio.
create function finperz_privado.libro_para_pago_socio(p_libro uuid)
returns public.libros language plpgsql set search_path = '' as $$
declare v_libro public.libros;
begin
  if (select actor_tipo <> 'persona' or canal not in ('app', 'api') from finperz_privado.contexto_actor())
    or auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege using constraint = 'pago_socio_solo_persona',
      message = 'Solo una persona puede registrar la plata que puso un socio.';
  end if;
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for update;
  if not found then raise no_data_found; end if;
  if not public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas') then raise insufficient_privilege; end if;
  if v_libro.plan <> 'negocio' then
    raise sqlstate 'FZ409' using constraint = 'pago_socio_solo_negocio', message = 'La plata de un socio se carga en el libro de un negocio.';
  end if;
  return v_libro;
end;
$$;

-- Asiento de dos renglones en el libro personal, sin exigir permiso ahí: puede cargarlo otra persona con permiso en el negocio.
create function finperz_privado.asentar_espejo_pago_socio(
  p_libro uuid, p_fecha date, p_motivo text, p_debe uuid, p_haber uuid, p_importe bigint, p_actor_tipo text, p_operacion uuid)
returns uuid language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por, operacion_id)
  values (p_libro, p_fecha, 'manual', left(p_motivo, 300), auth.uid(), p_actor_tipo,
    (select canal from finperz_privado.contexto_actor()), null, p_operacion)
  returning id into v_id;
  insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
  values (v_id, 1, p_debe, p_importe, 0, 'ARS'), (v_id, 2, p_haber, 0, p_importe, 'ARS');
  return v_id;
end;
$$;

-- «Inversión en <negocio>» en el libro personal. Si falta, la siembra con lo que ya había en Capital:
-- por eso va siempre antes del asiento del negocio (si no, contaría dos veces el aporte).
create function finperz_privado.asegurar_inversion_espejo(p_personal uuid, p_negocio_libro uuid)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_padre public.cuentas := finperz_privado.cuenta_por_rol(p_personal, 'inversion_negocios');
  v_patrimonio public.cuentas := finperz_privado.cuenta_por_rol(p_personal, 'patrimonio_inicial');
  v_negocio public.sujetos;
  v_espejo public.cuentas;
  v_saldo bigint;
  v_corte integer;
begin
  select s.* into strict v_negocio from public.libros l join public.sujetos s on s.id = l.sujeto_id where l.id = p_negocio_libro;
  select * into v_espejo from public.cuentas
  where libro_id = p_personal and padre_id = v_padre.id and negocio_id = v_negocio.id;
  if found then
    if not v_espejo.activa then
      raise sqlstate 'FZ409' using constraint = 'pago_socio_espejo_no_disponible',
        message = format('La cuenta «%s» de Mis finanzas está desactivada. Reactivala y volvé a intentar.', v_espejo.nombre);
    end if;
    return v_espejo.id;
  end if;
  if v_padre.id is null or not v_padre.activa or v_patrimonio.id is null or not v_patrimonio.activa or not v_patrimonio.imputable then
    raise sqlstate 'FZ409' using constraint = 'pago_socio_espejo_no_disponible',
      message = 'A Mis finanzas le falta la cuenta de inversión en negocios o la de patrimonio inicial.';
  end if;

  insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, negocio_id)
  values (p_personal, v_padre.id, finperz_privado.siguiente_codigo(v_padre), left('Inversión en ' || v_negocio.nombre, 120),
    v_padre.tipo, v_padre.naturaleza, 'ARS', v_negocio.id)
  returning * into v_espejo;
  v_saldo := finperz_privado.saldo_espejo_esperado(p_negocio_libro, 'inversion_negocios');
  if v_saldo > 0 then
    perform finperz_privado.asentar_espejo_pago_socio(p_personal,
      (select finperz_privado.primera_fecha_abierta_personal(l.id, l.fecha_arranque) from public.libros l where l.id = p_personal),
      'Inversión inicial en ' || v_negocio.nombre, v_espejo.id, v_patrimonio.id, v_saldo, 'proceso', null);
  end if;
  select max(a.numero) into v_corte from public.renglones r join public.asientos a on a.id = r.asiento_id
  where r.cuenta_id = (finperz_privado.cuenta_por_rol(p_negocio_libro, 'capital')).id;
  if v_corte > 0 then
    insert into finperz_privado.aperturas_espejo (negocio_libro_id, rol_espejo, personal_libro_id, corte_numero_asiento)
    values (p_negocio_libro, 'inversion_negocios', p_personal, v_corte) on conflict do nothing;
  end if;
  return v_espejo.id;
end;
$$;

create function finperz_privado.registrar_pago_socio(p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros := finperz_privado.libro_para_pago_socio((p_datos->>'libro_id')::uuid);
  v_destino text := p_datos->>'destino_tipo';
  v_fecha date := coalesce(nullif(p_datos->>'fecha', '')::date, finperz_privado.hoy_en_argentina());
  v_importe bigint;
  v_motivo text := nullif(btrim(coalesce(p_datos->>'motivo', '')), '');
  v_socio_id uuid := nullif(p_datos->>'socio_id', '')::uuid;
  v_beneficiario_id uuid := nullif(p_datos->>'beneficiario_retiro_id', '')::uuid;
  v_cuenta_personal_id uuid := nullif(p_datos->>'cuenta_personal_id', '')::uuid;
  v_sujeto public.sujetos;
  v_persona text;
  v_aporte_titular boolean := false;
  v_opera_titular boolean := finperz_privado.es_persona_titular(v_libro.id);
  v_debe public.cuentas;
  v_haber public.cuentas;
  v_tercero public.terceros;
  v_personal public.libros;
  v_previo boolean;
  v_deuda numeric;
  v_destino_nombre text;
  v_inversion_id uuid;
  v_actor record;
  v_asiento jsonb;
  v_op_id uuid;
  v_asiento_per_id uuid;
  v_estado text;
  v_prop_id uuid;
  v_respuesta jsonb;
  c_error constant text := 'No se pudo completar la operación. Avisale al titular del negocio.';
begin
  if v_destino is null or v_destino not in ('gasto', 'proveedor', 'efectivo') then
    raise sqlstate 'FZ400' using message = 'destino_tipo: elegí gasto, proveedor o efectivo.';
  end if;
  if coalesce(p_datos->>'importe_centavos', '') !~ '^[0-9]{1,18}$' or (p_datos->>'importe_centavos')::bigint <= 0 then
    raise sqlstate 'FZ400' using message = 'importe_centavos: indicá un importe mayor a cero en centavos.';
  end if;
  v_importe := (p_datos->>'importe_centavos')::bigint;
  if length(v_motivo) > 300 then raise sqlstate 'FZ400' using message = 'motivo: indicá hasta 300 caracteres.'; end if;
  if (v_destino <> 'gasto' and p_datos ?| array['cuenta_id', 'sucursal_id', 'turno_id', 'comun_confirmado', 'motivo_comun'])
    or (v_destino <> 'proveedor' and p_datos ? 'tercero_id') then
    raise sqlstate 'FZ400' using message = 'La cuenta, la sucursal y el turno van solo en un gasto; el proveedor, solo en un pago a proveedor.';
  end if;
  if v_fecha < v_libro.fecha_arranque then
    raise sqlstate 'FZ400' using message = format('La fecha es anterior al inicio del libro (%s)', to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
  end if;
  perform finperz_privado.exigir_periodo_abierto(v_libro.id, v_fecha);

  -- Quién puso la plata decide el Haber: Capital (titular), 3.1.02.NN (otra persona) o 1.1.04.NN (socio de una sociedad).
  select * into strict v_sujeto from public.sujetos where id = v_libro.sujeto_id;
  if v_sujeto.tipo = 'persona_juridica' then
    select nombre into v_persona from public.socios
    where id = v_socio_id and contribuyente_id = v_sujeto.contribuyente_id and v_beneficiario_id is null;
  else
    select nombre, orden = 0 into v_persona, v_aporte_titular from public.beneficiarios_retiros
    where id = v_beneficiario_id and sujeto_id = v_sujeto.id and v_socio_id is null;
  end if;
  if v_persona is null then
    raise sqlstate 'FZ400' using constraint = 'pago_socio_persona_invalida', message = 'Elegí quién puso la plata entre las personas de este negocio.';
  end if;
  if v_aporte_titular then
    v_haber := finperz_privado.cuenta_por_rol(v_libro.id, 'capital');
    -- Orden único de bloqueo: negocio, personal, cuentas y al final la ficha del proveedor.
    select l.* into v_personal from public.libros l
    where l.id = (select personal_libro_id from finperz_privado.mis_finanzas_del_titular(v_libro.id) limit 1) for update;
  else
    v_haber := finperz_privado.asegurar_subcuenta_persona(v_libro.id,
      case when v_socio_id is not null then 'socios' else 'cuentas_particulares' end, v_socio_id, v_beneficiario_id);
  end if;

  if v_destino = 'gasto' then v_debe.id := (p_datos->>'cuenta_id')::uuid;
  elsif v_destino = 'efectivo' then v_debe := finperz_privado.cuenta_por_rol(v_libro.id, 'caja_admin');
  else
    select cuenta_id into v_debe.id from public.terceros where id = (p_datos->>'tercero_id')::uuid and libro_id = v_libro.id;
    if not found then raise no_data_found; end if;
  end if;
  perform 1 from public.cuentas where (libro_id = v_libro.id and id in (v_debe.id, v_haber.id))
    or (v_opera_titular and libro_id = v_personal.id and id = v_cuenta_personal_id) order by id for update;
  select * into v_debe from public.cuentas where id = v_debe.id and libro_id = v_libro.id;
  select * into v_haber from public.cuentas where id = v_haber.id;
  if v_haber.id is null or not v_haber.activa or not v_haber.imputable then
    raise sqlstate 'FZ409' using constraint = 'pago_socio_cuenta_persona',
      message = format('La cuenta de %s no está activa en el plan de cuentas.', v_persona);
  end if;

  if v_destino = 'gasto' then
    if finperz_privado.es_cuenta_stock(v_debe.id) then
      raise sqlstate 'FZ409' using constraint = 'cuenta_stock_no_es_destino',
        message = 'Es una cuenta de stock: la compra se carga en su cuenta de compras.';
    end if;
    if v_debe.id is null or not v_debe.activa or not v_debe.imputable or v_debe.tipo <> 'egreso' or v_debe.moneda is distinct from 'ARS' then
      raise sqlstate 'FZ400' using constraint = 'cuenta_movimiento_invalida',
        message = 'cuenta_id: elegí una cuenta de compras o de gasto activa e imputable en pesos de este negocio.';
    end if;
    v_destino_nombre := v_debe.nombre;
  elsif v_destino = 'efectivo' then
    if v_debe.id is null or not v_debe.activa or not v_debe.imputable then
      raise sqlstate 'FZ409' using constraint = 'pago_socio_sin_caja_admin', message = 'El negocio no tiene activa la Caja administración.';
    end if;
    v_destino_nombre := v_debe.nombre;
  else
    select * into strict v_tercero from public.terceros where id = (p_datos->>'tercero_id')::uuid and libro_id = v_libro.id for update;
    if not v_tercero.activa or not v_debe.activa then
      raise sqlstate 'FZ409' using constraint = 'tercero_desactivado',
        message = format('%s está desactivado. Reactivalo antes de registrar movimientos.', v_tercero.nombre);
    end if;
    if v_tercero.rol <> 'proveedor' then
      raise sqlstate 'FZ409' using constraint = 'tercero_rol_movimiento',
        message = format('%s es cliente: no se le puede registrar un pago a proveedor.', v_tercero.nombre);
    end if;
    select greatest(coalesce(sum(haber) - sum(debe), 0), 0) into v_deuda from public.renglones where cuenta_id = v_debe.id;
    if v_importe > v_deuda and not coalesce((p_datos->>'confirmar_exceso')::boolean, false) then
      raise sqlstate 'FZ409' using constraint = 'tercero_exceso_sin_confirmar',
        message = format('El pago supera lo que le debemos a %s: la deuda es de $ %s y el excedente es de $ %s. Confirmá el exceso para registrarlo como saldo a favor.',
          v_tercero.nombre, finperz_privado.formato_pesos_ar(v_deuda::bigint), finperz_privado.formato_pesos_ar((v_importe - v_deuda)::bigint));
    end if;
    v_destino_nombre := v_tercero.nombre;
  end if;

  v_previo := v_fecha < v_personal.fecha_arranque;
  if v_personal.id is not null and (v_previo or v_opera_titular) then
    if not v_previo and finperz_privado.es_disponibilidad_personal_ars(v_cuenta_personal_id, v_personal.id) is not true then
      raise sqlstate 'FZ400' using constraint = 'pago_socio_cuenta_personal',
        message = 'cuenta_personal_id: elegí de qué efectivo, banco o billetera en pesos de Mis finanzas salió la plata.';
    end if;
    begin
      v_inversion_id := finperz_privado.asegurar_inversion_espejo(v_personal.id, v_libro.id);
    exception when others then
      if v_opera_titular then raise; end if;
      raise sqlstate 'FZ409' using constraint = 'pago_socio_no_completado', message = c_error;
    end;
  end if;

  v_motivo := coalesce(v_motivo, left(format(case v_destino when 'gasto' then '%s pagó %s con plata propia'
    when 'proveedor' then '%s le pagó a %s con plata propia' else '%s puso efectivo en %s' end, v_persona, v_destino_nombre), 300));
  select * into v_actor from finperz_privado.contexto_actor();
  v_asiento := finperz_privado.registrar_asiento(v_libro.id, v_fecha, 'manual', v_motivo, jsonb_build_array(
    jsonb_build_object('cuenta_id', v_debe.id, 'debe', v_importe::text, 'sucursal_id', p_datos->>'sucursal_id', 'turno_id', p_datos->>'turno_id',
      'comun_confirmado', p_datos->'comun_confirmado', 'motivo_comun', p_datos->>'motivo_comun'),
    jsonb_build_object('cuenta_id', v_haber.id, 'haber', v_importe::text)), v_actor.actor_tipo, v_actor.canal);

  -- Las dos auditorías del negocio van seguidas y antes del lado personal: un salto en su número lo delataría (G5).
  v_respuesta := jsonb_build_object('destino_tipo', v_destino, 'cuenta_id', v_debe.id, 'cuenta_persona_id', v_haber.id,
    'fecha', v_fecha, 'importe_centavos', v_importe::text);
  if v_destino = 'proveedor' then
    v_respuesta := v_respuesta || jsonb_build_object('tercero_id', v_tercero.id, 'saldo_centavos',
      (select (sum(debe) - sum(haber))::text from public.renglones where cuenta_id = v_debe.id));
  end if;
  perform finperz_privado.auditar(v_sujeto.id, 'registrar_pago_socio',
    v_respuesta || jsonb_build_object('libro_id', v_libro.id, 'asiento_id', v_asiento->>'id'));

  -- Espejo: solo el titular de un negocio a nombre propio, y solo si tiene usuario. Sus fallas no cuentan nada a quien no es titular (G5).
  if v_aporte_titular and v_sujeto.tipo = 'persona_humana' and v_sujeto.titular_id is not null then
    v_op_id := gen_random_uuid();
    v_estado := case when v_personal.id is null then 'sin_libro_personal' when v_inversion_id is null then 'pendiente_personal' else 'completo' end;
    begin
      if v_estado = 'completo' then
        v_asiento_per_id := finperz_privado.asentar_espejo_pago_socio(v_personal.id,
          case when v_previo then finperz_privado.primera_fecha_abierta_personal(v_personal.id, v_personal.fecha_arranque) else v_fecha end,
          case when v_previo then format('Aporte a %s del %s, anterior al inicio de Mis finanzas', v_sujeto.nombre, to_char(v_fecha, 'DD/MM/YYYY'))
            else v_motivo end,
          v_inversion_id, case when v_previo then (finperz_privado.cuenta_por_rol(v_personal.id, 'patrimonio_inicial')).id else v_cuenta_personal_id end,
          v_importe, v_actor.actor_tipo, v_op_id);
      end if;
      update public.asientos set operacion_id = v_op_id where id = (v_asiento->>'id')::uuid;
      insert into public.operaciones_vinculadas (id, tipo, negocio_sujeto_id, negocio_libro_id, persona_usuario_id, personal_libro_id,
        asiento_negocio_id, asiento_personal_id, monto_total_centavos, monto_ganancia_centavos, monto_devolucion_centavos, estado_espejo, creado_por)
      values (v_op_id, 'aporte', v_sujeto.id, v_libro.id, v_sujeto.titular_id, v_personal.id,
        (v_asiento->>'id')::uuid, v_asiento_per_id, v_importe, 0, 0, v_estado, auth.uid());
      if v_estado = 'pendiente_personal' then
        insert into public.propuestas_personales (libro_id, origen, texto_original, fecha, tipo_movimiento, monto_centavos,
          operacion_vinculada_id, estado, creada_por, actor_tipo)
        values (v_personal.id, 'espejo_contador', format('Pusiste $ %s en %s (%s). ¿De qué cuenta salió?',
            finperz_privado.formato_pesos_ar(v_importe), v_sujeto.nombre, v_destino_nombre),
          v_fecha, 'aporte_espejo', v_importe, v_op_id, 'pendiente', auth.uid(), v_actor.actor_tipo)
        returning id into v_prop_id;
      end if;
      if v_personal.id is not null then
        perform finperz_privado.auditar(v_personal.sujeto_id, 'registrar_pago_socio', jsonb_strip_nulls(jsonb_build_object(
          'operacion_id', v_op_id, 'asiento_id', v_asiento_per_id, 'propuesta_id', v_prop_id, 'importe_centavos', v_importe::text)));
      else
        perform nextval('public.auditoria_id_seq'); -- El mismo gasto de números que con libro personal (G5).
      end if;
    exception when others then
      if v_opera_titular then raise; end if;
      raise sqlstate 'FZ409' using constraint = 'pago_socio_no_completado', message = c_error;
    end;
  end if;

  if v_opera_titular and v_op_id is not null then
    v_respuesta := v_respuesta || jsonb_build_object('operacion_id', v_op_id, 'estado_espejo', v_estado,
      'asiento_personal_id', v_asiento_per_id, 'propuesta_personal_id', v_prop_id);
  end if;
  return v_asiento || v_respuesta;
end;
$$;

-- De qué cuentas personales puede salir la plata. Null para cualquiera que no sea la persona titular con «Mis finanzas» activa (G5).
create function public.opciones_personales_pago_socio(p_libro uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not finperz_privado.es_persona_titular(p_libro) then return null; end if;
  return (select jsonb_build_object('fecha_arranque', l.fecha_arranque, 'cuentas', coalesce((
    select jsonb_agg(jsonb_build_object('id', c.id, 'codigo', c.codigo, 'nombre', c.nombre) order by c.codigo)
    from public.cuentas c where c.libro_id = l.id and finperz_privado.es_disponibilidad_personal_ars(c.id, l.id)), '[]'))
  from finperz_privado.mis_finanzas_del_titular(p_libro) m join public.libros l on l.id = m.personal_libro_id where m.propio limit 1);
end;
$$;

revoke all on function finperz_privado.es_disponibilidad_personal_ars(uuid, uuid), finperz_privado.libro_para_pago_socio(uuid),
  finperz_privado.asentar_espejo_pago_socio(uuid, date, text, uuid, uuid, bigint, text, uuid),
  finperz_privado.asegurar_inversion_espejo(uuid, uuid), finperz_privado.registrar_pago_socio(jsonb),
  public.opciones_personales_pago_socio(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
grant execute on function public.opciones_personales_pago_socio(uuid) to authenticated;

do $parche$
declare
  v_def text := pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure);
  v_par text[];
begin
  foreach v_par slice 1 in array array[
    [$a$    if p_operacion in ('crear_cuenta_compra', 'llevar_stock_cuenta', 'asignar_tipo_gasto') then$a$,
     $n$    if p_operacion = 'registrar_pago_socio' then
      perform finperz_privado.libro_para_pago_socio((p_datos->>'libro_id')::uuid);
    end if;
$n$],
    [$a$    when 'configurar_billetera_mp' then$a$,
     $n$    when 'registrar_pago_socio' then respuesta := finperz_privado.registrar_pago_socio(p_datos);
$n$]] loop
    if (length(v_def) - length(replace(v_def, v_par[1], ''))) / length(v_par[1]) <> 1 then
      raise exception 'ejecutar_comando: no se encontró una sola vez el ancla %', v_par[1];
    end if;
    v_def := replace(v_def, v_par[1], v_par[2] || v_par[1]);
  end loop;
  execute v_def;
end;
$parche$;

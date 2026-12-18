-- Reversa de apertura · Parte 1/3: función única de saldo espejo (B2) y control de compensada (G5).
-- La fórmula de saldo esperado vive en un solo lugar y la comparten asegurar_cuentas_espejo_negocio
-- y proteger_reversa_saldo_espejo. Los mensajes 409 de compensada no filtran fecha, monto ni id.

create or replace function finperz_privado.saldo_espejo_esperado(
  p_negocio_libro_id uuid,
  p_rol_espejo text
)
returns bigint language plpgsql stable set search_path = '' as $$
declare
  v_saldo bigint := 0;
begin
  if p_rol_espejo = 'inversion_negocios' then
    select coalesce(sum(r.haber - r.debe), 0)::bigint into v_saldo
    from public.cuentas c join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_negocio_libro_id and c.rol = 'capital';

    select v_saldo
      - coalesce((select sum(ov.monto_devolucion_centavos)::bigint
          from public.operaciones_vinculadas ov
          where ov.negocio_libro_id = p_negocio_libro_id and ov.tipo = 'retiro'
            and ov.estado_espejo in ('completo', 'incluida_en_apertura')
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)), 0)
      - coalesce((select sum(ov.monto_total_centavos)::bigint
          from public.operaciones_vinculadas ov
          where ov.negocio_libro_id = p_negocio_libro_id and ov.tipo = 'aporte'
            and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)), 0)
    into v_saldo;
  elsif p_rol_espejo = 'prestamos_a_negocios' then
    select coalesce(sum(r.haber - r.debe), 0)::bigint into v_saldo
    from public.cuentas c join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_negocio_libro_id and c.rol = 'deudas_socios';

    select v_saldo
      - coalesce((select sum(ov.monto_total_centavos)::bigint
          from public.operaciones_vinculadas ov
          where ov.negocio_libro_id = p_negocio_libro_id and ov.tipo = 'prestamo_a_negocio'
            and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)), 0)
      + coalesce((select sum(ov.monto_total_centavos)::bigint
          from public.operaciones_vinculadas ov
          where ov.negocio_libro_id = p_negocio_libro_id and ov.tipo = 'devolucion_prestamo_a_negocio'
            and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)), 0)
    into v_saldo;
  elsif p_rol_espejo = 'deudas_con_negocios' then
    select coalesce(sum(r.debe - r.haber), 0)::bigint into v_saldo
    from public.cuentas c join public.renglones r on r.cuenta_id = c.id
    where c.libro_id = p_negocio_libro_id and c.rol = 'socios';

    select v_saldo
      - coalesce((select sum(ov.monto_total_centavos)::bigint
          from public.operaciones_vinculadas ov
          where ov.negocio_libro_id = p_negocio_libro_id and ov.tipo = 'prestamo_de_negocio'
            and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)), 0)
      + coalesce((select sum(ov.monto_total_centavos)::bigint
          from public.operaciones_vinculadas ov
          where ov.negocio_libro_id = p_negocio_libro_id and ov.tipo = 'devolucion_prestamo_de_negocio'
            and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')
            and not exists (select 1 from public.asientos rev where rev.revierte_a = ov.asiento_negocio_id)), 0)
    into v_saldo;
  else
    raise sqlstate 'FZ400' using message = 'rol_espejo: elegí inversion_negocios, prestamos_a_negocios o deudas_con_negocios.';
  end if;
  return v_saldo;
end;
$$;

revoke all on function finperz_privado.saldo_espejo_esperado(uuid, text)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

create or replace function finperz_privado.asegurar_cuentas_espejo_negocio(
  p_libro_personal uuid,
  p_negocio_sujeto uuid
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_negocio public.sujetos;
  v_libro_personal public.libros;
  v_libro_negocio public.libros;
  v_cta_patrimonio public.cuentas;
  v_padre public.cuentas;
  v_cta_neg public.cuentas;
  v_cuenta_id uuid;
  v_codigo text;
  v_saldo bigint;
  v_corte integer;
  v_ids jsonb := '{}';
  v_roles text[] := array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios'];
  v_neg_roles text[] := array['capital', 'deudas_socios', 'socios'];
  v_nombres text[] := array['Inversión en ', 'Préstamo a ', 'Deuda con '];
  v_motivos text[] := array['Inversión inicial en ', 'Préstamo inicial a ', 'Deuda inicial con '];
begin
  select * into strict v_libro_personal from public.libros where id = p_libro_personal;
  select * into strict v_negocio from public.sujetos where id = p_negocio_sujeto;
  select * into v_libro_negocio
  from public.libros where sujeto_id = p_negocio_sujeto and plan = 'negocio' limit 1;
  v_cta_patrimonio := finperz_privado.cuenta_por_rol(p_libro_personal, 'patrimonio_inicial');

  for i in 1..3 loop
    v_padre := finperz_privado.cuenta_por_rol(p_libro_personal, v_roles[i]);
    select id into v_cuenta_id from public.cuentas
    where libro_id = p_libro_personal and padre_id = v_padre.id and negocio_id = p_negocio_sujeto;
    if v_cuenta_id is null then
      v_codigo := finperz_privado.siguiente_codigo(v_padre);
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, negocio_id)
      values (p_libro_personal, v_padre.id, v_codigo, v_nombres[i] || v_negocio.nombre,
              v_padre.tipo, v_padre.naturaleza, v_libro_personal.moneda_base, p_negocio_sujeto)
      returning id into v_cuenta_id;

      if v_libro_negocio.id is not null then
        v_cta_neg := finperz_privado.cuenta_por_rol(v_libro_negocio.id, v_neg_roles[i]);
        if v_cta_neg.id is not null then
          v_saldo := finperz_privado.saldo_espejo_esperado(v_libro_negocio.id, v_roles[i]);
          select coalesce(max(a.numero), 0)::integer into v_corte
          from public.renglones r join public.asientos a on a.id = r.asiento_id
          where r.cuenta_id = v_cta_neg.id;

          if v_saldo > 0 and v_cta_patrimonio.id is not null then
            perform finperz_privado.registrar_asiento(
              p_libro_personal,
              greatest(v_libro_personal.fecha_arranque, finperz_privado.hoy_en_argentina()),
              'manual',
              left(v_motivos[i] || v_negocio.nombre, 300),
              case when i = 3 then jsonb_build_array(
                  jsonb_build_object('cuenta_id', v_cta_patrimonio.id, 'debe', v_saldo::text),
                  jsonb_build_object('cuenta_id', v_cuenta_id, 'haber', v_saldo::text))
                else jsonb_build_array(
                  jsonb_build_object('cuenta_id', v_cuenta_id, 'debe', v_saldo::text),
                  jsonb_build_object('cuenta_id', v_cta_patrimonio.id, 'haber', v_saldo::text)) end,
              'persona',
              'app'
            );
          end if;

          if v_corte > 0 then
            insert into finperz_privado.aperturas_espejo (
              negocio_libro_id, rol_espejo, personal_libro_id, corte_numero_asiento
            ) values (v_libro_negocio.id, v_roles[i], p_libro_personal, v_corte)
            on conflict do nothing;
          end if;
        end if;
      end if;
    end if;
    v_ids := v_ids || jsonb_build_object(v_roles[i], v_cuenta_id);
  end loop;

  return jsonb_build_object(
    'inversion_id', v_ids->>'inversion_negocios',
    'prestamo_id', v_ids->>'prestamos_a_negocios',
    'deuda_id', v_ids->>'deudas_con_negocios'
  );
end;
$$;

revoke all on function finperz_privado.asegurar_cuentas_espejo_negocio(uuid, uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

create or replace function finperz_privado.proteger_reversa_saldo_espejo()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_op public.operaciones_vinculadas;
  v_disp record;
  v_padre public.cuentas;
  v_neg_sujeto_id uuid;
  v_es_titular boolean;
  v_neto_cap bigint := 0;
  v_neto_pres bigint := 0;
  v_neto_deuda bigint := 0;
  v_saldo_per bigint := 0;
  v_orig_numero integer;
  c_aporte constant text := 'No se puede revertir este aporte todavía: hay retiros o devoluciones posteriores de este negocio que dependen de él. Revertí primero esos y volvé a intentar.';
  c_prestamo constant text := 'No se puede revertir este préstamo todavía: hay devoluciones posteriores de este negocio que dependen de él. Revertí primero esas y volvé a intentar.';
begin
  -- Bloqueo explícito del libro del negocio solo cuando la reversa nace en el libro del negocio.
  -- La pata personal no toma el libro del negocio: conserva el orden global negocio → personal
  -- y evita el deadlock 40P01 que provocaba bloquear personal → negocio después de asientos_preparar.
  if exists (select 1 from public.libros l where l.id = new.libro_id and l.plan = 'negocio') then
    perform 1 from public.libros where id = new.libro_id for update;
  end if;

  -- P1 ampliada: toda cuenta con negocio_id en libro personal queda protegida salvo ov.asiento_personal_id.
  if exists (
    select 1
    from public.libros l
    join public.renglones r on r.asiento_id = new.revierte_a
    join public.cuentas c on c.id = r.cuenta_id
    where l.id = new.libro_id and l.plan = 'personal' and c.negocio_id is not null
  ) and not exists (
    select 1 from public.operaciones_vinculadas ov where ov.asiento_personal_id = new.revierte_a
  ) then
    raise sqlstate 'FZ409' using constraint = 'reversa_espejo_personal_no_permitida',
      message = 'No se puede revertir manualmente este asiento sobre una cuenta vinculada a un negocio.';
  end if;

  select * into v_op from public.operaciones_vinculadas
  where asiento_negocio_id = new.revierte_a or asiento_personal_id = new.revierte_a
  limit 1;

  if not found then
    select l.sujeto_id into v_neg_sujeto_id
    from public.libros l join public.sujetos s on s.id = l.sujeto_id
    where l.id = new.libro_id and l.plan = 'negocio' and s.clase = 'negocio' and s.tipo = 'persona_humana';

    if v_neg_sujeto_id is not null then
      select
        coalesce(sum(case when c.rol = 'capital' then r.haber - r.debe else 0 end), 0)::bigint,
        coalesce(sum(case when c.rol = 'deudas_socios' then r.haber - r.debe else 0 end), 0)::bigint,
        coalesce(sum(case when c.rol = 'socios' then r.debe - r.haber else 0 end), 0)::bigint
      into v_neto_cap, v_neto_pres, v_neto_deuda
      from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = new.revierte_a and c.rol in ('capital', 'deudas_socios', 'socios');

      select * into v_disp
      from finperz_privado.disponibles_negocio_para_retiro(new.libro_id, null, null);
      if v_neto_cap > 0 and v_disp.inversion_negocio_disponible < v_neto_cap then
        raise sqlstate 'FZ409' using constraint = 'reversa_deja_inversion_negativa', message = c_aporte;
      end if;
      if v_neto_pres > 0 and v_disp.prestamo_a_negocio_disponible < v_neto_pres then
        raise sqlstate 'FZ409' using constraint = 'reversa_deja_prestamo_negativo', message = c_prestamo;
      end if;
      if v_neto_deuda > 0 and v_disp.prestamo_de_negocio_disponible < v_neto_deuda then
        raise sqlstate 'FZ409' using constraint = 'reversa_deja_deuda_negativa', message = c_prestamo;
      end if;

      if v_neto_cap <> 0 or v_neto_pres <> 0 or v_neto_deuda <> 0 then
        v_es_titular := public.es_dueno(v_neg_sujeto_id);
        select a.numero into v_orig_numero from public.asientos a where a.id = new.revierte_a;
        if v_neto_cap <> 0 and exists (
          select 1 from finperz_privado.aperturas_espejo ae
          where ae.negocio_libro_id = new.libro_id and ae.rol_espejo = 'inversion_negocios'
            and v_orig_numero <= ae.corte_numero_asiento
        ) then
          raise sqlstate 'FZ409' using constraint = 'capital_manual_en_apertura_sin_reversa',
            message = case when not v_es_titular then 'Esta operación con el titular no se puede revertir todavía. Avisale al titular para corregirla.'
              else 'Esta operación ya fue incluida en la apertura de Mis finanzas y no se puede revertir manualmente todavía.' end;
        end if;
        if v_neto_pres <> 0 and exists (
          select 1 from finperz_privado.aperturas_espejo ae
          where ae.negocio_libro_id = new.libro_id and ae.rol_espejo = 'prestamos_a_negocios'
            and v_orig_numero <= ae.corte_numero_asiento
        ) then
          raise sqlstate 'FZ409' using constraint = 'prestamo_manual_en_apertura_sin_reversa',
            message = case when not v_es_titular then 'Esta operación con el titular no se puede revertir todavía. Avisale al titular para corregirla.'
              else 'Esta operación ya fue incluida en la apertura de Mis finanzas y no se puede revertir manualmente todavía.' end;
        end if;
        if v_neto_deuda <> 0 and exists (
          select 1 from finperz_privado.aperturas_espejo ae
          where ae.negocio_libro_id = new.libro_id and ae.rol_espejo = 'deudas_con_negocios'
            and v_orig_numero <= ae.corte_numero_asiento
        ) then
          raise sqlstate 'FZ409' using constraint = 'deuda_manual_en_apertura_sin_reversa',
            message = case when not v_es_titular then 'Esta operación con el titular no se puede revertir todavía. Avisale al titular para corregirla.'
              else 'Esta operación ya fue incluida en la apertura de Mis finanzas y no se puede revertir manualmente todavía.' end;
        end if;
      end if;
    end if;
    return new;
  end if;

  if v_op.tipo not in ('aporte', 'prestamo_a_negocio', 'prestamo_de_negocio') then
    return new;
  end if;

  if v_op.asiento_negocio_id = new.revierte_a then
    -- Piso comercial siempre (cualquier estado_espejo): el libro del negocio debe tener disponible
    -- el monto a revertir, incluidas devoluciones todavía pendientes en el espejo personal.
    select * into v_disp
    from finperz_privado.disponibles_negocio_para_retiro(v_op.negocio_libro_id, null, null);
    if v_op.tipo = 'aporte' then
      if v_disp.inversion_negocio_disponible < v_op.monto_total_centavos
        or (v_op.estado_espejo in ('completo', 'incluida_en_apertura')
          and finperz_privado.saldo_espejo_esperado(v_op.negocio_libro_id, 'inversion_negocios') < v_op.monto_total_centavos) then
        raise sqlstate 'FZ409' using constraint = 'reversa_deja_inversion_negativa', message = c_aporte;
      end if;
    elsif v_op.tipo = 'prestamo_a_negocio' then
      if v_disp.prestamo_a_negocio_disponible < v_op.monto_total_centavos
        or (v_op.estado_espejo in ('completo', 'incluida_en_apertura')
          and finperz_privado.saldo_espejo_esperado(v_op.negocio_libro_id, 'prestamos_a_negocios') < v_op.monto_total_centavos) then
        raise sqlstate 'FZ409' using constraint = 'reversa_deja_prestamo_negativo', message = c_prestamo;
      end if;
    elsif v_op.tipo = 'prestamo_de_negocio' then
      if v_disp.prestamo_de_negocio_disponible < v_op.monto_total_centavos
        or (v_op.estado_espejo in ('completo', 'incluida_en_apertura')
          and finperz_privado.saldo_espejo_esperado(v_op.negocio_libro_id, 'deudas_con_negocios') < v_op.monto_total_centavos) then
        raise sqlstate 'FZ409' using constraint = 'reversa_deja_deuda_negativa', message = c_prestamo;
      end if;
    end if;
  else
    -- Pata personal: saldo de la cuenta espejo personal correspondiente.
    if v_op.tipo = 'aporte' then
      v_padre := finperz_privado.cuenta_por_rol(v_op.personal_libro_id, 'inversion_negocios');
      select coalesce(sum(r.debe - r.haber), 0)::bigint into v_saldo_per
      from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
      where c.libro_id = v_op.personal_libro_id and c.padre_id = v_padre.id and c.negocio_id = v_op.negocio_sujeto_id;
      if v_saldo_per < v_op.monto_total_centavos then
        raise sqlstate 'FZ409' using constraint = 'reversa_deja_inversion_negativa', message = c_aporte;
      end if;
    elsif v_op.tipo = 'prestamo_a_negocio' then
      v_padre := finperz_privado.cuenta_por_rol(v_op.personal_libro_id, 'prestamos_a_negocios');
      select coalesce(sum(r.debe - r.haber), 0)::bigint into v_saldo_per
      from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
      where c.libro_id = v_op.personal_libro_id and c.padre_id = v_padre.id and c.negocio_id = v_op.negocio_sujeto_id;
      if v_saldo_per < v_op.monto_total_centavos then
        raise sqlstate 'FZ409' using constraint = 'reversa_deja_prestamo_negativo', message = c_prestamo;
      end if;
    elsif v_op.tipo = 'prestamo_de_negocio' then
      v_padre := finperz_privado.cuenta_por_rol(v_op.personal_libro_id, 'deudas_con_negocios');
      select coalesce(sum(r.haber - r.debe), 0)::bigint into v_saldo_per
      from public.cuentas c left join public.renglones r on r.cuenta_id = c.id
      where c.libro_id = v_op.personal_libro_id and c.padre_id = v_padre.id and c.negocio_id = v_op.negocio_sujeto_id;
      if v_saldo_per < v_op.monto_total_centavos then
        raise sqlstate 'FZ409' using constraint = 'reversa_deja_deuda_negativa', message = c_prestamo;
      end if;
    end if;
  end if;

  return new;
end;
$$;

revoke all on function finperz_privado.proteger_reversa_saldo_espejo()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

-- #351 (parte 3 de #329) · «Mis finanzas» se ajusta en la misma operación que cambia los saldos iniciales del negocio.
-- Los datos de los comentarios son inventados.

-- 1. Cuentas del libro personal que reflejan al negocio: inversión, préstamos y deudas, con su saldo y el que deberían tener.
create function finperz_privado.espejos_del_negocio(p_libro uuid, p_roles text[])
returns table (cuenta public.cuentas, personal_libro_id uuid, rol text, titular boolean, saldo bigint, esperado bigint)
language sql stable set search_path = '' as $$
  select c, c.libro_id, p.rol, public.es_dueno(lp.sujeto_id),
    (select coalesce(sum(case p.naturaleza when 'deudora' then r.debe - r.haber else r.haber - r.debe end), 0)::bigint
      from public.renglones r where r.cuenta_id = c.id),
    finperz_privado.saldo_espejo_esperado(p_libro, p.rol)
  from public.libros l join public.cuentas c on c.negocio_id = l.sujeto_id
    join public.cuentas p on p.id = c.padre_id and p.rol = any(p_roles)
    join public.libros lp on lp.id = c.libro_id
  where l.id = p_libro order by c.libro_id, array_position(p_roles, p.rol);
$$;

-- Con el libro del negocio ya bloqueado: el orden es siempre negocio y después personal, como en las operaciones vinculadas.
create function finperz_privado.bloquear_mis_finanzas(p_libro uuid)
returns void language sql set search_path = '' as $$
  select 1 from public.libros lp
  where lp.plan = 'personal' and public.es_dueno(lp.sujeto_id) and exists (
    select 1 from public.cuentas c join public.libros l on l.sujeto_id = c.negocio_id where l.id = p_libro and c.libro_id = lp.id)
  order by lp.id for update;
$$;

-- Quien activó «Mis finanzas» antes de abrir el negocio tiene la cuenta en cero, sin ningún asiento: ese saldo todavía no entró y el
-- ajuste lo lleva completo. No vale si el negocio tiene un movimiento que falta en el libro personal: el ajuste lo taparía.
-- Los aportes y préstamos con propuesta pendiente no molestan: el saldo esperado no los cuenta hasta que se confirman.
create function finperz_privado.espejo_sin_entrar(p_libro uuid, p_cuenta uuid, p_rol text)
returns boolean language sql stable set search_path = '' as $$
  select not exists (select 1 from public.renglones where cuenta_id = p_cuenta) and not exists (
    select 1 from public.renglones r join public.asientos a on a.id = r.asiento_id
    where r.cuenta_id = (finperz_privado.cuenta_por_rol(p_libro, case p_rol when 'inversion_negocios' then 'capital'
        when 'prestamos_a_negocios' then 'deudas_socios' else 'socios' end)).id
      and a.tipo <> 'apertura' and a.apertura_complementada_id is null and a.revierte_a is null
      and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id)
      and not exists (select 1 from public.operaciones_vinculadas ov where ov.asiento_negocio_id = a.id
        and ov.estado_espejo in ('sin_libro_personal', 'pendiente_personal')));
$$;

-- Qué impide ajustar. A quien no es titular del libro personal no se le dice nada de ese libro, ni siquiera que existe.
create function finperz_privado.revisar_espejo(p_libro uuid, p_roles text[])
returns jsonb language sql stable set search_path = '' as $$
  select case when not bool_and(e.titular) then jsonb_build_object('codigo', 'solo_otro_titular', 'mensaje',
      'Con tu usuario no se pueden cambiar los saldos iniciales de este negocio. Pedíselo a la otra persona titular.')
    when bool_or(e.saldo <> e.esperado and not finperz_privado.espejo_sin_entrar(p_libro, (e.cuenta).id, e.rol)) then jsonb_build_object('codigo', 'espejo_descalzado', 'mensaje',
      'Lo que figura en «Mis finanzas» ya no coincidía con este negocio. Revisá la inversión y los préstamos entre los dos antes de cambiar los saldos iniciales.')
    end from finperz_privado.espejos_del_negocio(p_libro, p_roles) e;
$$;

-- La fecha de «Inversión inicial en X» (o la del saldo inicial del préstamo); si no existe, hoy. Con ese mes cerrado, el primer día abierto.
create function finperz_privado.fecha_ajuste_espejo(p_cuenta public.cuentas, p_rol text)
returns date language sql stable set search_path = '' as $$
  select finperz_privado.primera_fecha_abierta_personal(p_cuenta.libro_id, coalesce((
    select a.fecha from public.asientos a join public.renglones r on r.asiento_id = a.id join public.cuentas c on c.id = r.cuenta_id
    where a.libro_id = p_cuenta.libro_id and c.negocio_id = p_cuenta.negocio_id and a.operacion_id is null
      and (a.motivo like 'Inversión inicial en %' or (c.id = p_cuenta.id and a.motivo like case p_rol
        when 'prestamos_a_negocios' then 'Préstamo inicial a %' when 'deudas_con_negocios' then 'Deuda inicial con %' end))
    order by c.id = p_cuenta.id desc, a.numero limit 1), finperz_privado.hoy_en_argentina()));
$$;

-- 2. El ajuste: lo que falta para llegar al saldo esperado, contra Patrimonio inicial. Sin diferencia no hay asiento.
create function finperz_privado.ajustar_mis_finanzas(p_libro uuid, p_roles text[], p_causa text, p_canal text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_espejo record; v_patrimonio public.cuentas; v_asiento uuid; v_fecha date; v_dif bigint; v_que text;
  v_ajustes jsonb := '[]'; v_negocio text;
begin
  select s.nombre into strict v_negocio from public.libros l join public.sujetos s on s.id = l.sujeto_id where l.id = p_libro;
  for v_espejo in select * from finperz_privado.espejos_del_negocio(p_libro, p_roles) loop
    v_dif := v_espejo.esperado - v_espejo.saldo;
    v_fecha := null; v_asiento := null;
    v_que := case v_espejo.rol when 'inversion_negocios' then 'inversión' when 'prestamos_a_negocios' then 'préstamo' else 'deuda' end;
    if v_dif <> 0 then
      v_patrimonio := finperz_privado.cuenta_por_rol(v_espejo.personal_libro_id, 'patrimonio_inicial');
      if not (v_espejo.cuenta).activa or v_patrimonio.id is null or not v_patrimonio.activa or not v_patrimonio.imputable then
        raise sqlstate 'FZ409' using constraint = 'espejo_sin_cuenta',
          message = 'No se puede actualizar «Mis finanzas» porque falta una cuenta activa de este negocio o Patrimonio inicial.';
      end if;
      v_fecha := finperz_privado.fecha_ajuste_espejo(v_espejo.cuenta, v_espejo.rol);
      insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por)
      values (v_espejo.personal_libro_id, v_fecha, 'manual', left(format('Ajuste de %s por %s de %s', v_que, p_causa, v_negocio), 300),
        auth.uid(), 'proceso', p_canal, null) returning id into v_asiento;
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      select v_asiento, x.orden, x.cuenta_id, case when x.al_debe then abs(v_dif) else 0 end,
        case when x.al_debe then 0 else abs(v_dif) end, (v_espejo.cuenta).moneda
      from (select row_number() over (order by y.al_debe desc) as orden, y.* from (values
        ((v_espejo.cuenta).id, (v_dif > 0) = ((v_espejo.cuenta).naturaleza = 'deudora')),
        (v_patrimonio.id, (v_dif > 0) <> ((v_espejo.cuenta).naturaleza = 'deudora'))) y(cuenta_id, al_debe)) x;
      insert into public.auditoria (sujeto_id, actor_id, actor_tipo, canal, accion, detalle)
      select l.sujeto_id, auth.uid(), 'proceso', p_canal, 'ajustar_espejo_cambio_inicio',
        jsonb_build_object('libro_id', l.id, 'negocio_libro_id', p_libro, 'asiento_id', v_asiento)
      from public.libros l where l.id = v_espejo.personal_libro_id;
    end if;
    if v_dif <> 0 or v_espejo.rol = 'inversion_negocios' then
      v_ajustes := v_ajustes || jsonb_build_object('concepto', v_que, 'cuenta', (v_espejo.cuenta).nombre,
        'antes_centavos', v_espejo.saldo::text, 'despues_centavos', v_espejo.esperado::text, 'fecha', v_fecha, 'asiento_id', v_asiento);
    end if;
  end loop;
  return v_ajustes;
end;
$$;

-- 3. Último control, con todo escrito: al confirmar, cada saldo coincide y no queda negativo en ninguna fecha desde el ajuste.
create function finperz_privado.verificar_espejo_ajustado()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_espejo record;
begin
  for v_espejo in select * from finperz_privado.espejos_del_negocio(new.libro_id, tg_argv::text[]) loop
    if v_espejo.saldo <> v_espejo.esperado then
      raise sqlstate 'FZ409' using constraint = 'espejo_no_ajustado',
        message = 'No se pudo completar el cambio: los saldos iniciales no quedaron iguales en los dos libros.';
    end if;
    if v_espejo.saldo < 0 or exists (
      select 1 from (
        select a.fecha, sum(sum(case (v_espejo.cuenta).naturaleza when 'deudora' then r.debe - r.haber else r.haber - r.debe end))
          over (order by a.fecha) as saldo
        from public.renglones r join public.asientos a on a.id = r.asiento_id
        where r.cuenta_id = (v_espejo.cuenta).id group by a.fecha
      ) dia where dia.saldo < 0 and dia.fecha >= finperz_privado.fecha_ajuste_espejo(v_espejo.cuenta, v_espejo.rol)
    ) then
      raise sqlstate 'FZ409' using constraint = 'espejo_negativo',
        message = 'Con estos saldos, tu inversión o un préstamo con el negocio quedaría negativo en «Mis finanzas». Revisá los saldos iniciales.';
    end if;
  end loop;
  return null;
end;
$$;
create constraint trigger aperturas_reemplazadas_espejo_ajustado after insert on finperz_privado.aperturas_reemplazadas
  deferrable initially deferred for each row
  execute function finperz_privado.verificar_espejo_ajustado('inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios');
create constraint trigger stock_inicial_espejo_ajustado after insert or update on public.stock_inicial
  deferrable initially deferred for each row when (new.asiento_complementario_id is not null)
  execute function finperz_privado.verificar_espejo_ajustado('inversion_negocios');

-- 4. Lo ya devuelto se compara con el capital y los préstamos fecha por fecha: un aporte posterior no tapa un negativo intermedio.
create or replace function finperz_privado.exigir_piso_del_titular(p_libro uuid)
returns void language plpgsql stable set search_path = '' as $$
declare v_que text; v_cuando text;
begin
  with ops as (
    select ov.tipo, a.fecha, ov.monto_devolucion_centavos as devuelto
    from public.operaciones_vinculadas ov join public.asientos a on a.id = ov.asiento_negocio_id
    where ov.negocio_libro_id = p_libro
      and ov.tipo in ('retiro', 'devolucion_prestamo_a_negocio', 'devolucion_prestamo_de_negocio')
      and (ov.tipo <> 'retiro' or ov.monto_devolucion_centavos > 0)
      and not exists (select 1 from public.asientos r where r.revierte_a = ov.asiento_negocio_id)
  ), movimientos as (
    select o.tipo, a.fecha, case o.tipo when 'devolucion_prestamo_de_negocio' then r.debe - r.haber else r.haber - r.debe end as centavos
    from (select distinct tipo from ops) o
      join public.renglones r on r.cuenta_id = (finperz_privado.cuenta_por_rol(p_libro, case o.tipo when 'retiro' then 'capital'
        when 'devolucion_prestamo_a_negocio' then 'deudas_socios' else 'socios' end)).id
      join public.asientos a on a.id = r.asiento_id
    union all select tipo, fecha, -devuelto from ops where tipo = 'retiro'
  ), dias as (
    select tipo, fecha, sum(sum(centavos)) over (partition by tipo order by fecha) as saldo from movimientos group by tipo, fecha
  ), negativos as (
    select tipo, min(fecha) filter (where saldo < 0) as desde, (array_agg(saldo order by fecha desc))[1] as final
    from dias group by tipo having min(saldo) < 0
  )
  select string_agg(distinct case tipo when 'retiro' then 'el capital' else 'el préstamo' end, ' y '),
      case when min(final) >= 0 then format(' el %s', to_char(min(desde), 'DD/MM/YYYY')) else '' end
    into v_que, v_cuando from negativos;
  if v_que is not null then
    raise sqlstate 'FZ409' using constraint = 'cambio_inicio_deja_negativo',
      message = format('Con estos saldos, lo ya devuelto supera %s%s. Revisá los saldos iniciales.', v_que, v_cuando);
  end if;
end;
$$;

-- 5. Se enganchan en el cambio de inicio, en su vista previa y en el stock que quedó para después.
create function finperz_privado.parchear_funcion_351(p_firma regprocedure, p_pares text[])
returns void language plpgsql set search_path = '' as $$
declare v_def text := pg_get_functiondef(p_firma); i integer;
begin
  for i in 1..array_length(p_pares, 1) loop
    if (length(v_def) - length(replace(v_def, p_pares[i][1], ''))) <> length(p_pares[i][1]) then
      raise exception 'Falta el ancla única % en %', i, p_firma; end if;
    v_def := replace(v_def, p_pares[i][1], p_pares[i][2]);
  end loop;
  execute v_def;
end;
$$;

select finperz_privado.parchear_funcion_351('finperz_privado.revisar_cambio_inicio(public.libros,jsonb,jsonb)', array[
  array[$q$  if exists (select 1 from finperz_privado.aperturas_espejo where negocio_libro_id = p_libro.id)
    or exists (select 1 from public.cuentas where negocio_id = p_libro.sujeto_id)
    or exists (select 1 from public.operaciones_vinculadas where negocio_libro_id = p_libro.id and personal_libro_id is not null) then
    bloqueos := bloqueos || jsonb_build_object('codigo', 'vinculado_mis_finanzas', 'mensaje',
      'Este negocio está vinculado a «Mis finanzas»: todavía no se puede cambiar su fecha de inicio.');
  end if;$q$,
    $q$  bloqueos := bloqueos || coalesce(finperz_privado.revisar_espejo(p_libro.id,
    array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios']), '[]');$q$]]);
select finperz_privado.parchear_funcion_351('finperz_privado.adelantar_fecha_arranque(uuid,jsonb,text)', array[
  array[$q$  select * into v_revision from$q$, $q$  perform finperz_privado.bloquear_mis_finanzas(p_libro);
  select * into v_revision from$q$],
  array[$q$'complemento_reemplazado_id', v_complemento);$q$, $q$'complemento_reemplazado_id', v_complemento,
    'mis_finanzas', finperz_privado.ajustar_mis_finanzas(p_libro,
      array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios'], 'cambio de fecha de inicio', p_canal));$q$],
  -- La auditoría del negocio la leen otras personas: no lleva nada del libro personal.
  array[$q$- array['lineas',$q$, $q$- array['mis_finanzas', 'lineas',$q$]]);
select finperz_privado.parchear_funcion_351('public.previsualizar_cambio_inicio(uuid,jsonb)', array[
  array[$q$  select * into v_revision from$q$, $q$  perform finperz_privado.bloquear_mis_finanzas(p_libro);
  select * into v_revision from$q$],
  -- Los controles que quedan para el final corren también acá: lo que rechaza la confirmación lo rechaza la vista previa.
  array[$q$      raise sqlstate 'FZ001';$q$, $q$      set constraints all immediate;
      raise sqlstate 'FZ001';$q$],
  array[$q$'avisos', coalesce(v_nueva->'avisos', '[]'),$q$, $q$'mis_finanzas', coalesce((select jsonb_agg(m - 'asiento_id' order by o)
      from jsonb_array_elements(v_nueva->'mis_finanzas') with ordinality x(m, o)), '[]'),
    'avisos', coalesce(v_nueva->'avisos', '[]') || case when exists (select 1 from public.operaciones_vinculadas ov
        where ov.negocio_libro_id = p_libro and ov.tipo = 'retiro'
          and not exists (select 1 from public.asientos r where r.revierte_a = ov.asiento_negocio_id))
      then '["Ya hay retiros registrados: conservan su reparto entre ganancia y devolución de inversión."]'::jsonb else '[]' end,$q$]]);
select finperz_privado.parchear_funcion_351('finperz_privado.guardar_stock_inicial(uuid,jsonb,text)', array[
  array[$q$  v_total numeric := 0;
begin$q$, $q$  v_total numeric := 0;
  v_bloqueo jsonb;
begin$q$],
  array[$q$      insert into public.asientos ($q$, $q$      perform finperz_privado.bloquear_mis_finanzas(p_libro);
      v_bloqueo := finperz_privado.revisar_espejo(p_libro, array['inversion_negocios']);
      if v_bloqueo is not null then
        raise exception using errcode = 'FZ409', constraint = v_bloqueo->>'codigo', message = v_bloqueo->>'mensaje';
      end if;
      insert into public.asientos ($q$],
  array[$q$             (v_complemento, 2, v_capital.id, 0, v_total::bigint, 'ARS');$q$,
    $q$             (v_complemento, 2, v_capital.id, 0, v_total::bigint, 'ARS');
      perform finperz_privado.ajustar_mis_finanzas(p_libro, array['inversion_negocios'], 'el stock inicial', p_canal);$q$]]);
drop function finperz_privado.parchear_funcion_351(regprocedure, text[]);

revoke all on function finperz_privado.espejos_del_negocio(uuid, text[]), finperz_privado.bloquear_mis_finanzas(uuid),
  finperz_privado.espejo_sin_entrar(uuid, uuid, text), finperz_privado.revisar_espejo(uuid, text[]), finperz_privado.fecha_ajuste_espejo(public.cuentas, text),
  finperz_privado.ajustar_mis_finanzas(uuid, text[], text, text), finperz_privado.verificar_espejo_ajustado()
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

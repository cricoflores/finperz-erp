-- #396 (358-B2) · Salida para quien cargó a mano la inversión o un préstamo en «Mis finanzas» antes de abrir el libro del negocio.
-- Esta migración no corrige ni marca libros existentes.

-- 1. Qué es una carga a mano. La usan la protección de las reversas y la apertura, para que las dos entiendan lo mismo.
-- Los saldos iniciales automáticos también se guardan como manuales de una persona: los deja afuera que solo existen cuando
-- el negocio ya tiene asientos. Por eso «sin ningún asiento», en la protección, no se puede relajar.
create function finperz_privado.es_carga_previa_espejo(p_asiento uuid)
returns boolean language sql stable set search_path = '' as $$
  select exists (
    select 1 from public.asientos a
    where a.id = p_asiento and a.tipo = 'manual' and a.actor_tipo = 'persona' and a.operacion_id is null
      and not exists (select 1 from public.operaciones_vinculadas ov where a.id in (ov.asiento_personal_id, ov.asiento_negocio_id))
      and not exists (select 1 from public.asientos rev where rev.revierte_a = a.id));
$$;

-- La única regla de si esa carga se puede revertir y con qué fecha; vacío si no se puede. La hace la persona titular, nunca un asistente ni
-- una credencial, y mientras ningún negocio del asiento tenga asientos en su libro, ni siquiera revertidos.
create function finperz_privado.fecha_reversa_carga_previa(p_libro uuid, p_asiento uuid)
returns date language sql stable set search_path = '' as $$
  select finperz_privado.primera_fecha_abierta_personal(p_libro, a.fecha)
  from public.asientos a
  where a.id = p_asiento and a.libro_id = p_libro and finperz_privado.es_carga_previa_espejo(a.id)
    and auth.jwt()->>'actor_tipo' = 'persona' and auth.jwt()->>'canal' <> 'mcp' and auth.jwt()->>'credencial_id' is null
    and auth.jwt()->>'agente_id' is null
    and exists (select 1 from public.renglones r join public.cuentas c on c.id = r.cuenta_id where r.asiento_id = a.id and c.negocio_id is not null)
    and not exists (
      select 1 from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = a.id and c.negocio_id is not null
        and not exists (
          select 1 from public.libros l cross join lateral finperz_privado.mis_finanzas_del_titular(l.id) t
          where l.sujeto_id = c.negocio_id and l.plan = 'negocio' and t.personal_libro_id = p_libro and t.propio
            and not exists (select 1 from public.asientos n where n.libro_id = l.id)));
$$;

-- 2. Antes de abrir: primero la titularidad, sin crear cuentas ni contar nada del otro libro; después, si el saldo no coincide y hay una
-- carga a mano en esa cuenta, el mensaje dice cómo salir. Con el asiento contrario el saldo coincide y la apertura sigue.
create or replace function finperz_privado.preparar_apertura_espejo(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
declare
  v_bloqueo jsonb;
  c_roles constant text[] := array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios'];
begin
  if exists (select 1 from finperz_privado.mis_finanzas_del_titular(p_libro) where not propio) then
    raise sqlstate 'FZ409' using constraint = 'solo_otro_titular',
      message = 'Con tu usuario no se pueden cambiar los saldos iniciales de este negocio. Pedíselo a la otra persona titular.';
  end if;
  perform finperz_privado.bloquear_mis_finanzas(p_libro);
  perform finperz_privado.asegurar_cuentas_espejo_negocio(personal_libro_id, negocio_id) from finperz_privado.mis_finanzas_del_titular(p_libro);
  v_bloqueo := finperz_privado.revisar_espejo(p_libro, c_roles);
  if v_bloqueo->>'codigo' = 'espejo_descalzado' and exists (
    select 1 from finperz_privado.espejos_del_negocio(p_libro, c_roles) e join public.renglones r on r.cuenta_id = (e.cuenta).id
    where e.saldo <> e.esperado and finperz_privado.es_carga_previa_espejo(r.asiento_id)
  ) then
    raise sqlstate 'FZ409' using constraint = 'espejo_con_carga_previa',
      message = 'Antes de abrir, en «Mis finanzas» se cargó a mano un movimiento en la cuenta de este negocio. '
        'Si la plata salió de tu caja o banco (o entró, si es una deuda) antes del inicio del negocio, cargá un asiento que pase ese importe a '
        'Patrimonio inicial. Si no, revertí la carga con su misma fecha y volvé a abrir el libro; si la plata se movió desde el inicio, cargala '
        'después como aporte o préstamo.';
  end if;
  if v_bloqueo is not null then
    raise exception using errcode = 'FZ409', constraint = v_bloqueo->>'codigo', message = v_bloqueo->>'mensaje';
  end if;
end;
$$;

-- 3. Cambios sobre las funciones vigentes.
create function finperz_privado.parchear_funcion_396(p_firma regprocedure, p_pares text[])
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

-- La protección se consulta con el libro personal ya tomado (`asientos_preparar`). El del negocio no se toma desde acá: el orden es
-- siempre negocio y después personal.
select finperz_privado.parchear_funcion_396('finperz_privado.proteger_reversa_saldo_espejo()', array[
  array[$q$  v_op public.operaciones_vinculadas;$q$, $q$  v_op public.operaciones_vinculadas;
  v_fecha date;$q$],
  array[$q$    raise sqlstate 'FZ409' using constraint = 'reversa_espejo_personal_no_permitida',
      message = 'No se puede revertir manualmente este asiento sobre una cuenta vinculada a un negocio.';
$q$, $q$    v_fecha := finperz_privado.fecha_reversa_carga_previa(new.libro_id, new.revierte_a);
    if v_fecha is null then
      raise sqlstate 'FZ409' using constraint = 'reversa_espejo_personal_no_permitida',
        message = 'No se puede revertir manualmente este asiento sobre una cuenta vinculada a un negocio.';
    end if;
    if new.fecha is distinct from v_fecha then
      raise sqlstate 'FZ409' using constraint = 'reversa_carga_previa_fecha',
        message = format('La reversa de esta carga va con fecha %s. Cambiá la fecha y volvé a intentar.', to_char(v_fecha, 'DD/MM/YYYY'));
    end if;
$q$]]);
-- El mes cerrado contesta antes que la protección. Rechaza lo mismo y con el mismo código; solo si es la reversa de una carga a mano que
-- se puede revertir, el texto dice la fecha. Con el mes abierto no se consulta nada más.
select finperz_privado.parchear_funcion_396('finperz_privado.verificar_periodo_asiento()', array[
  array[E'\nbegin\n', E'\ndeclare v_fecha date; v_regla text;\nbegin\n'],
  array[$q$    perform finperz_privado.exigir_periodo_abierto(new.libro_id, new.fecha);
$q$, $q$    if tg_op <> 'INSERT' or new.revierte_a is null then
      perform finperz_privado.exigir_periodo_abierto(new.libro_id, new.fecha);
    else
      begin
        perform finperz_privado.exigir_periodo_abierto(new.libro_id, new.fecha);
      exception when sqlstate 'FZ409' then
        get stacked diagnostics v_regla = constraint_name;
        if v_regla is distinct from 'periodo_cerrado' then raise; end if;
        v_fecha := finperz_privado.fecha_reversa_carga_previa(new.libro_id, new.revierte_a);
        if v_fecha is null then raise; end if;
        raise sqlstate 'FZ409' using constraint = 'periodo_cerrado', message = format('El período %s está cerrado. La reversa de esta carga va con fecha %s.',
          to_char(new.fecha, 'MM/YYYY'), to_char(v_fecha, 'DD/MM/YYYY'));
      end;
    end if;
$q$]]);
-- La fecha de la inversión sale del motivo solo si el asiento es del sistema: un ajuste o una apertura son de un proceso, y el saldo inicial
-- que se crea al activar «Mis finanzas» figura a nombre de la persona, pero siempre después de abierto el negocio. Una carga a mano anterior
-- a la apertura, compensada o revertida, no la fija: vale el inicio del negocio.
select finperz_privado.parchear_funcion_396('finperz_privado.fecha_ajuste_espejo(public.cuentas,text)', array[
  array[$q$and a.operacion_id is null$q$, $q$and a.operacion_id is null
      and (a.actor_tipo = 'proceso' or a.motivo not like 'Ajuste de %' and exists (
        select 1 from public.libros n join public.asientos ap on ap.libro_id = n.id and ap.tipo = 'apertura'
        where n.sujeto_id = p_cuenta.negocio_id and n.plan = 'negocio' and ap.registrado_en < a.registrado_en))$q$]]);
drop function finperz_privado.parchear_funcion_396(regprocedure, text[]);

revoke all on function finperz_privado.es_carga_previa_espejo(uuid), finperz_privado.fecha_reversa_carga_previa(uuid, uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

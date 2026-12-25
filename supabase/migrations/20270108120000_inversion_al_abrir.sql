-- #372 (358-A) · Abrir el libro o cargar el stock registra la inversión y los préstamos en «Mis finanzas», con el ajuste de #361.
-- De acá en adelante: esta migración no corrige ni marca libros existentes. Los datos de los comentarios son inventados.

-- 1. «Mis finanzas» activada de quien es titular de un negocio a nombre propio. Otros dueños y las sociedades quedan afuera.
create function finperz_privado.mis_finanzas_del_titular(p_libro uuid)
returns table (personal_libro_id uuid, negocio_id uuid, propio boolean) language sql stable set search_path = '' as $$
  select lp.id, n.id, public.es_dueno(sp.id)
  from public.libros l join public.sujetos n on n.id = l.sujeto_id and n.tipo = 'persona_humana'
    join public.sujetos sp on sp.clase = 'personal' and sp.titular_id = n.titular_id
    join public.libros lp on lp.sujeto_id = sp.id and lp.plan = 'personal'
  where l.id = p_libro and exists (select 1 from public.cuentas where libro_id = lp.id);
$$;

-- Capital de la apertura con su complemento de stock: la vigente o, con `p_asientos`, la que se está reemplazando.
create function finperz_privado.capital_de_apertura(p_libro uuid, p_asientos uuid[] default null)
returns bigint language sql stable set search_path = '' as $$
  select coalesce(sum(r.haber - r.debe), 0)::bigint
  from public.asientos a join public.renglones r on r.asiento_id = a.id join public.cuentas c on c.id = r.cuenta_id and c.rol = 'capital'
  where a.libro_id = p_libro and a.tipo in ('apertura', 'complemento_apertura')
    and case when p_asientos is null then not exists (select 1 from public.asientos rev where rev.revierte_a = a.id) else a.id = any(p_asientos) end;
$$;

create function finperz_privado.aviso_sin_inversion(p_libro uuid)
returns text[] language sql stable set search_path = '' as $$
  select case when finperz_privado.capital_de_apertura(p_libro) <= 0
      and exists (select 1 from finperz_privado.mis_finanzas_del_titular(p_libro) where propio)
    then array['El capital inicial del negocio es cero o negativo: en «Mis finanzas» tu inversión inicial queda en $ 0.'] else '{}' end;
$$;

create or replace function finperz_privado.bloquear_mis_finanzas(p_libro uuid)
returns void language sql set search_path = '' as $$
  select 1 from public.libros
  where id in (select personal_libro_id from finperz_privado.mis_finanzas_del_titular(p_libro) where propio) order by id for update;
$$;

-- Antes de abrir: toma el libro personal, crea las cuentas del negocio si faltan y frena a quien no es titular de ese libro.
create function finperz_privado.preparar_apertura_espejo(p_libro uuid)
returns void language plpgsql set search_path = '' as $$
declare v_bloqueo jsonb;
begin
  perform finperz_privado.bloquear_mis_finanzas(p_libro);
  perform finperz_privado.asegurar_cuentas_espejo_negocio(personal_libro_id, negocio_id) from finperz_privado.mis_finanzas_del_titular(p_libro);
  v_bloqueo := finperz_privado.revisar_espejo(p_libro, array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios']);
  if v_bloqueo is not null then
    raise exception using errcode = 'FZ409', constraint = v_bloqueo->>'codigo', message = v_bloqueo->>'mensaje';
  end if;
end;
$$;

-- 2. Al confirmar, cada saldo coincide. El negativo por fecha lo controla el ajuste, que conoce el antes y el después.
create or replace function finperz_privado.verificar_espejo_ajustado()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_espejo record;
begin
  for v_espejo in select * from finperz_privado.espejos_del_negocio(new.libro_id, tg_argv::text[]) loop
    if v_espejo.saldo <> v_espejo.esperado then
      raise sqlstate 'FZ409' using constraint = 'espejo_no_ajustado',
        message = 'No se pudo completar el cambio: los saldos iniciales no quedaron iguales en los dos libros.';
    end if;
  end loop;
  return null;
end;
$$;
create constraint trigger aperturas_espejo_ajustado after insert on public.aperturas
  deferrable initially deferred for each row
  execute function finperz_privado.verificar_espejo_ajustado('inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios');

-- 3. Cambios sobre las funciones vigentes.
create function finperz_privado.parchear_funcion_372(p_firma regprocedure, p_pares text[])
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

select finperz_privado.parchear_funcion_372('finperz_privado.espejos_del_negocio(uuid,text[])', array[
  array[$q$join public.libros lp on lp.id = c.libro_id$q$, $q$join public.libros lp on lp.id = c.libro_id
      and lp.id in (select personal_libro_id from finperz_privado.mis_finanzas_del_titular(p_libro))$q$]]);
-- La inversión de apertura es el mayor entre el capital y 0.
select finperz_privado.parchear_funcion_372('finperz_privado.saldo_espejo_esperado(uuid,text)', array[
  array[$q$c.rol = 'capital';

    select v_saldo$q$, $q$c.rol = 'capital';

    select v_saldo + greatest(-finperz_privado.capital_de_apertura(p_negocio_libro_id), 0)$q$]]);
-- Un ajuste posterior va el mismo día que el primero de esa cuenta; sin ninguno, el inicio del negocio (nunca antes que el del libro personal).
select finperz_privado.parchear_funcion_372('finperz_privado.fecha_ajuste_espejo(public.cuentas,text)', array[
  array[$q$a.motivo like case p_rol$q$, $q$a.motivo like any (array['Ajuste de %', case p_rol$q$],
  array[$q$'Deuda inicial con %' end$q$, $q$'Deuda inicial con %' end])$q$],
  array[$q$finperz_privado.hoy_en_argentina()$q$,
    $q$(select l.fecha_arranque from public.libros l where l.sujeto_id = p_cuenta.negocio_id and l.plan = 'negocio')$q$]]);
select finperz_privado.parchear_funcion_372('finperz_privado.ajustar_mis_finanzas(uuid,text[],text,text)', array[
  array[$q$v_negocio text;
begin$q$, $q$v_negocio text; v_traba date;
begin
  -- La titularidad se comprueba acá, antes de escribir, aunque quien llama ya la haya mirado.
  if finperz_privado.revisar_espejo(p_libro, p_roles)->>'codigo' = 'solo_otro_titular' then
    raise sqlstate 'FZ409' using constraint = 'solo_otro_titular', message = finperz_privado.revisar_espejo(p_libro, p_roles)->>'mensaje';
  end if;$q$],
  array[$q$left(format('Ajuste de %s por %s de %s', v_que, p_causa, v_negocio), 300)$q$,
    $q$left(case when p_causa is not null then format('Ajuste de %s por %s de %s', v_que, p_causa, v_negocio)
          else format(case v_espejo.rol when 'inversion_negocios' then 'Inversión inicial en %s' when 'prestamos_a_negocios' then 'Préstamo inicial a %s'
            else 'Deuda inicial con %s' end, v_negocio) end, 300)$q$],
  -- Solo un ajuste que baja puede empeorar un día, y lo hace desde su fecha en adelante.
  array[$q$      insert into public.auditoria$q$, $q$      select min(dia.fecha) into v_traba from (
        select a.fecha, sum(sum(case (v_espejo.cuenta).naturaleza when 'deudora' then r.debe - r.haber else r.haber - r.debe end))
          over (order by a.fecha) as saldo
        from public.renglones r join public.asientos a on a.id = r.asiento_id where r.cuenta_id = (v_espejo.cuenta).id group by a.fecha
      ) dia where v_dif < 0 and dia.saldo < 0 and dia.fecha >= v_fecha;
      if v_traba is not null then
        raise sqlstate 'FZ409' using constraint = 'espejo_negativo', message = format('Con estos saldos, tu inversión o un préstamo con el negocio '
          'quedaría negativo en «Mis finanzas» el %s. Revisá los saldos iniciales.', to_char(v_traba, 'DD/MM/YYYY'));
      end if;
      insert into public.auditoria$q$]]);
-- El mismo criterio del lado del negocio: cada día se compara con la apertura que se reemplaza, y solo frena si queda bajo cero y peor.
select finperz_privado.parchear_funcion_372('finperz_privado.exigir_piso_del_titular(uuid)', array[
  array[$q$  with ops as ($q$, $q$  with viejos as (
    select coalesce((select asientos from finperz_privado.cambios_arranque where libro_id = p_libro), '{}') as ids
  ), ops as ($q$],
  array[$q$else r.haber - r.debe end as centavos$q$, $q$else r.haber - r.debe end as centavos,
      a.revierte_a = any(v.ids) or (a.tipo in ('apertura', 'complemento_apertura') and a.id <> all(v.ids)) as nuevo$q$],
  array[$q$from (select distinct tipo from ops) o$q$, $q$from viejos v, (select distinct tipo from ops) o$q$],
  array[$q$union all select tipo, fecha, -devuelto from ops where tipo = 'retiro'$q$,
    $q$union all select tipo, fecha, -devuelto, false from ops where tipo = 'retiro'
    union all select 'retiro', l.fecha_arranque, x.piso - x.antes, true from public.libros l, viejos v, lateral (select
        greatest(-finperz_privado.capital_de_apertura(p_libro), 0) as piso, greatest(-finperz_privado.capital_de_apertura(p_libro, v.ids), 0) as antes) x
      where l.id = p_libro and exists (select 1 from ops where tipo = 'retiro')
    union all select 'retiro', l.fecha_arranque, greatest(-finperz_privado.capital_de_apertura(p_libro, v.ids), 0), false from public.libros l, viejos v
      where l.id = p_libro and exists (select 1 from ops where tipo = 'retiro')$q$],
  array[$q$select tipo, fecha, sum(sum(centavos)) over (partition by tipo order by fecha) as saldo from movimientos group by tipo, fecha$q$,
    $q$select tipo, fecha, case when despues < antes then despues else greatest(despues, 0) end as saldo from (
      select tipo, fecha, sum(sum(centavos)) over (partition by tipo order by fecha) as despues,
        sum(coalesce(sum(centavos) filter (where nuevo is not true), 0)) over (partition by tipo order by fecha) as antes
      from movimientos group by tipo, fecha) x$q$]]);
select finperz_privado.parchear_funcion_372('finperz_privado.abrir_libro(uuid,jsonb,text)', array[
  array[$q$  v_cambio boolean :=$q$, $q$  v_mis_finanzas jsonb;
  v_cambio boolean :=$q$],
  array[$q$message = 'El libro ya está abierto.';
  end if;$q$, $q$message = 'El libro ya está abierto.';
  end if;
  if not v_cambio then perform finperz_privado.preparar_apertura_espejo(p_libro); end if;$q$],
  array[$q$  perform finperz_privado.auditar(v_sujeto.id, 'abrir_libro'$q$, $q$  if not v_cambio then
    v_mis_finanzas := finperz_privado.ajustar_mis_finanzas(p_libro, array['inversion_negocios', 'prestamos_a_negocios', 'deudas_con_negocios'], null, p_canal);
  end if;
  v_avisos := v_avisos || finperz_privado.aviso_sin_inversion(p_libro);
  perform finperz_privado.auditar(v_sujeto.id, 'abrir_libro'$q$],
  array[$q$'avisos', to_jsonb(v_avisos));$q$, $q$'avisos', to_jsonb(v_avisos))
    || case when v_mis_finanzas <> '[]' then jsonb_build_object('mis_finanzas', v_mis_finanzas) else '{}' end;$q$]]);
select finperz_privado.parchear_funcion_372('finperz_privado.guardar_stock_inicial(uuid,jsonb,text)', array[
  array[$q$'criterio_valuacion', v_criterio, 'asiento_complementario_id', v_complemento);$q$,
    $q$'criterio_valuacion', v_criterio, 'asiento_complementario_id', v_complemento)
    || case when v_complemento is not null and finperz_privado.aviso_sin_inversion(p_libro) <> '{}'
      then jsonb_build_object('avisos', finperz_privado.aviso_sin_inversion(p_libro)) else '{}' end;$q$]]);
drop function finperz_privado.parchear_funcion_372(regprocedure, text[]);

revoke all on function finperz_privado.mis_finanzas_del_titular(uuid), finperz_privado.capital_de_apertura(uuid, uuid[]),
  finperz_privado.aviso_sin_inversion(uuid), finperz_privado.preparar_apertura_espejo(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

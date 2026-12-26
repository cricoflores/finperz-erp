-- #384-A (parte de #384): estados de propinas de Mercado Pago, guardas de respuesta y helper de venta Fudo.
-- No entra el freno a la reversa común, ni corregir_propina_mp, ni la vista previa, ni consultar_desvio_mp.

alter table public.movimientos_mp
  drop constraint movimientos_mp_estado_r1_check,
  add constraint movimientos_mp_estado_r1_check check (estado_r1 in (
    'propina_sugerida', 'esperando_otra_billetera', 'traspaso_detectado', 'cruce_venta_fudo',
    'revision_traspaso', 'para_r2', 'descartada_r2', 'confirmada_propina',
    'confirmada_otra_cuenta', 'corregida'
  ));

-- Puesta al día de lo ya guardado y rescate histórico único. No toca asientos, renglones ni importes.
-- PUESTA_AL_DIA_PROPINAS_MP_INICIO
do $puesta$
declare v_confirmadas integer; v_rescatadas integer;
begin
  update public.movimientos_mp m set estado_r1 = 'confirmada_otra_cuenta'
  from public.propuestas p
  where p.id = m.propuesta_id and p.libro_id = m.libro_id
    and m.no_es_propina_en is not null and p.asiento_id is not null
    and not exists (select 1 from public.asientos r where r.libro_id = p.libro_id and r.revierte_a = p.asiento_id)
    and m.estado_r1 is distinct from 'confirmada_otra_cuenta' and m.estado_r1 is distinct from 'corregida';
  get diagnostics v_confirmadas = row_count;
  update public.movimientos_mp m
    set estado_r1 = 'para_r2', condicion = 'revisar', propuesta_id = null, venta_pasarela_id = null,
      aviso = 'Fijate si ya lo cargaste a mano', revisar_manual_en = coalesce(m.revisar_manual_en, now())
  from public.propuestas p
  where p.id = m.propuesta_id and p.libro_id = m.libro_id
    and m.no_es_propina_en is not null and p.asiento_id is not null
    and m.estado_r1 is distinct from 'corregida'
    and exists (select 1 from public.asientos r where r.libro_id = p.libro_id and r.revierte_a = p.asiento_id);
  get diagnostics v_rescatadas = row_count;
  raise notice 'Propinas MP: puesta al día de % fila(s) a confirmada_otra_cuenta y rescate de % fila(s) a para_r2.',
    v_confirmadas, v_rescatadas;
end;
$puesta$;
-- PUESTA_AL_DIA_PROPINAS_MP_FIN

-- confirmar_propuestas deja confirmada_otra_cuenta cuando la propuesta ya no es propina_mp.
do $parche$
declare v_def text;
begin
  v_def := pg_get_functiondef('finperz_privado.confirmar_propuestas(uuid,jsonb)'::regprocedure);
  if length(v_def) - length(replace(v_def, $a$    if v_propuesta.fudo_tipo = 'propina_mp' then
      update public.movimientos_mp set estado_r1 = 'confirmada_propina'
        where libro_id = p_libro and propuesta_id = v_propuesta.id;
    end if;$a$, '')) <> length($a$    if v_propuesta.fudo_tipo = 'propina_mp' then
      update public.movimientos_mp set estado_r1 = 'confirmada_propina'
        where libro_id = p_libro and propuesta_id = v_propuesta.id;
    end if;$a$) then
    raise exception 'Falta el ancla de confirmar_propuestas en #384-A';
  end if;
  execute replace(v_def, $a$    if v_propuesta.fudo_tipo = 'propina_mp' then
      update public.movimientos_mp set estado_r1 = 'confirmada_propina'
        where libro_id = p_libro and propuesta_id = v_propuesta.id;
    end if;$a$, $n$    if v_propuesta.fudo_tipo = 'propina_mp' then
      update public.movimientos_mp set estado_r1 = 'confirmada_propina'
        where libro_id = p_libro and propuesta_id = v_propuesta.id;
    else
      update public.movimientos_mp set estado_r1 = 'confirmada_otra_cuenta'
        where libro_id = p_libro and propuesta_id = v_propuesta.id and no_es_propina_en is not null;
    end if;$n$);
end;
$parche$;

-- corregir_propuesta no vuelve a Propinas después de «Era una venta» o «Era otra cosa».
do $parche$
declare v_def text;
begin
  v_def := pg_get_functiondef('finperz_privado.corregir_propuesta(uuid,uuid,text,uuid,bigint,boolean,uuid,uuid,text)'::regprocedure);
  if length(v_def) - length(replace(v_def, $a$  if v_propuesta.fudo_tipo is distinct from 'propina_mp' and exists (select 1 from public.cuentas c
    where c.id = p_cuenta and c.libro_id = v_libro.id and c.rol = 'propinas') then$a$, '')) <> length($a$  if v_propuesta.fudo_tipo is distinct from 'propina_mp' and exists (select 1 from public.cuentas c
    where c.id = p_cuenta and c.libro_id = v_libro.id and c.rol = 'propinas') then$a$) then
    raise exception 'Falta el ancla de corregir_propuesta en #384-A';
  end if;
  execute replace(v_def, $a$  if v_propuesta.fudo_tipo is distinct from 'propina_mp' and exists (select 1 from public.cuentas c
    where c.id = p_cuenta and c.libro_id = v_libro.id and c.rol = 'propinas') then$a$, $n$  if v_propuesta.fudo_tipo is distinct from 'propina_mp' and exists (select 1 from public.cuentas c
    where c.id = p_cuenta and c.libro_id = v_libro.id and c.rol = 'propinas') then
    if exists (select 1 from public.movimientos_mp m where m.libro_id = v_libro.id and m.propuesta_id = p_propuesta and m.no_es_propina_en is not null) then
      raise sqlstate 'FZ409' using constraint = 'propina_mp_descartada_no_vuelve_por_corregir_propuesta',
        message = 'La propuesta de Mercado Pago ya se respondió como «no es propina»: no se puede volver a Propinas.';
    end if;$n$);
end;
$parche$;

-- Tabla append-only de correcciones de propina, lista también para #385.
-- Sin FK declarativa a movimientos_mp ni ventas_pasarela (haría fallar su TRUNCATE con 0A000 antes del trigger de
-- inmutabilidad, 23001): la existencia y el mismo libro_id los cuida el trigger de inserción, con el patrón de #343.
create table public.correcciones_propina (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros (id),
  origen text not null check (origen in ('mp', 'fudo')),
  movimiento_mp_id uuid,
  propuesta_id uuid references public.propuestas (id),
  anterior_id uuid references public.correcciones_propina (id),
  venta_pasarela_id uuid,
  asiento_billetera_id uuid references public.asientos (id),
  asiento_corregido_id uuid references public.asientos (id),
  reversa_id uuid references public.asientos (id),
  asiento_nuevo_id uuid references public.asientos (id),
  asiento_vigente_id uuid references public.asientos (id),
  es_pase_entre_cuentas boolean not null default false,
  destino text not null check (destino in ('venta', 'cuenta', 'propina', 'revisar')),
  cuenta_anterior_id uuid references public.cuentas (id),
  cuenta_nueva_id uuid references public.cuentas (id),
  importe_centavos bigint not null check (importe_centavos > 0),
  motivo text not null check (length(btrim(motivo)) between 1 and 300),
  corregida_por uuid not null references public.usuarios (id),
  corregida_en timestamptz not null default now(),
  check (destino = 'revisar' or asiento_vigente_id is not null)
);
create unique index correcciones_propina_raiz on public.correcciones_propina (movimiento_mp_id) where anterior_id is null;
create unique index correcciones_propina_cadena on public.correcciones_propina (anterior_id) where anterior_id is not null;
create unique index correcciones_propina_reversa_unica on public.correcciones_propina (asiento_corregido_id) where reversa_id is not null;
create index correcciones_propina_por_movimiento on public.correcciones_propina (movimiento_mp_id, corregida_en, id);
create index correcciones_propina_venta_pasarela on public.correcciones_propina (venta_pasarela_id) where venta_pasarela_id is not null;

-- Cumplen el papel de la FK en los dos sentidos, sin bloquear el TRUNCATE que cuida otro trigger.
create function finperz_privado.exigir_referencias_correccion_propina() returns trigger
language plpgsql set search_path = '' as $$
declare v_ref record; v_ok boolean;
begin
  for v_ref in select * from (values
    ('movimiento_mp_id', new.movimiento_mp_id, 'movimientos_mp'),
    ('propuesta_id', new.propuesta_id, 'propuestas'),
    ('anterior_id', new.anterior_id, 'correcciones_propina'),
    ('venta_pasarela_id', new.venta_pasarela_id, 'ventas_pasarela'),
    ('asiento_billetera_id', new.asiento_billetera_id, 'asientos'),
    ('asiento_corregido_id', new.asiento_corregido_id, 'asientos'),
    ('reversa_id', new.reversa_id, 'asientos'),
    ('asiento_nuevo_id', new.asiento_nuevo_id, 'asientos'),
    ('asiento_vigente_id', new.asiento_vigente_id, 'asientos'),
    ('cuenta_anterior_id', new.cuenta_anterior_id, 'cuentas'),
    ('cuenta_nueva_id', new.cuenta_nueva_id, 'cuentas')
  ) as r (columna, valor, tabla)
  loop
    if v_ref.valor is not null then
      execute format('select true from public.%I where id = $1 and libro_id = $2 for key share', v_ref.tabla)
        into v_ok using v_ref.valor, new.libro_id;
      if v_ok is null then
        raise foreign_key_violation using
          constraint = 'correcciones_propina_' || v_ref.columna || '_fk',
          table = 'correcciones_propina', schema = 'public',
          message = format('La referencia %s de la corrección de propina tiene que existir en el mismo libro.', v_ref.columna);
      end if;
    end if;
  end loop;
  return new;
end;
$$;
create trigger correcciones_propina_referencias before insert on public.correcciones_propina
  for each row execute function finperz_privado.exigir_referencias_correccion_propina();

create function finperz_privado.proteger_movimiento_relacionado_mp() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Si se borra el libro entero, sus movimientos se van con él.
  if exists (select 1 from public.correcciones_propina c join public.libros l on l.id = c.libro_id
    where c.movimiento_mp_id = old.id) then
    raise foreign_key_violation using constraint = 'correcciones_propina_movimiento_mp_id_fk',
      table = 'movimientos_mp', schema = 'public',
      message = 'El movimiento está relacionado con una corrección de propina: no se puede borrar.';
  end if;
  return old;
end;
$$;
create trigger movimientos_mp_correccion_propina before delete on public.movimientos_mp
  for each row execute function finperz_privado.proteger_movimiento_relacionado_mp();

create function finperz_privado.proteger_venta_relacionada_correccion() returns trigger
language plpgsql set search_path = '' as $$
begin
  -- Si se borra el libro entero, sus cobros se van con él.
  if exists (select 1 from public.correcciones_propina c join public.libros l on l.id = c.libro_id
    where c.venta_pasarela_id = old.id) then
    raise foreign_key_violation using constraint = 'correcciones_propina_venta_pasarela_id_fk',
      table = 'ventas_pasarela', schema = 'public',
      message = 'El cobro está relacionado con una corrección de propina: no se puede borrar.';
  end if;
  return old;
end;
$$;
create trigger ventas_pasarela_correccion_propina before delete on public.ventas_pasarela
  for each row execute function finperz_privado.proteger_venta_relacionada_correccion();

alter table public.correcciones_propina enable row level security;
revoke all on public.correcciones_propina
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp, finperz_correos,
    finperz_lectura_saldos, finperz_cotizador, finperz_aprobador;
grant select on public.correcciones_propina to authenticated;
create policy correcciones_propina_visibles on public.correcciones_propina for select to authenticated
  using (libro_id = any ((select public.libros_visibles_ids())::uuid[]));
create trigger correcciones_propina_inmutables_truncate before truncate on public.correcciones_propina
  for each statement execute function finperz_privado.rechazar_vaciado();
create function finperz_privado.rechazar_cambio_correccion_propina() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise restrict_violation using constraint = 'correcciones_propina_inmutables',
    message = 'Una corrección de propina registrada no se cambia ni se borra.';
end;
$$;
create trigger correcciones_propina_inmutables before update or delete on public.correcciones_propina
  for each row execute function finperz_privado.rechazar_cambio_correccion_propina();

-- Marca transaccional interna para #384-B: sin permisos para ningún rol de la aplicación.
create table finperz_privado.correcciones_en_curso (
  asiento_id uuid primary key,
  xact xid8 not null default pg_current_xact_id()
);
alter table finperz_privado.correcciones_en_curso enable row level security;
create policy correcciones_en_curso_solo_por_comando on finperz_privado.correcciones_en_curso
  as restrictive for all to authenticated using (false) with check (false);
revoke all on finperz_privado.correcciones_en_curso
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp, finperz_correos,
    finperz_lectura_saldos, finperz_cotizador, finperz_aprobador;

-- Identifica la venta de Fudo de un movimiento MP por cobro, día, cuenta de acreditación y total.
create function finperz_privado.venta_fudo_de_movimiento_mp(p_movimiento uuid)
returns table (identificada boolean, numero text, propuesta_id uuid, propina_marcada_centavos bigint)
language sql stable set search_path = '' as $$
  with mov as (
    select m.id, m.libro_id, coalesce(m.venta_pasarela_id, (
      select c.venta_pasarela_id from public.correcciones_propina c
      where c.libro_id = m.libro_id and c.movimiento_mp_id = m.id and c.venta_pasarela_id is not null
      order by (c.anterior_id is not null), c.corregida_en, c.id limit 1
    )) as cobro_id
    from public.movimientos_mp m where m.id = p_movimiento
  ), cobro as (
    select mov.libro_id, v.id as cobro_id, v.bruto_centavos,
      (coalesce(v.aprobada_en, v.creada_en) at time zone 'America/Argentina/Buenos_Aires')::date as dia,
      case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI'
        then (select c.id from public.cuentas c where c.libro_id = mov.libro_id and c.rol = 'mp_delivery_a_acreditar' limit 1)
        else b.cuenta_acreditar_id end as cuenta_acreditacion
    from mov
    join public.ventas_pasarela v on v.id = mov.cobro_id and v.libro_id = mov.libro_id and v.pasarela = 'mercado_pago'
      and v.estado = 'approved' and v.tipo_operacion is distinct from 'account_fund'
    join public.billeteras_mp b on b.id = v.billetera_mp_id and b.libro_id = mov.libro_id
  ), unico as (
    select c.* from cobro c
    where c.cuenta_acreditacion is not null
      and (select count(*) from public.ventas_pasarela o
        join public.billeteras_mp ob on ob.id = o.billetera_mp_id and ob.libro_id = o.libro_id
        where o.libro_id = c.libro_id and o.pasarela = 'mercado_pago' and o.estado = 'approved'
          and o.tipo_operacion is distinct from 'account_fund' and o.bruto_centavos = c.bruto_centavos
          and (coalesce(o.aprobada_en, o.creada_en) at time zone 'America/Argentina/Buenos_Aires')::date = c.dia
          and case when upper(btrim(coalesce(o.marketplace, ''))) = 'MELI'
            then (select oc.id from public.cuentas oc where oc.libro_id = c.libro_id and oc.rol = 'mp_delivery_a_acreditar' limit 1)
            else ob.cuenta_acreditar_id end = c.cuenta_acreditacion) = 1
  ), candidatas as (
    select p.libro_id, p.fudo_venta_id, p.id, p.importe, p.fudo_propina, c.bruto_centavos, c.cobro_id
    from unico c
    join public.propuestas p on p.libro_id = c.libro_id and p.fecha = c.dia
      and p.fudo_tipo = 'venta' and not p.descartada and not p.requiere_ia and p.fudo_venta_id is not null
    join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p.libro_id
      and m.estado = 'asignado' and m.tipo_destino = 'cuenta' and m.cuenta_id = c.cuenta_acreditacion
    where not exists (
      select 1 from public.propuestas x
      where x.libro_id = p.libro_id and x.fudo_venta_id = p.fudo_venta_id
        and ((x.fudo_tipo = 'venta' and not x.descartada
              and coalesce(lower(btrim(x.fudo_detalle->>'estado_origen')), 'cerrada') <> 'cerrada')
          or (x.fudo_tipo = 'anulacion' and (not x.descartada or x.motivo_descarte = 'neto_cero_del_dia')))
    )
  ), grupos as (
    select g.libro_id, g.fudo_venta_id, g.bruto_centavos, g.cobro_id,
      sum(g.importe)::bigint as total_importe,
      (sum(g.importe) + v.propina_marcada)::bigint as total_con_propina,
      (array_agg(g.id order by g.id))[1] as propuesta_venta_id,
      (v.propina_marcada - v.propina_corregida)::bigint as propina_vigente
    from candidatas g
    cross join lateral (
      select sum(coalesce(p.fudo_propina, 0))::bigint as propina_marcada,
        coalesce(sum((
          select coalesce(sum(cp.importe_centavos), 0) from public.correcciones_propina cp
          where cp.libro_id = p.libro_id and cp.origen = 'fudo' and cp.propuesta_id = p.id
        )), 0)::bigint as propina_corregida
      from public.propuestas p
      where p.libro_id = g.libro_id and p.fudo_venta_id = g.fudo_venta_id
        and p.fudo_tipo = 'venta' and not p.descartada and p.fudo_venta_id is not null
    ) v
    group by g.libro_id, g.fudo_venta_id, g.bruto_centavos, g.cobro_id, v.propina_marcada, v.propina_corregida
  ), filtrados as (
    select g.* from grupos g
    where g.total_importe = g.bruto_centavos
      or (g.total_con_propina = g.bruto_centavos and not exists (
        select 1 from grupos x where x.cobro_id = g.cobro_id and x.total_importe = x.bruto_centavos))
  ), elegido as (
    select f.* from filtrados f where (select count(*) from filtrados) = 1
  )
  select exists (select 1 from elegido),
    (select f.fudo_venta_id from elegido f),
    (select f.propuesta_venta_id from elegido f),
    (select greatest(0::bigint, f.propina_vigente) from elegido f);
$$;

revoke all on function finperz_privado.rechazar_cambio_correccion_propina(),
  finperz_privado.exigir_referencias_correccion_propina(),
  finperz_privado.proteger_movimiento_relacionado_mp(),
  finperz_privado.proteger_venta_relacionada_correccion(),
  finperz_privado.venta_fudo_de_movimiento_mp(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp, finperz_correos,
    finperz_lectura_saldos, finperz_cotizador, finperz_aprobador;

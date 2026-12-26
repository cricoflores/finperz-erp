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
    and m.estado_r1 is distinct from 'confirmada_otra_cuenta';
  get diagnostics v_confirmadas = row_count;
  update public.movimientos_mp m
    set estado_r1 = 'para_r2', condicion = 'revisar', propuesta_id = null, venta_pasarela_id = null,
      aviso = 'Fijate si ya lo cargaste a mano', revisar_manual_en = coalesce(m.revisar_manual_en, now())
  from public.propuestas p
  where p.id = m.propuesta_id and p.libro_id = m.libro_id
    and m.no_es_propina_en is not null and p.asiento_id is not null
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
-- Sin FK a movimientos_mp ni ventas_pasarela: una FK haría fallar su TRUNCATE con 0A000 antes del trigger de inmutabilidad (23001).
-- Tras corregir, el movimiento suelta su cobro y la corrección es lo único que lo recuerda.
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

alter table public.correcciones_propina enable row level security;
revoke all on public.correcciones_propina
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp, finperz_correos;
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
    select mov.libro_id, v.id as cobro_id, v.bruto_centavos, v.creada_en, v.aprobada_en,
      case when upper(btrim(coalesce(v.marketplace, ''))) = 'MELI'
        then (select c.id from public.cuentas c where c.libro_id = mov.libro_id and c.rol = 'mp_delivery_a_acreditar' limit 1)
        else b.cuenta_acreditar_id end as cuenta_acreditacion
    from mov
    join public.ventas_pasarela v on v.id = mov.cobro_id and v.libro_id = mov.libro_id and v.pasarela = 'mercado_pago'
    join public.billeteras_mp b on b.id = v.billetera_mp_id and b.libro_id = mov.libro_id
  ), grupos as (
    select p.libro_id, p.fudo_venta_id, c.bruto_centavos, c.cobro_id,
      sum(p.importe)::bigint as total_importe,
      sum(p.importe + coalesce(p.fudo_propina, 0))::bigint as total_con_propina,
      (array_agg(p.id order by p.id))[1] as propuesta_venta_id,
      (sum(coalesce(p.fudo_propina, 0)) - coalesce(sum((
        select sum(cp.importe_centavos) from public.correcciones_propina cp
        where cp.libro_id = p.libro_id and cp.origen = 'fudo' and cp.propuesta_id = p.id
      )), 0))::bigint as propina_vigente
    from cobro c
    join public.propuestas p on p.libro_id = c.libro_id
      and p.fecha = (coalesce(c.aprobada_en, c.creada_en) at time zone 'America/Argentina/Buenos_Aires')::date
      and p.fudo_tipo = 'venta' and not p.descartada and p.fudo_venta_id is not null
    join public.medios_pago m on m.id = p.medio_pago_id and m.libro_id = p.libro_id
      and m.estado = 'asignado' and m.tipo_destino = 'cuenta' and m.cuenta_id = c.cuenta_acreditacion
    where c.cuenta_acreditacion is not null
    group by p.libro_id, p.fudo_venta_id, c.bruto_centavos, c.cobro_id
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
  finperz_privado.venta_fudo_de_movimiento_mp(uuid)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp, finperz_correos;

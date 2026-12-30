-- #516 · Pases entre la caja local y la caja administración: movimientos de Fudo sin resolver que no nombran
-- a un tercero, confirmación atómica de personas con permiso y saldo diario de la caja administración.

-- 1. Un tercero activo nombrado en el texto bloquea el pase. Se comparan palabras enteras:
-- el nombre completo siempre cuenta; una palabra suelta solo si tiene 4 letras o más y no es genérica.
create function finperz_privado.texto_nombra_tercero(p_libro uuid, p_texto text)
returns boolean language sql stable set search_path = '' as $$
  with texto as (
    select ' ' || btrim(regexp_replace(regexp_replace(public.normalizar_nombre(coalesce(p_texto, '')),
      '[^a-z0-9]+', ' ', 'g'), '\s+', ' ', 'g')) || ' ' as t
  ), genericas(palabra) as (
    values ('caja'), ('administracion'), ('local'), ('plata'), ('cambio'), ('retiro'), ('efectivo'),
      ('pago'), ('cobro'), ('deposito'), ('comercial'), ('distribuidora'), ('servicios'), ('cafe'), ('para')
  ), terceros as (
    select btrim(regexp_replace(regexp_replace(public.normalizar_nombre(te.nombre),
      '[^a-z0-9]+', ' ', 'g'), '\s+', ' ', 'g')) as nombre
    from public.terceros te
    where te.libro_id = p_libro and te.activa
  )
  select exists (
    select 1 from terceros te cross join texto
    where char_length(te.nombre) > 2 and (
      position(' ' || te.nombre || ' ' in texto.t) > 0
      or exists (
        select 1 from regexp_split_to_table(te.nombre, ' ') as w(palabra)
        where char_length(w.palabra) >= 4
          and not exists (select 1 from genericas g where g.palabra = w.palabra)
          and position(' ' || w.palabra || ' ' in texto.t) > 0
      )
    )
  );
$$;

-- 2. Regla única de propuestas elegibles para pase. Devuelve también las que nombran terceros y las bloqueadas por fecha.
create function finperz_privado.propuestas_pase_caja(p_libro uuid)
returns table (
  id uuid, fecha date, importacion_id uuid, linea integer, concepto text, comentario text,
  sentido text, importe bigint, es_de_tercero boolean, motivo_bloqueo text
) language sql stable set search_path = '' as $$
  with libro as (
    select l.id, l.fecha_arranque from public.libros l where l.id = p_libro
  ), caja as (
    select c.id from public.cuentas c join libro l on l.id = c.libro_id where c.rol = 'caja'
  ), base as (
    select p.*, libro.fecha_arranque,
      (p.cliente_cuenta_id is not null
        or exists (select 1 from public.cuentas cp
          where cp.id = p.contrapartida_id
            and (cp.tipo_cuenta in ('cc_clientes', 'proveedores') or cp.rol in ('cc_clientes', 'proveedores')))
        or finperz_privado.texto_nombra_tercero(p.libro_id,
          coalesce(nullif(btrim(p.fudo_detalle->>'comentario'), ''), p.concepto, ''))) as es_de_tercero
    from public.propuestas p join libro on libro.id = p.libro_id
    where p.estado = 'pendiente'
      and p.asiento_id is null
      and not p.descartada
      and p.fudo_tipo = 'movimiento_caja'
      and p.cuenta_origen_id = (select id from caja)
      and not (p.sentido = 'salida'
        and lower(coalesce(nullif(btrim(p.fudo_detalle->>'comentario'), ''), p.concepto, '')) like '%propina%')
      and not exists (select 1 from public.cuentas cp where cp.id = p.contrapartida_id and cp.rol = 'propinas')
      and p.socio_id is null
      and p.beneficiario_retiro_id is null
      and p.clasificacion_retiro is null
  )
  select b.id, b.fecha, b.importacion_id, b.linea, b.concepto,
    nullif(btrim(b.fudo_detalle->>'comentario'), '') as comentario,
    b.sentido, b.importe, b.es_de_tercero,
    case
      when b.fecha < b.fecha_arranque then
        format('La fecha es anterior al inicio del libro (%s).', to_char(b.fecha_arranque, 'DD/MM/YYYY'))
      when exists (select 1 from public.periodos pe
        where pe.libro_id = b.libro_id and pe.mes = date_trunc('month', b.fecha)::date and pe.aprobado_por is not null) then
        format('El período %s está cerrado.', to_char(b.fecha, 'MM/YYYY'))
      else null
    end as motivo_bloqueo
  from base b
  order by b.fecha, b.importacion_id, b.linea, b.id;
$$;

-- 3. Lectura para la pantalla: pendientes, aviso de terceros y saldo diario de la caja administración.
create function public.listar_pases_caja_pendientes(p_libro uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_libro public.libros;
begin
  select * into v_libro from public.libros l where l.id = p_libro and public.tiene_permiso(l.sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  return jsonb_build_object(
    'pendientes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pp.id, 'fecha', pp.fecha, 'concepto', pp.concepto, 'comentario', pp.comentario,
        'sentido', pp.sentido, 'importe_centavos', pp.importe::text, 'motivo_bloqueo', pp.motivo_bloqueo
      ) order by pp.fecha, pp.importacion_id, pp.linea, pp.id)
      from finperz_privado.propuestas_pase_caja(v_libro.id) pp
      where not pp.es_de_tercero
    ), '[]'::jsonb),
    'hay_de_terceros', exists (
      select 1 from finperz_privado.propuestas_pase_caja(v_libro.id) pp
      where pp.es_de_tercero
    ),
    'caja_admin', (
      select jsonb_build_object(
        'cuenta_id', c.id,
        'saldo_actual_centavos', coalesce((
          select sum(r.debe - r.haber)::text from public.renglones r
          join public.asientos a on a.id = r.asiento_id
          where r.cuenta_id = c.id and a.libro_id = v_libro.id
        ), '0'),
        'saldos_diarios', coalesce((
          select jsonb_agg(jsonb_build_object('fecha', d.fecha, 'saldo_centavos', d.saldo::text) order by d.fecha)
          from (
            select m.fecha, sum(m.delta) over (order by m.fecha) as saldo
            from (
              select a.fecha, sum(r.debe - r.haber) as delta
              from public.renglones r join public.asientos a on a.id = r.asiento_id
              where r.cuenta_id = c.id and a.libro_id = v_libro.id
              group by a.fecha
            ) m
          ) d
        ), '[]'::jsonb)
      )
      from public.cuentas c
      where c.libro_id = v_libro.id and c.rol = 'caja_admin'
    )
  );
end;
$$;

-- 4. Guarda de solo persona, compartida por la confirmación y por la repetición idempotente.
create function finperz_privado.exigir_persona_pase() returns void
language plpgsql stable set search_path = '' as $$
begin
  if (select actor_tipo <> 'persona' or canal not in ('app', 'api') from finperz_privado.contexto_actor())
    or auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege using constraint = 'pase_caja_solo_persona',
      message = 'Solo una persona puede confirmar un pase entre cajas.';
  end if;
end;
$$;

-- 5. Confirmación atómica: bloquea libro, cuentas de caja y propuesta; delega en confirmar_propuestas.
create function finperz_privado.confirmar_pase_caja(p_datos jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  v_libro_id_txt text := coalesce(p_datos->>'libro_id', '');
  v_propuesta_id_txt text := coalesce(p_datos->>'propuesta_id', '');
  v_libro public.libros;
  v_propuesta public.propuestas;
  v_caja_admin public.cuentas;
  v_elegible record;
  v_confirmadas jsonb;
  v_asiento_id uuid;
  v_numero integer;
  v_saldo text;
begin
  perform finperz_privado.exigir_persona_pase();
  if v_libro_id_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or v_propuesta_id_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise sqlstate 'FZ400' using message = 'libro_id y propuesta_id: indicá identificadores válidos.';
  end if;

  select * into v_libro from public.libros where id = v_libro_id_txt::uuid and public.tiene_permiso(sujeto_id, 'ver')
    for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if v_libro.plan <> 'negocio' then
    raise sqlstate 'FZ409' using constraint = 'pase_caja_solo_negocio',
      message = 'Los pases entre cajas son de un negocio.';
  end if;

  perform 1 from public.cuentas where libro_id = v_libro.id and rol in ('caja', 'caja_admin')
    order by id for share;
  select * into v_caja_admin from public.cuentas where libro_id = v_libro.id and rol = 'caja_admin';
  if v_caja_admin.id is null or not v_caja_admin.activa or not v_caja_admin.imputable or v_caja_admin.moneda <> 'ARS' then
    raise sqlstate 'FZ409' using constraint = 'pase_caja_admin_invalida',
      message = 'La caja administración no está disponible: tiene que existir, estar activa, ser imputable y estar en pesos.';
  end if;

  select * into v_propuesta from public.propuestas
    where id = v_propuesta_id_txt::uuid and libro_id = v_libro.id for update;
  if not found then raise no_data_found; end if;

  select * into v_elegible from finperz_privado.propuestas_pase_caja(v_libro.id) pp
    where pp.id = v_propuesta.id and not pp.es_de_tercero;
  if not found then
    raise sqlstate 'FZ409' using constraint = 'pase_caja_no_elegible',
      message = 'El movimiento ya no se puede confirmar como pase entre cajas.';
  end if;
  if v_elegible.motivo_bloqueo is not null then
    raise sqlstate 'FZ409' using constraint = 'pase_caja_no_elegible', message = v_elegible.motivo_bloqueo;
  end if;

  update public.propuestas set contrapartida_id = v_caja_admin.id, regla_id = null,
      comun_confirmado = false, motivo_comun = null,
      corregida_por = auth.uid(), corregida_en = now()
    where id = v_propuesta.id;
  v_confirmadas := finperz_privado.confirmar_propuestas(v_libro.id, jsonb_build_array(v_propuesta.id));
  v_asiento_id := (v_confirmadas->'asientos'->0->>'asiento_id')::uuid;
  v_numero := (v_confirmadas->'asientos'->0->>'numero')::integer;
  select coalesce(sum(r.debe - r.haber), 0)::text into v_saldo
    from public.renglones r join public.asientos a on a.id = r.asiento_id
    where r.cuenta_id = v_caja_admin.id and a.libro_id = v_libro.id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_pase_caja', jsonb_build_object(
    'libro_id', v_libro.id, 'propuesta_id', v_propuesta.id, 'asiento_id', v_asiento_id,
    'sentido', v_propuesta.sentido, 'fecha', v_propuesta.fecha, 'importe_centavos', v_propuesta.importe::text));
  return jsonb_build_object(
    'id', v_asiento_id, 'numero', v_numero, 'propuesta_id', v_propuesta.id,
    'sentido', v_propuesta.sentido, 'fecha', v_propuesta.fecha,
    'importe_centavos', v_propuesta.importe::text, 'saldo_caja_admin_centavos', v_saldo);
end;
$$;

revoke all on function finperz_privado.texto_nombra_tercero(uuid, text), finperz_privado.propuestas_pase_caja(uuid),
  finperz_privado.exigir_persona_pase(), finperz_privado.confirmar_pase_caja(jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;
revoke all on function public.listar_pases_caja_pendientes(uuid) from public, anon, service_role, finperz_motor, finperz_mcp;
grant execute on function public.listar_pases_caja_pendientes(uuid) to authenticated;

-- 6. ejecutar_comando por agregado: despacho y revalidación al repetir la clave. Si falta un ancla, falla.
do $parche$
declare v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text; v_ancla text; v_nuevo text;
begin
  for v_ancla, v_nuevo in values
    ($a$    when 'cambiar_permisos_contador' then
$a$, $b$    when 'confirmar_pase_caja' then respuesta := finperz_privado.confirmar_pase_caja(p_datos);
    when 'cambiar_permisos_contador' then
$b$),
    ($a$    if p_operacion = 'reiniciar_empresa' then perform finperz_privado.exigir_persona_reinicio(null);
    else perform finperz_privado.rechazar_repeticion_archivada(v_pedido.datos, v_pedido.respuesta); end if;
$a$, $b$    if p_operacion = 'reiniciar_empresa' then perform finperz_privado.exigir_persona_reinicio(null);
    else perform finperz_privado.rechazar_repeticion_archivada(v_pedido.datos, v_pedido.respuesta); end if;
    if p_operacion = 'confirmar_pase_caja' then
      perform finperz_privado.exigir_persona_pase();
      select * into v_libro from public.libros where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver');
      if not found then raise no_data_found; end if;
      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
    end if;
$b$)
  loop
    v_def := pg_get_functiondef(v_funcion);
    if length(v_def) - length(replace(v_def, v_ancla, '')) <> length(v_ancla) then
      raise exception '#516: ejecutar_comando no tiene el texto esperado una sola vez: %', v_ancla;
    end if;
    execute replace(v_def, v_ancla, v_nuevo);
  end loop;
end;
$parche$;

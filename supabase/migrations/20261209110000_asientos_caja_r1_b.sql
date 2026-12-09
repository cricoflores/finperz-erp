-- R1-B (#86): Asientos de caja, resumen diario de ventas Fudo, consumo interno al costo,
-- cuentas corrientes de clientes, arqueo de caja, importador acotado de movimientos de Mercado Pago
-- (propinas y traspasos en R1), ocultamiento de importar_creditos_mp, bloqueo CSV genérico en 1.1.01.03/MP,
-- y mejoras anotadas para etapa B en PR #104 (M2, M4, M6/M-b, M7, M8/M-d, M12, M13, M-a, M-f, drop migrar_tipos_cuenta_qr).

-- 1. Roles faltantes en plan_base (sin códigos fijos en funciones vigentes).
update finperz_privado.plan_base set rol = 'diferencias_caja' where codigo = '5.6.01' and rol is null;
update finperz_privado.plan_base set rol = 'adelantos_personal' where codigo = '1.1.05.01' and rol is null;

do $$
begin
  alter table public.cuentas disable trigger cuentas_base_inmutables;
  update public.cuentas c
    set rol = pb.rol
    from finperz_privado.plan_base pb
    where c.es_base and c.rol is null and pb.codigo = c.codigo
      and pb.rol in ('diferencias_caja', 'adelantos_personal');
  alter table public.cuentas enable trigger cuentas_base_inmutables;
end;
$$;

-- 2. Limpieza de A4: borrar función temporal migrar_tipos_cuenta_qr() (Arquitecto #7547764305).
drop function if exists finperz_privado.migrar_tipos_cuenta_qr();

-- 3. M13 (decisión del CEO): persistir el cuenta_id ambiguo con RLS/G5 para mantener el aviso
-- en bandeja y mapa mientras la cuenta vieja tenga saldo != 0, aunque se vuelva a guardar el mapa.
create table public.cuentas_qr_ambiguas (
  libro_id uuid not null references public.libros (id) on delete cascade,
  cuenta_id uuid not null references public.cuentas (id) on delete cascade,
  codigo_anterior text not null check (btrim(codigo_anterior) <> ''),
  registrada_en timestamptz not null default now(),
  primary key (libro_id, cuenta_id)
);

alter table public.cuentas_qr_ambiguas enable row level security;
revoke all on public.cuentas_qr_ambiguas from public, anon, authenticated, service_role;
grant select on public.cuentas_qr_ambiguas to authenticated;
create policy cuentas_qr_ambiguas_visibles on public.cuentas_qr_ambiguas for select to authenticated
  using (exists (select 1 from public.libros l where l.id = cuentas_qr_ambiguas.libro_id));

create trigger cuentas_qr_ambiguas_inmutables_truncate before truncate on public.cuentas_qr_ambiguas
  for each statement execute function finperz_privado.rechazar_vaciado();

-- Backfill M13 + M-f + M12 en un único bloque de migración.
do $$
declare
  v_libro record;
  v_cta public.cuentas;
  v_saldos public.cuentas;
  v_cant integer;
  v_actor uuid;
  v_sujeto uuid;
  v_nodo record;
begin
  -- M13: registrar cuentas ambiguas ya detectadas en mapas_cobro_nodos con codigo_sin_resolver bajo saldos_a_liquidar.
  for v_nodo in
    select n.libro_id, n.codigo_sin_resolver, c.id as cuenta_id
    from public.mapas_cobro_nodos n
    join public.cuentas c on c.libro_id = n.libro_id and c.codigo = n.codigo_sin_resolver
    where n.canal = 'mercado_pago' and n.orden = 1
      and n.cuenta_id is null and n.codigo_sin_resolver is not null
      and not c.es_base and c.tipo_cuenta is null
  loop
    insert into public.cuentas_qr_ambiguas (libro_id, cuenta_id, codigo_anterior)
    values (v_nodo.libro_id, v_nodo.cuenta_id, v_nodo.codigo_sin_resolver)
    on conflict (libro_id, cuenta_id) do nothing;
  end loop;

  -- M-f (Arquitecto #7547764305): libro previo a A4 sin abrir y sin mapas_cobro (mapa invalidado antes de A4)
  -- con exactamente una cuenta propia activa 'Mercado Pago QR y Point a acreditar' sin tipo bajo saldos_a_liquidar.
  for v_libro in
    select l.id, l.sujeto_id
    from public.libros l
    where not exists (select 1 from public.aperturas a where a.libro_id = l.id)
      and not exists (select 1 from public.mapas_cobro m where m.libro_id = l.id)
      and not exists (select 1 from finperz_privado.mapas_cobro_qr_previo p where p.libro_id = l.id)
  loop
    v_saldos := finperz_privado.cuenta_por_rol(v_libro.id, 'saldos_a_liquidar');
    if v_saldos.id is null then continue; end if;
    select count(*) into v_cant
      from public.cuentas c
      where c.libro_id = v_libro.id and (c.padre_id = v_saldos.id or c.codigo_padre = v_saldos.codigo)
        and not c.es_base and c.activa and c.tipo_cuenta is null
        and lower(btrim(c.nombre)) = 'mercado pago qr y point a acreditar';
    if v_cant = 1 then
      select * into strict v_cta
        from public.cuentas c
        where c.libro_id = v_libro.id and (c.padre_id = v_saldos.id or c.codigo_padre = v_saldos.codigo)
          and not c.es_base and c.activa and c.tipo_cuenta is null
          and lower(btrim(c.nombre)) = 'mercado pago qr y point a acreditar';
      alter table public.cuentas disable trigger cuentas_base_inmutables;
      update public.cuentas set tipo_cuenta = 'pasarela_cobro' where id = v_cta.id;
      alter table public.cuentas enable trigger cuentas_base_inmutables;
      insert into finperz_privado.mapas_cobro_qr_previo (libro_id, cuenta_id)
      values (v_libro.id, v_cta.id)
      on conflict (libro_id) do update set cuenta_id = excluded.cuenta_id;

      -- M12: si no hay dueño en membresias, emitir notice en lugar de silenciarlo.
      select usuario_id into v_actor from public.membresias
        where sujeto_id = v_libro.sujeto_id and rol = 'dueño' limit 1;
      if v_actor is not null then
        insert into public.auditoria (sujeto_id, actor_id, actor_tipo, canal, accion, detalle)
        values (v_libro.sujeto_id, v_actor, 'proceso', 'tarea_programada', 'migrar_qr_previo_huerfano',
          jsonb_build_object('libro_id', v_libro.id, 'cuenta_id', v_cta.id, 'codigo', v_cta.codigo));
      else
        raise notice 'Migración M-f libro % sin dueño: cuenta QR % (%) tipada y sembrada en mapas_cobro_qr_previo.',
          v_libro.id, v_cta.id, v_cta.codigo;
      end if;
    end if;
  end loop;
end;
$$;

-- 4. M7 (Arquitecto + Experto): convertir_en_agrupadora admite tipo_cuenta para desbloquear rubros con tipo que tengan saldo.
create or replace function finperz_privado.convertir_en_agrupadora(p_cuenta uuid, p_fecha date, p_motivo text, p_subcuentas jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_cuenta public.cuentas;
  v_asiento uuid;
  v_saldo numeric;
  v_total numeric;
  v_item record;
  v_codigo text;
  v_nombre text;
  v_tipo_subcuenta text;
  v_tipo_unico text;
  v_tipos_rubro integer;
  v_es_rubro_con_tipo boolean;
  v_hija uuid;
  v_importe bigint;
  v_ids jsonb := '[]';
  v_contexto record;
begin
  select l.* into v_libro from public.libros l join public.cuentas c on c.libro_id = l.id
    where c.id = p_cuenta and public.es_dueno(l.sujeto_id) for no key update of l;
  if not found then raise insufficient_privilege; end if;
  select * into strict v_cuenta from public.cuentas where id = p_cuenta for update;

  v_es_rubro_con_tipo := exists (
    select 1 from public.tipos_cuenta t
    where t.rubro_rol is not null
      and finperz_privado.pertenece_a_rubro(p_cuenta, v_libro.id, t.rubro_rol)
  );

  if v_es_rubro_con_tipo then
    select count(*), min(t.codigo) into v_tipos_rubro, v_tipo_unico
      from public.tipos_cuenta t
      where t.activo and t.rubro_rol is not null
        and finperz_privado.pertenece_a_rubro(p_cuenta, v_libro.id, t.rubro_rol);

    if v_tipos_rubro = 0 then
      raise sqlstate 'FZ409' using constraint = 'cuentas_tipo_inactivo',
        message = format('El rubro %s corresponde a un tipo de cuenta que todavía no está habilitado en esta versión.', v_cuenta.codigo);
    elsif jsonb_typeof(p_subcuentas) = 'array' then
      -- En rubros con tipo activo: cada subcuenta propia (sin código base) exige un tipo_cuenta válido para este rubro.
      if exists (
        select 1 from jsonb_array_elements(p_subcuentas) x
        where (
          nullif(btrim(x->>'codigo'), '') is null
          and (
            nullif(btrim(x->>'tipo_cuenta'), '') is null
            or not exists (
              select 1 from public.tipos_cuenta t
              where t.codigo = btrim(x->>'tipo_cuenta') and t.activo
                and t.rubro_rol is not null
                and finperz_privado.pertenece_a_rubro(p_cuenta, v_libro.id, t.rubro_rol)
            )
          )
        ) or (
          nullif(btrim(x->>'codigo'), '') is not null
          and exists (
            select 1 from finperz_privado.plan_base pb
            left join public.tipos_cuenta tc on tc.codigo = pb.tipo_cuenta
            where pb.codigo = btrim(x->>'codigo') and pb.padre = v_cuenta.codigo
              and (pb.tipo_cuenta is null or not coalesce(tc.activo, false))
          )
        )
      ) then
        raise sqlstate 'FZ409' using constraint = 'cuentas_rubro_exige_tipo',
          message = format('En el rubro %s las cuentas nuevas se crean desde el alta por tipo (o indicando tipo_cuenta válido).', v_cuenta.codigo);
      end if;
    end if;
  end if;

  if (v_cuenta.moneda is not null and v_cuenta.moneda <> 'ARS') or v_libro.moneda_base <> 'ARS' then
    raise sqlstate 'FZ409' using message = 'Por ahora solo se pueden convertir en agrupadoras las cuentas en ARS.';
  end if;
  if v_cuenta.subcuentas is distinct from 'opcional' or not v_cuenta.imputable or not v_cuenta.activa then
    raise sqlstate 'FZ409' using message = 'Elegí una cuenta base activa, todavía imputable, que admita subcuentas.';
  end if;
  if p_fecha is null or p_fecha < v_libro.fecha_arranque or length(btrim(coalesce(p_motivo, ''))) not between 1 and 300 then
    raise sqlstate 'FZ400' using message = 'Indicá una fecha desde el inicio del libro y el motivo de la reclasificación.';
  end if;
  perform finperz_privado.exigir_periodo_abierto(v_libro.id, p_fecha);

  if jsonb_typeof(p_subcuentas) is distinct from 'array' or jsonb_array_length(p_subcuentas) not between 1 and 20
    or exists (select 1 from jsonb_array_elements(p_subcuentas) x
      where coalesce(x->>'importe', '') !~ '^[0-9]{1,18}$' or length(btrim(coalesce(x->>'nombre', ''))) not between 1 and 120) then
    raise sqlstate 'FZ400' using message = 'Indicá entre 1 y 20 subcuentas, con nombre y el importe en centavos de ARS.';
  end if;
  select coalesce(sum(debe) - sum(haber), 0) into v_saldo from public.renglones where cuenta_id = p_cuenta;
  select sum((x->>'importe')::bigint) into v_total from jsonb_array_elements(p_subcuentas) x;
  if v_saldo < 0 then
    raise sqlstate 'FZ409' using message = format(
      'El saldo de %s es acreedor. La reclasificación de esta ficha requiere un saldo deudor o cero.', v_cuenta.codigo);
  end if;
  if v_total <> v_saldo then
    raise sqlstate 'FZ400' using message = format('El reparto tiene que sumar el saldo de la cuenta: %s centavos.', v_saldo);
  end if;

  if v_saldo > 0 then
    select * into v_contexto from finperz_privado.contexto_actor();
    insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (v_libro.id, p_fecha, 'reclasificacion', btrim(p_motivo), auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
    returning id into v_asiento;
    insert into public.renglones (asiento_id, orden, cuenta_id, haber, moneda)
    values (v_asiento, 1, p_cuenta, v_saldo::bigint, 'ARS');
  end if;

  for v_item in select datos, orden::integer from jsonb_array_elements(p_subcuentas) with ordinality as x(datos, orden)
  loop
    v_codigo := nullif(btrim(v_item.datos->>'codigo'), '');
    v_nombre := btrim(v_item.datos->>'nombre');
    v_tipo_subcuenta := nullif(btrim(v_item.datos->>'tipo_cuenta'), '');
    if v_codigo is not null then
      if not exists (select 1 from finperz_privado.plan_base
          where codigo = v_codigo and padre = v_cuenta.codigo and nombre = v_nombre)
        or exists (select 1 from public.cuentas where libro_id = v_libro.id and codigo = v_codigo) then
        raise sqlstate 'FZ400' using message = format(
          'Subcuenta %s: elegí una subcuenta del plan base de %s, sin repetirla, o dejá el código vacío para una cuenta propia.',
          v_item.orden, v_cuenta.codigo);
      end if;
      select pb.tipo_cuenta into v_tipo_subcuenta from finperz_privado.plan_base pb where pb.codigo = v_codigo;
    else
      v_codigo := finperz_privado.siguiente_codigo(
        (select c from public.cuentas c where c.id = p_cuenta));
    end if;
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, tipo_cuenta)
    values (v_libro.id, p_cuenta, v_codigo, v_nombre, v_cuenta.tipo, v_cuenta.naturaleza, 'ARS', v_tipo_subcuenta)
    returning id into v_hija;
    v_ids := v_ids || jsonb_build_array(jsonb_build_object('id', v_hija, 'codigo', v_codigo, 'tipo_cuenta', v_tipo_subcuenta));
    v_importe := (v_item.datos->>'importe')::bigint;
    if v_importe > 0 then
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, moneda)
      values (v_asiento, v_item.orden + 1, v_hija, v_importe, 'ARS');
    end if;
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'convertir_en_agrupadora',
    jsonb_build_object('cuenta_id', p_cuenta, 'asiento_id', v_asiento, 'saldo_centavos', v_saldo::text, 'subcuentas', v_ids));
  return jsonb_build_object('cuenta_id', p_cuenta, 'asiento_id', v_asiento, 'subcuentas', v_ids);
end;
$$;

-- 5. M4 + M8/M-d + M6/M-b + M-a + nombres unificados en filas_de_apertura y abrir_libro.
-- Campo estructurado `es_mercado_pago` en las filas de billetera (sin depender de comparar texto libre en abrir_libro).
-- M4: si el libro ya tiene una billetera MP previa (aunque tenga otro nombre, ej. «MP Local Centro»), se reutiliza sin duplicar par.
-- M6/M-b: si la estructura no usa QR/Point, abrir_libro crea solo la cuenta disponible (billetera_mp) sin «· a acreditar» vacía.
create or replace function finperz_privado.filas_de_apertura(p_libro uuid)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  v_sujeto public.sujetos;
  v_estructura jsonb;
  v_filas jsonb := '[]';
  v_usados text[] := '{}';
  v_resultado record;
  v_item record;
  v_cuenta jsonb;
  v_stock public.stock_inicial;
  v_caja public.cuentas;
  v_bancos public.cuentas;
  v_saldos public.cuentas;
  v_mp_qr public.cuentas;
  v_mp_disp public.cuentas;
  v_mp_cant integer;
  v_mercaderias public.cuentas;
  v_socios public.cuentas;
  v_tarjetas public.cuentas;
  v_canal_cta public.cuentas;
  v_fila_bil jsonb;
  v_es_mp boolean;
  v_proveedores_mp text[];
begin
  select s.* into strict v_sujeto from public.sujetos s join public.libros l on l.sujeto_id = s.id where l.id = p_libro;
  select estructura into v_estructura from public.estructuras_negocio where sujeto_id = v_sujeto.id;
  v_estructura := coalesce(v_estructura, '{}');

  v_caja := finperz_privado.cuenta_por_rol(p_libro, 'caja');
  v_bancos := finperz_privado.cuenta_por_rol(p_libro, 'bancos_plataformas');
  v_saldos := finperz_privado.cuenta_por_rol(p_libro, 'saldos_a_liquidar');
  v_mercaderias := finperz_privado.cuenta_por_rol(p_libro, 'mercaderias');
  v_socios := finperz_privado.cuenta_por_rol(p_libro, 'socios');
  v_tarjetas := finperz_privado.cuenta_por_rol(p_libro, 'tarjetas_credito');

  -- Proveedores declarados estructuradamente en billeteras_proveedor (M8/M-d), si existe.
  select coalesce(array_agg(lower(btrim(k))), '{}'::text[]) into v_proveedores_mp
    from jsonb_each_text(coalesce(v_estructura->'billeteras_proveedor', '{}'::jsonb)) as e(k, v)
    where v = 'mercado_pago';

  -- M4: si el libro tiene exactamente una billetera MP previa creada antes de abrir, reutilizarla aunque tenga otro nombre.
  select count(*) into v_mp_cant
    from public.billeteras_mp b
    join public.cuentas c on c.id = b.cuenta_disponible_id
    where b.libro_id = p_libro and c.libro_id = p_libro and c.activa and c.imputable;
  if v_mp_cant = 1 then
    select c.* into v_mp_disp
      from public.billeteras_mp b
      join public.cuentas c on c.id = b.cuenta_disponible_id
      where b.libro_id = p_libro and c.libro_id = p_libro and c.activa and c.imputable
      limit 1;
  end if;

  v_usados := array[v_caja.codigo];
  v_filas := v_filas || jsonb_build_array(jsonb_build_object(
    'codigo', v_caja.codigo, 'cuenta_id', v_caja.id, 'nueva', v_caja.id is null, 'renombrar', false,
    'clave', 'caja', 'nombre', coalesce(v_caja.nombre, 'Caja'), 'padre', v_caja.codigo_padre,
    'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));

  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'banco', v_bancos.codigo, null, v_usados);
  v_filas := v_filas || v_resultado.filas;
  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'billetera', v_bancos.codigo, null, v_resultado.usados);

  for v_fila_bil in select f from jsonb_array_elements(v_resultado.filas) f loop
    v_es_mp := case
      when nullif(v_fila_bil->>'cuenta_id', '') is not null then
        exists (
          select 1 from public.cuentas c
          where c.id = (v_fila_bil->>'cuenta_id')::uuid and c.libro_id = p_libro
            and (
              c.tipo_cuenta = 'billetera_mp'
              or exists (
                select 1 from public.billeteras_mp b
                where b.libro_id = p_libro and b.cuenta_disponible_id = c.id
              )
            )
        )
      when v_estructura ? 'billeteras_proveedor' then
        lower(btrim(v_fila_bil->>'nombre')) = any(v_proveedores_mp)
      else
        lower(btrim(v_fila_bil->>'nombre')) = 'mercado pago'
    end;
    if v_es_mp and (v_fila_bil->>'nueva')::boolean and v_mp_disp.id is not null then
      -- M4: vincular la billetera MP previa del libro (ej. «MP Local Centro · disponible»).
      v_fila_bil := v_fila_bil || jsonb_build_object(
        'codigo', v_mp_disp.codigo,
        'cuenta_id', v_mp_disp.id,
        'nueva', false,
        'renombrar', false,
        'nombre', v_mp_disp.nombre,
        'es_mercado_pago', true
      );
    else
      v_fila_bil := v_fila_bil || jsonb_build_object('es_mercado_pago', v_es_mp);
    end if;
    v_filas := v_filas || jsonb_build_array(v_fila_bil);
  end loop;
  v_usados := v_resultado.usados;

  -- Una "a acreditar" por procesador, una para Mercado Pago QR y Point y una por app (Glovo queda anotado).
  for v_item in
    select c.canal, c.codigo, c.nombre, c.rol from finperz_privado.catalogo_cuentas_cobro() c
    where (c.canal in ('payway', 'getnet', 'nave') and coalesce(v_estructura->'cobros', '[]') ? c.canal)
       or (c.canal not in ('payway', 'getnet', 'nave') and coalesce(v_estructura->'delivery', '[]') ? c.canal)
    order by c.codigo
  loop
    v_canal_cta := finperz_privado.cuenta_por_rol(p_libro, v_item.rol);
    v_filas := v_filas || jsonb_build_array(jsonb_build_object(
      'codigo', coalesce(v_canal_cta.codigo, v_item.codigo), 'cuenta_id', v_canal_cta.id,
      'nueva', v_canal_cta.id is null, 'renombrar', false,
      'clave', 'cobro:' || v_item.canal, 'nombre', v_item.nombre, 'padre', v_saldos.codigo,
      'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
  end loop;

  if coalesce(v_estructura->'cobros', '[]') ?| array['mercado_pago_qr', 'mercado_pago_point'] then
    select c.* into v_mp_qr
      from public.mapas_cobro_nodos n
      join public.cuentas c on c.id = n.cuenta_id
      where n.libro_id = p_libro and n.canal = 'mercado_pago' and n.orden = 1
        and c.libro_id = p_libro and c.activa and c.imputable and c.tipo_cuenta = 'pasarela_cobro'
      limit 1;
    if not found then
      select c.* into v_mp_qr
        from public.billeteras_mp b
        join public.cuentas c on c.id = b.cuenta_acreditar_id
        where b.libro_id = p_libro and c.libro_id = p_libro and c.activa and c.imputable
          and c.tipo_cuenta = 'pasarela_cobro'
        order by b.actualizada_en desc, b.id
        limit 1;
    end if;
    if found then
      v_filas := v_filas || jsonb_build_array(jsonb_build_object(
        'codigo', v_mp_qr.codigo, 'cuenta_id', v_mp_qr.id, 'nueva', false, 'renombrar', false,
        'clave', 'cobro:mercado_pago', 'nombre', v_mp_qr.nombre, 'padre', v_saldos.codigo,
        'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
    elsif v_saldos.imputable then
      v_filas := v_filas || jsonb_build_array(jsonb_build_object(
        'codigo', v_saldos.codigo, 'cuenta_id', v_saldos.id, 'nueva', false, 'renombrar', false,
        'clave', 'cobro:mercado_pago', 'nombre', 'Mercado Pago QR y Point a acreditar', 'padre', v_saldos.codigo_padre,
        'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
    else
      v_cuenta := finperz_privado.cuenta_para_fila(p_libro, v_saldos.codigo, null, 'Mercado Pago QR y Point a acreditar', v_usados);
      v_filas := v_filas || jsonb_build_array(v_cuenta || jsonb_build_object(
        'clave', 'cobro:mercado_pago', 'nombre', 'Mercado Pago QR y Point a acreditar', 'padre', v_saldos.codigo,
        'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false));
    end if;
  end if;

  if v_sujeto.tipo_negocio is distinct from 'servicios' then
    select * into v_stock from public.stock_inicial where libro_id = p_libro;
    v_filas := v_filas || jsonb_build_array(jsonb_build_object(
      'codigo', v_mercaderias.codigo, 'cuenta_id', v_mercaderias.id, 'nueva', v_mercaderias.id is null, 'renombrar', false,
      'clave', 'stock', 'nombre', coalesce(v_mercaderias.nombre, 'Mercaderías e insumos'), 'padre', v_mercaderias.codigo_padre,
      'carga', 'fijo', 'lado', 'debe', 'uso_mixto', false,
      'stock_modo', v_stock.modo, 'fijo_centavos', coalesce(v_stock.total_centavos, 0)::text));
  end if;

  for v_item in
    select x.id, x.orden, x.nombre from public.socios x join public.contribuyentes c on c.id = x.contribuyente_id
    where c.id = v_sujeto.contribuyente_id and c.tipo = 'persona_juridica' order by x.orden
  loop
    v_cuenta := finperz_privado.cuenta_por_codigo(p_libro, v_socios.codigo || '.' || lpad((49 + v_item.orden)::text, 2, '0'));
    v_filas := v_filas || jsonb_build_array(v_cuenta || jsonb_build_object(
      'clave', 'socio:' || v_item.orden, 'nombre', left('Cuenta particular – ' || v_item.nombre, 120), 'padre', v_socios.codigo,
      'carga', 'saldo', 'lado', 'debe', 'uso_mixto', false, 'socio_id', v_item.id));
  end loop;

  select * into v_resultado from finperz_privado.filas_de_cuentas(p_libro, v_sujeto.id, v_estructura, 'tarjeta', v_tarjetas.codigo, null, v_usados);
  return v_filas || v_resultado.filas;
end;
$$;

create or replace function finperz_privado.abrir_libro(p_libro uuid, p_datos jsonb, p_canal text)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_sujeto public.sujetos;
  v_fecha date;
  v_stock public.stock_inicial;
  v_criterio text;
  v_condicion text;
  v_avisos text[];
  v_filas jsonb;
  v_fila jsonb;
  v_por_clave jsonb := '{}';
  v_importes jsonb := '{}';
  v_detalle jsonb := '{}';
  v_codigos text[];
  v_item record;
  v_tarjeta jsonb;
  v_lado text;
  v_formato text;
  v_importe numeric;
  v_deuda numeric;
  v_cuenta public.cuentas;
  v_padre public.cuentas;
  v_cuenta_id uuid;
  v_codigo_linea text;
  v_nombre_linea text;
  v_alta_mp jsonb;
  v_mp_acred public.cuentas;
  v_ids jsonb := '{}';
  v_asiento public.asientos;
  v_lineas jsonb := '[]';
  v_renglones jsonb := '[]';
  v_renglon jsonb;
  v_orden integer := 0;
  v_saldo numeric := 0;
  v_capital numeric;
  v_resultados numeric;
  v_falta numeric;
  v_cotizacion public.cotizaciones;
  v_pesos numeric;
  v_nuevas jsonb := '[]';
  v_renombradas jsonb := '[]';
  v_invitaciones jsonb;
  v_mp_acred_creada uuid := null;
  v_mp_acred_codigo text := null;
  v_mp_acred_nombre text := null;
  v_tiene_qr_mp boolean;
  v_nombre_mp_disp text;
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for update;
  if not found then raise no_data_found; end if;
  if not public.es_dueno(v_libro.sujeto_id) then raise insufficient_privilege; end if;
  select * into strict v_sujeto from public.sujetos where id = v_libro.sujeto_id;
  if v_sujeto.clase <> 'negocio' then
    raise sqlstate 'FZ409' using message = 'La apertura se arma en el libro de un negocio.';
  end if;
  if exists (select 1 from public.asientos where libro_id = p_libro) then
    raise sqlstate 'FZ409' using message = 'El libro ya está abierto.';
  end if;
  if not exists (select 1 from public.estructuras_negocio where sujeto_id = v_sujeto.id and estructura is not null)
    or not exists (select 1 from public.mapas_cobro where libro_id = p_libro) then
    raise sqlstate 'FZ409' using message = 'Antes de abrir el libro completá Tu estructura y Tu mapa.';
  end if;
  select * into v_stock from public.stock_inicial where libro_id = p_libro;
  if v_sujeto.tipo_negocio is distinct from 'servicios' and v_stock.libro_id is null then
    raise sqlstate 'FZ409' using message = 'Antes de abrir el libro completá Tu stock (o elegí cargarlo después).';
  end if;

  if jsonb_typeof(p_datos->'fecha_arranque') is distinct from 'string'
    or p_datos->>'fecha_arranque' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise sqlstate 'FZ400' using message = 'fecha_arranque: indicá la fecha en formato AAAA-MM-DD.';
  end if;
  v_fecha := (p_datos->>'fecha_arranque')::date;
  if p_datos ? 'confirma_condicion_desde_arranque'
    and jsonb_typeof(p_datos->'confirma_condicion_desde_arranque') is distinct from 'boolean' then
    raise sqlstate 'FZ400' using message = 'confirma_condicion_desde_arranque: va true o false.';
  end if;
  v_avisos := finperz_privado.fijar_fecha_arranque(p_libro, v_fecha,
    coalesce((p_datos->>'confirma_condicion_desde_arranque')::boolean, false));
  if v_stock.modo is not null and v_stock.modo <> 'despues' then
    v_criterio := finperz_privado.criterio_de_valuacion(v_sujeto.id, v_fecha);
    if v_criterio is null then
      raise sqlstate 'FZ409' using message = 'Completá tus datos fiscales: el stock se valúa según tu condición a la fecha de arranque.';
    end if;
    if v_criterio is distinct from v_stock.criterio_valuacion then
      select condicion into v_condicion from public.condiciones_fiscales
        where contribuyente_id = v_sujeto.contribuyente_id and desde <= v_fecha and (hasta is null or hasta > v_fecha);
      raise sqlstate 'FZ409' using message = format(
        'No se puede abrir el libro: el stock se valuó %s IVA y a la fecha de arranque (%s) eras %s. Fijá la fecha de arranque y volvé a guardar Tu stock.',
        case when v_stock.criterio_valuacion = 'ultimo_costo_con_iva' then 'con' else 'sin' end, to_char(v_fecha, 'DD/MM/YYYY'),
        case v_condicion when 'monotributo' then 'monotributista' else replace(v_condicion, '_', ' ') end);
    end if;
  end if;

  v_filas := finperz_privado.filas_de_apertura(p_libro);
  select jsonb_object_agg(f->>'clave', f), array_agg(f->>'codigo') into v_por_clave, v_codigos
    from jsonb_array_elements(v_filas) as f;
  v_tiene_qr_mp := v_por_clave ? 'cobro:mercado_pago';

  if jsonb_typeof(coalesce(p_datos->'saldos', '[]')) <> 'array' or jsonb_typeof(coalesce(p_datos->'tarjetas', '[]')) <> 'array'
    or jsonb_typeof(coalesce(p_datos->'otras', '[]')) <> 'array' then
    raise sqlstate 'FZ400' using message = 'saldos, tarjetas y otras van como listas.';
  end if;
  for v_item in select e.valor, e.i - 1 as i from jsonb_array_elements(coalesce(p_datos->'saldos', '[]')) with ordinality e(valor, i) loop
    v_fila := v_por_clave->(v_item.valor->>'fila');
    if v_fila is null or v_fila->>'carga' <> 'saldo' then
      raise sqlstate 'FZ400' using message = format('saldos[%s].fila: no es una fila de tu apertura.', v_item.i);
    end if;
    if v_importes ? (v_fila->>'clave') then
      raise sqlstate 'FZ400' using message = format('saldos[%s].fila: está repetida.', v_item.i);
    end if;
    v_formato := '^[0-9]{1,18}$';
    if v_fila ? 'socio_id' then v_formato := '^-?[0-9]{1,18}$'; end if;
    if jsonb_typeof(v_item.valor->'centavos') is distinct from 'string' or v_item.valor->>'centavos' !~ v_formato then
      raise sqlstate 'FZ400' using message = format(case when v_fila ? 'socio_id'
        then 'saldos[%s].centavos: indicá centavos enteros (con signo menos si la sociedad le debe al socio).'
        else 'saldos[%s].centavos: indicá centavos enteros no negativos.' end, v_item.i);
    end if;
    v_importes := v_importes || jsonb_build_object(v_fila->>'clave', v_item.valor->>'centavos');
  end loop;

  for v_item in select e.valor, e.i - 1 as i from jsonb_array_elements(coalesce(p_datos->'tarjetas', '[]')) with ordinality e(valor, i) loop
    v_fila := v_por_clave->(v_item.valor->>'fila');
    if v_fila is null or v_fila->>'carga' <> 'tarjeta' then
      raise sqlstate 'FZ400' using message = format('tarjetas[%s].fila: no es una tarjeta de tu apertura.', v_item.i);
    end if;
    if v_importes ? (v_fila->>'clave') then
      raise sqlstate 'FZ400' using message = format('tarjetas[%s].fila: está repetida.', v_item.i);
    end if;
    if v_item.valor ? 'total_declarado_centavos' then
      if jsonb_typeof(v_item.valor->'total_declarado_centavos') is distinct from 'string'
        or v_item.valor->>'total_declarado_centavos' !~ '^[0-9]{1,18}$' then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s].total_declarado_centavos: indicá centavos enteros no negativos.', v_item.i);
      end if;
      if jsonb_typeof(v_item.valor->'motivo') is distinct from 'string' or length(btrim(v_item.valor->>'motivo')) not between 1 and 300 then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s].motivo: si cargás solo el total, contá por qué (hasta 300 caracteres).', v_item.i);
      end if;
      if v_item.valor ?| array['resumen_saldo_centavos', 'resumen_pagado', 'consumos_posteriores_centavos', 'cuotas'] then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s]: cargá el total con motivo o el detalle, no los dos.', v_item.i);
      end if;
      v_tarjeta := jsonb_build_object('total_declarado_centavos', v_item.valor->>'total_declarado_centavos',
        'motivo', btrim(v_item.valor->>'motivo'), 'cuotas', '[]'::jsonb);
    else
      if jsonb_typeof(v_item.valor->'resumen_saldo_centavos') is distinct from 'string'
        or v_item.valor->>'resumen_saldo_centavos' !~ '^[0-9]{1,18}$' then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s].resumen_saldo_centavos: indicá el saldo del último resumen cerrado en centavos.', v_item.i);
      end if;
      if jsonb_typeof(v_item.valor->'resumen_pagado') is distinct from 'boolean' then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s].resumen_pagado: indicá si el último resumen cerrado ya se pagó.', v_item.i);
      end if;
      if jsonb_typeof(coalesce(v_item.valor->'consumos_posteriores_centavos', '"0"')) <> 'string'
        or coalesce(v_item.valor->>'consumos_posteriores_centavos', '0') !~ '^[0-9]{1,18}$' then
        raise sqlstate 'FZ400' using message = format('tarjetas[%s].consumos_posteriores_centavos: indicá centavos enteros no negativos.', v_item.i);
      end if;
      if not finperz_privado.cuotas_de_tarjeta_validas(coalesce(v_item.valor->'cuotas', '[]')) then
        raise sqlstate 'FZ400' using message = format(
          'tarjetas[%s].cuotas: hasta 100 compras, cada una con importe_cuota_centavos (mayor que cero) y faltan (de 1 a 120).', v_item.i);
      end if;
      v_tarjeta := jsonb_build_object('resumen_saldo_centavos', v_item.valor->>'resumen_saldo_centavos',
        'resumen_pagado', v_item.valor->'resumen_pagado',
        'consumos_posteriores_centavos', coalesce(v_item.valor->>'consumos_posteriores_centavos', '0'),
        'cuotas', coalesce(v_item.valor->'cuotas', '[]'));
    end if;
    begin
      v_deuda := finperz_privado.total_tarjeta_apertura((v_tarjeta->>'resumen_saldo_centavos')::bigint,
        (v_tarjeta->>'resumen_pagado')::boolean, (v_tarjeta->>'consumos_posteriores_centavos')::bigint,
        v_tarjeta->'cuotas', (v_tarjeta->>'total_declarado_centavos')::bigint);
    exception when numeric_value_out_of_range then
      raise sqlstate 'FZ400' using message = format('tarjetas[%s]: la deuda excede el máximo de 18 dígitos en centavos.', v_item.i);
    end;
    v_importes := v_importes || jsonb_build_object(v_fila->>'clave', v_deuda::text);
    v_detalle := v_detalle || jsonb_build_object(v_fila->>'clave', v_tarjeta);
  end loop;
  if v_por_clave ? 'stock' then
    v_importes := v_importes || jsonb_build_object('stock', v_por_clave->'stock'->>'fijo_centavos');
  end if;

  for v_fila in select f from jsonb_array_elements(v_filas) f loop
    v_codigo_linea := v_fila->>'codigo';
    v_nombre_linea := v_fila->>'nombre';
    if (v_fila->>'nueva')::boolean then
      if (v_fila->>'clave' like 'cobro:%' and v_fila->>'clave' <> 'cobro:mercado_pago') or v_fila->>'clave' in ('caja', 'stock') then
        raise sqlstate 'FZ409' using message = format('Falta la cuenta %s: volvé a guardar Tu mapa.', v_fila->>'codigo');
      end if;
      select * into v_padre from public.cuentas where libro_id = p_libro and codigo = v_fila->>'padre';
      if not found then
        raise sqlstate 'FZ409' using message = format('Falta el rubro %s en el plan del libro.', v_fila->>'padre');
      end if;
      -- M8/M-d: reconoce Mercado Pago por el campo estructurado es_mercado_pago de la fila, no por nombre libre.
      if v_fila->>'clave' like 'billetera:%' and coalesce((v_fila->>'es_mercado_pago')::boolean, false) then
        v_mp_acred := null;
        if v_tiene_qr_mp and nullif(v_por_clave->'cobro:mercado_pago'->>'cuenta_id', '') is not null then
          select c.* into v_mp_acred from public.cuentas c
          where c.id = (v_por_clave->'cobro:mercado_pago'->>'cuenta_id')::uuid
            and c.libro_id = p_libro and c.tipo_cuenta = 'pasarela_cobro'
            and c.activa and c.imputable and c.moneda = v_libro.moneda_base
            and not exists (
              select 1 from public.billeteras_mp b
              where b.libro_id = p_libro
                and (b.cuenta_acreditar_id = c.id or b.cuenta_disponible_id = c.id)
            );
        end if;
        v_nombre_mp_disp := left(btrim(v_fila->>'nombre') || ' · disponible', 120);
        if not v_tiene_qr_mp then
          -- M6/M-b: billetera MP sin QR/Point en Tu estructura -> solo cuenta disponible, sin «· a acreditar» vacía.
          v_alta_mp := finperz_privado.crear_cuenta_por_tipo(
            p_libro, 'billetera_mp', v_nombre_mp_disp, 'ARS', false
          );
          v_cuenta_id := (v_alta_mp->>'id')::uuid;
          v_codigo_linea := v_alta_mp->>'codigo';
          v_nombre_linea := v_alta_mp->>'nombre';
          v_nuevas := v_nuevas || jsonb_build_array(jsonb_build_object(
            'codigo', v_codigo_linea, 'nombre', v_nombre_linea,
            'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false
          ));
        elsif v_mp_acred.id is not null then
          -- Reuso de cuenta QR existente: unifica nombre «<nombre> · disponible» (Arquitecto #7547764305 #4 + M-a).
          v_alta_mp := finperz_privado.crear_cuenta_por_tipo(
            p_libro, 'billetera_mp', v_nombre_mp_disp, 'ARS', false
          );
          v_cuenta_id := (v_alta_mp->>'id')::uuid;
          v_codigo_linea := v_alta_mp->>'codigo';
          v_nombre_linea := v_alta_mp->>'nombre';
          if not exists (
            select 1 from public.billeteras_mp
            where libro_id = p_libro and nombre_normalizado = lower(left(btrim(v_fila->>'nombre'), 80))
          ) then
            perform finperz_privado.configurar_billetera_mp(p_libro, jsonb_build_object(
              'nombre', left(btrim(v_fila->>'nombre'), 80),
              'cuenta_acreditar_id', v_mp_acred.id,
              'cuenta_disponible_id', v_cuenta_id
            ));
          end if;
          v_nuevas := v_nuevas || jsonb_build_array(jsonb_build_object(
            'codigo', v_codigo_linea, 'nombre', v_nombre_linea,
            'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false
          ));
        else
          v_alta_mp := finperz_privado.crear_cuenta_por_tipo(
            p_libro, 'billetera_mp', left(btrim(v_fila->>'nombre'), 80), 'ARS', true
          );
          v_cuenta_id := (v_alta_mp->'cuenta_disponible'->>'id')::uuid;
          v_codigo_linea := v_alta_mp->'cuenta_disponible'->>'codigo';
          v_nombre_linea := v_alta_mp->'cuenta_disponible'->>'nombre';
          v_mp_acred_creada := (v_alta_mp->'cuenta_acreditar'->>'id')::uuid;
          v_mp_acred_codigo := v_alta_mp->'cuenta_acreditar'->>'codigo';
          v_mp_acred_nombre := v_alta_mp->'cuenta_acreditar'->>'nombre';
          v_nuevas := v_nuevas || jsonb_build_array(
            jsonb_build_object(
              'codigo', v_codigo_linea, 'nombre', v_nombre_linea,
              'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false
            ),
            jsonb_build_object(
              'codigo', v_mp_acred_codigo, 'nombre', v_mp_acred_nombre,
              'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false
            )
          );
        end if;
      elsif v_fila->>'clave' = 'cobro:mercado_pago' then
        if v_mp_acred_creada is not null then
          v_cuenta_id := v_mp_acred_creada;
          v_codigo_linea := v_mp_acred_codigo;
          v_nombre_linea := v_mp_acred_nombre;
        else
          v_alta_mp := finperz_privado.crear_cuenta_por_tipo(
            p_libro, 'pasarela_cobro', v_fila->>'nombre', 'ARS', false
          );
          v_cuenta_id := (v_alta_mp->>'id')::uuid;
          v_codigo_linea := v_alta_mp->>'codigo';
          v_nombre_linea := v_alta_mp->>'nombre';
          v_nuevas := v_nuevas || jsonb_build_array(jsonb_build_object(
            'codigo', v_codigo_linea, 'nombre', v_nombre_linea,
            'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false
          ));
        end if;
      else
        insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, socio_id)
        values (p_libro, v_padre.id, v_fila->>'codigo', v_fila->>'nombre', v_padre.tipo, v_padre.naturaleza, 'ARS',
          (v_fila->>'socio_id')::uuid)
        returning id into v_cuenta_id;
        v_nuevas := v_nuevas || jsonb_build_array(jsonb_build_object('codigo', v_fila->>'codigo', 'nombre', v_fila->>'nombre',
          'tipo', v_padre.tipo, 'naturaleza', v_padre.naturaleza, 'moneda', 'ARS', 'agrupadora', false));
      end if;
    else
      v_cuenta_id := (v_fila->>'cuenta_id')::uuid;
      select * into v_cuenta from public.cuentas where id = v_cuenta_id;
      if not v_cuenta.imputable or not v_cuenta.activa or v_cuenta.moneda <> 'ARS' then
        raise sqlstate 'FZ409' using message = format('Revisá la cuenta %s: tiene que estar activa, ser imputable y estar en ARS.', v_cuenta.codigo);
      end if;
      if v_fila ? 'socio_id' and v_cuenta.socio_id is distinct from (v_fila->>'socio_id')::uuid then
        raise sqlstate 'FZ409' using message = format('La cuenta %s ya existe y no es la cuenta particular de ese socio.', v_cuenta.codigo);
      end if;
      if (v_fila->>'renombrar')::boolean then
        update public.cuentas set nombre = v_fila->>'nombre' where id = v_cuenta_id;
        v_renombradas := v_renombradas || jsonb_build_array(jsonb_build_object(
          'codigo', v_cuenta.codigo, 'antes', v_cuenta.nombre, 'ahora', v_fila->>'nombre'));
      end if;
    end if;
    v_ids := v_ids || jsonb_build_object(v_fila->>'clave', v_cuenta_id);

    v_importe := coalesce((v_importes->>(v_fila->>'clave'))::numeric, 0);
    if v_importe <> 0 then
      v_lado := case when (v_importe > 0) = (v_fila->>'lado' = 'debe') then 'debe' else 'haber' end;
      v_importe := abs(v_importe);
      v_orden := v_orden + 1;
      v_saldo := v_saldo + case when v_lado = 'debe' then v_importe else -v_importe end;
      v_renglones := v_renglones || jsonb_build_array(jsonb_build_object('orden', v_orden, 'cuenta_id', v_cuenta_id,
        'lado', v_lado, 'pesos', v_importe::text));
      -- M-a: usar el código y nombre reales de la cuenta creada en aperturas.lineas.
      v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('fila', v_fila->>'clave', 'codigo', v_codigo_linea,
        'nombre', v_nombre_linea, v_lado || '_centavos', v_importe::text, 'moneda', 'ARS', 'uso_mixto', v_fila->'uso_mixto')
        || case when v_detalle ? (v_fila->>'clave') then jsonb_build_object('detalle', v_detalle->(v_fila->>'clave')) else '{}' end);
    end if;
  end loop;

  for v_item in select e.valor, e.i - 1 as i from jsonb_array_elements(coalesce(p_datos->'otras', '[]')) with ordinality e(valor, i) loop
    select * into v_cuenta from public.cuentas where libro_id = p_libro and codigo = v_item.valor->>'cuenta_codigo'
      and imputable and activa and tipo in ('activo', 'pasivo') and rol is distinct from 'mercaderias';
    if not found or v_cuenta.codigo = any(v_codigos) then
      raise sqlstate 'FZ400' using message = format(
        'otras[%s].cuenta_codigo: elegí una cuenta imputable de activo o pasivo que no esté entre las filas de la apertura.', v_item.i);
    end if;
    if exists (select 1 from jsonb_array_elements(v_lineas) l where l->>'codigo' = v_cuenta.codigo) then
      raise sqlstate 'FZ400' using message = format('otras[%s].cuenta_codigo: está repetida.', v_item.i);
    end if;
    if jsonb_typeof(v_item.valor->'centavos') is distinct from 'string' or v_item.valor->>'centavos' !~ '^[0-9]{1,18}$' then
      raise sqlstate 'FZ400' using message = format('otras[%s].centavos: indicá centavos enteros no negativos.', v_item.i);
    end if;
    v_importe := (v_item.valor->>'centavos')::numeric;
    continue when v_importe = 0;
    v_cotizacion := null;
    v_pesos := v_importe;
    if v_cuenta.moneda <> v_libro.moneda_base then
      select * into v_cotizacion from public.cotizaciones
        where sujeto_id = v_sujeto.id and moneda_origen = v_cuenta.moneda and moneda_destino = v_libro.moneda_base
          and tipo = 'BNA vendedor' and fecha <= v_fecha - 1 and fecha >= v_fecha - 7
        order by fecha desc, id desc limit 1;
      if not found then
        raise sqlstate 'FZ409' using message = format(
          'Falta la cotización BNA vendedor para la cuenta %s en %s: no hay ninguna entre el %s y el %s (los 7 días antes del arranque). Cargala automática o manual y volvé a abrir el libro.',
          v_cuenta.codigo, v_cuenta.moneda, to_char(v_fecha - 7, 'DD/MM/YYYY'), to_char(v_fecha - 1, 'DD/MM/YYYY'));
      end if;
      v_avisos := array_append(v_avisos, format('La cuenta %s se convirtió con la cotización BNA vendedor del %s %s (%s).',
        v_cuenta.codigo, (array['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'])[extract(isodow from v_cotizacion.fecha)],
        to_char(v_cotizacion.fecha, 'DD/MM/YYYY'), v_cotizacion.fuente));
      v_pesos := round(v_importe * v_cotizacion.valor_millonesimas / 1000000);
    end if;
    v_orden := v_orden + 1;
    v_saldo := v_saldo + case when v_cuenta.naturaleza = 'deudora' then v_pesos else -v_pesos end;
    v_renglones := v_renglones || jsonb_build_array(jsonb_build_object('orden', v_orden, 'cuenta_id', v_cuenta.id,
      'lado', case when v_cuenta.naturaleza = 'deudora' then 'debe' else 'haber' end, 'pesos', v_pesos::text,
      'moneda', v_cuenta.moneda, 'original', case when v_cotizacion.id is not null then v_importe::text end,
      'cotizacion_id', v_cotizacion.id, 'cotizacion', v_cotizacion.valor_millonesimas));
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('fila', 'otra', 'codigo', v_cuenta.codigo, 'nombre', v_cuenta.nombre,
      case when v_cuenta.naturaleza = 'deudora' then 'debe_centavos' else 'haber_centavos' end, v_pesos::text,
      'moneda', v_cuenta.moneda) || case when v_cotizacion.id is null then '{}' else jsonb_build_object(
        'importe_original_centavos', v_importe::text, 'cotizacion', jsonb_build_object('id', v_cotizacion.id::text,
          'fecha', v_cotizacion.fecha, 'tipo', v_cotizacion.tipo, 'fuente', v_cotizacion.fuente, 'origen', v_cotizacion.origen,
          'valor_millonesimas', v_cotizacion.valor_millonesimas::text)) end);
  end loop;

  if v_orden = 0 then
    raise sqlstate 'FZ400' using message = 'Cargá al menos un saldo para abrir el libro.';
  end if;

  if p_datos ? 'resultados_anteriores' then
    if jsonb_typeof(p_datos->'resultados_anteriores') is distinct from 'object'
      or coalesce(p_datos->'resultados_anteriores'->>'capital_centavos', '') !~ '^-?[0-9]{1,18}$'
      or coalesce(p_datos->'resultados_anteriores'->>'resultados_centavos', '') !~ '^-?[0-9]{1,18}$'
      or jsonb_typeof(p_datos->'resultados_anteriores'->'capital_centavos') <> 'string'
      or jsonb_typeof(p_datos->'resultados_anteriores'->'resultados_centavos') <> 'string' then
      raise sqlstate 'FZ400' using message = 'resultados_anteriores: indicá capital_centavos y resultados_centavos en centavos enteros.';
    end if;
    v_capital := (p_datos->'resultados_anteriores'->>'capital_centavos')::numeric;
    v_resultados := (p_datos->'resultados_anteriores'->>'resultados_centavos')::numeric;
    v_falta := v_saldo - v_capital - v_resultados;
    if v_falta <> 0 then
      raise sqlstate 'FZ400' using message = format('La apertura no cuadra por %s. %s',
        finperz_privado.pesos_texto(abs(v_falta)),
        case when v_falta > 0
          then format('Al haber le falta: lo que asignaste entre Capital y Resultados es menor que la diferencia. Sumá %s a alguna de las dos.',
            finperz_privado.pesos_texto(v_falta))
          else format('Al haber le sobra: lo que asignaste entre Capital y Resultados es mayor que la diferencia. Restá %s a alguna de las dos.',
            finperz_privado.pesos_texto(-v_falta)) end);
    end if;
  else
    v_capital := v_saldo;
    v_resultados := 0;
  end if;

  for v_item in select * from (values ('capital', 'capital', v_capital), ('resultados_acumulados', 'resultados', v_resultados)) as x(rol, fila, importe) where x.importe <> 0 loop
    v_cuenta := finperz_privado.cuenta_por_rol(p_libro, v_item.rol);
    if v_cuenta.id is null or not v_cuenta.imputable or not v_cuenta.activa or v_cuenta.tipo <> 'patrimonio' or v_cuenta.moneda <> 'ARS' then
      raise sqlstate 'FZ409' using message = format('Falta la cuenta de %s activa en ARS en el plan del libro.', v_item.fila);
    end if;
    v_orden := v_orden + 1;
    v_renglones := v_renglones || jsonb_build_array(jsonb_build_object('orden', v_orden, 'cuenta_id', v_cuenta.id,
      'lado', case when v_item.importe > 0 then 'haber' else 'debe' end, 'pesos', abs(v_item.importe)::text));
    v_lineas := v_lineas || jsonb_build_array(jsonb_build_object('fila', v_item.fila,
      'codigo', v_cuenta.codigo, 'nombre', v_cuenta.nombre,
      case when v_item.importe > 0 then 'haber_centavos' else 'debe_centavos' end, abs(v_item.importe)::text, 'moneda', 'ARS'));
  end loop;

  insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
  values (p_libro, v_fecha, 'apertura', 'Apertura del libro', auth.uid(), 'persona', p_canal)
  returning * into v_asiento;
  for v_renglon in select r from jsonb_array_elements(v_renglones) r loop
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda, importe_original, cotizacion_id, cotizacion_millonesimas)
    values (v_asiento.id, (v_renglon->>'orden')::integer, (v_renglon->>'cuenta_id')::uuid,
      case when v_renglon->>'lado' = 'debe' then (v_renglon->>'pesos')::bigint else 0 end,
      case when v_renglon->>'lado' = 'haber' then (v_renglon->>'pesos')::bigint else 0 end,
      coalesce(v_renglon->>'moneda', 'ARS'), (v_renglon->>'original')::bigint,
      (v_renglon->>'cotizacion_id')::bigint, (v_renglon->>'cotizacion')::bigint);
  end loop;

  update public.cuentas_uso_mixto u set cuenta_id = (v_ids->>(f->>'clave'))::uuid
    from jsonb_array_elements(v_filas) f
    where u.sujeto_id = v_sujeto.id and (f->>'clave') = u.tipo || ':' || (f->>'nombre')
      and lower(btrim(u.nombre)) = lower(f->>'nombre');

  insert into public.aperturas (libro_id, asiento_id, fecha_arranque, lineas, abierta_por)
  values (p_libro, v_asiento.id, v_fecha, v_lineas, auth.uid());
  insert into public.aperturas_tarjeta (libro_id, cuenta_id, resumen_saldo_centavos, resumen_pagado,
    consumos_posteriores_centavos, cuotas, total_declarado_centavos, motivo)
  select p_libro, (v_ids->>d.clave)::uuid, (d.t->>'resumen_saldo_centavos')::bigint, (d.t->>'resumen_pagado')::boolean,
    (d.t->>'consumos_posteriores_centavos')::bigint, d.t->'cuotas', (d.t->>'total_declarado_centavos')::bigint, d.t->>'motivo'
  from jsonb_each(v_detalle) d(clave, t);
  v_invitaciones := finperz_privado.emitir_invitaciones(v_sujeto.id);

  perform finperz_privado.auditar(v_sujeto.id, 'abrir_libro', jsonb_build_object('libro_id', p_libro,
    'asiento_id', v_asiento.id, 'fecha_arranque', v_fecha, 'cuentas_nuevas', v_nuevas, 'cuentas_renombradas', v_renombradas));
  return jsonb_build_object('libro_id', p_libro, 'fecha_arranque', v_fecha, 'asiento_id', v_asiento.id,
    'numero', v_asiento.numero, 'lineas', v_lineas, 'cuentas_nuevas', v_nuevas, 'cuentas_renombradas', v_renombradas,
    'invitaciones_emitidas', v_invitaciones->'emitidas', 'avisos', to_jsonb(v_avisos));
end;
$$;

-- 6. Criterio 14 (#86): bloquear CSV genérico (importar_csv) sobre Bancos y plataformas (rol bancos_plataformas)
-- y sus billeteras MP (tipo_cuenta = 'billetera_mp' o en billeteras_mp.cuenta_disponible_id). Bancos propios siguen habilitados.
create or replace function finperz_privado.importar_csv(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_id uuid;
  v_anterior public.importaciones;
  v_fila record;
  v_regla public.reglas;
  v_cantidad integer;
  v_clasificadas integer := 0;
  v_cuenta_origen public.cuentas;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();
  if not finperz_privado.cuenta_para_propuestas(v_libro, (p_datos->>'cuenta_id')::uuid) then
    raise sqlstate 'FZ400' using message = 'La cuenta de origen tiene que ser imputable, activa y en pesos en este libro.';
  end if;

  select * into strict v_cuenta_origen from public.cuentas where id = (p_datos->>'cuenta_id')::uuid;
  if v_cuenta_origen.rol = 'bancos_plataformas'
     or v_cuenta_origen.tipo_cuenta in ('billetera_mp', 'pasarela_cobro')
     or exists (
       select 1 from public.billeteras_mp b
       where b.libro_id = p_libro
         and (b.cuenta_disponible_id = v_cuenta_origen.id or b.cuenta_acreditar_id = v_cuenta_origen.id)
     ) then
    raise sqlstate 'FZ409' using
      constraint = 'csv_generico_billetera_mp_bloqueado',
      message = 'En R1 el CSV genérico no admite billeteras o cuentas a acreditar de Mercado Pago ni el rubro Bancos y plataformas como origen: usá el importador de movimientos de Mercado Pago.';
  end if;

  v_cantidad := jsonb_array_length(p_datos->'filas');
  if v_cantidad not between 1 and 5000 then
    raise sqlstate 'FZ400' using message = 'El archivo tiene que traer entre 1 y 5000 movimientos.';
  end if;

  insert into public.importaciones
    (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
  values (p_libro, p_datos->>'formato', p_datos->>'huella', btrim(p_datos->>'nombre_archivo'),
    (p_datos->>'cuenta_id')::uuid, v_cantidad, auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
  on conflict (libro_id, formato, huella) do nothing
  returning id into v_id;

  if v_id is null then
    select * into strict v_anterior from public.importaciones
      where libro_id = p_libro and formato = p_datos->>'formato' and huella = p_datos->>'huella';
    return jsonb_build_object('id', v_anterior.id, 'propuestas', v_anterior.filas, 'repetida', true,
      'aviso', format('Este archivo ya se importó el %s. No se creó ninguna propuesta nueva.',
        to_char(v_anterior.importado_en at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY')));
  end if;

  for v_fila in
    select (f->>'linea')::integer as linea, (f->>'fecha')::date as fecha, f->>'concepto' as concepto,
      f->>'sentido' as sentido, f->>'importe' as importe
    from jsonb_array_elements(p_datos->'filas') as f
  loop
    if v_fila.fecha < v_libro.fecha_arranque then
      raise sqlstate 'FZ400' using message = format('Línea %s: la fecha es anterior al inicio del libro (%s)',
        v_fila.linea, to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
    end if;
    if v_fila.importe is null or v_fila.importe !~ '^[0-9]{1,18}$' then
      raise sqlstate 'FZ400' using message = format('Línea %s: el importe no es válido.', v_fila.linea);
    end if;
    select * into v_regla from public.reglas r
      where r.libro_id = p_libro and r.activa and position(r.patron in lower(v_fila.concepto)) > 0
      order by length(r.patron) desc, r.aprobada_en, r.id limit 1;
    if found then v_clasificadas := v_clasificadas + 1; end if;
    insert into public.propuestas
      (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id, regla_id)
    values (p_libro, v_id, v_fila.linea, v_fila.fecha, btrim(v_fila.concepto), v_fila.sentido, v_fila.importe::bigint,
      (p_datos->>'cuenta_id')::uuid, v_regla.contrapartida_id, v_regla.id);
    v_regla := null;
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_archivo', jsonb_build_object(
    'importacion_id', v_id, 'libro_id', p_libro, 'formato', p_datos->>'formato', 'huella', p_datos->>'huella',
    'filas', v_cantidad));
  return jsonb_build_object('id', v_id, 'propuestas', v_cantidad, 'clasificadas', v_clasificadas, 'repetida', false);
end;
$$;

-- 7. Extensiones de esquema para R1-B: propuestas (cliente_cuenta_id, descartada, nuevos fudo_tipo),
-- importaciones (mercado_pago_movimientos), billeteras_mp (alias_propios), movimientos_mp y arqueos_caja.
alter table public.importaciones
  drop constraint importaciones_formato_check,
  add constraint importaciones_formato_check
    check (formato in ('csv_generico', 'mercado_pago_r0', 'mercado_pago_movimientos', 'fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja'));

alter table public.propuestas
  drop constraint if exists propuestas_asiento_id_key,
  drop constraint propuestas_fudo_tipo_check,
  add constraint propuestas_fudo_tipo_check
    check (fudo_tipo in ('venta', 'anulacion', 'gasto', 'movimiento_caja', 'consumo_interno', 'propina_mp')),
  add column cliente_cuenta_id uuid references public.cuentas (id),
  add column descartada boolean not null default false,
  add column motivo_descarte text check (motivo_descarte is null or length(btrim(motivo_descarte)) between 1 and 200);

-- Las propuestas individuales mantienen relación 1-a-1 con asiento_id; el asiento resumen diario agrupa varias ventas/anulaciones.
create unique index propuestas_asiento_individual_unico
  on public.propuestas (asiento_id)
  where asiento_id is not null and (fudo_tipo is null or fudo_tipo not in ('venta', 'anulacion'));

-- Para mercado_pago_movimientos las filas viven en public.movimientos_mp (con deduplicación G4 por operacion_mp_id),
-- y solo las propinas generan propuestas en public.propuestas.
create or replace function finperz_privado.verificar_importacion_completa()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_cantidad bigint;
begin
  if new.formato = 'mercado_pago_movimientos' then
    select count(*) into v_cantidad from public.movimientos_mp where importacion_id = new.id;
    if v_cantidad > new.filas then
      raise check_violation using constraint = 'importaciones_completas',
        message = format('La importación de Mercado Pago declara %s filas y tiene %s movimientos.', new.filas, v_cantidad);
    end if;
    return null;
  end if;
  select count(*) into v_cantidad from public.propuestas where importacion_id = new.id;
  if v_cantidad <> new.filas then
    raise check_violation using constraint = 'importaciones_completas',
      message = format('La importación declara %s filas y tiene %s propuestas.', new.filas, v_cantidad);
  end if;
  return null;
end;
$$;

alter table public.billeteras_mp
  add column alias_propios text[] not null default '{}';

create table public.movimientos_mp (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros (id) on delete cascade,
  billetera_mp_id uuid not null references public.billeteras_mp (id) on delete restrict,
  importacion_id uuid not null references public.importaciones (id) on delete cascade,
  operacion_mp_id text not null check (length(btrim(operacion_mp_id)) between 1 and 120),
  fecha date not null,
  tipo_transaccion text not null check (length(btrim(tipo_transaccion)) between 1 and 200),
  contraparte text,
  monto_neto_centavos bigint not null,
  saldo_centavos bigint,
  estado_r1 text not null check (estado_r1 in (
    'propina_sugerida', 'esperando_otra_billetera', 'traspaso_detectado',
    'cruce_venta_fudo', 'revision_traspaso', 'para_r2', 'descartada_r2', 'confirmada_propina'
  )),
  par_traspaso_id uuid references public.movimientos_mp (id),
  propuesta_id uuid references public.propuestas (id),
  aviso text,
  creado_en timestamptz not null default now(),
  constraint movimientos_mp_operacion_unica unique (libro_id, operacion_mp_id)
);

alter table public.movimientos_mp enable row level security;
revoke all on public.movimientos_mp from public, anon, authenticated, service_role;
grant select on public.movimientos_mp to authenticated;
create policy movimientos_mp_visibles on public.movimientos_mp for select to authenticated
  using (exists (select 1 from public.libros l where l.id = movimientos_mp.libro_id));

create trigger movimientos_mp_inmutables_truncate before truncate on public.movimientos_mp
  for each statement execute function finperz_privado.rechazar_vaciado();

create table public.arqueos_caja (
  id uuid primary key default gen_random_uuid(),
  libro_id uuid not null references public.libros (id) on delete cascade,
  fecha date not null,
  saldo_libro_centavos bigint not null,
  saldo_contado_centavos bigint not null,
  diferencia_centavos bigint not null,
  motivo text,
  asiento_id uuid references public.asientos (id),
  registrado_por uuid not null references public.usuarios (id),
  registrado_en timestamptz not null default now(),
  check (diferencia_centavos = 0 or length(btrim(coalesce(motivo, ''))) between 1 and 300)
);

alter table public.arqueos_caja enable row level security;
revoke all on public.arqueos_caja from public, anon, authenticated, service_role;
grant select on public.arqueos_caja to authenticated;
create policy arqueos_caja_visibles on public.arqueos_caja for select to authenticated
  using (exists (select 1 from public.libros l where l.id = arqueos_caja.libro_id));

create trigger arqueos_caja_inmutables_truncate before truncate on public.arqueos_caja
  for each statement execute function finperz_privado.rechazar_vaciado();

-- Helper de normalización para alias propios (sin mayúsculas, tildes ni espacios extras).
create function finperz_privado.normalizar_texto_mp(p_texto text)
returns text language sql immutable set search_path = '' as $$
  select regexp_replace(
    lower(translate(btrim(coalesce(p_texto, '')),
      'ÁÉÍÓÚÀÈÌÒÙÄËÏÖÜÂÊÎÔÛÑáéíóúàèìòùäëïöüâêîôûñ',
      'aeiouaeiouaeiouaeiounaeiouaeiouaeiouaeioun')),
    '\s+', ' ', 'g'
  )
$$;

-- Actualizar configurar_billetera_mp para admitir alias_propios (opcional).
create or replace function finperz_privado.configurar_billetera_mp(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_nombre text := btrim(coalesce(p_datos->>'nombre', ''));
  v_acreditar uuid := (p_datos->>'cuenta_acreditar_id')::uuid;
  v_disponible uuid := (p_datos->>'cuenta_disponible_id')::uuid;
  v_alias text[] := '{}';
  v_otra text;
  v_billetera public.billeteras_mp;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver') for no key update;
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if length(v_nombre) not between 1 and 80 then
    raise sqlstate 'FZ400' using message = 'nombre: indicá entre 1 y 80 caracteres.';
  end if;
  if p_datos ? 'alias_propios' then
    if jsonb_typeof(p_datos->'alias_propios') is distinct from 'array' then
      raise sqlstate 'FZ400' using message = 'alias_propios: va como lista de textos.';
    end if;
    select coalesce(array_agg(distinct btrim(x)), '{}'::text[]) into v_alias
      from jsonb_array_elements_text(p_datos->'alias_propios') as x
      where length(btrim(x)) between 1 and 120;
  end if;

  select nombre into v_otra from public.billeteras_mp
    where libro_id = p_libro and nombre_normalizado <> lower(v_nombre)
      and (cuenta_acreditar_id in (v_acreditar, v_disponible) or cuenta_disponible_id in (v_acreditar, v_disponible));
  if found then
    raise sqlstate 'FZ409' using message = format('Esa cuenta ya es de la billetera «%s»: cada billetera usa sus propias cuentas.', v_otra);
  end if;

  insert into public.billeteras_mp (libro_id, nombre, cuenta_acreditar_id, cuenta_disponible_id, alias_propios, actualizada_en, actualizada_por)
  values (p_libro, v_nombre, v_acreditar, v_disponible, v_alias, now(), auth.uid())
  on conflict (libro_id, nombre_normalizado) do update
    set nombre = excluded.nombre,
        cuenta_acreditar_id = excluded.cuenta_acreditar_id,
        cuenta_disponible_id = excluded.cuenta_disponible_id,
        alias_propios = case when p_datos ? 'alias_propios' then excluded.alias_propios else public.billeteras_mp.alias_propios end,
        actualizada_en = now(),
        actualizada_por = auth.uid()
  returning * into v_billetera;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'configurar_billetera_mp', jsonb_build_object(
    'libro_id', p_libro, 'billetera_id', v_billetera.id, 'nombre', v_billetera.nombre,
    'cuenta_acreditar_id', v_billetera.cuenta_acreditar_id, 'cuenta_disponible_id', v_billetera.cuenta_disponible_id,
    'alias_propios', to_jsonb(v_billetera.alias_propios)));
  return jsonb_build_object('id', v_billetera.id, 'nombre', v_billetera.nombre,
    'cuenta_acreditar_id', v_billetera.cuenta_acreditar_id, 'cuenta_disponible_id', v_billetera.cuenta_disponible_id,
    'alias_propios', to_jsonb(v_billetera.alias_propios));
end;
$$;

-- 8. Actualizar importar_fudo para soportar cliente_cuenta_id automático en cuenta corriente y consumo_interno.
-- 8a. Extensión de medios_pago y configurar_medio_pago para soportar tipo_destino = 'consumo_interno' (#86).
alter table public.medios_pago
  drop constraint if exists medios_pago_tipo_destino_check,
  add constraint medios_pago_tipo_destino_check
    check (tipo_destino in ('cuenta', 'cuenta_corriente_clientes', 'consumo_interno')),
  drop constraint if exists medios_pago_destino_completo,
  add constraint medios_pago_destino_completo check (
    (tipo_destino is null and cuenta_id is null and canal is null)
    or (tipo_destino = 'cuenta' and cuenta_id is not null and canal is not null)
    or (tipo_destino = 'cuenta_corriente_clientes' and cuenta_id is null and canal is not null)
    or (tipo_destino = 'consumo_interno' and cuenta_id is null and canal is not null)
  );

create or replace function finperz_privado.configurar_medio_pago(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_nombre text := btrim(coalesce(p_datos->>'nombre', ''));
  v_tipo text := p_datos->>'tipo_destino';
  v_cuenta uuid := nullif(p_datos->>'cuenta_id', '')::uuid;
  v_canal text := p_datos->>'canal';
  v_medio public.medios_pago;
  v_venta_cta public.cuentas;
  v_caja_cta public.cuentas;
  v_pub_cta public.cuentas;
  v_cmv_cta public.cuentas;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);

  if length(v_nombre) not between 1 and 120 then
    raise sqlstate 'FZ400' using message = 'Indicá un nombre de medio de pago de entre 1 y 120 caracteres.';
  end if;
  if v_tipo not in ('cuenta', 'cuenta_corriente_clientes', 'consumo_interno') then
    raise sqlstate 'FZ400' using message = 'Elegí un destino válido: cuenta contable, cuenta corriente de clientes o consumo interno.';
  end if;
  if v_canal not in ('salon', 'delivery') then
    raise sqlstate 'FZ400' using message = 'Elegí un canal válido: salón o delivery.';
  end if;
  if v_tipo = 'cuenta' then
    if v_cuenta is null or not finperz_privado.cuenta_para_propuestas(v_libro, v_cuenta) then
      raise sqlstate 'FZ400' using message = 'La cuenta de destino tiene que ser imputable, activa y en la moneda del libro.';
    end if;
  elsif v_tipo = 'cuenta_corriente_clientes' then
    if v_cuenta is not null then
      raise sqlstate 'FZ400' using message = 'Cuenta corriente de clientes no lleva cuenta fija: usa subcuenta por persona.';
    end if;
  else
    if v_cuenta is not null then
      raise sqlstate 'FZ400' using message = 'Consumo interno no lleva cuenta de cobro: va al costo contra publicidad y CMV.';
    end if;
  end if;

  insert into public.medios_pago (libro_id, nombre, tipo_destino, cuenta_id, canal, actualizado_en, actualizado_por)
  values (p_libro, v_nombre, v_tipo, v_cuenta, v_canal, now(), auth.uid())
  on conflict (libro_id, nombre_normalizado) do update
    set nombre = excluded.nombre,
        tipo_destino = excluded.tipo_destino,
        cuenta_id = excluded.cuenta_id,
        canal = excluded.canal,
        actualizado_en = now(),
        actualizado_por = auth.uid()
  returning * into v_medio;

  if v_tipo = 'cuenta' then
    v_venta_cta := finperz_privado.cuenta_por_rol(p_libro, case when v_canal = 'delivery' then 'ventas_delivery' else 'ventas_salon' end);
    update public.propuestas
      set fudo_tipo = case
            when fudo_tipo = 'consumo_interno' and sentido = 'entrada' then 'venta'
            else fudo_tipo
          end,
          requiere_ia = case
            when fudo_tipo in ('anulacion', 'consumo_interno')
                 and coalesce(lower(btrim(fudo_detalle->>'estado_origen')), 'cerrada') = 'cerrada'
              then false
            else requiere_ia
          end,
          cuenta_origen_id = v_cuenta,
          contrapartida_id = case
            when fudo_tipo in ('venta', 'anulacion', 'consumo_interno') and corregida_por is null
                 and (
                   not requiere_ia
                   or (fudo_tipo in ('anulacion', 'consumo_interno')
                       and coalesce(lower(btrim(fudo_detalle->>'estado_origen')), 'cerrada') = 'cerrada')
                 )
                 and coalesce(fudo_propina, 0) = 0
              then case when finperz_privado.cuenta_para_propuestas(v_libro, v_venta_cta.id) then v_venta_cta.id else null end
            when fudo_tipo = 'consumo_interno' and sentido = 'entrada'
              then null
            else contrapartida_id
          end
      where libro_id = p_libro and medio_pago_id = v_medio.id and asiento_id is null and not descartada;
  elsif v_tipo = 'consumo_interno' then
    v_pub_cta := finperz_privado.cuenta_por_rol(p_libro, 'publicidad');
    v_cmv_cta := finperz_privado.cuenta_por_rol(p_libro, 'cmv');
    update public.propuestas
      set fudo_tipo = 'consumo_interno',
          cuenta_origen_id = coalesce(v_cmv_cta.id, cuenta_origen_id),
          contrapartida_id = v_pub_cta.id,
          requiere_ia = true
      where libro_id = p_libro and medio_pago_id = v_medio.id
        and fudo_tipo in ('venta', 'consumo_interno') and sentido = 'entrada'
        and coalesce(lower(btrim(fudo_detalle->>'estado_origen')), 'cerrada') = 'cerrada'
        and asiento_id is null and not descartada;
    -- Una anulación (pago negativo) con medio de consumo interno no se convierte en gasto de publicidad: va a revisión.
    update public.propuestas
      set fudo_tipo = 'anulacion',
          contrapartida_id = null,
          requiere_ia = true
      where libro_id = p_libro and medio_pago_id = v_medio.id
        and (fudo_tipo = 'anulacion' or (fudo_tipo = 'consumo_interno' and sentido = 'salida'))
        and asiento_id is null and not descartada;
  else
    v_caja_cta := finperz_privado.cuenta_por_rol(p_libro, 'caja');
    update public.propuestas
      set fudo_tipo = case
            when fudo_tipo = 'consumo_interno' and sentido = 'entrada' then 'venta'
            else fudo_tipo
          end,
          requiere_ia = case
            when fudo_tipo in ('anulacion', 'consumo_interno')
                 and coalesce(lower(btrim(fudo_detalle->>'estado_origen')), 'cerrada') = 'cerrada'
              then false
            else requiere_ia
          end,
          cuenta_origen_id = coalesce(v_caja_cta.id, cuenta_origen_id),
          contrapartida_id = case
            when fudo_tipo in ('venta', 'anulacion', 'consumo_interno') and (corregida_por is null or fudo_tipo = 'consumo_interno')
              then null
            else contrapartida_id
          end
      where libro_id = p_libro and medio_pago_id = v_medio.id and asiento_id is null and not descartada;
  end if;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'configurar_medio_pago', jsonb_build_object(
    'libro_id', p_libro, 'medio_pago_id', v_medio.id, 'nombre', v_medio.nombre,
    'tipo_destino', v_medio.tipo_destino, 'cuenta_id', v_medio.cuenta_id, 'canal', v_medio.canal));

  return jsonb_build_object(
    'id', v_medio.id,
    'libro_id', v_medio.libro_id,
    'nombre', v_medio.nombre,
    'tipo_destino', v_medio.tipo_destino,
    'cuenta_id', v_medio.cuenta_id,
    'canal', v_medio.canal,
    'estado', v_medio.estado
  );
end;
$$;

create or replace function finperz_privado.importar_fudo(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_formato text := p_datos->>'formato';
  v_huella text := p_datos->>'huella';
  v_nombre text := btrim(coalesce(p_datos->>'nombre_archivo', ''));
  v_caja_cta public.cuentas;
  v_caja uuid;
  v_anterior public.importaciones;
  v_id uuid;
  v_fila record;
  v_medio public.medios_pago;
  v_medio_nombre text;
  v_medio_id uuid;
  v_cuenta_origen uuid;
  v_contrapartida uuid;
  v_cliente_cuenta uuid;
  v_cliente_nombre text;
  v_cc_matches uuid[];
  v_regla public.reglas;
  v_cta_salon public.cuentas;
  v_cta_delivery public.cuentas;
  v_cta_publicidad public.cuentas;
  v_cta_cmv public.cuentas;
  v_cta_propinas public.cuentas;
  v_cta_adelantos public.cuentas;
  v_venta_salon uuid;
  v_venta_delivery uuid;
  v_abiertas jsonb := '[]'::jsonb;
  v_rechazados jsonb := '[]'::jsonb;
  v_medios_nuevos text[] := '{}';
  v_medios_pendientes text[] := '{}';
  v_cantidad integer;
  v_clasificadas integer := 0;
  v_mes date;
  v_costo_interno bigint;
  v_fudo_tipo text;
  v_requiere_ia boolean;
  v_concepto_norm text;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();

  if v_formato not in ('fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja') then
    raise sqlstate 'FZ400' using message = 'Formato de Fudo no reconocido.';
  end if;
  v_caja_cta := finperz_privado.cuenta_por_rol(p_libro, 'caja');
  v_caja := v_caja_cta.id;
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_caja) then
    raise sqlstate 'FZ409' using message = 'El libro necesita la cuenta de caja activa e imputable.';
  end if;

  select * into v_anterior from public.importaciones
    where libro_id = p_libro and formato = v_formato and huella = v_huella;
  if found then
    return jsonb_build_object(
      'id', v_anterior.id, 'formato', v_formato, 'propuestas', 0,
      'propuestas_anteriores', v_anterior.filas, 'clasificadas', 0, 'repetida', true,
      'dias_rechazados', coalesce(v_anterior.fudo_resumen->'dias_rechazados', '[]'::jsonb),
      'medios_nuevos', '[]'::jsonb, 'medios_pendientes', '[]'::jsonb,
      'aviso', format('Este archivo ya se importó el %s (%s propuestas). No se creó ninguna propuesta nueva.',
        to_char(v_anterior.importado_en at time zone 'America/Argentina/Buenos_Aires', 'DD/MM/YYYY'),
        v_anterior.filas)
    );
  end if;

  if jsonb_typeof(p_datos->'filas') is distinct from 'array' or jsonb_array_length(p_datos->'filas') not between 1 and 5000 then
    raise sqlstate 'FZ400' using message = 'El archivo tiene que traer entre 1 y 5000 movimientos.';
  end if;

  for v_fila in
    select (f->>'linea')::integer as linea, (f->>'fecha')::date as fecha, f as raw
    from jsonb_array_elements(p_datos->'filas') as f
  loop
    if v_fila.fecha < v_libro.fecha_arranque then
      raise sqlstate 'FZ400' using message = format('Línea %s: la fecha es anterior al inicio del libro (%s).',
        v_fila.linea, to_char(v_libro.fecha_arranque, 'DD/MM/YYYY'));
    end if;
    v_mes := date_trunc('month', v_fila.fecha::timestamp)::date;
    if exists (
      select 1 from public.periodos p
      where p.libro_id = p_libro and p.mes = v_mes and p.aprobado_por is not null
    ) then
      continue;
    end if;
    v_abiertas := v_abiertas || jsonb_build_array(v_fila.raw);
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object(
    'fecha', d.fecha::text, 'renglones', d.renglones,
    'motivo', format('Período cerrado (%s)', to_char(d.fecha, 'MM/YYYY'))
  ) order by d.fecha), '[]'::jsonb)
  into v_rechazados
  from (
    select (f->>'fecha')::date as fecha, count(*)::integer as renglones
    from jsonb_array_elements(p_datos->'filas') as f
    where exists (
      select 1 from public.periodos p
      where p.libro_id = p_libro
        and p.mes = date_trunc('month', ((f->>'fecha')::date)::timestamp)::date
        and p.aprobado_por is not null
    )
    group by 1
  ) d;

  v_cantidad := jsonb_array_length(v_abiertas);
  if v_cantidad = 0 then
    return jsonb_build_object(
      'id', null, 'formato', v_formato, 'propuestas', 0, 'clasificadas', 0, 'repetida', false,
      'dias_rechazados', v_rechazados, 'medios_nuevos', '[]'::jsonb, 'medios_pendientes', '[]'::jsonb,
      'aviso', 'Todos los días del archivo pertenecen a períodos cerrados. No se importó ningún renglón.'
    );
  end if;

  insert into public.importaciones
    (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal, fudo_resumen)
  values (
    p_libro, v_formato, v_huella, v_nombre, v_caja, v_cantidad, auth.uid(), v_contexto.actor_tipo, v_contexto.canal,
    jsonb_build_object('dias_rechazados', v_rechazados, 'propuestas_anteriores', v_cantidad)
  )
  returning id into v_id;

  v_cta_salon := finperz_privado.cuenta_por_rol(p_libro, 'ventas_salon');
  if v_cta_salon.imputable and v_cta_salon.activa and v_cta_salon.moneda = v_libro.moneda_base then
    v_venta_salon := v_cta_salon.id;
  end if;
  v_cta_delivery := finperz_privado.cuenta_por_rol(p_libro, 'ventas_delivery');
  if v_cta_delivery.imputable and v_cta_delivery.activa and v_cta_delivery.moneda = v_libro.moneda_base then
    v_venta_delivery := v_cta_delivery.id;
  end if;
  v_cta_publicidad := finperz_privado.cuenta_por_rol(p_libro, 'publicidad');
  v_cta_cmv := finperz_privado.cuenta_por_rol(p_libro, 'cmv');
  v_cta_propinas := finperz_privado.cuenta_por_rol(p_libro, 'propinas');
  v_cta_adelantos := finperz_privado.cuenta_por_rol(p_libro, 'adelantos_personal');

  for v_fila in
    select
      (f->>'linea')::integer as linea,
      (f->>'fecha')::date as fecha,
      f->>'concepto' as concepto,
      f->>'sentido' as sentido,
      f->>'importe' as importe,
      coalesce(f->>'propina', '0') as propina,
      nullif(btrim(coalesce(f->>'medio_pago', '')), '') as medio_pago,
      f->>'tipo_movimiento' as tipo_movimiento,
      nullif(btrim(coalesce(f->>'venta_id', '')), '') as venta_id,
      nullif(btrim(coalesce(f->>'canal_origen', '')), '') as canal_origen,
      f->'detalle' as detalle,
      coalesce((f->>'requiere_ia')::boolean, false) as requiere_ia
    from jsonb_array_elements(v_abiertas) as f
  loop
    if v_fila.importe is null or v_fila.importe !~ '^[0-9]{1,18}$' or v_fila.importe::bigint <= 0 then
      raise sqlstate 'FZ400' using message = format('Línea %s: el importe no es válido.', v_fila.linea);
    end if;
    if v_fila.propina !~ '^[0-9]{1,18}$' then
      raise sqlstate 'FZ400' using message = format('Línea %s: la propina no es válida.', v_fila.linea);
    end if;

    v_medio := null;
    v_medio_id := null;
    v_medio_nombre := v_fila.medio_pago;
    if v_medio_nombre is not null then
      select * into v_medio from public.medios_pago
        where libro_id = p_libro and nombre_normalizado = lower(v_medio_nombre);
      if not found then
        insert into public.medios_pago (libro_id, nombre)
        values (p_libro, v_medio_nombre)
        returning * into v_medio;
        v_medios_nuevos := array_append(v_medios_nuevos, v_medio.nombre);
      end if;
      v_medio_id := v_medio.id;
      if v_medio.estado = 'pendiente' and not (v_medio.nombre = any(v_medios_pendientes)) then
        v_medios_pendientes := array_append(v_medios_pendientes, v_medio.nombre);
      end if;
    end if;

    v_cuenta_origen := v_caja;
    v_contrapartida := null;
    v_cliente_cuenta := null;
    v_regla := null;
    v_fudo_tipo := v_fila.tipo_movimiento;
    v_requiere_ia := v_fila.requiere_ia;

    if (v_fudo_tipo = 'consumo_interno' and v_fila.sentido = 'entrada')
       or (v_formato = 'fudo_ventas' and v_fudo_tipo = 'venta' and v_fila.sentido = 'entrada'
           and not v_requiere_ia
           and v_medio.id is not null and v_medio.estado = 'asignado' and v_medio.tipo_destino = 'consumo_interno') then
      v_fudo_tipo := 'consumo_interno';
      v_costo_interno := case when coalesce(v_fila.detalle->>'costo_centavos', '') ~ '^[0-9]{1,18}$'
        then (v_fila.detalle->>'costo_centavos')::bigint else 0 end;
      if v_cta_cmv.id is not null then
        v_cuenta_origen := v_cta_cmv.id;
      end if;
      if v_cta_publicidad.id is not null then
        v_contrapartida := v_cta_publicidad.id;
      end if;
      if v_costo_interno > 0 and v_cta_publicidad.id is not null and v_cta_cmv.id is not null then
        v_clasificadas := v_clasificadas + 1;
      else
        v_requiere_ia := true;
      end if;
    elsif v_formato = 'fudo_ventas' and v_medio.id is not null and v_medio.estado = 'asignado'
          and v_medio.tipo_destino = 'consumo_interno' then
      -- Anulación (pago negativo) con medio de consumo interno: va a revisión, nunca suma publicidad.
      v_requiere_ia := true;
    elsif v_formato = 'fudo_ventas' then
      -- Propinas de Fudo: si la hoja Propinas trae > 0, la venta espera resolución de propina
      -- (marca separada de requiere_ia, para no mezclarla con ventas «Eliminada» u otros motivos).
      if v_medio.id is not null and v_medio.estado = 'asignado' and v_medio.tipo_destino = 'cuenta' then
        v_cuenta_origen := v_medio.cuenta_id;
        if not v_requiere_ia and coalesce(v_fila.propina::bigint, 0) = 0 then
          v_contrapartida := case when v_medio.canal = 'delivery' then v_venta_delivery else v_venta_salon end;
          if v_contrapartida is not null then v_clasificadas := v_clasificadas + 1; end if;
        end if;
      elsif v_medio.id is not null and v_medio.estado = 'asignado' and v_medio.tipo_destino = 'cuenta_corriente_clientes' then
        v_cliente_nombre := nullif(btrim(coalesce(v_fila.detalle->>'cliente', '')), '');
        if v_cliente_nombre is not null then
          select coalesce(array_agg(c.id), '{}'::uuid[]) into v_cc_matches
            from public.cuentas c
            where c.libro_id = p_libro and c.tipo_cuenta = 'cc_clientes' and c.activa and c.imputable
              and finperz_privado.normalizar_texto_mp(c.nombre) = finperz_privado.normalizar_texto_mp(v_cliente_nombre);
          if cardinality(v_cc_matches) = 1 then
            v_cliente_cuenta := v_cc_matches[1];
          end if;
        end if;
        if v_cliente_cuenta is not null then
          v_cuenta_origen := v_cliente_cuenta;
          if not v_requiere_ia and coalesce(v_fila.propina::bigint, 0) = 0 then
            v_contrapartida := case when v_medio.canal = 'delivery' then v_venta_delivery else v_venta_salon end;
            if v_contrapartida is not null then v_clasificadas := v_clasificadas + 1; end if;
          end if;
        end if;
      end if;
    else
      if v_medio.id is not null and v_medio.estado = 'asignado' and v_medio.tipo_destino = 'cuenta' then
        v_cuenta_origen := v_medio.cuenta_id;
      end if;
      v_concepto_norm := finperz_privado.normalizar_texto_mp(
        coalesce(nullif(btrim(coalesce(v_fila.detalle->>'comentario', '')), ''), v_fila.concepto)
      );
      -- B.4 (#86 §3): egreso de caja con comentario «propina» propone Debe propinas / Haber caja (antes que reglas genéricas).
      if v_formato = 'fudo_movimientos_caja' and v_fila.sentido = 'salida'
         and v_concepto_norm like '%propina%'
         and finperz_privado.cuenta_para_propuestas(v_libro, v_cta_propinas.id) then
        v_contrapartida := v_cta_propinas.id;
        v_clasificadas := v_clasificadas + 1;
      else
        select * into v_regla from public.reglas r
          where r.libro_id = p_libro and r.activa and position(r.patron in lower(v_fila.concepto)) > 0
          order by length(r.patron) desc, r.aprobada_en, r.id limit 1;
        if found then
          v_contrapartida := v_regla.contrapartida_id;
          v_clasificadas := v_clasificadas + 1;
        elsif v_formato = 'fudo_movimientos_caja' and v_fila.sentido = 'salida'
              and v_concepto_norm like '%adelanto%'
              and finperz_privado.cuenta_para_propuestas(v_libro, v_cta_adelantos.id) then
          v_contrapartida := v_cta_adelantos.id;
          v_clasificadas := v_clasificadas + 1;
        elsif v_formato = 'fudo_movimientos_caja'
              and nullif(btrim(coalesce(v_fila.detalle->>'comentario', '')), '') is null then
          v_requiere_ia := true;
        end if;
      end if;
    end if;

    insert into public.propuestas (
      libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
      cuenta_origen_id, contrapartida_id, regla_id, cliente_cuenta_id,
      medio_pago_id, fudo_tipo, fudo_propina, fudo_venta_id, fudo_canal_origen, fudo_detalle, requiere_ia
    )
    values (
      p_libro, v_id, v_fila.linea, v_fila.fecha, btrim(v_fila.concepto), v_fila.sentido, v_fila.importe::bigint,
      v_cuenta_origen, v_contrapartida, v_regla.id, v_cliente_cuenta,
      v_medio_id, v_fudo_tipo, v_fila.propina::bigint, v_fila.venta_id, v_fila.canal_origen,
      v_fila.detalle, v_requiere_ia
    );
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_fudo', jsonb_build_object(
    'importacion_id', v_id, 'libro_id', p_libro, 'formato', v_formato, 'huella', v_huella,
    'filas', v_cantidad, 'dias_rechazados', jsonb_array_length(v_rechazados),
    'medios_nuevos', to_jsonb(v_medios_nuevos)));

  return jsonb_build_object(
    'id', v_id, 'formato', v_formato, 'propuestas', v_cantidad, 'clasificadas', v_clasificadas,
    'repetida', false, 'dias_rechazados', v_rechazados,
    'medios_nuevos', to_jsonb(v_medios_nuevos), 'medios_pendientes', to_jsonb(v_medios_pendientes)
  );
end;
$$;

-- 9. Asiento resumen diario de ventas Fudo (#84 B.1, B.2, B.5).
create function finperz_privado.confirmar_resumen_ventas_fudo(p_libro uuid, p_fecha date)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_prop public.propuestas;
  v_medio public.medios_pago;
  v_cta_salon public.cuentas;
  v_cta_delivery public.cuentas;
  v_cta_propinas public.cuentas;
  v_cuenta_cobro uuid;
  v_cuenta_venta uuid;
  v_ids uuid[] := '{}';
  v_neto_cobros jsonb := '{}';
  v_neto_ventas jsonb := '{}';
  v_neto_propinas bigint := 0;
  v_signo bigint;
  v_prev bigint;
  v_asiento public.asientos;
  v_orden integer := 0;
  v_kv record;
  v_monto bigint;
  v_prop_actual bigint;
  v_omitidas_revision integer := 0;
  v_linea_omitida integer := null;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();
  if p_fecha is null then
    raise sqlstate 'FZ400' using message = 'fecha: indicá el día en formato AAAA-MM-DD.';
  end if;
  perform finperz_privado.exigir_periodo_abierto(p_libro, p_fecha);

  v_cta_salon := finperz_privado.cuenta_por_rol(p_libro, 'ventas_salon');
  v_cta_delivery := finperz_privado.cuenta_por_rol(p_libro, 'ventas_delivery');
  v_cta_propinas := finperz_privado.cuenta_por_rol(p_libro, 'propinas');

  for v_prop in
    select * from public.propuestas
    where libro_id = p_libro and fecha = p_fecha
      and fudo_tipo in ('venta', 'anulacion')
      and asiento_id is null and not descartada
    order by importacion_id, linea
    for update
  loop
    if v_prop.requiere_ia then
      -- Una venta en revisión (ej. Eliminada/Anulada sin cancelar o anulación de consumo interno)
      -- queda pendiente en la bandeja sin trabar el resto de las ventas del día.
      v_omitidas_revision := v_omitidas_revision + 1;
      if v_linea_omitida is null then v_linea_omitida := v_prop.linea; end if;
      continue;
    end if;
    if coalesce(v_prop.fudo_propina, 0) > 0
       and coalesce((v_prop.fudo_detalle->>'propina_fudo_revisada')::boolean, false) is not true then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_fudo_propina_en_revision',
        message = format('La venta de la línea %s trae propina en Fudo y va a revisión: resolvela confirmando que la propina se toma de Mercado Pago antes de cerrar el resumen.', v_prop.linea);
    end if;
    if v_prop.medio_pago_id is null then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_medio_pago_asignado',
        message = format('La propuesta de la línea %s no tiene medio de pago asignado.', v_prop.linea);
    end if;

    select * into strict v_medio from public.medios_pago where id = v_prop.medio_pago_id;
    if v_medio.estado = 'pendiente' then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_medio_pago_asignado',
        message = format('El medio de pago "%s" (línea %s) está pendiente de asignar.', v_medio.nombre, v_prop.linea);
    end if;

    if v_medio.tipo_destino = 'consumo_interno' then
      raise sqlstate 'FZ409' using
        constraint = 'consumo_interno_anulacion_en_revision',
        message = format('La propuesta de la línea %s usa el medio "%s" (consumo interno) y requiere revisión.', v_prop.linea, v_medio.nombre);
    elsif v_medio.tipo_destino = 'cuenta_corriente_clientes' then
      if v_prop.cliente_cuenta_id is null then
        raise sqlstate 'FZ409' using
          constraint = 'propuestas_cuenta_corriente_pendiente',
          message = format('La venta a cuenta corriente de la línea %s necesita una subcuenta de cliente asignada.', v_prop.linea);
      end if;
      if not exists (
        select 1 from public.cuentas c
        where c.id = v_prop.cliente_cuenta_id and c.libro_id = p_libro
          and c.tipo_cuenta = 'cc_clientes' and c.activa and c.imputable and c.moneda = v_libro.moneda_base
      ) then
        raise sqlstate 'FZ400' using message = format('La cuenta de cliente de la línea %s no es una cuenta corriente activa.', v_prop.linea);
      end if;
      v_cuenta_cobro := v_prop.cliente_cuenta_id;
    else
      v_cuenta_cobro := v_medio.cuenta_id;
      if not finperz_privado.cuenta_para_propuestas(v_libro, v_cuenta_cobro) then
        raise sqlstate 'FZ409' using message = format('La cuenta asignada al medio "%s" ya no es imputable.', v_medio.nombre);
      end if;
    end if;

    v_cuenta_venta := case when v_medio.canal = 'delivery' then v_cta_delivery.id else v_cta_salon.id end;
    if not finperz_privado.cuenta_para_propuestas(v_libro, v_cuenta_venta) then
      raise sqlstate 'FZ409' using message = 'Falta la cuenta de ventas activa e imputable para el canal del medio.';
    end if;

    v_signo := case when v_prop.fudo_tipo = 'anulacion' or v_prop.sentido = 'salida' then -1 else 1 end;

    -- El resumen diario nunca asienta propinas de Fudo (la fuente es MP).
    v_prev := coalesce((v_neto_cobros->>(v_cuenta_cobro::text))::bigint, 0);
    v_neto_cobros := v_neto_cobros || jsonb_build_object(v_cuenta_cobro::text, (v_prev + v_signo * v_prop.importe)::text);

    -- Al haber de ventas va el importe neto de venta (sin propinas, R1.4).
    v_prev := coalesce((v_neto_ventas->>(v_cuenta_venta::text))::bigint, 0);
    v_neto_ventas := v_neto_ventas || jsonb_build_object(v_cuenta_venta::text, (v_prev + v_signo * v_prop.importe)::text);

    v_ids := array_append(v_ids, v_prop.id);
  end loop;

  -- Un día sin movimientos listos: si quedaron ítems en revisión, informa 409; si no, no genera asiento.
  if cardinality(v_ids) = 0 then
    if v_omitidas_revision > 0 then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_fudo_requiere_revision',
        message = format('La propuesta de la línea %s requiere revisión antes de confirmar el resumen diario.', v_linea_omitida);
    end if;
    return jsonb_build_object('fecha', p_fecha::text, 'asiento_id', null, 'numero', null, 'propuestas', 0, 'pendientes_revision', 0);
  end if;

  -- Si las anulaciones empatan exactamente con las ventas del día y todo netea a 0, no se genera asiento vacío.
  if not exists (select 1 from jsonb_each_text(v_neto_cobros) where value::bigint <> 0)
     and not exists (select 1 from jsonb_each_text(v_neto_ventas) where value::bigint <> 0) then
    update public.propuestas set descartada = true, motivo_descarte = 'neto_cero_del_dia'
      where id = any(v_ids);
    perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_resumen_ventas_fudo', jsonb_build_object(
      'libro_id', p_libro, 'fecha', p_fecha::text, 'asiento_id', null, 'numero', null,
      'propuestas', cardinality(v_ids), 'descartadas', true, 'motivo_descarte', 'neto_cero_del_dia'));
    return jsonb_build_object('fecha', p_fecha::text, 'asiento_id', null, 'numero', null, 'propuestas', cardinality(v_ids));
  end if;

  insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
  values (p_libro, p_fecha, 'automatico', format('Resumen de ventas Fudo %s', to_char(p_fecha, 'DD/MM/YYYY')),
    auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
  returning * into v_asiento;

  -- Renglones de medios de pago (debe si neto > 0, haber si neto < 0).
  for v_kv in
    select k::uuid as cuenta_id, v::bigint as monto
    from jsonb_each_text(v_neto_cobros) as t(k, v)
    join public.cuentas c on c.id = t.k::uuid
    where t.v::bigint <> 0
    order by c.codigo
  loop
    v_orden := v_orden + 1;
    v_monto := abs(v_kv.monto);
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values (v_asiento.id, v_orden, v_kv.cuenta_id,
      case when v_kv.monto > 0 then v_monto else 0 end,
      case when v_kv.monto < 0 then v_monto else 0 end,
      v_libro.moneda_base);
  end loop;

  -- Renglones de ventas por canal (haber si neto > 0, debe si neto < 0 por anulaciones).
  for v_kv in
    select k::uuid as cuenta_id, v::bigint as monto
    from jsonb_each_text(v_neto_ventas) as t(k, v)
    join public.cuentas c on c.id = t.k::uuid
    where t.v::bigint <> 0
    order by c.codigo
  loop
    v_orden := v_orden + 1;
    v_monto := abs(v_kv.monto);
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values (v_asiento.id, v_orden, v_kv.cuenta_id,
      case when v_kv.monto < 0 then v_monto else 0 end,
      case when v_kv.monto > 0 then v_monto else 0 end,
      v_libro.moneda_base);
  end loop;

  update public.propuestas set asiento_id = v_asiento.id where id = any(v_ids);

  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_resumen_ventas_fudo', jsonb_build_object(
    'libro_id', p_libro, 'fecha', p_fecha::text, 'asiento_id', v_asiento.id,
    'numero', v_asiento.numero, 'propuestas', cardinality(v_ids)));
  return jsonb_build_object('fecha', p_fecha::text, 'asiento_id', v_asiento.id,
    'numero', v_asiento.numero, 'propuestas', cardinality(v_ids), 'pendientes_revision', v_omitidas_revision);
end;
$$;

-- 10. Arqueo de caja con motivo obligatorio (#84 B.6, R1.5).
create function finperz_privado.registrar_arqueo_caja(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_fecha date;
  v_contado bigint;
  v_saldo_libro bigint;
  v_diferencia bigint;
  v_motivo text := nullif(btrim(coalesce(p_datos->>'motivo', '')), '');
  v_cta_caja public.cuentas;
  v_cta_dif public.cuentas;
  v_asiento public.asientos;
  v_arqueo_id uuid;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();

  if coalesce(p_datos->>'fecha', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise sqlstate 'FZ400' using message = 'fecha: indicá la fecha en formato AAAA-MM-DD.';
  end if;
  v_fecha := (p_datos->>'fecha')::date;
  if v_fecha < v_libro.fecha_arranque then
    raise sqlstate 'FZ400' using message = 'La fecha del arqueo no puede ser anterior al inicio del libro.';
  end if;
  perform finperz_privado.exigir_periodo_abierto(p_libro, v_fecha);

  if coalesce(p_datos->>'saldo_contado_centavos', '') !~ '^[0-9]{1,18}$' then
    raise sqlstate 'FZ400' using message = 'saldo_contado_centavos: indicá centavos enteros no negativos.';
  end if;
  v_contado := (p_datos->>'saldo_contado_centavos')::bigint;

  v_cta_caja := finperz_privado.cuenta_por_rol(p_libro, 'caja');
  v_cta_dif := finperz_privado.cuenta_por_rol(p_libro, 'diferencias_caja');
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_cta_caja.id)
     or not finperz_privado.cuenta_para_propuestas(v_libro, v_cta_dif.id) then
    raise sqlstate 'FZ409' using message = 'El libro necesita Caja y Diferencias de caja activas e imputables.';
  end if;

  select coalesce(sum(r.debe - r.haber), 0)::bigint into v_saldo_libro
    from public.renglones r
    join public.asientos a on a.id = r.asiento_id
    where r.cuenta_id = v_cta_caja.id and a.libro_id = p_libro and a.fecha <= v_fecha;

  v_diferencia := v_contado - v_saldo_libro;

  if v_diferencia <> 0 then
    if v_contexto.actor_tipo <> 'persona' then
      raise sqlstate 'FZ403' using
        constraint = 'arqueo_diferencia_solo_persona',
        message = 'Una diferencia de arqueo de caja solo puede registrarla una persona.';
    end if;
    if v_motivo is null or length(v_motivo) > 300 then
      raise sqlstate 'FZ400' using
        constraint = 'arqueo_caja_motivo_obligatorio',
        message = 'motivo: toda diferencia de arqueo de caja exige un motivo (hasta 300 caracteres).';
    end if;
    insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
    values (p_libro, v_fecha, 'manual', format('Arqueo de caja: %s', v_motivo),
      auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
    returning * into v_asiento;
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values
      (v_asiento.id, 1,
        case when v_diferencia < 0 then v_cta_dif.id else v_cta_caja.id end,
        abs(v_diferencia), 0, v_libro.moneda_base),
      (v_asiento.id, 2,
        case when v_diferencia < 0 then v_cta_caja.id else v_cta_dif.id end,
        0, abs(v_diferencia), v_libro.moneda_base);
  end if;

  insert into public.arqueos_caja
    (libro_id, fecha, saldo_libro_centavos, saldo_contado_centavos, diferencia_centavos, motivo, asiento_id, registrado_por)
  values (p_libro, v_fecha, v_saldo_libro, v_contado, v_diferencia, v_motivo, v_asiento.id, auth.uid())
  returning id into v_arqueo_id;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'registrar_arqueo_caja', jsonb_build_object(
    'libro_id', p_libro, 'arqueo_id', v_arqueo_id, 'fecha', v_fecha::text,
    'saldo_libro_centavos', v_saldo_libro::text, 'saldo_contado_centavos', v_contado::text,
    'diferencia_centavos', v_diferencia::text, 'asiento_id', v_asiento.id));

  return jsonb_build_object(
    'id', v_arqueo_id, 'fecha', v_fecha::text,
    'saldo_libro_centavos', v_saldo_libro::text,
    'saldo_contado_centavos', v_contado::text,
    'diferencia_centavos', v_diferencia::text,
    'asiento_id', v_asiento.id, 'numero', v_asiento.numero
  );
end;
$$;

-- 11. Importador acotado de movimientos de Mercado Pago y recálculo de traspasos/propinas (Criterios 1-17 de #7524893837).
create function finperz_privado.importar_movimientos_mp(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_billetera public.billeteras_mp;
  v_cta_propinas public.cuentas;
  v_importacion_id uuid;
  v_huella text := p_datos->>'huella';
  v_nombre text := btrim(coalesce(p_datos->>'nombre_archivo', ''));
  v_fila record;
  v_mov public.movimientos_mp;
  v_mov_id uuid;
  v_alias_norm text[];
  v_tipo_norm text;
  v_contraparte_norm text;
  v_es_recibida_propia boolean;
  v_cruce_fudo boolean;
  v_candidatos uuid[];
  v_otras_sin_reporte boolean;
  v_propuesta_id uuid;
  v_linea integer := 1;
  v_insertadas integer := 0;
  v_propuestas_creadas integer := 0;
  v_traspasos_detectados integer := 0;
  v_pend public.movimientos_mp;
  v_conf public.movimientos_mp;
  v_pend_billetera public.billeteras_mp;
  v_billeteras_libro integer;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();

  select * into v_billetera from public.billeteras_mp
    where id = (p_datos->>'billetera_id')::uuid and libro_id = p_libro;
  if not found then
    raise sqlstate 'FZ400' using message = 'billetera_id: elegí una billetera de Mercado Pago configurada en este libro.';
  end if;
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_billetera.cuenta_disponible_id) then
    raise sqlstate 'FZ409' using message = 'La cuenta disponible de la billetera no está activa ni es imputable.';
  end if;

  v_cta_propinas := finperz_privado.cuenta_por_rol(p_libro, 'propinas');
  if not finperz_privado.cuenta_para_propuestas(v_libro, v_cta_propinas.id) then
    raise sqlstate 'FZ409' using message = 'El libro necesita la cuenta de Propinas a distribuir activa e imputable.';
  end if;

  if jsonb_typeof(p_datos->'filas') is distinct from 'array' or jsonb_array_length(p_datos->'filas') not between 1 and 5000 then
    raise sqlstate 'FZ400' using message = 'El reporte de Mercado Pago tiene que traer entre 1 y 5000 movimientos.';
  end if;

  -- Alias propios normalizados de la billetera (más el nombre del sujeto si no se cargaron alias explícitos).
  select coalesce(array_agg(distinct finperz_privado.normalizar_texto_mp(a)), '{}'::text[]) into v_alias_norm
    from unnest(v_billetera.alias_propios) as a
    where btrim(a) <> '';
  if cardinality(v_alias_norm) = 0 then
    select array[finperz_privado.normalizar_texto_mp(s.nombre)] into v_alias_norm
      from public.sujetos s where s.id = v_libro.sujeto_id;
  end if;

  insert into public.importaciones
    (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
  values (p_libro, 'mercado_pago_movimientos', v_huella, v_nombre, v_billetera.cuenta_disponible_id,
    jsonb_array_length(p_datos->'filas'), auth.uid(), v_contexto.actor_tipo, v_contexto.canal)
  on conflict (libro_id, formato, huella) do nothing
  returning id into v_importacion_id;

  if v_importacion_id is null then
    select id into strict v_importacion_id from public.importaciones
      where libro_id = p_libro and formato = 'mercado_pago_movimientos' and huella = v_huella;
    return jsonb_build_object(
      'id', v_importacion_id, 'insertadas', 0, 'propuestas', 0, 'traspasos', 0, 'repetida', true,
      'aviso', 'Este reporte de Mercado Pago ya se importó. No se duplicó ningún movimiento.'
    );
  end if;

  -- Primera pasada: insertar filas nuevas con unicidad por (libro_id, operacion_mp_id) (G4).
  for v_fila in
    select
      (f->>'fecha')::date as fecha,
      btrim(coalesce(f->>'tipo_transaccion', '')) as tipo_transaccion,
      btrim(coalesce(f->>'operacion_mp_id', '')) as operacion_mp_id,
      nullif(btrim(coalesce(f->>'contraparte', '')), '') as contraparte,
      (f->>'monto_neto_centavos')::bigint as monto_neto_centavos,
      case when f->>'saldo_centavos' is not null then (f->>'saldo_centavos')::bigint else null end as saldo_centavos
    from jsonb_array_elements(p_datos->'filas') as f
  loop
    if v_fila.fecha < v_libro.fecha_arranque then
      raise sqlstate 'FZ400' using message = format('Operación %s: la fecha es anterior al inicio del libro.', v_fila.operacion_mp_id);
    end if;

    insert into public.movimientos_mp (
      libro_id, billetera_mp_id, importacion_id, operacion_mp_id, fecha,
      tipo_transaccion, contraparte, monto_neto_centavos, saldo_centavos, estado_r1
    )
    values (
      p_libro, v_billetera.id, v_importacion_id, v_fila.operacion_mp_id, v_fila.fecha,
      v_fila.tipo_transaccion, v_fila.contraparte, v_fila.monto_neto_centavos, v_fila.saldo_centavos, 'para_r2'
    )
    on conflict (libro_id, operacion_mp_id) do nothing
    returning id into v_mov_id;

    if v_mov_id is not null then
      v_insertadas := v_insertadas + 1;
    end if;
  end loop;

  select count(*) into v_billeteras_libro from public.billeteras_mp where libro_id = p_libro;

  -- Segunda pasada: clasificar filas recién insertadas y recalcular las que estaban esperando_otra_billetera.
  for v_pend in
    select * from public.movimientos_mp
    where libro_id = p_libro
      and (importacion_id = v_importacion_id or estado_r1 = 'esperando_otra_billetera')
    order by fecha, id
    for update
  loop
    select * into strict v_pend_billetera from public.billeteras_mp where id = v_pend.billetera_mp_id;
    select coalesce(array_agg(distinct finperz_privado.normalizar_texto_mp(a)), '{}'::text[]) into v_alias_norm
      from unnest(v_pend_billetera.alias_propios) as a
      where btrim(a) <> '';
    if cardinality(v_alias_norm) = 0 then
      select array[finperz_privado.normalizar_texto_mp(s.nombre)] into v_alias_norm
        from public.sujetos s where s.id = v_libro.sujeto_id;
    end if;

    v_tipo_norm := finperz_privado.normalizar_texto_mp(v_pend.tipo_transaccion);
    v_contraparte_norm := finperz_privado.normalizar_texto_mp(v_pend.contraparte);
    v_es_recibida_propia := v_pend.monto_neto_centavos > 0
      and v_tipo_norm like 'transferencia recibida%'
      and v_contraparte_norm <> ''
      and v_contraparte_norm = any(v_alias_norm);

    -- Si ya fue emparejada como enviada o no es transferencia recibida desde alias propio -> queda para_r2.
    if not v_es_recibida_propia then
      continue;
    end if;

    -- Criterio 9: cruce con pago de Fudo cuyo medio apunte a la cuenta disponible de ESTA billetera (±1 día, mismo importe exacto).
    -- Un medio «Transferencia Banco» que apunta a un banco real nunca anula una propina de MP.
    select exists (
      select 1 from public.propuestas p
      join public.medios_pago mp on mp.id = p.medio_pago_id
      where p.libro_id = p_libro and p.fudo_tipo = 'venta'
        and not p.descartada
        and p.importe = v_pend.monto_neto_centavos
        and abs(p.fecha - v_pend.fecha) <= 1
        and mp.tipo_destino = 'cuenta'
        and mp.cuenta_id = v_pend_billetera.cuenta_disponible_id
        and finperz_privado.normalizar_texto_mp(mp.nombre) like '%transferencia%'
    ) into v_cruce_fudo;

    if v_cruce_fudo then
      update public.movimientos_mp set estado_r1 = 'cruce_venta_fudo' where id = v_pend.id;
      continue;
    end if;

    -- Criterios 1 y 4: buscar transferencia enviada desde OTRA billetera del libro, mismo importe exacto, ±1 día, sin par.
    select coalesce(array_agg(m.id order by m.fecha, m.id), '{}'::uuid[]) into v_candidatos
      from public.movimientos_mp m
      where m.libro_id = p_libro
        and m.billetera_mp_id <> v_pend.billetera_mp_id
        and m.par_traspaso_id is null
        and m.monto_neto_centavos = -v_pend.monto_neto_centavos
        and abs(m.fecha - v_pend.fecha) <= 1
        and finperz_privado.normalizar_texto_mp(m.tipo_transaccion) like 'transferencia enviada%';

    if cardinality(v_candidatos) = 1 then
      update public.movimientos_mp set estado_r1 = 'traspaso_detectado', par_traspaso_id = v_candidatos[1]
        where id = v_pend.id;
      update public.movimientos_mp set estado_r1 = 'traspaso_detectado', par_traspaso_id = v_pend.id
        where id = v_candidatos[1];
      v_traspasos_detectados := v_traspasos_detectados + 1;
      continue;
    elsif cardinality(v_candidatos) > 1 then
      -- Más de un candidato: revisión sin sugerencia (numerando en la importación destino para evitar 23505).
      select coalesce(max(linea), 1) + 1 into v_linea from public.propuestas where importacion_id = v_pend.importacion_id;
      insert into public.propuestas (
        libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
        cuenta_origen_id, contrapartida_id, fudo_tipo, requiere_ia, fudo_detalle
      )
      values (
        p_libro, v_pend.importacion_id, v_linea, v_pend.fecha,
        format('MP %s: %s (posible traspaso ambiguo)', v_pend.operacion_mp_id, v_pend.tipo_transaccion),
        'entrada', v_pend.monto_neto_centavos,
        v_pend_billetera.cuenta_disponible_id, null, 'propina_mp', true,
        jsonb_build_object('movimiento_mp_id', v_pend.id, 'operacion_mp_id', v_pend.operacion_mp_id)
      )
      returning id into v_propuesta_id;
      update public.movimientos_mp set estado_r1 = 'revision_traspaso', propuesta_id = v_propuesta_id
        where id = v_pend.id;
      v_propuestas_creadas := v_propuestas_creadas + 1;
      continue;
    end if;

    -- Criterio 3: si hay otra billetera del libro que todavía no importó movimientos en ±1 día, queda esperando_otra_billetera.
    if v_billeteras_libro > 1 then
      select exists (
        select 1 from public.billeteras_mp otra
        where otra.libro_id = p_libro and otra.id <> v_pend.billetera_mp_id
          and not exists (
            select 1 from public.movimientos_mp m
            where m.libro_id = p_libro and m.billetera_mp_id = otra.id
              and abs(m.fecha - v_pend.fecha) <= 1
          )
      ) into v_otras_sin_reporte;
      if v_otras_sin_reporte then
        update public.movimientos_mp set estado_r1 = 'esperando_otra_billetera' where id = v_pend.id;
        continue;
      end if;
    end if;

    -- Sin cruce con traspaso ni Fudo y con reportes completos -> sugerencia de propina (2.1.06.01, rol propinas).
    if v_pend.propuesta_id is null then
      select coalesce(max(linea), 1) + 1 into v_linea from public.propuestas where importacion_id = v_pend.importacion_id;
      insert into public.propuestas (
        libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
        cuenta_origen_id, contrapartida_id, fudo_tipo, fudo_detalle
      )
      values (
        p_libro, v_pend.importacion_id, v_linea, v_pend.fecha,
        format('Propina MP · %s', v_pend.tipo_transaccion),
        'entrada', v_pend.monto_neto_centavos,
        v_pend_billetera.cuenta_disponible_id, v_cta_propinas.id, 'propina_mp',
        jsonb_build_object('movimiento_mp_id', v_pend.id, 'operacion_mp_id', v_pend.operacion_mp_id, 'billetera_id', v_pend.billetera_mp_id)
      )
      returning id into v_propuesta_id;
      update public.movimientos_mp set estado_r1 = 'propina_sugerida', propuesta_id = v_propuesta_id
        where id = v_pend.id;
      v_propuestas_creadas := v_propuestas_creadas + 1;
    end if;
  end loop;

  -- Aviso retroactivo (criterio 2/nota): si entró una transferencia enviada que cruza con una propina ya confirmada, solo avisar (corregir con reversa, G1).
  for v_conf in
    select m.* from public.movimientos_mp m
    where m.libro_id = p_libro and m.estado_r1 = 'confirmada_propina'
      and m.billetera_mp_id <> v_billetera.id
      and m.aviso is null
      and exists (
        select 1 from public.movimientos_mp env
        where env.libro_id = p_libro and env.importacion_id = v_importacion_id
          and env.billetera_mp_id = v_billetera.id
          and env.par_traspaso_id is null
          and env.monto_neto_centavos = -m.monto_neto_centavos
          and abs(env.fecha - m.fecha) <= 1
          and finperz_privado.normalizar_texto_mp(env.tipo_transaccion) like 'transferencia enviada%'
      )
  loop
    update public.movimientos_mp
      set aviso = 'Coincide con una transferencia enviada en otra billetera: si era un traspaso, corregí la propina con una reversa.'
      where id = v_conf.id;
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'importar_movimientos_mp', jsonb_build_object(
    'libro_id', p_libro, 'billetera_id', v_billetera.id, 'importacion_id', v_importacion_id,
    'insertadas', v_insertadas, 'propuestas', v_propuestas_creadas, 'traspasos', v_traspasos_detectados));

  return jsonb_build_object(
    'id', v_importacion_id, 'insertadas', v_insertadas,
    'propuestas', v_propuestas_creadas, 'traspasos', v_traspasos_detectados, 'repetida', false
  );
end;
$$;

-- 12. Descartar propuesta de propina MP («no es propina», criterio 17).
create function finperz_privado.descartar_propina_mp(p_libro uuid, p_propuesta uuid)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_prop public.propuestas;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);

  select * into v_prop from public.propuestas where id = p_propuesta and libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  if v_prop.fudo_tipo is distinct from 'propina_mp' then
    raise sqlstate 'FZ400' using message = 'Solo se puede marcar «no es propina» sobre una propuesta de movimientos de Mercado Pago.';
  end if;
  if v_prop.asiento_id is not null then
    raise sqlstate 'FZ409' using message = 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.';
  end if;

  update public.propuestas set descartada = true, motivo_descarte = 'no_es_propina'
    where id = p_propuesta;
  update public.movimientos_mp set estado_r1 = 'descartada_r2'
    where libro_id = p_libro and propuesta_id = p_propuesta;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'descartar_propina_mp', jsonb_build_object(
    'libro_id', p_libro, 'propuesta_id', p_propuesta));
  return jsonb_build_object('id', p_propuesta, 'descartada', true, 'estado_r1', 'descartada_r2');
end;
$$;

-- 12b. Resolver una venta «Eliminada» o «Anulada» sin cancelar en Fudo (B-e).
-- Solo una persona puede resolverla (42501 para la IA). Dos salidas: «no_fue_venta» y «si_fue_venta».
create function finperz_privado.resolver_venta_fudo(
  p_libro uuid,
  p_propuesta uuid,
  p_decision text,
  p_motivo text default null
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_prop public.propuestas;
  v_medio public.medios_pago;
  v_estado_origen text;
  v_cta_publicidad public.cuentas;
  v_cta_cmv public.cuentas;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_detalle_extra jsonb;
begin
  if p_decision not in ('no_fue_venta', 'si_fue_venta') then
    raise sqlstate 'FZ400' using message = 'decision: elegí "no_fue_venta" o "si_fue_venta".';
  end if;

  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();
  if v_contexto.actor_tipo <> 'persona' then
    raise insufficient_privilege using
      constraint = 'resolver_venta_fudo_solo_persona',
      message = 'Solo una persona puede resolver una venta eliminada o anulada de Fudo.';
  end if;

  select * into v_prop from public.propuestas
    where id = p_propuesta and libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  if v_prop.asiento_id is not null then
    raise sqlstate 'FZ409' using message = 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.';
  end if;
  if v_prop.descartada then
    raise sqlstate 'FZ409' using message = 'La propuesta ya fue descartada.';
  end if;
  v_estado_origen := nullif(btrim(coalesce(v_prop.fudo_detalle->>'estado_origen', '')), '');
  if v_prop.fudo_tipo not in ('venta', 'anulacion')
     or not v_prop.requiere_ia
     or v_estado_origen is null
     or lower(v_estado_origen) = 'cerrada' then
    raise sqlstate 'FZ409' using
      constraint = 'propuestas_fudo_sin_revision_estado',
      message = 'Esta propuesta no está pendiente de revisión por estado eliminado o anulado de Fudo.';
  end if;

  if v_prop.medio_pago_id is not null then
    select * into v_medio from public.medios_pago where id = v_prop.medio_pago_id;
  end if;
  -- Una anulación con medio de consumo interno tiene una sola salida: descartar_anulacion_consumo_interno.
  if v_medio.id is not null and v_medio.tipo_destino = 'consumo_interno'
     and v_prop.fudo_tipo = 'anulacion' then
    raise sqlstate 'FZ409' using
      constraint = 'consumo_interno_anulacion_en_revision',
      message = 'Una anulación de consumo interno se resuelve únicamente con descartar_anulacion_consumo_interno.';
  end if;
  v_detalle_extra := jsonb_build_object('resolucion_venta_fudo', p_decision)
    || case when v_motivo is not null then jsonb_build_object('motivo_resolucion', v_motivo) else '{}'::jsonb end;

  if p_decision = 'no_fue_venta' then
    update public.propuestas
      set descartada = true,
          motivo_descarte = 'fudo_estado_no_venta',
          requiere_ia = false,
          fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || v_detalle_extra,
          corregida_por = auth.uid(),
          corregida_en = now()
      where id = p_propuesta;

    perform finperz_privado.auditar(v_libro.sujeto_id, 'resolver_venta_fudo', jsonb_build_object(
      'libro_id', p_libro,
      'propuesta_id', p_propuesta,
      'venta_id', v_prop.fudo_venta_id,
      'estado_origen', v_estado_origen,
      'medio_pago', v_medio.nombre,
      'importe', v_prop.importe::text,
      'decision', 'no_fue_venta',
      'motivo_descarte', 'fudo_estado_no_venta',
      'motivo', v_motivo));

    return jsonb_build_object(
      'id', p_propuesta,
      'decision', 'no_fue_venta',
      'descartada', true,
      'motivo_descarte', 'fudo_estado_no_venta',
      'motivo', v_motivo);
  else
    -- Si el medio es consumo_interno: una entrada pasa a consumo_interno (esperando costo).
    if v_medio.id is not null and v_medio.tipo_destino = 'consumo_interno' then
      v_cta_publicidad := finperz_privado.cuenta_por_rol(p_libro, 'publicidad');
      v_cta_cmv := finperz_privado.cuenta_por_rol(p_libro, 'cmv');
      update public.propuestas
        set fudo_tipo = 'consumo_interno',
            cuenta_origen_id = coalesce(v_cta_cmv.id, cuenta_origen_id),
            contrapartida_id = v_cta_publicidad.id,
            requiere_ia = true,
            fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || v_detalle_extra,
            corregida_por = auth.uid(),
            corregida_en = now()
        where id = p_propuesta;

      perform finperz_privado.auditar(v_libro.sujeto_id, 'resolver_venta_fudo', jsonb_build_object(
        'libro_id', p_libro,
        'propuesta_id', p_propuesta,
        'venta_id', v_prop.fudo_venta_id,
        'estado_origen', v_estado_origen,
        'medio_pago', v_medio.nombre,
        'importe', v_prop.importe::text,
        'decision', 'si_fue_venta',
        'fudo_tipo', 'consumo_interno',
        'motivo', v_motivo));

      return jsonb_build_object(
        'id', p_propuesta,
        'decision', 'si_fue_venta',
        'descartada', false,
        'fudo_tipo', 'consumo_interno',
        'requiere_ia', true,
        'motivo', v_motivo);
    end if;

    update public.propuestas
      set requiere_ia = false,
          fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || v_detalle_extra,
          corregida_por = auth.uid(),
          corregida_en = now()
      where id = p_propuesta;

    perform finperz_privado.auditar(v_libro.sujeto_id, 'resolver_venta_fudo', jsonb_build_object(
      'libro_id', p_libro,
      'propuesta_id', p_propuesta,
      'venta_id', v_prop.fudo_venta_id,
      'estado_origen', v_estado_origen,
      'medio_pago', v_medio.nombre,
      'importe', v_prop.importe::text,
      'decision', 'si_fue_venta',
      'motivo', v_motivo));

    return jsonb_build_object(
      'id', p_propuesta,
      'decision', 'si_fue_venta',
      'descartada', false,
      'requiere_ia', false,
      'motivo', v_motivo);
  end if;
end;
$$;

-- 12c. Descartar una anulación (pago negativo) o una entrada no asentada de consumo interno (B-f, B-j, B-k y B-o).
-- Solo una persona puede descartarla (42501 para la IA), auditada en G7, con motivo_descarte = 'anulacion_consumo_interno'.
-- Regla unificada para la misma fudo_venta_id y mismo medio (bloqueando las filas de la venta antes de calcular):
--   disponible = Σ anulaciones descartadas ('anulacion_consumo_interno') − Σ entradas consumo_interno ya descartadas ('anulacion_consumo_interno').
-- - Descarte manual de una entrada consumo_interno: permitido solo si importe_entrada <= disponible; si no, FZ409.
-- - Descarte automático al descartar una anulación (B-k): si disponible >= Σ entradas no descartadas, descarta las no asentadas y avisa por las ya asentadas.
create function finperz_privado.descartar_anulacion_consumo_interno(
  p_libro uuid,
  p_propuesta uuid,
  p_motivo text default null
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_prop public.propuestas;
  v_medio public.medios_pago;
  v_entrada public.propuestas;
  v_motivo text := nullif(btrim(coalesce(p_motivo, '')), '');
  v_detalle_extra jsonb;
  v_total_entradas bigint := 0;
  v_total_anulaciones bigint := 0;
  v_total_entradas_descartadas bigint := 0;
  v_disponible_manual bigint := 0;
  v_disponible_auto bigint := 0;
  v_entrada_ids uuid[] := '{}'::uuid[];
  v_entradas_descartadas jsonb := '[]'::jsonb;
  v_asientos_revertir jsonb := '[]'::jsonb;
  v_aviso text := null;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  select * into v_contexto from finperz_privado.contexto_actor();
  if v_contexto.actor_tipo <> 'persona' then
    raise insufficient_privilege using
      constraint = 'descartar_anulacion_consumo_interno_solo_persona',
      message = 'Solo una persona puede descartar una anulación de consumo interno.';
  end if;

  select * into v_prop from public.propuestas
    where id = p_propuesta and libro_id = p_libro for update;
  if not found then raise no_data_found; end if;
  if v_prop.asiento_id is not null then
    raise sqlstate 'FZ409' using message = 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.';
  end if;
  if v_prop.descartada then
    raise sqlstate 'FZ409' using message = 'La propuesta ya fue descartada.';
  end if;
  if v_prop.medio_pago_id is not null then
    select * into v_medio from public.medios_pago where id = v_prop.medio_pago_id;
  end if;
  if v_medio.id is null
     or v_medio.tipo_destino <> 'consumo_interno'
     or v_prop.fudo_tipo not in ('anulacion', 'consumo_interno') then
    raise sqlstate 'FZ409' using
      constraint = 'propuestas_sin_anulacion_consumo_interno',
      message = 'Esta propuesta no es una anulación de consumo interno pendiente de descarte.';
  end if;

  -- Bloquear las filas de la venta antes de calcular disponible en ambos caminos (manual y automático).
  if v_prop.fudo_venta_id is not null then
    perform 1 from public.propuestas
      where libro_id = p_libro
        and fudo_venta_id = v_prop.fudo_venta_id
      for update;
  end if;

  if v_prop.fudo_tipo = 'consumo_interno' then
    if v_prop.fudo_venta_id is null then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_sin_anulacion_consumo_interno',
        message = 'Esta propuesta no es una anulación de consumo interno pendiente de descarte.';
    end if;

    select coalesce(sum(importe), 0) into v_total_anulaciones
      from public.propuestas
      where libro_id = p_libro
        and fudo_venta_id = v_prop.fudo_venta_id
        and medio_pago_id = v_prop.medio_pago_id
        and fudo_tipo = 'anulacion'
        and motivo_descarte = 'anulacion_consumo_interno';

    if v_total_anulaciones = 0 then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_sin_anulacion_consumo_interno',
        message = 'Esta propuesta no es una anulación de consumo interno pendiente de descarte.';
    end if;

    select coalesce(sum(importe), 0) into v_total_entradas_descartadas
      from public.propuestas
      where libro_id = p_libro
        and fudo_venta_id = v_prop.fudo_venta_id
        and medio_pago_id = v_prop.medio_pago_id
        and fudo_tipo = 'consumo_interno'
        and motivo_descarte = 'anulacion_consumo_interno';

    v_disponible_manual := v_total_anulaciones - v_total_entradas_descartadas;
    if v_prop.importe > v_disponible_manual then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_anulacion_consumo_interno_parcial',
        message = 'La anulación es parcial: cargá el costo de lo que sí se consumió.';
    end if;
  end if;

  v_detalle_extra := jsonb_build_object('resolucion_anulacion_consumo_interno', 'descartada')
    || case when v_motivo is not null then jsonb_build_object('motivo_resolucion', v_motivo) else '{}'::jsonb end;

  update public.propuestas
    set descartada = true,
        motivo_descarte = 'anulacion_consumo_interno',
        requiere_ia = false,
        fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || v_detalle_extra,
        corregida_por = auth.uid(),
        corregida_en = now()
    where id = p_propuesta;

  if v_prop.fudo_tipo = 'anulacion' and v_prop.fudo_venta_id is not null then
    select coalesce(sum(importe), 0), coalesce(array_agg(id order by linea, id), '{}'::uuid[])
      into v_total_entradas, v_entrada_ids
      from public.propuestas
      where libro_id = p_libro
        and fudo_venta_id = v_prop.fudo_venta_id
        and medio_pago_id = v_prop.medio_pago_id
        and fudo_tipo = 'consumo_interno'
        and not descartada;

    select coalesce(sum(importe), 0) into v_total_anulaciones
      from public.propuestas
      where libro_id = p_libro
        and fudo_venta_id = v_prop.fudo_venta_id
        and medio_pago_id = v_prop.medio_pago_id
        and fudo_tipo = 'anulacion'
        and motivo_descarte = 'anulacion_consumo_interno';

    select coalesce(sum(importe), 0) into v_total_entradas_descartadas
      from public.propuestas
      where libro_id = p_libro
        and fudo_venta_id = v_prop.fudo_venta_id
        and medio_pago_id = v_prop.medio_pago_id
        and fudo_tipo = 'consumo_interno'
        and motivo_descarte = 'anulacion_consumo_interno';

    v_disponible_auto := v_total_anulaciones - v_total_entradas_descartadas;
    if v_disponible_auto >= v_total_entradas then
      for v_entrada in
        select * from public.propuestas
        where id = any(v_entrada_ids)
        order by linea, id
      loop
        if v_entrada.asiento_id is null then
          update public.propuestas
            set descartada = true,
                motivo_descarte = 'anulacion_consumo_interno',
                requiere_ia = false,
                fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || v_detalle_extra,
                corregida_por = auth.uid(),
                corregida_en = now()
            where id = v_entrada.id;
          v_entradas_descartadas := v_entradas_descartadas || jsonb_build_array(v_entrada.id);
        else
          v_asientos_revertir := v_asientos_revertir || jsonb_build_array(v_entrada.asiento_id);
        end if;
      end loop;
    end if;
  end if;

  if jsonb_array_length(v_asientos_revertir) > 0 then
    v_aviso := 'La entrada de consumo interno asociada ya está asentada. Revertí su asiento para anular el gasto.';
  end if;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'descartar_anulacion_consumo_interno', jsonb_build_object(
    'libro_id', p_libro,
    'propuesta_id', p_propuesta,
    'venta_id', v_prop.fudo_venta_id,
    'medio_pago', v_medio.nombre,
    'importe', v_prop.importe::text,
    'motivo_descarte', 'anulacion_consumo_interno',
    'entradas_descartadas', v_entradas_descartadas,
    'asientos_a_revertir', v_asientos_revertir,
    'aviso', v_aviso,
    'motivo', v_motivo));

  return jsonb_build_object(
    'id', p_propuesta,
    'descartada', true,
    'motivo_descarte', 'anulacion_consumo_interno',
    'entradas_descartadas', v_entradas_descartadas,
    'asientos_a_revertir', v_asientos_revertir,
    'aviso', v_aviso,
    'motivo', v_motivo);
end;
$$;

-- 13. Actualizar corregir_propuesta: bloquear cuenta distinta de propinas en propina_mp (criterio 17),
-- permitir asignar cliente_cuenta_id en ventas a cuenta corriente y costo_centavos en consumo_interno.
drop function if exists finperz_privado.corregir_propuesta(uuid, uuid, text);
create or replace function finperz_privado.corregir_propuesta(
  p_propuesta uuid,
  p_cuenta uuid,
  p_patron text,
  p_cliente_cuenta uuid default null,
  p_costo_centavos bigint default null,
  p_aprobar_revision_propina boolean default false
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_propuesta public.propuestas;
  v_libro public.libros;
  v_contexto record;
  v_cta_propinas public.cuentas;
  v_cta_publicidad public.cuentas;
  v_cta_cmv public.cuentas;
  v_regla uuid;
  v_patron text := lower(btrim(p_patron));
begin
  select p.* into v_propuesta from public.propuestas p
    where p.id = p_propuesta and exists (
      select 1 from public.libros l where l.id = p.libro_id and public.tiene_permiso(l.sujeto_id, 'ver')
    ) for update;
  if not found then raise no_data_found; end if;
  select * into strict v_libro from public.libros where id = v_propuesta.libro_id;
  select * into v_contexto from finperz_privado.contexto_actor();
  perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
  if v_propuesta.asiento_id is not null then
    raise sqlstate 'FZ409' using message = 'La propuesta ya está confirmada. Para corregirla, revertí su asiento.';
  end if;

  if coalesce(p_aprobar_revision_propina, false) then
    if v_contexto.actor_tipo <> 'persona' then
      raise sqlstate '42501' using
        constraint = 'propuestas_fudo_propina_solo_persona',
        message = 'Solo una persona puede resolver una venta con propina en Fudo.';
    end if;
    if v_propuesta.fudo_tipo not in ('venta', 'anulacion') or coalesce(v_propuesta.fudo_propina, 0) <= 0 then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_fudo_propina_sin_revision',
        message = 'Esta propuesta no tiene una propina de Fudo pendiente de revisión.';
    end if;
    update public.propuestas
      set fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || jsonb_build_object('propina_fudo_revisada', true),
          corregida_por = auth.uid(),
          corregida_en = now()
      where id = p_propuesta;
    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
      'propuesta_id', p_propuesta,
      'aprobar_revision_propina', true,
      'fudo_propina', v_propuesta.fudo_propina::text));
    return jsonb_build_object(
      'id', p_propuesta,
      'propina_fudo_revisada', true,
      'fudo_propina', v_propuesta.fudo_propina::text);
  end if;

  if p_cliente_cuenta is not null then
    if v_propuesta.fudo_tipo not in ('venta', 'anulacion')
       or v_propuesta.medio_pago_id is null
       or not exists (
         select 1 from public.medios_pago mp
         where mp.id = v_propuesta.medio_pago_id and mp.tipo_destino = 'cuenta_corriente_clientes'
       ) then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_cliente_solo_cuenta_corriente',
        message = 'Solo se puede asignar una subcuenta de cliente a ventas en cuenta corriente.';
    end if;
    if not exists (
      select 1 from public.cuentas c
      where c.id = p_cliente_cuenta and c.libro_id = v_libro.id
        and c.tipo_cuenta = 'cc_clientes' and c.activa and c.imputable and c.moneda = v_libro.moneda_base
    ) then
      raise sqlstate 'FZ400' using message = 'Elegí una cuenta corriente de cliente activa e imputable de este libro.';
    end if;
    update public.propuestas set cliente_cuenta_id = p_cliente_cuenta, cuenta_origen_id = p_cliente_cuenta,
      corregida_por = auth.uid(), corregida_en = now()
      where id = p_propuesta;
    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
      'propuesta_id', p_propuesta, 'cliente_cuenta_id', p_cliente_cuenta));
    return jsonb_build_object('id', p_propuesta, 'cliente_cuenta_id', p_cliente_cuenta);
  end if;

  if p_costo_centavos is not null and v_propuesta.fudo_tipo = 'consumo_interno' then
    if p_costo_centavos <= 0 then
      raise sqlstate 'FZ400' using message = 'El costo del consumo interno tiene que ser mayor que cero.';
    end if;
    v_cta_publicidad := finperz_privado.cuenta_por_rol(v_libro.id, 'publicidad');
    v_cta_cmv := finperz_privado.cuenta_por_rol(v_libro.id, 'cmv');
    update public.propuestas
      set fudo_detalle = coalesce(fudo_detalle, '{}'::jsonb) || jsonb_build_object('costo_centavos', p_costo_centavos::text),
          cuenta_origen_id = v_cta_cmv.id,
          contrapartida_id = v_cta_publicidad.id,
          corregida_por = auth.uid(), corregida_en = now()
      where id = p_propuesta;
    perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
      'propuesta_id', p_propuesta, 'costo_centavos', p_costo_centavos::text));
    return jsonb_build_object('id', p_propuesta, 'costo_centavos', p_costo_centavos::text);
  end if;

  -- Criterio 17: en R1 una propuesta de movimientos MP solo admite la cuenta de propinas.
  if v_propuesta.fudo_tipo = 'propina_mp' then
    v_cta_propinas := finperz_privado.cuenta_por_rol(v_libro.id, 'propinas');
    if p_cuenta is distinct from v_cta_propinas.id then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_mp_solo_propina_r1',
        message = 'En R1 los movimientos de Mercado Pago solo pueden confirmarse como propina o marcarse como «no es propina».';
    end if;
  end if;

  if not finperz_privado.cuenta_para_propuestas(v_libro, p_cuenta) then
    raise sqlstate 'FZ400' using message = 'La cuenta tiene que ser imputable, activa y en pesos en este libro.';
  end if;
  if v_patron is not null and position(v_patron in lower(v_propuesta.concepto)) = 0 then
    raise sqlstate 'FZ400' using message = 'La regla tiene que aparecer en el concepto de la propuesta.';
  end if;

  update public.propuestas set contrapartida_id = p_cuenta, regla_id = null, corregida_por = auth.uid(), corregida_en = now()
    where id = p_propuesta;
  if v_patron is not null then
    update public.reglas set activa = false where libro_id = v_libro.id and patron = v_patron and activa;
    insert into public.reglas (libro_id, patron, contrapartida_id, aprobada_por)
    values (v_libro.id, v_patron, p_cuenta, auth.uid()) returning id into v_regla;
  end if;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'corregir_propuesta', jsonb_build_object(
    'propuesta_id', p_propuesta, 'contrapartida_id', p_cuenta, 'regla_id', v_regla, 'patron', v_patron));
  return jsonb_build_object('id', p_propuesta, 'regla_id', v_regla);
end;
$$;

-- 14. Actualizar confirmar_propuestas:
--   - propina_mp: IA siempre 403 (criterio 12), solo cuenta rol propinas (FZ409 criterio 17), actualiza movimientos_mp.
--   - consumo_interno: registra Debe publicidad / Haber cmv al costo; sin costo rechaza con FZ409.
--   - descartada: rechaza con FZ409.
create or replace function finperz_privado.confirmar_propuestas(p_libro uuid, p_ids jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_ids uuid[];
  v_propuesta public.propuestas;
  v_medio public.medios_pago;
  v_cta_propinas public.cuentas;
  v_cta_publicidad public.cuentas;
  v_cta_cmv public.cuentas;
  v_asiento public.asientos;
  v_aprobador uuid;
  v_costo_interno bigint;
  v_resultado jsonb := '[]';
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  select * into v_contexto from finperz_privado.contexto_actor();
  if jsonb_typeof(p_ids) is distinct from 'array' or jsonb_array_length(p_ids) not between 1 and 500 then
    raise sqlstate 'FZ400' using message = 'Elegí entre 1 y 500 propuestas.';
  end if;
  v_ids := array(select distinct (valor #>> '{}')::uuid from jsonb_array_elements(p_ids) as valor);
  perform 1 from public.propuestas where libro_id = p_libro and id = any(v_ids) order by id for update;
  if (select count(*) from public.propuestas where libro_id = p_libro and id = any(v_ids)) <> cardinality(v_ids) then
    raise no_data_found;
  end if;

  v_cta_propinas := finperz_privado.cuenta_por_rol(p_libro, 'propinas');
  v_cta_publicidad := finperz_privado.cuenta_por_rol(p_libro, 'publicidad');
  v_cta_cmv := finperz_privado.cuenta_por_rol(p_libro, 'cmv');

  for v_propuesta in
    select * from public.propuestas where id = any(v_ids) order by fecha, importacion_id, linea
  loop
    if v_propuesta.asiento_id is not null then
      raise sqlstate 'FZ409' using message = format('La propuesta de la línea %s ya está confirmada.', v_propuesta.linea);
    end if;
    if v_propuesta.descartada then
      raise sqlstate 'FZ409' using message = format('La propuesta de la línea %s está descartada.', v_propuesta.linea);
    end if;

    -- Criterio 12: la IA nunca puede confirmar una propina de Mercado Pago, aunque tenga llave y regla aprobada.
    if v_propuesta.fudo_tipo = 'propina_mp' then
      if v_contexto.actor_tipo <> 'persona' then
        raise insufficient_privilege using
          constraint = 'propina_mp_solo_persona',
          message = 'Las propinas de Mercado Pago solo las confirma una persona.';
      end if;
      -- Criterio 17: solo puede confirmarse contra la cuenta de Propinas a distribuir (rol propinas).
      if v_propuesta.contrapartida_id is distinct from v_cta_propinas.id then
        raise sqlstate 'FZ409' using
          constraint = 'propuestas_mp_solo_propina_r1',
          message = 'En R1 los movimientos de Mercado Pago solo pueden confirmarse como propina (Propinas a distribuir).';
      end if;
    end if;

    perform finperz_privado.exigir_confirmacion(v_propuesta);

    if v_propuesta.medio_pago_id is not null then
      select * into v_medio from public.medios_pago where id = v_propuesta.medio_pago_id;
      if v_medio.estado = 'pendiente' then
        raise sqlstate 'FZ409' using
          constraint = 'propuestas_medio_pago_asignado',
          message = format('La propuesta de la línea %s usa el medio de pago "%s", que todavía está pendiente de asignar. Asignalo en Medios de pago antes de confirmar.',
            v_propuesta.linea, v_medio.nombre);
      end if;
      if v_medio.tipo_destino = 'cuenta_corriente_clientes' then
        raise sqlstate 'FZ409' using
          constraint = 'propuestas_cuenta_corriente_pendiente',
          message = format('La propuesta de la línea %s usa "%s" (cuenta corriente de clientes), que espera subcuenta por persona y no puede confirmarse contra Caja.',
            v_propuesta.linea, v_medio.nombre);
      end if;
    end if;

    if v_propuesta.fudo_tipo in ('venta', 'anulacion') then
      raise sqlstate 'FZ409' using
        constraint = 'propuestas_fudo_ventas_resumen_diario',
        message = format('La propuesta de la línea %s es una venta o anulación de Fudo: confirmala mediante el asiento resumen del día (confirmar_resumen_ventas_fudo).',
          v_propuesta.linea);
    end if;

    if v_propuesta.fudo_tipo = 'consumo_interno' then
      if v_propuesta.sentido = 'salida' then
        raise sqlstate 'FZ409' using
          constraint = 'consumo_interno_anulacion_en_revision',
          message = format('La anulación de consumo interno (línea %s) requiere revisión y no puede asentarse como gasto de publicidad.', v_propuesta.linea);
      end if;
      v_costo_interno := case when coalesce(v_propuesta.fudo_detalle->>'costo_centavos', '') ~ '^[0-9]{1,18}$'
        then (v_propuesta.fudo_detalle->>'costo_centavos')::bigint else 0 end;
      if v_costo_interno <= 0 then
        raise sqlstate 'FZ409' using
          constraint = 'consumo_interno_sin_costo',
          message = format('La propuesta de consumo interno (línea %s) no tiene costo cargado. Cargá el costo antes de confirmar.', v_propuesta.linea);
      end if;
      if not finperz_privado.cuenta_para_propuestas(v_libro, v_cta_publicidad.id)
         or not finperz_privado.cuenta_para_propuestas(v_libro, v_cta_cmv.id) then
        raise sqlstate 'FZ409' using message = 'El libro necesita Publicidad y promociones y CMV activas e imputables.';
      end if;
      insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal)
      values (p_libro, v_propuesta.fecha, 'automatico', v_propuesta.concepto, auth.uid(),
        v_contexto.actor_tipo, v_contexto.canal)
      returning * into v_asiento;
      insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
      values
        (v_asiento.id, 1, v_cta_publicidad.id, v_costo_interno, 0, v_libro.moneda_base),
        (v_asiento.id, 2, v_cta_cmv.id, 0, v_costo_interno, v_libro.moneda_base);
      update public.propuestas set asiento_id = v_asiento.id where id = v_propuesta.id;
      v_resultado := v_resultado || jsonb_build_array(jsonb_build_object(
        'propuesta_id', v_propuesta.id, 'asiento_id', v_asiento.id, 'numero', v_asiento.numero));
      continue;
    end if;

    if v_propuesta.contrapartida_id is null then
      raise sqlstate 'FZ400' using message = format('La propuesta de la línea %s no tiene cuenta. Corregila antes de confirmar.',
        v_propuesta.linea);
    end if;
    v_aprobador := case when v_contexto.actor_tipo = 'ia'
      then (select aprobada_por from public.reglas where id = v_propuesta.regla_id) end;

    insert into public.asientos (libro_id, fecha, tipo, motivo, registrado_por, actor_tipo, canal, aprobado_por)
    values (p_libro, v_propuesta.fecha, 'automatico', v_propuesta.concepto, auth.uid(),
      v_contexto.actor_tipo, v_contexto.canal, v_aprobador)
    returning * into v_asiento;
    insert into public.renglones (asiento_id, orden, cuenta_id, debe, haber, moneda)
    values
      (v_asiento.id, 1, case when v_propuesta.sentido = 'entrada' then v_propuesta.cuenta_origen_id else v_propuesta.contrapartida_id end,
        v_propuesta.importe, 0, v_libro.moneda_base),
      (v_asiento.id, 2, case when v_propuesta.sentido = 'entrada' then v_propuesta.contrapartida_id else v_propuesta.cuenta_origen_id end,
        0, v_propuesta.importe, v_libro.moneda_base);
    update public.propuestas set asiento_id = v_asiento.id where id = v_propuesta.id;
    if v_propuesta.fudo_tipo = 'propina_mp' then
      update public.movimientos_mp set estado_r1 = 'confirmada_propina'
        where libro_id = p_libro and propuesta_id = v_propuesta.id;
    end if;
    v_resultado := v_resultado || jsonb_build_array(jsonb_build_object(
      'propuesta_id', v_propuesta.id, 'asiento_id', v_asiento.id, 'numero', v_asiento.numero));
  end loop;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'confirmar_propuestas', jsonb_build_object(
    'libro_id', p_libro, 'asientos', v_resultado));
  return jsonb_build_object('asientos', v_resultado);
end;
$$;

-- 15. Actualizar consultar_pendientes_cierre: las propuestas descartadas (ej. «no es propina») no cuentan como pendientes (criterio 15).
create or replace function public.consultar_pendientes_cierre(p_libro uuid, p_mes date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_libro public.libros;
  v_periodo public.periodos;
  v_anterior date;
  v_faltantes text[] := '{}';
  v_propuestas bigint;
begin
  select * into v_libro from public.libros where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;
  if p_mes is null or extract(day from p_mes) <> 1 then raise invalid_parameter_value; end if;
  if p_mes < date_trunc('month', v_libro.fecha_arranque::timestamp)::date then
    raise sqlstate 'FZ400' using message = 'El período es anterior al inicio del libro.';
  end if;
  select * into v_periodo from public.periodos where libro_id = p_libro and mes = p_mes;
  v_anterior := finperz_privado.primer_mes_anterior_pendiente(p_libro, v_libro.fecha_arranque, p_mes);
  select count(*) into v_propuestas from public.propuestas where libro_id = p_libro
    and fecha >= p_mes and fecha < p_mes + interval '1 month'
    and asiento_id is null and not descartada;

  if v_periodo.aprobado_por is null then
    if v_anterior is not null then v_faltantes := array_append(v_faltantes, 'cerrar_periodo_anterior'); end if;
    if v_periodo.id is null then
      v_faltantes := array_append(v_faltantes, 'preparar_control');
    elsif v_periodo.resultado_control = 'advertencia' then
      v_faltantes := array_append(v_faltantes, 'aceptar_diferencia');
    end if;
    v_faltantes := array_append(v_faltantes, 'aprobar_cierre');
  end if;

  return jsonb_build_object('libro_id', p_libro, 'mes', to_char(p_mes, 'YYYY-MM'),
    'estado', coalesce(v_periodo.estado, 'abierto'), 'resultado_control', v_periodo.resultado_control,
    'primer_mes_anterior_pendiente', to_char(v_anterior, 'YYYY-MM'),
    'propuestas_pendientes', v_propuestas, 'faltantes', v_faltantes);
end;
$$;

-- 16. Despachador de comandos: suma los comandos de R1-B y rechaza importar_creditos_mp en R1 (criterio 6).
create or replace function public.ejecutar_comando(p_clave uuid, p_operacion text, p_datos jsonb)
returns table (respuesta jsonb, repetido boolean)
language plpgsql security definer set search_path = '' as $$
declare
  v_pedido finperz_privado.claves_idempotencia;
  v_sujeto uuid := (p_datos->>'sujeto_id')::uuid;
  v_actor_tipo text;
  v_canal text;
  v_libro public.libros;
begin
  if public.correo_verificado() is null then raise insufficient_privilege; end if;
  select actor_tipo, canal into v_actor_tipo, v_canal from finperz_privado.contexto_actor();
  if v_canal = 'mcp' then
    if v_actor_tipo <> 'ia' then raise insufficient_privilege; end if;
    if p_operacion in ('preparar_cierre', 'confirmar_propuestas', 'registrar_asiento') then
      select * into v_libro from public.libros
        where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver');
      if not found then raise no_data_found; end if;

      if p_operacion = 'confirmar_propuestas' then
        perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
      elsif p_operacion = 'preparar_cierre' then
        if not (public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas')
          or public.tiene_permiso(v_libro.sujeto_id, 'aprobar_cierre')) then raise insufficient_privilege; end if;
      else
        if not public.tiene_permiso(v_libro.sujeto_id, 'confirmar_propuestas') then raise insufficient_privilege; end if;
        perform finperz_privado.exigir_periodo_abierto(v_libro.id,
          coalesce((p_datos->>'fecha')::date, finperz_privado.hoy_en_argentina()));
      end if;
    end if;
  elsif auth.jwt()->>'credencial_id' is not null then
    raise insufficient_privilege;
  end if;
  -- Criterio 6 (#86): importar_creditos_mp queda deshabilitada en R1 para cualquier actor (el código queda para R2).
  if p_operacion = 'importar_creditos_mp' then
    raise sqlstate 'FZ409' using
      constraint = 'importar_creditos_mp_deshabilitado_r1',
      message = 'La importación de créditos de Mercado Pago está deshabilitada en R1 y se habilita en R2 con la liquidación completa.';
  end if;
  if v_actor_tipo <> 'persona' and p_operacion not in ('preparar_cierre', 'confirmar_propuestas') then
    if v_canal = 'mcp' and p_operacion = 'cambiar_llave_ia' then
      raise insufficient_privilege using constraint = 'llave_ia_solo_dueno',
        message = 'Solo el dueño, como persona, cambia la llave de confirmación de la IA.';
    end if;
    if v_canal = 'mcp' and p_operacion = 'corregir_propuesta' and p_datos ? 'ensenar_regla' then
      raise insufficient_privilege using constraint = 'reglas_aprobadas_por_persona',
        message = 'Una regla la aprueba una persona con permiso para confirmar propuestas.';
    end if;
    if p_operacion not in ('proponer_equivalencia', 'asignar_equivalencia', 'resolver_venta_fudo', 'descartar_anulacion_consumo_interno') then
      raise insufficient_privilege;
    end if;
  end if;
  if v_actor_tipo <> 'persona' and p_operacion = 'asignar_equivalencia' then
    raise insufficient_privilege using constraint = 'equivalencia_producto_solo_persona',
      message = 'La equivalencia de un producto la confirma una persona.';
  end if;
  if p_operacion = 'guardar_cotizacion_manual' and (p_datos ? 'origen' or p_datos ? 'fuente') then
    raise invalid_parameter_value;
  end if;
  if p_operacion = 'crear_sujeto' and p_datos->>'cuit' ~ '^[0-9]{2}-[0-9]{8}-[0-9]$' then
    p_datos := jsonb_set(p_datos, '{cuit}', to_jsonb(replace(p_datos->>'cuit', '-', '')));
  end if;

  insert into finperz_privado.claves_idempotencia (usuario_id, clave, operacion, datos)
  values (auth.uid(), p_clave, p_operacion, p_datos) on conflict do nothing;
  select * into strict v_pedido from finperz_privado.claves_idempotencia
    where usuario_id = auth.uid() and clave = p_clave for update;

  if v_pedido.operacion <> p_operacion or v_pedido.datos <> p_datos then
    raise unique_violation using message = 'Clave de idempotencia reutilizada con otros datos';
  end if;
  if v_pedido.respuesta is not null then
    if p_operacion in ('crear_producto', 'editar_producto', 'fijar_costo', 'asignar_equivalencia',
        'proponer_equivalencia', 'importar_productos_fudo', 'costear_venta_fudo') then
      select * into v_libro from public.libros
        where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver');
      if not found then raise no_data_found; end if;
      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
    end if;
    return query select v_pedido.respuesta, true;
    return;
  end if;

  case p_operacion
    when 'crear_sujeto' then
      respuesta := jsonb_build_object('id', finperz_privado.crear_sujeto(
        p_datos->>'nombre', p_datos->>'tipo', p_datos->>'cuit', p_datos->>'condicion',
        p_datos->>'categoria', (p_datos->>'desde')::date));
    when 'cambiar_condicion_fiscal' then
      perform finperz_privado.cambiar_condicion_fiscal(
        v_sujeto, p_datos->>'condicion', p_datos->>'categoria', (p_datos->>'desde')::date);
      respuesta := '{}';
    when 'invitar_contador' then
      respuesta := jsonb_build_object('id', finperz_privado.invitar_contador(v_sujeto, p_datos->>'correo'));
    when 'aceptar_invitacion' then
      respuesta := jsonb_build_object('sujeto_id', finperz_privado.aceptar_invitacion((p_datos->>'invitacion_id')::uuid));
    when 'cambiar_permisos_contador' then
      if jsonb_typeof(p_datos->'permisos') is distinct from 'array' then raise invalid_parameter_value; end if;
      perform finperz_privado.cambiar_permisos_contador(
        v_sujeto, (p_datos->>'usuario_id')::uuid, array(select jsonb_array_elements_text(p_datos->'permisos')));
      respuesta := '{}';
    when 'preparar_cierre' then
      respuesta := jsonb_build_object('id', finperz_privado.preparar_cierre(
        (p_datos->>'libro_id')::uuid, (p_datos->>'mes')::date, p_datos->>'resultado_control',
        v_actor_tipo, v_canal));
    when 'cargar_plan_gastronomia' then
      perform finperz_privado.cargar_plan_gastronomia((p_datos->>'libro_id')::uuid);
      respuesta := '{}';
    when 'borrar_cuenta', 'desactivar_cuenta' then
      perform finperz_privado.modificar_cuenta(
        (p_datos->>'libro_id')::uuid, (p_datos->>'cuenta_id')::uuid, p_operacion = 'borrar_cuenta');
      respuesta := '{}';
    when 'guardar_cotizacion_manual' then
      respuesta := jsonb_build_object('id', finperz_privado.guardar_cotizacion_manual(
        v_sujeto, (p_datos->>'fecha')::date, p_datos->>'tipo', p_datos->>'valor_millonesimas'));
    when 'registrar_asiento' then
      respuesta := finperz_privado.registrar_asiento((p_datos->>'libro_id')::uuid, (p_datos->>'fecha')::date,
        p_datos->>'tipo', p_datos->>'motivo', p_datos->'renglones', v_actor_tipo, v_canal);
    when 'revertir_asiento' then
      respuesta := finperz_privado.revertir_asiento((p_datos->>'asiento_id')::uuid, (p_datos->>'fecha')::date,
        p_datos->>'motivo', v_actor_tipo, v_canal);
    when 'importar_archivo' then
      respuesta := finperz_privado.importar_csv((p_datos->>'libro_id')::uuid, p_datos);
    when 'corregir_propuesta' then
      respuesta := finperz_privado.corregir_propuesta(
        (p_datos->>'propuesta_id')::uuid,
        nullif(p_datos->>'contrapartida_id', '')::uuid,
        p_datos->>'ensenar_regla',
        nullif(p_datos->>'cliente_cuenta_id', '')::uuid,
        case when coalesce(p_datos->>'costo_centavos', '') ~ '^[0-9]{1,18}$' then (p_datos->>'costo_centavos')::bigint else null end,
        coalesce((p_datos->>'aprobar_revision_propina')::boolean, false)
      );
    when 'confirmar_propuestas' then
      respuesta := finperz_privado.confirmar_propuestas((p_datos->>'libro_id')::uuid, p_datos->'propuestas');
    when 'confirmar_resumen_ventas_fudo' then
      respuesta := finperz_privado.confirmar_resumen_ventas_fudo((p_datos->>'libro_id')::uuid, (p_datos->>'fecha')::date);
    when 'registrar_arqueo_caja' then
      respuesta := finperz_privado.registrar_arqueo_caja((p_datos->>'libro_id')::uuid, p_datos);
    when 'importar_movimientos_mp' then
      respuesta := finperz_privado.importar_movimientos_mp((p_datos->>'libro_id')::uuid, p_datos);
    when 'descartar_propina_mp' then
      respuesta := finperz_privado.descartar_propina_mp((p_datos->>'libro_id')::uuid, (p_datos->>'propuesta_id')::uuid);
    when 'resolver_venta_fudo' then
      respuesta := finperz_privado.resolver_venta_fudo(
        (p_datos->>'libro_id')::uuid, (p_datos->>'propuesta_id')::uuid, p_datos->>'decision', p_datos->>'motivo');
    when 'descartar_anulacion_consumo_interno' then
      respuesta := finperz_privado.descartar_anulacion_consumo_interno(
        (p_datos->>'libro_id')::uuid, (p_datos->>'propuesta_id')::uuid, p_datos->>'motivo');
    when 'cambiar_llave_ia' then
      respuesta := finperz_privado.cambiar_llave_ia((p_datos->>'libro_id')::uuid, p_datos->>'modo');
    when 'responder_vos' then
      respuesta := finperz_privado.responder_vos(p_datos);
    when 'responder_finanzas' then
      respuesta := finperz_privado.responder_finanzas(p_datos);
    when 'responder_negocio' then
      respuesta := finperz_privado.responder_negocio(p_datos);
      if respuesta->'avisos' ? 'Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible: no armamos cuentas de IVA.' then
        respuesta := jsonb_set(respuesta, '{avisos}', (
          select jsonb_agg(case when aviso = 'Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible: no armamos cuentas de IVA.'
            then 'Guardamos que sos responsable inscripto, pero el modelo con IVA todavía no está disponible.' else aviso end order by orden)
          from jsonb_array_elements_text(respuesta->'avisos') with ordinality as x(aviso, orden)
        ));
      end if;
    when 'completar_datos_fiscales' then
      respuesta := finperz_privado.completar_datos_fiscales(v_sujeto, p_datos->'fiscal');
    when 'guardar_mapa_cobro' then
      respuesta := finperz_privado.guardar_mapa_cobro((p_datos->>'libro_id')::uuid, coalesce(p_datos->'destinos', '{}'::jsonb));
    when 'convertir_en_agrupadora' then
      respuesta := finperz_privado.convertir_en_agrupadora((p_datos->>'cuenta_id')::uuid, (p_datos->>'fecha')::date,
        p_datos->>'motivo', p_datos->'subcuentas');
    when 'guardar_stock_inicial' then
      respuesta := finperz_privado.guardar_stock_inicial((p_datos->>'libro_id')::uuid, p_datos, v_canal);
    when 'guardar_estructura' then
      respuesta := finperz_privado.guardar_estructura(v_sujeto, p_datos);
    when 'fijar_fecha_arranque' then
      respuesta := jsonb_build_object('libro_id', p_datos->>'libro_id', 'fecha_arranque', p_datos->>'fecha_arranque',
        'avisos', to_jsonb(finperz_privado.fijar_fecha_arranque((p_datos->>'libro_id')::uuid, (p_datos->>'fecha_arranque')::date,
          coalesce(p_datos->'confirma_condicion_desde_arranque' = 'true'::jsonb, false))));
    when 'abrir_libro' then
      respuesta := finperz_privado.abrir_libro((p_datos->>'libro_id')::uuid, p_datos, v_canal);
    when 'emitir_invitaciones' then
      respuesta := finperz_privado.emitir_invitaciones(v_sujeto);
    when 'configurar_medio_pago' then
      respuesta := finperz_privado.configurar_medio_pago((p_datos->>'libro_id')::uuid, p_datos);
    when 'importar_fudo' then
      respuesta := finperz_privado.importar_fudo((p_datos->>'libro_id')::uuid, p_datos);
    when 'crear_cuenta' then
      if p_datos ? 'cuenta_id' and p_datos ? 'tipo_cuenta' then
        raise sqlstate 'FZ400' using message = 'Indicá tipo_cuenta o cuenta_id, no ambos.';
      elsif p_datos ? 'tipo_cuenta' then
        respuesta := finperz_privado.crear_cuenta_por_tipo(
          (p_datos->>'libro_id')::uuid,
          p_datos->>'tipo_cuenta',
          p_datos->>'nombre',
          p_datos->>'moneda',
          coalesce((p_datos->>'cobra_qr_point')::boolean, false)
        );
      else
        respuesta := finperz_privado.crear_cuenta((p_datos->>'cuenta_id')::uuid, p_datos->>'nombre', p_datos->>'moneda');
      end if;
    when 'renombrar_cuenta' then
      respuesta := finperz_privado.renombrar_cuenta((p_datos->>'cuenta_id')::uuid, p_datos->>'nombre');
    when 'configurar_billetera_mp' then
      respuesta := finperz_privado.configurar_billetera_mp((p_datos->>'libro_id')::uuid, p_datos);
    when 'crear_producto', 'editar_producto', 'fijar_costo', 'asignar_equivalencia',
        'proponer_equivalencia', 'importar_productos_fudo', 'costear_venta_fudo' then
      respuesta := finperz_privado.operar_productos(p_operacion, (p_datos->>'libro_id')::uuid, p_datos);
    else
      raise invalid_parameter_value;
  end case;

  update finperz_privado.claves_idempotencia set respuesta = ejecutar_comando.respuesta
    where usuario_id = auth.uid() and clave = p_clave;
  repetido := false;
  return next;
end;
$$;

revoke all on all functions in schema finperz_privado from public, anon, authenticated, service_role;
revoke all on function public.consultar_pendientes_cierre(uuid, date) from public, anon, authenticated, service_role;
grant execute on function public.consultar_pendientes_cierre(uuid, date) to authenticated;

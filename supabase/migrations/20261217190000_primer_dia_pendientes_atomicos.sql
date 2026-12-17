-- #149: la pantalla de primer día (pasos 5 y 6 aún sin pantalla) inicializa mapa por defecto y stock «después»
-- dentro de la misma transacción de abrir_libro. Si la apertura se rechaza, no queda ninguna escritura previa (G3).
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
  if p_datos ? 'inicializar_pendientes' and jsonb_typeof(p_datos->'inicializar_pendientes') is distinct from 'boolean' then
    raise sqlstate 'FZ400' using message = 'inicializar_pendientes: va true o false.';
  end if;
  -- Pasos 5 y 6 aún no tienen pantalla: con el flag, el mapa por defecto y el stock «después» se crean en esta misma transacción.
  if coalesce((p_datos->>'inicializar_pendientes')::boolean, false)
     and exists (select 1 from public.estructuras_negocio where sujeto_id = v_sujeto.id and estructura is not null)
     and not exists (select 1 from public.mapas_cobro where libro_id = p_libro) then
    perform finperz_privado.guardar_mapa_cobro(p_libro, '{}'::jsonb);
  end if;
  if not exists (select 1 from public.estructuras_negocio where sujeto_id = v_sujeto.id and estructura is not null)
    or not exists (select 1 from public.mapas_cobro where libro_id = p_libro) then
    raise sqlstate 'FZ409' using message = 'Antes de abrir el libro completá Tu estructura y Tu mapa.';
  end if;
  select * into v_stock from public.stock_inicial where libro_id = p_libro;
  if v_sujeto.tipo_negocio is distinct from 'servicios' and v_stock.libro_id is null
     and not coalesce((p_datos->>'inicializar_pendientes')::boolean, false) then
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
  if v_sujeto.tipo_negocio is distinct from 'servicios' and v_stock.libro_id is null then
    perform finperz_privado.guardar_stock_inicial(p_libro, jsonb_build_object('modo', 'despues'), p_canal);
    select * into v_stock from public.stock_inicial where libro_id = p_libro;
  end if;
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

revoke all on function finperz_privado.abrir_libro(uuid, jsonb, text)
  from public, anon, authenticated, service_role, finperz_motor;

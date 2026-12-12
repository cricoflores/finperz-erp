-- R1-E (#89): Inicio del negocio modular.
-- Persistencia del tablero personalizable (bloques, orden y ancho) por persona y negocio,
-- protegido con RLS (G5), idempotencia (G4), auditoría y solo motor (G7).

create table public.tableros_inicio (
  usuario_id uuid not null references auth.users(id) on delete cascade,
  libro_id uuid not null references public.libros(id) on delete cascade,
  bloques jsonb not null,
  actualizado_en timestamptz not null default now(),
  primary key (usuario_id, libro_id),
  constraint tableros_inicio_bloques_array check (jsonb_typeof(bloques) = 'array')
);

alter table public.tableros_inicio enable row level security;
alter table public.tableros_inicio force row level security;

revoke all on table public.tableros_inicio from public, anon, authenticated, service_role;
grant select on table public.tableros_inicio to authenticated;

create policy tableros_inicio_select on public.tableros_inicio
  for select to authenticated
  using (
    usuario_id = auth.uid()
    and exists (
      select 1 from public.libros l
      where l.id = tableros_inicio.libro_id and public.tiene_permiso(l.sujeto_id, 'ver')
    )
  );

create trigger tableros_inicio_inmutables_truncate before truncate on public.tableros_inicio
  for each statement execute function finperz_privado.rechazar_vaciado();

create or replace function finperz_privado.bloques_inicio_base()
returns jsonb
language sql
immutable
set search_path = '' as $$
  select '[
    {"id":"k_ventas","ancho":1},
    {"id":"k_resultado","ancho":1},
    {"id":"k_propinas","ancho":1},
    {"id":"k_ticket","ancho":1},
    {"id":"g_ventas_dia","ancho":2},
    {"id":"t_canal","ancho":1},
    {"id":"t_medio_pago","ancho":1},
    {"id":"g_franja","ancho":1},
    {"id":"c_cierre","ancho":1}
  ]'::jsonb;
$$;

create or replace function finperz_privado.guardar_tablero_inicio(p_libro uuid, p_datos jsonb)
returns jsonb
language plpgsql
set search_path = '' as $$
declare
  v_usuario uuid := auth.uid();
  v_libro public.libros;
  v_restablecer boolean := coalesce((p_datos->>'restablecer')::boolean, false);
  v_bloques_entrada jsonb := p_datos->'bloques';
  v_bloques_limpios jsonb := '[]'::jsonb;
  v_item jsonb;
  v_id text;
  v_ancho integer;
  v_vistos text[] := '{}'::text[];
  v_catalogo_kpi text[] := array['k_ventas', 'k_resultado', 'k_propinas', 'k_ticket'];
  v_catalogo_ancho text[] := array['g_ventas_dia', 't_canal', 't_medio_pago', 'g_franja', 'c_cierre'];
begin
  if v_usuario is null then
    raise insufficient_privilege;
  end if;

  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then
    raise no_data_found;
  end if;

  if v_restablecer then
    delete from public.tableros_inicio
      where usuario_id = v_usuario and libro_id = p_libro;
    perform finperz_privado.auditar(v_libro.sujeto_id, 'guardar_tablero_inicio', jsonb_build_object(
      'libro_id', p_libro, 'restablecido', true
    ));
    return jsonb_build_object(
      'libro_id', p_libro,
      'personalizado', false,
      'bloques', finperz_privado.bloques_inicio_base()
    );
  end if;

  if v_bloques_entrada is null or jsonb_typeof(v_bloques_entrada) <> 'array' then
    raise sqlstate 'FZ400' using message = 'Indicá la lista de bloques del tablero.';
  end if;

  for v_item in select value from jsonb_array_elements(v_bloques_entrada) as value loop
    if jsonb_typeof(v_item) <> 'object' then
      raise sqlstate 'FZ400' using message = 'Cada bloque del tablero debe tener id y ancho.';
    end if;
    v_id := v_item->>'id';
    if v_id is null or not (v_id = any(v_catalogo_kpi) or v_id = any(v_catalogo_ancho)) then
      raise sqlstate 'FZ400' using message = format('El bloque "%s" no existe en el catálogo de Inicio.', coalesce(v_id, ''));
    end if;
    if v_id = any(v_vistos) then
      raise sqlstate 'FZ400' using message = format('El bloque "%s" está repetido en el tablero.', v_id);
    end if;
    if jsonb_typeof(v_item->'ancho') <> 'number'
       or (v_item->>'ancho') !~ '^[12]$' then
      raise sqlstate 'FZ400' using message = format('El ancho del bloque "%s" debe ser 1 o 2.', v_id);
    end if;
    v_ancho := (v_item->>'ancho')::integer;
    if v_id = any(v_catalogo_kpi) and v_ancho <> 1 then
      raise sqlstate 'FZ400' using message = format('La tarjeta "%s" solo admite ancho 1.', v_id);
    end if;
    v_vistos := array_append(v_vistos, v_id);
    v_bloques_limpios := v_bloques_limpios || jsonb_build_array(jsonb_build_object('id', v_id, 'ancho', v_ancho));
  end loop;

  insert into public.tableros_inicio (usuario_id, libro_id, bloques, actualizado_en)
  values (v_usuario, p_libro, v_bloques_limpios, now())
  on conflict (usuario_id, libro_id)
  do update set bloques = excluded.bloques, actualizado_en = excluded.actualizado_en;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'guardar_tablero_inicio', jsonb_build_object(
    'libro_id', p_libro, 'cantidad_bloques', jsonb_array_length(v_bloques_limpios)
  ));

  return jsonb_build_object(
    'libro_id', p_libro,
    'personalizado', true,
    'bloques', v_bloques_limpios
  );
end;
$$;

-- Cambio puntual sobre ejecutar_comando (mismo patrón que 20261210140000_bandeja_fudo.sql)
-- para sumar 'guardar_tablero_inicio' sin pisar cambios de migraciones anteriores.
do $migracion$
declare
  v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_anterior text := $a$    when 'configurar_billetera_mp' then
      respuesta := finperz_privado.configurar_billetera_mp((p_datos->>'libro_id')::uuid, p_datos);$a$;
  v_nuevo text := $n$    when 'configurar_billetera_mp' then
      respuesta := finperz_privado.configurar_billetera_mp((p_datos->>'libro_id')::uuid, p_datos);
    when 'guardar_tablero_inicio' then
      respuesta := finperz_privado.guardar_tablero_inicio((p_datos->>'libro_id')::uuid, p_datos);$n$;
begin
  if (length(v_def) - length(replace(v_def, v_anterior, ''))) <> length(v_anterior) then
    raise exception 'No se encontró el cambio esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_anterior, v_nuevo);
end
$migracion$;

revoke all on all functions in schema finperz_privado from public, anon, authenticated, service_role;

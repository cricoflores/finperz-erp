-- M3 (#244): «Personalizar menú» — ítems ocultos por libro de la empresa.
-- Solo el dueño (persona) guarda por ejecutar_comando; todo miembro que ve el libro lee lo oculto.
-- Ocultar no borra, no bloquea y no cambia ningún número ni permiso.

create function finperz_privado.items_menu_validos(p_items text[])
returns boolean language sql immutable set search_path = '' as $$
  select p_items is not null
    and array_position(p_items, null) is null
    and p_items <@ array[
      'resumen',
      'cajas', 'bancos', 'plataformas-cobro', 'plataformas-venta', 'deliverys',
      'cheques-propios', 'cheques-terceros',
      'compras', 'arqueo', 'financieros-varios',
      'pos',
      'productos-reventa', 'productos-fabricacion',
      'diario', 'mayor', 'resultado',
      'fudo', 'importar-planilla', 'imp-bancos',
      'ia', 'agentes'
    ]::text[]
    and cardinality(p_items) = (select count(distinct i) from unnest(p_items) as i);
$$;

create table public.menu_empresa (
  libro_id uuid primary key references public.libros (id) on delete cascade,
  items_ocultos text[] not null default '{}',
  actualizado_por uuid not null references public.usuarios (id),
  actualizado_en timestamptz not null default now(),
  constraint menu_empresa_items_validos check (finperz_privado.items_menu_validos(items_ocultos))
);

alter table public.menu_empresa enable row level security;
alter table public.menu_empresa force row level security;

revoke all on table public.menu_empresa from public, anon, authenticated, service_role;
grant select on table public.menu_empresa to authenticated;

create policy menu_empresa_select on public.menu_empresa for select to authenticated
  using (libro_id = any (((select public.libros_visibles_ids())::uuid[])));

create trigger menu_empresa_inmutables_truncate before truncate on public.menu_empresa
  for each statement execute function finperz_privado.rechazar_vaciado();

create function finperz_privado.guardar_menu_empresa(p_libro uuid, p_datos jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare
  v_libro public.libros;
  v_contexto record;
  v_ocultos jsonb := p_datos->'items_ocultos';
  v_items text[] := '{}';
  v_item text;
  v_antes text[] := '{}';
  v_catalogo text[] := array[
    'resumen',
    'cajas', 'bancos', 'plataformas-cobro', 'plataformas-venta', 'deliverys',
    'cheques-propios', 'cheques-terceros',
    'compras', 'arqueo', 'financieros-varios',
    'pos',
    'productos-reventa', 'productos-fabricacion',
    'diario', 'mayor', 'resultado',
    'fudo', 'importar-planilla', 'imp-bancos',
    'ia', 'agentes'
  ];
  v_reservados text[] := array['inicio', 'bandeja', 'cierre', 'medios-pago', 'nueva-cuenta', 'personalizar-menu'];
begin
  select * into v_libro from public.libros
    where id = p_libro and public.tiene_permiso(sujeto_id, 'ver');
  if not found then raise no_data_found; end if;

  select * into v_contexto from finperz_privado.contexto_actor();
  if v_contexto.actor_tipo <> 'persona' then raise insufficient_privilege; end if;

  if not exists (
    select 1 from public.membresias m
    where m.sujeto_id = v_libro.sujeto_id and m.usuario_id = auth.uid() and m.rol = 'dueño'
  ) then
    raise insufficient_privilege using message = 'Solo la persona dueña puede guardar el menú de la empresa.';
  end if;

  if v_ocultos is null or jsonb_typeof(v_ocultos) <> 'array' then
    raise sqlstate 'FZ400' using message = 'Indicá la lista de ítems ocultos del menú.';
  end if;

  for v_item in select value from jsonb_array_elements_text(v_ocultos) loop
    if v_item is null or btrim(v_item) = '' then
      raise sqlstate 'FZ400' using message = 'Los ítems ocultos no pueden ser nulos ni vacíos.';
    end if;
    if v_item = any (v_reservados) then
      raise sqlstate 'FZ400' using message = format('El ítem «%s» no se puede ocultar.', v_item);
    end if;
    if not (v_item = any (v_catalogo)) then
      raise sqlstate 'FZ400' using message = format('El ítem «%s» no existe en el catálogo del menú.', v_item);
    end if;
    if v_item = any (v_items) then
      raise sqlstate 'FZ400' using message = format('El ítem «%s» está repetido en la lista.', v_item);
    end if;
    v_items := array_append(v_items, v_item);
  end loop;

  select coalesce(items_ocultos, '{}') into v_antes
    from public.menu_empresa where libro_id = p_libro;
  if not found then v_antes := '{}'; end if;

  insert into public.menu_empresa (libro_id, items_ocultos, actualizado_por, actualizado_en)
  values (p_libro, v_items, auth.uid(), now())
  on conflict (libro_id) do update
    set items_ocultos = excluded.items_ocultos,
        actualizado_por = excluded.actualizado_por,
        actualizado_en = excluded.actualizado_en;

  perform finperz_privado.auditar(v_libro.sujeto_id, 'guardar_menu_empresa', jsonb_build_object(
    'libro_id', p_libro, 'items_antes', to_jsonb(v_antes), 'items_ocultos', to_jsonb(v_items)));

  return jsonb_build_object('libro_id', p_libro, 'items_ocultos', to_jsonb(v_items));
end;
$$;

-- Despachador: suma guardar_menu_empresa. Queda fuera de las excepciones de la IA: solo persona.
do $migracion$
declare
  v_funcion regprocedure := 'public.ejecutar_comando(uuid,text,jsonb)'::regprocedure;
  v_def text := pg_get_functiondef(v_funcion);
  v_ancla text := $a$    else
      raise invalid_parameter_value;
  end case;$a$;
  v_nuevo text := $n$    when 'guardar_menu_empresa' then
      respuesta := finperz_privado.guardar_menu_empresa((p_datos->>'libro_id')::uuid, p_datos);
    else
      raise invalid_parameter_value;
  end case;$n$;
begin
  if (length(v_def) - length(replace(v_def, v_ancla, ''))) <> length(v_ancla) then
    raise exception 'No se encontró el bloque del despachador esperado para %', v_funcion;
  end if;
  execute replace(v_def, v_ancla, v_nuevo);
end
$migracion$;

revoke all on function finperz_privado.items_menu_validos(text[]),
  finperz_privado.guardar_menu_empresa(uuid, jsonb)
  from public, anon, authenticated, service_role, finperz_motor, finperz_mcp;

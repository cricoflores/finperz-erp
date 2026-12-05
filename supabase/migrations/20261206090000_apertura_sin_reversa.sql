-- R0-F: el asiento de apertura del libro no se revierte (nota del CEO en #63, igual que el complemento de stock).
-- La fecha de arranque queda fija y el libro se abre una sola vez: si se revirtiera la apertura, los saldos
-- iniciales volverían a cero y el libro quedaría trabado, sin poder abrirse de nuevo. Se corrige con un asiento
-- de ajuste. Solo alcanza al asiento que registró abrir_libro (el que figura en `aperturas`).
create function finperz_privado.proteger_asiento_de_apertura()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.aperturas where asiento_id = new.revierte_a) then
    raise sqlstate 'FZ409' using constraint = 'asientos_apertura_sin_reversa',
      message = 'El asiento de apertura no se revierte: el libro quedaría trabado. Corregilo con un asiento de ajuste.';
  end if;
  return new;
end;
$$;
create trigger asientos_apertura_sin_reversa before insert on public.asientos
  for each row when (new.revierte_a is not null) execute function finperz_privado.proteger_asiento_de_apertura();
revoke all on function finperz_privado.proteger_asiento_de_apertura() from public, anon, authenticated, service_role, finperz_mcp;

import type { ActorOperacion } from '@finperz/motor';
import type { ReactNode } from 'react';
import { Disposicion } from './disposicion';
import { listarLibrosVisibles } from './libro-actual';
import { MenuLateral } from './menu-lateral';

export async function DisposicionLibro({
  persona,
  libroId,
  sujetoId,
  esDueno,
  pendientes,
  mes,
  children,
}: {
  persona?: ActorOperacion;
  libroId: string;
  sujetoId: string;
  esDueno?: boolean;
  pendientes?: number;
  mes?: string;
  children: ReactNode;
}) {
  let dueno = esDueno;
  let cantidad = pendientes;
  if ((dueno === undefined || cantidad === undefined) && persona) {
    const activo = (await listarLibrosVisibles(persona)).find((l) => l.libroId === libroId);
    dueno ??= activo?.esDueno ?? false;
    cantidad ??= activo?.pendientes ?? 0;
  }
  const menu = (
    <MenuLateral libroId={libroId} sujetoId={sujetoId} pendientes={cantidad ?? 0} esDueno={dueno ?? false} mes={mes} />
  );
  return (
    <Disposicion vista="recorrido" menu={menu}>
      {children}
    </Disposicion>
  );
}

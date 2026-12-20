import { contarPropuestasPendientes, type ActorOperacion } from '@finperz/motor';
import type { ReactNode } from 'react';
import { Disposicion } from './disposicion';
import { MenuLateral } from './menu-lateral';

export async function DisposicionLibro({
  persona,
  libroId,
  sujetoId,
  mes,
  children,
}: {
  persona: ActorOperacion;
  libroId: string;
  sujetoId: string;
  mes?: string;
  children: ReactNode;
}) {
  const pendientes = await contarPropuestasPendientes(persona, libroId);
  const menu = <MenuLateral libroId={libroId} sujetoId={sujetoId} pendientes={pendientes} mes={mes} />;
  return (
    <Disposicion vista="recorrido" menu={menu}>
      {children}
    </Disposicion>
  );
}

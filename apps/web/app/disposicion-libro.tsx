import { consultarSujeto, contarPropuestasPendientes, type ActorOperacion } from '@finperz/motor';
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
  const [pendientes, sujeto] = await Promise.all([
    contarPropuestasPendientes(persona, libroId),
    consultarSujeto(persona, sujetoId, null),
  ]);
  const esDueno = sujeto.membresias.some((m) => m.usuario_id === persona.id && m.rol === 'dueño');
  const menu = <MenuLateral libroId={libroId} sujetoId={sujetoId} pendientes={pendientes} esDueno={esDueno} mes={mes} />;
  return (
    <Disposicion vista="recorrido" menu={menu}>
      {children}
    </Disposicion>
  );
}

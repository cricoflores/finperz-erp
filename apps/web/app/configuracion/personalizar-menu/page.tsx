import { consultarMenuEmpresa } from '@finperz/motor';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { resolverLibroActivo } from '../../libro-actual';
import { VistaPersonalizarMenu } from './vista-personalizar-menu';

export default async function PaginaPersonalizarMenu({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro ?? null);
  if (!activo) redirect('/');
  if (!activo.esDueno) redirect(`/?sujeto=${encodeURIComponent(activo.sujetoId)}`);

  const menu = await consultarMenuEmpresa(persona, activo.libroId);

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <VistaPersonalizarMenu
          key={activo.libroId}
          libroId={activo.libroId}
          negocio={activo.negocio}
          moneda={activo.monedaBase}
          itemsOcultos={menu.items_ocultos}
          usoPorItem={menu.uso_por_item}
        />
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

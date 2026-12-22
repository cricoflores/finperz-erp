import { consultarPermiso, ErrorOperacion, listarCatalogosDimensiones } from '@finperz/motor';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { resolverLibroActivo } from '../../libro-actual';
import { SucursalesTurnos } from './vista-sucursales-turnos';

export default async function PaginaSucursalesTurnos({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const { libro } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro ?? null);
  if (!activo) redirect('/');
  const [catalogo, puedeConfirmar] = await Promise.all([
    listarCatalogosDimensiones(persona, activo.libroId),
    activo.esDueno ? true : consultarPermiso(persona, activo.sujetoId, 'confirmar_propuestas').then(() => true, (error: unknown) => {
      if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false;
      throw error;
    }),
  ]);
  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <p className="etiqueta">/ Configuración · {activo.negocio} :</p>
        <h1 className="titulo">Sucursales y turnos</h1>
        <p className="bajada">Sirven para ver el resultado de cada parte del negocio. Si tenés un solo local, no hace falta cargar nada.</p>
        <SucursalesTurnos key={activo.libroId} libroId={activo.libroId} sucursales={catalogo.sucursales} turnos={catalogo.turnos}
          cajas={catalogo.cajas_fudo} puedeGestionar={activo.esDueno} puedeAsignar={puedeConfirmar} />
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

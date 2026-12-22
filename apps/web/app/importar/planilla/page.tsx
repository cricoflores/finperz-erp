import { consultarPermiso, ErrorOperacion } from '@finperz/motor';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { listarLibrosVisibles } from '../../libro-actual';
import { cuentasAceptadas } from './aceptadas';
import { ImportarPlanilla } from './formulario';

export default async function PaginaImportarPlanilla({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const { libro } = await searchParams;
  const libros = await listarLibrosVisibles(persona);
  const activo = libro ? libros.find((l) => l.libroId === libro) : libros[0];
  if (!activo) redirect('/');
  const puedeImportar = await consultarPermiso(persona, activo.sujetoId, 'confirmar_propuestas').then(() => true).catch((error: unknown) => {
    if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false;
    throw error;
  });
  const aceptadas = puedeImportar ? await cuentasAceptadas(persona, activo.libroId) : [];

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <p className="etiqueta">/ Importadores · Movimientos desde planilla :</p>
        {puedeImportar ? <ImportarPlanilla key={activo.libroId} libroId={activo.libroId} aceptadas={aceptadas} /> : (
          <>
            <h1 className="titulo">Importá muchos movimientos de una vez.</h1>
            <p className="aviso" role="note">
              Tenés acceso de solo lectura a {activo.negocio}. Para importar movimientos necesitás permiso para confirmar; pedíselo a quien administra el negocio.
            </p>
          </>
        )}
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

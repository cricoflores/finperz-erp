import { consultarEstadoImportacionFudo, consultarPermiso, ErrorOperacion } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { esMesValido, mesArgentinoActual } from '../../formato-dinero';
import { VistaDeSesion } from '../../historial';
import { listarLibrosVisibles } from '../../libro-actual';
import { ImportarFudoPorPasos } from './formulario';

export default async function PaginaImportarFudo({ searchParams }: { searchParams: Promise<{ libro?: string; mes?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro, mes } = await searchParams;
  const libros = await listarLibrosVisibles(persona);
  const activo = libro ? libros.find((l) => l.libroId === libro) : libros[0];
  if (!activo) redirect('/');
  const puedeImportar = await consultarPermiso(persona, activo.sujetoId, 'confirmar_propuestas').then(() => true).catch((error: unknown) => {
    if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false;
    throw error;
  });
  // Si esta consulta falla después de importar, la pantalla conserva el resultado y muestra todos los avisos.
  const yaImportado = puedeImportar ? await consultarEstadoImportacionFudo(persona, activo.libroId).catch((error: unknown) => {
    if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
    // Solo la clase de error: nada de la persona ni del archivo.
    console.error('Importar Fudo: no se pudo consultar lo ya importado.', error instanceof ErrorOperacion ? error.codigo : error instanceof Error ? error.name : 'desconocido');
    return null;
  }) : null;

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <p className="etiqueta">/ Importadores · Puntos de venta · Fudo&nbsp;:</p>
        {puedeImportar ? (
          <ImportarFudoPorPasos key={activo.libroId} libroId={activo.libroId} sujetoId={activo.sujetoId}
            mesPedido={esMesValido(mes) ? mes : mesArgentinoActual()} yaImportado={yaImportado} />
        ) : (
          <>
            <h1 className="titulo">Importar Fudo</h1>
            <p className="aviso" role="note">
              Tenés acceso de solo lectura a {activo.negocio}. Para importar archivos de Fudo necesitás permiso para confirmar; pedíselo a quien administra el negocio.
            </p>
          </>
        )}
        <nav className="fudo-pie" aria-label="Configuración del negocio">
          <Link className="enlace" href={`/configuracion/productos?libro=${encodeURIComponent(activo.libroId)}`}>Productos</Link>
          <Link className="enlace" href={`/configuracion/medios-pago?libro=${encodeURIComponent(activo.libroId)}`}>Configuración · Medios de pago</Link>
        </nav>
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

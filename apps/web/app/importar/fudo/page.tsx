import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { listarLibrosVisibles } from '../../libro-actual';
import { FormularioImportarFudo } from './formulario';

export default async function PaginaImportarFudo({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const libros = await listarLibrosVisibles(persona);
  const activo = libro ? libros.find((l) => l.libroId === libro) : libros[0];
  if (!activo) redirect('/');

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        {libros.length > 1 && (
          <nav className="acciones" aria-label="Elegir negocio">
            {libros.map((item) => (
              <Link
                key={item.libroId}
                href={`/importar/fudo?libro=${encodeURIComponent(item.libroId)}`}
                className={item.libroId === activo.libroId ? 'boton boton--tinta boton--chico' : 'boton boton--secundario boton--chico'}
                aria-current={item.libroId === activo.libroId ? 'page' : undefined}
              >
                {item.negocio}
              </Link>
            ))}
          </nav>
        )}
        <p className="etiqueta">/ Importar · {activo.negocio} :</p>
        <h1 className="titulo">Importar Fudo</h1>
        <p className="bajada">
          Subí las exportaciones de Ventas (hojas Ventas, Pagos y Propinas), Gastos (hojas Gastos y Pagos) o Movimientos de caja.
          Los días de un mes cerrado se rechazan y los medios nuevos quedan esperando asignación.
        </p>

        <FormularioImportarFudo libroId={activo.libroId} />

        <nav className="acciones" aria-label="Configuración del negocio">
          <Link className="boton boton--secundario" href={`/configuracion/productos?libro=${encodeURIComponent(activo.libroId)}`}>
            Productos
          </Link>
          <Link className="boton boton--secundario" href={`/configuracion/medios-pago?libro=${encodeURIComponent(activo.libroId)}`}>
            Configuración · Medios de pago
          </Link>
        </nav>
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

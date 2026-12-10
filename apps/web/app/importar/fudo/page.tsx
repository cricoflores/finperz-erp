import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../auth/sesion';
import { EnlaceBandeja } from '../../bandeja/enlace';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { listarLibrosVisibles, resolverLibroActivo } from '../../libro-actual';
import { FormularioImportarFudo } from './formulario';

export default async function PaginaImportarFudo({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const [activo, libros] = await Promise.all([
    resolverLibroActivo(persona, libro ?? null),
    listarLibrosVisibles(persona),
  ]);
  if (!activo) redirect('/');

  return (
    <Disposicion vista="recorrido">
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

        <nav className="acciones" aria-label="Menú del negocio">
          <EnlaceBandeja persona={persona} libroId={activo.libroId} />
          <Link className="boton boton--secundario" href={`/configuracion/productos?libro=${encodeURIComponent(activo.libroId)}`}>
            Productos
          </Link>
          <Link className="boton boton--secundario" href={`/configuracion/medios-pago?libro=${encodeURIComponent(activo.libroId)}`}>
            Configuración · Medios de pago
          </Link>
          <Link className="boton boton--secundario" href={`/?sujeto=${encodeURIComponent(activo.sujetoId)}`}>
            Volver al inicio
          </Link>
        </nav>
      </VistaDeSesion>
    </Disposicion>
  );
}

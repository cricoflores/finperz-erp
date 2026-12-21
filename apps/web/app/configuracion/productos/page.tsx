import { consultarPermiso, ErrorOperacion, listarProductos } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { resolverLibroActivo } from '../../libro-actual';
import { DecisionCombo } from './formulario';

type Producto = { id: string; nombre: string; sugiere_combo_fudo: boolean; costo_de_componentes: boolean };

export default async function PaginaProductos({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro);
  if (!activo) redirect('/');

  const [catalogo, puedeResolver] = await Promise.all([
    listarProductos(persona, activo.libroId),
    consultarPermiso(persona, activo.sujetoId, 'confirmar_propuestas').then(() => true).catch((error: unknown) => {
      if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false;
      throw error;
    }),
  ]);
  const { productos } = catalogo as { productos: Producto[] };

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <p className="etiqueta">/ Configuración · {activo.negocio}</p>
        <h1 className="titulo">Productos</h1>
        {productos.length === 0 && <p className="ayuda">Todavía no hay productos en este negocio.</p>}
        <div className="verificaciones">
          {productos.map((producto) => (
            <article key={producto.id} className="tarjeta" aria-labelledby={`producto-${producto.id}`}>
              <h2 id={`producto-${producto.id}`}>{producto.nombre}</h2>
              {producto.sugiere_combo_fudo ? (
                <>
                  <p className="ayuda">Fudo sugirió revisar si es un combo.</p>
                  {puedeResolver && <DecisionCombo libroId={activo.libroId} productoId={producto.id} />}
                </>
              ) : (
                <p className="ayuda" role="status">{producto.costo_de_componentes ? 'Combo confirmado' : 'Producto'}</p>
              )}
            </article>
          ))}
        </div>
        <div className="acciones">
          <Link className="boton boton--secundario" href={`/importar/fudo?libro=${encodeURIComponent(activo.libroId)}`}>
            Volver a Importar Fudo
          </Link>
        </div>
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

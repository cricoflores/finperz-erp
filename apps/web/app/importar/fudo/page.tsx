import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../auth/sesion';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { resolverLibroActivo } from '../../libro-actual';
import { FormularioImportarFudo } from './formulario';

export default async function PaginaImportarFudo({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro ?? null);
  if (!activo) redirect('/');

  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <p className="etiqueta">/ Importar · {activo.negocio} :</p>
        <h1 className="titulo">Importar Fudo</h1>
        <p className="bajada">
          Subí las exportaciones de Ventas (hojas Pagos y Adiciones), Gastos o Movimientos de caja.
          Los días de un mes cerrado se rechazan y los medios nuevos quedan esperando asignación.
        </p>

        <FormularioImportarFudo libroId={activo.libroId} />

        <div className="acciones">
          <Link className="boton boton--secundario" href={`/configuracion/medios-pago?libro=${encodeURIComponent(activo.libroId)}`}>
            Configuración · Medios de pago
          </Link>
          <Link className="boton boton--secundario" href="/">
            Volver al inicio
          </Link>
        </div>
      </VistaDeSesion>
    </Disposicion>
  );
}

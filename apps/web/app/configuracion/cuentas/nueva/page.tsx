import { listarTiposCuenta } from '@finperz/motor';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../../auth/sesion';
import { DisposicionLibro } from '../../../disposicion-libro';
import { VistaDeSesion } from '../../../historial';
import { resolverLibroActivo } from '../../../libro-actual';
import { FormularioNuevaCuenta } from './formulario';

export default async function PaginaNuevaCuenta({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro ?? null);
  if (!activo) redirect('/');

  const tipos = await listarTiposCuenta(persona, activo.libroId);

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <p className="etiqueta">/ Configuración · {activo.negocio} :</p>
        <h1 className="titulo">Nueva cuenta</h1>
        <FormularioNuevaCuenta
          libroId={activo.libroId}
          sujetoId={activo.sujetoId}
          monedaInicial={activo.monedaBase}
          tipos={tipos}
        />
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

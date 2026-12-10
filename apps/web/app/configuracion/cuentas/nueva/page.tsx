import { listarTiposCuenta } from '@finperz/motor';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../../auth/sesion';
import { Disposicion } from '../../../disposicion';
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
    <Disposicion vista="recorrido">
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
    </Disposicion>
  );
}

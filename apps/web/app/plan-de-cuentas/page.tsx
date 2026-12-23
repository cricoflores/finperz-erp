import { consultarPlanCuentas, RENGLONES_RESULTADO } from '@finperz/motor';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { VistaDeSesion } from '../historial';
import { resolverLibroActivo } from '../libro-actual';
import './estilos-plan-cuentas.css';
import { VistaPlanCuentas } from './vista-plan-cuentas';

export default async function PaginaPlanCuentas({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro ?? null);
  if (!activo) redirect('/');

  const plan = await consultarPlanCuentas(persona, activo.libroId);
  const nombresRenglon = Object.fromEntries(RENGLONES_RESULTADO.map((r) => [r.codigo, r.nombre]));

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <VistaPlanCuentas
          key={activo.libroId}
          libroId={activo.libroId}
          cuentas={plan.cuentas}
          nombresRenglon={nombresRenglon}
          soloLectura={!activo.esDueno}
        />
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

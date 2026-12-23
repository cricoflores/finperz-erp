import { consultarPlanCuentas, RENGLONES_RESULTADO } from '@finperz/motor';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { VistaDeSesion } from '../historial';
import { resolverLibroActivo } from '../libro-actual';
import './estilos-plan-cuentas.css';
import { VistaPlanCuentas, type CuentaVistaPlan } from './vista-plan-cuentas';

export default async function PaginaPlanCuentas({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const { libro } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro ?? null);
  if (!activo) redirect('/');

  const plan = await consultarPlanCuentas(persona, activo.libroId);
  const nombresRenglon = Object.fromEntries(RENGLONES_RESULTADO.map((r) => [r.codigo, r.nombre]));
  // Solo los campos que usa la pantalla: sin saldos, mapa de cobro, alta libre ni próximo código.
  const cuentas: CuentaVistaPlan[] = plan.cuentas.map((c) => ({
    id: c.id, padre_id: c.padre_id, codigo: c.codigo, nombre: c.nombre, tipo: c.tipo, activa: c.activa,
    imputable: c.imputable, es_base: c.es_base, nombre_original: c.nombre_original, subcuentas: c.subcuentas,
    renglon_resultado: c.renglon_resultado, proteccion: c.proteccion, moneda: c.moneda,
  }));

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <VistaPlanCuentas
          key={activo.libroId}
          libroId={activo.libroId}
          cuentas={cuentas}
          nombresRenglon={nombresRenglon}
          soloLectura={!activo.esDueno}
        />
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

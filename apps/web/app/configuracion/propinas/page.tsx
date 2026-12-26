import { consultarPropinasLibro } from '@finperz/motor';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { resolverLibroActivo } from '../../libro-actual';
import { VistaPropinas } from './vista-propinas';

export default async function PaginaPropinas({ searchParams }: { searchParams: Promise<{ libro?: string; paso?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const { libro, paso } = await searchParams;
  const activo = await resolverLibroActivo(persona, libro ?? null);
  if (!activo) redirect('/');
  const detalle = await consultarPropinasLibro(persona, activo.libroId);
  const pasoValido = paso === 'activar' || paso === 'desactivar' ? paso : null;
  const clave = [activo.libroId, detalle.estado, detalle.origen, detalle.saldo_centavos,
    detalle.pendientes_mp.cantidad, detalle.pendientes_caja.cantidad, pasoValido].join('|');
  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <VistaPropinas key={clave} libroId={activo.libroId} sujetoId={activo.sujetoId} negocio={activo.negocio}
          moneda={activo.monedaBase} esDueno={activo.esDueno} detalle={detalle} paso={pasoValido} />
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

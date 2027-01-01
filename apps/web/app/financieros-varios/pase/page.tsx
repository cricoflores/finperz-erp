import { listarPasesCajaPendientes } from '@finperz/motor';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { resolverLibroActivo } from '../../libro-actual';
import { AvisoVarios, faltaActualizar, puedeConfirmar } from '../comun';
import '../../terceros/estilos-terceros.css';
import '../estilos-varios.css';
import { FormularioPase } from './formulario-pase';

export default async function PaginaPase({ searchParams }: { searchParams: Promise<{ libro?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const activo = await resolverLibroActivo(persona, (await searchParams).libro);
  if (!activo) redirect('/');
  let vista: ReactNode;
  try {
    if (!await puedeConfirmar(persona, activo.sujetoId)) {
      vista = <AvisoVarios titulo="Solo lectura" libro={activo.libroId} texto="No tenés permiso para cargar pases entre cajas en este negocio. Vos podés consultar los movimientos." />;
    } else {
      vista = <FormularioPase key={activo.libroId} libro={activo.libroId} negocio={activo.negocio} esDueno={activo.esDueno} datos={await listarPasesCajaPendientes(persona, activo.libroId)} />;
    }
  } catch (error) {
    if (!faltaActualizar(error)) throw error;
    vista = <AvisoVarios titulo="Pasar plata entre las cajas" libro={activo.libroId} texto="Pasar plata entre las cajas todavía no está habilitado en esta base de pruebas: falta aplicar la actualización de la base de datos." />;
  }
  return (
    <DisposicionLibro persona={persona} libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>{vista}</VistaDeSesion>
    </DisposicionLibro>
  );
}

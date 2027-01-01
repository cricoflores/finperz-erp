import { listarOpcionesMovimientoTercero, listarOpcionesPagoSocio } from '@finperz/motor';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { leerPersona } from '../../../auth/sesion';
import { DisposicionLibro } from '../../disposicion-libro';
import { hoyArgentino } from '../../formato-dinero';
import { VistaDeSesion } from '../../historial';
import { resolverLibroActivo } from '../../libro-actual';
import { AvisoVarios, faltaActualizar, puedeConfirmar } from '../comun';
import '../../terceros/estilos-terceros.css';
import '../estilos-varios.css';
import { FormularioSocio } from './formulario-socio';

export default async function PaginaSocio({ searchParams }: { searchParams: Promise<{ libro?: string; tipo?: string }> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const q = await searchParams;
  const activo = await resolverLibroActivo(persona, q.libro);
  if (!activo) redirect('/');
  const tipoInicial = q.tipo === 'efectivo' ? 'efectivo' : 'gasto';
  let vista: ReactNode;
  try {
    if (!await puedeConfirmar(persona, activo.sujetoId)) {
      vista = <AvisoVarios titulo="Solo lectura" libro={activo.libroId} texto="No tenés permiso para cargar la plata que puso un socio en este negocio. Vos podés consultar los movimientos." />;
    } else {
      const [opciones, movimientos] = await Promise.all([listarOpcionesPagoSocio(persona, activo.libroId), listarOpcionesMovimientoTercero(persona, activo.libroId)]);
      vista = <FormularioSocio key={`${activo.libroId}:${tipoInicial}`} libro={activo.libroId} negocio={activo.negocio} esDueno={activo.esDueno} tipoInicial={tipoInicial} hoy={hoyArgentino()} opciones={opciones} cajaAdmin={movimientos.caja_admin} />;
    }
  } catch (error) {
    if (!faltaActualizar(error)) throw error;
    vista = <AvisoVarios titulo="Un socio puso plata" libro={activo.libroId} texto="Un socio puso plata todavía no está habilitado en esta base de pruebas: falta aplicar la actualización de la base de datos." />;
  }
  return (
    <DisposicionLibro persona={persona} libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>{vista}</VistaDeSesion>
    </DisposicionLibro>
  );
}

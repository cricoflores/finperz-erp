import { consultarCuestionario, previsualizarReinicioEmpresa } from '@finperz/motor';
import { notFound, redirect } from 'next/navigation';

import { confirmacionDeGoogle, reinicioHabilitadoEnApp, sesionParaReinicio, usaContrasena } from '../../../auth/reinicio';
import { leerPersona } from '../../../auth/sesion';
import { Disposicion } from '../../disposicion';
import { DisposicionLibro } from '../../disposicion-libro';
import { VistaDeSesion } from '../../historial';
import { listarLibrosVisibles } from '../../libro-actual';
import { SinEmpresa, VistaReiniciar, type VueltaGoogle } from './vista-reiniciar';

export default async function PaginaReiniciar({ searchParams }: { searchParams: Promise<{ libro?: string; modo?: string; google?: string }> }) {
  if (!reinicioHabilitadoEnApp()) notFound();
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const consulta = await searchParams;
  const libros = await listarLibrosVisibles(persona);
  if (!consulta.libro) {
    // La dirección siempre dice qué empresa es: al terminar, no se puede pasar sola a otra.
    if (!libros.length) redirect('/');
    const { libroId } = libros.find(({ esDueno }) => esDueno) ?? libros[0];
    redirect(`/configuracion/reiniciar?libro=${libroId}${consulta.google ? '&google=error' : ''}`);
  }
  const activo = libros.find(({ libroId }) => libroId === consulta.libro);
  if (!activo) return <Disposicion vista="recorrido"><SinEmpresa libroId={consulta.libro} /></Disposicion>;
  if (!activo.esDueno) redirect(`/?sujeto=${encodeURIComponent(activo.sujetoId)}`);

  const { libroId, sujetoId, negocio } = activo;
  const modo = consulta.modo === 'todo' || consulta.modo === 'movimientos' ? consulta.modo : null;
  const [previa, cuestionario, { usuario }] = await Promise.all([
    previsualizarReinicioEmpresa(persona, sujetoId), consultarCuestionario(persona), sesionParaReinicio({ soloLectura: true }),
  ]);
  const conContrasena = usaContrasena(usuario);
  // La dirección sola no elige nada ni saltea pasos: solo una vuelta de Google firmada para esta persona, empresa y modo.
  const vuelve = consulta.google === 'ok' && !conContrasena && modo && await confirmacionDeGoogle({ usuario: persona.id, sujeto: sujetoId, modo });
  const google: VueltaGoogle = !consulta.google ? null : vuelve ? 'ok' : consulta.google === 'otra-cuenta' ? 'otra-cuenta' : 'error';

  return (
    <DisposicionLibro libroId={libroId} sujetoId={sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes}>
      <VistaDeSesion>
        <VistaReiniciar
          key={libroId} previa={previa} conContrasena={conContrasena} modoInicial={vuelve ? modo : null} google={google}
          empresa={{ libroId, sujetoId, negocio, otras: libros.length > 1, secundaria: libros.length > 1 && cuestionario.sujeto?.id !== sujetoId }}
        />
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

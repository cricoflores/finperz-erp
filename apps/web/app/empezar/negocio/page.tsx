import { consultarEstructura, consultarSujeto, ErrorOperacion } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { leerCuestionario } from '../cuestionario';
import { EncabezadoDePaso, Pasos } from '../pasos';
import { FormularioNegocio } from './formulario';

type VistaPendiente = {
  sujeto_id: string;
  nombre: string;
  siguiente_paso: 'negocio' | 'estructura' | null;
};

export default async function PasoNegocio({ searchParams }: { searchParams: Promise<{ sujeto?: string }> }) {
  const { persona, cuestionario } = await leerCuestionario();
  const { sujeto: parametro } = await searchParams;
  const sujetoPendiente = typeof parametro === 'string' && parametro.trim() ? parametro.trim() : null;

  if (sujetoPendiente) {
    let vista: VistaPendiente;
    let cuitInicial = '';
    try {
      vista = (await consultarEstructura(persona, sujetoPendiente)) as unknown as VistaPendiente;
      if (vista.siguiente_paso === 'negocio') {
        const sujeto = (await consultarSujeto(persona, vista.sujeto_id, null)) as unknown as { cuit: string | null };
        cuitInicial = sujeto.cuit ?? '';
      }
    } catch (error) {
      if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
      const mensaje = error instanceof ErrorOperacion ? error.message : 'No pudimos cargar el negocio.';
      return (
        <Disposicion vista="recorrido">
          <VistaDeSesion>
            <Pasos actual={3} />
            <EncabezadoDePaso numero={3} titulo="Tu negocio"
              bajada="Contanos qué es y cómo está armado. Con eso elegimos el plan de cuentas y las preguntas que siguen." />
            <div className="error" role="alert"><p>{mensaje}</p></div>
            <div className="acciones">
              <Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link>
            </div>
          </VistaDeSesion>
        </Disposicion>
      );
    }
    if (vista.siguiente_paso === 'estructura') redirect(`/empezar/estructura?sujeto=${encodeURIComponent(vista.sujeto_id)}`);
    if (vista.siguiente_paso === null) redirect('/empezar/resumen');
    return (
      <Disposicion vista="recorrido">
        <VistaDeSesion key={vista.sujeto_id}>
          <Pasos actual={3} />
          <EncabezadoDePaso numero={3} titulo={`Tu negocio · ${vista.nombre}`}
            bajada="Contanos qué es y cómo está armado. Con eso elegimos el plan de cuentas y las preguntas que siguen." />
          <FormularioNegocio sinNegocio={false} avisoDeArca={cuestionario.arca.aviso}
            sujetoId={vista.sujeto_id} nombreInicial={vista.nombre} cuitInicial={cuitInicial} />
        </VistaDeSesion>
      </Disposicion>
    );
  }

  if (cuestionario.sujeto) redirect(cuestionario.siguiente_paso === 'estructura' ? '/empezar/estructura' : '/empezar/resumen');
  if (!cuestionario.nombre) redirect('/empezar/vos');
  if (!cuestionario.finanzas) redirect('/empezar/finanzas');
  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <Pasos actual={3} />
        <EncabezadoDePaso numero={3} titulo="¿Llevás tu negocio?"
          bajada="Contanos qué es y cómo está armado. Con eso elegimos el plan de cuentas y las preguntas que siguen." />
        <FormularioNegocio sinNegocio={cuestionario.negocio?.lleva_negocio === false} avisoDeArca={cuestionario.arca.aviso} />
      </VistaDeSesion>
    </Disposicion>
  );
}

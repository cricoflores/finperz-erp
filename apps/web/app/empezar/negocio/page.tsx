import { redirect } from 'next/navigation';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { leerCuestionario } from '../cuestionario';
import { EncabezadoDePaso, Pasos } from '../pasos';
import { FormularioNegocio } from './formulario';

export default async function PasoNegocio() {
  const { cuestionario } = await leerCuestionario();
  if (cuestionario.sujeto) redirect('/empezar/resumen');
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

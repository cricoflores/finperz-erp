import { redirect } from 'next/navigation';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { leerCuestionario } from '../cuestionario';
import { EncabezadoDePaso, Pasos } from '../pasos';
import { FormularioVos } from './formulario';

export default async function PasoVos() {
  const { cuestionario } = await leerCuestionario();
  if (cuestionario.sujeto) redirect('/empezar/resumen');
  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <Pasos actual={1} />
        <EncabezadoDePaso numero={1} titulo="¿Cómo te llamás?"
          bajada="Así te saludamos y así figurás como titular en el libro. También contanos quién te ayuda con los números." />
        <FormularioVos nombreGuardado={cuestionario.nombre} profesionalesGuardados={cuestionario.profesionales} />
      </VistaDeSesion>
    </Disposicion>
  );
}

import { redirect } from 'next/navigation';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { leerCuestionario } from '../cuestionario';
import { EncabezadoDePaso, Pasos } from '../pasos';
import { FormularioFinanzas } from './formulario';

export default async function PasoFinanzas() {
  const { cuestionario } = await leerCuestionario();
  if (cuestionario.sujeto) redirect('/empezar/resumen');
  if (!cuestionario.nombre) redirect('/empezar/vos');
  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <Pasos actual={2} />
        <EncabezadoDePaso numero={2} titulo={`${cuestionario.nombre}, ¿llevás tus finanzas personales?`}
          bajada="Si tu negocio y tu bolsillo se mezclan (una tarjeta tuya que paga cosas del café, plata que sacás para vos), conviene que finperz sepa qué cuentas tenés." />
        <FormularioFinanzas guardadas={cuestionario.finanzas} />
      </VistaDeSesion>
    </Disposicion>
  );
}

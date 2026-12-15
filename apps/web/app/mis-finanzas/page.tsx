import { consultarMisFinanzas } from '@finperz/motor';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../auth/sesion';
import { Disposicion } from '../disposicion';
import { esMesValido } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { VistaMisFinanzas } from './vista-mis-finanzas';

type Parametros = Promise<{ mes?: string | string[] }>;

// GET puro: nunca inicializa ni crea el libro personal al cargar la página (decisión de Cristian en #141).
export default async function PaginaMisFinanzas({ searchParams }: { searchParams?: Parametros }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const params = searchParams ? await searchParams : undefined;
  const mesParam = typeof params?.mes === 'string' && esMesValido(params.mes) ? params.mes : null;

  const estado = await consultarMisFinanzas(persona, mesParam);

  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <VistaMisFinanzas estado={estado} />
      </VistaDeSesion>
    </Disposicion>
  );
}

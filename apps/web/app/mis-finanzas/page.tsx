import { randomUUID } from 'node:crypto';
import { consultarMisFinanzas, ejecutarComando } from '@finperz/motor';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../auth/sesion';
import { Disposicion } from '../disposicion';
import { esMesValido } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { VistaMisFinanzas } from './vista-mis-finanzas';

type Parametros = Promise<{ mes?: string | string[] }>;

export default async function PaginaMisFinanzas({ searchParams }: { searchParams?: Parametros }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const params = searchParams ? await searchParams : undefined;
  const mesParam = typeof params?.mes === 'string' && esMesValido(params.mes) ? params.mes : null;

  let estado = await consultarMisFinanzas(persona, mesParam);
  if (!estado.inicializado) {
    await ejecutarComando(persona, 'inicializar_mis_finanzas', randomUUID(), {});
    estado = await consultarMisFinanzas(persona, mesParam);
  }

  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <VistaMisFinanzas estado={estado} />
      </VistaDeSesion>
    </Disposicion>
  );
}

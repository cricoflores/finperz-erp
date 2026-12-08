import { listarCostosFudoPendientes, listarPropuestas } from '@finperz/motor';

import { responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

// La IA lee la bandeja con los permisos del usuario en cuyo nombre actúa.
export function GET(request: Request, { params }: Contexto) {
  const consulta = new URL(request.url).searchParams;
  return responder(request, async (actor) => consulta.get('tipo') === 'costos_fudo'
    ? listarCostosFudoPendientes(actor, (await params).id)
    : listarPropuestas(actor, (await params).id, consulta.get('estado')), 200, {
    permiteActorNoHumano: true,
  });
}

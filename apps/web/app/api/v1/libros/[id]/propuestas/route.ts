import { listarPropuestas } from '@finperz/motor';

import { responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

// La IA lee la bandeja con los permisos del usuario en cuyo nombre actúa.
export function GET(request: Request, { params }: Contexto) {
  const estado = new URL(request.url).searchParams.get('estado');
  return responder(request, async (actor) => listarPropuestas(actor, (await params).id, estado), 200, {
    permiteActorNoHumano: true,
  });
}

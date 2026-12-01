import { prepararCierre } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => prepararCierre(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }), 201, { permiteActorNoHumano: true });
}

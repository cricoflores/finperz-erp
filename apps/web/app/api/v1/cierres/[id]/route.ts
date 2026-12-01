import { aprobarCierre, consultarPedidoCierre } from '@finperz/motor';

import { clave, datos, responder } from '../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => consultarPedidoCierre(actor, (await params).id));
}

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => aprobarCierre(actor, clave(request), (await params).id, await datos(request)),
    200, { permiteActorNoHumano: true });
}

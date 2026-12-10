import { consultarResultadoMes } from '@finperz/motor';

import { responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const mes = new URL(request.url).searchParams.get('mes');
    return consultarResultadoMes(actor, (await params).id, mes);
  }, 200, { permiteActorNoHumano: true });
}

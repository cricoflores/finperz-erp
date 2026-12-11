import { consultarMayor } from '@finperz/motor';

import { responder } from '../../../../../respuesta';

type Contexto = { params: Promise<{ id: string; cuentaId: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { id, cuentaId } = await params;
    const mes = new URL(request.url).searchParams.get('mes');
    return consultarMayor(actor, id, cuentaId, mes);
  }, 200, { permiteActorNoHumano: true });
}

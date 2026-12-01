import { consultarPendientesCierre } from '@finperz/motor';

import { responder } from '../../../../../respuesta';

type Contexto = { params: Promise<{ id: string; mes: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { id, mes } = await params;
    return consultarPendientesCierre(actor, id, mes);
  });
}

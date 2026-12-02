import { consultarSaldo } from '@finperz/motor';

import { responder } from '../../../../../respuesta';

type Contexto = { params: Promise<{ id: string; cuentaId: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { id, cuentaId } = await params;
    return consultarSaldo(actor, id, cuentaId, new URL(request.url).searchParams.get('fecha'));
  });
}

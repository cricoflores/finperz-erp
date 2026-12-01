import { revocarCredencialAsistente } from '@finperz/motor';

import { clave, responder } from '../../../../respuesta';

type Contexto = { params: Promise<{ id: string; credencialId: string }> };

export function DELETE(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { id, credencialId } = await params;
    return revocarCredencialAsistente(actor, clave(request), id, credencialId);
  });
}

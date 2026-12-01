import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function PATCH(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'cambiar_llave_ia', clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }));
}

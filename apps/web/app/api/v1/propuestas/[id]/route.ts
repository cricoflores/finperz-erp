import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function PATCH(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'corregir_propuesta', clave(request), {
    ...await datos(request), propuesta_id: (await params).id,
  }));
}

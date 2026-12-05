import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function PUT(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'fijar_fecha_arranque', clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }));
}

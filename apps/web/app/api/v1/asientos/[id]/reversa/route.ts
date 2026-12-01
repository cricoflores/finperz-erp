import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'revertir_asiento', clave(request), {
    ...await datos(request), asiento_id: (await params).id,
  }), 201);
}

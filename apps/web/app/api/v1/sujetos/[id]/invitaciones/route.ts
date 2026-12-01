import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => ejecutarComando(actor, 'invitar_contador', clave(request), {
    ...await datos(request), sujeto_id: (await params).id,
  }), 201);
}

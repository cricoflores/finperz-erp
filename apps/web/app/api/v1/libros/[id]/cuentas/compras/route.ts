import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'crear_cuenta_compra', clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }), 201);
}

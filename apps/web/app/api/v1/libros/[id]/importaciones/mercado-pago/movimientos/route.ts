import { importarMovimientosMp, listarMovimientosMp } from '@finperz/motor';

import { clave, datos, responder } from '../../../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => listarMovimientosMp(actor, (await params).id));
}

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => importarMovimientosMp(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }), 201);
}

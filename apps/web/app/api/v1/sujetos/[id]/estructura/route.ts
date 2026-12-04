import { consultarEstructura, ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => consultarEstructura(actor, (await params).id));
}

export function PUT(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'guardar_estructura', clave(request), {
    ...await datos(request), sujeto_id: (await params).id,
  }));
}

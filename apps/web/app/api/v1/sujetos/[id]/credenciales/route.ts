import { crearCredencialAsistente, listarCredencialesAsistente } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => listarCredencialesAsistente(actor, (await params).id));
}

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => crearCredencialAsistente(actor, clave(request), {
    ...await datos(request), sujeto_id: (await params).id,
  }), 201);
}

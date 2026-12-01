import { consultarAsiento, rechazarCambioDeAsiento } from '@finperz/motor';

import { responder } from '../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => consultarAsiento(actor, (await params).id));
}

export function PATCH(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => rechazarCambioDeAsiento(actor, (await params).id));
}

export function DELETE(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => rechazarCambioDeAsiento(actor, (await params).id));
}

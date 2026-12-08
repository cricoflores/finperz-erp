import { configurarBilleteraMp, listarBilleterasMp } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => listarBilleterasMp(actor, (await params).id), 200, { permiteActorNoHumano: true });
}

export function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => configurarBilleteraMp(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }));
}

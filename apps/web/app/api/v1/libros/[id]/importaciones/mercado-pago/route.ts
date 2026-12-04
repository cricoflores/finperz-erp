import { importarCreditosMp } from '@finperz/motor';

import { clave, datos, responder } from '../../../../respuesta';

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => importarCreditosMp(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }), 201);
}

import { descartarCierrePreparado } from '@finperz/motor';

import { clave, datos, responder } from '../../../../../respuesta';

type Contexto = { params: Promise<{ id: string; mes: string }> };

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { id, mes } = await params;
    return descartarCierrePreparado(actor, clave(request), { ...await datos(request), libro_id: id, mes });
  });
}

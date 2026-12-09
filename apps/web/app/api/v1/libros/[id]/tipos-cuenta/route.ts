import { listarTiposCuenta } from '@finperz/motor';

import { responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => listarTiposCuenta(actor, (await params).id));
}

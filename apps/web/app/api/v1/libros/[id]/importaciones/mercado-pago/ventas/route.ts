import { importarVentasMp, listarVentasMp } from '@finperz/motor';

import { clave, datos, responder } from '../../../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => listarVentasMp(actor, (await params).id));
}

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => importarVentasMp(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }), 201);
}

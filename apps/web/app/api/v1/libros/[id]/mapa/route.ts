import { consultarMapaCobro, ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => consultarMapaCobro(actor, (await params).id));
}

export function PUT(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'guardar_mapa_cobro', clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }));
}

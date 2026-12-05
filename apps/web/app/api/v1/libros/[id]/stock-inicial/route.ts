import { consultarStockInicial, ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => consultarStockInicial(actor, (await params).id));
}

export function PUT(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'guardar_stock_inicial', clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }));
}

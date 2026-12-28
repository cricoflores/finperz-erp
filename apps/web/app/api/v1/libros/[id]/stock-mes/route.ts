import { consultarStockMes, ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) =>
    consultarStockMes(actor, (await params).id, new URL(request.url).searchParams.get('mes')), 200, { permiteActorNoHumano: true });
}

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'registrar_conteo_stock', clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }), 201);
}

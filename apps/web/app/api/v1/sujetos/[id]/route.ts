import { consultarSujeto, ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  const fecha = new URL(request.url).searchParams.get('fecha');
  return responder(request, async (actor) => consultarSujeto(actor, (await params).id, fecha));
}

export function PATCH(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'cambiar_condicion_fiscal', clave(request), {
    ...await datos(request), sujeto_id: (await params).id,
  }));
}

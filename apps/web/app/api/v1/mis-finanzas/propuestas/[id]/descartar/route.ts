import { ejecutarComando } from '@finperz/motor';
import { clave, datos, responder } from '../../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'descartar_propuesta_personal', clave(request), {
    ...await datos(request),
    propuesta_id: (await params).id,
  }));
}

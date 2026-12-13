import { proponerMovimientoPersonalPorChat } from '@finperz/motor';
import { clave, datos, responder } from '../../respuesta';

export function POST(request: Request) {
  return responder(
    request,
    async (actor) => proponerMovimientoPersonalPorChat(actor, clave(request), await datos(request)),
    201,
  );
}

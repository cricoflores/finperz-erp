import { ejecutarComando } from '@finperz/motor';
import { clave, datos, responder } from '../../respuesta';

export function POST(request: Request) {
  return responder(
    request,
    async (actor) => ejecutarComando(actor, 'crear_cuenta_personal', clave(request), await datos(request)),
    201,
  );
}

import { ejecutarComando } from '@finperz/motor';
import { clave, datos, responder } from '../../respuesta';

export function POST(request: Request) {
  return responder(
    request,
    async (actor) => ejecutarComando(actor, 'registrar_operacion_vinculada', clave(request), await datos(request)),
    201,
  );
}

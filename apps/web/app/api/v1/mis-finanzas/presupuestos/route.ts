import { ejecutarComando } from '@finperz/motor';
import { clave, datos, responder } from '../../respuesta';

export function PUT(request: Request) {
  return responder(
    request,
    async (actor) => ejecutarComando(actor, 'fijar_presupuesto_personal', clave(request), await datos(request)),
  );
}

import { consultarMisFinanzas, ejecutarComando } from '@finperz/motor';
import { clave, datos, responder } from '../respuesta';

export function GET(request: Request) {
  return responder(request, async (actor) => {
    const mes = new URL(request.url).searchParams.get('mes');
    return consultarMisFinanzas(actor, mes);
  });
}

export function POST(request: Request) {
  return responder(
    request,
    async (actor) => ejecutarComando(actor, 'inicializar_mis_finanzas', clave(request), await datos(request)),
    201,
  );
}

import { ejecutarComando, listarSujetos } from '@finperz/motor';

import { clave, datos, responder } from '../respuesta';

export function GET(request: Request) {
  return responder(request, listarSujetos);
}

export function POST(request: Request) {
  return responder(request, async (actor) => ejecutarComando(actor, 'crear_sujeto', clave(request), await datos(request)), 201);
}

import { consultarCuestionario } from '@finperz/motor';

import { responder } from '../respuesta';

export function GET(request: Request) {
  return responder(request, consultarCuestionario);
}

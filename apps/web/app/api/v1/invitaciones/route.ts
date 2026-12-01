import { ejecutarComando, listarInvitaciones } from '@finperz/motor';

import { clave, datos, responder } from '../respuesta';

export function GET(request: Request) {
  return responder(request, listarInvitaciones);
}

export function POST(request: Request) {
  return responder(request, async (actor) => ejecutarComando(actor, 'aceptar_invitacion', clave(request), await datos(request)), 201);
}

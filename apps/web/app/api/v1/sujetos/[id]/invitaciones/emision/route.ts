import { ejecutarComando } from '@finperz/motor';

import { clave, responder } from '../../../../respuesta';

// Emite las invitaciones pendientes del sujeto. La ficha E la usa al abrir el libro.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => ejecutarComando(actor, 'emitir_invitaciones', clave(request), {
    sujeto_id: (await params).id,
  }));
}

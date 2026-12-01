import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

// Confirman una persona con permiso o la IA según la llave del libro; la base decide cuál.
export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'confirmar_propuestas', clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }), 201, { permiteActorNoHumano: true });
}

import { configurarPropinas } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

// Activar o desactivar propinas por empresa. Solo el dueño, como persona.
export function PUT(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => configurarPropinas(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }));
}

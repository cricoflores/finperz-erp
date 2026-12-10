import { fijarToleranciaDesvioMp } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

// Tolerancia del desvío MP en pesos (por defecto 0). Solo la cambia una persona.
export function PUT(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => fijarToleranciaDesvioMp(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }));
}

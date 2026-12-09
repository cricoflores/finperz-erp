import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../../../respuesta';

export function POST(request: Request, { params }: { params: Promise<{ id: string; propuestaId: string }> }) {
  return responder(request, async (actor) => {
    const { id, propuestaId } = await params;
    return ejecutarComando(actor, 'resolver_venta_fudo', clave(request), {
      ...await datos(request), libro_id: id, propuesta_id: propuestaId,
    });
  });
}

import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../../../respuesta';

export function POST(request: Request, { params }: { params: Promise<{ id: string; propuestaId: string }> }) {
  return responder(request, async (actor) => {
    const { id, propuestaId } = await params;
    const cuerpo = await datos(request).catch(() => ({}));
    return ejecutarComando(actor, 'descartar_anulacion_consumo_interno', clave(request), {
      ...cuerpo, libro_id: id, propuesta_id: propuestaId,
    });
  });
}

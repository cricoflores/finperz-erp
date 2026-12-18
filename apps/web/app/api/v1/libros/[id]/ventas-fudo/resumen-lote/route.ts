import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../../respuesta';

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => ejecutarComando(actor, 'confirmar_resumenes_ventas_fudo_lote', clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }));
}

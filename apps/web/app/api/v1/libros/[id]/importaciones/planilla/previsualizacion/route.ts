import { previsualizarImportacionPlanilla } from '@finperz/motor';

import { datos, responder } from '../../../../../respuesta';

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => previsualizarImportacionPlanilla(actor, {
    ...await datos(request), libro_id: (await params).id,
  }));
}

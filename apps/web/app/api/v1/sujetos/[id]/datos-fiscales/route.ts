import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

export function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => ejecutarComando(actor, 'completar_datos_fiscales', clave(request), {
    ...await datos(request), sujeto_id: (await params).id,
  }));
}

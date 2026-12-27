import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../../../respuesta';

type Contexto = { params: Promise<{ id: string; cuentaId: string }> };

export function PUT(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { id, cuentaId } = await params;
    return ejecutarComando(actor, 'asignar_tipo_gasto', clave(request), { ...await datos(request), libro_id: id, cuenta_id: cuentaId });
  });
}

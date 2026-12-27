import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../../../respuesta';

type Contexto = { params: Promise<{ id: string; cuentaId: string }> };

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { id, cuentaId } = await params;
    return ejecutarComando(actor, 'llevar_stock_cuenta', clave(request), { ...await datos(request), libro_id: id, cuenta_id: cuentaId });
  });
}

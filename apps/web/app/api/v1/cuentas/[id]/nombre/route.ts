import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

// Renombra una cuenta base o propia. El código y los asientos no cambian.
export function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => ejecutarComando(actor, 'renombrar_cuenta', clave(request), {
    ...await datos(request), cuenta_id: (await params).id,
  }));
}

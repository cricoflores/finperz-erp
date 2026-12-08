import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

// Crea una cuenta propia bajo la cuenta indicada, con el siguiente código libre.
export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => ejecutarComando(actor, 'crear_cuenta', clave(request), {
    ...await datos(request), cuenta_id: (await params).id,
  }), 201);
}

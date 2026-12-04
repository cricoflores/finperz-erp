import { ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return responder(request, async (actor) => ejecutarComando(actor, 'convertir_en_agrupadora', clave(request), {
    ...await datos(request), cuenta_id: (await params).id,
  }));
}

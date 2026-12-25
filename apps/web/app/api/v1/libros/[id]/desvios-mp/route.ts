import { consultarDesvioMp } from '@finperz/motor';

import { responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

// Aviso de desvío Fudo-cobradores (R1-B2): ?mes=AAAA-MM&billetera_id=… Solo lectura. En Delivery, billetera_id es la cuenta a liquidar y no sirve como filtro; con filtro por billetera, Delivery no se incluye.
export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const consulta = new URL(request.url).searchParams;
    return consultarDesvioMp(actor, (await params).id, consulta.get('mes') ?? '', consulta.get('billetera_id'));
  });
}

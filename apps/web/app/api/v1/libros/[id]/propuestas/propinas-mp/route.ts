import { consultarLotePropinasMp, ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

// Vista previa del grupo (elegibles, total, fuera con motivo y huella) y confirmación en lote solo para personas.
export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => consultarLotePropinasMp(actor, (await params).id), 200, {
    permiteActorNoHumano: true,
  });
}
export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'confirmar_lote_propinas_mp', clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }), 201);
}

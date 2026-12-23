import { consultarEstadoResultados } from '@finperz/motor';

import { responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const b = new URL(request.url).searchParams;
    const meses = b.getAll('meses').flatMap((v) => v.split(',')).map((v) => v.trim()).filter(Boolean);
    const mes = b.get('mes');
    return consultarEstadoResultados(actor, (await params).id, {
      meses: meses.length > 0 ? meses : mes ? [mes] : [],
      sucursal_id: b.get('sucursal_id') ?? undefined, turno_id: b.get('turno_id') ?? undefined,
    });
  }, 200, { permiteActorNoHumano: true });
}

import { consultarCotizaciones, registrarCotizacion } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  const consulta = new URL(request.url).searchParams;
  return responder(request, async (actor) => consultarCotizaciones(
    actor, (await params).id, consulta.get('fecha'), consulta.get('tipo'),
  ));
}

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => registrarCotizacion(actor, clave(request), {
    ...await datos(request), sujeto_id: (await params).id,
  }));
}

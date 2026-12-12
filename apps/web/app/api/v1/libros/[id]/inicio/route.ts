import { consultarInicioNegocio, guardarTableroInicio } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const mes = new URL(request.url).searchParams.get('mes');
    return consultarInicioNegocio(actor, (await params).id, mes);
  });
}

export function PUT(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => guardarTableroInicio(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }));
}

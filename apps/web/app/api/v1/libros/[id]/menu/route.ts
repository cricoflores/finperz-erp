import { consultarMenuEmpresa, guardarMenuEmpresa } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => consultarMenuEmpresa(actor, (await params).id));
}

export function PUT(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => guardarMenuEmpresa(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }));
}

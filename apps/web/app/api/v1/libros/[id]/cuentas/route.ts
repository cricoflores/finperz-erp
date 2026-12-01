import { ejecutarComando, listarCuentas } from '@finperz/motor';

import { clave, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => listarCuentas(actor, (await params).id));
}

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'cargar_plan_gastronomia', clave(request), {
    libro_id: (await params).id,
  }), 201);
}

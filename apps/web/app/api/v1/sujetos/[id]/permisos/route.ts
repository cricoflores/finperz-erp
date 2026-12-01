import { consultarPermiso, ejecutarComando } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  const permiso = new URL(request.url).searchParams.get('permiso');
  return responder(request, async (actor) => consultarPermiso(actor, (await params).id, permiso));
}

export function PATCH(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => ejecutarComando(actor, 'cambiar_permisos_contador', clave(request), {
    ...await datos(request), sujeto_id: (await params).id,
  }));
}

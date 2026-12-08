import { consultarCuenta, ejecutarComando } from '@finperz/motor';

import { clave, responder } from '../../../../respuesta';

type Contexto = { params: Promise<{ id: string; cuentaId: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { id, cuentaId } = await params;
    return consultarCuenta(actor, id, cuentaId);
  }, 200, { permiteActorNoHumano: true });
}

export function PATCH(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { id, cuentaId } = await params;
    return ejecutarComando(actor, 'desactivar_cuenta', clave(request), { libro_id: id, cuenta_id: cuentaId });
  });
}

export function DELETE(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { id, cuentaId } = await params;
    return ejecutarComando(actor, 'borrar_cuenta', clave(request), { libro_id: id, cuenta_id: cuentaId });
  });
}

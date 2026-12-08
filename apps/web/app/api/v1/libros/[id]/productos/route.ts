import { comandosProducto, ejecutarComando, ErrorOperacion, listarProductos } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => listarProductos(actor, (await params).id), 200, {
    permiteActorNoHumano: true,
  });
}

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const { comando, ...producto } = await datos(request);
    if (typeof comando !== 'string' || !Object.hasOwn(comandosProducto, comando)) {
      throw new ErrorOperacion('entrada', 'Elegí una operación válida del catálogo de productos.');
    }
    return ejecutarComando(actor, comando as keyof typeof comandosProducto, clave(request), {
      ...producto, libro_id: (await params).id,
    });
  }, 200, { permiteActorNoHumano: true });
}

import { clave, datos, responder } from '../../../api/v1/respuesta';
import { operarEnApp } from '../../../operaciones';

type Contexto = { params: Promise<{ operacion: string }> };

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => operarEnApp(
    actor, (await params).operacion, await datos(request), clave(request),
  ), 200, { canal: 'app' });
}

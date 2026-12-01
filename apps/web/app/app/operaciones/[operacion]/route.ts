import { clave, datos, responder } from '../../../api/v1/respuesta';
import { operarEnApp } from '../../../operaciones';

type Contexto = { params: Promise<{ operacion: string }> };

const actorIaPasaAlMotor = new Set(['listar_propuestas', 'confirmar_propuestas', 'preparar_cierre', 'aprobar_cierre']);

export async function POST(request: Request, { params }: Contexto) {
  const { operacion } = await params;
  return responder(request, async (actor) => operarEnApp(actor, operacion, await datos(request), clave(request)),
    200, { canal: 'app', permiteActorNoHumano: actorIaPasaAlMotor.has(operacion) });
}

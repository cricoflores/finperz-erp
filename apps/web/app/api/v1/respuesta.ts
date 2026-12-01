import { ErrorOperacion, UsuarioAutenticado } from '@finperz/motor';

const estado = {
  entrada: 400,
  sin_sesion: 401,
  prohibido: 403,
  no_encontrado: 404,
  conflicto: 409,
  correo_pendiente: 502,
};

export async function responder(
  request: Request,
  operacion: (usuario: UsuarioAutenticado) => Promise<unknown>,
  exito = 200,
  opciones: { permiteActorNoHumano?: boolean } = {},
) {
  const headers = { 'cache-control': 'no-store' };
  try {
    const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    const actor = await UsuarioAutenticado.desdeToken(token, 'api');
    if (!opciones.permiteActorNoHumano && actor.contexto.actor_tipo !== 'persona') {
      throw new ErrorOperacion('prohibido', 'No tenés permiso para esta operación.');
    }
    return Response.json(await operacion(actor), { status: exito, headers });
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      return Response.json({ error: error.message }, { status: estado[error.codigo], headers });
    }
    return Response.json({ error: 'No se pudo completar la operación.' }, { status: 500, headers });
  }
}

export async function datos(request: Request): Promise<Record<string, unknown>> {
  const contenido = await request.json().catch(() => null);
  if (!contenido || typeof contenido !== 'object' || Array.isArray(contenido)) {
    throw new ErrorOperacion('entrada', 'Se esperaba un objeto JSON.');
  }
  return contenido;
}

export function clave(request: Request) {
  return request.headers.get('idempotency-key');
}

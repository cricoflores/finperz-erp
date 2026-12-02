import { ErrorOperacion, UsuarioAutenticado } from '@finperz/motor';

const estado = {
  entrada: 400,
  sin_sesion: 401,
  prohibido: 403,
  no_encontrado: 404,
  conflicto: 409,
  correo_pendiente: 502,
};

export function detalleError(error: unknown) {
  return error instanceof ErrorOperacion
    ? { estado: estado[error.codigo], error: error.message }
    : { estado: 500, error: 'No se pudo completar la operación.' };
}

export function tokenBearer(request: Request) {
  return /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
}

export async function responder(
  request: Request,
  operacion: (usuario: UsuarioAutenticado) => Promise<unknown>,
  exito = 200,
  opciones: { permiteActorNoHumano?: boolean; canal?: 'app' | 'api' } = {},
) {
  const headers = { 'cache-control': 'no-store' };
  try {
    const actor = await UsuarioAutenticado.desdeToken(tokenBearer(request), opciones.canal ?? 'api');
    if (!opciones.permiteActorNoHumano && actor.contexto.actor_tipo !== 'persona') {
      throw new ErrorOperacion('prohibido', 'No tenés permiso para esta operación.');
    }
    return Response.json(await operacion(actor), { status: exito, headers });
  } catch (error) {
    const detalle = detalleError(error);
    return Response.json({ error: detalle.error }, { status: detalle.estado, headers });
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

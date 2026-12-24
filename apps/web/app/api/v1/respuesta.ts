import { ErrorOperacion, UsuarioAutenticado } from '@finperz/motor';

const estado = {
  entrada: 400,
  sin_sesion: 401,
  prohibido: 403,
  no_encontrado: 404,
  conflicto: 409,
  correo_pendiente: 502,
  demasiado_grande: 413,
  demasiadas_solicitudes: 429,
};

export function detalleError(error: unknown): { estado: number; error: string; formatoSugerido?: string } {
  if (!(error instanceof ErrorOperacion)) {
    return { estado: 500, error: 'No se pudo completar la operación.' };
  }
  return {
    estado: estado[error.codigo],
    error: error.message,
    ...(error.formatoSugerido ? { formatoSugerido: error.formatoSugerido } : {}),
  };
}

/** Encabezados de una respuesta de error: Retry-After en los 429 (G v4, L1, L2 y L4). */
export function encabezadosError(error: unknown): Record<string, string> {
  return error instanceof ErrorOperacion && error.codigo === 'demasiadas_solicitudes' && error.reintentarEn !== undefined
    ? { 'retry-after': String(error.reintentarEn) }
    : {};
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
    return Response.json({
      error: detalle.error,
      ...(detalle.formatoSugerido ? { formatoSugerido: detalle.formatoSugerido } : {}),
    }, { status: detalle.estado, headers: { ...headers, ...encabezadosError(error) } });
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

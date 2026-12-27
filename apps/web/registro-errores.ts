// Clasifica un error del servidor para el registro. Solo salen valores de listas cerradas o con formato
// verificado: nunca el mensaje, los encabezados, la URL ni otro dato del pedido.
export type CategoriaError = 'pool_agotado' | 'timeout_conexion' | 'migracion_faltante' | 'auth_fallo' | 'desconocido';

const CODIGOS_CONEXION = new Set(['CONNECT_TIMEOUT', 'ETIMEDOUT', 'ECONNRESET']);
const CODIGO_AUTH = 'UND_ERR_CONNECT_TIMEOUT';
const CODIGOS_MIGRACION = new Set(['42703', '42P01', '42883']);
const METODOS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const TIPOS_RUTA = new Set(['render', 'route', 'action', 'proxy']);
const SQLSTATE = /^(?=.*\d)[0-9A-Z]{5}$/;
const DIGEST = /^[0-9a-f]{1,64}(?:@E\d{1,6})?$/i;
// Una ruta de Next: tramos fijos en minúscula, grupos y parámetros sin resolver, como /libros/[id].
const TRAMO_RUTA = /^(?:[a-z_]+(?:[-.][a-z_]+)*|v\d{1,2}|\([\w-]+\)|\[{1,2}(?:\.{3})?\w+\]{1,2})$/;
const NIVELES_DE_CAUSA = 4;

function campo(valor: unknown, nombre: 'name' | 'code' | 'message' | 'cause' | 'digest'): unknown {
  return typeof valor === 'object' && valor !== null ? (valor as Record<string, unknown>)[nombre] : undefined;
}

function texto(valor: unknown): string {
  return typeof valor === 'string' ? valor : '';
}

export function clasificarError(error: unknown): { categoria: CategoriaError; codigo: string | null } {
  const cadena: { nombre: string; codigo: string; mensaje: string }[] = [];
  for (let actual = error; actual && cadena.length < NIVELES_DE_CAUSA; actual = campo(actual, 'cause')) {
    cadena.push({
      nombre: texto(campo(actual, 'name')), codigo: texto(campo(actual, 'code')), mensaje: texto(campo(actual, 'message')),
    });
  }

  const codigo = cadena.map((e) => e.codigo)
    .find((c) => SQLSTATE.test(c) || CODIGOS_CONEXION.has(c) || c === CODIGO_AUTH) ?? null;
  const alguno = (condicion: (e: (typeof cadena)[number]) => boolean) => cadena.some(condicion);

  // Auth va primero: su falla de red puede traer adentro un ECONNRESET o un ETIMEDOUT.
  if (alguno((e) => e.nombre === 'AuthRetryableFetchError' || e.mensaje === 'fetch failed' || e.codigo === CODIGO_AUTH)) {
    return { categoria: 'auth_fallo', codigo };
  }
  // El pooler de Supabase avisa el tope con XX000, que es genérico: solo cuenta junto con su marca.
  if (alguno((e) => e.codigo === '53300' || (e.codigo === 'XX000' && e.mensaje.includes('EMAXCONNSESSION')))) {
    return { categoria: 'pool_agotado', codigo };
  }
  if (alguno((e) => CODIGOS_CONEXION.has(e.codigo))) return { categoria: 'timeout_conexion', codigo };
  if (alguno((e) => CODIGOS_MIGRACION.has(e.codigo))) return { categoria: 'migracion_faltante', codigo };
  return { categoria: 'desconocido', codigo };
}

function rutaSegura(ruta: string): string {
  return ruta.split(/[?#]/, 1)[0].split('/')
    .map((tramo) => (tramo === '' || TRAMO_RUTA.test(tramo) ? tramo : '[oculto]')).join('/');
}

export function lineaDeError(
  error: unknown,
  pedido: Readonly<{ method: string }>,
  contexto: Readonly<{ routePath: string; routeType: string }>,
): string {
  const digest = texto(campo(error, 'digest'));
  return JSON.stringify({
    ...clasificarError(error),
    digest: DIGEST.test(digest) ? digest : null,
    ruta: rutaSegura(contexto.routePath),
    tipo_ruta: TIPOS_RUTA.has(contexto.routeType) ? contexto.routeType : null,
    metodo: METODOS.has(pedido.method) ? pedido.method : null,
  });
}

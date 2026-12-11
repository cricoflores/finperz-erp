const PROTOCOLOS_PERMITIDOS = new Set(['postgresql:', 'postgres:']);
const USUARIO_POOLER = /^finperz_motor\.([a-z0-9]{20})$/;
const HOST_POOLER_SUPABASE =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.pooler\.supabase\.com$/;

function parsearUrlSegura(valor: string, mensajeError: string): URL {
  try {
    return new URL(valor);
  } catch {
    throw new Error(mensajeError);
  }
}

export function validarUrlMotor(valor: string | undefined, supabaseUrl?: string): URL {
  if (!valor) {
    throw new Error('Falta FINPERZ_DATABASE_URL.');
  }

  const url = parsearUrlSegura(valor, 'FINPERZ_DATABASE_URL no es una URL válida.');

  if (!PROTOCOLOS_PERMITIDOS.has(url.protocol)) {
    throw new Error('FINPERZ_DATABASE_URL debe usar protocolo postgresql: o postgres:.');
  }

  if (url.search || url.hash || valor.includes('?') || valor.includes('#')) {
    throw new Error('FINPERZ_DATABASE_URL no admite parámetros ni fragmentos.');
  }

  if (url.username === 'finperz_motor') {
    return url;
  }

  const coincidencia = USUARIO_POOLER.exec(url.username);
  if (!coincidencia) {
    throw new Error('FINPERZ_DATABASE_URL requiere el rol finperz_motor o el usuario del Session pooler finperz_motor.<id>.');
  }

  const proyectoId = coincidencia[1];

  if (!HOST_POOLER_SUPABASE.test(url.hostname)) {
    throw new Error('El usuario del Session pooler solo se permite con host *.pooler.supabase.com.');
  }

  if (url.port !== '5432') {
    throw new Error('El Session pooler requiere puerto 5432.');
  }

  if (url.pathname !== '/postgres') {
    throw new Error('El Session pooler requiere la base /postgres.');
  }

  if (!supabaseUrl) {
    throw new Error('Falta FINPERZ_SUPABASE_URL para validar el proyecto del Session pooler.');
  }

  const supa = parsearUrlSegura(supabaseUrl, 'FINPERZ_SUPABASE_URL no es una URL válida.');
  if (
    supa.protocol !== 'https:' ||
    supa.port !== '' ||
    (supa.pathname !== '' && supa.pathname !== '/') ||
    supa.search !== '' ||
    supa.hash !== '' ||
    supabaseUrl.includes('?') ||
    supabaseUrl.includes('#') ||
    supa.hostname !== `${proyectoId}.supabase.co`
  ) {
    throw new Error('El proyecto de FINPERZ_DATABASE_URL no coincide con FINPERZ_SUPABASE_URL.');
  }

  return url;
}

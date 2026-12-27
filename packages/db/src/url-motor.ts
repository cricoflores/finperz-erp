const PROTOCOLOS_PERMITIDOS = new Set(['postgresql:', 'postgres:']);
const HOSTS_LOCALES = new Set(['127.0.0.1', 'localhost', '[::1]']);
const USUARIO_POOLER = /^finperz_motor\.([a-z0-9]{20})$/;
const HOST_POOLER_SUPABASE =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.pooler\.supabase\.com$/;
const HOST_DIRECTO_SUPABASE = /^db\.([a-z0-9]{20})\.supabase\.co$/;

export type OpcionesConexionMotor = Readonly<{
  href: string;
  opciones: Readonly<{
    max: number;
    connect_timeout: number;
    idle_timeout?: number;
    max_lifetime?: number;
    ssl?: 'require';
    prepare?: false;
  }>;
}>;

const PUERTO_TRANSACTION_POOLER = '6543';
const PUERTOS_POOLER = new Set(['5432', PUERTO_TRANSACTION_POOLER]);

// El pooler de Supabase reparte pocas plazas entre todas las instancias de la app: cada una pide
// pocas y las suelta apenas quedan ociosas (tiempos en segundos).
const OPCIONES_REMOTAS = {
  max: 3, idle_timeout: 10, connect_timeout: 10, max_lifetime: 300, ssl: 'require',
} as const;

function esHostLocal(hostname: string): boolean {
  return HOSTS_LOCALES.has(hostname);
}

function parsearUrlSegura(valor: string, mensajeError: string): URL {
  try {
    return new URL(valor);
  } catch {
    throw new Error(mensajeError);
  }
}

function validarProyectoSupabase(proyectoId: string, supabaseUrl: string | undefined): void {
  if (!supabaseUrl) {
    throw new Error('Falta FINPERZ_SUPABASE_URL para validar el proyecto de Supabase.');
  }

  const supa = parsearUrlSegura(supabaseUrl, 'FINPERZ_SUPABASE_URL no es una URL válida.');
  if (
    supa.protocol !== 'https:' ||
    supa.port !== '' ||
    supa.username !== '' ||
    supa.password !== '' ||
    (supa.pathname !== '' && supa.pathname !== '/') ||
    supa.search !== '' ||
    supa.hash !== '' ||
    supabaseUrl.includes('?') ||
    supabaseUrl.includes('#') ||
    supa.hostname !== `${proyectoId}.supabase.co`
  ) {
    throw new Error('El proyecto de FINPERZ_DATABASE_URL no coincide con FINPERZ_SUPABASE_URL.');
  }
}

/** `puerto` (FINPERZ_DATABASE_PUERTO) reemplaza el de la URL, solo en el pooler de Supabase; en local se ignora. */
export function validarUrlMotor(valor: string | undefined, supabaseUrl?: string, puerto?: string): URL {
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

  if (puerto && !PUERTOS_POOLER.has(puerto)) {
    throw new Error('FINPERZ_DATABASE_PUERTO solo admite 5432 o 6543.');
  }

  if (url.username === 'finperz_motor') {
    if (esHostLocal(url.hostname)) {
      return url;
    }
    const coincidenciaDirecta = HOST_DIRECTO_SUPABASE.exec(url.hostname);
    if (!coincidenciaDirecta) {
      throw new Error('La conexión directa remota solo se permite con host db.<id>.supabase.co.');
    }
    if (url.port !== '5432' || puerto === PUERTO_TRANSACTION_POOLER) {
      throw new Error('La conexión directa a Supabase requiere puerto 5432.');
    }
    if (url.pathname !== '/postgres') {
      throw new Error('La conexión directa a Supabase requiere la base /postgres.');
    }
    validarProyectoSupabase(coincidenciaDirecta[1], supabaseUrl);
    return url;
  }

  const coincidencia = USUARIO_POOLER.exec(url.username);
  if (!coincidencia) {
    throw new Error('FINPERZ_DATABASE_URL requiere el rol finperz_motor o el usuario del pooler finperz_motor.<id>.');
  }

  const proyectoId = coincidencia[1];

  if (!HOST_POOLER_SUPABASE.test(url.hostname)) {
    throw new Error('El usuario del pooler solo se permite con host *.pooler.supabase.com.');
  }

  if (puerto) {
    url.port = puerto;
  }
  if (!PUERTOS_POOLER.has(url.port)) {
    throw new Error('El pooler de Supabase requiere puerto 5432 (Session) o 6543 (Transaction).');
  }

  if (url.pathname !== '/postgres') {
    throw new Error('El pooler de Supabase requiere la base /postgres.');
  }

  validarProyectoSupabase(proyectoId, supabaseUrl);

  return url;
}

export function opcionesConexionMotor(
  valor: string | undefined, supabaseUrl?: string, puerto?: string,
): OpcionesConexionMotor {
  const url = validarUrlMotor(valor, supabaseUrl, puerto);
  if (esHostLocal(url.hostname)) {
    return { href: url.href, opciones: { max: 10, connect_timeout: 3 } };
  }
  // En modo transacción cada consulta puede caer en otra sesión de la base: ahí no sirven las sentencias preparadas.
  return {
    href: url.href,
    opciones: url.port === PUERTO_TRANSACTION_POOLER ? { ...OPCIONES_REMOTAS, prepare: false } : OPCIONES_REMOTAS,
  };
}

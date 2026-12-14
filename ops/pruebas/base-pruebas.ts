// Prepara una base de pruebas NUEVA (issue #119, paso 4) o actualiza una YA PREPARADA (issue #144).
// - revisar: valida los secretos, confirma que la API de datos está apagada y que la base no tiene nada de FINPERZ.
// - motor: habilita finperz_motor con LOGIN y verifica roles, migraciones y API de datos.
// - revisar-actualizacion: valida rama main (en Actions), secretos sin clave de motor, API apagada y base ya preparada con finperz_motor con LOGIN.
// - verificar: verifica roles, migraciones y API de datos tras supabase db push, sin tocar el login ni la clave de finperz_motor.
// Ningún mensaje lleva valores de secretos. La clave del motor nunca viaja en texto plano a la base:
// se manda el verificador SCRAM-SHA-256 calculado acá, así tampoco queda en los registros del servidor.
import { createHmac, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import postgres, { type Sql } from 'postgres';

export const secretosPruebas = [
  'FINPERZ_PRUEBAS_DATABASE_URL', 'FINPERZ_PRUEBAS_MOTOR_CLAVE', 'FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY',
] as const;

export const secretosActualizacion = [
  'FINPERZ_PRUEBAS_DATABASE_URL', 'FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY',
] as const;

// Roles que crean las migraciones. En pruebas solo finperz_motor tiene login
// (en el piloto, finperz_lectura_saldos lo recibe a mano para las copias).
export const rolesEsperados = ['finperz_motor', 'finperz_cotizador', 'finperz_aprobador', 'finperz_mcp', 'finperz_lectura_saldos'];

export type Conexion = { ref: string; claveAdmin: string; claveCruda: string };

// La conexión de administración del Session pooler de São Paulo: postgres.<ref>@aws-N-sa-east-1.pooler.supabase.com:5432/postgres.
// Sin recortar: supabase db push recibe el secreto tal cual, así que un espacio o salto de línea se rechaza acá.
export function validarUrlAdmin(texto: string): Conexion {
  if (texto !== texto.trim()) {
    throw new Error('FINPERZ_PRUEBAS_DATABASE_URL tiene espacios o saltos de línea al principio o al final: volvé a cargar el secreto sin ellos.');
  }
  let url: URL;
  try {
    url = new URL(texto);
  } catch {
    throw new Error('FINPERZ_PRUEBAS_DATABASE_URL no es una dirección válida.');
  }
  const ref = /^postgres\.([a-z0-9]{20})$/.exec(url.username)?.[1];
  let claveAdmin = '';
  try {
    claveAdmin = decodeURIComponent(url.password);
  } catch { /* queda vacía y se informa abajo */ }
  const problemas = [
    ['postgresql:', 'postgres:'].includes(url.protocol) ? '' : 'tiene que empezar con postgresql://',
    ref ? '' : 'el usuario tiene que ser postgres.<id del proyecto>, el de administración del pooler',
    claveAdmin && !/YOUR-PASSWORD/i.test(claveAdmin) ? '' : 'falta la contraseña de la base (reemplazá [YOUR-PASSWORD])',
    /^aws-\d+-sa-east-1\.pooler\.supabase\.com$/.test(url.hostname) ? '' : 'tiene que ser el pooler de São Paulo (sa-east-1)',
    url.port === '5432' ? '' : 'tiene que ser el Session pooler, puerto 5432 (el 6543 es el Transaction pooler)',
    url.pathname === '/postgres' ? '' : 'la base tiene que ser postgres',
    url.search || url.hash ? 'no puede llevar nada después de ?' : '',
  ].filter(Boolean);
  if (problemas.length) throw new Error(`FINPERZ_PRUEBAS_DATABASE_URL: ${problemas.join('; ')}.`);
  return { ref: ref!, claveAdmin, claveCruda: url.password };
}

// Solo letras y números, para que entre sin escapes en la dirección de Vercel.
export function validarClaveMotor(clave: string, claveAdmin: string) {
  if (!/^[A-Za-z0-9]{32,}$/.test(clave)) {
    throw new Error('FINPERZ_PRUEBAS_MOTOR_CLAVE tiene que tener al menos 32 letras o números, sin símbolos.');
  }
  if (clave === claveAdmin) throw new Error('FINPERZ_PRUEBAS_MOTOR_CLAVE tiene que ser distinta de la contraseña de administración.');
}

// La llave publishable (o la anon), nunca la secret ni la service_role.
export function validarLlavePublica(llave: string) {
  if (!llave) throw new Error('Falta FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY.');
  if (llave.startsWith('sb_secret_')) throw new Error('FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY tiene que ser la llave publishable, no la secret.');
  const partes = llave.split('.');
  if (partes.length === 3) {
    let rol: unknown;
    try {
      rol = JSON.parse(Buffer.from(partes[1], 'base64url').toString()).role;
    } catch {
      rol = undefined;
    }
    if (rol !== 'anon') throw new Error('FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY tiene que ser la llave pública (anon), no la service_role.');
  }
}

export function leerEntorno(entorno: Record<string, string | undefined>) {
  const faltan = secretosPruebas.filter((nombre) => !entorno[nombre]?.trim());
  if (faltan.length) throw new Error(`Faltan secretos en el environment pruebas: ${faltan.join(', ')}. No se conectó a nada.`);
  const url = entorno.FINPERZ_PRUEBAS_DATABASE_URL!;
  const conexion = validarUrlAdmin(url);
  const claveMotor = entorno.FINPERZ_PRUEBAS_MOTOR_CLAVE!.trim();
  validarClaveMotor(claveMotor, conexion.claveAdmin);
  const llave = entorno.FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY!.trim();
  validarLlavePublica(llave);
  return { url, ...conexion, claveMotor, llave };
}

export function leerEntornoActualizacion(entorno: Record<string, string | undefined>) {
  const faltan = secretosActualizacion.filter((nombre) => !entorno[nombre]?.trim());
  if (faltan.length) throw new Error(`Faltan secretos en el environment pruebas: ${faltan.join(', ')}. No se conectó a nada.`);
  const url = entorno.FINPERZ_PRUEBAS_DATABASE_URL!;
  const conexion = validarUrlAdmin(url);
  const llave = entorno.FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY!.trim();
  validarLlavePublica(llave);
  return { url, ...conexion, llave };
}

export function validarRamaMain(entorno: Record<string, string | undefined>) {
  if (entorno.GITHUB_ACTIONS !== 'true') return;
  const ref = entorno.GITHUB_REF?.trim() ?? '';
  if (ref !== 'refs/heads/main') {
    throw new Error(`Este workflow solo se puede correr desde main (rama recibida: ${ref || 'vacía'}). No se conectó a nada.`);
  }
}

// Verificador SCRAM-SHA-256 en el formato que guarda Postgres (RFC 5802 y 7677).
export function verificadorScram(clave: string, sal = randomBytes(16), iteraciones = 4096) {
  const salada = pbkdf2Sync(clave.normalize('NFKC'), sal, iteraciones, 32, 'sha256');
  const hmac = (llave: Buffer, texto: string) => createHmac('sha256', llave).update(texto).digest();
  const guardada = createHash('sha256').update(hmac(salada, 'Client Key')).digest();
  const servidor = hmac(salada, 'Server Key');
  return `SCRAM-SHA-256$${iteraciones}:${sal.toString('base64')}$${guardada.toString('base64')}:${servidor.toString('base64')}`;
}

// La raíz /rest/v1/ no sirve: con una llave sb_publishable_ responde 401 aunque la API esté prendida
// (https://supabase.com/docs/guides/getting-started/api-keys). Se sondea una ruta de tabla que no existe:
// si contesta PostgREST (2xx o error con cuerpo de PostgREST), la API está expuesta. Solo se da por apagada
// con 404 o 502 y un cuerpo que no sea de PostgREST, o con 503 (PostgREST sin esquemas expuestos no sirve datos:
// es lo que respondió finperz-prueba con la Data API apagada, el 11/12). Cualquier otra cosa frena y muestra la evidencia.
export const RUTA_SONDA = '/rest/v1/finperz_sonda_inexistente?select=*&limit=0';

export function esCuerpoPostgrest(cuerpo: string) {
  try {
    const json = JSON.parse(cuerpo) as Record<string, unknown>;
    return typeof json === 'object' && json !== null && typeof json.code === 'string'
      && /^(PGRST\d+|[0-9A-Z]{5})$/.test(json.code) && ('message' in json || 'hint' in json || 'details' in json);
  } catch {
    return false;
  }
}

export async function problemaApiDatos(ref: string, llave: string, pedir: typeof fetch = fetch) {
  let codigo: number;
  let cuerpo: string;
  try {
    const respuesta = await pedir(`https://${ref}.supabase.co${RUTA_SONDA}`, {
      headers: { apikey: llave }, redirect: 'manual', signal: AbortSignal.timeout(15_000),
    });
    codigo = respuesta.status;
    cuerpo = (await respuesta.text()).slice(0, 2000);
  } catch {
    return 'No se pudo consultar la API de datos del proyecto.';
  }
  if (codigo === 503) return '';
  const postgrest = (codigo >= 200 && codigo < 300) || esCuerpoPostgrest(cuerpo);
  if (!postgrest && [404, 502].includes(codigo)) return '';
  const muestra = cuerpo.split(llave).join('[llave]').replace(/\s+/g, ' ').slice(0, 120);
  return postgrest
    ? `La API de datos está expuesta: la ruta de prueba responde ${codigo} desde PostgREST (${muestra}). Apagala en Project Settings → Data API.`
    : `No se pudo confirmar que la API de datos esté apagada: la ruta de prueba responde ${codigo} (${muestra}). Revisá la llave pública y Project Settings → Data API.`;
}

// Una base nueva de Supabase no tiene nada de FINPERZ. Los usuarios de auth están permitidos (paso 1.6 de la guía).
export async function problemasDeBaseNueva(sql: Sql) {
  const [estado] = await sql<{ usuario: string; privado: boolean; publico: number; roles: number; historial: boolean }[]>`
    select current_user as usuario,
      exists (select from pg_namespace where nspname = 'finperz_privado') as privado,
      (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')) as publico,
      (select count(*)::int from pg_roles where rolname like 'finperz\\_%') as roles,
      to_regclass('supabase_migrations.schema_migrations') is not null as historial`;
  const migraciones = estado.historial
    ? (await sql<{ n: number }[]>`select count(*)::int as n from supabase_migrations.schema_migrations`)[0].n : 0;
  return [
    estado.usuario === 'postgres' ? '' : 'la conexión no es la de administración (postgres)',
    estado.privado ? 'ya existe el esquema finperz_privado' : '',
    estado.publico ? `el esquema public ya tiene ${estado.publico} tablas o vistas` : '',
    estado.roles ? `ya existen ${estado.roles} roles finperz_*` : '',
    migraciones ? `ya hay ${migraciones} migraciones aplicadas` : '',
  ].filter(Boolean);
}

// Una base lista para actualizar ya pasó por «Preparar base de pruebas»: tiene esquema, migraciones y finperz_motor con login y contraseña.
export async function problemasDeBasePreparada(sql: Sql) {
  const [{ usuario }] = await sql<{ usuario: string }[]>`select current_user as usuario`;
  if (usuario !== 'postgres') return ['la conexión no es la de administración (postgres)'];
  const [estado] = await sql<{
    privado: boolean;
    historial: boolean;
    motorExiste: boolean;
    motorLogin: boolean;
    puedeLeerAuthid: boolean;
  }[]>`
    select exists (select from pg_namespace where nspname = 'finperz_privado') as privado,
      to_regclass('supabase_migrations.schema_migrations') is not null as historial,
      exists (select from pg_roles where rolname = 'finperz_motor') as "motorExiste",
      coalesce((select rolcanlogin from pg_roles where rolname = 'finperz_motor'), false) as "motorLogin",
      has_table_privilege(current_user, 'pg_catalog.pg_authid', 'SELECT') as "puedeLeerAuthid"`;
  const migraciones = estado.historial
    ? (await sql<{ n: number }[]>`select count(*)::int as n from supabase_migrations.schema_migrations`)[0].n : 0;
  // Si el administrador no puede leer pg_authid, no se da por válida la contraseña: se frena con un mensaje claro.
  const problemaMotor = !estado.motorExiste
    ? 'no existe el rol finperz_motor'
    : !estado.motorLogin
      ? 'finperz_motor no tiene login habilitado'
      : !estado.puedeLeerAuthid
        ? 'no se pudo verificar si finperz_motor tiene contraseña configurada (sin permiso para leer pg_catalog.pg_authid)'
        : !(await sql<{ tiene: boolean }[]>`
            select rolpassword is not null as tiene from pg_catalog.pg_authid where rolname = 'finperz_motor'`)[0]?.tiene
          ? 'finperz_motor no tiene contraseña configurada'
          : '';
  return [
    estado.privado ? '' : 'no existe el esquema finperz_privado',
    migraciones > 0 ? '' : 'no hay migraciones aplicadas todavía',
    problemaMotor,
  ].filter(Boolean);
}

export type FilaRol = { rolname: string; rolcanlogin: boolean; rolsuper: boolean; rolbypassrls: boolean; rolinherit: boolean };

export function problemasDeRoles(filas: FilaRol[]) {
  const problemas = rolesEsperados.filter((rol) => !filas.some((fila) => fila.rolname === rol)).map((rol) => `falta el rol ${rol}`);
  for (const fila of filas) {
    if (fila.rolsuper || fila.rolbypassrls || fila.rolinherit) problemas.push(`${fila.rolname} tiene privilegios administrativos o hereda`);
    const conLogin = fila.rolname === 'finperz_motor';
    if (fila.rolcanlogin !== conLogin) problemas.push(`${fila.rolname}: login ${fila.rolcanlogin ? 'habilitado' : 'deshabilitado'}, se esperaba ${conLogin ? 'habilitado' : 'deshabilitado'}`);
  }
  return problemas;
}

export function versionesDelRepo(carpeta = new URL('../../supabase/migrations/', import.meta.url)) {
  return readdirSync(carpeta).filter((archivo) => archivo.endsWith('.sql')).map((archivo) => archivo.split('_')[0]).sort();
}

export function problemasDeMigraciones(aplicadas: string[], delRepo: string[]) {
  const faltan = delRepo.filter((version) => !aplicadas.includes(version));
  const sobran = aplicadas.filter((version) => !delRepo.includes(version));
  return [
    faltan.length ? `faltan aplicar ${faltan.length} migraciones del repo (${faltan.join(', ')})` : '',
    sobran.length ? `hay ${sobran.length} migraciones que no están en el repo (${sobran.join(', ')})` : '',
  ].filter(Boolean);
}

export async function habilitarMotor(sql: Sql, claveMotor: string) {
  const [rol] = await sql<{ rolcanlogin: boolean }[]>`select rolcanlogin from pg_roles where rolname = 'finperz_motor'`;
  if (!rol) throw new Error('No existe el rol finperz_motor: las migraciones no se aplicaron.');
  if (rol.rolcanlogin) throw new Error('finperz_motor ya tiene login: esta base no es nueva. No se cambió nada.');
  const verificador = verificadorScram(claveMotor);
  if (!/^SCRAM-SHA-256\$4096:[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$/.test(verificador)) throw new Error('Verificador inválido.');
  await sql.unsafe(`alter role finperz_motor with login password '${verificador}'`);
}

export async function verificarBase(sql: Sql) {
  const roles = await sql<FilaRol[]>`
    select rolname, rolcanlogin, rolsuper, rolbypassrls, rolinherit from pg_roles where rolname like 'finperz\\_%' order by 1`;
  const aplicadas = (await sql<{ version: string }[]>`select version from supabase_migrations.schema_migrations order by 1`)
    .map((fila) => fila.version);
  return [...problemasDeRoles(roles), ...problemasDeMigraciones(aplicadas, versionesDelRepo())];
}

// GitHub enmascara cada secreto completo, no la contraseña que va adentro de la dirección.
// Se enmascaran las dos formas: la decodificada y la que aparece tal cual en la dirección.
export function lineasDeMascara(conexion: Pick<Conexion, 'claveAdmin' | 'claveCruda'>) {
  return [...new Set([conexion.claveAdmin, conexion.claveCruda])].filter(Boolean).map((clave) => `::add-mask::${clave}`);
}

// Solo el mensaje, nunca el objeto: algunos errores traen la dirección completa.
// Se tachan los secretos completos y la contraseña de administración suelta, decodificada y cruda.
export function mensajeSeguro(error: unknown, entorno: Record<string, string | undefined>) {
  let mensaje = error instanceof Error ? error.message : 'Error inesperado.';
  const valores: string[] = [];
  for (const nombre of secretosPruebas) valores.push(entorno[nombre]?.trim() ?? '');
  try {
    const { claveAdmin, claveCruda } = validarUrlAdmin((entorno.FINPERZ_PRUEBAS_DATABASE_URL ?? '').trim());
    valores.push(claveAdmin, claveCruda);
  } catch { /* la dirección ya era inválida y el mensaje no la incluye */ }
  // Primero los más largos, para que un valor contenido en otro no deje restos a la vista.
  for (const valor of [...new Set(valores)].filter(Boolean).sort((a, b) => b.length - a.length)) mensaje = mensaje.split(valor).join('***');
  return mensaje;
}

function fallar(titulo: string, problemas: string[]) {
  throw new Error(`${titulo}: ${problemas.join('; ')}.`);
}

export type Dependencias = {
  pedir?: typeof fetch;
  conectar?: (url: string) => Sql;
  escribir?: (linea: string) => void;
};

// TLS obligatorio: por esta conexión pasan la contraseña de administración y el alter role del motor.
export const opcionesPooler = { ssl: 'require', max: 1, connect_timeout: 15, prepare: false, onnotice: () => {} } as const;

export const conectarPooler = (url: string) => postgres(url, opcionesPooler);

const modosValidos = ['revisar', 'motor', 'revisar-actualizacion', 'verificar'] as const;
type Modo = (typeof modosValidos)[number];

function esModoActualizacion(modo: string) {
  return modo === 'revisar-actualizacion' || modo === 'verificar';
}

async function principal(modo: string, entorno: Record<string, string | undefined>, dependencias: Required<Dependencias>) {
  const { pedir, conectar, escribir } = dependencias;
  if (!modosValidos.includes(modo as Modo)) {
    throw new Error('Uso: node ops/pruebas/base-pruebas.ts revisar|motor|revisar-actualizacion|verificar');
  }
  const actualizacion = esModoActualizacion(modo);
  if (actualizacion) validarRamaMain(entorno);
  const datos = actualizacion ? leerEntornoActualizacion(entorno) : leerEntorno(entorno);
  // Antes de cualquier otra salida o conexión.
  if (entorno.GITHUB_ACTIONS === 'true') for (const linea of lineasDeMascara(datos)) escribir(linea);
  const api = await problemaApiDatos(datos.ref, datos.llave, pedir);
  if (api) fallar('API de datos', [api]);
  escribir('✓ API de datos apagada');
  const sql = conectar(datos.url);
  try {
    if (modo === 'revisar') {
      const problemas = await problemasDeBaseNueva(sql);
      if (problemas.length) fallar('La base no es nueva y no se tocó. Este workflow solo prepara un proyecto recién creado', problemas);
      escribir('✓ Base nueva, sin nada de FINPERZ: se pueden aplicar las migraciones');
    } else if (modo === 'motor') {
      await habilitarMotor(sql, (datos as ReturnType<typeof leerEntorno>).claveMotor);
      escribir('✓ finperz_motor habilitado con la clave del secreto');
      const problemas = await verificarBase(sql);
      if (problemas.length) fallar('Verificación', problemas);
      escribir(`✓ Roles en orden y ${versionesDelRepo().length} migraciones del repo aplicadas`);
    } else if (modo === 'revisar-actualizacion') {
      const problemas = await problemasDeBasePreparada(sql);
      if (problemas.length) {
        const vacia = problemas.includes('no existe el esquema finperz_privado') && problemas.includes('no hay migraciones aplicadas todavía');
        const sinPermisoClave = problemas.length === 1 && problemas[0].startsWith('no se pudo verificar si finperz_motor tiene contraseña configurada');
        const titulo = vacia
          ? 'La base no está preparada y no se tocó. Corré primero «Preparar base de pruebas»'
          : sinPermisoClave
            ? 'No se pudo verificar la contraseña de finperz_motor y la base no se tocó. Revisá los permisos de la conexión administrativa'
            : 'La base quedó a medio preparar y no se tocó. Borrá el proyecto de pruebas y creá uno nuevo para correr «Preparar base de pruebas»';
        fallar(titulo, problemas);
      }
      escribir('✓ Base ya preparada con finperz_motor habilitado: se pueden aplicar las migraciones nuevas');
    } else {
      const problemas = await verificarBase(sql);
      if (problemas.length) fallar('Verificación', problemas);
      escribir(`✓ Roles en orden y ${versionesDelRepo().length} migraciones del repo aplicadas`);
    }
  } finally {
    await sql.end();
  }
}

// Devuelve el código de salida. Cualquier error sale como una sola línea ::error, sin valores de secretos.
export async function ejecutar(modo: string, entorno: Record<string, string | undefined>, dependencias: Dependencias = {}) {
  const escribir = dependencias.escribir ?? ((linea: string) => console.log(linea));
  const titulo = esModoActualizacion(modo) ? 'Actualizar base de pruebas' : 'Preparar base de pruebas';
  try {
    await principal(modo, entorno, { pedir: fetch, conectar: conectarPooler, ...dependencias, escribir });
    return 0;
  } catch (error) {
    escribir(`::error title=${titulo}::${mensajeSeguro(error, entorno)}`);
    return 1;
  }
}

// Uso en GitHub Actions: node ops/pruebas/base-pruebas.ts revisar|motor|revisar-actualizacion|verificar.
if (import.meta.url === `file://${process.argv[1]}`) {
  process.exitCode = await ejecutar(process.argv[2] ?? '', process.env);
}

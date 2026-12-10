// Prepara una base de pruebas NUEVA (issue #119, paso 4). La usa el workflow «Preparar base de pruebas».
// - revisar: valida los secretos, confirma que la API de datos está apagada y que la base no tiene nada de FINPERZ.
// - motor: habilita finperz_motor con LOGIN y verifica roles, migraciones y API de datos.
// Ningún mensaje lleva valores de secretos. La clave del motor nunca viaja en texto plano a la base:
// se manda el verificador SCRAM-SHA-256 calculado acá, así tampoco queda en los registros del servidor.
import { createHmac, createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readdirSync } from 'node:fs';
import postgres, { type Sql } from 'postgres';

export const secretosPruebas = [
  'FINPERZ_PRUEBAS_DATABASE_URL', 'FINPERZ_PRUEBAS_MOTOR_CLAVE', 'FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY',
] as const;

// Roles que crean las migraciones. En pruebas solo finperz_motor tiene login
// (en el piloto, finperz_lectura_saldos lo recibe a mano para las copias).
export const rolesEsperados = ['finperz_motor', 'finperz_cotizador', 'finperz_aprobador', 'finperz_mcp', 'finperz_lectura_saldos'];

export type Conexion = { ref: string; claveAdmin: string; claveCruda: string };

// La conexión de administración del Session pooler de São Paulo: postgres.<ref>@aws-N-sa-east-1.pooler.supabase.com:5432/postgres.
export function validarUrlAdmin(texto: string): Conexion {
  let url: URL;
  try {
    url = new URL(texto.trim());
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
  const url = entorno.FINPERZ_PRUEBAS_DATABASE_URL!.trim();
  const conexion = validarUrlAdmin(url);
  const claveMotor = entorno.FINPERZ_PRUEBAS_MOTOR_CLAVE!.trim();
  validarClaveMotor(claveMotor, conexion.claveAdmin);
  const llave = entorno.FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY!.trim();
  validarLlavePublica(llave);
  return { url, ...conexion, claveMotor, llave };
}

// Verificador SCRAM-SHA-256 en el formato que guarda Postgres (RFC 5802 y 7677).
export function verificadorScram(clave: string, sal = randomBytes(16), iteraciones = 4096) {
  const salada = pbkdf2Sync(clave.normalize('NFKC'), sal, iteraciones, 32, 'sha256');
  const hmac = (llave: Buffer, texto: string) => createHmac('sha256', llave).update(texto).digest();
  const guardada = createHash('sha256').update(hmac(salada, 'Client Key')).digest();
  const servidor = hmac(salada, 'Server Key');
  return `SCRAM-SHA-256$${iteraciones}:${sal.toString('base64')}$${guardada.toString('base64')}:${servidor.toString('base64')}`;
}

// GET /rest/v1/ como en ops/piloto/verificar-checklist.sh: 404, 502 o 503 = apagada, sin datos.
export async function problemaApiDatos(ref: string, llave: string, pedir: typeof fetch = fetch) {
  let codigo: number;
  try {
    const respuesta = await pedir(`https://${ref}.supabase.co/rest/v1/`, {
      headers: { apikey: llave }, redirect: 'manual', signal: AbortSignal.timeout(15_000),
    });
    codigo = respuesta.status;
  } catch {
    return 'No se pudo consultar la API de datos del proyecto.';
  }
  return [404, 502, 503].includes(codigo) ? '' : `GET /rest/v1/ responde ${codigo}: la API de datos sigue expuesta. Apagala en Project Settings → Data API.`;
}

// Una base nueva de Supabase no tiene nada de FINPERZ. Los usuarios de auth están permitidos (paso 1.6 de la guía).
export async function problemasDeBaseNueva(sql: Sql) {
  const [estado] = await sql<{ usuario: string; privado: boolean; publico: number; roles: number; historial: boolean }[]>`
    select current_user as usuario,
      exists (select from pg_namespace where nspname = 'finperz_privado') as privado,
      (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')) as publico,
      (select count(*)::int from pg_roles where rolname like 'finperz\_%') as roles,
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
    select rolname, rolcanlogin, rolsuper, rolbypassrls, rolinherit from pg_roles where rolname like 'finperz\_%' order by 1`;
  const aplicadas = (await sql<{ version: string }[]>`select version from supabase_migrations.schema_migrations order by 1`)
    .map((fila) => fila.version);
  return [...problemasDeRoles(roles), ...problemasDeMigraciones(aplicadas, versionesDelRepo())];
}

function fallar(titulo: string, problemas: string[]) {
  throw new Error(`${titulo}: ${problemas.join('; ')}.`);
}

async function principal(modo: string, entorno: Record<string, string | undefined>) {
  if (modo !== 'revisar' && modo !== 'motor') throw new Error('Uso: node ops/pruebas/base-pruebas.ts revisar|motor');
  const datos = leerEntorno(entorno);
  // Enmascara la contraseña de administración suelta: GitHub solo enmascara el secreto completo.
  if (entorno.GITHUB_ACTIONS === 'true') for (const clave of new Set([datos.claveAdmin, datos.claveCruda])) console.log(`::add-mask::${clave}`);
  const api = await problemaApiDatos(datos.ref, datos.llave);
  if (api) fallar('API de datos', [api]);
  console.log('✓ API de datos apagada');
  const sql = postgres(datos.url, { ssl: 'require', max: 1, connect_timeout: 15, prepare: false, onnotice: () => {} });
  try {
    if (modo === 'revisar') {
      const problemas = await problemasDeBaseNueva(sql);
      if (problemas.length) fallar('La base no es nueva y no se tocó. Este workflow solo prepara un proyecto recién creado', problemas);
      console.log('✓ Base nueva, sin nada de FINPERZ: se pueden aplicar las migraciones');
    } else {
      await habilitarMotor(sql, datos.claveMotor);
      console.log('✓ finperz_motor habilitado con la clave del secreto');
      const problemas = await verificarBase(sql);
      if (problemas.length) fallar('Verificación', problemas);
      console.log(`✓ Roles en orden y ${versionesDelRepo().length} migraciones del repo aplicadas`);
    }
  } finally {
    await sql.end();
  }
}

// Uso en GitHub Actions: node ops/pruebas/base-pruebas.ts revisar|motor, con los secretos del environment pruebas.
if (import.meta.url === `file://${process.argv[1]}`) {
  const secretos = secretosPruebas.map((nombre) => process.env[nombre]?.trim()).filter((valor): valor is string => !!valor);
  try {
    await principal(process.argv[2] ?? '', process.env);
  } catch (error) {
    // Solo el mensaje, nunca el objeto: algunos errores traen la dirección completa.
    let mensaje = error instanceof Error ? error.message : 'Error inesperado.';
    for (const valor of secretos) mensaje = mensaje.split(valor).join('***');
    try {
      const { claveAdmin, claveCruda } = validarUrlAdmin(process.env.FINPERZ_PRUEBAS_DATABASE_URL ?? '');
      for (const clave of [claveAdmin, claveCruda]) mensaje = mensaje.split(clave).join('***');
    } catch { /* la dirección ya era inválida y el mensaje no la incluye */ }
    console.log(`::error title=Preparar base de pruebas::${mensaje}`);
    process.exitCode = 1;
  }
}

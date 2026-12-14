// Ayudantes compartidos por las pruebas de garantías que pasan por Auth local y la API.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';
import { Secret, TOTP } from 'otpauth';
import { expect, vi } from 'vitest';

import { cerrarConexion } from '../../packages/db/src';
import { conPostgres, urlPostgresDePrueba, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { despacharCorreos, envioPorAuth } from '../../ops/correos/despachar';

function urlLocal(valor: string) {
  const url = new URL(valor);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)) {
    throw new Error('Auth y el buzón de prueba tienen que estar en localhost.');
  }
  return url.origin;
}

export const api = urlLocal(process.env.FINPERZ_TEST_SUPABASE_URL ?? 'http://127.0.0.1:54321');
const buzon = urlLocal(process.env.FINPERZ_TEST_MAIL_URL ?? 'http://127.0.0.1:54324');

function clavePublicaLocal() {
  const propia = process.env.FINPERZ_TEST_SUPABASE_PUBLIC_KEY;
  if (propia) return propia;
  const estado = execFileSync('supabase', ['status', '--output', 'env'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const clave = /^(?:PUBLISHABLE_KEY|ANON_KEY)="?([^"\r\n]+)"?$/m.exec(estado)?.[1];
  if (!clave) throw new Error('No se encontró la llave pública de la instancia de prueba.');
  return clave;
}

export async function enlaceDeCorreo(correo: string) {
  const url = new URL('/view/latest.html', buzon);
  url.searchParams.set('query', `to:${correo}`);
  for (let intento = 0; intento < 25; intento += 1) {
    const resultado = await fetch(url, { redirect: 'error' });
    if (resultado.ok) {
      const html = await resultado.text();
      for (const [, href] of html.matchAll(/href=["']([^"']+)["']/gi)) {
        const enlace = new URL(href.replaceAll('&amp;', '&'), api);
        const tipo = enlace.searchParams.get('type');
        const token = enlace.searchParams.get('token');
        if (enlace.pathname === '/auth/v1/verify' && token && (tipo === 'signup' || tipo === 'magiclink' || tipo === 'email')) {
          return { token_hash: token, type: tipo };
        }
      }
      throw new Error('El correo local no contiene un enlace de acceso.');
    }
    if (resultado.status !== 404) throw new Error('No se pudo consultar el buzón local.');
    await setTimeout(200);
  }
  throw new Error('No llegó el correo de prueba.');
}

export function authDePrueba(clavePublica: string) {
  return createClient(api, clavePublica, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;
}

// Con el registro solo por invitación (#130), el operador habilita el correo inventado antes del alta.
// Si la cuenta ya existe no hace falta: entrar no crea usuarios.
export async function habilitarAlta(correo: string) {
  await conPostgres((bd) => bd`
    insert into finperz_privado.altas_autorizadas (correo)
    select lower(trim(${correo}::text))
    where not exists (select 1 from auth.users where lower(email) = lower(trim(${correo}::text)))
    on conflict (correo) do nothing`);
}

export async function entrar(correo: string, pedirCorreo: boolean) {
  const auth = authDePrueba(process.env.FINPERZ_SUPABASE_PUBLIC_KEY!);
  if (pedirCorreo) {
    await habilitarAlta(correo);
    const envio = await auth.signInWithOtp({ email: correo });
    if (envio.error) throw new Error(`Auth local no envió el enlace (${envio.error.code ?? envio.error.status}).`);
  } else {
    // Una invitación deja el correo en la cola: el despachador, aparte del motor, lo manda.
    await despacharCorreosDePrueba();
  }

  const verificacion = await auth.verifyOtp(await enlaceDeCorreo(correo));
  if (verificacion.error || !verificacion.data.session || !verificacion.data.user) {
    throw new Error(`Auth local no verificó el correo (${verificacion.error?.code ?? verificacion.error?.status}).`);
  }
  const factor = await auth.mfa.enroll({ factorType: 'totp' });
  if (factor.error) throw new Error(`Auth local no registró el segundo factor (${factor.error.code ?? factor.error.status}).`);
  const generador = new TOTP({ secret: Secret.fromBase32(factor.data.totp.secret) });
  const segundo = await auth.mfa.challengeAndVerify({ factorId: factor.data.id, code: generador.generate() });
  if (segundo.error) throw new Error(`Auth local no verificó el segundo factor (${segundo.error.code ?? segundo.error.status}).`);

  return {
    id: verificacion.data.user.id,
    aal1: verificacion.data.session.access_token,
    token: segundo.data.access_token,
    renovarToken: async () => {
      const renovacion = await auth.refreshSession();
      if (renovacion.error || !renovacion.data.session) {
        throw new Error(`Auth local no renovó la sesión (${renovacion.error?.code ?? renovacion.error?.status}).`);
      }
      return renovacion.data.session.access_token;
    },
    segundoFactor: () => ({ factor_id: factor.data.id, codigo: generador.generate() }),
    codigoIncorrecto: () => {
      const ahora = Date.now();
      const vigentes = [-30_000, 0, 30_000].map((diferencia) => generador.generate({ timestamp: ahora + diferencia }));
      return ['000000', '000001', '000002', '000003'].find((codigo) => !vigentes.includes(codigo))!;
    },
  };
}

export type Sesion = Awaited<ReturnType<typeof entrar>>;

export function solicitud(token: string, ruta: string, metodo = 'GET', contenido?: object, clave: string = randomUUID()) {
  return new Request(`http://127.0.0.1:3000/api/v1${ruta}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': clave },
    body: contenido && JSON.stringify(contenido),
  });
}

export async function conEstado(respuesta: Promise<Response>, esperado: number) {
  const res = await respuesta;
  const cuerpo = await res.json();
  expect(res.status, JSON.stringify(cuerpo)).toBe(esperado);
  return cuerpo;
}

export function contexto(id: string) {
  return { params: Promise.resolve({ id }) };
}

let rolPreparado = false;
let urlCorreos: string | undefined;

export function urlDelDespachador() {
  if (!urlCorreos) throw new Error('Llamá a prepararMotor antes de usar el rol del despachador.');
  return urlCorreos;
}

export async function despacharCorreosDePrueba() {
  if (!urlCorreos) throw new Error('Llamá a prepararMotor antes de despachar correos.');
  return despacharCorreos({ baseUrl: urlCorreos, enviar: envioPorAuth(api, process.env.FINPERZ_SUPABASE_PUBLIC_KEY!) });
}

// Habilita el rol del motor con una contraseña temporal y apunta el motor a la base de prueba.
// Los archivos de prueba corren de a uno (vitest.config.ts), así que no compiten por el rol.
export async function prepararMotor() {
  vi.stubEnv('FINPERZ_SUPABASE_URL', api);
  vi.stubEnv('FINPERZ_SUPABASE_PUBLIC_KEY', clavePublicaLocal());
  const contraseña = randomBytes(24).toString('hex');
  const url = urlPostgresDePrueba();
  url.username = 'finperz_motor';
  url.password = contraseña;

  await conPostgres(async (bd) => {
    const [rol] = await bd<{ rolcanlogin: boolean }[]>`select rolcanlogin from pg_roles where rolname = 'finperz_motor'`;
    if (!rol || rol.rolcanlogin) throw new Error('Usá una instancia de prueba sin credenciales de motor provisionadas.');
    await bd.unsafe(`alter role finperz_motor login password '${contraseña}'`);
    // El despachador de correos usa su propio rol mínimo, con otra contraseña temporal.
    await bd.unsafe(`alter role finperz_correos login password '${contraseña}-correos'`);
    // Cada archivo arranca con los contadores de límites del MCP en cero (G v4, L1, L2 y L4).
    await bd`truncate finperz_privado.uso_mcp, finperz_privado.mcp_en_curso, finperz_privado.intentos_mcp_fallidos`;
    rolPreparado = true;
  });
  vi.stubEnv('FINPERZ_DATABASE_URL', url.href);
  const correos = urlPostgresDePrueba();
  correos.username = 'finperz_correos';
  correos.password = `${contraseña}-correos`;
  urlCorreos = correos.href;
}

export async function liberarMotor() {
  try {
    await cerrarConexion();
    if (rolPreparado) {
      await conPostgres(async (bd) => {
        await bd`alter role finperz_motor nologin password null`;
        await bd`alter role finperz_correos nologin password null`;
      });
    }
    rolPreparado = false;
    urlCorreos = undefined;
  } finally {
    vi.unstubAllEnvs();
  }
}

// Corre la prueba dentro de una transacción que siempre se deshace.
export async function enTransaccionDePrueba(probar: (tx: TransaccionPrueba) => Promise<unknown>) {
  const deshacer = new Error('revertir los cambios de prueba');
  await conPostgres(async (bd) => {
    await expect(bd.begin(async (tx) => {
      await probar(tx);
      throw deshacer;
    })).rejects.toBe(deshacer);
  });
}

export async function comoUsuarioSQL(
  tx: TransaccionPrueba, usuarioId: string, contexto: { actor_tipo?: string; canal?: string; credencial_id?: string; agente_id?: string }, aal = 'aal2',
) {
  await tx`set local role authenticated`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: usuarioId, role: 'authenticated', aal, ...contexto })}, true)`;
}

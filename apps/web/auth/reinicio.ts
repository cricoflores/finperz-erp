import { createHmac, timingSafeEqual } from 'node:crypto';
import { ErrorOperacion, tienePrefijoDeAsistente } from '@finperz/motor';
import type { CookieMethodsServer } from '@supabase/ssr';
import type { User } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { listarLibrosVisibles } from '../app/libro-actual';
import { crearAuth, sinCache } from './cliente';
import { ingresoGoogleHabilitado, urlVueltaGoogle } from './google';
import { authDeOperacion, personaVerificada } from './sesion';

// Volver a probar quién sos antes de empezar de cero con una empresa (#497). Nunca toca la sesión actual.
export const cookieReinicioGoogle = 'finperz-reinicio-google';
const cookiePkce = 'finperz-reinicio-pkce';
const VIGENCIA_SEGUNDOS = 5 * 60;

export type ModoReinicio = 'todo' | 'movimientos';
export type PedidoReinicio = { usuario: string; sujeto: string; modo: ModoReinicio };
type Confirmacion = PedidoReinicio & { vence: number; token?: string };
type AuthReinicio = ReturnType<typeof crearAuth>;
type CrearAuth = (cookies: CookieMethodsServer, opciones?: Parameters<typeof crearAuth>[1]) => AuthReinicio;

/** Apagado si falta o si tiene cualquier valor distinto de 'true'. La base tiene además su propio interruptor. */
export function reinicioHabilitadoEnApp(): boolean {
  return process.env.FINPERZ_PERMITIR_REINICIO?.trim() === 'true';
}

function secretoDeReinicio(): string | null {
  const secreto = process.env.FINPERZ_REINICIO_SECRETO?.trim();
  return ingresoGoogleHabilitado() && secreto && secreto.length >= 32 ? secreto : null;
}

/** Quien tiene contraseña usa siempre contraseña, aunque también tenga Google. */
export function usaContrasena(usuario: Pick<User, 'identities'>) {
  return !!usuario.identities?.some(({ provider }) => provider === 'email');
}

/** La sesión actual, con el segundo factor hecho, y la cuenta tal como la tiene Auth. */
export async function sesionParaReinicio() {
  const auth = await authDeOperacion();
  const { data: { session } } = await auth.getSession();
  const persona = await personaVerificada(session?.access_token);
  const { data: { user } } = await auth.getUser(session?.access_token);
  if (!user?.email || user.id !== persona.id) throw new ErrorOperacion('sin_sesion', 'Necesitás iniciar sesión.');
  return { persona, usuario: user, correo: user.email };
}

const firmar = (contenido: string, secreto: string) => createHmac('sha256', secreto).update(contenido).digest();

function sellar(datos: Confirmacion, secreto: string) {
  const contenido = Buffer.from(JSON.stringify(datos)).toString('base64url');
  return `${contenido}.${firmar(contenido, secreto).toString('base64url')}`;
}

function abrir(valor: string | undefined, secreto: string | null): Confirmacion | null {
  const [contenido, firma] = valor?.split('.') ?? [];
  if (!secreto || !contenido || !firma) return null;
  const recibida = Buffer.from(firma, 'base64url');
  const esperada = firmar(contenido, secreto);
  if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) return null;
  const datos = JSON.parse(Buffer.from(contenido, 'base64url').toString('utf8')) as Confirmacion;
  return datos.vence > Date.now() ? datos : null;
}

const opcionesCookie = (url: string) => ({
  path: '/', httpOnly: true, sameSite: 'lax' as const, secure: new URL(url).protocol === 'https:', maxAge: VIGENCIA_SEGUNDOS,
});

/** La sesión de Google que confirmó este mismo pedido, o null si falta, venció o es de otro. */
export async function confirmacionDeGoogle(pedido: PedidoReinicio): Promise<string | null> {
  const datos = abrir((await cookies()).get(cookieReinicioGoogle)?.value, secretoDeReinicio());
  const coincide = datos?.usuario === pedido.usuario && datos.sujeto === pedido.sujeto && datos.modo === pedido.modo;
  return coincide ? datos.token ?? null : null;
}

export async function iniciarGoogleReinicio(pedido: PedidoReinicio, correo: string, crear: CrearAuth = crearAuth): Promise<string | null> {
  const secreto = secretoDeReinicio();
  const vuelta = urlVueltaGoogle();
  if (!secreto || !vuelta) return null;
  const almacen = await cookies();
  const auth = crear({
    getAll: () => [],
    setAll: (valores) => {
      for (const { name, value, options } of valores) almacen.set(name, value, { ...options, maxAge: VIGENCIA_SEGUNDOS });
    },
  }, { nombre: cookiePkce });
  const { data, error } = await auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${vuelta}/reinicio`, queryParams: { prompt: 'login', login_hint: correo } },
  });
  if (error || !data.url) return null;
  // Sin token todavía no confirma nada: solo recuerda qué pedido salió hacia Google.
  almacen.set(cookieReinicioGoogle, sellar({ ...pedido, vence: Date.now() + VIGENCIA_SEGUNDOS * 1000 }, secreto), opcionesCookie(vuelta));
  return data.url;
}

const responder = (status: number, location?: string) =>
  new NextResponse(null, { status, headers: { 'cache-control': sinCache, ...(location ? { location } : {}) } });

export async function manejarVueltaReinicio(pedido: Request, crear: CrearAuth = crearAuth): Promise<NextResponse> {
  const secreto = secretoDeReinicio();
  const vuelta = urlVueltaGoogle();
  if (!reinicioHabilitadoEnApp() || !secreto || !vuelta) return responder(404);
  const almacen = await cookies();
  const salida = abrir(almacen.get(cookieReinicioGoogle)?.value, secreto);
  if (!salida) return responder(303, '/configuracion/reiniciar?google=error');

  let persona;
  try {
    ({ persona } = await sesionParaReinicio());
  } catch (error) {
    if (error instanceof ErrorOperacion) return responder(303, '/entrar');
    throw error;
  }
  const libro = (await listarLibrosVisibles(persona)).find(({ sujetoId }) => sujetoId === salida.sujeto);
  if (salida.usuario !== persona.id || !libro?.esDueno) return responder(403);

  const pantalla = `/configuracion/reiniciar?libro=${libro.libroId}&modo=${salida.modo}&google=`;
  const cookiesPkce = almacen.getAll().filter(({ name }) => name.startsWith(cookiePkce));
  for (const { name } of cookiesPkce) almacen.delete(name);
  const codigo = new URL(pedido.url).searchParams.get('code')?.trim();
  if (!codigo) return responder(303, `${pantalla}error`);
  // La sesión que trae Google no se guarda como sesión de la app.
  const auth = crear({ getAll: () => cookiesPkce, setAll: () => {} }, { nombre: cookiePkce });
  const { data, error } = await auth.exchangeCodeForSession(codigo);
  if (error || !data.session) return responder(303, `${pantalla}error`);
  if (data.session.user.id !== persona.id) {
    await auth.signOut({ scope: 'local' });
    return responder(303, `${pantalla}otra-cuenta`);
  }
  almacen.set(cookieReinicioGoogle, sellar({
    usuario: persona.id, sujeto: salida.sujeto, modo: salida.modo,
    vence: Date.now() + VIGENCIA_SEGUNDOS * 1000, token: data.session.access_token,
  }, secreto), opcionesCookie(vuelta));
  return responder(303, `${pantalla}ok`);
}

/** Una sesión aparte y pasajera con la contraseña. Devuelve null si la contraseña no es de esta cuenta. */
export async function confirmarContrasena(usuario: string, correo: string, contrasena: string): Promise<string | null> {
  if (!contrasena || contrasena.length > 4096 || tienePrefijoDeAsistente(contrasena)) return null;
  const auth = crearAuth({ getAll: () => [], setAll: () => {} }, { nombre: cookiePkce });
  const { data, error } = await auth.signInWithPassword({ email: correo, password: contrasena });
  if (error && error.code !== 'invalid_credentials') throw error;
  return !error && data.user.id === usuario ? data.session.access_token : null;
}

/** El código abre el segundo factor en la sesión pasajera, y de ahí sale una persona con la hora de recién. */
export async function confirmarCodigo(usuario: User, token: string, codigo: string) {
  const auth = crearAuth({ getAll: () => [], setAll: () => {} }, { nombre: cookiePkce, token });
  for (const factor of usuario.factors ?? []) {
    if (factor.factor_type !== 'totp' || factor.status !== 'verified') continue;
    const { data, error } = await auth.mfa.challengeAndVerify({ factorId: factor.id, code: codigo });
    if (error && error.code !== 'mfa_verification_failed') throw error;
    if (data?.user.id === usuario.id) return personaVerificada(data.access_token);
  }
  return null;
}

/** Cierra solo la sesión pasajera. Si falla, vence sola. */
export async function cerrarSesionPasajera(token: string) {
  await crearAuth({ getAll: () => [], setAll: () => {} }, { nombre: cookiePkce }).admin.signOut(token, 'local').catch(() => {});
}

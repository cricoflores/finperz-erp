import { createHmac, timingSafeEqual } from 'node:crypto';
import { ErrorOperacion, tienePrefijoDeAsistente } from '@finperz/motor';
import type { CookieMethodsServer } from '@supabase/ssr';
import type { User } from '@supabase/supabase-js';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { listarLibrosVisibles } from '../app/libro-actual';
import { crearAuth, sinCache } from './cliente';
import { ingresoGoogleHabilitado, urlVueltaGoogle } from './google';
import { authDeOperacion, authDePantalla, personaVerificada } from './sesion';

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
  return process.env.FINPERZ_PERMITIR_REINICIO === 'true';
}

/** La clave de firma y la dirección de vuelta, o null si falta algo. Fuera de la computadora local exige HTTPS. */
function configuracionGoogle() {
  const secreto = process.env.FINPERZ_REINICIO_SECRETO?.trim();
  const vuelta = urlVueltaGoogle();
  if (!ingresoGoogleHabilitado() || !secreto || secreto.length < 32 || !vuelta) return null;
  const { protocol, hostname } = new URL(vuelta);
  return protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(hostname) ? { secreto, vuelta } : null;
}

const authSinCookies = (token?: string) => crearAuth({ getAll: () => [], setAll: () => {} }, { nombre: cookiePkce, token });

/** Quien tiene contraseña usa siempre contraseña, aunque también tenga Google. */
export function usaContrasena(usuario: Pick<User, 'identities'>) {
  return !!usuario.identities?.some(({ provider }) => provider === 'email');
}

/** La sesión actual, con el segundo factor hecho, y la cuenta tal como la tiene Auth. Una pantalla la pide con `soloLectura`: no puede escribir cookies. */
export async function sesionParaReinicio({ soloLectura = false } = {}) {
  const auth = await (soloLectura ? authDePantalla() : authDeOperacion());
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

function abrir(valor: string | undefined, secreto: string): Confirmacion | null {
  const [contenido, firma, ...resto] = valor?.split('.') ?? [];
  if (!contenido || !firma || resto.length) return null;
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
  const configuracion = configuracionGoogle();
  if (!configuracion) return null;
  const datos = abrir((await cookies()).get(cookieReinicioGoogle)?.value, configuracion.secreto);
  const coincide = datos?.usuario === pedido.usuario && datos.sujeto === pedido.sujeto && datos.modo === pedido.modo;
  return coincide ? datos.token ?? null : null;
}

export async function iniciarGoogleReinicio(pedido: PedidoReinicio, crear: CrearAuth = crearAuth): Promise<string | null> {
  const configuracion = configuracionGoogle();
  if (!configuracion) return null;
  const { secreto, vuelta } = configuracion;
  const almacen = await cookies();
  const auth = crear({
    getAll: () => [],
    setAll: (valores) => {
      for (const { name, value, options } of valores) almacen.set(name, value, { ...options, maxAge: VIGENCIA_SEGUNDOS });
    },
  }, { nombre: cookiePkce });
  const { data, error } = await auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: `${vuelta}/reinicio`, queryParams: { prompt: 'select_account' } },
  });
  if (error || !data.url) return null;
  // Sin token todavía no confirma nada: solo recuerda qué pedido salió hacia Google.
  almacen.set(cookieReinicioGoogle, sellar({ ...pedido, vence: Date.now() + VIGENCIA_SEGUNDOS * 1000 }, secreto), opcionesCookie(vuelta));
  return data.url;
}

const responder = (status: number, location?: string) =>
  new NextResponse(null, { status, headers: { 'cache-control': sinCache, ...(location ? { location } : {}) } });

export async function manejarVueltaReinicio(pedido: Request, crear: CrearAuth = crearAuth): Promise<NextResponse> {
  const configuracion = configuracionGoogle();
  if (!reinicioHabilitadoEnApp() || !configuracion) return responder(404);
  const { secreto, vuelta } = configuracion;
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
    await cerrarSesionPasajera(data.session.access_token);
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
  const { data, error } = await authSinCookies().signInWithPassword({ email: correo, password: contrasena });
  if (error && error.code !== 'invalid_credentials') throw error;
  if (error) return null;
  if (data.user.id === usuario) return data.session.access_token;
  await cerrarSesionPasajera(data.session.access_token);
  return null;
}

/** El código abre el segundo factor en la sesión pasajera, y de ahí sale una persona con la hora de recién. */
export async function confirmarCodigo(usuario: User, token: string, codigo: string) {
  const auth = authSinCookies(token);
  for (const factor of usuario.factors ?? []) {
    if (factor.factor_type !== 'totp' || factor.status !== 'verified') continue;
    const { data, error } = await auth.mfa.challengeAndVerify({ factorId: factor.id, code: codigo });
    if (error && error.code !== 'mfa_verification_failed') throw error;
    if (data?.user.id === usuario.id) return personaVerificada(data.access_token);
  }
  return null;
}

/** Cierra solo la sesión pasajera. Si falla, vence sola: queda el aviso, sin credenciales. */
export async function cerrarSesionPasajera(token: string) {
  const { error } = await authSinCookies().admin.signOut(token, 'local').catch(() => ({ error: { name: 'SinRespuesta', status: 0 } }));
  // Si ya estaba cerrada, no hay nada que avisar.
  if (error && error.name !== 'AuthSessionMissingError') {
    console.error('No se pudo cerrar la sesión pasajera del reinicio.', error.name, error.status);
  }
}

import { configuracionAuthPublica } from '@finperz/motor';
import { createServerClient, type CookieMethodsServer } from '@supabase/ssr';

export const cookieSesion = 'finperz-sesion';
export const sinCache = 'private, no-store, max-age=0, must-revalidate';

export function esCookieSesion(nombre: string) {
  return nombre === cookieSesion || nombre.startsWith(`${cookieSesion}.`);
}

type OpcionesAuth = { nombre?: string; token?: string };

// Con otro nombre, el cliente no lee ni escribe la sesión actual. El token sirve para operar sin guardarlo en ninguna cookie.
export function crearAuth(cookies: CookieMethodsServer, { nombre = cookieSesion, token }: OpcionesAuth = {}) {
  const { url, clave } = configuracionAuthPublica();
  return createServerClient(url, clave, {
    cookies,
    ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
    cookieOptions: {
      name: nombre,
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: new URL(url).protocol === 'https:',
    },
  }).auth;
}

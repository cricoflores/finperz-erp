import { configuracionAuthPublica } from '@finperz/motor';
import { createServerClient, type CookieMethodsServer } from '@supabase/ssr';

export const cookieSesion = 'finperz-sesion';
export const sinCache = 'private, no-store, max-age=0, must-revalidate';

export function esCookieSesion(nombre: string) {
  return nombre === cookieSesion || nombre.startsWith(`${cookieSesion}.`);
}

export function crearAuth(cookies: CookieMethodsServer) {
  const { url, clave } = configuracionAuthPublica();
  return createServerClient(url, clave, {
    cookies,
    cookieOptions: {
      name: cookieSesion,
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: new URL(url).protocol === 'https:',
    },
  }).auth;
}

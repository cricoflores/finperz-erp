import { createClient } from '@supabase/supabase-js';
import { ErrorOperacion } from './errores';

function authSupabase() {
  const url = process.env.FINPERZ_SUPABASE_URL ?? 'http://127.0.0.1:54321';
  const clave = process.env.FINPERZ_SUPABASE_PUBLIC_KEY;
  if (!clave) throw new Error('Falta FINPERZ_SUPABASE_PUBLIC_KEY.');
  if (clave.startsWith('sb_secret_')) throw new Error('La autenticación requiere una llave pública.');
  if (!clave.startsWith('sb_publishable_')) {
    const [, contenido] = clave.split('.');
    const datos = contenido && JSON.parse(Buffer.from(contenido, 'base64url').toString('utf8'));
    if (!datos || datos.role !== 'anon') throw new Error('La autenticación requiere una llave pública.');
  }

  return createClient(url, clave, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }).auth;
}

export class UsuarioAutenticado {
  readonly #id: string;

  private constructor(id: string) {
    this.#id = id;
  }

  get id() {
    return this.#id;
  }

  static async desdeToken(token: string | undefined) {
    if (!token) throw new ErrorOperacion('sin_sesion', 'Necesitás iniciar sesión.');
    const { data, error } = await authSupabase().getUser(token);
    if (error || !data.user?.email_confirmed_at) {
      throw new ErrorOperacion('sin_sesion', 'Necesitás una sesión válida y un correo verificado.');
    }

    const [, contenido] = token.split('.');
    const claims = JSON.parse(Buffer.from(contenido, 'base64url').toString('utf8'));
    if (claims.sub !== data.user.id || claims.aal !== 'aal2') {
      throw new ErrorOperacion('prohibido', 'Verificá el segundo factor para continuar.');
    }
    return new UsuarioAutenticado(data.user.id);
  }
}

export async function enviarAccesoPorCorreo(correo: string) {
  const { error } = await authSupabase().signInWithOtp({ email: correo });
  if (error) {
    throw new ErrorOperacion('correo_pendiente', 'La invitación quedó pendiente. Para reenviar el correo, usá una clave de idempotencia nueva.');
  }
}

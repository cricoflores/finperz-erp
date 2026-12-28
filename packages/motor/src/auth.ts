import { createClient } from '@supabase/supabase-js';
import type { ContextoActor } from '@finperz/db';
import { ErrorOperacion } from './errores';
import { tienePrefijoDeAsistente } from './formato-credencial';

export type ActorOperacion = {
  readonly id: string;
  readonly contexto: ContextoActor;
  confirmarSegundoFactor(factorId: string, codigo: string): Promise<void>;
};

export function configuracionAuthPublica() {
  const url = process.env.FINPERZ_SUPABASE_URL ?? 'http://127.0.0.1:54321';
  const clave = process.env.FINPERZ_SUPABASE_PUBLIC_KEY;
  if (!clave) throw new Error('Falta FINPERZ_SUPABASE_PUBLIC_KEY.');
  if (clave.startsWith('sb_secret_')) throw new Error('La autenticación requiere una llave pública.');
  if (!clave.startsWith('sb_publishable_')) {
    const [, contenido] = clave.split('.');
    const datos = contenido && JSON.parse(Buffer.from(contenido, 'base64url').toString('utf8'));
    if (!datos || datos.role !== 'anon') throw new Error('La autenticación requiere una llave pública.');
  }

  return { url, clave };
}

function authSupabase(token?: string) {
  const { url, clave } = configuracionAuthPublica();
  return createClient(url, clave, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    ...(token ? { global: { headers: { Authorization: `Bearer ${token}` } } } : {}),
  }).auth;
}

export class UsuarioAutenticado {
  readonly #id: string;
  readonly #token: string;
  readonly #contexto: ContextoActor;
  readonly #nombre: string;

  private constructor(id: string, token: string, contexto: ContextoActor, nombre: string) {
    this.#id = id;
    this.#token = token;
    this.#contexto = Object.freeze(contexto);
    this.#nombre = nombre;
  }

  get id() {
    return this.#id;
  }

  get contexto() {
    return this.#contexto;
  }

  get nombre() {
    return this.#nombre;
  }

  static async desdeToken(token: string | undefined, canal: 'app' | 'api') {
    if (!token) throw new ErrorOperacion('sin_sesion', 'Necesitás iniciar sesión.');
    if (tienePrefijoDeAsistente(token)) {
      throw new ErrorOperacion('sin_sesion', 'Esta credencial es solo para el asistente de IA');
    }
    const { data, error } = await authSupabase().getUser(token);
    if (error || !data.user?.email_confirmed_at) {
      throw new ErrorOperacion('sin_sesion', 'Necesitás una sesión válida y un correo verificado.');
    }

    const [, contenido] = token.split('.');
    const claims = JSON.parse(Buffer.from(contenido, 'base64url').toString('utf8'));
    if (claims.sub !== data.user.id || claims.aal !== 'aal2') {
      throw new ErrorOperacion('prohibido', 'Verificá el segundo factor para continuar.');
    }
    // El adaptador fija el canal y Auth firma el tipo de actor en app_metadata.
    const actor_tipo: unknown = claims.app_metadata?.actor_tipo;
    if (actor_tipo !== 'persona' && actor_tipo !== 'ia' && actor_tipo !== 'proceso') {
      throw new ErrorOperacion('prohibido', 'El tipo de actor de la sesión no es válido.');
    }
    // La hora del último código verificado. Renovar la sesión no la cambia.
    const pasos: { method?: unknown; timestamp?: unknown }[] = Array.isArray(claims.amr) ? claims.amr : [];
    const [segundo_factor_en] = pasos.flatMap(({ method, timestamp }) => method === 'totp' && typeof timestamp === 'number' ? [timestamp] : [])
      .sort((a, b) => b - a);
    const { nombre, full_name } = data.user.user_metadata;
    const nombreVisible = [nombre, full_name].find((valor): valor is string => typeof valor === 'string' && !!valor.trim());
    return new UsuarioAutenticado(data.user.id, token, { actor_tipo, canal, segundo_factor_en },
      nombreVisible?.trim() ?? data.user.email?.split('@')[0] ?? 'qué bueno verte');
  }

  async confirmarSegundoFactor(factorId: string, codigo: string) {
    const auth = authSupabase(this.#token);
    const { data: usuario, error: errorDeSesion } = await auth.getUser(this.#token);
    if (errorDeSesion || usuario.user?.id !== this.id || !usuario.user.factors?.some((factor) =>
      factor.id === factorId && factor.factor_type === 'totp' && factor.status === 'verified')) {
      throw new ErrorOperacion('prohibido', 'Usá un autenticador verificado para aprobar el cierre.');
    }
    const { data, error } = await auth.mfa.challengeAndVerify({ factorId, code: codigo });
    if (error || data.user.id !== this.id) {
      throw new ErrorOperacion('prohibido', 'El código del autenticador no es válido para aprobar el cierre.');
    }
  }
}

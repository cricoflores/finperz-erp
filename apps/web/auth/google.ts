import type { CookieMethodsServer } from '@supabase/ssr';
import { NextResponse } from 'next/server';
import { sinCache } from './cliente';

// Interruptor de configuración del ingreso con Google (#129).
// Apagado por defecto: si falta la variable o tiene cualquier valor distinto de 'true', queda apagado.
export const variableInterruptorGoogle = 'FINPERZ_INGRESO_GOOGLE';
export const variableUrlBaseApp = 'FINPERZ_APP_URL';

export const rutaVueltaGoogle = '/acceso/google';
export const rutaErrorGoogle = '/entrar?error=google';
export const errorDeIngresoGoogle =
  'No pudimos completar el ingreso. Si te invitaron, usá el mismo correo de la invitación.';

export type EntornoGoogle = Record<string, string | undefined>;

export function ingresoGoogleHabilitado(entorno: EntornoGoogle = process.env): boolean {
  return entorno[variableInterruptorGoogle]?.trim() === 'true';
}

// La URL de vuelta sale siempre de una URL base configurada en el servidor, nunca del encabezado Host.
export function urlVueltaGoogle(entorno: EntornoGoogle = process.env): string | null {
  const bruto = entorno[variableUrlBaseApp]?.trim();
  if (!bruto) return null;
  try {
    const url = new URL(bruto);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return `${url.origin}${rutaVueltaGoogle}`;
  } catch {
    return null;
  }
}

export type AuthInicioGoogle = {
  signInWithOAuth: (entrada: {
    provider: 'google';
    options?: { redirectTo?: string };
  }) => Promise<{ data: { url: string | null }; error: unknown }>;
};

export type AuthVueltaGoogle = {
  exchangeCodeForSession: (codigo: string) => Promise<{ data: { session: unknown }; error: unknown }>;
};

export async function iniciarIngresoGoogle(
  crearCliente: () => Promise<AuthInicioGoogle> | AuthInicioGoogle,
  entorno: EntornoGoogle = process.env,
): Promise<{ destino: string }> {
  if (!ingresoGoogleHabilitado(entorno)) return { destino: '/entrar' };
  const redirectTo = urlVueltaGoogle(entorno);
  if (!redirectTo) return { destino: rutaErrorGoogle };

  const auth = await crearCliente();
  const { data, error } = await auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo },
  });
  if (error || !data?.url) return { destino: rutaErrorGoogle };
  return { destino: data.url };
}

function redireccionSinCache(ubicacion: string) {
  return new NextResponse(null, {
    status: 303,
    headers: { location: ubicacion, 'cache-control': sinCache },
  });
}

export async function manejarVueltaGoogle(
  pedido: Request,
  crearCliente: (cookies: CookieMethodsServer) => AuthVueltaGoogle,
  cookiesEntrantes: { name: string; value: string }[],
  entorno: EntornoGoogle = process.env,
): Promise<NextResponse> {
  if (!ingresoGoogleHabilitado(entorno)) {
    return redireccionSinCache(rutaErrorGoogle);
  }

  const url = new URL(pedido.url);
  const errorOAuth = url.searchParams.get('error');
  const codigo = url.searchParams.get('code')?.trim();
  if (errorOAuth || !codigo) {
    return redireccionSinCache(rutaErrorGoogle);
  }

  const cookiesPendientes = new Map<string, Parameters<NextResponse['cookies']['set']>>();
  const auth = crearCliente({
    getAll: () => cookiesEntrantes,
    setAll: (valores) => {
      for (const { name, value, options } of valores) {
        cookiesPendientes.set(name, [name, value, options]);
      }
    },
  });

  const { data, error } = await auth.exchangeCodeForSession(codigo);
  if (error || !data?.session) {
    return redireccionSinCache(rutaErrorGoogle);
  }

  // Siempre redirige a /segundo-factor: ignora cualquier parámetro next/redirect del pedido.
  const respuesta = redireccionSinCache('/segundo-factor');
  for (const valores of cookiesPendientes.values()) respuesta.cookies.set(...valores);
  return respuesta;
}

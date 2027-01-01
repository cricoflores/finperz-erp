import { NextResponse, type NextRequest } from 'next/server';
import { crearAuth, esCookieSesion, sinCache } from './auth/cliente';
import {
  CABECERA_REGISTRO_VARIOS, COOKIE_REGISTRO_VARIOS, RUTA_COOKIE_REGISTRO_VARIOS,
} from './app/financieros-varios/registro-cookie';

export async function proxy(pedido: NextRequest) {
  const cookiesActualizadas = new Map<string, Parameters<NextResponse['cookies']['set']>>();
  if (pedido.cookies.getAll().some(({ name }) => esCookieSesion(name))) {
    const auth = crearAuth({
      getAll: () => pedido.cookies.getAll(),
      setAll: (valores) => {
        for (const { name, value, options } of valores) {
          pedido.cookies.set(name, value);
          cookiesActualizadas.set(name, [name, value, options]);
        }
      },
    });
    // Renueva una sesión vencida, sin decidir su acceso. El motor hace esa verificación.
    await auth.getSession();
  }
  const cabeceras = new Headers(pedido.headers);
  let consumirRegistro = false;
  if (pedido.nextUrl.pathname === RUTA_COOKIE_REGISTRO_VARIOS) {
    const confirmacion = pedido.cookies.get(COOKIE_REGISTRO_VARIOS)?.value;
    if (confirmacion) {
      cabeceras.set(CABECERA_REGISTRO_VARIOS, confirmacion);
      consumirRegistro = true;
    } else {
      cabeceras.delete(CABECERA_REGISTRO_VARIOS);
    }
  }
  const respuesta = NextResponse.next({ request: { headers: cabeceras } });
  for (const valores of cookiesActualizadas.values()) respuesta.cookies.set(...valores);
  if (consumirRegistro) {
    const seguro = (pedido.headers.get('x-forwarded-proto') ?? '').split(',')[0].trim() === 'https' || pedido.nextUrl.protocol === 'https:';
    respuesta.cookies.set(COOKIE_REGISTRO_VARIOS, '', {
      path: RUTA_COOKIE_REGISTRO_VARIOS, httpOnly: true, sameSite: 'lax', secure: seguro, maxAge: 0,
    });
  }
  respuesta.headers.set('cache-control', sinCache);
  return respuesta;
}

export const config = {
  matcher: ['/', '/entrar', '/segundo-factor', '/empezar', '/empezar/:paso*', '/configuracion/:ruta*', '/importar/:ruta*', '/financieros-varios'],
};

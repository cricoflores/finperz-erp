import { NextResponse, type NextRequest } from 'next/server';
import { crearAuth, esCookieSesion, sinCache } from './auth/cliente';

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
  const respuesta = NextResponse.next({ request: { headers: pedido.headers } });
  for (const valores of cookiesActualizadas.values()) respuesta.cookies.set(...valores);
  respuesta.headers.set('cache-control', sinCache);
  return respuesta;
}

export const config = {
  matcher: ['/', '/entrar', '/segundo-factor', '/empezar', '/empezar/:paso*', '/configuracion/:ruta*', '/importar/:ruta*'],
};

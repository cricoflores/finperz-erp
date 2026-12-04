import { cookies } from 'next/headers';
import { esCookieSesion, sinCache } from '../../../auth/cliente';
import { authDeOperacion } from '../../../auth/sesion';

export async function POST(pedido: Request) {
  const origen = pedido.headers.get('origin');
  const host = pedido.headers.get('host');
  const protocolo = pedido.headers.get('x-forwarded-proto') ?? new URL(pedido.url).protocol.slice(0, -1);
  if (!host || origen !== protocolo + '://' + host) return new Response(null, { status: 403 });

  const almacen = await cookies();
  if (almacen.getAll().some(({ name }) => esCookieSesion(name))) {
    try {
      const auth = await authDeOperacion();
      await auth.signOut({ scope: 'local' });
    } finally {
      // Una falla de red tampoco conserva una sesión activa en este navegador.
      for (const { name } of almacen.getAll()) {
        if (esCookieSesion(name)) almacen.delete(name);
      }
    }
  }
  return new Response(null, { status: 303, headers: { location: '/entrar', 'cache-control': sinCache } });
}

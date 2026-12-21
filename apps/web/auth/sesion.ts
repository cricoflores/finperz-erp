import { ErrorOperacion, UsuarioAutenticado } from '@finperz/motor';
import { cookies } from 'next/headers';
import { cache } from 'react';
import { crearAuth, esCookieSesion } from './cliente';

export async function authDePantalla() {
  const almacen = await cookies();
  // El proxy renueva las cookies antes de renderizar. Las pantallas solo las leen.
  return crearAuth({ getAll: () => almacen.getAll() });
}

export async function authDeOperacion() {
  const almacen = await cookies();
  return crearAuth({
    getAll: () => almacen.getAll(),
    setAll: (valores) => {
      for (const { name, value, options } of valores) almacen.set(name, value, options);
    },
  });
}

export async function personaVerificada(token?: string) {
  const usuario = await UsuarioAutenticado.desdeToken(token, 'app');
  if (usuario.contexto.actor_tipo !== 'persona') {
    throw new ErrorOperacion('prohibido', 'Necesitás una sesión personal.');
  }
  return usuario;
}

// Una sola lectura por render: layout y pantalla comparten la misma persona.
export const leerPersona = cache(async () => {
  const almacen = await cookies();
  if (!almacen.getAll().some(({ name }) => esCookieSesion(name))) return null;
  const auth = await authDePantalla();
  // getSession solo extrae el token. El motor valida la sesión con Auth y exige aal2.
  const { data } = await auth.getSession();
  try {
    return await personaVerificada(data.session?.access_token);
  } catch (error) {
    if (error instanceof ErrorOperacion) return null;
    throw error;
  }
});

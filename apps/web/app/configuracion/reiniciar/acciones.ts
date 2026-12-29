'use server';

import { ErrorOperacion, reiniciarEmpresa, type ResultadoReinicio } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import {
  cerrarSesionPasajera, confirmacionDeGoogle, confirmarCodigo, confirmarContrasena, cookieReinicioGoogle, iniciarGoogleReinicio,
  reinicioHabilitadoEnApp, sesionParaReinicio, usaContrasena,
} from '../../../auth/reinicio';
import { listarLibrosVisibles } from '../../libro-actual';

export type FalloReinicio = {
  error: string;
  campo?: 'contrasena' | 'google' | 'codigo';
  /** 403: no es la persona dueña. 409: la empresa no se puede reiniciar, con todos los motivos en `error`. */
  estado?: 403 | 409;
  /** No se sabe si llegó a hacerse: hay que repetir con la misma clave. */
  incierto?: true;
};
export type EstadoReinicio = { ok: ResultadoReinicio; error?: undefined } | FalloReinicio;

const pedidoGoogle = z.object({ sujeto_id: z.uuid(), modo: z.enum(['todo', 'movimientos']) });
const pedidoReinicio = pedidoGoogle.extend({
  nombre: z.string().min(1).max(160), codigo: z.string(), contrasena: z.string().optional(), clave_idempotencia: z.uuid(),
});
const RUTAS = [
  '/', '/empezar', '/empezar/resumen', '/empezar/primer-dia', '/bandeja', '/movimientos', '/mayor', '/resultado', '/cierre',
  '/plan-de-cuentas', '/clientes', '/proveedores', '/mis-finanzas', '/configuracion/reiniciar',
];
const APAGADO: FalloReinicio = { error: 'Reiniciar la empresa no está habilitado.', estado: 403 };
const SIN_PERMISO: FalloReinicio = { error: 'Solo la persona dueña puede reiniciar la empresa. No se reinició nada.', estado: 403 };
const INVALIDO: FalloReinicio = { error: 'Faltan datos del pedido. No se reinició nada. Recargá la página y probá de nuevo.' };
// Pasa si Auth no responde o si otro envío del mismo pedido cerró la sesión pasajera: ese otro sí pudo terminar.
const SIN_VERIFICAR: FalloReinicio = {
  error: 'No pudimos verificar tu identidad. Probá de nuevo: repetir el pedido no reinicia dos veces.',
  incierto: true,
};
const INCIERTO: FalloReinicio = {
  error: 'Se cortó la conexión y no sabemos si el reinicio llegó a hacerse. Probá de nuevo: repetir el pedido no reinicia dos veces.',
  incierto: true,
};

async function sesionOEntrar() {
  try {
    return await sesionParaReinicio();
  } catch (error) {
    if (!(error instanceof ErrorOperacion)) throw error;
  }
  redirect('/entrar');
}

export async function iniciarGoogleReinicioAccion(entrada: unknown): Promise<FalloReinicio> {
  if (!reinicioHabilitadoEnApp()) return APAGADO;
  const pedido = pedidoGoogle.safeParse(entrada);
  if (!pedido.success) return INVALIDO;
  const { sujeto_id: sujeto, modo } = pedido.data;
  const { persona, usuario } = await sesionOEntrar();
  if (!(await listarLibrosVisibles(persona)).some((libro) => libro.sujetoId === sujeto && libro.esDueno)) return SIN_PERMISO;
  if (usaContrasena(usuario)) return { error: 'Tu cuenta tiene contraseña: confirmá con tu contraseña.', campo: 'contrasena' };
  const destino = await iniciarGoogleReinicio({ usuario: persona.id, sujeto, modo });
  if (!destino) return { error: 'No pudimos abrir Google. No se reinició nada.', campo: 'google' };
  redirect(destino);
}

export async function confirmarReinicioAccion(entrada: unknown): Promise<EstadoReinicio> {
  if (!reinicioHabilitadoEnApp()) return APAGADO;
  const pedido = pedidoReinicio.safeParse(entrada);
  if (!pedido.success) return INVALIDO;
  const { sujeto_id, modo, nombre, codigo, contrasena, clave_idempotencia } = pedido.data;
  const { persona, usuario, correo } = await sesionOEntrar();
  // Una empresa que no se ve puede ser la propia, ya archivada por este mismo pedido: esa la resuelve la base,
  // que devuelve la respuesta guardada o rechaza si no es de la persona.
  if ((await listarLibrosVisibles(persona)).some((libro) => libro.sujetoId === sujeto_id && !libro.esDueno)) return SIN_PERMISO;
  if (!/^\d{6}$/.test(codigo)) return { error: 'El código no es válido o venció. No se reinició nada.', campo: 'codigo' };

  const conContrasena = usaContrasena(usuario);
  let token: string | null = null;
  // La confirmación de Google sirve hasta que haya una respuesta definitiva, para poder repetir el pedido.
  let definitiva = false;
  try {
    let personaFresca;
    try {
      token = conContrasena
        ? await confirmarContrasena(persona.id, correo, contrasena ?? '')
        : await confirmacionDeGoogle({ usuario: persona.id, sujeto: sujeto_id, modo });
      if (!token) {
        return conContrasena
          ? { error: 'La contraseña no es correcta. No se reinició nada.', campo: 'contrasena' }
          : { error: 'Falta confirmar con Google o la confirmación venció. No se reinició nada.', campo: 'google' };
      }
      personaFresca = await confirmarCodigo(usuario, token, codigo);
    } catch {
      return SIN_VERIFICAR;
    }
    if (!personaFresca) return { error: 'El código no es válido o venció. No se reinició nada.', campo: 'codigo' };

    let ok: ResultadoReinicio;
    try {
      ok = await reiniciarEmpresa(personaFresca, clave_idempotencia, { sujeto_id, nombre, modo });
    } catch (error) {
      if (!(error instanceof ErrorOperacion)) return INCIERTO;
      definitiva = true;
      const estado = error.codigo === 'prohibido' ? 403 : error.codigo === 'conflicto' ? 409 : undefined;
      return { error: `No se reinició nada. ${error.message}`, estado };
    }
    definitiva = true;
    for (const ruta of RUTAS) revalidatePath(ruta);
    return { ok };
  } finally {
    if (definitiva && !conContrasena) (await cookies()).delete(cookieReinicioGoogle);
    if (token && (definitiva || conContrasena)) await cerrarSesionPasajera(token);
  }
}

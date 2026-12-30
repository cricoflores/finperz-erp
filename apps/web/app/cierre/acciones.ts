'use server';

import {
  aprobarCierre, consultarAvisoStock, consultarControlCierreFudo, descartarCierrePreparado, ErrorOperacion, prepararCierre,
  type ControlesCierreFudo,
} from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { esMesValido, mesArgentinoActual } from '../formato-dinero';

async function conPersona<T>(operacion: (persona: NonNullable<Awaited<ReturnType<typeof leerPersona>>>) => Promise<T>) {
  const persona = await leerPersona();
  if (!persona) return { ok: false, error: 'Tu sesión venció. Volvé a entrar.' } as const;
  try {
    return { ok: true, datos: await operacion(persona) } as const;
  } catch (error) {
    if (error instanceof ErrorOperacion) return { ok: false, error: error.message } as const;
    throw error;
  }
}

export async function elegirMesCierre(datos: FormData) {
  const libro = String(datos.get('libro') ?? '');
  const mes = String(datos.get('mes') ?? '');
  redirect(`/cierre?${new URLSearchParams({ libro, mes: esMesValido(mes) ? mes : mesArgentinoActual() })}`);
}

/** 22023/42883: la base todavía no conoce el control de caja administración. Permisos, conexión y red siguen su camino. */
function faltaControlCajaAdmin(error: unknown): boolean {
  let actual = error;
  for (let nivel = 0; nivel <= 4 && typeof actual === 'object' && actual !== null; nivel += 1) {
    const { code, cause } = actual as { code?: unknown; cause?: unknown };
    if (code === '22023' || code === '42883') return true;
    actual = cause;
  }
  return false;
}

export async function verificarControl<C extends keyof ControlesCierreFudo>(libro: string, mes: string, control: C) {
  try {
    return await conPersona((persona) => consultarControlCierreFudo(persona, libro, mes, control));
  } catch (error) {
    if (control === 'caja_admin' && faltaControlCajaAdmin(error)) {
      return { ok: false, error: 'Falta actualizar la base de datos para revisar la caja administración. Aplicá la actualización pendiente y probá de nuevo.' } as const;
    }
    throw error;
  }
}

// El stock avisa y no frena el cierre: un error real se registra (sin datos de nadie) y se muestra como «fallo».
export async function verificarStock(libro: string, mes: string) {
  const respuesta = await conPersona((persona) => consultarAvisoStock(persona, libro, mes)).catch((error: unknown) => {
    console.error('Cierre: no se pudo revisar el stock.', error instanceof Error && 'code' in error ? error.code : 'desconocido');
  });
  return respuesta?.ok ? respuesta.datos : 'fallo';
}

export async function dejarListoElCierre(libro: string, mes: string, clave: string) {
  const respuesta = await conPersona((persona) => prepararCierre(persona, clave, {
    libro_id: libro, mes, resultado_control: 'ok',
  }));
  if (respuesta.ok) revalidatePath('/');
  return respuesta;
}

export async function confirmarElCierre(id: string, clave: string, factorId: string, codigo: string) {
  const respuesta = await conPersona((persona) => aprobarCierre(persona, clave, id, {
    segundo_factor: { factor_id: factorId, codigo },
  }));
  if (respuesta.ok) {
    revalidatePath('/');
    revalidatePath('/cierre');
  }
  return respuesta;
}

const MENSAJE_PEDIDO_CIERRE_CAMBIADO = 'El pedido de cierre cambió. Mirá el mes de nuevo antes de descartarlo.';

export async function descartarElCierre(libro: string, mes: string, pedido: string, clave: string) {
  const respuesta = await conPersona((persona) => descartarCierrePreparado(persona, clave, {
    libro_id: libro, mes, pedido_id: pedido,
  }));
  if (respuesta.ok) {
    revalidatePath('/');
    revalidatePath('/cierre');
    revalidatePath('/configuracion/inicio-libro');
  } else if (respuesta.error === MENSAJE_PEDIDO_CIERRE_CAMBIADO) {
    return { ...respuesta, pedidoCambiado: true as const };
  }
  return respuesta;
}

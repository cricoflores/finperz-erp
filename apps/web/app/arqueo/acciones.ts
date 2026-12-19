'use server';

import { randomUUID } from 'node:crypto';
import { centavosDesdeDecimal, ejecutarComando, ErrorOperacion, listarArqueosCaja } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../auth/sesion';

export type EstadoArqueo = {
  error: string | null;
  registrado?: { id: string; fecha: string; diferencia_centavos: string };
};

const texto = (campos: FormData, nombre: string) => {
  const valor = campos.get(nombre);
  return typeof valor === 'string' ? valor.trim() : '';
};

// G4 y G7: la pantalla solo arma el pedido; el motor y Postgres validan, calculan y registran.
export async function registrarArqueo(_: EstadoArqueo, campos: FormData): Promise<EstadoArqueo> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  let saldo_contado_centavos: string;
  try {
    saldo_contado_centavos = centavosDesdeDecimal(texto(campos, 'contado'), { permiteCero: true }).toString();
  } catch {
    return { error: 'Efectivo contado: indicá un monto de cero o más, con hasta dos decimales y coma (ej. 0,00 o 105000,00).' };
  }
  const motivo = texto(campos, 'motivo');
  try {
    const respuesta = await ejecutarComando(persona, 'registrar_arqueo_caja', texto(campos, 'clave') || randomUUID(), {
      libro_id: texto(campos, 'libro_id'), fecha: texto(campos, 'fecha'), saldo_contado_centavos,
      ...(motivo ? { motivo } : {}),
    });
    for (const ruta of ['/arqueo', '/cierre', '/mayor', '/resultado', '/bandeja']) revalidatePath(ruta);
    return {
      error: null,
      registrado: {
        id: String(respuesta.id), fecha: String(respuesta.fecha), diferencia_centavos: String(respuesta.diferencia_centavos),
      },
    };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos registrar el arqueo. Probá de nuevo.' };
  }
}

export async function saldoCajaALaFecha(libro: string, fecha: string) {
  const persona = await leerPersona();
  if (!persona) return { ok: false as const, error: 'Tu sesión venció. Volvé a entrar.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return { ok: false as const, error: 'Indicá una fecha válida.' };
  try {
    const datos = await listarArqueosCaja(persona, libro, fecha.slice(0, 7), fecha);
    return { ok: true as const, saldo_centavos: datos.saldo_caja_centavos };
  } catch (error) {
    if (error instanceof ErrorOperacion) return { ok: false as const, error: error.message };
    return { ok: false as const, error: 'No pudimos consultar el saldo de Caja.' };
  }
}

'use server';

import { randomUUID } from 'node:crypto';
import { consultarCuenta, ejecutarComando, ErrorOperacion } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';

export type ResultadoCuentaPlan = { ok?: true; error?: string; codigo?: string; nombre?: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clave = (valor: string) => UUID.test(valor) ? valor : randomUUID();
const texto = (valor: unknown) => typeof valor === 'string' ? valor.trim() : '';

export async function accionCuentaPlan(datos: {
  tipo: 'renombrar' | 'desactivar' | 'reactivar' | 'agregar';
  libro_id: string; cuenta_id?: string; padre_id?: string;
  nombre?: string; moneda?: string; clave: string;
}): Promise<ResultadoCuentaPlan> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const libroId = texto(datos.libro_id);
  if (!libroId) return { error: 'No se encontró el libro.' };
  const enLibro = async (id: string) => {
    try { await consultarCuenta(persona, libroId, id); return true; } catch { return false; }
  };
  try {
    let resultado: unknown;
    if (datos.tipo === 'renombrar') {
      const cuentaId = texto(datos.cuenta_id);
      if (!cuentaId || !(await enLibro(cuentaId))) return { error: 'La cuenta no pertenece al libro.' };
      resultado = await ejecutarComando(persona, 'renombrar_cuenta', clave(datos.clave), {
        cuenta_id: cuentaId, nombre: texto(datos.nombre),
      });
    } else if (datos.tipo === 'desactivar') {
      resultado = await ejecutarComando(persona, 'desactivar_cuenta', clave(datos.clave), {
        libro_id: libroId, cuenta_id: texto(datos.cuenta_id),
      });
    } else if (datos.tipo === 'reactivar') {
      resultado = await ejecutarComando(persona, 'reactivar_cuenta', clave(datos.clave), {
        libro_id: libroId, cuenta_id: texto(datos.cuenta_id),
      });
    } else if (datos.tipo === 'agregar') {
      const padreId = texto(datos.padre_id);
      if (!padreId || !(await enLibro(padreId))) return { error: 'El rubro no pertenece al libro.' };
      const moneda = texto(datos.moneda);
      resultado = await ejecutarComando(persona, 'crear_cuenta', clave(datos.clave), {
        cuenta_id: padreId, nombre: texto(datos.nombre), ...(moneda ? { moneda } : {}),
      });
    } else {
      return { error: 'Acción no reconocida.' };
    }
    revalidatePath('/plan-de-cuentas');
    const dato = resultado && typeof resultado === 'object' ? resultado as { codigo?: string; nombre?: string } : {};
    return { ok: true, codigo: dato.codigo, nombre: dato.nombre };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos guardar el cambio. Probá de nuevo.' };
  }
}

export type CuentaCreada = { id: string; codigo: string; nombre: string };
const COMANDOS_COMPRA = ['crear_cuenta_compra', 'llevar_stock_cuenta', 'asignar_tipo_gasto'] as const;

// Cuentas de compras y gastos (#468): el motor valida, decide y guarda todo o nada; acá solo se pasa el pedido.
export async function accionCuentaCompra(
  comando: typeof COMANDOS_COMPRA[number], claveEnvio: string, datos: Record<string, unknown>,
): Promise<{ cuentas?: CuentaCreada[]; error?: string }> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  if (!COMANDOS_COMPRA.includes(comando)) return { error: 'Acción no reconocida.' };
  try {
    const { id, codigo, nombre, cuenta_stock: stock } = await ejecutarComando(persona, comando, clave(claveEnvio), datos) as unknown as
      CuentaCreada & { cuenta_stock?: CuentaCreada | null };
    revalidatePath('/plan-de-cuentas');
    return { cuentas: [{ id, codigo, nombre }, ...(stock ? [{ id: stock.id, codigo: stock.codigo, nombre: stock.nombre }] : [])] };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos guardar el cambio. Probá de nuevo.' };
  }
}

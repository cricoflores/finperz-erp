'use server';

import { ejecutarComando, ErrorOperacion, esErrorObjetoFaltanteDb } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { enlaceTercero, type Rol } from './textos';

export type DatosAlta = {
  libro_id: string; rol: Rol; nombre: string; cuit?: string; contacto?: string; cuenta_compra_habitual_id?: string;
};
type DatosEstado = { libro_id: string; tercero_id: string };
type Resultado = { id?: string; error?: string };

/** 22023: la base todavía no conoce el comando. Permisos, conexión y conflictos nunca entran acá. */
function faltaActualizar(error: unknown): boolean {
  if (esErrorObjetoFaltanteDb(error)) return true;
  let actual = error;
  for (let nivel = 0; nivel <= 4 && typeof actual === 'object' && actual !== null; nivel += 1) {
    const { code, cause } = actual as { code?: unknown; cause?: unknown };
    if (code === '22023') return true;
    actual = cause;
  }
  return false;
}

// El motor valida, decide y guarda todo o nada; acá solo se pasa el pedido.
async function guardar(comando: 'crear_tercero' | 'desactivar_tercero' | 'reactivar_tercero', clave: string, datos: DatosAlta | DatosEstado): Promise<Resultado> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  try {
    const { id } = await ejecutarComando(persona, comando, clave, datos) as unknown as { id: string };
    for (const ruta of ['/clientes', '/proveedores', '/', '/plan-de-cuentas']) revalidatePath(ruta);
    return { id };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    if (faltaActualizar(error)) return { error: 'Todavía falta actualizar la base de datos para guardar este cambio.' };
    return { error: 'No pudimos guardar el cambio. Probá de nuevo.' };
  }
}

export async function crearTerceroAccion(clave: string, datos: DatosAlta): Promise<Resultado> {
  const resultado = await guardar('crear_tercero', clave, datos);
  if (resultado.id) redirect(enlaceTercero(datos.rol, datos.libro_id, resultado.id));
  return resultado;
}

export async function desactivarTerceroAccion(clave: string, datos: DatosEstado): Promise<Resultado> {
  return guardar('desactivar_tercero', clave, datos);
}

export async function reactivarTerceroAccion(clave: string, datos: DatosEstado): Promise<Resultado> {
  return guardar('reactivar_tercero', clave, datos);
}

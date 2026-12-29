'use server';

import { ejecutarComando, ErrorOperacion, esErrorObjetoFaltanteDb, listarTerceros } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { enlaceTercero, sinRepartir, type Rol } from './textos';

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
async function guardar(comando: 'crear_tercero' | 'desactivar_tercero' | 'reactivar_tercero', clave: string, datos: DatosAlta | DatosEstado): Promise<Resultado & { conflicto?: boolean }> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  try {
    const { id } = await ejecutarComando(persona, comando, clave, datos) as unknown as { id: string };
    for (const ruta of ['/clientes', '/proveedores', '/', '/plan-de-cuentas']) revalidatePath(ruta);
    return { id };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message, conflicto: error.codigo === 'conflicto' };
    }
    if (faltaActualizar(error)) return { error: 'Todavía falta actualizar la base de datos para guardar este cambio.' };
    return { error: 'No pudimos guardar el cambio. Probá de nuevo.' };
  }
}

/** El rechazo del alta dicho con lo que se puede hacer desde la app. Se reconoce por los datos del libro; el resto queda como vino. */
async function explicarConflicto({ libro_id: libro, rol, nombre }: DatosAlta, error: string): Promise<string> {
  const persona = await leerPersona();
  const lista = persona && await listarTerceros(persona, libro, rol).catch(() => null);
  if (!lista) return error;
  const general = sinRepartir(rol, lista.cuenta_general);
  if (general && error.includes(general.codigo)) {
    return `No se guardó. Primero hay que repartir por persona el saldo de la cuenta general (${general.codigo}). Todavía no se puede hacer desde la app.`;
  }
  const igual = (otro: string) => otro.trim().toLowerCase() === nombre.trim().toLowerCase();
  return lista.personas.some((p) => igual(p.nombre)) ? `${error} Si está desactivado, reactivalo desde “Ver desactivados”.` : error;
}

export async function crearTerceroAccion(clave: string, datos: DatosAlta): Promise<Resultado> {
  const { id, error, conflicto } = await guardar('crear_tercero', clave, datos);
  if (id) redirect(enlaceTercero(datos.rol, datos.libro_id, id));
  return { error: error && conflicto ? await explicarConflicto(datos, error) : error };
}

export async function desactivarTerceroAccion(clave: string, datos: DatosEstado): Promise<Resultado> {
  return guardar('desactivar_tercero', clave, datos);
}

export async function reactivarTerceroAccion(clave: string, datos: DatosEstado): Promise<Resultado> {
  return guardar('reactivar_tercero', clave, datos);
}

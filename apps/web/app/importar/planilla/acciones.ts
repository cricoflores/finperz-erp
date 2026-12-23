'use server';

import { ErrorOperacion, importarPlanilla, previsualizarImportacionPlanilla, type ActorOperacion } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';

export type PedidoPlanilla = {
  libro_id: string; hoja?: string; primera_fila_son_datos: boolean; incluir_lineas?: number[];
  mapeo?: {
    fecha: number; motivo: number; importe: number; cuenta: number;
    sucursal?: number; turno?: number; comun?: number; motivo_comun?: number;
  };
};
export type VistaPlanilla = Awaited<ReturnType<typeof previsualizarImportacionPlanilla>>;
export type ResultadoPlanilla = Awaited<ReturnType<typeof importarPlanilla>> & { cuando: string };
type ConError<T> = T | { error: string };

async function conArchivo<T>(
  archivo: File, pedido: PedidoPlanilla, hacer: (persona: ActorOperacion, entrada: object) => Promise<T>,
): Promise<ConError<T>> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  if (!(archivo instanceof File) || archivo.size === 0) return { error: 'Elegí un archivo CSV (.csv) o Excel (.xlsx) con movimientos.' };
  if (archivo.size > 5_000_000) return { error: 'El archivo supera el límite de 5 MB.' };
  try {
    return await hacer(persona, {
      ...pedido, nombre_archivo: archivo.name, contenido_base64: Buffer.from(await archivo.arrayBuffer()).toString('base64'),
    });
  } catch (error) {
    if (!(error instanceof ErrorOperacion)) return { error: 'No pudimos leer la planilla. Revisá el archivo y probá de nuevo.' };
    if (error.codigo === 'sin_sesion') redirect('/entrar');
    return { error: error.message };
  }
}

export async function previsualizar(archivo: File, pedido: PedidoPlanilla): Promise<ConError<VistaPlanilla>> {
  return conArchivo(archivo, pedido, previsualizarImportacionPlanilla);
}

export async function importar(archivo: File, pedido: PedidoPlanilla, clave: string): Promise<ConError<ResultadoPlanilla>> {
  return conArchivo(archivo, pedido, async (persona, entrada) => {
    const resultado = await importarPlanilla(persona, clave, entrada);
    revalidatePath('/bandeja');
    const cuando = new Intl.DateTimeFormat('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date()).replace(', ', ' a las ');
    return { ...resultado, cuando };
  });
}

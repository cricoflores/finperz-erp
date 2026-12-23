'use server';
import { randomUUID } from 'node:crypto';
import { ejecutarComando, ErrorOperacion } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';
export type ResultadoAccion = { ok?: true; error?: string; campo?: 'nombre' | 'horario' };
const RUTA = '/configuracion/sucursales-turnos';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clave = (valor: string) => UUID.test(valor) ? valor : randomUUID();
const texto = (valor: unknown) => typeof valor === 'string' ? valor.trim() : '';
const hora = (valor: unknown) => typeof valor === 'number' && Number.isInteger(valor) && valor >= 0 && valor <= 23 ? valor : null;
function respuesta(error: unknown, generico: string): ResultadoAccion {
  if (error instanceof ErrorOperacion) {
    if (error.codigo === 'sin_sesion') redirect('/entrar');
    if (error.codigo === 'conflicto' && error.message.includes('dato único')) {
      return { error: 'Ya existe una sucursal o un turno con ese nombre en este libro.', campo: 'nombre' };
    }
    if (error.codigo === 'conflicto' && error.message.includes('superponerse')) {
      return { error: 'Ese horario se superpone con otro turno activo. La hora final no se incluye y un turno puede cruzar la medianoche.', campo: 'horario' };
    }
    return { error: error.message };
  }
  return { error: generico };
}
export async function guardarCatalogo(datos: {
  libro_id: string; tipo: 'sucursal' | 'turno'; id?: string | null; nombre?: string; activa?: boolean;
  hora_desde?: number; hora_hasta?: number; clave: string;
}): Promise<ResultadoAccion> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const libroId = texto(datos.libro_id), id = texto(datos.id), esTurno = datos.tipo === 'turno';
  const nombre = datos.nombre === undefined ? undefined : texto(datos.nombre);
  if (!libroId || (!esTurno && datos.tipo !== 'sucursal')) return { error: 'No se encontró el libro.' };
  if ((nombre !== undefined && !nombre) || (!id && !nombre)) {
    return { error: esTurno ? 'Escribí el nombre del turno.' : 'Escribí el nombre de la sucursal.', campo: 'nombre' };
  }
  try {
    const cambios: Record<string, unknown> = {
      libro_id: libroId, ...(id ? (esTurno ? { turno_id: id } : { sucursal_id: id }) : {}),
      ...(nombre === undefined ? {} : { nombre }), ...(typeof datos.activa === 'boolean' ? { activa: datos.activa } : {}),
    };
    if (esTurno) {
      const horasPedidas = datos.hora_desde !== undefined || datos.hora_hasta !== undefined;
      const desde = hora(datos.hora_desde), hasta = hora(datos.hora_hasta);
      if (!id || horasPedidas) {
        if (desde === null || hasta === null) return { error: 'Elegí una hora entera entre 00:00 y 23:00 para Desde y Hasta.', campo: 'horario' };
        if (desde === hasta) return { error: 'La hora de fin tiene que ser distinta de la de inicio.', campo: 'horario' };
        Object.assign(cambios, { hora_desde: desde, hora_hasta: hasta });
      }
      await ejecutarComando(persona, id ? 'actualizar_turno' : 'crear_turno', clave(datos.clave), cambios);
    } else {
      await ejecutarComando(persona, id ? 'actualizar_sucursal' : 'crear_sucursal', clave(datos.clave), cambios);
    }
    revalidatePath(RUTA);
    return { ok: true };
  } catch (error) {
    return respuesta(error, esTurno ? 'No pudimos guardar el turno. Probá de nuevo.' : 'No pudimos guardar la sucursal. Probá de nuevo.');
  }
}
export async function guardarCaja(datos: {
  libro_id: string; caja_fudo: string; sucursal_id: string | null; turno_id: string | null; clave: string;
}): Promise<ResultadoAccion> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const libroId = texto(datos.libro_id), caja = texto(datos.caja_fudo);
  const sucursal = texto(datos.sucursal_id) || null, turno = sucursal ? texto(datos.turno_id) || null : null;
  if (!libroId) return { error: 'No se encontró el libro.' };
  if (!caja) return { error: 'No se encontró la caja de Fudo.' };
  if (!sucursal && datos.turno_id) return { error: 'Sin sucursal no se puede elegir un turno.' };
  try {
    await ejecutarComando(persona, 'configurar_mapeo_caja_fudo', clave(datos.clave), {
      libro_id: libroId, caja_fudo: caja, sucursal_id: sucursal, turno_id: turno,
    });
    revalidatePath(RUTA);
    return { ok: true };
  } catch (error) {
    return respuesta(error, 'No pudimos guardar la asignación. Probá de nuevo.');
  }
}

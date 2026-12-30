'use server';

import { confirmarPaseCaja, ErrorOperacion, listarOpcionesMovimientoTercero, registrarPagoSocio } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../auth/sesion';
import { faltaActualizar } from './comun';

export type ResultadoAccion = { error?: string; exceso?: boolean };
export type DatosSocio = {
  libro_id: string; destino_tipo: 'gasto' | 'proveedor' | 'efectivo'; importe_centavos: string; fecha: string;
  beneficiario_retiro_id?: string; socio_id?: string; cuenta_id?: string; tercero_id?: string; motivo?: string;
  sucursal_id?: string; turno_id?: string; cuenta_personal_id?: string; confirmar_exceso?: boolean;
  nombre: string; sociedad: boolean;
};
const RUTAS_SOCIO = ['/financieros-varios', '/proveedores', '/movimientos', '/mayor', '/resultado', '/cierre', '/mis-finanzas'];
const RUTAS_PASE = ['/financieros-varios', '/bandeja', '/movimientos', '/mayor', '/cierre'];

async function personaOEntrar() {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  return persona;
}
function revalidar(rutas: string[]) { for (const ruta of rutas) revalidatePath(ruta); }
function errorDe(error: unknown, falta: string): ResultadoAccion | null {
  if (error instanceof ErrorOperacion) {
    if (error.codigo === 'sin_sesion') redirect('/entrar');
    return { error: error.message, exceso: error.faltaConfirmarExceso };
  }
  return faltaActualizar(error) ? { error: falta } : null;
}

export async function registrarPagoSocioAccion(clave: string, datos: DatosSocio): Promise<ResultadoAccion> {
  const persona = await personaOEntrar();
  const { nombre, sociedad, ...pago } = datos;
  let respuesta: Record<string, string>;
  try { respuesta = await registrarPagoSocio(persona, clave, pago) as Record<string, string>; }
  catch (error) { return errorDe(error, 'Todavía falta actualizar la base de datos para anotar la plata de un socio.') ?? { error: 'No pudimos anotar la plata del socio. Probá de nuevo.' }; }
  revalidar(RUTAS_SOCIO);
  let saldo: string | null = null;
  if (respuesta.destino_tipo === 'efectivo') saldo = (await listarOpcionesMovimientoTercero(persona, pago.libro_id).catch(() => null))?.caja_admin?.saldo_centavos ?? null;
  const resultado = respuesta.estado_espejo === 'completo' ? 'completo' : respuesta.estado_espejo === 'pendiente_personal' ? 'pendiente'
    : respuesta.estado_espejo === 'sin_libro_personal' ? 'sin_libro' : sociedad ? 'sociedad' : 'otro';
  const params = new URLSearchParams({ libro: pago.libro_id, mes: respuesta.fecha.slice(0, 7), aviso: 'socio', resultado, destino: respuesta.destino_tipo, nombre: nombre.split(' ')[0] });
  if (saldo) params.set('saldo', saldo);
  redirect(`/financieros-varios?${params}`);
}

export async function confirmarPaseCajaAccion(clave: string, datos: { libro_id: string; propuesta_id: string }): Promise<ResultadoAccion> {
  const persona = await personaOEntrar();
  let respuesta: { fecha: string; saldo_caja_admin_centavos: string };
  try { respuesta = await confirmarPaseCaja(persona, clave, datos) as typeof respuesta; }
  catch (error) { return errorDe(error, 'Todavía falta actualizar la base de datos para anotar el pase.') ?? { error: 'No pudimos anotar el pase. Probá de nuevo.' }; }
  revalidar(RUTAS_PASE);
  const params = new URLSearchParams({ libro: datos.libro_id, mes: respuesta.fecha.slice(0, 7), aviso: 'pase', saldo: respuesta.saldo_caja_admin_centavos });
  redirect(`/financieros-varios?${params}`);
}

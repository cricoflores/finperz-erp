'use server';

import { confirmarPaseCaja, ErrorOperacion, registrarPagoSocio } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../auth/sesion';
import { faltaActualizar } from './comun';
import { armarRegistroVarios, COOKIE_REGISTRO_VARIOS, RUTA_COOKIE_REGISTRO_VARIOS, VIGENCIA_COOKIE_REGISTRO_VARIOS } from './registro-cookie';

export type ResultadoAccion = { error?: string; exceso?: boolean; redirigir?: string };
export type DatosSocio = {
  libro_id: string; destino_tipo: 'gasto' | 'proveedor' | 'efectivo'; importe_centavos: string; fecha: string;
  beneficiario_retiro_id?: string; socio_id?: string; cuenta_id?: string; tercero_id?: string; motivo?: string;
  sucursal_id?: string; turno_id?: string; cuenta_personal_id?: string; confirmar_exceso?: boolean;
};
const RUTAS_SOCIO = ['/financieros-varios', '/proveedores', '/movimientos', '/mayor', '/resultado', '/cierre', '/mis-finanzas'];
const RUTAS_PASE = ['/financieros-varios', '/bandeja', '/movimientos', '/mayor', '/cierre'];

async function personaOEntrar() {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  return persona;
}
async function confirmarRegistro(libroId: string, asientoId: string, personaId: string) {
  const pedido = await headers();
  const seguro = (pedido.get('x-forwarded-proto') ?? '').split(',')[0].trim() === 'https' || pedido.get('origin')?.startsWith('https://') === true;
  (await cookies()).set(COOKIE_REGISTRO_VARIOS, armarRegistroVarios({ libroId, asientoId, personaId }), {
    path: RUTA_COOKIE_REGISTRO_VARIOS, httpOnly: true, sameSite: 'lax', secure: seguro, maxAge: VIGENCIA_COOKIE_REGISTRO_VARIOS,
  });
}
function revalidar(rutas: string[]) { for (const ruta of rutas) revalidatePath(ruta); }
function errorDe(error: unknown, falta: string): ResultadoAccion | null {
  if (error instanceof ErrorOperacion) {
    if (error.codigo === 'sin_sesion') redirect('/entrar');
    // «cuenta_personal_id: elegí…» nombra el dato para quien usa la API; en la pantalla alcanza con lo que hay que hacer.
    const mensaje = error.message.replace(/^[a-z_]+: (.)/, (_, inicial: string) => inicial.toUpperCase());
    return { error: mensaje, exceso: error.faltaConfirmarExceso };
  }
  return faltaActualizar(error) ? { error: falta } : null;
}

export async function registrarPagoSocioAccion(clave: string, datos: DatosSocio): Promise<ResultadoAccion> {
  const persona = await personaOEntrar();
  let respuesta: Record<string, string>;
  try { respuesta = await registrarPagoSocio(persona, clave, datos) as Record<string, string>; }
  catch (error) { return errorDe(error, 'Todavía falta actualizar la base de datos para anotar la plata de un socio.') ?? { error: 'No pudimos anotar la plata del socio. Probá de nuevo.' }; }
  revalidar(RUTAS_SOCIO);
  await confirmarRegistro(datos.libro_id, respuesta.id, persona.id);
  const params = new URLSearchParams({ libro: datos.libro_id, mes: respuesta.fecha.slice(0, 7), registrado: respuesta.id });
  return { redirigir: `/financieros-varios?${params}` };
}

export async function confirmarPaseCajaAccion(clave: string, datos: { libro_id: string; propuesta_id: string }): Promise<ResultadoAccion> {
  const persona = await personaOEntrar();
  let respuesta: { id: string; fecha: string };
  try { respuesta = await confirmarPaseCaja(persona, clave, datos) as typeof respuesta; }
  catch (error) { return errorDe(error, 'Todavía falta actualizar la base de datos para anotar el pase.') ?? { error: 'No pudimos anotar el pase. Probá de nuevo.' }; }
  revalidar(RUTAS_PASE);
  await confirmarRegistro(datos.libro_id, respuesta.id, persona.id);
  const params = new URLSearchParams({ libro: datos.libro_id, mes: respuesta.fecha.slice(0, 7), registrado: respuesta.id });
  return { redirigir: `/financieros-varios?${params}` };
}

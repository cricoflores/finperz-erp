'use server';

import { ErrorOperacion, tienePrefijoDeAsistente } from '@finperz/motor';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { iniciarIngresoGoogle } from './google';
import { authDeOperacion, personaVerificada } from './sesion';

const credenciales = z.object({ email: z.email().max(254), contrasena: z.string().min(1).max(4096) });
const codigoDelAutenticador = z.object({ factor: z.uuid(), codigo: z.string().regex(/^\d{6}$/) });
const errorDeIngreso = 'El email o la contraseña no son correctos. Revisalos y probá de nuevo.';
const errorDeCodigo = 'El código no es válido o venció. Revisá el código actual y probá de nuevo.';

export type EstadoDeFormulario = { error?: string };
export type EstadoDeAlta = EstadoDeFormulario & { alta?: { factor: string; qr: string } };

export async function iniciarSesion(_: EstadoDeFormulario, campos: FormData): Promise<EstadoDeFormulario> {
  const entrada = credenciales.safeParse({ email: campos.get('email'), contrasena: campos.get('contrasena') });
  if (!entrada.success || tienePrefijoDeAsistente(entrada.data.contrasena)) return { error: errorDeIngreso };
  const auth = await authDeOperacion();
  const { error } = await auth.signInWithPassword({
    email: entrada.data.email,
    password: entrada.data.contrasena,
  });
  if (error) return { error: errorDeIngreso };
  redirect('/segundo-factor');
}

export async function iniciarSesionConGoogle(): Promise<void> {
  const { destino } = await iniciarIngresoGoogle(authDeOperacion);
  redirect(destino);
}

export async function prepararAutenticador(): Promise<EstadoDeAlta> {
  const auth = await authDeOperacion();
  const { data: factores, error } = await auth.mfa.listFactors();
  if (error) redirect('/entrar');
  if (factores.totp.length) redirect('/segundo-factor');
  for (const factor of factores.all.filter((actual) => actual.factor_type === 'totp' && actual.status === 'unverified')) {
    const { error: errorDeBaja } = await auth.mfa.unenroll({ factorId: factor.id });
    if (errorDeBaja) return { error: 'No pudimos renovar el código QR. Probá de nuevo.' };
  }
  const alta = await auth.mfa.enroll({ factorType: 'totp', friendlyName: 'finperz' });
  if (alta.error) return { error: 'No pudimos generar el código QR. Probá de nuevo.' };
  return { alta: { factor: alta.data.id, qr: alta.data.totp.qr_code } };
}

export async function verificarAutenticador(_: EstadoDeFormulario, campos: FormData): Promise<EstadoDeFormulario> {
  const entrada = codigoDelAutenticador.safeParse({ factor: campos.get('factor'), codigo: campos.get('codigo') });
  if (!entrada.success) return { error: 'Ingresá los 6 dígitos que muestra el autenticador.' };

  const auth = await authDeOperacion();
  const { data: factores, error } = await auth.mfa.listFactors();
  if (error) redirect('/entrar');
  const disponibles = factores.totp.length ? factores.totp : factores.all.filter((factor) => factor.factor_type === 'totp');
  if (!disponibles.some((factor) => factor.id === entrada.data.factor)) return { error: errorDeCodigo };
  const verificacion = await auth.mfa.challengeAndVerify({ factorId: entrada.data.factor, code: entrada.data.codigo });
  if (verificacion.error) return { error: errorDeCodigo };
  try {
    await personaVerificada(verificacion.data.access_token);
  } catch (errorDeSesion) {
    if (!(errorDeSesion instanceof ErrorOperacion)) throw errorDeSesion;
    return { error: 'No pudimos verificar tu sesión. Volvé a entrar.' };
  }
  redirect('/');
}

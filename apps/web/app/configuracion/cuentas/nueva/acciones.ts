'use server';

import { ejecutarComando, ErrorOperacion } from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../../../auth/sesion';

export type EstadoNuevaCuenta = {
  error?: string;
  creadas?: { codigo: string; nombre: string }[];
};

type RespuestaAlta = {
  codigo: string;
  nombre: string;
  cuenta_disponible?: { codigo: string; nombre: string };
  cuenta_acreditar?: { codigo: string; nombre: string };
};

export async function crearCuentaPorTipo(_: EstadoNuevaCuenta, campos: FormData): Promise<EstadoNuevaCuenta> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const libroId = String(campos.get('libro_id') ?? '');
  const tipoCuenta = String(campos.get('tipo_cuenta') ?? '');
  const nombre = String(campos.get('nombre') ?? '').trim();
  const moneda = String(campos.get('moneda') ?? 'ARS');
  const cobraQrPoint = campos.get('cobra_qr_point') === 'on';
  const claveRecibida = String(campos.get('clave_idempotencia') ?? '').trim();
  const claveIdempotencia = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claveRecibida)
    ? claveRecibida
    : randomUUID();

  if (!tipoCuenta) return { error: 'Elegí un tipo de cuenta.' };
  if (!nombre) return { error: 'Escribí un nombre para la cuenta.' };
  if (moneda !== 'ARS' && moneda !== 'USD') return { error: 'Elegí una moneda válida (ARS o USD).' };

  try {
    const respuesta = await ejecutarComando(persona, 'crear_cuenta', claveIdempotencia, {
      libro_id: libroId,
      tipo_cuenta: tipoCuenta,
      nombre,
      moneda,
      ...(tipoCuenta === 'billetera_mp' ? { cobra_qr_point: cobraQrPoint } : {}),
    });
    const datos = respuesta as unknown as RespuestaAlta;
    const creadas = datos.cuenta_disponible && datos.cuenta_acreditar
      ? [
          { codigo: datos.cuenta_disponible.codigo, nombre: datos.cuenta_disponible.nombre },
          { codigo: datos.cuenta_acreditar.codigo, nombre: datos.cuenta_acreditar.nombre },
        ]
      : [{ codigo: datos.codigo, nombre: datos.nombre }];

    revalidatePath('/configuracion/cuentas/nueva');
    revalidatePath('/configuracion/medios-pago');
    revalidatePath('/plan-de-cuentas');
    return { creadas };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos crear la cuenta. Probá de nuevo.' };
  }
}

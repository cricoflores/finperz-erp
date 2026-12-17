'use server';

import { randomUUID } from 'node:crypto';
import { centavosDesdeDecimal, ejecutarComando, ErrorOperacion, registrarAsiento } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';

export type EstadoAccion = {
  error: string | null;
  asientoId?: string;
  numero?: number;
};

export async function filtrarMovimientos(campos: FormData) {
  const params = new URLSearchParams();
  const libro = String(campos.get('libro') ?? '').trim();
  if (libro) params.set('libro', libro);
  for (const clave of ['desde', 'hasta', 'cuenta_id', 'origen', 'texto'] as const) {
    const valor = String(campos.get(clave) ?? '').trim();
    if (valor) params.set(clave, valor);
  }
  redirect(`/movimientos?${params.toString()}`);
}

export async function registrarMovimientoManual(_: EstadoAccion, campos: FormData): Promise<EstadoAccion> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const libro_id = String(campos.get('libro_id') ?? '');
  const fecha = String(campos.get('fecha') ?? '').trim();
  const motivo = String(campos.get('motivo') ?? '').trim();
  const clave = String(campos.get('clave') ?? '') || randomUUID();

  const cuentas = campos.getAll('cuenta_id').map((v) => String(v).trim());
  const debes = campos.getAll('debe').map((v) => String(v).trim());
  const haberes = campos.getAll('haber').map((v) => String(v).trim());

  const renglones: ({ cuenta_id: string; debe: string } | { cuenta_id: string; haber: string })[] = [];
  for (let i = 0; i < cuentas.length; i += 1) {
    const cuenta_id = cuentas[i];
    const debe = debes[i] ?? '';
    const haber = haberes[i] ?? '';
    if (!cuenta_id && !debe && !haber) continue;
    if (!cuenta_id) return { error: `Renglón ${i + 1}: elegí una cuenta.` };
    if (debe && haber) return { error: `Renglón ${i + 1}: cargá importe solo en debe o solo en haber.` };
    if (!debe && !haber) return { error: `Renglón ${i + 1}: cargá un importe en debe o en haber.` };
    renglones.push(debe ? { cuenta_id, debe } : { cuenta_id, haber });
  }

  if (renglones.length < 2) {
    return { error: 'Cargá al menos dos renglones para que el asiento cuadre (debe = haber).' };
  }

  try {
    const respuesta = await registrarAsiento(persona, clave, {
      libro_id,
      ...(fecha ? { fecha } : {}),
      tipo: 'manual',
      motivo,
      renglones,
    });
    revalidatePath('/movimientos');
    revalidatePath('/mayor');
    revalidatePath('/resultado');
    return { error: null, asientoId: String(respuesta.id), numero: Number(respuesta.numero) };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos registrar el movimiento. Probá de nuevo.' };
  }
}

export async function registrarSalidaPersona(_: EstadoAccion, campos: FormData): Promise<EstadoAccion> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const libro_id = String(campos.get('libro_id') ?? '');
  const fecha = String(campos.get('fecha') ?? '').trim();
  const motivo = String(campos.get('motivo') ?? '').trim();
  const clave = String(campos.get('clave') ?? '') || randomUUID();
  const personaClave = String(campos.get('persona') ?? '').trim();
  const clasificacion = String(campos.get('clasificacion') ?? '').trim();
  const cuenta_medio_id = String(campos.get('cuenta_medio_id') ?? '').trim();
  const importe = String(campos.get('importe') ?? '').trim();

  if (!personaClave) return { error: 'Elegí a qué persona se entrega la plata.' };
  if (!cuenta_medio_id) return { error: 'Elegí de qué cuenta sale la plata (Caja o Banco).' };

  let monto_centavos: string;
  try {
    monto_centavos = centavosDesdeDecimal(importe).toString();
  } catch {
    return { error: 'Indicá un importe válido mayor a cero (usá coma decimal, ej. 5000,00).' };
  }

  const [tipoPersona, personaId] = personaClave.split(':');
  const datosPersona = tipoPersona === 'socio'
    ? { socio_id: personaId }
    : tipoPersona === 'beneficiario'
      ? { beneficiario_retiro_id: personaId }
      : null;
  if (!datosPersona || !personaId) return { error: 'La persona elegida no es válida.' };

  try {
    const respuesta = await ejecutarComando(persona, 'registrar_salida_persona', clave, {
      libro_id,
      ...datosPersona,
      ...(clasificacion ? { clasificacion } : {}),
      cuenta_medio_id,
      ...(fecha ? { fecha } : {}),
      monto_centavos,
      ...(motivo ? { motivo } : {}),
    });
    revalidatePath('/movimientos');
    revalidatePath('/mayor');
    revalidatePath('/resultado');
    return { error: null, asientoId: String(respuesta.id), numero: Number(respuesta.numero) };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos registrar la salida. Probá de nuevo.' };
  }
}

export async function revertirMovimiento(_: EstadoAccion, campos: FormData): Promise<EstadoAccion> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const asiento_id = String(campos.get('asiento_id') ?? '');
  const fecha = String(campos.get('fecha') ?? '').trim();
  const motivo = String(campos.get('motivo') ?? '').trim();
  const clave = String(campos.get('clave') ?? '') || randomUUID();

  try {
    const respuesta = await ejecutarComando(persona, 'revertir_asiento', clave, {
      asiento_id,
      ...(fecha ? { fecha } : {}),
      ...(motivo ? { motivo } : {}),
    });
    revalidatePath('/movimientos');
    revalidatePath('/mayor');
    revalidatePath('/resultado');
    return { error: null, asientoId: String(respuesta.id), numero: Number(respuesta.numero) };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos registrar la reversa. Probá de nuevo.' };
  }
}

'use server';

import { randomUUID } from 'node:crypto';
import {
  ejecutarComando,
  ErrorOperacion,
  parsearImportePesosACentavos,
  proponerMovimientoPersonalPorChat,
} from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../auth/sesion';

export type EstadoAccionMisFinanzas = { error?: string; ok?: string };

async function exigirPersona() {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  return persona;
}

function textoDe(campos: FormData, nombre: string) {
  const valor = campos.get(nombre);
  return typeof valor === 'string' ? valor.trim() : '';
}

function traducir(error: unknown): EstadoAccionMisFinanzas {
  if (error instanceof ErrorOperacion) return { error: error.message };
  throw error;
}

export async function crearCuentaPersonalAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  try {
    await ejecutarComando(persona, 'crear_cuenta_personal', randomUUID(), {
      libro_id: textoDe(campos, 'libro_id'),
      tipo_cuenta: textoDe(campos, 'tipo_cuenta'),
      nombre: textoDe(campos, 'nombre'),
      moneda: textoDe(campos, 'moneda') || 'ARS',
      plazo: textoDe(campos, 'plazo') || undefined,
    });
    revalidatePath('/mis-finanzas');
    return { ok: 'Cuenta agregada.' };
  } catch (error) {
    return traducir(error);
  }
}

export async function crearCategoriaGastoAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  try {
    await ejecutarComando(persona, 'crear_categoria_gasto_personal', randomUUID(), {
      libro_id: textoDe(campos, 'libro_id'),
      nombre: textoDe(campos, 'nombre'),
    });
    revalidatePath('/mis-finanzas');
    return { ok: 'Categoría agregada.' };
  } catch (error) {
    return traducir(error);
  }
}

export async function registrarMovimientoPersonalAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  const centavos = parsearImportePesosACentavos(textoDe(campos, 'monto'));
  if (!centavos) return { error: 'Indicá un monto válido mayor a cero.' };

  try {
    await ejecutarComando(persona, 'registrar_movimiento_personal', randomUUID(), {
      libro_id: textoDe(campos, 'libro_id'),
      tipo_movimiento: textoDe(campos, 'tipo_movimiento'),
      fecha: textoDe(campos, 'fecha') || undefined,
      monto_centavos: centavos.toString(),
      cuenta_origen_id: textoDe(campos, 'cuenta_origen_id'),
      cuenta_destino_id: textoDe(campos, 'cuenta_destino_id'),
      descripcion: textoDe(campos, 'descripcion') || undefined,
    });
    revalidatePath('/mis-finanzas');
    return { ok: 'Movimiento guardado.' };
  } catch (error) {
    return traducir(error);
  }
}

export async function proponerPorChatAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  try {
    await proponerMovimientoPersonalPorChat(persona, randomUUID(), {
      libro_id: textoDe(campos, 'libro_id'),
      texto: textoDe(campos, 'texto'),
      fecha: textoDe(campos, 'fecha') || undefined,
    });
    revalidatePath('/mis-finanzas');
    return { ok: 'Propuesta lista para revisar y confirmar.' };
  } catch (error) {
    return traducir(error);
  }
}

export async function confirmarPropuestaPersonalAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  try {
    await ejecutarComando(persona, 'confirmar_propuesta_personal', randomUUID(), {
      libro_id: textoDe(campos, 'libro_id'),
      propuesta_id: textoDe(campos, 'propuesta_id'),
      cuenta_origen_id: textoDe(campos, 'cuenta_origen_id') || undefined,
      cuenta_destino_id: textoDe(campos, 'cuenta_destino_id') || undefined,
    });
    revalidatePath('/mis-finanzas');
    return { ok: 'Movimiento confirmado.' };
  } catch (error) {
    return traducir(error);
  }
}

export async function descartarPropuestaPersonalAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  try {
    await ejecutarComando(persona, 'descartar_propuesta_personal', randomUUID(), {
      libro_id: textoDe(campos, 'libro_id'),
      propuesta_id: textoDe(campos, 'propuesta_id'),
    });
    revalidatePath('/mis-finanzas');
    return { ok: 'Propuesta descartada.' };
  } catch (error) {
    return traducir(error);
  }
}

export async function fijarPresupuestoPersonalAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  const centavos = parsearImportePesosACentavos(textoDe(campos, 'monto'));
  if (!centavos) return { error: 'Indicá un presupuesto válido mayor a cero.' };

  try {
    await ejecutarComando(persona, 'fijar_presupuesto_personal', randomUUID(), {
      libro_id: textoDe(campos, 'libro_id'),
      cuenta_id: textoDe(campos, 'cuenta_id'),
      mes: textoDe(campos, 'mes'),
      monto_centavos: centavos.toString(),
    });
    revalidatePath('/mis-finanzas');
    return { ok: 'Presupuesto guardado.' };
  } catch (error) {
    return traducir(error);
  }
}

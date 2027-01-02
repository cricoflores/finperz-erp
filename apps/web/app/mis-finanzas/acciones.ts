'use server';

import { randomUUID } from 'node:crypto';
import {
  consultarDescalceEspejo,
  ejecutarComando,
  ErrorOperacion,
  parsearImportePesosACentavos,
  proponerMovimientoPersonalPorChat,
  type RespuestaCorregirDescalce,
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

function claveDe(campos: FormData) {
  return textoDe(campos, 'clave') || randomUUID();
}

function traducir(error: unknown): EstadoAccionMisFinanzas {
  if (error instanceof ErrorOperacion) return { error: error.message };
  throw error;
}

function parsearCentavosOpcionalOCero(bruto: string): string | undefined | null {
  const limpio = bruto.trim();
  if (!limpio) return undefined;
  if (/^0+(?:[.,]0{1,2})?$/.test(limpio)) return '0';
  const centavos = parsearImportePesosACentavos(limpio);
  return centavos ? centavos.toString() : null;
}

export async function inicializarMisFinanzasAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  try {
    await ejecutarComando(persona, 'inicializar_mis_finanzas', claveDe(campos), {});
    revalidatePath('/mis-finanzas');
    return { ok: 'Mis finanzas activado.' };
  } catch (error) {
    return traducir(error);
  }
}

export async function registrarSaldosInicialesAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  const libroId = textoDe(campos, 'libro_id');
  const saldos: { cuenta_id: string; monto_centavos: string }[] = [];

  for (const [nombre, valor] of campos.entries()) {
    if (!nombre.startsWith('saldo_')) continue;
    const texto = typeof valor === 'string' ? valor.trim() : '';
    if (!texto || /^0+(?:[.,]0{1,2})?$/.test(texto)) continue;
    const centavos = parsearImportePesosACentavos(texto);
    if (!centavos) return { error: 'Revisá los importes: usá montos válidos mayores a cero.' };
    saldos.push({ cuenta_id: nombre.slice('saldo_'.length), monto_centavos: centavos.toString() });
  }

  if (saldos.length === 0) {
    return { error: 'Cargá al menos una cuenta con saldo inicial mayor a cero.' };
  }

  try {
    await ejecutarComando(persona, 'registrar_saldos_iniciales_personales', claveDe(campos), {
      libro_id: libroId,
      saldos,
    });
    revalidatePath('/mis-finanzas');
    return { ok: 'Saldos iniciales guardados.' };
  } catch (error) {
    return traducir(error);
  }
}

export async function crearCuentaPersonalAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  try {
    await ejecutarComando(persona, 'crear_cuenta_personal', claveDe(campos), {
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
    await ejecutarComando(persona, 'crear_categoria_gasto_personal', claveDe(campos), {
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
    await ejecutarComando(persona, 'registrar_movimiento_personal', claveDe(campos), {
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
    await proponerMovimientoPersonalPorChat(persona, claveDe(campos), {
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
  const ganancia = parsearCentavosOpcionalOCero(textoDe(campos, 'monto_ganancia'));
  const devolucion = parsearCentavosOpcionalOCero(textoDe(campos, 'monto_devolucion'));
  if (ganancia === null || devolucion === null) {
    return { error: 'Indicá importes válidos para el reparto entre ganancia y devolución.' };
  }

  try {
    await ejecutarComando(persona, 'confirmar_propuesta_personal', claveDe(campos), {
      libro_id: textoDe(campos, 'libro_id'),
      propuesta_id: textoDe(campos, 'propuesta_id'),
      cuenta_personal_id: textoDe(campos, 'cuenta_personal_id') || undefined,
      cuenta_origen_id: textoDe(campos, 'cuenta_origen_id') || undefined,
      cuenta_destino_id: textoDe(campos, 'cuenta_destino_id') || undefined,
      monto_ganancia_centavos: ganancia,
      monto_devolucion_centavos: devolucion,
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
    await ejecutarComando(persona, 'descartar_propuesta_personal', claveDe(campos), {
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
    await ejecutarComando(persona, 'fijar_presupuesto_personal', claveDe(campos), {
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

export async function revertirAsientoPersonalAccion(
  _: EstadoAccionMisFinanzas,
  campos: FormData,
): Promise<EstadoAccionMisFinanzas> {
  const persona = await exigirPersona();
  try {
    await ejecutarComando(persona, 'revertir_asiento', claveDe(campos), {
      asiento_id: textoDe(campos, 'asiento_id'),
      fecha: textoDe(campos, 'fecha') || undefined,
      motivo: textoDe(campos, 'motivo') || undefined,
    });
    revalidatePath('/mis-finanzas');
    return { ok: 'Reversa registrada en Mis finanzas.' };
  } catch (error) {
    const resultado = traducir(error);
    return resultado.error
      ? { error: resultado.error.replace(/\basiento\b/gi, 'movimiento') }
      : resultado;
  }
}

export type EstadoCorreccionDescalce = { ok?: true; respuesta?: RespuestaCorregirDescalce; vista?: Awaited<ReturnType<typeof consultarDescalceEspejo>>; error?: string };

export async function corregirDescalceEspejoAccion(
  _: EstadoCorreccionDescalce,
  campos: FormData,
): Promise<EstadoCorreccionDescalce> {
  const persona = await exigirPersona();
  const libroId = textoDe(campos, 'libro_id');
  try {
    const respuesta = await ejecutarComando(persona, 'corregir_descalce_espejo', claveDe(campos), {
      libro_id: libroId,
      huella: textoDe(campos, 'huella'),
    }) as unknown as RespuestaCorregirDescalce;
    revalidatePath('/mis-finanzas');
    return { ok: true, respuesta };
  } catch (error) {
    const traducido = traducir(error);
    const vista = await consultarDescalceEspejo(persona, libroId).catch(() => undefined);
    revalidatePath('/mis-finanzas');
    return { error: traducido.error ?? 'No pudimos registrar la inversión. Probá de nuevo en unos minutos.', vista };
  }
}

'use server';

import { randomUUID } from 'node:crypto';
import {
  centavosDesdeDecimal, consultarAlcanceLoteFudo, consultarBandeja, ejecutarComando, ErrorOperacion,
  guardarYConfirmarLotePlanilla,
} from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';

export async function revisar(_: string | null, campos: FormData): Promise<string | null> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const libro_id = campos.get('libro_id');
  const propuesta_id = campos.get('propuesta_id');
  const clave = campos.get('clave') || randomUUID();
  const accion = campos.get('accion');
  const confirmar = () => ejecutarComando(persona, 'confirmar_propuestas', clave, { libro_id, propuestas: [propuesta_id] });
  const corregir = (datos: object) => ejecutarComando(persona, 'corregir_propuesta', clave, { propuesta_id, ...datos });

  try {
    switch (accion) {
      case 'confirmar':
        await confirmar();
        break;
      case 'corregir':
        await corregir({ contrapartida_id: campos.get('cuenta'), confirmar: true });
        break;
      case 'ensenar':
        await corregir({ contrapartida_id: campos.get('cuenta'), confirmar: true,
          campo_regla_fudo: campos.get('campo'), ensenar_regla: campos.get('texto') });
        break;
      case 'si_fue_venta':
      case 'no_fue_venta':
        await ejecutarComando(persona, 'resolver_venta_fudo', clave, { libro_id, propuesta_id, decision: accion });
        break;
      case 'descartar_anulacion_consumo_interno':
      case 'descartar_propina_mp':
        await ejecutarComando(persona, accion, clave, { libro_id, propuesta_id });
        break;
      case 'resumen':
        await ejecutarComando(persona, 'confirmar_resumen_ventas_fudo', clave, { libro_id, fecha: campos.get('fecha') });
        break;
      case 'cliente':
        await corregir({ cliente_cuenta_id: campos.get('cuenta') });
        break;
      case 'revisar_propina':
        await corregir({ aprobar_revision_propina: true });
        break;
      case 'costo': {
        const pesos = String(campos.get('costo') ?? '').trim();
        await corregir({ costo_centavos: centavosDesdeDecimal(pesos).toString() });
        break;
      }
      case 'asignar_persona': {
        const personaClave = String(campos.get('persona') ?? '').trim();
        const clasificacion = String(campos.get('clasificacion') ?? '').trim();
        const [tipoPersona, personaId] = personaClave.split(':');
        if (!personaId || (tipoPersona !== 'socio' && tipoPersona !== 'beneficiario')) {
          return 'Elegí una persona para asignar esta salida.';
        }
        await corregir({
          ...(tipoPersona === 'socio' ? { socio_id: personaId } : { beneficiario_retiro_id: personaId }),
          ...(clasificacion ? { clasificacion_retiro: clasificacion } : {}),
          confirmar: true,
        });
        break;
      }
      default:
        return 'Elegí qué hacer con la propuesta.';
    }
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return error.message;
    }
    if (accion === 'costo' && error instanceof RangeError) return 'Indicá un costo mayor que cero, en pesos. Por ejemplo 1500,50.';
    return 'No pudimos guardar el cambio. Probá de nuevo.';
  }

  revalidatePath('/bandeja');
  revalidatePath('/');
  revalidatePath('/importar/fudo');
  return null;
}

export async function confirmarLote(_: string | null, campos: FormData): Promise<string | null> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const libro_id = String(campos.get('libro_id') ?? '');
  const mes = String(campos.get('mes') ?? '');
  const huella_esperada = String(campos.get('alcance') ?? '');
  const clave = String(campos.get('clave') || randomUUID());
  try {
    // Lo que queda fuera de la página lo cuenta el servidor. Si el lote cambió, responde el comando:
    // compara la huella en la misma transacción, o devuelve lo ya hecho si es un reintento.
    if (campos.get('alcance_confirmado') !== 'si') {
      const { propuestas } = await consultarBandeja(persona, libro_id, 'pendiente', { pagina: campos.get('pagina') });
      const lote = await consultarAlcanceLoteFudo(persona, libro_id, mes, propuestas.map((p) => p.id));
      if (lote.huella === huella_esperada && lote.propuestas_fuera > 0) {
        revalidatePath('/bandeja');
        return 'Hay propuestas del lote en otras páginas. Marcá que querés confirmar todo el alcance.';
      }
    }
    await ejecutarComando(persona, 'confirmar_resumenes_ventas_fudo_lote', clave, { libro_id, mes, huella_esperada });
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      if (error.codigo === 'conflicto') revalidatePath('/bandeja');
      return error.message;
    }
    return 'No pudimos confirmar los resúmenes. Probá de nuevo.';
  }
  revalidatePath('/bandeja');
  revalidatePath('/');
  revalidatePath('/cierre');
  revalidatePath('/importar/fudo');
  return null;
}

export async function elegirMes(campos: FormData) {
  const libro = String(campos.get('libro') ?? '');
  const mes = String(campos.get('mes') ?? '');
  redirect(`/bandeja?${new URLSearchParams({ libro, mes })}`);
}

export type ResultadoLote = { error?: string; confirmados?: number };

const formaUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function leerAsignaciones(campo: FormDataEntryValue | null): { id: string; cuenta: string }[] | null {
  let valor: unknown;
  try {
    valor = JSON.parse(String(campo ?? '[]'));
  } catch {
    return null;
  }
  if (!Array.isArray(valor) || valor.length > 5000) return null;
  const vistos = new Set<string>();
  const lista: { id: string; cuenta: string }[] = [];
  for (const item of valor) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
    const claves = Object.keys(item);
    if (claves.length !== 2 || !claves.includes('id') || !claves.includes('cuenta')) return null;
    const { id, cuenta } = item as { id?: unknown; cuenta?: unknown };
    if (typeof id !== 'string' || typeof cuenta !== 'string' || !formaUuid.test(id) || !formaUuid.test(cuenta) || vistos.has(id)) return null;
    vistos.add(id);
    lista.push({ id, cuenta });
  }
  return lista;
}

export async function guardarYConfirmarLote(_: ResultadoLote | null, campos: FormData): Promise<ResultadoLote> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const libro_id = String(campos.get('libro_id') ?? '');
  const importacion_id = String(campos.get('importacion_id') ?? '');
  const pagina = String(campos.get('pagina') ?? '1');
  const huella = String(campos.get('huella') ?? '');
  const clave = String(campos.get('clave') || randomUUID());
  const asignaciones = leerAsignaciones(campos.get('asignaciones'));
  if (!asignaciones) {
    revalidatePath('/bandeja');
    return { error: 'Las cuentas elegidas no tienen el formato esperado. Actualizá la bandeja.' };
  }
  if (!formaUuid.test(libro_id) || !formaUuid.test(importacion_id) || !/^[0-9a-f]{32}$/i.test(huella)) {
    revalidatePath('/bandeja');
    return { error: 'Los datos del lote no son válidos. Actualizá la bandeja.' };
  }
  try {
    // El aviso de filas en otras páginas solo aplica si la huella del lote todavía es la mostrada.
    // La validación de cuentas y la idempotencia las resuelve el comando, incluso tras un COMMIT.
    if (campos.get('alcance_confirmado') !== 'si') {
      const [bandeja, bandejaPagina] = await Promise.all([
        consultarBandeja(persona, libro_id, 'pendiente'),
        consultarBandeja(persona, libro_id, 'pendiente', { pagina }),
      ]);
      const lote = bandeja.lotes_planilla?.find((l) => l.importacion_id === importacion_id);
      if (lote?.huella === huella) {
        const porAsignar = new Map(asignaciones.map((a) => [a.id, a.cuenta]));
        const filasLote = bandeja.propuestas.filter((p) => p.importacion_id === importacion_id
          && p.formato === 'planilla_generica');
        const conCuenta = filasLote.filter((p) => porAsignar.has(p.id) || p.contrapartida_id !== null).length;
        const enPagina = bandejaPagina.propuestas.filter((p) => p.importacion_id === importacion_id
          && p.formato === 'planilla_generica' && (porAsignar.has(p.id) || p.contrapartida_id !== null)).length;
        if (conCuenta > enPagina) {
          revalidatePath('/bandeja');
          return { error: `Hay ${conCuenta - enPagina} filas con cuenta en otras páginas. Volvé a confirmar todo el lote.` };
        }
      }
    }
    const respuesta = await guardarYConfirmarLotePlanilla(persona, clave, {
      libro_id, importacion_id, huella, asignaciones,
    });
    revalidatePath('/bandeja');
    revalidatePath('/');
    revalidatePath('/cierre');
    revalidatePath('/movimientos');
    revalidatePath('/mayor');
    revalidatePath('/resultado');
    return { confirmados: respuesta.confirmadas };
  } catch (error) {
    revalidatePath('/bandeja');
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos confirmar el lote. Probá de nuevo.' };
  }
}

export async function descartarPropuestaPlanilla(_: string | null, campos: FormData): Promise<string | null> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const libro_id = String(campos.get('libro_id') ?? '');
  const propuesta_id = String(campos.get('propuesta_id') ?? '');
  const clave = String(campos.get('clave') || randomUUID());
  try {
    await ejecutarComando(persona, 'descartar_propuesta_planilla', clave, { libro_id, propuesta_id });
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      if (error.codigo === 'conflicto') revalidatePath('/bandeja');
      return error.message;
    }
    return 'No pudimos descartar la fila. Probá de nuevo.';
  }
  revalidatePath('/bandeja');
  revalidatePath('/');
  return null;
}

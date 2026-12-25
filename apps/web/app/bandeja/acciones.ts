'use server';

import { randomUUID } from 'node:crypto';
import {
  centavosDesdeDecimal, consultarAlcanceLoteFudo, consultarBandeja, ejecutarComando, ErrorOperacion,
  guardarYConfirmarLotePlanilla, listarCuentas, listarSucursales, listarTurnos,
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
        await ejecutarComando(persona, accion, clave, { libro_id, propuesta_id });
        break;
      case 'descartar_propina_mp':
        await ejecutarComando(persona, accion, clave, { libro_id, propuesta_id, respuesta: 'no_se' });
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

export type AsignacionLote = {
  id: string; cuenta?: string | null; sucursal_id?: string | null; turno_id?: string | null;
  comun_confirmado?: boolean; motivo_comun?: string | null;
};
export type ResultadoLote = { error?: string; errores?: { id: string; texto: string }[]; confirmados?: number };
const formaUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CAMPOS = ['cuenta', 'sucursal_id', 'turno_id', 'comun_confirmado', 'motivo_comun'] as const;

function leerAsignaciones(campo: FormDataEntryValue | null): AsignacionLote[] | null {
  let valor: unknown; try { valor = JSON.parse(String(campo ?? '[]')); } catch { return null; }
  if (!Array.isArray(valor) || valor.length > 5000) return null;
  const vistos = new Set<string>(), lista: AsignacionLote[] = [];
  const uuidONulo = (v: unknown) => v === null || (typeof v === 'string' && formaUuid.test(v));
  for (const item of valor) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return null;
    const it = item as Record<string, unknown>, claves = Object.keys(it);
    if (!claves.includes('id') || claves.some((k) => k !== 'id' && !CAMPOS.includes(k as typeof CAMPOS[number]))) return null;
    if (typeof it.id !== 'string' || !formaUuid.test(it.id) || vistos.has(it.id)) return null;
    if (('cuenta' in it && !uuidONulo(it.cuenta)) || ('sucursal_id' in it && !uuidONulo(it.sucursal_id)) || ('turno_id' in it && !uuidONulo(it.turno_id))) return null;
    if ('comun_confirmado' in it && typeof it.comun_confirmado !== 'boolean') return null;
    if ('motivo_comun' in it && it.motivo_comun !== null && (typeof it.motivo_comun !== 'string' || it.motivo_comun.trim().length > 300)) return null;
    vistos.add(it.id);
    lista.push(Object.fromEntries([['id', it.id], ...CAMPOS.filter((k) => k in it).map((k) => [k, it[k]])]) as unknown as AsignacionLote);
  }
  return lista;
}

const cuentaEfectiva = (a: AsignacionLote | undefined, p: { contrapartida_id: string | null }) =>
  !a || !('cuenta' in a) ? p.contrapartida_id : a.cuenta ?? null;

async function mapearErrorLote(persona: Parameters<typeof consultarBandeja>[0], libro_id: string, importacion_id: string, asignaciones: AsignacionLote[], mensaje: string) {
  try {
    const conLinea = mensaje.match(/^La línea (\d+) \(«(.+?)»\) ([\s\S]+)$/);
    const [bandeja, cuentas, sucursales, turnos] = await Promise.all([
      consultarBandeja(persona, libro_id, 'pendiente'), listarCuentas(persona, libro_id),
      listarSucursales(persona, libro_id), listarTurnos(persona, libro_id),
    ]);
    const delLote = bandeja.propuestas.filter((p) => p.importacion_id === importacion_id && p.formato === 'planilla_generica');
    if (conLinea) {
      const [, linea, concepto, resto] = conLinea, p = delLote.find((x) => x.linea === Number(linea));
      return { id: p?.id ?? '', texto: `Línea ${linea} («${concepto}»): ${resto.charAt(0).toUpperCase()}${resto.slice(1)}` };
    }
    const porId = new Map(asignaciones.map((a) => [a.id, a])), cuentasPorId = new Map(cuentas.map((c) => [c.id, c]));
    const sucursalesPorId = new Map(sucursales.map((s) => [s.id, s])), turnosPorId = new Map(turnos.map((t) => [t.id, t]));
    const filas = delLote.map((p) => {
      const a = porId.get(p.id), usa = (k: keyof AsignacionLote) => !!a && k in a, cuenta = cuentaEfectiva(a, p);
      return { id: p.id, linea: p.linea, concepto: p.concepto, fecha: p.fecha, cuenta, tipo: cuenta ? cuentasPorId.get(cuenta) : undefined,
        sucursal: usa('sucursal_id') ? a!.sucursal_id ?? null : p.sucursal_id, turno: usa('turno_id') ? a!.turno_id ?? null : p.turno_id,
        comun: usa('comun_confirmado') ? a!.comun_confirmado ?? false : p.comun_confirmado, motivo: usa('motivo_comun') ? a!.motivo_comun ?? null : p.motivo_comun };
    }).filter((f) => f.cuenta !== null || porId.has(f.id)).sort((a, b) => (a.fecha === b.fecha ? a.linea - b.linea : a.fecha < b.fecha ? -1 : 1));
    const cerrado = mensaje.match(/período (\d{2})\/(\d{4}) está cerrado/), m = mensaje.toLowerCase();
    const sucursalMala = (f: typeof filas[number]) => f.sucursal !== null && (!sucursalesPorId.has(f.sucursal) || !sucursalesPorId.get(f.sucursal)!.activa);
    const turnoMalo = (f: typeof filas[number]) => f.turno !== null && (!turnosPorId.has(f.turno) || !turnosPorId.get(f.turno)!.activa);
    const fila = (cerrado && filas.find((f) => f.fecha.slice(5, 7) === cerrado[1] && f.fecha.slice(0, 4) === cerrado[2]))
      || (m.includes('no puede tener sucursal') ? filas.find((f) => f.comun && f.sucursal !== null) : undefined)
      || (m.includes('solo vale para mercadería') ? filas.find((f) => f.comun && f.tipo && f.tipo.rol !== 'cmv') : undefined)
      || (m.includes('indicá que la compra es común') ? filas.find((f) => !f.comun && Boolean(f.motivo?.trim())) : undefined)
      || (m.includes('necesita un motivo') ? filas.find((f) => f.comun && !f.motivo?.trim()) : undefined)
      || ((m.includes('ingreso o gasto') || m.includes('cuenta de resultado')) ? filas.find((f) => f.tipo && f.tipo.tipo !== 'ingreso' && f.tipo.tipo !== 'egreso' && (f.sucursal !== null || f.turno !== null || f.comun || Boolean(f.motivo))) : undefined)
      || (m.includes('sucursal') ? filas.find(sucursalMala) : undefined)
      || (m.includes('turno') ? filas.find(turnoMalo) : undefined);
    return fila ? { id: fila.id, texto: `Línea ${fila.linea} («${fila.concepto}»): ${mensaje.charAt(0).toUpperCase()}${mensaje.slice(1)}` } : null;
  } catch { return null; }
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
    return { error: 'Las cuentas o dimensiones elegidas no tienen el formato esperado. Actualizá la bandeja.' };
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
        const porAsignar = new Map(asignaciones.map((a) => [a.id, a]));
        const filasLote = bandeja.propuestas.filter((p) => p.importacion_id === importacion_id
          && p.formato === 'planilla_generica');
        const conCuenta = filasLote.filter((p) => cuentaEfectiva(porAsignar.get(p.id), p) !== null).length;
        const enPagina = bandejaPagina.propuestas.filter((p) => p.importacion_id === importacion_id
          && p.formato === 'planilla_generica' && cuentaEfectiva(porAsignar.get(p.id), p) !== null).length;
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
      const fila = await mapearErrorLote(persona, libro_id, importacion_id, asignaciones, error.message);
      return fila ? { error: fila.texto, errores: [fila] } : { error: error.message };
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

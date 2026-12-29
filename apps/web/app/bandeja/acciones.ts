'use server';

import { randomUUID } from 'node:crypto';
import {
  centavosDesdeDecimal, confirmarGrupoRegla, consultarAlcanceDiasFudo, consultarBandeja, consultarFrenosFudo, consultarGrupoRegla, consultarPropinasFudo,
  consultarPropuesta, ejecutarComando, ErrorOperacion, guardarYConfirmarLotePlanilla, listarCuentas, listarSucursales, listarTurnos,
  type AlcanceDiasFudo, type DetalleGrupoRegla, type FrenosFudo, type VistaPreviaRegla,
} from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { conComentarios, volverAMirar, type PendientesDeRegla } from './regla-pendientes';

function refrescarBandeja() {
  revalidatePath('/bandeja');
  revalidatePath('/');
  revalidatePath('/importar/fudo');
}

/** Devuelve el error, o los pendientes que coinciden si se enseñó una regla. */
export async function revisar(_: string | null, campos: FormData): Promise<string | null | PendientesDeRegla> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const libro_id = campos.get('libro_id');
  const propuesta_id = campos.get('propuesta_id');
  const clave = campos.get('clave') || randomUUID();
  const accion = campos.get('accion');
  const confirmar = () => ejecutarComando(persona, 'confirmar_propuestas', clave, { libro_id, propuestas: [propuesta_id] });
  const corregir = (datos: object) => ejecutarComando(persona, 'corregir_propuesta', clave, { propuesta_id, ...datos });

  let pendientes: PendientesDeRegla | null = null;
  try {
    switch (accion) {
      case 'confirmar':
        await confirmar();
        break;
      case 'corregir':
        await corregir({ contrapartida_id: campos.get('cuenta'), confirmar: true });
        break;
      case 'ensenar': {
        const r = await corregir({ contrapartida_id: campos.get('cuenta'), confirmar: true,
          campo_regla_fudo: campos.get('campo'), ensenar_regla: campos.get('texto') }) as unknown as { regla_id: string; vista_previa: VistaPreviaRegla };
        pendientes = await conComentarios(persona, String(libro_id), r.regla_id, String(propuesta_id), r.vista_previa);
        break;
      }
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

  refrescarBandeja();
  return pendientes;
}

export type ResultadoAplicarRegla =
  | { tipo: 'hecho'; aplicadas: number }
  /** No se cambió ninguno y la lista es otra: hay que volver a preguntar. */
  | { tipo: 'cambio'; mensaje: string; pendientes: PendientesDeRegla }
  /** No se cambió ninguno. */
  | { tipo: 'error'; mensaje: string | null }
  /** No sabemos si llegó a cambiar: repetir con la misma clave no aplica dos veces. */
  | { tipo: 'sin_respuesta' };

export async function aplicarRegla(pedido: { clave: string; libroId: string; reglaId: string; propuestaId: string; huella: string }): Promise<ResultadoAplicarRegla> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const { clave, libroId, reglaId, propuestaId, huella } = pedido;
  try {
    // G4: la clave la manda la pantalla y se repite al reintentar.
    const { aplicadas } = await ejecutarComando(persona, 'aplicar_regla_pendientes', clave, {
      libro_id: libroId, regla_id: reglaId, huella_pendientes: huella,
    }) as unknown as { aplicadas: number };
    refrescarBandeja();
    return { tipo: 'hecho', aplicadas };
  } catch (error) {
    const conocido = error instanceof ErrorOperacion ? error : null;
    if (conocido?.codigo === 'sin_sesion') redirect('/entrar');
    if (conocido && conocido.codigo !== 'conflicto') return { tipo: 'error', mensaje: conocido.message };
    // Se mira de nuevo: si la lista es la misma, no se cambió ninguno.
    const pendientes = await volverAMirar(persona, libroId, reglaId, propuestaId).catch(() => null);
    if (pendientes?.vista.huella_pendientes === huella) return { tipo: 'error', mensaje: conocido?.message ?? null };
    if (!conocido) return { tipo: 'sin_respuesta' };
    if (!pendientes) return { tipo: 'error', mensaje: conocido.message };
    refrescarBandeja();
    return { tipo: 'cambio', mensaje: conocido.message, pendientes };
  }
}

export type PedidoGrupoRegla = {
  libroId: string; regla_id: string; contrapartida_id: string; sentido: 'entrada' | 'salida'; pospuestos: string[];
};
export type ResultadoGrupoRegla =
  | { tipo: 'hecho'; confirmadas: number; total_centavos: string; pendientes: { total: number; sueltos: number } | null }
  /** No se confirmó ninguno y el grupo es otro. Sin detalle, ya no existe. */
  | { tipo: 'cambio'; detalle: DetalleGrupoRegla | null }
  /** No se confirmó ninguno. */
  | { tipo: 'error'; mensaje: string | null; detalle?: DetalleGrupoRegla }
  /** No sabemos si llegó a confirmar: repetir con la misma clave no confirma dos veces. */
  | { tipo: 'sin_respuesta' };

export async function cargarGrupoRegla(pedido: PedidoGrupoRegla): Promise<{ ok: true; detalle: DetalleGrupoRegla } | Fallo & { noExiste?: boolean }> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const { libroId: libro_id, regla_id, contrapartida_id, sentido, pospuestos } = pedido;
  try {
    return { ok: true, detalle: await consultarGrupoRegla(persona, { libro_id, regla_id, contrapartida_id, sentido, pospuestos }) };
  } catch (error) { return { ...rechazoFudo(error, 'No pudimos leer el grupo. Cerralo y probá de nuevo.'),
    noExiste: error instanceof ErrorOperacion && error.codigo === 'no_encontrado' }; }
}

/** El movimiento que se resuelve aparte, con todo lo que muestra su tarjeta. Null si ya no está pendiente. */
export async function cargarPropuestaGrupo(libroId: string, propuestaId: string) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  try {
    const propuesta = await consultarPropuesta(persona, libroId, propuestaId);
    return { ok: true as const, propuesta: propuesta?.estado === 'pendiente' ? propuesta : null };
  } catch (error) { return rechazoFudo(error, 'No pudimos leer el movimiento. Probá de nuevo.'); }
}

export async function confirmarGrupoReglaAccion(pedido: PedidoGrupoRegla & { clave: string; huella: string; propuestas: string[] }): Promise<ResultadoGrupoRegla> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const { clave, huella, propuestas, libroId: libro_id, regla_id, contrapartida_id, sentido, pospuestos } = pedido;
  const refrescar = () => { for (const ruta of ['/bandeja', '/', '/cierre', '/movimientos', '/mayor', '/resultado']) revalidatePath(ruta); };
  // El motor rearma la tanda con estos pospuestos y rechaza lo que no entra. Solo ordenan: no prueban qué se vio ni amplían permisos.
  const grupo = { libro_id, regla_id, contrapartida_id, sentido, pospuestos };
  try {
    const { confirmadas, total_centavos } = await confirmarGrupoRegla(persona, clave, { ...grupo, huella_grupo: huella, propuestas_ids: propuestas });
    refrescar();
    // Ya quedó confirmado: si falla esta lectura, solo falta el resumen de lo que queda.
    const pendientes = await consultarBandeja(persona, libro_id, 'pendiente', { pagina: 1, excluir_grupos_regla: true })
      .then((b) => ({ total: b.pendientes_total, sueltos: b.total })).catch(() => null);
    return { tipo: 'hecho', confirmadas, total_centavos, pendientes };
  } catch (error) {
    const conocido = error instanceof ErrorOperacion ? error : null;
    if (conocido?.codigo === 'sin_sesion') redirect('/entrar');
    if (conocido && conocido.codigo !== 'conflicto' && conocido.codigo !== 'no_encontrado') return { tipo: 'error', mensaje: conocido.message };
    // Se mira de nuevo: si el grupo es el mismo, no se confirmó ninguno.
    const detalle = await consultarGrupoRegla(persona, grupo)
      .catch((e: unknown) => e instanceof ErrorOperacion && e.codigo === 'no_encontrado' ? null : undefined);
    if (detalle?.huella_grupo === huella) return { tipo: 'error', mensaje: conocido?.message ?? null, detalle };
    if (!conocido) return { tipo: 'sin_respuesta' };
    if (detalle === undefined) return { tipo: 'error', mensaje: conocido.message };
    refrescar();
    return { tipo: 'cambio', detalle };
  }
}

export type ResumenBandejaFudo = {
  todos: AlcanceDiasFudo;
  listos: AlcanceDiasFudo['conjunto'];
  frenados: AlcanceDiasFudo['conjunto'];
};
const conjuntoVacio: AlcanceDiasFudo['conjunto'] = {
  dias: 0, ventas: 0, asientos: 0, total_centavos: '0', propinas_centavos: '0', medios: [], canales: [],
};

async function leerResumenFudo(persona: Parameters<typeof consultarBandeja>[0], libroId: string, mes: string): Promise<ResumenBandejaFudo> {
  const todos = await consultarAlcanceDiasFudo(persona, libroId, mes);
  const fechas = (listo: boolean) => todos.dias.filter((d) => d.listo === listo).map((d) => d.fecha);
  const [listos, frenados] = await Promise.all([
    fechas(true).length ? consultarAlcanceDiasFudo(persona, libroId, mes, fechas(true)) : Promise.resolve(null),
    fechas(false).length ? consultarAlcanceDiasFudo(persona, libroId, mes, fechas(false)) : Promise.resolve(null),
  ]);
  return { todos, listos: listos?.conjunto ?? conjuntoVacio, frenados: frenados?.conjunto ?? conjuntoVacio };
}

export async function resumenBandejaFudo(libroId: string, mes: string): Promise<ResumenBandejaFudo> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  return leerResumenFudo(persona, libroId, mes);
}

export async function totalesLoteFudo(libroId: string, mes: string, dias: string[]): Promise<
  { ok: true; alcance: AlcanceDiasFudo } | { ok: false; error: string }
> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  try {
    if (!Array.isArray(dias) || dias.length === 0) {
      return { ok: true, alcance: { mes, dias: [], conjunto: conjuntoVacio, huella: '' } };
    }
    return { ok: true, alcance: await consultarAlcanceDiasFudo(persona, libroId, mes, dias) };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { ok: false, error: error.message };
    }
    return { ok: false, error: 'No pudimos calcular los totales. Probá de nuevo.' };
  }
}

export type MotivoFrenoFudo = 'medio_sin_asignar' | 'propina_sin_revisar' | 'cliente_sin_elegir' | 'venta_en_revision' | 'desvio_mp';
export type RestanteFudo = {
  dias: number; ventas: number; en_revision: number;
  motivos: { motivo: MotivoFrenoFudo; dias: number; ventas: number; en_revision: number }[];
  listosSinElegir: { dias: number; ventas: number };
  otros: { gastos: number; movimientos: number };
};
export type ResultadoLoteFudo =
  | { ok: true; confirmados: number; fechas: string[]; resumen: ResumenBandejaFudo; restante: RestanteFudo }
  | { ok: false; error: string; resumen?: ResumenBandejaFudo; totales?: AlcanceDiasFudo };

const ORDEN_MOTIVOS: MotivoFrenoFudo[] = [
  'medio_sin_asignar', 'propina_sin_revisar', 'cliente_sin_elegir', 'venta_en_revision', 'desvio_mp',
];

export async function confirmarLoteFudo(entrada: {
  clave: string; libroId: string; mes: string; dias: string[]; diasALaVista: string[];
  huella: string; confirmaFueraDeVista: boolean;
}): Promise<ResultadoLoteFudo> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const { clave, libroId, mes, dias, diasALaVista, huella, confirmaFueraDeVista } = entrada;
  try {
    const respuesta = await ejecutarComando(persona, 'confirmar_lote_fudo', clave, {
      libro_id: libroId, dias, dias_a_la_vista: diasALaVista, huella_esperada: huella,
      ...(confirmaFueraDeVista ? { confirma_fuera_de_vista: true } : {}),
    });
    const resumen = await leerResumenFudo(persona, libroId, mes);
    const pendientes = await consultarBandeja(persona, libroId, 'pendiente');
    const otros = pendientes.propuestas.filter((p) => p.formato.startsWith('fudo_'));
    const ventasDe = (d: AlcanceDiasFudo['dias'][number]) => d.ventas;
    const enRevisionDe = (d: AlcanceDiasFudo['dias'][number]) => d.en_revision;
    const restantes = resumen.todos.dias;
    const motivos = ORDEN_MOTIVOS.map((motivo) => {
      const conMotivo = restantes.filter((d) => d.motivos.includes(motivo));
      return { motivo, dias: conMotivo.length, ventas: conMotivo.reduce((s, d) => s + ventasDe(d), 0),
        en_revision: conMotivo.reduce((s, d) => s + enRevisionDe(d), 0) };
    }).filter((m) => m.dias > 0);
    const sinElegir = restantes.filter((d) => d.listo);
    const restante: RestanteFudo = {
      dias: restantes.length, ventas: restantes.reduce((s, d) => s + ventasDe(d), 0),
      en_revision: restantes.reduce((s, d) => s + enRevisionDe(d), 0), motivos,
      listosSinElegir: { dias: sinElegir.length, ventas: sinElegir.reduce((s, d) => s + ventasDe(d), 0) },
      otros: {
        gastos: otros.filter((p) => p.fudo_tipo === 'gasto').length,
        movimientos: otros.filter((p) => p.fudo_tipo === 'movimiento_caja').length,
      },
    };
    revalidatePath('/bandeja'); revalidatePath('/'); revalidatePath('/cierre'); revalidatePath('/importar/fudo');
    return {
      ok: true, confirmados: Number(respuesta.confirmados),
      fechas: Array.isArray(respuesta.fechas) ? respuesta.fechas.map(String) : [], resumen, restante,
    };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      if (error.codigo === 'conflicto') {
        try {
          const [resumen, actuales] = await Promise.all([
            leerResumenFudo(persona, libroId, mes),
            Array.isArray(dias) && dias.length ? consultarAlcanceDiasFudo(persona, libroId, mes, dias) : Promise.resolve(undefined),
          ]);
          return { ok: false, error: error.message, resumen, ...(actuales ? { totales: actuales } : {}) };
        } catch { /* Mostramos el rechazo original aunque no se pueda refrescar. */ }
      }
      return { ok: false, error: error.message };
    }
    return { ok: false, error: 'No pudimos confirmar los resúmenes. Probá de nuevo.' };
  }
}

export type DiaFudoVisto = { dia: AlcanceDiasFudo['dias'][number] | null; huella: string; desvios: FrenosFudo['desvios'] };
type Fallo = { ok: false; error: string };

function rechazoFudo(error: unknown, generico: string): Fallo & { conflicto: boolean } {
  if (!(error instanceof ErrorOperacion)) return { ok: false, error: generico, conflicto: false };
  if (error.codigo === 'sin_sesion') redirect('/entrar');
  return { ok: false, error: error.message, conflicto: error.codigo === 'conflicto' };
}
function refrescarFudo() {
  for (const ruta of ['/bandeja', '/', '/cierre', '/importar/fudo']) revalidatePath(ruta);
}

/** El día como está ahora: lo que se muestra antes del sí. La huella se lee primero: si algo cambia después, el comando lo rechaza. */
export async function verDiaFudo(libroId: string, fecha: string): Promise<{ ok: true; visto: DiaFudoVisto } | Fallo> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  try {
    const mes = String(fecha).slice(0, 7);
    const alcance = await consultarAlcanceDiasFudo(persona, libroId, mes, [fecha]);
    const dia = alcance.dias.find((d) => d.fecha === fecha) ?? null;
    const desvios = dia?.desvios.length ? (await consultarFrenosFudo(persona, libroId, mes)).desvios : [];
    return { ok: true, visto: { dia, huella: alcance.huella, desvios: desvios.filter((d) => d.fecha === fecha) } };
  } catch (error) { return rechazoFudo(error, 'No pudimos leer el día. Probá de nuevo.'); }
}

export async function confirmarDiaFudo({ clave, libroId, fecha, huella, desvios }: {
  clave: string; libroId: string; fecha: string; huella: string; desvios: { billetera_id: string; diferencia_centavos: string }[];
}): Promise<{ ok: true; pendientes_centavos: string } | (Fallo & { visto?: DiaFudoVisto })> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  try {
    const respuesta = await ejecutarComando(persona, 'confirmar_resumen_ventas_fudo', clave, {
      libro_id: libroId, fecha, huella_esperada: huella, ...(desvios.length ? { desvios_aceptados: desvios } : {}),
    });
    refrescarFudo();
    return { ok: true, pendientes_centavos: String(respuesta.pendientes_revision_centavos ?? '0') };
  } catch (error) {
    const { conflicto, ...fallo } = rechazoFudo(error, 'No pudimos confirmar el día. Probá de nuevo.');
    const actual = conflicto ? await verDiaFudo(libroId, fecha) : null;
    return actual?.ok ? { ...fallo, visto: actual.visto } : fallo;
  }
}

export async function totalesPropinasFudo(libroId: string, ventas: string[]): Promise<
  { ok: true; cantidad: number; propinas_centavos: string; huella: string } | Fallo
> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  try {
    const { cantidad, propinas_centavos, huella } = await consultarPropinasFudo(persona, libroId, ventas);
    return { ok: true, cantidad, propinas_centavos, huella };
  } catch (error) { return rechazoFudo(error, 'No pudimos calcular el total. Probá de nuevo.'); }
}

export async function responderPropinasFudo({ clave, libroId, ventas, respuesta, huella }: {
  clave: string; libroId: string; ventas: string[]; respuesta: 'si' | 'no_se'; huella: string;
}): Promise<{ ok: true; ventas: number; propinas_centavos: string } | (Fallo & { conflicto: boolean })> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  try {
    const guardado = await ejecutarComando(persona, 'resolver_propinas_mp', clave, { libro_id: libroId, ventas, respuesta, huella_esperada: huella });
    refrescarFudo();
    return { ok: true, ventas: Number(guardado.ventas), propinas_centavos: String(guardado.propinas_centavos) };
  } catch (error) {
    const fallo = rechazoFudo(error, 'No pudimos guardar la respuesta. Probá de nuevo.');
    if (fallo.conflicto) revalidatePath('/bandeja');
    return fallo;
  }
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
        // La misma página que arma page.tsx: sin lo que va «Por regla».
        consultarBandeja(persona, libro_id, 'pendiente', { pagina, excluir_grupos_regla: true }),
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

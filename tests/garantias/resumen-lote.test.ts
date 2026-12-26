// R1.1 (#166): confirmar en lote los resúmenes diarios de ventas de Fudo sin observaciones.
// Datos inventados: Café Ejemplo, noviembre 2026. Controles negativos dentro de transacciones revertidas.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { herramientasMcp } from '../../apps/web/app/operaciones';
import { POST as confirmarLoteApi } from '../../apps/web/app/api/v1/libros/[id]/ventas-fudo/resumen-lote/route';
import { consultarAlcanceLoteFudo } from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

let titular: Sesion;
let lector: Sesion;

beforeAll(async () => {
  await prepararMotor();
  titular = await entrar(`titular-lote-${randomUUID()}@example.com`, true);
  lector = await entrar(`lector-lote-${randomUUID()}@example.com`, true);
}, 30_000);
afterAll(liberarMotor);

const LIMPIOS = ['2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06'];
const OBSERVADOS = ['2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12'];

async function comando(tx: TransaccionPrueba, operacion: string, datos: object, clave = randomUUID()) {
  const [fila] = await tx<{ respuesta: Record<string, unknown>; repetido: boolean }[]>`
    select * from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)
  `;
  return fila;
}

async function mutar(tx: TransaccionPrueba, firma: string, original: string, cambio: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, cambio));
}

async function preparar(tx: TransaccionPrueba, persona = titular.id) {
  await comoUsuarioSQL(tx, persona, { actor_tipo: 'persona', canal: 'api' });
  await comando(tx, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await comando(tx, 'responder_finanzas', { lleva_finanzas_personales: false });
  const { respuesta: negocio } = await comando(tx, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  const sujeto = String(negocio.sujeto_id);
  const libro = String(negocio.libro_id);
  await comando(tx, 'fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-11-01' });
  const cuentas = await tx<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro}`;
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  await comando(tx, 'configurar_medio_pago', {
    libro_id: libro, nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: cuenta('1.1.01.01'), canal: 'salon',
  });
  return { sujeto, libro };
}

type FilaVenta = {
  fecha: string; importe?: string; medio?: string; propina?: string; requiereIa?: boolean; sentido?: 'entrada' | 'salida';
  tipo?: 'venta' | 'anulacion'; ventaId?: string; detalle?: Record<string, string | boolean>;
};

async function importarVentas(tx: TransaccionPrueba, libro: string, filas: FilaVenta[]) {
  await comando(tx, 'importar_fudo', {
    libro_id: libro, formato: 'fudo_ventas', nombre_archivo: `ventas-${randomUUID()}.xlsx`,
    huella: randomBytes(32).toString('hex'),
    filas: filas.map((f, i) => ({
      linea: i + 2, fecha: f.fecha, concepto: `Venta Fudo · #${f.ventaId ?? i}`, sentido: f.sentido ?? 'entrada',
      importe: f.importe ?? '10000', propina: f.propina ?? '0', medio_pago: f.medio ?? 'Efectivo',
      tipo_movimiento: f.tipo ?? 'venta', venta_id: f.ventaId ?? `V-${i}`, canal_origen: null,
      detalle: f.detalle ?? (f.requiereIa ? { estado_origen: 'Eliminada' } : {}), requiere_ia: f.requiereIa ?? false,
    })),
  });
}

async function importarGastosYRetiro(tx: TransaccionPrueba, libro: string, fechaGasto: string, fechaRetiro: string) {
  await comando(tx, 'importar_fudo', {
    libro_id: libro, formato: 'fudo_gastos', nombre_archivo: 'gastos-ejemplo.xlsx', huella: randomBytes(32).toString('hex'),
    filas: [{
      linea: 2, fecha: fechaGasto, concepto: 'Gasto Fudo', sentido: 'salida', importe: '32050', propina: '0',
      medio_pago: 'Efectivo', tipo_movimiento: 'gasto', venta_id: null, canal_origen: null,
      detalle: { proveedor: 'Proveedor Ejemplo', comentario: 'Compra de prueba' }, requiere_ia: false,
    }],
  });
  await comando(tx, 'importar_fudo', {
    libro_id: libro, formato: 'fudo_movimientos_caja', nombre_archivo: 'movimientos-ejemplo.xlsx',
    huella: randomBytes(32).toString('hex'),
    filas: [{
      linea: 2, fecha: fechaRetiro, concepto: 'Retiro Fudo', sentido: 'salida', importe: '45000', propina: '0',
      medio_pago: null, tipo_movimiento: 'movimiento_caja', venta_id: null, canal_origen: null,
      detalle: { comentario: 'Retiro del titular' }, requiere_ia: false,
    }],
  });
}

async function crearBilleteraMp(tx: TransaccionPrueba, libro: string) {
  const { respuesta } = await comando(tx, 'crear_cuenta', {
    libro_id: libro, tipo_cuenta: 'billetera_mp', nombre: 'MP Lote Ejemplo', moneda: 'ARS', cobra_qr_point: true,
  });
  const alta = respuesta as unknown as { billetera_mp: { id: string }; cuenta_acreditar: { id: string } };
  await comando(tx, 'configurar_medio_pago', {
    libro_id: libro, nombre: 'Mercado Pago QR', tipo_destino: 'cuenta', cuenta_id: alta.cuenta_acreditar.id, canal: 'salon',
  });
  return alta.billetera_mp.id;
}

async function importarVentasMp(tx: TransaccionPrueba, libro: string, billeteraId: string, fecha: string, bruto: string) {
  await comando(tx, 'importar_ventas_mp', {
    libro_id: libro, billetera_id: billeteraId, nombre_archivo: 'ventas-mp-ejemplo.csv',
    huella: randomBytes(32).toString('hex'),
    filas: [{
      linea: 2, operacion_id: `MP-${randomUUID()}`, creada_en: `${fecha}T12:00:00-03:00`,
      aprobada_en: `${fecha}T12:00:00-03:00`, liberada_en: null, estado: 'approved', tipo_operacion: 'regular_payment',
      bruto_centavos: bruto, comision_centavos: '0', financiacion_centavos: '0', neto_centavos: bruto,
      devuelto_centavos: '0', contracargo_id: null, tipo_pago: 'credit_card', sub_unidad: null, local_id: null, caja_id: null,
    }],
  });
}

async function consultarLote(tx: TransaccionPrueba, libro: string) {
  const [fila] = await tx<{ lote: { mes: string; elegibles: string[]; observados: string[] } }[]>`
    select public.consultar_resumenes_ventas_fudo_lote(${libro}::uuid, '2026-11-01'::date) as lote
  `;
  return fila.lote;
}

async function escenario(tx: TransaccionPrueba) {
  const n = await preparar(tx);
  const billetera = await crearBilleteraMp(tx, n.libro);
  await importarVentas(tx, n.libro, [
    ...LIMPIOS.slice(0, 4).map((fecha, i) => ({ fecha, importe: String(10000 + i * 100), ventaId: `L-${i}` })),
    { fecha: LIMPIOS[4], importe: '10000', ventaId: 'L-4' },
    { fecha: LIMPIOS[4], importe: '2000', sentido: 'salida', tipo: 'anulacion', ventaId: 'L-4-A' },
    { fecha: OBSERVADOS[0], importe: '10000', medio: 'Mercado Pago QR', propina: '1000', ventaId: 'O-PROPINA' },
    { fecha: OBSERVADOS[1], importe: '5000', medio: 'Billetera Nueva Ejemplo', ventaId: 'O-MEDIO' },
    { fecha: OBSERVADOS[2], importe: '7000', requiereIa: true, ventaId: 'O-IA' },
    { fecha: OBSERVADOS[3], importe: '10000', medio: 'Mercado Pago QR', ventaId: 'O-DESVIO' },
  ]);
  await importarVentasMp(tx, n.libro, billetera, OBSERVADOS[3], '15000');
  await importarGastosYRetiro(tx, n.libro, LIMPIOS[0], LIMPIOS[1]);
  return { ...n, billetera };
}

type Respuesta = {
  confirmados: number; fechas: string[]; observados: string[];
  asientos: { fecha: string; asiento_id: string | null; numero: number | null; propuestas: number }[];
};

test('Criterio 1, 2 y 5: confirma los 5 días limpios en lote, deja 4 observados y no duplica', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await escenario(tx);
    expect(await consultarLote(tx, n.libro)).toEqual({ mes: '2026-11', elegibles: LIMPIOS, observados: OBSERVADOS });
    // El 09/11 queda observado por su propina y por nada más.
    const [{ dias }] = await tx`select public.consultar_alcance_lote_fudo(${n.libro}::uuid, '2026-11-01'::date)->'dias' as dias`;
    expect(dias.find((d: { fecha: string }) => d.fecha === OBSERVADOS[0]).motivos).toEqual(['propina_sin_revisar']);

    const clave = randomUUID();
    const r1 = await comando(tx, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: n.libro, mes: '2026-11' }, clave);
    expect(r1.repetido).toBe(false);
    const respuesta = r1.respuesta as unknown as Respuesta;
    expect(respuesta.confirmados).toBe(5);
    expect(respuesta.fechas).toEqual(LIMPIOS);
    expect(respuesta.observados).toEqual(OBSERVADOS);
    expect(respuesta.asientos.map((a) => a.fecha)).toEqual(LIMPIOS);
    expect(respuesta.asientos.every((a) => typeof a.asiento_id === 'string')).toBe(true);

    const asientos = await tx<{ id: string; fecha: string; tipo: string }[]>`
      select id, fecha::text as fecha, tipo from public.asientos where libro_id = ${n.libro} order by fecha`;
    expect(asientos.map((a) => a.fecha)).toEqual(LIMPIOS);
    expect(asientos.every((a) => a.tipo === 'automatico')).toBe(true);
    const renglones06 = await tx<{ codigo: string; debe: string; haber: string }[]>`
      select c.codigo, r.debe::text, r.haber::text from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = ${String(respuesta.asientos[4].asiento_id)} order by r.orden`;
    expect(renglones06).toEqual([
      { codigo: '1.1.01.01', debe: '8000', haber: '0' },
      { codigo: '4.1.01', debe: '0', haber: '8000' },
    ]);
    const pendientes = await tx<{ fecha: string; asiento_id: string | null }[]>`
      select fecha::text as fecha, asiento_id from public.propuestas
      where libro_id = ${n.libro} and fudo_tipo in ('venta', 'anulacion') and asiento_id is null and not descartada
      order by fecha`;
    expect(pendientes.map((p) => p.fecha)).toEqual(OBSERVADOS);
    expect(pendientes.every((p) => p.asiento_id === null)).toBe(true);
    const otros = await tx<{ fudo_tipo: string; asiento_id: string | null; descartada: boolean }[]>`
      select fudo_tipo, asiento_id, descartada from public.propuestas
      where libro_id = ${n.libro} and fudo_tipo in ('gasto', 'movimiento_caja') order by fudo_tipo`;
    expect(otros).toHaveLength(2);
    expect(otros.every((p) => p.asiento_id === null && !p.descartada)).toBe(true);

    const r2 = await comando(tx, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: n.libro, mes: '2026-11' }, clave);
    expect(r2.repetido).toBe(true);
    expect(r2.respuesta).toEqual(r1.respuesta);
    expect(await tx`select id from public.asientos where libro_id = ${n.libro}`).toHaveLength(5);
    const r3 = await comando(tx, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: n.libro, mes: '2026-11' }, randomUUID());
    expect(r3.repetido).toBe(false);
    expect(r3.respuesta).toMatchObject({ confirmados: 0, fechas: [], asientos: [], observados: OBSERVADOS });
    expect(await tx`select id from public.asientos where libro_id = ${n.libro}`).toHaveLength(5);

    const auditoria = await tx<{ actor_tipo: string; canal: string; detalle: { fechas: string[]; confirmados: number } }[]>`
      select actor_tipo, canal, detalle from public.auditoria
      where sujeto_id = ${n.sujeto} and accion = 'confirmar_resumenes_ventas_fudo_lote' order by id`;
    expect(auditoria).toHaveLength(2);
    expect(auditoria[0]).toMatchObject({ actor_tipo: 'persona', canal: 'api', detalle: { fechas: LIMPIOS, confirmados: 5 } });
  });
});

test('Un día con cliente de cuenta corriente sin asignar queda observado y el lote devuelve 0', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await preparar(tx);
    await comando(tx, 'configurar_medio_pago', {
      libro_id: n.libro, nombre: 'Cuenta corriente Ejemplo', tipo_destino: 'cuenta_corriente_clientes', canal: 'salon',
    });
    await importarVentas(tx, n.libro, [{
      fecha: '2026-11-14', importe: '6000', medio: 'Cuenta corriente Ejemplo', ventaId: 'CC-1',
      detalle: { cliente: 'Cliente sin cuenta' },
    }]);
    expect(await consultarLote(tx, n.libro)).toEqual({ mes: '2026-11', elegibles: [], observados: ['2026-11-14'] });
    const r = await comando(tx, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: n.libro, mes: '2026-11' });
    expect(r.respuesta).toMatchObject({ confirmados: 0, fechas: [], asientos: [] });
    expect(await tx`select id from public.asientos where libro_id = ${n.libro}`).toHaveLength(0);
    expect(await tx`select asiento_id from public.propuestas where libro_id = ${n.libro} and fudo_tipo = 'venta'`)
      .toEqual([{ asiento_id: null }]);
  });
});

test('Criterio 3 (G2): mes cerrado rechaza el lote sin tocar nada y el control negativo lo pone en rojo', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const n = await preparar(tx);
    await importarVentas(tx, n.libro, [{ fecha: '2026-11-02', ventaId: 'C-1' }, { fecha: '2026-11-03', ventaId: 'C-2' }]);
    await tx`reset role`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
      preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${n.libro}, '2026-11-01', 'ok', ${titular.id}, 'persona', 'app', ${titular.id}, 'Titular Ejemplo', now())`;
    await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => comando(sp, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: n.libro, mes: '2026-11' })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
    expect(await tx`select id from public.asientos where libro_id = ${n.libro}`).toHaveLength(0);
    expect(await tx<{ pendientes: number }[]>`select count(*)::int as pendientes from public.propuestas
      where libro_id = ${n.libro} and asiento_id is null and not descartada`).toEqual([{ pendientes: 2 }]);
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.exigir_periodo_abierto(uuid,date)',
      "  if exists (\n    select 1 from public.periodos\n    where libro_id = p_libro and mes = date_trunc('month', p_fecha::timestamp)::date and aprobado_por is not null\n  ) then",
      '  if false then');
    await expect(comprobar(tx)).rejects.toThrow();
  });
});

test('Criterio 4 (G5/G8): lector e IA rechazados, MCP no expone el lote y controles negativos', async () => {
  const comprobarLector = async (tx: TransaccionPrueba) => {
    const n = await preparar(tx);
    await importarVentas(tx, n.libro, [{ fecha: '2026-11-02', ventaId: 'V-LECTOR' }]);
    await tx`reset role`;
    await tx`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${n.sujeto}, ${lector.id}, 'lectura', array['ver'])`;
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => comando(sp, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: n.libro, mes: '2026-11' })))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propuestas_permiso_confirmar' });
    expect(await tx`select id from public.asientos where libro_id = ${n.libro}`).toHaveLength(0);
  };
  await enTransaccionDePrueba(comprobarLector);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.exigir_permiso_confirmar(uuid)',
      "  if not public.tiene_permiso(p_sujeto, 'confirmar_propuestas') then", '  if false then');
    await expect(comprobarLector(tx)).rejects.toThrow();
  });

  const comprobarIa = async (tx: TransaccionPrueba) => {
    const n = await preparar(tx);
    await importarVentas(tx, n.libro, [{ fecha: '2026-11-02', ventaId: 'V-IA' }]);
    await comando(tx, 'cambiar_llave_ia', { libro_id: n.libro, modo: 'reglas_aprobadas' });
    const agenteId = randomUUID();
    const credencialId = randomUUID();
    await tx`reset role`;
    await tx`insert into public.agentes (id, sujeto_id, persona_id, nombre, creado_por)
      values (${agenteId}, ${n.sujeto}, ${titular.id}, 'Agente de prueba', ${titular.id})`;
    await tx`insert into public.permisos_agente (sujeto_id, agente_id, libro_id, tarea, otorgado_por)
      values (${n.sujeto}, ${agenteId}, ${n.libro}, 'confirmar_resumen_ventas_fudo', ${titular.id})`;
    await tx`insert into finperz_privado.credenciales_mcp (id, sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${credencialId}, ${n.sujeto}, ${titular.id}, 'Agente de prueba', ${'d'.repeat(64)}, now() + interval '1 day', ${agenteId})`;
    const claims = {
      sub: titular.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'ia', canal: 'mcp',
      credencial_id: credencialId, agente_id: agenteId,
    };
    await tx`reset role`;
    await tx`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`;
    await tx`set local role authenticated`;
    await expect(tx.savepoint((sp) => comando(sp, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: n.libro, mes: '2026-11' })))
      .rejects.toMatchObject({ code: '42501' });
    await tx`reset role`;
    await tx`select set_config('request.jwt.claims', ${JSON.stringify(claims)}, true)`;
    await expect(tx.savepoint((sp) => sp`select finperz_privado.confirmar_resumenes_ventas_fudo_lote(${n.libro}::uuid, '2026-11-01'::date)`))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'resumen_lote_solo_persona' });
    expect(await tx`select id from public.asientos where libro_id = ${n.libro}`).toHaveLength(0);
  };
  await enTransaccionDePrueba(comprobarIa);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.confirmar_resumenes_ventas_fudo_lote(uuid,date)',
      "  if v_contexto.actor_tipo is distinct from 'persona' then", '  if false then');
    await expect(comprobarIa(tx)).rejects.toThrow();
  });
  expect(Object.hasOwn(herramientasMcp, 'confirmar_resumenes_ventas_fudo_lote')).toBe(false);
});

test('Criterio 4 (API): una sesión de IA recibe 403 en la ruta del lote', async () => {
  const tokenIa = await conPostgres(async (bd) => {
    await bd`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"actor_tipo":"ia"}'::jsonb where id = ${titular.id}`;
    try {
      return await titular.renovarToken();
    } finally {
      await bd`update auth.users set raw_app_meta_data = raw_app_meta_data || '{"actor_tipo":"persona"}'::jsonb where id = ${titular.id}`;
    }
  });
  const libro = randomUUID();
  const respuesta = await confirmarLoteApi(
    solicitud(tokenIa, `/libros/${libro}/ventas-fudo/resumen-lote`, 'POST', { mes: '2026-11' }), contexto(libro));
  expect(respuesta.status).toBe(403);
});

test('Control negativo del filtro de observaciones: si se saca, entran días observados', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const n = await escenario(tx);
    expect(await consultarLote(tx, n.libro)).toEqual({ mes: '2026-11', elegibles: LIMPIOS, observados: OBSERVADOS });
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.analizar_resumen_ventas_fudo_lote(uuid,date)', '    if v_observado then', '    if false then');
    await expect(comprobar(tx)).rejects.toThrow();
  });
});

test('Decisión CEO: confirmar en lote un día sin reporte de MP no borra el aviso, que sigue en «Esperando»', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await preparar(tx);
    await crearBilleteraMp(tx, n.libro);
    await importarVentas(tx, n.libro, [{
      fecha: '2026-11-10', importe: '10000', medio: 'Mercado Pago QR', ventaId: 'V-ESPERA-MP',
    }]);
    const consultarDesvio = async () => {
      const [fila] = await tx<{ desvio: {
        avisos: { fecha: string; resultado: string; mensaje: string; detalle: { hay_fudo: boolean; hay_reporte_mp: boolean } }[];
        sin_aviso: { fecha: string }[];
      } }[]>`
        select public.consultar_desvio_mp(${n.libro}::uuid, '2026-11-01'::date, null) as desvio`;
      return fila.desvio;
    };

    const antes = await consultarDesvio();
    expect(antes.sin_aviso).toEqual([]);
    expect(antes.avisos).toEqual([expect.objectContaining({
      fecha: '2026-11-10', resultado: 'esperando_importacion',
      mensaje: expect.stringContaining('Esperando importación'),
      detalle: expect.objectContaining({ hay_fudo: true, hay_reporte_mp: false }),
    })]);

    const lote = await comando(tx, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: n.libro, mes: '2026-11' });
    expect(lote.respuesta).toMatchObject({ confirmados: 1, fechas: ['2026-11-10'] });
    expect(await tx`select id from public.asientos where libro_id = ${n.libro} and fecha = '2026-11-10'`).toHaveLength(1);

    // El aviso de MP sigue en «Esperando importación»: el día no pasa a sin_aviso y el control no queda resuelto.
    const despues = await consultarDesvio();
    expect(despues).toEqual(antes);
    expect(despues.avisos.find((a) => a.fecha === '2026-11-10')!.resultado).toBe('esperando_importacion');
    expect(despues.sin_aviso).toEqual([]);
  });
});

test('G3: una falla forzada en el último día deshace todo el lote y el control negativo de atomicidad lo detecta', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const n = await preparar(tx);
    const fechas = ['2026-11-02', '2026-11-03', '2026-11-04'];
    await importarVentas(tx, n.libro, fechas.map((fecha, i) => ({ fecha, ventaId: `F-${i}` })));
    await tx`reset role`;
    await tx.unsafe(`
      create or replace function public.falla_lote_prueba() returns trigger language plpgsql set search_path = '' as $$
      begin
        if new.fecha = '${fechas[2]}'::date then
          raise sqlstate 'FZ409' using constraint = 'falla_forzada_lote', message = 'Falla forzada en el último día.';
        end if;
        return new;
      end;
      $$;
      create trigger falla_lote_prueba before insert on public.asientos
        for each row when (new.fecha = '${fechas[2]}'::date)
        execute function public.falla_lote_prueba();
    `);
    await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => comando(sp, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: n.libro, mes: '2026-11' })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'falla_forzada_lote' });
    expect(await tx`select id from public.asientos where libro_id = ${n.libro}`).toHaveLength(0);
    expect(await tx<{ pendientes: number }[]>`select count(*)::int as pendientes from public.propuestas
      where libro_id = ${n.libro} and asiento_id is null and not descartada`).toEqual([{ pendientes: 3 }]);
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, 'finperz_privado.confirmar_resumenes_ventas_fudo_lote(uuid,date)',
      '    v_resultado := finperz_privado.confirmar_resumen_ventas_fudo(p_libro, v_fecha_txt::date);',
      "    begin\n      v_resultado := finperz_privado.confirmar_resumen_ventas_fudo(p_libro, v_fecha_txt::date);\n    exception when others then\n      v_resultado := '{}'::jsonb;\n    end;");
    await expect(comprobar(tx)).rejects.toThrow();
  });
});

// #222: huella_esperada. Lo que se confirma es lo que la persona leyó, controlado en la misma transacción.
const FIRMA_HUELLA = 'finperz_privado.confirmar_resumenes_ventas_fudo_lote(uuid,date,text)';
const CAMBIO = { code: 'FZ409', constraint_name: 'resumen_lote_cambio' };

async function huellaDelLote(tx: TransaccionPrueba, libro: string) {
  const { elegibles } = await consultarLote(tx, libro);
  const [{ huella }] = await tx<{ huella: string }[]>`
    select public.huella_resumenes_ventas_fudo_lote(${libro}::uuid, ${JSON.stringify(elegibles)}::text::jsonb) as huella`;
  return huella;
}

const asientosDe = (tx: TransaccionPrueba, libro: string) =>
  tx<{ fecha: string }[]>`select fecha::text as fecha from public.asientos where libro_id = ${libro} order by fecha`;

test('#222: la pantalla y la API comparten huella; anulación, observado y neto cero; reintento y contrato sin huella', async () => {
  const persona = await entrar(`alcance-lote-${randomUUID()}@example.com`, true);
  const comoPersona = <T>(hacer: (tx: TransaccionPrueba) => Promise<T>) => conPostgres((bd) => bd.begin(async (tx) => {
    await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
    return hacer(tx);
  })) as Promise<T>;
  const libro = await comoPersona(async (tx) => {
    const n = await preparar(tx, persona.id);
    await importarVentas(tx, n.libro, [
      { fecha: '2026-11-02', importe: '10000', ventaId: 'A-1' },
      { fecha: '2026-11-03', importe: '10000', ventaId: 'A-2' },
      { fecha: '2026-11-03', importe: '2000', sentido: 'salida', tipo: 'anulacion', ventaId: 'A-2-A' },
      { fecha: '2026-11-04', importe: '3000', ventaId: 'A-3' },
      { fecha: '2026-11-04', importe: '3000', sentido: 'salida', tipo: 'anulacion', ventaId: 'A-3-A' },
      { fecha: '2026-11-05', importe: '7000', requiereIa: true, ventaId: 'A-4' },
    ]);
    return n.libro;
  });
  const actor = { id: persona.id, contexto: { actor_tipo: 'persona', canal: 'app' }, confirmarSegundoFactor: async () => {} } as const;
  const alcance = await consultarAlcanceLoteFudo(actor, libro, '2026-11');
  expect(alcance).toMatchObject({
    elegibles: ['2026-11-02', '2026-11-03', '2026-11-04'], observados: ['2026-11-05'], propuestas: 5, neto_centavos: '18000',
  });
  expect(alcance.huella).toMatch(/^[0-9a-f]{32}$/);
  expect(await comoPersona((tx) => huellaDelLote(tx, libro))).toBe(alcance.huella);
  // La seguridad por fila vale también para la función nueva: otra persona no obtiene la huella.
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    const [fila] = await tx`select public.huella_resumenes_ventas_fudo_lote(${libro}::uuid, '["2026-11-02"]'::jsonb) as huella`;
    expect(fila.huella).toBe('');
  });

  const pedir = (extra: object, estado: number, clave: string = randomUUID()) => conEstado(confirmarLoteApi(
    solicitud(persona.token, `/libros/${libro}/ventas-fudo/resumen-lote`, 'POST', { mes: '2026-11', ...extra }, clave), contexto(libro)), estado);
  await pedir({ huella_esperada: 'cualquiera' }, 400);
  const rechazo = await pedir({ huella_esperada: 'a'.repeat(32) }, 409);
  expect(JSON.stringify(rechazo)).toContain('El lote cambió mientras lo mirabas y no se confirmó nada.');
  expect(await comoPersona((tx) => asientosDe(tx, libro))).toEqual([]);

  const clave = randomUUID();
  const hecho = await pedir({ huella_esperada: alcance.huella }, 200, clave);
  const caja = await comoPersona((tx) => tx<{ saldo: string }[]>`
    select sum(r.debe - r.haber)::text as saldo from public.renglones r
    join public.cuentas c on c.id = r.cuenta_id where c.libro_id = ${libro} and c.codigo = '1.1.01.01'`);
  expect(caja[0].saldo, 'El total mostrado es lo que entra en Caja.').toBe(alcance.neto_centavos);
  const asientos = await comoPersona((tx) => asientosDe(tx, libro));
  expect(asientos.map((a) => a.fecha), 'El día que da cero no genera asiento.').toEqual(['2026-11-02', '2026-11-03']);

  // El lote ya no es el mismo, pero el reintento con la misma clave devuelve lo que se hizo.
  await comoPersona((tx) => importarVentas(tx, libro, [{ fecha: '2026-11-06', importe: '4000', ventaId: 'A-5' }]));
  expect(await pedir({ huella_esperada: alcance.huella }, 200, clave)).toEqual(hecho);
  await pedir({ huella_esperada: alcance.huella }, 409);
  expect(await comoPersona((tx) => asientosDe(tx, libro))).toEqual(asientos);
  // Sin huella, el contrato es el de siempre: confirma lo que haya.
  await pedir({}, 200);
  expect((await comoPersona((tx) => asientosDe(tx, libro))).at(-1)).toEqual({ fecha: '2026-11-06' });
}, 60_000);

test('#222: con huella, un lector y un mes cerrado reciben el rechazo de siempre', async () => {
  await enTransaccionDePrueba(async (tx) => {
    const n = await preparar(tx);
    await importarVentas(tx, n.libro, [{ fecha: '2026-11-02', ventaId: 'P-1' }]);
    const datos = { libro_id: n.libro, mes: '2026-11', huella_esperada: 'a'.repeat(32) };
    await tx`reset role`;
    await tx`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`;
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => comando(sp, 'confirmar_resumenes_ventas_fudo_lote', datos))).rejects.toMatchObject({ code: 'P0002' });
    await tx`reset role`;
    await tx`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${n.sujeto}, ${lector.id}, 'lectura', array['ver'])`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
      preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${n.libro}, '2026-11-01', 'ok', ${titular.id}, 'persona', 'app', ${titular.id}, 'Titular Ejemplo', now())`;
    for (const [persona, code] of [[lector, '42501'], [titular, 'FZ409']] as const) {
      await comoUsuarioSQL(tx, persona.id, { actor_tipo: 'persona', canal: 'api' });
      await expect(tx.savepoint((sp) => comando(sp, 'confirmar_resumenes_ventas_fudo_lote', datos))).rejects.toMatchObject({
        code, constraint_name: code === 'FZ409' ? 'periodo_cerrado' : 'propuestas_permiso_confirmar',
      });
    }
  });
});

test('#222: una importación que entra entre el control y la confirmación frena el lote; sin el control, se cuela', async () => {
  // Dos conexiones reales: la importación tiene el libro tomado y la confirmación, con la huella ya leída, la espera.
  const carrera = async (romper?: (tx: TransaccionPrueba) => Promise<void>) => {
    const { id } = await entrar(`carrera-lote-${randomUUID()}@example.com`, true);
    const sesion = <T>(hacer: (tx: TransaccionPrueba) => Promise<T>) => conPostgres((bd) => bd.begin(async (tx) => {
      await comoUsuarioSQL(tx, id, { actor_tipo: 'persona', canal: 'api' });
      return hacer(tx);
    })) as Promise<T>;
    const { libro, huella } = await sesion(async (tx) => {
      const n = await preparar(tx, id);
      await importarVentas(tx, n.libro, [{ fecha: '2026-11-02', ventaId: 'K-1' }, { fecha: '2026-11-03', ventaId: 'K-2' }]);
      return { ...n, huella: await huellaDelLote(tx, n.libro) };
    });
    let importada!: () => void;
    let soltar!: () => void;
    const yaImporto = new Promise<void>((listo) => { importada = listo; });
    const permiso = new Promise<void>((listo) => { soltar = listo; });
    const importacion = sesion(async (tx) => {
      await importarVentas(tx, libro, [{ fecha: '2026-11-04', ventaId: 'K-3' }]);
      importada();
      await permiso;
    });
    await Promise.race([yaImporto, importacion]);
    let pid = 0;
    let fechas: string[] = [];
    const confirmacion = conPostgres((bd) => bd.begin(async (tx) => {
      await romper?.(tx);
      [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      await comoUsuarioSQL(tx, id, { actor_tipo: 'persona', canal: 'api' });
      await comando(tx, 'confirmar_resumenes_ventas_fudo_lote', { libro_id: libro, mes: '2026-11', huella_esperada: huella });
      fechas = (await asientosDe(tx, libro)).map((a) => a.fecha);
      // Siempre se deshace: el control negativo no puede dejar guardada la función sin el control.
      throw new Error('confirmado y deshecho');
    })).catch((error: unknown) => error);
    try {
      await conPostgres((bd) => expect.poll(async () =>
        (await bd<{ espera: boolean }[]>`select cardinality(pg_blocking_pids(${pid}::int)) > 0 as espera`)[0].espera,
      { timeout: 10_000 }).toBe(true));
    } finally {
      soltar();
    }
    await importacion;
    return { resultado: await confirmacion, fechas };
  };
  const { resultado, fechas } = await carrera();
  expect(resultado).toMatchObject(CAMBIO);
  expect(fechas).toEqual([]);

  // Control negativo (el cambio vive solo en esa transacción): se confirma un día que nadie vio.
  const sinControl = await carrera((tx) => mutar(tx, FIRMA_HUELLA,
    '  if public.huella_resumenes_ventas_fudo_lote(p_libro, v_fechas) = p_huella then', '  if true then'));
  expect(sinControl.resultado).toMatchObject({ message: 'confirmado y deshecho' });
  expect(sinControl.fechas).toEqual(['2026-11-02', '2026-11-03', '2026-11-04']);
}, 60_000);

test('#222: si entre el control y la confirmación cambia qué días entran, no se confirma nada', async () => {
  const comprobar = async (tx: TransaccionPrueba) => {
    const n = await preparar(tx);
    // Cuenta ARS sin rol protegido: 1.1.01.02 quedó en USD y 1.1.01.03 tiene rol bancos_plataformas.
    const [banco] = await tx<{ id: string }[]>`select id from public.cuentas
      where libro_id = ${n.libro} and imputable and activa and tipo = 'activo' and moneda = 'ARS' and codigo <> '1.1.01.01' and tipo_cuenta is distinct from 'cc_clientes'
        and rol is null
      order by codigo limit 1`;
    await comando(tx, 'configurar_medio_pago', {
      libro_id: n.libro, nombre: 'Medio Ejemplo', tipo_destino: 'cuenta', cuenta_id: banco.id, canal: 'salon',
    });
    await importarVentas(tx, n.libro, [
      { fecha: '2026-11-02', ventaId: 'M-1' }, { fecha: '2026-11-03', medio: 'Medio Ejemplo', ventaId: 'M-2' },
    ]);
    await tx`reset role`;
    await tx`update public.cuentas set activa = false where id = ${banco.id}`;
    // Simula a otra persona que reactiva la cuenta justo después de comparar la huella: el 03/11 pasa a entrar.
    const confirmar = '    v_respuesta := finperz_privado.confirmar_resumenes_ventas_fudo_lote(p_libro, p_mes);';
    await mutar(tx, FIRMA_HUELLA, confirmar, `    update public.cuentas set activa = true where id = '${banco.id}';\n${confirmar}`);
    await comoUsuarioSQL(tx, titular.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await consultarLote(tx, n.libro)).toMatchObject({ elegibles: ['2026-11-02'], observados: ['2026-11-03'] });
    const huella = await huellaDelLote(tx, n.libro);
    await expect(tx.savepoint((sp) => comando(sp, 'confirmar_resumenes_ventas_fudo_lote',
      { libro_id: n.libro, mes: '2026-11', huella_esperada: huella }))).rejects.toMatchObject(CAMBIO);
    expect(await asientosDe(tx, n.libro)).toEqual([]);
  };
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await mutar(tx, FIRMA_HUELLA, "  if v_respuesta->'fechas' is distinct from v_fechas then", '  if v_respuesta is null then');
    await expect(comprobar(tx)).rejects.toThrow('resolved');
  });
});

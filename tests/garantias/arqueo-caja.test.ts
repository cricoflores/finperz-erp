// R1.1 / R1.5 (#165): lectura de arqueos de caja para la pantalla y contraejemplos del comando.
// Datos inventados: Café Ejemplo, Caja $ 105.000,00, motivo «Vuelto mal dado».
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as registrarArqueoApi } from '../../apps/web/app/api/v1/libros/[id]/arqueos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { ejecutarComando, listarArqueosCaja, UsuarioAutenticado } from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud,
} from './entorno';

let dueno: UsuarioAutenticado;
let lector: UsuarioAutenticado;
let ajeno: UsuarioAutenticado;
let tokenDueno: string;
let tokenLector: string;
let tokenAjeno: string;
let sujetoId: string;
let libroId: string;

async function enSql(tx: TransaccionPrueba, operacion: string, datos: object) {
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return respuesta;
}

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, original: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(original), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(original, nuevo));
}

beforeAll(async () => {
  await prepararMotor();
  const sesionDueno = await entrar(`arqueo-dueno-${randomUUID()}@example.com`, true);
  const sesionLector = await entrar(`arqueo-lector-${randomUUID()}@example.com`, true);
  const sesionAjeno = await entrar(`arqueo-ajeno-${randomUUID()}@example.com`, true);
  tokenDueno = sesionDueno.token;
  tokenLector = sesionLector.token;
  tokenAjeno = sesionAjeno.token;
  dueno = await UsuarioAutenticado.desdeToken(tokenDueno, 'api');
  lector = await UsuarioAutenticado.desdeToken(tokenLector, 'api');
  ajeno = await UsuarioAutenticado.desdeToken(tokenAjeno, 'api');

  const operar = (op: Parameters<typeof ejecutarComando>[1], datos: object) =>
    ejecutarComando(dueno, op, randomUUID(), datos);
  await operar('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia', forma: 'persona_humana',
    datos_fiscales: 'despues',
  });
  sujetoId = String(negocio.sujeto_id);
  libroId = String(negocio.libro_id);
  await operar('guardar_estructura', {
    sujeto_id: sujetoId,
    estructura: {
      locales: { cantidad: 1, detalle: [] }, punto_venta: null, quiere_probar_punto_venta: false,
      bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
    },
  });
  await operar('guardar_mapa_cobro', { libro_id: libroId });
  await operar('guardar_stock_inicial', { libro_id: libroId, modo: 'despues' });
  await operar('abrir_libro', {
    libro_id: libroId, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '10500000' }],
  });
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lector.id}) on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${sujetoId}, ${lector.id}, 'lectura', array['ver'])`;
  });
}, 60_000);

afterAll(liberarMotor);

test('R1.1 (#165) · listarArqueosCaja devuelve el mes, el saldo de Caja a la fecha y G4 no duplica', async () => {
  const vacio = await listarArqueosCaja(dueno, libroId, '2026-11', '2026-11-21');
  expect(vacio).toMatchObject({
    libro_id: libroId, mes: '2026-11', moneda: 'ARS', fecha_arranque: '2026-11-01',
    fecha_saldo: '2026-11-21', saldo_caja_centavos: '10500000', arqueos: [],
  });
  expect(vacio.cuenta_caja).toMatchObject({ codigo: '1.1.01.01' });

  // El mismo envío con la misma clave no duplica arqueo ni asiento (G4).
  const clave = randomUUID();
  const pedido = { libro_id: libroId, fecha: '2026-11-21', saldo_contado_centavos: '10450000', motivo: 'Vuelto mal dado' };
  const primero = await ejecutarComando(dueno, 'registrar_arqueo_caja', clave, pedido);
  const repetido = await ejecutarComando(dueno, 'registrar_arqueo_caja', clave, pedido);
  expect(repetido).toEqual(primero);

  const conFaltante = await listarArqueosCaja(dueno, libroId, '2026-11', '2026-11-21');
  expect(conFaltante.arqueos).toHaveLength(1);
  expect(conFaltante.arqueos[0]).toMatchObject({
    fecha: '2026-11-21', saldo_libro_centavos: '10500000', saldo_contado_centavos: '10450000',
    diferencia_centavos: '-50000', motivo: 'Vuelto mal dado', asiento_numero: expect.any(Number),
  });
  expect(conFaltante.saldo_caja_centavos).toBe('10450000');
  const antesDelArqueo = await listarArqueosCaja(dueno, libroId, '2026-11', '2026-11-20');
  expect(antesDelArqueo.saldo_caja_centavos).toBe('10500000');
  const [{ cantidad }] = await conPostgres((bd) => bd<{ cantidad: number }[]>`
    select count(*)::int as cantidad from public.asientos
    where libro_id = ${libroId} and motivo like 'Arqueo de caja:%'`);
  expect(cantidad).toBe(1);

  // Arqueo que cuadra sin motivo: se acepta y no genera asiento.
  const cuadra = await ejecutarComando(dueno, 'registrar_arqueo_caja', randomUUID(), {
    libro_id: libroId, fecha: '2026-11-22', saldo_contado_centavos: '10450000',
  });
  expect(cuadra).toMatchObject({ diferencia_centavos: '0', asiento_id: null });
  const mes = await listarArqueosCaja(dueno, libroId, '2026-11', '2026-11-30');
  expect(mes.arqueos).toHaveLength(2);
  expect(mes.arqueos[1]).toMatchObject({
    fecha: '2026-11-22', diferencia_centavos: '0', motivo: null, asiento_id: null,
  });
  expect(mes.saldo_caja_centavos).toBe('10450000');

  // Caja contada en cero ($ 0,00) es un arqueo válido; un monto negativo sigue rechazado.
  const enCero = await ejecutarComando(dueno, 'registrar_arqueo_caja', randomUUID(), {
    libro_id: libroId, fecha: '2026-11-23', saldo_contado_centavos: '0', motivo: 'Caja vaciada',
  });
  expect(enCero).toMatchObject({
    saldo_contado_centavos: '0', diferencia_centavos: '-10450000',
  });
  const conCero = await listarArqueosCaja(dueno, libroId, '2026-11', '2026-11-30');
  expect(conCero.arqueos).toHaveLength(3);
  expect(conCero.arqueos[2]).toMatchObject({
    fecha: '2026-11-23', saldo_libro_centavos: '10450000', saldo_contado_centavos: '0',
    diferencia_centavos: '-10450000', motivo: 'Caja vaciada',
  });
  expect(conCero.saldo_caja_centavos).toBe('0');
  await expect(ejecutarComando(dueno, 'registrar_arqueo_caja', randomUUID(), {
    libro_id: libroId, fecha: '2026-11-23', saldo_contado_centavos: '-1', motivo: 'Negativo',
  })).rejects.toMatchObject({ codigo: 'entrada' });
});

test('R1.1 (#165) · contraejemplos: motivo, fecha, monto, mes cerrado y permisos con controles negativos', async () => {
  const antes = (await listarArqueosCaja(dueno, libroId, '2026-11')).arqueos;

  // Diferencia sin motivo: 400 del motor/Postgres y 0 filas creadas.
  const sinMotivo = { libro_id: libroId, fecha: '2026-11-25', saldo_contado_centavos: '10440000' };
  await expect(ejecutarComando(dueno, 'registrar_arqueo_caja', randomUUID(), sinMotivo))
    .rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('exige un motivo') });
  await conEstado(registrarArqueoApi(solicitud(tokenDueno, `/libros/${libroId}/arqueos`, 'POST', sinMotivo), contexto(libroId)), 400);
  const comprobarMotivo = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'registrar_arqueo_caja', sinMotivo)))
      .rejects.toMatchObject({ code: 'FZ400', constraint_name: 'arqueo_caja_motivo_obligatorio' });
  };
  await enTransaccionDePrueba(comprobarMotivo);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.registrar_arqueo_caja(uuid,jsonb)',
      'if v_motivo is null or length(v_motivo) > 300 then', 'if false then');
    await tx`alter table public.arqueos_caja drop constraint arqueos_caja_check`;
    await expect(comprobarMotivo(tx)).rejects.toThrow(/promise resolved/);
  });

  // Fecha anterior al arranque, fecha inválida y monto negativo: rechazo 400 sin cambios.
  await expect(ejecutarComando(dueno, 'registrar_arqueo_caja', randomUUID(), {
    libro_id: libroId, fecha: '2026-10-31', saldo_contado_centavos: '10450000', motivo: 'Prueba',
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('anterior al inicio del libro') });
  await conEstado(registrarArqueoApi(solicitud(tokenDueno, `/libros/${libroId}/arqueos`, 'POST', {
    fecha: '2026-11-26', saldo_contado_centavos: '-5', motivo: 'Prueba',
  }), contexto(libroId)), 400);
  await conEstado(registrarArqueoApi(solicitud(tokenDueno, `/libros/${libroId}/arqueos`, 'POST', {
    fecha: '2026-13-01', saldo_contado_centavos: '10450000', motivo: 'Prueba',
  }), contexto(libroId)), 400);

  // Mes cerrado (G2): diciembre cerrado rechaza el arqueo aunque la diferencia sea cero.
  const enDiciembre = { libro_id: libroId, fecha: '2026-12-05', saldo_contado_centavos: '0' };
  const comprobarCerrado = async (tx: TransaccionPrueba) => {
    await tx`reset role`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
      preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${libroId}, '2026-12-01', 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Titular Ejemplo', now())`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(tx.savepoint((sp) => enSql(sp, 'registrar_arqueo_caja', enDiciembre)))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
  };
  await enTransaccionDePrueba(comprobarCerrado);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.registrar_arqueo_caja(uuid,jsonb)',
      'perform finperz_privado.exigir_periodo_abierto(p_libro, v_fecha);', 'perform 1;');
    await expect(comprobarCerrado(tx)).rejects.toThrow(/promise resolved/);
  });

  // Usuario con solo permiso ver: lee los arqueos, pero el motor y la API rechazan la escritura.
  const leidos = await listarArqueosCaja(lector, libroId, '2026-11');
  expect(leidos.arqueos).toEqual(antes);
  const pedidoLector = { libro_id: libroId, fecha: '2026-11-27', saldo_contado_centavos: '10350000', motivo: 'Vuelto mal dado' };
  await expect(ejecutarComando(lector, 'registrar_arqueo_caja', randomUUID(), pedidoLector))
    .rejects.toMatchObject({ codigo: 'prohibido' });
  const respuestaLector = await conEstado(
    registrarArqueoApi(solicitud(tokenLector, `/libros/${libroId}/arqueos`, 'POST', pedidoLector), contexto(libroId)), 403);
  expect(respuestaLector.error).toContain('permiso');
  const comprobarPermiso = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, lector.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(tx.savepoint((sp) => enSql(sp, 'registrar_arqueo_caja', pedidoLector)))
      .rejects.toMatchObject({ code: '42501', constraint_name: 'propuestas_permiso_confirmar' });
  };
  await enTransaccionDePrueba(comprobarPermiso);
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.registrar_arqueo_caja(uuid,jsonb)',
      'perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);', 'perform 1;');
    await expect(comprobarPermiso(tx)).rejects.toThrow(/promise resolved/);
  });

  const despues = (await listarArqueosCaja(dueno, libroId, '2026-11')).arqueos;
  expect(despues).toEqual(antes);
});

test('R1.1 (#165) · un usuario de otro negocio no ve ni registra arqueos, con control negativo de RLS', async () => {
  await expect(listarArqueosCaja(ajeno, libroId, '2026-11')).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await conEstado(registrarArqueoApi(solicitud(tokenAjeno, `/libros/${libroId}/arqueos`, 'POST', {
    fecha: '2026-11-28', saldo_contado_centavos: '10300000', motivo: 'Intento ajeno',
  }), contexto(libroId)), 404);
  await expect(ejecutarComando(ajeno, 'registrar_arqueo_caja', randomUUID(), {
    libro_id: libroId, fecha: '2026-11-28', saldo_contado_centavos: '10300000', motivo: 'Intento ajeno',
  })).rejects.toMatchObject({ codigo: 'no_encontrado' });

  const comprobarAjeno = async (tx: TransaccionPrueba) => {
    await comoUsuarioSQL(tx, ajeno.id, { actor_tipo: 'persona', canal: 'api' });
    const [{ cantidad }] = await tx<{ cantidad: number }[]>`
      select count(*)::int as cantidad from public.arqueos_caja where libro_id = ${libroId}`;
    expect(cantidad).toBe(0);
  };
  await enTransaccionDePrueba(comprobarAjeno);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.libros disable row level security`;
    await tx`alter table public.arqueos_caja disable row level security`;
    await expect(comprobarAjeno(tx)).rejects.toThrow(/expected/);
  });
  expect((await listarArqueosCaja(dueno, libroId, '2026-11')).arqueos).toHaveLength(3);
});

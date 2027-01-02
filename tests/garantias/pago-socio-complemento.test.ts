// #520 · Complemento de pago de socio: disponibilidad personal en pesos, aviso de reversa e historial.
// Todos los datos son inventados (Café Ejemplo, Sociedad Inventada SRL, noviembre de 2026).
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  confirmarPaseCaja, consultarMenuEmpresa, consultarMisFinanzas, ejecutarComando,
  listarAvisosReversaNegocio, listarMovimientosFinancierosVarios, listarPropuestas, registrarPagoSocio,
  type AvisoReversaNegocio, UsuarioAutenticado,
} from '../../packages/motor/src';
import { comoUsuarioSQL, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

type Tx = TransaccionPrueba;
type Fila = Record<string, unknown>;
const MES = '2026-11';
const D = '2026-11-10';
const D2 = '2026-11-15';
const GUARDA_CONFIRMAR = `    if v_prop.tipo_movimiento = 'aporte_espejo'
       and not finperz_privado.es_disponibilidad_personal_ars(v_cta_personal_id, p_libro) then
      raise sqlstate 'FZ400' using message = 'Elegí una cuenta personal propia en pesos (efectivo, banco o billetera disponible).';
    end if;`;
const GUARDA_REGISTRAR = `    if v_tipo = 'aporte'
       and not finperz_privado.es_disponibilidad_personal_ars(v_cta_personal.id, v_personal_libro.id) then
      raise sqlstate 'FZ400' using message = 'cuenta_personal_id: elegí efectivo, banco o billetera personal en pesos.';
    end if;`;

let correo = 0;
const nuevoActor = async (prefijo: string, membresiaDe?: string, permisos?: string[], rol = 'profesional') => {
  const sesion = await entrar(`p520-${prefijo}-${correo++}-${randomUUID().slice(0, 6)}@ejemplo.test`, true);
  const actor = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  if (membresiaDe) {
    await conPostgres((bd) => bd`insert into public.usuarios (id) values (${sesion.id}) on conflict do nothing`);
    await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
      values (${membresiaDe}, ${sesion.id}, ${rol}, ${permisos ?? (rol === 'lectura' ? ['ver'] : ['ver', 'confirmar_propuestas'])}::text[],
        ${rol === 'profesional' ? 'contador' : null})`);
  }
  return { sesion, actor };
};
const operar = <T = Record<string, string>>(actor: UsuarioAutenticado, comando: Parameters<typeof ejecutarComando>[1], datos: object) =>
  ejecutarComando(actor, comando, randomUUID(), datos) as Promise<T>;

async function nuevoNegocio(actor: UsuarioAutenticado, nombre = 'Café Ejemplo') {
  const { id: sujeto } = await operar(actor, 'crear_sujeto', {
    nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.libros where sujeto_id = ${sujeto} and plan = 'negocio'`);
  await operar(actor, 'cargar_plan_gastronomia', { libro_id: libro });
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro}`);
  const c = Object.fromEntries(filas.map((f) => [f.codigo, f.id]));
  const [titular] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.beneficiarios_retiros where sujeto_id = ${sujeto} order by orden limit 1`);
  return { sujeto, libro, c, titular: titular.id };
}

async function activarMisFinanzas(actor: UsuarioAutenticado) {
  const { libro_id: libro } = await operar<{ libro_id: string }>(actor, 'inicializar_mis_finanzas', { nombre: 'Ana Ejemplo' });
  await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-11-01'::date where id = ${libro}`);
  const banco = await operar<{ id: string }>(actor, 'crear_cuenta_personal', { libro_id: libro, tipo_cuenta: 'bancos', nombre: 'Banco Sur Inventado' });
  const billetera = await operar<{ id: string }>(actor, 'crear_cuenta_personal', { libro_id: libro, tipo_cuenta: 'billetera_personal', nombre: 'Billetera Inventada' });
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`select id, codigo from public.cuentas where libro_id = ${libro}`);
  const c = Object.fromEntries(filas.map((f) => [f.codigo, f.id]));
  return { libro, banco: banco.id, billetera: billetera.id, efectivo: c['1.1.01.01'],
    ajenas: { dolares: c['1.1.01.02'], tarjeta: c['2.1.02'], corto: c['1.1.02'], largo: c['1.2.03'], prestamo: c['2.1.05'] } };
}

const pagoSocio = (actor: UsuarioAutenticado, datos: object) =>
  registrarPagoSocio(actor, randomUUID(), { destino_tipo: 'gasto', cuenta_id: undefined, beneficiario_retiro_id: undefined,
    importe_centavos: '3000000', fecha: D, ...datos });

const operacionDe = async (asientoNegocio: string) => (await conPostgres((bd) => bd<Fila[]>`
  select id, estado_espejo, asiento_personal_id, persona_usuario_id from public.operaciones_vinculadas where asiento_negocio_id = ${asientoNegocio}`))[0];
const contarAsientos = async (libros: string[]) => (await conPostgres((bd) => bd<{ n: number }[]>`
  select count(*)::int as n from public.asientos where libro_id = any(${libros}::uuid[])`))[0].n;

beforeAll(prepararMotor, 60_000);
afterAll(liberarMotor);

test('criterio 1: confirmar aporte_espejo y registrar aporte solo con disponibilidad personal en pesos', async () => {
  const { actor } = await nuevoActor('c1');
  const n = await nuevoNegocio(actor);
  const per = await activarMisFinanzas(actor);
  const cont = await nuevoActor('c1c', n.sujeto);

  const pago = await operar(cont.actor, 'registrar_pago_socio', {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular,
    importe_centavos: '3000000', fecha: D,
  });
  const propuesta = (await conPostgres((bd) => bd<{ id: string }[]>`
    select p.id from public.propuestas_personales p join public.operaciones_vinculadas ov on ov.id = p.operacion_vinculada_id
    where ov.asiento_negocio_id = ${pago.id}`))[0];
  expect(propuesta).toBeDefined();

  for (const [clase, cuenta] of Object.entries(per.ajenas)) {
    await expect(operar(actor, 'confirmar_propuesta_personal', {
      libro_id: per.libro, propuesta_id: propuesta.id, cuenta_personal_id: cuenta,
    }), `confirmar con ${clase}`).rejects.toMatchObject({ codigo: 'entrada' });
  }
  const siguePendiente = (await conPostgres((bd) => bd<{ estado: string }[]>`
    select estado from public.propuestas_personales where id = ${propuesta.id}`))[0];
  expect(siguePendiente.estado).toBe('pendiente');
  await expect(operar(actor, 'confirmar_propuesta_personal', {
    libro_id: per.libro, propuesta_id: propuesta.id, cuenta_personal_id: per.efectivo,
  })).resolves.toMatchObject({ estado: 'confirmada' });

  const otros = await nuevoActor('c1b', n.sujeto);
  const pago2 = await operar(otros.actor, 'registrar_pago_socio', {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular,
    importe_centavos: '2000000', fecha: D2,
  });
  const op2 = await operacionDe(pago2.id);
  expect(op2.estado_espejo).toBe('pendiente_personal');
  const propuesta2 = (await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.propuestas_personales where operacion_vinculada_id = ${op2.id as string}`))[0];
  await expect(operar(actor, 'confirmar_propuesta_personal', {
    libro_id: per.libro, propuesta_id: propuesta2.id, cuenta_personal_id: per.banco,
  })).resolves.toMatchObject({ estado: 'confirmada' });

  const antes = await contarAsientos([n.libro, per.libro]);
  for (const [clase, cuenta] of Object.entries(per.ajenas)) {
    await expect(operar(actor, 'registrar_operacion_vinculada', {
      tipo: 'aporte', negocio_libro_id: n.libro, cuenta_negocio_id: n.c['1.1.01.01'],
      cuenta_personal_id: cuenta, fecha: D2, monto_centavos: '100000',
    }), `registrar aporte con ${clase}`).rejects.toMatchObject({ codigo: 'entrada' });
  }
  expect(await contarAsientos([n.libro, per.libro])).toBe(antes);
  await expect(operar(actor, 'registrar_operacion_vinculada', {
    tipo: 'aporte', negocio_libro_id: n.libro, cuenta_negocio_id: n.c['1.1.01.01'],
    cuenta_personal_id: per.billetera, fecha: D2, monto_centavos: '100000',
  })).resolves.toMatchObject({ tipo: 'aporte', estado_espejo: 'completo' });
  expect(await contarAsientos([n.libro, per.libro])).toBe(antes + 2);
});

test('criterio 2: reversa en el negocio avisa al titular sin tocar su asiento personal (G1/G5)', async () => {
  const { actor } = await nuevoActor('c2');
  const n = await nuevoNegocio(actor);
  const per = await activarMisFinanzas(actor);
  const cont = await nuevoActor('c2c', n.sujeto);
  const ajeno = await nuevoActor('c2a');

  // Propuesta pendiente: la reversa del negocio la descarta sola y no deja aviso.
  const pendiente = await pagoSocio(cont.actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular,
  });
  const opPend = await operacionDe(pendiente.id as string);
  await operar(cont.actor, 'revertir_asiento', { asiento_id: pendiente.id, fecha: '2026-11-20', motivo: 'Reversa inventada #520' });
  expect((await conPostgres((bd) => bd<{ estado: string }[]>`
    select estado from public.propuestas_personales where operacion_vinculada_id = ${opPend.id as string}`))[0].estado).toBe('descartada');
  expect((await listarAvisosReversaNegocio(actor)).filter((a) => a.operacion_id === opPend.id)).toEqual([]);

  // Confirmada en «Mis finanzas»: la reversa del negocio no toca el asiento personal y aparece el aviso.
  const confirmado = await pagoSocio(cont.actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular, fecha: D2,
  });
  const opAntes = await operacionDe(confirmado.id as string);
  const propuesta = (await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.propuestas_personales where operacion_vinculada_id = ${opAntes.id as string}`))[0];
  await operar(actor, 'confirmar_propuesta_personal', { libro_id: per.libro, propuesta_id: propuesta.id, cuenta_personal_id: per.banco });
  const op = await operacionDe(confirmado.id as string);
  const personalId = op.asiento_personal_id as string;
  expect(op.estado_espejo).toBe('completo');
  const personalAntes = await conPostgres((bd) => bd<Fila[]>`
    select a.id, a.numero, a.fecha::text, a.motivo, a.operacion_id,
      (select array_agg(r.cuenta_id || ':' || r.debe || ':' || r.haber order by r.orden) from public.renglones r where r.asiento_id = a.id) as renglones
    from public.asientos a where a.id = ${personalId}`);
  const [{ reversas: revPersAntes }] = await conPostgres((bd) => bd<{ reversas: number }[]>`
    select count(*)::int as reversas from public.asientos where revierte_a = ${personalId}`);

  await operar(cont.actor, 'revertir_asiento', { asiento_id: confirmado.id, fecha: '2026-11-22', motivo: 'Reversa inventada #520' });
  const personalDespues = await conPostgres((bd) => bd<Fila[]>`
    select a.id, a.numero, a.fecha::text, a.motivo, a.operacion_id,
      (select array_agg(r.cuenta_id || ':' || r.debe || ':' || r.haber order by r.orden) from public.renglones r where r.asiento_id = a.id) as renglones
    from public.asientos a where a.id = ${personalId}`);
  const [{ reversas: revPersDespues }] = await conPostgres((bd) => bd<{ reversas: number }[]>`
    select count(*)::int as reversas from public.asientos where revierte_a = ${personalId}`);
  expect(personalDespues).toEqual(personalAntes);
  expect(revPersDespues).toBe(revPersAntes);

  const avisoEsperado = {
    operacion_id: op.id as string, negocio_nombre: 'Café Ejemplo', negocio_libro_id: n.libro, tipo: 'aporte', fecha: D2,
    importe_centavos: '3000000', asiento_personal_id: personalId, asiento_personal_numero: Number(personalAntes[0].numero),
    asiento_personal_fecha: String(personalAntes[0].fecha), revertido_por_otro: true,
  };
  const avisos = await listarAvisosReversaNegocio(actor);
  expect(avisos).toContainEqual(avisoEsperado satisfies AvisoReversaNegocio);
  const estado = await consultarMisFinanzas(actor, MES);
  expect(estado.avisos_reversa_negocio).toContainEqual(avisoEsperado);
  expect(await listarAvisosReversaNegocio(cont.actor)).toEqual([]);
  expect(await listarAvisosReversaNegocio(ajeno.actor)).toEqual([]);

  // Al revertir la titular su asiento personal, el aviso desaparece solo.
  await operar(actor, 'revertir_asiento', { asiento_id: personalId, fecha: '2026-11-23', motivo: 'Reversa inventada #520' });
  expect((await listarAvisosReversaNegocio(actor)).some((a) => a.operacion_id === op.id)).toBe(false);
  expect((await consultarMisFinanzas(actor, MES)).avisos_reversa_negocio.some((a) => a.operacion_id === op.id)).toBe(false);

  // Aporte nacido completo con fecha anterior al inicio personal (D−1) desde #517: también avisa.
  const previo = await pagoSocio(cont.actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular, fecha: '2026-10-31',
  });
  const opPrevio = await operacionDe(previo.id as string);
  expect(opPrevio.estado_espejo).toBe('completo');
  await operar(cont.actor, 'revertir_asiento', { asiento_id: previo.id, fecha: '2026-11-24', motivo: 'Reversa inventada #520' });
  expect(await listarAvisosReversaNegocio(actor)).toContainEqual(expect.objectContaining({
    operacion_id: opPrevio.id, tipo: 'aporte', fecha: '2026-10-31', importe_centavos: '3000000', revertido_por_otro: true,
  }));

  // Reversa de la propia titular: el aviso queda con revertido_por_otro = false.
  const propia = await pagoSocio(cont.actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular, fecha: '2026-11-16',
  });
  const opPropia = await operacionDe(propia.id as string);
  const propuestaPropia = (await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.propuestas_personales where operacion_vinculada_id = ${opPropia.id as string}`))[0];
  await operar(actor, 'confirmar_propuesta_personal', {
    libro_id: per.libro, propuesta_id: propuestaPropia.id, cuenta_personal_id: per.banco,
  });
  await operar(actor, 'revertir_asiento', {
    asiento_id: propia.id, fecha: '2026-11-25', motivo: 'Reversa propia inventada #520',
  });
  expect(await listarAvisosReversaNegocio(actor)).toContainEqual(expect.objectContaining({
    operacion_id: opPropia.id, revertido_por_otro: false,
  }));
  expect((await consultarMisFinanzas(actor, MES)).avisos_reversa_negocio).toContainEqual(expect.objectContaining({
    operacion_id: opPropia.id, revertido_por_otro: false,
  }));
});

test('criterio 3: historial y menú suman pases y pagos de socio, sin revertidos ni duplicados', async () => {
  const { actor } = await nuevoActor('c3');
  const n = await nuevoNegocio(actor);
  const cont = await nuevoActor('c3c', n.sujeto);

  const fila = { linea: 2, fecha: '2026-11-28', concepto: 'Retiro para administración', sentido: 'salida', importe: '6000000',
    propina: '0', medio_pago: null, tipo_movimiento: 'movimiento_caja', venta_id: null, canal_origen: null,
    detalle: { comentario: 'Retiro para administración' }, requiere_ia: false };
  await operar(actor, 'importar_fudo', {
    libro_id: n.libro, formato: 'fudo_movimientos_caja', nombre_archivo: 'movimientos-inventados.xlsx',
    huella: randomBytes(32).toString('hex'), filas: [fila],
  });
  const propuesta = (await listarPropuestas(actor, n.libro, 'pendiente')).find((p) => p.concepto === 'Retiro para administración')!;
  const pase = await confirmarPaseCaja(actor, randomUUID(), { libro_id: n.libro, propuesta_id: propuesta.id });

  const pago = await pagoSocio(cont.actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular, fecha: '2026-11-14',
  });
  const revertido = await pagoSocio(cont.actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular, fecha: '2026-11-20',
  });
  await operar(actor, 'revertir_asiento', { asiento_id: revertido.id, fecha: '2026-11-21', motivo: 'Reversa inventada #520' });

  const historial = await listarMovimientosFinancierosVarios(actor, n.libro, MES);
  expect(historial).toMatchObject({ libro_id: n.libro, mes: MES, moneda: 'ARS', saldo_caja_admin_fin_mes_centavos: '6000000', tiene_movimientos_mes: true });
  expect(typeof historial.saldo_caja_admin_fin_mes_centavos).toBe('string');
  expect(historial.movimientos.map((m) => [m.asiento_id, m.fecha, m.tipo, m.importe_centavos])).toEqual([
    [pase.id, '2026-11-28', 'pase_caja', '6000000'],
    [pago.id, '2026-11-14', 'pago_socio', '3000000'],
  ]);
  expect(historial.movimientos.find((m) => m.asiento_id === pago.id)?.sentido).toBe('sin_caja');
  expect(new Set(historial.movimientos.map((m) => m.asiento_id)).size).toBe(historial.movimientos.length);
  expect((await consultarMenuEmpresa(actor, n.libro)).uso_por_item['financieros-varios']).toEqual({
    saldo_centavos: '0', cantidad_movimientos: 2, tiene_datos: true,
  });

  // Libro de una sociedad con un solo pago de socio (sin pases): suma uso real en el menú.
  const socio = await nuevoActor('c3s');
  await operar(socio.actor, 'responder_vos', { nombre: 'Beto Ejemplo', profesionales: [] });
  await operar(socio.actor, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const s = await operar<{ sujeto_id: string; libro_id: string }>(socio.actor, 'responder_negocio', {
    nombre: 'Sociedad Inventada SRL', lleva_negocio: true, tipo_negocio: 'servicios', forma: 'srl', datos_fiscales: 'despues',
    socios: [{ nombre: 'Beto Ejemplo', cuit: '20123456786', porcentaje_centesimos: 6000 },
      { nombre: 'Dora Ejemplo', cuit: '20111111112', porcentaje_centesimos: 4000 }],
  });
  await operar(socio.actor, 'guardar_estructura', { sujeto_id: s.sujeto_id, estructura: {
    locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
    bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
  } });
  await operar(socio.actor, 'guardar_mapa_cobro', { libro_id: s.libro_id });
  await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-01-01'::date where id = ${s.libro_id}`);
  const [{ socioId }] = await conPostgres((bd) => bd<{ socioId: string }[]>`
    select x.id as "socioId" from public.socios x join public.sujetos su using (contribuyente_id)
    where su.id = ${s.sujeto_id} and x.nombre = 'Beto Ejemplo'`);
  const pagoS = await operar(socio.actor, 'registrar_pago_socio', {
    libro_id: s.libro_id, destino_tipo: 'efectivo', socio_id: socioId,
    importe_centavos: '4500000', fecha: '2026-11-18',
  });
  const historialS = await listarMovimientosFinancierosVarios(socio.actor, s.libro_id, MES);
  expect(historialS.movimientos).toHaveLength(1);
  expect(historialS.movimientos[0]).toMatchObject({
    asiento_id: pagoS.id, fecha: '2026-11-18', tipo: 'pago_socio', sentido: 'entrada', importe_centavos: '4500000',
  });
  expect(historialS.saldo_caja_admin_fin_mes_centavos).toBe('4500000');
  const renglonesS = await conPostgres((bd) => bd<{ codigo: string; debe: string; haber: string; socio_id: string | null }[]>`
    select c.codigo, r.debe::text as debe, r.haber::text as haber, c.socio_id
    from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${pagoS.id} order by r.orden`);
  expect(renglonesS).toHaveLength(2);
  expect(renglonesS[0]).toMatchObject({ codigo: '1.1.01.07', debe: '4500000', haber: '0' });
  expect(renglonesS[1]).toMatchObject({ debe: '0', haber: '4500000', socio_id: socioId });
  expect(renglonesS[1].codigo).toMatch(/^1\.1\.04\./);
  expect((await consultarMenuEmpresa(socio.actor, s.libro_id)).uso_por_item['financieros-varios']).toEqual({
    saldo_centavos: '0', cantidad_movimientos: 1, tiene_datos: true,
  });
});

test('criterio 3 y ejemplo contable: efectivo entra a Caja administración; gasto y proveedor no mueven la caja y quedan sin_caja', async () => {
  const { actor } = await nuevoActor('e3');
  const n = await nuevoNegocio(actor);
  const proveedor = await operar<{ id: string }>(actor, 'crear_tercero', {
    libro_id: n.libro, rol: 'proveedor', nombre: 'Lácteos Inventados',
  });

  const inicial = await listarMovimientosFinancierosVarios(actor, n.libro, MES);
  expect(inicial.movimientos).toEqual([]);
  expect(inicial.saldo_caja_admin_fin_mes_centavos).toBe('0');

  const gasto = await pagoSocio(actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'],
    beneficiario_retiro_id: n.titular, importe_centavos: '3000000', fecha: '2026-11-10',
  });
  const trasGasto = await listarMovimientosFinancierosVarios(actor, n.libro, MES);
  expect(trasGasto.saldo_caja_admin_fin_mes_centavos).toBe('0');
  expect(trasGasto.movimientos.map((m) => [m.asiento_id, m.sentido, m.importe_centavos])).toEqual([
    [gasto.id, 'sin_caja', '3000000'],
  ]);

  const efectivo = await pagoSocio(actor, {
    libro_id: n.libro, destino_tipo: 'efectivo', beneficiario_retiro_id: n.titular,
    importe_centavos: '5000000', fecha: '2026-11-12',
  });
  const trasEfectivo = await listarMovimientosFinancierosVarios(actor, n.libro, MES);
  expect(trasEfectivo.saldo_caja_admin_fin_mes_centavos).toBe('5000000');
  expect(trasEfectivo.movimientos.map((m) => [m.asiento_id, m.sentido, m.importe_centavos])).toEqual([
    [efectivo.id, 'entrada', '5000000'],
    [gasto.id, 'sin_caja', '3000000'],
  ]);

  const proveedorPago = await pagoSocio(actor, {
    libro_id: n.libro, destino_tipo: 'proveedor', tercero_id: proveedor.id,
    beneficiario_retiro_id: n.titular, importe_centavos: '4500000', fecha: '2026-11-14', confirmar_exceso: true,
  });
  const final = await listarMovimientosFinancierosVarios(actor, n.libro, MES);
  expect(final.saldo_caja_admin_fin_mes_centavos).toBe('5000000');
  expect(final.movimientos.map((m) => [m.asiento_id, m.sentido, m.importe_centavos])).toEqual([
    [proveedorPago.id, 'sin_caja', '4500000'],
    [efectivo.id, 'entrada', '5000000'],
    [gasto.id, 'sin_caja', '3000000'],
  ]);
});

test('criterio 3 y G5: dueño, contador y lectura ven el mismo historial y contador sin falsos positivos; un ajeno no ve nada', async () => {
  const { actor } = await nuevoActor('c3v');
  const n = await nuevoNegocio(actor);
  const per = await activarMisFinanzas(actor);
  const cont = await nuevoActor('c3vc', n.sujeto);
  const lector = await nuevoActor('c3vl', n.sujeto, ['ver'], 'lectura');
  const ajeno = await nuevoActor('c3va');

  await conPostgres((bd) => bd`update public.libros set fecha_arranque = '2026-11-01'::date where id = ${n.libro}`);
  // Apertura y asiento manual con las cuentas que la heurística anterior confundía con un pago de socio.
  await operar(actor, 'registrar_asiento', {
    libro_id: n.libro, fecha: '2026-11-01', tipo: 'apertura', motivo: 'Apertura inventada #520',
    renglones: [{ cuenta_id: n.c['1.1.01.07'], debe: '1000000' }, { cuenta_id: n.c['3.1.01'], haber: '1000000' }],
  });
  await operar(actor, 'registrar_asiento', {
    libro_id: n.libro, fecha: '2026-11-05', tipo: 'manual', motivo: 'Asiento manual inventado #520',
    renglones: [{ cuenta_id: n.c['5.3.04'], debe: '500000' }, { cuenta_id: n.c['3.1.01'], haber: '500000' }],
  });
  await expect(operar(actor, 'registrar_operacion_vinculada', {
    tipo: 'aporte', negocio_libro_id: n.libro, cuenta_negocio_id: n.c['1.1.01.07'],
    cuenta_personal_id: per.banco, fecha: D, monto_centavos: '100000',
  })).resolves.toMatchObject({ tipo: 'aporte', estado_espejo: 'completo' });

  const pago = await pagoSocio(cont.actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular, fecha: D,
  });

  const historialDueno = await listarMovimientosFinancierosVarios(actor, n.libro, MES);
  expect(historialDueno.movimientos.map((m) => [m.asiento_id, m.tipo, m.importe_centavos])).toEqual([
    [pago.id, 'pago_socio', '3000000'],
  ]);
  expect(await listarMovimientosFinancierosVarios(cont.actor, n.libro, MES)).toEqual(historialDueno);
  expect(await listarMovimientosFinancierosVarios(lector.actor, n.libro, MES)).toEqual(historialDueno);

  const usoDueno = (await consultarMenuEmpresa(actor, n.libro)).uso_por_item['financieros-varios'];
  expect(usoDueno).toEqual({ saldo_centavos: '0', cantidad_movimientos: 1, tiene_datos: true });
  expect((await consultarMenuEmpresa(cont.actor, n.libro)).uso_por_item['financieros-varios']).toEqual(usoDueno);
  expect((await consultarMenuEmpresa(lector.actor, n.libro)).uso_por_item['financieros-varios']).toEqual(usoDueno);

  // G5: un ajeno no ve historial, ni menú, ni filas de la función acotada.
  await expect(listarMovimientosFinancierosVarios(ajeno.actor, n.libro, MES)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(consultarMenuEmpresa(ajeno.actor, n.libro)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  expect(await asientosPagoSocioDe(ajeno.sesion, n.libro)).toEqual([]);
  expect(await asientosPagoSocioDe(cont.sesion, n.libro)).toEqual([pago.id]);

  const [indice] = await conPostgres((bd) => bd<{ indexdef: string }[]>`
    select indexdef from pg_indexes
    where schemaname = 'public' and tablename = 'auditoria' and indexname = 'auditoria_pagos_socio_por_libro'`);
  expect(indice?.indexdef).toContain("detalle ->> 'libro_id'");
  expect(indice?.indexdef).toContain('registrar_pago_socio');
});

async function cambiar(tx: Tx, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), firma).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}
const enRojo = { name: 'AssertionError' };
async function enTx(probar: (tx: Tx) => Promise<unknown>) {
  const deshacer = new Error('revertir cambios de prueba');
  await conPostgres(async (bd) => {
    await expect(bd.begin(async (tx) => { await probar(tx); throw deshacer; })).rejects.toBe(deshacer);
  });
}
async function sinProteccion(comprobar: (tx: Tx) => Promise<unknown>, quitar: (tx: Tx) => Promise<unknown>) {
  await enTx(comprobar);
  const deshacer = new Error('revertir cambios de prueba');
  await conPostgres(async (bd) => {
    await expect(bd.begin(async (tx) => {
      await quitar(tx);
      const error = await comprobar(tx).then(() => null, (e: Error) => e);
      expect(error, 'la comprobación siguió verde sin la protección').toMatchObject(enRojo);
      throw deshacer;
    })).rejects.toBe(deshacer);
  });
}
async function comandoSql(tx: Tx, sesion: Sesion, nombre: string, datos: object) {
  await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
  try {
    const fila = await tx.savepoint(async (sp) => {
      const [f] = await sp<{ respuesta: Fila }[]>`
        select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${nombre}, ${JSON.stringify(datos)}::text::jsonb)`;
      return f;
    });
    await tx`reset role`;
    return fila.respuesta;
  } catch (error) { await tx`reset role`; throw error; }
}
const confirmarSql = (tx: Tx, sesion: Sesion, datos: object) =>
  comandoSql(tx, sesion, 'confirmar_propuesta_personal', datos);
const registrarSql = (tx: Tx, sesion: Sesion, datos: object) =>
  comandoSql(tx, sesion, 'registrar_operacion_vinculada', datos);
async function asientosPagoSocioEn(tx: Tx, sesion: Sesion, libro: string) {
  await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
  try {
    const filas = await tx<{ asiento_id: string }[]>`
      select public.asientos_pago_socio(${libro}::uuid) as asiento_id`;
    return filas.map((f) => f.asiento_id);
  } finally { await tx`reset role`; }
}
async function asientosPagoSocioDe(sesion: Sesion, libro: string) {
  return conPostgres((bd) => bd.begin(async (tx) => asientosPagoSocioEn(tx, sesion, libro)));
}

test('control negativo 1: sin la guarda en confirmar_propuesta_personal, la prueba se pone roja', async () => {
  const { sesion, actor } = await nuevoActor('n1');
  const n = await nuevoNegocio(actor);
  const per = await activarMisFinanzas(actor);
  const cont = await nuevoActor('n1c', n.sujeto);
  const pago = await pagoSocio(cont.actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular,
  });
  const [{ id: propuestaId }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select p.id from public.propuestas_personales p join public.operaciones_vinculadas ov on ov.id = p.operacion_vinculada_id
    where ov.asiento_negocio_id = ${pago.id}`);
  const datos = { libro_id: per.libro, propuesta_id: propuestaId, cuenta_personal_id: per.ajenas.corto };
  const comprobar = async (tx: Tx) => {
    await expect(confirmarSql(tx, sesion, datos)).rejects.toMatchObject({ code: 'FZ400' });
  };
  await sinProteccion(comprobar, (tx) =>
    cambiar(tx, 'finperz_privado.confirmar_propuesta_personal(uuid,jsonb,text,text)', GUARDA_CONFIRMAR, 'null;'));
});

test('control negativo 2: sin la guarda en registrar_operacion_vinculada, la prueba se pone roja', async () => {
  const { sesion, actor } = await nuevoActor('n2');
  const n = await nuevoNegocio(actor);
  const per = await activarMisFinanzas(actor);
  const datos = {
    tipo: 'aporte', negocio_libro_id: n.libro, cuenta_negocio_id: n.c['1.1.01.01'],
    cuenta_personal_id: per.ajenas.corto, fecha: D, monto_centavos: '100000',
  };
  const comprobar = async (tx: Tx) => {
    await expect(registrarSql(tx, sesion, datos)).rejects.toMatchObject({ code: 'FZ400' });
  };
  await sinProteccion(comprobar, (tx) =>
    cambiar(tx, 'finperz_privado.registrar_operacion_vinculada(jsonb,text,text)', GUARDA_REGISTRAR, 'null;'));
});

test('control negativo 3a: sin la guarda de permiso en asientos_pago_socio, un ajeno ve filas y la prueba se pone roja (G5)', async () => {
  const { actor } = await nuevoActor('n3a');
  const n = await nuevoNegocio(actor);
  const cont = await nuevoActor('n3ac', n.sujeto);
  const ajeno = await nuevoActor('n3aa');
  const pago = await pagoSocio(cont.actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular, fecha: D,
  });
  expect(await asientosPagoSocioDe(cont.sesion, n.libro)).toEqual([pago.id]);
  const comprobar = async (tx: Tx) => {
    expect(await asientosPagoSocioEn(tx, ajeno.sesion, n.libro), 'un ajeno no ve asientos de pago de socio').toEqual([]);
  };
  await sinProteccion(comprobar, (tx) =>
    cambiar(tx, 'public.asientos_pago_socio(uuid)', "and public.tiene_permiso(l.sujeto_id, 'ver')", ''));
});

test('control negativo 3b: si asientos_pago_socio no devuelve nada, historial y menú dejan de contar pagos de socio', async () => {
  const { actor, sesion } = await nuevoActor('n3b');
  const n = await nuevoNegocio(actor);
  const cont = await nuevoActor('n3bc', n.sujeto);
  const pago = await pagoSocio(cont.actor, {
    libro_id: n.libro, destino_tipo: 'gasto', cuenta_id: n.c['5.3.04'], beneficiario_retiro_id: n.titular, fecha: D,
  });
  const comprobar = async (tx: Tx) => {
    await comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
    try {
      const historial = await tx<{ asiento_id: string }[]>`
        select a.id::text as asiento_id
        from public.asientos a
        join public.asientos_pago_socio(${n.libro}::uuid) ap on ap = a.id
        where a.libro_id = ${n.libro}::uuid
          and a.fecha >= '2026-11-01'::date and a.fecha < '2026-12-01'::date
          and a.revierte_a is null
          and not exists (select 1 from public.asientos rv where rv.revierte_a = a.id)
          and (select count(*) from public.renglones rr where rr.asiento_id = a.id) = 2`;
      expect(historial.map((f) => f.asiento_id)).toEqual([pago.id]);
      const [{ cantidad }] = await tx<{ cantidad: number }[]>`
        select count(*)::int as cantidad
        from public.asientos a
        join public.asientos_pago_socio(${n.libro}::uuid) ap on ap = a.id
        where a.libro_id = ${n.libro}::uuid
          and a.revierte_a is null
          and not exists (select 1 from public.asientos rv where rv.revierte_a = a.id)
          and (select count(*) from public.renglones rr where rr.asiento_id = a.id) = 2`;
      expect(cantidad, 'contador del menú').toBe(1);
    } finally { await tx`reset role`; }
  };
  await sinProteccion(comprobar, (tx) =>
    cambiar(tx, 'public.asientos_pago_socio(uuid)', 'where l.id = p_libro', 'where l.id = p_libro and false'));
});

// R1-F · Cierre de noviembre con archivos inventados y controles negativos reversibles.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { fudoCierreEjemplo, estructuraCierreEjemplo } from '../../fixtures/fudo-cierre-ejemplo';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarControlCierreFudo, consultarPeriodo, ejecutarComando,
  importarFudo, listarPropuestas, prepararCierre, UsuarioAutenticado,
} from '../../packages/motor/src';
import { comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor } from './entorno';

const mes = '2026-11';
const fecha = '2026-11-02';
let dueno: UsuarioAutenticado;
let libro: string;
let caja: string;
let ventas: string;
let gastos: string;
let retiros: string;
let factor: Awaited<ReturnType<typeof entrar>>['segundoFactor'];

const comando = (op: Parameters<typeof ejecutarComando>[1], datos: object) => ejecutarComando(dueno, op, randomUUID(), datos);
const control = <C extends 'caja' | 'ventas' | 'bandeja' | 'arqueos'>(nombre: C) => consultarControlCierreFudo(dueno, libro, mes, nombre);

beforeAll(async () => {
  await prepararMotor();
  const sesion = await entrar(`cierre-${randomUUID()}@example.com`, true);
  factor = sesion.segundoFactor;
  dueno = await UsuarioAutenticado.desdeToken(sesion.token, 'api');
  await comando('responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await comando('responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const n = await comando('responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'gastronomia',
    forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: {
      cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo',
      categoria: 'D', actividad: 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba',
    },
  });
  libro = String(n.libro_id);
  await comando('guardar_estructura', { sujeto_id: n.sujeto_id, estructura: estructuraCierreEjemplo });
  await comando('guardar_mapa_cobro', { libro_id: libro });
  await comando('guardar_stock_inicial', { libro_id: libro, modo: 'total', total_centavos: '100000' });
  await comando('abrir_libro', {
    libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });
  const cuentas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${libro}`);
  const cuenta = (codigo: string) => cuentas.find((c) => c.codigo === codigo)!.id;
  caja = cuenta('1.1.01.01');
  ventas = cuenta('4.1.01');
  gastos = cuenta('5.3.02');
  retiros = cuenta('3.1.02');
  await comando('configurar_medio_pago', { libro_id: libro, nombre: 'Efectivo', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: caja });
  for (const archivo of await fudoCierreEjemplo()) {
    await importarFudo(dueno, randomUUID(), { libro_id: libro, ...archivo });
  }
}, 60_000);
afterAll(liberarMotor);

async function cambiarFuncion(tx: TransaccionPrueba, firma: string, anterior: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(anterior), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(anterior, nuevo));
}

const SQL_CONTROL = 'finperz_privado.control_cierre_fudo(uuid,date,text)';
const SQL_CAJA = 'finperz_privado.caja_cierre_fudo(uuid,date)';
const SQL_LEER = 'public.consultar_control_cierre_fudo(uuid,date,text)';

async function controlEnSql(tx: TransaccionPrueba, nombre: string) {
  const [{ datos }] = await tx<{ datos: { estado: string } }[]>`
    select public.consultar_control_cierre_fudo(${libro}, ${mes + '-01'}, ${nombre}) as datos`;
  return datos;
}

function partidaEntreCuentas(debe: string, haber: string, fechaAsiento: string) {
  return comando('registrar_asiento', {
    libro_id: libro, fecha: fechaAsiento, tipo: 'manual', motivo: 'Ajuste de un centavo de prueba',
    renglones: [{ cuenta_id: debe, debe: '1' }, { cuenta_id: haber, haber: '1' }],
  });
}

test('cuadra caja diaria y ventas, resuelve la bandeja y verifica de nuevo al bloquear', async () => {
  const clave = randomUUID();
  const preparar = () => prepararCierre(dueno, clave, { libro_id: libro, mes, resultado_control: 'ok' });

  expect(await control('caja')).toMatchObject({
    estado: 'advertencia', libro_centavos: '100000', fudo_centavos: '106000',
    primer_dia: { fecha, diferencia_centavos: '-10000', renglones_fudo: [{ linea: 2, importe_centavos: '10000', asiento_id: null }] },
  });
  expect(await control('ventas')).toMatchObject({ estado: 'esperando', medios_pendientes: ['QR de prueba'] });
  expect(await control('bandeja')).toMatchObject({ estado: 'esperando', propuestas: 5 });
  await expect(preparar()).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('caja, ventas, bandeja') });

  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, 'finperz_privado.preparar_cierre(uuid,date,text,text,text)',
      'perform finperz_privado.exigir_controles_cierre_fudo(p_libro, p_mes);', 'null;');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const intentar = () => tx.savepoint((sp) => sp`
      select * from public.ejecutar_comando(${randomUUID()}, 'preparar_cierre',
        jsonb_build_object('libro_id', ${libro}::uuid, 'mes', '2026-11-01', 'resultado_control', 'ok'))`);
    await expect(expect(intentar()).rejects.toMatchObject({ code: 'FZ409' })).rejects.toThrow(/promise resolved .* instead of rejecting/);
  });

  const ajeno = await entrar(`cierre-otro-${randomUUID()}@example.com`, true);
  const personaAjena = await UsuarioAutenticado.desdeToken(ajeno.token, 'api');
  await expect(consultarControlCierreFudo(personaAjena, libro, mes, 'caja')).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_LEER, "and public.tiene_permiso(sujeto_id, 'ver')", '');
    await comoUsuarioSQL(tx, ajeno.id, { actor_tipo: 'persona', canal: 'api' });
    await expect(expect(controlEnSql(tx, 'caja')).rejects.toMatchObject({ code: 'P0002' })).rejects.toThrow(/promise resolved .* instead of rejecting/);
  });

  await comando('configurar_medio_pago', { libro_id: libro, nombre: 'QR de prueba', tipo_destino: 'cuenta', canal: 'salon', cuenta_id: retiros });
  const ventaConPropina = (await listarPropuestas(dueno, libro, 'pendiente'))
    .find((p) => p.fudo_propina_centavos === '400')!;
  await comando('corregir_propuesta', { propuesta_id: ventaConPropina.id, aprobar_revision_propina: true });
  for (const dia of [fecha, '2026-11-17']) await comando('confirmar_resumen_ventas_fudo', { libro_id: libro, fecha: dia });
  expect(await control('ventas')).toMatchObject({ estado: 'ok', fudo_centavos: '12500', libro_centavos: '12500' });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_CONTROL, 'then -p.importe else p.importe end), 0),',
      'then -p.importe else p.importe + p.fudo_propina end), 0),');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const comprobarVentaSinPropina = async () => expect(await controlEnSql(tx, 'ventas')).toMatchObject({ estado: 'ok' });
    await expect(comprobarVentaSinPropina()).rejects.toThrow(/to match object/);
  });
  expect(await control('caja')).toMatchObject({
    estado: 'advertencia', primer_dia: { fecha: '2026-11-14', diferencia_centavos: '1000',
      renglones_fudo: [{ archivo: 'gastos-noviembre.xlsx', linea: 2, importe_centavos: '-1000' }] },
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_CONTROL, 'and p.asiento_id is null and not p.descartada;', 'and false;');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const comprobarBandeja = async () => expect(await controlEnSql(tx, 'bandeja')).toMatchObject({ estado: 'esperando', propuestas: 2 });
    await expect(comprobarBandeja()).rejects.toThrow(/to match object/);
  });

  const propuestas = await listarPropuestas(dueno, libro, 'pendiente');
  for (const propuesta of propuestas) {
    await comando('corregir_propuesta', {
      propuesta_id: propuesta.id, contrapartida_id: propuesta.fudo_tipo === 'gasto' ? gastos : retiros,
    });
    await comando('confirmar_propuestas', { libro_id: libro, propuestas: [propuesta.id] });
  }
  expect(await control('bandeja')).toEqual({ estado: 'ok', propuestas: 0, costos: 0 });
  expect(await control('caja')).toMatchObject({ estado: 'ok', fudo_centavos: '106000', primer_dia: null });

  await expect(comando('registrar_arqueo_caja', {
    libro_id: libro, fecha: '2026-11-23', saldo_contado_centavos: '105999',
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('exige un motivo') });
  await comando('registrar_arqueo_caja', {
    libro_id: libro, fecha: '2026-11-23', saldo_contado_centavos: '105999', motivo: 'Vuelto de prueba',
  });
  expect(await control('caja')).toMatchObject({ estado: 'ok', libro_centavos: '105999', fudo_centavos: '105999' });
  expect(await control('arqueos')).toMatchObject({ estado: 'ok' });
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.arqueos_caja drop constraint arqueos_caja_check`;
    await tx`update public.arqueos_caja set motivo = null where libro_id = ${libro}`;
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    expect(await controlEnSql(tx, 'arqueos')).toMatchObject({ estado: 'advertencia', fechas_sin_motivo: ['2026-11-23'] });
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.arqueos_caja drop constraint arqueos_caja_check`;
    await tx`update public.arqueos_caja set motivo = null where libro_id = ${libro}`;
    await cambiarFuncion(tx, SQL_CONTROL, "and q.diferencia_centavos <> 0 and nullif(btrim(q.motivo), '') is null;",
      'and false;');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const exigirMotivo = async () => expect(await controlEnSql(tx, 'arqueos')).toMatchObject({ estado: 'advertencia' });
    await expect(exigirMotivo()).rejects.toThrow(/to match object/);
  });

  const { id } = await preparar();
  expect(await preparar()).toMatchObject({ id });
  const periodo = String(id);
  const autorizar = () => aprobarCierre(dueno, randomUUID(), periodo, { segundo_factor: factor() });
  await expect(aprobarCierre(dueno, randomUUID(), periodo, {})).rejects.toMatchObject({ codigo: 'prohibido' });

  await partidaEntreCuentas(caja, ventas, '2026-11-27');
  expect(await control('caja')).toMatchObject({ estado: 'advertencia', primer_dia: { fecha: '2026-11-27', diferencia_centavos: '1' } });
  expect(await control('ventas')).toMatchObject({ estado: 'advertencia', diferencia_centavos: '1' });
  await expect(autorizar()).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('caja, ventas') });
  expect(await consultarPeriodo(dueno, libro, mes)).toMatchObject({ estado: 'listo_para_cerrar', aprobado_por: null });

  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_CAJA, 'where libro <> fudo order by fecha limit 1', 'where false order by fecha limit 1');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const comprobarCentavo = async () => expect(await controlEnSql(tx, 'caja')).toMatchObject({ estado: 'advertencia' });
    await expect(comprobarCentavo()).rejects.toThrow(/to match object/);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiarFuncion(tx, SQL_CONTROL, "when v_libro_ventas <> v_fudo_ventas then 'advertencia'", '');
    await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
    const comprobarCentavo = async () => expect(await controlEnSql(tx, 'ventas')).toMatchObject({ estado: 'advertencia' });
    await expect(comprobarCentavo()).rejects.toThrow(/to match object/);
  });

  await partidaEntreCuentas(ventas, caja, '2026-11-28');
  expect(await control('caja')).toMatchObject({
    estado: 'advertencia', diferencia_centavos: '0', primer_dia: { fecha: '2026-11-27', diferencia_centavos: '1' },
  });
  await expect(autorizar()).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('caja') });

  await comando('registrar_arqueo_caja', {
    libro_id: libro, fecha: '2026-11-27', saldo_contado_centavos: '106000',
  });
  await comando('registrar_arqueo_caja', {
    libro_id: libro, fecha: '2026-11-28', saldo_contado_centavos: '105999',
  });
  expect(await autorizar()).toMatchObject({ estado: 'cerrado', aprobado_por: dueno.id });
  await expect(partidaEntreCuentas(caja, ventas, '2026-11-29')).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('está cerrado') });
}, 120_000);

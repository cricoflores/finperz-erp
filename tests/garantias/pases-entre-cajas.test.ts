// #516 · Pases entre la caja local y la caja administración desde Fudo (base y motor). Datos inventados.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  confirmarPaseCaja, consultarBandeja, consultarControlCierreFudo, consultarMenuEmpresa, consultarResultadoMes,
  ejecutarComando, listarMovimientosFinancierosVarios, listarPasesCajaPendientes, listarPropuestas, UsuarioAutenticado,
  type MovimientosFinancierosVarios, type PasesCajaPendientes,
} from '../../packages/motor/src';
import { comoUsuarioSQL, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';
import { cambiarFuncion } from './mcp-agentes';

type Tx = TransaccionPrueba;
type Comando = Parameters<typeof ejecutarComando>[1];
type Negocio = { sujeto: string; libro: string; c: Record<string, string>; admin: string; caja: string };
const MES = '2026-11';
let dueno: Sesion; let lector: Sesion; let editor: Sesion; let ajeno: Sesion;
let app: UsuarioAutenticado; let actorLector: UsuarioAutenticado; let actorEditor: UsuarioAutenticado; let actorAjeno: UsuarioAutenticado;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`p516-dueno-${randomUUID()}@example.com`, true);
  lector = await entrar(`p516-lector-${randomUUID()}@example.com`, true);
  editor = await entrar(`p516-editor-${randomUUID()}@example.com`, true);
  ajeno = await entrar(`p516-ajeno-${randomUUID()}@example.com`, true);
  await conPostgres((bd) => bd`insert into public.usuarios (id) values
    (${lector.id}), (${editor.id}), (${ajeno.id}) on conflict do nothing`);
  app = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorLector = await UsuarioAutenticado.desdeToken(lector.token, 'app');
  actorEditor = await UsuarioAutenticado.desdeToken(editor.token, 'app');
  actorAjeno = await UsuarioAutenticado.desdeToken(ajeno.token, 'app');
}, 90_000);
afterAll(liberarMotor);

const op = <T = { id: string }>(comando: Comando, datos: object, quien = app, clave = randomUUID()) =>
  ejecutarComando(quien, comando, clave, datos) as Promise<T>;

async function negocio(): Promise<Negocio> {
  const { id: sujeto } = await op('crear_sujeto', {
    nombre: `Café Ejemplo ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: `${MES}-01`,
  });
  const [{ id: libro }] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await op('cargar_plan_gastronomia', { libro_id: libro });
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${libro}`);
  const c = Object.fromEntries(filas.map((f) => [f.codigo, f.id]));
  return { sujeto, libro, c, admin: c['1.1.01.07'], caja: c['1.1.01.01'] };
}

function agregarMiembro(sujeto: string, sesion: Sesion, rol: 'lectura' | 'profesional', permisos: string[]) {
  return conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
    values (${sujeto}, ${sesion.id}, ${rol}, ${permisos}, ${rol === 'profesional' ? 'contador' : null})`);
}

const filaFudo = (linea: number, fecha: string, concepto: string, sentido: 'entrada' | 'salida', importe: number, comentario = concepto) => ({
  linea, fecha, concepto, sentido, importe: String(importe), propina: '0', medio_pago: null,
  tipo_movimiento: 'movimiento_caja' as const, venta_id: null, canal_origen: null,
  detalle: { comentario }, requiere_ia: false,
});
const importarMovs = (n: Negocio, filas: object[], huella = randomBytes(32).toString('hex')) => op('importar_fudo', {
  libro_id: n.libro, formato: 'fudo_movimientos_caja', nombre_archivo: 'movimientos-inventados.xlsx', huella, filas,
});
const propuestas = async (n: Negocio) => Object.fromEntries((await listarPropuestas(app, n.libro, 'pendiente')).map((p) => [p.concepto, p]));
const renglones = (asiento: string) => conPostgres((bd) => bd<{ codigo: string; debe: string; haber: string }[]>`
  select c.codigo, r.debe::text as debe, r.haber::text as haber from public.renglones r
  join public.cuentas c on c.id = r.cuenta_id where r.asiento_id = ${asiento} order by r.orden`);
const contarAsientos = async (libro: string) => (await conPostgres((bd) => bd<{ n: number }[]>`
  select count(*)::int as n from public.asientos where libro_id = ${libro}`))[0].n;
const contarPropuestas = async (libro: string) => (await conPostgres((bd) => bd<{ n: number }[]>`
  select count(*)::int as n from public.propuestas where libro_id = ${libro}`))[0].n;

const personaEnTx = (tx: Tx, sesion: Sesion = dueno) =>
  comoUsuarioSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
const enSql = (tx: Tx, comando: string, datos: object, sesion = dueno, clave = randomUUID()) =>
  tx.savepoint(async (sp) => {
    await personaEnTx(sp, sesion);
    return sp<{ respuesta: Record<string, unknown>; repetido: boolean }[]>`
      select * from public.ejecutar_comando(${clave}::uuid, ${comando}, ${JSON.stringify(datos)}::text::jsonb)`;
  });
const intentar = async (tx: Tx, comando: string, datos: object, sesion?: Sesion, clave = randomUUID()) => {
  try {
    const filas = await enSql(tx, comando, datos, sesion, clave);
    return filas[0] as unknown as Record<string, unknown>;
  } catch (error) { return error as Record<string, unknown>; }
};
const enRojo = { name: 'AssertionError' };
async function conControlNegativo(probar: (tx: Tx) => Promise<unknown>, romper: (tx: Tx) => Promise<unknown>) {
  await enTransaccionDePrueba(probar);
  await enTransaccionDePrueba(async (tx) => {
    await romper(tx);
    await expect(probar(tx)).rejects.toMatchObject(enRojo);
  });
}
async function enTransaccionDePrueba(probar: (tx: Tx) => Promise<unknown>) {
  const deshacer = new Error('revertir los cambios de prueba');
  await conPostgres(async (bd) => {
    await expect(bd.begin(async (tx) => { await probar(tx); throw deshacer; })).rejects.toBe(deshacer);
  });
}

test('criterios 1 a 4 y 6: filtrado, pases en los dos sentidos, un solo uso, Bandeja, historial y menú', async () => {
  const n = await negocio();
  await op('crear_tercero', { libro_id: n.libro, rol: 'cliente', nombre: 'Coworking Ejemplo' });
  await op('crear_tercero', { libro_id: n.libro, rol: 'proveedor', nombre: 'Distribuidora Sur' });
  const filas = [
    filaFudo(2, '2026-11-25', 'Cobro Coworking', 'entrada', 4_640_000, 'Cobro Coworking'),
    filaFudo(3, '2026-11-27', 'Pago Distribuidora Sur', 'salida', 2_870_000, 'Pago Distribuidora Sur'),
    filaFudo(4, '2026-11-28', 'Retiro para administración', 'salida', 6_000_000),
    filaFudo(5, '2026-11-29', 'Cambio que trajo administración', 'entrada', 1_500_000),
    filaFudo(6, '2026-11-26', 'Propina de la caja', 'salida', 500_000, 'Propina del día'),
    filaFudo(7, '2026-11-26', 'Movimiento descartado', 'salida', 300_000),
  ];
  const huella = randomBytes(32).toString('hex');
  await importarMovs(n, filas, huella);
  await op('importar_fudo', {
    libro_id: n.libro, formato: 'fudo_gastos', nombre_archivo: 'gastos-inventados.xlsx',
    huella: randomBytes(32).toString('hex'), filas: [{
      linea: 2, fecha: '2026-11-24', concepto: 'Gasto inventado', sentido: 'salida', importe: '800000', propina: '0',
      medio_pago: null, tipo_movimiento: 'gasto', venta_id: null, canal_origen: null,
      detalle: { proveedor: 'Proveedor Inventado', comentario: 'Gasto inventado', de_caja: true }, requiere_ia: false,
    }],
  });
  const ps = await propuestas(n);
  await conPostgres((bd) => bd`update public.propuestas set descartada = true, motivo_descarte = 'No era un pase'
    where id = ${ps['Movimiento descartado'].id}`);

  const pases = await listarPasesCajaPendientes(app, n.libro);
  expect(pases).toEqual({
    pendientes: [
      { id: ps['Retiro para administración'].id, fecha: '2026-11-28', concepto: 'Retiro para administración',
        comentario: 'Retiro para administración', sentido: 'salida', importe_centavos: '6000000', motivo_bloqueo: null },
      { id: ps['Cambio que trajo administración'].id, fecha: '2026-11-29', concepto: 'Cambio que trajo administración',
        comentario: 'Cambio que trajo administración', sentido: 'entrada', importe_centavos: '1500000', motivo_bloqueo: null },
    ],
    hay_de_terceros: true,
    caja_admin: { cuenta_id: n.admin, saldo_actual_centavos: '0', saldos_diarios: [] },
  } satisfies PasesCajaPendientes);

  // Criterio 3: entra plata de administración a la caja local aunque la administración quede en negativo.
  const p4 = await confirmarPaseCaja(app, randomUUID(), { libro_id: n.libro, propuesta_id: ps['Cambio que trajo administración'].id });
  expect(p4).toMatchObject({
    propuesta_id: ps['Cambio que trajo administración'].id, sentido: 'entrada', fecha: '2026-11-29',
    importe_centavos: '1500000', saldo_caja_admin_centavos: '-1500000',
  });
  expect(await renglones(p4.id)).toEqual([
    { codigo: '1.1.01.01', debe: '1500000', haber: '0' },
    { codigo: '1.1.01.07', debe: '0', haber: '1500000' },
  ]);

  // Criterio 2: sale de la caja local hacia la administración: Debe administración / Haber local.
  const datos3 = { libro_id: n.libro, propuesta_id: ps['Retiro para administración'].id };
  const clave3 = randomUUID();
  const p3 = await confirmarPaseCaja(app, clave3, datos3);
  expect(p3).toMatchObject({
    propuesta_id: datos3.propuesta_id, sentido: 'salida', fecha: '2026-11-28',
    importe_centavos: '6000000', saldo_caja_admin_centavos: '4500000',
  });
  expect(await renglones(p3.id)).toEqual([
    { codigo: '1.1.01.07', debe: '6000000', haber: '0' },
    { codigo: '1.1.01.01', debe: '0', haber: '6000000' },
  ]);
  const bandeja = await consultarBandeja(app, n.libro, 'pendiente');
  expect(bandeja.propuestas.map((p) => p.id)).not.toContain(p3.propuesta_id);
  const trasPases = await listarPasesCajaPendientes(app, n.libro);
  expect(trasPases.pendientes).toEqual([]);
  expect(trasPases.hay_de_terceros).toBe(true);
  expect(trasPases.caja_admin).toEqual({
    cuenta_id: n.admin, saldo_actual_centavos: '4500000',
    saldos_diarios: [{ fecha: '2026-11-28', saldo_centavos: '6000000' }, { fecha: '2026-11-29', saldo_centavos: '4500000' }],
  });

  // Criterio 4: repetir la misma clave devuelve lo mismo; con otra clave rechaza y no crea asiento.
  const antes = await contarAsientos(n.libro);
  expect(await confirmarPaseCaja(app, clave3, datos3)).toEqual(p3);
  await expect(confirmarPaseCaja(app, randomUUID(), datos3)).rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await contarAsientos(n.libro)).toBe(antes);
});

test('criterio 4 y G4: repetición exacta de la clave, otra clave rechazada y reimportación sin duplicados', async () => {
  const n = await negocio();
  await op('crear_tercero', { libro_id: n.libro, rol: 'proveedor', nombre: 'Distribuidora Sur' });
  const huella = randomBytes(32).toString('hex');
  const filas = [
    filaFudo(2, '2026-11-27', 'Pago Distribuidora Sur', 'salida', 2_870_000),
    filaFudo(3, '2026-11-28', 'Retiro para administración', 'salida', 6_000_000),
  ];
  await importarMovs(n, filas, huella);
  const ps = await propuestas(n);
  const datos = { libro_id: n.libro, propuesta_id: ps['Retiro para administración'].id };
  const clave = randomUUID();
  const primero = await confirmarPaseCaja(app, clave, datos);
  expect(await confirmarPaseCaja(app, clave, datos)).toEqual(primero);
  const antes = await contarAsientos(n.libro);
  await expect(confirmarPaseCaja(app, randomUUID(), datos)).rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await contarAsientos(n.libro)).toBe(antes);
  // La propuesta confirmada en la Bandeja como pago a proveedor no se puede usar como pase.
  const p2 = ps['Pago Distribuidora Sur'];
  await op('corregir_propuesta', { propuesta_id: p2.id, contrapartida_id: (await conPostgres((bd) => bd<{ cuenta_id: string }[]>`
    select cuenta_id from public.terceros where libro_id = ${n.libro} and nombre = 'Distribuidora Sur'`))[0].cuenta_id });
  await op('confirmar_propuestas', { libro_id: n.libro, propuestas: [p2.id] });
  const antes2 = await contarAsientos(n.libro);
  await expect(confirmarPaseCaja(app, randomUUID(), { libro_id: n.libro, propuesta_id: p2.id }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await contarAsientos(n.libro)).toBe(antes2);
  // Reimportar el mismo archivo no duplica las propuestas de p3 ni de p4.
  const propuestasAntes = await contarPropuestas(n.libro);
  const reimportado = await importarMovs(n, filas, huella);
  expect(reimportado).toMatchObject({ propuestas: 0 });
  expect(await contarPropuestas(n.libro)).toBe(propuestasAntes);
});

test('criterios 2, 3 y 6: Bandeja como pase, control de caja local cuadrado, historial y menú', async () => {
  const n = await negocio();
  const cliente = await op<{ cuenta_id: string }>('crear_tercero', { libro_id: n.libro, rol: 'cliente', nombre: 'Coworking Ejemplo' });
  const proveedor = await op<{ cuenta_id: string }>('crear_tercero', { libro_id: n.libro, rol: 'proveedor', nombre: 'Distribuidora Sur' });
  await importarMovs(n, [
    filaFudo(2, '2026-11-25', 'Cobro Coworking', 'entrada', 4_640_000),
    filaFudo(3, '2026-11-27', 'Pago Distribuidora Sur', 'salida', 2_870_000),
    filaFudo(4, '2026-11-28', 'Retiro para administración', 'salida', 6_000_000),
    filaFudo(5, '2026-11-29', 'Cambio que trajo administración', 'entrada', 1_500_000),
  ]);
  const ps = await propuestas(n);
  const resultadosAntes = await consultarResultadoMes(app, n.libro, MES);
  for (const p of [ps['Cambio que trajo administración'], ps['Retiro para administración']]) {
    await confirmarPaseCaja(app, randomUUID(), { libro_id: n.libro, propuesta_id: p.id });
  }
  // Un pase confirmado desde la Bandeja corrigiendo la contrapartida a Caja administración.
  await importarMovs(n, [filaFudo(2, '2026-11-26', 'Pago interno desde la Bandeja', 'salida', 1_000_000)]);
  const p5 = (await propuestas(n))['Pago interno desde la Bandeja'];
  await op('corregir_propuesta', { propuesta_id: p5.id, contrapartida_id: n.admin });
  await op('confirmar_propuestas', { libro_id: n.libro, propuestas: [p5.id] });
  // Los que nombran terceros se resuelven en la Bandeja contra cliente y proveedor.
  await op('corregir_propuesta', { propuesta_id: ps['Cobro Coworking'].id, contrapartida_id: cliente.cuenta_id });
  await op('confirmar_propuestas', { libro_id: n.libro, propuestas: [ps['Cobro Coworking'].id] });
  await op('corregir_propuesta', { propuesta_id: ps['Pago Distribuidora Sur'].id, contrapartida_id: proveedor.cuenta_id });
  await op('confirmar_propuestas', { libro_id: n.libro, propuestas: [ps['Pago Distribuidora Sur'].id] });

  expect(await listarPasesCajaPendientes(app, n.libro)).toMatchObject({ pendientes: [], hay_de_terceros: false });
  expect(await consultarControlCierreFudo(app, n.libro, MES, 'caja')).toMatchObject({ estado: 'ok', diferencia_centavos: '0' });
  expect(await consultarResultadoMes(app, n.libro, MES)).toEqual({ ...resultadosAntes, propuestas_pendientes_mes: 0 });

  const historial: MovimientosFinancierosVarios = await listarMovimientosFinancierosVarios(app, n.libro, MES);
  expect(historial).toMatchObject({
    libro_id: n.libro, mes: MES, moneda: 'ARS', saldo_caja_admin_fin_mes_centavos: '5500000', tiene_movimientos_mes: true,
  });
  expect(historial.movimientos.map((m) => [m.fecha, m.sentido, m.concepto, m.importe_centavos])).toEqual([
    ['2026-11-29', 'entrada', 'Cambio que trajo administración', '1500000'],
    ['2026-11-28', 'salida', 'Retiro para administración', '6000000'],
    ['2026-11-26', 'salida', 'Pago interno desde la Bandeja', '1000000'],
  ]);
  expect(historial.movimientos.every((m) => m.tipo === 'pase_caja')).toBe(true);
  const menu = await consultarMenuEmpresa(app, n.libro);
  expect(menu.uso_por_item['financieros-varios']).toEqual({
    saldo_centavos: '0', cantidad_movimientos: 3, tiene_datos: true,
  });
});

test('criterio 6 y G1: mes sin movimientos, menú en cero y reversa que conserva el asiento pero sale del historial', async () => {
  const n = await negocio();
  expect(await listarMovimientosFinancierosVarios(app, n.libro, MES)).toMatchObject({
    movimientos: [], saldo_caja_admin_fin_mes_centavos: '0', tiene_movimientos_mes: false,
  });
  expect((await consultarMenuEmpresa(app, n.libro)).uso_por_item['financieros-varios']).toEqual({
    saldo_centavos: '0', cantidad_movimientos: 0, tiene_datos: false,
  });
  await importarMovs(n, [filaFudo(2, '2026-11-28', 'Retiro para administración', 'salida', 6_000_000)]);
  const p3 = (await propuestas(n))['Retiro para administración'];
  const confirmado = await confirmarPaseCaja(app, randomUUID(), { libro_id: n.libro, propuesta_id: p3.id });
  expect(await listarMovimientosFinancierosVarios(app, n.libro, MES)).toMatchObject({
    movimientos: [expect.objectContaining({ asiento_id: confirmado.id, sentido: 'salida', importe_centavos: '6000000' })],
    saldo_caja_admin_fin_mes_centavos: '6000000', tiene_movimientos_mes: true,
  });
  expect((await consultarMenuEmpresa(app, n.libro)).uso_por_item['financieros-varios']).toMatchObject({ cantidad_movimientos: 1, tiene_datos: true });
  await op('revertir_asiento', { asiento_id: confirmado.id, fecha: '2026-11-29', motivo: 'Reversa inventada' });
  expect(await contarAsientos(n.libro)).toBe(2);
  expect(await listarMovimientosFinancierosVarios(app, n.libro, MES)).toMatchObject({
    movimientos: [], saldo_caja_admin_fin_mes_centavos: '0', tiene_movimientos_mes: false,
  });
  expect((await consultarMenuEmpresa(app, n.libro)).uso_por_item['financieros-varios']).toMatchObject({ cantidad_movimientos: 0, tiene_datos: false });
});

test('criterio 5: solo ver, otro negocio, solo persona, repetición revalidada y UUID inválido', async () => {
  const n = await negocio();
  await agregarMiembro(n.sujeto, lector, 'lectura', ['ver']);
  await agregarMiembro(n.sujeto, editor, 'profesional', ['ver', 'confirmar_propuestas']);
  await importarMovs(n, [filaFudo(2, '2026-11-28', 'Retiro para administración', 'salida', 6_000_000)]);
  const p3 = (await propuestas(n))['Retiro para administración'];
  const datos = { libro_id: n.libro, propuesta_id: p3.id };

  expect((await listarPasesCajaPendientes(actorLector, n.libro)).pendientes).toHaveLength(1);
  await expect(confirmarPaseCaja(actorLector, randomUUID(), datos)).rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(listarPasesCajaPendientes(actorAjeno, n.libro)).rejects.toMatchObject({ codigo: 'no_encontrado', message: 'No se encontró el libro.' });
  await expect(listarPasesCajaPendientes(app, randomUUID())).rejects.toMatchObject({ codigo: 'no_encontrado', message: 'No se encontró el libro.' });
  await expect(listarMovimientosFinancierosVarios(actorAjeno, n.libro, MES)).rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(confirmarPaseCaja(actorAjeno, randomUUID(), datos)).rejects.toMatchObject({ codigo: 'no_encontrado' });

  await conPostgres(async (bd) => {
    for (const contexto of [
      { actor_tipo: 'ia', canal: 'mcp' },
      { actor_tipo: 'persona', canal: 'app', credencial_id: randomUUID() },
    ]) {
      await expect(bd.begin(async (tx) => {
        await comoUsuarioSQL(tx, dueno.id, contexto);
        await tx.savepoint((sp) => sp`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'confirmar_pase_caja',
          ${JSON.stringify(datos)}::text::jsonb)`);
      })).rejects.toMatchObject({ code: '42501' });
    }
  });
  await enTransaccionDePrueba(async (tx) => {
    await expect(enSql(tx, 'confirmar_pase_caja', datos, dueno, randomUUID())).resolves.toHaveLength(1);
  });
  await enTransaccionDePrueba(async (tx) => {
    const malo = await intentar(tx, 'confirmar_pase_caja', { libro_id: n.libro, propuesta_id: 'no-es-uuid' });
    expect(malo).toMatchObject({ code: 'FZ400' });
  });

  // Repetir con la misma clave vuelve a pedir el permiso: se lo sacamos al editor después de confirmar.
  const clave = randomUUID();
  const primero = await confirmarPaseCaja(actorEditor, clave, datos);
  await conPostgres((bd) => bd`update public.membresias set permisos = array['ver']
    where sujeto_id = ${n.sujeto} and usuario_id = ${editor.id}`);
  await expect(confirmarPaseCaja(actorEditor, clave, datos)).rejects.toMatchObject({ codigo: 'prohibido' });
  await conPostgres(async (bd) => {
    await expect(bd.begin(async (tx) => {
      await personaEnTx(tx, editor);
      await tx`select * from public.ejecutar_comando(${clave}::uuid, 'confirmar_pase_caja', ${JSON.stringify(datos)}::text::jsonb)`;
    })).rejects.toMatchObject({ code: '42501' });
  });
  expect(await contarAsientos(n.libro)).toBe(1);
  expect(primero.sentido).toBe('salida');
});

test('criterio 1: el filtro de terceros compara palabras enteras y no excluye palabras genéricas ni pedazos', async () => {
  const casos = [
    { tercero: 'Administración Ejemplo', textos: ['Retiro para administración', 'Cambio que trajo administración'] },
    { tercero: 'Ana', textos: ['Cambio para mañana', 'Retiro de la semana'] },
    { tercero: 'Café Inventado', textos: ['Retiro, quedó para la cafetera'] },
    { tercero: 'Juan Caja', textos: ['Retiro de caja'] },
    { tercero: 'Comercial del Sur', textos: ['Retiro para local comercial'] },
    { tercero: 'Paraná Bebidas', textos: ['Retiro para administración'] },
  ];
  for (const caso of casos) {
    const n = await negocio();
    await op('crear_tercero', { libro_id: n.libro, rol: 'proveedor', nombre: caso.tercero });
    await importarMovs(n, caso.textos.map((texto, i) =>
      filaFudo(i + 2, '2026-11-28', texto, 'salida', 1_000_000 + i, texto)));
    const pases = await listarPasesCajaPendientes(app, n.libro);
    expect(pases.pendientes.map((p) => p.concepto), caso.tercero).toEqual(caso.textos);
    expect(pases.hay_de_terceros, caso.tercero).toBe(false);
  }
  // El nombre completo del tercero cuenta siempre, aunque esté formado por palabras genéricas.
  const n = await negocio();
  await op('crear_tercero', { libro_id: n.libro, rol: 'proveedor', nombre: 'Caja Administración' });
  await importarMovs(n, [filaFudo(2, '2026-11-28', 'Retiro para caja administración', 'salida', 1_000_000)]);
  expect(await listarPasesCajaPendientes(app, n.libro)).toMatchObject({ pendientes: [], hay_de_terceros: true });
});

test('criterio 1: comentario vacío usa el concepto para propina y terceros', async () => {
  const n = await negocio();
  await op('crear_tercero', { libro_id: n.libro, rol: 'cliente', nombre: 'Coworking Ejemplo' });
  await importarMovs(n, [
    filaFudo(2, '2026-11-28', 'Cobro Coworking Ejemplo', 'entrada', 4_000_000, ''),
    filaFudo(3, '2026-11-28', 'Propina inventada', 'salida', 500_000, ''),
  ]);
  expect(await listarPasesCajaPendientes(app, n.libro)).toMatchObject({ pendientes: [], hay_de_terceros: true });
});

test('criterio 1: propinas, ventas y salidas a personas no forman pases ni prenden hay_de_terceros', async () => {
  const n = await negocio();
  await op('crear_tercero', { libro_id: n.libro, rol: 'cliente', nombre: 'Coworking Ejemplo' });
  await importarMovs(n, [
    filaFudo(2, '2026-11-28', 'Propina Coworking Ejemplo', 'salida', 100_000, 'Propina Coworking Ejemplo'),
    filaFudo(3, '2026-11-28', 'Pago Coworking Ejemplo', 'salida', 200_000, 'Pago Coworking Ejemplo'),
    filaFudo(4, '2026-11-28', 'Venta Coworking Ejemplo', 'entrada', 300_000, 'Venta Coworking Ejemplo'),
  ]);
  const ps = await propuestas(n);
  const [beneficiario] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.beneficiarios_retiros (sujeto_id, orden, nombre)
    values (${n.sujeto}, 1, 'Persona que retira inventada') returning id`);
  await conPostgres((bd) => bd`update public.propuestas set beneficiario_retiro_id = ${beneficiario.id},
    clasificacion_retiro = 'retiro' where id = ${ps['Pago Coworking Ejemplo'].id}`);
  await conPostgres((bd) => bd`update public.propuestas set fudo_tipo = 'venta'
    where id = ${ps['Venta Coworking Ejemplo'].id}`);
  expect(await listarPasesCajaPendientes(app, n.libro)).toMatchObject({ pendientes: [], hay_de_terceros: false });
});

test('criterio 2: una propuesta marcada como compra común se limpia al confirmarla como pase', async () => {
  const n = await negocio();
  await importarMovs(n, [filaFudo(2, '2026-11-28', 'Compra común que se pasa', 'salida', 1_000_000)]);
  const p = (await propuestas(n))['Compra común que se pasa'];
  await op('corregir_propuesta', {
    propuesta_id: p.id, contrapartida_id: n.c['5.1.01'], comun_confirmado: true, motivo_comun: 'Compra común inventada',
  });
  await confirmarPaseCaja(app, randomUUID(), { libro_id: n.libro, propuesta_id: p.id });
  const [fila] = await conPostgres((bd) => bd<{ comun_confirmado: boolean; motivo_comun: string | null }[]>`
    select comun_confirmado, motivo_comun from public.propuestas where id = ${p.id}`);
  expect(fila).toEqual({ comun_confirmado: false, motivo_comun: null });
});

test('criterio 5 y G2: mes cerrado y fecha anterior al inicio informan motivo y rechazan con FZ409', async () => {
  const n = await negocio();
  await importarMovs(n, [
    filaFudo(2, '2026-11-28', 'Retiro para administración', 'salida', 6_000_000),
    filaFudo(3, '2026-11-29', 'Cambio que trajo administración', 'entrada', 1_500_000),
  ]);
  const ps = await propuestas(n);
  await conPostgres(async (bd) => {
    await bd`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo,
      preparado_canal, aprobado_por, nombre_aprobador, aprobado_en)
      values (${n.libro}, '2026-11-01', 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Titular Ejemplo', now())`;
    await bd`update public.propuestas set fecha = '2026-10-31' where id = ${ps['Cambio que trajo administración'].id}`;
  });
  const listado = await listarPasesCajaPendientes(app, n.libro);
  expect(Object.fromEntries(listado.pendientes.map((p) => [p.concepto, p.motivo_bloqueo]))).toEqual({
    'Retiro para administración': 'El período 11/2026 está cerrado.',
    'Cambio que trajo administración': 'La fecha es anterior al inicio del libro (01/11/2026).',
  });
  for (const p of listado.pendientes) {
    await expect(confirmarPaseCaja(app, randomUUID(), { libro_id: n.libro, propuesta_id: p.id }))
      .rejects.toMatchObject({ codigo: 'conflicto', message: p.motivo_bloqueo });
  }
  await enTransaccionDePrueba(async (tx) => {
    const r = await intentar(tx, 'confirmar_pase_caja', { libro_id: n.libro, propuesta_id: ps['Retiro para administración'].id });
    expect(r).toMatchObject({ code: 'FZ409', constraint_name: 'pase_caja_no_elegible' });
  });
  expect(await contarAsientos(n.libro)).toBe(0);
});

describe('controles negativos propios de #516', () => {
  let n: Negocio; let p3: string; let p4: string; let pGasto: string;
  beforeAll(async () => {
    n = await negocio();
    await op('crear_tercero', { libro_id: n.libro, rol: 'cliente', nombre: 'Coworking Ejemplo' });
    await op('crear_tercero', { libro_id: n.libro, rol: 'proveedor', nombre: 'Distribuidora Sur' });
    await agregarMiembro(n.sujeto, editor, 'profesional', ['ver', 'confirmar_propuestas']);
    await importarMovs(n, [
      filaFudo(2, '2026-11-25', 'Cobro Coworking', 'entrada', 4_640_000),
      filaFudo(3, '2026-11-27', 'Pago Distribuidora Sur', 'salida', 2_870_000),
      filaFudo(4, '2026-11-28', 'Retiro para administración', 'salida', 6_000_000),
      filaFudo(5, '2026-11-29', 'Cambio que trajo administración', 'entrada', 1_500_000),
      filaFudo(6, '2026-11-26', 'Gasto marcado como gasto', 'salida', 400_000),
    ]);
    const ps = await propuestas(n);
    p3 = ps['Retiro para administración'].id; p4 = ps['Cambio que trajo administración'].id;
    pGasto = ps['Gasto marcado como gasto'].id;
    await conPostgres((bd) => bd`update public.propuestas set fudo_tipo = 'gasto' where id = ${pGasto}`);
  }, 60_000);

  test('1: sin el filtro de terceros, la lista de pases se pone en rojo', async () => {
    const listar = async (tx: Tx) => {
      await personaEnTx(tx);
      const [{ r }] = await tx<{ r: PasesCajaPendientes }[]>`select public.listar_pases_caja_pendientes(${n.libro}::uuid) as r`;
      expect(r.pendientes.map((p) => p.id)).toEqual([p3, p4]);
    };
    await conControlNegativo(listar, (tx) => cambiarFuncion(tx, 'finperz_privado.propuestas_pase_caja(uuid)',
      `        or finperz_privado.texto_nombra_tercero(p.libro_id,
          coalesce(nullif(btrim(p.fudo_detalle->>'comentario'), ''), p.concepto, ''))) as es_de_tercero`,
      '        or false) as es_de_tercero'));
  });

  test('2: sin la guarda de solo persona en confirmar_pase_caja, se pone en rojo (G8)', async () => {
    const confirmarComoCredencial = async (tx: Tx) => {
      await tx`reset role`;
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({
        sub: dueno.id, role: 'authenticated', aal: 'aal2', actor_tipo: 'persona', canal: 'app', credencial_id: randomUUID(),
      })}, true)`;
      const error = await tx.savepoint((sp) => sp`
        select finperz_privado.confirmar_pase_caja(${JSON.stringify({ libro_id: n.libro, propuesta_id: p3 })}::text::jsonb)`)
        .then(() => null, (e: unknown) => e as Record<string, unknown>);
      expect(error).toMatchObject({ code: '42501' });
    };
    await conControlNegativo(confirmarComoCredencial, (tx) => cambiarFuncion(tx, 'finperz_privado.confirmar_pase_caja(jsonb)',
      '  perform finperz_privado.exigir_persona_pase();', '  null;'));
  });

  test('3: sin validar que la propuesta sea elegible, confirmar un gasto como pase se pone en rojo', async () => {
    const confirmarGasto = async (tx: Tx) => {
      const r = await intentar(tx, 'confirmar_pase_caja', { libro_id: n.libro, propuesta_id: pGasto });
      expect(r).toMatchObject({ code: 'FZ409', constraint_name: 'pase_caja_no_elegible' });
    };
    await conControlNegativo(confirmarGasto, (tx) => cambiarFuncion(tx, 'finperz_privado.confirmar_pase_caja(jsonb)',
      `  select * into v_elegible from finperz_privado.propuestas_pase_caja(v_libro.id) pp
    where pp.id = v_propuesta.id and not pp.es_de_tercero;
  if not found then
    raise sqlstate 'FZ409' using constraint = 'pase_caja_no_elegible',
      message = 'El movimiento ya no se puede confirmar como pase entre cajas.';
  end if;
  if v_elegible.motivo_bloqueo is not null then
    raise sqlstate 'FZ409' using constraint = 'pase_caja_no_elegible', message = v_elegible.motivo_bloqueo;
  end if;`, '  null;'));
  });

  test('4: sin revalidar permisos al repetir la clave en ejecutar_comando, se pone en rojo (G4/G5)', async () => {
    const repetirSinPermiso = async (tx: Tx) => {
      const clave = randomUUID();
      const datos = { libro_id: n.libro, propuesta_id: p3 };
      const ok = await enSql(tx, 'confirmar_pase_caja', datos, editor, clave);
      expect(ok).toHaveLength(1);
      await tx`reset role`;
      await tx`update public.membresias set permisos = array['ver'] where sujeto_id = ${n.sujeto} and usuario_id = ${editor.id}`;
      const r = await intentar(tx, 'confirmar_pase_caja', datos, editor, clave);
      expect(r).toMatchObject({ code: '42501' });
    };
    await conControlNegativo(repetirSinPermiso, (tx) => cambiarFuncion(tx, 'public.ejecutar_comando(uuid,text,jsonb)',
      `    if p_operacion = 'confirmar_pase_caja' then
      perform finperz_privado.exigir_persona_pase();
      select * into v_libro from public.libros where id = (p_datos->>'libro_id')::uuid and public.tiene_permiso(sujeto_id, 'ver');
      if not found then raise no_data_found; end if;
      perform finperz_privado.exigir_permiso_confirmar(v_libro.sujeto_id);
    end if;`, '    null;'));
  });

  test('5: con el sentido invertido, los renglones del pase se ponen en rojo', async () => {
    const verSentido = async (tx: Tx) => {
      const datos = { libro_id: n.libro, propuesta_id: p3 };
      const [fila] = await enSql(tx, 'confirmar_pase_caja', datos);
      await tx`reset role`;
      const filas = await tx<{ codigo: string; debe: string; haber: string }[]>`
        select c.codigo, r.debe::text as debe, r.haber::text as haber from public.renglones r
        join public.cuentas c on c.id = r.cuenta_id where r.asiento_id = ${String(fila.respuesta.id)}::uuid order by r.orden`;
      expect([...filas]).toEqual([
        { codigo: '1.1.01.07', debe: '6000000', haber: '0' },
        { codigo: '1.1.01.01', debe: '0', haber: '6000000' },
      ]);
    };
    await conControlNegativo(verSentido, (tx) => cambiarFuncion(tx, 'finperz_privado.confirmar_pase_caja(jsonb)',
      '  v_confirmadas := finperz_privado.confirmar_propuestas(v_libro.id, jsonb_build_array(v_propuesta.id));',
      `  update public.propuestas set sentido = case when sentido = 'entrada' then 'salida' else 'entrada' end where id = v_propuesta.id;
  v_confirmadas := finperz_privado.confirmar_propuestas(v_libro.id, jsonb_build_array(v_propuesta.id));`));
  });

  test('6: al quitar el filtro de libro, una propuesta de otro negocio asociada a la caja de A aparece', async () => {
    const a = await negocio(); const b = await negocio();
    await importarMovs(a, [filaFudo(2, '2026-11-28', 'Retiro propio de A', 'salida', 1_000_000)]);
    await importarMovs(b, [filaFudo(2, '2026-11-28', 'Retiro ajeno de B', 'salida', 1_000_000)]);
    const pa = (await propuestas(a))['Retiro propio de A'];
    const pb = (await propuestas(b))['Retiro ajeno de B'];
    await conPostgres((bd) => bd`update public.propuestas set cuenta_origen_id = ${a.caja} where id = ${pb.id}`);
    const listar = async (tx: Tx) => {
      await personaEnTx(tx);
      const [{ r }] = await tx<{ r: PasesCajaPendientes }[]>`select public.listar_pases_caja_pendientes(${a.libro}::uuid) as r`;
      expect(r.pendientes.map((p) => p.id)).toEqual([pa.id]);
    };
    await conControlNegativo(listar, (tx) => cambiarFuncion(tx, 'finperz_privado.propuestas_pase_caja(uuid)',
      'from public.propuestas p join libro on libro.id = p.libro_id', 'from public.propuestas p join libro on true'));
  });
});

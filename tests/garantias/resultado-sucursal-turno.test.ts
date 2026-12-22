// EERR 3 (#260): estado de resultados por sucursal y turno, margen único con Inicio.
// Datos 100% inventados (Café Ejemplo, Centro, Norte, Mañana, Tarde).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { GET as estadoApi } from '../../apps/web/app/api/v1/libros/[id]/estado-resultados/route';
import { GET as resultadoApi } from '../../apps/web/app/api/v1/libros/[id]/resultado/route';
import { operarEnApp } from '../../apps/web/app/operaciones';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarEstadoResultados, consultarInicioNegocio, consultarResultadoMes, crearCredencialAsistente,
  ejecutarComando, margenDecimas, porcentajeCentesimos, prepararCierre, RENGLONES_RESULTADO, repartirCentavos,
  UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import { conEstado, contexto, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

type Comando = Parameters<typeof ejecutarComando>[1];
let dueno: Sesion;
let actorDueno: UsuarioAutenticado;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`resultado-dueno-${randomUUID()}@example.com`, true);
  actorDueno = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
}, 60_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(actor: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) {
  return ejecutarComando(actor, comando, clave, datos) as Promise<T>;
}

async function crearLibro(nombre = `Empresa ${randomUUID().slice(0, 8)}`) {
  const { id: sujeto } = await op<{ id: string }>(actorDueno, 'crear_sujeto', {
    nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await op(actorDueno, 'cargar_plan_gastronomia', { libro_id: fila.id });
  const filas = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${fila.id}`);
  return { sujeto, libro: fila.id, cuentas: Object.fromEntries(filas.map((c) => [c.codigo, c.id])) as Record<string, string> };
}

async function crearDimensiones(libro: string) {
  const centro = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Centro' });
  const norte = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Norte' });
  const manana = await op<{ id: string }>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14 });
  const tarde = await op<{ id: string }>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Tarde', hora_desde: 14, hora_hasta: 22 });
  return { centro: centro.id, norte: norte.id, manana: manana.id, tarde: tarde.id };
}

type Dim = { sucursal_id?: string | null; turno_id?: string | null; comun_confirmado?: boolean; motivo_comun?: string };

async function mov(libro: string, cuentas: Record<string, string>, fecha: string, codigo: string, centavos: string, dim?: Dim) {
  const alDebe = codigo.startsWith('5.') || codigo === '4.1.03';
  const caja = cuentas['1.1.01.01'];
  const renglones = alDebe
    ? [{ cuenta_id: cuentas[codigo], debe: centavos }, { cuenta_id: caja, haber: centavos }]
    : [{ cuenta_id: caja, debe: centavos }, { cuenta_id: cuentas[codigo], haber: centavos }];
  const { id: asientoId } = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo: 'Movimiento inventado #260', renglones,
  });
  const [renglon] = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asientoId} and c.codigo = ${codigo}`);
  if (dim) await op(actorDueno, 'reclasificar_dimension_renglon', { libro_id: libro, renglon_id: renglon.id, ...dim });
  return { asientoId, renglonId: renglon.id };
}

describe('EERR 3 (#260) · cálculo puro y estado de resultados', () => {
  test('ejemplo numérico del Experto al centavo, con filtro por sucursal y sin perder centavos', async () => {
    expect(repartirCentavos(2000000n, [2n, 1n])).toEqual([1333333n, 666667n]);
    expect(repartirCentavos(-1n, [1n, 1n, 1n])).toEqual([-1n, 0n, 0n]);
    expect(margenDecimas(1n, 0n)).toBeNull();
    expect(porcentajeCentesimos(1n, 0n)).toBeNull();

    const { libro, cuentas } = await crearLibro();
    const d = await crearDimensiones(libro);
    // Ventas netas: Centro-M 300.000, Centro-T 200.000, Norte-M 100.000, Norte-T 100.000.
    await mov(libro, cuentas, '2026-11-02', '4.1.01', '30000000', { sucursal_id: d.centro, turno_id: d.manana });
    await mov(libro, cuentas, '2026-11-03', '4.1.01', '20000000', { sucursal_id: d.centro, turno_id: d.tarde });
    await mov(libro, cuentas, '2026-11-04', '4.1.01', '10000000', { sucursal_id: d.norte, turno_id: d.manana });
    await mov(libro, cuentas, '2026-11-05', '4.1.01', '10000000', { sucursal_id: d.norte, turno_id: d.tarde });
    // Software 70.000 (Total, Total); Limpieza 10.000 (Centro, Total); Cajero extra 20.000 (Total, T); Reparación 15.000 (Norte, M).
    await mov(libro, cuentas, '2026-11-06', '5.3.11', '7000000');
    await mov(libro, cuentas, '2026-11-07', '5.3.04', '1000000', { sucursal_id: d.centro, turno_id: null });
    await mov(libro, cuentas, '2026-11-08', '5.2.04', '2000000', { sucursal_id: null, turno_id: d.tarde });
    await mov(libro, cuentas, '2026-11-09', '5.3.15', '1500000', { sucursal_id: d.norte, turno_id: d.manana });

    const estado = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
    expect(estado.meses).toHaveLength(1);
    const col = estado.meses[0];
    expect(col.ingresos_netos_centavos).toBe('70000000');
    expect(col.resultado_centavos).toBe('58500000');
    expect(col.margen_decimas).toBe(836);
    expect(col.subtotales.A.total_centavos).toBe('70000000');
    expect(col.subtotales.F.total_centavos).toBe('58500000');
    expect(col.renglones.map((r) => r.codigo)).toEqual(RENGLONES_RESULTADO.map((r) => r.codigo));
    const admin = col.renglones.find((r) => r.codigo === 'administrativos')!;
    const personal = col.renglones.find((r) => r.codigo === 'personal')!;
    expect(admin.total_centavos).toBe('-9500000');
    expect(personal.total_centavos).toBe('-2000000');
    expect(admin.cuentas.map((c) => c.codigo).sort()).toEqual(['5.3.04', '5.3.11', '5.3.15']);
    expect(col.sin_repartir_centavos).toBe('0');
    for (const r of col.renglones) {
      expect(BigInt(r.propio_centavos) + BigInt(r.repartido_centavos) + BigInt(r.sin_repartir_centavos)).toBe(BigInt(r.total_centavos));
    }

    const centro = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], sucursal_id: d.centro });
    const colCentro = centro.meses[0];
    expect(colCentro.ingresos_netos_centavos).toBe('50000000');
    expect(colCentro.resultado_centavos).toBe('42666667');
    expect(colCentro.subtotales.F.propio_centavos).toBe('49000000');
    expect(colCentro.subtotales.F.repartido_centavos).toBe('-6333333');
    expect(colCentro.renglones.find((r) => r.codigo === 'personal')!.total_centavos).toBe('-1333333');
    expect(colCentro.renglones.find((r) => r.codigo === 'administrativos')!.total_centavos).toBe('-6000000');
    expect(estado.acumulado).toBeUndefined();

    // Sin filtro por turno: Centro, Mañana suma sus propias ventas y su parte de lo común.
    const centroManana = await consultarEstadoResultados(actorDueno, libro, {
      meses: ['2026-11'], sucursal_id: d.centro, turno_id: d.manana,
    });
    expect(centroManana.meses[0].resultado_centavos).toBe('26400000');
  });

  test('sin ventas reparte en partes iguales entre sucursales y turnos; ventas sin turno y compra común', async () => {
    const { libro, cuentas } = await crearLibro();
    const d = await crearDimensiones(libro);
    // Diciembre sin ventas: 100.000 Total,Total en 2x2 = 25.000 por celda; 60.000 en Centro se reparte 30.000 por turno.
    await mov(libro, cuentas, '2026-12-03', '5.3.11', '10000000');
    await mov(libro, cuentas, '2026-12-04', '5.3.04', '6000000', { sucursal_id: d.centro, turno_id: null });
    const dic = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-12'] });
    const colDic = dic.meses[0];
    expect(colDic.resultado_centavos).toBe('-16000000');
    expect(colDic.sin_repartir_centavos).toBe('0');
    expect(colDic.avisos_codigos).toEqual(expect.arrayContaining(['reparto_partes_iguales', 'mes_sin_ventas']));
    expect(colDic.renglones.find((r) => r.codigo === 'administrativos')!.total_centavos).toBe('-16000000');
    const dicCentro = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-12'], sucursal_id: d.centro })).meses[0];
    expect(dicCentro.resultado_centavos).toBe('-11000000');
    expect(dicCentro.renglones.find((r) => r.codigo === 'administrativos')!.total_centavos).toBe('-11000000');

    // Noviembre: Norte vende M 60.000, T 40.000 y sin turno 100.000; gasto (Norte, Total) 20.000 -> 6/4/10.
    await mov(libro, cuentas, '2026-11-02', '4.1.01', '6000000', { sucursal_id: d.norte, turno_id: d.manana });
    await mov(libro, cuentas, '2026-11-03', '4.1.01', '4000000', { sucursal_id: d.norte, turno_id: d.tarde });
    await mov(libro, cuentas, '2026-11-04', '4.1.01', '10000000', { sucursal_id: d.norte, turno_id: null });
    await mov(libro, cuentas, '2026-11-05', '5.3.04', '2000000', { sucursal_id: d.norte, turno_id: null });
    const nov = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
    const colNov = nov.meses[0];
    expect(colNov.resultado_centavos).toBe('18000000');
    expect(colNov.avisos_codigos).toContain('ventas_sin_turno');
    const avisoSinTurno = colNov.avisos.find((a) => a.codigo === 'ventas_sin_turno')!;
    expect(avisoSinTurno.importe_centavos).toBe('10000000');
    expect(avisoSinTurno.porcentaje_centesimos).toBe('5000');
    expect(colNov.avisos_codigos).not.toContain('reparto_partes_iguales');
    const sinTurno = (await consultarEstadoResultados(actorDueno, libro, {
      meses: ['2026-11'], turno_id: 'sin_turno',
    })).meses[0];
    expect(sinTurno.ingresos_netos_centavos).toBe('10000000');
    expect(sinTurno.resultado_centavos).toBe('9000000');
    const manana = (await consultarEstadoResultados(actorDueno, libro, {
      meses: ['2026-11'], sucursal_id: d.norte, turno_id: d.manana,
    })).meses[0];
    expect(manana.resultado_centavos).toBe('5400000');

    // Octubre: compra 5.1.01 en Total sin marca avisa falta_asignar_sucursal; marcada común deja de avisar.
    await mov(libro, cuentas, '2026-10-02', '4.1.01', '4000000', { sucursal_id: d.centro, turno_id: d.manana });
    await mov(libro, cuentas, '2026-10-03', '4.1.01', '6000000', { sucursal_id: d.norte, turno_id: d.manana });
    const compra = await mov(libro, cuentas, '2026-10-04', '5.1.01', '1000000');
    await mov(libro, cuentas, '2026-10-05', '5.1.02', '500000', { sucursal_id: d.centro, turno_id: null });
    await mov(libro, cuentas, '2026-10-06', '5.1.03', '250000', { sucursal_id: d.centro, turno_id: null });
    const oct = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-10'] })).meses[0];
    expect(oct.avisos_codigos).toContain('falta_asignar_sucursal');
    expect(oct.avisos.find((a) => a.codigo === 'falta_asignar_sucursal')!.renglones).toContain('5.1.01');
    expect(oct.renglones.find((r) => r.codigo === 'cmv_mercaderia')!.total_centavos).toBe('-1000000');
    expect(oct.renglones.find((r) => r.codigo === 'cmv_descartables')!.total_centavos).toBe('-500000');
    expect(oct.renglones.find((r) => r.codigo === 'cmv_otros')!.total_centavos).toBe('-250000');
    await op(actorDueno, 'reclasificar_dimension_renglon', {
      libro_id: libro, renglon_id: compra.renglonId, comun_confirmado: true, motivo_comun: 'Compra común para los dos locales',
    });
    const octComun = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-10'] })).meses[0];
    expect(octComun.avisos_codigos).not.toContain('falta_asignar_sucursal');
    const octCentro = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-10'], sucursal_id: d.centro })).meses[0];
    expect(octCentro.renglones.find((r) => r.codigo === 'cmv_mercaderia')!.total_centavos).toBe('-400000');
  });

  test('mes cerrado usa dimensiones_cierre y no cambia al agregar, desactivar ni reordenar después', async () => {
    const { libro, cuentas } = await crearLibro();
    const d = await crearDimensiones(libro);
    await mov(libro, cuentas, '2026-01-10', '5.3.11', '10000000');
    const preparado = await prepararCierre(actorDueno, randomUUID(), { libro_id: libro, mes: '2026-01', resultado_control: 'ok' }) as { id: string };
    await aprobarCierre(actorDueno, randomUUID(), preparado.id, { segundo_factor: dueno.segundoFactor() });
    const antes = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-01'] })).meses[0];
    expect(antes.resultado_centavos).toBe('-10000000');
    const centroAntes = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-01'], sucursal_id: d.centro })).meses[0];
    expect(centroAntes.resultado_centavos).toBe('-5000000');
    expect(antes.avisos_codigos).toContain('reparto_partes_iguales');

    const sur = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Sur' });
    const noche = await op<{ id: string }>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Noche', hora_desde: 22, hora_hasta: 2 });
    await op(actorDueno, 'actualizar_sucursal', { libro_id: libro, sucursal_id: sur.id, orden: 1 });
    await op(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: noche.id, orden: 1 });
    const despues = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-01'] })).meses[0];
    expect(despues.resultado_centavos).toBe('-10000000');
    expect(despues.avisos_codigos).toContain('reparto_partes_iguales');
    const centroDespues = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-01'], sucursal_id: d.centro })).meses[0];
    expect(centroDespues.resultado_centavos).toBe('-5000000');
    const surDespues = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-01'], sucursal_id: sur.id })).meses[0];
    expect(surDespues.resultado_centavos).toBe('0');

    // El mismo gasto en un mes abierto usa el catálogo vivo: 3 sucursales y 3 turnos activos (9 celdas).
    await mov(libro, cuentas, '2026-02-10', '5.3.11', '10000000');
    const febrero = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-02'] });
    expect(febrero.meses[0].resultado_centavos).toBe('-10000000');
    expect(febrero.meses[0].avisos_codigos).toContain('reparto_partes_iguales');
    const febCentro = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-02'], sucursal_id: d.centro })).meses[0];
    const febSur = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-02'], sucursal_id: sur.id })).meses[0];
    const febNorte = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-02'], sucursal_id: d.norte })).meses[0];
    expect(BigInt(febCentro.resultado_centavos) + BigInt(febSur.resultado_centavos) + BigInt(febNorte.resultado_centavos)).toBe(-10000000n);
    expect(BigInt(febCentro.resultado_centavos)).not.toBe(-5000000n);
  });

  test('margen único sobre ingresos netos en Inicio y Resultado; null si A es cero o negativa', async () => {
    const { libro, cuentas } = await crearLibro();
    await mov(libro, cuentas, '2026-11-02', '4.1.01', '10000000');
    await mov(libro, cuentas, '2026-11-03', '4.2.02', '500000');
    await mov(libro, cuentas, '2026-11-04', '5.3.05', '1000000');
    await mov(libro, cuentas, '2026-11-05', '5.3.01', '2000000');
    const col = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] })).meses[0];
    expect(col.ingresos_netos_centavos).toBe('9000000');
    expect(col.resultado_centavos).toBe('7500000');
    expect(col.margen_decimas).toBe(833);
    expect(col.subtotales.F.porcentaje_centesimos).toBe('8333');
    const inicio = await consultarInicioNegocio(actorDueno, libro, '2026-11');
    expect(inicio.resultado.total_ingresos_centavos).toBe('10500000');
    expect(inicio.resultado.total_egresos_centavos).toBe('3000000');
    expect(inicio.resultado.resultado_centavos).toBe('7500000');
    expect(inicio.resultado.margen_decimas).toBe(col.margen_decimas);
    expect(inicio.resultado.margen_decimas).not.toBe(714); // denominador viejo: 7.500.000 / 10.500.000
    const legacy = await consultarResultadoMes(actorDueno, libro, '2026-11');
    expect(legacy.total_ingresos_centavos).toBe('10500000');
    expect(legacy.resultado_centavos).toBe('7500000');

    await mov(libro, cuentas, '2026-08-02', '5.3.01', '1000000');
    const ago = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-08'] })).meses[0];
    expect(ago.ingresos_netos_centavos).toBe('0');
    expect(ago.margen_decimas).toBeNull();
    expect(ago.subtotales.F.porcentaje_centesimos).toBeNull();
    expect((await consultarInicioNegocio(actorDueno, libro, '2026-08')).resultado.margen_decimas).toBeNull();

    await mov(libro, cuentas, '2026-07-02', '4.1.03', '2000000');
    await mov(libro, cuentas, '2026-07-03', '5.3.01', '1000000');
    const jul = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-07'] })).meses[0];
    expect(BigInt(jul.ingresos_netos_centavos)).toBeLessThan(0n);
    expect(jul.margen_decimas).toBeNull();
    expect((await consultarInicioNegocio(actorDueno, libro, '2026-07')).resultado.margen_decimas).toBeNull();
  });
  test('catálogo completo de renglones, cuenta sin renglón, reversas, sobrante, un local y avisos de cargas', async () => {
    expect(RENGLONES_RESULTADO.map((r) => r.codigo)).toEqual([
      'ventas_salon', 'ventas_delivery', 'otros_ingresos_op', 'descuentos_apps', 'comisiones_venta', 'impuestos_directos_venta',
      'cmv_mercaderia', 'cmv_descartables', 'cmv_otros', 'personal', 'administrativos', 'comercializacion', 'bancarios',
      'diferencias_caja', 'depreciaciones', 'financieros', 'intereses_ganados', 'impuestos', 'gastos_extraordinarios', 'ingresos_extraordinarios',
    ]);
    expect(new Set(RENGLONES_RESULTADO.map((r) => r.codigo)).size).toBe(20);
    expect(RENGLONES_RESULTADO.find((r) => r.codigo === 'personal')).toMatchObject({ seccion: 'Gastos fijos', signo: -1 });
    expect(RENGLONES_RESULTADO.find((r) => r.codigo === 'cmv_descartables')).toMatchObject({ seccion: 'Costo de ventas', signo: -1 });

    const { libro, cuentas } = await crearLibro();
    const padre = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.cuentas where libro_id = ${libro} and codigo = '5.3'`);
    const [propia] = await conPostgres((bd) => bd<{ id: string }[]>`
      insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
      values (${libro}, ${padre[0].id}, '5.3.99', 'Cuenta propia inventada', 'egreso', 'deudora', 'ARS', true) returning id`);
    await conPostgres((bd) => bd`update public.cuentas set renglon_resultado = null where id = ${propia.id}`);
    cuentas['5.3.99'] = propia.id;
    await mov(libro, cuentas, '2026-11-02', '4.1.01', '3000000');
    await mov(libro, cuentas, '2026-11-03', '5.3.99', '1000000');
    const sinR = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] })).meses[0];
    expect(sinR.resultado_centavos).toBe('2000000');
    expect(sinR.renglones.find((r) => r.codigo === 'sin_renglon')).toMatchObject({ total_centavos: '-1000000' });
    expect(sinR.avisos_codigos).toContain('cuenta_sin_renglon');
    expect(sinR.subtotales.F.total_centavos).toBe('2000000');

    // Reversa: un gasto revertido netea cero y no pierde centavos.
    const gasto = await mov(libro, cuentas, '2026-11-04', '5.3.01', '1000000');
    await op(actorDueno, 'revertir_asiento', { asiento_id: gasto.asientoId, fecha: '2026-11-15', motivo: 'Reversa inventada' });
    const conReversa = (await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] })).meses[0];
    expect(conReversa.resultado_centavos).toBe('2000000');

    // Libro sin sucursales ni turnos y con un sobrante de caja (importe negativo): no divide por cero.
    const simple = await crearLibro();
    await mov(simple.libro, simple.cuentas, '2026-11-02', '4.1.01', '5000000');
    await mov(simple.libro, simple.cuentas, '2026-11-03', '5.3.11', '1000000');
    await op(actorDueno, 'registrar_asiento', {
      libro_id: simple.libro, fecha: '2026-11-04', tipo: 'manual', motivo: 'Sobrante inventado #260',
      renglones: [{ cuenta_id: simple.cuentas['1.1.01.01'], debe: '500000' }, { cuenta_id: simple.cuentas['5.6.01'], haber: '500000' }],
    });
    const sinSuc = (await consultarEstadoResultados(actorDueno, simple.libro, { meses: ['2026-11'] })).meses[0];
    expect(sinSuc.resultado_centavos).toBe('4500000');
    expect(sinSuc.sin_repartir_centavos).toBe('4500000');
    expect(sinSuc.renglones.find((r) => r.codigo === 'diferencias_caja')!.total_centavos).toBe('500000');
    expect(sinSuc.avisos_codigos).not.toContain('ventas_sin_turno');

    // Un solo local sin turnos: lo común va a su única celda; no divide por cero.
    const unico = await crearLibro();
    const suc = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: unico.libro, nombre: 'Único' });
    await mov(unico.libro, unico.cuentas, '2026-11-02', '4.1.01', '5000000', { sucursal_id: suc.id, turno_id: null });
    await mov(unico.libro, unico.cuentas, '2026-11-03', '5.3.11', '1000000');
    const solo = (await consultarEstadoResultados(actorDueno, unico.libro, { meses: ['2026-11'], sucursal_id: suc.id })).meses[0];
    expect(solo.resultado_centavos).toBe('4000000');
    expect(solo.sin_repartir_centavos).toBe('0');

    // Avisos de cargas sociales y depreciaciones: aparecen y desaparecen al cargar el dato.
    const avisos = await crearLibro();
    await mov(avisos.libro, avisos.cuentas, '2026-11-02', '4.1.01', '8000000');
    await mov(avisos.libro, avisos.cuentas, '2026-11-03', '5.2.01', '2000000');
    await op(actorDueno, 'registrar_asiento', {
      libro_id: avisos.libro, fecha: '2026-11-04', tipo: 'manual', motivo: 'Bien de uso inventado #260',
      renglones: [{ cuenta_id: avisos.cuentas['1.2.01'], debe: '1000000' }, { cuenta_id: avisos.cuentas['1.1.01.01'], haber: '1000000' }],
    });
    const conAvisos = (await consultarEstadoResultados(actorDueno, avisos.libro, { meses: ['2026-11'] })).meses[0];
    expect(conAvisos.avisos_codigos).toEqual(expect.arrayContaining(['falta_cargar_cargas_sociales', 'falta_cargar_depreciaciones']));
    await mov(avisos.libro, avisos.cuentas, '2026-11-05', '5.2.02', '500000');
    await mov(avisos.libro, avisos.cuentas, '2026-11-06', '5.3.08', '100000');
    const sinAvisos = (await consultarEstadoResultados(actorDueno, avisos.libro, { meses: ['2026-11'] })).meses[0];
    expect(sinAvisos.avisos_codigos).not.toContain('falta_cargar_cargas_sociales');
    expect(sinAvisos.avisos_codigos).not.toContain('falta_cargar_depreciaciones');
  });

  test('mismo resultado en app, REST y MCP; permisos, aislamiento, validaciones y acumulado', async () => {
    const { sujeto, libro, cuentas } = await crearLibro();
    const d = await crearDimensiones(libro);
    await mov(libro, cuentas, '2026-11-02', '4.1.01', '6000000', { sucursal_id: d.centro, turno_id: d.manana });
    await mov(libro, cuentas, '2026-11-03', '5.3.11', '1000000');
    await mov(libro, cuentas, '2026-12-02', '4.1.01', '4000000', { sucursal_id: d.norte, turno_id: d.tarde });
    await mov(libro, cuentas, '2026-12-03', '5.3.11', '500000');
    const motor = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-12', '2026-11'] });
    expect(motor.meses.map((m) => m.mes)).toEqual(['2026-11', '2026-12']);
    expect(motor.acumulado).toMatchObject({ desde: '2026-11', hasta: '2026-12' });
    expect(motor.acumulado!.ingresos_netos_centavos).toBe('10000000');
    expect(motor.acumulado!.resultado_centavos).toBe('8500000');

    const api = await conEstado(estadoApi(solicitud(dueno.token, `/libros/${libro}/estado-resultados?meses=2026-12,2026-11`), contexto(libro)), 200);
    expect(api).toEqual(motor);
    const apiFiltrada = await conEstado(estadoApi(solicitud(dueno.token, `/libros/${libro}/estado-resultados?meses=2026-11&sucursal_id=${d.centro}&turno_id=${d.manana}`), contexto(libro)), 200);
    expect(apiFiltrada).toEqual(await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], sucursal_id: d.centro, turno_id: d.manana }));
    const legacy = await conEstado(resultadoApi(solicitud(dueno.token, `/libros/${libro}/resultado?mes=2026-11`), contexto(libro)), 200);
    expect(legacy.total_ingresos_centavos).toBe('6000000');
    expect(legacy.resultado_centavos).toBe('5000000');

    const app = await operarEnApp(actorDueno, 'consultar_estado_resultados', { libro_id: libro, meses: ['2026-11'] }, undefined);
    expect(app).toEqual(await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] }));
    const cred = await crearCredencialAsistente(actorDueno, randomUUID(), {
      sujeto_id: sujeto, nombre: 'Asistente EERR', dias: 7, segundo_factor: dueno.segundoFactor(),
    });
    if (!('token' in cred)) throw new Error('Se esperaba el token MCP.');
    const respuestaMcp = await mcp(new Request('http://127.0.0.1:3000/api/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${cred.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'consultar_estado_resultados', arguments: { datos: { libro_id: libro, meses: ['2026-11'], sucursal_id: d.centro } },
      } }),
    }));
    const cuerpoMcp = await respuestaMcp.json();
    expect(cuerpoMcp.result.isError).not.toBe(true);
    expect(cuerpoMcp.result.structuredContent).toEqual(await consultarEstadoResultados(actorDueno, libro, {
      meses: ['2026-11'], sucursal_id: d.centro,
    }));

    const ajeno = await entrar(`resultado-ajeno-${randomUUID()}@example.com`, true);
    const actorAjeno = await UsuarioAutenticado.desdeToken(ajeno.token, 'app');
    await expect(consultarEstadoResultados(actorAjeno, libro, { meses: ['2026-11'] })).rejects.toMatchObject({ codigo: 'no_encontrado' });
    await conEstado(estadoApi(solicitud(ajeno.token, `/libros/${libro}/estado-resultados?meses=2026-11`), contexto(libro)), 404);
    await expect(consultarEstadoResultados(actorDueno, libro, { meses: [] })).rejects.toMatchObject({ codigo: 'entrada' });
    await expect(consultarEstadoResultados(actorDueno, libro, { meses: Array.from({ length: 13 }, (_, i) => `2026-${String((i % 12) + 1).padStart(2, '0')}`) })).rejects.toMatchObject({ codigo: 'entrada' });
    await expect(consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11', '2026-11'] })).rejects.toMatchObject({ codigo: 'entrada' });
    await expect(consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], sucursal_id: randomUUID() })).rejects.toMatchObject({ codigo: 'no_encontrado' });
    await expect(consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], turno_id: randomUUID() })).rejects.toMatchObject({ codigo: 'no_encontrado' });
    const todas = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], sucursal_id: 'todas', turno_id: 'todos' });
    expect(todas.meses[0].resultado_centavos).toBe('5000000');
  });
});

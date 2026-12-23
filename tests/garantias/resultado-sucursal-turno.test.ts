// EERR 3 (#260): estado de resultados por sucursal y turno, margen único con Inicio.
// Datos 100% inventados (Café Ejemplo, Centro, Norte, Mañana, Tarde).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { GET as estadoApi } from '../../apps/web/app/api/v1/libros/[id]/estado-resultados/route';
import { GET as resultadoApi } from '../../apps/web/app/api/v1/libros/[id]/resultado/route';
import { operarEnApp } from '../../apps/web/app/operaciones';
import { comoUsuario } from '../../packages/db/src';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultaContextoResultado, consultaMovimientosResultado, consultarEstadoResultados, consultarInicioNegocio,
  consultarMayor, consultarResultadoMes, crearCredencialAsistente, ejecutarComando, margenDecimas, porcentajeCentesimos, prepararCierre, RENGLONES_RESULTADO, repartirCentavos,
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

async function crearLibro(nombre = `Empresa ${randomUUID().slice(0, 8)}`, desde = '2026-01-01') {
  const { id: sujeto } = await op<{ id: string }>(actorDueno, 'crear_sujeto', {
    nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde,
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

// Columna de un mes, con o sin filtro.
async function columna(libro: string, mes: string, filtro: { sucursal_id?: string; turno_id?: string } = {}) {
  return (await consultarEstadoResultados(actorDueno, libro, { meses: [mes], ...filtro })).meses[0];
}

async function asiento(libro: string, fecha: string, renglones: { cuenta_id: string; debe?: string; haber?: string }[]) {
  await op(actorDueno, 'registrar_asiento', { libro_id: libro, fecha, tipo: 'manual', motivo: 'Asiento inventado #260', renglones });
}

// Cuenta inventada con la naturaleza cruzada: el motor no la crea, así que entra directo en la base de prueba.
async function cuentaCruzada(libro: string, cuentas: Record<string, string>, padre: string, codigo: string, renglon: string | null) {
  const [tipo, naturaleza] = codigo.startsWith('4.') ? ['ingreso', 'deudora'] : ['egreso', 'acreedora'];
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    insert into public.cuentas (libro_id, padre_id, codigo, nombre, tipo, naturaleza, moneda, activa)
    select ${libro}, id, ${codigo}, 'Cuenta cruzada inventada', ${tipo}, ${naturaleza}, 'ARS', true
    from public.cuentas where libro_id = ${libro} and codigo = ${padre} returning id`);
  await conPostgres((bd) => bd`update public.cuentas set renglon_resultado = ${renglon} where id = ${fila.id}`);
  cuentas[codigo] = fila.id;
}

async function cerrarMes(libro: string, mes: string) {
  const { id } = await prepararCierre(actorDueno, randomUUID(), { libro_id: libro, mes, resultado_control: 'ok' }) as { id: string };
  await aprobarCierre(actorDueno, randomUUID(), id, { segundo_factor: dueno.segundoFactor() });
}

// La foto de un mes cerrado no se toca: solo la prueba, sin triggers, simula un cierre viejo o una carga anterior a la foto.
async function cambiarFoto(libro: string, foto: object | null) {
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.periodos set dimensiones_cierre = ${foto === null ? null : tx.json(foto as never)} where libro_id = ${libro}`;
  }));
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

  test('repartirCentavos: pesos no positivos valen cero, la suma es el importe y sin pesos hay error', () => {
    expect(repartirCentavos(100n, [10n, -3n])).toEqual([100n, 0n]);
    expect(repartirCentavos(1n, [4n, -1n, -1n])).toEqual([1n, 0n, 0n]);
    expect(repartirCentavos(-100n, [1n, 0n, 1n, -5n, 1n])).toEqual([-34n, 0n, -33n, 0n, -33n]);
    expect(repartirCentavos(0n, [1n, 1n])).toEqual([0n, 0n]);
    for (const importe of [1n, -7n, 100n, 999999999999999999n]) {
      expect(repartirCentavos(importe, [3n, -2n, 7n, 0n, 11n]).reduce((a, b) => a + b, 0n)).toBe(importe);
    }
    for (const pesos of [[], [0n], [-1n, 0n, -4n]]) {
      expect(() => repartirCentavos(100n, pesos)).toThrow(/al menos un peso mayor que cero/);
    }
  });

  test('dos meses separados: SQL lee solo los pedidos, no los del medio', async () => {
    const { libro, cuentas } = await crearLibro();
    const [propinas] = await conPostgres((bd) => bd<{ codigo: string }[]>`
      select codigo from public.cuentas where libro_id = ${libro} and rol = 'propinas' and imputable`);
    for (const mes of ['2026-01', '2026-02', '2026-03', '2026-04']) {
      await mov(libro, cuentas, `${mes}-28`, '4.1.01', '1000000');
      await asiento(libro, `${mes}-28`, [
        { cuenta_id: cuentas['1.1.01.01'], debe: '5000' }, { cuenta_id: cuentas[propinas.codigo], haber: '5000' },
      ]);
      await prepararCierre(actorDueno, randomUUID(), { libro_id: libro, mes, resultado_control: 'ok' });
    }
    await conPostgres((bd) => bd.begin(async (tx) => {
      const [importacion] = await tx<{ id: string }[]>`
        insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas, importado_por, actor_tipo, canal)
        values (${libro}, 'csv_generico', ${randomUUID().replaceAll('-', '').repeat(2)}, 'inventado.csv', ${cuentas['1.1.01.01']}, 4,
          ${dueno.id}, 'persona', 'app') returning id`;
      await tx`
        insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe, cuenta_origen_id, contrapartida_id)
        select ${libro}, ${importacion.id}, n + 1, make_date(2026, n, 28), 'Compra inventada', 'salida', 1000,
          ${cuentas['1.1.01.01']}, ${cuentas['5.3.11']} from generate_series(1, 4) n`;
    }));
    const pedidos = ['2026-01', '2026-04'];
    const { contexto: meta, movimientos } = await comoUsuario(actorDueno, async (tx) => ({
      contexto: (await consultaContextoResultado(libro, pedidos).execute(tx)).rows[0],
      movimientos: (await consultaMovimientosResultado(libro, pedidos).execute(tx)).rows,
    }));
    const mesesDe = (filas: { mes: string }[]) => filas.map((f) => f.mes).sort();
    expect(mesesDe(meta.activos), 'cortes de bienes de uso').toEqual(pedidos);
    expect(mesesDe(meta.periodos)).toEqual(pedidos);
    expect(mesesDe(meta.pendientes)).toEqual(pedidos);
    expect(mesesDe(meta.propinas)).toEqual(pedidos);
    expect(mesesDe(movimientos)).toEqual(pedidos);

    const estado = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-04', '2026-01'] });
    expect(estado.meses.map((m) => [m.mes, m.resultado_centavos, m.propuestas_pendientes_mes, m.propinas.saldo_mes_centavos]))
      .toEqual([['2026-01', '1000000', 1, '5000'], ['2026-04', '1000000', 1, '5000']]);
    expect(estado.meses.map((m) => [m.mes, m.propinas.saldo_anterior_centavos, m.propinas.saldo_final_centavos]))
      .toEqual([['2026-01', '0', '5000'], ['2026-04', '15000', '20000']]);
    expect(estado.acumulado).toMatchObject({ desde: '2026-01', hasta: '2026-04', resultado_centavos: '2000000', propuestas_pendientes_mes: 2 });
    expect(estado.acumulado!.propinas).toMatchObject({
      cobradas_centavos: '10000', repartidas_centavos: '0', saldo_mes_centavos: '10000',
      saldo_anterior_centavos: '0', saldo_final_centavos: '20000',
    });
    // Meses salteados: los saldos de enero y abril son reales a su fecha y la diferencia frente a la cuenta
    // (anterior + cobradas − repartidas) es exactamente lo movido en los meses no pedidos.
    const omitidos = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-02', '2026-03'] });
    const movidoOmitidos = omitidos.meses.reduce((suma, m) => (
      suma + BigInt(m.propinas.cobradas_centavos) - BigInt(m.propinas.repartidas_centavos)
    ), 0n);
    const acumulado = estado.acumulado!.propinas;
    expect(movidoOmitidos).toBe(10000n);
    expect(BigInt(acumulado.saldo_final_centavos) - (
      BigInt(acumulado.saldo_anterior_centavos) + BigInt(acumulado.cobradas_centavos) - BigInt(acumulado.repartidas_centavos)
    )).toBe(movidoOmitidos);
  });

  test('EERR 8 (#285) · propinas corridas: saldo anterior, final, meses vacíos, cierre, cambio de año, reversas y filtro', async () => {
    const { sujeto, libro, cuentas } = await crearLibro(`Empresa ${randomUUID().slice(0, 8)}`, '2025-12-01');
    const d = await crearDimensiones(libro);
    const [propinas] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.cuentas where libro_id = ${libro} and rol = 'propinas' and imputable`);
    const caja = cuentas['1.1.01.01'];
    const cobrar = (fecha: string, importe: string) => asiento(libro, fecha, [
      { cuenta_id: caja, debe: importe }, { cuenta_id: propinas.id, haber: importe },
    ]);
    const repartir = (fecha: string, importe: string) => asiento(libro, fecha, [
      { cuenta_id: propinas.id, debe: importe }, { cuenta_id: caja, haber: importe },
    ]);

    // Cambio de año: lo cobrado en diciembre queda como «Quedaba de antes» de enero.
    await cobrar('2025-12-10', '8000');
    await cerrarMes(libro, '2025-12');
    await cobrar('2026-01-10', '12000');
    await repartir('2026-01-20', '15000');
    await cerrarMes(libro, '2026-01');
    // Febrero sin movimientos; marzo reparte de más y queda saldo negativo.
    await cobrar('2026-03-10', '3000');
    await repartir('2026-03-20', '10000');
    // Abril: una reversa en el mismo mes y otra en mayo, que sigue la fecha de cada asiento.
    await cobrar('2026-04-05', '7000');
    const deAbril = (await conPostgres((bd) => bd<{ id: string }[]>`
      select a.id from public.asientos a join public.renglones r on r.asiento_id = a.id
      where a.libro_id = ${libro} and a.fecha = '2026-04-05' and r.cuenta_id = ${propinas.id}`))[0].id;
    await op(actorDueno, 'revertir_asiento', { asiento_id: deAbril, fecha: '2026-05-05', motivo: 'Reversa inventada #285' });
    const abrilCobro = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
      libro_id: libro, fecha: '2026-04-15', tipo: 'manual', motivo: 'Cobro inventado #285',
      renglones: [{ cuenta_id: caja, debe: '1000' }, { cuenta_id: propinas.id, haber: '1000' }],
    });
    await op(actorDueno, 'revertir_asiento', { asiento_id: abrilCobro.id, fecha: '2026-04-20', motivo: 'Reversa del mismo mes #285' });

    const propinasDe = (columna: { propinas: unknown }) => columna.propinas as {
      cobradas_centavos: string; repartidas_centavos: string; saldo_mes_centavos: string;
      saldo_anterior_centavos: string; saldo_final_centavos: string;
    };
    const trimestre = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-01', '2026-02', '2026-03'] });
    expect(trimestre.meses.map((m) => [m.mes, propinasDe(m)])).toEqual([
      ['2026-01', {
        saldo_anterior_centavos: '8000', cobradas_centavos: '12000', repartidas_centavos: '15000',
        saldo_mes_centavos: '-3000', saldo_final_centavos: '5000',
      }],
      ['2026-02', {
        saldo_anterior_centavos: '5000', cobradas_centavos: '0', repartidas_centavos: '0',
        saldo_mes_centavos: '0', saldo_final_centavos: '5000',
      }],
      ['2026-03', {
        saldo_anterior_centavos: '5000', cobradas_centavos: '3000', repartidas_centavos: '10000',
        saldo_mes_centavos: '-7000', saldo_final_centavos: '-2000',
      }],
    ]);
    // Criterio 4: el acumulado toma el saldo inicial del primero y el final del último; no suma saldos.
    expect(propinasDe(trimestre.acumulado!)).toEqual({
      saldo_anterior_centavos: '8000', cobradas_centavos: '15000', repartidas_centavos: '25000',
      saldo_mes_centavos: '-10000', saldo_final_centavos: '-2000',
    });
    for (const columna of [...trimestre.meses, trimestre.acumulado!]) {
      const p = propinasDe(columna);
      expect(BigInt(p.saldo_anterior_centavos) + BigInt(p.cobradas_centavos) - BigInt(p.repartidas_centavos))
        .toBe(BigInt(p.saldo_final_centavos));
    }

    // Criterio 2 y comparación con el Libro mayor: propinas es acreedora, el mayor muestra debe menos haber.
    const soloEnero = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-01'] });
    expect(propinasDe(soloEnero.meses[0])).toEqual(propinasDe(trimestre.meses[0]));
    const mayorEnero = await consultarMayor(actorDueno, libro, propinas.id, '2026-01');
    expect(-BigInt(mayorEnero.saldo_inicial_centavos)).toBe(BigInt(propinasDe(soloEnero.meses[0]).saldo_anterior_centavos));
    expect(-BigInt(mayorEnero.saldo_final_centavos)).toBe(BigInt(propinasDe(soloEnero.meses[0]).saldo_final_centavos));
    expect(-BigInt(mayorEnero.saldo_final_centavos)).toBe(5000n);
    const mayorMarzo = await consultarMayor(actorDueno, libro, propinas.id, '2026-03');
    expect(-BigInt(mayorMarzo.saldo_final_centavos)).toBe(BigInt(propinasDe(trimestre.meses[2]).saldo_final_centavos));
    expect(-BigInt(mayorMarzo.saldo_final_centavos)).toBe(-2000n);

    // Criterio 7: reversa del mismo mes y reversa al mes siguiente, cada una en su fecha.
    const abrilMayo = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-04', '2026-05'] });
    expect(abrilMayo.meses.map((m) => [m.mes, propinasDe(m)])).toEqual([
      ['2026-04', {
        saldo_anterior_centavos: '-2000', cobradas_centavos: '8000', repartidas_centavos: '1000',
        saldo_mes_centavos: '7000', saldo_final_centavos: '5000',
      }],
      ['2026-05', {
        saldo_anterior_centavos: '5000', cobradas_centavos: '0', repartidas_centavos: '7000',
        saldo_mes_centavos: '-7000', saldo_final_centavos: '-2000',
      }],
    ]);

    // Criterio 8: con filtro de sucursal o turno los importes de propinas son los mismos de todo el negocio.
    for (const filtro of [{ sucursal_id: d.centro }, { turno_id: d.manana }, { sucursal_id: d.norte, turno_id: d.tarde }]) {
      const filtrado = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-03'], ...filtro });
      expect(propinasDe(filtrado.meses[0])).toEqual(propinasDe(trimestre.meses[2]));
    }

    // Criterio 10: un período sin movimientos (febrero) o futuro (junio) muestra el saldo que venía.
    const futuro = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-06'] });
    expect(propinasDe(futuro.meses[0])).toEqual({
      saldo_anterior_centavos: '-2000', cobradas_centavos: '0', repartidas_centavos: '0',
      saldo_mes_centavos: '0', saldo_final_centavos: '-2000',
    });

    // La API devuelve los mismos campos nuevos por mes y en el acumulado.
    const api = await conEstado(estadoApi(solicitud(dueno.token, `/libros/${libro}/estado-resultados?meses=2026-01,2026-02`), contexto(libro)), 200);
    expect(propinasDe((api as { meses: { propinas: unknown }[] }).meses[1])).toMatchObject({
      saldo_anterior_centavos: '5000', saldo_final_centavos: '5000',
    });
    expect(propinasDe((api as { acumulado: { propinas: unknown } }).acumulado)).toMatchObject({
      saldo_anterior_centavos: '8000', saldo_final_centavos: '5000',
    });

    // Meses seguidos por MCP: el acumulado de propinas coincide con el motor.
    const cred = await crearCredencialAsistente(actorDueno, randomUUID(), {
      sujeto_id: sujeto, nombre: 'Asistente propinas #285', dias: 7, segundo_factor: dueno.segundoFactor(),
    });
    if (!('token' in cred)) throw new Error('Se esperaba el token MCP.');
    const cuerpoMcp = await (await mcp(new Request('http://127.0.0.1:3000/api/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${cred.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'consultar_estado_resultados', arguments: { datos: { libro_id: libro, meses: ['2026-01', '2026-02', '2026-03'] } },
      } }),
    }))).json();
    expect(cuerpoMcp.result.isError).not.toBe(true);
    expect(propinasDe(cuerpoMcp.result.structuredContent.acumulado)).toEqual({
      saldo_anterior_centavos: '8000', cobradas_centavos: '15000', repartidas_centavos: '25000',
      saldo_mes_centavos: '-10000', saldo_final_centavos: '-2000',
    });
  });

  test('la venta tiene una sola celda, sin sucursales o con una sola, y siempre es propia', async () => {
    const sinLocales = await crearLibro();
    const turno = (libro: string, nombre: string, desde: number) => op<{ id: string }>(actorDueno, 'crear_turno', {
      libro_id: libro, nombre, hora_desde: desde, hora_hasta: desde + 6,
    });
    const manana = await turno(sinLocales.libro, 'Mañana', 8);
    const tarde = await turno(sinLocales.libro, 'Tarde', 14);
    await mov(sinLocales.libro, sinLocales.cuentas, '2026-11-02', '4.1.01', '30000000', { sucursal_id: null, turno_id: manana.id });
    await mov(sinLocales.libro, sinLocales.cuentas, '2026-11-03', '4.1.01', '10000000', { sucursal_id: null, turno_id: tarde.id });
    await mov(sinLocales.libro, sinLocales.cuentas, '2026-11-04', '5.3.11', '4000000');
    expect((await columna(sinLocales.libro, '2026-11')).avisos_codigos).not.toContain('reparto_partes_iguales');
    const deTurno = async (turno_id: string) => (await columna(sinLocales.libro, '2026-11', { turno_id })).subtotales.F;
    expect(await deTurno(manana.id)).toMatchObject({ propio_centavos: '30000000', repartido_centavos: '-3000000' });
    expect(await deTurno(tarde.id)).toMatchObject({ propio_centavos: '10000000', repartido_centavos: '-1000000' });

    // Venta sin turno en un libro sin sucursales: va a «sin turno», como propia.
    await mov(sinLocales.libro, sinLocales.cuentas, '2026-10-02', '4.1.01', '5000000');
    expect((await columna(sinLocales.libro, '2026-10', { turno_id: 'sin_turno' })).subtotales.F)
      .toMatchObject({ propio_centavos: '5000000', repartido_centavos: '0' });
    expect((await columna(sinLocales.libro, '2026-10', { turno_id: manana.id })).resultado_centavos).toBe('0');

    const unLocal = await crearLibro();
    const centro = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: unLocal.libro, nombre: 'Centro' });
    const unTurno = await turno(unLocal.libro, 'Mañana', 8);
    await mov(unLocal.libro, unLocal.cuentas, '2026-11-02', '4.1.01', '6000000', { sucursal_id: centro.id, turno_id: unTurno.id });
    await mov(unLocal.libro, unLocal.cuentas, '2026-11-03', '4.1.01', '4000000');
    const enCentro = { sucursal_id: centro.id };
    expect((await columna(unLocal.libro, '2026-11', { ...enCentro, turno_id: unTurno.id })).subtotales.A)
      .toMatchObject({ propio_centavos: '6000000', repartido_centavos: '0' });
    expect((await columna(unLocal.libro, '2026-11', { ...enCentro, turno_id: 'sin_turno' })).subtotales.A)
      .toMatchObject({ propio_centavos: '4000000', repartido_centavos: '0' });
    expect((await columna(unLocal.libro, '2026-11', enCentro)).subtotales.A)
      .toMatchObject({ propio_centavos: '10000000', repartido_centavos: '0' });
  });

  test('una celda con ventas netas negativas no recibe reparto y nada se pierde', async () => {
    const { libro, cuentas } = await crearLibro();
    const d = await crearDimensiones(libro);
    await mov(libro, cuentas, '2026-11-02', '4.1.01', '10000000', { sucursal_id: d.centro, turno_id: d.manana });
    await mov(libro, cuentas, '2026-11-03', '4.1.03', '2000000', { sucursal_id: d.norte, turno_id: d.tarde });
    await mov(libro, cuentas, '2026-11-04', '5.3.11', '1000000');
    expect((await columna(libro, '2026-11')).resultado_centavos).toBe('7000000');
    expect((await columna(libro, '2026-11', { sucursal_id: d.centro })).resultado_centavos).toBe('9000000');
    const norte = await columna(libro, '2026-11', { sucursal_id: d.norte });
    expect(norte.subtotales.F).toMatchObject({ propio_centavos: '-2000000', repartido_centavos: '0' });
  });

  test('naturaleza cruzada: Inicio, Resultado y estado de resultados dan lo mismo', async () => {
    const { libro, cuentas } = await crearLibro();
    await cuentaCruzada(libro, cuentas, '5.3', '5.3.98', 'administrativos');
    await cuentaCruzada(libro, cuentas, '4.1', '4.1.98', null);
    const caja = cuentas['1.1.01.01'];
    await mov(libro, cuentas, '2026-11-02', '4.1.01', '8500000');
    await mov(libro, cuentas, '2026-11-03', '5.3.11', '1000000');
    await asiento(libro, '2026-11-04', [{ cuenta_id: cuentas['5.3.98'], debe: '500000' }, { cuenta_id: caja, haber: '500000' }]);
    const comparar = async (ingresos: string, egresos: string, resultado: string) => {
      const esperado = { total_ingresos_centavos: ingresos, total_egresos_centavos: egresos, resultado_centavos: resultado };
      const inicio = (await consultarInicioNegocio(actorDueno, libro, '2026-11')).resultado;
      const col = await columna(libro, '2026-11');
      expect(inicio).toMatchObject(esperado);
      expect(await consultarResultadoMes(actorDueno, libro, '2026-11')).toMatchObject(esperado);
      expect(col.resultado_centavos).toBe(resultado);
      expect(inicio.margen_decimas).toBe(col.margen_decimas);
      return col;
    };
    await comparar('8500000', '1500000', '7000000');

    // Un ingreso deudor sin renglón, al debe, resta; 4.1.03 (descuentos) sigue restando igual que siempre.
    await asiento(libro, '2026-11-05', [{ cuenta_id: cuentas['4.1.98'], debe: '300000' }, { cuenta_id: caja, haber: '300000' }]);
    await mov(libro, cuentas, '2026-11-06', '4.1.03', '200000');
    const col = await comparar('8000000', '1500000', '6500000');
    expect(col.renglones.find((r) => r.codigo === 'sin_renglon')).toMatchObject({ total_centavos: '-300000' });
    expect(col.renglones.find((r) => r.codigo === 'descuentos_apps')).toMatchObject({ total_centavos: '-200000' });
    expect(col.ingresos_netos_centavos).toBe('8300000');
  });

  test('mes cerrado sin foto, o con dimensiones que la foto no tiene, avisa; sin sucursales ni turnos no', async () => {
    const { libro, cuentas } = await crearLibro();
    const d = await crearDimensiones(libro);
    await mov(libro, cuentas, '2026-01-10', '4.1.01', '3000000', { sucursal_id: d.centro, turno_id: d.manana });
    await mov(libro, cuentas, '2026-01-11', '4.1.01', '1000000', { sucursal_id: d.norte, turno_id: d.tarde });
    await cerrarMes(libro, '2026-01');
    const avisosDeCierre = ['cierre_sin_foto', 'movimientos_fuera_del_cierre'];
    const deCierre = async (id: string) => (await columna(id, '2026-01')).avisos.filter((a) => avisosDeCierre.includes(a.codigo));
    expect(await deCierre(libro)).toEqual([]);

    await cambiarFoto(libro, {
      sucursales: [{ id: d.centro, orden: 1, activa: true }],
      turnos: [{ id: d.manana, orden: 1, activa: true }, { id: d.tarde, orden: 2, activa: true }],
    });
    expect(await deCierre(libro)).toMatchObject([{ codigo: 'movimientos_fuera_del_cierre', importe_centavos: '1000000' }]);
    expect(await columna(libro, '2026-01')).toMatchObject({ resultado_centavos: '4000000', sin_repartir_centavos: '1000000' });

    await cambiarFoto(libro, null);
    expect((await deCierre(libro)).map((a) => a.codigo)).toEqual(['cierre_sin_foto']);
    expect(await columna(libro, '2026-01')).toMatchObject({ resultado_centavos: '4000000', sin_repartir_centavos: '4000000' });
    expect((await columna(libro, '2026-01', { sucursal_id: d.centro })).resultado_centavos).toBe('0');

    const simple = await crearLibro();
    await mov(simple.libro, simple.cuentas, '2026-01-10', '4.1.01', '1000000');
    await cerrarMes(simple.libro, '2026-01');
    await cambiarFoto(simple.libro, null);
    expect(await deCierre(simple.libro)).toEqual([]);
  });

  test('catálogo completo de renglones, cuenta sin renglón, reversas, sobrante, un local y avisos de cargas', async () => {
    expect(RENGLONES_RESULTADO.map((r) => r.codigo)).toEqual([
      'ventas_salon', 'ventas_delivery', 'otros_ingresos_op', 'descuentos_apps', 'comisiones_venta', 'impuestos_directos_venta',
      'cmv_mercaderia', 'cmv_descartables', 'cmv_otros', 'personal', 'administrativos', 'comercializacion', 'bancarios',
      'diferencias_caja', 'depreciaciones', 'financieros', 'intereses_ganados', 'impuestos', 'gastos_extraordinarios', 'ingresos_extraordinarios',
    ]);
    expect(new Set(RENGLONES_RESULTADO.map((r) => r.codigo)).size).toBe(20);
    expect(RENGLONES_RESULTADO.map((r) => [r.seccion, r.signo])).toEqual([
      ['Ingresos', 1], ['Ingresos', 1], ['Ingresos', 1], ['Ingresos', -1], ['Ingresos', -1], ['Ingresos', -1],
      ['Costo de ventas', -1], ['Costo de ventas', -1], ['Costo de ventas', -1],
      ['Gastos fijos', -1], ['Gastos fijos', -1], ['Gastos fijos', -1], ['Gastos fijos', -1], ['Gastos fijos', -1],
      ['Amortizaciones', -1],
      ['Financieros e impuestos', -1], ['Financieros e impuestos', 1], ['Financieros e impuestos', -1],
      ['Extraordinarios', -1], ['Extraordinarios', 1],
    ]);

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

    // El bien cargado en una subcuenta de «Bienes de uso», de cualquier nivel, también avisa.
    const conSub = await crearLibro();
    const equipos = await op<{ id: string }>(actorDueno, 'crear_cuenta', { cuenta_id: conSub.cuentas['1.2.01'], nombre: 'Equipos inventados' });
    const hornos = await op<{ id: string }>(actorDueno, 'crear_cuenta', { cuenta_id: equipos.id, nombre: 'Hornos inventados' });
    await asiento(conSub.libro, '2026-11-04', [
      { cuenta_id: hornos.id, debe: '1000000' }, { cuenta_id: conSub.cuentas['1.1.01.01'], haber: '1000000' },
    ]);
    expect((await columna(conSub.libro, '2026-11')).avisos_codigos).toContain('falta_cargar_depreciaciones');
    expect((await columna(conSub.libro, '2026-10')).avisos_codigos).not.toContain('falta_cargar_depreciaciones');
  });

  test('cuenta sin renglón en varias sucursales y turnos: el aviso trae la suma, en orden de código', async () => {
    const { libro, cuentas } = await crearLibro();
    const d = await crearDimensiones(libro);
    // Como en un plan personal: cuentas de resultado sin renglón.
    await conPostgres((bd) => bd`
      update public.cuentas set renglon_resultado = null where libro_id = ${libro} and codigo in ('4.1.02', '5.3.11')`);
    await mov(libro, cuentas, '2026-11-02', '5.3.11', '1000000', { sucursal_id: d.centro, turno_id: d.manana });
    await mov(libro, cuentas, '2026-11-03', '5.3.11', '500000', { sucursal_id: d.norte, turno_id: d.tarde });
    await mov(libro, cuentas, '2026-11-04', '5.3.11', '70000', { sucursal_id: d.norte });
    await asiento(libro, '2026-11-05', [
      { cuenta_id: cuentas['1.1.01.01'], debe: '20000' }, { cuenta_id: cuentas['5.3.11'], haber: '20000' },
    ]);
    await mov(libro, cuentas, '2026-11-06', '4.1.02', '300000', { sucursal_id: d.norte, turno_id: d.manana });
    await mov(libro, cuentas, '2026-11-07', '4.1.02', '40000', { turno_id: d.tarde });

    const col = await columna(libro, '2026-11');
    const aviso = col.avisos.find((a) => a.codigo === 'cuenta_sin_renglon') as unknown as {
      cuentas: { cuenta_id: string; codigo: string; importe_centavos: string }[];
    };
    expect(aviso.cuentas.map((c) => [c.cuenta_id, c.codigo, c.importe_centavos])).toEqual([
      [cuentas['4.1.02'], '4.1.02', '340000'],
      [cuentas['5.3.11'], '5.3.11', '1550000'],
    ]);
    // El renglón resta los egresos; el aviso los muestra en positivo.
    const enRenglon = col.renglones.find((r) => r.codigo === 'sin_renglon')?.cuentas;
    expect(enRenglon?.map((c) => [c.codigo, c.total_centavos])).toEqual([['4.1.02', '340000'], ['5.3.11', '-1550000']]);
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
    const llamarMcp = async (filtro: object) => (await mcp(new Request('http://127.0.0.1:3000/api/mcp', {
      method: 'POST',
      headers: { authorization: `Bearer ${cred.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'consultar_estado_resultados', arguments: { datos: { libro_id: libro, meses: ['2026-11'], ...filtro } },
      } }),
    }))).json();
    const cuerpoMcp = await llamarMcp({ sucursal_id: d.centro });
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

    // Una sucursal o un turno de otro libro da el mismo error que uno que no existe, por REST y por MCP.
    const otro = await crearDimensiones((await crearLibro()).libro);
    for (const [campo, ajeno] of [['sucursal_id', otro.centro], ['turno_id', otro.manana]] as const) {
      const errores = [];
      for (const valor of [ajeno, randomUUID()]) {
        const rest = await conEstado(
          estadoApi(solicitud(dueno.token, `/libros/${libro}/estado-resultados?meses=2026-11&${campo}=${valor}`), contexto(libro)), 404);
        const { result } = await llamarMcp({ [campo]: valor });
        expect(result.isError).toBe(true);
        errores.push(rest.error, result.structuredContent.error);
      }
      expect(errores[0]).toMatch(/^No se encontró (la sucursal|el turno)\.$/);
      expect(errores).toEqual(Array(4).fill(errores[0]));
    }
    const todas = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], sucursal_id: 'todas', turno_id: 'todos' });
    expect(todas.meses[0].resultado_centavos).toBe('5000000');
  });
});

// EERR 7b-1 (#278): aportes, origen de lo común, compras comunes, API/MCP y dos consultas.
// Datos 100% inventados (Café Ejemplo, Centro, Norte, Sur, Mañana, Tarde).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const espia = vi.hoisted(() => ({ consultas: null as { sql: string; parameters: readonly unknown[] }[] | null }));

vi.mock('../../packages/db/src/index', async (original) => {
  const db = await original<typeof import('../../packages/db/src/index')>();
  const comoUsuario: typeof db.comoUsuario = (usuario, operacion) => db.comoUsuario(usuario, async (tx) => {
    type Plugin = Parameters<typeof tx.withPlugin>[0];
    const vistas: Parameters<Plugin['transformQuery']>[0]['node'][] = [];
    const plugin: Plugin = {
      transformQuery: ({ node }) => { vistas.push(node); return node; },
      transformResult: async ({ result }) => result,
    };
    const respuesta = await operacion(espia.consultas ? tx.withPlugin(plugin) as typeof tx : tx);
    for (const nodo of vistas) {
      const compilada = tx.getExecutor().compileQuery(nodo, { queryId: randomUUID() });
      espia.consultas!.push({ sql: compilada.sql, parameters: compilada.parameters });
    }
    return respuesta;
  });
  return { ...db, comoUsuario };
});

import { GET as estadoApi } from '../../apps/web/app/api/v1/libros/[id]/estado-resultados/route';
import { POST as mcp } from '../../apps/web/app/api/mcp/route';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  aprobarCierre, consultarEstadoResultados, crearCredencialAsistente, ejecutarComando, listarAsientos, prepararCierre,
  UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import { conEstado, contexto, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';

vi.setConfig({ testTimeout: 60_000 });
type Comando = Parameters<typeof ejecutarComando>[1];
type Dim = { sucursal_id?: string | null; turno_id?: string | null; comun_confirmado?: boolean; motivo_comun?: string };

let dueno: Sesion;
let actorDueno: UsuarioAutenticado;
const op = <T = Record<string, unknown>>(actor: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) =>
  ejecutarComando(actor, comando, clave, datos) as Promise<T>;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`aportes-dueno-${randomUUID()}@example.com`, true);
  actorDueno = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
}, 60_000);
afterAll(liberarMotor);

async function crearLibro() {
  const { id: sujeto } = await op<{ id: string }>(actorDueno, 'crear_sujeto', {
    nombre: `Café Aportes ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await op(actorDueno, 'cargar_plan_gastronomia', { libro_id: fila.id });
  const cuentas = Object.fromEntries((await conPostgres((bd) => bd<{ codigo: string; id: string }[]>`
    select codigo, id from public.cuentas where libro_id = ${fila.id}`)).map((c) => [c.codigo, c.id])) as Record<string, string>;
  return { sujeto, libro: fila.id, cuentas };
}

async function crearDimensiones(libro: string) {
  const centro = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Centro' });
  const norte = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Norte' });
  const manana = await op<{ id: string }>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14 });
  const tarde = await op<{ id: string }>(actorDueno, 'crear_turno', { libro_id: libro, nombre: 'Tarde', hora_desde: 14, hora_hasta: 22 });
  return { centro: centro.id, norte: norte.id, manana: manana.id, tarde: tarde.id };
}

async function mov(libro: string, cuentas: Record<string, string>, fecha: string, codigo: string, centavos: string, dim?: Dim) {
  const alDebe = codigo.startsWith('5.') || codigo === '4.1.03';
  const caja = cuentas['1.1.01.01'];
  const renglones = alDebe
    ? [{ cuenta_id: cuentas[codigo], debe: centavos, ...dim }, { cuenta_id: caja, haber: centavos }]
    : [{ cuenta_id: caja, debe: centavos }, { cuenta_id: cuentas[codigo], haber: centavos, ...dim }];
  const asiento = await op<{ id: string; numero: number }>(actorDueno, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo: 'Movimiento inventado #278', renglones,
  });
  const [renglon] = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asiento.id} and c.codigo = ${codigo}`);
  if (dim) await op(actorDueno, 'reclasificar_dimension_renglon', { libro_id: libro, renglon_id: renglon.id, ...dim });
  return { asientoId: asiento.id, renglonId: renglon.id };
}

async function columna(libro: string, mes: string, filtro: { sucursal_id?: string; turno_id?: string } = {}) {
  return (await consultarEstadoResultados(actorDueno, libro, { meses: [mes], ...filtro })).meses[0];
}

async function cerrarMes(libro: string, mes: string) {
  const { id } = await prepararCierre(actorDueno, randomUUID(), { libro_id: libro, mes, resultado_control: 'ok' }) as { id: string };
  await aprobarCierre(actorDueno, randomUUID(), id, { segundo_factor: dueno.segundoFactor() });
}

async function capturar<T>(leer: () => Promise<T>) {
  espia.consultas = [];
  try { return { respuesta: await leer(), consultas: espia.consultas }; } finally { espia.consultas = null; }
}

test('C1 y C2: aportes por sucursal y turno, detalle común y compras comunes', async () => {
  const { libro, cuentas } = await crearLibro();
  const d = await crearDimensiones(libro);
  await mov(libro, cuentas, '2026-11-02', '4.1.01', '30000000', { sucursal_id: d.centro, turno_id: d.manana });
  await mov(libro, cuentas, '2026-11-03', '4.1.01', '20000000', { sucursal_id: d.centro, turno_id: d.tarde });
  await mov(libro, cuentas, '2026-11-04', '4.1.01', '10000000', { sucursal_id: d.norte, turno_id: d.manana });
  await mov(libro, cuentas, '2026-11-05', '4.1.01', '10000000', { sucursal_id: d.norte, turno_id: d.tarde });
  await mov(libro, cuentas, '2026-11-06', '5.3.11', '2000000', { turno_id: d.tarde });
  await mov(libro, cuentas, '2026-11-07', '5.1.01', '3000000', { comun_confirmado: true, motivo_comun: 'Compra común inventada' });

  const estado = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
  const col = estado.meses[0];
  expect(col.subtotales.F.total_centavos).toBe('65000000');
  expect(estado.acumulado).toBeUndefined();
  expect(estado.detalle_comun).toBeUndefined();
  expect(estado.compras_comunes).toEqual([{ mes: '2026-11', cantidad: 1, importe_neto_centavos: '3000000' }]);
  expect(estado.aportes).toEqual({
    filas: [
      {
        sucursal_id: d.centro, total_centavos: '46523810', celdas: [
          { sucursal_id: d.centro, turno_id: d.manana, importe_centavos: '28714286' },
          { sucursal_id: d.centro, turno_id: d.tarde, importe_centavos: '17809524' },
        ],
      },
      {
        sucursal_id: d.norte, total_centavos: '18476190', celdas: [
          { sucursal_id: d.norte, turno_id: d.manana, importe_centavos: '9571428' },
          { sucursal_id: d.norte, turno_id: d.tarde, importe_centavos: '8904762' },
        ],
      },
    ],
    columnas: [
      { turno_id: d.manana, total_centavos: '38285714' },
      { turno_id: d.tarde, total_centavos: '26714286' },
    ],
    total_centavos: '65000000',
    sin_repartir_centavos: '0',
  });
  // Cada celda es igual al F que devuelve el motor al filtrar por esa sucursal y ese turno.
  for (const [sucursal, turno, esperado] of [
    [d.centro, d.manana, '28714286'], [d.centro, d.tarde, '17809524'],
    [d.norte, d.manana, '9571428'], [d.norte, d.tarde, '8904762'],
  ] as const) {
    expect((await columna(libro, '2026-11', { sucursal_id: sucursal, turno_id: turno })).subtotales.F.total_centavos).toBe(esperado);
  }
  expect((await consultarEstadoResultados(actorDueno, libro, {
    meses: ['2026-11'], sucursal_id: d.centro, turno_id: d.manana,
  })).aportes).toEqual(estado.aportes);

  const centro = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], sucursal_id: d.centro });
  const detalle = centro.detalle_comun!;
  expect(detalle).toHaveLength(2);
  expect(detalle).toEqual(expect.arrayContaining([
    expect.objectContaining({
      mes: '2026-11', cuenta_id: cuentas['5.1.01'], codigo: '5.1.01', sucursal_id: null, turno_id: null,
      importe_base_centavos: '-3000000', parte_centavos: '-2142857', partes_iguales: false,
    }),
    expect.objectContaining({
      mes: '2026-11', cuenta_id: cuentas['5.3.11'], codigo: '5.3.11', sucursal_id: null, turno_id: d.tarde,
      importe_base_centavos: '-2000000', parte_centavos: '-1333333', partes_iguales: false,
    }),
  ]));
  expect(detalle.reduce((suma, x) => suma + BigInt(x.parte_centavos), 0n).toString())
    .toBe(centro.meses[0].subtotales.F.repartido_centavos);
  expect(centro.aportes).toEqual(estado.aportes);
  expect(centro.compras_comunes).toEqual(estado.compras_comunes);

  const centroManana = await consultarEstadoResultados(actorDueno, libro, {
    meses: ['2026-11'], sucursal_id: d.centro, turno_id: d.manana,
  });
  expect(centroManana.detalle_comun).toHaveLength(1);
  expect(centroManana.detalle_comun![0]).toMatchObject({
    codigo: '5.1.01', importe_base_centavos: '-3000000', parte_centavos: '-1285714', partes_iguales: false,
  });
  expect(centroManana.detalle_comun![0].parte_centavos).toBe(centroManana.meses[0].subtotales.F.repartido_centavos);
});

test('C3 y C4: mes sin ventas y ventas netas no positivas', async () => {
  const sinVentas = await crearLibro();
  const d = await crearDimensiones(sinVentas.libro);
  await mov(sinVentas.libro, sinVentas.cuentas, '2026-03-05', '5.3.01', '9000000');
  const marzo = await consultarEstadoResultados(actorDueno, sinVentas.libro, { meses: ['2026-03'] });
  const colMarzo = marzo.meses[0];
  expect(colMarzo.resultado_centavos).toBe('-9000000');
  expect(colMarzo.avisos_codigos).toEqual(expect.arrayContaining(['mes_sin_ventas', 'reparto_partes_iguales']));
  expect(colMarzo.avisos_codigos).not.toContain('ventas_netas_no_positivas');
  expect(marzo.aportes.filas.map((f) => f.celdas.map((c) => c.importe_centavos)))
    .toEqual(Array(2).fill(['-2250000', '-2250000']));
  expect(marzo.aportes.columnas.map((c) => c.total_centavos)).toEqual(['-4500000', '-4500000']);
  expect(marzo.aportes.total_centavos).toBe('-9000000');
  const marzoCentro = await consultarEstadoResultados(actorDueno, sinVentas.libro, {
    meses: ['2026-03'], sucursal_id: d.centro,
  });
  expect(marzoCentro.detalle_comun).toEqual([
    expect.objectContaining({ importe_base_centavos: '-9000000', parte_centavos: '-4500000', partes_iguales: true }),
  ]);
  expect(marzoCentro.detalle_comun![0].parte_centavos).toBe(marzoCentro.meses[0].subtotales.F.repartido_centavos);

  const netas = await crearLibro();
  await crearDimensiones(netas.libro);
  await mov(netas.libro, netas.cuentas, '2026-04-02', '4.1.01', '5000000');
  await mov(netas.libro, netas.cuentas, '2026-04-03', '4.1.03', '8000000');
  await mov(netas.libro, netas.cuentas, '2026-04-04', '5.3.11', '1000000');
  const abril = await consultarEstadoResultados(actorDueno, netas.libro, { meses: ['2026-04'] });
  const colAbril = abril.meses[0];
  expect(colAbril.ingresos_netos_centavos).toBe('-3000000');
  expect(colAbril.resultado_centavos).toBe('-4000000');
  expect(colAbril.avisos_codigos).toEqual(expect.arrayContaining(['ventas_netas_no_positivas', 'reparto_partes_iguales']));
  expect(colAbril.avisos_codigos).not.toContain('mes_sin_ventas');
  expect(colAbril.avisos.find((a) => a.codigo === 'ventas_netas_no_positivas')!.mensaje)
    .toBe('Las ventas netas del mes no son positivas (descuentos, devoluciones o anulaciones).');
  expect(abril.aportes.filas.flatMap((f) => f.celdas.map((c) => c.importe_centavos)))
    .toEqual(Array(2).fill(['-1000000', '-1000000', '0']).flat());
  expect(abril.aportes.total_centavos).toBe('-4000000');
});

test('C5: ventas sin turno, aportes con columna Sin turno y detalle con filtro', async () => {
  const { libro, cuentas } = await crearLibro();
  const d = await crearDimensiones(libro);
  await mov(libro, cuentas, '2026-11-02', '4.1.01', '6000000', { sucursal_id: d.norte, turno_id: d.manana });
  await mov(libro, cuentas, '2026-11-03', '4.1.01', '4000000', { sucursal_id: d.norte, turno_id: d.tarde });
  await mov(libro, cuentas, '2026-11-04', '4.1.01', '10000000', { sucursal_id: d.norte, turno_id: null });
  await mov(libro, cuentas, '2026-11-05', '5.3.11', '2000000', { sucursal_id: d.norte, turno_id: null });

  const estado = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
  expect(estado.aportes.filas).toEqual([
    { sucursal_id: d.centro, total_centavos: '0', celdas: [
      { sucursal_id: d.centro, turno_id: d.manana, importe_centavos: '0' },
      { sucursal_id: d.centro, turno_id: d.tarde, importe_centavos: '0' },
      { sucursal_id: d.centro, turno_id: null, importe_centavos: '0' },
    ] },
    { sucursal_id: d.norte, total_centavos: '18000000', celdas: [
      { sucursal_id: d.norte, turno_id: d.manana, importe_centavos: '5400000' },
      { sucursal_id: d.norte, turno_id: d.tarde, importe_centavos: '3600000' },
      { sucursal_id: d.norte, turno_id: null, importe_centavos: '9000000' },
    ] },
  ]);
  expect(estado.aportes.columnas).toEqual([
    { turno_id: d.manana, total_centavos: '5400000' },
    { turno_id: d.tarde, total_centavos: '3600000' },
    { turno_id: null, total_centavos: '9000000' },
  ]);
  await op(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: d.tarde, activa: false });
  const conTardeInactiva = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
  expect(conTardeInactiva.meses[0].turnos_usados.map((t) => t.nombre)).toEqual(['Mañana']);
  expect(conTardeInactiva.aportes.columnas.map((c) => c.turno_id)).toEqual([d.manana, d.tarde, null]);
  await op(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: d.tarde, activa: true });
  expect(estado.meses[0].avisos_codigos).toContain('ventas_sin_turno');
  const sinTurno = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], turno_id: 'sin_turno' });
  expect(sinTurno.meses[0].subtotales.F.total_centavos).toBe('9000000');
  expect(sinTurno.detalle_comun).toEqual([
    expect.objectContaining({
      codigo: '5.3.11', sucursal_id: d.norte, turno_id: null,
      importe_base_centavos: '-2000000', parte_centavos: '-1000000', partes_iguales: false,
    }),
  ]);
  expect(sinTurno.detalle_comun![0].parte_centavos).toBe(sinTurno.meses[0].subtotales.F.repartido_centavos);
  expect(sinTurno.aportes).toEqual(estado.aportes);
});

test('Sin turno con utilidad cero y solo sucursales sin movimientos', async () => {
  const cero = await crearLibro();
  const d = await crearDimensiones(cero.libro);
  await mov(cero.libro, cero.cuentas, '2026-11-02', '4.1.01', '10000000', { sucursal_id: d.centro, turno_id: null });
  await mov(cero.libro, cero.cuentas, '2026-11-03', '5.3.11', '10000000', { sucursal_id: d.centro, turno_id: null });
  const estadoCero = await consultarEstadoResultados(actorDueno, cero.libro, { meses: ['2026-11'] });
  expect(estadoCero.meses[0].avisos_codigos).toContain('ventas_sin_turno');
  expect(estadoCero.aportes.columnas).toEqual([
    { turno_id: d.manana, total_centavos: '0' },
    { turno_id: d.tarde, total_centavos: '0' },
    { turno_id: null, total_centavos: '0' },
  ]);
  expect(estadoCero.aportes.filas.find((f) => f.sucursal_id === d.centro)!.celdas)
    .toContainEqual({ sucursal_id: d.centro, turno_id: null, importe_centavos: '0' });

  const soloSucursales = await crearLibro();
  const centro = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: soloSucursales.libro, nombre: 'Centro' });
  const norte = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: soloSucursales.libro, nombre: 'Norte' });
  const vacio = await consultarEstadoResultados(actorDueno, soloSucursales.libro, { meses: ['2026-11'] });
  expect(vacio.aportes.columnas).toEqual([{ turno_id: null, total_centavos: '0' }]);
  expect(vacio.aportes.filas).toEqual([
    { sucursal_id: centro.id, total_centavos: '0', celdas: [{ sucursal_id: centro.id, turno_id: null, importe_centavos: '0' }] },
    { sucursal_id: norte.id, total_centavos: '0', celdas: [{ sucursal_id: norte.id, turno_id: null, importe_centavos: '0' }] },
  ]);
});

test('sin_repartir distinto de cero en un mes y en un rango', async () => {
  const { libro, cuentas } = await crearLibro();
  await mov(libro, cuentas, '2026-11-02', '4.1.01', '3000000');
  await mov(libro, cuentas, '2026-11-03', '5.3.11', '1000000');
  await mov(libro, cuentas, '2026-12-02', '4.1.01', '2000000');
  const nov = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
  expect(nov.aportes).toMatchObject({ filas: [], columnas: [], total_centavos: '0', sin_repartir_centavos: '2000000' });
  expect(BigInt(nov.aportes.total_centavos) + BigInt(nov.aportes.sin_repartir_centavos))
    .toBe(BigInt(nov.meses[0].subtotales.F.total_centavos));
  const rango = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11', '2026-12'] });
  const f = rango.meses.reduce((suma, m) => suma + BigInt(m.subtotales.F.total_centavos), 0n);
  expect(rango.aportes.sin_repartir_centavos).toBe('4000000');
  expect(BigInt(rango.aportes.total_centavos) + BigInt(rango.aportes.sin_repartir_centavos)).toBe(f);
});

test('compra común con reversa en otro mes suma por mes y en el rango', async () => {
  const { libro, cuentas } = await crearLibro();
  await crearDimensiones(libro);
  const compra = await mov(libro, cuentas, '2026-11-04', '5.1.01', '3000000', {
    comun_confirmado: true, motivo_comun: 'Compra común con reversa en diciembre',
  });
  await op(actorDueno, 'revertir_asiento', {
    asiento_id: compra.asientoId, fecha: '2026-12-05', motivo: 'Reversa en diciembre',
  });
  const nov = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
  expect(nov.compras_comunes).toEqual([{ mes: '2026-11', cantidad: 1, importe_neto_centavos: '3000000' }]);
  const dic = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-12'] });
  expect(dic.compras_comunes).toEqual([{ mes: '2026-12', cantidad: 1, importe_neto_centavos: '-3000000' }]);
  const rango = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11', '2026-12'] });
  expect(rango.compras_comunes).toEqual([
    { mes: '2026-11', cantidad: 1, importe_neto_centavos: '3000000' },
    { mes: '2026-12', cantidad: 1, importe_neto_centavos: '-3000000' },
  ]);
});

test('un asiento con dos renglones comunes cuenta una compra y suma los dos importes', async () => {
  const { libro, cuentas } = await crearLibro();
  await crearDimensiones(libro);
  const asiento = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: libro, fecha: '2026-11-05', tipo: 'manual', motivo: 'Compra común de dos renglones',
    renglones: [
      { cuenta_id: cuentas['5.1.01'], debe: '100000' },
      { cuenta_id: cuentas['5.1.01'], debe: '200000' },
      { cuenta_id: cuentas['1.1.01.01'], haber: '300000' },
    ],
  });
  const renglones = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asiento.id} and c.codigo = '5.1.01' order by r.orden`);
  for (const r of renglones) {
    await op(actorDueno, 'reclasificar_dimension_renglon', {
      libro_id: libro, renglon_id: r.id, comun_confirmado: true, motivo_comun: 'Compra común de dos renglones',
    });
  }
  const estado = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
  expect(estado.compras_comunes).toEqual([{ mes: '2026-11', cantidad: 1, importe_neto_centavos: '300000' }]);
});

test('mes cerrado sin foto deja aportes vacío y todo en sin repartir', async () => {
  const { libro, cuentas } = await crearLibro();
  await op(actorDueno, 'fijar_fecha_arranque', {
    libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
  });
  const d = await crearDimensiones(libro);
  await mov(libro, cuentas, '2026-11-02', '4.1.01', '10000000', { sucursal_id: d.centro, turno_id: d.manana });
  await cerrarMes(libro, '2026-11');
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.periodos set dimensiones_cierre = null where libro_id = ${libro}::uuid and mes = '2026-11-01'::date`;
  }));
  const nov = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
  expect(nov.aportes).toEqual({
    filas: [], columnas: [], total_centavos: '0', sin_repartir_centavos: '10000000',
  });
  expect(nov.meses[0].sucursales_usadas).toEqual([]);
  expect(nov.meses[0].turnos_usados).toEqual([]);
  expect(BigInt(nov.aportes.total_centavos) + BigInt(nov.aportes.sin_repartir_centavos))
    .toBe(BigInt(nov.meses[0].subtotales.F.total_centavos));
});

test('detalle_comun une las compras del mismo mes, cuenta, alcance y partes iguales', async () => {
  const { libro, cuentas } = await crearLibro();
  const d = await crearDimensiones(libro);
  await mov(libro, cuentas, '2026-11-02', '4.1.01', '10000000', { sucursal_id: d.centro, turno_id: d.manana });
  await mov(libro, cuentas, '2026-11-03', '4.1.01', '10000000', { sucursal_id: d.norte, turno_id: d.manana });
  await mov(libro, cuentas, '2026-11-04', '5.1.01', '3000000', { comun_confirmado: true, motivo_comun: 'Compra común agrupada' });
  await mov(libro, cuentas, '2026-11-05', '5.1.01', '1000000');
  const centro = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], sucursal_id: d.centro });
  expect(centro.detalle_comun).toEqual([
    expect.objectContaining({
      mes: '2026-11', cuenta_id: cuentas['5.1.01'], codigo: '5.1.01', sucursal_id: null, turno_id: null,
      importe_base_centavos: '-4000000', parte_centavos: '-2000000', partes_iguales: false,
    }),
  ]);
  expect(centro.detalle_comun![0].parte_centavos).toBe(centro.meses[0].subtotales.F.repartido_centavos);
});

test('C6: compra común y su reversa del mismo mes no suman; el Libro diario sí muestra el par', async () => {
  const { libro, cuentas } = await crearLibro();
  await crearDimensiones(libro);
  const compra = await mov(libro, cuentas, '2026-05-04', '5.1.01', '500000', {
    comun_confirmado: true, motivo_comun: 'Compra común con reversa inventada',
  });
  const reversa = await op<{ id: string }>(actorDueno, 'revertir_asiento', {
    asiento_id: compra.asientoId, fecha: '2026-05-10', motivo: 'Reversa de la compra común',
  });
  const estado = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-05'] });
  expect(estado.compras_comunes).toEqual([{ mes: '2026-05', cantidad: 0, importe_neto_centavos: '0' }]);
  expect(estado.aportes.total_centavos).toBe('0');
  expect(estado.aportes.sin_repartir_centavos).toBe('0');
  const conComun = await listarAsientos(actorDueno, libro, {
    desde: '2026-05-01', hasta: '2026-05-31', comun_confirmado: true,
  });
  expect(conComun.map((a) => a.id).sort()).toEqual([compra.asientoId, reversa.id].sort());
});

test('C7: mes cerrado con su foto; el rango suma cada mes y no cambia al agregar o desactivar locales', async () => {
  const { libro, cuentas } = await crearLibro();
  await op(actorDueno, 'fijar_fecha_arranque', {
    libro_id: libro, fecha_arranque: '2026-11-01', confirma_condicion_desde_arranque: true,
  });
  const d = await crearDimensiones(libro);
  await mov(libro, cuentas, '2026-11-02', '4.1.01', '10000000', { sucursal_id: d.centro, turno_id: d.manana });
  await mov(libro, cuentas, '2026-11-03', '5.1.01', '1000000', { comun_confirmado: true, motivo_comun: 'Compra común de noviembre' });
  await cerrarMes(libro, '2026-11');
  const novAntes = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
  expect(novAntes.meses[0].sucursales_usadas.map((s) => s.nombre)).toEqual(['Centro', 'Norte']);
  expect(novAntes.meses[0].turnos_usados.map((t) => t.nombre)).toEqual(['Mañana', 'Tarde']);

  const sur = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Sur' });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: libro, sucursal_id: d.norte, activa: false });
  await op(actorDueno, 'actualizar_turno', { libro_id: libro, turno_id: d.tarde, activa: false });
  await mov(libro, cuentas, '2026-12-02', '4.1.01', '5000000', { sucursal_id: sur.id, turno_id: d.manana });

  const novDespues = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'] });
  expect(novDespues.aportes).toEqual(novAntes.aportes);
  expect(novDespues.meses[0].resultado_centavos).toBe(novAntes.meses[0].resultado_centavos);
  expect(novDespues.meses[0].sucursales_usadas.map((s) => s.nombre)).toEqual(['Centro', 'Norte']);
  expect(novDespues.meses[0].sucursales_usadas.map((s) => s.id)).not.toContain(sur.id);
  expect(novDespues.meses[0].turnos_usados.map((t) => t.nombre)).toEqual(['Mañana', 'Tarde']);
  expect(novDespues.compras_comunes).toEqual(novAntes.compras_comunes);

  const dic = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-12'] });
  expect(dic.meses[0].sucursales_usadas.map((s) => s.nombre)).toEqual(['Centro', 'Sur']);
  expect(dic.meses[0].turnos_usados.map((t) => t.nombre)).toEqual(['Mañana']);
  expect(dic.aportes.filas.map((f) => f.sucursal_id)).toEqual([d.centro, sur.id]);

  const rango = await consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11', '2026-12'] });
  expect(rango.meses.map((m) => m.mes)).toEqual(['2026-11', '2026-12']);
  expect(rango.aportes.filas.map((f) => f.sucursal_id)).toEqual([d.centro, d.norte, sur.id]);
  expect(rango.compras_comunes).toEqual([
    { mes: '2026-11', cantidad: 1, importe_neto_centavos: '1000000' },
    { mes: '2026-12', cantidad: 0, importe_neto_centavos: '0' },
  ]);
  const esperado = BigInt(novDespues.meses[0].resultado_centavos) + BigInt(dic.meses[0].resultado_centavos);
  expect(BigInt(rango.aportes.total_centavos) + BigInt(rango.aportes.sin_repartir_centavos)).toBe(esperado);
  expect(rango.acumulado!.resultado_centavos).toBe(esperado.toString());
});

test('solo sucursales, solo turnos y un único local mantienen las sumas y las dimensiones usadas', async () => {
  // Solo sucursales: dos locales, sin turnos.
  const soloSucursales = await crearLibro();
  const centro = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: soloSucursales.libro, nombre: 'Centro' });
  const norte = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: soloSucursales.libro, nombre: 'Norte' });
  await mov(soloSucursales.libro, soloSucursales.cuentas, '2026-11-02', '4.1.01', '6000000', { sucursal_id: centro.id });
  await mov(soloSucursales.libro, soloSucursales.cuentas, '2026-11-03', '4.1.01', '4000000', { sucursal_id: norte.id });
  await mov(soloSucursales.libro, soloSucursales.cuentas, '2026-11-04', '5.3.11', '1000000', { sucursal_id: centro.id });
  const estadoSuc = await consultarEstadoResultados(actorDueno, soloSucursales.libro, { meses: ['2026-11'] });
  expect(estadoSuc.meses[0].sucursales_usadas.map((s) => s.nombre)).toEqual(['Centro', 'Norte']);
  await op(actorDueno, 'actualizar_sucursal', { libro_id: soloSucursales.libro, sucursal_id: norte.id, activa: false });
  const conNorteInactiva = await consultarEstadoResultados(actorDueno, soloSucursales.libro, { meses: ['2026-11'] });
  expect(conNorteInactiva.meses[0].sucursales_usadas.map((s) => s.nombre)).toEqual(['Centro']);
  expect(conNorteInactiva.aportes.filas.map((f) => f.sucursal_id)).toEqual([centro.id, norte.id]);
  expect(conNorteInactiva.aportes.filas[1].total_centavos).toBe('4000000');
  expect(estadoSuc.meses[0].turnos_usados).toEqual([]);
  expect(estadoSuc.aportes.filas).toEqual([
    { sucursal_id: centro.id, total_centavos: '5000000', celdas: [
      { sucursal_id: centro.id, turno_id: null, importe_centavos: '5000000' },
    ] },
    { sucursal_id: norte.id, total_centavos: '4000000', celdas: [
      { sucursal_id: norte.id, turno_id: null, importe_centavos: '4000000' },
    ] },
  ]);
  expect(estadoSuc.aportes.columnas).toEqual([{ turno_id: null, total_centavos: '9000000' }]);
  expect(BigInt(estadoSuc.aportes.total_centavos) + BigInt(estadoSuc.aportes.sin_repartir_centavos))
    .toBe(BigInt(estadoSuc.meses[0].subtotales.F.total_centavos));
  expect((await consultarEstadoResultados(actorDueno, soloSucursales.libro, {
    meses: ['2026-11'], sucursal_id: centro.id,
  })).meses[0].subtotales.F.total_centavos).toBe('5000000');

  // Solo turnos: sin locales, dos turnos.
  const soloTurnos = await crearLibro();
  const manana = await op<{ id: string }>(actorDueno, 'crear_turno', {
    libro_id: soloTurnos.libro, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14,
  });
  const tarde = await op<{ id: string }>(actorDueno, 'crear_turno', {
    libro_id: soloTurnos.libro, nombre: 'Tarde', hora_desde: 14, hora_hasta: 22,
  });
  await mov(soloTurnos.libro, soloTurnos.cuentas, '2026-11-02', '4.1.01', '6000000', { turno_id: manana.id });
  await mov(soloTurnos.libro, soloTurnos.cuentas, '2026-11-03', '4.1.01', '4000000', { turno_id: tarde.id });
  await mov(soloTurnos.libro, soloTurnos.cuentas, '2026-11-04', '5.3.11', '1000000');
  const estadoTurnos = await consultarEstadoResultados(actorDueno, soloTurnos.libro, { meses: ['2026-11'] });
  expect(estadoTurnos.meses[0].sucursales_usadas).toEqual([]);
  expect(estadoTurnos.meses[0].turnos_usados.map((t) => t.nombre)).toEqual(['Mañana', 'Tarde']);
  expect(estadoTurnos.aportes.filas).toEqual([
    { sucursal_id: null, total_centavos: '9000000', celdas: [
      { sucursal_id: null, turno_id: manana.id, importe_centavos: '5400000' },
      { sucursal_id: null, turno_id: tarde.id, importe_centavos: '3600000' },
    ] },
  ]);
  expect(estadoTurnos.aportes.columnas).toEqual([
    { turno_id: manana.id, total_centavos: '5400000' },
    { turno_id: tarde.id, total_centavos: '3600000' },
  ]);
  expect((await consultarEstadoResultados(actorDueno, soloTurnos.libro, {
    meses: ['2026-11'], turno_id: manana.id,
  })).meses[0].subtotales.F.total_centavos).toBe('5400000');

  // Un único local con un turno: todo queda en una celda y la suma cierra.
  const unico = await crearLibro();
  const unicoLocal = await op<{ id: string }>(actorDueno, 'crear_sucursal', { libro_id: unico.libro, nombre: 'Centro' });
  const unicoTurno = await op<{ id: string }>(actorDueno, 'crear_turno', {
    libro_id: unico.libro, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14,
  });
  await mov(unico.libro, unico.cuentas, '2026-11-02', '4.1.01', '6000000', { sucursal_id: unicoLocal.id, turno_id: unicoTurno.id });
  await mov(unico.libro, unico.cuentas, '2026-11-03', '5.1.01', '1000000', { comun_confirmado: true, motivo_comun: 'Compra común de un local' });
  const estadoUnico = await consultarEstadoResultados(actorDueno, unico.libro, { meses: ['2026-11'] });
  expect(estadoUnico.meses[0].sucursales_usadas.map((s) => s.nombre)).toEqual(['Centro']);
  expect(estadoUnico.meses[0].turnos_usados.map((t) => t.nombre)).toEqual(['Mañana']);
  expect(estadoUnico.aportes.filas).toEqual([
    { sucursal_id: unicoLocal.id, total_centavos: '5000000', celdas: [
      { sucursal_id: unicoLocal.id, turno_id: unicoTurno.id, importe_centavos: '5000000' },
    ] },
  ]);
  expect(BigInt(estadoUnico.aportes.total_centavos) + BigInt(estadoUnico.aportes.sin_repartir_centavos))
    .toBe(BigInt(estadoUnico.meses[0].subtotales.F.total_centavos));
  expect(estadoUnico.compras_comunes).toEqual([{ mes: '2026-11', cantidad: 1, importe_neto_centavos: '1000000' }]);
  const conFiltro = await consultarEstadoResultados(actorDueno, unico.libro, {
    meses: ['2026-11'], sucursal_id: unicoLocal.id, turno_id: unicoTurno.id,
  });
  expect(conFiltro.meses[0].subtotales.F.total_centavos).toBe('5000000');
  expect(conFiltro.detalle_comun).toEqual(expect.arrayContaining([
    expect.objectContaining({ codigo: '5.1.01', parte_centavos: '-1000000', partes_iguales: false }),
  ]));
  expect(conFiltro.detalle_comun!.reduce((suma, x) => suma + BigInt(x.parte_centavos), 0n).toString())
    .toBe(conFiltro.meses[0].subtotales.F.repartido_centavos);
});

test('dos consultas SQL con uno o doce meses; API REST y MCP devuelven lo mismo', async () => {
  const { sujeto, libro, cuentas } = await crearLibro();
  const d = await crearDimensiones(libro);
  await mov(libro, cuentas, '2026-11-02', '4.1.01', '7000000', { sucursal_id: d.centro, turno_id: d.manana });
  await mov(libro, cuentas, '2026-11-03', '5.1.01', '400000', { comun_confirmado: true, motivo_comun: 'Compra común de API' });
  for (const [meses, n] of [[['2026-11'], 1], [Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`), 12]] as const) {
    const { consultas, respuesta } = await capturar(() => consultarEstadoResultados(actorDueno, libro, { meses }));
    expect(consultas).toHaveLength(2);
    expect(respuesta.meses).toHaveLength(n);
  }

  const filtrado = { meses: ['2026-11'], sucursal_id: d.centro, turno_id: d.manana };
  const motor = await consultarEstadoResultados(actorDueno, libro, filtrado);
  expect(motor.detalle_comun).toHaveLength(1);
  expect(motor.compras_comunes).toEqual([{ mes: '2026-11', cantidad: 1, importe_neto_centavos: '400000' }]);
  const api = await conEstado(estadoApi(solicitud(dueno.token,
    `/libros/${libro}/estado-resultados?meses=2026-11&sucursal_id=${d.centro}&turno_id=${d.manana}`), contexto(libro)), 200);
  expect(api).toEqual(motor);

  const cred = await crearCredencialAsistente(actorDueno, randomUUID(), {
    sujeto_id: sujeto, nombre: 'Asistente Aportes', dias: 7, segundo_factor: dueno.segundoFactor(),
  });
  if (!('token' in cred)) throw new Error('Se esperaba el token MCP.');
  const respuestaMcp = await mcp(new Request('http://127.0.0.1:3000/api/mcp', {
    method: 'POST',
    headers: { authorization: `Bearer ${cred.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'consultar_estado_resultados', arguments: { datos: { libro_id: libro, ...filtrado } },
    } }),
  }));
  const cuerpo = await respuestaMcp.json();
  expect(cuerpo.result, `${respuestaMcp.status} ${JSON.stringify(cuerpo)}`).toBeDefined();
  expect(cuerpo.result.isError).not.toBe(true);
  expect(cuerpo.result.structuredContent).toEqual(motor);

  const otro = await crearLibro();
  const ajeno = await crearDimensiones(otro.libro);
  await expect(consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], sucursal_id: ajeno.centro }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(consultarEstadoResultados(actorDueno, libro, { meses: ['2026-11'], turno_id: ajeno.manana }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  await conEstado(estadoApi(solicitud(dueno.token,
    `/libros/${libro}/estado-resultados?meses=2026-11&sucursal_id=${ajeno.centro}`), contexto(libro)), 404);
});

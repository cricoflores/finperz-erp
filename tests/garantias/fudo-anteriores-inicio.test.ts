// #331 · Fudo: las filas anteriores al inicio del libro se saltean y se avisan, aparte del mes cerrado.
// Todos los datos son inventados (Café Ejemplo, el libro arranca el 01/11/2026).
import { createHash, randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as cargarPlan } from '../../apps/web/app/api/v1/libros/[id]/cuentas/route';
import { POST as importarFudoRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion,
} from './entorno';

type Formato = 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja';
/** [id, día DD/MM/AAAA, importe]; en caja, un importe negativo es un egreso. */
type Fila = [string, string, string];

const MOTIVO = 'Anterior al inicio del libro (01/11/2026)';
const AVISO_TODO = 'Todas las filas del archivo son anteriores al inicio del libro (01/11/2026): quedan cubiertas por los saldos de apertura. No se creó ninguna propuesta.';
let dueno: Sesion;
let lector: Sesion;

async function crearLibro() {
  const { id: sujetoId } = await conEstado(crearSujeto(solicitud(dueno.token, '/sujetos', 'POST', {
    nombre: `Café Ejemplo 331 ${randomUUID().slice(0, 8)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'A de prueba', desde: '2026-11-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(dueno.token, `/sujetos/${sujetoId}`), contexto(sujetoId)), 200) as {
    libros: { id: string; nombre: string }[];
  };
  const libro = libros.find(({ nombre }) => nombre === 'Negocio')!.id;
  await conEstado(cargarPlan(solicitud(dueno.token, `/libros/${libro}/cuentas`, 'POST'), contexto(libro)), 201);
  const [{ arranque }] = await conPostgres((bd) => bd<{ arranque: string }[]>`
    select fecha_arranque::text as arranque from public.libros where id = ${libro}`);
  expect(arranque).toBe('2026-11-01');
  return { libro, sujetoId };
}

async function cerrarMes(libro: string, mes: string) {
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.periodos disable trigger user`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
        aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}, ${mes}::date, 'ok', ${dueno.id}, 'persona', 'api', ${dueno.id}, 'Dueño de Ejemplo', now())`;
    await tx`alter table public.periodos enable trigger user`;
  }));
}

async function xlsx(formato: Formato, filas: Fila[], cancelados: string[] = []) {
  const no = (id: string) => (cancelados.includes(id) ? 'Si' : 'No');
  const hojas: Record<string, string[][]> = formato === 'fudo_ventas' ? {
    Ventas: [['Id', 'Fecha', 'Total'], ...filas.map(([id, dia, importe]) => [id, dia, importe])],
    Pagos: [['Id. Venta', 'Fecha Pago', 'Medio de Pago', 'Monto', 'Cancelado'],
      ...filas.map(([id, dia, importe]) => [id, `${dia} 10:00`, 'Efectivo', importe, no(id)])],
  } : formato === 'fudo_gastos' ? {
    Gastos: [['Id', 'Fecha', 'Proveedor', 'Categoría', 'Comentario', 'Estado del pago', 'Importe', 'Cancelado'],
      ...filas.map(([id, dia, importe]) => [id, dia, 'Proveedor Ejemplo', 'Varios', 'Gasto inventado', 'Pagado', importe, 'No'])],
    Pagos: [['Id. Gasto', 'Id. Pago', 'Fecha de pago', 'Importe', 'Medio de pago', 'De Caja', 'Cancelado'],
      ...filas.map(([id, dia, importe]) => [id, `P-${id}`, dia, importe, 'Efectivo', 'No', no(id)])],
  } : {
    'Movimientos de caja': [['Id', 'Fecha', 'Caja', 'Tipo', 'Monto', 'Comentario', 'Cancelado'],
      ...filas.map(([id, dia, importe]) => [id, dia, 'Caja Principal', importe.startsWith('-') ? 'Egreso' : 'Ingreso', importe.replace('-', ''), 'Movimiento inventado', no(id)])],
  };
  const libro = new ExcelJS.Workbook();
  for (const [nombre, renglones] of Object.entries(hojas)) libro.addWorksheet(nombre).addRows(renglones);
  return new Uint8Array(await libro.xlsx.writeBuffer());
}

const subir = (libro: string, formato: Formato, bytes: Uint8Array, clave = randomUUID(), sesion = dueno) =>
  importarFudoRuta(solicitud(sesion.token, `/libros/${libro}/importaciones/fudo`, 'POST', {
    formato, nombre_archivo: 'ejemplo-331.xlsx', contenido_base64: Buffer.from(bytes).toString('base64'),
  }, clave), contexto(libro));

const estado = (libro: string) => conPostgres(async (bd) => ({
  fechas: (await bd<{ fecha: string }[]>`
    select fecha::text as fecha from public.propuestas where libro_id = ${libro} order by fecha`).map(({ fecha }) => fecha),
  resumenes: (await bd<{ fudo_resumen: Record<string, unknown> }[]>`
    select fudo_resumen from public.importaciones where libro_id = ${libro} order by importado_en`).map(({ fudo_resumen: r }) => r),
}));

const dia = (fecha: string, renglones: number, entradas: string, salidas: string) =>
  ({ fecha, renglones, motivo: MOTIVO, entradas_centavos: entradas, salidas_centavos: salidas });

/** Una fila ya leída, para probar lo que el lector de Excel no deja pasar. */
const filaSQL = (linea: number, fecha: string, cambios: Record<string, unknown> = {}) => ({
  linea, fecha, concepto: 'Venta inventada', sentido: 'entrada', importe: '100000', propina: '0', medio_pago: 'Efectivo',
  tipo_movimiento: 'venta', venta_id: `V-${linea}`, canal_origen: null, detalle: { hoja: 'Pagos' }, requiere_ia: false, ...cambios,
});

async function importarSQL(tx: TransaccionPrueba, libro: string, filas: object[], cancelados: object[] = []) {
  await comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'api' });
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'importar_fudo', ${JSON.stringify({
      libro_id: libro, formato: 'fudo_ventas', nombre_archivo: 'sql-331.xlsx',
      huella: createHash('sha256').update(randomUUID()).digest('hex'), filas, cancelados,
    })}::text::jsonb)`;
  await tx`reset role`;
  return respuesta;
}

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dueno-331-${randomUUID()}@example.com`, true);
  lector = await entrar(`lector-331-${randomUUID()}@example.com`, true);
}, 60_000);
afterAll(liberarMotor);

// El primer día del libro entra: el límite es estricto.
const casos: [Formato, Fila[], ReturnType<typeof dia>[]][] = [
  ['fudo_ventas', [['A-1', '30/10/2026', '1.000,00'], ['A-2', '30/10/2026', '500,50'], ['A-3', '31/10/2026', '2.000,00'],
    ['N-1', '01/11/2026', '3.000,00'], ['N-2', '05/11/2026', '4.000,00']],
  [dia('2026-10-30', 2, '150050', '0'), dia('2026-10-31', 1, '200000', '0')]],
  ['fudo_gastos', [['A-1', '15/10/2026', '700,00'], ['N-1', '01/11/2026', '800,00'], ['N-2', '02/11/2026', '900,00']],
    [dia('2026-10-15', 1, '0', '70000')]],
  ['fudo_movimientos_caja', [['A-1', '31/10/2026', '1.500,00'], ['A-2', '31/10/2026', '-400,00'], ['N-1', '01/11/2026', '-10,00'], ['N-2', '03/11/2026', '20,00']],
    [dia('2026-10-31', 2, '150000', '40000')]],
];

test.each(casos)('%s · archivo mixto: entra desde el inicio, informa y guarda lo anterior, y repetir conserva el aviso', async (formato, filas, dias) => {
  const { libro } = await crearLibro();
  const archivo = await xlsx(formato, filas);
  const cuantas = dias.reduce((suma, { renglones }) => suma + renglones, 0);
  const primera = await conEstado(subir(libro, formato, archivo), 201);
  expect(primera).toMatchObject({
    propuestas: 2, repetida: false, dias_anteriores_inicio: dias, filas_anteriores_inicio: cuantas,
    dias_rechazados: [], pagos_no_coinciden: [], meses_archivo: ['2026-11'],
  });
  expect(primera).not.toHaveProperty('aviso');
  const guardado = await estado(libro);
  expect(guardado.fechas).toHaveLength(2);
  expect(guardado.fechas[0], 'el día de inicio entra').toBe('2026-11-01');
  expect(guardado.resumenes).toEqual([{
    dias_rechazados: [], propuestas_anteriores: 2, dias_anteriores_inicio: dias, filas_anteriores_inicio: cuantas,
  }]);

  expect(await conEstado(subir(libro, formato, archivo), 201)).toMatchObject({
    repetida: true, propuestas: 0, dias_anteriores_inicio: dias, filas_anteriores_inicio: cuantas, dias_rechazados: [], meses_archivo: ['2026-11'],
  });
  expect(await estado(libro)).toEqual(guardado);

  // Otro archivo que se superpone: entra solo lo nuevo y lo anterior se vuelve a avisar.
  const otro = await conEstado(subir(libro, formato, await xlsx(formato, [...filas, ['N-3', '06/11/2026', '60,00']])), 201);
  expect(otro).toMatchObject({ propuestas: 1, ya_importadas: 2, pagos_no_coinciden: [], filas_anteriores_inicio: cuantas });
  expect((await estado(libro)).fechas).toHaveLength(3);
}, 60_000);

test.each(casos)('%s · archivo entero anterior: aviso claro, 0 propuestas y sin registrar la importación', async (formato, filas, dias) => {
  const { libro } = await crearLibro();
  const archivo = await xlsx(formato, filas.filter(([id]) => id.startsWith('A')));
  const clave = randomUUID();
  const respuesta = await conEstado(subir(libro, formato, archivo, clave), 201);
  expect(respuesta).toMatchObject({
    id: null, propuestas: 0, repetida: false, aviso: AVISO_TODO, dias_anteriores_inicio: dias, dias_rechazados: [],
    ya_importadas: 0, meses_archivo: [], medios_nuevos: [], medios_pendientes: [], total_propinas_centavos: '0',
  });
  expect(await conEstado(subir(libro, formato, archivo, clave), 201), 'G4').toEqual(respuesta);
  expect(await estado(libro)).toEqual({ fechas: [], resumenes: [] });
}, 60_000);

test.each(casos)('%s · con mes cerrado van los dos avisos, cada uno con lo suyo', async (formato, filas, dias) => {
  const { libro } = await crearLibro();
  await cerrarMes(libro, '2026-11-01');
  const cerrados = filas.filter(([id]) => id.startsWith('N')).length;
  const nada = await conEstado(subir(libro, formato, await xlsx(formato, filas)), 201);
  expect(nada).toMatchObject({
    id: null, propuestas: 0, dias_anteriores_inicio: dias,
    aviso: 'Todos los renglones nuevos desde el inicio del libro pertenecen a períodos cerrados. No se importó ningún renglón nuevo.',
  });
  expect(nada.dias_rechazados).toHaveLength(cerrados);

  const mixto = await conEstado(subir(libro, formato, await xlsx(formato, [...filas, ['D-1', '02/12/2026', '50,00']])), 201);
  expect(mixto).toMatchObject({ propuestas: 1, dias_anteriores_inicio: dias, meses_archivo: ['2026-12'] });
  const rechazados = mixto.dias_rechazados as { fecha: string; motivo: string }[];
  expect(rechazados).toHaveLength(cerrados);
  expect(rechazados.every(({ fecha, motivo }) => fecha.startsWith('2026-11') && motivo === 'Período cerrado (11/2026)')).toBe(true);
  expect((await estado(libro)).resumenes).toEqual([expect.objectContaining({ dias_rechazados: rechazados, dias_anteriores_inicio: dias })]);
}, 60_000);

test('lo anterior se excluye antes de validar importes y propinas y de comparar pagos', async () => {
  const { libro } = await crearLibro();
  await enTransaccionDePrueba(async (tx) => {
    const malas = [filaSQL(2, '2026-10-30', { importe: 'abc' }), filaSQL(3, '2026-10-30', { importe: '0' }),
      filaSQL(4, '2026-10-31', { propina: '-1' }), filaSQL(5, '2026-10-31', { importe: null }),
      filaSQL(6, '2026-10-31', { sentido: 'salida', tipo_movimiento: 'anulacion', importe: '30000' })];
    expect(await importarSQL(tx, libro, [...malas, filaSQL(7, '2026-11-02')])).toMatchObject({
      propuestas: 1, filas_anteriores_inicio: 5, dias_anteriores_inicio: [dia('2026-10-30', 2, '0', '0'), dia('2026-10-31', 3, '100000', '30000')],
    });
    // La misma venta con otra fecha: desde el inicio no coincide; antes del inicio no se compara.
    expect((await importarSQL(tx, libro, [filaSQL(7, '2026-11-03')])).pagos_no_coinciden).toHaveLength(1);
    expect(await importarSQL(tx, libro, [filaSQL(7, '2026-10-20'), filaSQL(8, '2026-11-03')])).toMatchObject({
      propuestas: 1, pagos_no_coinciden: [], filas_anteriores_inicio: 1,
    });
    // Los cancelados anteriores tampoco se comparan ni se cuentan; los que ya estaban cargados sí avisan.
    expect(await importarSQL(tx, libro, [filaSQL(9, '2026-10-20')], [filaSQL(10, '2026-10-20', { importe: 'abc' }), filaSQL(7, '2026-11-02')])).toMatchObject({
      id: null, aviso: AVISO_TODO, filas_anteriores_inicio: 1, pagos_no_coinciden: [expect.objectContaining({ id: 'V-7', cancelado: true })],
    });
    // Desde el inicio, las validaciones siguen iguales.
    await expect(tx.savepoint((sp) => importarSQL(sp, libro, [filaSQL(11, '2026-10-20'), filaSQL(12, '2026-11-04', { importe: '0' })])))
      .rejects.toMatchObject({ code: 'FZ400', message: 'Línea 12: el importe no es válido.' });
  });
});

test('quien solo ve no puede importar, tampoco un archivo entero anterior', async () => {
  const { libro, sujetoId } = await crearLibro();
  const archivo = await xlsx('fudo_ventas', [['A-1', '30/10/2026', '1.000,00']]);
  expect((await subir(libro, 'fudo_ventas', archivo, randomUUID(), lector)).status).toBe(404);
  await conPostgres(async (bd) => {
    await bd`insert into public.usuarios (id) values (${lector.id}) on conflict (id) do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos) values (${sujetoId}, ${lector.id}, 'lectura', array['ver'])`;
  });
  expect((await subir(libro, 'fudo_ventas', archivo, randomUUID(), lector)).status).toBe(403);
});

test('control negativo: sin el filtro el archivo se frena, y sin la guarda además entrarían filas anteriores', async () => {
  const { libro } = await crearLibro();
  const filas = [filaSQL(2, '2026-10-30'), filaSQL(3, '2026-11-02')];
  const cambiar = async (tx: TransaccionPrueba, funcion: string, de: string, a: string, veces: number) => {
    const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${`finperz_privado.${funcion}(uuid,jsonb)`}::regprocedure) as def`;
    expect(def.split(de), funcion).toHaveLength(veces + 1);
    await tx.unsafe(def.replaceAll(de, a));
  };
  await enTransaccionDePrueba(async (tx) => {
    expect((await importarSQL(tx, libro, filas)).propuestas).toBe(1);
  });
  await enTransaccionDePrueba(async (tx) => {
    await cambiar(tx, 'preparar_importacion_fudo', `where ((f->>'fecha')::date < v_arranque) is not true`, '', 2);
    await expect(tx.savepoint((sp) => importarSQL(sp, libro, filas))).rejects.toMatchObject({
      code: 'FZ400', message: 'Línea 2: la fecha es anterior al inicio del libro (01/11/2026).',
    });
    await cambiar(tx, 'importar_fudo_en_libro_bloqueado', `where (f->>'fecha')::date < v_libro.fecha_arranque`, 'where false', 1);
    expect((await importarSQL(tx, libro, filas)).propuestas, 'sin ninguna guarda entraría la fila anterior').toBe(2);
  });
});

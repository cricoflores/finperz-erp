// #236: reintento de la Server Action del lote después del COMMIT, con el mismo FormData y la misma clave.
// Datos inventados (Café Ejemplo, noviembre 2026).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ persona: null as unknown }));

vi.mock('../../apps/web/auth/sesion', () => ({ leerPersona: async () => mocks.persona }));
vi.mock('../../apps/web/node_modules/next/cache.js', () => ({ revalidatePath: () => undefined }));
vi.mock('../../apps/web/node_modules/next/navigation.js', () => ({
  redirect: (ruta: string) => { throw new Error(`redirección inesperada a ${ruta}`); },
}));

import { guardarYConfirmarLote } from '../../apps/web/app/bandeja/acciones';
import { conPostgres } from '../../packages/db/test/postgres';
import {
  consultarBandeja, consultarEstadoResultados, ejecutarComando, importarPlanilla, UsuarioAutenticado,
} from '../../packages/motor/src';
import { entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

const MAPEO = { fecha: 0, motivo: 1, importe: 2, cuenta: 3 };

let sesion: Sesion;
let dueno: UsuarioAutenticado;
let libro: string;
let cuentas: Record<string, string>;

const csv = (...filas: string[][]) => ['Día;Motivo;Importe;Cuenta', ...filas.map((f) => f.join(';'))].join('\n');
const operar = (operacion: string, datos: object) => ejecutarComando(dueno, operacion as Parameters<typeof ejecutarComando>[1], randomUUID(), datos);

beforeAll(async () => {
  await prepararMotor();
  sesion = await entrar(`accion-lote-${randomUUID()}@example.com`, true);
  dueno = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  mocks.persona = dueno;
  await operar('responder_vos', { nombre: 'Titular Acción Inventado', profesionales: [] });
  await operar('responder_finanzas', { lleva_finanzas_personales: false });
  const negocio = await operar('responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { libro_id: string };
  libro = negocio.libro_id;
  await operar('fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-10-01' });
  const plan = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${libro}`);
  cuentas = {
    caja: plan.find((c) => c.codigo === '1.1.01.01')!.id,
    gastos: plan.find((c) => c.codigo === '5.3.02')!.id,
  };
}, 60_000);

afterAll(liberarMotor);

test('la Server Action con el mismo FormData tras el COMMIT devuelve lo confirmado y no duplica', async () => {
  const contenido = csv(['28/11/2026', 'Acción atómica inventada', '-100', '1.1.01.01']);
  const importada = await importarPlanilla(dueno, randomUUID(), {
    libro_id: libro, nombre_archivo: 'accion-inventada.csv',
    contenido_base64: Buffer.from(contenido).toString('base64'), mapeo: MAPEO,
  });
  expect(importada.importadas).toBe(1);
  const importacionId = importada.id!;
  const pendiente = await consultarBandeja(dueno, libro, 'pendiente');
  const fila = pendiente.propuestas.find((p) => p.importacion_id === importacionId)!;
  await operar('corregir_propuesta', { propuesta_id: fila.id, contrapartida_id: cuentas.gastos });
  const huella = (await consultarBandeja(dueno, libro, 'pendiente')).lotes_planilla
    ?.find((lote) => lote.importacion_id === importacionId)?.huella;
  expect(huella).toMatch(/^[0-9a-f]{32}$/);

  const clave = randomUUID();
  const form = new FormData();
  form.set('libro_id', libro);
  form.set('importacion_id', importacionId);
  form.set('pagina', '1');
  form.set('huella', huella!);
  form.set('clave', clave);
  form.set('alcance_confirmado', '');
  form.set('asignaciones', '[]');

  const asientos = async () => (await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${libro}`))[0].n;
  const antes = await asientos();
  expect(await guardarYConfirmarLote(null, form)).toEqual({ confirmados: 1 });
  expect(await asientos()).toBe(antes + 1);

  // El mismo FormData, tras el COMMIT, vuelve a pasar por la acción y devuelve lo ya hecho.
  expect(await guardarYConfirmarLote(null, form)).toEqual({ confirmados: 1 });
  expect(await asientos()).toBe(antes + 1);
  const [guardada] = await conPostgres((bd) => bd<{ datos: object }[]>`
    select datos from finperz_privado.claves_idempotencia where usuario_id = ${sesion.id} and clave = ${clave}`);
  expect(guardada.datos).toEqual({
    libro_id: libro, importacion_id: importacionId, huella, asignaciones: [],
  });

  // La misma clave con otros datos sigue siendo un conflicto explícito.
  const otraHuella = new FormData();
  for (const [campo, valor] of form.entries()) otraHuella.set(campo, campo === 'huella' ? '0'.repeat(32) : String(valor));
  const rechazo = await guardarYConfirmarLote(null, otraHuella);
  expect(rechazo.error).toMatch(/conflicto/i);
  expect(await asientos()).toBe(antes + 1);
});

const MAPEO_EXT = { ...MAPEO, sucursal: 4, turno: 5, comun: 6, motivo_comun: 7 };
const csvExt = (...filas: string[][]) => ['Día;Motivo;Importe;Cuenta;Sucursal;Turno;Común;Motivo común',
  ...filas.map((f) => f.join(';'))].join('\n');

async function crearLibro(nombre: string) {
  const { id: sujeto } = await operar('crear_sujeto', {
    nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  }) as { id: string };
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await operar('cargar_plan_gastronomia', { libro_id: fila.id });
  await operar('fijar_fecha_arranque', { libro_id: fila.id, fecha_arranque: '2026-10-01' });
  const plan = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${fila.id}`);
  const cuentas = Object.fromEntries(plan.map((c) => [c.codigo, c.id])) as Record<string, string>;
  const crear = async (op: string, datos: object) => (await operar(op, { libro_id: fila.id, ...datos }) as { id: string }).id;
  return {
    libro: fila.id, cuentas,
    centro: await crear('crear_sucursal', { nombre: 'Centro' }),
    norte: await crear('crear_sucursal', { nombre: 'Norte' }),
    manana: await crear('crear_turno', { nombre: 'Mañana', hora_desde: 8, hora_hasta: 14 }),
  };
}

async function importarExt(libroId: string, filas: string[][]) {
  return importarPlanilla(dueno, randomUUID(), {
    libro_id: libroId, nombre_archivo: 'accion-dimensiones.csv',
    contenido_base64: Buffer.from(csvExt(...filas)).toString('base64'), mapeo: MAPEO_EXT,
  });
}

async function propsDe(libroId: string, importacionId: string) {
  return conPostgres((bd) => bd<{
    id: string; linea: number; concepto: string; contrapartida_id: string | null;
    sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean; motivo_comun: string | null;
  }[]>`
    select id, linea, concepto, contrapartida_id, sucursal_id, turno_id, comun_confirmado, motivo_comun
    from public.propuestas where libro_id = ${libroId} and importacion_id = ${importacionId} order by linea`);
}

async function huellaDe(libroId: string, importacionId: string) {
  const huella = (await consultarBandeja(dueno, libroId, 'pendiente')).lotes_planilla
    ?.find((l) => l.importacion_id === importacionId)?.huella;
  expect(huella).toMatch(/^[0-9a-f]{32}$/);
  return huella!;
}

function formLote(libroId: string, importacionId: string, huella: string, asignaciones: object[]) {
  const form = new FormData();
  form.set('libro_id', libroId); form.set('importacion_id', importacionId); form.set('pagina', '1');
  form.set('huella', huella); form.set('clave', randomUUID()); form.set('alcance_confirmado', 'si');
  form.set('asignaciones', JSON.stringify(asignaciones));
  return form;
}

const contarAsientos = async (libroId: string) => (await conPostgres((bd) => bd<{ n: number }[]>`
  select count(*)::int as n from public.asientos where libro_id = ${libroId}`))[0].n;

async function desactivarSucursal(id: string) {
  await conPostgres((bd) => bd`update public.sucursales set activa = false where id = ${id}::uuid`);
}

test('action lote con dimensiones: el error de sucursal señala la fila desactivada y no una inocente', async () => {
  const { libro: libroErr, cuentas: c, centro, norte } = await crearLibro(`Café Acción Error ${randomUUID().slice(0, 6)}`);
  const importada = await importarExt(libroErr, [
    ['03/11/2026', 'Fila uno activa', '-1000', '1.1.01.01', '', '', 'No', ''],
    ['04/11/2026', 'Fila dos desactivada', '-2000', '1.1.01.01', '', '', 'No', ''],
  ]);
  const [f1, f2] = await propsDe(libroErr, importada.id!);
  await desactivarSucursal(norte);
  const antes = await contarAsientos(libroErr);
  const huella = await huellaDe(libroErr, importada.id!);
  const resultado = await guardarYConfirmarLote(null, formLote(libroErr, importada.id!, huella, [
    { id: f1.id, cuenta: c['5.3.01'], sucursal_id: centro, turno_id: null, comun_confirmado: false, motivo_comun: null },
    { id: f2.id, cuenta: c['5.3.01'], sucursal_id: norte, turno_id: null, comun_confirmado: false, motivo_comun: null },
  ]));
  expect(resultado.error).toMatch(/^Línea 3 \(«Fila dos desactivada»\): La sucursal está desactivada\./);
  expect(resultado.errores?.[0].id).toBe(f2.id);
  expect(resultado.errores?.[0].id).not.toBe(f1.id);
  expect(await contarAsientos(libroErr)).toBe(antes);
  expect(await propsDe(libroErr, importada.id!)).toEqual([f1, f2]);

  const comunConSucursal = await guardarYConfirmarLote(null, formLote(libroErr, importada.id!, huella, [
    { id: f1.id, cuenta: c['5.3.01'], sucursal_id: centro, turno_id: null, comun_confirmado: false, motivo_comun: null },
    { id: f2.id, cuenta: c['5.1.01'], sucursal_id: centro, turno_id: null, comun_confirmado: true, motivo_comun: 'Se compra junto' },
  ]));
  expect(comunConSucursal.error).toMatch(/^Línea 3 \(«Fila dos desactivada»\): Una compra común no puede tener sucursal\./);
  expect(comunConSucursal.errores?.[0].id).toBe(f2.id);
  expect(await contarAsientos(libroErr)).toBe(antes);
});

test('action lote con dimensiones: una fila sin cuenta con sucursal desactivada también se señala', async () => {
  const { libro: libroSinCuenta, cuentas: c, centro, norte } = await crearLibro(`Café Acción Sin Cuenta ${randomUUID().slice(0, 6)}`);
  const importada = await importarExt(libroSinCuenta, [
    ['03/11/2026', 'Fila con cuenta activa', '-400', '1.1.01.01', '', '', 'No', ''],
    ['04/11/2026', 'Sin cuenta sucursal caída', '-500', '1.1.01.01', '', '', 'No', ''],
  ]);
  const [f1, f2] = await propsDe(libroSinCuenta, importada.id!);
  await desactivarSucursal(norte);
  const antes = await contarAsientos(libroSinCuenta);
  const resultado = await guardarYConfirmarLote(null, formLote(libroSinCuenta, importada.id!, await huellaDe(libroSinCuenta, importada.id!), [
    { id: f1.id, cuenta: c['5.3.01'], sucursal_id: centro },
    { id: f2.id, sucursal_id: norte },
  ]));
  expect(resultado.error).toBe(`Línea ${f2.linea} («Sin cuenta sucursal caída»): La sucursal está desactivada.`);
  expect(resultado.errores?.[0].id).toBe(f2.id);
  expect(await contarAsientos(libroSinCuenta)).toBe(antes);
  expect(await propsDe(libroSinCuenta, importada.id!)).toEqual([f1, f2]);
});

test('action lote con dimensiones: una causa no identificable queda como error general sin línea', async () => {
  const { libro: libroGeneral } = await crearLibro(`Café Acción General ${randomUUID().slice(0, 6)}`);
  const importada = await importarExt(libroGeneral, [
    ['03/11/2026', 'Fila con lote viejo', '-1000', '1.1.01.01', '', '', 'No', ''],
  ]);
  const antes = await contarAsientos(libroGeneral);
  const resultado = await guardarYConfirmarLote(null, formLote(libroGeneral, importada.id!, '0'.repeat(32), []));
  expect(resultado.error).toMatch(/El lote cambió mientras lo mirabas/);
  expect(resultado.errores).toBeUndefined();
  expect(resultado.error).not.toMatch(/^Línea /);
  expect(await contarAsientos(libroGeneral)).toBe(antes);
});

test('action lote con dimensiones: motivo faltante, limpieza explícita y cuenta no resultado', async () => {
  const { libro: libroDims, cuentas: c, centro } = await crearLibro(`Café Acción Dim ${randomUUID().slice(0, 6)}`);
  const importada = await importarExt(libroDims, [
    ['03/11/2026', 'Alquiler con sucursal', '-150000', '1.1.01.01', 'Centro', 'Mañana', 'No', ''],
    ['04/11/2026', 'Compra común inventada', '-48000', '1.1.01.01', '', '', 'Sí', 'Se compra junto'],
    ['05/11/2026', 'Cuenta no resultado', '-1000', '1.1.01.01', 'Norte', 'Mañana', 'No', ''],
  ]);
  expect(importada.importadas).toBe(3);
  const [f2, f3, f4] = await propsDe(libroDims, importada.id!);
  expect(f3).toMatchObject({ comun_confirmado: true, motivo_comun: 'Se compra junto' });

  const antes = await contarAsientos(libroDims);
  // Común sin motivo: la acción rechaza con línea y concepto, y no confirma ni guarda nada.
  const huella = await huellaDe(libroDims, importada.id!);
  const sinMotivo = await guardarYConfirmarLote(null, formLote(libroDims, importada.id!, huella, [
    { id: f3.id, cuenta: c['5.1.01'], motivo_comun: null },
  ]));
  expect(sinMotivo.error).toMatch(/^Línea 3 \(«Compra común inventada»\): La compra común necesita un motivo/);
  expect(sinMotivo.errores?.[0].id).toBe(f3.id);
  expect(await contarAsientos(libroDims)).toBe(antes);
  expect(await propsDe(libroDims, importada.id!)).toEqual([f2, f3, f4]);

  // Formato inválido: se rechaza antes de tocar la base.
  const malFormado = await guardarYConfirmarLote(null, formLote(libroDims, importada.id!, huella, [
    { id: f2.id, cuenta: c['5.3.01'], extra: true },
  ]));
  expect(malFormado.error).toMatch(/formato esperado/);
  expect(await contarAsientos(libroDims)).toBe(antes);

  // Limpiar marca y motivo con claves explícitas; cuenta no resultado limpia sucursal y turno.
  expect(await guardarYConfirmarLote(null, formLote(libroDims, importada.id!, huella, [
    { id: f2.id, cuenta: c['5.3.01'], sucursal_id: centro, turno_id: null, comun_confirmado: false, motivo_comun: null },
    { id: f3.id, cuenta: c['5.1.01'], sucursal_id: centro, turno_id: null, comun_confirmado: false, motivo_comun: null },
    { id: f4.id, cuenta: c['2.1.01.01'], sucursal_id: null, turno_id: null, comun_confirmado: false, motivo_comun: null },
  ]))).toEqual({ confirmados: 3 });
  expect(await contarAsientos(libroDims)).toBe(antes + 3);
  const dims = await conPostgres((bd) => bd<{
    motivo: string; codigo: string; sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean | null; motivo_comun: string | null;
  }[]>`
    select a.motivo, c.codigo, d.sucursal_id, d.turno_id, d.comun_confirmado, d.motivo_comun
    from public.asientos a join public.renglones r on r.asiento_id = a.id join public.cuentas c on c.id = r.cuenta_id
      left join public.renglones_dimensiones d on d.renglon_id = r.id
    where a.libro_id = ${libroDims} and c.tipo in ('ingreso', 'egreso') order by a.numero, c.codigo`);
  expect(dims.find((d) => d.motivo === 'Alquiler con sucursal' && d.codigo === '5.3.01'))
    .toMatchObject({ sucursal_id: centro, turno_id: null, comun_confirmado: false, motivo_comun: null });
  expect(dims.find((d) => d.motivo === 'Compra común inventada' && d.codigo === '5.1.01'))
    .toMatchObject({ sucursal_id: centro, turno_id: null, comun_confirmado: false, motivo_comun: null });
  const dimsNoResultado = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.renglones_dimensiones d join public.renglones r on r.id = d.renglon_id
      join public.asientos a on a.id = r.asiento_id where a.libro_id = ${libroDims} and a.motivo = 'Cuenta no resultado'`);
  expect(dimsNoResultado[0].n).toBe(0);
});

test('action lote con dimensiones: lo confirmado reparte lo común y suma gastos en Resultado', async () => {
  const { libro: libroRes, cuentas: c, centro, norte, manana } = await crearLibro(`Café Acción Res ${randomUUID().slice(0, 6)}`);
  for (const [fecha, motivo, codigo, centavos, sucursal] of [
    ['2026-11-02', 'Venta Centro', '4.1.01', '30000000', centro],
    ['2026-11-03', 'Venta Norte', '4.1.01', '10000000', norte],
  ] as const) {
    await operar('registrar_asiento', {
      libro_id: libroRes, fecha, tipo: 'manual', motivo, renglones: [
        { cuenta_id: c['1.1.01.01'], debe: centavos },
        { cuenta_id: c[codigo], haber: centavos, sucursal_id: sucursal, turno_id: manana },
      ],
    });
  }
  const importada = await importarExt(libroRes, [
    ['03/11/2026', 'Alquiler inventado', '-150000', '1.1.01.01', '', '', 'No', ''],
    ['04/11/2026', 'Café común inventado', '-48000', '1.1.01.01', '', '', 'No', ''],
    ['05/11/2026', 'Pan inventado', '-20000', '1.1.01.01', '', '', 'No', ''],
  ]);
  const [alquiler, cafe, pan] = await propsDe(libroRes, importada.id!);
  expect(await guardarYConfirmarLote(null, formLote(libroRes, importada.id!, await huellaDe(libroRes, importada.id!), [
    { id: alquiler.id, cuenta: c['5.3.01'], sucursal_id: centro, turno_id: null, comun_confirmado: false, motivo_comun: null },
    { id: cafe.id, cuenta: c['5.1.01'], sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Se compra junto para los dos' },
    { id: pan.id, cuenta: c['5.1.01'], sucursal_id: norte, turno_id: manana, comun_confirmado: false, motivo_comun: null },
  ]))).toEqual({ confirmados: 3 });

  const estado = await consultarEstadoResultados(dueno, libroRes, { meses: ['2026-11'] });
  const col = estado.meses[0];
  expect(col.subtotales.F.total_centavos).toBe('18200000');
  expect(col.renglones.find((r) => r.codigo === 'cmv_mercaderia')?.total_centavos).toBe('-6800000');
  expect(col.renglones.find((r) => r.codigo === 'administrativos')?.total_centavos).toBe('-15000000');
  for (const [sucursal, parte] of [[centro, '-3600000'], [norte, '-1200000']] as const) {
    const filtrado = await consultarEstadoResultados(dueno, libroRes, { meses: ['2026-11'], sucursal_id: sucursal });
    expect(filtrado.detalle_comun?.find((d) => d.codigo === '5.1.01')).toMatchObject({
      importe_base_centavos: '-4800000', parte_centavos: parte,
    });
  }
});

test('action lote con dimensiones: mes cerrado entre importar y confirmar falla con línea y concepto sin confirmar nada', async () => {
  const { libro: libroCerrado, cuentas: c, centro } = await crearLibro(`Café Acción Cierre ${randomUUID().slice(0, 6)}`);
  const importada = await importarExt(libroCerrado, [
    ['20/10/2026', 'Fila octubre abierta', '-1000', '1.1.01.01', 'Centro', '', 'No', ''],
    ['21/11/2026', 'Fila noviembre cerrada', '-2000', '1.1.01.01', 'Centro', '', 'No', ''],
  ]);
  const [oct, nov] = await propsDe(libroCerrado, importada.id!);
  await conPostgres(async (bd) => {
    await bd`alter table public.periodos disable trigger user`;
    await bd`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
      values (${libroCerrado}::uuid, '2026-11-01'::date, 'ok', ${sesion.id}::uuid, 'persona', 'app', ${sesion.id}::uuid, 'Titular Acción Inventado', now())`;
    await bd`alter table public.periodos enable trigger user`;
  });
  const antes = await contarAsientos(libroCerrado);
  const resultado = await guardarYConfirmarLote(null, formLote(libroCerrado, importada.id!, await huellaDe(libroCerrado, importada.id!), [
    { id: oct.id, cuenta: c['5.3.01'], sucursal_id: centro, turno_id: null, comun_confirmado: false, motivo_comun: null },
    { id: nov.id, cuenta: c['5.3.01'], sucursal_id: centro, turno_id: null, comun_confirmado: false, motivo_comun: null },
  ]));
  expect(resultado.error).toMatch(/^Línea 3 \(«Fila noviembre cerrada»\): El período 11\/2026 está cerrado/);
  expect(resultado.errores?.[0].id).toBe(nov.id);
  expect(await contarAsientos(libroCerrado)).toBe(antes);
  expect(await propsDe(libroCerrado, importada.id!)).toEqual([oct, nov]);
});

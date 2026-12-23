// EERR 4b (#266): sucursal, turno y compra común con motivo en planilla genérica y su lote.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { PATCH as corregirPropuestaRuta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { operacionMcp } from '../../apps/web/app/operaciones';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  consultarBandeja, ejecutarComando, guardarYConfirmarLotePlanilla, importarPlanilla,
  previsualizarImportacionPlanilla, UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor,
  solicitud, type Sesion,
} from './entorno';

type Comando = Parameters<typeof ejecutarComando>[1];
type Sucursal = { id: string; nombre: string };
type Turno = { id: string; nombre: string };
type Propuesta = {
  id: string; linea: number; contrapartida_id: string | null; asiento_id: string | null;
  sucursal_id: string | null; sucursal_nombre: string | null;
  turno_id: string | null; turno_nombre: string | null;
  comun_confirmado: boolean; motivo_comun: string | null;
};

const MAPEO = { fecha: 0, motivo: 1, importe: 2, cuenta: 3 };
const MAPEO_EXT = { ...MAPEO, sucursal: 4, turno: 5, comun: 6, motivo_comun: 7 };
let sesion: Sesion;
let dueno: UsuarioAutenticado;
let libro: string;
let centro: Sucursal; let norte: Sucursal; let sur: Sucursal;
let manana: Turno; let tarde: Turno; let apagado: Turno;
let cuentas: Record<string, string>;
let ajeno: { libro: string; sucursal: Sucursal };

function op<T = Record<string, unknown>>(actor: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) {
  return ejecutarComando(actor, comando, clave, datos) as Promise<T>;
}

const pedido = (contenido: string, extra: object = {}) => ({
  libro_id: libro, nombre_archivo: 'planilla-inventada.csv',
  contenido_base64: Buffer.from(contenido).toString('base64'), mapeo: MAPEO, ...extra,
});
const csv = (...filas: string[][]) => ['Día;Motivo;Importe;Cuenta', ...filas.map((f) => f.join(';'))].join('\n');
const csvExt = (...filas: string[][]) => ['Día;Motivo;Importe;Cuenta;Sucursal;Turno;Común;Motivo común',
  ...filas.map((f) => f.join(';'))].join('\n');
const ver = async (contenido: string, extra: object = {}) =>
  (await previsualizarImportacionPlanilla(dueno, pedido(contenido, extra))).detalle!;
const subir = (contenido: string, extra: object = {}, clave = randomUUID()) =>
  importarPlanilla(dueno, clave, pedido(contenido, extra));

async function propuestasDe(importacion: string) {
  return conPostgres((bd) => bd<Propuesta[]>`
    select p.id, p.linea, p.contrapartida_id, p.asiento_id,
      p.sucursal_id, s.nombre as sucursal_nombre, p.turno_id, t.nombre as turno_nombre,
      p.comun_confirmado, p.motivo_comun
    from public.propuestas p
      left join public.sucursales s on s.id = p.sucursal_id
      left join public.turnos t on t.id = p.turno_id
    where p.importacion_id = ${importacion} order by p.linea`);
}

async function filasDeAsiento(asientoId: string) {
  return conPostgres((bd) => bd<{
    orden: number; codigo: string; debe: string; haber: string;
    sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean | null; motivo_comun: string | null;
  }[]>`
    select r.orden, c.codigo, r.debe::text, r.haber::text,
      d.sucursal_id, d.turno_id, d.comun_confirmado, d.motivo_comun
    from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      left join public.renglones_dimensiones d on d.renglon_id = r.id
    where r.asiento_id = ${asientoId} order by r.orden`);
}

async function huellaDe(importacion: string) {
  return (await consultarBandeja(dueno, libro, 'pendiente')).lotes_planilla
    ?.find((lote) => lote.importacion_id === importacion)?.huella;
}

async function conteos() {
  const [fila] = await conPostgres((bd) => bd<{ importaciones: number; propuestas: number; asientos: number; dimensiones: number }[]>`
    select (select count(*)::int from public.importaciones where libro_id = ${libro}) as importaciones,
      (select count(*)::int from public.propuestas where libro_id = ${libro}) as propuestas,
      (select count(*)::int from public.asientos where libro_id = ${libro}) as asientos,
      (select count(*)::int from public.renglones_dimensiones d join public.renglones r on r.id = d.renglon_id
        join public.asientos a on a.id = r.asiento_id where a.libro_id = ${libro}) as dimensiones`);
  return fila;
}

async function crearAsistente(sujeto: string): Promise<ActorOperacion> {
  return conPostgres(async (bd) => {
    const [{ id: agente }] = await bd<{ id: string }[]>`
      insert into public.agentes (sujeto_id, persona_id, nombre, creado_por)
      values (${sujeto}, ${dueno.id}, 'Asistente 266', ${dueno.id}) returning id`;
    const [{ id: credencial }] = await bd<{ id: string }[]>`
      insert into finperz_privado.credenciales_mcp (sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${sujeto}, ${dueno.id}, 'Asistente 266', ${randomBytes(32).toString('hex')},
        statement_timestamp() + interval '1 day', ${agente}) returning id`;
    return { id: dueno.id, contexto: { actor_tipo: 'ia' as const, canal: 'mcp' as const,
      credencial_id: credencial, agente_id: agente }, confirmarSegundoFactor: async () => {} };
  });
}

const filaSql = (linea: number, extra: object = {}) => ({
  linea, fecha: '2026-11-22', concepto: `Control inventado ${linea}`, sentido: 'salida', importe: '100',
  cuenta: '1.1.01.01', motivo: null, ...extra,
});
const datosSql = (filas: object[]) => ({
  libro_id: libro, nombre_archivo: 'control.csv', huella: randomBytes(32).toString('hex'),
  lectura: { mapeo: MAPEO_EXT, primera_fila_son_datos: false }, incluir_lineas: [], filas,
});
const comoPersona = (tx: TransaccionPrueba) => comoUsuarioSQL(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
async function enSql(tx: TransaccionPrueba, operacion: string, datos: object) {
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  return respuesta;
}
const huellaSql = async (tx: TransaccionPrueba, importacion: string, ignorarSucursal = false, ignorarTurno = false) => {
  const [fila] = await tx<{ h: string }[]>`
    select md5(jsonb_agg(jsonb_build_array(p.id, p.contrapartida_id,
      ${ignorarSucursal ? tx`null::uuid` : tx`p.sucursal_id`}, ${ignorarTurno ? tx`null::uuid` : tx`p.turno_id`},
      p.comun_confirmado, p.motivo_comun) order by p.id)::text) as h
    from public.propuestas p where p.importacion_id = ${importacion} and p.asiento_id is null and not p.descartada`;
  return fila.h;
};

beforeAll(async () => {
  await prepararMotor();
  sesion = await entrar(`planilla-266-${randomUUID().slice(0, 8)}@example.com`, true);
  dueno = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  await op(dueno, 'responder_vos', { nombre: 'Titular Planilla 266', profesionales: [] });
  await op(dueno, 'responder_finanzas', { lleva_finanzas_personales: false });
  const negocio = await op<{ libro_id: string }>(dueno, 'responder_negocio', {
    lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Café Planilla 266', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  libro = negocio.libro_id;
  await op(dueno, 'fijar_fecha_arranque', { libro_id: libro, fecha_arranque: '2026-10-01' });
  centro = await op<Sucursal>(dueno, 'crear_sucursal', { libro_id: libro, nombre: 'Centro' });
  norte = await op<Sucursal>(dueno, 'crear_sucursal', { libro_id: libro, nombre: 'Norte' });
  sur = await op<Sucursal>(dueno, 'crear_sucursal', { libro_id: libro, nombre: 'Sur' });
  manana = await op<Turno>(dueno, 'crear_turno', { libro_id: libro, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14 });
  tarde = await op<Turno>(dueno, 'crear_turno', { libro_id: libro, nombre: 'Tarde', hora_desde: 14, hora_hasta: 22 });
  apagado = await op<Turno>(dueno, 'crear_turno', { libro_id: libro, nombre: 'Apagado' });
  await op(dueno, 'actualizar_turno', { libro_id: libro, turno_id: apagado.id, activa: false });
  await op(dueno, 'actualizar_sucursal', { libro_id: libro, sucursal_id: sur.id, activa: false });
  const plan = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select id, codigo from public.cuentas where libro_id = ${libro}`);
  cuentas = Object.fromEntries(plan.map((c) => [c.codigo, c.id]));

  const { id: sujetoAjeno } = await op<{ id: string }>(dueno, 'crear_sujeto', {
    nombre: `Ajeno 266 ${randomUUID().slice(0, 6)}`, tipo: 'persona_humana', cuit: '20123456786',
    condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [libroAjeno] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujetoAjeno} and nombre = 'Negocio'`);
  await op(dueno, 'cargar_plan_gastronomia', { libro_id: libroAjeno.id });
  const sucursalAjena = await op<Sucursal>(dueno, 'crear_sucursal', { libro_id: libroAjeno.id, nombre: 'Sucursal Ajena' });
  ajeno = { libro: libroAjeno.id, sucursal: sucursalAjena };
}, 60_000);
afterAll(liberarMotor);

test('planilla: columnas opcionales, nombres normalizados, Total/vacío y problemas con valor y aceptados', async () => {
  const archivo = csvExt(
    ['05/11/2026', 'Compra café', '-100', '1.1.01.01', '  céntro ', '  MAÑANA ', 'No', ''],
    ['06/11/2026', 'Alquiler', '-200', '1.1.01.01', 'Total', '', 'No', ''],
    ['07/11/2026', 'Compra común', '-300', '1.1.01.01', '', '', 'Sí', 'Compra para todos'],
    ['08/11/2026', 'Sucursal mala', '-400', '1.1.01.01', 'Sur', '', 'No', ''],
    ['09/11/2026', 'Turno malo', '-500', '1.1.01.01', 'Centro', 'Inexistente', 'No', ''],
    ['10/11/2026', 'Común con sucursal', '-600', '1.1.01.01', 'Centro', '', 'Sí', 'Motivo'],
    ['11/11/2026', 'Común sin motivo', '-700', '1.1.01.01', '', '', 'Sí', ''],
    ['12/11/2026', 'Motivo sin común', '-800', '1.1.01.01', '', '', 'No', 'Sobra'],
    ['13/11/2026', 'Turno apagado', '-900', '1.1.01.01', 'Centro', 'Apagado', 'No', ''],
    ['14/11/2026', 'Común rara', '-1000', '1.1.01.01', '', '', 'Talvez', ''],
    ['15/11/2026', 'Turno total', '-1100', '1.1.01.01', 'Centro', ' total ', 'No', ''],
  );
  const vista = await ver(archivo, { mapeo: MAPEO_EXT });
  const fila = (linea: number) => [...vista.listas, ...vista.con_problemas].find((f) => f.linea === linea)!;
  expect(fila(2)).toMatchObject({
    estado: 'lista', sucursal_id: centro.id, turno_id: manana.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(fila(3)).toMatchObject({ estado: 'lista', sucursal_id: null, turno_id: null, comun_confirmado: false });
  expect(fila(4)).toMatchObject({
    estado: 'lista', sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Compra para todos',
  });
  expect(fila(5)).toMatchObject({ estado: 'con_problema', sucursal_id: null });
  expect(fila(5).motivo).toContain('Sur');
  expect(fila(5).motivo).toContain('Centro');
  expect(fila(5).motivo).toContain('Norte');
  expect(fila(6)).toMatchObject({ estado: 'con_problema', turno_id: null });
  expect(fila(6).motivo).toContain('Inexistente');
  expect(fila(6).motivo).toContain('Mañana');
  expect(fila(6).motivo).toContain('Tarde');
  expect(fila(7).motivo).toMatch(/compra común.*sucursal/i);
  expect(fila(8).motivo).toMatch(/motivo/i);
  expect(fila(9).motivo).toMatch(/compra es común/i);
  expect(fila(10).motivo).toContain('Apagado');
  expect(fila(10).motivo).toContain('Tarde');
  expect(fila(11).motivo).toContain('Talvez');
  expect(fila(11).motivo).toContain('Sí');
  expect(fila(12)).toMatchObject({ estado: 'lista', sucursal_id: centro.id, turno_id: null });

  const importada = await subir(archivo, { mapeo: MAPEO_EXT });
  expect(importada.importadas).toBe(4);
  expect(importada.detalle.con_problemas.filter(({ entra }) => !entra)).toHaveLength(7);
  const guardadas = await propuestasDe(importada.id!);
  expect(guardadas.map((p) => p.linea)).toEqual([2, 3, 4, 12]);
  expect(guardadas[0]).toMatchObject({ sucursal_id: centro.id, turno_id: manana.id, comun_confirmado: false, motivo_comun: null });
  expect(guardadas[1]).toMatchObject({ sucursal_id: null, turno_id: null, comun_confirmado: false });
  expect(guardadas[2]).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Compra para todos',
  });
  expect(guardadas[3]).toMatchObject({ sucursal_id: centro.id, turno_id: null });
});

test('planilla: sin columnas nuevas funciona igual; repetidas ignoran las columnas y no pisan correcciones', async () => {
  const archivo = csv(['16/11/2026', 'Internet', '-100', '1.1.01.01']);
  const primera = await subir(archivo);
  expect(primera.importadas).toBe(1);
  expect((await propuestasDe(primera.id!))[0]).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: false, motivo_comun: null,
  });
  const [prop] = await propuestasDe(primera.id!);
  await op(dueno, 'corregir_propuesta', { propuesta_id: prop.id, sucursal_id: centro.id, turno_id: manana.id });

  const conExtras = csvExt(['16/11/2026', 'Internet', '-100', '1.1.01.01', 'Norte', 'Tarde', 'No', '']);
  const vista = await ver(conExtras, { mapeo: MAPEO_EXT });
  expect(vista.repetidas.map(({ linea, estado }) => [linea, estado])).toEqual([[2, 'ya_importada']]);
  const segunda = await subir(conExtras, { mapeo: MAPEO_EXT });
  expect(segunda.importadas).toBe(0);
  expect(segunda.id).toBeNull();
  expect((await propuestasDe(primera.id!))[0]).toMatchObject({
    sucursal_id: centro.id, turno_id: manana.id, comun_confirmado: false, motivo_comun: null,
  });

  const dobles = csvExt(
    ['17/11/2026', 'Igual aunque cambie sucursal', '-100', '1.1.01.01', 'Centro', 'Mañana', 'No', ''],
    ['17/11/2026', 'Igual aunque cambie sucursal', '-100', '1.1.01.01', 'Norte', 'Tarde', 'No', ''],
  );
  const vistaDobles = await ver(dobles, { mapeo: MAPEO_EXT });
  expect(vistaDobles.listas.map(({ linea }) => linea)).toEqual([2]);
  expect(vistaDobles.repetidas.map(({ linea, estado }) => [linea, estado])).toEqual([[3, 'repetida_en_archivo']]);
  expect((await subir(dobles, { mapeo: MAPEO_EXT })).importadas).toBe(1);
});

test('lote: guarda y confirma dimensiones juntas, la lectura las devuelve y el reintento no duplica', async () => {
  const archivo = csvExt(
    ['20/11/2026', 'Gasto lote', '-100', '1.1.01.01', 'Centro', 'Mañana', 'No', ''],
    ['20/11/2026', 'Compra lote', '-200', '1.1.01.01', '', '', 'Sí', 'Motivo original'],
    ['20/11/2026', 'Venta lote', '300', '1.1.01.01', 'Norte', 'Tarde', 'No', ''],
  );
  const importada = await subir(archivo, { mapeo: MAPEO_EXT });
  expect(importada.importadas).toBe(3);
  const [fila2, fila3, fila4] = await propuestasDe(importada.id!);

  const bandeja = await consultarBandeja(dueno, libro, 'pendiente');
  const leidas = bandeja.propuestas.filter((p) => p.importacion_id === importada.id);
  expect(leidas.map((p) => ({
    linea: p.linea, sucursal_id: p.sucursal_id, sucursal_nombre: p.sucursal_nombre,
    turno_id: p.turno_id, turno_nombre: p.turno_nombre,
    comun_confirmado: p.comun_confirmado, motivo_comun: p.motivo_comun,
  }))).toEqual([
    { linea: 2, sucursal_id: centro.id, sucursal_nombre: 'Centro', turno_id: manana.id, turno_nombre: 'Mañana', comun_confirmado: false, motivo_comun: null },
    { linea: 3, sucursal_id: null, sucursal_nombre: null, turno_id: null, turno_nombre: null, comun_confirmado: true, motivo_comun: 'Motivo original' },
    { linea: 4, sucursal_id: norte.id, sucursal_nombre: 'Norte', turno_id: tarde.id, turno_nombre: 'Tarde', comun_confirmado: false, motivo_comun: null },
  ]);

  const huella = (await huellaDe(importada.id!))!;
  expect(huella).toMatch(/^[0-9a-f]{32}$/);
  const datos = {
    libro_id: libro, importacion_id: importada.id!, huella,
    asignaciones: [
      { id: fila2.id, cuenta: cuentas['5.3.02'], sucursal_id: norte.id, turno_id: tarde.id },
      { id: fila3.id, cuenta: cuentas['5.1.01'], comun_confirmado: true, motivo_comun: 'Motivo actualizado', turno_id: null },
      { id: fila4.id, cuenta: cuentas['4.1.01'], sucursal_id: centro.id, turno_id: manana.id, comun_confirmado: false, motivo_comun: null },
    ],
  };
  const clave = randomUUID();
  expect(await guardarYConfirmarLotePlanilla(dueno, clave, datos)).toEqual({ confirmadas: 3 });
  const [g2, g3, g4] = await propuestasDe(importada.id!);
  expect(g2).toMatchObject({
    contrapartida_id: cuentas['5.3.02'], sucursal_id: norte.id, turno_id: tarde.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(g3).toMatchObject({
    contrapartida_id: cuentas['5.1.01'], sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Motivo actualizado',
  });
  expect(g4).toMatchObject({
    contrapartida_id: cuentas['4.1.01'], sucursal_id: centro.id, turno_id: manana.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(g2.asiento_id).toBeTruthy(); expect(g3.asiento_id).toBeTruthy(); expect(g4.asiento_id).toBeTruthy();

  const f2 = await filasDeAsiento(g2.asiento_id!);
  expect(f2.find((f) => f.codigo === '5.3.02')).toMatchObject({
    sucursal_id: norte.id, turno_id: tarde.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(f2.find((f) => f.codigo === '1.1.01.01')).toMatchObject({ sucursal_id: null, turno_id: null });
  const f3 = await filasDeAsiento(g3.asiento_id!);
  expect(f3.find((f) => f.codigo === '5.1.01')).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Motivo actualizado',
  });
  expect(f3.find((f) => f.codigo === '1.1.01.01')).toMatchObject({ sucursal_id: null, turno_id: null });
  const f4 = await filasDeAsiento(g4.asiento_id!);
  expect(f4.find((f) => f.codigo === '4.1.01')).toMatchObject({
    sucursal_id: centro.id, turno_id: manana.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(f4.find((f) => f.codigo === '1.1.01.01')).toMatchObject({ sucursal_id: null, turno_id: null });

  const antes = await conteos();
  expect(await guardarYConfirmarLotePlanilla(dueno, clave, {
    ...datos, asignaciones: [...datos.asignaciones].reverse(),
  })).toEqual({ confirmadas: 3 });
  expect(await conteos()).toEqual(antes);
  await expect(guardarYConfirmarLotePlanilla(dueno, clave, {
    ...datos, asignaciones: [{ ...datos.asignaciones[0], sucursal_id: centro.id }],
  })).rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await conteos()).toEqual(antes);
});

test('huella del lote cambia con sucursal, turno, marca y motivo; un lote viejo se rechaza sin cambios', async () => {
  const importada = await subir(csv(['21/11/2026', 'Huella dimensiones', '-100', '1.1.01.01']));
  const [prop] = await propuestasDe(importada.id!);
  const huellas = [await huellaDe(importada.id!)];
  await op(dueno, 'corregir_propuesta', { propuesta_id: prop.id, sucursal_id: centro.id });
  huellas.push(await huellaDe(importada.id!));
  await op(dueno, 'corregir_propuesta', { propuesta_id: prop.id, turno_id: manana.id });
  huellas.push(await huellaDe(importada.id!));
  await op(dueno, 'corregir_propuesta', {
    propuesta_id: prop.id, sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Motivo uno',
  });
  huellas.push(await huellaDe(importada.id!));
  await op(dueno, 'corregir_propuesta', { propuesta_id: prop.id, motivo_comun: 'Motivo dos' });
  huellas.push(await huellaDe(importada.id!));
  expect(new Set(huellas).size).toBe(5);

  const antes = await conteos();
  await expect(guardarYConfirmarLotePlanilla(dueno, randomUUID(), {
    libro_id: libro, importacion_id: importada.id!, huella: huellas[0]!,
    asignaciones: [{ id: prop.id, cuenta: cuentas['5.1.01'] }],
  })).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('El lote cambió') });
  expect(await conteos()).toEqual(antes);
  expect((await propuestasDe(importada.id!))[0]).toMatchObject({ contrapartida_id: null, asiento_id: null });

  expect(await guardarYConfirmarLotePlanilla(dueno, randomUUID(), {
    libro_id: libro, importacion_id: importada.id!, huella: huellas.at(-1)!,
    asignaciones: [{ id: prop.id, cuenta: cuentas['5.1.01'] }],
  })).toEqual({ confirmadas: 1 });
});

test('lote atómico: rechaza compra común fuera de 5.1.01, no resultado, sucursal ajena o inactiva sin cambios', async () => {
  const importada = await subir(csv(
    ['23/11/2026', 'Rechazo común', '-100', '1.1.01.01'],
    ['23/11/2026', 'Rechazo cuenta', '-200', '1.1.01.01'],
    ['23/11/2026', 'Rechazo sucursal', '-300', '1.1.01.01'],
    ['23/11/2026', 'Rechazo inactiva', '-400', '1.1.01.01'],
  ));
  const filas = await propuestasDe(importada.id!);
  const huella = (await huellaDe(importada.id!))!;
  const lote = (asignaciones: object[]) => guardarYConfirmarLotePlanilla(dueno, randomUUID(), {
    libro_id: libro, importacion_id: importada.id!, huella, asignaciones,
  });
  const antes = await conteos();
  const sinCambios = async () => {
    expect(await conteos()).toEqual(antes);
    expect((await propuestasDe(importada.id!)).every((p) => p.contrapartida_id === null && p.asiento_id === null)).toBe(true);
  };
  await expect(lote([
    { id: filas[0].id, cuenta: cuentas['5.3.02'], sucursal_id: centro.id },
    { id: filas[1].id, cuenta: cuentas['5.3.02'], comun_confirmado: true, motivo_comun: 'No es 5.1.01' },
  ])).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('5.1.01') });
  await sinCambios();
  await expect(lote([
    { id: filas[0].id, cuenta: cuentas['5.3.02'] },
    { id: filas[1].id, cuenta: cuentas['2.1.01.01'], sucursal_id: centro.id },
  ])).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('resultado') });
  await sinCambios();
  await expect(lote([
    { id: filas[0].id, cuenta: cuentas['5.3.02'] },
    { id: filas[1].id, cuenta: cuentas['5.3.02'] },
    { id: filas[2].id, cuenta: cuentas['5.3.02'], sucursal_id: ajeno.sucursal.id },
  ])).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('sucursal') });
  await sinCambios();
  await op(dueno, 'actualizar_sucursal', { libro_id: libro, sucursal_id: centro.id, activa: false });
  await expect(lote([
    { id: filas[0].id, cuenta: cuentas['5.3.02'], sucursal_id: centro.id },
  ])).rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('desactivada') });
  await op(dueno, 'actualizar_sucursal', { libro_id: libro, sucursal_id: centro.id, activa: true });
  await sinCambios();

  const conSucursal = await subir(csvExt(
    ['23/11/2026', 'Sucursal existente a no resultado', '-500', '1.1.01.01', 'Centro', 'Mañana', 'No', ''],
  ), { mapeo: MAPEO_EXT });
  const [propConSucursal] = await propuestasDe(conSucursal.id!);
  const antesConSucursal = await conteos();
  await expect(guardarYConfirmarLotePlanilla(dueno, randomUUID(), {
    libro_id: libro, importacion_id: conSucursal.id!, huella: (await huellaDe(conSucursal.id!))!,
    asignaciones: [{ id: propConSucursal.id, cuenta: cuentas['2.1.01.01'] }],
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('resultado') });
  expect(await conteos()).toEqual(antesConSucursal);
  expect((await propuestasDe(conSucursal.id!))[0]).toMatchObject({ contrapartida_id: null, asiento_id: null });
});

test('controles negativos en rojo: huella sin sucursal, sucursal ajena y confirmación sin copia', async () => {
  // 1) Si la huella ignora la sucursal, cambia la sucursal después de mostrarla y la confirmación no lo detecta.
  await expect(enTransaccionDePrueba(async (tx) => {
    await comoPersona(tx);
    const importada = await enSql(tx, 'importar_planilla', datosSql([filaSql(2, { sucursal: 'Centro' })]));
    const [prop] = await tx<{ id: string }[]>`select id from public.propuestas where importacion_id = ${String(importada.id)}`;
    const huella = await huellaSql(tx, String(importada.id), true);
    await enSql(tx, 'corregir_propuesta', { propuesta_id: prop.id, sucursal_id: norte.id });
    await tx`reset role`;
    const [{ def }] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.guardar_y_confirmar_lote_planilla(uuid,jsonb)'::regprocedure) as def`;
    const sinSuc = def.replace('p.sucursal_id, p.turno_id', 'null::uuid, p.turno_id');
    expect(sinSuc).not.toBe(def);
    await tx.unsafe(sinSuc);
    await comoPersona(tx);
    const resultado = await enSql(tx, 'guardar_y_confirmar_lote_planilla', {
      libro_id: libro, importacion_id: importada.id, huella,
      asignaciones: [{ id: prop.id, cuenta: cuentas['5.3.02'] }],
    }).then((r) => ({ confirmadas: Number(r.confirmadas) }), (error: { code?: string }) => ({ code: error.code }));
    if ('confirmadas' in resultado) {
      throw new Error(`RED-HUELLA confirmó un lote cambiado (${resultado.confirmadas})`);
    }
    expect(resultado).toMatchObject({ code: 'FZ409' });
  })).rejects.toThrow(/RED-HUELLA/);

  // 2) Si se saca el chequeo de pertenencia al libro, la sucursal ajena entra por la FK como otro error.
  await expect(enTransaccionDePrueba(async (tx) => {
    await comoPersona(tx);
    const importada = await enSql(tx, 'importar_planilla', datosSql([filaSql(2)]));
    const [prop] = await tx<{ id: string }[]>`select id from public.propuestas where importacion_id = ${String(importada.id)}`;
    await tx`reset role`;
    const [{ def }] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.corregir_dimensiones_propuesta(uuid,jsonb)'::regprocedure) as def`;
    const sinChequeo = def.replace(
      /if v_sucursal is not null and not exists[\s\S]*?La sucursal no pertenece a este libro\.[\s\S]*?end if;/, '');
    expect(sinChequeo).not.toBe(def);
    await tx.unsafe(sinChequeo);
    await comoPersona(tx);
    const error = await enSql(tx, 'corregir_propuesta', { propuesta_id: prop.id, sucursal_id: ajeno.sucursal.id })
      .then(() => ({ code: 'SIN_ERROR' }), (falla: { code?: string }) => falla);
    if ((error as { code?: string }).code !== 'FZ400') {
      throw new Error(`RED-AJENA devolvió ${(error as { code?: string }).code}`);
    }
    expect(error).toMatchObject({ code: 'FZ400', message: expect.stringContaining('La sucursal no pertenece') });
  })).rejects.toThrow(/RED-AJENA/);

  // 3) Si confirmar no copia dimensiones, el renglón no las tiene.
  await expect(enTransaccionDePrueba(async (tx) => {
    await comoPersona(tx);
    const importada = await enSql(tx, 'importar_planilla', datosSql([filaSql(2, { sucursal: 'Centro' })]));
    const [prop] = await tx<{ id: string }[]>`select id from public.propuestas where importacion_id = ${String(importada.id)}`;
    const huella = await huellaSql(tx, String(importada.id));
    await tx`reset role`;
    const [{ def }] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.confirmar_propuestas(uuid,jsonb)'::regprocedure) as def`;
    const sinCopia = def.replaceAll(/\s*perform finperz_privado\.copiar_dimensiones_propuesta\([^\n]*\n/g, '');
    expect(sinCopia).not.toBe(def);
    await tx.unsafe(sinCopia);
    await comoPersona(tx);
    await enSql(tx, 'guardar_y_confirmar_lote_planilla', {
      libro_id: libro, importacion_id: importada.id, huella,
      asignaciones: [{ id: prop.id, cuenta: cuentas['5.3.02'], sucursal_id: centro.id }],
    });
    const [dim] = await tx<{ sucursal_id: string | null }[]>`
      select d.sucursal_id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
        left join public.renglones_dimensiones d on d.renglon_id = r.id
      where r.asiento_id = (select asiento_id from public.propuestas where id = ${prop.id}) and c.codigo = '5.3.02'`;
    if (dim?.sucursal_id !== centro.id) {
      throw new Error(`RED-COPIA dejó la sucursal en ${String(dim?.sucursal_id)}`);
    }
  })).rejects.toThrow(/RED-COPIA/);
});

test('confirmación general rechaza dimensiones de planilla contra cuenta no de resultado sin asientos ni dimensiones', async () => {
  const impA = await subir(csvExt(
    ['26/11/2026', 'Cuenta sola a pasivo', '-100', '1.1.01.01', 'Centro', 'Mañana', 'No', ''],
  ), { mapeo: MAPEO_EXT });
  const [propA] = await propuestasDe(impA.id!);
  await op(dueno, 'corregir_propuesta', { propuesta_id: propA.id, contrapartida_id: cuentas['2.1.01.01'] });
  const antesA = await conteos();
  await expect(op(dueno, 'confirmar_propuestas', { libro_id: libro, propuestas: [propA.id] }))
    .rejects.toMatchObject({ codigo: 'entrada', message: expect.stringMatching(/línea 2.*Cuenta sola a pasivo.*resultado/i) });
  await expect(op(dueno, 'corregir_propuesta', {
    propuesta_id: propA.id, contrapartida_id: cuentas['2.1.01.01'], confirmar: true,
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('resultado') });
  expect(await conteos()).toEqual(antesA);
  expect((await propuestasDe(impA.id!))[0]).toMatchObject({
    contrapartida_id: cuentas['2.1.01.01'], asiento_id: null, sucursal_id: centro.id,
  });

  const base = await subir(csv(['26/11/2026', 'Origen regla pasivo', '-100', '1.1.01.01']));
  const [propBase] = await propuestasDe(base.id!);
  await op(dueno, 'corregir_propuesta', {
    propuesta_id: propBase.id, contrapartida_id: cuentas['2.1.01.01'], ensenar_regla: 'origen regla pasivo',
  });
  const impB = await subir(csvExt(
    ['26/11/2026', 'Origen regla pasivo compra', '-200', '1.1.01.01', 'Centro', 'Mañana', 'No', ''],
  ), { mapeo: MAPEO_EXT });
  const [propB] = await propuestasDe(impB.id!);
  expect(propB).toMatchObject({ contrapartida_id: cuentas['2.1.01.01'], sucursal_id: centro.id });
  const antesB = await conteos();
  await expect(op(dueno, 'confirmar_propuestas', { libro_id: libro, propuestas: [propB.id] }))
    .rejects.toMatchObject({ codigo: 'entrada', message: expect.stringMatching(/línea 2.*Origen regla pasivo compra.*resultado/i) });
  expect(await conteos()).toEqual(antesB);
  expect((await propuestasDe(impB.id!))[0]).toMatchObject({ contrapartida_id: cuentas['2.1.01.01'], asiento_id: null });
});

test('huella del lote no colisiona con comas ni dos puntos en el motivo', async () => {
  const importada = await subir(csvExt(
    ['27/11/2026', 'Colisión A', '-100', '1.1.01.01', '', '', 'Sí', 'A'],
    ['27/11/2026', 'Colisión B', '-200', '1.1.01.01', '', '', 'No', ''],
  ), { mapeo: MAPEO_EXT });
  const [p1, p2] = [...await propuestasDe(importada.id!)].sort((a, b) => a.id.localeCompare(b.id));
  if (!p1.comun_confirmado || p1.motivo_comun !== 'A') {
    await op(dueno, 'corregir_propuesta', {
      propuesta_id: p1.id, sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'A',
    });
  }
  if (p2.comun_confirmado || p2.motivo_comun !== null) {
    await op(dueno, 'corregir_propuesta', {
      propuesta_id: p2.id, sucursal_id: null, turno_id: null, comun_confirmado: false, motivo_comun: null,
    });
  }
  const antes = (await huellaDe(importada.id!))!;
  await op(dueno, 'descartar_propuesta_planilla', { libro_id: libro, propuesta_id: p2.id });
  await op(dueno, 'corregir_propuesta', { propuesta_id: p1.id, motivo_comun: `A,${p2.id}:-:-:-:false:-` });
  const despues = (await huellaDe(importada.id!))!;
  expect(despues).not.toBe(antes);
  const conteo = await conteos();
  await expect(guardarYConfirmarLotePlanilla(dueno, randomUUID(), {
    libro_id: libro, importacion_id: importada.id!, huella: antes,
    asignaciones: [{ id: p1.id, cuenta: cuentas['5.1.01'] }],
  })).rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await conteos()).toEqual(conteo);
  expect(await guardarYConfirmarLotePlanilla(dueno, randomUUID(), {
    libro_id: libro, importacion_id: importada.id!, huella: despues,
    asignaciones: [{ id: p1.id, cuenta: cuentas['5.1.01'] }],
  })).toEqual({ confirmadas: 1 });
});

test('límite de sucursal y turno alineado y mapeo canónico sin alias', async () => {
  const sucursalLarga = `Sucursal ${'x'.repeat(311)}`;
  const turnoLargo = `Turno ${'y'.repeat(314)}`;
  const archivo = csvExt(
    ['28/11/2026', 'Válida límite', '-100', '1.1.01.01', 'Centro', 'Mañana', 'No', ''],
    ['28/11/2026', 'Sucursal 320', '-200', '1.1.01.01', sucursalLarga, '', 'No', ''],
    ['28/11/2026', 'Turno 320', '-300', '1.1.01.01', '', turnoLargo, 'No', ''],
  );
  const vista = await ver(archivo, { mapeo: MAPEO_EXT });
  expect(vista.listas.map((f) => f.linea)).toEqual([2]);
  expect(vista.con_problemas.map((f) => f.linea)).toEqual([3, 4]);
  expect(vista.con_problemas[0].motivo).toContain('…');
  expect(vista.con_problemas[1].motivo).toContain('…');
  const importada = await subir(archivo, { mapeo: MAPEO_EXT });
  expect(importada.importadas).toBe(1);
  expect(importada.detalle.con_problemas.map((f) => f.linea)).toEqual([3, 4]);
  expect((await propuestasDe(importada.id!)).map((p) => p.linea)).toEqual([2]);
  await expect(ver(csv(['29/11/2026', 'Alias', '-100', '1.1.01.01']), {
    mapeo: { ...MAPEO_EXT, sucursal_id: 4 },
  })).rejects.toMatchObject({ codigo: 'entrada' });
});

test('IA: no importa, corrige ni confirma la planilla; una persona crea el lote y REST y MCP aplican las mismas reglas', async () => {
  const [sujeto] = await conPostgres((bd) => bd<{ sujeto_id: string }[]>`
    select sujeto_id from public.libros where id = ${libro}`);
  const ia = await crearAsistente(sujeto.sujeto_id);
  const archivo = csvExt(['24/11/2026', 'Planilla IA', '-100', '1.1.01.01', 'Centro', 'Mañana', 'No', '']);
  const antes = await conteos();
  await expect(operacionMcp('importar_planilla').ejecutar(ia, pedido(archivo, { mapeo: MAPEO_EXT }), randomUUID()))
    .rejects.toMatchObject({ codigo: 'prohibido' });
  expect(await conteos()).toEqual(antes);
  const importada = await subir(archivo, { mapeo: MAPEO_EXT });
  expect(importada.importadas).toBe(1);
  const [prop] = await propuestasDe(importada.id!);
  expect(prop).toMatchObject({ sucursal_id: centro.id, turno_id: manana.id, contrapartida_id: null, asiento_id: null });
  const huella = (await huellaDe(importada.id!))!;
  await expect(operacionMcp('confirmar_lote_planilla').ejecutar(ia, {
    libro_id: libro, importacion_id: importada.id!,
  }, randomUUID())).rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(op(ia, 'guardar_y_confirmar_lote_planilla', {
    libro_id: libro, importacion_id: importada.id!, huella,
    asignaciones: [{ id: prop.id, cuenta: cuentas['5.3.02'] }],
  })).rejects.toMatchObject({ codigo: 'prohibido' });
  await expect(op(ia, 'corregir_propuesta', { propuesta_id: prop.id, sucursal_id: norte.id }))
    .rejects.toMatchObject({ codigo: 'prohibido' });
  expect((await propuestasDe(importada.id!))[0]).toMatchObject({ contrapartida_id: null, asiento_id: null, sucursal_id: centro.id });
  expect((await conteos()).asientos).toBe(antes.asientos);

  const propRest = (await propuestasDe(importada.id!))[0];
  await conEstado(corregirPropuestaRuta(solicitud(sesion.token, `/propuestas/${propRest.id}`, 'PATCH', {
    sucursal_id: norte.id,
  }), contexto(propRest.id)), 200);
  expect((await propuestasDe(importada.id!))[0].sucursal_id).toBe(norte.id);
});

test('mes cerrado: la fila queda con problema y el lote rechaza todo sin cambios a medias', async () => {
  const importada = await subir(csv(['10/12/2026', 'Diciembre abierto', '-100', '1.1.01.01']));
  const [prop] = await propuestasDe(importada.id!);
  const huella = (await huellaDe(importada.id!))!;
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`alter table public.periodos disable trigger user`;
    await tx`insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
      values (${libro}, '2026-12-01'::date, 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueña Ejemplo', now())`;
    await tx`alter table public.periodos enable trigger user`;
  }));
  const vista = await ver(csv(['11/12/2026', 'Diciembre cerrado', '-100', '1.1.01.01']));
  expect(vista.con_problemas).toEqual([expect.objectContaining({
    linea: 2, estado: 'con_problema', motivo: expect.stringContaining('cerrado'),
  })]);
  expect((await subir(csv(['11/12/2026', 'Diciembre cerrado', '-100', '1.1.01.01']))).importadas).toBe(0);
  const antes = await conteos();
  await expect(guardarYConfirmarLotePlanilla(dueno, randomUUID(), {
    libro_id: libro, importacion_id: importada.id!, huella,
    asignaciones: [{ id: prop.id, cuenta: cuentas['5.3.02'], sucursal_id: centro.id }],
  })).rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await conteos()).toEqual(antes);
  expect((await propuestasDe(importada.id!))[0]).toMatchObject({
    contrapartida_id: null, asiento_id: null, sucursal_id: null,
  });
});

test('mensaje de sucursal y turno inexistente lista hasta 20 aceptados y «y N más»', async () => {
  for (let i = 1; i <= 21; i += 1) {
    await op(dueno, 'crear_sucursal', { libro_id: libro, nombre: `Extra ${i}` });
    await op(dueno, 'crear_turno', { libro_id: libro, nombre: `Extra turno ${i}` });
  }
  const vista = await ver(csvExt(
    ['30/11/2026', 'Fuera de lista', '-100', '1.1.01.01', 'No existe 266', 'No existe turno 266', 'No', ''],
  ), { mapeo: MAPEO_EXT });
  const motivo = vista.con_problemas[0].motivo ?? '';
  expect(motivo).toContain('y 3 más');
  expect((motivo.match(/«Extra \d+»/g) ?? [])).toHaveLength(18);
  expect((motivo.match(/«Extra turno \d+»/g) ?? [])).toHaveLength(18);
  expect(motivo).not.toContain('Extra 21');
  expect(motivo).toContain('vacío/«Total»');
});

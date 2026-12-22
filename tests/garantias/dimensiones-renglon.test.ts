// EERR 2b (#256): dimensiones por renglón, compra común con motivo, reclasificación y reversas (criterio 11).
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  aprobarCierre, ejecutarComando, listarMapeoCajasFudo, prepararCierre, revertirResumenVentasFudo,
  UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion,
} from './entorno';

type Comando = Parameters<typeof ejecutarComando>[1];
vi.setConfig({ testTimeout: 20_000 });
type Libro = { sujeto: string; libro: string };
type Sucursal = { id: string; nombre: string; orden: number; activa: boolean };
type Turno = { id: string; nombre: string; orden: number; activa: boolean };
type Dimension = {
  renglon_id: string; libro_id: string; sucursal_id: string | null; turno_id: string | null;
  comun_confirmado: boolean; motivo_comun: string | null;
};
type Mapeo = { id: string; libro_id: string; caja_fudo: string; sucursal_id: string | null; turno_id: string | null };
type Escenario = {
  sujeto: string; libro: string; cuentas: Record<string, string>;
  centro: Sucursal; norte: Sucursal; manana: Turno; tarde: Turno;
};

let dueno: Sesion;
let contador: Sesion;
let lectura: Sesion;
let tercero: Sesion;
let actorDueno: UsuarioAutenticado;
let actorContador: UsuarioAutenticado;
let actorLectura: UsuarioAutenticado;
let actorTercero: UsuarioAutenticado;
let actorIa: ActorOperacion;

const MIGRACION = readFileSync(
  new URL('../../supabase/migrations/20261224130000_dimensiones_renglon.sql', import.meta.url), 'utf8',
);
const MIGRACION_SIN_TRANSACCION = MIGRACION.replace(/^\s*begin;\s*$/m, '').replace(/^\s*commit;\s*$/m, '');
const BLOQUE_COPIA_REVERSA = `\n\n  insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, turno_id, comun_confirmado, motivo_comun, actualizado_por)
  select r_rev.id, v_original.libro_id, d.sucursal_id, d.turno_id, d.comun_confirmado, d.motivo_comun, auth.uid()
  from public.renglones r_orig
  join public.renglones_dimensiones d on d.renglon_id = r_orig.id
  join public.renglones r_rev on r_rev.asiento_id = v_reversa.id and r_rev.orden = r_orig.orden
  where r_orig.asiento_id = p_asiento;`;
const LINEA_COMANDO_256 = `\n    when 'reclasificar_dimension_renglon' then respuesta := finperz_privado.reclasificar_dimension_renglon((p_datos->>'libro_id')::uuid, p_datos);`;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`dimensiones-dueno-${randomUUID()}@example.com`, true);
  contador = await entrar(`dimensiones-contador-${randomUUID()}@example.com`, true);
  lectura = await entrar(`dimensiones-lectura-${randomUUID()}@example.com`, true);
  tercero = await entrar(`dimensiones-tercero-${randomUUID()}@example.com`, true);
  actorDueno = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorContador = await UsuarioAutenticado.desdeToken(contador.token, 'app');
  actorLectura = await UsuarioAutenticado.desdeToken(lectura.token, 'app');
  actorTercero = await UsuarioAutenticado.desdeToken(tercero.token, 'app');
  actorIa = { id: dueno.id, contexto: { actor_tipo: 'ia', canal: 'mcp' }, confirmarSegundoFactor: async () => {} };
  await conPostgres((bd) => bd`insert into public.usuarios (id) values (${contador.id}), (${lectura.id})
    on conflict do nothing`);
}, 60_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(
  actor: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID(),
) {
  return ejecutarComando(actor, comando, clave, datos) as Promise<T>;
}

async function crearLibro(actor = actorDueno, cuit = '20123456786', nombre = `Empresa ${randomUUID().slice(0, 8)}`): Promise<Libro> {
  const { id: sujeto } = await op<{ id: string }>(actor, 'crear_sujeto', {
    nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
  });
  const [fila] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.libros where sujeto_id = ${sujeto} and nombre = 'Negocio'`);
  await op(actor, 'cargar_plan_gastronomia', { libro_id: fila.id });
  return { sujeto, libro: fila.id };
}

async function compartirConProfesionalYLectura(sujeto: string) {
  await conPostgres(async (bd) => {
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos, especialidad)
      values (${sujeto}, ${contador.id}, 'profesional', array['ver', 'confirmar_propuestas', 'aprobar_cierre'], 'contador')
      on conflict do nothing`;
    await bd`insert into public.membresias (sujeto_id, usuario_id, rol, permisos)
      values (${sujeto}, ${lectura.id}, 'lectura', array['ver']) on conflict do nothing`;
  });
}

async function crearEscenario(): Promise<Escenario> {
  const { sujeto, libro } = await crearLibro();
  const filas = await conPostgres((bd) => bd<{ codigo: string; id: string }[]>`
    select codigo, id from public.cuentas where libro_id = ${libro}`);
  const cuentas = Object.fromEntries(filas.map((f) => [f.codigo, f.id]));
  const centro = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Centro' });
  const norte = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Norte' });
  const manana = await op<Turno>(actorDueno, 'crear_turno', {
    libro_id: libro, nombre: 'Mañana', hora_desde: 8, hora_hasta: 14,
  });
  const tarde = await op<Turno>(actorDueno, 'crear_turno', {
    libro_id: libro, nombre: 'Tarde', hora_desde: 14, hora_hasta: 22,
  });
  return { sujeto, libro, cuentas, centro, norte, manana, tarde };
}

async function crearAsiento(libro: string, cuentas: Record<string, string>, fecha: string, codigo: string, actor: ActorOperacion = actorDueno) {
  const esEgreso = codigo.startsWith('5.');
  const contrapartida = '1.1.01.01';
  const renglones = esEgreso
    ? [{ cuenta_id: cuentas[codigo], debe: '1000' }, { cuenta_id: cuentas[contrapartida], haber: '1000' }]
    : [{ cuenta_id: cuentas[contrapartida], debe: '1000' }, { cuenta_id: cuentas[codigo], haber: '1000' }];
  const { id: asientoId } = await op<{ id: string; numero: number }>(actor, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo: 'Movimiento inventado #256', renglones,
  });
  const [renglon] = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asientoId} and c.codigo = ${codigo}`);
  return { asientoId, renglonId: renglon.id };
}

function reclasificar(
  libro: string, renglon_id: string, datos: object, actor: ActorOperacion = actorDueno, clave: unknown = randomUUID(),
) {
  return op<Dimension>(actor, 'reclasificar_dimension_renglon', { libro_id: libro, renglon_id, ...datos }, clave);
}

async function cerrarMes(libro: string, mes: string) {
  await conPostgres((bd) => bd`
    insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    values (${libro}, ${`${mes}-01`}::date, 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueña de Ejemplo', now())`);
}

async function crearPropuesta(
  libro: string, cuentas: Record<string, string>, contrapartida = '5.1.01', fecha = '2026-01-15',
) {
  return conPostgres(async (bd) => {
    let id = '';
    await bd.begin(async (tx) => {
      const [imp] = await tx<{ id: string }[]>`
        insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas,
          importado_por, actor_tipo, canal)
        values (${libro}, 'csv_generico', ${randomBytes(32).toString('hex')}, 'propuesta-inventada.csv',
          ${cuentas['1.1.01.01']}, 1, ${dueno.id}, 'persona', 'api') returning id`;
      const [prop] = await tx<{ id: string }[]>`
        insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
          cuenta_origen_id, contrapartida_id)
        values (${libro}, ${imp.id}, 2, ${fecha}::date, 'Compra inventada', 'salida', 1000,
          ${cuentas['1.1.01.01']}, ${cuentas[contrapartida]}) returning id`;
      id = prop.id;
    });
    return id;
  });
}

async function comoActorSql(
  tx: TransaccionPrueba, actorId: string, contexto: { actor_tipo: string; canal: string }, aal = 'aal2',
) {
  await comoUsuarioSQL(tx, actorId, contexto, aal);
}

function ejecutarEnSql(tx: TransaccionPrueba, operacion: string, datos: object, clave: string = randomUUID()) {
  return tx`select * from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
}

async function dimensionDe(renglonId: string): Promise<Dimension | null> {
  const [fila] = await conPostgres((bd) => bd<Dimension[]>`
    select renglon_id, libro_id, sucursal_id, turno_id, comun_confirmado, motivo_comun
    from public.renglones_dimensiones where renglon_id = ${renglonId}`);
  return fila ?? null;
}

async function crearResumenAgente(libro: string, sujeto: string, asientoId: string, fecha: string) {  await conPostgres(async (bd) => {
    const [{ id: agente }] = await bd<{ id: string }[]>`
      insert into public.agentes (sujeto_id, persona_id, nombre, creado_por)
      values (${sujeto}, ${dueno.id}, 'Asistente 256', ${dueno.id}) returning id`;
    const [{ id: credencial }] = await bd<{ id: string }[]>`
      insert into finperz_privado.credenciales_mcp (sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${sujeto}, ${dueno.id}, 'Asistente 256', ${randomBytes(32).toString('hex')},
        statement_timestamp() + interval '1 day', ${agente}) returning id`;
    const [{ id: permiso }] = await bd<{ id: string }[]>`
      insert into public.permisos_agente (sujeto_id, agente_id, libro_id, tarea, otorgado_por)
      values (${sujeto}, ${agente}, ${libro}, 'confirmar_resumen_ventas_fudo', ${dueno.id}) returning id`;
    await bd`insert into public.resumenes_agente (libro_id, fecha, asiento_id, agente_id, agente_nombre,
      credencial_id, permiso_id, otorgado_por, persona_id)
      values (${libro}, ${fecha}::date, ${asientoId}, ${agente}, 'Asistente 256', ${credencial}, ${permiso},
        ${dueno.id}, ${dueno.id})`;
  });
}

function dimensionesDeAsiento(asientoId: string) {
  return conPostgres((bd) => bd<{
    orden: number; codigo: string; sucursal_id: string | null; turno_id: string | null;
    comun_confirmado: boolean | null; motivo_comun: string | null;
  }[]>`
    select r.orden, c.codigo, d.sucursal_id, d.turno_id, d.comun_confirmado, d.motivo_comun
    from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    left join public.renglones_dimensiones d on d.renglon_id = r.id
    where r.asiento_id = ${asientoId} order by r.orden`);
}
const soloDimensiones = (filas: Awaited<ReturnType<typeof dimensionesDeAsiento>>) =>
  filas.map(({ sucursal_id, turno_id, comun_confirmado, motivo_comun }) =>
    ({ sucursal_id, turno_id, comun_confirmado, motivo_comun }));

test('dimensiones: sucursal, turno, compra común con motivo, limpieza, auditoría e idempotencia', async () => {
  const e = await crearEscenario();  const { asientoId, renglonId } = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  const asientoAntes = await conPostgres((bd) => bd`select * from public.asientos where id = ${asientoId}`);
  const renglonesAntes = await conPostgres((bd) => bd`select * from public.renglones where asiento_id = ${asientoId} order by orden`);
  expect(await dimensionDe(renglonId)).toBeNull();

  const primera = await reclasificar(e.libro, renglonId, { sucursal_id: e.centro.id, turno_id: e.manana.id });
  expect(primera).toEqual({
    renglon_id: renglonId, libro_id: e.libro, sucursal_id: e.centro.id, turno_id: e.manana.id,
    comun_confirmado: false, motivo_comun: null,
  });
  expect(await dimensionDe(renglonId)).toEqual(primera);
  expect(await conPostgres((bd) => bd`select * from public.asientos where id = ${asientoId}`)).toEqual(asientoAntes);
  expect(await conPostgres((bd) => bd`select * from public.renglones where asiento_id = ${asientoId} order by orden`))
    .toEqual(renglonesAntes);

  const auditoria = async () => conPostgres((bd) => bd<{
    asiento_id: string; renglon_id: string; antes: Record<string, unknown> | null; despues: Record<string, unknown>;
  }[]>`
    select detalle->>'asiento_id' as asiento_id, detalle->>'renglon_id' as renglon_id,
      detalle->'antes' as antes, detalle->'despues' as despues
    from public.auditoria where sujeto_id = ${e.sujeto}
      and accion = 'reclasificar_dimension_renglon' and detalle->>'renglon_id' = ${renglonId} order by id`);
  let hist = await auditoria();
  expect(hist).toHaveLength(1);
  expect(hist[0]).toMatchObject({
    asiento_id: asientoId, renglon_id: renglonId, antes: null,
    despues: { renglon_id: renglonId, sucursal_id: e.centro.id, turno_id: e.manana.id, comun_confirmado: false, motivo_comun: null },
  });

  const comun = await reclasificar(e.libro, renglonId, {
    sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: '  Compra común para todos los locales  ',
  });
  expect(comun).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Compra común para todos los locales',
  });
  hist = await auditoria();
  expect(hist).toHaveLength(2);
  expect(hist[1]).toMatchObject({
    antes: { sucursal_id: e.centro.id, turno_id: e.manana.id, comun_confirmado: false, motivo_comun: null },
    despues: { sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Compra común para todos los locales' },
  });

  // Asignar una sucursal limpia la marca común y su motivo.
  const asignada = await reclasificar(e.libro, renglonId, { sucursal_id: e.norte.id, turno_id: e.tarde.id });
  expect(asignada).toMatchObject({
    sucursal_id: e.norte.id, turno_id: e.tarde.id, comun_confirmado: false, motivo_comun: null,
  });
  hist = await auditoria();
  expect(hist[2]).toMatchObject({
    antes: { sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Compra común para todos los locales' },
    despues: { sucursal_id: e.norte.id, turno_id: e.tarde.id, comun_confirmado: false, motivo_comun: null },
  });

  // Marcar y desmarcar limpia el motivo.
  await reclasificar(e.libro, renglonId, { sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Otro motivo' });
  const desmarcada = await reclasificar(e.libro, renglonId, { comun_confirmado: false });
  expect(desmarcada).toMatchObject({ comun_confirmado: false, motivo_comun: null });

  // (Total, Turno T) es válido: una sucursal nula no impide un turno en un renglón de resultado.
  const soloTurno = await reclasificar(e.libro, renglonId, { sucursal_id: null, turno_id: e.tarde.id });
  expect(soloTurno).toMatchObject({ sucursal_id: null, turno_id: e.tarde.id, comun_confirmado: false, motivo_comun: null });

  // Idempotencia de la clave y conflicto si se reutiliza con otros datos.
  const clave = randomUUID();
  const datos = { sucursal_id: e.centro.id, turno_id: null };
  const uno = await reclasificar(e.libro, renglonId, datos, actorDueno, clave);
  const dos = await reclasificar(e.libro, renglonId, datos, actorDueno, clave);
  expect(dos).toEqual(uno);
  expect(await historialAuditoria(e.sujeto, renglonId)).toHaveLength(7);
  await expect(reclasificar(e.libro, renglonId, { sucursal_id: e.norte.id }, actorDueno, clave))
    .rejects.toMatchObject({ codigo: 'conflicto' });
});

async function historialAuditoria(sujeto: string, renglonId: string) {
  return conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.auditoria where sujeto_id = ${sujeto}
      and accion = 'reclasificar_dimension_renglon' and detalle->>'renglon_id' = ${renglonId} order by id`);
}

test('compra común: solo 5.1.01, motivo 1..300 y controles negativos en rojo', async () => {
  const e = await crearEscenario();
  const cmv = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  const otroGasto = await crearAsiento(e.libro, e.cuentas, '2026-01-11', '5.3.01');
  const venta = await crearAsiento(e.libro, e.cuentas, '2026-01-12', '4.1.01');

  await expect(reclasificar(e.libro, cmv.renglonId, { comun_confirmado: true }))
    .rejects.toMatchObject({ codigo: 'entrada' });
  await expect(reclasificar(e.libro, cmv.renglonId, { comun_confirmado: true, motivo_comun: 'x'.repeat(301) }))
    .rejects.toMatchObject({ codigo: 'entrada' });
  await expect(reclasificar(e.libro, cmv.renglonId, { comun_confirmado: true, motivo_comun: '   ' }))
    .rejects.toMatchObject({ codigo: 'entrada' });
  await expect(reclasificar(e.libro, cmv.renglonId, {
    comun_confirmado: true, motivo_comun: 'Motivo válido', sucursal_id: e.centro.id,
  })).rejects.toMatchObject({ codigo: 'entrada' });
  await expect(reclasificar(e.libro, cmv.renglonId, { comun_confirmado: false, motivo_comun: 'Sobra el motivo' }))
    .rejects.toMatchObject({ codigo: 'entrada' });
  expect(await dimensionDe(cmv.renglonId)).toBeNull();

  const conMotivo = await reclasificar(e.libro, cmv.renglonId, {
    comun_confirmado: true, motivo_comun: 'Compra de mercadería para todos',
  });
  expect(conMotivo).toMatchObject({ comun_confirmado: true, motivo_comun: 'Compra de mercadería para todos' });

  for (const renglonId of [otroGasto.renglonId, venta.renglonId]) {
    await expect(reclasificar(e.libro, renglonId, { comun_confirmado: true, motivo_comun: 'Motivo válido' }))
      .rejects.toMatchObject({ codigo: 'entrada' });
    expect(await dimensionDe(renglonId)).toBeNull();
  }

  // Control negativo: sin el CHECK de motivo, el mismo cambio directo pasa en verde.
  const intentarSinMotivo = (tx: TransaccionPrueba) => tx.savepoint((sp) => sp`
    update public.renglones_dimensiones set motivo_comun = null, comun_confirmado = true where renglon_id = ${cmv.renglonId}`);
  const comprobarSinMotivo = async (tx: TransaccionPrueba) =>
    expect(intentarSinMotivo(tx)).rejects.toMatchObject({
      code: '23514', constraint_name: 'renglones_dimensiones_comun_motivo',
    });
  await enTransaccionDePrueba(comprobarSinMotivo);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.renglones_dimensiones drop constraint renglones_dimensiones_comun_motivo`;
    await expect(comprobarSinMotivo(tx)).rejects.toThrow();
  });

  // Control negativo: sin el trigger, la compra común en una cuenta que no es 5.1.01 entra.
  const intentarCuentaNoCmv = (tx: TransaccionPrueba) => tx.savepoint((sp) => sp`
    insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, turno_id, comun_confirmado, motivo_comun, actualizado_por)
    values (${otroGasto.renglonId}, ${e.libro}, null, null, true, 'Motivo inválido', ${dueno.id})`);
  const comprobarCuentaNoCmv = async (tx: TransaccionPrueba) =>
    expect(intentarCuentaNoCmv(tx)).rejects.toMatchObject({ code: 'FZ400' });
  await enTransaccionDePrueba(comprobarCuentaNoCmv);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.renglones_dimensiones disable trigger renglones_dimensiones_validas`;
    await expect(comprobarCuentaNoCmv(tx)).rejects.toThrow();
  });
});

test('mes abierto: el comando y la tabla rechazan cambios en cerrado, con control negativo en rojo', async () => {
  const e = await crearEscenario();
  const primero = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  const segundo = await crearAsiento(e.libro, e.cuentas, '2026-01-11', '5.1.01');
  await reclasificar(e.libro, primero.renglonId, { sucursal_id: e.centro.id, turno_id: e.manana.id });
  const antes = await dimensionDe(primero.renglonId);
  const auditoriaAntes = await historialAuditoria(e.sujeto, primero.renglonId);
  await cerrarMes(e.libro, '2026-01');

  await expect(reclasificar(e.libro, primero.renglonId, { sucursal_id: e.norte.id }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await dimensionDe(primero.renglonId)).toEqual(antes);
  expect(await historialAuditoria(e.sujeto, primero.renglonId)).toEqual(auditoriaAntes);
  await expect(reclasificar(e.libro, segundo.renglonId, { sucursal_id: e.norte.id }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await dimensionDe(segundo.renglonId)).toBeNull();

  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`
      update public.renglones_dimensiones set sucursal_id = ${e.norte.id} where renglon_id = ${primero.renglonId}`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
    await expect(tx.savepoint((sp) => sp`
      delete from public.renglones_dimensiones where renglon_id = ${primero.renglonId}`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
    await expect(tx.savepoint((sp) => sp`
      insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, actualizado_por)
      values (${segundo.renglonId}, ${e.libro}, ${e.norte.id}, ${dueno.id})`))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
  });

  const intentarCerrado = (tx: TransaccionPrueba) => tx.savepoint((sp) => sp`
    update public.renglones_dimensiones set sucursal_id = ${e.norte.id} where renglon_id = ${primero.renglonId}`);
  const comprobarCerrado = async (tx: TransaccionPrueba) =>
    expect(intentarCerrado(tx)).rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
  await enTransaccionDePrueba(comprobarCerrado);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.renglones_dimensiones disable trigger renglones_dimensiones_validas`;
    await expect(comprobarCerrado(tx)).rejects.toThrow();
  });

  // G1/G2: el vaciado de la tabla se rechaza con TRUNCATE, también con meses cerrados.
  const intentarVaciado = (tx: TransaccionPrueba) =>
    expect(tx.savepoint((sp) => sp`truncate public.renglones_dimensiones`))
      .rejects.toMatchObject({ code: '23001' });
  await enTransaccionDePrueba(intentarVaciado);
  await enTransaccionDePrueba(async (tx) => {
    await tx`drop trigger renglones_dimensiones_inmutables_truncate on public.renglones_dimensiones`;
    await expect(intentarVaciado(tx)).rejects.toThrow();
  });
});

test('permisos, renglón no resultado, otra empresa, sucursal/turno inactivos y aal1/IA', async () => {
  const e = await crearEscenario();
  await compartirConProfesionalYLectura(e.sujeto);
  const otro = await crearLibro(actorTercero, '20111111112', 'Empresa Ajena 256');
  const otroEsc = await conPostgres((bd) => bd<{ codigo: string; id: string }[]>`
    select codigo, id from public.cuentas where libro_id = ${otro.libro}`);
  const cuentasOtro = Object.fromEntries(otroEsc.map((f) => [f.codigo, f.id]));
  const sucAjeno = await op<Sucursal>(actorTercero, 'crear_sucursal', { libro_id: otro.libro, nombre: 'Ajena' });
  const turnAjeno = await op<Turno>(actorTercero, 'crear_turno', { libro_id: otro.libro, nombre: 'Turno ajeno' });
  const { asientoId, renglonId } = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  const [activo] = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asientoId} and c.codigo = '1.1.01.01'`);

  // El contador con confirmar_propuestas puede; lectura e IA no.
  const base = await reclasificar(e.libro, renglonId, { sucursal_id: e.centro.id, turno_id: e.manana.id }, actorContador);
  expect(base).toMatchObject({ sucursal_id: e.centro.id, turno_id: e.manana.id });
  const antesRechazos = await historialAuditoria(e.sujeto, renglonId);
  for (const actor of [actorLectura, actorIa]) {
    await expect(reclasificar(e.libro, renglonId, { sucursal_id: e.norte.id }, actor))
      .rejects.toMatchObject({ codigo: 'prohibido' });
  }
  await expect(reclasificar(e.libro, renglonId, { sucursal_id: e.norte.id }, actorTercero))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });

  // Otra empresa (sucursal/turno ajenos o renglón ajeno) y renglón que no es ingreso/egreso.
  await expect(reclasificar(e.libro, renglonId, { sucursal_id: sucAjeno.id }))
    .rejects.toMatchObject({ codigo: 'entrada' });
  await expect(reclasificar(e.libro, renglonId, { turno_id: turnAjeno.id }))
    .rejects.toMatchObject({ codigo: 'entrada' });
  await expect(reclasificar(e.libro, renglonId, { sucursal_id: randomUUID() }))
    .rejects.toMatchObject({ codigo: 'entrada' });
  const otroAsiento = await crearAsiento(otro.libro, cuentasOtro, '2026-01-10', '5.1.01', actorTercero);
  await expect(reclasificar(e.libro, otroAsiento.renglonId, { sucursal_id: e.centro.id }))
    .rejects.toMatchObject({ codigo: 'no_encontrado' });
  await expect(reclasificar(e.libro, activo.id, { sucursal_id: e.centro.id }))
    .rejects.toMatchObject({ codigo: 'entrada' });
  expect(await dimensionDe(activo.id)).toBeNull();

  // AAL1 e IA por SQL directo: rechazo sin cambios.
  for (const [contexto, aal] of [
    [{ actor_tipo: 'persona', canal: 'api' }, 'aal1'],
    [{ actor_tipo: 'ia', canal: 'mcp' }, 'aal2'],
  ] as const) {
    await enTransaccionDePrueba(async (tx) => {
      await comoActorSql(tx, dueno.id, contexto, aal);
      await expect(ejecutarEnSql(tx, 'reclasificar_dimension_renglon', {
        libro_id: e.libro, renglon_id: renglonId, sucursal_id: e.norte.id,
      })).rejects.toMatchObject({ code: '42501' });
    });
  }

  // Inactivos: conservar el mismo assignment ya guardado se permite; cambiarlo a otro inactivo no.
  const sur = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: e.libro, nombre: 'Sur' });
  const noche = await op<Turno>(actorDueno, 'crear_turno', { libro_id: e.libro, nombre: 'Noche' });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: e.centro.id, activa: false });
  await op(actorDueno, 'actualizar_turno', { libro_id: e.libro, turno_id: e.manana.id, activa: false });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: sur.id, activa: false });
  await op(actorDueno, 'actualizar_turno', { libro_id: e.libro, turno_id: noche.id, activa: false });
  const mismoInactivo = await reclasificar(e.libro, renglonId, {
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  expect(mismoInactivo).toMatchObject({ sucursal_id: e.centro.id, turno_id: e.manana.id });
  await expect(reclasificar(e.libro, renglonId, { sucursal_id: sur.id, turno_id: e.manana.id }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(reclasificar(e.libro, renglonId, { sucursal_id: e.centro.id, turno_id: noche.id }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  const nuevo = await crearAsiento(e.libro, e.cuentas, '2026-01-12', '5.1.02');
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`
      insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, actualizado_por)
      values (${nuevo.renglonId}, ${e.libro}, ${e.centro.id}, ${dueno.id})`))
      .rejects.toMatchObject({ code: 'FZ409' });
  });
  expect(await historialAuditoria(e.sujeto, renglonId)).toHaveLength(antesRechazos.length + 1);
});

test('propuestas: guarda las cuatro columnas, valida motivo/5.1.01/inactivos y no guarda en cerrado', async () => {
  const e = await crearEscenario();
  const propuesta = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  const [inicial] = await conPostgres((bd) => bd<{
    sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean; motivo_comun: string | null;
  }[]>`select sucursal_id, turno_id, comun_confirmado, motivo_comun from public.propuestas where id = ${propuesta}`);
  expect(inicial).toEqual({ sucursal_id: null, turno_id: null, comun_confirmado: false, motivo_comun: null });

  await conPostgres(async (bd) => {
    await bd`update public.propuestas set sucursal_id = ${e.centro.id}, turno_id = ${e.manana.id} where id = ${propuesta}`;
    await bd`update public.propuestas set sucursal_id = null, turno_id = null, comun_confirmado = true,
      motivo_comun = 'Compra común en propuesta' where id = ${propuesta}`;
  });
  const [comun] = await conPostgres((bd) => bd<{
    sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean; motivo_comun: string | null;
  }[]>`select sucursal_id, turno_id, comun_confirmado, motivo_comun from public.propuestas where id = ${propuesta}`);
  expect(comun).toEqual({ sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Compra común en propuesta' });

  await conPostgres(async (bd) => {
    await expect(bd`update public.propuestas set motivo_comun = null where id = ${propuesta}`)
      .rejects.toMatchObject({ code: '23514', constraint_name: 'propuestas_comun_motivo' });
    await expect(bd`update public.propuestas set sucursal_id = ${e.centro.id} where id = ${propuesta}`)
      .rejects.toMatchObject({ code: '23514', constraint_name: 'propuestas_comun_sin_sucursal' });
  });

  const noCmv = await crearPropuesta(e.libro, e.cuentas, '5.3.01');
  await conPostgres(async (bd) => {
    await expect(bd`update public.propuestas set comun_confirmado = true, motivo_comun = 'No es 5.1.01' where id = ${noCmv}`)
      .rejects.toMatchObject({ code: 'FZ400' });
  });
  const ajeno = await crearLibro(actorTercero, '20111111112', 'Ajena propuestas 256');
  const cuentasAjenas = await conPostgres((bd) => bd<{ codigo: string; id: string }[]>`
    select codigo, id from public.cuentas where libro_id = ${ajeno.libro}`);
  const sucAjeno = await op<Sucursal>(actorTercero, 'crear_sucursal', { libro_id: ajeno.libro, nombre: 'Ajena' });
  await conPostgres(async (bd) => {
    await expect(bd`update public.propuestas set comun_confirmado = false, motivo_comun = null,
      sucursal_id = ${sucAjeno.id} where id = ${propuesta}`).rejects.toMatchObject({ code: '23503' });
  });
  expect(cuentasAjenas.length).toBeGreaterThan(0);

  const enCerrado = await crearPropuesta(e.libro, e.cuentas, '5.1.01', '2026-04-10');
  await cerrarMes(e.libro, '2026-04');
  await conPostgres(async (bd) => {
    await expect(bd`update public.propuestas set sucursal_id = ${e.centro.id} where id = ${enCerrado}`)
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'periodo_cerrado' });
  });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: e.centro.id, activa: false });
  await expect(conPostgres((bd) => bd`update public.propuestas set comun_confirmado = false, motivo_comun = null,
    sucursal_id = ${e.centro.id} where id = ${propuesta}`)).rejects.toMatchObject({ code: 'FZ409' });
});

test('propuestas: cambiar contrapartida de una compra común se rechaza y una sin marca sigue funcionando', async () => {
  const e = await crearEscenario();
  const propuesta = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await conPostgres((bd) => bd`update public.propuestas set comun_confirmado = true,
    motivo_comun = 'Compra común de propuesta' where id = ${propuesta}`);
  const leer = () => conPostgres((bd) => bd<{
    contrapartida_id: string | null; sucursal_id: string | null; turno_id: string | null;
    comun_confirmado: boolean; motivo_comun: string | null;
  }[]>`select contrapartida_id, sucursal_id, turno_id, comun_confirmado, motivo_comun
    from public.propuestas where id = ${propuesta}`);
  const [antes] = await leer();
  expect(antes).toEqual({
    contrapartida_id: e.cuentas['5.1.01'], sucursal_id: null, turno_id: null,
    comun_confirmado: true, motivo_comun: 'Compra común de propuesta',
  });
  await conPostgres(async (bd) => {
    await expect(bd`update public.propuestas set contrapartida_id = ${e.cuentas['5.3.01']}
      where id = ${propuesta}`).rejects.toMatchObject({ code: 'FZ400' });
    await expect(bd`update public.propuestas set contrapartida_id = null
      where id = ${propuesta}`).rejects.toMatchObject({ code: 'FZ400' });
  });
  await expect(op(actorDueno, 'corregir_propuesta', {
    propuesta_id: propuesta, contrapartida_id: e.cuentas['5.3.01'],
  })).rejects.toMatchObject({ codigo: 'entrada' });
  expect(await leer()).toEqual([antes]);

  const sinMarca = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await op(actorDueno, 'corregir_propuesta', {
    propuesta_id: sinMarca, contrapartida_id: e.cuentas['5.3.01'],
  });
  const [corregida] = await conPostgres((bd) => bd<{
    contrapartida_id: string | null; comun_confirmado: boolean; motivo_comun: string | null;
  }[]>`select contrapartida_id, comun_confirmado, motivo_comun from public.propuestas where id = ${sinMarca}`);
  expect(corregida).toEqual({ contrapartida_id: e.cuentas['5.3.01'], comun_confirmado: false, motivo_comun: null });

  // Sin marca común, corregir una propuesta en mes cerrado se comporta como antes: no valida período.
  const cerrada = await crearPropuesta(e.libro, e.cuentas, '5.1.01', '2026-04-10');
  await cerrarMes(e.libro, '2026-04');
  await op(actorDueno, 'corregir_propuesta', {
    propuesta_id: cerrada, contrapartida_id: e.cuentas['5.3.01'],
  });
  const [corregidaCerrada] = await conPostgres((bd) => bd<{ contrapartida_id: string | null }[]>`
    select contrapartida_id from public.propuestas where id = ${cerrada}`);
  expect(corregidaCerrada).toEqual({ contrapartida_id: e.cuentas['5.3.01'] });
});

test('mapeo Fudo: «Sin asignar» quita la asignación con auditoría e idempotencia y exige turno nulo', async () => {
  const e = await crearEscenario();
  await compartirConProfesionalYLectura(e.sujeto);
  const claveAlta = randomUUID();
  const alta = await op<Mapeo>(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Sin Asignar', sucursal_id: e.centro.id, turno_id: e.manana.id,
  }, claveAlta);
  expect(alta.sucursal_id).toBe(e.centro.id);

  const claveBaja = randomUUID();
  const datosBaja = { libro_id: e.libro, caja_fudo: 'Caja Sin Asignar', sucursal_id: null };
  const baja = await op<Mapeo>(actorDueno, 'configurar_mapeo_caja_fudo', datosBaja, claveBaja);
  expect(baja).toEqual({
    id: alta.id, libro_id: e.libro, caja_fudo: 'Caja Sin Asignar', sucursal_id: null, turno_id: null,
  });
  expect(await conPostgres((bd) => bd`select id from public.mapeo_cajas_fudo where id = ${alta.id}`)).toHaveLength(0);
  expect(await listarMapeoCajasFudo(actorDueno, e.libro)).toEqual([]);
  const auditoria = async () => conPostgres((bd) => bd<{
    mapeo_id: string; antes: Record<string, unknown> | null; despues: Record<string, unknown> | null;
  }[]>`
    select detalle->>'mapeo_id' as mapeo_id, detalle->'antes' as antes, detalle->'despues' as despues
    from public.auditoria where sujeto_id = ${e.sujeto} and accion = 'configurar_mapeo_caja_fudo'
      and detalle->>'mapeo_id' = ${alta.id} order by id`);
  const hist = await auditoria();
  expect(hist).toHaveLength(2);
  expect(hist[1]).toMatchObject({
    antes: { id: alta.id, sucursal_id: e.centro.id, turno_id: e.manana.id }, despues: null,
  });

  // Repetir la misma clave devuelve lo mismo y no duplica auditoría; otros datos dan conflicto.
  expect(await op<Mapeo>(actorDueno, 'configurar_mapeo_caja_fudo', datosBaja, claveBaja)).toEqual(baja);
  expect(await auditoria()).toHaveLength(2);
  await expect(op(actorDueno, 'configurar_mapeo_caja_fudo', { ...datosBaja, caja_fudo: 'Otra' }, claveBaja))
    .rejects.toMatchObject({ codigo: 'conflicto' });

  // Quitar una caja que no tenía asignación es inocuo; con turno y sin sucursal se rechaza.
  const ausente = await op<Mapeo>(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Nunca Asignada', sucursal_id: null,
  });
  expect(ausente).toMatchObject({ id: null, sucursal_id: null, turno_id: null });
  await expect(op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Sin Sucursal', sucursal_id: null, turno_id: e.manana.id,
  })).rejects.toMatchObject({ codigo: 'entrada' });
  // Permiso de confirmar_propuestas también puede dejar sin asignar.
  const claveContador = randomUUID();
  await op(actorContador, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Contador', sucursal_id: e.centro.id,
  }, claveContador);
  await expect(op(actorLectura, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Contador', sucursal_id: null,
  })).rejects.toMatchObject({ codigo: 'prohibido' });
});

test('RLS de renglones_dimensiones: miembro lee, ajeno no ve ni escribe y control negativo en rojo', async () => {
  const e = await crearEscenario();
  await compartirConProfesionalYLectura(e.sujeto);
  const { renglonId } = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  await reclasificar(e.libro, renglonId, { sucursal_id: e.centro.id, turno_id: e.manana.id });

  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, lectura.id, { actor_tipo: 'persona', canal: 'app' });
    expect(await tx`select 1 from public.renglones_dimensiones where libro_id = ${e.libro}`).toHaveLength(1);
  });
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'app' });
    expect(await tx`select 1 from public.renglones_dimensiones where libro_id = ${e.libro}`).toHaveLength(0);
    await expect(tx.savepoint((sp) => sp`
      insert into public.renglones_dimensiones (renglon_id, libro_id, actualizado_por)
      values (${renglonId}, ${e.libro}, ${tercero.id})`)).rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint((sp) => sp`
      update public.renglones_dimensiones set turno_id = null where renglon_id = ${renglonId}`))
      .rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint((sp) => sp`delete from public.renglones_dimensiones where renglon_id = ${renglonId}`))
      .rejects.toMatchObject({ code: '42501' });
  });
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.renglones_dimensiones disable row level security`;
    await comoUsuarioSQL(tx, tercero.id, { actor_tipo: 'persona', canal: 'app' });
    expect(await tx`select 1 from public.renglones_dimensiones where libro_id = ${e.libro}`).toHaveLength(1);
  });
});

test('reversas: copia completa por revertir_asiento y por revertir_resumen_ventas_fudo', async () => {
  const e = await crearEscenario();
  const asiento = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: e.libro, fecha: '2026-01-10', tipo: 'manual', motivo: 'Compra compuesta inventada',
    renglones: [
      { cuenta_id: e.cuentas['5.1.01'], debe: '600' },
      { cuenta_id: e.cuentas['5.3.01'], debe: '400' },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '1000' },
    ],
  });
  const renglones = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select r.id, c.codigo from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asiento.id} order by r.orden`);
  const cmvId = renglones.find((r) => r.codigo === '5.1.01')!.id;
  const alquilerId = renglones.find((r) => r.codigo === '5.3.01')!.id;
  await reclasificar(e.libro, cmvId, { comun_confirmado: true, motivo_comun: 'Compra común de reversa' });
  await reclasificar(e.libro, alquilerId, { sucursal_id: e.centro.id, turno_id: e.manana.id });

  const reversa = await op<{ id: string; numero: number }>(actorDueno, 'revertir_asiento', {
    asiento_id: asiento.id, fecha: '2026-01-10', motivo: 'Reversa inventada',
  });
  const originales = await dimensionesDeAsiento(asiento.id);
  const copiadas = await dimensionesDeAsiento(reversa.id);
  expect(soloDimensiones(originales)).toEqual(soloDimensiones(copiadas));
  expect(copiadas.find((d) => d.codigo === '5.1.01')).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Compra común de reversa',
  });
  expect(copiadas.find((d) => d.codigo === '5.3.01')).toMatchObject({
    sucursal_id: e.centro.id, turno_id: e.manana.id, comun_confirmado: false,
  });
  expect(copiadas.find((d) => d.codigo === '1.1.01.01')).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: null, motivo_comun: null,
  });
  expect(await conPostgres((bd) => bd`
    select renglon_id from public.renglones_dimensiones where renglon_id in (
      select id from public.renglones where asiento_id = ${reversa.id})`)).toHaveLength(2);

  // Camino revertir_resumen_ventas_fudo: también pasa por revertir_asiento.
  const otro = await crearEscenario();
  const venta = await crearAsiento(otro.libro, otro.cuentas, '2026-01-12', '4.1.01');
  await reclasificar(otro.libro, venta.renglonId, { sucursal_id: otro.norte.id, turno_id: otro.tarde.id });
  await crearResumenAgente(otro.libro, otro.sujeto, venta.asientoId, '2026-01-12');
  const reversaResumen = await revertirResumenVentasFudo(actorDueno, randomUUID(), {
    asiento_id: venta.asientoId, fecha: '2026-01-12', motivo: 'Reversa de resumen inventada',
    segundo_factor: dueno.segundoFactor(),
  }) as { reversa_id: string };
  const ventaOriginalRows = await dimensionesDeAsiento(venta.asientoId);
  const ventaReversaRows = await dimensionesDeAsiento(reversaResumen.reversa_id);
  expect(soloDimensiones(ventaReversaRows)).toEqual(soloDimensiones(ventaOriginalRows));
  expect(ventaReversaRows.find((d) => d.codigo === '4.1.01')).toMatchObject({
    sucursal_id: otro.norte.id, turno_id: otro.tarde.id,
  });
  expect(ventaReversaRows.find((d) => d.codigo === '1.1.01.01')).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: null, motivo_comun: null,
  });
});

test('reversas: par original–reversa congelado (FZ409), inactivos se copian y otro mes con original cerrado', async () => {
  const e = await crearEscenario();
  const { asientoId, renglonId } = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  await reclasificar(e.libro, renglonId, { sucursal_id: e.centro.id, turno_id: e.manana.id });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: e.centro.id, activa: false });
  await op(actorDueno, 'actualizar_turno', { libro_id: e.libro, turno_id: e.manana.id, activa: false });
  const reversa = await op<{ id: string }>(actorDueno, 'revertir_asiento', {
    asiento_id: asientoId, fecha: '2026-01-10', motivo: 'Reversa con catálogo inactivo',
  });
  const [renglonReversa] = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${reversa.id} and c.codigo = '5.1.01'`);
  expect(await dimensionDe(renglonReversa.id)).toMatchObject({
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  });

  // Par inmutable: ni el original ya revertido ni la reversa se reclasifican.
  for (const renglon of [renglonId, renglonReversa.id]) {
    const antes = await dimensionDe(renglon);
    await expect(reclasificar(e.libro, renglon, { sucursal_id: e.norte.id }))
      .rejects.toMatchObject({ codigo: 'conflicto' });
    expect(await dimensionDe(renglon)).toEqual(antes);
  }

  // Un renglón nuevo no puede recibir una sucursal inactiva ni directo ni por comando.
  const nuevo = await crearAsiento(e.libro, e.cuentas, '2026-01-11', '5.1.01');
  await expect(reclasificar(e.libro, nuevo.renglonId, { sucursal_id: e.centro.id }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => sp`
      insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, actualizado_por)
      values (${nuevo.renglonId}, ${e.libro}, ${e.centro.id}, ${dueno.id})`))
      .rejects.toMatchObject({ code: 'FZ409' });
  });

  // Original en mes cerrado y reversa en mes abierto posterior: copia sin tocar el original.
  const esc = await crearEscenario();
  const viejo = await crearAsiento(esc.libro, esc.cuentas, '2026-01-10', '5.1.01');
  await reclasificar(esc.libro, viejo.renglonId, { sucursal_id: esc.centro.id, turno_id: esc.manana.id });
  await cerrarMes(esc.libro, '2026-01');
  const dimOriginal = await dimensionDe(viejo.renglonId);
  const periodoAntes = await conPostgres((bd) => bd`select * from public.periodos where libro_id = ${esc.libro}`);
  const nuevaReversa = await op<{ id: string }>(actorDueno, 'revertir_asiento', {
    asiento_id: viejo.asientoId, fecha: '2026-02-15', motivo: 'Reversa de enero en febrero',
  });
  const [renglonFebrero] = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${nuevaReversa.id} and c.codigo = '5.1.01'`);
  expect(await dimensionDe(renglonFebrero.id)).toEqual({ ...dimOriginal!, renglon_id: renglonFebrero.id });
  expect(await dimensionDe(viejo.renglonId)).toEqual(dimOriginal);
  expect(await conPostgres((bd) => bd`select * from public.periodos where libro_id = ${esc.libro}`)).toEqual(periodoAntes);
});

test('concurrencia: reclasificar y revertir_asiento esperan el bloqueo real sin deadlock', async () => {
  const e = await crearEscenario();
  const { asientoId, renglonId } = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  await reclasificar(e.libro, renglonId, { sucursal_id: e.centro.id, turno_id: e.manana.id });
  await conPostgres((bd) => bd.unsafe(`
    create or replace function public.barrera_dim_256() returns trigger language plpgsql as $$
    begin
      perform pg_advisory_xact_lock(256256::bigint);
      return new;
    end $$;
    drop trigger if exists barrera_dim_256 on public.renglones_dimensiones;
    create trigger barrera_dim_256 before update on public.renglones_dimensiones
      for each row execute function public.barrera_dim_256();`));
  try {
    const resultados = await conPostgres(async (control) => {
      await control`select pg_advisory_lock(256256::bigint)`;
      type Estado = 'pendiente' | 'cumplida' | 'rechazada';
      let estadoReclasificar: Estado = 'pendiente';
      let estadoRevertir: Estado = 'pendiente';
      const lanzadas: Promise<unknown>[] = [];
      const esperar = async (
        estado: () => Estado, mensaje: string, consulta: () => Promise<{ pid: number }[]>,
      ) => {
        for (let intento = 0; intento < 300; intento += 1) {
          if (estado() !== 'pendiente') throw new Error(`${mensaje} Terminó ${estado()}.`);
          const [fila] = await consulta();
          if (fila) return fila.pid;
          await new Promise((r) => setTimeout(r, 20));
        }
        throw new Error(mensaje);
      };
      let errorEspera: unknown;
      try {
        const reclasificarP = reclasificar(e.libro, renglonId, { sucursal_id: e.norte.id, turno_id: e.tarde.id });
        lanzadas.push(reclasificarP);
        void reclasificarP.then(() => { estadoReclasificar = 'cumplida'; }, () => { estadoReclasificar = 'rechazada'; });
        const pidReclasificar = await esperar(
          () => estadoReclasificar,
          'La reclasificación no quedó frenada en la barrera advisory.',
          async () => (await control<{ pid: number }[]>`
            select a.pid from pg_stat_activity a join pg_locks l on l.pid = a.pid
            where a.datname = current_database() and a.usename = 'finperz_motor'
              and a.state = 'active' and a.wait_event_type = 'Lock' and a.wait_event = 'advisory'
              and l.locktype = 'advisory' and not l.granted
              and l.classid = 0 and l.objid = '256256'::oid and l.objsubid = 1`),
        );
        const revertirP = op(actorDueno, 'revertir_asiento', {
          asiento_id: asientoId, fecha: '2026-01-10', motivo: 'Reversa concurrente',
        });
        lanzadas.push(revertirP);
        void revertirP.then(() => { estadoRevertir = 'cumplida'; }, () => { estadoRevertir = 'rechazada'; });
        await esperar(
          () => estadoRevertir,
          'La reversa no quedó esperando el bloqueo real que tiene la reclasificación.',
          async () => (await control<{ pid: number }[]>`
            select a.pid from pg_stat_activity a
            where a.datname = current_database() and a.usename = 'finperz_motor'
              and a.state = 'active' and a.pid <> ${pidReclasificar}
              and a.wait_event_type = 'Lock' and a.wait_event <> 'advisory'
              and ${pidReclasificar}::int = any(pg_blocking_pids(a.pid))
              and not (a.pid = any(pg_blocking_pids(${pidReclasificar})))`),
        );
      } catch (error) {
        errorEspera = error;
      } finally {
        await control`select pg_advisory_unlock(256256::bigint)`;
      }
      const res = await Promise.allSettled(lanzadas);
      if (errorEspera) throw errorEspera;
      return res;
    });
    expect(resultados.every((r) => r.status === 'fulfilled')).toBe(true);
    const original = await dimensionDe(renglonId);
    expect(original).toMatchObject({ sucursal_id: e.norte.id, turno_id: e.tarde.id });
    const [reversa] = await conPostgres((bd) => bd<{ id: string }[]>`
      select id from public.asientos where revierte_a = ${asientoId}`);
    const [renglonReversa] = await conPostgres((bd) => bd<{ id: string }[]>`
      select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = ${reversa.id} and c.codigo = '5.1.01'`);
    expect(await dimensionDe(renglonReversa.id)).toEqual({ ...original!, renglon_id: renglonReversa.id });
  } finally {
    await conPostgres((bd) => bd.unsafe(
      'drop trigger if exists barrera_dim_256 on public.renglones_dimensiones; drop function if exists public.barrera_dim_256();'));
  }
}, 20_000);

test('concurrencia: dos personas reclasificando el mismo renglón se serializan sin deadlock', async () => {
  const e = await crearEscenario();
  await compartirConProfesionalYLectura(e.sujeto);
  const { renglonId } = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  await reclasificar(e.libro, renglonId, { sucursal_id: e.centro.id, turno_id: e.manana.id });
  await conPostgres((bd) => bd.unsafe(`
    create or replace function public.barrera_dim_256() returns trigger language plpgsql as $$
    begin
      perform pg_advisory_xact_lock(256258::bigint);
      return new;
    end $$;
    drop trigger if exists barrera_dim_256 on public.renglones_dimensiones;
    create trigger barrera_dim_256 before update on public.renglones_dimensiones
      for each row execute function public.barrera_dim_256();`));
  try {
    const resultados = await conPostgres(async (control) => {
      await control`select pg_advisory_lock(256258::bigint)`;
      type Estado = 'pendiente' | 'cumplida' | 'rechazada';
      let estadoDueno: Estado = 'pendiente';
      let estadoContador: Estado = 'pendiente';
      const lanzadas: Promise<unknown>[] = [];
      const esperar = async (
        estado: () => Estado, mensaje: string, consulta: () => Promise<{ pid: number }[]>,
      ) => {
        for (let intento = 0; intento < 300; intento += 1) {
          if (estado() !== 'pendiente') throw new Error(`${mensaje} Terminó ${estado()}.`);
          const [fila] = await consulta();
          if (fila) return fila.pid;
          await new Promise((r) => setTimeout(r, 20));
        }
        throw new Error(mensaje);
      };
      let errorEspera: unknown;
      try {
        const primera = reclasificar(e.libro, renglonId, { sucursal_id: e.norte.id, turno_id: e.tarde.id });
        lanzadas.push(primera);
        void primera.then(() => { estadoDueno = 'cumplida'; }, () => { estadoDueno = 'rechazada'; });
        const pidPrimera = await esperar(
          () => estadoDueno,
          'La primera reclasificación no quedó frenada en la barrera advisory.',
          async () => (await control<{ pid: number }[]>`
            select a.pid from pg_stat_activity a join pg_locks l on l.pid = a.pid
            where a.datname = current_database() and a.usename = 'finperz_motor'
              and a.state = 'active' and a.wait_event_type = 'Lock' and a.wait_event = 'advisory'
              and l.locktype = 'advisory' and not l.granted
              and l.classid = 0 and l.objid = '256258'::oid and l.objsubid = 1`),
        );
        const segunda = reclasificar(e.libro, renglonId, {
          sucursal_id: e.centro.id, turno_id: e.manana.id,
        }, actorContador);
        lanzadas.push(segunda);
        void segunda.then(() => { estadoContador = 'cumplida'; }, () => { estadoContador = 'rechazada'; });
        await esperar(
          () => estadoContador,
          'La segunda reclasificación no quedó esperando el bloqueo real de la primera.',
          async () => (await control<{ pid: number }[]>`
            select a.pid from pg_stat_activity a
            where a.datname = current_database() and a.usename = 'finperz_motor'
              and a.state = 'active' and a.pid <> ${pidPrimera}
              and a.wait_event_type = 'Lock' and a.wait_event <> 'advisory'
              and ${pidPrimera}::int = any(pg_blocking_pids(a.pid))
              and not (a.pid = any(pg_blocking_pids(${pidPrimera})))`),
        );
      } catch (error) {
        errorEspera = error;
      } finally {
        await control`select pg_advisory_unlock(256258::bigint)`;
      }
      const res = await Promise.allSettled(lanzadas);
      if (errorEspera) throw errorEspera;
      return res;
    });
    expect(resultados.every((r) => r.status === 'fulfilled')).toBe(true);
    expect(await dimensionDe(renglonId)).toMatchObject({
      sucursal_id: e.centro.id, turno_id: e.manana.id,
    });
    expect(await historialAuditoria(e.sujeto, renglonId)).toHaveLength(3);
  } finally {
    await conPostgres((bd) => bd.unsafe(
      'drop trigger if exists barrera_dim_256 on public.renglones_dimensiones; drop function if exists public.barrera_dim_256();'));
  }
}, 20_000);

test('concurrencia: aprobar el cierre mientras otra persona reclasifica no cambia un mes cerrado', async () => {
  const e = await crearEscenario();
  const { renglonId } = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  await reclasificar(e.libro, renglonId, { sucursal_id: e.centro.id, turno_id: e.manana.id });
  const preparado = await prepararCierre(actorDueno, randomUUID(), {
    libro_id: e.libro, mes: '2026-01', resultado_control: 'ok',
  }) as { id: string };
  await conPostgres((bd) => bd.unsafe(`
    create or replace function public.barrera_cierre_256() returns trigger language plpgsql as $$
    begin
      perform pg_advisory_xact_lock(256257::bigint);
      return new;
    end $$;
    drop trigger if exists barrera_cierre_256 on public.periodos;
    create trigger barrera_cierre_256 before update of aprobado_por on public.periodos
      for each row execute function public.barrera_cierre_256();`));
  try {
    const resultados = await conPostgres(async (control) => {
      await control`select pg_advisory_lock(256257::bigint)`;
      type Estado = 'pendiente' | 'cumplida' | 'rechazada';
      let estadoCierre: Estado = 'pendiente';
      let estadoReclasificar: Estado = 'pendiente';
      const lanzadas: Promise<unknown>[] = [];
      const esperar = async (
        estado: () => Estado, mensaje: string, consulta: () => Promise<{ pid: number }[]>,
      ) => {
        for (let intento = 0; intento < 300; intento += 1) {
          if (estado() !== 'pendiente') throw new Error(`${mensaje} Terminó ${estado()}.`);
          const [fila] = await consulta();
          if (fila) return fila.pid;
          await new Promise((r) => setTimeout(r, 20));
        }
        throw new Error(mensaje);
      };
      let errorEspera: unknown;
      try {
        const cierre = aprobarCierre(actorDueno, randomUUID(), preparado.id, { segundo_factor: dueno.segundoFactor() });
        lanzadas.push(cierre);
        void cierre.then(() => { estadoCierre = 'cumplida'; }, () => { estadoCierre = 'rechazada'; });
        const pidCierre = await esperar(
          () => estadoCierre,
          'El cierre no quedó frenado en la barrera advisory.',
          async () => (await control<{ pid: number }[]>`
            select a.pid from pg_stat_activity a join pg_locks l on l.pid = a.pid
            where a.datname = current_database() and a.usename = 'finperz_motor'
              and a.state = 'active' and a.wait_event_type = 'Lock' and a.wait_event = 'advisory'
              and l.locktype = 'advisory' and not l.granted
              and l.classid = 0 and l.objid = '256257'::oid and l.objsubid = 1`),
        );
        const reclasificarP = reclasificar(e.libro, renglonId, { sucursal_id: e.norte.id });
        lanzadas.push(reclasificarP);
        void reclasificarP.then(() => { estadoReclasificar = 'cumplida'; }, () => { estadoReclasificar = 'rechazada'; });
        await esperar(
          () => estadoReclasificar,
          'La reclasificación no quedó esperando el bloqueo real del cierre.',
          async () => (await control<{ pid: number }[]>`
            select a.pid from pg_stat_activity a
            where a.datname = current_database() and a.usename = 'finperz_motor'
              and a.state = 'active' and a.pid <> ${pidCierre}
              and a.wait_event_type = 'Lock' and a.wait_event <> 'advisory'
              and ${pidCierre}::int = any(pg_blocking_pids(a.pid))
              and not (a.pid = any(pg_blocking_pids(${pidCierre})))`),
        );
      } catch (error) {
        errorEspera = error;
      } finally {
        await control`select pg_advisory_unlock(256257::bigint)`;
      }
      const res = await Promise.allSettled(lanzadas);
      if (errorEspera) throw errorEspera;
      return res;
    });
    expect(resultados[0].status).toBe('fulfilled');
    expect(resultados[1]).toMatchObject({ status: 'rejected', reason: { codigo: 'conflicto' } });
    expect(await dimensionDe(renglonId)).toMatchObject({ sucursal_id: e.centro.id, turno_id: e.manana.id });
    expect(await conPostgres((bd) => bd<{ estado: string }[]>`
      select estado from public.periodos where id = ${preparado.id}`)).toEqual([{ estado: 'cerrado' }]);
  } finally {
    await conPostgres((bd) => bd.unsafe(
      'drop trigger if exists barrera_cierre_256 on public.periodos; drop function if exists public.barrera_cierre_256();'));
  }
}, 20_000);

test('reversas: escritura directa como dueño no rompe el par congelado ni agrega dimensiones sueltas', async () => {
  const e = await crearEscenario();
  const asiento = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: e.libro, fecha: '2026-01-10', tipo: 'manual', motivo: 'Compra inventada para congelar',
    renglones: [
      { cuenta_id: e.cuentas['5.1.01'], debe: '600' },
      { cuenta_id: e.cuentas['5.3.01'], debe: '400' },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '1000' },
    ],
  });
  const renglones = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select r.id, c.codigo from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${asiento.id} order by r.orden`);
  const cmvId = renglones.find((r) => r.codigo === '5.1.01')!.id;
  const activoId = renglones.find((r) => r.codigo === '1.1.01.01')!.id;
  await reclasificar(e.libro, cmvId, { sucursal_id: e.centro.id, turno_id: e.manana.id });
  const reversa = await op<{ id: string }>(actorDueno, 'revertir_asiento', {
    asiento_id: asiento.id, fecha: '2026-01-10', motivo: 'Reversa inventada para congelar',
  });
  const renglonesReversa = await conPostgres((bd) => bd<{ id: string; codigo: string }[]>`
    select r.id, c.codigo from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${reversa.id} order by r.orden`);
  const revCmvId = renglonesReversa.find((r) => r.codigo === '5.1.01')!.id;
  const revActivoId = renglonesReversa.find((r) => r.codigo === '1.1.01.01')!.id;
  const antesOriginal = await dimensionDe(cmvId);
  const antesReversa = await dimensionDe(revCmvId);
  const congelado = { code: 'FZ409' };

  await enTransaccionDePrueba(async (tx) => {
    for (const renglonId of [cmvId, revCmvId]) {
      await expect(tx.savepoint((sp) => sp`
        update public.renglones_dimensiones set sucursal_id = ${e.norte.id} where renglon_id = ${renglonId}`))
        .rejects.toMatchObject(congelado);
      await expect(tx.savepoint((sp) => sp`
        delete from public.renglones_dimensiones where renglon_id = ${renglonId}`))
        .rejects.toMatchObject(congelado);
    }
    // INSERT en un asiento ya revertido y en una reversa sin dimensión en el original.
    for (const [renglonId, sucursalId] of [[activoId, e.centro.id], [revActivoId, e.centro.id]] as const) {
      await expect(tx.savepoint((sp) => sp`
        insert into public.renglones_dimensiones (renglon_id, libro_id, sucursal_id, actualizado_por)
        values (${renglonId}, ${e.libro}, ${sucursalId}, ${dueno.id})`))
        .rejects.toMatchObject(congelado);
    }
    // Reversa con original que tenía sucursal y turno: solo entra la copia exacta.
    await tx`alter table public.renglones_dimensiones disable trigger renglones_dimensiones_validas`;
    await tx`delete from public.renglones_dimensiones where renglon_id = ${revCmvId}`;
    await tx`alter table public.renglones_dimensiones enable trigger renglones_dimensiones_validas`;
    for (const [sucursalId, turnoId] of [
      [e.norte.id, e.manana.id], [e.centro.id, e.tarde.id], [null, null],
    ] as const) {
      await expect(tx.savepoint((sp) => sp`
        insert into public.renglones_dimensiones
          (renglon_id, libro_id, sucursal_id, turno_id, actualizado_por)
        values (${revCmvId}, ${e.libro}, ${sucursalId}, ${turnoId}, ${dueno.id})`))
        .rejects.toMatchObject(congelado);
    }
    const [copiada] = await tx<{ sucursal_id: string; turno_id: string }[]>`
      insert into public.renglones_dimensiones
        (renglon_id, libro_id, sucursal_id, turno_id, actualizado_por)
      values (${revCmvId}, ${e.libro}, ${e.centro.id}, ${e.manana.id}, ${dueno.id})
      returning sucursal_id, turno_id`;
    expect(copiada).toEqual({ sucursal_id: e.centro.id, turno_id: e.manana.id });
  });
  expect(await dimensionDe(cmvId)).toEqual(antesOriginal);
  expect(await dimensionDe(revCmvId)).toEqual(antesReversa);

  // Reversa con compra común: marca y motivo también tienen que coincidir exactamente.
  const comun = await crearAsiento(e.libro, e.cuentas, '2026-01-11', '5.1.01');
  await reclasificar(e.libro, comun.renglonId, {
    comun_confirmado: true, motivo_comun: 'Compra común original de reversa',
  });
  const revComun = await op<{ id: string }>(actorDueno, 'revertir_asiento', {
    asiento_id: comun.asientoId, fecha: '2026-01-11', motivo: 'Reversa común inventada',
  });
  const [revComunId] = await conPostgres((bd) => bd<{ id: string }[]>`
    select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    where r.asiento_id = ${revComun.id} and c.codigo = '5.1.01'`);
  await enTransaccionDePrueba(async (tx) => {
    await tx`alter table public.renglones_dimensiones disable trigger renglones_dimensiones_validas`;
    await tx`delete from public.renglones_dimensiones where renglon_id = ${revComunId.id}`;
    await tx`alter table public.renglones_dimensiones enable trigger renglones_dimensiones_validas`;
    for (const [comunConfirmado, motivo] of [
      [false, null], [true, 'Otro motivo de compra común'],
    ] as const) {
      await expect(tx.savepoint((sp) => sp`
        insert into public.renglones_dimensiones
          (renglon_id, libro_id, comun_confirmado, motivo_comun, actualizado_por)
        values (${revComunId.id}, ${e.libro}, ${comunConfirmado}, ${motivo}, ${dueno.id})`))
        .rejects.toMatchObject(congelado);
    }
    const [ok] = await tx<{ comun_confirmado: boolean; motivo_comun: string }[]>`
      insert into public.renglones_dimensiones
        (renglon_id, libro_id, comun_confirmado, motivo_comun, actualizado_por)
      values (${revComunId.id}, ${e.libro}, true, 'Compra común original de reversa', ${dueno.id})
      returning comun_confirmado, motivo_comun`;
    expect(ok).toEqual({ comun_confirmado: true, motivo_comun: 'Compra común original de reversa' });
  });
});

test('control negativo de reversas: sin el bloque de copia en revertir_asiento, la prueba queda en rojo', async () => {
  const e = await crearEscenario();
  const { asientoId, renglonId } = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  await reclasificar(e.libro, renglonId, { sucursal_id: e.centro.id, turno_id: e.manana.id });
  const comprobarCopia = async (tx: TransaccionPrueba) => {
    await comoActorSql(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    await ejecutarEnSql(tx, 'revertir_asiento', {
      asiento_id: asientoId, fecha: '2026-01-10', motivo: 'Reversa de control',
    });
    const [reversa] = await tx<{ id: string }[]>`
      select id from public.asientos where revierte_a = ${asientoId}`;
    const [renglonReversa] = await tx<{ id: string }[]>`
      select r.id from public.renglones r join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = ${reversa.id} and c.codigo = '5.1.01'`;
    const [copiada] = await tx<{ sucursal_id: string | null; turno_id: string | null }[]>`
      select sucursal_id, turno_id from public.renglones_dimensiones where renglon_id = ${renglonReversa.id}`;
    expect(copiada).toEqual({ sucursal_id: e.centro.id, turno_id: e.manana.id });
  };
  await enTransaccionDePrueba(comprobarCopia);
  await enTransaccionDePrueba(async (tx) => {
    const [fila] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.revertir_asiento(uuid,date,text,text,text)'::regprocedure) as def`;
    expect(fila.def).toContain(BLOQUE_COPIA_REVERSA);
    await tx.unsafe(fila.def.replace(BLOQUE_COPIA_REVERSA, ''));
    await expect(comprobarCopia(tx)).rejects.toThrow();
  });
});

async function quitarMigracion256(tx: TransaccionPrueba) {
  await tx`drop trigger if exists propuestas_dimensiones_validas on public.propuestas`;
  await tx`drop table if exists public.renglones_dimensiones cascade`;
  await tx`alter table public.propuestas drop constraint if exists propuestas_comun_motivo,
      drop constraint if exists propuestas_motivo_largo, drop constraint if exists propuestas_comun_sin_sucursal,
      drop constraint if exists propuestas_sucursal_fk, drop constraint if exists propuestas_turno_fk,
      drop column if exists sucursal_id, drop column if exists turno_id,
      drop column if exists comun_confirmado, drop column if exists motivo_comun`;
  await tx`drop function if exists finperz_privado.reclasificar_dimension_renglon(uuid,jsonb) cascade`;
  await tx`drop function if exists finperz_privado.verificar_dimension_propuesta() cascade`;
  await tx`drop function if exists finperz_privado.verificar_dimension_renglon() cascade`;
  const [rev] = await tx<{ def: string }[]>`
    select pg_get_functiondef('finperz_privado.revertir_asiento(uuid,date,text,text,text)'::regprocedure) as def`;
  expect(rev.def).toContain(BLOQUE_COPIA_REVERSA);
  await tx.unsafe(rev.def.replace(BLOQUE_COPIA_REVERSA, ''));
  const [cmd] = await tx<{ def: string }[]>`
    select pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure) as def`;
  expect(cmd.def).toContain(LINEA_COMANDO_256);
  await tx.unsafe(cmd.def.replace(LINEA_COMANDO_256, ''));
}

test('migración #256: posterior a 20261224120000, corre en base vacía y con datos y conserva los comandos', async () => {
  expect('20261224130000_dimensiones_renglon.sql' > '20261224120000_sucursales_turnos.sql').toBe(true);
  const versiones = await conPostgres((bd) => bd<{ version: string }[]>`
    select version from supabase_migrations.schema_migrations
    where version in ('20261224120000', '20261224130000') order by version`);
  expect(versiones.map((v) => v.version)).toEqual(['20261224120000', '20261224130000']);

  const comandosAntes = await conPostgres(async (bd) => {
    const [fila] = await bd<{ def: string }[]>`
      select pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure) as def`;
    return extraerComandos(fila.def);
  });

  await enTransaccionDePrueba(async (tx) => {
    await quitarMigracion256(tx);
    await tx`set local session_replication_role = replica`;
    await tx`truncate public.libros cascade`;
    await tx`set local session_replication_role = origin`;
    await tx.unsafe(MIGRACION_SIN_TRANSACCION);
    const [columnas] = await tx<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns
      where table_schema = 'public' and table_name = 'propuestas'
        and column_name in ('sucursal_id', 'turno_id', 'comun_confirmado', 'motivo_comun')`;
    expect(columnas.n).toBe(4);
    const [tabla] = await tx<{ n: number }[]>`
      select count(*)::int as n from information_schema.tables
      where table_schema = 'public' and table_name = 'renglones_dimensiones'`;
    expect(tabla.n).toBe(1);
    const [cmd] = await tx<{ def: string }[]>`
      select pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure) as def`;
    expect(extraerComandos(cmd.def)).toEqual(comandosAntes);
    expect(cmd.def).toContain("when 'reclasificar_dimension_renglon' then");
    const [rev] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.revertir_asiento(uuid,date,text,text,text)'::regprocedure) as def`;
    expect(rev.def).toContain(BLOQUE_COPIA_REVERSA);
    const [mapa] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.configurar_mapeo_caja_fudo(uuid,jsonb)'::regprocedure) as def`;
    expect(mapa.def).toContain('Sin sucursal no puede quedar un turno.');
    expect(await tx`select count(*)::int as n from public.renglones_dimensiones`).toEqual([{ n: 0 }]);
  });

  // Con datos previos: el asiento/renglón y la propuesta existentes no se tocan ni se migran.
  const e = await crearEscenario();
  const { asientoId, renglonId } = await crearAsiento(e.libro, e.cuentas, '2026-01-10', '5.1.01');
  const propuesta = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  const asientoAntes = await conPostgres((bd) => bd`select * from public.asientos where id = ${asientoId}`);
  const renglonesAntes = await conPostgres((bd) => bd`select * from public.renglones where asiento_id = ${asientoId} order by orden`);
  await enTransaccionDePrueba(async (tx) => {
    await quitarMigracion256(tx);
    await tx.unsafe(MIGRACION_SIN_TRANSACCION);
    expect(await tx`select * from public.asientos where id = ${asientoId}`).toEqual(asientoAntes);
    expect(await tx`select * from public.renglones where asiento_id = ${asientoId} order by orden`).toEqual(renglonesAntes);
    expect(await tx`select count(*)::int as n from public.renglones_dimensiones`).toEqual([{ n: 0 }]);
    const [prop] = await tx<{
      sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean; motivo_comun: string | null;
    }[]>`select sucursal_id, turno_id, comun_confirmado, motivo_comun from public.propuestas where id = ${propuesta}`;
    expect(prop).toEqual({ sucursal_id: null, turno_id: null, comun_confirmado: false, motivo_comun: null });
    // El comando nuevo y el antiguo se despachan tras la migración.
    await comoActorSql(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    const renovado = await ejecutarEnSql(tx, 'reclasificar_dimension_renglon', {
      libro_id: e.libro, renglon_id: renglonId, sucursal_id: e.centro.id,
    });
    expect(renovado[0].respuesta).toMatchObject({ sucursal_id: e.centro.id });
    const viejo = await tx`select * from public.ejecutar_comando(${randomUUID()}::uuid, 'guardar_menu_empresa',
      ${JSON.stringify({ libro_id: e.libro, items_ocultos: ['ia'] })}::text::jsonb)`;
    expect(viejo[0].respuesta).toEqual({ libro_id: e.libro, items_ocultos: ['ia'] });
  });
  // El comando nuevo también anda en la base real ya migrada.
  expect(await reclasificar(e.libro, renglonId, { sucursal_id: e.centro.id })).toMatchObject({ sucursal_id: e.centro.id });
});

test('migración #256 aborta si falta el ancla de revertir_asiento o del despachador', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await quitarMigracion256(tx);
    const [rev] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.revertir_asiento(uuid,date,text,text,text)'::regprocedure) as def`;
    const sinAncla = rev.def.replace('insert into public.renglones_personas (renglon_id, libro_id, socio_id, beneficiario_retiro_id)',
      'insert into public.renglones_personas_renombrada');
    expect(sinAncla).not.toBe(rev.def);
    await tx.savepoint((sp) => sp.unsafe(sinAncla));
    await expect(tx.savepoint((sp) => sp.unsafe(MIGRACION_SIN_TRANSACCION)))
      .rejects.toThrow(/ancla única de renglones_personas/);
  });
  await enTransaccionDePrueba(async (tx) => {
    await quitarMigracion256(tx);
    const [cmd] = await tx<{ def: string }[]>`
      select pg_get_functiondef('public.ejecutar_comando(uuid,text,jsonb)'::regprocedure) as def`;
    const sinAncla = cmd.def.replace("when 'configurar_mapeo_caja_fudo' then", "when 'mapeo_renombrado' then");
    expect(sinAncla).not.toBe(cmd.def);
    await tx.unsafe(sinAncla);
    await expect(tx.savepoint((sp) => sp.unsafe(MIGRACION_SIN_TRANSACCION)))
      .rejects.toThrow(/ancla única del despachador/);
  });
});

function extraerComandos(def: string) {
  const bloque = def.slice(def.indexOf('  case p_operacion'));
  return [...bloque.matchAll(/when\s+((?:'[a-z0-9_]+'(?:,\s*)?)+)\s+then/g)]
    .flatMap((m) => [...m[1].matchAll(/'([a-z0-9_]+)'/g)].map((x) => x[1]))
    .sort();
}

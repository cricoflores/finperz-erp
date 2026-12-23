// EERR 4a (#261): sucursal, turno y compra común en carga manual, arqueo, propuestas y Fudo.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import { PATCH as corregirPropuestaRuta } from '../../apps/web/app/api/v1/propuestas/[id]/route';
import { operacionMcp } from '../../apps/web/app/operaciones';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  ejecutarComando, listarPersonasParaSalida, revertirResumenVentasFudo, UsuarioAutenticado, type ActorOperacion,
} from '../../packages/motor/src';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor,
  solicitud, type Sesion,
} from './entorno';

type Comando = Parameters<typeof ejecutarComando>[1];
type Libro = { sujeto: string; libro: string };
type Sucursal = { id: string; nombre: string };
type Turno = { id: string; nombre: string };
type Dimension = {
  sucursal_id: string | null; turno_id: string | null;
  comun_confirmado: boolean | null; motivo_comun: string | null;
};
type Escenario = {
  sujeto: string; libro: string; cuentas: Record<string, string>;
  centro: Sucursal; norte: Sucursal; sur: Sucursal;
  manana: Turno; tarde: Turno; noche: Turno; cero: Turno;
};

vi.setConfig({ testTimeout: 20_000 });
let dueno: Sesion;
let actorDueno: UsuarioAutenticado;
let actorIa: ActorOperacion;

beforeAll(async () => {
  await prepararMotor();
  dueno = await entrar(`entrada-dim-dueno-${randomUUID()}@example.com`, true);
  actorDueno = await UsuarioAutenticado.desdeToken(dueno.token, 'app');
  actorIa = { id: dueno.id, contexto: { actor_tipo: 'ia', canal: 'mcp' }, confirmarSegundoFactor: async () => {} };
}, 60_000);
afterAll(liberarMotor);

function op<T = Record<string, unknown>>(actor: ActorOperacion, comando: Comando, datos: object, clave: unknown = randomUUID()) {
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

async function crearEscenario(base = true): Promise<Escenario> {
  const { sujeto, libro } = await crearLibro();
  const filas = await conPostgres((bd) => bd<{ codigo: string; id: string }[]>`
    select codigo, id from public.cuentas where libro_id = ${libro}`);
  const cuentas = Object.fromEntries(filas.map((f) => [f.codigo, f.id]));
  const centro = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Centro' });
  const norte = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Norte' });
  const sur = await op<Sucursal>(actorDueno, 'crear_sucursal', { libro_id: libro, nombre: 'Sur' });
  const turno = (nombre: string, hora_desde?: number | null, hora_hasta?: number | null) =>
    op<Turno>(actorDueno, 'crear_turno', { libro_id: libro, nombre, hora_desde, hora_hasta });
  const [manana, tarde, noche, cero] = base
    ? [await turno('Mañana', 8, 14), await turno('Tarde', 14, 22),
      await turno('Noche', 22, 0), await turno('Cero', 0, 8)]
    : [await turno('Vacío A'), await turno('Vacío B'), await turno('Vacío C'), await turno('Vacío D')];
  return { sujeto, libro, cuentas, centro, norte, sur, manana, tarde, noche, cero };
}

function crearAsiento(libro: string, cuentas: Record<string, string>, fecha: string, codigo: string, extra: object = {}) {
  const esEgreso = codigo.startsWith('5.');
  const contrapartida = '1.1.01.01';
  const renglones = esEgreso
    ? [{ cuenta_id: cuentas[codigo], debe: '1000', ...extra }, { cuenta_id: cuentas[contrapartida], haber: '1000' }]
    : [{ cuenta_id: cuentas[contrapartida], debe: '1000' }, { cuenta_id: cuentas[codigo], haber: '1000', ...extra }];
  return op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: libro, fecha, tipo: 'manual', motivo: 'Movimiento inventado #261', renglones,
  });
}

async function crearPropuesta(libro: string, cuentas: Record<string, string>, contrapartida = '5.1.01', fecha = '2026-01-15') {
  return conPostgres(async (bd) => {
    let id = '';
    await bd.begin(async (tx) => {
      const [imp] = await tx<{ id: string }[]>`
        insert into public.importaciones (libro_id, formato, huella, nombre_archivo, cuenta_origen_id, filas,
          importado_por, actor_tipo, canal)
        values (${libro}, 'csv_generico', ${randomBytes(32).toString('hex')}, 'propuesta-inventada-261.csv',
          ${cuentas['1.1.01.01']}, 1, ${dueno.id}, 'persona', 'api') returning id`;
      const [prop] = await tx<{ id: string }[]>`
        insert into public.propuestas (libro_id, importacion_id, linea, fecha, concepto, sentido, importe,
          cuenta_origen_id, contrapartida_id)
        values (${libro}, ${imp.id}, 2, ${fecha}::date, 'Compra inventada #261', 'salida', 1000,
          ${cuentas['1.1.01.01']}, ${cuentas[contrapartida]}) returning id`;
      id = prop.id;
    });
    return id;
  });
}

function dimensionesDeAsiento(asientoId: string) {
  return conPostgres((bd) => bd<(Dimension & { renglon_id: string; orden: number; codigo: string; debe: string; haber: string })[]>`
    select r.id as renglon_id, r.orden, c.codigo, r.debe::text, r.haber::text,
      d.sucursal_id, d.turno_id, d.comun_confirmado, d.motivo_comun
    from public.renglones r join public.cuentas c on c.id = r.cuenta_id
    left join public.renglones_dimensiones d on d.renglon_id = r.id
    where r.asiento_id = ${asientoId} order by r.orden`);
}

async function leerPropuesta(id: string) {
  const [fila] = await conPostgres((bd) => bd<{
    contrapartida_id: string | null; sucursal_id: string | null; turno_id: string | null;
    comun_confirmado: boolean; motivo_comun: string | null; asiento_id: string | null;
  }[]>`select contrapartida_id, sucursal_id, turno_id, comun_confirmado, motivo_comun, asiento_id
    from public.propuestas where id = ${id}`);
  return fila;
}

function comoActorSql(tx: TransaccionPrueba, actorId: string, contextoActor: { actor_tipo: string; canal: string }, aal = 'aal2') {
  return comoUsuarioSQL(tx, actorId, contextoActor, aal);
}

function ejecutarEnSql(tx: TransaccionPrueba, operacion: string, datos: object, clave: string = randomUUID()) {
  return tx<{ respuesta: Record<string, unknown> }[]>`
    select * from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
}

async function crearResumenAgente(libro: string, sujeto: string, asientoId: string, fecha: string) {
  await conPostgres(async (bd) => {
    const [{ id: agente }] = await bd<{ id: string }[]>`
      insert into public.agentes (sujeto_id, persona_id, nombre, creado_por)
      values (${sujeto}, ${dueno.id}, 'Asistente 261', ${dueno.id}) returning id`;
    const [{ id: credencial }] = await bd<{ id: string }[]>`
      insert into finperz_privado.credenciales_mcp (sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${sujeto}, ${dueno.id}, 'Asistente 261', ${randomBytes(32).toString('hex')},
        statement_timestamp() + interval '1 day', ${agente}) returning id`;
    const [{ id: permiso }] = await bd<{ id: string }[]>`
      insert into public.permisos_agente (sujeto_id, agente_id, libro_id, tarea, otorgado_por)
      values (${sujeto}, ${agente}, ${libro}, 'confirmar_resumen_ventas_fudo', ${dueno.id}) returning id`;
    await bd`insert into public.resumenes_agente (libro_id, fecha, asiento_id, agente_id, agente_nombre,
      credencial_id, permiso_id, otorgado_por, persona_id)
      values (${libro}, ${fecha}::date, ${asientoId}, ${agente}, 'Asistente 261', ${credencial}, ${permiso},
        ${dueno.id}, ${dueno.id})`;
  });
}

async function crearAsistente(sujeto: string): Promise<ActorOperacion> {
  return conPostgres(async (bd) => {
    const [{ id: agente }] = await bd<{ id: string }[]>`
      insert into public.agentes (sujeto_id, persona_id, nombre, creado_por)
      values (${sujeto}, ${dueno.id}, 'Asistente 261 sin permiso', ${dueno.id}) returning id`;
    const [{ id: credencial }] = await bd<{ id: string }[]>`
      insert into finperz_privado.credenciales_mcp (sujeto_id, creador_id, nombre, hash, vence_en, agente_id)
      values (${sujeto}, ${dueno.id}, 'Asistente 261 sin permiso', ${randomBytes(32).toString('hex')},
        statement_timestamp() + interval '1 day', ${agente}) returning id`;
    return { id: dueno.id, contexto: { actor_tipo: 'ia' as const, canal: 'mcp' as const,
      credencial_id: credencial, agente_id: agente }, confirmarSegundoFactor: async () => {} };
  });
}

function filaFudo(linea: number, fecha: string, extra: Record<string, unknown> = {}) {
  return {
    linea, fecha, concepto: `Movimiento Fudo inventado #${linea}`, sentido: 'entrada', importe: '1000',
    propina: '0', medio_pago: null, tipo_movimiento: 'venta', venta_id: `V-${linea}`, canal_origen: null,
    detalle: {}, requiere_ia: false, ...extra,
  };
}

test('manual: registrar_asiento guarda sucursal, turno, común y motivo solo en renglones de resultado', async () => {
  const e = await crearEscenario();
  const asiento = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: e.libro, fecha: '2026-01-10', tipo: 'manual', motivo: 'Compra manual con dimensiones',
    renglones: [
      { cuenta_id: e.cuentas['5.1.01'], debe: '600', sucursal_id: e.centro.id, turno_id: e.manana.id },
      { cuenta_id: e.cuentas['5.3.01'], debe: '400', sucursal_id: e.norte.id, turno_id: e.tarde.id },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '1000' },
    ],
  });
  const filas = await dimensionesDeAsiento(asiento.id);
  expect(filas.find((f) => f.codigo === '5.1.01')).toMatchObject({
    sucursal_id: e.centro.id, turno_id: e.manana.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(filas.find((f) => f.codigo === '5.3.01')).toMatchObject({
    sucursal_id: e.norte.id, turno_id: e.tarde.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(filas.find((f) => f.codigo === '1.1.01.01')).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: null, motivo_comun: null,
  });
  const renglonManual = filas.find((f) => f.codigo === '5.1.01')!;
  await expect(op(actorDueno, 'reclasificar_dimension_renglon', {
    libro_id: e.libro, renglon_id: renglonManual.renglon_id, sucursal_id: e.norte.id, motivo_comun: 'Motivo sobrante',
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('compra común') });
  expect(await dimensionesDeAsiento(asiento.id)).toEqual(filas);

  const comun = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: e.libro, fecha: '2026-01-11', tipo: 'manual', motivo: 'Compra común manual',
    renglones: [
      { cuenta_id: e.cuentas['5.1.01'], debe: '500', comun_confirmado: true, motivo_comun: '  Compra común manual  ' },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '500' },
    ],
  });
  const filaComun = (await dimensionesDeAsiento(comun.id)).find((f) => f.codigo === '5.1.01');
  expect(filaComun).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Compra común manual',
  });

  const sinDims = await op<{ id: string }>(actorDueno, 'registrar_asiento', {
    libro_id: e.libro, fecha: '2026-01-12', tipo: 'manual', motivo: 'Compra sin dimensiones',
    renglones: [
      { cuenta_id: e.cuentas['5.1.01'], debe: '300', sucursal_id: null, turno_id: null,
        comun_confirmado: false, motivo_comun: null },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '300' },
    ],
  });
  expect((await dimensionesDeAsiento(sinDims.id)).every((f) => f.sucursal_id === null)).toBe(true);

  for (const renglones of [
    [{ cuenta_id: e.cuentas['5.1.01'], debe: '100', sucursal_id: e.norte.id, motivo_comun: 'Motivo sobrante' },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '100' }],
    [{ cuenta_id: e.cuentas['5.3.01'], debe: '100', comun_confirmado: true, motivo_comun: 'No es mercadería' },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '100' }],
    [{ cuenta_id: e.cuentas['5.1.01'], debe: '100', comun_confirmado: true },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '100' }],
    [{ cuenta_id: e.cuentas['5.1.01'], debe: '100', comun_confirmado: true, motivo_comun: 'Con sucursal',
      sucursal_id: e.centro.id }, { cuenta_id: e.cuentas['1.1.01.01'], haber: '100' }],
    [{ cuenta_id: e.cuentas['5.1.01'], debe: '100', comun_confirmado: false, motivo_comun: 'Sin marca' },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '100' }],
    [{ cuenta_id: e.cuentas['5.1.01'], debe: '100', sucursal_id: randomUUID() },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '100' }],
    [{ cuenta_id: e.cuentas['1.1.01.01'], debe: '100', sucursal_id: e.centro.id },
      { cuenta_id: e.cuentas['5.3.01'], haber: '100' }],
  ]) {
    await expect(op(actorDueno, 'registrar_asiento', {
      libro_id: e.libro, fecha: '2026-01-13', tipo: 'manual', motivo: 'Rechazo manual', renglones,
    })).rejects.toMatchObject({ codigo: 'entrada' });
  }
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: e.sur.id, activa: false });
  await expect(op(actorDueno, 'registrar_asiento', {
    libro_id: e.libro, fecha: '2026-01-13', tipo: 'manual', motivo: 'Sucursal inactiva',
    renglones: [
      { cuenta_id: e.cuentas['5.1.01'], debe: '100', sucursal_id: e.sur.id },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '100' },
    ],
  })).rejects.toMatchObject({ codigo: 'conflicto' });
});

test('arqueo: guarda sucursal y turno en el renglón de 5.6.01 si hay diferencia', async () => {
  const e = await crearEscenario();
  await crearAsiento(e.libro, e.cuentas, '2026-01-09', '4.1.01');
  const faltante = await op<{ asiento_id: string; diferencia_centavos: string }>(actorDueno, 'registrar_arqueo_caja', {
    libro_id: e.libro, fecha: '2026-01-10', saldo_contado_centavos: '900', motivo: 'Faltante inventado',
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  expect(faltante.diferencia_centavos).toBe('-100');
  const filasFaltante = await dimensionesDeAsiento(faltante.asiento_id);
  expect(filasFaltante.find((f) => f.codigo === '5.6.01')).toMatchObject({
    sucursal_id: e.centro.id, turno_id: e.manana.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(filasFaltante.find((f) => f.codigo === '1.1.01.01')).toMatchObject({ sucursal_id: null, turno_id: null });

  const sobrante = await op<{ asiento_id: string; diferencia_centavos: string }>(actorDueno, 'registrar_arqueo_caja', {
    libro_id: e.libro, fecha: '2026-01-11', saldo_contado_centavos: '1000', motivo: 'Sobrante inventado',
    sucursal_id: e.norte.id, turno_id: e.tarde.id,
  });
  expect(sobrante.diferencia_centavos).toBe('100');
  expect((await dimensionesDeAsiento(sobrante.asiento_id)).find((f) => f.codigo === '5.6.01')).toMatchObject({
    sucursal_id: e.norte.id, turno_id: e.tarde.id,
  });

  const cuadra = await op<{ asiento_id: string | null; diferencia_centavos: string }>(actorDueno, 'registrar_arqueo_caja', {
    libro_id: e.libro, fecha: '2026-01-12', saldo_contado_centavos: '1000',
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  expect(cuadra).toMatchObject({ asiento_id: null, diferencia_centavos: '0' });

  await expect(op(actorDueno, 'registrar_arqueo_caja', {
    libro_id: e.libro, fecha: '2026-01-12', saldo_contado_centavos: '1000', sucursal_id: randomUUID(),
  })).rejects.toMatchObject({ codigo: 'entrada' });
  await expect(op(actorDueno, 'registrar_arqueo_caja', {
    libro_id: e.libro, fecha: '2026-01-12', saldo_contado_centavos: '1000', turno_id: randomUUID(),
  })).rejects.toMatchObject({ codigo: 'entrada' });
  await op(actorDueno, 'actualizar_turno', { libro_id: e.libro, turno_id: e.tarde.id, activa: false });
  await expect(op(actorDueno, 'registrar_arqueo_caja', {
    libro_id: e.libro, fecha: '2026-01-12', saldo_contado_centavos: '1000', turno_id: e.tarde.id,
  })).rejects.toMatchObject({ codigo: 'conflicto' });

  await expect(op(actorDueno, 'registrar_arqueo_caja', {
    libro_id: e.libro, fecha: '2026-01-13', saldo_contado_centavos: '500', motivo: 'Sucursal ajena',
    sucursal_id: randomUUID(),
  })).rejects.toMatchObject({ codigo: 'entrada' });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: e.sur.id, activa: false });
  await expect(op(actorDueno, 'registrar_arqueo_caja', {
    libro_id: e.libro, fecha: '2026-01-13', saldo_contado_centavos: '500', motivo: 'Sucursal inactiva',
    sucursal_id: e.sur.id,
  })).rejects.toMatchObject({ codigo: 'conflicto' });
  await expect(op(actorDueno, 'registrar_arqueo_caja', {
    libro_id: e.libro, fecha: '2026-01-12', saldo_contado_centavos: '1000', sucursal_id: e.sur.id,
  })).rejects.toMatchObject({ codigo: 'conflicto' });
});

test('Fudo: caja y turno en propuestas, horario medianoche/00:00, inactivos y reimportación', async () => {
  const e = await crearEscenario();
  const sinHorario = await op<Turno>(actorDueno, 'crear_turno', { libro_id: e.libro, nombre: 'Sin horario' });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Centro', sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Libre', sucursal_id: e.centro.id, turno_id: null,
  });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Norte', sucursal_id: e.norte.id, turno_id: e.tarde.id,
  });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Sur Apagada', sucursal_id: e.sur.id, turno_id: e.manana.id,
  });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Turno Apagado', sucursal_id: e.centro.id, turno_id: sinHorario.id,
  });
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: e.sur.id, activa: false });
  await op(actorDueno, 'actualizar_turno', { libro_id: e.libro, turno_id: sinHorario.id, activa: false });

  const huella = randomBytes(32).toString('hex');
  const filas: Record<string, unknown>[] = [
    filaFudo(2, '2026-01-10', { detalle: { caja: 'Caja Centro', hora_venta: '18' } }),
    filaFudo(3, '2026-01-10', { detalle: { caja: 'Caja Libre', hora_venta: '9' } }),
    filaFudo(4, '2026-01-10', { detalle: { caja: 'Caja Libre', hora_venta: '15' } }),
    filaFudo(5, '2026-01-10', { detalle: { caja: 'Caja Libre', hora_venta: '23' } }),
    filaFudo(6, '2026-01-10', { detalle: { caja: 'Caja Libre', hora_venta: '0' } }),
    filaFudo(7, '2026-01-10', { detalle: { caja: 'Caja Libre' } }),
    filaFudo(8, '2026-01-10', { detalle: { caja: 'Caja Sin Asignar', hora_venta: '10' } }),
    filaFudo(9, '2026-01-10', { detalle: { caja: 'Caja Libre', hora_venta: '25' } }),
    filaFudo(10, '2026-01-10', { detalle: { caja: 'Caja Norte', hora_venta: '9' } }),
    filaFudo(11, '2026-01-10', { detalle: { caja: 'Caja Sur Apagada', hora_venta: '9' } }),
    filaFudo(12, '2026-01-10', { detalle: { caja: 'Caja Turno Apagado', hora_venta: '9' } }),
    filaFudo(13, '2026-01-10', { detalle: { hora_venta: '10' } }),
  ];
  const importacion = await op(actorDueno, 'importar_fudo', {
    libro_id: e.libro, formato: 'fudo_ventas', nombre_archivo: 'ventas-261.xlsx', huella, filas,
  });
  expect(importacion).toMatchObject({ propuestas: filas.length, repetida: false });
  const dims = async (linea: number) => {
    const [fila] = await conPostgres((bd) => bd<{ sucursal_id: string | null; turno_id: string | null }[]>`
      select sucursal_id, turno_id from public.propuestas
      where libro_id = ${e.libro} and importacion_id = ${(importacion as { id: string }).id} and linea = ${linea}`);
    return fila;
  };
  const esperado: Record<number, { sucursal_id: string | null; turno_id: string | null }> = {
    2: { sucursal_id: e.centro.id, turno_id: e.manana.id },
    3: { sucursal_id: e.centro.id, turno_id: e.manana.id },
    4: { sucursal_id: e.centro.id, turno_id: e.tarde.id },
    5: { sucursal_id: e.centro.id, turno_id: e.noche.id },
    6: { sucursal_id: e.centro.id, turno_id: e.cero.id },
    7: { sucursal_id: e.centro.id, turno_id: null },
    8: { sucursal_id: null, turno_id: e.manana.id },
    9: { sucursal_id: e.centro.id, turno_id: null },
    10: { sucursal_id: e.norte.id, turno_id: e.tarde.id },
    11: { sucursal_id: null, turno_id: e.manana.id },
    12: { sucursal_id: e.centro.id, turno_id: null },
    13: { sucursal_id: null, turno_id: e.manana.id },
  };
  for (const [linea, dim] of Object.entries(esperado)) expect(await dims(Number(linea)), `línea ${linea}`).toEqual(dim);

  const gastos = await op<{ id: string }>(actorDueno, 'importar_fudo', {
    libro_id: e.libro, formato: 'fudo_gastos', nombre_archivo: 'gastos-261.xlsx', huella: randomBytes(32).toString('hex'),
    filas: [
      filaFudo(2, '2026-01-10', {
        tipo_movimiento: 'gasto', sentido: 'salida', venta_id: null,
        detalle: { caja: 'Caja Norte', hora_venta: '9', comentario: 'Gasto inventado' },
      }),
      filaFudo(3, '2026-01-10', {
        tipo_movimiento: 'gasto', sentido: 'salida', venta_id: null,
        detalle: { caja: 'Caja Libre', hora_venta: '10', comentario: 'Gasto libre inventado' },
      }),
    ],
  });
  const gastosLeidos = await conPostgres((bd) => bd<{ linea: number; sucursal_id: string | null; turno_id: string | null }[]>`
    select linea, sucursal_id, turno_id from public.propuestas where importacion_id = ${gastos.id} order by linea`);
  expect(gastosLeidos).toEqual([
    { linea: 2, sucursal_id: e.norte.id, turno_id: null },
    { linea: 3, sucursal_id: e.centro.id, turno_id: null },
  ]);

  const movimientos = await op<{ id: string }>(actorDueno, 'importar_fudo', {
    libro_id: e.libro, formato: 'fudo_movimientos_caja', nombre_archivo: 'movimientos-261.xlsx',
    huella: randomBytes(32).toString('hex'),
    filas: [filaFudo(2, '2026-01-10', {
      tipo_movimiento: 'movimiento_caja', sentido: 'salida', venta_id: null,
      detalle: { caja: 'Caja Centro', hora_venta: '18', comentario: 'Movimiento inventado' },
    })],
  });
  expect(await conPostgres((bd) => bd<{ sucursal_id: string | null; turno_id: string | null }[]>`
    select sucursal_id, turno_id from public.propuestas where importacion_id = ${movimientos.id}`))
    .toEqual([{ sucursal_id: e.centro.id, turno_id: null }]);

  const [prop] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.propuestas where importacion_id = ${(importacion as { id: string }).id} and linea = 2`);
  await op(actorDueno, 'corregir_propuesta', {
    propuesta_id: prop.id, sucursal_id: e.norte.id, turno_id: e.tarde.id,
  });
  const repetida = await op<{ repetida: boolean; id: string; propuestas: number }>(actorDueno, 'importar_fudo', {
    libro_id: e.libro, formato: 'fudo_ventas', nombre_archivo: 'ventas-261.xlsx', huella, filas,
  });
  expect(repetida).toMatchObject({ id: (importacion as { id: string }).id, repetida: true, propuestas: 0 });
  expect(await leerPropuesta(prop.id)).toMatchObject({ sucursal_id: e.norte.id, turno_id: e.tarde.id });
  const [{ cantidad }] = await conPostgres((bd) => bd<{ cantidad: number }[]>`
    select count(*)::int as cantidad from public.propuestas where importacion_id = ${(importacion as { id: string }).id}`);
  expect(cantidad).toBe(filas.length);

  const cruza = await crearEscenario(false);
  const madrugada = await op<Turno>(actorDueno, 'crear_turno', {
    libro_id: cruza.libro, nombre: 'Madrugada', hora_desde: 22, hora_hasta: 6,
  });
  const dia = await op<Turno>(actorDueno, 'crear_turno', {
    libro_id: cruza.libro, nombre: 'Día', hora_desde: 6, hora_hasta: 22,
  });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: cruza.libro, caja_fudo: 'Caja Cruza', sucursal_id: cruza.centro.id, turno_id: null,
  });
  await op(actorDueno, 'importar_fudo', {
    libro_id: cruza.libro, formato: 'fudo_ventas', nombre_archivo: 'cruza-261.xlsx',
    huella: randomBytes(32).toString('hex'),
    filas: [
      filaFudo(2, '2026-01-10', { detalle: { caja: 'Caja Cruza', hora_venta: '23' } }),
      filaFudo(3, '2026-01-10', { detalle: { caja: 'Caja Cruza', hora_venta: '2' } }),
      filaFudo(4, '2026-01-10', { detalle: { caja: 'Caja Cruza', hora_venta: '6' } }),
      filaFudo(5, '2026-01-10', { detalle: { caja: 'Caja Cruza', hora_venta: '21' } }),
    ],
  });
  const turnos = await conPostgres((bd) => bd<{ linea: number; turno_id: string }[]>`
    select linea, turno_id from public.propuestas where libro_id = ${cruza.libro} order by linea`);
  expect(turnos).toEqual([
    { linea: 2, turno_id: madrugada.id }, { linea: 3, turno_id: madrugada.id },
    { linea: 4, turno_id: dia.id }, { linea: 5, turno_id: dia.id },
  ]);
});

test('propuestas: confirmar copia dimensiones, rechaza inactivos sin cambios y control negativo de copia', async () => {
  const e = await crearEscenario();
  const prop = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  const corregida = await op<Record<string, unknown>>(actorDueno, 'corregir_propuesta', {
    propuesta_id: prop, sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  expect(corregida).toMatchObject({ id: prop, sucursal_id: e.centro.id, turno_id: e.manana.id });
  const confirmada = await op<{ asientos: { asiento_id: string }[] }>(actorDueno, 'confirmar_propuestas', {
    libro_id: e.libro, propuestas: [prop],
  });
  const resultado = await dimensionesDeAsiento(confirmada.asientos[0].asiento_id);
  expect(resultado.find((f) => f.codigo === '5.1.01')).toMatchObject({
    sucursal_id: e.centro.id, turno_id: e.manana.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(resultado.find((f) => f.codigo === '1.1.01.01')).toMatchObject({ sucursal_id: null, turno_id: null });

  const propComun = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await op(actorDueno, 'corregir_propuesta', {
    propuesta_id: propComun, comun_confirmado: true, motivo_comun: 'Compra común de propuesta',
  });
  const confirmadaComun = await op<{ asientos: { asiento_id: string }[] }>(actorDueno, 'confirmar_propuestas', {
    libro_id: e.libro, propuestas: [propComun],
  });
  expect((await dimensionesDeAsiento(confirmadaComun.asientos[0].asiento_id)).find((f) => f.codigo === '5.1.01'))
    .toMatchObject({ sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Compra común de propuesta' });

  const conSucursal = async () => {
    const p = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
    await op(actorDueno, 'corregir_propuesta', { propuesta_id: p, sucursal_id: e.sur.id, turno_id: e.tarde.id });
    return p;
  };
  const propInactiva = await conSucursal();
  await op(actorDueno, 'actualizar_sucursal', { libro_id: e.libro, sucursal_id: e.sur.id, activa: false });
  const asientosAntes = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${e.libro}`);
  await expect(op(actorDueno, 'confirmar_propuestas', { libro_id: e.libro, propuestas: [propInactiva] }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('desactivada') });
  expect(await leerPropuesta(propInactiva)).toMatchObject({ asiento_id: null });
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${e.libro}`)).toEqual(asientosAntes);

  const propTurno = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await op(actorDueno, 'corregir_propuesta', { propuesta_id: propTurno, sucursal_id: e.centro.id, turno_id: e.manana.id });
  await op(actorDueno, 'actualizar_turno', { libro_id: e.libro, turno_id: e.manana.id, activa: false });
  await expect(op(actorDueno, 'confirmar_propuestas', { libro_id: e.libro, propuestas: [propTurno] }))
    .rejects.toMatchObject({ codigo: 'conflicto', message: expect.stringContaining('desactivado') });
  expect(await leerPropuesta(propTurno)).toMatchObject({ asiento_id: null });

  const propControl = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await op(actorDueno, 'corregir_propuesta', { propuesta_id: propControl, sucursal_id: e.centro.id, turno_id: e.tarde.id });
  const comprobarCopia = async (tx: TransaccionPrueba) => {
    await comoActorSql(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    const [res] = await ejecutarEnSql(tx, 'confirmar_propuestas', { libro_id: e.libro, propuestas: [propControl] });
    const asientoId = ((res.respuesta.asientos as { asiento_id: string }[])[0]).asiento_id;
    const [dim] = await tx<Dimension[]>`
      select d.sucursal_id, d.turno_id, d.comun_confirmado, d.motivo_comun
      from public.renglones_dimensiones d join public.renglones r on r.id = d.renglon_id
      join public.cuentas c on c.id = r.cuenta_id
      where r.asiento_id = ${asientoId} and c.codigo = '5.1.01'`;
    expect(dim).toMatchObject({ sucursal_id: e.centro.id, turno_id: e.tarde.id });
  };
  await enTransaccionDePrueba(comprobarCopia);
  await enTransaccionDePrueba(async (tx) => {
    const [f] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.confirmar_propuestas(uuid,jsonb)'::regprocedure) as def`;
    const linea = '    perform finperz_privado.copiar_dimensiones_propuesta(v_propuesta, v_asiento.id);\n';
    expect(f.def).toContain(linea);
    await tx.unsafe(f.def.replaceAll(linea, ''));
    await expect(comprobarCopia(tx)).rejects.toThrow();
  });

  const ajeno = await crearEscenario();
  const propAjena = await crearPropuesta(e.libro, e.cuentas, '5.3.01');
  const comprobarSucursalAjena = async (tx: TransaccionPrueba) => {
    await comoActorSql(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(tx.savepoint((sp) => ejecutarEnSql(sp, 'corregir_propuesta', {
      propuesta_id: propAjena, sucursal_id: ajeno.centro.id,
    }))).rejects.toMatchObject({ code: 'FZ400' });
  };
  await enTransaccionDePrueba(comprobarSucursalAjena);
  await enTransaccionDePrueba(async (tx) => {
    const [f] = await tx<{ def: string }[]>`
      select pg_get_functiondef('finperz_privado.corregir_dimensiones_propuesta(uuid,jsonb)'::regprocedure) as def`;
    const sinChequeo = f.def.replace(
      /if v_sucursal is not null and not exists[\s\S]*?La sucursal no pertenece a este libro\.[\s\S]*?end if;/, '');
    expect(sinChequeo).not.toBe(f.def);
    await tx.unsafe(sinChequeo);
    await expect(comprobarSucursalAjena(tx)).rejects.toThrow();
  });
});

test('propuestas: corregir cambia sucursal, turno y marca; al cambiar cuenta solo limpia la marca si se pide', async () => {
  const e = await crearEscenario();
  const prop = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await op(actorDueno, 'corregir_propuesta', { propuesta_id: prop, sucursal_id: e.centro.id, turno_id: e.manana.id });
  await op(actorDueno, 'corregir_propuesta', { propuesta_id: prop, turno_id: e.tarde.id });
  expect(await leerPropuesta(prop)).toMatchObject({ sucursal_id: e.centro.id, turno_id: e.tarde.id });

  await expect(op(actorDueno, 'corregir_propuesta', {
    propuesta_id: prop, comun_confirmado: true, motivo_comun: '   ',
  })).rejects.toMatchObject({ codigo: 'entrada' });
  await op(actorDueno, 'corregir_propuesta', {
    propuesta_id: prop, sucursal_id: null, comun_confirmado: true, motivo_comun: '  Motivo común de compra  ',
  });
  expect(await leerPropuesta(prop)).toMatchObject({
    sucursal_id: null, turno_id: e.tarde.id, comun_confirmado: true, motivo_comun: 'Motivo común de compra',
  });
  await expect(op(actorDueno, 'corregir_propuesta', {
    propuesta_id: prop, contrapartida_id: e.cuentas['5.3.01'],
  })).rejects.toMatchObject({ codigo: 'entrada' });
  expect(await leerPropuesta(prop)).toMatchObject({
    contrapartida_id: e.cuentas['5.1.01'], comun_confirmado: true, motivo_comun: 'Motivo común de compra',
  });
  const mixta = await op<Record<string, unknown>>(actorDueno, 'corregir_propuesta', {
    propuesta_id: prop, contrapartida_id: e.cuentas['5.3.01'], comun_confirmado: false,
  });
  expect(mixta).toMatchObject({
    id: prop, sucursal_id: null, turno_id: e.tarde.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(await leerPropuesta(prop)).toMatchObject({
    contrapartida_id: e.cuentas['5.3.01'], sucursal_id: null, turno_id: e.tarde.id,
    comun_confirmado: false, motivo_comun: null,
  });

  const prop2 = await crearPropuesta(e.libro, e.cuentas, '5.3.01');
  const mixta2 = await op<Record<string, unknown>>(actorDueno, 'corregir_propuesta', {
    propuesta_id: prop2, contrapartida_id: e.cuentas['5.1.01'], comun_confirmado: true, motivo_comun: 'Otra común',
  });
  expect(mixta2).toMatchObject({
    id: prop2, sucursal_id: null, turno_id: null, comun_confirmado: true, motivo_comun: 'Otra común',
  });
  expect(await leerPropuesta(prop2)).toMatchObject({
    contrapartida_id: e.cuentas['5.1.01'], comun_confirmado: true, motivo_comun: 'Otra común',
  });
  await op(actorDueno, 'corregir_propuesta', { propuesta_id: prop2, sucursal_id: e.norte.id });
  expect(await leerPropuesta(prop2)).toMatchObject({
    sucursal_id: e.norte.id, comun_confirmado: false, motivo_comun: null,
  });

  const propMotivo = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await expect(op(actorDueno, 'corregir_propuesta', {
    propuesta_id: propMotivo, sucursal_id: e.centro.id, motivo_comun: 'Motivo sobrante',
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('compra común') });
  expect(await leerPropuesta(propMotivo)).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: false, motivo_comun: null,
  });

  const propNoCmv = await crearPropuesta(e.libro, e.cuentas, '5.3.01');
  await expect(op(actorDueno, 'corregir_propuesta', {
    propuesta_id: propNoCmv, comun_confirmado: true, motivo_comun: 'No mercadería',
  })).rejects.toMatchObject({ codigo: 'entrada' });
  expect(await leerPropuesta(propNoCmv)).toMatchObject({ comun_confirmado: false, motivo_comun: null });

  const cerrada = await crearPropuesta(e.libro, e.cuentas, '5.1.01', '2026-04-10');
  await conPostgres((bd) => bd`
    insert into public.periodos (libro_id, mes, resultado_control, preparado_por, preparado_actor_tipo, preparado_canal,
      aprobado_por, nombre_aprobador, aprobado_en)
    values (${e.libro}, '2026-04-01'::date, 'ok', ${dueno.id}, 'persona', 'app', ${dueno.id}, 'Dueña de Ejemplo', now())`);
  await expect(op(actorDueno, 'corregir_propuesta', { propuesta_id: cerrada, sucursal_id: e.centro.id }))
    .rejects.toMatchObject({ codigo: 'conflicto' });
  expect(await leerPropuesta(cerrada)).toMatchObject({ sucursal_id: null, turno_id: null });
});

test('Fudo resumen: un asiento diario separa ventas y conserva dimensiones al revertir y reconfirmar', async () => {
  const e = await crearEscenario();
  await op(actorDueno, 'configurar_medio_pago', {
    libro_id: e.libro, nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: e.cuentas['1.1.01.01'], canal: 'salon',
  });
  await op(actorDueno, 'configurar_medio_pago', {
    libro_id: e.libro, nombre: 'Delivery Efectivo', tipo_destino: 'cuenta', cuenta_id: e.cuentas['1.1.01.01'], canal: 'delivery',
  });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Centro', sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Norte', sucursal_id: e.norte.id, turno_id: e.tarde.id,
  });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Libre', sucursal_id: e.centro.id, turno_id: null,
  });
  await op(actorDueno, 'importar_fudo', {
    libro_id: e.libro, formato: 'fudo_ventas', nombre_archivo: 'resumen-261.xlsx',
    huella: randomBytes(32).toString('hex'),
    filas: [
      filaFudo(2, '2026-01-10', { importe: '1000', medio_pago: 'Efectivo',
        detalle: { caja: 'Caja Centro', hora_venta: '18' } }),
      filaFudo(3, '2026-01-10', { importe: '2000', medio_pago: 'Efectivo',
        detalle: { caja: 'Caja Norte', hora_venta: '10' } }),
      filaFudo(4, '2026-01-10', { importe: '500', medio_pago: 'Delivery Efectivo',
        detalle: { caja: 'Caja Libre', hora_venta: '15' } }),
    ],
  });
  const resumen = await op<{ asiento_id: string; propuestas: number }>(actorDueno, 'confirmar_resumen_ventas_fudo', {
    libro_id: e.libro, fecha: '2026-01-10',
  });
  expect(resumen.propuestas).toBe(3);
  const comprobarRenglones = async (asientoId: string) => {
    const filas = await dimensionesDeAsiento(asientoId);
    expect(filas).toHaveLength(4);
    expect(filas.filter((f) => f.codigo === '1.1.01.01')).toEqual([
      expect.objectContaining({ debe: '3500', haber: '0', sucursal_id: null, turno_id: null }),
    ]);
    const ventas = filas.filter((f) => ['4.1.01', '4.1.02'].includes(f.codigo))
      .map((f) => [f.codigo, f.sucursal_id, f.turno_id, f.haber])
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    expect(ventas).toEqual([
      ['4.1.01', e.centro.id, e.manana.id, '1000'],
      ['4.1.01', e.norte.id, e.tarde.id, '2000'],
      ['4.1.02', e.centro.id, e.tarde.id, '500'],
    ].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))));
    const total = filas.reduce((s, f) => [s[0] + BigInt(f.debe), s[1] + BigInt(f.haber)], [0n, 0n]);
    expect(total).toEqual([3500n, 3500n]);
  };
  await comprobarRenglones(resumen.asiento_id);
  const propsAntes = await conPostgres((bd) => bd<{ id: string; sucursal_id: string; turno_id: string }[]>`
    select id, sucursal_id, turno_id from public.propuestas where libro_id = ${e.libro} order by linea`);
  expect(propsAntes).toHaveLength(3);

  await crearResumenAgente(e.libro, e.sujeto, resumen.asiento_id, '2026-01-10');
  const reversa = await revertirResumenVentasFudo(actorDueno, randomUUID(), {
    asiento_id: resumen.asiento_id, fecha: '2026-01-10', motivo: 'Reversa de resumen inventada',
    segundo_factor: dueno.segundoFactor(),
  }) as { reversa_id: string };
  expect(reversa.reversa_id).toBeTruthy();
  expect(await conPostgres((bd) => bd<{ asiento_id: string | null }[]>`
    select asiento_id from public.propuestas where libro_id = ${e.libro}`)).toEqual([
    { asiento_id: null }, { asiento_id: null }, { asiento_id: null },
  ]);
  expect(await conPostgres((bd) => bd<{ id: string; sucursal_id: string; turno_id: string }[]>`
    select id, sucursal_id, turno_id from public.propuestas where libro_id = ${e.libro} order by linea`))
    .toEqual(propsAntes);

  const reconfirmado = await op<{ asiento_id: string; propuestas: number }>(actorDueno, 'confirmar_resumen_ventas_fudo', {
    libro_id: e.libro, fecha: '2026-01-10',
  });
  expect(reconfirmado.propuestas).toBe(3);
  expect(reconfirmado.asiento_id).not.toBe(resumen.asiento_id);
  await comprobarRenglones(reconfirmado.asiento_id);
});

test('API, REST y MCP: mismas reglas de dimensiones y la IA no corrige ni confirma', async () => {
  const e = await crearEscenario();
  const propRuta = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await conEstado(corregirPropuestaRuta(solicitud(dueno.token, `/propuestas/${propRuta}`, 'PATCH', {
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  }), contexto(propRuta)), 200);
  expect(await leerPropuesta(propRuta)).toMatchObject({ sucursal_id: e.centro.id, turno_id: e.manana.id });

  const propMcp = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  const respuestaMcp = await operacionMcp('corregir_propuesta').ejecutar(actorDueno, {
    propuesta_id: propMcp, sucursal_id: e.norte.id, turno_id: e.tarde.id,
  }, randomUUID());
  expect(respuestaMcp).toMatchObject({ id: propMcp, sucursal_id: e.norte.id, turno_id: e.tarde.id });

  const asientoMcp = await operacionMcp('registrar_asiento').ejecutar(actorDueno, {
    libro_id: e.libro, fecha: '2026-01-14', tipo: 'manual', motivo: 'Asiento vía MCP',
    renglones: [
      { cuenta_id: e.cuentas['5.1.01'], debe: '250', sucursal_id: e.centro.id, turno_id: e.manana.id },
      { cuenta_id: e.cuentas['1.1.01.01'], haber: '250' },
    ],
  }, randomUUID()) as { id: string };
  expect((await dimensionesDeAsiento(asientoMcp.id)).find((f) => f.codigo === '5.1.01')).toMatchObject({
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  });

  const propAjena = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  const ajeno = await crearEscenario();
  await expect(op(actorDueno, 'corregir_propuesta', {
    propuesta_id: propAjena, sucursal_id: ajeno.centro.id,
  })).rejects.toMatchObject({ codigo: 'entrada' });
  await expect(op(actorIa, 'corregir_propuesta', {
    propuesta_id: propMcp, sucursal_id: e.centro.id,
  })).rejects.toMatchObject({ codigo: 'prohibido', message: 'No tenés permiso para esta operación.' });
  const ia = await crearAsistente(e.sujeto);
  await expect(op(ia, 'confirmar_propuestas', { libro_id: e.libro, propuestas: [propMcp] })).rejects.toMatchObject({
    codigo: 'prohibido', message: 'La llave del libro está en modo aprobación: la IA no confirma propuestas.',
  });
  expect(await leerPropuesta(propMcp)).toMatchObject({ asiento_id: null });
});

test('propuestas: confirmar, regla Fudo y persona no ignoran dimensiones; enseñar regla exige cuenta', async () => {
  const e = await crearEscenario();
  const propConf = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  const resConf = await op<Record<string, unknown>>(actorDueno, 'corregir_propuesta', {
    propuesta_id: propConf, contrapartida_id: e.cuentas['5.2.01'],
    sucursal_id: e.centro.id, turno_id: e.manana.id, confirmar: true,
  });
  expect(resConf).toMatchObject({
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  const guardadaConf = await leerPropuesta(propConf);
  expect(guardadaConf).toMatchObject({
    contrapartida_id: e.cuentas['5.2.01'], sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  expect(guardadaConf.asiento_id).toBeTruthy();
  const filasConf = await dimensionesDeAsiento(guardadaConf.asiento_id!);
  expect(filasConf.find((f) => f.codigo === '5.2.01')).toMatchObject({
    sucursal_id: e.centro.id, turno_id: e.manana.id, comun_confirmado: false, motivo_comun: null,
  });
  expect(filasConf.find((f) => f.codigo === '1.1.01.01')).toMatchObject({ sucursal_id: null, turno_id: null });

  const propQuitar = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await op(actorDueno, 'corregir_propuesta', {
    propuesta_id: propQuitar, comun_confirmado: true, motivo_comun: 'Compra común a quitar',
  });
  const resQuitar = await op<Record<string, unknown>>(actorDueno, 'corregir_propuesta', {
    propuesta_id: propQuitar, contrapartida_id: e.cuentas['5.3.01'], comun_confirmado: false, confirmar: true,
  });
  expect(resQuitar).toMatchObject({
    comun_confirmado: false, motivo_comun: null,
  });
  const guardadaQuitar = await leerPropuesta(propQuitar);
  expect(guardadaQuitar).toMatchObject({
    contrapartida_id: e.cuentas['5.3.01'], sucursal_id: null, turno_id: null,
    comun_confirmado: false, motivo_comun: null,
  });
  expect(guardadaQuitar.asiento_id).toBeTruthy();
  expect((await dimensionesDeAsiento(guardadaQuitar.asiento_id!)).every((f) => f.sucursal_id === null
    && f.turno_id === null && f.comun_confirmado === null && f.motivo_comun === null)).toBe(true);

  const reglaImport = await op<{ id: string }>(actorDueno, 'importar_fudo', {
    libro_id: e.libro, formato: 'fudo_gastos', nombre_archivo: 'regla-261.xlsx',
    huella: randomBytes(32).toString('hex'),
    filas: [filaFudo(2, '2026-01-10', {
      concepto: 'Compra de hielo inventada', tipo_movimiento: 'gasto', sentido: 'salida', venta_id: null,
      detalle: { proveedor: 'Proveedor Inventado', comentario: 'Hielo inventado' },
    })],
  });
  const [propRegla] = await conPostgres((bd) => bd<{ id: string }[]>`
    select id from public.propuestas where importacion_id = ${reglaImport.id}`);
  const reglasAntes = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.reglas where libro_id = ${e.libro}`);
  const resRegla = await op<Record<string, unknown>>(actorDueno, 'corregir_propuesta', {
    propuesta_id: propRegla.id, contrapartida_id: e.cuentas['5.3.01'],
    campo_regla_fudo: 'proveedor', ensenar_regla: 'Proveedor Inventado',
    sucursal_id: e.norte.id, turno_id: e.tarde.id, confirmar: true,
  });
  expect(resRegla).toMatchObject({
    sucursal_id: e.norte.id, turno_id: e.tarde.id,
  });
  const guardadaRegla = await leerPropuesta(propRegla.id);
  expect(guardadaRegla).toMatchObject({
    contrapartida_id: e.cuentas['5.3.01'], sucursal_id: e.norte.id, turno_id: e.tarde.id,
  });
  expect(guardadaRegla.asiento_id).toBeTruthy();
  const filasRegla = await dimensionesDeAsiento(guardadaRegla.asiento_id!);
  expect(filasRegla.find((f) => f.codigo === '5.3.01')).toMatchObject({
    sucursal_id: e.norte.id, turno_id: e.tarde.id,
  });
  expect(filasRegla.find((f) => f.codigo === '1.1.01.01')).toMatchObject({ sucursal_id: null, turno_id: null });
  const reglasDespues = await conPostgres((bd) => bd<{ n: number; campo: string }[]>`
    select count(*)::int as n, min(campo) as campo from public.reglas where libro_id = ${e.libro}`);
  expect(reglasDespues[0]).toEqual({ n: reglasAntes[0].n + 1, campo: 'proveedor' });

  const { personas } = await listarPersonasParaSalida(actorDueno, e.libro);
  const titular = personas[0];
  expect(titular).toBeDefined();
  const propRetiro = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await expect(op(actorDueno, 'corregir_propuesta', {
    propuesta_id: propRetiro, beneficiario_retiro_id: titular.id, clasificacion_retiro: 'retiro',
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('resultado') });
  expect(await leerPropuesta(propRetiro)).toMatchObject({
    contrapartida_id: e.cuentas['5.1.01'], sucursal_id: null, turno_id: null,
    comun_confirmado: false, motivo_comun: null, asiento_id: null,
  });

  const propPersona = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await op(actorDueno, 'corregir_propuesta', {
    propuesta_id: propPersona, comun_confirmado: true, motivo_comun: 'Compra común de persona',
  });
  await op(actorDueno, 'corregir_propuesta', {
    propuesta_id: propPersona, beneficiario_retiro_id: titular.id, clasificacion_retiro: 'retiro',
    comun_confirmado: false, confirmar: true,
  });
  const guardadaPersona = await leerPropuesta(propPersona);
  expect(guardadaPersona).toMatchObject({
    sucursal_id: null, turno_id: null, comun_confirmado: false, motivo_comun: null,
  });
  expect(guardadaPersona.contrapartida_id).not.toBe(e.cuentas['5.1.01']);
  expect(guardadaPersona.asiento_id).toBeTruthy();
  expect((await dimensionesDeAsiento(guardadaPersona.asiento_id!)).every((f) => f.sucursal_id === null
    && f.turno_id === null && f.comun_confirmado === null && f.motivo_comun === null)).toBe(true);

  const propPrevia = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await op(actorDueno, 'corregir_propuesta', { propuesta_id: propPrevia, sucursal_id: e.centro.id, turno_id: e.manana.id });
  await op(actorDueno, 'corregir_propuesta', { propuesta_id: propPrevia, contrapartida_id: e.cuentas['5.3.01'] });
  const confirmadaPrevia = await op<{ asientos: { asiento_id: string }[] }>(actorDueno, 'confirmar_propuestas', {
    libro_id: e.libro, propuestas: [propPrevia],
  });
  const filasPrevia = await dimensionesDeAsiento(confirmadaPrevia.asientos[0].asiento_id);
  expect(filasPrevia.find((f) => f.codigo === '5.3.01')).toMatchObject({
    sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  expect(filasPrevia.find((f) => f.codigo === '1.1.01.01')).toMatchObject({ sucursal_id: null, turno_id: null });

  const propReglaSinCuenta = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await expect(op(actorDueno, 'corregir_propuesta', {
    propuesta_id: propReglaSinCuenta, sucursal_id: e.centro.id, ensenar_regla: 'Compra inventada',
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('cuenta') });
  expect(await leerPropuesta(propReglaSinCuenta)).toMatchObject({ sucursal_id: null, turno_id: null });
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.reglas where libro_id = ${e.libro}`)).toEqual(reglasDespues.map(({ n }) => ({ n })));
  await enTransaccionDePrueba(async (tx) => {
    await comoActorSql(tx, dueno.id, { actor_tipo: 'persona', canal: 'app' });
    await expect(tx.savepoint((sp) => ejecutarEnSql(sp, 'corregir_propuesta', {
      propuesta_id: propReglaSinCuenta, sucursal_id: e.centro.id, ensenar_regla: 'Compra inventada',
    }))).rejects.toMatchObject({ code: 'FZ400', message: expect.stringContaining('regla') });
  });
  expect(await leerPropuesta(propReglaSinCuenta)).toMatchObject({ sucursal_id: null, turno_id: null });
});

test('Fudo: anulación y consumo interno con dimensiones en el resumen y al confirmar', async () => {
  const e = await crearEscenario();
  await op(actorDueno, 'configurar_medio_pago', {
    libro_id: e.libro, nombre: 'Efectivo', tipo_destino: 'cuenta', cuenta_id: e.cuentas['1.1.01.01'], canal: 'salon',
  });
  await op(actorDueno, 'configurar_medio_pago', {
    libro_id: e.libro, nombre: 'Marketing', tipo_destino: 'consumo_interno', canal: 'salon',
  });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Centro', sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  await op(actorDueno, 'configurar_mapeo_caja_fudo', {
    libro_id: e.libro, caja_fudo: 'Caja Norte', sucursal_id: e.norte.id, turno_id: e.tarde.id,
  });
  const importacion = await op<{ id: string }>(actorDueno, 'importar_fudo', {
    libro_id: e.libro, formato: 'fudo_ventas', nombre_archivo: 'anulacion-consumo-261.xlsx',
    huella: randomBytes(32).toString('hex'),
    filas: [
      filaFudo(2, '2026-01-10', { importe: '1000', medio_pago: 'Efectivo',
        detalle: { caja: 'Caja Centro', hora_venta: '18' } }),
      filaFudo(3, '2026-01-10', { importe: '400', medio_pago: 'Efectivo', tipo_movimiento: 'anulacion',
        detalle: { caja: 'Caja Centro', hora_venta: '18' } }),
      filaFudo(4, '2026-01-10', { importe: '200', medio_pago: 'Efectivo',
        detalle: { caja: 'Caja Norte', hora_venta: '10' } }),
      filaFudo(5, '2026-01-10', { importe: '630', medio_pago: 'Marketing',
        detalle: { caja: 'Caja Centro', hora_venta: '10', costo_centavos: '630' } }),
    ],
  });
  const propsConsumo = await conPostgres((bd) => bd<{
    id: string; linea: number; fudo_tipo: string; sucursal_id: string | null; turno_id: string | null;
  }[]>`
    select id, linea, fudo_tipo, sucursal_id, turno_id from public.propuestas
    where importacion_id = ${importacion.id} order by linea`);
  expect(propsConsumo.find((p) => p.linea === 5)).toMatchObject({
    fudo_tipo: 'consumo_interno', sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  const consumo = propsConsumo.find((p) => p.linea === 5)!;
  const confConsumo = await op<{ asientos: { asiento_id: string }[] }>(actorDueno, 'confirmar_propuestas', {
    libro_id: e.libro, propuestas: [consumo.id],
  });
  const filasConsumo = await dimensionesDeAsiento(confConsumo.asientos[0].asiento_id);
  expect(filasConsumo).toHaveLength(2);
  for (const fila of filasConsumo) expect(fila).toMatchObject({
    sucursal_id: e.centro.id, turno_id: e.manana.id, comun_confirmado: false, motivo_comun: null,
  });

  const resumen = await op<{ asiento_id: string; propuestas: number }>(actorDueno, 'confirmar_resumen_ventas_fudo', {
    libro_id: e.libro, fecha: '2026-01-10',
  });
  expect(resumen.propuestas).toBe(3);
  const filas = await dimensionesDeAsiento(resumen.asiento_id);
  const cobro = filas.filter((f) => f.codigo === '1.1.01.01');
  expect(cobro).toHaveLength(1);
  expect(cobro[0]).toMatchObject({ debe: '800', haber: '0', sucursal_id: null, turno_id: null });
  const ventas = filas.filter((f) => f.codigo === '4.1.01').map((f) => [f.sucursal_id, f.turno_id, f.haber]);
  expect(ventas).toHaveLength(2);
  expect(ventas).toEqual(expect.arrayContaining([
    [e.centro.id, e.manana.id, '600'],
    [e.norte.id, e.tarde.id, '200'],
  ]));
});

test('IA: sin autorizaciones no confirma ni corrige dimensiones, con rechazo exacto y sin cambios', async () => {
  const e = await crearEscenario();
  const ia = await crearAsistente(e.sujeto);
  const prop = await crearPropuesta(e.libro, e.cuentas, '5.1.01');
  await op(actorDueno, 'corregir_propuesta', {
    propuesta_id: prop, sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  const asientosAntes = await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${e.libro}`);
  await expect(op(ia, 'confirmar_propuestas', { libro_id: e.libro, propuestas: [prop] }))
    .rejects.toMatchObject({ codigo: 'prohibido',
      message: 'La llave del libro está en modo aprobación: la IA no confirma propuestas.' });
  await expect(op(ia, 'confirmar_resumen_ventas_fudo', { libro_id: e.libro, fecha: '2026-01-10' }))
    .rejects.toMatchObject({ codigo: 'prohibido',
      message: 'El agente no tiene permiso vigente para confirmar el resumen diario de ventas de este libro: lo confirma una persona.' });
  expect(await leerPropuesta(prop)).toMatchObject({
    asiento_id: null, sucursal_id: e.centro.id, turno_id: e.manana.id,
  });
  expect(await conPostgres((bd) => bd<{ n: number }[]>`
    select count(*)::int as n from public.asientos where libro_id = ${e.libro}`)).toEqual(asientosAntes);

  for (const datos of [
    { propuesta_id: prop, turno_id: e.tarde.id },
    { propuesta_id: prop, contrapartida_id: e.cuentas['5.3.01'], sucursal_id: e.norte.id, confirmar: true },
  ]) {
    await expect(op(ia, 'corregir_propuesta', datos))
      .rejects.toMatchObject({ codigo: 'prohibido', message: 'No tenés permiso para esta operación.' });
  }
  expect(await leerPropuesta(prop)).toMatchObject({
    asiento_id: null, contrapartida_id: e.cuentas['5.1.01'], sucursal_id: e.centro.id, turno_id: e.manana.id,
    comun_confirmado: false, motivo_comun: null,
  });
});

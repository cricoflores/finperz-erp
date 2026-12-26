// #395-A (parte de #395) · base y motor de «cargar la condición fiscal anterior». Todos los datos son inventados.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, expect, test } from 'vitest';

import {
  consultarCondicionesFiscales, ejecutarComando, previsualizarCambioInicio, UsuarioAutenticado,
} from '../../packages/motor/src/index';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  comoUsuarioSQL, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, type Sesion,
} from './entorno';

type Bd = TransaccionPrueba;
type Operacion = Parameters<typeof ejecutarComando>[1];
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };
type FilaFiscal = { condicion: string; categoria: string | null; desde: string; hasta: string | null };

const CARGAR = 'finperz_privado.cargar_condicion_fiscal_anterior(uuid,text,text,date,date)';
const REVISAR = 'finperz_privado.revisar_cambio_inicio(public.libros,jsonb,jsonb)';
const ESTRUCTURA = {
  locales: { cantidad: 1, detalle: [] }, punto_venta: 'fudo', quiere_probar_punto_venta: false,
  bancos: [], billeteras: [], tarjetas: [], cobros: ['efectivo'], ecommerce: [], delivery: [],
};

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-395-${randomUUID()}@example.com`, true);
  return { sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
}
const operar = (p: Persona, op: Operacion, datos: object, clave: string = randomUUID()) =>
  ejecutarComando(p.actor, op, clave, datos) as Promise<Record<string, unknown>>;

async function alta(
  p: Persona,
  { condicion = 'monotributo', categoria = 'D', desde = '2026-09-10', cuit = '20-12345678-6', tipoNegocio = 'servicios' } = {},
) {
  await operar(p, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(p, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { libro_id: libro, sujeto_id: sujeto, contribuyente_id: contribuyente } = await operar(p, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: tipoNegocio, forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { cuit, razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
      actividad: tipoNegocio === 'servicios' ? 'servicios' : 'venta_de_bienes', regimen_iibb: 'simplificado_cordoba' },
  }) as { libro_id: string; sujeto_id: string; contribuyente_id: string };
  await conPostgres((bd) => bd`update public.condiciones_fiscales set condicion = ${condicion}, categoria = ${categoria}, desde = ${desde}::date
    where contribuyente_id = ${contribuyente}`);
  return { ...p, libro, sujeto, contribuyente };
}
async function habilitarUsuario(p: Persona) {
  await conPostgres((bd) => bd`insert into public.usuarios (id) values (${p.sesion.id}) on conflict do nothing`);
}
type Negocio = Awaited<ReturnType<typeof alta>>;

const datosCarga = (n: { sujeto: string }, extra: object = {}) => ({
  sujeto_id: n.sujeto, condicion: 'responsable_inscripto', categoria: null, desde: '2026-03-01', primera_desde: '2026-09-10', ...extra,
});

async function filasFiscales(tx: Bd, contribuyente: string): Promise<FilaFiscal[]> {
  return tx<FilaFiscal[]>`select condicion, categoria, desde::text, hasta::text from public.condiciones_fiscales
    where contribuyente_id = ${contribuyente} order by desde`;
}

async function enSql(
  tx: Bd, p: { sesion: { id: string } }, operacion: string, datos: object,
  { usuario = p.sesion.id, contexto = { actor_tipo: 'persona', canal: 'api' }, clave = randomUUID() as string } = {},
) {
  await comoUsuarioSQL(tx, usuario, contexto);
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
const cargarSql = (tx: Bd, n: { sujeto: string; sesion: { id: string } }, datos = datosCarga(n), opciones = {}) =>
  enSql(tx, n, 'cargar_condicion_fiscal_anterior', datos, opciones);

async function cambiar(tx: Bd, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), firma).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}
async function falsoSinProteccion(comprobar: (tx: Bd) => Promise<unknown>, quitar: (tx: Bd) => Promise<unknown>) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    await expect(comprobar(tx)).rejects.toThrow();
  });
}

async function abrir(n: Negocio, arranque = '2026-09-16') {
  await operar(n, 'guardar_estructura', { sujeto_id: n.sujeto, estructura: ESTRUCTURA });
  await operar(n, 'guardar_mapa_cobro', { libro_id: n.libro });
  return operar(n, 'abrir_libro', {
    libro_id: n.libro, fecha_arranque: arranque, confirma_condicion_desde_arranque: true,
    saldos: [{ fila: 'caja', centavos: '100000' }],
  });
}
type Abierta = Negocio & { arranque: string };
async function abierta(p: Persona, opciones: Parameters<typeof alta>[1] = {}, arranque = '2026-09-16'): Promise<Abierta> {
  const n = await alta(p, opciones);
  await abrir(n, arranque);
  return { ...n, arranque };
}
const cambio = (fecha: string, extra: object = {}) => ({
  fecha_arranque: fecha, saldos: [{ fila: 'caja', centavos: '100000' }], ...extra,
});

beforeAll(prepararMotor);
afterAll(liberarMotor);

test('caso 1 · carga la condición anterior con hasta exclusivo, auditoría y lectura ordenada', async () => {
  const p = await nueva('caso1');
  const n = await alta(p);
  expect(await operar(p, 'cargar_condicion_fiscal_anterior', datosCarga(n))).toEqual({});

  const filas = await conPostgres((bd) => filasFiscales(bd as unknown as Bd, n.contribuyente));
  expect(filas).toEqual([
    { condicion: 'responsable_inscripto', categoria: null, desde: '2026-03-01', hasta: '2026-09-10' },
    { condicion: 'monotributo', categoria: 'D', desde: '2026-09-10', hasta: null },
  ]);
  expect(await consultarCondicionesFiscales(p.actor, n.sujeto)).toEqual(filas);
  const [auditoria] = await conPostgres((bd) => bd<{ accion: string; actor_id: string; detalle: object }[]>`
    select accion, actor_id, detalle from public.auditoria
    where sujeto_id = ${n.sujeto} and accion = 'cargar_condicion_fiscal_anterior'`);
  expect(auditoria).toEqual({
    accion: 'cargar_condicion_fiscal_anterior', actor_id: p.sesion.id,
    detalle: { contribuyente_id: n.contribuyente, condicion: 'responsable_inscripto', categoria: null,
      desde: '2026-03-01', hasta: '2026-09-10' },
  });
});

test('caso 2 corregido · adelantar a un día responsable inscripto se rechaza con mensaje claro, sin escribir ni mostrar datos ajenos', async () => {
  const p = await nueva('caso2');
  const n = await abierta(p);
  await operar(p, 'cargar_condicion_fiscal_anterior', datosCarga(n));
  const antes = await conPostgres((bd) => bd<{ foto: object }[]>`select jsonb_build_object(
    'libro', (select to_jsonb(l) from public.libros l where l.id = ${n.libro}),
    'asientos', (select count(*) from public.asientos a where a.libro_id = ${n.libro}),
    'fiscal', (select jsonb_agg(to_jsonb(f) order by f.desde) from public.condiciones_fiscales f where f.contribuyente_id = ${n.contribuyente})
  ) as foto`);

  const vista = await previsualizarCambioInicio(p.actor, { libro_id: n.libro, ...cambio('2026-09-01') });
  expect(vista).toMatchObject({
    puede_confirmar: false,
    bloqueos: [{ codigo: 'inicio_responsable_inscripto',
      mensaje: 'No se puede adelantar el inicio: en alguno de los días que sumás eras Responsable Inscripto y el sistema todavía no lleva el IVA.' }],
  });
  await expect(operar(p, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio('2026-09-01') }))
    .rejects.toMatchObject({ codigo: 'conflicto',
      message: 'No se puede adelantar el inicio: en alguno de los días que sumás eras Responsable Inscripto y el sistema todavía no lleva el IVA.' });
  expect(await conPostgres((bd) => bd<{ foto: object }[]>`select jsonb_build_object(
    'libro', (select to_jsonb(l) from public.libros l where l.id = ${n.libro}),
    'asientos', (select count(*) from public.asientos a where a.libro_id = ${n.libro}),
    'fiscal', (select jsonb_agg(to_jsonb(f) order by f.desde) from public.condiciones_fiscales f where f.contribuyente_id = ${n.contribuyente})
  ) as foto`)).toEqual(antes);

  // Quien solo tiene permiso de contador recibe el rechazo genérico, sin el motivo fiscal.
  const contador = await nueva('contador2');
  await habilitarUsuario(contador);
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
    values (${n.sujeto}, ${contador.sesion.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`);
  await expect(previsualizarCambioInicio(contador.actor, { libro_id: n.libro, ...cambio('2026-09-01') }))
    .rejects.toMatchObject({ codigo: 'prohibido', message: 'No tenés permiso para esta operación.' });

  // La protección nueva es la que frena: sin ella, el mismo adelanto pasaría.
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => enSql(sp, n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio('2026-09-01') })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'inicio_responsable_inscripto' });
  }, (tx) => cambiar(tx, REVISAR, "and f.condicion = 'responsable_inscripto'", 'and false'));
});

test('caso 2 en rango · cualquier día que se suma como responsable inscripto frena, con bordes y control negativo de mirar solo el día nuevo', async () => {
  const p = await nueva('rango');
  const n = await abierta(p, { desde: '2026-07-01' }, '2026-08-01');
  const primera = { ...datosCarga(n), condicion: 'responsable_inscripto', categoria: null, desde: '2026-04-01', primera_desde: '2026-07-01' };
  const segunda = { ...datosCarga(n), condicion: 'monotributo', categoria: 'D', desde: '2026-03-01', primera_desde: '2026-04-01' };
  expect(await operar(p, 'cargar_condicion_fiscal_anterior', primera)).toEqual({});
  expect(await operar(p, 'cargar_condicion_fiscal_anterior', segunda)).toEqual({});
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, n.contribuyente))).toEqual([
    { condicion: 'monotributo', categoria: 'D', desde: '2026-03-01', hasta: '2026-04-01' },
    { condicion: 'responsable_inscripto', categoria: null, desde: '2026-04-01', hasta: '2026-07-01' },
    { condicion: 'monotributo', categoria: 'D', desde: '2026-07-01', hasta: null },
  ]);

  const rechazar = (tx: Bd, fecha: string) => expect(tx.savepoint((sp) =>
    enSql(sp, n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio(fecha) })))
    .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'inicio_responsable_inscripto' });
  const permitir = async (tx: Bd, fecha: string) => {
    const fin = new Error('revertir el adelanto permitido');
    await expect(tx.savepoint(async (sp) => {
      await enSql(sp, n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio(fecha) });
      const [libro] = await sp<{ fecha_arranque: string }[]>`select fecha_arranque::text from public.libros where id = ${n.libro}`;
      expect(libro.fecha_arranque).toBe(fecha);
      throw fin;
    })).rejects.toBe(fin);
  };
  await enTransaccionDePrueba(async (tx) => {
    for (const fecha of ['2026-03-15', '2026-04-01', '2026-06-30']) await rechazar(tx, fecha);
    for (const fecha of ['2026-07-01', '2026-07-10']) await permitir(tx, fecha);
    const vista = await (async () => {
      await comoUsuarioSQL(tx, p.sesion.id, { actor_tipo: 'persona', canal: 'api' });
      const [{ vista }] = await tx<{ vista: Awaited<ReturnType<typeof previsualizarCambioInicio>> }[]>`
        select public.previsualizar_cambio_inicio(${n.libro}::uuid, ${JSON.stringify(cambio('2026-03-15'))}::text::jsonb) as vista`;
      await tx`reset role`;
      return vista;
    })();
    expect(vista).toMatchObject({ puede_confirmar: false,
      bloqueos: expect.arrayContaining([expect.objectContaining({ codigo: 'inicio_responsable_inscripto' })]) });
  });

  // Control negativo: mirar solo el día nuevo deja pasar el 15/03 aunque el rango incluya RI.
  await falsoSinProteccion(async (tx) => { await rechazar(tx, '2026-03-15'); },
    (tx) => cambiar(tx, REVISAR,
      "and f.desde < p_libro.fecha_arranque and coalesce(f.hasta, 'infinity'::date) > v_fecha",
      "and v_fecha >= f.desde and (f.hasta is null or f.hasta > v_fecha)"));
});

test('caso 3 · sin cargar la anterior ni confirmar, el adelanto se rechaza como hoy y no escribe', async () => {
  const p = await nueva('caso3');
  const n = await abierta(p);
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => enSql(sp, n, 'adelantar_fecha_arranque', { libro_id: n.libro, ...cambio('2026-09-01') })))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'condicion_desde_arranque_confirmada',
        message: expect.stringContaining('el 01/09/2026') });
    expect(await tx<{ fecha_arranque: string }[]>`select fecha_arranque::text from public.libros where id = ${n.libro}`)
      .toEqual([{ fecha_arranque: n.arranque }]);
  });
});

test('caso 4 · una fecha igual o posterior a la primera condición se rechaza con FZ400, sin escribir', async () => {
  const p = await nueva('caso4');
  const n = await alta(p);
  await enTransaccionDePrueba(async (tx) => {
    for (const desde of ['2026-09-10', '2026-09-11']) {
      await expect(tx.savepoint((sp) => cargarSql(sp, n, datosCarga(n, { desde }))))
        .rejects.toMatchObject({ code: 'FZ400', message: expect.stringContaining('anterior a la primera condición') });
    }
    expect(await filasFiscales(tx, n.contribuyente)).toHaveLength(1);
  });
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => cargarSql(sp, n, datosCarga(n, { desde: '2026-09-10' }))))
      .rejects.toMatchObject({ code: 'FZ400' });
  }, (tx) => cambiar(tx, CARGAR, 'if p_desde is null or p_desde >= v_primera.desde then', 'if p_desde is null then'));
});

test('casos 5 y 6 · una anterior que no cubre el inicio se guarda, y otra anterior encadena tres tramos usando la primera registrada', async () => {
  const p = await nueva('caso56');
  const n = await alta(p);
  const cinco = datosCarga(n, { condicion: 'exento', categoria: null, desde: '2026-09-05', primera_desde: '2026-09-10' });
  const seis = datosCarga(n, { condicion: 'responsable_inscripto', categoria: null, desde: '2026-03-01', primera_desde: '2026-09-05' });
  const comprobar = async (tx: Bd) => {
    expect(await cargarSql(tx, n, cinco)).toEqual({});
    const trasCinco = await filasFiscales(tx, n.contribuyente);
    expect(trasCinco).toEqual([
      { condicion: 'exento', categoria: null, desde: '2026-09-05', hasta: '2026-09-10' },
      { condicion: 'monotributo', categoria: 'D', desde: '2026-09-10', hasta: null },
    ]);
    expect(trasCinco.some((f) => f.desde <= '2026-09-01' && (f.hasta === null || f.hasta > '2026-09-01'))).toBe(false);
    expect(await cargarSql(tx, n, seis)).toEqual({});
    expect(await filasFiscales(tx, n.contribuyente)).toEqual([
      { condicion: 'responsable_inscripto', categoria: null, desde: '2026-03-01', hasta: '2026-09-05' },
      { condicion: 'exento', categoria: null, desde: '2026-09-05', hasta: '2026-09-10' },
      { condicion: 'monotributo', categoria: 'D', desde: '2026-09-10', hasta: null },
    ]);
  };
  await enTransaccionDePrueba(comprobar);
  // Control negativo del caso 6: si tomara la vigente abierta en vez de la primera registrada, fallaría.
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, CARGAR,
    'where contribuyente_id = v_contribuyente order by desde limit 1',
    'where contribuyente_id = v_contribuyente and hasta is null'));
});

test('caso 7 · dos cargas simultáneas con claves distintas: entra una y la otra recibe FZ409; el control de primera_desde la frena', async () => {
  const p = await nueva('caso7');
  const n = await alta(p);
  const llamar = (desde: string) => conPostgres(async (cliente) => cliente.begin(async (tx) => {
    await comoUsuarioSQL(tx, p.sesion.id, { actor_tipo: 'persona', canal: 'api' });
    await tx`select respuesta from public.ejecutar_comando(${randomUUID()}::uuid, 'cargar_condicion_fiscal_anterior',
      ${JSON.stringify(datosCarga(n, { desde }))}::text::jsonb)`;
    return 'ok';
  }).then((resultado) => resultado));
  const [a, b] = await Promise.allSettled([llamar('2026-03-10'), llamar('2026-03-01')]);
  const resultados = [a, b];
  expect(resultados.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const rechazo = resultados.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  expect(rechazo.reason).toMatchObject({ code: 'FZ409', constraint_name: 'historia_fiscal_cambiada',
    message: 'Tu historia fiscal cambió. Revisala de nuevo.' });
  const filas = await conPostgres((bd) => filasFiscales(bd as unknown as Bd, n.contribuyente));
  expect(filas).toHaveLength(2);

  const p2 = await nueva('control7');
  const n2 = await alta(p2);
  await falsoSinProteccion(async (tx) => {
    await cargarSql(tx, n2, datosCarga(n2, { desde: '2026-03-10' }));
    await expect(tx.savepoint((sp) => cargarSql(sp, n2, datosCarga(n2, { desde: '2026-03-01' }))))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'historia_fiscal_cambiada' });
  }, (tx) => cambiar(tx, CARGAR, 'if v_primera.desde is distinct from p_primera_desde then', 'if false then'));
});

test('caso 8 · la misma clave repetida deja un solo tramo y devuelve repetido', async () => {
  const p = await nueva('caso8');
  const n = await alta(p);
  const clave = randomUUID();
  const datos = datosCarga(n);
  await enTransaccionDePrueba(async (tx) => {
    await comoUsuarioSQL(tx, p.sesion.id, { actor_tipo: 'persona', canal: 'api' });
    const primera = await tx<{ respuesta: object; repetido: boolean }[]>`
      select respuesta, repetido from public.ejecutar_comando(${clave}::uuid, 'cargar_condicion_fiscal_anterior', ${JSON.stringify(datos)}::text::jsonb)`;
    const repetida = await tx<{ respuesta: object; repetido: boolean }[]>`
      select respuesta, repetido from public.ejecutar_comando(${clave}::uuid, 'cargar_condicion_fiscal_anterior', ${JSON.stringify(datos)}::text::jsonb)`;
    await tx`reset role`;
    expect(primera).toEqual([{ respuesta: {}, repetido: false }]);
    expect(repetida).toEqual([{ respuesta: {}, repetido: true }]);
    expect(await filasFiscales(tx, n.contribuyente)).toHaveLength(2);
  });
});

test('caso 9 y categoría · misma condición pide confirmar, y Monotributo exige categoría A a K', async () => {
  const p = await nueva('caso9');
  const n = await alta(p);
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => cargarSql(sp, n, datosCarga(n, { condicion: 'monotributo', categoria: 'D', desde: '2026-03-01' }))))
      .rejects.toMatchObject({ code: 'FZ409', constraint_name: 'misma_condicion_fiscal', message: expect.stringContaining('confirmá') });
  }, (tx) => cambiar(tx, CARGAR,
    'if (v_condicion, v_categoria) is not distinct from (v_primera.condicion, v_primera.categoria) then', 'if false then'));
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => cargarSql(sp, n, datosCarga(n, { condicion: 'monotributo', categoria: null, desde: '2026-03-01' }))))
      .rejects.toMatchObject({ code: 'FZ400', message: expect.stringContaining('categoría del monotributo') });
  }, (tx) => cambiar(tx, CARGAR,
    "if v_condicion = 'monotributo' and (v_categoria is null or v_categoria !~ '^[A-K]$') then", 'if false then'));
  await expect(operar(p, 'cargar_condicion_fiscal_anterior', datosCarga(n, { condicion: 'monotributo', categoria: 'Z', desde: '2026-03-01' })))
    .rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('categoría del monotributo') });
});

test('condición cerrada · solo admite las tres condiciones del sistema, por API o directo en la base, con control negativo', async () => {
  const p = await nueva('cerrada');
  const n = await alta(p);
  for (const condicion of ['Responsable Inscripto', 'RI', 'Monotributo', 'responsable inscripto']) {
    await expect(operar(p, 'cargar_condicion_fiscal_anterior', datosCarga(n, { condicion })))
      .rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('condicion: debe ser «monotributo» o «responsable_inscripto» o «exento»') });
    await enTransaccionDePrueba(async (tx) => {
      await expect(tx.savepoint((sp) => cargarSql(sp, n, datosCarga(n, { condicion }))))
        .rejects.toMatchObject({ code: 'FZ400', message: 'condicion: elegí monotributo, responsable_inscripto o exento.' });
      expect(await filasFiscales(tx, n.contribuyente)).toHaveLength(1);
    });
  }
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, n.contribuyente))).toHaveLength(1);
  // Control negativo: sin la lista cerrada en la base, el texto libre se guardaría.
  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => cargarSql(sp, n, datosCarga(n, { condicion: 'Responsable Inscripto' }))))
      .rejects.toMatchObject({ code: 'FZ400' });
  }, (tx) => cambiar(tx, CARGAR,
    "if v_condicion not in ('monotributo', 'responsable_inscripto', 'exento') then",
    'if false then'));
});

test('caso 10 · una sociedad no puede registrar un tramo anterior de Monotributo', async () => {
  const p = await nueva('caso10');
  await operar(p, 'responder_vos', { nombre: 'Representante Ejemplo', profesionales: [] });
  await operar(p, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const { sujeto_id: sujeto, contribuyente_id: contribuyente } = await operar(p, 'responder_negocio', {
    nombre: 'Sociedad Ejemplo SAU', lleva_negocio: true, tipo_negocio: 'servicios', forma: 'sau', datos_fiscales: 'ahora',
    fiscal: { cuit: '30-71234567-1', razon_social: 'Sociedad Ejemplo SAU', condicion_iva: 'responsable_inscripto',
      regimen_iibb: 'simplificado_cordoba', cierre_ejercicio: '12-31' },
    socios: [{ nombre: 'Socio Ejemplo', cuit: '20123456786', porcentaje_centesimos: 10000 }],
  }) as { sujeto_id: string; contribuyente_id: string };
  await conPostgres((bd) => bd`update public.condiciones_fiscales set desde = '2026-09-10' where contribuyente_id = ${contribuyente}`);
  const n = { ...p, sujeto, contribuyente };
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => cargarSql(sp, n,
      datosCarga(n, { condicion: 'monotributo', categoria: 'A', desde: '2026-03-01' }))))
      .rejects.toMatchObject({ code: '23514', constraint_name: 'condiciones_monotributo_persona_humana' });
    expect(await filasFiscales(tx, contribuyente)).toHaveLength(1);
  });
});

test('caso 11 · dueño de un negocio y no de otro del mismo CUIT: rechaza sin escribir; control negativo de exigir_dueno', async () => {
  const [p, otro] = [await nueva('caso11a'), await nueva('caso11b')];
  const a = await alta(p, { cuit: '20-12345678-6' });
  const b = await alta(otro, { cuit: '20-11111111-2' });
  await conPostgres((bd) => bd`update public.sujetos set contribuyente_id = ${a.contribuyente} where id = ${b.sujeto}`);
  const comprobar = async (tx: Bd) => {
    await expect(tx.savepoint((sp) => cargarSql(sp, a))).rejects.toMatchObject({ code: '42501' });
    expect(await filasFiscales(tx, a.contribuyente)).toHaveLength(1);
  };
  await falsoSinProteccion(comprobar, (tx) => cambiar(tx, CARGAR,
    'perform finperz_privado.exigir_dueno_del_contribuyente(v_contribuyente);', ''));
});

test('caso 12 · contador, asistente y credencial se rechazan por separado, cada uno con su control negativo', async () => {
  const p = await nueva('caso12');
  const n = await alta(p);
  const contador = await nueva('contador12');
  await habilitarUsuario(contador);
  await conPostgres((bd) => bd`insert into public.membresias (sujeto_id, usuario_id, rol, especialidad, permisos)
    values (${n.sujeto}, ${contador.sesion.id}, 'profesional', 'contador', array['ver', 'confirmar_propuestas', 'aprobar_cierre'])`);
  const directo = async (tx: Bd, contexto: object) => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: p.sesion.id, role: 'authenticated', aal: 'aal2', ...contexto })}, true)`;
    return tx`select finperz_privado.cargar_condicion_fiscal_anterior(${n.sujeto}::uuid, 'responsable_inscripto', null,
      '2026-03-01'::date, '2026-09-10'::date)`;
  };
  await enTransaccionDePrueba(async (tx) => {
    await expect(tx.savepoint((sp) => cargarSql(sp, n, datosCarga(n), { usuario: contador.sesion.id }))).rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint((sp) => cargarSql(sp, n, datosCarga(n), { contexto: { actor_tipo: 'ia', canal: 'app' } }))).rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint((sp) => cargarSql(sp, n, datosCarga(n), { contexto: { actor_tipo: 'persona', canal: 'api', credencial_id: randomUUID() } }))).rejects.toMatchObject({ code: '42501' });
    await expect(tx.savepoint((sp) => directo(sp, { actor_tipo: 'ia', canal: 'mcp', credencial_id: randomUUID() }))).rejects.toMatchObject({ code: '42501' });
    expect(await filasFiscales(tx, n.contribuyente)).toHaveLength(1);
  });

  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => cargarSql(sp, n, datosCarga(n), { usuario: contador.sesion.id }))).rejects.toMatchObject({ code: '42501' });
  }, async (tx) => {
    await cambiar(tx, CARGAR, 'if not public.es_dueno(p_sujeto) then raise insufficient_privilege; end if;', '');
    await cambiar(tx, CARGAR, 'perform finperz_privado.exigir_dueno_del_contribuyente(v_contribuyente);', '');
  });

  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => directo(sp, { actor_tipo: 'ia', canal: 'app' }))).rejects.toMatchObject({ code: '42501' });
  }, (tx) => cambiar(tx, CARGAR,
    "if public.correo_verificado() is null or v_actor.actor_tipo <> 'persona'\n    or v_actor.canal = 'mcp' or auth.jwt()->>'credencial_id' is not null then",
    'if public.correo_verificado() is null then'));

  await falsoSinProteccion(async (tx) => {
    await expect(tx.savepoint((sp) => directo(sp, { actor_tipo: 'persona', canal: 'api', credencial_id: randomUUID() }))).rejects.toMatchObject({ code: '42501' });
  }, async (tx) => {
    await cambiar(tx, 'finperz_privado.en_ambito_mcp(uuid)',
      "else auth.jwt()->>'credencial_id' is null and auth.jwt()->>'agente_id' is null end;", 'else true end;');
    await cambiar(tx, CARGAR, "or auth.jwt()->>'credencial_id' is not null", '');
  });
});

test('caso 13 · otro negocio del mismo CUIT ya abierto conserva asientos, saldos, cuentas y stock', async () => {
  const p = await nueva('caso13');
  const a = await alta(p, { tipoNegocio: 'gastronomia' });
  await operar(p, 'guardar_estructura', {
    sujeto_id: a.sujeto, estructura: ESTRUCTURA, empresas: { primera: 0, negocios: [
      { nombre: 'Café Ejemplo' }, { nombre: 'Panadería Ejemplo', cuit: '20123456786' },
    ] },
  });
  const [b] = await conPostgres((bd) => bd<{ id: string; libro_id: string; contribuyente_id: string }[]>`
    select s.id, l.id as libro_id, s.contribuyente_id from public.sujetos s join public.libros l on l.sujeto_id = s.id
    where s.contribuyente_id = ${a.contribuyente} and s.id <> ${a.sujeto}`);
  expect(b.contribuyente_id).toBe(a.contribuyente);
  await operar(p, 'responder_negocio', {
    sujeto_id: b.id, lleva_negocio: true, tipo_negocio: 'gastronomia', nombre: 'Panadería Ejemplo', forma: 'persona_humana', datos_fiscales: 'despues',
  });
  await operar(p, 'guardar_estructura', { sujeto_id: b.id, estructura: ESTRUCTURA });
  const abrirUno = async (libroId: string) => {
    await operar(p, 'guardar_mapa_cobro', { libro_id: libroId });
    await operar(p, 'guardar_stock_inicial', { libro_id: libroId, modo: 'total', total_centavos: '350000' });
    await operar(p, 'abrir_libro', {
      libro_id: libroId, fecha_arranque: '2026-09-16', confirma_condicion_desde_arranque: true,
      saldos: [{ fila: 'caja', centavos: '100000' }],
    });
  };
  await abrirUno(a.libro);
  await abrirUno(b.libro_id);
  const fotoB = () => conPostgres((bd) => bd<{ foto: object }[]>`select jsonb_build_object(
    'libro', (select to_jsonb(l) - 'id' from public.libros l where l.id = ${b.libro_id}),
    'asientos', (select jsonb_agg(to_jsonb(a) order by a.numero) from public.asientos a where a.libro_id = ${b.libro_id}),
    'renglones', (select jsonb_agg(to_jsonb(r) order by a.numero, r.orden) from public.renglones r join public.asientos a on a.id = r.asiento_id where a.libro_id = ${b.libro_id}),
    'cuentas', (select jsonb_agg(to_jsonb(c) order by c.codigo) from public.cuentas c where c.libro_id = ${b.libro_id}),
    'stock', (select to_jsonb(s) from public.stock_inicial s where s.libro_id = ${b.libro_id})
  ) as foto`);
  const antes = await fotoB();
  expect(await operar(p, 'cargar_condicion_fiscal_anterior', datosCarga(a))).toEqual({});
  expect(await fotoB()).toEqual(antes);
  expect(await consultarCondicionesFiscales(p.actor, b.id)).toEqual([
    { condicion: 'responsable_inscripto', categoria: null, desde: '2026-03-01', hasta: '2026-09-10' },
    { condicion: 'monotributo', categoria: 'D', desde: '2026-09-10', hasta: null },
  ]);
});

// #420 · Condición fiscal válida al guardar: solo monotributo con categoría A a K, responsable_inscripto o exento.
// Datos inventados (Café Ejemplo, 2026).
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, expect, test } from 'vitest';
import postgres from 'postgres';

import { PATCH as cambiarFiscal } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, urlPostgresDePrueba, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { ejecutarComando, UsuarioAutenticado } from '../../packages/motor/src/index';
import {
  comoUsuarioSQL, conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud,
  type Sesion,
} from './entorno';

type Bd = TransaccionPrueba;
type Operacion = Parameters<typeof ejecutarComando>[1];
type Persona = { sesion: Sesion; actor: UsuarioAutenticado };

const MSG_CONDICION = 'condicion: elegí monotributo, responsable_inscripto o exento.';
const MSG_CATEGORIA_MONO = 'categoria: elegí la categoría del monotributo, de la A a la K.';
const MSG_CATEGORIA_SOLO = 'categoria: la categoría es solo para Monotributo.';
const VALIDAR = 'finperz_privado.validar_condicion_fiscal(text,text)';
const TRIGGER = 'condiciones_fiscales_valida';
const ARCHIVO_MIGRACION = new URL('../../supabase/migrations/20270122120000_condicion_fiscal_valida.sql', import.meta.url);

async function nueva(prefijo: string): Promise<Persona> {
  const sesion = await entrar(`${prefijo}-420-${randomUUID()}@example.com`, true);
  return { sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
}
const operar = (p: Persona, op: Operacion, datos: object, clave: string = randomUUID()) =>
  ejecutarComando(p.actor, op, clave, datos) as Promise<Record<string, unknown>>;
const fiscal = (extra: object = {}) => ({
  nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20-12345678-6',
  condicion: 'monotributo', categoria: 'D', desde: '2026-01-01', ...extra,
});
async function crear(p: Persona, extra: object = {}) {
  return await operar(p, 'crear_sujeto', fiscal(extra)) as { id: string };
}
async function contribuyenteDe(sujetoId: string) {
  return (await conPostgres((bd) => bd<{ contribuyente_id: string }[]>`
    select contribuyente_id from public.sujetos where id = ${sujetoId}`))[0].contribuyente_id;
}
type FilaFiscal = { condicion: string; categoria: string | null; desde: string; hasta: string | null };
async function filasFiscales(tx: Bd, contribuyente: string): Promise<FilaFiscal[]> {
  return tx<FilaFiscal[]>`select condicion, categoria, desde::text, hasta::text from public.condiciones_fiscales
    where contribuyente_id = ${contribuyente} order by desde`;
}
async function enSql(
  tx: Bd, p: { sesion: { id: string } }, operacion: string, datos: object,
  { usuario = p.sesion.id, contexto: ctx = { actor_tipo: 'persona', canal: 'api' }, clave = randomUUID() as string } = {},
) {
  await comoUsuarioSQL(tx, usuario, ctx);
  const [{ respuesta }] = await tx<{ respuesta: Record<string, unknown> }[]>`
    select respuesta from public.ejecutar_comando(${clave}::uuid, ${operacion}, ${JSON.stringify(datos)}::text::jsonb)`;
  await tx`reset role`;
  await tx`set constraints all immediate`;
  await tx`set constraints all deferred`;
  return respuesta;
}
async function cambiar(tx: Bd, firma: string, de: string, a: string) {
  const [{ def }] = await tx<{ def: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as def`;
  expect(def.split(de), firma).toHaveLength(2);
  await tx.unsafe(def.replace(de, () => a));
}
async function falsoSinProteccion(comprobar: (tx: Bd) => Promise<unknown>, quitar: (tx: Bd) => Promise<unknown>, falla: RegExp) {
  await enTransaccionDePrueba(comprobar);
  await enTransaccionDePrueba(async (tx) => {
    await quitar(tx);
    await expect(comprobar(tx)).rejects.toThrow(falla);
  });
}
const rechaza = (tx: Bd, hacer: (sp: Bd) => Promise<unknown>, error: object) => expect(tx.savepoint(hacer)).rejects.toMatchObject(error);

beforeAll(prepararMotor);
afterAll(liberarMotor);

test('criterios 1 a 4 · condiciones y categorías inválidas se rechazan con el mensaje exacto por motor, REST y base', async () => {
  const p = await nueva('invalida');
  const invalidas = ['Monotributo', 'RI', 'Responsable Inscripto', '', '   ', undefined] as const;
  for (const condicion of invalidas) {
    await expect(operar(p, 'crear_sujeto', fiscal({ condicion }))).rejects.toMatchObject({
      codigo: 'entrada', message: MSG_CONDICION,
    });
    const respuesta = await conEstado(crearSujeto(solicitud(p.sesion.token, '/sujetos', 'POST', fiscal({ condicion }))), 400);
    expect(respuesta).toEqual({ error: MSG_CONDICION });
  }
  for (const categoria of [null, '', '   ', 'L', 'a', 'A de prueba']) {
    await expect(operar(p, 'crear_sujeto', fiscal({ categoria }))).rejects.toMatchObject({
      codigo: 'entrada', message: MSG_CATEGORIA_MONO,
    });
  }
  for (const condicion of ['exento', 'responsable_inscripto']) {
    await expect(operar(p, 'crear_sujeto', fiscal({ condicion, categoria: 'B' }))).rejects.toMatchObject({
      codigo: 'entrada', message: MSG_CATEGORIA_SOLO,
    });
    const respuesta = await conEstado(crearSujeto(solicitud(p.sesion.token, '/sujetos', 'POST',
      fiscal({ condicion, categoria: 'B' }))), 400);
    expect(respuesta).toEqual({ error: MSG_CATEGORIA_SOLO });
  }

  await enTransaccionDePrueba(async (tx) => {
    await rechaza(tx, (sp) => enSql(sp, p, 'crear_sujeto', fiscal({ condicion: 'RI' })), {
      code: 'FZ400', message: MSG_CONDICION,
    });
    await rechaza(tx, (sp) => enSql(sp, p, 'crear_sujeto', fiscal({ condicion: 'monotributo', categoria: 'L' })), {
      code: 'FZ400', message: MSG_CATEGORIA_MONO,
    });
    await rechaza(tx, (sp) => enSql(sp, p, 'crear_sujeto', fiscal({ condicion: 'exento', categoria: 'B' })), {
      code: 'FZ400', message: MSG_CATEGORIA_SOLO,
    });
  });

  // Las tres condiciones válidas, también con espacios en las puntas, se guardan y auditan recortadas.
  const conEspacios = await conEstado(crearSujeto(solicitud(p.sesion.token, '/sujetos', 'POST',
    fiscal({ condicion: '  monotributo  ', categoria: ' C ', nombre: 'Café Ejemplo con espacios' }))), 201);
  const contribuyente = await contribuyenteDe(conEspacios.id as string);
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, contribuyente))).toEqual([
    { condicion: 'monotributo', categoria: 'C', desde: '2026-01-01', hasta: null },
  ]);
  const [auditoria] = await conPostgres((bd) => bd<{ detalle: Record<string, string> }[]>`
    select detalle from public.auditoria where sujeto_id = ${conEspacios.id} and accion = 'crear_sujeto'`);
  expect(auditoria.detalle).toMatchObject({ condicion: 'monotributo', categoria: 'C' });

  const p2 = await nueva('validas');
  const exento = await crear(p2, { nombre: 'Café Exento', condicion: ' exento ', categoria: '   ' });
  const contribExento = await contribuyenteDe(exento.id);
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, contribExento))).toEqual([
    { condicion: 'exento', categoria: null, desde: '2026-01-01', hasta: null },
  ]);
  const pRi = await nueva('valida-ri');
  const ri = await crear(pRi, { nombre: 'Café RI', condicion: ' responsable_inscripto ', categoria: null, desde: '2026-02-01' });
  const contribRi = await contribuyenteDe(ri.id);
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, contribRi))).toEqual([
    { condicion: 'responsable_inscripto', categoria: null, desde: '2026-02-01', hasta: null },
  ]);
});

test('criterio 5 y orden · un rechazo no escribe nada, no cierra la vigencia y los permisos corren antes que la validación', async () => {
  const p = await nueva('atomica');
  const foto = (persona: Persona) => conPostgres(async (bd) => (await bd<{ foto: object }[]>`select jsonb_build_object(
    'contribuyentes', (select count(*) from public.contribuyentes where titular_id = ${persona.sesion.id}),
    'sujetos', (select count(*) from public.sujetos where titular_id = ${persona.sesion.id}),
    'membresias', (select count(*) from public.membresias where usuario_id = ${persona.sesion.id}),
    'libros', (select count(*) from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${persona.sesion.id}),
    'condiciones', (select count(*) from public.condiciones_fiscales f join public.sujetos s on s.contribuyente_id = f.contribuyente_id where s.titular_id = ${persona.sesion.id}),
    'auditoria', (select count(*) from public.auditoria a join public.sujetos s on s.id = a.sujeto_id where s.titular_id = ${persona.sesion.id})
  ) as foto`)[0].foto);
  const antesCrear = await foto(p);
  await expect(operar(p, 'crear_sujeto', fiscal({ condicion: 'RI' }))).rejects.toMatchObject({ codigo: 'entrada' });
  expect(await conEstado(crearSujeto(solicitud(p.sesion.token, '/sujetos', 'POST', fiscal({ categoria: 'L' }))), 400)).toBeDefined();
  expect(await foto(p)).toEqual(antesCrear);

  const pNuevo = await nueva('atomica-sql');
  const cero = await foto(pNuevo);
  await enTransaccionDePrueba(async (tx) => {
    await rechaza(tx, (sp) => enSql(sp, pNuevo, 'crear_sujeto', fiscal({ condicion: 'Monotributo' })), {
      code: 'FZ400', message: MSG_CONDICION,
    });
    expect(await tx`select jsonb_build_object(
      'contribuyentes', (select count(*) from public.contribuyentes where titular_id = ${pNuevo.sesion.id}),
      'sujetos', (select count(*) from public.sujetos where titular_id = ${pNuevo.sesion.id}),
      'membresias', (select count(*) from public.membresias where usuario_id = ${pNuevo.sesion.id}),
      'libros', (select count(*) from public.libros l join public.sujetos s on s.id = l.sujeto_id where s.titular_id = ${pNuevo.sesion.id}),
      'condiciones', (select count(*) from public.condiciones_fiscales f join public.sujetos s on s.contribuyente_id = f.contribuyente_id where s.titular_id = ${pNuevo.sesion.id}),
      'auditoria', (select count(*) from public.auditoria a join public.sujetos s on s.id = a.sujeto_id where s.titular_id = ${pNuevo.sesion.id})
    ) as foto`).toEqual([{ foto: cero }]);
  });

  // Cambio: la vigencia actual queda abierta y no aparece auditoría nueva.
  const p2 = await nueva('cambio-atomico');
  const sujeto = await crear(p2);
  const contribuyente = await contribuyenteDe(sujeto.id);
  const fotoCambio = () => conPostgres((bd) => bd<{ filas: FilaFiscal[]; auditoria: number }[]>`select
    (select jsonb_agg(to_jsonb(f) order by f.desde) from public.condiciones_fiscales f where f.contribuyente_id = ${contribuyente}) as filas,
    (select count(*)::int from public.auditoria where sujeto_id = ${sujeto.id} and accion = 'cambiar_condicion_fiscal') as auditoria`);
  const antesCambio = await fotoCambio();
  await expect(operar(p2, 'cambiar_condicion_fiscal', {
    sujeto_id: sujeto.id, condicion: 'exento', categoria: 'B', desde: '2026-06-01',
  })).rejects.toMatchObject({ codigo: 'entrada', message: MSG_CATEGORIA_SOLO });
  expect(await conEstado(cambiarFiscal(solicitud(p2.sesion.token, `/sujetos/${sujeto.id}`, 'PATCH', {
    condicion: 'RI', desde: '2026-06-01',
  }), contexto(sujeto.id)), 400)).toEqual({ error: MSG_CONDICION });
  expect(await fotoCambio()).toEqual(antesCambio);
  await enTransaccionDePrueba(async (tx) => {
    await rechaza(tx, (sp) => enSql(sp, p2, 'cambiar_condicion_fiscal', {
      sujeto_id: sujeto.id, condicion: 'monotributo', categoria: null, desde: '2026-06-01',
    }), { code: 'FZ400', message: MSG_CATEGORIA_MONO });
    expect(await filasFiscales(tx, contribuyente)).toEqual([
      { condicion: 'monotributo', categoria: 'D', desde: '2026-01-01', hasta: null },
    ]);
    expect(await tx<{ n: number }[]>`select count(*)::int as n from public.auditoria
      where sujeto_id = ${sujeto.id} and accion = 'cambiar_condicion_fiscal'`).toEqual([{ n: 0 }]);
  });

  // Permisos primero: un ajeno con una condición inválida recibe 42501, no el mensaje fiscal.
  const ajeno = await nueva('ajeno');
  await enTransaccionDePrueba(async (tx) => {
    await rechaza(tx, (sp) => enSql(sp, p2, 'cambiar_condicion_fiscal', {
      sujeto_id: sujeto.id, condicion: 'RI', categoria: null, desde: '2026-06-01',
    }, { usuario: ajeno.sesion.id }), { code: '42501' });
    expect(await filasFiscales(tx, contribuyente)).toEqual([
      { condicion: 'monotributo', categoria: 'D', desde: '2026-01-01', hasta: null },
    ]);
  });
});

test('criterio 6 · los caminos que ya validan siguen igual y una sociedad no puede ser Monotributo', async () => {
  const p = await nueva('caminos');
  await operar(p, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(p, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const negocio = await operar(p, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'servicios', forma: 'persona_humana', datos_fiscales: 'ahora',
    fiscal: { cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'monotributo', categoria: 'D',
      actividad: 'servicios', regimen_iibb: 'simplificado_cordoba' },
  }) as { sujeto_id: string; libro_id: string };
  const contribuyente = await contribuyenteDe(negocio.sujeto_id);
  const inicial = await conPostgres((bd) => filasFiscales(bd as unknown as Bd, contribuyente));
  expect(inicial).toHaveLength(1);
  expect(inicial[0]).toMatchObject({ condicion: 'monotributo', categoria: 'D', hasta: null });
  expect(inicial[0].desde).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  const pendiente = await nueva('completar');
  await operar(pendiente, 'responder_vos', { nombre: 'Titular Ejemplo', profesionales: [] });
  await operar(pendiente, 'responder_finanzas', { lleva_finanzas_personales: false, uso_mixto: [] });
  const sinFiscal = await operar(pendiente, 'responder_negocio', {
    nombre: 'Café Ejemplo', lleva_negocio: true, tipo_negocio: 'servicios', forma: 'persona_humana', datos_fiscales: 'despues',
  }) as { sujeto_id: string };
  expect(await operar(pendiente, 'completar_datos_fiscales', {
    sujeto_id: sinFiscal.sujeto_id,
    fiscal: { cuit: '20-12345678-6', razon_social: 'Titular Ejemplo', condicion_iva: 'exento', regimen_iibb: 'simplificado_cordoba' },
  })).toMatchObject({ sujeto_id: sinFiscal.sujeto_id });
  const contribPendiente = await contribuyenteDe(sinFiscal.sujeto_id);
  expect(await conPostgres((bd) => bd<{ condicion: string; categoria: string | null }[]>`
    select condicion, categoria from public.condiciones_fiscales where contribuyente_id = ${contribPendiente}`))
    .toEqual([{ condicion: 'exento', categoria: null }]);

  const p2 = await nueva('anterior');
  const n = await crear(p2, { desde: '2026-09-10' });
  const contribN = await contribuyenteDe(n.id);
  expect(await operar(p2, 'cargar_condicion_fiscal_anterior', {
    sujeto_id: n.id, condicion: 'responsable_inscripto', categoria: null, desde: '2026-03-01', primera_desde: '2026-09-10',
  })).toEqual({});
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, contribN))).toEqual([
    { condicion: 'responsable_inscripto', categoria: null, desde: '2026-03-01', hasta: '2026-09-10' },
    { condicion: 'monotributo', categoria: 'D', desde: '2026-09-10', hasta: null },
  ]);
  await expect(operar(p2, 'cargar_condicion_fiscal_anterior', {
    sujeto_id: n.id, condicion: 'RI', categoria: null, desde: '2026-02-01', primera_desde: '2026-03-01',
  })).rejects.toMatchObject({ codigo: 'entrada', message: expect.stringContaining('condicion: debe ser') });

  const p3 = await nueva('sociedad');
  await expect(operar(p3, 'crear_sujeto', fiscal({
    nombre: 'Sociedad Ejemplo SAU', tipo: 'persona_juridica', cuit: '30-71234567-1', condicion: 'monotributo', categoria: 'A',
  }))).rejects.toMatchObject({
    codigo: 'entrada', message: expect.stringContaining('Una sociedad no puede ser monotributista'),
  });
});

test('criterio 7 · el conteo de la migración informa solo el número y no modifica las filas viejas', async () => {
  const p = await nueva('conteo');
  const n = await crear(p, { desde: '2026-09-10' });
  const contribuyente = await contribuyenteDe(n.id);
  const sql = readFileSync(ARCHIVO_MIGRACION, 'utf8');
  const bloque = sql.match(/do \$conteo\$[\s\S]*?\$conteo\$;/)?.[0];
  expect(bloque, 'La migración trae el bloque de conteo.').toBeDefined();

  const avisos: string[] = [];
  const cliente = postgres(urlPostgresDePrueba().href, {
    max: 1, connect_timeout: 3, onnotice: (aviso) => avisos.push(aviso.message),
  });
  const deshacer = new Error('revertir el conteo');
  const filasViejas = [
    { condicion: 'RI', categoria: null, desde: '2026-01-01', hasta: '2026-02-01' },
    { condicion: 'monotributo', categoria: null, desde: '2026-02-01', hasta: '2026-03-01' },
    { condicion: 'exento', categoria: 'B', desde: '2026-03-01', hasta: '2026-09-10' },
  ];
  try {
    await expect(cliente.begin(async (tx) => {
      const bd = tx as unknown as Bd;
      await bd`set local session_replication_role = replica`;
      await bd`delete from public.condiciones_fiscales`;
      for (const f of filasViejas) {
        await bd`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde, hasta)
          values (${contribuyente}, ${f.condicion}, ${f.categoria}, ${f.desde}::date, ${f.hasta}::date)`;
      }
      await bd`set local session_replication_role = origin`;
      await bd.unsafe(bloque!);
      expect(await filasFiscales(bd, contribuyente)).toEqual(filasViejas);
      throw deshacer;
    })).rejects.toBe(deshacer);
  } finally {
    await cliente.end();
  }
  const texto = avisos.join('\n');
  expect(texto).toContain('Migración condicion_fiscal_valida: 3 fila(s) existente(s) con condición o categoría no reconocida (sin modificar).');
  expect(texto).not.toMatch(/Café Ejemplo|20-12345678-6/);
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, contribuyente))).toEqual([
    { condicion: 'monotributo', categoria: 'D', desde: '2026-09-10', hasta: null },
  ]);
});

test('criterio 8 · una vigencia vieja «RI» se cierra con una nueva válida y deja actualizar sus otros campos, no su condición', async () => {
  const p = await nueva('vieja');
  const n = await crear(p, { desde: '2026-09-10' });
  const contribuyente = await contribuyenteDe(n.id);
  await conPostgres((bd) => bd.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.condiciones_fiscales set condicion = 'RI', categoria = null, actividad = null, desde = '2026-03-01'
      where contribuyente_id = ${contribuyente}`;
    await tx`set local session_replication_role = origin`;
  }));

  await expect(operar(p, 'cambiar_condicion_fiscal', {
    sujeto_id: n.id, condicion: 'exento', categoria: null, desde: '2026-06-01',
  })).resolves.toEqual({});
  expect(await conPostgres((bd) => filasFiscales(bd as unknown as Bd, contribuyente))).toEqual([
    { condicion: 'RI', categoria: null, desde: '2026-03-01', hasta: '2026-06-01' },
    { condicion: 'exento', categoria: null, desde: '2026-06-01', hasta: null },
  ]);

  await enTransaccionDePrueba(async (tx) => {
    await tx`update public.condiciones_fiscales set desde = '2026-03-02' where contribuyente_id = ${contribuyente} and condicion = 'RI'`;
    await tx`update public.condiciones_fiscales set actividad = null where contribuyente_id = ${contribuyente} and condicion = 'RI'`;
    const [vieja] = await tx<{ desde: string }[]>`select desde::text from public.condiciones_fiscales
      where contribuyente_id = ${contribuyente} and condicion = 'RI'`;
    expect(vieja).toEqual({ desde: '2026-03-02' });
    await tx`set local session_replication_role = replica`;
    const [otro] = await tx<{ id: string }[]>`
      insert into public.contribuyentes (tipo, cuit) values ('persona_humana', '20123456786') returning id`;
    await tx`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, actividad, desde)
      values (${otro.id}, 'monotributo', null, null, '2026-01-01')`;
    await tx`set local session_replication_role = origin`;
    await tx`update public.condiciones_fiscales set actividad = 'servicios' where contribuyente_id = ${otro.id}`;
    expect(await tx`select actividad from public.condiciones_fiscales where contribuyente_id = ${otro.id}`)
      .toEqual([{ actividad: 'servicios' }]);
    await rechaza(tx, (sp) => sp`update public.condiciones_fiscales set condicion = 'RI'
      where contribuyente_id = ${contribuyente} and condicion = 'RI'`, {
      code: '23514', constraint_name: 'condiciones_fiscales_condicion_valida', message: MSG_CONDICION,
    });
    await rechaza(tx, (sp) => sp`update public.condiciones_fiscales set categoria = 'L'
      where contribuyente_id = ${contribuyente} and condicion = 'RI'`, {
      code: '23514', constraint_name: 'condiciones_fiscales_condicion_valida', message: MSG_CONDICION,
    });
  });
});

test('opcional #419 · adelantar el inicio bloquea primero el libro de Mis finanzas y después el contribuyente', async () => {
  const [{ def }] = await conPostgres((bd) => bd<{ def: string }[]>`
    select pg_get_functiondef('finperz_privado.adelantar_fecha_arranque(uuid,jsonb,text)'::regprocedure) as def`);
  const finanzas = def.indexOf('perform finperz_privado.bloquear_mis_finanzas(p_libro);');
  const contribuyente = def.indexOf('from public.contribuyentes c join public.sujetos s on s.contribuyente_id = c.id\n    where s.id = v_libro.sujeto_id for update of c;');
  expect(finanzas).toBeGreaterThan(-1);
  expect(contribuyente).toBeGreaterThan(finanzas);
});

test('criterio 9 · controles negativos de la validación y del trigger, cada uno con el motivo esperado', async () => {
  const PASA = /instead of rejecting/;
  const sinTrigger = (tx: Bd) => tx.unsafe(`alter table public.condiciones_fiscales disable trigger ${TRIGGER}`);

  await falsoSinProteccion(async (tx) => {
    await rechaza(tx, (sp) => sp`select * from finperz_privado.validar_condicion_fiscal('RI', null)`, {
      code: 'FZ400', message: MSG_CONDICION,
    });
  }, (tx) => cambiar(tx, VALIDAR,
    "if v_condicion is null or v_condicion not in ('monotributo', 'responsable_inscripto', 'exento') then", 'if false then'), PASA);

  await falsoSinProteccion(async (tx) => {
    await rechaza(tx, (sp) => sp`select * from finperz_privado.validar_condicion_fiscal('monotributo', 'L')`, {
      code: 'FZ400', message: MSG_CATEGORIA_MONO,
    });
  }, (tx) => cambiar(tx, VALIDAR,
    "if v_condicion = 'monotributo' and (v_categoria is null or v_categoria !~ '^[A-K]$') then", 'if false then'), PASA);

  await falsoSinProteccion(async (tx) => {
    await rechaza(tx, (sp) => sp`select * from finperz_privado.validar_condicion_fiscal('exento', 'B')`, {
      code: 'FZ400', message: MSG_CATEGORIA_SOLO,
    });
  }, (tx) => cambiar(tx, VALIDAR,
    "if v_condicion <> 'monotributo' and v_categoria is not null then", 'if false then'), PASA);

  const nuevoContribuyente = async (tx: Bd) => (await tx<{ id: string }[]>`
    insert into public.contribuyentes (tipo, cuit) values ('persona_humana', '20123456786') returning id`)[0].id;

  await falsoSinProteccion(async (tx) => {
    const c = await nuevoContribuyente(tx);
    await rechaza(tx, (sp) => sp`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde)
      values (${c}, 'RI', null, '2026-01-01')`, {
      code: '23514', constraint_name: 'condiciones_fiscales_condicion_valida', message: MSG_CONDICION,
    });
  }, sinTrigger, PASA);

  for (const [fila, mensaje] of [
    [{ condicion: 'monotributo', categoria: null }, MSG_CATEGORIA_MONO],
    [{ condicion: 'monotributo', categoria: 'L' }, MSG_CATEGORIA_MONO],
    [{ condicion: 'exento', categoria: 'B' }, MSG_CATEGORIA_SOLO],
  ] as const) {
    await falsoSinProteccion(async (tx) => {
      const c = await nuevoContribuyente(tx);
      await rechaza(tx, (sp) => sp`insert into public.condiciones_fiscales (contribuyente_id, condicion, categoria, desde)
        values (${c}, ${fila.condicion}, ${fila.categoria}, '2026-01-01')`, {
        code: '23514', constraint_name: 'condiciones_fiscales_categoria_valida', message: mensaje,
      });
    }, sinTrigger, PASA);
  }

  const p = await nueva('trigger');
  const n = await crear(p);
  const contribuyente = await contribuyenteDe(n.id);
  await falsoSinProteccion(async (tx) => {
    await rechaza(tx, (sp) => sp`update public.condiciones_fiscales set condicion = 'RI'
      where contribuyente_id = ${contribuyente}`, {
      code: '23514', constraint_name: 'condiciones_fiscales_condicion_valida', message: MSG_CONDICION,
    });
  }, sinTrigger, PASA);
  await falsoSinProteccion(async (tx) => {
    await rechaza(tx, (sp) => sp`update public.condiciones_fiscales set categoria = 'L'
      where contribuyente_id = ${contribuyente}`, {
      code: '23514', constraint_name: 'condiciones_fiscales_categoria_valida', message: MSG_CATEGORIA_MONO,
    });
  }, sinTrigger, PASA);
});

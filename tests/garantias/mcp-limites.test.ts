// R1-G (#91, ficha G v4): límites L1–L5 del servidor MCP, cada uno con su control negativo. Datos inventados.
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { POST as importarFudoRuta } from '../../apps/web/app/api/v1/libros/[id]/importaciones/fudo/route';
import { GET as verSujeto } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres } from '../../packages/db/test/postgres';
import { crearCredencialAsistente, otorgarPermisoAgente, UsuarioAutenticado } from '../../packages/motor/src';
import { conEstado, contexto, enTransaccionDePrueba, entrar, liberarMotor, prepararMotor, solicitud, type Sesion } from './entorno';
import {
  cambiarFuncion, comoAprobadorSQL, conLimite, esperarBloqueo, herramienta, origenInventado, pedidoMcp, RECHAZO_RESUELTO,
  servidorMcp, transaccionRetenida,
} from './mcp-agentes';

type Agente = { agente_id: string; id: string; token: string; creada_en: string; vence_en: string };

let servidor: Awaited<ReturnType<typeof servidorMcp>>;
let sesion: Sesion;
let dueno: UsuarioAutenticado;
let negocio: { id: string; libro: string };
let otroNegocio: { id: string; libro: string };
let a1: Agente;
let a2: Agente;
let a3: Agente;
let a4: Agente;
let b1: Agente;
let permisoA1: string;
const avisos: string[] = [];

const listar = (agente: Agente, origen?: string) => pedidoMcp(servidor.url, agente.token, 'tools/list', {}, origen);
const inexistente = () => `fzia_${randomBytes(32).toString('base64url')}`;

async function altaSujeto(nombre: string, cuit: string) {
  const { id } = await conEstado(crearSujeto(solicitud(sesion.token, '/sujetos', 'POST', {
    nombre, tipo: 'persona_humana', cuit, condicion: 'monotributo', categoria: 'D', desde: '2026-10-01',
  })), 201);
  const { libros } = await conEstado(verSujeto(solicitud(sesion.token, `/sujetos/${id}`), contexto(id)), 200);
  return { id: String(id), libro: String(libros.find(({ nombre: n }: { nombre: string }) => n === 'Negocio').id) };
}

function crearAgente(sujeto: string, nombre: string, extra: { dias?: number } = {}) {
  return crearCredencialAsistente(dueno, randomUUID(), {
    sujeto_id: sujeto, nombre, segundo_factor: sesion.segundoFactor(), ...extra,
  }) as Promise<Agente>;
}

/** Las ráfagas de L1 y L2 tienen que entrar en un mismo minuto del reloj de la base. */
async function esperarInicioDeMinuto() {
  for (;;) {
    const [{ segundo }] = await conPostgres((bd) => bd<{ segundo: number }[]>`
      select extract(second from clock_timestamp())::int as segundo`);
    if (segundo < 25) return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

async function enRafaga(agente: Agente, cantidad: number) {
  const estados: number[] = [];
  for (let i = 0; i < cantidad; i += 1) estados.push((await listar(agente)).estado);
  return estados;
}

async function fijarUso(clave: string, cuenta: number) {
  await conPostgres((bd) => bd`insert into finperz_privado.uso_mcp (clave, ventana, cuenta)
    values (${clave}, date_trunc('minute', clock_timestamp()), ${cuenta})
    on conflict (clave, ventana) do update set cuenta = excluded.cuenta`);
}

beforeAll(async () => {
  await prepararMotor();
  vi.spyOn(console, 'warn').mockImplementation((...valores: unknown[]) => { avisos.push(valores.map(String).join(' ')); });
  servidor = await servidorMcp();
  sesion = await entrar(`dueno-limites-${randomUUID()}@example.com`, true);
  dueno = await UsuarioAutenticado.desdeToken(sesion.token, 'app');
  negocio = await altaSujeto('Negocio de Límites', '20222222223');
  otroNegocio = await altaSujeto('Otro Negocio de Límites', '20333333334');
  a1 = await crearAgente(negocio.id, 'Agente L1');
  a2 = await crearAgente(negocio.id, 'Agente L2');
  a3 = await crearAgente(negocio.id, 'Agente L3');
  a4 = await crearAgente(negocio.id, 'Agente L4');
  b1 = await crearAgente(otroNegocio.id, 'Agente de otro negocio');
  ({ id: permisoA1 } = await otorgarPermisoAgente(dueno, randomUUID(), {
    agente_id: a1.agente_id, libro_id: negocio.libro, tarea: 'confirmar_resumen_ventas_fudo', segundo_factor: sesion.segundoFactor(),
  }) as { id: string });
}, 120_000);

beforeEach(async () => {
  await conPostgres((bd) => bd`truncate finperz_privado.uso_mcp, finperz_privado.mcp_en_curso, finperz_privado.intentos_mcp_fallidos`);
});

afterAll(async () => {
  vi.restoreAllMocks();
  await servidor?.cerrar();
  await liberarMotor();
});

test('L1: 60 pedidos por minuto por agente; el 61 recibe 429 con Retry-After; otro agente y el minuto siguiente siguen', async () => {
  await esperarInicioDeMinuto();
  expect(await enRafaga(a1, 60)).toEqual(Array(60).fill(200));
  const pasado = await listar(a1);
  expect(pasado).toMatchObject({ estado: 429, cuerpo: { error: 'Demasiados pedidos en este minuto. Esperá y reintentá.' } });
  expect(Number(pasado.reintentar)).toBeGreaterThanOrEqual(1);
  expect(Number(pasado.reintentar)).toBeLessThanOrEqual(60);
  expect((await listar(a2)).estado).toBe(200);
  // El minuto siguiente: se corre la ventana del contador en la base (el reloj de la prueba).
  await conPostgres((bd) => bd`update finperz_privado.uso_mcp set ventana = ventana - interval '1 minute'`);
  expect((await listar(a1)).estado).toBe(200);

  // Control negativo: con el tope cambiado, el pedido 61 pasa.
  await fijarUso(`agente:${a3.agente_id}`, 60);
  await conLimite({ pedidosPorMinutoAgente: 1000 }, async () => expect((await listar(a3)).estado).toBe(200));
  expect((await listar(a3)).estado).toBe(429);
}, 120_000);

test('L1: un tercer pedido simultáneo del mismo agente recibe 429', async () => {
  // Una transacción retiene el permiso: las dos confirmaciones del agente quedan en curso, esperando.
  const retenida = transaccionRetenida((tx) => tx`select 1 from public.permisos_agente where id = ${permisoA1} for update`);
  const pid = await retenida.lista;
  const enCurso = [1, 2].map(() => herramienta(servidor.url, a1.token, 'confirmar_resumen_ventas_fudo',
    { libro_id: negocio.libro, fecha: '2026-11-02' }));
  try {
    await esperarBloqueo(pid, 2);
    const tercero = await listar(a1);
    expect(tercero).toMatchObject({ estado: 429, reintentar: '1', cuerpo: { error: 'El agente ya tiene pedidos en curso. Esperá a que terminen.' } });
    expect((await listar(a2)).estado).toBe(200);
    // Control negativo: con lugar para tres, el tercero pasa.
    await conLimite({ pedidosSimultaneosAgente: 3 }, async () => expect((await listar(a1)).estado).toBe(200));
  } finally {
    retenida.soltar();
    await retenida.fin;
  }
  await Promise.all(enCurso);
  const [{ cuenta }] = await conPostgres((bd) => bd<{ cuenta: number }[]>`select count(*)::int as cuenta from finperz_privado.mcp_en_curso`);
  expect(cuenta).toBe(0);
  expect((await listar(a1)).estado).toBe(200);
}, 60_000);

test('L2: 120 pedidos por minuto por negocio; otro negocio sigue', async () => {
  await esperarInicioDeMinuto();
  const [primero, segundo] = await Promise.all([enRafaga(a2, 60), enRafaga(a3, 60)]);
  expect([...primero, ...segundo]).toEqual(Array(120).fill(200));
  expect(await listar(a4)).toMatchObject({ estado: 429, reintentar: expect.stringMatching(/^\d+$/) });
  expect((await listar(b1)).estado).toBe(200);
  // Control negativo: con el tope del negocio cambiado, el agente 4 pasa.
  await conLimite({ pedidosPorMinutoNegocio: 1000 }, async () => expect((await listar(a4)).estado).toBe(200));
}, 120_000);

test('L3: el cuerpo de más de 6 MB y el archivo de más de 5 MB reciben 413, sin propuestas ni contenido en el registro', async () => {
  const cuerpoDe = (bytes: number) => fetch(servidor.url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${a1.token}`, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream', 'x-real-ip': origenInventado(),
    },
    body: `{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{},"relleno":"${'x'.repeat(bytes - 100)}"}`.padEnd(bytes, ' '),
  });
  const grande = await cuerpoDe(6_000_001);
  expect(grande.status).toBe(413);
  expect(await grande.json()).toEqual({ error: 'El pedido supera el máximo de 6 MB.' });
  expect((await cuerpoDe(6_000_000)).status).not.toBe(413);
  // Control negativo: con el tope del cuerpo cambiado, el mismo pedido no recibe 413.
  await conLimite({ cuerpoBytes: 7_000_000 }, async () => expect((await cuerpoDe(6_000_001)).status).not.toBe(413));

  const archivo = (bytes: number) => ({
    formato: 'fudo_ventas', nombre_archivo: 'ventas-grandes.xlsx', contenido_base64: randomBytes(bytes).toString('base64'),
  });
  const porRest = async (bytes: number) => {
    const respuesta = await importarFudoRuta(solicitud(sesion.token, `/libros/${negocio.libro}/importaciones/fudo`, 'POST',
      archivo(bytes)), contexto(negocio.libro));
    return { estado: respuesta.status, cuerpo: await respuesta.json() };
  };
  expect(await porRest(5_000_001)).toEqual({ estado: 413, cuerpo: { error: 'contenido_base64: el archivo supera el máximo de 5 MB.' } });
  expect((await porRest(5_000_000)).estado).not.toBe(413);
  await conLimite({ archivoFudoBytes: 6_000_000 }, async () => expect((await porRest(5_000_001)).estado).not.toBe(413));

  // Por MCP, 5 MB en base64 ocupan ~6,7 MB: con el tope del cuerpo más alto, el del archivo responde igual.
  const porMcp = () => herramienta(servidor.url, a1.token, 'importar_fudo', { libro_id: negocio.libro, ...archivo(5_000_001) });
  await conLimite({ cuerpoBytes: 8_000_000 }, async () => {
    expect(await porMcp()).toEqual({ estado: 413, error: 'contenido_base64: el archivo supera el máximo de 5 MB.' });
  });
  await conLimite({ cuerpoBytes: 8_000_000, archivoFudoBytes: 6_000_000 }, async () => {
    expect(await porMcp()).not.toMatchObject({ estado: 413 });
  });

  const [{ propuestas }] = await conPostgres((bd) => bd<{ propuestas: number }[]>`
    select count(*)::int as propuestas from public.propuestas where libro_id = ${negocio.libro}`);
  expect(propuestas).toBe(0);
  const registro = avisos.join('\n');
  expect(registro).toContain('"evento":"demasiado_grande"');
  expect(registro).not.toContain('xxxxxxxxxx');
  expect(registro).not.toContain(a1.token);
}, 120_000);

test('L4: 10 credenciales inválidas desde un origen bloquean ese origen 15 minutos', async () => {
  const origen = origenInventado();
  for (let i = 0; i < 10; i += 1) {
    expect(await pedidoMcp(servidor.url, inexistente(), 'tools/list', {}, origen))
      .toMatchObject({ estado: 401, cuerpo: { error: 'La credencial del asistente no es válida.' } });
  }
  const bloqueado = await pedidoMcp(servidor.url, inexistente(), 'tools/list', {}, origen);
  expect(bloqueado).toMatchObject({ estado: 429, cuerpo: { error: 'Demasiados intentos con credenciales no válidas. Probá más tarde.' } });
  expect(Number(bloqueado.reintentar)).toBeGreaterThan(890);
  expect(Number(bloqueado.reintentar)).toBeLessThanOrEqual(900);
  expect((await listar(a1, origen)).estado).toBe(429);
  expect((await listar(a1, origenInventado())).estado).toBe(200);

  // El reloj de la prueba: a 10 segundos del final sigue bloqueado; pasados los 15 minutos, no.
  const correr = (segundos: number) => conPostgres((bd) => bd`update finperz_privado.intentos_mcp_fallidos
    set bloqueado_hasta = bloqueado_hasta - make_interval(secs => ${segundos})
    where origen_hash = finperz_privado.huella_origen_mcp(${origen})`);
  await correr(890);
  expect(await listar(a1, origen)).toMatchObject({ estado: 429, reintentar: expect.stringMatching(/^(9|10)$/) });
  await correr(11);
  expect((await listar(a1, origen)).estado).toBe(200);

  // Control negativo: con el tope cambiado, el intento 11 sigue recibiendo 401.
  const otro = origenInventado();
  await conLimite({ credencialesInvalidasPorOrigen: 1000 }, async () => {
    for (let i = 0; i < 11; i += 1) expect((await pedidoMcp(servidor.url, inexistente(), 'tools/list', {}, otro)).estado).toBe(401);
  });
  // El origen no se guarda en claro.
  const [{ claro }] = await conPostgres((bd) => bd<{ claro: number }[]>`
    select count(*)::int as claro from finperz_privado.intentos_mcp_fallidos where origen_hash in (${origen}, ${otro})`);
  expect(claro).toBe(0);
}, 60_000);

test('L5: la credencial dura 30 días si no se indica, 90 como máximo, y vencida da 401', async () => {
  const dias = (c: Agente) => (Date.parse(c.vence_en) - Date.parse(c.creada_en)) / 86_400_000;
  expect(dias(await crearAgente(negocio.id, 'Agente por defecto'))).toBeCloseTo(30, 3);
  expect(dias(await crearAgente(negocio.id, 'Agente de 90 días', { dias: 90 }))).toBeCloseTo(90, 3);
  await expect(crearAgente(negocio.id, 'Agente de 91 días', { dias: 91 })).rejects.toMatchObject({
    codigo: 'entrada', message: 'La credencial dura como máximo 90 días.',
  });
  // Control negativo del valor por defecto.
  await conLimite({ diasCredencialPorDefecto: 45 }, async () => {
    expect(dias(await crearAgente(negocio.id, 'Agente con otro defecto'))).toBeCloseTo(45, 3);
  });
  // Con el tope del motor cambiado, la base igual rechaza 91 días...
  await conLimite({ diasCredencialMaximo: 120 }, async () => {
    await expect(crearAgente(negocio.id, 'Agente de 91 días', { dias: 91 })).rejects.toMatchObject({ codigo: 'entrada' });
  });
  // ...con dos capas: la función (22023) y el CHECK de la tabla (23514). Sin las dos, 91 días pasan (control negativo).
  for (const capas of ['ambas', 'sin_funcion', 'ninguna'] as const) {
    await enTransaccionDePrueba(async (tx) => {
      if (capas !== 'ambas') {
        await cambiarFuncion(tx, 'public.crear_credencial_mcp(uuid,uuid,text,integer,text,uuid)',
          'if p_dias is null or p_dias not between 1 and 90 then', 'if p_dias is null then');
      }
      if (capas === 'ninguna') await tx`alter table finperz_privado.credenciales_mcp drop constraint credenciales_mcp_check`;
      await comoAprobadorSQL(tx, sesion.id, { actor_tipo: 'persona', canal: 'app' });
      const crear = () => tx.savepoint((sp) => sp`select respuesta from public.crear_credencial_mcp(${randomUUID()}::uuid,
        ${negocio.id}::uuid, 'Agente SQL de 91 días', 91, ${randomBytes(32).toString('hex')})`);
      if (capas === 'ambas') await expect(crear()).rejects.toMatchObject({ code: '22023' });
      if (capas === 'sin_funcion') await expect(crear()).rejects.toMatchObject({ code: '23514', constraint_name: 'credenciales_mcp_check' });
      if (capas === 'ninguna') await expect(expect(crear()).rejects.toThrow()).rejects.toThrow(RECHAZO_RESUELTO);
    });
  }

  const vencida = await crearAgente(negocio.id, 'Agente que vence', { dias: 1 });
  expect((await listar(vencida)).estado).toBe(200);
  await conPostgres((bd) => bd`update finperz_privado.credenciales_mcp set creada_en = now() - interval '2 days',
    vence_en = now() - interval '1 second' where id = ${vencida.id}`);
  expect(await listar(vencida)).toMatchObject({ estado: 401, autenticar: 'Bearer', cuerpo: { error: 'La credencial del asistente no es válida.' } });
}, 60_000);

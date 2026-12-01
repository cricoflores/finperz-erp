import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { createClient } from '@supabase/supabase-js';
import { Secret, TOTP } from 'otpauth';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';

import { GET as invitaciones, POST as aceptar } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { GET as permiso, PATCH as cambiarPermisos } from '../../apps/web/app/api/v1/sujetos/[id]/permisos/route';
import { GET as sujeto, PATCH as cambiarCondicion } from '../../apps/web/app/api/v1/sujetos/[id]/route';
import { GET as sujetos, POST as crear } from '../../apps/web/app/api/v1/sujetos/route';
import { cerrarConexion } from '../../packages/db/src';
import { conPostgres, urlPostgresDePrueba, type TransaccionPrueba } from '../../packages/db/test/postgres';

function urlLocal(valor: string) {
  const url = new URL(valor);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)) {
    throw new Error('Auth y el buzón de prueba tienen que estar en localhost.');
  }
  return url.origin;
}

const api = urlLocal(process.env.FINPERZ_TEST_SUPABASE_URL ?? 'http://127.0.0.1:54321');
const buzon = urlLocal(process.env.FINPERZ_TEST_MAIL_URL ?? 'http://127.0.0.1:54324');
const claveInvitacion = randomUUID();
const correoContador = `contador-${randomUUID()}@example.com`;

function clavePublicaLocal() {
  const propia = process.env.FINPERZ_TEST_SUPABASE_PUBLIC_KEY;
  if (propia) return propia;
  const estado = execFileSync('supabase', ['status', '--output', 'env'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const clave = /^(?:PUBLISHABLE_KEY|ANON_KEY)="?([^"\r\n]+)"?$/m.exec(estado)?.[1];
  if (!clave) throw new Error('No se encontró la llave pública de la instancia de prueba.');
  return clave;
}

async function enlaceDeCorreo(correo: string) {
  const url = new URL('/view/latest.html', buzon);
  url.searchParams.set('query', `to:${correo}`);
  for (let intento = 0; intento < 25; intento += 1) {
    const resultado = await fetch(url, { redirect: 'error' });
    if (resultado.ok) {
      const html = await resultado.text();
      for (const [, href] of html.matchAll(/href=["']([^"']+)["']/gi)) {
        const enlace = new URL(href.replaceAll('&amp;', '&'), api);
        const tipo = enlace.searchParams.get('type');
        const token = enlace.searchParams.get('token');
        if (enlace.pathname === '/auth/v1/verify' && token && (tipo === 'signup' || tipo === 'magiclink' || tipo === 'email')) {
          return { token_hash: token, type: tipo };
        }
      }
      throw new Error('El correo local no contiene un enlace de acceso.');
    }
    if (resultado.status !== 404) throw new Error('No se pudo consultar el buzón local.');
    await setTimeout(200);
  }
  throw new Error('No llegó el correo de prueba.');
}

function authDePrueba(clavePublica: string) {
  return createClient(api, clavePublica, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;
}

async function entrar(correo: string, pedirCorreo: boolean) {
  const auth = authDePrueba(process.env.FINPERZ_SUPABASE_PUBLIC_KEY!);
  if (pedirCorreo) {
    const envio = await auth.signInWithOtp({ email: correo });
    if (envio.error) throw new Error(`Auth local no envió el enlace (${envio.error.code ?? envio.error.status}).`);
  }

  const verificacion = await auth.verifyOtp(await enlaceDeCorreo(correo));
  if (verificacion.error || !verificacion.data.session || !verificacion.data.user) {
    throw new Error(`Auth local no verificó el correo (${verificacion.error?.code ?? verificacion.error?.status}).`);
  }
  const factor = await auth.mfa.enroll({ factorType: 'totp' });
  if (factor.error) throw new Error(`Auth local no registró el segundo factor (${factor.error.code ?? factor.error.status}).`);
  const generador = new TOTP({ secret: Secret.fromBase32(factor.data.totp.secret) });
  const segundo = await auth.mfa.challengeAndVerify({ factorId: factor.data.id, code: generador.generate() });
  if (segundo.error) throw new Error(`Auth local no verificó el segundo factor (${segundo.error.code ?? segundo.error.status}).`);

  return {
    id: verificacion.data.user.id,
    aal1: verificacion.data.session.access_token,
    token: segundo.data.access_token,
  };
}

function solicitud(token: string, ruta: string, metodo = 'GET', contenido?: object, clave = randomUUID()) {
  return new Request(`http://127.0.0.1:3000/api/v1${ruta}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': clave },
    body: contenido && JSON.stringify(contenido),
  });
}

async function conEstado(respuesta: Promise<Response>, esperado: number) {
  const res = await respuesta;
  const cuerpo = await res.json();
  expect(res.status, JSON.stringify(cuerpo)).toBe(esperado);
  return cuerpo;
}

const cafe = {
  nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '00000000001',
  condicion: 'monotributo', categoria: 'A de prueba', desde: '2026-01-01',
};

let dueno: Awaited<ReturnType<typeof entrar>>;
let tercero: Awaited<ReturnType<typeof entrar>>;
let cafeId: string;
let otroId: string;
let invitacionId: string;
let rolPreparado = false;

function pedidoInvitacion() {
  return solicitud(dueno.token, `/sujetos/${cafeId}/invitaciones`, 'POST', { correo: correoContador }, claveInvitacion);
}

beforeAll(async () => {
  vi.stubEnv('FINPERZ_SUPABASE_URL', api);
  vi.stubEnv('FINPERZ_SUPABASE_PUBLIC_KEY', clavePublicaLocal());
  const contraseña = randomBytes(24).toString('hex');
  const url = urlPostgresDePrueba();
  url.username = 'finperz_motor';
  url.password = contraseña;

  await conPostgres(async (bd) => {
    const [rol] = await bd<{ rolcanlogin: boolean }[]>`select rolcanlogin from pg_roles where rolname = 'finperz_motor'`;
    if (!rol || rol.rolcanlogin) throw new Error('Usá una instancia de prueba sin credenciales de motor provisionadas.');
    await bd.unsafe(`alter role finperz_motor login password '${contraseña}'`);
    rolPreparado = true;
  });
  vi.stubEnv('FINPERZ_DATABASE_URL', url.href);

  dueno = await entrar(`dueno-${randomUUID()}@example.com`, true);
  tercero = await entrar(`tercero-${randomUUID()}@example.com`, true);

  const clave = randomUUID();
  ({ id: cafeId } = await conEstado(crear(solicitud(dueno.token, '/sujetos', 'POST', cafe, clave)), 201));
  expect(await conEstado(crear(solicitud(dueno.token, '/sujetos', 'POST', cafe, clave)), 201)).toEqual({ id: cafeId });
  await conEstado(crear(solicitud(dueno.token, '/sujetos', 'POST', { ...cafe, categoria: 'Otra' }, clave)), 409);
  ({ id: otroId } = await conEstado(crear(solicitud(tercero.token, '/sujetos', 'POST', {
    ...cafe, nombre: 'Otro Negocio de Prueba', cuit: '00000000002',
  })), 201));
  ({ id: invitacionId } = await conEstado(invitar(pedidoInvitacion(), contexto(cafeId)), 201));
}, 45_000);

afterAll(async () => {
  try {
    await cerrarConexion();
    if (rolPreparado) await conPostgres(async (bd) => { await bd`alter role finperz_motor nologin password null`; });
  } finally {
    vi.unstubAllEnvs();
  }
});

function contexto(id: string) {
  return { params: Promise.resolve({ id }) };
}

test('el contador entra con segundo factor y sus permisos cambian con la misma sesión', async () => {
  const ruta = `/sujetos/${cafeId}`;
  await conEstado(sujetos(solicitud(dueno.aal1, '/sujetos')), 403);
  await conEstado(invitar(solicitud(tercero.token, `${ruta}/invitaciones`, 'POST', { correo: correoContador }), contexto(cafeId)), 403);

  const id = invitacionId;
  expect(await conEstado(invitar(pedidoInvitacion(), contexto(cafeId)), 201)).toEqual({ id });
  const contador = await entrar(correoContador, false);

  await conEstado(invitaciones(solicitud(contador.aal1, '/invitaciones')), 403);
  expect(await conEstado(invitaciones(solicitud(contador.token, '/invitaciones')), 200)).toEqual([{ id, sujeto_id: cafeId }]);
  await conEstado(aceptar(solicitud(tercero.token, '/invitaciones', 'POST', { invitacion_id: id })), 403);
  await conEstado(aceptar(solicitud(contador.aal1, '/invitaciones', 'POST', { invitacion_id: id })), 403);
  await conEstado(sujeto(solicitud(contador.token, ruta), contexto(cafeId)), 404);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: id })), 201);
  const detalle = await conEstado(sujeto(solicitud(contador.token, `${ruta}?fecha=2026-03-01`), contexto(cafeId)), 200);
  expect(detalle.libros.map(({ nombre }: { nombre: string }) => nombre)).toEqual(['Negocio', 'Personal']);
  expect(detalle.condicion_fiscal).toMatchObject({ condicion: 'monotributo', categoria: 'A de prueba' });

  const vistaDelDueno = await conEstado(sujeto(solicitud(dueno.token, ruta), contexto(cafeId)), 200);
  const vinculada = vistaDelDueno.membresias.find(({ invitacion_id }: { invitacion_id: string }) => invitacion_id === id);
  expect(vinculada).toMatchObject({ usuario_id: contador.id, correo: correoContador, permisos: ['ver'] });
  expect(detalle.membresias).toEqual([{
    usuario_id: contador.id, rol: 'contador', permisos: ['ver'], invitacion_id: null, correo: null,
  }]);

  const comprobar = (nombre: string) => permiso(solicitud(contador.token, `${ruta}/permisos?permiso=${nombre}`), contexto(cafeId));
  const cambiar = (token: string, permisos: string[]) => cambiarPermisos(solicitud(token, `${ruta}/permisos`, 'PATCH', {
    usuario_id: vinculada.usuario_id, permisos,
  }), contexto(cafeId));

  await conEstado(comprobar('ver'), 200);
  await conEstado(comprobar('confirmar_propuestas'), 403);
  await conEstado(comprobar('aprobar_cierre'), 403);
  await conEstado(cambiar(contador.token, ['aprobar_cierre']), 403);
  await conEstado(cambiar(dueno.token, ['confirmar_propuestas', 'aprobar_cierre']), 200);
  await conEstado(comprobar('confirmar_propuestas'), 200);
  await conEstado(comprobar('aprobar_cierre'), 200);
  await conEstado(cambiar(dueno.token, []), 200);
  await conEstado(comprobar('ver'), 403);
  await conEstado(sujeto(solicitud(contador.token, ruta), contexto(cafeId)), 404);
  await conEstado(aceptar(solicitud(contador.token, '/invitaciones', 'POST', { invitacion_id: id })), 201);
  await conEstado(sujeto(solicitud(contador.token, ruta), contexto(cafeId)), 404);

  await conPostgres(async (bd) => {
    const filas = await bd`select actor_id, actor_tipo, canal, accion, detalle from auditoria
      where sujeto_id = ${cafeId} and accion <> 'cambiar_condicion_fiscal' order by id`;
    expect(filas.map(({ actor_id, actor_tipo, canal, accion }) => [actor_id, actor_tipo, canal, accion])).toEqual([
      [dueno.id, 'persona', 'api', 'crear_sujeto'],
      [dueno.id, 'persona', 'api', 'invitar_contador'],
      [contador.id, 'persona', 'api', 'aceptar_invitacion'],
      [dueno.id, 'persona', 'api', 'cambiar_permisos_contador'],
      [dueno.id, 'persona', 'api', 'cambiar_permisos_contador'],
    ]);
    expect(filas.at(-1)?.detalle).toMatchObject({ usuario_id: contador.id, actuales: [] });
  });
}, 30_000);

test('el historial fiscal distingue marzo y el día del cambio', async () => {
  const ruta = `/sujetos/${cafeId}`;
  await conEstado(cambiarCondicion(solicitud(dueno.token, ruta, 'PATCH', {
    condicion: 'responsable_inscripto', desde: '2026-04-01',
  }), contexto(cafeId)), 200);

  for (const [fecha, condicion] of [['2026-03-31', 'monotributo'], ['2026-04-01', 'responsable_inscripto']]) {
    const detalle = await conEstado(sujeto(solicitud(dueno.token, `${ruta}?fecha=${fecha}`), contexto(cafeId)), 200);
    expect(detalle.condicion_fiscal.condicion).toBe(condicion);
  }
  await conPostgres(async (bd) => {
    const filas = await bd`select actor_id, canal from auditoria
      where sujeto_id = ${cafeId} and accion = 'cambiar_condicion_fiscal'`;
    expect([...filas]).toEqual([{ actor_id: dueno.id, canal: 'api' }]);
  });
});

async function comoTercero(bd: TransaccionPrueba, aal = 'aal2') {
  await bd`set local role authenticated`;
  await bd`select set_config('request.jwt.claims', ${JSON.stringify({ sub: tercero.id, role: 'authenticated', aal })}, true)`;
}

async function verificarAislamiento(bd: TransaccionPrueba) {
  const visibles = await bd<{ id: string }[]>`select id from public.sujetos order by id`;
  expect(visibles.map(({ id }) => id), 'aislamiento de public.sujetos').toEqual([otroId]);
  expect(await bd`select id from public.sujetos where id = ${cafeId}`).toHaveLength(0);
  expect(await bd`select id from public.libros where sujeto_id = ${cafeId}`, 'aislamiento de public.libros').toHaveLength(0);
  expect(await bd`select desde from public.condiciones_fiscales where sujeto_id = ${cafeId}`,
    'aislamiento de public.condiciones_fiscales').toHaveLength(0);
  expect(await bd`select usuario_id from public.membresias where sujeto_id = ${cafeId}`, 'aislamiento de public.membresias').toHaveLength(0);
  expect(await bd`select id from public.auditoria where sujeto_id = ${cafeId}`, 'aislamiento de public.auditoria').toHaveLength(0);
  expect(await bd`select id from public.invitaciones where sujeto_id = ${cafeId}`, 'aislamiento de public.invitaciones').toHaveLength(0);

  const usuarios = await bd<{ id: string }[]>`select id from public.usuarios order by id`;
  expect(usuarios.map(({ id }) => id), 'aislamiento de public.usuarios').toEqual([tercero.id]);
}

test('G5 aísla a Otro Negocio por SQL y por API con un identificador ajeno', async () => {
  const visibles = await conEstado(sujetos(solicitud(tercero.token, '/sujetos')), 200);
  expect(visibles.map(({ id }: { id: string }) => id)).toEqual([otroId]);
  await conEstado(sujeto(solicitud(tercero.token, `/sujetos/${cafeId}`), contexto(cafeId)), 404);

  await conPostgres(async (bd) => {
    await bd.begin(async (tx) => {
      await comoTercero(tx);
      await verificarAislamiento(tx);
    });
    await bd.begin(async (tx) => {
      await comoTercero(tx, 'aal1');
      expect(await tx`select id from public.sujetos`).toHaveLength(0);
    });
    await expect(bd.begin(async (tx) => {
      await comoTercero(tx);
      await tx`update public.sujetos set nombre = 'Intento de prueba' where id = ${cafeId}`;
    })).rejects.toMatchObject({ code: '42501' });
    await expect(bd.begin(async (tx) => {
      await comoTercero(tx);
      await tx`select clave from finperz_privado.claves_idempotencia where usuario_id = ${dueno.id}`;
    })).rejects.toMatchObject({ code: '42501' });
  });
});

// Los esquemas propios se descubren en el catálogo. Estos pertenecen a Postgres o Supabase.
const esquemasAdministrados = [
  'information_schema', 'auth', 'storage', 'realtime', '_realtime', 'supabase_migrations', 'supabase_functions',
  'extensions', 'vault', 'cron', 'net', 'pgsodium', 'pgsodium_masks', 'graphql', 'graphql_public', 'pgbouncer',
];
const tablas = await conPostgres((bd) => bd<{
  esquema: string;
  tabla: string;
  rls: boolean;
  politica: boolean;
  escritura: boolean;
}[]>`
  select n.nspname as esquema, c.relname as tabla, c.relrowsecurity as rls,
    exists (
      select 1 from pg_catalog.pg_policies p where p.schemaname = n.nspname and p.tablename = c.relname
    ) as politica,
    has_table_privilege('authenticated', c.oid, 'INSERT, UPDATE, DELETE')
      or has_any_column_privilege('authenticated', c.oid, 'INSERT, UPDATE') as escritura
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p') and n.nspname !~ '^pg_'
    and n.nspname <> all(${esquemasAdministrados}::text[])
  order by n.nspname, c.relname
`);
const tablasPublicas = tablas.filter(({ esquema }) => esquema === 'public');

test('todas las tablas de la aplicación tienen RLS y política y prohíben cambios directos', () => {
  expect(tablasPublicas.length).toBeGreaterThan(0);
  for (const { esquema, tabla, rls, politica, escritura } of tablas) {
    expect({ rls, politica, escritura }, `${esquema}.${tabla}`).toEqual({ rls: true, politica: true, escritura: false });
  }
});

test.each(tablasPublicas)('control negativo de G5 en public.$tabla', async ({ tabla }) => {
  const deshacer = new Error('rollback del control negativo');
  await conPostgres(async (bd) => {
    await expect(bd.begin(async (tx) => {
      await tx`alter table public.${tx(tabla)} disable row level security`;
      await comoTercero(tx);
      await expect(verificarAislamiento(tx)).rejects.toThrow(`aislamiento de public.${tabla}`);
      throw deshacer;
    })).rejects.toBe(deshacer);
    await bd.begin(async (tx) => {
      await comoTercero(tx);
      await verificarAislamiento(tx);
    });
  });
});

test('el gateway de Supabase no expone datos ni comandos con un token aal2 válido', async () => {
  await conEstado(sujetos(solicitud(dueno.token, '/sujetos')), 200);
  const headers = {
    apikey: process.env.FINPERZ_SUPABASE_PUBLIC_KEY!,
    authorization: `Bearer ${dueno.token}`,
    'content-type': 'application/json',
  };
  const solicitudes = [
    { metodo: 'GET', ruta: '/rest/v1/' },
    { metodo: 'GET', ruta: '/rest/v1/sujetos?select=id' },
    {
      metodo: 'POST',
      ruta: '/rest/v1/rpc/ejecutar_comando',
      body: JSON.stringify({
        p_clave: claveInvitacion,
        p_operacion: 'invitar_contador',
        p_datos: { sujeto_id: cafeId, correo: correoContador },
      }),
    },
  ];
  for (const { metodo, ruta, body } of solicitudes) {
    const respuesta = await fetch(new URL(ruta, api), { method: metodo, headers, body, redirect: 'error' });
    expect([404, 502, 503], `${metodo} ${ruta} devolvió ${respuesta.status}`).toContain(respuesta.status);
    console.info(`${metodo} ${ruta} → HTTP ${respuesta.status}`);
    await respuesta.body?.cancel();
  }
});

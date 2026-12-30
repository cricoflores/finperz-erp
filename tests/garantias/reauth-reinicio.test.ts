// #497 (458-B2b) · Volver a probar quién sos antes de empezar de cero: interruptor, contraseña, código y Google.
// Garantías G4, G5 y G7. Datos inventados; Auth y Postgres locales, sin llamadas a Google.
import { createHmac, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

const { tarro, revalidadas } = vi.hoisted(() => ({
  tarro: new Map<string, { value: string; options?: Record<string, unknown> }>(),
  revalidadas: [] as string[],
}));
vi.mock('../../apps/web/node_modules/next/headers', () => ({
  headers: async () => new Headers({ host: 'atacante.ejemplo.test', 'x-forwarded-host': 'atacante.ejemplo.test' }),
  cookies: async () => ({
    getAll: () => [...tarro].map(([name, { value }]) => ({ name, value })),
    get: (name: string) => tarro.has(name) ? { name, value: tarro.get(name)!.value } : undefined,
    set: (name: string, value: string, options?: Record<string, unknown>) => { tarro.set(name, { value, options }); },
    delete: (name: string) => { tarro.delete(name); },
  }),
}));
vi.mock('../../apps/web/node_modules/next/navigation', () => ({
  redirect: (destino: string) => { throw new Error(`NEXT_REDIRECT:${destino}`); },
}));
vi.mock('../../apps/web/node_modules/next/cache', () => ({ revalidatePath: (ruta: string) => { revalidadas.push(ruta); } }));
vi.mock('../../packages/motor/src/index', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../packages/motor/src/index')>();
  return { ...original, reiniciarEmpresa: vi.fn(original.reiniciarEmpresa) };
});

import { confirmarReinicioAccion, iniciarGoogleReinicioAccion } from '../../apps/web/app/configuracion/reiniciar/acciones';
import { GET as volverDeGoogle } from '../../apps/web/app/acceso/google/reinicio/route';
import { crearAuth } from '../../apps/web/auth/cliente';
import { confirmarCodigo, confirmarContrasena, manejarVueltaReinicio, reinicioHabilitadoEnApp, sesionParaReinicio } from '../../apps/web/auth/reinicio';
import { ejecutarComando, reiniciarEmpresa, UsuarioAutenticado } from '../../packages/motor/src/index';
import { conPostgres } from '../../packages/db/test/postgres';
import { authDePrueba, enlaceDeCorreo, entrar, liberarMotor, prepararMotor, type Sesion } from './entorno';

const SECRETO = 'secreto-inventado-para-pruebas-0123456789';
const APP = 'https://app.ejemplo.test';
const CONTRASENA = 'Clave-inventada-497';
const COOKIE = 'finperz-reinicio-google';
const reinicio = vi.mocked(reiniciarEmpresa);
type Persona = { correo: string; sesion: Sesion; actor: UsuarioAutenticado };
let ana: Persona, beto: Persona, gala: Persona, rita: Persona;
let cafe: string, deGala: string, deRita: string;
let deGoogle: Awaited<ReturnType<typeof sesionDeUnFactor>>, googleDeRita: typeof deGoogle;
let pedidosAuth: string[] = [];

async function nueva(prefijo: string): Promise<Persona> {
  const correo = `${prefijo}-497-${randomUUID()}@example.com`;
  const sesion = await entrar(correo, true);
  return { correo, sesion, actor: await UsuarioAutenticado.desdeToken(sesion.token, 'app') };
}
const crearEmpresa = async (p: Persona, nombre: string) => String((await ejecutarComando(p.actor, 'crear_sujeto', randomUUID(), {
  nombre, tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-01-01',
})).id);
const ponerContrasena = (p: Persona, contrasena: string) => conPostgres((bd) => bd`
  update auth.users set encrypted_password = extensions.crypt(${contrasena}, extensions.gen_salt('bf')) where id = ${p.sesion.id}`);
const soloGoogle = (p: Persona) => conPostgres((bd) => bd`update auth.identities set provider = 'google' where user_id = ${p.sesion.id}`);
const archivada = async (sujeto: string) => (await conPostgres((bd) => bd<{ si: boolean }[]>`
  select archivado_en is not null as si from public.sujetos where id = ${sujeto}`))[0].si;
const reinicios = async (p: Persona) => (await conPostgres((bd) => bd<{ n: number }[]>`
  select count(*)::int as n from public.sujetos s join public.membresias m on m.sujeto_id = s.id
  where m.usuario_id = ${p.sesion.id} and s.archivado_en is not null`))[0].n;

function sesionActual(p: Persona, cambios: object = {}) {
  tarro.clear();
  const datos = { access_token: p.sesion.token, refresh_token: 'inventado', token_type: 'bearer', expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600, user: { id: p.sesion.id }, ...cambios };
  tarro.set('finperz-sesion', { value: `base64-${Buffer.from(JSON.stringify(datos)).toString('base64url')}` });
}
/** La sesión con un solo factor que deja entrar con Google, sacada con un correo local. */
async function sesionDeUnFactor(p: Persona) {
  const auth = authDePrueba(process.env.FINPERZ_SUPABASE_PUBLIC_KEY!);
  expect((await auth.signInWithOtp({ email: p.correo, options: { shouldCreateUser: false } })).error).toBeNull();
  const { data } = await auth.verifyOtp(await enlaceDeCorreo(p.correo));
  return data.session!;
}
const canje = vi.fn();
const conGoogle = (sesion: { access_token: string; user: { id: string } }) => (...datos: Parameters<typeof crearAuth>) => {
  const auth = crearAuth(...datos);
  auth.exchangeCodeForSession = canje.mockImplementation(async () => ({ data: { session: sesion, user: sesion.user }, error: null }));
  return auth;
};
const vuelta = () => new Request('https://atacante.ejemplo.test/acceso/google/reinicio?code=inventado', { headers: { host: 'atacante.ejemplo.test' } });
const irAGoogle = async (sujeto: string, modo = 'todo') => {
  const error = await iniciarGoogleReinicioAccion({ sujeto_id: sujeto, modo }).then((r) => new Error(JSON.stringify(r)), (e: Error) => e);
  expect(error.message).toMatch(/^NEXT_REDIRECT:http/);
  return new URL(error.message.slice('NEXT_REDIRECT:'.length));
};
/** Deja a la persona recién vuelta de Google, con su confirmación en la cookie. */
async function volverConfirmada(p: Persona, sujeto: string, sesion: typeof deGoogle) {
  sesionActual(p);
  const antes = tarro.get('finperz-sesion');
  await irAGoogle(sujeto);
  expect((await manejarVueltaReinicio(vuelta(), conGoogle(sesion))).headers.get('location')).toMatch(/&google=ok$/);
  expect(tarro.get('finperz-sesion')).toBe(antes);
  expect([...tarro.keys()].sort()).toEqual([COOKIE, 'finperz-sesion']);
  return { antes, buena: tarro.get(COOKIE)! };
}
const sinGoogle = async (datos: object = {}) =>
  expect(await confirmarReinicioAccion(pedido(gala, deGala, datos))).toMatchObject({ campo: 'google' });
const pedido = (p: Persona, sujeto_id: string, datos: object = {}) => ({
  sujeto_id, modo: 'todo', nombre: 'Café Ejemplo', contrasena: CONTRASENA, codigo: p.sesion.segundoFactor().codigo,
  clave_idempotencia: randomUUID(), ...datos,
});
const sesiones = async (p: Persona) => (await conPostgres((bd) => bd<{ id: string }[]>`
  select id from auth.sessions where user_id = ${p.sesion.id} order by id`)).map(({ id }) => id);
const llamadas = (parte: string) => pedidosAuth.filter((url) => url.includes(parte)).length;
const contrasenaMal = { error: 'La contraseña no es correcta. No se reinició nada.', campo: 'contrasena' };
const codigoMal = { error: 'El código no es válido o venció. No se reinició nada.', campo: 'codigo' };

beforeAll(async () => {
  await prepararMotor();
  [ana, beto, gala, rita] = [await nueva('ana'), await nueva('beto'), await nueva('gala'), await nueva('rita')];
  cafe = await crearEmpresa(ana, 'Café Ejemplo');
  deGala = await crearEmpresa(gala, 'Café Ejemplo');
  deRita = await crearEmpresa(rita, 'Café Ejemplo');
  await ponerContrasena(ana, CONTRASENA);
  await ponerContrasena(beto, 'Otra-inventada-497');
  deGoogle = await sesionDeUnFactor(gala);
  await soloGoogle(gala);
  // Rita es la única que llega a reiniciar con Google: así las pruebas de Gala no dependen del orden.
  googleDeRita = await sesionDeUnFactor(rita);
  await soloGoogle(rita);
  // Beto ve Café Ejemplo como contador.
  await ejecutarComando(ana.actor, 'invitar_contador', randomUUID(), { sujeto_id: cafe, correo: beto.correo });
  const [{ id }] = await conPostgres((bd) => bd<{ id: string }[]>`select id from public.invitaciones where correo = ${beto.correo}`);
  await ejecutarComando(beto.actor, 'aceptar_invitacion', randomUUID(), { invitacion_id: id });
  await conPostgres((bd) => bd`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = true`);
}, 120_000);

afterAll(async () => {
  await conPostgres((bd) => bd`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = false`);
  await liberarMotor();
});

beforeEach(() => {
  vi.stubEnv('FINPERZ_PERMITIR_REINICIO', 'true');
  vi.stubEnv('FINPERZ_INGRESO_GOOGLE', 'true');
  vi.stubEnv('FINPERZ_APP_URL', APP);
  vi.stubEnv('FINPERZ_REINICIO_SECRETO', SECRETO);
  const real = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation((entrada, opciones) => {
    pedidosAuth.push(String(entrada instanceof Request ? entrada.url : entrada));
    return real(entrada, opciones);
  });
  pedidosAuth = [];
  revalidadas.length = 0;
  reinicio.mockClear();
  canje.mockClear();
});
afterEach(() => { vi.mocked(globalThis.fetch).mockRestore(); });

test('Interruptor: solo «true» lo prende, y apagado no llama a Auth ni al motor', async () => {
  sesionActual(ana);
  for (const valor of [undefined, '', 'false', '1', 'TRUE', 'sí', ' true ', 'true ', 'true\n']) {
    vi.stubEnv('FINPERZ_PERMITIR_REINICIO', valor);
    expect(reinicioHabilitadoEnApp()).toBe(false);
  }
  vi.stubEnv('FINPERZ_PERMITIR_REINICIO', undefined);
  expect(await confirmarReinicioAccion(pedido(ana, cafe))).toMatchObject({ estado: 403 });
  expect(await iniciarGoogleReinicioAccion({ sujeto_id: cafe, modo: 'todo' })).toMatchObject({ estado: 403 });
  expect((await volverDeGoogle(vuelta())).status).toBe(404);
  expect(pedidosAuth).toEqual([]);
  expect(reinicio).not.toHaveBeenCalled();
  vi.stubEnv('FINPERZ_PERMITIR_REINICIO', 'true');
  expect(reinicioHabilitadoEnApp()).toBe(true);
});

test('Contraseña: la incorrecta, la de otra cuenta y la de un asistente no llegan al motor', async () => {
  sesionActual(ana);
  const antes = tarro.get('finperz-sesion');
  for (const contrasena of ['', undefined, 'fzia_inventada', 'incorrecta']) {
    expect(await confirmarReinicioAccion(pedido(ana, cafe, { contrasena }))).toEqual(contrasenaMal);
    // Solo la incorrecta llega a Auth: la de un asistente se corta antes.
    expect(llamadas('/token')).toBe(contrasena === 'incorrecta' ? 1 : 0);
  }
  // El correo sale de la sesión: mandar el de otra cuenta con su contraseña no sirve.
  expect(await confirmarReinicioAccion(pedido(ana, cafe, { contrasena: 'Otra-inventada-497', email: beto.correo, correo: beto.correo }))).toEqual(contrasenaMal);
  expect(reinicio).not.toHaveBeenCalled();
  expect([...tarro]).toEqual([['finperz-sesion', antes]]);
  expect(await archivada(cafe)).toBe(false);
});

test('Contraseña de otra cuenta: la sesión que abre Auth queda cerrada, y si no se puede cerrar avisa sin credenciales', async () => {
  const antes = await sesiones(beto);
  const conOtra = () => confirmarContrasena(ana.sesion.id, beto.correo, 'Otra-inventada-497');
  expect(await conOtra()).toBeNull();
  expect([llamadas('/token'), llamadas('/logout?scope=local')]).toEqual([1, 1]);
  expect(await sesiones(beto)).toEqual(antes);

  const aviso = vi.spyOn(console, 'error').mockImplementation(() => {});
  const real = vi.mocked(globalThis.fetch).getMockImplementation()!;
  vi.mocked(globalThis.fetch).mockImplementation(async (entrada, opciones) => String(entrada).includes('/logout')
    ? Response.json({ code: 'unexpected_failure', message: 'falla inventada' }, { status: 500 }) : real(entrada, opciones));
  expect(await conOtra()).toBeNull();
  expect(aviso.mock.calls).toEqual([['No se pudo cerrar la sesión pasajera del reinicio.', 'AuthRetryableFetchError', 500]]);
  aviso.mockRestore();
});

test('Código: sin uno fresco no se reinicia, aunque la sesión tenga el segundo factor', async () => {
  sesionActual(ana);
  for (const codigo of [ana.sesion.codigoIncorrecto(), '', '12345', 'abcdef']) {
    expect(await confirmarReinicioAccion(pedido(ana, cafe, { codigo }))).toEqual(codigoMal);
  }
  expect(reinicio).not.toHaveBeenCalled();
  expect(await archivada(cafe)).toBe(false);
});

test('Quien no es dueño: 403 sin probar contraseña ni código, y una empresa ajena la rechaza la base', async () => {
  sesionActual(beto);
  const propio = { contrasena: 'Otra-inventada-497' };
  expect(await confirmarReinicioAccion(pedido(beto, cafe, propio))).toMatchObject({ estado: 403 });
  expect(await iniciarGoogleReinicioAccion({ sujeto_id: cafe, modo: 'todo' })).toMatchObject({ estado: 403 });
  expect(await iniciarGoogleReinicioAccion({ sujeto_id: deGala, modo: 'todo' })).toMatchObject({ estado: 403 });
  expect([llamadas('/token'), llamadas('/factors'), llamadas('/authorize')]).toEqual([0, 0, 0]);
  expect(reinicio).not.toHaveBeenCalled();
  expect(await confirmarReinicioAccion(pedido(beto, deGala, propio))).toMatchObject({ estado: 403 });
  expect([await archivada(cafe), await archivada(deGala)]).toEqual([false, false]);
});

test('Sin sesión con segundo factor, vuelve a entrar', async () => {
  tarro.clear();
  await expect(confirmarReinicioAccion(pedido(ana, cafe))).rejects.toThrow('NEXT_REDIRECT:/entrar');
  sesionActual({ ...ana, sesion: { ...ana.sesion, token: ana.sesion.aal1 } });
  await expect(confirmarReinicioAccion(pedido(ana, cafe))).rejects.toThrow('NEXT_REDIRECT:/entrar');
});

test('Pedido incompleto: aclara que no se reinició nada', async () => {
  expect(await confirmarReinicioAccion({ modo: 'todo' })).toEqual({ error: expect.stringContaining('No se reinició nada.') });
  expect(pedidosAuth).toEqual([]);
});

test('Solo lectura: si hay que renovar la sesión, la pantalla no escribe cookies y la acción sí', async () => {
  const [{ token }] = await conPostgres((bd) => bd<{ token: string }[]>`
    select token from auth.refresh_tokens where user_id = ${beto.sesion.id} and not revoked order by id desc limit 1`);
  sesionActual(beto, { refresh_token: token, expires_at: 1 });
  const antes = [...tarro];
  expect((await sesionParaReinicio({ soloLectura: true })).persona.id).toBe(beto.sesion.id);
  expect(llamadas('/token')).toBe(1);
  expect([...tarro]).toEqual(antes);
  expect((await sesionParaReinicio()).persona.id).toBe(beto.sesion.id);
  expect([...tarro]).not.toEqual(antes);
});

test('Google: sale con la dirección configurada, pide elegir la cuenta y solo lo usa quien no tiene contraseña', async () => {
  sesionActual(ana);
  expect(await iniciarGoogleReinicioAccion({ sujeto_id: cafe, modo: 'todo' })).toMatchObject({ campo: 'contrasena' });

  sesionActual(gala);
  const antes = tarro.get('finperz-sesion');
  const url = await irAGoogle(deGala);
  expect(url.searchParams.get('redirect_to')).toBe(`${APP}/acceso/google/reinicio`);
  expect(url.searchParams.get('prompt')).toBe('select_account');
  expect(url.searchParams.get('login_hint')).toBeNull();
  expect(url.searchParams.get('code_challenge')).toBeTruthy();
  expect(tarro.get('finperz-sesion')).toBe(antes);
  expect(tarro.get(COOKIE)!.options).toMatchObject({ httpOnly: true, secure: true, sameSite: 'lax', maxAge: 300 });
  expect([...tarro.keys()].filter((nombre) => !nombre.startsWith('finperz-reinicio-'))).toEqual(['finperz-sesion']);

  // Haber salido hacia Google no alcanza para confirmar, y una cuenta sin contraseña no puede elegir ese camino.
  expect(await confirmarReinicioAccion(pedido(gala, deGala))).toMatchObject({ campo: 'google' });
  expect(reinicio).not.toHaveBeenCalled();
});

test('Google: sin la configuración completa no sale ni vuelve, y en la computadora local sí', async () => {
  sesionActual(gala);
  for (const [variable, valor] of [['FINPERZ_REINICIO_SECRETO', undefined], ['FINPERZ_REINICIO_SECRETO', 'corto'],
    ['FINPERZ_APP_URL', undefined], ['FINPERZ_APP_URL', 'http://app.ejemplo.test'], ['FINPERZ_INGRESO_GOOGLE', undefined]] as const) {
    const previo = process.env[variable];
    vi.stubEnv(variable, valor);
    expect(await iniciarGoogleReinicioAccion({ sujeto_id: deGala, modo: 'todo' })).toMatchObject({ campo: 'google' });
    expect((await volverDeGoogle(vuelta())).status).toBe(404);
    vi.stubEnv(variable, previo);
  }
  vi.stubEnv('FINPERZ_APP_URL', 'http://localhost:3000');
  expect((await irAGoogle(deGala)).searchParams.get('redirect_to')).toBe('http://localhost:3000/acceso/google/reinicio');
  expect(reinicio).not.toHaveBeenCalled();
});

test('Vuelta de Google: rechaza otra cuenta, otra persona y a quien no es dueño, sin tocar la sesión', async () => {
  const ajena = await sesionDeUnFactor(beto);
  sesionActual(gala);
  const antes = tarro.get('finperz-sesion');
  expect((await manejarVueltaReinicio(vuelta(), conGoogle(deGoogle))).headers.get('location')).toBe('/configuracion/reiniciar?google=error');
  expect(canje).not.toHaveBeenCalled();

  await irAGoogle(deGala);
  const salida = tarro.get(COOKIE)!;
  const deAjena = () => authDePrueba(process.env.FINPERZ_SUPABASE_PUBLIC_KEY!).getUser(ajena.access_token);
  expect((await deAjena()).error).toBeNull();
  const respuesta = await manejarVueltaReinicio(vuelta(), conGoogle(ajena));
  expect((await deAjena()).error).toMatchObject({ name: 'AuthSessionMissingError' });
  expect(respuesta.headers.get('location')).toMatch(/^\/configuracion\/reiniciar\?libro=[0-9a-f-]{36}&modo=todo&google=otra-cuenta$/);
  expect(await confirmarReinicioAccion(pedido(gala, deGala))).toMatchObject({ campo: 'google' });
  expect(tarro.get('finperz-sesion')).toBe(antes);

  // La salida de Gala no le sirve a otra persona en el mismo navegador.
  canje.mockClear();
  sesionActual(beto);
  tarro.set(COOKIE, salida);
  expect((await manejarVueltaReinicio(vuelta(), conGoogle(deGoogle))).status).toBe(403);
  expect(canje).not.toHaveBeenCalled();
  expect(reinicio).not.toHaveBeenCalled();
});

test('Confirmación de Google: atada al pedido, no sirve para otro modo ni otra empresa', async () => {
  await volverConfirmada(gala, deGala, deGoogle);
  await sinGoogle({ modo: 'movimientos' });
  await sinGoogle({ sujeto_id: randomUUID() });
  expect(reinicio).not.toHaveBeenCalled();
});

test('Confirmación de Google: cambiada, mal firmada o vencida no sirve', async () => {
  const { buena } = await volverConfirmada(gala, deGala, deGoogle);
  const [contenido, firma] = buena.value.split('.');
  const datos = JSON.parse(Buffer.from(contenido, 'base64url').toString()) as Record<string, unknown>;
  const cambiada = (cambios: object) => Buffer.from(JSON.stringify({ ...datos, ...cambios })).toString('base64url');
  const alargada = cambiada({ vence: Date.now() + 9e6 });
  const vencida = cambiada({ vence: Date.now() - 1 });
  for (const value of [`${alargada}.${firma}`, `${alargada}.${createHmac('sha256', 'otro'.repeat(10)).update(alargada).digest('base64url')}`,
    `${vencida}.${createHmac('sha256', SECRETO).update(vencida).digest('base64url')}`, `${buena.value}.sobra`, contenido, 'basura']) {
    tarro.set(COOKIE, { value });
    await sinGoogle();
  }
  expect(reinicio).not.toHaveBeenCalled();
}, 20_000);

test('Confirmación de Google: no sirve si la dirección se retira o deja de ser segura después de la vuelta', async () => {
  await volverConfirmada(gala, deGala, deGoogle);
  for (const direccion of [undefined, 'no-es-una-direccion', 'http://app.ejemplo.test']) {
    vi.stubEnv('FINPERZ_APP_URL', direccion);
    await sinGoogle();
  }
  expect(reinicio).not.toHaveBeenCalled();
});

test('Confirmación de Google: un código incorrecto no la gasta', async () => {
  await volverConfirmada(gala, deGala, deGoogle);
  expect(await confirmarReinicioAccion(pedido(gala, deGala, { codigo: gala.sesion.codigoIncorrecto() }))).toEqual(codigoMal);
  expect(tarro.has(COOKIE)).toBe(true);
  // Con un código válido, la misma confirmación llega al motor. El corte evita reiniciar la empresa.
  reinicio.mockRejectedValueOnce(new Error('corte inventado'));
  expect(await confirmarReinicioAccion(pedido(gala, deGala))).toMatchObject({ incierto: true });
  expect(reinicio).toHaveBeenCalledTimes(1);
});

test('Confirmación de Google: sirve para repetir tras un corte, y al terminar cierra la sesión pasajera', async () => {
  const { antes } = await volverConfirmada(rita, deRita, googleDeRita);
  // Se corta antes de llegar a la base: la confirmación queda, y repetir termina el pedido.
  const mismo = pedido(rita, deRita);
  reinicio.mockRejectedValueOnce(new Error('corte inventado'));
  expect(await confirmarReinicioAccion(mismo)).toMatchObject({ incierto: true });
  expect([tarro.has(COOKIE), await archivada(deRita)]).toEqual([true, false]);
  expect(await confirmarReinicioAccion({ ...mismo, codigo: rita.sesion.segundoFactor().codigo })).toMatchObject({ ok: { sujeto_id: deRita, modo: 'todo' } });
  expect([...tarro]).toEqual([['finperz-sesion', antes]]);
  expect(await archivada(deRita)).toBe(true);
  // La sesión actual sigue sirviendo y la pasajera quedó cerrada.
  expect((await UsuarioAutenticado.desdeToken(rita.sesion.token, 'app')).id).toBe(rita.sesion.id);
  await rita.sesion.renovarToken();
  await expect(UsuarioAutenticado.desdeToken(googleDeRita.access_token, 'app')).rejects.toMatchObject({ codigo: 'sin_sesion' });
});

test('Rechazo de negocio: no cambia nada y dice por qué', async () => {
  sesionActual(ana);
  expect(await confirmarReinicioAccion(pedido(ana, cafe, { nombre: 'café ejemplo' }))).toMatchObject({ error: expect.stringMatching(/^No se reinició nada\. nombre/) });
  await conPostgres((bd) => bd`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = false`);
  try {
    expect(await confirmarReinicioAccion(pedido(ana, cafe))).toMatchObject({ estado: 409, error: expect.stringMatching(/^No se reinició nada\./) });
  } finally {
    await conPostgres((bd) => bd`update finperz_privado.configuracion_instalacion set permitir_reinicio_empresa = true`);
  }
  expect([await archivada(cafe), revalidadas]).toEqual([false, []]);
});

test('Corte de red: repetir el pedido devuelve lo mismo y no reinicia dos veces', async () => {
  sesionActual(ana);
  const antes = tarro.get('finperz-sesion');
  const mismo = pedido(ana, cafe);
  const { reiniciarEmpresa: real } = await vi.importActual<typeof import('../../packages/motor/src/index')>('../../packages/motor/src/index');
  let guardada: unknown;
  // La base llega a confirmar, pero la respuesta se pierde.
  reinicio.mockImplementationOnce(async (...datos) => {
    guardada = await real(...datos);
    throw new Error('corte inventado');
  });
  expect(await confirmarReinicioAccion(mismo)).toMatchObject({ incierto: true });
  expect(await archivada(cafe)).toBe(true);

  const repetir = () => confirmarReinicioAccion({ ...mismo, codigo: ana.sesion.segundoFactor().codigo });
  expect(await repetir()).toEqual({ ok: guardada });
  expect(await repetir()).toEqual({ ok: guardada });
  // A la vez, Auth puede cerrar una de las dos sesiones pasajeras: esa pide repetir, y nunca dice que no pasó nada.
  for (const respuesta of await Promise.all([repetir(), repetir()])) {
    if ('ok' in respuesta) expect(respuesta).toEqual({ ok: guardada });
    else expect(respuesta).toMatchObject({ incierto: true });
  }
  expect(await reinicios(ana)).toBe(1);
  expect(revalidadas).toEqual(expect.arrayContaining(['/', '/empezar', '/bandeja', '/mis-finanzas', '/configuracion/reiniciar']));
  // Con otra clave ya no hay nada que reiniciar.
  expect(await confirmarReinicioAccion(pedido(ana, cafe))).toMatchObject({ estado: 403 });
  // La sesión actual nunca se tocó, y la persona que llega al motor trae la hora del código nuevo.
  expect([...tarro]).toEqual([['finperz-sesion', antes]]);
  await ana.sesion.renovarToken();
  for (const [persona] of reinicio.mock.calls) {
    expect(Math.abs(Date.now() / 1000 - persona.contexto.segundo_factor_en!)).toBeLessThan(60);
  }
});

test('El código de otra cuenta no abre el segundo factor', async () => {
  const { access_token: token, user } = await sesionDeUnFactor(ana);
  const otro = beto.sesion.segundoFactor().codigo;
  if (otro !== ana.sesion.segundoFactor().codigo) expect(await confirmarCodigo(user, token, otro)).toBeNull();
});

// R1 (#129): ingresar con Google manteniendo el segundo factor (TOTP) obligatorio.
// Garantías G5 y G7. Datos 100% inventados (sin llamadas a Google real ni credenciales).
// Personas de la ficha:
// - Ana (ana.prueba-*@ejemplo.test): dueña ya registrada con correo, contraseña y TOTP, con un libro inventado.
// - Beto (beto.prueba-*@ejemplo.test): persona nueva que entra por primera vez con Google (habilitada según #130).
// - Carla (carla.prueba-*@ejemplo.test): invitación pendiente de contador.
// - Darío (dario.prueba-*@ejemplo.test): persona nueva sin invitación.

import { randomBytes, randomUUID } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

const { authOperacionSimulado, headersSimulados, redirecciones } = vi.hoisted(() => ({
  authOperacionSimulado: {
    actual: null as null | (() => {
      signInWithOAuth: (entrada: {
        provider: 'google';
        options?: { redirectTo?: string };
      }) => Promise<{ data: { url: string | null }; error: unknown }>;
    }),
  },
  headersSimulados: {
    host: 'atacante.ejemplo.test',
  },
  redirecciones: [] as string[],
}));

vi.mock('../../apps/web/node_modules/next/headers', () => ({
  headers: async () =>
    new Headers({
      host: headersSimulados.host,
      'x-forwarded-host': headersSimulados.host,
      'x-forwarded-proto': 'https',
    }),
  cookies: async () => ({ getAll: () => [], set: () => {} }),
}));

vi.mock('../../apps/web/node_modules/next/navigation', () => ({
  redirect: (destino: string) => {
    redirecciones.push(destino);
    throw new Error(`NEXT_REDIRECT:${destino}`);
  },
}));

vi.mock('../../apps/web/auth/sesion', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../apps/web/auth/sesion')>();
  return {
    ...original,
    authDeOperacion: async () => {
      if (authOperacionSimulado.actual) return authOperacionSimulado.actual();
      return original.authDeOperacion();
    },
  };
});

import { iniciarSesionConGoogle } from '../../apps/web/auth/acciones';

import {
  errorDeIngresoGoogle,
  ingresoGoogleHabilitado,
  iniciarIngresoGoogle,
  manejarVueltaGoogle,
  rutaErrorGoogle,
  urlVueltaGoogle,
} from '../../apps/web/auth/google';
import { POST as aceptarInvitacion } from '../../apps/web/app/api/v1/invitaciones/route';
import { POST as invitarContador } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { GET as listarSujetos, POST as crearSujeto } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { UsuarioAutenticado } from '../../packages/motor/src';
import {
  authDePrueba,
  conEstado,
  contexto,
  despacharCorreosDePrueba,
  enlaceDeCorreo,
  entrar,
  habilitarAlta,
  liberarMotor,
  prepararMotor,
  solicitud,
} from './entorno';

const sufijo = randomUUID().slice(0, 8);
const anaCorreo = `ana.prueba-${sufijo}@ejemplo.test`;
const betoCorreo = `beto.prueba-${sufijo}@ejemplo.test`;
const carlaCorreo = `carla.prueba-${sufijo}@ejemplo.test`;
const otraGoogleCorreo = `otra.google-${sufijo}@ejemplo.test`;
const darioCorreo = `dario.prueba-${sufijo}@ejemplo.test`;
const githubCorreo = `github.prueba-${sufijo}@ejemplo.test`;
const sinConfirmarCorreo = `sin-confirmar-${sufijo}@ejemplo.test`;

const auth = () => authDePrueba(process.env.FINPERZ_SUPABASE_PUBLIC_KEY!);

async function insertarAltaProveedor(
  tx: TransaccionPrueba,
  correo: string,
  provider: string,
  opciones: { confirmado?: boolean } = {},
) {
  const id = randomUUID();
  const sub = randomBytes(10).toString('hex');
  const confirmado = opciones.confirmado ?? true;
  const datos = {
    iss: provider === 'google' ? 'https://accounts.google.com' : `https://ejemplo.test/${provider}`,
    sub,
    email: correo,
    email_verified: confirmado,
    full_name: 'Persona Inventada',
    provider_id: sub,
  };
  const meta = { provider, providers: [provider] };
  await tx`
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      confirmation_token, recovery_token, email_change_token_new, email_change,
      raw_app_meta_data, raw_user_meta_data, is_sso_user, created_at, updated_at
    )
    values (
      '00000000-0000-0000-0000-000000000000',
      ${id},
      'authenticated',
      'authenticated',
      ${correo},
      '',
      ${confirmado ? tx`now()` : null},
      '',
      '',
      '',
      '',
      ${tx.json(meta)},
      ${tx.json(datos)},
      false,
      now(),
      now()
    )
  `;
  await tx`
    insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (${sub}, ${id}, ${tx.json(datos)}, ${provider}, now(), now(), now())
  `;
  return id;
}

// Emite una sesión real aal1 (y opcionalmente sube a aal2 con TOTP) para un usuario ya existente en auth.users.
async function sesionRealExistente(correo: string, opciones: { pedirCorreo?: boolean } = {}) {
  const cliente = auth();
  if (opciones.pedirCorreo ?? true) {
    const envio = await cliente.signInWithOtp({ email: correo, options: { shouldCreateUser: false } });
    if (envio.error) throw new Error(`Auth local no envió enlace para ${correo}: ${envio.error.message}`);
  }
  const ver = await cliente.verifyOtp(await enlaceDeCorreo(correo));
  if (ver.error || !ver.data.session || !ver.data.user) {
    throw new Error(`Auth local no verificó enlace para ${correo}: ${ver.error?.message}`);
  }
  return {
    cliente,
    userId: ver.data.user.id,
    aal1: ver.data.session.access_token,
    enrolarYVerificarTotp: async () => {
      const factor = await cliente.mfa.enroll({ factorType: 'totp' });
      if (factor.error) throw new Error(`No se pudo enrolar TOTP: ${factor.error.message}`);
      const generador = new TOTP({ secret: Secret.fromBase32(factor.data.totp.secret) });
      const res = await cliente.mfa.challengeAndVerify({ factorId: factor.data.id, code: generador.generate() });
      if (res.error) throw new Error(`No se pudo verificar TOTP: ${res.error.message}`);
      return { token: res.data.access_token, factorId: factor.data.id, generador };
    },
  };
}

let anaSesion: Awaited<ReturnType<typeof entrar>>;
let sujetoAnaId: string;

beforeAll(async () => {
  await prepararMotor();
  anaSesion = await entrar(anaCorreo, true);
  ({ id: sujetoAnaId } = await conEstado(
    crearSujeto(solicitud(anaSesion.token, '/sujetos', 'POST', {
      nombre: 'Café Ejemplo',
      tipo: 'persona_humana',
      cuit: '20123456786',
      condicion: 'monotributo',
      categoria: 'D',
      desde: '2026-01-01',
    })),
    201,
  ));
}, 60_000);

afterAll(async () => {
  try {
    expect(await despacharCorreosDePrueba()).toEqual({ enviados: 0, fallidos: 0 });
  } finally {
    await liberarMotor();
  }
});

describe('R1 (#129) · Ingreso con Google manteniendo TOTP obligatorio', () => {
  test('Criterio 1 y 1b: interruptor apagado por defecto, acción y ruta de vuelta rechazan; prendido usa FINPERZ_APP_URL y nunca Host', async () => {
    // Apagado por defecto si falta la variable o tiene cualquier valor distinto de 'true'.
    expect(ingresoGoogleHabilitado({})).toBe(false);
    expect(ingresoGoogleHabilitado({ FINPERZ_INGRESO_GOOGLE: '' })).toBe(false);
    expect(ingresoGoogleHabilitado({ FINPERZ_INGRESO_GOOGLE: 'false' })).toBe(false);
    expect(ingresoGoogleHabilitado({ FINPERZ_INGRESO_GOOGLE: '1' })).toBe(false);
    expect(ingresoGoogleHabilitado({ FINPERZ_INGRESO_GOOGLE: 'TRUE' })).toBe(false);
    expect(ingresoGoogleHabilitado({ FINPERZ_INGRESO_GOOGLE: 'true' })).toBe(true);

    // Con el interruptor apagado, la acción NO llama a signInWithOAuth y vuelve a /entrar.
    let llamoOAuth = false;
    const inicioApagado = await iniciarIngresoGoogle(
      () => ({
        signInWithOAuth: async () => {
          llamoOAuth = true;
          return { data: { url: 'https://accounts.google.com/ejemplo' }, error: null };
        },
      }),
      { FINPERZ_APP_URL: 'https://app.ejemplo.test' },
    );
    expect(llamoOAuth).toBe(false);
    expect(inicioApagado).toEqual({ destino: '/entrar' });

    // Con el interruptor apagado, la ruta de vuelta NO llama a exchangeCodeForSession ni deja cookie.
    let llamoCanje = false;
    const vueltaApagada = await manejarVueltaGoogle(
      new Request('http://127.0.0.1:3000/acceso/google?code=codigo-cualquiera'),
      () => ({
        exchangeCodeForSession: async () => {
          llamoCanje = true;
          return { data: { session: { access_token: 'tok' } }, error: null };
        },
      }),
      [],
      {},
    );
    expect(llamoCanje).toBe(false);
    expect(vueltaApagada.status).toBe(303);
    expect(vueltaApagada.headers.get('location')).toBe(rutaErrorGoogle);
    expect(vueltaApagada.headers.get('set-cookie')).toBeNull();
    expect(vueltaApagada.headers.get('cache-control')).toContain('no-store');

    // Con el interruptor prendido: redirectTo sale SIEMPRE de FINPERZ_APP_URL, nunca del encabezado Host.
    expect(urlVueltaGoogle({})).toBeNull();
    expect(urlVueltaGoogle({ FINPERZ_APP_URL: 'javascript:alert(1)' })).toBeNull();
    expect(urlVueltaGoogle({ FINPERZ_APP_URL: 'https://app.ejemplo.test/subruta' })).toBe(
      'https://app.ejemplo.test/acceso/google',
    );

    // Con el interruptor prendido y SIN FINPERZ_APP_URL: falla cerrado sin llamar a signInWithOAuth.
    let llamoOAuthSinUrl = false;
    const inicioSinUrl = await iniciarIngresoGoogle(
      () => ({
        signInWithOAuth: async () => {
          llamoOAuthSinUrl = true;
          return { data: { url: 'https://supabase.ejemplo.test/auth/v1/authorize?provider=google' }, error: null };
        },
      }),
      { FINPERZ_INGRESO_GOOGLE: 'true' },
    );
    expect(llamoOAuthSinUrl).toBe(false);
    expect(inicioSinUrl).toEqual({ destino: rutaErrorGoogle });

    let redirectRecibido: string | undefined;
    const inicioPrendido = await iniciarIngresoGoogle(
      () => ({
        signInWithOAuth: async (entrada) => {
          redirectRecibido = entrada.options?.redirectTo;
          return { data: { url: 'https://supabase.ejemplo.test/auth/v1/authorize?provider=google' }, error: null };
        },
      }),
      { FINPERZ_INGRESO_GOOGLE: 'true', FINPERZ_APP_URL: 'https://app.ejemplo.test' },
    );
    expect(redirectRecibido).toBe('https://app.ejemplo.test/acceso/google');
    expect(redirectRecibido).not.toContain('atacante.ejemplo.test');
    expect(inicioPrendido.destino).toBe('https://supabase.ejemplo.test/auth/v1/authorize?provider=google');
    expect(errorDeIngresoGoogle).toContain('No pudimos completar el ingreso');

    // Acción de servidor real iniciarSesionConGoogle con encabezado Host falso (next/headers):
    // - Prendido con FINPERZ_APP_URL: usa FINPERZ_APP_URL + /acceso/google, nunca el encabezado Host.
    // - Prendido sin FINPERZ_APP_URL: falla cerrado a /entrar?error=google sin llamar a signInWithOAuth.
    // - Apagado: vuelve a /entrar sin llamar a signInWithOAuth.
    const interruptorPrevio = process.env.FINPERZ_INGRESO_GOOGLE;
    const urlBasePrevia = process.env.FINPERZ_APP_URL;
    try {
      headersSimulados.host = 'atacante.ejemplo.test';
      redirecciones.length = 0;

      process.env.FINPERZ_INGRESO_GOOGLE = 'true';
      process.env.FINPERZ_APP_URL = 'https://app.ejemplo.test';
      let redirectAccion: string | undefined;
      authOperacionSimulado.actual = () => ({
        signInWithOAuth: async (entrada) => {
          redirectAccion = entrada.options?.redirectTo;
          return { data: { url: 'https://supabase.ejemplo.test/auth/v1/authorize?provider=google' }, error: null };
        },
      });
      await expect(iniciarSesionConGoogle()).rejects.toThrow(
        'NEXT_REDIRECT:https://supabase.ejemplo.test/auth/v1/authorize?provider=google',
      );
      expect(redirectAccion).toBe('https://app.ejemplo.test/acceso/google');
      expect(redirectAccion).not.toContain('atacante.ejemplo.test');

      delete process.env.FINPERZ_APP_URL;
      let llamoAccionSinUrl = false;
      authOperacionSimulado.actual = () => ({
        signInWithOAuth: async () => {
          llamoAccionSinUrl = true;
          return { data: { url: 'https://supabase.ejemplo.test/auth/v1/authorize?provider=google' }, error: null };
        },
      });
      await expect(iniciarSesionConGoogle()).rejects.toThrow(`NEXT_REDIRECT:${rutaErrorGoogle}`);
      expect(llamoAccionSinUrl).toBe(false);

      delete process.env.FINPERZ_INGRESO_GOOGLE;
      process.env.FINPERZ_APP_URL = 'https://app.ejemplo.test';
      let llamoAccionApagada = false;
      authOperacionSimulado.actual = () => ({
        signInWithOAuth: async () => {
          llamoAccionApagada = true;
          return { data: { url: 'https://supabase.ejemplo.test/auth/v1/authorize?provider=google' }, error: null };
        },
      });
      await expect(iniciarSesionConGoogle()).rejects.toThrow('NEXT_REDIRECT:/entrar');
      expect(llamoAccionApagada).toBe(false);
    } finally {
      authOperacionSimulado.actual = null;
      if (interruptorPrevio === undefined) delete process.env.FINPERZ_INGRESO_GOOGLE;
      else process.env.FINPERZ_INGRESO_GOOGLE = interruptorPrevio;
      if (urlBasePrevia === undefined) delete process.env.FINPERZ_APP_URL;
      else process.env.FINPERZ_APP_URL = urlBasePrevia;
    }
  });

  test('Criterios 2 y 7 (vuelta): con código válido siempre va a /segundo-factor e ignora next; con error o código inválido vuelve a /entrar sin cookie', async () => {
    const entornoPrendido = { FINPERZ_INGRESO_GOOGLE: 'true' };

    // Código válido → siempre /segundo-factor con cookie de sesión.
    const ok = await manejarVueltaGoogle(
      new Request('http://127.0.0.1:3000/acceso/google?code=codigo-valido-inventado'),
      (cookies) => ({
        exchangeCodeForSession: async () => {
          cookies.setAll?.([{ name: 'finperz-sesion', value: 'sesion-aal1-inventada', options: { httpOnly: true, path: '/' } }], {});
          return { data: { session: { access_token: 'aal1' } }, error: null };
        },
      }),
      [],
      entornoPrendido,
    );
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toBe('/segundo-factor');
    expect(ok.headers.get('set-cookie')).toContain('finperz-sesion=sesion-aal1-inventada');

    // Con next=https://otro.sitio o next=/ → ignora el parámetro y redirige a /segundo-factor.
    for (const destinoMalicioso of ['https://otro.sitio', '/', '//otro.sitio/panel']) {
      const res = await manejarVueltaGoogle(
        new Request(`http://127.0.0.1:3000/acceso/google?code=codigo-valido&next=${encodeURIComponent(destinoMalicioso)}`),
        () => ({
          exchangeCodeForSession: async () => ({ data: { session: { access_token: 'aal1' } }, error: null }),
        }),
        [],
        entornoPrendido,
      );
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe('/segundo-factor');
    }

    // Con error=access_denied, error=access_denied&code=x, error=server_error (#130) o código inválido → /entrar?error=google sin cookie.
    for (const query of ['?error=access_denied', '?error=access_denied&code=codigo-con-error', '?error=server_error', '?code=']) {
      let llamoCanje = false;
      const res = await manejarVueltaGoogle(
        new Request(`http://127.0.0.1:3000/acceso/google${query}`),
        () => ({
          exchangeCodeForSession: async () => {
            llamoCanje = true;
            return { data: { session: null }, error: { message: 'no debería llamarse' } };
          },
        }),
        [],
        entornoPrendido,
      );
      expect(llamoCanje).toBe(false);
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe(rutaErrorGoogle);
      expect(res.headers.get('set-cookie')).toBeNull();
    }

    const codigoInvalido = await manejarVueltaGoogle(
      new Request('http://127.0.0.1:3000/acceso/google?code=invalido'),
      (cookies) => ({
        exchangeCodeForSession: async () => {
          cookies.setAll?.([{ name: 'finperz-sesion', value: 'no-debe-guardarse', options: {} }], {});
          return { data: { session: null }, error: { message: 'invalid grant' } };
        },
      }),
      [],
      entornoPrendido,
    );
    expect(codigoInvalido.status).toBe(303);
    expect(codigoInvalido.headers.get('location')).toBe(rutaErrorGoogle);
    expect(codigoInvalido.headers.get('set-cookie')).toBeNull();

    const sinSesionSinError = await manejarVueltaGoogle(
      new Request('http://127.0.0.1:3000/acceso/google?code=sin-sesion'),
      () => ({
        exchangeCodeForSession: async () => ({ data: { session: null }, error: null }),
      }),
      [],
      entornoPrendido,
    );
    expect(sinSesionSinError.status).toBe(303);
    expect(sinSesionSinError.headers.get('location')).toBe(rutaErrorGoogle);
    expect(sinSesionSinError.headers.get('set-cookie')).toBeNull();
  });

  test('Criterio 2: Beto (alta nueva con Google habilitada según #130) recibe actor_tipo=persona, sin TOTP es rechazado (403) y con TOTP opera', async () => {
    await habilitarAlta(betoCorreo);
    const betoId = await conPostgres((bd) => bd.begin((tx) => insertarAltaProveedor(tx, betoCorreo, 'google')));

    const [fila] = await conPostgres((bd) => bd<{ actor_tipo: string | null; provider: string | null }[]>`
      select raw_app_meta_data->>'actor_tipo' as actor_tipo, raw_app_meta_data->>'provider' as provider
      from auth.users where id = ${betoId}::uuid
    `);
    expect(fila).toEqual({ actor_tipo: 'persona', provider: 'google' });

    // Sesión aal1 (sin TOTP): motor y API rechazan con prohibido (403).
    const sesionBeto = await sesionRealExistente(betoCorreo);
    await expect(UsuarioAutenticado.desdeToken(sesionBeto.aal1, 'app')).rejects.toThrow(
      'Verificá el segundo factor para continuar.',
    );
    const resAal1 = await conEstado(listarSujetos(solicitud(sesionBeto.aal1, '/sujetos')), 403);
    expect(resAal1).toEqual({ error: 'Verificá el segundo factor para continuar.' });

    // Después de enrolar y verificar TOTP (aal2): entra y queda con actor_tipo = persona.
    const { token: tokenBeto } = await sesionBeto.enrolarYVerificarTotp();
    const actorBeto = await UsuarioAutenticado.desdeToken(tokenBeto, 'app');
    expect(actorBeto.id).toBe(betoId);
    expect(actorBeto.contexto.actor_tipo).toBe('persona');
    await conEstado(listarSujetos(solicitud(tokenBeto, '/sujetos')), 200);
  });

  test('Criterio 3: Ana (correo + contraseña + TOTP) entra con Google con el mismo correo, conserva su id, libro y TOTP existente', async () => {
    // Vinculación de identidad Google sobre la cuenta existente de Ana (como hace GoTrue).
    const subGoogleAna = randomBytes(10).toString('hex');
    const datosGoogle = {
      iss: 'https://accounts.google.com',
      sub: subGoogleAna,
      email: anaCorreo,
      email_verified: true,
      full_name: 'Ana Inventada',
      provider_id: subGoogleAna,
    };
    await conPostgres(async (bd) => {
      await bd`
        update auth.users
        set raw_app_meta_data = jsonb_set(
          raw_app_meta_data,
          '{providers}',
          '["email","google"]'::jsonb
        )
        where id = ${anaSesion.id}::uuid
      `;
      await bd`
        insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
        values (${subGoogleAna}, ${anaSesion.id}::uuid, ${bd.json(datosGoogle)}, 'google', now(), now(), now())
      `;
    });

    // Sesión nueva aal1 de Ana tras entrar con Google: mismo id, factor TOTP existente sin enrolar uno nuevo.
    const sesionAnaGoogle = await sesionRealExistente(anaCorreo);
    expect(sesionAnaGoogle.userId).toBe(anaSesion.id);

    const { data: factores, error: errFactores } = await sesionAnaGoogle.cliente.mfa.listFactors();
    expect(errFactores).toBeNull();
    expect(factores?.totp).toHaveLength(1);
    expect(factores?.totp[0]?.id).toBe(anaSesion.segundoFactor().factor_id);

    // Sin verificar su TOTP existente no opera.
    await expect(UsuarioAutenticado.desdeToken(sesionAnaGoogle.aal1, 'app')).rejects.toThrow(
      'Verificá el segundo factor para continuar.',
    );

    // Al verificar SU TOTP existente (sin enrolar uno nuevo), accede al mismo libro.
    const { factor_id, codigo } = anaSesion.segundoFactor();
    const verTotp = await sesionAnaGoogle.cliente.mfa.challengeAndVerify({ factorId: factor_id, code: codigo });
    expect(verTotp.error).toBeNull();
    const sujetos = await conEstado(listarSujetos(solicitud(verTotp.data!.access_token, '/sujetos')), 200);
    expect(sujetos.some((s: { id: string }) => s.id === sujetoAnaId)).toBe(true);
  });

  test('Criterio 4: Carla entra por primera vez con Google, pasa TOTP y acepta su invitación; otra cuenta de Google no puede aceptarla', async () => {
    // Ana invita a Carla (invitación pendiente habilita el alta en #130 sin altas_autorizadas).
    const { id: invCarlaId } = await conEstado(
      invitarContador(solicitud(anaSesion.token, `/sujetos/${sujetoAnaId}/invitaciones`, 'POST', {
        correo: carlaCorreo,
      }), contexto(sujetoAnaId)),
      201,
    );

    // Otra cuenta de Google con distinto correo intenta aceptar la invitación de Carla → rechazada.
    await habilitarAlta(otraGoogleCorreo);
    await conPostgres((bd) => bd.begin((tx) => insertarAltaProveedor(tx, otraGoogleCorreo, 'google')));
    const sesionOtra = await sesionRealExistente(otraGoogleCorreo);
    const { token: tokenOtra } = await sesionOtra.enrolarYVerificarTotp();
    const rechazoOtra = await aceptarInvitacion(
      solicitud(tokenOtra, '/invitaciones', 'POST', { invitacion_id: invCarlaId }),
    );
    expect([403, 404]).toContain(rechazoOtra.status);

    // Carla entra por primera vez con Google (sin altas_autorizadas: la habilita la invitación pendiente),
    // pasa TOTP y acepta su invitación. Drenamos la cola de correos después para no dejar pendientes.
    const carlaId = await conPostgres((bd) => bd.begin((tx) => insertarAltaProveedor(tx, carlaCorreo, 'google')));
    await despacharCorreosDePrueba();
    const sesionCarla = await sesionRealExistente(carlaCorreo, { pedirCorreo: false });
    expect(sesionCarla.userId).toBe(carlaId);
    const { token: tokenCarla } = await sesionCarla.enrolarYVerificarTotp();
    await conEstado(
      aceptarInvitacion(solicitud(tokenCarla, '/invitaciones', 'POST', { invitacion_id: invCarlaId })),
      201,
    );
    const sujetosCarla = await conEstado(listarSujetos(solicitud(tokenCarla, '/sujetos')), 200);
    expect(sujetosCarla.some((s: { id: string }) => s.id === sujetoAnaId)).toBe(true);
  });

  test('Criterio 5: un alta con provider distinto de email o google (github) NO recibe actor_tipo y el motor la rechaza', async () => {
    await habilitarAlta(githubCorreo);
    const githubId = await conPostgres((bd) => bd.begin((tx) => insertarAltaProveedor(tx, githubCorreo, 'github')));

    const [fila] = await conPostgres((bd) => bd<{ actor_tipo: string | null; provider: string | null }[]>`
      select raw_app_meta_data->>'actor_tipo' as actor_tipo, raw_app_meta_data->>'provider' as provider
      from auth.users where id = ${githubId}::uuid
    `);
    expect(fila).toEqual({ actor_tipo: null, provider: 'github' });

    const sesionGh = await sesionRealExistente(githubCorreo);
    const { token: tokenGh } = await sesionGh.enrolarYVerificarTotp();
    await expect(UsuarioAutenticado.desdeToken(tokenGh, 'app')).rejects.toThrow(
      'El tipo de actor de la sesión no es válido.',
    );
  });

  test('Criterio 5b: con #130 prendido, Darío sin invitación no puede darse de alta con Google y no queda usuario creado', async () => {
    await expect(
      conPostgres((bd) => bd.begin((tx) => insertarAltaProveedor(tx, darioCorreo, 'google'))),
    ).rejects.toThrow('El registro es solo por invitación');

    const [conteo] = await conPostgres((bd) => bd<{ usuarios: number; identidades: number }[]>`
      select
        (select count(*)::int from auth.users where lower(trim(email)) = lower(trim(${darioCorreo}::text))) as usuarios,
        (select count(*)::int from auth.identities where lower(trim(email)) = lower(trim(${darioCorreo}::text))) as identidades
    `);
    expect(conteo).toEqual({ usuarios: 0, identidades: 0 });
  });

  test('Criterio 6: una cuenta de Google sin correo verificado (email_confirmed_at nulo) no opera: sin_sesion', async () => {
    await habilitarAlta(sinConfirmarCorreo);
    const userId = await conPostgres((bd) => bd.begin((tx) => insertarAltaProveedor(tx, sinConfirmarCorreo, 'google')));
    const sesion = await sesionRealExistente(sinConfirmarCorreo);
    const { token } = await sesion.enrolarYVerificarTotp();

    // Quitamos email_confirmed_at como quedaría una cuenta de Google sin correo verificado.
    await conPostgres((bd) => bd`update auth.users set email_confirmed_at = null where id = ${userId}::uuid`);

    await expect(UsuarioAutenticado.desdeToken(token, 'app')).rejects.toMatchObject({ codigo: 'sin_sesion' });
  });
});

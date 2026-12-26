// R1 (#130): registro solo por invitación, con el interruptor por instalación. Garantías G3, G5 y G7.
// Datos inventados: Ana es dueña y ya tiene cuenta; Carla tiene una invitación pendiente; Darío no tiene invitación.
import { randomBytes, randomUUID } from 'node:crypto';
import { Secret, TOTP } from 'otpauth';
import { afterAll, beforeAll, expect, test } from 'vitest';

import { POST as invitar } from '../../apps/web/app/api/v1/sujetos/[id]/invitaciones/route';
import { GET as listarSujetos, POST as crear } from '../../apps/web/app/api/v1/sujetos/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import {
  authDePrueba, comoUsuarioSQL, conEstado, contexto, enlaceDeCorreo, enTransaccionDePrueba, entrar, habilitarAlta,
  liberarMotor, prepararMotor, solicitud,
} from './entorno';

const sufijo = randomUUID().slice(0, 8);
const ana = `ana.prueba-${sufijo}@ejemplo.test`;
const carla = `carla.prueba-${sufijo}@ejemplo.test`;
const dario = `dario.prueba-${sufijo}@ejemplo.test`;
// Invitación que ya aceptó otra persona: no habilita una cuenta nueva con ese correo.
const elena = `elena.prueba-${sufijo}@ejemplo.test`;
const contrasenaAna = randomBytes(24).toString('base64url');
const rechazo = 'El registro es solo por invitación: este correo no tiene una invitación pendiente.';

let anaId: string;
let factorAna: string;
let generadorAna: TOTP;
let sujetoId: string;

const auth = () => authDePrueba(process.env.FINPERZ_SUPABASE_PUBLIC_KEY!);

// Alta como la deja Auth al volver de Google: la cuenta y su identidad en una sola transacción.
async function insertarAltaGoogle(tx: TransaccionPrueba, correo: string) {
  const id = randomUUID();
  const sub = randomBytes(10).toString('hex');
  const datos = { iss: 'https://accounts.google.com', sub, email: correo, email_verified: true, full_name: 'Persona Inventada', provider_id: sub };
  await tx`insert into auth.users (instance_id, id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, is_sso_user, created_at, updated_at)
    values ('00000000-0000-0000-0000-000000000000', ${id}, 'authenticated', 'authenticated', ${correo}, now(),
      '{"provider":"google","providers":["google"]}'::jsonb, ${tx.json(datos)}, false, now(), now())`;
  await tx`insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (${sub}, ${id}, ${tx.json(datos)}, 'google', now(), now(), now())`;
  return id;
}

type Camino = (correo: string) => Promise<string | null>;
const porContrasena: Camino = async (correo) =>
  (await auth().signUp({ email: correo, password: randomBytes(24).toString('base64url') })).error?.message ?? null;
const porEnlace: Camino = async (correo) => (await auth().signInWithOtp({ email: correo })).error?.message ?? null;
const porGoogle: Camino = async (correo) => {
  try {
    await conPostgres((bd) => bd.begin((tx) => insertarAltaGoogle(tx, correo)));
    return null;
  } catch (error) {
    return (error as Error).message;
  }
};
const caminos = [['contraseña', porContrasena], ['enlace de acceso', porEnlace], ['Google', porGoogle]] as const;

function cuentas(correo: string) {
  return conPostgres(async (bd) => {
    const [fila] = await bd<{ usuarios: number; identidades: number }[]>`
      select (select count(*)::int from auth.users where lower(trim(email)) = lower(trim(${correo}::text))) as usuarios,
        (select count(*)::int from auth.identities where lower(trim(email)) = lower(trim(${correo}::text))) as identidades`;
    return fila;
  });
}

const borrarCuenta = (correo: string) =>
  conPostgres((bd) => bd`delete from auth.users where lower(trim(email)) = lower(trim(${correo}::text))`);

async function ponerInterruptor(valor: boolean) {
  await conPostgres((bd) => bd`update finperz_privado.configuracion_instalacion set registro_solo_invitacion = ${valor}`);
}

// Criterio 1. Lo lee el superusuario, como el operador.
async function verificarInterruptorPrendido(tx: TransaccionPrueba) {
  const filas = await tx<{ registro_solo_invitacion: boolean }[]>`
    select registro_solo_invitacion from finperz_privado.configuracion_instalacion`;
  if (filas.length !== 1 || filas[0].registro_solo_invitacion !== true) {
    throw new Error(`El interruptor registro_solo_invitacion no está prendido: ${JSON.stringify(filas)}.`);
  }
}

// Alta por Google dentro de un punto de guardado que siempre se deshace.
async function intentarGoogle(tx: TransaccionPrueba, correo: string) {
  const deshacer = new Error('deshacer el alta de prueba');
  try {
    await tx.savepoint(async (sp) => {
      await insertarAltaGoogle(sp, correo);
      throw deshacer;
    });
  } catch (error) {
    if (error === deshacer) return 'creada';
    return (error as Error).message;
  }
  throw new Error('El punto de guardado no se deshizo.');
}

// Criterios 2, 3 y 4 por el camino de Google, dentro de una transacción (para los controles negativos).
async function verificarRegla(tx: TransaccionPrueba) {
  if ((await intentarGoogle(tx, dario)) === 'creada') throw new Error('Darío se registró por Google sin invitación.');
  if ((await intentarGoogle(tx, elena)) === 'creada') throw new Error('Una invitación ya aceptada habilitó una cuenta nueva.');
  const carlaConMayusculas = `  ${carla.toUpperCase()} `;
  const resultado = await intentarGoogle(tx, carlaConMayusculas);
  if (resultado !== 'creada') throw new Error(`Carla, invitada, no se pudo registrar con mayúsculas y espacios: ${resultado}`);
}

const rolesSinEscritura = ['anon', 'authenticated', 'service_role', 'finperz_motor', 'finperz_correos', 'finperz_mcp'];
const tablasDelOperador = ['finperz_privado.configuracion_instalacion', 'finperz_privado.altas_autorizadas'];

// Criterio 7: nadie fuera del operador cambia el interruptor ni la lista de altas autorizadas.
async function verificarSinEscritura(tx: TransaccionPrueba) {
  const permisos = await tx<{ rol: string; tabla: string }[]>`
    select r.rol, t.tabla from unnest(${rolesSinEscritura}::text[]) r(rol), unnest(${tablasDelOperador}::text[]) t(tabla)
    where has_table_privilege(r.rol, t.tabla, 'INSERT, UPDATE, DELETE, TRUNCATE')`;
  if (permisos.length > 0) throw new Error(`Hay roles que pueden escribir: ${JSON.stringify(permisos)}.`);

  const intentos = [
    'update finperz_privado.configuracion_instalacion set registro_solo_invitacion = false',
    'delete from finperz_privado.configuracion_instalacion',
    `insert into finperz_privado.altas_autorizadas (correo) values ('${dario}')`,
    'update finperz_privado.altas_autorizadas set usada_en = null',
  ];
  for (const rol of ['authenticated', 'anon']) {
    for (const intento of intentos) {
      await tx`reset role`;
      if (rol === 'authenticated') await comoUsuarioSQL(tx, anaId, { actor_tipo: 'persona', canal: 'app' });
      else await tx`set local role anon`;
      const resultado = await tx.savepoint((sp) => sp.unsafe(intento)).then(() => 'aceptado', (error) => error.code);
      if (resultado !== '42501') throw new Error(`${rol} pudo ejecutar «${intento}» (${resultado}).`);
    }
  }
  await tx`reset role`;
  const [{ prendido }] = await tx<{ prendido: boolean }[]>`
    select registro_solo_invitacion as prendido from finperz_privado.configuracion_instalacion`;
  if (!prendido) throw new Error('El interruptor cambió.');
}

// Sin la fila del interruptor (alguien la borró), el registro sigue cerrado.
async function verificarSinFila(tx: TransaccionPrueba) {
  await tx`delete from finperz_privado.configuracion_instalacion`;
  const resultado = await intentarGoogle(tx, dario);
  if (resultado !== rechazo) throw new Error(`Sin la fila del interruptor, Darío no fue rechazado (${resultado}).`);
}

// Ejecuta una consulta como authenticated (sesión de Ana) o como anon y devuelve sus filas o el código de error.
async function comoRol(tx: TransaccionPrueba, rol: 'authenticated' | 'anon', consulta: string) {
  await tx`reset role`;
  if (rol === 'authenticated') await comoUsuarioSQL(tx, anaId, { actor_tipo: 'persona', canal: 'app' });
  else await tx`set local role anon`;
  try {
    return await tx.savepoint((sp) => sp.unsafe(consulta)).then((filas) => filas.length, (error) => error.code as string);
  } finally {
    await tx`reset role`;
  }
}

// Nadie fuera del operador lee el interruptor ni la lista de altas autorizadas (tiene correos).
// Dos comprobaciones: la matriz de privilegios y la consulta real de cada rol.
async function sinPermisoDeLectura(tx: TransaccionPrueba) {
  const permisos = await tx<{ rol: string; tabla: string }[]>`
    select r.rol, t.tabla from unnest(${rolesSinEscritura}::text[]) r(rol), unnest(${tablasDelOperador}::text[]) t(tabla)
    where has_table_privilege(r.rol, t.tabla, 'SELECT')`;
  if (permisos.length > 0) throw new Error(`Hay roles que pueden leer: ${JSON.stringify(permisos)}.`);
}

// Se concede usage en el esquema dentro de la transacción para probar el revoke de las tablas, no el del esquema.
async function lecturaRechazada(tx: TransaccionPrueba) {
  await tx`grant usage on schema finperz_privado to authenticated, anon`;
  for (const rol of ['authenticated', 'anon'] as const) {
    for (const tabla of tablasDelOperador) {
      const resultado = await comoRol(tx, rol, `select * from ${tabla}`);
      if (resultado !== '42501') throw new Error(`${rol} pudo leer ${tabla} (${resultado}).`);
    }
  }
}

async function verificarSinLectura(tx: TransaccionPrueba) {
  await sinPermisoDeLectura(tx);
  await lecturaRechazada(tx);
}

// Segunda capa: aunque alguien conceda select por error, la seguridad por fila no deja ver ninguna fila.
async function verificarFilasOcultas(tx: TransaccionPrueba) {
  await tx`insert into finperz_privado.altas_autorizadas (correo) values (${dario})`;
  await tx`grant usage on schema finperz_privado to authenticated`;
  for (const tabla of tablasDelOperador) await tx.unsafe(`grant select on ${tabla} to authenticated`);
  for (const tabla of tablasDelOperador) {
    const resultado = await comoRol(tx, 'authenticated', `select * from ${tabla}`);
    if (resultado !== 0) throw new Error(`authenticated vio filas de ${tabla} (${resultado}).`);
  }
}

// Reemplaza un pedazo del trigger real, dentro de la transacción de prueba.
async function parcharTrigger(tx: TransaccionPrueba, original: string, reemplazo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`
    select pg_get_functiondef('finperz_privado.exigir_invitacion_al_registrar()'::regprocedure) as definicion`;
  expect(definicion).toContain(original);
  await tx.unsafe(definicion.replace(original, reemplazo));
}

beforeAll(async () => {
  await prepararMotor();
  // Ana ya existía: la habilitó el operador (es la primera dueña) y entra con contraseña y TOTP.
  await habilitarAlta(ana);
  const clienteAna = auth();
  const alta = await clienteAna.signUp({ email: ana, password: contrasenaAna });
  if (alta.error) throw new Error(`Auth local no creó a Ana (${alta.error.code ?? alta.error.status}).`);
  const confirmacion = await clienteAna.verifyOtp(await enlaceDeCorreo(ana));
  if (confirmacion.error || !confirmacion.data.user) throw new Error('Auth local no confirmó el correo de Ana.');
  anaId = confirmacion.data.user.id;
  const factor = await clienteAna.mfa.enroll({ factorType: 'totp' });
  if (factor.error) throw new Error('Auth local no registró el segundo factor de Ana.');
  factorAna = factor.data.id;
  generadorAna = new TOTP({ secret: Secret.fromBase32(factor.data.totp.secret) });
  const segundo = await clienteAna.mfa.challengeAndVerify({ factorId: factorAna, code: generadorAna.generate() });
  if (segundo.error) throw new Error('Auth local no verificó el segundo factor de Ana.');

  // Su libro inventado y la invitación pendiente de Carla como contadora.
  ({ id: sujetoId } = await conEstado(crear(solicitud(segundo.data.access_token, '/sujetos', 'POST', {
    nombre: 'Café Ejemplo', tipo: 'persona_humana', cuit: '20123456786', condicion: 'monotributo', categoria: 'D', desde: '2026-10-01',
  })), 201));
  await conEstado(invitar(solicitud(segundo.data.access_token, `/sujetos/${sujetoId}/invitaciones`, 'POST', {
    correo: carla,
  }), contexto(sujetoId)), 201);
  await conPostgres((bd) => bd`
    insert into public.invitaciones (sujeto_id, correo, invitada_por, aceptada_por, enviada_en)
    values (${sujetoId}, ${elena}, ${anaId}, ${anaId}, now())`);
});

afterAll(async () => {
  try {
    await ponerInterruptor(true);
    await conPostgres((bd) => bd`delete from public.invitaciones where correo = ${elena}`);
    for (const correo of [carla, dario, elena]) await borrarCuenta(correo);
  } finally {
    await liberarMotor();
  }
});

test('criterio 1: después de aplicar las migraciones, el interruptor está prendido', async () => {
  await enTransaccionDePrueba(verificarInterruptorPrendido);
});

test('criterio 2: con el interruptor prendido, Darío no se crea por ningún camino y no queda nada a medias', async () => {
  for (const [nombre, camino] of caminos) {
    expect(await camino(dario), nombre).not.toBeNull();
    expect(await cuentas(dario), nombre).toEqual({ usuarios: 0, identidades: 0 });
  }
  // La base explica el rechazo: Auth lo informa como un error al guardar la cuenta.
  expect(await porGoogle(dario)).toBe(rechazo);
});

test('criterio 3: Carla, con invitación pendiente, se crea por los tres caminos, también con mayúsculas o espacios', async () => {
  // El despachador de invitaciones le sigue mandando el enlace y Carla entra con él.
  const sesion = await entrar(carla, false);
  expect(sesion.token).toBeTruthy();
  expect(await cuentas(carla)).toEqual({ usuarios: 1, identidades: 1 });
  await borrarCuenta(carla);

  // Auth pasa el correo a minúsculas; el alta por Google llega a la base tal cual y la regla lo normaliza.
  const variantes = { contraseña: carla.toUpperCase(), 'enlace de acceso': carla.replace('carla', 'Carla'), Google: `  ${carla.toUpperCase()} ` };
  for (const [nombre, camino] of caminos) {
    expect(await camino(variantes[nombre]), nombre).toBeNull();
    expect((await cuentas(carla)).usuarios, nombre).toBe(1);
    await borrarCuenta(carla);
  }
});

test('criterio 4: una invitación ya aceptada no habilita otra cuenta nueva con ese correo', async () => {
  for (const [nombre, camino] of caminos) {
    expect(await camino(elena), nombre).not.toBeNull();
    expect(await cuentas(elena), nombre).toEqual({ usuarios: 0, identidades: 0 });
  }
});

test('una alta autorizada por el operador habilita una sola cuenta nueva', async () => {
  const fede = `fede.prueba-${sufijo}@ejemplo.test`;
  await enTransaccionDePrueba(async (tx) => {
    await tx`insert into finperz_privado.altas_autorizadas (correo) values (${fede})`;
    const id = await insertarAltaGoogle(tx, ` ${fede.toUpperCase()}`);
    const [alta] = await tx<{ usada: boolean }[]>`select usada_en is not null as usada from finperz_privado.altas_autorizadas where correo = ${fede}`;
    expect(alta.usada).toBe(true);
    await tx`delete from auth.users where id = ${id}`;
    expect(await intentarGoogle(tx, fede)).toBe(rechazo);
  });
});

test('criterio 5: Ana, que ya existía, sigue entrando con contraseña y TOTP con el interruptor prendido', async () => {
  const cliente = auth();
  const primer = await cliente.signInWithPassword({ email: ana, password: contrasenaAna });
  expect(primer.error).toBeNull();
  const segundo = await cliente.mfa.challengeAndVerify({ factorId: factorAna, code: generadorAna.generate() });
  expect(segundo.error).toBeNull();
  const sujetos = await conEstado(listarSujetos(solicitud(segundo.data!.access_token, '/sujetos')), 200);
  expect(sujetos.map(({ id }: { id: string }) => id)).toContain(sujetoId);
  const renovada = await cliente.refreshSession();
  expect(renovada.error).toBeNull();
  expect(await cuentas(ana)).toEqual({ usuarios: 1, identidades: 1 });
});

test('criterio 6: con el interruptor apagado, Darío se crea por los tres caminos (registro abierto)', async () => {
  await ponerInterruptor(false);
  try {
    for (const [nombre, camino] of caminos) {
      expect(await camino(dario), nombre).toBeNull();
      expect((await cuentas(dario)).usuarios, nombre).toBe(1);
      await borrarCuenta(dario);
    }
  } finally {
    await ponerInterruptor(true);
  }
  expect(await porGoogle(dario)).toBe(rechazo);
});

test('criterio 7: authenticated, anon, el motor y el despachador no cambian el interruptor ni la lista', async () => {
  await enTransaccionDePrueba(verificarSinEscritura);
});

test('la regla vale con el interruptor prendido dentro de la transacción de prueba', async () => {
  await enTransaccionDePrueba(verificarRegla);
});

test('sin la fila del interruptor, el registro sigue cerrado', async () => {
  await enTransaccionDePrueba(verificarSinFila);
});

test('authenticated y anon no leen el interruptor ni la lista de altas autorizadas', async () => {
  await enTransaccionDePrueba(verificarSinLectura);
});

test('aunque se conceda select por error, authenticated no ve filas del interruptor ni de la lista', async () => {
  await enTransaccionDePrueba(verificarFilasOcultas);
});

// Controles negativos: cada parche saca una protección y la verificación correspondiente se pone en rojo.
test.each([
  ['el trigger no mira el interruptor y deja pasar siempre', 'if not coalesce(', 'if true or not coalesce(', 'Darío se registró'],
  ['el trigger mira solo provider = email', '  -- Sin la fila del interruptor',
    "  if new.raw_app_meta_data->>'provider' <> 'email' then return new; end if;\n  -- Sin la fila del interruptor", 'Darío se registró'],
  ['el trigger cuenta invitaciones ya aceptadas', ' and i.aceptada_por is null', '', 'invitación ya aceptada'],
  ['el trigger compara el correo sin lower(trim())', 'lower(trim(new.email))', 'new.email', 'Carla, invitada, no se pudo registrar'],
])('control negativo: %s', async (_nombre, original, reemplazo, mensaje) => {
  await enTransaccionDePrueba(async (tx) => {
    await parcharTrigger(tx, original, reemplazo);
    await expect(verificarRegla(tx)).rejects.toThrow(mensaje);
  });
});

test('control negativo: la migración deja el interruptor apagado', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await tx`update finperz_privado.configuracion_instalacion set registro_solo_invitacion = false`;
    await expect(verificarInterruptorPrendido(tx)).rejects.toThrow('no está prendido');
  });
});

test('control negativo: authenticated recibe update sobre el interruptor', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await tx`grant update on finperz_privado.configuracion_instalacion to authenticated`;
    await expect(verificarSinEscritura(tx)).rejects.toThrow('Hay roles que pueden escribir');
  });
});

test('control negativo: sin la fila del interruptor, el trigger deja el registro abierto', async () => {
  await enTransaccionDePrueba(async (tx) => {
    await parcharTrigger(tx, 'configuracion_instalacion c), true)', 'configuracion_instalacion c), false)');
    await expect(verificarSinFila(tx)).rejects.toThrow('Darío no fue rechazado');
  });
});

test.each(tablasDelOperador.flatMap((tabla) => [['authenticated', tabla], ['anon', tabla]]))(
  'control negativo: %s recibe select sobre %s',
  async (rol, tabla) => {
    // Cada comprobación por separado tiene que fallar: la matriz y la consulta real.
    for (const [comprobar, mensaje] of [[sinPermisoDeLectura, 'Hay roles que pueden leer'], [lecturaRechazada, `${rol} pudo leer ${tabla}`]] as const) {
      await enTransaccionDePrueba(async (tx) => {
        await tx.unsafe(`grant select on ${tabla} to ${rol}`);
        await expect(comprobar(tx)).rejects.toThrow(mensaje);
      });
    }
  },
);

test.each(tablasDelOperador)('control negativo: sin seguridad por fila en %s, authenticated ve filas', async (tabla) => {
  await enTransaccionDePrueba(async (tx) => {
    await tx.unsafe(`alter table ${tabla} disable row level security`);
    await expect(verificarFilasOcultas(tx)).rejects.toThrow('authenticated vio filas');
  });
});

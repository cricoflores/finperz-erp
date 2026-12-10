import postgres from 'postgres';
import { expect, test } from 'vitest';

import { conPostgres, urlPostgresDePrueba } from '../../packages/db/test/postgres.ts';
import {
  leerEntorno, problemaApiDatos, problemasDeBaseNueva, problemasDeMigraciones, problemasDeRoles, validarClaveMotor,
  validarLlavePublica, validarUrlAdmin, verificadorScram, versionesDelRepo, type FilaRol,
} from './base-pruebas.ts';

// Todos los valores son inventados.
const ref = 'abcdefghijklmnopqrst';
const claveAdmin = 'ClaveAdminInventada123';
const urlValida = `postgresql://postgres.${ref}:${claveAdmin}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`;
const claveMotor = 'MotorInventado0123456789abcdefABCDEF';
const llave = 'sb_publishable_InventadaDePrueba';

test('acepta solo la conexión de administración del Session pooler de São Paulo', () => {
  expect(validarUrlAdmin(urlValida)).toEqual({ ref, claveAdmin, claveCruda: claveAdmin });
  expect(validarUrlAdmin(urlValida.replace('aws-0-', 'aws-1-')).ref).toBe(ref);
  const rechazos: [string, RegExp][] = [
    [urlValida.replace(':5432/', ':6543/'), /Session pooler, puerto 5432/],
    [`postgresql://postgres:${claveAdmin}@db.${ref}.supabase.co:5432/postgres`, /postgres\.<id del proyecto>.*São Paulo/],
    [urlValida.replace('sa-east-1', 'us-east-1'), /São Paulo/],
    [urlValida.replace(claveAdmin, '[YOUR-PASSWORD]'), /reemplazá \[YOUR-PASSWORD\]/],
    [`${urlValida}?sslmode=require`, /nada después de \?/],
    [urlValida.replace(`postgres.${ref}`, `finperz_motor.${ref}`), /postgres\.<id del proyecto>/],
    [urlValida.replace(/\/postgres$/, '/otra'), /la base tiene que ser postgres/],
    ['no es una dirección', /no es una dirección válida/],
  ];
  for (const [url, motivo] of rechazos) {
    expect(() => validarUrlAdmin(url), url).toThrow(motivo);
    try {
      validarUrlAdmin(url);
    } catch (error) {
      expect((error as Error).message).not.toContain(claveAdmin);
      expect((error as Error).message).not.toContain(ref);
    }
  }
});

test('la clave del motor es larga, sin símbolos y distinta de la de administración', () => {
  expect(() => validarClaveMotor(claveMotor, claveAdmin)).not.toThrow();
  for (const clave of ['Corta123', `${claveMotor}!`, 'MotorInventado-0123456789abcdefABCDEF']) {
    expect(() => validarClaveMotor(clave, claveAdmin)).toThrow(/al menos 32 letras o números/);
  }
  expect(() => validarClaveMotor(claveMotor, claveMotor)).toThrow(/distinta de la contraseña de administración/);
});

test('la llave para revisar la API de datos es la pública', () => {
  const jwt = (rol: string) => `e30.${Buffer.from(JSON.stringify({ role: rol })).toString('base64url')}.firma`;
  expect(() => validarLlavePublica(llave)).not.toThrow();
  expect(() => validarLlavePublica(jwt('anon'))).not.toThrow();
  expect(() => validarLlavePublica('sb_secret_Inventada')).toThrow(/publishable, no la secret/);
  expect(() => validarLlavePublica(jwt('service_role'))).toThrow(/no la service_role/);
});

test('sin secretos no se conecta a nada y los errores no muestran valores', () => {
  expect(() => leerEntorno({})).toThrow(
    'Faltan secretos en el environment pruebas: FINPERZ_PRUEBAS_DATABASE_URL, FINPERZ_PRUEBAS_MOTOR_CLAVE, FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY. No se conectó a nada.',
  );
  const entorno = { FINPERZ_PRUEBAS_DATABASE_URL: urlValida, FINPERZ_PRUEBAS_MOTOR_CLAVE: claveMotor, FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY: llave };
  expect(leerEntorno(entorno)).toMatchObject({ ref, claveMotor, llave });
  try {
    leerEntorno({ ...entorno, FINPERZ_PRUEBAS_MOTOR_CLAVE: 'Corta!' });
    expect.unreachable();
  } catch (error) {
    expect((error as Error).message).not.toMatch(/Corta|ClaveAdmin|Inventada/);
  }
});

test('el verificador SCRAM coincide con el que guarda Postgres para la misma clave y sal', () => {
  // Calculado por Postgres 17 con «create role ... password 'ClaveInventadaDePrueba'» y leído de pg_authid.
  const dePostgres = 'SCRAM-SHA-256$4096:au3ROA/qTch4HbDiz0Dpvw==$1oNaiA13xn3TVgbk5Ow+ecG88ch2nrIEGKJU3+AdFUQ=:cv5CTrjjpoOZwJSVolqdLBofuPoIg1L+lcJAqbPAVqo=';
  expect(verificadorScram('ClaveInventadaDePrueba', Buffer.from('au3ROA/qTch4HbDiz0Dpvw==', 'base64'))).toBe(dePostgres);
  expect(verificadorScram(claveMotor)).not.toContain(claveMotor);
  expect(verificadorScram(claveMotor)).not.toBe(verificadorScram(claveMotor));
});

test('Postgres acepta el verificador: entra con la clave correcta y rechaza otra', async () => {
  const rol = `prueba_scram_${process.pid}`;
  await conPostgres(async (sql) => {
    await sql.unsafe(`create role ${rol} login noinherit password '${verificadorScram(claveMotor)}'`);
    try {
      const entrar = async (clave: string) => {
        const url = urlPostgresDePrueba();
        url.username = rol;
        url.password = clave;
        const cliente = postgres(url.href, { max: 1, connect_timeout: 3 });
        try {
          return (await cliente<{ usuario: string }[]>`select current_user as usuario`)[0].usuario;
        } finally {
          await cliente.end();
        }
      };
      expect(await entrar(claveMotor)).toBe(rol);
      await expect(entrar(`${claveMotor}x`)).rejects.toMatchObject({ code: '28P01' });
    } finally {
      await sql.unsafe(`drop role ${rol}`);
    }
  });
});

test('frena en una base con FINPERZ y en una vacía solo ve los roles, que son de todo el servidor', async () => {
  await conPostgres(async (sql) => {
    const migrada = await problemasDeBaseNueva(sql);
    expect(migrada).toEqual(expect.arrayContaining([
      'ya existe el esquema finperz_privado', expect.stringMatching(/^el esquema public ya tiene \d+ tablas/),
      expect.stringMatching(/^ya existen \d+ roles finperz_\*$/),
    ]));
    const base = `prueba_vacia_${process.pid}`;
    await sql.unsafe(`create database ${base}`);
    try {
      const url = urlPostgresDePrueba();
      url.pathname = `/${base}`;
      const vacia = postgres(url.href, { max: 1, connect_timeout: 3 });
      try {
        expect(await problemasDeBaseNueva(vacia)).toEqual([expect.stringMatching(/^ya existen \d+ roles finperz_\*$/)]);
      } finally {
        await vacia.end();
      }
    } finally {
      await sql.unsafe(`drop database ${base}`);
    }
  });
});

test('roles: solo finperz_motor con login y ninguno con privilegios administrativos', () => {
  const fila = (rolname: string, cambios: Partial<FilaRol> = {}): FilaRol => ({
    rolname, rolcanlogin: rolname === 'finperz_motor', rolsuper: false, rolbypassrls: false, rolinherit: false, ...cambios,
  });
  const bien = ['finperz_motor', 'finperz_cotizador', 'finperz_aprobador', 'finperz_mcp', 'finperz_lectura_saldos', 'finperz_correos'].map((rol) => fila(rol));
  expect(problemasDeRoles(bien)).toEqual([]);
  expect(problemasDeRoles(bien.filter((f) => f.rolname !== 'finperz_mcp'))).toEqual(['falta el rol finperz_mcp']);
  expect(problemasDeRoles(bien.map((f) => (f.rolname === 'finperz_motor' ? fila('finperz_motor', { rolcanlogin: false }) : f))))
    .toEqual(['finperz_motor: login deshabilitado, se esperaba habilitado']);
  expect(problemasDeRoles([...bien, fila('finperz_correos', { rolcanlogin: true })]))
    .toEqual(['finperz_correos: login habilitado, se esperaba deshabilitado']);
  for (const privilegio of ['rolsuper', 'rolbypassrls', 'rolinherit'] as const) {
    expect(problemasDeRoles(bien.map((f) => (f.rolname === 'finperz_mcp' ? fila('finperz_mcp', { [privilegio]: true }) : f))))
      .toEqual(['finperz_mcp tiene privilegios administrativos o hereda']);
  }
});

test('migraciones: tienen que estar todas las del repo y ninguna más', () => {
  const delRepo = versionesDelRepo();
  expect(delRepo.length).toBeGreaterThan(20);
  expect(delRepo.every((version) => /^\d{14}$/.test(version))).toBe(true);
  expect(problemasDeMigraciones(delRepo, delRepo)).toEqual([]);
  expect(problemasDeMigraciones(delRepo.slice(1), delRepo)).toEqual([`faltan aplicar 1 migraciones del repo (${delRepo[0]})`]);
  expect(problemasDeMigraciones([...delRepo, '20990101000000'], delRepo)).toEqual(['hay 1 migraciones que no están en el repo (20990101000000)']);
});

test('API de datos: 404, 502 o 503 es apagada; cualquier otra respuesta frena', async () => {
  const pedidos: { url: string; apikey: string }[] = [];
  const responder = (codigo: number) => (async (url: string, opciones: RequestInit) => {
    pedidos.push({ url, apikey: (opciones.headers as Record<string, string>).apikey });
    return new Response(null, { status: codigo });
  }) as unknown as typeof fetch;
  for (const codigo of [404, 502, 503]) expect(await problemaApiDatos(ref, llave, responder(codigo))).toBe('');
  expect(pedidos[0]).toEqual({ url: `https://${ref}.supabase.co/rest/v1/`, apikey: llave });
  for (const codigo of [200, 401, 301]) {
    expect(await problemaApiDatos(ref, llave, responder(codigo))).toBe(
      `GET /rest/v1/ responde ${codigo}: la API de datos sigue expuesta. Apagala en Project Settings → Data API.`,
    );
  }
  const sinRed = (async () => { throw new Error(`falló ${llave}`); }) as unknown as typeof fetch;
  expect(await problemaApiDatos(ref, llave, sinRed)).toBe('No se pudo consultar la API de datos del proyecto.');
});

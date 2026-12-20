import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import postgres, { type Sql } from 'postgres';
import { expect, test } from 'vitest';

import { conPostgres, urlPostgresDePrueba } from '../../packages/db/test/postgres.ts';
import {
  conectarPooler, ejecutar, esCuerpoPostgrest, habilitarMotor, leerEntorno, leerEntornoActualizacion, lineasDeMascara, mensajeSeguro,
  opcionesPooler, problemaApiDatos, RUTA_SONDA, problemasDeBaseNueva, problemasDeBasePreparada, problemasDeMigraciones, problemasDeRoles,
  validarClaveMotor, validarLlavePublica, validarRamaMain, validarUrlAdmin, verificadorScram, verificarBase, versionesDelRepo, type FilaRol,
} from './base-pruebas.ts';

// Todos los valores son inventados.
const ref = 'abcdefghijklmnopqrst';
const claveAdmin = 'ClaveAdminInventada123';
const urlValida = `postgresql://postgres.${ref}:${claveAdmin}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`;
const claveMotor = 'MotorInventado0123456789abcdefABCDEF';
const llave = 'sb_publishable_InventadaDePrueba';
// Una contraseña con caracteres que van codificados en la dirección: la cruda y la decodificada son distintas.
const claveCruda = 'ClaveAdmin%40Inventada%2F99';
const claveDecodificada = 'ClaveAdmin@Inventada/99';
const urlCodificada = urlValida.replace(claveAdmin, claveCruda);
const entornoCodificado = {
  FINPERZ_PRUEBAS_DATABASE_URL: urlCodificada, FINPERZ_PRUEBAS_MOTOR_CLAVE: claveMotor, FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY: llave,
};
const script = fileURLToPath(new URL('./base-pruebas.ts', import.meta.url));

const responder = (codigo: number) => (async () => new Response(null, { status: codigo })) as unknown as typeof fetch;
const sinConectar = () => {
  throw new Error('no tenía que conectarse a la base');
};

// Corre la prueba en una transacción que se descarta siempre: los cambios a roles (que son de todo el servidor) no quedan.
// Anota cada consulta que viaja a Postgres.
const descartar = new Error('descartar');
async function enTransaccionDescartada(prueba: (tx: Sql, consultas: string[]) => Promise<void>) {
  const consultas: string[] = [];
  const cliente = postgres(urlPostgresDePrueba().href, {
    max: 1, connect_timeout: 3, onnotice: () => {}, debug: (_conexion, consulta) => { consultas.push(consulta); },
  });
  try {
    await cliente.begin(async (tx) => {
      await prueba(tx as unknown as Sql, consultas);
      throw descartar;
    });
  } catch (error) {
    if (error !== descartar) throw error;
  } finally {
    await cliente.end();
  }
}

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
    [`${urlValida}\n`, /espacios o saltos de línea al principio o al final/],
    [` ${urlValida}`, /espacios o saltos de línea al principio o al final/],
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
  // supabase db push recibe la dirección sin recortar: si sobra un salto de línea, frena acá y no después de revisar.
  expect(() => leerEntorno({ ...entorno, FINPERZ_PRUEBAS_DATABASE_URL: `${urlValida}\n` })).toThrow(/espacios o saltos de línea/);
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
        const antes = await problemasDeBaseNueva(vacia);
        expect(antes).toEqual([expect.stringMatching(/^ya existen \d+ roles finperz_\*$/)]);
        await vacia.begin(async (tx) => {
          // «finperz_» es literal: un rol que solo empieza parecido no cuenta.
          await tx.unsafe(`create role finperzx${process.pid} nologin`);
          expect(await problemasDeBaseNueva(tx as unknown as Sql)).toEqual(antes);
          // Una base sin nada de FINPERZ pero con el historial de migraciones con filas tampoco es nueva.
          await tx.unsafe('create schema supabase_migrations');
          await tx.unsafe('create table supabase_migrations.schema_migrations (version text primary key)');
          await tx.unsafe(`insert into supabase_migrations.schema_migrations values ('20990101000000')`);
          expect(await problemasDeBaseNueva(tx as unknown as Sql)).toEqual([...antes, 'ya hay 1 migraciones aplicadas']);
          throw descartar;
        }).catch((error: unknown) => {
          if (error !== descartar) throw error;
        });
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

test('API de datos: sondea una ruta de tabla; apagada solo con 404/502/503 sin cuerpo de PostgREST', async () => {
  const pedidos: { url: string; apikey: string }[] = [];
  const responder = (codigo: number, cuerpo = '') => (async (url: string, opciones: RequestInit) => {
    pedidos.push({ url, apikey: (opciones.headers as Record<string, string>).apikey });
    return new Response(codigo === 204 ? null : cuerpo, { status: codigo });
  }) as unknown as typeof fetch;
  const pasarela = '{"message":"no Route matched with those values"}';
  const pgrst = '{"code":"PGRST205","details":null,"hint":null,"message":"Could not find the table"}';
  for (const codigo of [404, 502, 503]) expect(await problemaApiDatos(ref, llave, responder(codigo, pasarela))).toBe('');
  // 503 de PostgREST: Data API apagada (sin esquemas expuestos), respuesta real de Supabase.
  expect(await problemaApiDatos(ref, llave, responder(503, '{"code":"PGRST002","details":null,"hint":null,"message":"x"}'))).toBe('');
  expect(pedidos[0]).toEqual({ url: `https://${ref}.supabase.co${RUTA_SONDA}`, apikey: llave });
  expect(pedidos[0].url).not.toMatch(/\/rest\/v1\/$/);
  // Control negativo: un 404 con cuerpo de PostgREST es la API prendida.
  expect(await problemaApiDatos(ref, llave, responder(404, pgrst))).toMatch(/^La API de datos está expuesta: .* 404 desde PostgREST/);
  for (const codigo of [200, 204]) expect(await problemaApiDatos(ref, llave, responder(codigo, '[]'))).toMatch(/está expuesta/);
  expect(await problemaApiDatos(ref, llave, responder(401, '{"code":"42501","message":"permission denied"}'))).toMatch(/está expuesta/);
  // Un 401 de la pasarela (llave de otro proyecto) frena y muestra la evidencia, sin la llave.
  const r401 = await problemaApiDatos(ref, llave, responder(401, `{"message":"Invalid API key ${llave}"}`));
  expect(r401).toMatch(/^No se pudo confirmar que la API de datos esté apagada: la ruta de prueba responde 401 \(/);
  expect(r401).not.toContain(llave);
  expect(r401).toContain('[llave]');
  for (const codigo of [301, 403, 500]) expect(await problemaApiDatos(ref, llave, responder(codigo, 'x'))).toMatch(/No se pudo confirmar/);
  const sinRed = (async () => { throw new Error(`falló ${llave}`); }) as unknown as typeof fetch;
  expect(await problemaApiDatos(ref, llave, sinRed)).toBe('No se pudo consultar la API de datos del proyecto.');
});

test('esCuerpoPostgrest reconoce errores de PostgREST y no los de la pasarela', () => {
  expect(esCuerpoPostgrest('{"code":"PGRST205","message":"x"}')).toBe(true);
  expect(esCuerpoPostgrest('{"code":"42P01","details":null,"hint":null,"message":"x"}')).toBe(true);
  expect(esCuerpoPostgrest('{"message":"no Route matched with those values"}')).toBe(false);
  expect(esCuerpoPostgrest('<html>404</html>')).toBe(false);
  expect(esCuerpoPostgrest('{"code":"abc","message":"x"}')).toBe(false);
});

test('habilitarMotor manda el verificador SCRAM, nunca la clave, y no pisa un finperz_motor que ya tiene login', async () => {
  await enTransaccionDescartada(async (tx, consultas) => {
    await tx.unsafe('alter role finperz_motor nologin password null');
    consultas.length = 0;
    await habilitarMotor(tx, claveMotor);
    const leer = async () => (await tx<{ rolcanlogin: boolean; rolpassword: string }[]>`
      select rolcanlogin, rolpassword from pg_authid where rolname = 'finperz_motor'`)[0];
    const motor = await leer();
    expect(motor.rolcanlogin).toBe(true);
    const [, iteraciones, sal] = /^SCRAM-SHA-256\$(\d+):([^$]+)\$/.exec(motor.rolpassword) ?? [];
    expect(verificadorScram(claveMotor, Buffer.from(sal, 'base64'), Number(iteraciones))).toBe(motor.rolpassword);
    // Lo guardado es exactamente lo que se mandó: con la clave en texto plano, Postgres calcularía otro con su propia sal.
    expect(consultas.filter((consulta) => /alter role/i.test(consulta))).toEqual([
      `alter role finperz_motor with login password '${motor.rolpassword}'`,
    ]);
    expect(consultas.join('\n')).not.toContain(claveMotor);

    consultas.length = 0;
    await expect(habilitarMotor(tx, `${claveMotor}Otra`)).rejects.toThrow('finperz_motor ya tiene login: esta base no es nueva. No se cambió nada.');
    expect(consultas.join('\n')).not.toMatch(/alter role/i);
    expect(await leer()).toEqual(motor);

    await tx.unsafe('alter role finperz_motor rename to finperz_motor_aparte');
    await expect(habilitarMotor(tx, claveMotor)).rejects.toThrow('No existe el rol finperz_motor: las migraciones no se aplicaron.');
  });
});

test('verificarBase revisa en la base los roles y el historial de migraciones', async () => {
  await enTransaccionDescartada(async (tx) => {
    const delRepo = versionesDelRepo();
    await tx.unsafe('create schema if not exists supabase_migrations');
    await tx.unsafe('create table if not exists supabase_migrations.schema_migrations (version text primary key)');
    await tx`delete from supabase_migrations.schema_migrations`;
    await tx`insert into supabase_migrations.schema_migrations ${tx(delRepo.map((version) => ({ version })))}`;
    await tx.unsafe('alter role finperz_motor login');
    // «finperz_» es literal: un rol con login que solo empieza parecido no es de FINPERZ.
    await tx.unsafe(`create role finperzx${process.pid} login`);
    expect(await verificarBase(tx)).toEqual([]);

    await tx.unsafe('alter role finperz_mcp login');
    await tx`delete from supabase_migrations.schema_migrations where version = ${delRepo[0]}`;
    expect(await verificarBase(tx)).toEqual([
      'finperz_mcp: login habilitado, se esperaba deshabilitado', `faltan aplicar 1 migraciones del repo (${delRepo[0]})`,
    ]);
  });
});

test('enmascara la contraseña de administración, cruda y decodificada, antes de cualquier otra salida', async () => {
  expect(lineasDeMascara(validarUrlAdmin(urlCodificada))).toEqual([`::add-mask::${claveDecodificada}`, `::add-mask::${claveCruda}`]);
  expect(lineasDeMascara(validarUrlAdmin(urlValida))).toEqual([`::add-mask::${claveAdmin}`]);

  const correr = async (entorno: Record<string, string>) => {
    const lineas: string[] = [];
    const codigo = await ejecutar('revisar', entorno, { pedir: responder(200), conectar: sinConectar, escribir: (linea) => lineas.push(linea) });
    return { codigo, lineas };
  };
  const errorApi = '::error title=Preparar base de pruebas::API de datos: La API de datos está expuesta: la ruta de prueba responde 200 desde PostgREST (). Apagala en Project Settings → Data API..';
  expect(await correr({ ...entornoCodificado, GITHUB_ACTIONS: 'true' })).toEqual({
    codigo: 1, lineas: [`::add-mask::${claveDecodificada}`, `::add-mask::${claveCruda}`, errorApi],
  });
  // Fuera de GitHub Actions no escribe máscaras, que se verían como texto.
  expect(await correr(entornoCodificado)).toEqual({ codigo: 1, lineas: [errorApi] });
});

test('el error final no muestra ningún secreto, ni la contraseña de administración suelta', async () => {
  const lineas: string[] = [];
  const filtrado = new Error(`falló ${urlCodificada} | ${claveDecodificada} | ${claveCruda} | ${claveMotor} | ${llave}`);
  const codigo = await ejecutar('revisar', entornoCodificado, {
    pedir: responder(404), conectar: () => { throw filtrado; }, escribir: (linea) => lineas.push(linea),
  });
  expect(codigo).toBe(1);
  expect(lineas).toEqual(['✓ API de datos apagada', '::error title=Preparar base de pruebas::falló *** | *** | *** | *** | ***']);

  expect(mensajeSeguro('no es un Error', entornoCodificado)).toBe('Error inesperado.');
  // Con la dirección cargada con un salto de línea al final, igual se tacha.
  expect(mensajeSeguro(filtrado, { ...entornoCodificado, FINPERZ_PRUEBAS_DATABASE_URL: `${urlCodificada}\n` }))
    .toBe('falló *** | *** | *** | *** | ***');
});

test('el script solo, sin secretos o con uno inválido, sale con una línea ::error, código 1 y sin valores', () => {
  // Solo PATH y lo que pide cada caso: ningún secreto del entorno de quien corre las pruebas.
  const correr = (entorno: Record<string, string>) => {
    const env: Record<string, string> = { PATH: process.env.PATH ?? '', ...entorno };
    return spawnSync(process.execPath, [script, 'revisar'], { env: env as NodeJS.ProcessEnv, encoding: 'utf8', timeout: 20_000 });
  };
  const sinSecretos = correr({});
  expect(sinSecretos.status).toBe(1);
  expect(sinSecretos.stdout).toBe(
    '::error title=Preparar base de pruebas::Faltan secretos en el environment pruebas: FINPERZ_PRUEBAS_DATABASE_URL, FINPERZ_PRUEBAS_MOTOR_CLAVE, FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY. No se conectó a nada.\n',
  );
  const motorInvalido = correr({ ...entornoCodificado, FINPERZ_PRUEBAS_MOTOR_CLAVE: claveDecodificada, GITHUB_ACTIONS: 'true' });
  expect(motorInvalido.status).toBe(1);
  expect(motorInvalido.stdout).toBe(
    '::error title=Preparar base de pruebas::FINPERZ_PRUEBAS_MOTOR_CLAVE tiene que tener al menos 32 letras o números, sin símbolos.\n',
  );
});

test('la conexión real de administración exige TLS y no usa consultas preparadas (Session pooler)', async () => {
  expect(opcionesPooler).toMatchObject({ ssl: 'require', prepare: false });
  // postgres no se conecta hasta la primera consulta: acá solo se miran las opciones con las que quedó armada.
  const sql = conectarPooler('postgresql://inventado:inventada@127.0.0.1:9/postgres');
  try {
    expect(sql.options).toMatchObject({ ssl: 'require', prepare: false });
  } finally {
    await sql.end();
  }
});

test('actualización: no pide FINPERZ_PRUEBAS_MOTOR_CLAVE, rechaza otra rama y frena si la API está prendida', async () => {
  const entornoSinMotor = {
    FINPERZ_PRUEBAS_DATABASE_URL: urlCodificada,
    FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY: llave,
  };
  expect(leerEntornoActualizacion(entornoSinMotor)).toMatchObject({ ref, llave });
  expect(() => leerEntornoActualizacion({})).toThrow(
    'Faltan secretos en el environment pruebas: FINPERZ_PRUEBAS_DATABASE_URL, FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY. No se conectó a nada.',
  );

  expect(() => validarRamaMain({ GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main' })).not.toThrow();
  expect(() => validarRamaMain({ GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/f1/144-actualizar-base-pruebas' }))
    .toThrow(/solo se puede correr desde main.*f1\/144-actualizar-base-pruebas/);
  expect(() => validarRamaMain({ GITHUB_ACTIONS: 'true' })).toThrow(/solo se puede correr desde main.*vacía/);

  // Control negativo: en otra rama frena antes de consultar la API de datos y antes de abrir conexión SQL.
  const sinPedir = (async () => { throw new Error('no tenía que llamar a fetch'); }) as unknown as typeof fetch;
  for (const modo of ['revisar-actualizacion', 'verificar'] as const) {
    const lineas: string[] = [];
    const codigo = await ejecutar(
      modo,
      { ...entornoSinMotor, GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/otra-rama' },
      { pedir: sinPedir, conectar: sinConectar, escribir: (linea) => lineas.push(linea) },
    );
    expect(codigo).toBe(1);
    expect(lineas).toEqual([
      '::error title=Actualizar base de pruebas::Este workflow solo se puede correr desde main (rama recibida: refs/heads/otra-rama). No se conectó a nada.',
    ]);
  }

  // Control negativo (Arquitecto t14): con la API de datos prendida (200), ambos modos frenan sin abrir conexión SQL.
  for (const modo of ['revisar-actualizacion', 'verificar'] as const) {
    const lineas: string[] = [];
    const codigo = await ejecutar(
      modo,
      { ...entornoSinMotor, GITHUB_ACTIONS: 'true', GITHUB_REF: 'refs/heads/main' },
      { pedir: responder(200), conectar: sinConectar, escribir: (linea) => lineas.push(linea) },
    );
    expect(codigo).toBe(1);
    expect(lineas).toEqual([
      `::add-mask::${claveDecodificada}`,
      `::add-mask::${claveCruda}`,
      '::error title=Actualizar base de pruebas::API de datos: La API de datos está expuesta: la ruta de prueba responde 200 desde PostgREST (). Apagala en Project Settings → Data API..',
    ]);
  }
});

test('problemasDeBasePreparada y modos de actualización: frenan en base vacía, sin login/clave o verificación fallida', async () => {
  const entornoMain = {
    FINPERZ_PRUEBAS_DATABASE_URL: urlCodificada,
    FINPERZ_PRUEBAS_SUPABASE_PUBLIC_KEY: llave,
    GITHUB_ACTIONS: 'true',
    GITHUB_REF: 'refs/heads/main',
  };
  const sinCerrar = (tx: Sql) => new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === 'end') return async () => {};
      return Reflect.get(target, prop, receiver);
    },
  }) as unknown as Sql;
  const sinPermisoAuthid = (tx: Sql) => new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === 'end') return async () => {};
      return Reflect.get(target, prop, receiver);
    },
    apply(target, thisArg, argArray) {
      const partes = Array.isArray(argArray[0]) ? argArray[0].join(' ') : '';
      if (partes.includes('pg_catalog.pg_authid') && !partes.includes('has_table_privilege')) {
        return Promise.reject(Object.assign(new Error('permission denied for table pg_authid'), { code: '42501' }));
      }
      const resultado = Reflect.apply(target as unknown as (...args: unknown[]) => Promise<Record<string, unknown>[]>, thisArg, argArray);
      if (partes.includes('puedeLeerAuthid')) {
        return resultado.then((filas) => filas.map((fila) => ({ ...fila, puedeLeerAuthid: false })));
      }
      return resultado;
    },
  }) as unknown as Sql;

  await conPostgres(async (sql) => {
    // Control negativo 1 (punta a punta, Arquitecto t8): base vacía → frena con código 1 y ::error antes de migrar.
    const base = `prueba_vacia_act_${process.pid}`;
    await sql.unsafe(`create database ${base}`);
    try {
      const url = urlPostgresDePrueba();
      url.pathname = `/${base}`;
      const vacia = postgres(url.href, { max: 1, connect_timeout: 3 });
      try {
        const problemas = await problemasDeBasePreparada(vacia);
        expect(problemas).toEqual(expect.arrayContaining([
          'no existe el esquema finperz_privado',
          'no hay migraciones aplicadas todavía',
        ]));

        const lineasVacia: string[] = [];
        expect(await ejecutar('revisar-actualizacion', entornoMain, {
          pedir: responder(503), conectar: () => sinCerrar(vacia), escribir: (linea) => lineasVacia.push(linea),
        })).toBe(1);
        expect(lineasVacia.some((l) => l.startsWith('::error title=Actualizar base de pruebas::La base no está preparada y no se tocó. Corré primero «Preparar base de pruebas»:'))).toBe(true);
        expect(lineasVacia.some((l) => l.includes('no existe el esquema finperz_privado'))).toBe(true);
        expect(lineasVacia.some((l) => l.includes('✓ Base ya preparada'))).toBe(false);
      } finally {
        await vacia.end();
      }
    } finally {
      await sql.unsafe(`drop database ${base}`);
    }
  });

  await enTransaccionDescartada(async (tx, consultas) => {
    const delRepo = versionesDelRepo();
    await tx.unsafe('create schema if not exists supabase_migrations');
    await tx.unsafe('create table if not exists supabase_migrations.schema_migrations (version text primary key)');
    await tx`delete from supabase_migrations.schema_migrations`;
    await tx`insert into supabase_migrations.schema_migrations ${tx(delRepo.map((version) => ({ version })))}`;

    // Control negativo 2 (punta a punta): base con migraciones pero finperz_motor sin login → frena con código 1.
    await tx.unsafe('alter role finperz_motor nologin password null');
    expect(await problemasDeBasePreparada(tx)).toEqual(['finperz_motor no tiene login habilitado']);
    const lineasSinLogin: string[] = [];
    expect(await ejecutar('revisar-actualizacion', entornoMain, {
      pedir: responder(503), conectar: () => sinCerrar(tx), escribir: (linea) => lineasSinLogin.push(linea),
    })).toBe(1);
    expect(lineasSinLogin.some((l) => l.startsWith('::error title=Actualizar base de pruebas::La base quedó a medio preparar'))).toBe(true);
    expect(lineasSinLogin.some((l) => l.includes('finperz_motor no tiene login habilitado'))).toBe(true);
    expect(lineasSinLogin.some((l) => l.includes('✓ Base ya preparada'))).toBe(false);

    // Control negativo 3 (Codex #2): finperz_motor con LOGIN pero sin contraseña → frena con código 1 antes de migrar.
    await tx.unsafe('alter role finperz_motor login password null');
    expect(await problemasDeBasePreparada(tx)).toEqual(['finperz_motor no tiene contraseña configurada']);
    const lineasSinClave: string[] = [];
    expect(await ejecutar('revisar-actualizacion', entornoMain, {
      pedir: responder(503), conectar: () => sinCerrar(tx), escribir: (linea) => lineasSinClave.push(linea),
    })).toBe(1);
    expect(lineasSinClave.some((l) => l.includes('finperz_motor no tiene contraseña configurada'))).toBe(true);
    expect(lineasSinClave.some((l) => l.includes('✓ Base ya preparada'))).toBe(false);

    // Control negativo 3b (Codex + Security Reviewer): sin permiso para leer pg_authid,
    // con finperz_motor en LOGIN PASSWORD NULL → frena con código 1 y mensaje claro (no pasa ni recomienda borrar el proyecto).
    const txSinAuthid = sinPermisoAuthid(tx);
    expect(await problemasDeBasePreparada(txSinAuthid)).toEqual([
      'no se pudo verificar si finperz_motor tiene contraseña configurada (sin permiso para leer pg_catalog.pg_authid)',
    ]);
    const lineasSinAuthid: string[] = [];
    expect(await ejecutar('revisar-actualizacion', entornoMain, {
      pedir: responder(503), conectar: () => txSinAuthid, escribir: (linea) => lineasSinAuthid.push(linea),
    })).toBe(1);
    expect(lineasSinAuthid.some((l) => l.startsWith('::error title=Actualizar base de pruebas::No se pudo verificar la contraseña de finperz_motor y la base no se tocó.'))).toBe(true);
    expect(lineasSinAuthid.some((l) => l.includes('sin permiso para leer pg_catalog.pg_authid'))).toBe(true);
    expect(lineasSinAuthid.some((l) => l.includes('Borrá el proyecto de pruebas'))).toBe(false);
    expect(lineasSinAuthid.some((l) => l.includes('✓ Base ya preparada'))).toBe(false);

    // Control negativo 4: sin el rol finperz_motor → frena.
    await tx.unsafe('alter role finperz_motor rename to finperz_motor_ausente');
    expect(await problemasDeBasePreparada(tx)).toEqual(['no existe el rol finperz_motor']);
    await tx.unsafe('alter role finperz_motor_ausente rename to finperz_motor');

    // Caso positivo: base ya preparada con finperz_motor con login y contraseña → pasa, sin exigir base vacía.
    await tx.unsafe(`alter role finperz_motor login password '${verificadorScram(claveMotor)}'`);
    const antes = (await tx<{ rolpassword: string }[]>`select rolpassword from pg_authid where rolname = 'finperz_motor'`)[0].rolpassword;
    expect(await problemasDeBasePreparada(tx)).toEqual([]);

    // Control negativo 5 (Arquitecto t12): usuario distinto de postgres → frena (y sin acceso a pg_authid no falla con 42501).
    await tx.unsafe('set local role authenticated');
    expect(await problemasDeBasePreparada(tx)).toContain('la conexión no es la de administración (postgres)');
    await tx.unsafe('reset role');

    // Ejecutar revisar-actualizacion y verificar con tx simulada no ejecuta ALTER ROLE ni cambia la clave.
    consultas.length = 0;
    const salidaRevisar: string[] = [];
    expect(await ejecutar('revisar-actualizacion', entornoMain, {
      pedir: responder(503), conectar: () => sinCerrar(tx), escribir: (linea) => salidaRevisar.push(linea),
    })).toBe(0);
    expect(salidaRevisar).toEqual([
      `::add-mask::${claveDecodificada}`,
      `::add-mask::${claveCruda}`,
      '✓ API de datos apagada',
      '✓ Base ya preparada con finperz_motor habilitado: se pueden aplicar las migraciones nuevas',
    ]);

    const salidaVerificar: string[] = [];
    expect(await ejecutar('verificar', entornoMain, {
      pedir: responder(503), conectar: () => sinCerrar(tx), escribir: (linea) => salidaVerificar.push(linea),
    })).toBe(0);
    expect(salidaVerificar).toEqual([
      `::add-mask::${claveDecodificada}`,
      `::add-mask::${claveCruda}`,
      '✓ API de datos apagada',
      `✓ Roles en orden y ${delRepo.length} migraciones del repo aplicadas`,
    ]);
    expect(consultas.join('\n')).not.toMatch(/alter role/i);
    const despues = (await tx<{ rolpassword: string }[]>`select rolpassword from pg_authid where rolname = 'finperz_motor'`)[0].rolpassword;
    expect(despues).toBe(antes);

    // Control negativo 6 (Arquitecto t9): verificar frena con código 1 si falta una migración o si un rol está mal.
    await tx`delete from supabase_migrations.schema_migrations where version = ${delRepo[0]}`;
    const salidaFallaMig: string[] = [];
    expect(await ejecutar('verificar', entornoMain, {
      pedir: responder(503), conectar: () => sinCerrar(tx), escribir: (linea) => salidaFallaMig.push(linea),
    })).toBe(1);
    expect(salidaFallaMig.some((l) => l.startsWith('::error title=Actualizar base de pruebas::Verificación:') && l.includes(`faltan aplicar 1 migraciones del repo (${delRepo[0]})`))).toBe(true);
    expect(salidaFallaMig.some((l) => l.includes('✓ Roles en orden'))).toBe(false);
  });
});

test('supabase db push con PGSSLMODE=require rechaza una conexión sin TLS (control negativo de Codex #1)', () => {
  const env: Record<string, string> = { PATH: process.env.PATH ?? '', PGSSLMODE: 'require' };
  const resultado = spawnSync(
    'pnpm',
    ['exec', 'supabase', 'db', 'push', `--remote=${urlPostgresDePrueba().href}`, '--yes', '--skip-vault'],
    {
      env: env as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 30_000,
    },
  );
  expect(resultado.status).not.toBe(0);
  expect(`${resultado.stdout}\n${resultado.stderr}`).toMatch(/ssl|tls/i);
});

test('el workflow actualizar-base-pruebas.yml cumple guardas de rama, entorno, TLS, secretos y pasos', () => {
  const ruta = new URL('../../.github/workflows/actualizar-base-pruebas.yml', import.meta.url);
  const contenido = readFileSync(ruta, 'utf8');
  expect(contenido).toContain('name: Actualizar base de pruebas');
  expect(contenido).toMatch(/^on:\n\s+workflow_dispatch:/m);
  expect(contenido).not.toMatch(/^\s+(push|pull_request|schedule):/m);
  expect(contenido).toMatch(/^permissions:\n\s+contents:\s*read/m);
  expect(contenido).toMatch(/^concurrency:\n\s+group:\s*base-pruebas\n\s+cancel-in-progress:\s*false/m);
  expect(contenido).toContain("if: github.ref == 'refs/heads/main'");
  expect(contenido).toContain('environment: pruebas');
  expect(contenido).toContain('persist-credentials: false');
  // No lee ni pasa la clave del motor ni llama a los modos del preparador ni aplica seeds.
  expect(contenido).not.toContain('FINPERZ_PRUEBAS_MOTOR_CLAVE');
  expect(contenido).not.toMatch(/base-pruebas\.ts\s+(revisar|motor)(\s|$)/);
  expect(contenido).not.toContain('--include-seed');
  // El paso de migración exige TLS del lado del cliente.
  expect(contenido).toMatch(/supabase db push --remote="\$FINPERZ_PRUEBAS_DATABASE_URL" --yes --skip-vault --include-all\n\s+env:\n\s+FINPERZ_PRUEBAS_DATABASE_URL: \$\{\{ secrets\.FINPERZ_PRUEBAS_DATABASE_URL \}\}\n\s+PGSSLMODE: require/);
  // Orden exacto de los 3 pasos críticos.
  const idxRevisar = contenido.indexOf('node ops/pruebas/base-pruebas.ts revisar-actualizacion');
  const idxPush = contenido.indexOf('pnpm exec supabase db push --remote="$FINPERZ_PRUEBAS_DATABASE_URL" --yes --skip-vault --include-all');
  const idxVerificar = contenido.indexOf('node ops/pruebas/base-pruebas.ts verificar');
  expect(idxRevisar).toBeGreaterThan(-1);
  expect(idxPush).toBeGreaterThan(idxRevisar);
  expect(idxVerificar).toBeGreaterThan(idxPush);
  // Todas las acciones uses: fijadas por SHA de 40 caracteres hexadecimales.
  const acciones = [...contenido.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
  expect(acciones.length).toBeGreaterThanOrEqual(2);
  for (const accion of acciones) {
    expect(accion).toMatch(/^[^@]+@[0-9a-f]{40}$/);
  }
});

import { describe, expect, test } from 'vitest';

import { opcionesConexionMotor, validarUrlMotor } from './url-motor';

const ID_VALIDO = 'abcdefghijklmnopqrst';
const ID_OTRO = '1234567890abcdefghij';
const CLAVE_INVENTADA = 'clave_secreta_inventada_987654';
const SUPABASE_VALIDA = `https://${ID_VALIDO}.supabase.co`;
const URL_LOCAL_VALIDA = `postgresql://finperz_motor:${CLAVE_INVENTADA}@127.0.0.1:54322/postgres`;
const URL_DIRECTA_SUPABASE_VALIDA =
  `postgresql://finperz_motor:${CLAVE_INVENTADA}@db.${ID_VALIDO}.supabase.co:5432/postgres`;
const URL_POOLER_VALIDA =
  `postgresql://finperz_motor.${ID_VALIDO}:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`;

function esperarRechazoSinFugas(
  url: string | undefined,
  supabaseUrl?: string,
  patron?: RegExp,
) {
  let error: unknown;
  try {
    validarUrlMotor(url, supabaseUrl);
  } catch (capturado) {
    error = capturado;
  }

  expect(error).toBeInstanceOf(Error);
  const mensaje = (error as Error).message;
  if (patron) {
    expect(mensaje).toMatch(patron);
  }
  expect(mensaje).not.toContain(CLAVE_INVENTADA);
  expect(mensaje).not.toContain(ID_VALIDO);
  expect(mensaje).not.toContain(ID_OTRO);
  expect(mensaje).not.toContain(ID_VALIDO.toUpperCase());
  expect(mensaje).not.toContain(ID_OTRO.toUpperCase());
  expect(mensaje).not.toContain(`finperz_motor.${ID_VALIDO}`);
  expect(mensaje).not.toContain(`finperz_motor.${ID_OTRO}`);
  expect(mensaje).not.toContain(`postgres.${ID_VALIDO}`);
  expect(mensaje).not.toContain('finperz_motorx');
  expect(mensaje).not.toContain(`xfinperz_motor.${ID_VALIDO}`);
  expect(mensaje).not.toContain('aws-0-sa-east-1');
  expect(mensaje).not.toContain('db.ejemplo.com');
  expect(mensaje).not.toContain('ejemplo.com');
  if (url) {
    expect(mensaje).not.toContain(url);
  }
}

describe('validarUrlMotor (sin base de datos)', () => {
  test('acepta conexión directa local con finperz_motor en 127.0.0.1, localhost y ::1 sin FINPERZ_SUPABASE_URL', () => {
    const url = validarUrlMotor(URL_LOCAL_VALIDA);
    expect(url.username).toBe('finperz_motor');
    expect(url.hostname).toBe('127.0.0.1');
    expect(url.port).toBe('54322');

    const local = validarUrlMotor(`postgresql://finperz_motor:${CLAVE_INVENTADA}@localhost:54322/postgres`);
    expect(local.username).toBe('finperz_motor');
    expect(local.hostname).toBe('localhost');

    const ipv6 = validarUrlMotor(`postgresql://finperz_motor:${CLAVE_INVENTADA}@[::1]:54322/postgres`);
    expect(ipv6.username).toBe('finperz_motor');
    expect(ipv6.hostname).toBe('[::1]');
  });

  test('acepta conexión directa contra Supabase db.<id>.supabase.co cuando el id coincide con FINPERZ_SUPABASE_URL (M1)', () => {
    const url = validarUrlMotor(URL_DIRECTA_SUPABASE_VALIDA, SUPABASE_VALIDA);
    expect(url.username).toBe('finperz_motor');
    expect(url.hostname).toBe(`db.${ID_VALIDO}.supabase.co`);
    expect(url.port).toBe('5432');
    expect(url.pathname).toBe('/postgres');
  });

  test('acepta protocolo postgres: en conexión directa', () => {
    const url = validarUrlMotor(`postgres://finperz_motor:${CLAVE_INVENTADA}@127.0.0.1:54322/postgres`);
    expect(url.protocol).toBe('postgres:');
    expect(url.username).toBe('finperz_motor');
  });

  test('acepta Session pooler de Supabase con puerto 5432 y mismo proyecto en FINPERZ_SUPABASE_URL', () => {
    const url = validarUrlMotor(URL_POOLER_VALIDA, SUPABASE_VALIDA);
    expect(url.username).toBe(`finperz_motor.${ID_VALIDO}`);
    expect(url.hostname).toBe('aws-0-sa-east-1.pooler.supabase.com');
    expect(url.port).toBe('5432');
    expect(url.pathname).toBe('/postgres');
  });

  test('rechaza cuando falta FINPERZ_DATABASE_URL', () => {
    esperarRechazoSinFugas(undefined, undefined, /Falta FINPERZ_DATABASE_URL/);
    esperarRechazoSinFugas('', undefined, /Falta FINPERZ_DATABASE_URL/);
  });

  test('rechaza URL mal formada sin exponer la dirección ni la clave', () => {
    esperarRechazoSinFugas(`postgresql://finperz_motor.${ID_VALIDO}:${CLAVE_INVENTADA}@[mal-host`, SUPABASE_VALIDA, /URL válida/);
  });

  test('rechaza protocolos que no sean postgresql: ni postgres:', () => {
    esperarRechazoSinFugas(`https://finperz_motor:${CLAVE_INVENTADA}@127.0.0.1:54322/postgres`, undefined, /protocolo/);
  });

  test('rechaza usuario de administración postgres.<id>', () => {
    esperarRechazoSinFugas(
      `postgresql://postgres.${ID_VALIDO}:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`,
      SUPABASE_VALIDA,
      /finperz_motor/,
    );
  });

  test('rechaza usuario parecido finperz_motorx', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motorx:${CLAVE_INVENTADA}@127.0.0.1:54322/postgres`,
      undefined,
      /finperz_motor/,
    );
  });

  test('rechaza finperz_motor.<id> con id corto', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.abc123:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`,
      'https://abc123.supabase.co',
      /finperz_motor/,
    );
  });

  test('rechaza finperz_motor.<id> con id de 21 caracteres o sufijo extra (B2)', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.${ID_VALIDO}z:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`,
      SUPABASE_VALIDA,
      /finperz_motor/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.${ID_VALIDO}.x:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`,
      SUPABASE_VALIDA,
      /finperz_motor/,
    );
  });

  test('rechaza usuario del pooler con prefijo delante de finperz_motor.<id> (B2)', () => {
    esperarRechazoSinFugas(
      `postgresql://xfinperz_motor.${ID_VALIDO}:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`,
      SUPABASE_VALIDA,
      /finperz_motor/,
    );
  });

  test('rechaza finperz_motor.<id> con mayúsculas en el id', () => {
    const idMayus = 'Abcdefghijklmnopqrst';
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.${idMayus}:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`,
      SUPABASE_VALIDA,
      /finperz_motor/,
    );
  });

  test('rechaza Session pooler con puerto 6543 (Transaction pooler)', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.${ID_VALIDO}:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:6543/postgres`,
      SUPABASE_VALIDA,
      /5432/,
    );
  });

  test('rechaza Session pooler sin puerto explícito', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.${ID_VALIDO}:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com/postgres`,
      SUPABASE_VALIDA,
      /5432/,
    );
  });

  test('rechaza usuario del pooler con host que no es *.pooler.supabase.com', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.${ID_VALIDO}:${CLAVE_INVENTADA}@db.ejemplo.com:5432/postgres`,
      SUPABASE_VALIDA,
      /pooler\.supabase\.com/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.${ID_VALIDO}:${CLAVE_INVENTADA}@pooler.supabase.com:5432/postgres`,
      SUPABASE_VALIDA,
      /pooler\.supabase\.com/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.${ID_VALIDO}:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com.ejemplo.com:5432/postgres`,
      SUPABASE_VALIDA,
      /pooler\.supabase\.com/,
    );
  });

  test('rechaza Session pooler con base distinta de /postgres', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.${ID_VALIDO}:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:5432/otra`,
      SUPABASE_VALIDA,
      /\/postgres/,
    );
  });

  test('rechaza un <id> distinto del de FINPERZ_SUPABASE_URL', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor.${ID_VALIDO}:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`,
      `https://${ID_OTRO}.supabase.co`,
      /no coincide/,
    );
  });

  test('rechaza usuario del pooler sin FINPERZ_SUPABASE_URL', () => {
    esperarRechazoSinFugas(URL_POOLER_VALIDA, undefined, /Falta FINPERZ_SUPABASE_URL/);
    esperarRechazoSinFugas(URL_POOLER_VALIDA, '', /Falta FINPERZ_SUPABASE_URL/);
  });

  test('rechaza FINPERZ_SUPABASE_URL con protocolo http, puerto, ruta, query, fragmento o dominio distinto', () => {
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `http://${ID_VALIDO}.supabase.co`, /no coincide/);
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `https://${ID_VALIDO}.supabase.co:8443`, /no coincide/);
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `https://${ID_VALIDO}.supabase.co/auth`, /no coincide/);
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `https://${ID_VALIDO}.supabase.co?x=1`, /no coincide/);
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `https://${ID_VALIDO}.supabase.co?`, /no coincide/);
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `https://${ID_VALIDO}.supabase.co#sec`, /no coincide/);
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `https://${ID_VALIDO}.supabase.co#`, /no coincide/);
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `https://${ID_VALIDO}.ejemplo.com`, /no coincide/);
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `https://u:p@${ID_VALIDO}.supabase.co`, /no coincide/);
  });

  test('rechaza directa contra Supabase cuando el id no coincide o falta FINPERZ_SUPABASE_URL (M1)', () => {
    esperarRechazoSinFugas(URL_DIRECTA_SUPABASE_VALIDA, `https://${ID_OTRO}.supabase.co`, /no coincide/);
    esperarRechazoSinFugas(URL_DIRECTA_SUPABASE_VALIDA, undefined, /Falta FINPERZ_SUPABASE_URL/);
  });

  test('rechaza finperz_motor pelado contra el pooler u otro host de Supabase, o sin puerto 5432 / base /postgres (M1)', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@aws-0-sa-east-1.pooler.supabase.com:5432/postgres`,
      SUPABASE_VALIDA,
      /db\.<id>\.supabase\.co/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@otro.${ID_VALIDO}.supabase.co:5432/postgres`,
      SUPABASE_VALIDA,
      /db\.<id>\.supabase\.co/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@db.${ID_VALIDO}.supabase.co:6543/postgres`,
      SUPABASE_VALIDA,
      /5432/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@db.${ID_VALIDO}.supabase.co:5432/otra`,
      SUPABASE_VALIDA,
      /\/postgres/,
    );
  });

  test('rechaza variantes del host directo que intentan evadir M1 o TLS: mayúsculas, punto final, %2E y hosts no locales (B3)', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@DB.${ID_OTRO.toUpperCase()}.SUPABASE.CO:5432/postgres`,
      SUPABASE_VALIDA,
      /db\.<id>\.supabase\.co/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@db.${ID_OTRO}.supabase.co.:5432/postgres`,
      SUPABASE_VALIDA,
      /db\.<id>\.supabase\.co/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@db.${ID_OTRO}.supabase%2Eco:5432/postgres`,
      SUPABASE_VALIDA,
      /db\.<id>\.supabase\.co/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@db.${ID_VALIDO}.supabase.co.:5432/postgres`,
      SUPABASE_VALIDA,
      /db\.<id>\.supabase\.co/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@db.ejemplo.com:5432/postgres`,
      SUPABASE_VALIDA,
      /db\.<id>\.supabase\.co/,
    );
  });

  test('rechaza prefijo o sufijo en las puntas del host directo db.<id>.supabase.co', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@xdb.${ID_VALIDO}.supabase.co:5432/postgres`,
      SUPABASE_VALIDA,
      /db\.<id>\.supabase\.co/,
    );
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@db.${ID_VALIDO}.supabase.co.ejemplo.com:5432/postgres`,
      SUPABASE_VALIDA,
      /db\.<id>\.supabase\.co/,
    );
  });

  test('rechaza cualquier dirección con parámetros (?sslmode=...) o fragmento (#...)', () => {
    esperarRechazoSinFugas(
      `postgresql://finperz_motor:${CLAVE_INVENTADA}@127.0.0.1:54322/postgres?sslmode=require`,
      undefined,
      /parámetros/,
    );
    esperarRechazoSinFugas(
      `${URL_POOLER_VALIDA}?sslmode=require`,
      SUPABASE_VALIDA,
      /parámetros/,
    );
    esperarRechazoSinFugas(
      `${URL_POOLER_VALIDA}?`,
      SUPABASE_VALIDA,
      /parámetros/,
    );
    esperarRechazoSinFugas(
      `${URL_POOLER_VALIDA}#seccion`,
      SUPABASE_VALIDA,
      /parámetros/,
    );
    esperarRechazoSinFugas(
      `${URL_POOLER_VALIDA}#`,
      SUPABASE_VALIDA,
      /parámetros/,
    );
  });
});

describe('opcionesConexionMotor · TLS (sin base de datos)', () => {
  test('exige TLS (ssl: require) para hosts de Supabase (pooler y directa)', () => {
    const pooler = opcionesConexionMotor(URL_POOLER_VALIDA, SUPABASE_VALIDA);
    expect(pooler.href).toBe(URL_POOLER_VALIDA);
    expect(pooler.opciones.ssl).toBe('require');

    const directa = opcionesConexionMotor(URL_DIRECTA_SUPABASE_VALIDA, SUPABASE_VALIDA);
    expect(directa.href).toBe(URL_DIRECTA_SUPABASE_VALIDA);
    expect(directa.opciones.ssl).toBe('require');
  });

  test('no activa TLS en conexiones locales (127.0.0.1, localhost y ::1)', () => {
    const localIp = opcionesConexionMotor(URL_LOCAL_VALIDA);
    expect(localIp.opciones.ssl).toBeUndefined();

    const localHost = opcionesConexionMotor(`postgresql://finperz_motor:${CLAVE_INVENTADA}@localhost:54322/postgres`);
    expect(localHost.opciones.ssl).toBeUndefined();

    const localIpv6 = opcionesConexionMotor(`postgresql://finperz_motor:${CLAVE_INVENTADA}@[::1]:54322/postgres`);
    expect(localIpv6.opciones.ssl).toBeUndefined();
  });
});

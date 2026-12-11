import { describe, expect, test } from 'vitest';

import { validarUrlMotor } from './url-motor';

const ID_VALIDO = 'abcdefghijklmnopqrst';
const ID_OTRO = '1234567890abcdefghij';
const CLAVE_INVENTADA = 'clave_secreta_inventada_987654';
const SUPABASE_VALIDA = `https://${ID_VALIDO}.supabase.co`;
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
  expect(mensaje).not.toContain(`finperz_motor.${ID_VALIDO}`);
  expect(mensaje).not.toContain(`finperz_motor.${ID_OTRO}`);
  expect(mensaje).not.toContain(`postgres.${ID_VALIDO}`);
  expect(mensaje).not.toContain('finperz_motorx');
  if (url) {
    expect(mensaje).not.toContain(url);
  }
}

describe('validarUrlMotor (sin base de datos)', () => {
  test('acepta conexión directa local con finperz_motor', () => {
    const url = validarUrlMotor(`postgresql://finperz_motor:${CLAVE_INVENTADA}@127.0.0.1:54322/postgres`);
    expect(url.username).toBe('finperz_motor');
    expect(url.hostname).toBe('127.0.0.1');
    expect(url.port).toBe('54322');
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

  test('rechaza FINPERZ_SUPABASE_URL con protocolo http o ruta extra', () => {
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `http://${ID_VALIDO}.supabase.co`, /no coincide/);
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `https://${ID_VALIDO}.supabase.co/auth`, /no coincide/);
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
  });
});

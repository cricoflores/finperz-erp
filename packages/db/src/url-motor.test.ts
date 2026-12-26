import { describe, expect, test, vi } from 'vitest';

import { comoUsuario } from './index';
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
const URL_TRANSACTION_POOLER_VALIDA = URL_POOLER_VALIDA.replace(':5432/', ':6543/');

function esperarRechazoSinFugas(
  url: string | undefined,
  supabaseUrl?: string,
  patron?: RegExp,
  puerto?: string,
) {
  let error: unknown;
  try {
    validarUrlMotor(url, supabaseUrl, puerto);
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

  test('acepta Transaction pooler de Supabase con puerto 6543 y mismo proyecto (#451)', () => {
    const url = validarUrlMotor(URL_TRANSACTION_POOLER_VALIDA, SUPABASE_VALIDA);
    expect(url.username).toBe(`finperz_motor.${ID_VALIDO}`);
    expect(url.port).toBe('6543');
  });

  test('rechaza el Transaction pooler con parámetros, otra base u otro proyecto, y el pooler con otros puertos (#451)', () => {
    esperarRechazoSinFugas(`${URL_TRANSACTION_POOLER_VALIDA}?pgbouncer=true`, SUPABASE_VALIDA, /parámetros/);
    esperarRechazoSinFugas(URL_TRANSACTION_POOLER_VALIDA.replace(':6543/postgres', ':6543/otra'), SUPABASE_VALIDA, /\/postgres/);
    esperarRechazoSinFugas(URL_TRANSACTION_POOLER_VALIDA, `https://${ID_OTRO}.supabase.co`, /no coincide/);
    esperarRechazoSinFugas(URL_TRANSACTION_POOLER_VALIDA, undefined, /Falta FINPERZ_SUPABASE_URL/);
    for (const puerto of ['5433', '6544', '54322', '443']) {
      esperarRechazoSinFugas(URL_POOLER_VALIDA.replace(':5432/', `:${puerto}/`), SUPABASE_VALIDA, /5432 .*6543/);
    }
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

describe('opcionesConexionMotor · tope y liberación de conexiones (#451, sin base de datos)', () => {
  const remotas = { max: 3, idle_timeout: 10, connect_timeout: 10, max_lifetime: 300, ssl: 'require' };

  test('en local quedan las opciones de siempre', () => {
    expect(opcionesConexionMotor(URL_LOCAL_VALIDA).opciones).toStrictEqual({ max: 10, connect_timeout: 3 });
  });

  test('en Supabase abre pocas conexiones y las suelta, por pooler de sesión y directa', () => {
    expect(opcionesConexionMotor(URL_POOLER_VALIDA, SUPABASE_VALIDA).opciones).toStrictEqual(remotas);
    expect(opcionesConexionMotor(URL_DIRECTA_SUPABASE_VALIDA, SUPABASE_VALIDA).opciones).toStrictEqual(remotas);
  });

  test('en el Transaction pooler además desactiva las sentencias preparadas', () => {
    const { href, opciones } = opcionesConexionMotor(URL_TRANSACTION_POOLER_VALIDA, SUPABASE_VALIDA);
    expect(href).toBe(URL_TRANSACTION_POOLER_VALIDA);
    expect(opciones).toStrictEqual({ ...remotas, prepare: false });
  });
});

describe('FINPERZ_DATABASE_PUERTO (#451, sin base de datos)', () => {
  const conPuerto = (url: string, puerto?: string) => opcionesConexionMotor(url, SUPABASE_VALIDA, puerto);

  test('ausente o vacía usa el puerto de la URL', () => {
    for (const url of [URL_POOLER_VALIDA, URL_TRANSACTION_POOLER_VALIDA, URL_DIRECTA_SUPABASE_VALIDA]) {
      expect(conPuerto(url, undefined)).toStrictEqual(conPuerto(url));
      expect(conPuerto(url, '')).toStrictEqual(conPuerto(url));
      expect(conPuerto(url).href).toBe(url);
    }
  });

  test('en el pooler reemplaza solo el puerto, y prepare: false sigue al puerto final', () => {
    const aTransaccion = conPuerto(URL_POOLER_VALIDA, '6543');
    expect(aTransaccion.href).toBe(URL_TRANSACTION_POOLER_VALIDA);
    expect(aTransaccion.opciones.prepare, 'Pasar a 6543 desactiva las sentencias preparadas.').toBe(false);

    const aSesion = conPuerto(URL_TRANSACTION_POOLER_VALIDA, '5432');
    expect(aSesion.href).toBe(URL_POOLER_VALIDA);
    expect(aSesion.opciones).not.toHaveProperty('prepare');

    expect(conPuerto(URL_POOLER_VALIDA.replace(':5432/', '/'), '6543')).toStrictEqual(aTransaccion);
  });

  test('rechaza cualquier otro valor sin mostrar la URL ni la clave', () => {
    for (const puerto of ['5433', '06543', ' 6543', '6543/otra', CLAVE_INVENTADA]) {
      for (const url of [URL_POOLER_VALIDA, URL_DIRECTA_SUPABASE_VALIDA, URL_LOCAL_VALIDA]) {
        esperarRechazoSinFugas(url, SUPABASE_VALIDA, /^FINPERZ_DATABASE_PUERTO solo admite 5432 o 6543\.$/, puerto);
      }
    }
  });

  test('con host directo rechaza 6543 y deja 5432 como está', () => {
    esperarRechazoSinFugas(URL_DIRECTA_SUPABASE_VALIDA, SUPABASE_VALIDA, /directa .*5432/, '6543');
    expect(conPuerto(URL_DIRECTA_SUPABASE_VALIDA, '5432').href).toBe(URL_DIRECTA_SUPABASE_VALIDA);
  });

  test('no relaja la validación de host ni de proyecto', () => {
    esperarRechazoSinFugas(URL_POOLER_VALIDA.replace('pooler.supabase.com', 'ejemplo.com'), SUPABASE_VALIDA, /pooler\.supabase\.com/, '6543');
    esperarRechazoSinFugas(URL_POOLER_VALIDA, `https://${ID_OTRO}.supabase.co`, /no coincide/, '6543');
  });

  test('en local se ignora', () => {
    expect(opcionesConexionMotor(URL_LOCAL_VALIDA, undefined, '6543')).toStrictEqual(opcionesConexionMotor(URL_LOCAL_VALIDA));
  });

  test('el motor lee la variable del entorno antes de abrir la conexión', () => {
    vi.stubEnv('FINPERZ_DATABASE_URL', URL_LOCAL_VALIDA);
    vi.stubEnv('FINPERZ_DATABASE_PUERTO', '1234');
    try {
      expect(() => comoUsuario({ id: ID_VALIDO, contexto: { actor_tipo: 'persona', canal: 'app' } }, async () => null))
        .toThrow('FINPERZ_DATABASE_PUERTO solo admite 5432 o 6543.');
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

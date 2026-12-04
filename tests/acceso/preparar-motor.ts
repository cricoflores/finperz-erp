import postgres from 'postgres';

// Habilita el rol del motor con una contraseña temporal para las pruebas del navegador.
// La clave sale de playwright.config.ts, que también se la pasa al servidor de la app.
function urlDePrueba() {
  const url = new URL(process.env.FINPERZ_TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres');
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.search) {
    throw new Error('Las pruebas de acceso requieren un Postgres de prueba en la dirección local de loopback.');
  }
  return url;
}

export default async function preparar() {
  const clave = process.env.FINPERZ_TEST_MOTOR_CLAVE;
  if (!clave || !/^[0-9a-f]{48}$/.test(clave)) throw new Error('Falta la clave temporal del motor.');
  const bd = postgres(urlDePrueba().href, { max: 1, connect_timeout: 3 });
  try {
    const [rol] = await bd<{ rolcanlogin: boolean }[]>`select rolcanlogin from pg_roles where rolname = 'finperz_motor'`;
    if (!rol || rol.rolcanlogin) throw new Error('Usá una instancia de prueba sin credenciales de motor provisionadas.');
    await bd.unsafe(`alter role finperz_motor login password '${clave}'`);
  } finally {
    await bd.end();
  }
  return async () => {
    const cierre = postgres(urlDePrueba().href, { max: 1, connect_timeout: 3 });
    try {
      await cierre`alter role finperz_motor nologin password null`;
    } finally {
      await cierre.end();
    }
  };
}

function origenLocal(variable: string, predeterminado: string) {
  const url = new URL(process.env[variable] ?? predeterminado);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) {
    throw new Error('Las pruebas de acceso requieren Auth y Mailpit locales.');
  }
  return url.origin;
}

export const authLocal = origenLocal('FINPERZ_TEST_SUPABASE_URL', 'http://127.0.0.1:54321');
export const mailpitLocal = origenLocal('FINPERZ_TEST_MAIL_URL', 'http://127.0.0.1:54324');
export const clavePublica = process.env.FINPERZ_TEST_SUPABASE_PUBLIC_KEY ?? '';
if (!clavePublica) throw new Error('Configurá FINPERZ_TEST_SUPABASE_PUBLIC_KEY con la clave publicable de Supabase local.');

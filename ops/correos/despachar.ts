// Despachador de la cola de correos (R0-A). El motor nunca manda correos: la base deja cada pedido en
// finperz_privado.correos_salientes en la misma transacción que la invitación (G3), y este programa los
// envía con un rol mínimo (finperz_correos), sin la llave maestra (G5).
//
// Uso: node ops/correos/despachar.ts
//   FINPERZ_CORREOS_DATABASE_URL  conexión con el rol finperz_correos (solo ejecuta las tres funciones de la cola)
//   FINPERZ_SUPABASE_URL           URL de Supabase Auth
//   FINPERZ_SUPABASE_PUBLIC_KEY    llave pública del proyecto (nunca la secreta)
// Dónde corre en producción queda sin decidir: hoy se prueba en localhost con Mailpit.
import { createClient } from '@supabase/supabase-js';
import postgres from 'postgres';

export type Envio = (destinatario: string) => Promise<void>;
export const variablesDelDespachador = ['FINPERZ_CORREOS_DATABASE_URL', 'FINPERZ_SUPABASE_URL', 'FINPERZ_SUPABASE_PUBLIC_KEY'] as const;

export function esLlavePublica(clave: string) {
  if (clave.startsWith('sb_publishable_')) return true;
  if (clave.startsWith('sb_secret_')) return false;
  const [, contenido] = clave.split('.');
  try {
    return JSON.parse(Buffer.from(contenido ?? '', 'base64url').toString('utf8')).role === 'anon';
  } catch {
    return false;
  }
}

// La invitación llega como un enlace de acceso de Supabase Auth: el mismo pedido sirve si el correo
// ya tiene usuario o no, así que ni el remitente ni el destinatario saben si estaba registrado.
export function envioPorAuth(url: string, clavePublica: string): Envio {
  if (!esLlavePublica(clavePublica)) throw new Error('El despachador usa solo la llave pública de Supabase.');
  const auth = createClient(url, clavePublica, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  }).auth;
  return async (destinatario) => {
    const { error } = await auth.signInWithOtp({ email: destinatario });
    if (error) throw new Error(`Auth no envió el correo (${error.code ?? error.status ?? 'sin código'}).`);
  };
}

export async function despacharCorreos(opciones: { baseUrl: string; enviar: Envio; limite?: number }) {
  const sql = postgres(opciones.baseUrl, { max: 1, onnotice: () => undefined, connect_timeout: 10 });
  const resultado = { enviados: 0, fallidos: 0 };
  try {
    const lote = await sql<{ id: string; tipo: string; destinatario: string }[]>`
      select id::text, tipo, destinatario from public.tomar_correos_salientes(${opciones.limite ?? 20})`;
    // Cada envío pasa fuera de cualquier transacción: si falla, el correo vuelve a la cola.
    for (const correo of lote) {
      try {
        await opciones.enviar(correo.destinatario);
        await sql`select public.marcar_correo_enviado(${correo.id}::bigint)`;
        resultado.enviados += 1;
      } catch (error) {
        await sql`select public.registrar_error_correo(${correo.id}::bigint, ${(error as Error).message})`;
        resultado.fallidos += 1;
      }
    }
    return resultado;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const faltan = variablesDelDespachador.filter((nombre) => !process.env[nombre]?.trim());
  if (faltan.length) {
    console.log(`::notice title=Correos inactivos::Faltan ${faltan.join(', ')}. No se conectó a ninguna base.`);
  } else {
    const { enviados, fallidos } = await despacharCorreos({
      baseUrl: process.env.FINPERZ_CORREOS_DATABASE_URL!,
      enviar: envioPorAuth(process.env.FINPERZ_SUPABASE_URL!, process.env.FINPERZ_SUPABASE_PUBLIC_KEY!),
    });
    console.log(`Correos enviados: ${enviados}. Con error, vuelven a la cola: ${fallidos}.`);
    if (fallidos) process.exitCode = 1;
  }
}

import { Kysely, sql, type Transaction } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import postgres from 'postgres';

export interface Modelo {
  sujetos: { id: string; nombre: string; tipo: string; cuit: string };
  libros: { id: string; sujeto_id: string; nombre: string; moneda_base: string; fecha_arranque: Date };
  cuentas: {
    id: string; libro_id: string; padre_id: string | null; codigo: string; nombre: string; tipo: string;
    moneda: string | null; activa: boolean; imputable: boolean;
  };
  cotizaciones: {
    id: string; sujeto_id: string; moneda_origen: string; moneda_destino: string; tipo: string; fecha: Date;
    fuente: string; origen: 'automatica' | 'manual'; valor_millonesimas: string; registrada_en: Date;
  };
  condiciones_fiscales: { sujeto_id: string; condicion: string; categoria: string | null; desde: Date; hasta: Date | null };
  membresias: { sujeto_id: string; usuario_id: string; rol: string; permisos: string[] };
  invitaciones: { id: string; sujeto_id: string; correo: string; aceptada_por: string | null };
}

let conexion: Kysely<Modelo> | undefined;

export async function comoUsuario<T>(usuarioId: string, operacion: (tx: Transaction<Modelo>) => Promise<T>) {
  if (!conexion) {
    const valor = process.env.FINPERZ_DATABASE_URL;
    if (!valor) throw new Error('Falta FINPERZ_DATABASE_URL.');
    const url = new URL(valor);
    if (!['postgresql:', 'postgres:'].includes(url.protocol) || url.username !== 'finperz_motor' || url.search) {
      throw new Error('FINPERZ_DATABASE_URL requiere el rol finperz_motor y una URL sin parámetros.');
    }
    conexion = new Kysely<Modelo>({
      dialect: new PostgresJSDialect({ postgres: postgres(url.href, { max: 10, connect_timeout: 3 }) }),
    });
  }

  return conexion.transaction().execute(async (tx) => {
    await sql`set local role authenticated`.execute(tx);
    const identidad = JSON.stringify({ sub: usuarioId, role: 'authenticated', aal: 'aal2' });
    await sql`select set_config('request.jwt.claims', ${identidad}, true)`.execute(tx);
    return operacion(tx);
  });
}

export async function cerrarConexion() {
  const activa = conexion;
  conexion = undefined;
  await activa?.destroy();
}

export { sql } from 'kysely';

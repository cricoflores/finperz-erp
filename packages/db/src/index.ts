import { Kysely, sql, type Transaction } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import postgres from 'postgres';

export type ContextoActor = Readonly<{
  actor_tipo: 'persona' | 'ia' | 'proceso';
  canal: 'app' | 'api' | 'mcp' | 'tarea_programada';
}>;

export interface Modelo {
  sujetos: { id: string; nombre: string; tipo: string; cuit: string };
  libros: { id: string; sujeto_id: string; nombre: string; moneda_base: string; fecha_arranque: Date };
  periodos: {
    id: string; libro_id: string; mes: Date; estado: 'listo_para_cerrar' | 'cerrado';
    resultado_control: 'ok' | 'advertencia'; preparado_por: string; preparado_en: Date;
    preparado_actor_tipo: ContextoActor['actor_tipo']; preparado_canal: ContextoActor['canal'];
    aprobado_por: string | null; nombre_aprobador: string | null; aprobado_en: Date | null; motivo_diferencia: string | null;
  };
  cuentas: {
    id: string; libro_id: string; padre_id: string | null; codigo: string; nombre: string; tipo: string;
    naturaleza: 'deudora' | 'acreedora'; moneda: string | null; activa: boolean; imputable: boolean;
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

async function conIdentidad<T>(
  usuarioId: string,
  rol: 'authenticated' | 'finperz_cotizador' | 'finperz_aprobador',
  operacion: (tx: Transaction<Modelo>) => Promise<T>,
  contexto?: ContextoActor,
) {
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
    await sql`set local role ${sql.id(rol)}`.execute(tx);
    const identidad = JSON.stringify({
      sub: usuarioId, role: 'authenticated', aal: 'aal2', actor_tipo: contexto?.actor_tipo, canal: contexto?.canal,
    });
    await sql`select set_config('request.jwt.claims', ${identidad}, true)`.execute(tx);
    return operacion(tx);
  });
}

export function comoUsuario<T>(usuarioId: string, operacion: (tx: Transaction<Modelo>) => Promise<T>, contexto?: ContextoActor) {
  return conIdentidad(usuarioId, 'authenticated', operacion, contexto);
}

export function guardarCotizacionAutomatica(
  usuarioId: string,
  clave: string,
  pedido: { sujeto_id: string; fecha: string; tipo: string },
  dato: { fuente: string; valorMillonesimas: bigint },
) {
  return conIdentidad(usuarioId, 'finperz_cotizador', async (tx) => {
    const resultado = await sql<{ id: string }>`
      select public.guardar_cotizacion_automatica(
        ${clave}::uuid, ${pedido.sujeto_id}::uuid, ${pedido.fecha}::date,
        ${pedido.tipo}, ${dato.fuente}, ${dato.valorMillonesimas.toString()}
      ) as id
    `.execute(tx);
    return resultado.rows[0].id;
  });
}

export type CierreAprobado = { id: string; estado: 'cerrado'; aprobado_por: string; nombre_aprobador: string };

export function guardarAprobacionDeCierre(
  usuarioId: string, clave: string, periodoId: string, motivo: string | null, contexto: ContextoActor,
) {
  return conIdentidad(usuarioId, 'finperz_aprobador', async (tx) => {
    const resultado = await sql<{ cierre: CierreAprobado }>`
      select public.aprobar_cierre(${clave}::uuid, ${periodoId}::uuid, ${motivo}) as cierre
    `.execute(tx);
    return resultado.rows[0].cierre;
  }, contexto);
}

export async function cerrarConexion() {
  const activa = conexion;
  conexion = undefined;
  await activa?.destroy();
}

export { sql } from 'kysely';

import { Kysely, sql, type Transaction } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import postgres from 'postgres';

export type ContextoActor = Readonly<{
  actor_tipo: 'persona' | 'ia' | 'proceso';
  canal: 'app' | 'api' | 'mcp' | 'tarea_programada';
  credencial_id?: string;
}>;
type Identidad = Readonly<{ id: string; contexto: ContextoActor }>;

export interface Modelo {
  sujetos: {
    id: string; nombre: string; tipo: string; cuit: string | null; contribuyente_id: string | null;
  };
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
    es_base: boolean; nombre_original: string | null; subcuentas: 'rubro' | 'opcional' | 'no' | null;
    tipo_cuenta: string | null;
  };
  cotizaciones: {
    id: string; sujeto_id: string; moneda_origen: string; moneda_destino: string; tipo: string; fecha: Date;
    fuente: string; origen: 'automatica' | 'manual'; valor_millonesimas: string; registrada_en: Date;
  };
  condiciones_fiscales: { contribuyente_id: string; condicion: string; categoria: string | null; desde: Date; hasta: Date | null };
  membresias: { sujeto_id: string; usuario_id: string; rol: string; permisos: string[] };
  invitaciones: { id: string; sujeto_id: string; correo: string; aceptada_por: string | null };
}

let conexion: Kysely<Modelo> | undefined;

async function conRol<T>(
  rol: 'authenticated' | 'finperz_cotizador' | 'finperz_aprobador' | 'finperz_mcp',
  operacion: (tx: Transaction<Modelo>) => Promise<T>,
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
    return operacion(tx);
  });
}

function conIdentidad<T>(
  usuario: Identidad,
  rol: 'authenticated' | 'finperz_cotizador' | 'finperz_aprobador',
  operacion: (tx: Transaction<Modelo>) => Promise<T>,
) {
  return conRol(rol, async (tx) => {
    const { actor_tipo, canal, credencial_id } = usuario.contexto;
    const identidad = JSON.stringify({ sub: usuario.id, role: 'authenticated', aal: 'aal2', actor_tipo, canal, credencial_id });
    await sql`select set_config('request.jwt.claims', ${identidad}, true)`.execute(tx);
    return operacion(tx);
  });
}

export function comoUsuario<T>(usuario: Identidad, operacion: (tx: Transaction<Modelo>) => Promise<T>) {
  return conIdentidad(usuario, 'authenticated', operacion);
}

export function guardarCotizacionAutomatica(
  usuario: Identidad,
  clave: string,
  pedido: { sujeto_id: string; fecha: string; tipo: string },
  dato: { fuente: string; valorMillonesimas: bigint },
) {
  return conIdentidad(usuario, 'finperz_cotizador', async (tx) => {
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
  usuario: Identidad, clave: string, periodoId: string, motivo: string | null,
) {
  return conIdentidad(usuario, 'finperz_aprobador', async (tx) => {
    const resultado = await sql<{ cierre: CierreAprobado }>`
      select public.aprobar_cierre(${clave}::uuid, ${periodoId}::uuid, ${motivo}) as cierre
    `.execute(tx);
    return resultado.rows[0].cierre;
  });
}

export type CredencialAsistente = { id: string; nombre: string; sujeto_id: string; creada_en: string; vence_en: string };

export function guardarCredencialAsistente(
  usuario: Identidad, clave: string, sujetoId: string, nombre: string, dias: number, hash: string,
) {
  return conIdentidad(usuario, 'finperz_aprobador', async (tx) => {
    const resultado = await sql<{ respuesta: CredencialAsistente; repetido: boolean }>`
      select * from public.crear_credencial_mcp(${clave}::uuid, ${sujetoId}::uuid, ${nombre}, ${dias}, ${hash})
    `.execute(tx);
    return resultado.rows[0];
  });
}

export function canjearHashAsistente(hash: string) {
  return conRol('finperz_mcp', async (tx) => {
    const resultado = await sql<{ usuario_id: string; sujeto_id: string; credencial_id: string }>`
      select * from public.canjear_credencial_mcp(${hash})
    `.execute(tx);
    return resultado.rows[0];
  });
}

export async function cerrarConexion() {
  const activa = conexion;
  conexion = undefined;
  await activa?.destroy();
}

export { sql } from 'kysely';

import { Kysely, sql, type Transaction } from 'kysely';
import { PostgresJSDialect } from 'kysely-postgres-js';
import postgres from 'postgres';

import { opcionesConexionMotor } from './url-motor';

export { opcionesConexionMotor, validarUrlMotor, type OpcionesConexionMotor } from './url-motor';

export type ContextoActor = Readonly<{
  actor_tipo: 'persona' | 'ia' | 'proceso';
  canal: 'app' | 'api' | 'mcp' | 'tarea_programada';
  credencial_id?: string;
  agente_id?: string;
  /** Cuándo se verificó el segundo factor de esta sesión, en segundos (epoch). */
  segundo_factor_en?: number;
}>;
type Identidad = Readonly<{ id: string; contexto: ContextoActor }>;

export interface Modelo {
  sujetos: {
    id: string; nombre: string; tipo: string; cuit: string | null; contribuyente_id: string | null;
  };
  libros: { id: string; sujeto_id: string; nombre: string; moneda_base: string; fecha_arranque: Date; sin_inscripcion_previa: boolean };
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
    es_minima: boolean; tipo_cuenta: string | null; rol: string | null;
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

function obtenerConexion() {
  if (!conexion) {
    const { href, opciones } = opcionesConexionMotor(
      process.env.FINPERZ_DATABASE_URL,
      process.env.FINPERZ_SUPABASE_URL,
      process.env.FINPERZ_DATABASE_PUERTO,
    );
    conexion = new Kysely<Modelo>({
      dialect: new PostgresJSDialect({ postgres: postgres(href, opciones) }),
    });
  }
  return conexion;
}

async function conRol<T>(
  rol: 'authenticated' | 'finperz_cotizador' | 'finperz_aprobador' | 'finperz_mcp',
  operacion: (tx: Transaction<Modelo>) => Promise<T>,
) {
  return obtenerConexion().transaction().execute(async (tx) => {
    await sql`select set_config('role', ${rol}, true)`.execute(tx);
    return operacion(tx);
  });
}

function conIdentidad<T>(
  usuario: Identidad,
  rol: 'authenticated' | 'finperz_cotizador' | 'finperz_aprobador',
  operacion: (tx: Transaction<Modelo>) => Promise<T>,
) {
  const { actor_tipo, canal, credencial_id, agente_id, segundo_factor_en } = usuario.contexto;
  const identidad = JSON.stringify({
    sub: usuario.id, role: 'authenticated', aal: 'aal2', actor_tipo, canal, credencial_id, agente_id, segundo_factor_en,
  });
  return obtenerConexion().transaction().execute(async (tx) => {
    await sql`select set_config('role', ${rol}, true), set_config('request.jwt.claims', ${identidad}, true)`.execute(tx);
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

export type CredencialAsistente = {
  id: string; nombre: string; sujeto_id: string; agente_id: string; creada_en: string; vence_en: string;
};

export function guardarCredencialAsistente(
  usuario: Identidad, clave: string, sujetoId: string, nombre: string, dias: number, hash: string, agenteId: string | null,
) {
  return conIdentidad(usuario, 'finperz_aprobador', async (tx) => {
    const resultado = await sql<{ respuesta: CredencialAsistente; repetido: boolean }>`
      select * from public.crear_credencial_mcp(
        ${clave}::uuid, ${sujetoId}::uuid, ${nombre}, ${dias}, ${hash}, ${agenteId}::uuid
      )
    `.execute(tx);
    return resultado.rows[0];
  });
}

/** Gestiones que exigen segundo factor y solo puede escribir el rol aprobador (G v4). */
export function guardarGestionAgente(
  usuario: Identidad,
  gestion:
    | { operacion: 'otorgar_permiso_agente'; clave: string; agente_id: string; libro_id: string; tarea: string }
    | { operacion: 'revocar_permiso_agente'; clave: string; permiso_id: string }
    | { operacion: 'revertir_resumen_ventas_fudo'; clave: string; asiento_id: string; fecha: string; motivo: string | null },
) {
  return conIdentidad(usuario, 'finperz_aprobador', async (tx) => {
    const consulta = gestion.operacion === 'otorgar_permiso_agente'
      ? sql<{ respuesta: Record<string, unknown> }>`select public.otorgar_permiso_agente(
          ${gestion.clave}::uuid, ${gestion.agente_id}::uuid, ${gestion.libro_id}::uuid, ${gestion.tarea}) as respuesta`
      : gestion.operacion === 'revocar_permiso_agente'
        ? sql<{ respuesta: Record<string, unknown> }>`select public.revocar_permiso_agente(
            ${gestion.clave}::uuid, ${gestion.permiso_id}::uuid) as respuesta`
        : sql<{ respuesta: Record<string, unknown> }>`select public.revertir_resumen_ventas_fudo(
            ${gestion.clave}::uuid, ${gestion.asiento_id}::uuid, ${gestion.fecha}::date, ${gestion.motivo}) as respuesta`;
    const resultado = await consulta.execute(tx);
    return resultado.rows[0].respuesta;
  });
}

export function canjearHashAsistente(hash: string) {
  return conRol('finperz_mcp', async (tx) => {
    const resultado = await sql<{ usuario_id: string; sujeto_id: string; credencial_id: string; agente_id: string }>`
      select * from public.canjear_credencial_mcp(${hash})
    `.execute(tx);
    return resultado.rows[0];
  });
}

/** Contadores de límites del servidor MCP: viven en la base y solo los toca el rol del canje. */
export const limitesMcpDb = {
  origenBloqueado: (origen: string) => conRol('finperz_mcp', async (tx) => {
    const r = await sql<{ segundos: number }>`select public.mcp_origen_bloqueado(${origen}) as segundos`.execute(tx);
    return r.rows[0].segundos;
  }),
  registrarFallo: (origen: string, maximo: number, ventanaSegundos: number, bloqueoSegundos: number) =>
    conRol('finperz_mcp', async (tx) => {
      const r = await sql<{ segundos: number }>`
        select public.mcp_registrar_fallo(${origen}, ${maximo}, ${ventanaSegundos}, ${bloqueoSegundos}) as segundos
      `.execute(tx);
      return r.rows[0].segundos;
    }),
  motivoCredencial: (hash: string) => conRol('finperz_mcp', async (tx) => {
    const r = await sql<{ motivo: string }>`select public.motivo_credencial_mcp(${hash}) as motivo`.execute(tx);
    return r.rows[0].motivo;
  }),
  contarPedido: (agenteId: string, sujetoId: string, maximoAgente: number, maximoSujeto: number) =>
    conRol('finperz_mcp', async (tx) => {
      const r = await sql<{ segundos: number }>`
        select public.mcp_contar_pedido(${agenteId}::uuid, ${sujetoId}::uuid, ${maximoAgente}, ${maximoSujeto}) as segundos
      `.execute(tx);
      return r.rows[0].segundos;
    }),
  iniciarPedido: (agenteId: string, maximo: number) => conRol('finperz_mcp', async (tx) => {
    const r = await sql<{ id: string | null }>`select public.mcp_iniciar_pedido(${agenteId}::uuid, ${maximo}) as id`.execute(tx);
    return r.rows[0].id;
  }),
  terminarPedido: (id: string) => conRol('finperz_mcp', async (tx) => {
    await sql`select public.mcp_terminar_pedido(${id}::uuid)`.execute(tx);
  }),
};

export async function cerrarConexion() {
  const activa = conexion;
  conexion = undefined;
  await activa?.destroy();
}

export { sql } from 'kysely';

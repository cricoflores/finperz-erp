import { createHash } from 'node:crypto';
import { canjearHashAsistente, limitesMcpDb } from '@finperz/db';

import type { ActorOperacion } from './auth';
import { ErrorOperacion } from './errores';
import { esCredencialAsistente } from './formato-credencial';
import { LIMITES_MCP } from './limites';
import { registrarEventoMcp } from './registro';

export { LIMITES_MCP } from './limites';
export { registrarEventoMcp } from './registro';

export type ActorMcp = ActorOperacion & { readonly sujetoId: string; readonly agenteId: string };

const credencialNoValida = 'La credencial del asistente no es válida.';

function huella(token: string) {
  return createHash('sha256').update(token).digest('hex');
}

export async function canjearCredencialAsistente(token: string | undefined): Promise<ActorMcp> {
  if (!esCredencialAsistente(token)) {
    throw new ErrorOperacion('sin_sesion', 'Necesitás una credencial del asistente de IA.');
  }
  // Inexistente, vencida, revocada o de un agente dado de baja: misma respuesta (G v4, criterio 13).
  const sesion = await canjearHashAsistente(huella(token));
  if (!sesion) throw new ErrorOperacion('sin_sesion', credencialNoValida);
  return Object.freeze({
    id: sesion.usuario_id,
    sujetoId: sesion.sujeto_id,
    agenteId: sesion.agente_id,
    contexto: Object.freeze({
      actor_tipo: 'ia', canal: 'mcp', credencial_id: sesion.credencial_id, agente_id: sesion.agente_id,
    }),
    async confirmarSegundoFactor() {
      throw new ErrorOperacion('prohibido', 'Solo una persona puede confirmar con segundo factor.');
    },
  });
}

function demasiadas(segundos: number, mensaje: string) {
  return new ErrorOperacion('demasiadas_solicitudes', mensaje, segundos);
}

/**
 * Atiende un pedido MCP con los límites de la ficha G v4: L4 antes del canje; L1 y L2 después de
 * identificar al agente. Los contadores viven en la base, así sirven con varias copias del servidor.
 */
export async function atenderPedidoMcp<T>(
  token: string | undefined, origen: string, ejecutar: (actor: ActorMcp) => Promise<T>,
): Promise<T> {
  const bloqueado = await limitesMcpDb.origenBloqueado(origen);
  if (bloqueado > 0) {
    registrarEventoMcp({ evento: 'origen_bloqueado', estado: 429 });
    throw demasiadas(bloqueado, 'Demasiados intentos con credenciales no válidas. Probá más tarde.');
  }

  let actor: ActorMcp;
  try {
    actor = await canjearCredencialAsistente(token);
  } catch (error) {
    if (token !== undefined && error instanceof ErrorOperacion && error.codigo === 'sin_sesion') {
      const motivo = esCredencialAsistente(token) ? await limitesMcpDb.motivoCredencial(huella(token)) : 'formato';
      await limitesMcpDb.registrarFallo(origen, LIMITES_MCP.credencialesInvalidasPorOrigen,
        LIMITES_MCP.ventanaInvalidasSegundos, LIMITES_MCP.bloqueoOrigenSegundos);
      registrarEventoMcp({ evento: 'credencial_invalida', motivo, estado: 401 });
    }
    throw error;
  }

  const espera = await limitesMcpDb.contarPedido(actor.agenteId, actor.sujetoId,
    LIMITES_MCP.pedidosPorMinutoAgente, LIMITES_MCP.pedidosPorMinutoNegocio);
  if (espera > 0) {
    registrarEventoMcp({
      evento: 'demasiadas_solicitudes', motivo: 'por_minuto', estado: 429, agente_id: actor.agenteId, sujeto_id: actor.sujetoId,
    });
    throw demasiadas(espera, 'Demasiados pedidos en este minuto. Esperá y reintentá.');
  }
  const turno = await limitesMcpDb.iniciarPedido(actor.agenteId, LIMITES_MCP.pedidosSimultaneosAgente);
  if (!turno) {
    registrarEventoMcp({
      evento: 'demasiadas_solicitudes', motivo: 'simultaneos', estado: 429, agente_id: actor.agenteId, sujeto_id: actor.sujetoId,
    });
    throw demasiadas(1, 'El agente ya tiene pedidos en curso. Esperá a que terminen.');
  }
  try {
    return await ejecutar(actor);
  } finally {
    await limitesMcpDb.terminarPedido(turno);
  }
}

/** L3: lee el cuerpo hasta el tope; si lo pasa, corta sin leer el resto. */
export async function leerCuerpoLimitado(
  request: Request, maximo = LIMITES_MCP.cuerpoBytes,
): Promise<Uint8Array<ArrayBuffer>> {
  const largo = request.headers.get('content-length');
  if (largo !== null && /^\d+$/.test(largo) && BigInt(largo) > BigInt(maximo)) throw cuerpoGrande();
  const partes: Uint8Array[] = [];
  let total = 0;
  if (request.body) {
    const lector = request.body.getReader();
    for (;;) {
      const { done, value } = await lector.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximo) {
        await lector.cancel();
        throw cuerpoGrande();
      }
      partes.push(value);
    }
  }
  const cuerpo = new Uint8Array(total);
  let posicion = 0;
  for (const parte of partes) {
    cuerpo.set(parte, posicion);
    posicion += parte.byteLength;
  }
  return cuerpo;
}

function cuerpoGrande() {
  registrarEventoMcp({ evento: 'demasiado_grande', motivo: 'cuerpo', estado: 413 });
  return new ErrorOperacion('demasiado_grande', `El pedido supera el máximo de ${LIMITES_MCP.cuerpoBytes / 1_000_000} MB.`);
}

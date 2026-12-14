import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { ErrorOperacion } from '@finperz/motor';
import { atenderPedidoMcp, leerCuerpoLimitado, LIMITES_MCP, registrarEventoMcp, type ActorMcp } from '@finperz/motor/mcp';
import { z } from 'zod';

import { herramientasMcp, operacionMcp } from '../../operaciones';
import { detalleError, encabezadosError, tokenBearer } from '../v1/respuesta';

export const runtime = 'nodejs';

function crearServidor(actor: ActorMcp) {
  const servidor = new McpServer({ name: 'finperz', version: '1.0.0' });
  for (const nombre of Object.keys(herramientasMcp) as (keyof typeof herramientasMcp)[]) {
    const operacion = operacionMcp(nombre);
    const esquema = nombre === 'aprobar_cierre'
      ? z.strictObject({ periodo_id: z.uuid(), motivo_diferencia: z.string().optional() })
      : operacion.esquema;
    servidor.registerTool(nombre, {
      description: herramientasMcp[nombre],
      inputSchema: z.strictObject({
        sujeto_id: z.uuid().optional(),
        datos: esquema,
        ...(operacion.escritura ? { clave_idempotencia: z.uuid() } : {}),
      }),
      annotations: { readOnlyHint: !operacion.escritura, idempotentHint: operacion.escritura },
    }, async (entrada) => {
      try {
        const { sujeto_id, datos, clave_idempotencia } = entrada as {
          sujeto_id?: string; datos: unknown; clave_idempotencia?: string;
        };
        if (sujeto_id !== undefined && sujeto_id !== actor.sujetoId) {
          throw new ErrorOperacion('no_encontrado', 'No se encontró el sujeto.');
        }
        const resultado = await operacion.ejecutar(actor, datos, clave_idempotencia);
        const json = JSON.stringify(resultado && !Array.isArray(resultado) && typeof resultado === 'object'
          ? resultado : { resultado });
        return { content: [{ type: 'text', text: json }], structuredContent: JSON.parse(json) };
      } catch (error) {
        const detalle = detalleError(error);
        // Registro interno del rechazo: sin la credencial ni el contenido del pedido.
        registrarEventoMcp({
          evento: 'rechazo_herramienta', estado: detalle.estado, herramienta: nombre,
          agente_id: actor.agenteId, sujeto_id: actor.sujetoId,
        });
        return { isError: true, content: [{ type: 'text', text: detalle.error }], structuredContent: detalle };
      }
    });
  }
  return servidor;
}

// Origen para L4: la IP que informa Vercel en x-real-ip (la plataforma la pisa; el cliente no la elige).
// https://vercel.com/docs/headers/request-headers
function origenDelPedido(request: Request) {
  return request.headers.get('x-real-ip')?.trim() || 'desconocido';
}

async function responderMcp(request: Request, ejecutar: (actor: ActorMcp, pedido: Request) => Promise<Response>) {
  try {
    const origen = request.headers.get('origin');
    if (origen !== null && origen !== new URL(request.url).origin) {
      throw new ErrorOperacion('prohibido', 'El origen de la solicitud MCP no es válido.');
    }
    // L3 antes de canjear: un cuerpo de más corta sin leer el resto.
    const pedido = request.method === 'POST'
      ? new Request(request.url, { method: 'POST', headers: request.headers, body: await leerCuerpoLimitado(request) })
      : request;
    return await atenderPedidoMcp(tokenBearer(request), origenDelPedido(request), (actor) => ejecutar(actor, pedido));
  } catch (error) {
    const detalle = detalleError(error);
    return Response.json({ error: detalle.error }, {
      status: detalle.estado,
      headers: {
        'cache-control': 'no-store', ...(detalle.estado === 401 ? { 'www-authenticate': 'Bearer' } : {}),
        ...encabezadosError(error),
      },
    });
  }
}

export function POST(request: Request) {
  return responderMcp(request, async (actor, pedido) => {
    const servidor = crearServidor(actor);
    // L3: el cuerpo ya se leyó con el tope de la ficha; el SDK usa el mismo (su valor propio es 4 MiB).
    const transporte = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: LIMITES_MCP.cuerpoBytes,
    });
    try {
      await servidor.connect(transporte);
      const respuesta = await transporte.handleRequest(pedido);
      respuesta.headers.set('cache-control', 'no-store');
      return respuesta;
    } finally {
      await servidor.close();
    }
  });
}

export function GET(request: Request) {
  return responderMcp(request, async () => new Response(null, { status: 405, headers: { allow: 'POST' } }));
}

export const DELETE = GET;

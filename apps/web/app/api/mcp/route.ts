import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { ErrorOperacion } from '@finperz/motor';
import { canjearCredencialAsistente, type ActorMcp } from '@finperz/motor/mcp';
import { z } from 'zod';

import { herramientasMcp, operacionMcp } from '../../operaciones';
import { detalleError, tokenBearer } from '../v1/respuesta';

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
        return { isError: true, content: [{ type: 'text', text: detalle.error }], structuredContent: detalle };
      }
    });
  }
  return servidor;
}

async function responderMcp(request: Request, ejecutar: (actor: ActorMcp) => Promise<Response>) {
  try {
    const origen = request.headers.get('origin');
    if (origen !== null && origen !== new URL(request.url).origin) {
      throw new ErrorOperacion('prohibido', 'El origen de la solicitud MCP no es válido.');
    }
    return await ejecutar(await canjearCredencialAsistente(tokenBearer(request)));
  } catch (error) {
    const detalle = detalleError(error);
    return Response.json({ error: detalle.error }, {
      status: detalle.estado,
      headers: { 'cache-control': 'no-store', ...(detalle.estado === 401 ? { 'www-authenticate': 'Bearer' } : {}) },
    });
  }
}

export function POST(request: Request) {
  return responderMcp(request, async (actor) => {
    const servidor = crearServidor(actor);
    const transporte = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true,
    });
    try {
      await servidor.connect(transporte);
      const respuesta = await transporte.handleRequest(request);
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

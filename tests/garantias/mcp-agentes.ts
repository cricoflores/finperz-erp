// Ayudantes de las pruebas de R1-G (#91): servidor MCP local, pedidos crudos y archivos Fudo inventados.
import { randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import ExcelJS from 'exceljs';
import { expect } from 'vitest';

import { DELETE as mcpDelete, GET as mcpGet, POST as mcpPost } from '../../apps/web/app/api/mcp/route';
import { conPostgres, type TransaccionPrueba } from '../../packages/db/test/postgres';
import { LIMITES_MCP } from '../../packages/motor/src';

/** Levanta el route handler de /api/mcp en 127.0.0.1 con el método y los encabezados del pedido. */
export async function servidorMcp() {
  let url = '';
  const servidor = createServer(async (request, response) => {
    try {
      const fragmentos: Uint8Array[] = [];
      for await (const fragmento of request) fragmentos.push(fragmento);
      const metodo = request.method ?? 'GET';
      const pedido = new Request(url, {
        method: metodo,
        headers: request.headers as HeadersInit,
        body: metodo === 'POST' ? Buffer.concat(fragmentos) : undefined,
      });
      const res = await (metodo === 'POST' ? mcpPost(pedido) : metodo === 'DELETE' ? mcpDelete(pedido) : mcpGet(pedido));
      response.writeHead(res.status, Object.fromEntries(res.headers));
      response.end(Buffer.from(await res.arrayBuffer()));
    } catch {
      response.writeHead(500).end();
    }
  });
  servidor.listen(0, '127.0.0.1');
  await once(servidor, 'listening');
  url = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/api/mcp`;
  return {
    url,
    cerrar: () => new Promise<void>((resolve, reject) => {
      if (!servidor.listening) return resolve();
      servidor.closeAllConnections();
      servidor.close((error) => error ? reject(error) : resolve());
    }),
  };
}

/** Un origen inventado por pedido (Vercel lo informa en x-real-ip): así L4 no mezcla pruebas. */
export function origenInventado() {
  return `198.51.100.${randomInt(1, 255)}-${randomUUID()}`;
}

export type RespuestaMcp = {
  estado: number; reintentar: string | null; autenticar: string | null; texto: string;
  cuerpo: { error?: string; result?: { structuredContent?: Record<string, unknown>; isError?: boolean; tools?: unknown[] } } | null;
};

export async function pedidoMcp(
  url: string, token: string, metodo: string, parametros: object, origen = origenInventado(),
): Promise<RespuestaMcp> {
  const respuesta = await fetch(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`, 'content-type': 'application/json',
      accept: 'application/json, text/event-stream', 'x-real-ip': origen,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: metodo, params: parametros }),
  });
  const texto = await respuesta.text();
  const cuerpo = ((): RespuestaMcp['cuerpo'] => {
    try { return JSON.parse(texto); } catch { return null; }
  })();
  return {
    estado: respuesta.status, reintentar: respuesta.headers.get('retry-after'),
    autenticar: respuesta.headers.get('www-authenticate'), texto, cuerpo,
  };
}

/** Llama una herramienta: devuelve structuredContent (con estado y error si la herramienta rechaza). */
export async function herramienta(
  url: string, token: string, nombre: string, datos: object, opciones: { clave?: string; sujeto?: string; origen?: string } = {},
) {
  const r = await pedidoMcp(url, token, 'tools/call', {
    name: nombre,
    arguments: { datos, clave_idempotencia: opciones.clave ?? randomUUID(), ...(opciones.sujeto ? { sujeto_id: opciones.sujeto } : {}) },
  }, opciones.origen);
  if (r.estado !== 200) return { estado: r.estado, error: r.cuerpo?.error };
  const resultado = r.cuerpo?.result;
  if (!resultado?.structuredContent) return { estado: 400, error: JSON.stringify(resultado ?? r.texto) };
  return resultado.structuredContent;
}

type Hojas = Record<string, (string | number)[][]>;

export async function archivoFudo(formato: string, nombre_archivo: string, hojas: Hojas) {
  const wb = new ExcelJS.Workbook();
  for (const [nombre, filas] of Object.entries(hojas)) {
    const hoja = wb.addWorksheet(nombre);
    for (const fila of filas) hoja.addRow([...fila]);
  }
  return { formato, nombre_archivo, contenido_base64: Buffer.from(await wb.xlsx.writeBuffer()).toString('base64') };
}

export async function cambiarFuncion(tx: TransaccionPrueba, firma: string, anterior: string, nuevo: string) {
  const [{ definicion }] = await tx<{ definicion: string }[]>`select pg_get_functiondef(${firma}::regprocedure) as definicion`;
  expect(definicion.split(anterior), firma).toHaveLength(2);
  await tx.unsafe(definicion.replace(anterior, nuevo));
}

/** Claims de una persona con el rol que usa el motor para las gestiones con segundo factor. */
export async function comoAprobadorSQL(tx: TransaccionPrueba, usuarioId: string, contexto: Record<string, string>) {
  await tx`set local role finperz_aprobador`;
  await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: usuarioId, role: 'authenticated', aal: 'aal2', ...contexto })}, true)`;
}

type Limite = keyof typeof LIMITES_MCP;

/** Cambia un límite solo durante `probar` (control negativo en el proceso de la prueba). */
export async function conLimite<T>(cambios: Partial<Record<Limite, number>>, probar: () => Promise<T>) {
  const anteriores = { ...LIMITES_MCP };
  Object.assign(LIMITES_MCP, cambios);
  try {
    return await probar();
  } finally {
    Object.assign(LIMITES_MCP, anteriores);
  }
}

export const RECHAZO_RESUELTO = /promise resolved .* instead of rejecting/;

/** Espera a que `cantidad` sesiones queden bloqueadas por la transacción `pid`. */
export async function esperarBloqueo(pid: number, cantidad = 1) {
  await conPostgres(async (bd) => {
    await expect.poll(async () => {
      const [{ esperando }] = await bd<{ esperando: number }[]>`
        select count(*)::int as esperando from pg_stat_activity a where ${pid} = any(pg_blocking_pids(a.pid))`;
      return esperando;
    }, { timeout: 10_000, message: 'El pedido del agente tiene que esperar el bloqueo de la otra transacción.' }).toBe(cantidad);
  });
}

/** Abre una transacción, corre `antes`, avisa su pid y la mantiene abierta hasta `soltar`. */
export function transaccionRetenida(antes: (tx: TransaccionPrueba) => Promise<unknown>) {
  let soltar!: () => void;
  const liberada = new Promise<void>((resolve) => { soltar = resolve; });
  let avisar!: (pid: number) => void;
  let fallar!: (e: unknown) => void;
  const lista = new Promise<number>((resolve, reject) => { avisar = resolve; fallar = reject; });
  const fin = conPostgres((bd) => bd.begin(async (tx) => {
    const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
    await antes(tx);
    avisar(pid);
    await liberada;
  })).catch((e: unknown) => { fallar(e); throw e; });
  return { lista, soltar, fin };
}

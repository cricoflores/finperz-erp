import { listarAsientos, registrarAsiento } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const query = new URL(request.url).searchParams;
    const filtros: Record<string, string> = {};
    for (const campo of ['desde', 'hasta', 'cuenta_id', 'origen', 'texto'] as const) {
      const valor = query.get(campo);
      if (valor !== null && valor.trim() !== '') filtros[campo] = valor;
    }
    return listarAsientos(actor, (await params).id, Object.keys(filtros).length > 0 ? filtros : undefined);
  });
}

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => registrarAsiento(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }), 201);
}

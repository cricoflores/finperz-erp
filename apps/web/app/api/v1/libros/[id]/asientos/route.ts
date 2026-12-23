import { listarAsientos, registrarAsiento } from '@finperz/motor';

import { clave, datos, responder } from '../../../respuesta';

type Contexto = { params: Promise<{ id: string }> };

export function GET(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => {
    const query = new URL(request.url).searchParams;
    const filtros: Record<string, unknown> = {};
    for (const campo of ['desde', 'hasta', 'cuenta_id', 'origen', 'texto', 'sucursal_id', 'turno_id'] as const) {
      const valor = query.get(campo);
      if (valor !== null && valor.trim() !== '') filtros[campo] = valor;
    }
    const comun = query.get('comun_confirmado');
    if (comun !== null && comun.trim() !== '') {
      filtros.comun_confirmado = comun.trim() === 'true' ? true : comun.trim() === 'false' ? false : comun;
    }
    return listarAsientos(actor, (await params).id, Object.keys(filtros).length > 0 ? filtros : undefined);
  });
}

export function POST(request: Request, { params }: Contexto) {
  return responder(request, async (actor) => registrarAsiento(actor, clave(request), {
    ...await datos(request), libro_id: (await params).id,
  }), 201);
}

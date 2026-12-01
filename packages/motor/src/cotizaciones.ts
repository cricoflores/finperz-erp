import { tasaValida } from './dinero';

export const tipoCotizacionPredeterminado = 'BNA vendedor';

export interface FuenteCotizaciones {
  consultar(
    pedido: { tipo: string; fecha: string },
    signal: AbortSignal,
  ): Promise<{ fuente: string; valorMillonesimas: bigint } | null>;
}

export async function consultarFuente(
  fuente: FuenteCotizaciones | undefined,
  pedido: { tipo: string; fecha: string },
) {
  if (!fuente) return null;

  const corte = new AbortController();
  let reloj: ReturnType<typeof setTimeout> | undefined;
  try {
    const limite = new Promise<null>((resolver) => {
      reloj = setTimeout(() => {
        resolver(null);
        corte.abort();
      }, 3000);
    });
    const resultado = await Promise.race([fuente.consultar(pedido, corte.signal), limite]);
    const nombre = resultado?.fuente?.trim();
    if (!nombre || nombre.length > 120 || nombre.toLowerCase() === 'manual' || !tasaValida(resultado?.valorMillonesimas)) {
      return null;
    }
    return { fuente: nombre, valorMillonesimas: resultado.valorMillonesimas };
  } catch {
    return null;
  } finally {
    clearTimeout(reloj);
  }
}

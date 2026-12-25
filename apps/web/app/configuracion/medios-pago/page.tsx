import { redirect } from 'next/navigation';

export default async function PaginaMediosPagoVieja({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const params = new URLSearchParams();
  for (const [clave, valor] of Object.entries(await searchParams)) {
    if (Array.isArray(valor)) valor.forEach((item) => params.append(clave, item));
    else if (valor !== undefined) params.append(clave, valor);
  }
  const consulta = params.toString();
  redirect(`/configuracion/fudo${consulta ? `?${consulta}` : ''}`);
}

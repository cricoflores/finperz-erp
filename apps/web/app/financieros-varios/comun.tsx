import { consultarPermiso, ErrorOperacion, esErrorObjetoFaltanteDb, type ActorOperacion } from '@finperz/motor';
import Link from 'next/link';

/** Solo 42P01/42883/22023: falta una migración o el comando todavía no conoce un valor. Nunca tapa permisos, conexión ni red. */
export function faltaActualizar(error: unknown): boolean {
  if (esErrorObjetoFaltanteDb(error)) return true;
  let actual = error;
  for (let nivel = 0; nivel <= 4 && typeof actual === 'object' && actual !== null; nivel += 1) {
    const { code, cause } = actual as { code?: unknown; cause?: unknown };
    if (code === '22023') return true;
    actual = cause;
  }
  return false;
}

export async function puedeConfirmar(persona: ActorOperacion, sujetoId: string) {
  try { await consultarPermiso(persona, sujetoId, 'confirmar_propuestas'); return true; }
  catch (error) { if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false; throw error; }
}

export function AvisoVarios({ titulo, texto, libro }: { titulo: string; texto: string; libro?: string }) {
  const volver = `/financieros-varios${libro ? `?${new URLSearchParams({ libro })}` : ''}`;
  return (
    <section className="tarjeta terceros-vacio">
      <h1>{titulo}</h1>
      <p>{texto}</p>
      <Link className="boton boton--secundario boton--chico" href={volver}>Volver a Movimientos financieros varios</Link>
    </section>
  );
}

import { contarPropuestasPendientes, type ActorOperacion } from '@finperz/motor';
import Link from 'next/link';

export async function EnlaceBandeja({ persona, libroId }: { persona: ActorOperacion; libroId: string }) {
  const pendientes = await contarPropuestasPendientes(persona, libroId);
  return (
    <Link className="boton boton--secundario" href={`/bandeja?libro=${encodeURIComponent(libroId)}`}>
      Bandeja ({pendientes})
    </Link>
  );
}

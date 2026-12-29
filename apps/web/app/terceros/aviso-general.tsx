import type { CuentaGeneralTerceros } from '@finperz/motor';
import Link from 'next/link';

import { sinRepartir, textos, type Rol } from './textos';

/** El mismo aviso en la lista y en el alta: mientras haya saldo sin repartir, el motor no deja crear fichas. */
export function AvisoCuentaGeneral({ rol, libro, cuenta }: { rol: Rol; libro: string; cuenta: CuentaGeneralTerceros | null }) {
  const general = sinRepartir(rol, cuenta);
  if (!general) return null;
  const t = textos[rol];
  return (
    <div className="aviso" role="note">
      <p>
        Hay {general.importe} en la cuenta general{general.contrario ? '' : ` de ${t.plural}`} (<code>{general.codigo}</code>) sin repartir por persona.{' '}
        {general.contrario ? 'No' : 'Ese monto no'} suma en «{t.total}». Para cargar {t.plural}, primero hay que repartirlo entre ellos.
      </p>
      <Link className="enlace terceros-enlace" href={`/mayor?${new URLSearchParams({ libro, cuenta: general.id })}`}>Ver la cuenta en el Libro mayor</Link>
    </div>
  );
}

import { TAMANO_PAGINA, type Pagina } from '@finperz/motor';
import Link from 'next/link';

/** «Mostrando 1–50 de 123». Sin filas no hay rango que mostrar. */
export function RangoVisible({ total, pagina }: Pagina) {
  if (total === 0) return null;
  const desde = (pagina - 1) * TAMANO_PAGINA + 1;
  return <p className="ayuda paginacion-rango">Mostrando {desde}–{Math.min(total, pagina * TAMANO_PAGINA)} de {total}</p>;
}

function Paso({ destino, children }: { destino: string | null; children: string }) {
  const clase = 'boton boton--secundario';
  return destino
    ? <Link className={clase} href={destino}>{children}</Link>
    : <button type="button" className={clase} disabled>{children}</button>;
}

/** Anterior y Siguiente. La página vive en la URL y enlace() conserva los filtros de cada pantalla. */
export function Paginacion({ pagina, total_paginas, enlace }: Pagina & { enlace: (pagina: number) => string }) {
  if (total_paginas <= 1) return null;
  return (
    <nav aria-label="Paginación" className="acciones paginacion">
      <Paso destino={pagina > 1 ? enlace(pagina - 1) : null}>Anterior</Paso>
      <span>Página {pagina} de {total_paginas}</span>
      <Paso destino={pagina < total_paginas ? enlace(pagina + 1) : null}>Siguiente</Paso>
    </nav>
  );
}

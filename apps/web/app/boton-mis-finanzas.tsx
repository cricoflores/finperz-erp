'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function BotonMisFinanzas() {
  const ruta = usePathname();
  if (!ruta || ruta === '/entrar' || ruta === '/segundo-factor' || ruta.startsWith('/mis-finanzas')) {
    return null;
  }
  return (
    <Link href="/mis-finanzas" className="boton boton--secundario boton--chico cabecera-finanzas">
      Mis finanzas
    </Link>
  );
}

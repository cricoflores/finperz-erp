'use client';

import type { ReactNode } from 'react';
import { useEffect, useRef } from 'react';

export function VistaDeSesion({ children }: { children: ReactNode }) {
  const vista = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const elemento = vista.current;
    if (!elemento) return;
    // Oculta la copia conservada por el navegador hasta volver a comprobar la sesión.
    const alSalir = () => { elemento.hidden = true; };
    const alVolver = (evento: PageTransitionEvent) => { if (evento.persisted) window.location.reload(); };
    window.addEventListener('pagehide', alSalir);
    window.addEventListener('pageshow', alVolver);
    return () => {
      window.removeEventListener('pagehide', alSalir);
      window.removeEventListener('pageshow', alVolver);
    };
  }, []);
  return <div ref={vista}>{children}</div>;
}

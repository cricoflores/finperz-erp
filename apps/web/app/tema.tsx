'use client';

import { useState } from 'react';
import { cookieTema, type Tema } from './preferencia';

export function SelectorDeTema({ inicial }: { inicial: Tema }) {
  const [tema, seleccionar] = useState(inicial);
  const destino = tema === 'dark' ? 'light' : 'dark';
  const etiqueta = destino === 'dark' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro';

  function cambiarTema() {
    document.documentElement.dataset.theme = destino;
    document.cookie = `${cookieTema}=${destino}; Path=/; Max-Age=31536000; SameSite=Lax`;
    seleccionar(destino);
  }

  return (
    <button type="button" className="selector-de-tema" onClick={cambiarTema} aria-label={etiqueta} title={etiqueta}>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {destino === 'dark'
          ? <path d="M20.8 14.5A8.9 8.9 0 0 1 9.5 3.2 9 9 0 1 0 20.8 14.5Z" />
          : <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4m0-14.2-1.4 1.4M6.3 17.7l-1.4 1.4" /></>}
      </svg>
    </button>
  );
}

import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource/archivo/latin-800.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { leerPersona } from '../auth/sesion';
import { BotonMisFinanzas } from './boton-mis-finanzas';
import { leerTema } from './disposicion';
import './estilos.css';
import './mis-finanzas/estilos-mis-finanzas.css';

export const metadata: Metadata = { title: 'finperz' };

export default async function Layout({ children }: { children: ReactNode }) {
  const [tema, persona] = await Promise.all([leerTema(), leerPersona()]);
  return (
    <html lang="es-AR" data-theme={tema}>
      <body>
        {children}
        {persona && <BotonMisFinanzas />}
      </body>
    </html>
  );
}

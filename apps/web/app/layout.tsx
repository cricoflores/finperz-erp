import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import '@fontsource/archivo/latin-800.css';
import '@fontsource-variable/geist';
import '@fontsource-variable/geist-mono';
import { leerTema } from './disposicion';
import './estilos.css';

export const metadata: Metadata = { title: 'finperz' };

export default async function Layout({ children }: { children: ReactNode }) {
  return <html lang="es-AR" data-theme={await leerTema()}><body>{children}</body></html>;
}

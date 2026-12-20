import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { SelectorDeTema } from './tema';
import { cookieTema, type Tema } from './preferencia';

export async function leerTema(): Promise<Tema> {
  return (await cookies()).get(cookieTema)?.value === 'dark' ? 'dark' : 'light';
}

export async function Disposicion({ children, vista, menu }: {
  children: ReactNode;
  vista: 'acceso' | 'bienvenida' | 'recorrido';
  menu?: ReactNode;
}) {
  const tema = await leerTema();
  return (
    <div className={`marco marco--${vista}`}>
      <div className="panel">
        <header className="cabecera">
          <span className="marca">finperz</span>
          <SelectorDeTema inicial={tema} />
        </header>
        {menu ? (
          <div className="disposicion-libro">
            {menu}
            <main className="contenido">{children}</main>
          </div>
        ) : (
          <main className="contenido">{children}</main>
        )}
      </div>
      {vista === 'acceso' && <div className="retrato" aria-hidden="true"><div className="retrato__corte" /></div>}
    </div>
  );
}

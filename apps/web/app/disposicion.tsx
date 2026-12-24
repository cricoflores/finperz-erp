import type { ReactNode } from 'react';
import { cookies } from 'next/headers';
import { leerPersona } from '../auth/sesion';
import { BotonMisFinanzas } from './boton-mis-finanzas';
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
  const [tema, persona] = await Promise.all([leerTema(), leerPersona()]);
  return (
    <div className={`marco marco--${vista}`}>
      <div className="panel">
        <header className="cabecera">
          <span className="marca">finperz</span>
          <div className="cabecera-cuenta">
            {persona && <BotonMisFinanzas />}
            {vista === 'recorrido' && (
              <form method="post" action="/acceso/salir">
                <button className="boton boton--secundario boton--chico">Salir</button>
              </form>
            )}
            <SelectorDeTema inicial={tema} />
          </div>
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

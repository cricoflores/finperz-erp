import { redirect } from 'next/navigation';
import { leerPersona } from '../auth/sesion';
import { Disposicion } from './disposicion';
import { VistaDeSesion } from './historial';

export default async function Inicio() {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  return (
    <Disposicion vista="bienvenida">
      <VistaDeSesion>
        <h1 className="titulo">Hola, {persona.nombre}.</h1>
        <form method="post" action="/acceso/salir">
          <button className="boton boton--secundario">Salir</button>
        </form>
      </VistaDeSesion>
    </Disposicion>
  );
}

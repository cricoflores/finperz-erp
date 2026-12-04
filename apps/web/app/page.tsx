import { redirect } from 'next/navigation';
import { Disposicion } from './disposicion';
import { estaCompleto, leerCuestionario } from './empezar/cuestionario';
import { VistaDeSesion } from './historial';

export default async function Inicio() {
  // Mientras el cuestionario de entrada esté incompleto, el inicio es el recorrido.
  const { persona, cuestionario } = await leerCuestionario();
  if (!estaCompleto(cuestionario)) redirect('/empezar');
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

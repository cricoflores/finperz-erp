import { redirect } from 'next/navigation';
import { leerCuestionario } from './empezar/cuestionario';
import { cargarTablero, negociosVisibles } from './tablero';
import { TableroSinNegocio, TableroVacio } from './vista-tablero';

export default async function Inicio() {
  const { persona, cuestionario } = await leerCuestionario();

  // Quien no respondió el cuestionario pero ve un negocio de otra persona entra como profesional: ve su tablero.
  if (cuestionario.negocio === null) {
    const [visible] = await negociosVisibles(persona);
    if (!visible) redirect('/empezar');
    return <TableroVacio tablero={await cargarTablero(persona, visible.id, null)} />;
  }
  if (!cuestionario.sujeto) {
    if (cuestionario.negocio.lleva_negocio) redirect('/empezar');
    return <TableroSinNegocio nombre={cuestionario.nombre ?? persona.nombre}
      llevaFinanzasPersonales={cuestionario.finanzas?.lleva_finanzas_personales ?? false} />;
  }
  // Mientras el cuestionario de entrada esté incompleto, el inicio es el recorrido.
  if (cuestionario.siguiente_paso === 'estructura') redirect('/empezar');
  const tablero = await cargarTablero(persona, cuestionario.sujeto.id, cuestionario);
  // Sin apertura todavía no hay tablero: las pantallas del paso 5 al 7 llegan en otra ficha.
  if (!tablero.abierto) redirect('/empezar/resumen');
  return <TableroVacio tablero={tablero} />;
}

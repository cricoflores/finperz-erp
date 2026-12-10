import { redirect } from 'next/navigation';
import { estaCompleto, leerCuestionario } from './empezar/cuestionario';
import { cargarTablero, negociosVisibles } from './tablero';
import { TableroSinNegocio, TableroVacio } from './vista-tablero';

export default async function Inicio({ searchParams }: { searchParams?: Promise<{ sujeto?: string }> }) {
  const { persona, cuestionario } = await leerCuestionario();
  const sujetoSolicitado = searchParams ? (await searchParams).sujeto ?? null : null;

  // Quien no respondió el cuestionario pero ve un negocio de otra persona entra como profesional: ve su tablero.
  if (cuestionario.negocio === null) {
    const visibles = await negociosVisibles(persona);
    const elegido = (sujetoSolicitado ? visibles.find((n) => n.id === sujetoSolicitado) : null) ?? visibles[0];
    if (!elegido) redirect('/empezar');
    return <TableroVacio persona={persona} tablero={await cargarTablero(persona, elegido.id, null)} />;
  }
  if (!cuestionario.sujeto) {
    if (cuestionario.negocio.lleva_negocio) redirect('/empezar');
    return <TableroSinNegocio nombre={cuestionario.nombre ?? persona.nombre}
      llevaFinanzasPersonales={cuestionario.finanzas?.lleva_finanzas_personales ?? false} />;
  }
  if (sujetoSolicitado && estaCompleto(cuestionario) && sujetoSolicitado !== cuestionario.sujeto.id) {
    const visibles = await negociosVisibles(persona);
    const elegido = visibles.find((n) => n.id === sujetoSolicitado);
    if (elegido) return <TableroVacio persona={persona} tablero={await cargarTablero(persona, elegido.id, cuestionario)} />;
  }
  // Mientras el cuestionario de entrada esté incompleto, el inicio es el recorrido.
  if (!estaCompleto(cuestionario)) redirect('/empezar');
  const tablero = await cargarTablero(persona, cuestionario.sujeto.id, cuestionario);
  // Sin apertura todavía no hay tablero: las pantallas del paso 5 al 7 llegan en otra ficha.
  if (!tablero.abierto) redirect('/empezar/resumen');
  return <TableroVacio persona={persona} tablero={tablero} />;
}

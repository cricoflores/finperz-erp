import { redirect } from 'next/navigation';
import { estaCompleto, leerCuestionario } from './empezar/cuestionario';
import { esMesValido } from './formato-dinero';
import { cargarTablero, negociosVisibles } from './tablero';
import { TableroSinNegocio, TableroVacio } from './vista-tablero';

export default async function Inicio({ searchParams }: { searchParams?: Promise<{ sujeto?: string; mes?: string; propinas?: string }> }) {
  const { persona, cuestionario } = await leerCuestionario();
  const params = searchParams ? await searchParams : undefined;
  const sujetoSolicitado = params?.sujeto ?? null;
  const mesSolicitado = esMesValido(params?.mes) ? params!.mes! : null;

  // Quien no respondió el cuestionario pero ve un negocio de otra persona entra como profesional: ve su tablero.
  if (cuestionario.negocio === null) {
    const visibles = await negociosVisibles(persona);
    const elegido = (sujetoSolicitado ? visibles.find((n) => n.id === sujetoSolicitado) : null) ?? visibles[0];
    if (!elegido) redirect('/empezar');
    return <TableroVacio persona={persona} tablero={await cargarTablero(persona, elegido.id, null, mesSolicitado)} />;
  }
  if (!cuestionario.sujeto) {
    if (cuestionario.negocio.lleva_negocio) redirect('/empezar');
    return <TableroSinNegocio nombre={cuestionario.nombre ?? persona.nombre}
      llevaFinanzasPersonales={cuestionario.finanzas?.lleva_finanzas_personales ?? false} />;
  }
  if (sujetoSolicitado && estaCompleto(cuestionario) && sujetoSolicitado !== cuestionario.sujeto.id) {
    const visibles = await negociosVisibles(persona);
    const elegido = visibles.find((n) => n.id === sujetoSolicitado);
    if (elegido) return <TableroVacio persona={persona} tablero={await cargarTablero(persona, elegido.id, cuestionario, mesSolicitado)} />;
  }
  // Mientras el cuestionario de entrada esté incompleto, el inicio es el recorrido.
  if (!estaCompleto(cuestionario)) redirect('/empezar');
  const tablero = await cargarTablero(persona, cuestionario.sujeto.id, cuestionario, mesSolicitado);
  // Sin apertura todavía no hay tablero: el inicio encamina al paso 7 (primer día), salvo para responder la pregunta de propinas.
  if (!tablero.abierto && params?.propinas !== '1') redirect('/empezar/primer-dia');
  return <TableroVacio persona={persona} tablero={tablero} />;
}

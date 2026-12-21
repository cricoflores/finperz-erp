import { listarLibrosVisibles as leerLibrosVisibles, type ActorOperacion, type LibroVisible } from '@finperz/motor';
import { cache } from 'react';

export type LibroActivo = LibroVisible;

// Una sola lectura por render: la página, el tablero y la disposición comparten el contexto.
export const listarLibrosVisibles = cache((persona: ActorOperacion): Promise<LibroActivo[]> => leerLibrosVisibles(persona));

export async function resolverLibroActivo(persona: ActorOperacion, libroSolicitado?: string | null): Promise<LibroActivo | null> {
  const libros = await listarLibrosVisibles(persona);
  if (libroSolicitado) {
    return libros.find((l) => l.libroId === libroSolicitado) ?? null;
  }
  return libros[0] ?? null;
}

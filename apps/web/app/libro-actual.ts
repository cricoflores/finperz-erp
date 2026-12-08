import { consultarSujeto, listarSujetos, type ActorOperacion } from '@finperz/motor';

export type LibroActivo = {
  sujetoId: string;
  negocio: string;
  libroId: string;
};

export async function listarLibrosVisibles(persona: ActorOperacion): Promise<LibroActivo[]> {
  const sujetos = (await listarSujetos(persona)) as unknown as { id: string; nombre: string; clase?: string }[];
  const negocios = sujetos.filter((s) => s.clase === 'negocio' || s.clase === undefined);
  const resultado: LibroActivo[] = [];
  for (const sujeto of negocios) {
    const detalle = (await consultarSujeto(persona, sujeto.id, null)) as unknown as {
      id: string; nombre: string; libros: { id: string }[];
    };
    const libro = detalle.libros[0];
    if (libro) {
      resultado.push({ sujetoId: detalle.id, negocio: detalle.nombre, libroId: libro.id });
    }
  }
  return resultado;
}

export async function resolverLibroActivo(persona: ActorOperacion, libroSolicitado?: string | null): Promise<LibroActivo | null> {
  const libros = await listarLibrosVisibles(persona);
  if (libroSolicitado) {
    return libros.find((l) => l.libroId === libroSolicitado) ?? null;
  }
  return libros[0] ?? null;
}

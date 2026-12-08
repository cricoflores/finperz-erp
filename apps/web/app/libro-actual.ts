import { consultarSujeto, listarSujetos, type ActorOperacion } from '@finperz/motor';

export type LibroActivo = {
  sujetoId: string;
  negocio: string;
  libroId: string;
};

export async function resolverLibroActivo(persona: ActorOperacion, libroSolicitado?: string | null): Promise<LibroActivo | null> {
  const sujetos = (await listarSujetos(persona)) as unknown as { id: string; nombre: string; clase?: string }[];
  const negocios = sujetos.filter((s) => s.clase === 'negocio' || s.clase === undefined);
  for (const sujeto of negocios) {
    const detalle = (await consultarSujeto(persona, sujeto.id, null)) as unknown as {
      id: string; nombre: string; libros: { id: string }[];
    };
    const libro = libroSolicitado
      ? detalle.libros.find((l) => l.id === libroSolicitado)
      : detalle.libros[0];
    if (libro) {
      return { sujetoId: detalle.id, negocio: detalle.nombre, libroId: libro.id };
    }
  }
  return null;
}

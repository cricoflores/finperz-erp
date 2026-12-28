import { listarPropuestas, previsualizarAplicacionRegla, type VistaPreviaRegla } from '@finperz/motor';

type Persona = Parameters<typeof listarPropuestas>[0];
export type PendientesDeRegla = {
  regla_id: string;
  propuesta_id: string;
  vista: Omit<VistaPreviaRegla, 'muestra'> & { muestra: (VistaPreviaRegla['muestra'][number] & { comentario: string })[] };
};

/** Qué coincide lo decide el motor. Acá solo se le pone a cada pendiente de la muestra el comentario que ya se ve en la Bandeja. */
export async function conComentarios(persona: Persona, libroId: string, reglaId: string, propuestaId: string, vista: VistaPreviaRegla): Promise<PendientesDeRegla> {
  // La regla ya está guardada: si falla esta lectura, se muestra el concepto en lugar del comentario.
  const pendientes = vista.muestra.length ? await listarPropuestas(persona, libroId, 'pendiente').catch(() => []) : [];
  const comentarios = new Map(pendientes.map((p) => [p.id, p.comentario]));
  return { regla_id: reglaId, propuesta_id: propuestaId,
    vista: { ...vista, muestra: vista.muestra.map((m) => ({ ...m, comentario: comentarios.get(m.id) || m.concepto })) } };
}

export async function volverAMirar(persona: Persona, libroId: string, reglaId: string, propuestaId: string) {
  return conComentarios(persona, libroId, reglaId, propuestaId, await previsualizarAplicacionRegla(persona, reglaId, propuestaId));
}

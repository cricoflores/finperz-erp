export type NodoCobro = {
  nombre: string;
  cuenta_id: string | null;
  cuenta_codigo: string | null;
  cuenta_nombre: string | null;
};
type ControlCobro = {
  id: string;
  desde: number;
  hasta: number;
  titulo: string;
  recorrido: 'R1' | 'R2';
  fuentes: string[];
  estado: 'pendiente';
};
export type CaminoCobro = { canal: string; nombre: string; nodos: NodoCobro[]; flechas: ControlCobro[] };

export function tableroDelMapa(caminos: CaminoCobro[] | null) {
  const controles = (caminos ?? []).flatMap(({ flechas }) => flechas);
  return { cantidad_controles: controles.length, controles };
}

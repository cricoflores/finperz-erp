export type IntentoDescarte = { pedidoId: string; clave: string };

/** La misma clave sirve para reintentar el mismo pedido; si el pedido cambia, se renueva. */
export function claveDeDescarte(anterior: IntentoDescarte | null, pedidoId: string, nueva: () => string): IntentoDescarte {
  if (anterior?.pedidoId === pedidoId) return anterior;
  return { pedidoId, clave: nueva() };
}

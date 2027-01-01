// Confirmación de un solo uso para el aviso de /financieros-varios. La cookie la escribe la acción,
// el proxy la consume al entrar a la lista y la página verifica que sea de esta sesión y este asiento.
export const COOKIE_REGISTRO_VARIOS = 'finperz-varios-registrado';
export const CABECERA_REGISTRO_VARIOS = 'x-finperz-varios-registrado';
export const RUTA_COOKIE_REGISTRO_VARIOS = '/financieros-varios';
export const VIGENCIA_COOKIE_REGISTRO_VARIOS = 60;

export type RegistroVarios = { libroId: string; asientoId: string; personaId: string };

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function armarRegistroVarios({ libroId, asientoId, personaId }: RegistroVarios): string {
  return `${libroId}.${asientoId}.${personaId}`;
}

export function leerRegistroVarios(valor: string | null | undefined): RegistroVarios | null {
  const partes = valor?.split('.') ?? [];
  if (partes.length !== 3) return null;
  const [libroId, asientoId, personaId] = partes;
  if (![libroId, asientoId, personaId].every((parte) => uuid.test(parte))) return null;
  return { libroId, asientoId, personaId };
}

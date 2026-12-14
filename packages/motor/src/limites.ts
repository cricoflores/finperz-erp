// Límites del servidor MCP (ficha G v4, L1–L5). Son los valores iniciales: se cambian solo acá.
export const LIMITES_MCP = {
  /** L1: pedidos por minuto de un mismo agente. */
  pedidosPorMinutoAgente: 60,
  /** L1: pedidos a la vez de un mismo agente. */
  pedidosSimultaneosAgente: 2,
  /** L2: pedidos por minuto de un negocio, sumando todos sus agentes. */
  pedidosPorMinutoNegocio: 120,
  /** L3: cuerpo del pedido a /api/mcp, en bytes. */
  cuerpoBytes: 6_000_000,
  /** L3: archivo Fudo ya decodificado, en bytes (igual que los importadores de MP). */
  archivoFudoBytes: 5_000_000,
  /** L4: credenciales inválidas desde un origen antes de bloquearlo. */
  credencialesInvalidasPorOrigen: 10,
  /** L4: ventana en la que se cuentan las credenciales inválidas, en segundos. */
  ventanaInvalidasSegundos: 15 * 60,
  /** L4: duración del bloqueo del origen, en segundos. */
  bloqueoOrigenSegundos: 15 * 60,
  /** L5: días de una credencial cuando el pedido no los indica. */
  diasCredencialPorDefecto: 30,
  /** L5: días máximos de una credencial (también es CHECK en la base). */
  diasCredencialMaximo: 90,
};

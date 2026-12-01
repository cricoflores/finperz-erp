export class ErrorOperacion extends Error {
  constructor(
    readonly codigo: 'entrada' | 'sin_sesion' | 'prohibido' | 'no_encontrado' | 'conflicto' | 'correo_pendiente',
    mensaje: string,
  ) {
    super(mensaje);
  }
}

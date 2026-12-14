export class ErrorOperacion extends Error {
  constructor(
    readonly codigo:
      | 'entrada' | 'sin_sesion' | 'prohibido' | 'no_encontrado' | 'conflicto' | 'correo_pendiente'
      | 'demasiado_grande' | 'demasiadas_solicitudes',
    mensaje: string,
    /** Segundos hasta poder reintentar (solo para demasiadas_solicitudes). */
    readonly reintentarEn?: number,
  ) {
    super(mensaje);
  }
}

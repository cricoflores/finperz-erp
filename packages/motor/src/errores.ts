import type { TipoArchivoFudo } from '@finperz/importadores';

export class ErrorOperacion extends Error {
  constructor(
    readonly codigo:
      | 'entrada' | 'sin_sesion' | 'prohibido' | 'no_encontrado' | 'conflicto' | 'correo_pendiente'
      | 'demasiado_grande' | 'demasiadas_solicitudes',
    mensaje: string,
    /** Segundos hasta poder reintentar (solo para demasiadas_solicitudes). */
    readonly reintentarEn?: number,
    /** Paso de Fudo al que parece corresponder un archivo subido en otro paso. */
    readonly formatoSugerido?: TipoArchivoFudo,
    /** Falta confirmar algo en «Mis finanzas» antes de seguir: la pantalla ofrece ir ahí. */
    readonly confirmarEnMisFinanzas?: boolean,
  ) {
    super(mensaje);
  }
}

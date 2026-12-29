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
    /** El cobro o pago supera la deuda real y la persona todavía no lo confirmó. */
    readonly faltaConfirmarExceso?: boolean,
  ) {
    super(mensaje);
  }
}

/** Solo falta una tabla (42P01) o una función (42883): la base todavía no tiene la migración. Nada más. */
export function esErrorObjetoFaltanteDb(error: unknown): boolean {
  let actual = error;
  for (let nivel = 0; nivel <= 4 && typeof actual === 'object' && actual !== null; nivel += 1) {
    const { code, cause } = actual as { code?: unknown; cause?: unknown };
    if (code === '42P01' || code === '42883') return true;
    actual = cause;
  }
  return false;
}

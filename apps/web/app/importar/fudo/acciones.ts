'use server';

import { ErrorOperacion, importarFudo } from '@finperz/motor';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';

export type FormatoFudo = 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja';

export type DiaRechazado = { fecha: string; renglones: number; motivo: string };

/** Filas de antes del inicio del libro: no entran porque ya están en los saldos de apertura (#331). */
export type DiaAnterior = DiaRechazado & { entradas_centavos: string; salidas_centavos: string };

export type PagoNoCoincide = {
  formato: string;
  tipo: string | null;
  id: string | null;
  pago_id?: string | null;
  fecha: string;
  medio_pago: string | null;
  importe_centavos: string;
  cancelado: boolean;
  /** Ya estaba en el libro y ahora viene con fecha anterior al inicio (#331). */
  anterior_inicio?: boolean;
  importe_ilegible?: boolean;
};

export type ResultadoImportacionFudo = {
  id: string | null;
  formato: string;
  propuestas: number;
  propuestas_anteriores?: number;
  ya_importadas: number;
  pagos_no_coinciden: PagoNoCoincide[];
  repetida: boolean;
  aviso?: string;
  dias_rechazados: DiaRechazado[];
  dias_anteriores_inicio: DiaAnterior[];
  filas_anteriores_inicio: number;
  filas_sin_importe_legible: number;
  medios_pendientes: string[];
  meses_archivo: string[];
  ventas_canceladas_omitidas: number;
  cortesias_omitidas: number;
  pagos_divididos: number;
  total_propinas_centavos: string;
  gastos_pendientes_pago?: number;
};

/** `equivocado`: el archivo es de otro paso (`sugerido`) o no parece ser de Fudo (`sugerido: null`). */
export type RespuestaImportarFudo =
  | { resultado: ResultadoImportacionFudo; cuando: string }
  | { error: string; equivocado?: { sugerido: FormatoFudo | null } };

const hojaPrincipal: Record<FormatoFudo, string> = {
  fudo_ventas: 'Ventas', fudo_gastos: 'Gastos', fudo_movimientos_caja: 'Movimientos de caja',
};

export async function importarArchivoFudo(
  archivo: File, pedido: { libro_id: string; formato: FormatoFudo } | null, clave: string,
): Promise<RespuestaImportarFudo> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  if (!pedido || !Object.hasOwn(hojaPrincipal, pedido.formato)) {
    return { error: 'Elegí el tipo de archivo de Fudo (Ventas, Gastos o Movimientos de caja).' };
  }
  if (!(archivo instanceof File) || archivo.size === 0) return { error: 'Elegí un archivo Excel (.xlsx) exportado de Fudo.' };
  if (archivo.size > 5_000_000) return { error: 'El archivo supera el límite de 5 MB.' };

  try {
    // G4: la clave la manda la pantalla y se repite al reintentar; así un corte de red no importa dos veces.
    const resultado = await importarFudo(persona, clave, {
      libro_id: pedido.libro_id,
      formato: pedido.formato,
      nombre_archivo: archivo.name || 'fudo.xlsx',
      contenido_base64: Buffer.from(await archivo.arrayBuffer()).toString('base64'),
    }) as unknown as ResultadoImportacionFudo;
    for (const ruta of ['/importar/fudo', '/bandeja', '/configuracion/medios-pago', '/']) revalidatePath(ruta);
    const cuando = new Intl.DateTimeFormat('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(new Date()).replace(', ', ' a las ');
    return { resultado, cuando };
  } catch (error) {
    if (!(error instanceof ErrorOperacion)) {
      return { error: 'No pudimos importar el archivo. Revisá que sea un .xlsx de Fudo y probá de nuevo.' };
    }
    if (error.codigo === 'sin_sesion') redirect('/entrar');
    if (error.formatoSugerido) return { error: error.message, equivocado: { sugerido: error.formatoSugerido } };
    if (error.message.includes(`debe incluir la hoja "${hojaPrincipal[pedido.formato]}"`)) {
      return { error: 'Este archivo no parece ser de Fudo. Revisá cuál exportaste.', equivocado: { sugerido: null } };
    }
    return { error: error.message };
  }
}

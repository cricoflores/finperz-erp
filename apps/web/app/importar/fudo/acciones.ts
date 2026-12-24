'use server';

import { ErrorOperacion, importarFudo } from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { leerPersona } from '../../../auth/sesion';

export type DiaRechazado = {
  fecha: string;
  renglones: number;
  motivo: string;
};

export type PagoNoCoincide = {
  formato: string;
  tipo: string | null;
  id: string | null;
  pago_id?: string | null;
  fecha: string;
  medio_pago: string | null;
  importe_centavos: string;
  cancelado: boolean;
};

export type ResultadoImportacionFudo = {
  id: string | null;
  formato: string;
  propuestas: number;
  propuestas_anteriores?: number;
  ya_importadas: number;
  pagos_no_coinciden: PagoNoCoincide[];
  clasificadas: number;
  repetida: boolean;
  aviso?: string;
  dias_rechazados: DiaRechazado[];
  medios_nuevos: string[];
  medios_pendientes: string[];
  medios_detectados: string[];
  ventas_canceladas_omitidas: number;
  cortesias_omitidas: number;
  pagos_divididos: number;
  total_propinas_centavos: string;
  gastos_pendientes_pago?: number;
};

export type EstadoImportacionFudo = {
  error?: string;
  resultado?: ResultadoImportacionFudo;
};

const formatosValidos = new Set(['fudo_ventas', 'fudo_gastos', 'fudo_movimientos_caja']);

export async function importarArchivoFudo(_: EstadoImportacionFudo, campos: FormData): Promise<EstadoImportacionFudo> {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const libroId = String(campos.get('libro_id') ?? '');
  const formato = String(campos.get('formato') ?? '');
  const archivo = campos.get('archivo');

  if (!formatosValidos.has(formato)) {
    return { error: 'Elegí el tipo de archivo de Fudo (Ventas, Gastos o Movimientos de caja).' };
  }
  if (!(archivo instanceof File) || archivo.size === 0) {
    return { error: 'Elegí un archivo Excel (.xlsx) exportado de Fudo.' };
  }
  if (archivo.size > 5_000_000) {
    return { error: 'El archivo supera el límite de 5 MB.' };
  }

  const bytes = Buffer.from(await archivo.arrayBuffer());
  try {
    const resultado = await importarFudo(persona, randomUUID(), {
      libro_id: libroId,
      formato,
      nombre_archivo: archivo.name || 'fudo.xlsx',
      contenido_base64: bytes.toString('base64'),
    }) as unknown as ResultadoImportacionFudo;
    revalidatePath('/configuracion/medios-pago');
    return { resultado };
  } catch (error) {
    if (error instanceof ErrorOperacion) {
      if (error.codigo === 'sin_sesion') redirect('/entrar');
      return { error: error.message };
    }
    return { error: 'No pudimos importar el archivo. Revisá que sea un .xlsx de Fudo y probá de nuevo.' };
  }
}

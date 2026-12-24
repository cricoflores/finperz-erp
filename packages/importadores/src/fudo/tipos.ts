export type TipoArchivoFudo = 'fudo_ventas' | 'fudo_gastos' | 'fudo_movimientos_caja';

export type TipoMovimientoFudo = 'venta' | 'anulacion' | 'gasto' | 'movimiento_caja';

export type MovimientoFudo = Readonly<{
  linea: number;
  hoja: string;
  fecha: string;
  concepto: string;
  sentido: 'entrada' | 'salida';
  importe: bigint;
  propina: bigint;
  medioPago: string | null;
  ventaId: string | null;
  canalOrigen: string | null;
  proveedor: string | null;
  cliente: string | null;
  comentario: string | null;
  estadoOrigen: string | null;
  deCaja: boolean | null;
  caja: string | null;
  tipoMovimiento: TipoMovimientoFudo;
  requiereIa: boolean;
  horaVenta?: number | null;
  pagoId?: string | null;
  /** El importe o la propina no sirven (#331): la base saltea la fila si es anterior al inicio del libro y, si no, frena con este mensaje. */
  errorFormato?: string;
  /** Además, el importe no se puede sumar (ilegible o con un signo que no corresponde): viaja en cero y se cuenta aparte. */
  importeIlegible?: boolean;
}>;

export type ResumenFudo = Readonly<{
  tipo: TipoArchivoFudo;
  movimientos: readonly MovimientoFudo[];
  cancelados: readonly MovimientoFudo[];
  mediosDetectados: readonly string[];
  ventasCanceladasOmitidas: number;
  cortesiasOmitidas: number;
  pagosDivididos: number;
  totalPropinasCentavos: bigint;
  gastosPendientesPago: number;
}>;

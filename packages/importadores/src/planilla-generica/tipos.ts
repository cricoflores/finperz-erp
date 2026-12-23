/** Datos que la persona asocia a una columna de su planilla. */
export type DatoPlanilla = 'fecha' | 'motivo' | 'importe' | 'cuenta';
export type DatoPlanillaOpcional = 'sucursal' | 'turno' | 'comun' | 'comun_confirmado' | 'compra_comun' | 'marca' | 'motivo_comun'
  | 'sucursal_id' | 'turno_id' | 'es_comun';

/** Para cada dato, el `indice` de la columna elegida (el que devuelve `inspeccionarPlanilla`). */
export type MapeoPlanilla = Readonly<Record<DatoPlanilla, number>> & Readonly<Partial<Record<DatoPlanillaOpcional, number>>>;

export type OpcionesPlanilla = Readonly<{
  nombre?: string;
  /** Nombre de la hoja (solo Excel). Si falta, la primera visible con contenido. */
  hoja?: string;
  /** La planilla no trae títulos: la primera fila ya es un movimiento. */
  primeraFilaSonDatos?: boolean;
}>;

export type OpcionesLectura = OpcionesPlanilla & Readonly<{
  /** Control de la cuenta contra el libro, que este paquete no conoce: devuelve el motivo del rechazo o null. */
  problemaDeCuenta?: (cuentaTexto: string) => string | null;
}>;

export type ColumnaPlanilla = Readonly<{ indice: number; titulo: string }>;

export type InspeccionPlanilla = Readonly<{
  tipo: 'csv' | 'xlsx';
  /** Hojas visibles; en CSV, una sola. */
  hojas: readonly string[];
  hoja: string;
  columnas: readonly ColumnaPlanilla[];
  muestra: readonly Readonly<{ linea: number; celdas: readonly string[] }>[];
  totalFilas: number;
}>;

export type FilaValida = Readonly<{
  /** Número de fila real de la planilla (la primera es 1). */
  linea: number;
  fecha: string;
  concepto: string;
  sentido: 'entrada' | 'salida';
  importeCentavos: bigint;
  cuentaTexto: string;
  sucursalTexto?: string;
  turnoTexto?: string;
  comunConfirmado?: boolean;
  motivoComun?: string | null;
}>;

export type FilaConProblema = Readonly<{
  linea: number;
  motivo: string;
  fechaCruda: string;
  conceptoCrudo: string;
  /** Null si el importe no se pudo leer. */
  importeCentavosConSigno: bigint | null;
  cuentaCruda: string;
  sucursalTexto?: string;
  turnoTexto?: string;
  motivoComun?: string | null;
}>;

/** En centavos. `salidas` va en positivo y `neto` es entradas menos salidas. */
export type TotalesPlanilla = Readonly<{ entradas: bigint; salidas: bigint; neto: bigint }>;

export type LecturaPlanilla = Readonly<{
  validas: readonly FilaValida[];
  conProblema: readonly FilaConProblema[];
  totales: Readonly<{ validas: TotalesPlanilla; conProblema: TotalesPlanilla }>;
}>;

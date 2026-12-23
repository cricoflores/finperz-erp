import { ErrorDeFormato } from '../csv-generico';
import { celdaDeTexto, type Celda, type Fila } from './filas';
import { leerCsv } from './leer-csv';
import { leerXlsx } from './leer-xlsx';
import type {
  ColumnaPlanilla, DatoPlanilla, FilaConProblema, FilaValida, InspeccionPlanilla, LecturaPlanilla, MapeoPlanilla,
  OpcionesLectura, OpcionesPlanilla, TotalesPlanilla,
} from './tipos';
import { leerFecha, leerImporte, leerTexto, recortar, type Lectura } from './valores';
import { archivoDaniado } from './zip';

export type * from './tipos';

const MAXIMO_BYTES = 5_000_000;
const FILAS_DE_MUESTRA = 5;
const VACIA = celdaDeTexto('');
const DATOS: readonly DatoPlanilla[] = ['fecha', 'motivo', 'importe', 'cuenta'];

function empiezaCon(bytes: Uint8Array, firma: readonly number[]): boolean {
  return firma.every((byte, i) => bytes[i] === byte);
}

function leerArchivo(bytes: Uint8Array, { nombre = '', hoja, primeraFilaSonDatos = false }: OpcionesPlanilla) {
  if (bytes.length > MAXIMO_BYTES) throw new ErrorDeFormato(null, 'El archivo supera el límite de 5 MB.');
  if (/\.xls[mb]?$/i.test(nombre.trim()) || empiezaCon(bytes, [0xd0, 0xcf, 0x11, 0xe0])) {
    throw new ErrorDeFormato(null, 'Solo aceptamos CSV o Excel .xlsx sin contraseña ni macros. Guardalo así y volvé a subirlo.');
  }
  if (!empiezaCon(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    if (hoja !== undefined && hoja !== 'CSV') throw new ErrorDeFormato(null, `El archivo no tiene una hoja llamada «${hoja}».`);
    return { tipo: 'csv' as const, hojas: ['CSV'], hoja: 'CSV', filas: leerCsv(bytes, primeraFilaSonDatos) };
  }
  try {
    return { tipo: 'xlsx' as const, ...leerXlsx(bytes, hoja, primeraFilaSonDatos) };
  } catch (error) {
    throw error instanceof ErrorDeFormato ? error : archivoDaniado();
  }
}

function armarColumnas(filas: readonly Fila[], titulos: Fila | undefined): ColumnaPlanilla[] {
  const cantidad = filas.reduce((mayor, { celdas }) => (celdas.length > mayor ? celdas.length : mayor), 0);
  const usados = new Set<string>();
  return Array.from({ length: cantidad }, (_, indice) => {
    const letra = (indice >= 26 ? 'A' : '') + String.fromCharCode(65 + (indice % 26)); // hasta 50 columnas: A a AX
    const base = recortar(titulos?.celdas[indice]?.texto ?? '') || `Columna ${letra}`;
    let titulo = base;
    for (let n = 2; usados.has(titulo); n += 1) titulo = `${base} (${n})`;
    usados.add(titulo);
    return { indice, titulo };
  });
}

function abrirPlanilla(bytes: Uint8Array, opciones: OpcionesPlanilla) {
  const { filas, ...archivo } = leerArchivo(bytes, opciones);
  if (filas.length === 0) throw new ErrorDeFormato(null, 'La planilla está vacía.');
  const titulos = opciones.primeraFilaSonDatos ? undefined : filas[0];
  return { ...archivo, columnas: armarColumnas(filas, titulos), datos: titulos ? filas.slice(1) : filas };
}

/** Paso A: qué trae el archivo, para que la persona elija hoja y columnas. */
export function inspeccionarPlanilla(bytes: Uint8Array, opciones: OpcionesPlanilla = {}): InspeccionPlanilla {
  const { datos, ...planilla } = abrirPlanilla(bytes, opciones);
  return {
    ...planilla,
    muestra: datos.slice(0, FILAS_DE_MUESTRA).map(({ linea, celdas }) => ({
      linea, celdas: planilla.columnas.map(({ indice }) => recortar(celdas[indice]?.texto ?? '')),
    })),
    totalFilas: datos.length,
  };
}

function sumar(importes: readonly (bigint | null)[]): TotalesPlanilla {
  let entradas = 0n;
  let salidas = 0n;
  for (const importe of importes) {
    if (importe !== null && importe > 0n) entradas += importe;
    else if (importe !== null) salidas -= importe;
  }
  return { entradas, salidas, neto: entradas - salidas };
}

/** Paso B: cada fila, lista o con el motivo por el que queda afuera. Un error en una fila no frena a las demás. */
export function leerPlanillaMovimientos(bytes: Uint8Array, mapeo: MapeoPlanilla, opciones: OpcionesLectura = {}): LecturaPlanilla {
  const { columnas, datos } = abrirPlanilla(bytes, opciones);
  if (DATOS.some((dato) => !columnas.some(({ indice }) => indice === mapeo[dato]))) {
    throw new ErrorDeFormato(null, 'Elegí una columna de la planilla para cada dato.');
  }
  if (new Set(DATOS.map((dato) => mapeo[dato])).size !== DATOS.length) {
    throw new ErrorDeFormato(null, 'Cada columna se usa una sola vez. Revisá que no hayas elegido la misma en dos datos.');
  }

  const indiceOpcional = (...claves: readonly string[]) => {
    for (const clave of claves) {
      const indice = (mapeo as Readonly<Record<string, number | undefined>>)[clave];
      if (indice !== undefined) return indice;
    }
    return undefined;
  };
  const opcionales = {
    sucursal: indiceOpcional('sucursal', 'sucursal_id'),
    turno: indiceOpcional('turno', 'turno_id'),
    comun: indiceOpcional('comun_confirmado', 'comun', 'compra_comun', 'marca', 'es_comun'),
    motivoComun: indiceOpcional('motivo_comun'),
  };
  const usados = new Set(DATOS.map((dato) => mapeo[dato]));
  for (const indice of Object.values(opcionales)) {
    if (indice === undefined) continue;
    if (!columnas.some(({ indice: columna }) => columna === indice)) {
      throw new ErrorDeFormato(null, 'Elegí una columna de la planilla para cada dato.');
    }
    if (usados.has(indice)) {
      throw new ErrorDeFormato(null, 'Cada columna se usa una sola vez. Revisá que no hayas elegido la misma en dos datos.');
    }
    usados.add(indice);
  }

  const textoOpcional = (celdas: readonly (Celda | undefined)[], indice: number | undefined, nombre: string): Lectura<string | undefined> => {
    if (indice === undefined) return { valor: undefined };
    const celda = celdas[indice] ?? VACIA;
    if (celda.clase === 'error') {
      return { motivo: `No se puede leer ${nombre}: la celda trae «${recortar(celda.texto, 60)}». Corregila en tu planilla.` };
    }
    return { valor: celda.texto.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 400) };
  };
  const leerComun = (celdas: readonly (Celda | undefined)[], indice: number | undefined): Lectura<boolean | undefined> => {
    if (indice === undefined) return { valor: undefined };
    const celda = celdas[indice] ?? VACIA;
    const texto = celda.texto.replace(/\p{Cc}/gu, ' ').replace(/\s+/g, ' ').trim();
    const clave = texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    if (['', 'no', 'n', '0', 'false', 'falso'].includes(clave)) return { valor: false };
    if (['si', 's', 'x', '1', 'true', 'verdadero', 'comun', 'comun a todos', 'comun a todos los locales'].includes(clave)) {
      return { valor: true };
    }
    return { motivo: `No se entiende si es compra común «${recortar(texto, 60)}». Usá «Sí» o «No» (o dejalo vacío).` };
  };

  const validas: FilaValida[] = [];
  const conProblema: FilaConProblema[] = [];
  for (const { linea, celdas } of datos) {
    const leer = <T>(dato: DatoPlanilla, nombre: string, lector: (celda: Celda) => Lectura<T>): Lectura<T> => {
      const celda = celdas[mapeo[dato]] ?? VACIA;
      return celda.clase === 'error'
        ? { motivo: `No se puede leer ${nombre}: la celda trae «${recortar(celda.texto, 60)}». Corregila en tu planilla.` }
        : lector(celda);
    };
    const fecha = leer('fecha', 'la fecha', leerFecha);
    const concepto = leer('motivo', 'el motivo', (celda) => leerTexto(
      celda, 'Falta el motivo. Completalo en tu planilla.', 'El motivo es muy largo: puede tener hasta 200 caracteres.',
    ));
    const importe = leer('importe', 'el importe', leerImporte);
    const cuenta = leer('cuenta', 'la cuenta o medio de pago', (celda) => {
      const lectura = leerTexto(
        celda, 'Falta la cuenta o medio de pago. Completala en tu planilla.', 'La cuenta o medio de pago es muy larga: puede tener hasta 200 caracteres.',
      );
      const problema = 'valor' in lectura ? opciones.problemaDeCuenta?.(lectura.valor) : null;
      return problema ? { motivo: problema } : lectura;
    });

    const sucursal = textoOpcional(celdas, opcionales.sucursal, 'la sucursal');
    const turno = textoOpcional(celdas, opcionales.turno, 'el turno');
    const comun = leerComun(celdas, opcionales.comun);
    const motivoComun = textoOpcional(celdas, opcionales.motivoComun, 'el motivo de la compra común');
    const problemasOpcionales = [sucursal, turno, comun, motivoComun].flatMap((lectura) => ('motivo' in lectura ? [lectura.motivo] : []));
    const valor = <T>(lectura: Lectura<T | undefined>) => ('valor' in lectura ? lectura.valor : undefined);

    if ('valor' in fecha && 'valor' in concepto && 'valor' in importe && 'valor' in cuenta && problemasOpcionales.length === 0) {
      const entra = importe.valor > 0n;
      const motivoLeido = valor(motivoComun);
      validas.push({
        linea, fecha: fecha.valor, concepto: concepto.valor, sentido: entra ? 'entrada' : 'salida',
        importeCentavos: entra ? importe.valor : -importe.valor, cuentaTexto: cuenta.valor,
        ...(opcionales.sucursal !== undefined ? { sucursalTexto: valor(sucursal) ?? '' } : {}),
        ...(opcionales.turno !== undefined ? { turnoTexto: valor(turno) ?? '' } : {}),
        ...(opcionales.comun !== undefined ? { comunConfirmado: valor(comun) ?? false } : {}),
        ...(opcionales.motivoComun !== undefined ? { motivoComun: motivoLeido?.trim() ? motivoLeido : null } : {}),
      });
    } else {
      const crudo = (dato: DatoPlanilla) => recortar(celdas[mapeo[dato]]?.texto ?? '');
      const motivoLeido = valor(motivoComun);
      conProblema.push({
        linea, motivo: [fecha, concepto, importe, cuenta].flatMap((lectura) => ('motivo' in lectura ? [lectura.motivo] : []))
          .concat(problemasOpcionales).join(' '),
        fechaCruda: crudo('fecha'), conceptoCrudo: crudo('motivo'),
        importeCentavosConSigno: 'valor' in importe ? importe.valor : null, cuentaCruda: crudo('cuenta'),
        ...(opcionales.sucursal !== undefined ? { sucursalTexto: valor(sucursal) ?? '' } : {}),
        ...(opcionales.turno !== undefined ? { turnoTexto: valor(turno) ?? '' } : {}),
        ...(opcionales.motivoComun !== undefined ? { motivoComun: motivoLeido?.trim() ? motivoLeido : null } : {}),
      });
    }
  }
  return {
    validas, conProblema,
    totales: {
      validas: sumar(validas.map(({ sentido, importeCentavos }) => (sentido === 'entrada' ? importeCentavos : -importeCentavos))),
      conProblema: sumar(conProblema.map(({ importeCentavosConSigno }) => importeCentavosConSigno)),
    },
  };
}

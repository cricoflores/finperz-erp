import {
  margenDecimas, type AvisoResultado, type ColumnaEstadoResultados, type EstadoResultados, type FilaCuentaResultado,
} from '@finperz/motor';

import { esMesValido, mesArgentinoActual, nombreMes } from '../formato-dinero';

type Importes = Omit<FilaCuentaResultado, 'cuenta_id' | 'codigo' | 'nombre'>;
export type CeldaVista = { propio: string; comun: string; total: string; porcentaje: string };
export type CuentaVista = { id: string; codigo: string; nombre: string; celdas: CeldaVista[] };
export type FilaVista = {
  id: string; nombre: string; seccion?: string; letra?: string; ayuda?: string; informativa?: boolean;
  celdas: CeldaVista[]; cuentas: CuentaVista[];
};
// `mes` es nulo en la columna acumulada: el mayor se abre de a un mes.
export type ColumnaVista = { mes: string | null; titulo: string; corto: string };

const BRUTAS = ['ventas_salon', 'ventas_delivery', 'otros_ingresos_op'] as const;

const SUBTOTAL_DE: Record<string, 'A' | 'B' | 'C' | 'D' | 'E'> = {
  Ingresos: 'A', 'Costo de ventas': 'B', 'Gastos fijos': 'C', Amortizaciones: 'D', 'Financieros e impuestos': 'E',
};
const CON_TITULO = new Set(['Ingresos', 'Costo de ventas', 'Gastos fijos']);
const CERO: Importes = { propio_centavos: '0', repartido_centavos: '0', sin_repartir_centavos: '0', total_centavos: '0' };

export const mayuscula = (texto: string) => texto.charAt(0).toUpperCase() + texto.slice(1);
export const decimasEnTexto = (decimas: number | null) => (decimas === null ? '—'
  : `${decimas < 0 ? '−' : ''}${Math.floor(Math.abs(decimas) / 10)},${Math.abs(decimas) % 10}\u00a0%`);

// Los meses que pide la dirección, o por qué no se pueden mostrar. `mes` es el enlace de un solo mes de las demás pantallas.
export function leerPeriodo({ desde, hasta, mes }: { desde?: string; hasta?: string; mes?: string }) {
  const base = esMesValido(mes) ? mes : mesArgentinoActual();
  const inicio = desde || hasta || base;
  const fin = hasta || desde || base;
  const periodo = { desde: inicio, hasta: fin, meses: [] as string[] };
  if (!esMesValido(inicio) || !esMesValido(fin)) return { ...periodo, error: 'Elegí un mes válido en Desde y en Hasta.' };
  if (inicio > fin) return { ...periodo, error: 'El mes de Desde tiene que ser anterior o igual al de Hasta.' };
  const numero = (texto: string) => Number(texto.slice(0, 4)) * 12 + Number(texto.slice(5)) - 1;
  const cantidad = numero(fin) - numero(inicio) + 1;
  if (cantidad > 12) return { ...periodo, error: `Se ven hasta 12 meses juntos y elegiste ${cantidad}. Acortá el período.` };
  periodo.meses = Array.from({ length: cantidad }, (_, i) => {
    const n = numero(inicio) + i;
    return `${String(Math.floor(n / 12)).padStart(4, '0')}-${String((n % 12) + 1).padStart(2, '0')}`;
  });
  return { ...periodo, error: null };
}

export const columnasDe = (estado: EstadoResultados): ColumnaEstadoResultados[] =>
  (estado.acumulado ? [...estado.meses, estado.acumulado] : estado.meses);

export function armarFilas(estado: EstadoResultados): { columnas: ColumnaVista[]; filas: FilaVista[] } {
  const datos = columnasDe(estado);
  const celda = (importes: Importes | undefined, columna: ColumnaEstadoResultados): CeldaVista => {
    const { propio_centavos: propio, repartido_centavos: comun, total_centavos: total } = importes ?? CERO;
    return { propio, comun, total, porcentaje: decimasEnTexto(margenDecimas(BigInt(total), BigInt(columna.ingresos_netos_centavos))) };
  };
  const subtotal = (letra: 'A' | 'B' | 'C' | 'D' | 'E' | 'F'): FilaVista => ({
    id: letra, letra, nombre: datos[0].subtotales[letra].nombre, cuentas: [],
    ayuda: letra === 'C' ? 'Lo que deja el negocio antes de amortizaciones, intereses e impuestos.' : undefined,
    celdas: datos.map((columna) => celda(columna.subtotales[letra], columna)),
  });
  // Un renglón o una cuenta puede estar en un mes y faltar en otro.
  const renglones = new Map(datos.flatMap((columna) => columna.renglones.map((r) => [r.codigo, r] as const)));
  const lista = [...renglones.values()];
  const brutas = (): FilaVista => ({
    id: 'brutas', nombre: 'Ingresos antes de deducciones', informativa: true, cuentas: [],
    celdas: datos.map((columna) => {
      const sumar = (clave: 'propio_centavos' | 'repartido_centavos' | 'total_centavos') =>
        BRUTAS.reduce((suma, codigo) => suma + BigInt(columna.renglones.find((r) => r.codigo === codigo)?.[clave] ?? '0'), 0n);
      const propio = sumar('propio_centavos');
      const comun = sumar('repartido_centavos');
      const total = sumar('total_centavos');
      return {
        propio: propio.toString(), comun: comun.toString(), total: total.toString(),
        porcentaje: decimasEnTexto(margenDecimas(total, BigInt(columna.ingresos_netos_centavos))),
      };
    }),
  });
  const filas = lista.flatMap(({ codigo, nombre, seccion }, i) => {
    const deColumna = datos.map((columna) => columna.renglones.find((r) => r.codigo === codigo));
    const cuentas = new Map(deColumna.flatMap((r) => r?.cuentas ?? []).map((c) => [c.cuenta_id, c]));
    const fila: FilaVista = {
      id: codigo, nombre,
      seccion: CON_TITULO.has(seccion) && lista[i - 1]?.seccion !== seccion ? seccion : undefined,
      celdas: datos.map((columna, n) => celda(deColumna[n], columna)),
      cuentas: [...cuentas.values()].sort((a, b) => a.codigo.localeCompare(b.codigo)).map((c) => ({
        id: c.cuenta_id, codigo: c.codigo, nombre: c.nombre,
        celdas: datos.map((columna, n) => celda(deColumna[n]?.cuentas.find((x) => x.cuenta_id === c.cuenta_id), columna)),
      })),
    };
    const letra = SUBTOTAL_DE[seccion];
    const conSubtotal = letra && lista[i + 1]?.seccion !== seccion ? [fila, subtotal(letra)] : [fila];
    return codigo === 'otros_ingresos_op' ? [...conSubtotal, brutas()] : conSubtotal;
  });
  const columnas = datos.map((columna): ColumnaVista => (columna === estado.acumulado
    ? { mes: null, titulo: 'Acumulado', corto: 'Total' }
    : { mes: columna.mes, titulo: nombreMes(columna.mes), corto: mayuscula(nombreMes(columna.mes).slice(0, 3)) }));
  return { columnas, filas: [...filas, subtotal('F')] };
}

export const avisoDe = (columna: ColumnaEstadoResultados, codigo: string): AvisoResultado | undefined =>
  columna.avisos.find((aviso) => aviso.codigo === codigo);

export function ultimoDia(mes: string) {
  const [anio, numero] = mes.split('-').map(Number);
  return `${mes}-${new Date(Date.UTC(anio, numero, 0)).getUTCDate()}`;
}

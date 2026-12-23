import type { EstadoResultados } from '@finperz/motor';
import { expect, it } from 'vitest';

import { armarFilas } from './modelo';

// #268, criterio 7: sin ingresos netos positivos no hay con qué calcular el porcentaje.
it('con ingresos netos negativos todos los porcentajes se ven «—»', () => {
  const importes = (total_centavos: string) => ({
    propio_centavos: total_centavos, repartido_centavos: '0', sin_repartir_centavos: '0', total_centavos,
  });
  const subtotal = (nombre: string) => ({ nombre, ...importes('-150000') });
  const estado = {
    acumulado: null,
    meses: [{
      mes: '2026-11', ingresos_netos_centavos: '-50000', avisos: [],
      renglones: [
        { codigo: 'ventas_salon', nombre: 'Ventas de salón', seccion: 'Ingresos', ...importes('-50000'), cuentas: [] },
        { codigo: 'administrativos', nombre: 'Administrativos', seccion: 'Gastos fijos', ...importes('-100000'), cuentas: [
          { cuenta_id: 'cuenta-inventada', codigo: '5.3.11', nombre: 'Software', ...importes('-100000') },
        ] },
      ],
      subtotales: Object.fromEntries(['A', 'B', 'C', 'D', 'E', 'F'].map((letra) => [letra, subtotal(letra)])),
    }],
  } as unknown as EstadoResultados;
  const { filas } = armarFilas(estado);
  const celdas = filas.flatMap((fila) => [...fila.celdas, ...fila.cuentas.flatMap((cuenta) => cuenta.celdas)]);
  expect(filas.map((fila) => fila.id)).toEqual(['ventas_salon', 'A', 'administrativos', 'C', 'F']);
  expect(celdas.map((celda) => celda.porcentaje)).toEqual(Array(6).fill('—'));
});

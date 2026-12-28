// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.32';

export type VersionConCambios = {
  version: string;
  fecha: string;
  cambios: readonly string[];
};

export const ULTIMAS_VERSIONES: readonly VersionConCambios[] = [
  {
    version: VERSION_ACTUAL,
    fecha: '28/12/2026',
    cambios: [
      'A fin de mes cargás cuánto vale la mercadería que quedó y la app calcula el costo del mes. Lo ves antes de guardar y lo podés corregir mientras el mes siga abierto.',
      'El cierre te avisa si falta contar alguna cuenta o si hay que revisarla, sin frenarte.',
    ],
  },
  {
    version: '0.0.31',
    fecha: '28/12/2026',
    cambios: [
      'En el Libro diario, los ajustes por conteo de stock aparecen con su nombre y podés filtrarlos.',
      'Un ajuste de stock no se revierte desde el Libro diario: se corrige volviendo a contar.',
    ],
  },
  {
    version: '0.0.30',
    fecha: '27/12/2026',
    cambios: [
      'Al enseñar una regla en la Bandeja, ves qué otros pendientes coinciden y elegís si pasan a la misma cuenta.',
      'Los que cambian siguen sin confirmar, y los que están corregidos a mano no se tocan.',
    ],
  },
  {
    version: '0.0.29',
    fecha: '27/12/2026',
    cambios: [
      'Agregás una cuenta de compras o gastos contestando qué estás pagando: la app sabe dónde crearla y te muestra un resumen antes.',
      'Si a fin de mes contás lo que quedó de una mercadería, se crean dos cuentas que trabajan juntas: una para las compras y otra para el stock.',
      'El Plan de cuentas muestra qué se paga con cada cuenta de egresos, y podés elegirlo en las que ya tenés.',
    ],
  },
];

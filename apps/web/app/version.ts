// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.31';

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
  {
    version: '0.0.28',
    fecha: '27/12/2026',
    cambios: [
      'Si todavía no estás inscripto en ningún impuesto, podés empezar igual: elegís «Todavía no estoy inscripto», abrís tu libro y registramos compras y ventas por el total.',
      'Cuando te inscribas, cargás tu CUIT, tu condición y desde cuándo rige. El Inicio te lo recuerda sin frenarte.',
    ],
  },
];

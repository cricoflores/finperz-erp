// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.34';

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
      'En la Bandeja, los pendientes que tomaron la cuenta de una regla se ven juntos y los confirmás en un solo paso.',
      'Podés destildar los que no van: quedan pendientes. Los que todavía no se pueden confirmar aparecen aparte, con el motivo. Unos y otros se resuelven con «Resolver aparte».',
    ],
  },
  {
    version: '0.0.33',
    fecha: '28/12/2026',
    cambios: [
      'Ves quién te debe y a quién le debés: Clientes y Proveedores están en Inicio y en el menú, con total y buscador.',
      'Al entrar en cada persona ves sus movimientos y su saldo. Los saldos a favor van aparte, sin restarse de lo que te deben o debés.',
    ],
  },
  {
    version: '0.0.32',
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
];

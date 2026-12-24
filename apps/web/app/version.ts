// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.6';

export type VersionConCambios = {
  version: string;
  fecha: string;
  cambios: readonly string[];
};

export const ULTIMAS_VERSIONES: readonly VersionConCambios[] = [
  {
    version: VERSION_ACTUAL,
    fecha: '24/12/2026',
    cambios: [
      'La versión de la app ahora se ve al pie del menú. Al tocarla, te cuenta qué cambió en las últimas cuatro versiones.',
      '«Mis finanzas» pasa a la cabecera, al lado de «Salir», y ya no tapa el contenido.',
      'En Plan de cuentas, el botón «Nueva cuenta por tipo» queda alineado y un aviso cuenta cuántas cuentas desactivadas están ocultas.',
    ],
  },
  {
    version: '0.0.5',
    fecha: '24/12/2026',
    cambios: [
      'Los archivos grandes de Fudo se importan más rápido.',
      'Si un renglón no se puede cargar, se frena la carga completa y no queda nada a medias.',
      'Cuando todo lo nuevo cae en meses cerrados, un aviso claro explica que no se importó ningún renglón nuevo.',
    ],
  },
  {
    version: '0.0.4',
    fecha: '24/12/2026',
    cambios: [
      'Importar Fudo va en tres pasos: Ventas, Gastos y Movimientos de caja, con un resumen final que dice qué entró y qué falta resolver.',
      'Se puede saltear un paso o volver a uno anterior. Si el archivo es de otro paso, te dice en cuál va.',
      'Si se corta la conexión, reintentar el mismo archivo no lo carga dos veces.',
      'Quien tiene acceso de solo lectura ve una explicación en lugar del formulario.',
    ],
  },
  {
    version: '0.0.3',
    fecha: '24/12/2026',
    cambios: [
      'Si un archivo de Fudo trae pagos que ya estaban cargados, entran solo los nuevos y la pantalla dice cuántos ya estaban.',
      'Si un pago cambió o se canceló después de cargado, no se toca y queda para revisar.',
      'Si una venta ya tenía una anulación cargada y llega otra anulación distinta, tampoco entra y se avisa para revisarla.',
    ],
  },
];

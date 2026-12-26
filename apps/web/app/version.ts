// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.18';

export type VersionConCambios = {
  version: string;
  fecha: string;
  cambios: readonly string[];
};

export const ULTIMAS_VERSIONES: readonly VersionConCambios[] = [
  {
    version: VERSION_ACTUAL,
    fecha: '26/12/2026',
    cambios: [
      'Desde lo frenado en la Bandeja podés responder juntas las propinas de Mercado Pago: elegís cuáles, hasta 500 por vez. Ninguna viene marcada.',
      'Las que no se pueden responder juntas quedan aparte, y las que no se registran se muestran sumadas por medio de pago.',
      'Si respondés «No sé / no», quedan pendientes y sus días siguen frenados. Si algo cambió mientras las mirabas, no se guarda nada.',
    ],
  },
  {
    version: '0.0.17',
    fecha: '26/12/2026',
    cambios: [
      'Si falta anotar algo de tu negocio en «Mis finanzas», la app te lo avisa y te lleva a confirmarlo antes de cargar el stock o cambiar el inicio del libro.',
    ],
  },
  {
    version: '0.0.16',
    fecha: '26/12/2026',
    cambios: [
      'Desde la Bandeja abrís cada día de ventas de Fudo y ves sus ventas y el total de cada medio de pago con su cuenta.',
      'Lo frenado va agrupado por motivo. Si una venta está en revisión, podés confirmar el resto del día y esa venta queda aparte.',
      'Un día con diferencia de Mercado Pago se confirma con un sí aparte, después de ver los números. Si algo cambió mientras lo mirabas, no se confirma nada.',
    ],
  },
  {
    version: '0.0.15',
    fecha: '26/12/2026',
    cambios: [
      'Los botones principales de «Mis finanzas» se ven en color, como en el resto de la app.',
    ],
  },
];

// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.17';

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
  {
    version: '0.0.14',
    fecha: '25/12/2026',
    cambios: [
      'El efectivo en otras monedas puede quedar en dólares: en la carga manual ves la cuenta en USD, usás la cotización BNA vendedor del día y ves cuánto equivale en pesos antes de guardar.',
      'Vender o pagar con dólares todavía no está disponible: la pantalla lo avisa y no deja guardar. El plan de cuentas y el libro mayor muestran la moneda y los dos importes.',
      'Si la cuenta que ya tenía pesos no se convierte, podés crear «Efectivo en dólares»; los medios de pago solo ofrecen cuentas en pesos.',
    ],
  },
];

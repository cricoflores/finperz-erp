// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.27';

export type VersionConCambios = {
  version: string;
  fecha: string;
  cambios: readonly string[];
};

export const ULTIMAS_VERSIONES: readonly VersionConCambios[] = [
  {
    version: VERSION_ACTUAL,
    fecha: '27/12/2026',
    cambios: [
      'Si un negocio arrancó debiendo más de lo que tenía, «Mis finanzas» te avisa en el retiro pendiente cuánto te queda puesto y hasta cuánto podés pedir hoy como devolución.',
      'Ese límite no impide retirar ganancias, y podés corregir la devolución antes de confirmar.',
    ],
  },
  {
    version: '0.0.26',
    fecha: '26/12/2026',
    cambios: [
      'La app usa menos conexiones a la vez, para que aparezca menos el cartel de error al cargar.',
    ],
  },
  {
    version: '0.0.25',
    fecha: '26/12/2026',
    cambios: [
      'El chat de «Mis finanzas» propone los pases entre tus cuentas, y vos los confirmás.',
      'Si el mensaje es dudoso, te avisa con un texto claro y no arma ninguna propuesta.',
      'Los gastos con tarjeta, los pagos de tarjeta, los ingresos y los gastos por transferencia siguen igual.',
    ],
  },
  {
    version: '0.0.24',
    fecha: '26/12/2026',
    cambios: [
      'La pregunta «¿Tu negocio maneja propinas?» se responde una sola vez: aparece en el alta y, si queda pendiente, en Inicio para la persona dueña.',
      'Configuración › Propinas permite activar o desactivar las propinas con confirmación, muestra el estado y el último cambio, y explica qué falta resolver antes de desactivarlas.',
      'Con las propinas desactivadas se ocultan sus tarjetas y cuentas de los selectores; en el detalle del día de Fudo se muestra una línea con la propina informada, sin frenar la venta.',
    ],
  },
];

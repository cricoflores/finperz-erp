// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.28';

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
      'Si todavía no estás inscripto en ningún impuesto, podés empezar igual: elegís «Todavía no estoy inscripto», abrís tu libro y registramos compras y ventas por el total.',
      'Cuando te inscribas, cargás tu CUIT, tu condición y desde cuándo rige. El Inicio te lo recuerda sin frenarte.',
    ],
  },
  {
    version: '0.0.27',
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
];

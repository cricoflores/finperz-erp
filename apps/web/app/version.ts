// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.21';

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
      'El chat de «Mis finanzas» trabaja solo en pesos: si mencionás dólares o una cuenta en dólares, te avisa y no arma ninguna propuesta.',
      'Si el mensaje mezcla una cuenta en pesos y otra en dólares o no se entiende qué cuenta quisiste usar, te pide el nombre completo de una cuenta en pesos. Cargar movimientos en pesos sigue igual.',
    ],
  },
  {
    version: '0.0.20',
    fecha: '26/12/2026',
    cambios: [
      'En «Inicio del libro», si tu historia fiscal no cubre el día nuevo, podés cargar la condición anterior ahí mismo, sin perder los saldos que ya escribiste.',
      'Antes de guardar ves un resumen y a qué otros negocios alcanza. Una vez guardada, esa condición no se puede corregir ni borrar.',
      'Si cambia la forma de valuar el stock recontado (con o sin IVA), te avisa para que revises el total: no se cambia solo.',
      'Si en alguno de los días que sumás eras Responsable Inscripto, o hay una condición que el sistema no reconoce, te lo dice y no deja adelantar el inicio.',
    ],
  },
  {
    version: '0.0.19',
    fecha: '26/12/2026',
    cambios: [
      'Las cuentas en dólares de «Mis finanzas» muestran su saldo en US$ y, debajo, los pesos que representaban al cargar los movimientos, sin cambiar con la cotización del día.',
      'Al confirmar un ajuste de inversión, en «Cómo quedó tu patrimonio», el «Total en pesos» suma solo las cuentas en pesos. Las cuentas de otra moneda con saldo van aparte, en «Fuera del total en pesos».',
      'El control de ese cuadro también contempla las cuentas en dólares, con los pesos registrados al cargar.',
      'Las cuentas en dólares sin rol ni tipo de cuenta aparecen si tienen saldo; si son de pasivo, dicen «Saldo a pagar». «Saldos iniciales» y «Cargar movimiento» trabajan en pesos y avisan que las cuentas en dólares no se ofrecen ahí.',
    ],
  },
  {
    version: '0.0.18',
    fecha: '26/12/2026',
    cambios: [
      'Desde lo frenado en la Bandeja podés responder juntas las propinas de Mercado Pago: elegís cuáles, hasta 500 por vez. Ninguna viene marcada.',
      'Las que no se pueden responder juntas quedan aparte, y las que no se registran se muestran sumadas por medio de pago.',
      'Si respondés «No sé / no», quedan pendientes y sus días siguen frenados. Si algo cambió mientras las mirabas, no se guarda nada.',
    ],
  },
];

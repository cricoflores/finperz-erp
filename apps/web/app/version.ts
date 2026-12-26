// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.23';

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
      'Cuando una diferencia entre el negocio y «Mis finanzas» no se corrige sola, ves el detalle de cómo se arma el saldo de cada cuenta y el motivo real.',
      'Si la diferencia se explica por cargas a mano, el aviso dice en qué cuenta se cargaron; si hay varias cuentas, cada motivo nombra la suya.',
      'Si el detalle no cierra contra el saldo esperado, se muestran solo los dos saldos, sin el detalle.',
    ],
  },
  {
    version: '0.0.22',
    fecha: '26/12/2026',
    cambios: [
      'Si el stock inicial se rechaza, queda marcado el modo que tenías abierto y se conservan los datos escritos para corregir y volver a enviar.',
    ],
  },
  {
    version: '0.0.21',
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
];

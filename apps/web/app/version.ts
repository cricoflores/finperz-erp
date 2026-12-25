// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.12';

export type VersionConCambios = {
  version: string;
  fecha: string;
  cambios: readonly string[];
};

export const ULTIMAS_VERSIONES: readonly VersionConCambios[] = [
  {
    version: VERSION_ACTUAL,
    fecha: '25/12/2026',
    cambios: [
      'En Mis finanzas ves la inversión del negocio antes y después, con la fecha del ajuste, y confirmás vos antes de registrar nada.',
      'Si el capital del negocio queda negativo, te avisa y podés registrar la inversión igual. Si hay una diferencia que no se corrige sola, te muestra los importes sin botón para cambiarla.',
      'Al terminar, «Cómo quedó tu patrimonio» muestra tus cuentas y el «Total en pesos»; si cierra, también el patrimonio inicial más las ganancias de negocios.',
    ],
  },
  {
    version: '0.0.11',
    fecha: '25/12/2026',
    cambios: [
      'La Bandeja agrupa las ventas de Fudo por día: elegís días listos, ves los totales que calcula el servidor y confirmás varios días de una vez. Las ventas con medios mezclados y las anulaciones siguen pidiendo revisión.',
      'El botón «Seleccionar todos los días listos» elige solo los días listos y, si hay días elegidos fuera de lo que ves, te pide un sí aparte.',
      'Se retiró la confirmación en lote por mes: ahora elegís días concretos. Gastos y movimientos de caja siguen como antes.',
    ],
  },
  {
    version: '0.0.10',
    fecha: '25/12/2026',
    cambios: [
      'Configuración suma «Inicio del libro»: podés adelantar la fecha de inicio del negocio, volver a cargar los saldos y revisar el cambio antes de confirmar.',
      'Avisa si faltan datos o hay un bloqueo y, si se corta la conexión, reintentar no duplica el cambio.',
      'En las ventas de Fudo, las propinas con efectivo, tarjeta, delivery, transferencia o banco se informan aparte y ya no frenan la confirmación del día; las de Mercado Pago siguen pidiendo revisión.',
    ],
  },
  {
    version: '0.0.9',
    fecha: '25/12/2026',
    cambios: [
      '«Medios de pago» ahora se llama «Configuración de Fudo» y la dirección anterior sigue llevando a la misma pantalla.',
      'Los medios que faltan asignar aparecen primero, con cuántas ventas y cuántos días frenan en la bandeja.',
      'La guía de destino te orienta según el tipo de cuenta y avisa si una billetera apunta a la cuenta disponible en vez de la cuenta a cobrar.',
    ],
  },
];

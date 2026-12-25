// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.11';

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
  {
    version: '0.0.8',
    fecha: '24/12/2026',
    cambios: [
      'En Arqueos de caja, junto a «Efectivo contado» te recuerda contar sin las propinas en efectivo: no se registran en el libro.',
      'Si las propinas en efectivo quedaron en el cajón, te pide apartarlas antes de contar.',
    ],
  },
];

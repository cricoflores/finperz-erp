// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.13';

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
      'En Cierre del mes, la persona dueña ya puede descartar un cierre preparado que todavía no se aprobó, aunque falte el stock inicial o haya un mes anterior pendiente.',
      'No se toca ningún movimiento ni el stock: el mes sigue abierto y se muestran los otros meses preparados.',
      'Queda registrado quién descartó, cuándo, el libro y el mes, y quién había preparado el pedido.',
    ],
  },
  {
    version: '0.0.12',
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
];

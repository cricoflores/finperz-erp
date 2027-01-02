// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.45';

export type VersionConCambios = {
  version: string;
  fecha: string;
  cambios: readonly string[];
};

export const ULTIMAS_VERSIONES: readonly VersionConCambios[] = [
  {
    version: VERSION_ACTUAL,
    fecha: '02/01/2027',
    cambios: [
      'Si el negocio revierte un movimiento que ya confirmaste en «Mis finanzas», ahora ves un aviso en «Mis finanzas» con el negocio, la fecha y el importe.',
      'Desde ese aviso podés revertir tu lado personal con confirmación y elegir la fecha de la reversa.',
    ],
  },
  {
    version: '0.0.44',
    fecha: '30/12/2026',
    cambios: [
      'Movimientos financieros varios ya está disponible en el menú: ahí anotás la plata que puso un socio y los pases entre la caja local y la caja administración, y ves cuánto debería haber en Caja administración.',
      'El Cierre conecta esos dos accesos y abre cada formulario vacío.',
    ],
  },
  {
    version: '0.0.43',
    fecha: '30/12/2026',
    cambios: [
      'En un negocio con Fudo, «Mis finanzas», «Salida a una persona» y el Libro diario ya no mueven la caja local: para el efectivo fuera de Fudo, usá Caja administración.',
      'En Movimientos, la caja local deja de ofrecerse para cargar a mano en negocios con Fudo, pero sigue en el filtro para consultar el historial.',
    ],
  },
  {
    version: '0.0.42',
    fecha: '30/12/2026',
    cambios: [
      'En cada cliente o proveedor, al registrar un pago o cobro primero elegís si sale de la caja local o de Caja administración. La caja local se mueve desde Fudo y lleva a la Bandeja filtrada; con Caja administración ves cómo queda la caja y un aviso si algún día queda en negativo.',
      'El Cierre suma la tarjeta y el control de Caja administración sin días en negativo: frena si quedó negativa, muestra los movimientos del mes y los caminos para corregirla.',
    ],
  },
];

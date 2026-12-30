// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.43';

export type VersionConCambios = {
  version: string;
  fecha: string;
  cambios: readonly string[];
};

export const ULTIMAS_VERSIONES: readonly VersionConCambios[] = [
  {
    version: VERSION_ACTUAL,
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
  {
    version: '0.0.41',
    fecha: '29/12/2026',
    cambios: [
      'Cuando una cuenta empieza a llevar stock, elegís desde qué mes se cuenta, entre los que siguen sin cerrar. Ves cuánto podés pasar de Mercaderías e insumos.',
    ],
  },
  {
    version: '0.0.40',
    fecha: '29/12/2026',
    cambios: [
      'En Inicio, antes del primer movimiento, ya podés importar desde Fudo o cargar desde una planilla; los pendientes se ven con un círculo en lugar de tilde.',
      'En la Bandeja, el aviso de pendientes queda al día y las ventas con la propina sin revisar lo dicen en lugar de «Sin cuenta propuesta».',
      'El mapa y el menú dejan ver las etiquetas en palabras claras.',
    ],
  },
];

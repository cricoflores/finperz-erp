// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.40';

export type VersionConCambios = {
  version: string;
  fecha: string;
  cambios: readonly string[];
};

export const ULTIMAS_VERSIONES: readonly VersionConCambios[] = [
  {
    version: VERSION_ACTUAL,
    fecha: '29/12/2026',
    cambios: [
      'En Inicio, antes del primer movimiento, ya podés importar desde Fudo o cargar desde una planilla; los pendientes se ven con un círculo en lugar de tilde.',
      'En la Bandeja, el aviso de pendientes queda al día y las ventas con la propina sin revisar lo dicen en lugar de «Sin cuenta propuesta».',
      'El mapa y el menú dejan ver las etiquetas en palabras claras, y al abrir el libro las columnas dicen «Lo que tenés» y «Lo que debés y tu capital».',
    ],
  },
  {
    version: '0.0.39',
    fecha: '29/12/2026',
    cambios: [
      'En la Bandeja, el pie de los grupos «Por regla» ya no tapa los movimientos en el celular ni en los grupos cortos de la computadora.',
    ],
  },
  {
    version: '0.0.38',
    fecha: '29/12/2026',
    cambios: [
      'Solo en el ambiente de pruebas: la persona dueña puede reiniciar la empresa desde Configuración, con todo o solo los movimientos. Antes de confirmar ves qué sale y qué cambia en «Mis finanzas».',
    ],
  },
  {
    version: '0.0.37',
    fecha: '29/12/2026',
    cambios: [
      'Ya podés registrar lo que te paga un cliente, lo que le pagás a un proveedor y las compras o servicios que quedan sin pagar. Entrás en su cuenta y elegís el botón.',
      'Antes de guardar ves cómo queda la cuenta. Si el importe es más que la deuda, te pide confirmarlo y queda como saldo a favor.',
    ],
  },
];

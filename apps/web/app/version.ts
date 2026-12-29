// Fuente única del número visible y del panel «Qué cambió».
// Lo más nuevo va arriba; lo vigente coincide con la primera versión de docs/versiones.md.
export const VERSION_ACTUAL = '0.0.38';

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
  {
    version: '0.0.35',
    fecha: '29/12/2026',
    cambios: [
      'Ya podés cargar clientes y proveedores: con el nombre alcanza, y su cuenta corriente se crea sola.',
      'Si alguien está al día, lo podés desactivar al entrar en su cuenta. No se borra nada y lo reactivás cuando quieras.',
    ],
  },
  {
    version: '0.0.34',
    fecha: '28/12/2026',
    cambios: [
      'En la Bandeja, los pendientes que tomaron la cuenta de una regla se ven juntos y los confirmás en un solo paso.',
      'Podés destildar los que no van: quedan pendientes. Los que todavía no se pueden confirmar aparecen aparte, con el motivo. Unos y otros se resuelven con «Resolver aparte».',
    ],
  },
];

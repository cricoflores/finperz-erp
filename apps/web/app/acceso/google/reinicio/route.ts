import { manejarVueltaReinicio } from '../../../../auth/reinicio';

// Vuelta de Google para empezar de cero con una empresa. El ingreso normal sigue en /acceso/google.
export async function GET(pedido: Request) {
  return manejarVueltaReinicio(pedido);
}

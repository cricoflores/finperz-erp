import { cookies } from 'next/headers';
import { crearAuth } from '../../../auth/cliente';
import { manejarVueltaGoogle } from '../../../auth/google';

export async function GET(pedido: Request) {
  const almacen = await cookies();
  return manejarVueltaGoogle(pedido, crearAuth, almacen.getAll());
}

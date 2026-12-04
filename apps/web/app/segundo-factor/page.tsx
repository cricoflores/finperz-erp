import { redirect } from 'next/navigation';
import { authDePantalla, leerPersona } from '../../auth/sesion';
import { Disposicion } from '../disposicion';
import { SegundoFactor } from './formulario';

export default async function PaginaDeSegundoFactor() {
  if (await leerPersona()) redirect('/');
  const auth = await authDePantalla();
  const { data, error } = await auth.mfa.listFactors();
  if (error) redirect('/entrar');
  return (
    <Disposicion vista="acceso">
      <SegundoFactor factorVerificado={data.totp[0]?.id} />
    </Disposicion>
  );
}

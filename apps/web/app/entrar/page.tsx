import { redirect } from 'next/navigation';
import { leerPersona } from '../../auth/sesion';
import { Disposicion } from '../disposicion';
import { FormularioDeIngreso } from './formulario';

export default async function Entrar() {
  if (await leerPersona()) redirect('/');
  return (
    <Disposicion vista="acceso">
      <h1 className="display">Entrá a tu cuenta.</h1>
      <FormularioDeIngreso />
    </Disposicion>
  );
}

import { redirect } from 'next/navigation';
import { errorDeIngresoGoogle, ingresoGoogleHabilitado } from '../../auth/google';
import { leerPersona } from '../../auth/sesion';
import { Disposicion } from '../disposicion';
import { FormularioDeIngreso } from './formulario';

type ParametrosDeBusqueda = Promise<{ error?: string | string[] }>;

export default async function Entrar({ searchParams }: { searchParams?: ParametrosDeBusqueda }) {
  if (await leerPersona()) redirect('/');
  const parametros = searchParams ? await searchParams : undefined;
  const errorInicial = parametros?.error === 'google' ? errorDeIngresoGoogle : undefined;
  return (
    <Disposicion vista="acceso">
      <h1 className="display">Entrá a tu cuenta.</h1>
      <FormularioDeIngreso
        googleHabilitado={ingresoGoogleHabilitado()}
        errorInicial={errorInicial}
      />
    </Disposicion>
  );
}

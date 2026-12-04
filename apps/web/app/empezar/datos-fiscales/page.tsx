import { consultarSujeto, ErrorOperacion } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { leerCuestionario, rutaDelPaso } from '../cuestionario';
import { FormularioDatosFiscales } from './formulario';

type SujetoConsultado = {
  id: string;
  nombre: string;
  tipo: 'persona_humana' | 'persona_juridica';
  cuit: string | null;
};

export default async function DatosFiscales({ searchParams }: { searchParams: Promise<{ sujeto?: string }> }) {
  const { persona, cuestionario } = await leerCuestionario();
  if (!cuestionario.negocio) redirect(cuestionario.siguiente_paso ? rutaDelPaso[cuestionario.siguiente_paso] : '/empezar');
  if (!cuestionario.sujeto) redirect('/empezar/resumen');

  const { sujeto: parametro } = await searchParams;
  const sujetoId = typeof parametro === 'string' && parametro.trim() ? parametro.trim() : cuestionario.sujeto.id;

  let sujeto: SujetoConsultado;
  try {
    sujeto = (await consultarSujeto(persona, sujetoId, null)) as unknown as SujetoConsultado;
  } catch (error) {
    if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
    const mensaje = error instanceof ErrorOperacion ? error.message : 'No pudimos cargar los datos del negocio.';
    return (
      <Disposicion vista="recorrido">
        <VistaDeSesion>
          <p className="etiqueta">Datos fiscales</p>
          <h1 className="titulo">Completá tus datos fiscales</h1>
          <div className="error" role="alert"><p>{mensaje}</p></div>
          <div className="acciones">
            <Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link>
          </div>
        </VistaDeSesion>
      </Disposicion>
    );
  }

  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <p className="etiqueta">Datos fiscales</p>
        <h1 className="titulo">Completá los datos fiscales de {sujeto.nombre}</h1>
        <p className="bajada">Con el CUIT y la condición en IVA dejamos listo el seguimiento impositivo de tu contribuyente.</p>
        <FormularioDatosFiscales sujetoId={sujeto.id} esSociedad={sujeto.tipo === 'persona_juridica'}
          cuitInicial={sujeto.cuit ?? ''} avisoDeArca={cuestionario.arca.aviso} />
      </VistaDeSesion>
    </Disposicion>
  );
}

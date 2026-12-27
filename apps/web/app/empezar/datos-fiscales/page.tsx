import { consultarSujeto, ErrorOperacion } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { listarLibrosVisibles } from '../../libro-actual';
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
  const { sujeto: parametro } = await searchParams;
  const pedido = typeof parametro === 'string' && parametro.trim() ? parametro.trim() : null;
  const visibles = await listarLibrosVisibles(persona);
  let sujetoId: string | null = pedido ?? cuestionario.sujeto?.id ?? null;
  if (!sujetoId && !cuestionario.negocio) sujetoId = visibles.find((v) => v.esDueno)?.sujetoId ?? null;
  if (!sujetoId) {
    if (!cuestionario.negocio) redirect(cuestionario.siguiente_paso ? rutaDelPaso[cuestionario.siguiente_paso] : '/empezar');
    redirect('/empezar/resumen');
  }

  const visible = visibles.find((v) => v.sujetoId === sujetoId);
  if (!visible?.esDueno) {
    return (
      <Disposicion vista="recorrido">
        <VistaDeSesion>
          <p className="etiqueta">Datos fiscales</p>
          <h1 className="titulo">Completá tus datos fiscales</h1>
          <div className="error" role="alert"><p>Solo la persona dueña del negocio puede cargar sus datos fiscales.</p></div>
          <div className="acciones">
            <Link className="boton boton--secundario" href="/">Volver al inicio</Link>
          </div>
        </VistaDeSesion>
      </Disposicion>
    );
  }

  const atras = cuestionario.negocio ? '/empezar/resumen' : `/?sujeto=${encodeURIComponent(sujetoId)}`;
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
            <Link className="boton boton--secundario" href={atras}>Volver</Link>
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
        <p className="bajada">Indicá desde cuándo rige la condición y completá el CUIT. Con eso dejamos listo el seguimiento impositivo de tu contribuyente.</p>
        <FormularioDatosFiscales key={sujeto.id} sujetoId={sujeto.id} esSociedad={sujeto.tipo === 'persona_juridica'}
          cuitInicial={sujeto.cuit ?? ''} avisoDeArca={cuestionario.arca.aviso} atras={atras} />
      </VistaDeSesion>
    </Disposicion>
  );
}

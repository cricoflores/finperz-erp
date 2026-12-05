import { consultarEstructura, ErrorOperacion } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { leerCuestionario, rutaDelPaso } from '../cuestionario';
import { EncabezadoDePaso, Pasos } from '../pasos';
import { FormularioEstructura, type CuentaMixta, type EstructuraGuardada } from './formulario';

type VistaEstructura = {
  sujeto_id: string;
  nombre: string;
  estructura: EstructuraGuardada | null;
  siguiente_paso: 'negocio' | 'estructura' | null;
  catalogo: { bancos: string[]; billeteras: string[] };
  cuentas: (CuentaMixta & { uso_mixto: boolean })[];
  delivery_anotado: string[];
  avisos: string[];
};

export default async function PasoEstructura({ searchParams }: { searchParams: Promise<{ sujeto?: string }> }) {
  const { persona, cuestionario } = await leerCuestionario();
  if (!cuestionario.negocio) redirect(cuestionario.siguiente_paso ? rutaDelPaso[cuestionario.siguiente_paso] : '/empezar');
  if (!cuestionario.sujeto) redirect('/empezar/resumen');

  const { sujeto: parametro } = await searchParams;
  const sujetoId = typeof parametro === 'string' && parametro.trim() ? parametro.trim() : cuestionario.sujeto.id;

  let vista: VistaEstructura;
  try {
    vista = (await consultarEstructura(persona, sujetoId)) as unknown as VistaEstructura;
  } catch (error) {
    if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
    const mensaje = error instanceof ErrorOperacion ? error.message : 'No pudimos cargar la estructura del negocio.';
    return (
      <Disposicion vista="recorrido">
        <VistaDeSesion>
          <Pasos actual={4} />
          <EncabezadoDePaso numero={4} titulo="Tu estructura"
            bajada="Dónde vendés, con qué cobrás y dónde cae la plata. Con esto dibujamos tu mapa." />
          <div className="error" role="alert"><p>{mensaje}</p></div>
          <div className="acciones">
            <Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link>
          </div>
        </VistaDeSesion>
      </Disposicion>
    );
  }

  if (vista.siguiente_paso === 'negocio') {
    redirect(`/empezar/negocio?sujeto=${encodeURIComponent(sujetoId)}`);
  }

  const esPrincipal = sujetoId === cuestionario.sujeto.id;
  const puedeAgregarEmpresas = esPrincipal && vista.estructura === null && (cuestionario.otros_negocios?.length ?? 0) === 0;
  const esMonotributo = esPrincipal && cuestionario.sujeto.condicion === 'monotributo';

  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <Pasos actual={4} />
        <EncabezadoDePaso numero={4} titulo={esPrincipal ? 'Tu estructura' : `Tu estructura · ${vista.nombre}`}
          bajada="Dónde vendés, con qué cobrás y dónde cae la plata. Con esto dibujamos tu mapa." />
        <FormularioEstructura
          sujetoId={vista.sujeto_id}
          nombreNegocio={vista.nombre}
          puedeAgregarEmpresas={puedeAgregarEmpresas}
          esMonotributo={esMonotributo}
          estructuraInicial={vista.estructura}
          catalogo={vista.catalogo}
          cuentasMixtas={vista.cuentas.filter((c) => c.uso_mixto)}
          deliveryAnotado={vista.delivery_anotado}
          avisosServidor={vista.avisos}
        />
      </VistaDeSesion>
    </Disposicion>
  );
}

import {
  consultarEstructura, consultarMapaCobro, consultarSujeto, ErrorOperacion, listarCuentas, type CaminoCobro,
  type CuentaPlanMapa, type CuentaUsoMixtoMapa,
} from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Disposicion } from '../../disposicion';
import { VistaDeSesion } from '../../historial';
import { leerCuestionario, rutaDelPaso } from '../cuestionario';
import { type CuentaMixta, type EstructuraGuardada } from '../estructura/formulario';
import { EncabezadoDePaso, Pasos } from '../pasos';
import { FormularioMapa } from './formulario';

type VistaEstructura = {
  sujeto_id: string; nombre: string; libro_id: string; estructura: EstructuraGuardada | null;
  siguiente_paso: 'negocio' | 'estructura' | null; cuentas: (CuentaMixta & { uso_mixto: boolean })[]; avisos: string[];
};
type VistaMapa = { libro_id: string; caminos: CaminoCobro[]; cantidad_controles: number; avisos?: string[] };

const Marco = ({ children }: { children: ReactNode }) => (
  <Disposicion vista="recorrido"><VistaDeSesion><Pasos actual={5} />{children}</VistaDeSesion></Disposicion>
);
const BAJADA = 'Cada flecha es un paso donde la plata puede perderse o demorarse. Por eso cada flecha numerada es un control de tu cierre';
function ErrorMapa({ mensaje }: { mensaje: string }) {
  return (
    <Marco>
      <EncabezadoDePaso numero={5} titulo="Tu mapa" bajada={`${BAJADA}.`} />
      <div className="error" role="alert"><p>{mensaje}</p></div>
      <div className="acciones"><Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link></div>
    </Marco>
  );
}

export default async function PasoMapa({ searchParams }: { searchParams: Promise<{ sujeto?: string }> }) {
  const { persona, cuestionario } = await leerCuestionario();
  if (!cuestionario.negocio) redirect(cuestionario.siguiente_paso ? rutaDelPaso[cuestionario.siguiente_paso] : '/empezar');
  if (!cuestionario.sujeto) {
    return (
      <Marco>
        <EncabezadoDePaso numero={5} titulo="Por dónde entra la plata" bajada="Sin un negocio cargado no hay mapa de cobro que armar." />
        <p className="aviso">
          No cargaste un negocio, así que no hay mapa de cobro.{' '}
          <Link className="enlace" href="/empezar/negocio">Volver a Tu negocio</Link>.
        </p>
        <div className="acciones"><Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link></div>
      </Marco>
    );
  }

  const { sujeto: parametro } = await searchParams;
  const sujetoId = typeof parametro === 'string' && parametro.trim() ? parametro.trim() : cuestionario.sujeto.id;
  const esPrincipal = sujetoId === cuestionario.sujeto.id;
  const rutaEstructura = esPrincipal ? '/empezar/estructura' : `/empezar/estructura?sujeto=${encodeURIComponent(sujetoId)}`;
  let vista: VistaEstructura;
  try {
    vista = (await consultarEstructura(persona, sujetoId)) as unknown as VistaEstructura;
  } catch (error) {
    if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
    return <ErrorMapa mensaje={error instanceof ErrorOperacion ? error.message : 'No pudimos cargar el mapa de cobro.'} />;
  }
  if (vista.siguiente_paso === 'negocio') redirect(`/empezar/negocio?sujeto=${encodeURIComponent(sujetoId)}`);
  if (!vista.estructura) {
    return (
      <Marco>
        <EncabezadoDePaso numero={5} titulo={esPrincipal ? 'Tu mapa' : `Tu mapa · ${vista.nombre}`} bajada={BAJADA} />
        <p className="aviso">
          Antes de armar tu mapa completá Tu estructura (bancos, billeteras y cobros).{' '}
          <Link className="enlace" href={rutaEstructura}>Cargar tu estructura</Link>.
        </p>
        <div className="acciones">
          <Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link>
          <Link className="boton boton--fuego" href={rutaEstructura}>Cargar tu estructura</Link>
        </div>
      </Marco>
    );
  }

  let mapa: VistaMapa;
  let plan: CuentaPlanMapa[];
  let esServicios: boolean;
  try {
    const [mapaVisto, planVisto, detalle] = await Promise.all([
      consultarMapaCobro(persona, vista.libro_id) as Promise<VistaMapa>,
      listarCuentas(persona, vista.libro_id) as Promise<CuentaPlanMapa[]>,
      esPrincipal ? Promise.resolve(null) : consultarSujeto(persona, sujetoId, null),
    ]);
    mapa = mapaVisto;
    plan = planVisto;
    esServicios = (esPrincipal ? cuestionario.sujeto.tipo_negocio : (detalle as { tipo_negocio?: string | null } | null)?.tipo_negocio) === 'servicios';
  } catch (error) {
    if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
    return <ErrorMapa mensaje={error instanceof ErrorOperacion ? error.message : 'No pudimos cargar el mapa de cobro.'} />;
  }
  const mixtas: CuentaUsoMixtoMapa[] = esPrincipal
    ? (cuestionario.sujeto.uso_mixto ?? []).map((cuenta) => ({ nombre: cuenta.nombre }))
    : vista.cuentas.filter((cuenta) => cuenta.uso_mixto).map((cuenta) => ({ nombre: cuenta.nombre }));
  const avisos = [...new Set([...(vista.avisos ?? []), ...(mapa.avisos ?? [])])];

  return (
    <Marco>
      <EncabezadoDePaso numero={5} titulo={`Por dónde entra la plata de ${vista.nombre}`}
        bajada={`${BAJADA}: finperz compara las dos puntas y te avisa si no coinciden.`} />
      <FormularioMapa libroId={vista.libro_id} estructura={vista.estructura} mixtas={mixtas} plan={plan}
        caminosGuardados={mapa.caminos} cantidadGuardada={mapa.cantidad_controles} avisos={avisos}
        rutaEstructura={rutaEstructura} sujetoId={esPrincipal ? null : sujetoId} claveInicial={randomUUID()}
        esServicios={esServicios} />
    </Marco>
  );
}

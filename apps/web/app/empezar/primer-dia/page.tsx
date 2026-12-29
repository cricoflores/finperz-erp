import { consultarApertura, consultarCotizacionApertura, consultarPropinasLibro, consultarSujeto, ErrorOperacion, listarCuentas } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Disposicion } from '../../disposicion';
import { formatearCentavos } from '../../formato-dinero';
import { VistaDeSesion } from '../../historial';
import { enArgentino } from '../../tablero';
import { leerCuestionario, rutaDelPaso } from '../cuestionario';
import { EncabezadoDePaso, Pasos } from '../pasos';
import { formatearTasa, primerDiaMesArgentino, sumarDiasAFecha, type CotizacionAperturaVista } from './dinero';
import { FormularioPrimerDia, type CuentaExtraOpcion, type FilaApertura } from './formulario';

type VistaSujeto = {
  id: string;
  nombre: string;
  tipo_negocio?: string | null;
  libros: { id: string; sin_inscripcion_previa?: boolean }[];
  condicion_fiscal: { desde?: string } | null;
};

type LineaAbierta = {
  fila: string;
  codigo: string;
  nombre: string;
  debe_centavos?: string;
  haber_centavos?: string;
  moneda?: string;
  importe_original_centavos?: string;
  cotizacion?: CotizacionAperturaVista;
};

type VistaApertura =
  | {
    libro_id: string;
    abierto: true;
    fecha_arranque: string;
    asiento_id: string;
    lineas: LineaAbierta[];
  }
  | {
    libro_id: string;
    abierto: false;
    fecha_arranque_provisoria: string | null;
    pendientes: string[];
    filas: FilaApertura[];
  };

type CuentaPlan = {
  codigo: string;
  nombre: string;
  tipo: string;
  naturaleza: string;
  moneda: string | null;
  imputable: boolean;
  activa: boolean;
  rol: string | null;
};

export default async function PrimerDia({ searchParams }: { searchParams: Promise<{ sujeto?: string }> }) {
  const { persona, cuestionario } = await leerCuestionario();
  if (!cuestionario.negocio) redirect(cuestionario.siguiente_paso ? rutaDelPaso[cuestionario.siguiente_paso] : '/empezar');
  if (!cuestionario.sujeto) {
    return (
      <Disposicion vista="recorrido">
        <VistaDeSesion>
          <Pasos actual={7} />
          <EncabezadoDePaso
            numero={7}
            titulo="¿Desde qué día llevás finperz?"
            bajada="Sin un negocio cargado no hay apertura que armar."
          />
          <p className="aviso">
            No cargaste un negocio, así que no hay apertura que armar.{' '}
            <Link className="enlace" href="/empezar/negocio">Volver a Tu negocio</Link>.
          </p>
          <div className="acciones">
            <Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link>
          </div>
        </VistaDeSesion>
      </Disposicion>
    );
  }

  const { sujeto: parametro } = await searchParams;
  const sujetoId = typeof parametro === 'string' && parametro.trim() ? parametro.trim() : cuestionario.sujeto.id;
  const esPrincipal = sujetoId === cuestionario.sujeto.id;
  const rutaInicio = esPrincipal ? '/' : `/?sujeto=${encodeURIComponent(sujetoId)}`;
  const querySujeto = esPrincipal ? '' : `?sujeto=${encodeURIComponent(sujetoId)}`;
  const rutaStock = `/empezar/stock${querySujeto}`;
  const rutaMapa = `/empezar/mapa${querySujeto}`;
  let rutaVolver: string;

  let sujeto: VistaSujeto;
  let apertura: VistaApertura;
  let plan: CuentaPlan[];
  let propinasActivadas = true;

  try {
    sujeto = (await consultarSujeto(persona, sujetoId, null)) as unknown as VistaSujeto;
    rutaVolver = sujeto.tipo_negocio === 'servicios' ? rutaMapa : rutaStock;
    const libroId = sujeto.libros[0]?.id;
    if (!libroId) throw new ErrorOperacion('no_encontrado', 'No encontramos el libro de este negocio.');
    const [vistaApertura, cuentas, propinas] = await Promise.all([
      consultarApertura(persona, libroId) as Promise<VistaApertura>,
      listarCuentas(persona, libroId) as Promise<CuentaPlan[]>,
      consultarPropinasLibro(persona, libroId),
    ]);
    apertura = vistaApertura;
    plan = cuentas;
    propinasActivadas = propinas.activadas;
  } catch (error) {
    if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
    const mensaje = error instanceof ErrorOperacion ? error.message : 'No pudimos cargar los datos del primer día.';
    return (
      <Disposicion vista="recorrido">
        <VistaDeSesion>
          <Pasos actual={7} />
          <EncabezadoDePaso
            numero={7}
            titulo="¿Desde qué día llevás finperz?"
            bajada="El libro arranca ese día. Cargá lo que tenías y lo que debías al terminar el día anterior."
          />
          <div className="error" role="alert"><p>{mensaje}</p></div>
          <div className="acciones">
            <Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link>
          </div>
        </VistaDeSesion>
      </Disposicion>
    );
  }

  if (apertura.abierto) {
    return (
      <Disposicion vista="recorrido">
        <VistaDeSesion>
          <Pasos hechos={7} />
          <p className="etiqueta">Paso 7 de 7 · Libro abierto</p>
          <h1 className="titulo">Tu libro ya está abierto.</h1>
          <p className="bajada">
            {sujeto.nombre} arranca el {enArgentino(apertura.fecha_arranque)}, con la apertura cuadrada.
          </p>
          {apertura.lineas.length > 0 && (
            <section className="tarjeta" aria-label="Asiento de apertura">
              <div className="tabla-scroll">
                <table className="tabla-fudo apertura-tabla">
                  <thead>
                    <tr>
                      <th>Cuenta</th>
                      <th className="tabla-num">Lo que tenés</th>
                      <th className="tabla-num">Lo que debés y tu capital</th>
                    </tr>
                  </thead>
                  <tbody>
                    {apertura.lineas.map((linea, idx) => (
                      <tr key={`${linea.codigo}-${idx}`}>
                        <td>
                          {linea.nombre}
                          <div className="cuenta-codigo">{linea.codigo}</div>
                          {linea.cotizacion && linea.importe_original_centavos && (
                            <div className="apertura-detalle">
                              {formatearCentavos(linea.importe_original_centavos, { moneda: 'USD' })} × ${' '}
                              {formatearTasa(linea.cotizacion.valor_millonesimas)} ({linea.cotizacion.tipo} del{' '}
                              {enArgentino(linea.cotizacion.fecha)}, {linea.cotizacion.origen === 'manual' ? 'manual' : linea.cotizacion.fuente})
                              {' '}= {formatearCentavos(linea.debe_centavos ?? linea.haber_centavos ?? '0')}
                            </div>
                          )}
                        </td>
                        <td className="tabla-num monto" data-etiqueta="Lo que tenés">
                          {linea.debe_centavos ? formatearCentavos(linea.debe_centavos) : ''}
                        </td>
                        <td className="tabla-num monto" data-etiqueta="Lo que debés y tu capital">
                          {linea.haber_centavos ? formatearCentavos(linea.haber_centavos) : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
          <div className="acciones">
            <Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link>
            <Link className="boton boton--fuego" href={rutaInicio}>Ir al inicio</Link>
          </div>
        </VistaDeSesion>
      </Disposicion>
    );
  }

  if (apertura.pendientes.includes('estructura')) {
    return (
      <Disposicion vista="recorrido">
        <VistaDeSesion>
          <Pasos actual={7} />
          <EncabezadoDePaso
            numero={7}
            titulo="¿Desde qué día llevás finperz?"
            bajada="Antes de abrir el libro necesitamos conocer tu estructura (bancos, billeteras y cobros)."
          />
          <p className="aviso">Completá Tu estructura primero para armar las filas de tu apertura.</p>
          <div className="acciones">
            <Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link>
            <Link
              className="boton boton--fuego"
              href={esPrincipal ? '/empezar/estructura' : `/empezar/estructura?sujeto=${encodeURIComponent(sujetoId)}`}
            >
              Cargar tu estructura
            </Link>
          </div>
        </VistaDeSesion>
      </Disposicion>
    );
  }

  const codigosEnFilas = new Set(apertura.filas.map((f) => f.codigo));
  const padresConSubcuentasNuevas = new Set(
    apertura.filas.filter((f) => f.nueva && f.padre).map((f) => f.padre),
  );
  if (apertura.pendientes.includes('mapa')) {
    const saldosALiquidar = plan.find((c) => c.rol === 'saldos_a_liquidar');
    if (saldosALiquidar) padresConSubcuentasNuevas.add(saldosALiquidar.codigo);
  }
  const cuentasExtra: CuentaExtraOpcion[] = plan
    .filter((c) => c.imputable && c.activa && (c.tipo === 'activo' || c.tipo === 'pasivo')
      && c.rol !== 'mercaderias' && (propinasActivadas || c.rol !== 'propinas')
      && !codigosEnFilas.has(c.codigo) && !padresConSubcuentasNuevas.has(c.codigo))
    .map((c) => ({
      codigo: c.codigo,
      nombre: c.nombre,
      tipo: c.tipo as 'activo' | 'pasivo',
      naturaleza: c.naturaleza as 'deudora' | 'acreedora',
      moneda: c.moneda ?? 'ARS',
    }));

  const fechaInicial = apertura.fecha_arranque_provisoria ?? primerDiaMesArgentino();
  const condicionFiscalDesde = typeof sujeto.condicion_fiscal?.desde === 'string' ? sujeto.condicion_fiscal.desde : null;

  const cotizacionInicial = await consultarCotizacionApertura(persona, sujetoId, fechaInicial).catch((error: unknown) => {
    if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
    return {
      cotizacion: null as CotizacionAperturaVista | null,
      desde: sumarDiasAFecha(fechaInicial, -7),
      hasta: sumarDiasAFecha(fechaInicial, -1),
    };
  });

  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <Pasos actual={7} />
        <EncabezadoDePaso
          numero={7}
          titulo={esPrincipal ? '¿Desde qué día llevás finperz?' : `Primer día · ${sujeto.nombre}`}
          bajada="El libro arranca ese día. Cargá lo que tenías y lo que debías al terminar el día anterior: con eso armamos la apertura (asiento de apertura)."
        />
        <FormularioPrimerDia
          key={apertura.libro_id}
          libroId={apertura.libro_id}
          sujetoId={sujetoId}
          cotizacionInicial={cotizacionInicial.cotizacion}
          cotizacionDesde={cotizacionInicial.desde}
          cotizacionHasta={cotizacionInicial.hasta}
          fechaInicial={fechaInicial}
          condicionFiscalDesde={condicionFiscalDesde}
          sinInscripcionPrevia={Boolean(sujeto.libros[0]?.sin_inscripcion_previa)}
          filas={apertura.filas}
          cuentasExtra={cuentasExtra}
          pendientes={apertura.pendientes}
          rutaInicio={rutaInicio}
          rutaVolver={rutaVolver}
          rutaStock={rutaStock}
          rutaMapa={rutaMapa}
        />
      </VistaDeSesion>
    </Disposicion>
  );
}

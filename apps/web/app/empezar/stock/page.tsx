import { consultarApertura, consultarStockInicial, consultarSujeto, ErrorOperacion } from '@finperz/motor';
import { randomUUID } from 'node:crypto';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { Disposicion } from '../../disposicion';
import { formatearCentavos } from '../../formato-dinero';
import { VistaDeSesion } from '../../historial';
import { leerCuestionario, rutaDelPaso } from '../cuestionario';
import { EncabezadoDePaso, Pasos } from '../pasos';
import { formatearInputCentavos } from '../primer-dia/dinero';
import { formatearCantidadStock, type UnidadStock } from './dinero';
import { FormularioStock } from './formulario';

type VistaSujeto = {
  id: string; nombre: string; tipo_negocio: string | null; cuit: string | null;
  situacion_fiscal: 'declarada' | 'no_inscripto' | 'despues' | null;
  condicion_fiscal: { condicion?: string } | null; libros: { id: string; fecha_arranque: string; sin_inscripcion_previa?: boolean }[];
};
type StockGuardado = {
  libro_id: string; modo: 'detalle' | 'total' | 'despues' | null; total_centavos: string | null;
  criterio_valuacion: 'ultimo_costo_con_iva' | 'ultimo_costo_sin_iva' | null; asiento_complementario_id: string | null;
  items: { insumo: string; unidad: UnidadStock; cantidad_milesimas: string; costo_unitario_centavos: string; subtotal_centavos: string }[] | null;
};

const BAJADA = 'Contá lo que había en el depósito el día de arranque (lo confirmás en el paso que sigue). Es tu stock inicial: entra en la apertura y es el punto de partida del costo de mercadería. No cuentes lo vencido o roto, ni la cafetera o la heladera: esas van como bienes de uso.';
const CRITERIOS: Record<string, string> = {
  ultimo_costo_con_iva: 'Último costo de compra por el total pagado, con IVA incluido.',
  ultimo_costo_sin_iva: 'Último costo de compra sin IVA (lo recuperás como crédito fiscal).',
};
const Marco = ({ children }: { children: ReactNode }) => (
  <Disposicion vista="recorrido"><VistaDeSesion><Pasos actual={6} />{children}</VistaDeSesion></Disposicion>
);
function ErrorStock({ mensaje }: { mensaje: string }) {
  return (
    <Marco>
      <EncabezadoDePaso numero={6} titulo="Tu stock" bajada={BAJADA} />
      <div className="error" role="alert"><p>{mensaje}</p></div>
      <div className="acciones"><Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link></div>
    </Marco>
  );
}

export default async function PasoStock({ searchParams }: { searchParams: Promise<{ sujeto?: string }> }) {
  const { persona, cuestionario } = await leerCuestionario();
  if (!cuestionario.negocio) redirect(cuestionario.siguiente_paso ? rutaDelPaso[cuestionario.siguiente_paso] : '/empezar');
  if (!cuestionario.sujeto) {
    return (
      <Marco>
        <EncabezadoDePaso numero={6} titulo="Tu stock" bajada="Sin un negocio cargado no hay stock que cargar." />
        <p className="aviso">
          No cargaste un negocio, así que no hay stock que cargar.{' '}
          <Link className="enlace" href="/empezar/negocio">Volver a Tu negocio</Link>.
        </p>
        <div className="acciones"><Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link></div>
      </Marco>
    );
  }

  const { sujeto: parametro } = await searchParams;
  const sujetoId = typeof parametro === 'string' && parametro.trim() ? parametro.trim() : cuestionario.sujeto.id;
  const esPrincipal = sujetoId === cuestionario.sujeto.id;
  const query = esPrincipal ? '' : `?sujeto=${encodeURIComponent(sujetoId)}`;
  const rutaMapa = `/empezar/mapa${query}`, rutaFiscal = `/empezar/datos-fiscales${query}`, rutaPrimerDia = `/empezar/primer-dia${query}`;

  let sujeto: VistaSujeto;
  try {
    sujeto = (await consultarSujeto(persona, sujetoId, null)) as unknown as VistaSujeto;
  } catch (error) {
    if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
    return <ErrorStock mensaje={error instanceof ErrorOperacion ? error.message : 'No pudimos cargar tu stock inicial.'} />;
  }
  if (sujeto.tipo_negocio === 'servicios') {
    return (
      <Marco>
        <EncabezadoDePaso numero={6} titulo={esPrincipal ? 'Tu stock' : `Tu stock · ${sujeto.nombre}`}
          bajada="En un negocio de servicios no hay mercadería: este paso no aplica. Podés seguir." />
        <p className="aviso">En un negocio de servicios no hay mercadería: este paso no aplica. Podés seguir.</p>
        <div className="acciones">
          <Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link>
          <Link className="boton boton--fuego" href={rutaPrimerDia}>Seguir al primer día</Link>
        </div>
      </Marco>
    );
  }

  const libro = sujeto.libros[0];
  const libroId = libro?.id;
  if (!libroId) return <ErrorStock mensaje="No encontramos el libro de este negocio." />;
  const fechaArranque = libro.fecha_arranque || null;
  let stock: StockGuardado, apertura: { abierto: boolean }, sujetoEnArranque: VistaSujeto | null;
  try {
    [stock, apertura, sujetoEnArranque] = await Promise.all([
      consultarStockInicial(persona, libroId) as Promise<StockGuardado>,
      consultarApertura(persona, libroId) as Promise<{ abierto: boolean }>,
      fechaArranque ? consultarSujeto(persona, sujetoId, fechaArranque) as unknown as Promise<VistaSujeto> : Promise.resolve(null),
    ]);
  } catch (error) {
    if (error instanceof ErrorOperacion && error.codigo === 'sin_sesion') redirect('/entrar');
    return <ErrorStock mensaje={error instanceof ErrorOperacion ? error.message : 'No pudimos cargar tu stock inicial.'} />;
  }
  const titulo = esPrincipal ? '¿Cuánta mercadería tenés?' : `Tu stock · ${sujeto.nombre}`;

  if (apertura.abierto && stock.modo !== null && stock.modo !== 'despues') {
    const items = stock.items ?? [];
    return (
      <Marco>
        <EncabezadoDePaso numero={6} titulo={titulo} bajada={BAJADA} />
        <section className="tarjeta" aria-label="Stock inicial guardado">
          <h2 className="subtitulo" style={{ marginBlockStart: 0 }}>Tu stock inicial está guardado</h2>
          <p className="ayuda">
            {stock.modo === 'detalle' ? `Cargaste ${items.length === 1 ? '1 insumo' : `${items.length} insumos`} por detalle.` : 'Cargaste el total del stock inicial.'}
          </p>
          {stock.modo === 'detalle' && items.length > 0 && (
            <div className="tabla-scroll">
              <table className="tabla-fudo">
                <thead><tr><th>Insumo</th><th>Unidad</th><th className="tabla-num">Cantidad</th><th className="tabla-num">Costo unitario</th><th className="tabla-num">Subtotal</th></tr></thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={`${item.insumo}-${item.cantidad_milesimas}-${item.costo_unitario_centavos}`}>
                      <td>{item.insumo}</td><td>{item.unidad}</td>
                      <td className="tabla-num monto">{formatearCantidadStock(item.cantidad_milesimas)}</td>
                      <td className="tabla-num monto">{formatearCentavos(item.costo_unitario_centavos)}</td>
                      <td className="tabla-num monto">{formatearCentavos(item.subtotal_centavos)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="total-stock"><span className="etiqueta">/ Stock inicial :</span><span className="kpi">{formatearCentavos(stock.total_centavos ?? '0')}</span></div>
          <p className="ayuda">Criterio de valuación: {stock.criterio_valuacion ? CRITERIOS[stock.criterio_valuacion] : 'sin criterio informado.'}</p>
          {stock.asiento_complementario_id && <p className="aviso">Registramos el asiento complementario de apertura contra Capital, con la fecha de arranque.</p>}
        </section>
        <div className="acciones">
          <Link className="boton boton--secundario" href="/empezar/resumen">Volver al resumen</Link>
          <Link className="boton boton--tinta" href={rutaPrimerDia}>Ver el libro</Link>
        </div>
      </Marco>
    );
  }

  const condicionHoy = sujeto.condicion_fiscal?.condicion ?? null;
  // Espeja el criterio del motor: sin inscripción previa, antes de la condición va por el total pagado.
  const sinInscripcionPrevia = Boolean(libro.sin_inscripcion_previa);
  const condicion = sujetoEnArranque?.condicion_fiscal?.condicion ?? (!apertura.abierto && !sinInscripcionPrevia ? condicionHoy : null);
  const modoInicial: 'detalle' | 'total' | 'despues' = stock.modo === 'detalle' || stock.modo === 'total'
    ? stock.modo : stock.modo === 'despues' && !apertura.abierto ? 'despues' : 'detalle';
  const itemsIniciales = (stock.modo === 'detalle' ? stock.items ?? [] : []).map((item) => ({
    insumo: item.insumo, unidad: item.unidad, cantidad: formatearCantidadStock(item.cantidad_milesimas),
    costo: formatearInputCentavos(BigInt(item.costo_unitario_centavos)),
  }));
  const totalInicial = stock.modo === 'total' && stock.total_centavos ? formatearInputCentavos(BigInt(stock.total_centavos)) : '';
  return (
    <Marco>
      <EncabezadoDePaso numero={6} titulo={titulo} bajada={BAJADA} />
      <FormularioStock key={libroId} libroId={libroId} modoInicial={modoInicial} itemsIniciales={itemsIniciales} totalInicial={totalInicial}
        condicion={condicion} faltanDatosFiscales={condicion === null && sujeto.situacion_fiscal !== 'declarada'} rutaFiscal={rutaFiscal} rutaMapa={rutaMapa}
        libroAbierto={apertura.abierto} sujetoId={esPrincipal ? null : sujetoId} claveInicial={randomUUID()}
        situacionFiscal={sujeto.situacion_fiscal} />
    </Marco>
  );
}

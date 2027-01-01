import {
  consultarAsiento, consultarMisFinanzas, listarMovimientosFinancierosVarios, listarOpcionesPagoSocio,
  listarOperacionesVinculadasComerciales, type ActorOperacion, type LibroVisible, type MovimientosFinancierosVarios,
} from '@finperz/motor';
import Link from 'next/link';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { esMesValido, formatearCentavos, mesArgentinoActual, nombreMes } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { resolverLibroActivo } from '../libro-actual';
import { AvisoVarios, faltaActualizar, puedeConfirmar } from './comun';
import { CABECERA_REGISTRO_VARIOS, leerRegistroVarios } from './registro-cookie';
import '../terceros/estilos-terceros.css';
import './estilos-varios.css';

type Params = { libro?: string; mes?: string; registrado?: string };
const fechaCorta = (fecha: string) => fecha.split('-').reverse().join('/');
const ultimoDia = (mes: string) => { const [a, m] = mes.split('-').map(Number); return `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}`; };

/** El enlace solo dice qué asiento mirar: el aviso se arma después de comprobar que es de esta persona y este libro. */
async function avisoDeRegistro(
  persona: ActorOperacion, activo: LibroVisible, datos: MovimientosFinancierosVarios, registrado: string, mes: string,
): Promise<string | null> {
  const movimiento = datos.movimientos.find((m) => m.asiento_id === registrado);
  if (!movimiento) return null;
  const asiento = await consultarAsiento(persona, registrado).catch(() => null);
  if (!asiento || asiento.libro_id !== activo.libroId || asiento.registrado_por !== persona.id || asiento.revertido_por) return null;
  const saldo = formatearCentavos(datos.saldo_caja_admin_fin_mes_centavos, { moneda: datos.moneda });
  if (movimiento.tipo === 'pase_caja') return `Pase anotado. En la caja administración deberían quedar ${saldo}.`;
  const enCaja = movimiento.sentido === 'entrada' ? ` En la caja administración deberían quedar ${saldo}.` : '';
  if (!asiento.renglones.some((r) => r.rol === 'capital')) return `Quedó anotado en el negocio.${enCaja}`;
  const opciones = await listarOpcionesPagoSocio(persona, activo.libroId).catch(() => null);
  const nombre = (opciones?.personas.find((p) => p.es_titular)?.nombre ?? '').split(' ')[0];
  if (!activo.esDueno) return `Quedó anotado en el negocio. Si ${nombre} lleva «Mis finanzas», le queda pendiente elegir de qué cuenta salió.${enCaja}`;
  if (!opciones?.es_titular_con_mis_finanzas) return `Quedó anotado en el negocio.${enCaja}`;
  const operacion = (await listarOperacionesVinculadasComerciales(persona, activo.libroId).catch(() => []))
    .find((o) => o.asiento_negocio_id === movimiento.asiento_id);
  if (!operacion) return `Quedó anotado en el negocio.${enCaja}`;
  const estado = await consultarMisFinanzas(persona, mes).catch(() => null);
  if (estado?.propuestas_pendientes.some((p) => p.operacion_vinculada_id === operacion.id)) {
    return `Quedó anotado en el negocio. Si ${nombre} lleva «Mis finanzas», le queda pendiente elegir de qué cuenta salió.${enCaja}`;
  }
  return `Quedó anotado en el negocio y en «Mis finanzas».${enCaja}`;
}

export default async function PaginaMovimientosFinancierosVarios({ searchParams }: { searchParams: Promise<Params> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const p = await searchParams;
  const activo = await resolverLibroActivo(persona, p.libro);
  if (!activo) redirect('/');
  const mes = esMesValido(p.mes) ? p.mes : mesArgentinoActual();
  const mesNombre = nombreMes(mes).split(' ')[0];
  const enlace = (ruta: string) => `${ruta}?${new URLSearchParams({ libro: activo.libroId })}`;
  let vista: ReactNode;
  try {
    const [datos, puede] = await Promise.all([listarMovimientosFinancierosVarios(persona, activo.libroId, mes), puedeConfirmar(persona, activo.sujetoId)]);
    const confirmacion = leerRegistroVarios((await headers()).get(CABECERA_REGISTRO_VARIOS));
    const aviso = puede && p.registrado && confirmacion
      && confirmacion.libroId === activo.libroId && confirmacion.asientoId === p.registrado && confirmacion.personaId === persona.id
      ? await avisoDeRegistro(persona, activo, datos, p.registrado, mes)
      : null;
    vista = (
      <div className="terceros varios">
        <header>
          <p className="etiqueta">/ Finanzas · {activo.negocio} :</p><h1 className="titulo">Movimientos financieros varios</h1>
          <p className="bajada">La plata que se mueve sin ser una venta ni una compra.</p>
        </header>
        <form method="get" className="varios-mes">
          <input type="hidden" name="libro" value={activo.libroId} />
          <div className="campo"><label htmlFor="varios-mes">Mes</label><input key={mes} id="varios-mes" name="mes" type="month" defaultValue={mes} required /></div>
          <button className="boton boton--secundario">Ver</button>
        </form>
        {aviso && <p className="aviso" role="status">{aviso}</p>}
        {puede && (
          <div className="varios-acciones">
            <Link className="varios-accion" aria-label="Un socio puso plata" href={enlace('/financieros-varios/socio')}>
              <span><strong>Un socio puso plata</strong><small>Pagó un gasto, pagó a un proveedor o puso efectivo en la caja administración.</small></span><span aria-hidden="true">→</span>
            </Link>
            <Link className="varios-accion" aria-label="Pasar plata entre la caja local y la caja administración" href={enlace('/financieros-varios/pase')}>
              <span><strong>Pasar plata entre la caja local y la caja administración</strong><small>Elegís el movimiento que ya cargaste en Fudo.</small></span><span aria-hidden="true">→</span>
            </Link>
          </div>
        )}
        {datos.movimientos.length === 0 ? (
          <section className="tarjeta varios-vacia">
            <p className="etiqueta">/ Lo anotado en {mesNombre} :</p><h2>Todavía no anotaste nada</h2>
            <p className="ayuda">Cuando un socio ponga plata o pases plata de una caja a la otra, lo vas a ver acá.</p>
          </section>
        ) : (
          <>
            <section className="tarjeta">
              <div><p className="etiqueta">/ Movimientos :</p><h2>Lo anotado en {mesNombre}</h2></div>
              <div className="tabla-scroll" role="region" aria-label={`Lo anotado en ${mesNombre}`} tabIndex={0}>
                <table className="tabla-fudo">
                  <thead><tr><th scope="col">Fecha</th><th scope="col">Qué pasó</th><th scope="col" className="tabla-num">Importe</th></tr></thead>
                  <tbody>
                    {datos.movimientos.map((m) => {
                      const [titulo, detalle] = m.tipo === 'pase_caja'
                        ? [m.sentido === 'salida' ? 'De la caja local a la caja administración' : 'De la caja administración a la caja local', `Vino de Fudo · ${m.concepto}`]
                        : [m.concepto, m.sentido === 'sin_caja' ? 'Plata de un socio · No mueve Caja administración' : 'Plata de un socio · Sumó a Caja administración'];
                      return <tr key={m.asiento_id}><td className="monto">{fechaCorta(m.fecha)}</td><td><strong>{titulo}</strong><span className="ayuda varios-detalle">{detalle}</span></td><td className="tabla-num monto">{formatearCentavos(m.importe_centavos, { moneda: datos.moneda })}</td></tr>;
                    })}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="tarjeta varios-caja">
              <div><p className="etiqueta">/ Caja administración :</p><p className="ayuda">Lo que debería haber al {fechaCorta(ultimoDia(mes))}, según lo anotado.</p></div>
              <p className="varios-saldo">{formatearCentavos(datos.saldo_caja_admin_fin_mes_centavos, { moneda: datos.moneda })}</p>
            </section>
          </>
        )}
      </div>
    );
  } catch (error) {
    if (!faltaActualizar(error)) throw error;
    vista = <AvisoVarios titulo="Movimientos financieros varios" libro={activo.libroId} texto="Movimientos financieros varios todavía no está habilitado en esta base de pruebas: falta aplicar la actualización de la base de datos." />;
  }
  return <DisposicionLibro persona={persona} libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes} mes={mes}><VistaDeSesion>{vista}</VistaDeSesion></DisposicionLibro>;
}

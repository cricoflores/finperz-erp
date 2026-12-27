import type { consultarVentasDiaFudo, FrenosFudo, MedioPago } from '@finperz/motor';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { formatearCentavos } from '../formato-dinero';
import { Paginacion, RangoVisible } from '../paginacion';
import type { MotivoFrenoFudo, ResumenBandejaFudo } from './acciones';
import { ConfirmarDia, PropinasGrupo } from './fudo-acciones';
import { fechaCorta, fechaLarga, fechaNum, LineasDesvio, ListaMedios, MOTIVOS, queFalta, rutaDia, rutaFudo, textoDias, textoPropinas, textoVentas } from './fudo-textos';

type Dia = ResumenBandejaFudo['todos']['dias'][number];
type Base = { libroId: string; mes: string; puedeResolver: boolean };
const AVISO_DESVIO = 'Es un aviso, no un error de las ventas. Se comparan solo las ventas de Fudo cobradas por Mercado Pago, sin propinas, contra los cobros de Mercado Pago; el resto de los medios del día no entra en este control.';

function Vista({ volver, texto, etiqueta, titulo, bajada, children }: {
  volver: string; texto: string; etiqueta: string; titulo: string; bajada: ReactNode; children: ReactNode;
}) {
  return (
    <div className="fudo-vista">
      <Link className="enlace" href={volver}>← {texto}</Link>
      <header className="confirmacion-cab">
        <p className="etiqueta">{etiqueta}</p>
        <h2 className="confirmacion-titulo">{titulo}</h2>
        <p className="bajada">{bajada}</p>
      </header>
      {children}
    </div>
  );
}

/** El botón que corresponde al día: nada si antes hay que resolver algo o no queda ninguna venta para confirmar. */
function AccionDia({ libroId, dia, principal }: { libroId: string; dia: Dia; principal?: boolean }) {
  const falta = queFalta(dia.motivos);
  if (falta.length > 0) return <p className="ayuda">Para confirmar el día, antes hay que resolver: {falta.join(', ')}.</p>;
  if (dia.ventas === 0) return null;
  return <ConfirmarDia libroId={libroId} fecha={dia.fecha} principal={principal} texto={dia.desvios.length ? 'Confirmar este día igual'
    : dia.en_revision > 0 ? `Confirmar el resto (${textoVentas(dia.ventas)})` : 'Confirmar el día'} />;
}

const ETIQUETA_PROPINA = { sin_propina: '', revisada: 'revisada', frena: 'por revisar', informada: 'solo informada' } as const;

export function VistaDia({ libroId, mes, puedeResolver, propinasActivadas, fecha, dia, desvios, detalle, children }: Base & {
  propinasActivadas: boolean; fecha: string; dia?: Dia; desvios: FrenosFudo['desvios']; detalle: Awaited<ReturnType<typeof consultarVentasDiaFudo>>; children: ReactNode;
}) {
  const { ventas, total, pagina, total_paginas } = detalle;
  const ruta = rutaDia(libroId, fecha);
  const estado = !dia ? '' : dia.listo ? 'Listo para confirmar' : queFalta(dia.motivos).length ? 'Con algo pendiente'
    : dia.desvios.length && dia.ventas > 0 ? 'Fuera del lote · aviso de desvío' : `${textoVentas(dia.en_revision)} en revisión`;
  return (
    <Vista volver={rutaFudo(libroId, mes)} texto="Volver a la bandeja" etiqueta="/ Bandeja · Ventas de Fudo :" titulo={fechaLarga(fecha)}
      bajada={dia && dia.ventas === 0 && dia.en_revision > 0 ? <>{dia.en_revision} en revisión por <strong>{formatearCentavos(dia.en_revision_centavos)}</strong>, aparte</>
        : dia ? <>{textoVentas(dia.ventas)} · <strong>{formatearCentavos(dia.total_centavos)}</strong>{dia.en_revision > 0 &&
        <> · {dia.en_revision} en revisión por {formatearCentavos(dia.en_revision_centavos)}, aparte</>} · <span className={`etiqueta${dia.listo ? '' : ' etiqueta-fuego'}`}>{estado}</span></>
        : 'Este día no tiene ventas pendientes.'}>
      {!propinasActivadas && dia && BigInt(dia.propinas_centavos) > 0n && (
        <p className="pr-linea-dato" role="note">Fudo informa <strong>{formatearCentavos(dia.propinas_centavos)}</strong> de propina; propinas desactivadas</p>
      )}
      {dia && desvios.length > 0 && (
        <section className="tarjeta" aria-labelledby="fudo-desvio-dia">
          <h2 id="fudo-desvio-dia" className="fudo-subtitulo">Desvío de Mercado Pago</h2>
          <p className="ayuda">{AVISO_DESVIO}{dia.ventas > 0 && ' Este día queda fuera del lote y se confirma de a un día, con un sí explícito.'}</p>
          {desvios.map((d) => <LineasDesvio key={d.billetera_id} desvio={d} quedan={dia.ventas > 0} />)}
          {puedeResolver && <AccionDia libroId={libroId} dia={dia} />}
        </section>
      )}
      {dia && (desvios.length === 0 || dia.en_revision > 0) && puedeResolver && (
        <div className="acciones">
          {dia.en_revision > 0 && <a className="boton boton--secundario" href="#por-resolver">{dia.en_revision === 1 ? 'Revisar venta' : 'Revisar ventas'}</a>}
          {desvios.length === 0 && <AccionDia libroId={libroId} dia={dia} principal />}
        </div>
      )}
      {dia && dia.medios.length > 0 && (
        <section className="tarjeta" aria-label="Total por medio de pago">
          <p className="etiqueta">/ Total por medio de pago :</p>
          <ListaMedios medios={dia.medios} />
        </section>
      )}
      {ventas.length > 0 && (
        <section className="tarjeta bandeja-dias" aria-labelledby="fudo-ventas-dia">
          <div className="bandeja-tabla-cab">
            <div><p className="etiqueta">/ Ventas del día :</p><h2 id="fudo-ventas-dia">Ventas de la fecha</h2></div>
            <RangoVisible total={total} pagina={pagina} total_paginas={total_paginas} />
          </div>
          <div className="tabla-scroll">
            <table className="tabla-fudo mov-tabla bandeja-dias-tabla" aria-labelledby="fudo-ventas-dia">
              <thead><tr><th scope="col">Hora</th><th scope="col">Venta</th><th scope="col">Medio</th>{propinasActivadas && <th scope="col" className="tabla-num">Propina</th>}<th scope="col" className="tabla-num">Importe</th></tr></thead>
              <tbody>
                {ventas.map((v) => (
                  <tr key={v.id}>
                    <td><span className="mov-dato-etiqueta">Hora</span><div>{v.hora === null ? '—' : `${v.hora} h`}</div></td>
                    <td><span className="mov-dato-etiqueta">Venta</span><div><strong>Venta {v.venta ?? 'sin número'}</strong>{v.en_revision && <> <span className="etiqueta etiqueta-fuego">En revisión</span></>}</div></td>
                    <td><span className="mov-dato-etiqueta">Medio</span><div>{v.medio ?? 'Sin medio'}</div></td>
                    {propinasActivadas && <td className="tabla-num"><span className="mov-dato-etiqueta">Propina</span><div>{v.propina === 'sin_propina' ? '—'
                      : <>{formatearCentavos(`${v.importe_centavos.startsWith('-') ? '-' : ''}${v.propina_centavos}`)} <span className="bandeja-en-revision">{ETIQUETA_PROPINA[v.propina]}</span></>}</div></td>}
                    <td className="tabla-num"><span className="mov-dato-etiqueta">Importe</span><div><strong>{formatearCentavos(v.importe_centavos)}</strong></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Paginacion total={total} pagina={pagina} total_paginas={total_paginas} enlace={(n) => (n > 1 ? `${ruta}&pagina=${n}` : ruta)} />
        </section>
      )}
      {detalle.a_resolver.length > 0 && (
        <section id="por-resolver" className="bandeja-listado" aria-labelledby="fudo-por-resolver">
          <h2 id="fudo-por-resolver" className="fudo-subtitulo">Para resolver de a una</h2>
          {detalle.por_resolver > detalle.a_resolver.length && <p className="ayuda">Se muestran {detalle.a_resolver.length} de {detalle.por_resolver}. Las demás aparecen a medida que resolvés estas.</p>}
          {children}
        </section>
      )}
    </Vista>
  );
}

export function VistaFrenado({ libroId, mes, puedeResolver, resumen, frenos, medios }: Base & {
  resumen: ResumenBandejaFudo; frenos: FrenosFudo; medios: MedioPago[];
}) {
  const frenados = resumen.todos.dias.filter((d) => !d.listo);
  const { grupo, aparte, informadas } = frenos.propinas;
  const soloInformadas = informadas.reduce((n, i) => n + i.cantidad, 0);
  const sinDestino = medios.filter((m) => m.estado === 'pendiente' && m.dias_pendientes_fechas.some((f) => f.startsWith(mes)));
  const verVentas = (fecha: string) => <Link className="enlace" href={rutaDia(libroId, fecha)} aria-label={`Ver ventas del ${fechaNum(fecha)}`}>Ver ventas</Link>;
  const porDia = (dias: Dia[], contenido: (dia: Dia) => ReactNode) => dias.map((d) => (
    <div key={d.fecha} className="fudo-dia" role="group" aria-label={fechaLarga(d.fecha)}>
      <div className="fudo-dia-cab"><strong>{fechaLarga(d.fecha)}</strong><span>{textoVentas(d.ventas)}{d.en_revision > 0 && ` · ${d.en_revision} en revisión`}</span></div>
      {contenido(d)}
    </div>
  ));
  const cuerpo: Record<MotivoFrenoFudo, (dias: Dia[]) => ReactNode> = {
    medio_sin_asignar: () => (
      <>
        <p className="ayuda">{sinDestino.map((m) => `«${m.nombre}»`).join(', ') || 'Un medio de pago'} todavía no {sinDestino.length > 1 ? 'tienen' : 'tiene'} destino ni canal. Las ventas de esos días no se pueden confirmar hasta asignarlo en Configuración de Fudo.</p>
        <div className="acciones"><Link className="boton boton--tinta boton--chico" href={`/configuracion/fudo?libro=${encodeURIComponent(libroId)}`}>Ir a Configuración de Fudo</Link></div>
      </>
    ),
    propina_sin_revisar: () => (
      <>
        <p className="ayuda">Las propinas de Mercado Pago sin revisar se responden en grupo. Las de anulaciones, medios mezclados, cuenta corriente o medios con destino sin reconocer se revisan de a una. Las de efectivo, tarjeta, delivery o transferencia solo se informan y no frenan el día.</p>
        <p className="ayuda">{grupo.length} de Mercado Pago en grupo · {aparte.length} aparte · {soloInformadas} solo {soloInformadas === 1 ? 'informada' : 'informadas'}</p>
        <div className="acciones"><Link className="boton boton--tinta boton--chico" href={rutaFudo(libroId, mes, { vista: 'propinas' })}>Revisar propinas</Link></div>
      </>
    ),
    cliente_sin_elegir: (dias) => (
      <>
        <p className="ayuda">Hay ventas a cuenta corriente y falta elegir la cuenta del cliente.</p>
        <div className="acciones">{dias.map((d) => <Link key={d.fecha} className="boton boton--secundario boton--chico" href={`${rutaDia(libroId, d.fecha)}#por-resolver`}>Elegir cliente · {fechaNum(d.fecha).slice(0, 5)}</Link>)}</div>
      </>
    ),
    venta_en_revision: (dias) => (
      <>
        <p className="ayuda">Una venta de Fudo quedó marcada para revisar antes de confirmar el día. Las demás se pueden confirmar igual: una venta con problema no obliga a revisar de a una las demás.</p>
        {porDia(dias, (d) => (
          <div className="acciones">
            {verVentas(d.fecha)}
            <Link className="boton boton--secundario boton--chico" href={`${rutaDia(libroId, d.fecha)}#por-resolver`}>{d.en_revision === 1 ? 'Revisar venta' : 'Revisar ventas'}</Link>
            {puedeResolver && (d.desvios.length && d.ventas > 0 ? <p className="ayuda">También tiene un desvío: se confirma más abajo.</p> : <AccionDia libroId={libroId} dia={d} />)}
          </div>
        ))}
      </>
    ),
    desvio_mp: (dias) => (
      <>
        <p className="ayuda">{AVISO_DESVIO} También marca un posible cruce. Quedan fuera del lote y se confirman de a un día, con un sí explícito.</p>
        {porDia(dias, (d) => (
          <>
            {frenos.desvios.filter((x) => x.fecha === d.fecha).map((x) => <LineasDesvio key={x.billetera_id} desvio={x} quedan={d.ventas > 0} />)}
            <div className="acciones">{verVentas(d.fecha)}{puedeResolver && <AccionDia libroId={libroId} dia={d} />}</div>
          </>
        ))}
      </>
    ),
  };
  const motivos = (Object.keys(MOTIVOS) as MotivoFrenoFudo[]).map((motivo) => ({ motivo, dias: frenados.filter((d) => d.motivos.includes(motivo)) })).filter((m) => m.dias.length > 0);
  return (
    <Vista volver={rutaFudo(libroId, mes)} texto="Volver a la bandeja" etiqueta="/ Bandeja · Lo frenado :" titulo="Lo frenado"
      bajada={frenados.length === 0 ? 'No hay días frenados.' : <><strong>{textoDias(frenados.length)}</strong> y <strong>{textoVentas(resumen.frenados.ventas)}</strong> están aparte porque tienen algo para resolver. Se agrupan por motivo y lo que comparte respuesta se resuelve en grupo. Un día puede estar en más de un motivo.</>}>
      {motivos.map(({ motivo, dias }) => (
        <section key={motivo} className="tarjeta" aria-labelledby={`fudo-${motivo}`}>
          <div className="bandeja-tabla-cab">
            <div><p className="etiqueta">/ Motivo :</p><h2 id={`fudo-${motivo}`}>{MOTIVOS[motivo]}</h2></div>
            <span className="etiqueta etiqueta-fuego">{textoDias(dias.length)} · {textoVentas(dias.reduce((n, d) => n + d.ventas, 0))}</span>
          </div>
          {motivo !== 'desvio_mp' && motivo !== 'venta_en_revision' && <p className="ayuda">Días: {dias.map((d) => fechaNum(d.fecha).slice(0, 5)).join(', ')}</p>}
          {cuerpo[motivo](dias)}
        </section>
      ))}
    </Vista>
  );
}

export function VistaPropinas({ libroId, mes, puedeResolver, propinas }: Base & { propinas: FrenosFudo['propinas'] }) {
  const { grupo, aparte, informadas } = propinas;
  return (
    <Vista volver={rutaFudo(libroId, mes, { vista: 'frenado' })} texto="Volver a lo frenado" etiqueta="/ Bandeja · Lo frenado · Propinas :" titulo="Revisar propinas en grupo"
      bajada={grupo.length === 0 ? 'No hay propinas de Mercado Pago para revisar.' : <><strong>{textoPropinas(grupo.length)} de Mercado Pago</strong> en <strong>{
        textoDias(new Set(grupo.map((p) => p.fecha)).size)}</strong>. Elegí las que comparten la misma respuesta.</>}>
      {grupo.length > 0 && <PropinasGrupo libroId={libroId} grupo={grupo} total={propinas.grupo_centavos} volver={rutaFudo(libroId, mes)} puedeResolver={puedeResolver} />}
      {aparte.length > 0 && (
        <section className="tarjeta" aria-labelledby="fudo-propinas-aparte">
          <div className="bandeja-tabla-cab">
            <div><p className="etiqueta">/ Aparte, pendientes de revisión :</p><h2 id="fudo-propinas-aparte">Propinas que no entran en el grupo</h2></div>
            <span className="etiqueta">{aparte.length} para revisar</span>
          </div>
          <p className="ayuda">Las de anulaciones, ventas en revisión, medios mezclados, cuenta corriente o medios con destino sin reconocer se revisan de a una, en su día.</p>
          <ul className="confirmacion-lista">
            {aparte.map((p) => <li key={p.id}><span><strong>Venta {p.venta ?? 'sin número'} · {fechaCorta(p.fecha)}</strong><small>{p.medio ?? 'Sin medio'} · <Link className="enlace" prefetch={false} href={`${rutaDia(libroId, p.fecha)}#por-resolver`}>se revisa de a una</Link></small></span>
              <strong className="monto">{formatearCentavos(p.propina_centavos)}</strong></li>)}
          </ul>
        </section>
      )}
      {informadas.length > 0 && (
        <section className="tarjeta" aria-labelledby="fudo-propinas-informadas">
          <div className="bandeja-tabla-cab">
            <div><p className="etiqueta">/ Propinas informadas :</p><h2 id="fudo-propinas-informadas">Propinas que no se registran</h2></div>
            <span className="etiqueta">Solo informadas</span>
          </div>
          <p className="ayuda">Las de efectivo, tarjeta, delivery o transferencia se informan aparte y no frenan la venta ni el día. No se asientan ni cambian ningún total.</p>
          <ul className="confirmacion-lista">
            {informadas.map((i) => <li key={i.medio}><span><strong>{i.medio}</strong><small>{textoPropinas(i.cantidad)}</small></span><strong className="monto">{formatearCentavos(i.propinas_centavos)}</strong></li>)}
          </ul>
        </section>
      )}
    </Vista>
  );
}

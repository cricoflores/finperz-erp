'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useId, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import type { FrenosFudo } from '@finperz/motor';

import { formatearCentavos } from '../formato-dinero';
import { confirmarDiaFudo, responderPropinasFudo, totalesPropinasFudo, verDiaFudo, type DiaFudoVisto } from './acciones';
import { fechaCorta, fechaLarga, LineasDesvio, ListaMedios, queFalta, textoDias, textoPropinas, textoVentas } from './fudo-textos';
import './ventas-fudo.css';

type Estado = { seleccion: string[]; setSeleccion: Dispatch<SetStateAction<string[]>>; setAviso: (aviso: string | null) => void };
const Contexto = createContext<Estado | null>(null);
export function useFudo() {
  const estado = useContext(Contexto);
  if (!estado) throw new Error('Falta EstadoFudo.');
  return estado;
}

/** Vive por encima de las vistas de la bandeja: conserva los días elegidos y el resultado al pasar de una a otra. */
export function EstadoFudo({ children }: { children: ReactNode }) {
  const [seleccion, setSeleccion] = useState<string[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);
  return (
    <Contexto value={{ seleccion, setSeleccion, setAviso }}>
      <div role="status">{aviso && <p className="aviso fudo-hecho">{aviso}</p>}</div>
      {children}
    </Contexto>
  );
}

/** Confirma un solo día: primero muestra lo que hay ahora en el servidor y recién después pide el sí. */
export function ConfirmarDia({ libroId, fecha, texto, principal }: { libroId: string; fecha: string; texto: string; principal?: boolean }) {
  const router = useRouter();
  const { setAviso } = useFudo();
  const [visto, setVisto] = useState<DiaFudoVisto | null>(null);
  const [acepta, setAcepta] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clave = useRef('');
  const boton = useRef<HTMLButtonElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const abierto = visto !== null;
  useEffect(() => { if (abierto) titulo.current?.focus(); }, [abierto]);

  const mostrar = (nuevo: DiaFudoVisto | null) => { setVisto(nuevo); setAcepta(false); clave.current = crypto.randomUUID(); };
  const abrir = async () => {
    setOcupado(true); setError(null); setAviso(null);
    try {
      const r = await verDiaFudo(libroId, fecha);
      if (r.ok) mostrar(r.visto); else setError(r.error);
    } catch { setError('No pudimos leer el día. Probá de nuevo.'); } finally { setOcupado(false); }
  };
  const confirmar = async () => {
    if (!visto?.dia || ocupado) return;
    const { dia, huella } = visto;
    setOcupado(true); setError(null);
    try {
      const r = await confirmarDiaFudo({ clave: clave.current, libroId, fecha, huella,
        desvios: dia.desvios.map(({ billetera_id, diferencia_centavos }) => ({ billetera_id, diferencia_centavos })) });
      if (r.ok) {
        setAviso(`Se confirmó el ${fechaLarga(fecha).toLowerCase()}: ${textoVentas(dia.ventas)} por ${formatearCentavos(dia.total_centavos)}.${
          dia.en_revision > 0 ? ` ${dia.en_revision === 1 ? 'Quedó' : 'Quedaron'} aparte ${textoVentas(dia.en_revision)} en revisión por ${formatearCentavos(r.pendientes_centavos)}.` : ''}`);
        mostrar(null); router.refresh(); window.scrollTo({ top: 0 });
      } else {
        if (r.visto) { mostrar(r.visto); router.refresh(); }
        setError(r.error);
      }
    } catch { setError('No pudimos confirmar el día. Probá de nuevo.'); } finally { setOcupado(false); }
  };

  const dia = visto?.dia;
  const falta = dia ? queFalta(dia.motivos) : [];
  const conDesvio = Boolean(dia?.desvios.length);
  return (
    <div className="fudo-confirmar">
      <button ref={boton} type="button" className={`boton boton--${principal ? 'fuego' : 'secundario'}`} aria-expanded={abierto} disabled={ocupado && !abierto}
        onClick={() => { if (abierto) mostrar(null); else void abrir(); }}>{ocupado && !abierto ? 'Leyendo el día…' : texto}</button>
      {visto && (
        <section className="fudo-panel" aria-labelledby={id}>
          <h3 id={id} ref={titulo} tabIndex={-1}>Lo que vas a confirmar del {fechaLarga(fecha).toLowerCase()}</h3>
          {!dia || dia.ventas === 0 ? <p>No quedan ventas para confirmar en este día.</p> : (
            <>
              <p><strong>{textoVentas(dia.ventas)}</strong> por <strong>{formatearCentavos(dia.total_centavos)}</strong>. {dia.genera_asiento
                ? 'Se genera un solo asiento resumen.' : 'Las ventas y las anulaciones se compensan: no se genera asiento.'}</p>
              <ListaMedios medios={dia.medios} />
              {dia.en_revision > 0 && <p>{dia.en_revision === 1 ? 'Queda' : 'Quedan'} aparte <strong>{textoVentas(dia.en_revision)} en revisión</strong> por{' '}
                <strong>{formatearCentavos(dia.en_revision_centavos)}</strong>. Hasta resolver{dia.en_revision === 1 ? 'la' : 'las'}, el mes no se puede cerrar.</p>}
              {falta.length > 0 ? <p className="aviso">Antes hay que resolver: {falta.join(', ')}.</p> : conDesvio && (
                <>
                  {visto.desvios.map((d) => <LineasDesvio key={d.billetera_id} desvio={d} />)}
                  <label className="casilla confirmacion-casilla">
                    <input type="checkbox" checked={acepta} onChange={(e) => setAcepta(e.target.checked)} />
                    <span>Sí, confirmo este día igual aunque tenga un desvío de Mercado Pago.</span>
                  </label>
                </>
              )}
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="acciones">
            {dia && dia.ventas > 0 && falta.length === 0 && <button type="button" className="boton boton--fuego" disabled={ocupado || (conDesvio && !acepta)}
              onClick={confirmar}>{ocupado ? 'Confirmando…' : 'Confirmar este día'}</button>}
            <button type="button" className="boton boton--secundario" disabled={ocupado}
              onClick={() => { mostrar(null); setError(null); boton.current?.focus(); }}>Cancelar</button>
          </div>
        </section>
      )}
      {!visto && error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

const TOPE = 500; // Lo que acepta el comando por respuesta.
const POR_PAGINA = 50;

export function PropinasGrupo({ libroId, grupo, total, volver, puedeResolver }: {
  libroId: string; grupo: FrenosFudo['propinas']['grupo']; total: string; volver: string; puedeResolver: boolean;
}) {
  const router = useRouter();
  const { setAviso } = useFudo();
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [totales, setTotales] = useState<{ ids: string; propinas_centavos: string; huella: string } | null>(null);
  const [respuesta, setRespuesta] = useState<'si' | 'no_se' | null>(null);
  const [pagina, setPagina] = useState(1);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clave = useRef({ firma: '', valor: '' });
  const refrescada = useRef(''); // La selección que ya pidió la lista nueva: no se insiste con la misma.
  const presentes = new Set(marcadas);
  const elegidas = grupo.filter((p) => presentes.has(p.id));
  const ids = elegidas.map((p) => p.id).join(',');
  const dias = new Set(elegidas.map((p) => p.fecha)).size;
  const listo = totales !== null && totales.ids === ids;
  const paginas = Math.max(1, Math.ceil(grupo.length / POR_PAGINA));
  const actual = Math.min(pagina, paginas);
  const visibles = grupo.slice((actual - 1) * POR_PAGINA, actual * POR_PAGINA);
  const fuera = elegidas.length - visibles.filter((p) => presentes.has(p.id)).length;
  const todas = elegidas.length > 0 && elegidas.length === Math.min(grupo.length, TOPE);

  useEffect(() => {
    if (!ids) { setTotales(null); return; }
    let vigente = true;
    totalesPropinasFudo(libroId, ids.split(',')).then((r) => {
      if (!vigente) return;
      if (!r.ok) { setError(r.error); return; }
      if (r.cantidad === ids.split(',').length) { refrescada.current = ''; setTotales({ ids, propinas_centavos: r.propinas_centavos, huella: r.huella }); return; }
      setTotales(null); setRespuesta(null);
      setError('Alguna de las propinas elegidas ya no está para responder. Revisá la lista y volvé a responder.');
      if (refrescada.current !== ids) { refrescada.current = ids; router.refresh(); }
    }).catch(() => { if (vigente) setError('No pudimos calcular el total. Probá de nuevo.'); });
    return () => { vigente = false; };
  }, [ids, libroId, grupo, router]);

  const elegir = (nuevas: string[]) => { setError(null); setMarcadas(nuevas.slice(0, TOPE)); };
  const cambiarTodas = () => elegir(todas ? [] : grupo.map((p) => p.id));
  const guardar = async () => {
    if (!listo || !respuesta || guardando) return;
    const firma = `${ids}|${totales.huella}|${respuesta}`;
    if (clave.current.firma !== firma) clave.current = { firma, valor: crypto.randomUUID() };
    setGuardando(true); setError(null);
    try {
      const r = await responderPropinasFudo({ clave: clave.current.valor, libroId, ventas: ids.split(','), respuesta, huella: totales.huella });
      if (r.ok) {
        setAviso(respuesta === 'si'
          ? `Se guardó la respuesta de ${textoPropinas(r.ventas)} por ${formatearCentavos(r.propinas_centavos)}. Los días que ya no tienen nada pendiente están para confirmar.`
          : `${textoPropinas(r.ventas)} por ${formatearCentavos(r.propinas_centavos)} ${r.ventas === 1 ? 'sigue pendiente' : 'siguen pendientes'} de revisar.`);
        router.push(volver);
      } else {
        setError(r.error);
        if (r.conflicto) { setRespuesta(null); setTotales(null); router.refresh(); }
      }
    } catch { setError('No pudimos guardar la respuesta. Probá de nuevo.'); } finally { setGuardando(false); }
  };

  return (
    <>
      <section className="tarjeta bandeja-dias" aria-labelledby="fudo-propinas-lista">
        <div className="bandeja-tabla-cab">
          <div><p className="etiqueta">/ Propinas de Mercado Pago por revisar :</p><h2 id="fudo-propinas-lista">Ventas cobradas por Mercado Pago</h2></div>
          <span className="etiqueta">Total: <strong>{formatearCentavos(total)}</strong></span>
        </div>
        {puedeResolver && <div className="bandeja-tabla-acciones">
          <button type="button" className="boton boton--secundario boton--chico" onClick={cambiarTodas}>{todas ? 'Quitar selección' : 'Seleccionar todas'}</button>
          {grupo.length > TOPE && <span className="ayuda">Se responden hasta {TOPE} por vez: en esta tanda entran {TOPE} y quedan {grupo.length - TOPE} para la siguiente.</span>}
        </div>}
        <div className="tabla-scroll">
          <table className="tabla-fudo mov-tabla bandeja-dias-tabla" aria-labelledby="fudo-propinas-lista">
            <thead><tr>{puedeResolver && <th scope="col" className="bandeja-check"><span className="solo-lectores">Elegir</span></th>}<th scope="col">Día</th><th scope="col">Venta</th><th scope="col">Medio</th><th scope="col" className="tabla-num">Propina</th></tr></thead>
            <tbody>
              {visibles.map((p) => (
                <tr key={p.id}>
                  {puedeResolver && <td className="bandeja-check"><span className="mov-dato-etiqueta">Elegir</span>
                    <input type="checkbox" checked={presentes.has(p.id)} disabled={!presentes.has(p.id) && elegidas.length >= TOPE}
                      aria-label={`Elegir la propina de la venta ${p.venta ?? 'sin número'} del ${fechaCorta(p.fecha)}`}
                      onChange={(e) => elegir(elegidas.map((x) => x.id).filter((x) => x !== p.id).concat(e.target.checked ? p.id : []))} /></td>}
                  <td><span className="mov-dato-etiqueta">Día</span><div><strong className="bandeja-dia">{fechaCorta(p.fecha)}</strong></div></td>
                  <td><span className="mov-dato-etiqueta">Venta</span><div>Venta {p.venta ?? 'sin número'}</div></td>
                  <td><span className="mov-dato-etiqueta">Medio</span><div>{p.medio}</div></td>
                  <td className="tabla-num"><span className="mov-dato-etiqueta">Propina</span><div><strong>{formatearCentavos(p.propina_centavos)}</strong></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {paginas > 1 && (
          <nav className="acciones paginacion" aria-label="Páginas de propinas">
            <button type="button" className="boton boton--secundario" disabled={actual === 1} onClick={() => setPagina(actual - 1)}>Anterior</button>
            <span>Página {actual} de {paginas}</span>
            <button type="button" className="boton boton--secundario" disabled={actual === paginas} onClick={() => setPagina(actual + 1)}>Siguiente</button>
          </nav>
        )}
        {puedeResolver && <p className="ayuda" aria-live="polite">{elegidas.length} {elegidas.length === 1 ? 'seleccionada' : 'seleccionadas'}
          {elegidas.length > 0 && <> · {listo ? <strong>{formatearCentavos(totales.propinas_centavos)}</strong> : error ? 'Sin total' : 'Calculando el total…'}</>}
          {fuera > 0 && ` · ${fuera} en otras páginas`}</p>}
      </section>
      {puedeResolver && (
        <section className="tarjeta" aria-labelledby="fudo-propinas-respuesta">
          <p className="etiqueta">/ Respuesta en grupo :</p>
          <h2 id="fudo-propinas-respuesta" className="fudo-subtitulo">Estas propinas no se asientan con la venta. ¿Entran por Mercado Pago?</h2>
          <p className="ayuda">{elegidas.length === 0 ? 'Elegí al menos una propina para responder.' : respuesta === 'no_se'
            ? <>{elegidas.length === 1 ? 'La propina seleccionada queda pendiente' : <>Las <strong>{elegidas.length} propinas seleccionadas</strong> quedan pendientes</>} de revisar y {dias === 1 ? 'su día sigue frenado' : `sus ${textoDias(dias)} siguen frenados`}.</>
            : <>La respuesta se guarda para {elegidas.length === 1 ? 'la propina seleccionada' : <>las <strong>{elegidas.length} propinas seleccionadas</strong></>}, cada una por separado. Después, {
              textoDias(dias)} {dias === 1 ? 'vuelve' : 'vuelven'} a la bandeja para confirmar si ya no falta nada.</>}</p>
          <p className="ayuda">La propina queda registrada como deuda recién cuando confirmás su transferencia, que llega aparte en los movimientos de Mercado Pago.</p>
          <div className="fudo-opciones" role="radiogroup" aria-label="Respuesta para las propinas de Mercado Pago">
            {([['si', 'Sí, entran por Mercado Pago'], ['no_se', 'No sé / no: dejarlas pendientes']] as const).map(([valor, texto]) => (
              <label key={valor} className="casilla confirmacion-casilla">
                <input type="radio" name="respuesta-propinas" checked={respuesta === valor} onChange={() => setRespuesta(valor)} /><span>{texto}</span>
              </label>
            ))}
          </div>
          {error && <p className="error" role="alert">{error}</p>}
          <div className="acciones"><button type="button" className="boton boton--tinta" disabled={!listo || !respuesta || guardando}
            onClick={guardar}>{guardando ? 'Guardando…' : 'Guardar respuesta y volver a la bandeja'}</button></div>
        </section>
      )}
    </>
  );
}

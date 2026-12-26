'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { AlcanceDiasFudo } from '@finperz/motor';

import { formatearCentavos } from '../formato-dinero';
import { confirmarLoteFudo, totalesLoteFudo, type RestanteFudo, type ResumenBandejaFudo } from './acciones';
import { ConfirmacionLote } from './confirmacion-lote';
import { useFudo } from './fudo-acciones';
import { fechaCorta, fechaNum, MOTIVOS, rutaDia, rutaFudo, textoDias, textoVentas } from './fudo-textos';
import './bandeja-fudo.css';

type Dia = AlcanceDiasFudo['dias'][number];
type Conjunto = AlcanceDiasFudo['conjunto'];
const VACIO: Conjunto = { dias: 0, ventas: 0, asientos: 0, total_centavos: '0', propinas_centavos: '0', medios: [], canales: [] };
const textoVentasYAnulaciones = (n: number) => `${n} ${n === 1 ? 'venta o anulación' : 'ventas y anulaciones'}`;
const textoAsientos = (n: number) => `${n} ${n === 1 ? 'asiento resumen' : 'asientos resumen'}`;
const textoGastos = (n: number) => `${n} ${n === 1 ? 'gasto' : 'gastos'}`;
const textoMovimientos = (n: number) => `${n} ${n === 1 ? 'movimiento de caja' : 'movimientos de caja'}`;
const textoConfirmados = (n: number) => n === 1 ? 'Se confirmó 1 día' : `Se confirmaron ${n} días`;

function VerVentas({ libroId, fecha }: { libroId: string; fecha: string }) {
  return <td><Link className="enlace" prefetch={false} href={rutaDia(libroId, fecha)} aria-label={`Ver ventas del ${fechaNum(fecha)}`}>Ver ventas</Link></td>;
}

function TablaDias({ dias, seleccion, puedeElegir, onCambio, onTodos, aria, libroId }: {
  libroId?: string; dias: Dia[]; seleccion: Set<string>; puedeElegir: boolean; aria: string;
  onCambio: (fecha: string, marcada: boolean) => void; onTodos?: (marcar: boolean) => void;
}) {
  const marcados = dias.filter((d) => seleccion.has(d.fecha)).length;
  const todos = dias.length > 0 && marcados === dias.length;
  const alguno = marcados > 0 && !todos;
  return (
    <div className="tabla-scroll">
      <table className="tabla-fudo mov-tabla bandeja-dias-tabla" aria-label={aria}>
        <thead>
          <tr>
            {puedeElegir && (
              <th className="bandeja-check">
                <input type="checkbox" aria-label="Elegir todos los días listos" checked={todos}
                  ref={(el) => { if (el) el.indeterminate = alguno; }}
                  onChange={(e) => onTodos?.(e.target.checked)} />
              </th>
            )}
            <th scope="col">Día</th>
            <th scope="col" className="tabla-num">Ventas</th>
            <th scope="col" className="tabla-num">Total</th>
            <th scope="col">Por medio de pago</th>
            {libroId && <th scope="col">Detalle</th>}
          </tr>
        </thead>
        <tbody>
          {dias.map((d) => (
            <tr key={d.fecha}>
              {puedeElegir && (
                <td className="bandeja-check" data-etiqueta="Elegir">
                  <span className="mov-dato-etiqueta">Elegir</span>
                  <input type="checkbox" checked={seleccion.has(d.fecha)} onChange={(e) => onCambio(d.fecha, e.target.checked)}
                    aria-label={`Elegir el día ${fechaNum(d.fecha)}`} />
                </td>
              )}
              <td data-etiqueta="Día"><span className="mov-dato-etiqueta">Día</span><div><strong className="bandeja-dia">{fechaCorta(d.fecha)}</strong></div></td>
              <td data-etiqueta="Ventas" className="tabla-num"><span className="mov-dato-etiqueta">Ventas</span><div>{d.ventas}</div></td>
              <td data-etiqueta="Total" className="tabla-num"><span className="mov-dato-etiqueta">Total</span><div><strong>{formatearCentavos(d.total_centavos)}</strong></div></td>
              <td data-etiqueta="Por medio de pago">
                <span className="mov-dato-etiqueta">Por medio de pago</span>
                <div className="bandeja-medios">
                  {d.medios.length ? d.medios.map((m) => (
                    <span key={`${d.fecha}-${m.medio_pago_id ?? m.medio ?? 'sin'}-${m.cuenta_id ?? ''}`} className="bandeja-medio">
                      <span>{m.medio ?? 'Sin medio'}</span><span>{formatearCentavos(m.total_centavos)}</span>
                    </span>
                  )) : 'Sin ventas'}
                </div>
              </td>
              {libroId && <VerVentas libroId={libroId} fecha={d.fecha} />}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Desglose({ conjunto }: { conjunto: Conjunto }) {
  return (
    <div className="confirmacion-desgloses">
      <div className="confirmacion-bloque">
        <p className="etiqueta">/ Total por medio de pago :</p>
        <ul className="confirmacion-lista" aria-label="Total por medio de pago">
          {conjunto.medios.length ? conjunto.medios.map((m) => (
            <li key={`${m.medio_pago_id ?? m.medio ?? 'sin'}-${m.cuenta_id ?? ''}`}>
              <span><strong>{m.medio ?? 'Sin medio'}</strong><small>{m.cuenta ?? 'Sin cuenta'}</small></span>
              <strong className="monto">{formatearCentavos(m.total_centavos)}</strong>
            </li>
          )) : <li><span>No hay ventas en los días elegidos.</span></li>}
        </ul>
      </div>
      <div className="confirmacion-bloque">
        <p className="etiqueta">/ Total por canal :</p>
        <ul className="confirmacion-lista" aria-label="Total por canal">
          {['salon', 'delivery'].map((canal) => (
            <li key={canal}><strong>{canal === 'salon' ? 'Salón' : 'Delivery'}</strong>
              <strong className="monto">{formatearCentavos(conjunto.canales.find((c) => c.canal === canal)?.total_centavos ?? '0')}</strong></li>
          ))}
          {conjunto.canales.some((c) => c.canal === null) && (
            <li><strong>Sin canal</strong><strong className="monto">{formatearCentavos(conjunto.canales.find((c) => c.canal === null)!.total_centavos)}</strong></li>
          )}
        </ul>
        <p className="etiqueta">/ Propinas aparte :</p>
        <p className="confirmacion-propinas"><strong className="monto">{formatearCentavos(conjunto.propinas_centavos)}</strong>{' '}
          <span>no entran en estos asientos</span></p>
        <p className="ayuda">Las propinas en efectivo no se registran. Las de tarjeta, delivery, transferencia o banco se informan sin frenar el día. Las de Mercado Pago se registran cuando confirmás su movimiento, aparte.</p>
      </div>
    </div>
  );
}

function Resultado({ confirmados, conjunto, restante, onVolver }: {
  confirmados: number; conjunto: Conjunto; restante: RestanteFudo; onVolver: () => void;
}) {
  return (
    <div className="confirmacion-lote">
      <p className="etiqueta">/ Bandeja · Confirmar días :</p>
      <h2 className="confirmacion-titulo">Resultado de la confirmación</h2>
      <p className="bajada">{textoConfirmados(confirmados)}. {restante.dias === 0
        ? 'No quedan días con algo pendiente en la bandeja.'
        : restante.dias === 1 ? 'El día con algo pendiente sigue en la bandeja.' : 'Los días con algo pendiente siguen en la bandeja.'}</p>
      <div className="aviso confirmacion-ok" role="status">
        <p><strong>{textoConfirmados(confirmados)}</strong></p>
        <p><strong>{textoVentasYAnulaciones(conjunto.ventas)}</strong> · <strong>{formatearCentavos(conjunto.total_centavos)}</strong>.{' '}
          {conjunto.asientos === 1 ? 'Se generó 1 asiento resumen.' : `Se generaron ${conjunto.asientos} asientos resumen.`}</p>
      </div>
      <div className="confirmacion-resultado-grid">
        <section className="tarjeta" aria-label="Confirmados">
          <p className="etiqueta">/ Confirmados :</p>
          <p className="bandeja-cifra"><strong>{confirmados}</strong> <span>{confirmados === 1 ? 'día' : 'días'}</span></p>
          <p className="ayuda">{textoVentasYAnulaciones(conjunto.ventas)} por <strong>{formatearCentavos(conjunto.total_centavos)}</strong> en {textoAsientos(conjunto.asientos)}. Nada de esto se repite al reimportar.</p>
        </section>
        <section className="tarjeta" aria-label="No se confirmaron">
          <p className="etiqueta">/ No se confirmaron :</p>
          <p className="bandeja-cifra"><strong>{restante.dias}</strong> <span>{restante.dias === 1 ? 'día' : 'días'}</span></p>
          <p className="ayuda">{textoVentas(restante.ventas)} {restante.ventas === 1 ? 'sigue' : 'siguen'} en la bandeja. Cada motivo dice cuántos días y ventas frena.{restante.en_revision > 0 && ` Hay ${restante.en_revision} en revisión que no ${restante.en_revision === 1 ? 'suma' : 'suman'} en las ventas.`}</p>
          <ul className="confirmacion-lista" aria-label="Motivos de lo que sigue pendiente">
            {restante.motivos.map((m) => <li key={m.motivo}><strong>{MOTIVOS[m.motivo]}</strong><span>{textoDias(m.dias)} · {textoVentas(m.ventas)}{m.en_revision > 0 ? ` · ${m.en_revision} en revisión` : ''}</span></li>)}
            {restante.listosSinElegir.dias > 0 && <li><strong>Días listos sin elegir</strong><span>{textoDias(restante.listosSinElegir.dias)} · {textoVentas(restante.listosSinElegir.ventas)}</span></li>}
          </ul>
          {restante.otros.gastos + restante.otros.movimientos > 0 && (
            <p className="ayuda">Además {restante.otros.gastos + restante.otros.movimientos === 1 ? 'sigue' : 'siguen'} en la bandeja {textoGastos(restante.otros.gastos)} y {textoMovimientos(restante.otros.movimientos)}, como hoy.</p>
          )}
        </section>
      </div>
      <div className="acciones"><button type="button" className="boton boton--tinta" onClick={onVolver}>Volver a la bandeja</button></div>
    </div>
  );
}

export function BandejaFudo({ libroId, mes, nombreMes, resumenInicial, puedeResolver, children }: {
  libroId: string; mes: string; nombreMes: string; resumenInicial: ResumenBandejaFudo; puedeResolver: boolean; children?: ReactNode;
}) {
  const router = useRouter();
  const [resumen, setResumen] = useState(resumenInicial);
  const { seleccion, setSeleccion, setAviso } = useFudo();
  const [totales, setTotales] = useState<AlcanceDiasFudo | null>(null);
  const [cargando, setCargando] = useState(false);
  const [errorSeleccion, setErrorSeleccion] = useState<string | null>(null);
  const [vista, setVista] = useState<'bandeja' | 'confirmar' | 'resultado'>('bandeja');
  const [enviando, setEnviando] = useState(false);
  const [errorConfirmar, setErrorConfirmar] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{ confirmados: number; conjunto: Conjunto; restante: RestanteFudo } | null>(null);
  const [limiteVisible, setLimiteVisible] = useState(10);
  const [visiblesConfirmar, setVisiblesConfirmar] = useState<string[]>([]);
  const secuencia = useRef(0);
  const clave = useRef({ firma: '', valor: '' });

  useEffect(() => {
    setResumen(resumenInicial);
    // La selección se conserva al abrir un día y volver: lo que ya no está listo sale.
    const listas = new Set(resumenInicial.todos.dias.filter((d) => d.listo).map((d) => d.fecha));
    setSeleccion((actual) => actual.every((f) => listas.has(f)) ? actual : actual.filter((f) => listas.has(f)));
  }, [resumenInicial, setSeleccion]);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const actualizar = () => setLimiteVisible(mq.matches ? 3 : 10);
    actualizar(); mq.addEventListener('change', actualizar);
    return () => mq.removeEventListener('change', actualizar);
  }, []);

  const dias = resumen.todos.dias;
  const listos = dias.filter((d) => d.listo).sort((a, b) => b.fecha.localeCompare(a.fecha));
  const frenados = dias.filter((d) => !d.listo).sort((a, b) => b.fecha.localeCompare(a.fecha));
  const setSeleccionado = new Set(seleccion);
  const todosElegidos = listos.length > 0 && seleccion.length === listos.length;
  const motivoCantidad = new Set(dias.flatMap((d) => d.motivos)).size;
  const enRevisionFrenados = frenados.reduce((suma, d) => suma + d.en_revision, 0);
  // En la confirmación se ven días elegidos, fijados al entrar: si se destilda uno, sigue a la vista para volver a marcarlo.
  const visibles = vista === 'confirmar'
    ? listos.filter((d) => visiblesConfirmar.includes(d.fecha))
    : listos.slice(0, limiteVisible);
  const fechasVisibles = new Set(visibles.map((d) => d.fecha));
  const fueraDeVista = seleccion.filter((f) => !fechasVisibles.has(f)).length;

  useEffect(() => {
    const n = ++secuencia.current;
    if (!puedeResolver || seleccion.length === 0) {
      setTotales(null); setCargando(false); setErrorSeleccion(null); return;
    }
    setCargando(true); setErrorSeleccion(null);
    totalesLoteFudo(libroId, mes, seleccion).then((r) => {
      if (n !== secuencia.current) return;
      setCargando(false);
      if (r.ok) setTotales(r.alcance);
      else { setTotales(null); setErrorSeleccion(r.error); }
    }).catch(() => {
      if (n !== secuencia.current) return;
      setCargando(false); setTotales(null); setErrorSeleccion('No pudimos calcular los totales. Probá de nuevo.');
    });
  }, [seleccion, libroId, mes, puedeResolver]);

  const cambiar = (fecha: string, marcada: boolean) => {
    setErrorConfirmar(null);
    setSeleccion((actual) => marcada ? [...new Set([...actual, fecha])].sort() : actual.filter((f) => f !== fecha));
  };
  const cambiarTodos = (marcar: boolean) => {
    setErrorConfirmar(null);
    setSeleccion(marcar ? listos.map((d) => d.fecha).sort() : []);
  };
  const cambiarVisibles = (marcar: boolean) => {
    setErrorConfirmar(null);
    const fechas = visibles.map((d) => d.fecha);
    setSeleccion((actual) => marcar
      ? [...new Set([...actual, ...fechas])].sort()
      : actual.filter((f) => !fechas.includes(f)));
  };
  const volver = () => { setVista('bandeja'); setErrorConfirmar(null); };
  const abrirConfirmacion = () => {
    setErrorConfirmar(null); setAviso(null);
    setVisiblesConfirmar(listos.filter((d) => seleccion.includes(d.fecha)).slice(0, limiteVisible).map((d) => d.fecha));
    setVista('confirmar');
  };

  const confirmar = async (confirmaFueraDeVista: boolean) => {
    if (!totales || !totales.huella || cargando || enviando || seleccion.length === 0) return;
    const firma = JSON.stringify([seleccion.slice().sort(), visibles.map((d) => d.fecha), totales.huella, confirmaFueraDeVista]);
    if (clave.current.firma !== firma) clave.current = { firma, valor: crypto.randomUUID() };
    setEnviando(true); setErrorConfirmar(null);
    try {
      const r = await confirmarLoteFudo({
        clave: clave.current.valor, libroId, mes, dias: seleccion.slice().sort(), diasALaVista: visibles.map((d) => d.fecha),
        huella: totales.huella, confirmaFueraDeVista,
      });
      if (r.ok) {
        clave.current = { firma: '', valor: '' };
        setResultado({ confirmados: r.confirmados, conjunto: totales.conjunto, restante: r.restante });
        setResumen(r.resumen); setSeleccion([]); setTotales(null); setVista('resultado');
        router.refresh();
      } else {
        if (r.resumen) {
          setResumen(r.resumen);
          setSeleccion((actual) => {
            const siguiente = actual.filter((f) => r.resumen!.todos.dias.some((d) => d.listo && d.fecha === f));
            return siguiente.length === actual.length ? actual : siguiente;
          });
        }
        if (r.totales) setTotales(r.totales);
        setErrorConfirmar(r.error);
      }
    } catch {
      setErrorConfirmar('No pudimos confirmar los resúmenes. Probá de nuevo.');
    } finally { setEnviando(false); }
  };

  if (vista === 'resultado' && resultado) {
    return <Resultado confirmados={resultado.confirmados} conjunto={resultado.conjunto} restante={resultado.restante}
      onVolver={() => { setVista('bandeja'); setResultado(null); router.refresh(); }} />;
  }

  if (vista === 'confirmar' && puedeResolver) {
    const conjunto = totales?.conjunto ?? VACIO;
    const resumenConf = (
      <section className="tarjeta confirmacion-resumen" aria-labelledby="bf-conf-resumen">
        <p className="etiqueta">/ Lo que vas a confirmar :</p>
        <h3 id="bf-conf-resumen">{seleccion.length === 0 ? 'No hay días elegidos' : seleccion.length === 1 ? '1 día elegido' : `${seleccion.length} días elegidos`}</h3>
        <dl className="confirmacion-cifras">
          <div><dt>Días</dt><dd><strong>{conjunto.dias}</strong></dd></div>
          <div><dt>Ventas y anulaciones</dt><dd><strong>{conjunto.ventas}</strong></dd></div>
          <div><dt>Total</dt><dd><strong className="monto">{formatearCentavos(conjunto.total_centavos)}</strong></dd></div>
          <div><dt>Asientos</dt><dd><strong>{conjunto.asientos}</strong><small>uno por día confirmado</small></dd></div>
        </dl>
        <Desglose conjunto={conjunto} />
        <p className="ayuda">El total es la suma de los días elegidos. Las ventas de cada día no se confirman por separado.</p>
      </section>
    );
    const visiblesConf = (
      <section className="tarjeta confirmacion-visibles" aria-labelledby="bf-conf-visibles">
        <div className="bandeja-tabla-cab">
          <div><p className="etiqueta">/ Días elegidos :</p><h3 id="bf-conf-visibles">Días a la vista</h3></div>
          <span className="etiqueta">{textoDias(visibles.length)} a la vista · {seleccion.length} {seleccion.length === 1 ? 'seleccionado' : 'seleccionados'}</span>
        </div>
        {visibles.length > 0 ? (
          <TablaDias dias={visibles} seleccion={setSeleccionado} puedeElegir onCambio={cambiar} onTodos={cambiarVisibles} aria="Días elegidos a la vista" />
        ) : <p className="ayuda">No hay días listos a la vista.</p>}
        {visibles.length > 0 && <p className="ayuda">{visibles.length === 1
          ? 'Podés destildar el día a la vista o volver a la bandeja para cambiar los demás.'
          : 'Podés destildar días a la vista o volver a la bandeja para cambiar los demás.'}</p>}
      </section>
    );
    return (
      <ConfirmacionLote etiqueta="/ Bandeja · Confirmar días :" titulo="Elegir días y confirmar" volver="Volver a la bandeja"
        bajada="Un día se confirma entero y genera un solo asiento resumen. Se confirman los importes que ves acá."
        resumen={resumenConf} visibles={visiblesConf} cantidad={seleccion.length} fueraDeVista={fueraDeVista}
        textoAviso={fueraDeVista === 1
          ? 'Se va a confirmar 1 día que no está a la vista. Revisá los totales antes de dar el sí.'
          : `Se van a confirmar ${fueraDeVista} días que no están a la vista. Revisá los totales antes de dar el sí.`}
        textoCasilla={fueraDeVista === 1
          ? 'Sí, confirmo también 1 día que no está a la vista.'
          : `Sí, confirmo también los ${fueraDeVista} días que no están a la vista.`}
        textoSinFuera={seleccion.length ? (seleccion.length === 1 ? 'El día elegido está a la vista.' : 'Todos los días elegidos están a la vista.') : undefined}
        textoConfirmar={enviando ? 'Confirmando…' : cargando ? 'Calculando totales…' : `Confirmar ${textoDias(seleccion.length)}`}
        claveSeleccion={`${seleccion.join(',')}|${totales?.huella ?? ''}|${visibles.map((d) => d.fecha).join(',')}`}
        enviando={enviando || cargando} error={errorConfirmar} onVolver={volver} onConfirmar={confirmar} />
    );
  }

  const conjuntoSel = totales?.conjunto;
  return (
    <div className="bandeja-fudo">
      <p className="bajada">Ventas de Fudo de {nombreMes}. Un día se confirma entero y genera un solo asiento resumen.</p>
      <div className="bandeja-resumen">
        <section className="tarjeta bandeja-resumen-card" aria-labelledby="bf-listos-titulo">
          <p className="etiqueta">/ Días listos :</p>
          <p className="bandeja-cifra" id="bf-listos-titulo"><strong>{listos.length}</strong> <span>{listos.length === 1 ? 'día' : 'días'}</span></p>
          <p className="ayuda">{textoVentas(resumen.listos.ventas)} · <strong>{formatearCentavos(resumen.listos.total_centavos)}</strong></p>
          {puedeResolver && (
            <p className="ayuda bandeja-sel-info" aria-live="polite">
              <strong>{seleccion.length}</strong> {seleccion.length === 1 ? 'día seleccionado' : 'días seleccionados'} · {cargando ? 'Calculando totales…' : conjuntoSel
                ? <>{textoVentas(conjuntoSel.ventas)} · <strong className="monto">{formatearCentavos(conjuntoSel.total_centavos)}</strong></> : 'elegí días'}
            </p>
          )}
          {errorSeleccion && <p className="error" role="alert">{errorSeleccion}</p>}
          {puedeResolver && (
            <div className="acciones bandeja-resumen-acciones">
              <button type="button" className="boton boton--fuego" disabled={seleccion.length === 0 || cargando || !totales || enviando}
                onClick={abrirConfirmacion}>Elegir días y confirmar</button>
            </div>
          )}
        </section>
        <section className="tarjeta bandeja-resumen-card" aria-labelledby="bf-frenados-titulo">
          <p className="etiqueta">/ Días frenados :</p>
          <p className="bandeja-cifra" id="bf-frenados-titulo"><strong>{frenados.length}</strong> <span>{frenados.length === 1 ? 'día' : 'días'}</span></p>
          <p className="ayuda">{textoVentas(resumen.frenados.ventas)} · <strong>{formatearCentavos(resumen.frenados.total_centavos)}</strong> · {motivoCantidad} {motivoCantidad === 1 ? 'motivo' : 'motivos'}{enRevisionFrenados > 0 && <> · {enRevisionFrenados} en revisión</>}</p>
          <p className="ayuda">Van aparte y se resuelven por grupo: un día con algo pendiente no frena a los demás.</p>
          {frenados.length > 0 && (
            <div className="acciones bandeja-resumen-acciones">
              <Link className="boton boton--secundario" prefetch={false} href={rutaFudo(libroId, mes, { vista: 'frenado' })}>Ver lo frenado</Link>
            </div>
          )}
        </section>
      </div>

      <section className="tarjeta bandeja-dias" aria-labelledby="bf-tabla-titulo">
        <div className="bandeja-tabla-cab">
          <div><p className="etiqueta">/ Bandeja agrupada :</p><h2 id="bf-tabla-titulo">Días listos para confirmar</h2></div>
          <span className="etiqueta">Una fila por día</span>
        </div>
        {puedeResolver && (
          <div className="bandeja-tabla-acciones">
            <button type="button" className="boton boton--secundario boton--chico" disabled={!listos.length}
              onClick={() => cambiarTodos(!todosElegidos)}>{todosElegidos ? 'Quitar selección' : 'Seleccionar todos los días listos'}</button>
          </div>
        )}
        {listos.length > 0 ? (
          <TablaDias dias={listos} seleccion={setSeleccionado} puedeElegir={puedeResolver}
            onCambio={cambiar} onTodos={cambiarTodos} aria="Días listos para confirmar" libroId={libroId} />
        ) : <p className="ayuda">No hay días listos para confirmar.</p>}
        <p className="ayuda">Seleccioná los días que quieras aprobar. Antes de confirmar vas a ver la cantidad de días, ventas y total.</p>
      </section>

      {frenados.length > 0 && (
        <section className="tarjeta bandeja-dias" aria-label="Días frenados y sus motivos">
          <div className="bandeja-tabla-cab">
            <div><p className="etiqueta">/ Días frenados :</p><h2 id="bf-frenados-tabla">Días que todavía tienen algo pendiente</h2></div>
            <span className="etiqueta">Todos sus motivos</span>
          </div>
          <div className="tabla-scroll">
            <table className="tabla-fudo mov-tabla bandeja-dias-tabla" aria-label="Días frenados y sus motivos">
              <thead><tr><th scope="col">Día</th><th scope="col" className="tabla-num">Ventas</th><th scope="col" className="tabla-num">Total</th><th scope="col">Motivos</th><th scope="col">Detalle</th></tr></thead>
              <tbody>
                {frenados.map((d) => (
                  <tr key={d.fecha}>
                    <td data-etiqueta="Día"><span className="mov-dato-etiqueta">Día</span><div><strong className="bandeja-dia">{fechaCorta(d.fecha)}</strong></div></td>
                    <td data-etiqueta="Ventas" className="tabla-num"><span className="mov-dato-etiqueta">Ventas</span><div><span className="bandeja-ventas-numero">{d.ventas}</span>{d.en_revision > 0 && <span className="bandeja-en-revision"> · {d.en_revision} en revisión</span>}</div></td>
                    <td data-etiqueta="Total" className="tabla-num"><span className="mov-dato-etiqueta">Total</span><div>{formatearCentavos(d.total_centavos)}</div></td>
                    <td data-etiqueta="Motivos"><span className="mov-dato-etiqueta">Motivos</span>
                      <div><ul className="bandeja-motivos">{d.motivos.map((m) => <li key={m}>{MOTIVOS[m]}</li>)}</ul></div></td>
                    <VerVentas libroId={libroId} fecha={d.fecha} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="ayuda">Un día con algo pendiente se resuelve de a uno, como hoy, o en su grupo cuando corresponda. No frena a los días listos.</p>
        </section>
      )}
      {children}
    </div>
  );
}

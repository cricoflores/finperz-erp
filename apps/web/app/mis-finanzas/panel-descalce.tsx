'use client';

import type { AvisoReversaNegocio, DescalceEspejo, EstadoMisFinanzas, RespuestaCorregirDescalce } from '@finperz/motor';
import { notaDescalce, verificarDetalleDescalce } from '@finperz/motor/detalle-descalce';
import { useActionState, useEffect, useState } from 'react';
import { formatearCentavos as formatearBase } from '../formato-dinero';
import { corregirDescalceEspejoAccion, type EstadoCorreccionDescalce } from './acciones';

type ResultadoCorregido = Extract<RespuestaCorregirDescalce, { estado: 'corregido' }>;
const inicialEstado: EstadoCorreccionDescalce = {};
const fechaAr = (iso: string) => iso.split('-').reverse().join('/');
const formatearCentavos = (c: string | bigint) => formatearBase(c).replace(/\$\s/g, '$\u00a0').replace(/^([−+]) /, '$1\u00a0');
const formatearMoneda = (c: string, moneda: string) =>
  formatearBase(c, { moneda }).replace('USD', 'US$').replace(/\$\s/g, '$\u00a0').replace(/^([−+]) /, '$1\u00a0');
const pegado = (texto: string) => texto.replace(/\$\s/g, '$\u00a0');

function ComposicionPatrimonio({ composicion }: { composicion: EstadoMisFinanzas['composicion_patrimonio'] }) {
  const fueraDelTotal = composicion.cuentas_otra_moneda.reduce((suma, cuenta) => suma + BigInt(cuenta.saldo_pesos_centavos), 0n);
  return (
    <section className="mf-panel mf-descalce" aria-label="Cómo quedó tu patrimonio">
      <p className="etiqueta">/ Cómo quedó tu patrimonio :</p>
      <h2 className="subtitulo">Total en pesos: {formatearCentavos(composicion.total_centavos)}</h2>
      {composicion.cuentas_otra_moneda.length > 0 && (
        <p className="ayuda mf-descalce-fuera">
          Fuera del total en pesos:{' '}
          {composicion.cuentas_otra_moneda.map((cuenta, i) => (
            <span key={`${cuenta.nombre}-${i}`}>
              {i > 0 ? '; ' : ''}
              {cuenta.nombre}, {formatearMoneda(cuenta.saldo_centavos, cuenta.moneda)} ({formatearCentavos(cuenta.saldo_pesos_centavos)} al cargar)
            </span>
          ))}.
        </p>
      )}
      <div className="mf-descalce-composicion">
        {composicion.filas.map((fila, i) => (
          <div key={`${fila.nombre}-${i}`}><span>{fila.nombre}</span><strong>{formatearCentavos(fila.valor_centavos)}</strong></div>
        ))}
        <div className="mf-descalce-total"><span>Total en pesos</span><strong>{formatearCentavos(composicion.total_centavos)}</strong></div>
      </div>
      {composicion.mostrar_control && (composicion.cuentas_otra_moneda.length > 0 ? (
        <p className="ayuda">
          Total en pesos {formatearCentavos(composicion.total_centavos)} + pesos registrados fuera del total {formatearCentavos(fueraDelTotal)} = Patrimonio inicial {formatearCentavos(composicion.patrimonio_inicial_centavos)} + Ganancias de negocios {formatearCentavos(composicion.ganancias_negocios_centavos)}.
        </p>
      ) : (
        <p className="ayuda">Patrimonio inicial {formatearCentavos(composicion.patrimonio_inicial_centavos)} + Ganancias de negocios {formatearCentavos(composicion.ganancias_negocios_centavos)} = {formatearCentavos(composicion.total_centavos)}.</p>
      ))}
    </section>
  );
}

export function DescalcesInversion({ iniciales, estado, avisos }: { iniciales: DescalceEspejo[]; estado: EstadoMisFinanzas; avisos: AvisoReversaNegocio[] }) {
  const [vistos, setVistos] = useState(() => iniciales.map((d) => d.libro_id));
  const actuales = iniciales.filter((d) => d.cuentas.length > 0);
  const ids = [...new Set([...vistos, ...actuales.map((d) => d.libro_id)])];
  useEffect(() => { setVistos((p) => { const faltan = iniciales.map((d) => d.libro_id).filter((id) => !p.includes(id)); return faltan.length ? [...p, ...faltan] : p; }); }, [iniciales]);
  if (ids.length === 0) return null;
  return <>{ids.map((id) => <PanelDescalce key={id} inicial={actuales.find((d) => d.libro_id === id)} estado={estado} avisos={avisos} />)}</>;
}

function PanelDescalce({ inicial, estado: estadoLibro, avisos }: { inicial?: DescalceEspejo; estado: EstadoMisFinanzas; avisos: AvisoReversaNegocio[] }) {
  const [vista, setVista] = useState<DescalceEspejo | null>(() => inicial ?? null);
  const [resultado, setResultado] = useState<ResultadoCorregido | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  const [oculto, setOculto] = useState(false);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [estado, enviar, pendiente] = useActionState(corregirDescalceEspejoAccion, inicialEstado);

  useEffect(() => {
    if (!inicial || resultado || vista?.huella === inicial.huella) return;
    setVista(inicial); setConfirmado(false);
  }, [inicial, resultado, vista]);

  useEffect(() => {
    if (!estado || estado === inicialEstado) return;
    setClave(crypto.randomUUID());
    if (estado.error || !estado.respuesta) {
      setAviso(null);
      if (estado.vista) { setVista(estado.vista); setConfirmado(false); }
      return;
    }
    const respuesta = estado.respuesta;
    if (respuesta.estado === 'cambio') {
      setVista(respuesta); setConfirmado(false); setAviso(respuesta.mensaje); return;
    }
    if (respuesta.estado === 'ya_coincide') {
      setVista(respuesta); setConfirmado(false); setAviso(respuesta.mensaje); return;
    }
    setResultado(respuesta); setAviso(null); setConfirmado(false);
  }, [estado]);

  if (oculto) return null;
  if (resultado) {
    const soloUnaInversion = resultado.mis_finanzas.length === 1 && resultado.mis_finanzas[0].concepto === 'inversión';
    const tituloResultado = soloUnaInversion
      ? 'Se registró la inversión'
      : resultado.mis_finanzas.length > 1 ? 'Se registraron los ajustes' : 'Se registró el ajuste';
    return (
      <>
        <section className="mf-descalce-ok" aria-label={soloUnaInversion ? 'Inversión registrada' : 'Ajustes registrados'}>
          <svg className="mf-descalce-ok__ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.2 4.2L19 6.8" /></svg>
          <div role="status">
            <p className="etiqueta">/ {soloUnaInversion ? 'Ajuste de inversión' : 'Ajuste de cuentas'} :</p>
            <h2>{tituloResultado}</h2>
            {resultado.mis_finanzas.map((item, i) => (
              <p key={`${item.cuenta}-${i}`}>
                {item.cuenta}: <strong>{formatearCentavos(item.antes_centavos)} → {formatearCentavos(item.despues_centavos)}</strong>
                {item.fecha ? <> con fecha <strong>{fechaAr(item.fecha)}</strong></> : null}.
              </p>
            ))}
            <p>{resultado.mis_finanzas.length === 1
              ? 'Se registró un asiento contra Patrimonio inicial.'
              : 'Se registraron asientos contra Patrimonio inicial, uno por cuenta.'} Efectivo y banco personales no cambiaron.</p>
            <p>Este asiento de corrección no se revierte a mano.</p>
          </div>
        </section>
        <ComposicionPatrimonio composicion={estadoLibro.composicion_patrimonio} />
      </>
    );
  }
  if ((!inicial && !aviso) || !vista) return null;
  if (vista.cuentas.length === 0) {
    return aviso ? (
      <section className="mf-panel mf-descalce" aria-label="Ajuste de inversión">
        <p className="aviso" role="status">{aviso}</p>
      </section>
    ) : null;
  }

  const unica = vista.cuentas.length === 1 ? vista.cuentas[0] : null;
  const soloInversion = unica?.concepto === 'inversión';
  const textoError = vista.cuentas.length > 1
    ? 'No se pudieron ajustar las cuentas.'
    : soloInversion ? 'No se pudo ajustar la inversión.' : 'No se pudo ajustar la cuenta.';

  if (!vista.puede_corregir) {
    const tituloDiferencia = soloInversion
      ? 'Hay una diferencia en tu inversión'
      : vista.cuentas.length > 1 ? 'Hay diferencias entre el negocio y Mis finanzas' : 'Hay una diferencia entre el negocio y Mis finanzas';
    const detalles = vista.cuentas.map((cuenta) => verificarDetalleDescalce(cuenta));
    const nota = avisos.some((a) => a.negocio_libro_id === vista.libro_id)
      ? 'La diferencia puede venir de un movimiento que el negocio revirtió. Miralo en el aviso de arriba: si lo revertís acá, se vuelve a calcular.'
      : notaDescalce(vista.cuentas, vista.mensaje);
    return (
      <section className="mf-panel mf-descalce" aria-label={soloInversion ? 'Diferencia en la inversión' : 'Diferencias entre el negocio y Mis finanzas'}>
        <p className="etiqueta">/ {soloInversion ? 'Inversión' : 'Cuentas entre el negocio y Mis finanzas'} :</p>
        <h2 className="subtitulo">{tituloDiferencia}</h2>
        {vista.cuentas.map((cuenta, i) => (
          <div key={cuenta.rol} className="mf-descalce-cuenta">
            <p className="etiqueta">/ {cuenta.cuenta} :</p>
            <dl className="mf-descalce-datos">
              <div><dt>En Mis finanzas</dt><dd><strong>{formatearCentavos(cuenta.antes_centavos)}</strong></dd></div>
              <div><dt>Según el libro del negocio</dt><dd><strong>{formatearCentavos(cuenta.despues_centavos)}</strong></dd></div>
              <div><dt>Diferencia</dt><dd><strong>{formatearCentavos(cuenta.diferencia_centavos)}</strong></dd></div>
              {detalles[i] && <div><dt>Detalle</dt><dd>{pegado(detalles[i]!.texto)}</dd></div>}
            </dl>
          </div>
        ))}
        {estado?.error ? (
          <div className="error" role="alert">
            <strong>{textoError}</strong> {pegado(estado.error)} No se guardó ningún cambio.
          </div>
        ) : <p className="aviso" role="note">{pegado(nota)}</p>}
        <div className="acciones">
          <button className="boton boton--secundario" type="button" onClick={() => setOculto(true)}>Volver sin cambios</button>
        </div>
      </section>
    );
  }

  const textoBoton = pendiente ? 'Registrando…' : soloInversion ? 'Registrar inversión' : vista.cuentas.length > 1 ? 'Registrar ajustes' : 'Registrar ajuste';
  return (
    <section className="mf-panel mf-descalce mf-panel--ajuste" aria-label={soloInversion ? 'Ajuste de inversión' : 'Ajuste de cuentas'}>
      <p className="etiqueta">/ {soloInversion ? 'Ajuste de inversión' : 'Ajuste de cuentas'} :</p>
      <h2 className="subtitulo">{soloInversion ? 'Inversión: antes → después' : 'Cuentas entre el negocio y Mis finanzas: antes → después'}</h2>
      <p className="ayuda">{soloInversion && unica
        ? (unica.causa === 'B'
          ? `Tu inversión figura ${formatearCentavos(unica.diferencia_centavos)} por debajo de lo que pusiste. Revisá el cambio: no se guarda nada hasta que lo confirmes vos.`
          : `Falta registrar en tu inversión la apertura del negocio: ${formatearCentavos(unica.diferencia_centavos)}. Revisá el cambio: no se guarda nada hasta que lo confirmes vos.`)
        : 'Revisá los importes y la fecha antes de confirmar. No se guarda nada hasta que lo confirmes vos.'}</p>
      {vista.cuentas.some((c) => c.causa === 'B') && (
        <div className="aviso mf-descalce-alerta" role="note">
          <h3>El capital del negocio queda negativo</h3>
          <p>{soloInversion
            ? 'El negocio arrancó con capital negativo. Podés registrar la inversión igual; el capital del negocio no cambia con esta corrección.'
            : 'El negocio arrancó con capital negativo. Podés registrar el ajuste igual; el capital del negocio no cambia con esta corrección.'}</p>
        </div>
      )}
      {vista.cuentas.map((cuenta) => (
        <div key={cuenta.rol} className="mf-descalce-cuenta">
          {!soloInversion && <p className="etiqueta">/ {cuenta.cuenta} :</p>}
          <div className="mf-descalce-antes-despues" aria-label={`${cuenta.cuenta} antes y después`}>
            <div className="mf-descalce-caja">
              <span className="etiqueta">/ Antes :</span>
              <strong className="mf-descalce-cifra">{formatearCentavos(cuenta.antes_centavos)}</strong>
            </div>
            <span className="mf-descalce-flecha" aria-hidden="true">→</span>
            <div className="mf-descalce-caja mf-descalce-caja--despues">
              <span className="etiqueta">/ Después :</span>
              <strong className="mf-descalce-cifra">{formatearCentavos(cuenta.despues_centavos)}</strong>
            </div>
          </div>
          <dl className="mf-descalce-datos">
            <div><dt>Cuenta</dt><dd>{cuenta.cuenta}</dd></div>
            <div><dt>Fecha del asiento</dt><dd><strong>{fechaAr(cuenta.fecha)}</strong></dd></div>
            <div><dt>Contrapartida</dt><dd>Patrimonio inicial</dd></div>
            <div><dt>Diferencia que se registra</dt><dd><strong>{formatearCentavos(cuenta.diferencia_centavos)}</strong></dd></div>
          </dl>
        </div>
      ))}
      <label className="mf-descalce-casilla" htmlFor={`confirmar-inversion-${vista.libro_id}`}>
        <input id={`confirmar-inversion-${vista.libro_id}`} type="checkbox" checked={confirmado} onChange={(e) => setConfirmado(e.target.checked)} />
        <span>{unica
          ? <>Confirmo que soy el titular y que quiero registrar <strong>{unica.cuenta}: {formatearCentavos(unica.antes_centavos)} → {formatearCentavos(unica.despues_centavos)}</strong> con fecha <strong>{fechaAr(unica.fecha)}</strong>.</>
          : 'Confirmo que soy el titular y que quiero registrar las cuentas mostradas con sus fechas.'}</span>
      </label>
      {aviso && <p className="aviso" role="status">{pegado(aviso)}</p>}
      {estado?.error && (
        <div className="error" role="alert">
          <strong>{textoError}</strong> {pegado(estado.error)} No se guardó ningún cambio.
        </div>
      )}
      <form action={enviar} aria-busy={pendiente}>
        <input type="hidden" name="libro_id" value={vista.libro_id} />
        <input type="hidden" name="huella" value={vista.huella} />
        <input type="hidden" name="clave" value={clave} />
        <div className="acciones">
          <button className="boton boton--fuego" type="submit" disabled={!confirmado || pendiente}>
            {textoBoton}
          </button>
          <button className="boton boton--secundario" type="button" onClick={() => setOculto(true)}>Volver sin cambios</button>
        </div>
      </form>
    </section>
  );
}

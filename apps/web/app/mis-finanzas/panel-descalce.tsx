'use client';

import type { DescalceEspejo, EstadoMisFinanzas, RespuestaCorregirDescalce } from '@finperz/motor';
import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useState } from 'react';
import { formatearCentavos as formatearBase } from '../formato-dinero';
import { corregirDescalceEspejoAccion, type EstadoCorreccionDescalce } from './acciones';

type ResultadoCorregido = Extract<RespuestaCorregirDescalce, { estado: 'corregido' }>;
const inicialEstado: EstadoCorreccionDescalce = {};
const fechaAr = (iso: string) => iso.split('-').reverse().join('/');
const formatearCentavos = (c: string | bigint) => formatearBase(c).replace(/\$\s/g, '$\u00a0').replace(/^([−+]) /, '$1\u00a0');
const pegado = (texto: string) => texto.replace(/\$\s/g, '$\u00a0');

function ComposicionPatrimonio({ estado, resultado }: { estado: EstadoMisFinanzas; resultado: ResultadoCorregido }) {
  const cambios = new Map(resultado.mis_finanzas.map((i) => [i.cuenta, i.despues_centavos]));
  const base = estado.cuentas.filter((c) => (c.tipo === 'activo' || c.tipo === 'pasivo') && c.moneda === 'ARS');
  const filas = base.map((c) => {
    const saldo = BigInt(cambios.get(c.nombre) ?? c.saldo_centavos);
    return { nombre: c.nombre, valor: c.tipo === 'pasivo' ? -saldo : saldo };
  }).filter((f) => f.valor !== 0n);
  const total = filas.reduce((s, f) => s + f.valor, 0n);
  const antes = base.reduce((s, c) => s + (c.tipo === 'pasivo' ? -BigInt(c.saldo_centavos) : BigInt(c.saldo_centavos)), 0n);
  const inicial = BigInt(estado.patrimonio_inicial_centavos) + total - antes;
  const ganancias = BigInt(estado.ganancias_negocios_centavos);
  return (
    <section className="mf-panel mf-descalce" aria-label="Cómo quedó tu patrimonio">
      <p className="etiqueta">/ Cómo quedó tu patrimonio :</p>
      <h2 className="subtitulo">Total: {formatearCentavos(total)}</h2>
      <div className="mf-descalce-composicion">
        {filas.map((f) => <div key={f.nombre}><span>{f.nombre}</span><strong>{formatearCentavos(f.valor)}</strong></div>)}
        <div className="mf-descalce-total"><span>Total</span><strong>{formatearCentavos(total)}</strong></div>
      </div>
      {inicial + ganancias === total && (
        <p className="ayuda">Patrimonio inicial {formatearCentavos(inicial)} + Ganancias de negocios {formatearCentavos(ganancias)} = {formatearCentavos(total)}.</p>
      )}
    </section>
  );
}

export function DescalcesInversion({ iniciales, estado }: { iniciales: DescalceEspejo[]; estado: EstadoMisFinanzas }) {
  const [paneles] = useState(() => iniciales.filter((d) => d.cuentas.length > 0));
  if (paneles.length === 0) return null;
  return <>{paneles.map((descalce) => <PanelDescalce key={descalce.libro_id} inicial={descalce} estado={estado} />)}</>;
}

function PanelDescalce({ inicial, estado: estadoLibro }: { inicial: DescalceEspejo; estado: EstadoMisFinanzas }) {
  const router = useRouter();
  const [vista, setVista] = useState<DescalceEspejo>(inicial);
  const [resultado, setResultado] = useState<ResultadoCorregido | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [confirmado, setConfirmado] = useState(false);
  const [oculto, setOculto] = useState(false);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [estado, enviar, pendiente] = useActionState(corregirDescalceEspejoAccion, inicialEstado);

  useEffect(() => {
    if (!estado) return;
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
      setVista(respuesta); setConfirmado(false); setAviso(respuesta.mensaje); router.refresh(); return;
    }
    setResultado(respuesta); setAviso(null); setConfirmado(false); router.refresh();
  }, [estado, router]);

  if (oculto) return null;
  if (resultado) {
    return (
      <>
        <section className="mf-panel mf-descalce" aria-label="Inversión registrada">
          <div className="mf-descalce-ok" role="status">
            <p className="etiqueta">/ Ajuste de inversión :</p>
            <h2 className="subtitulo">Se registró la inversión</h2>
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
        <ComposicionPatrimonio estado={estadoLibro} resultado={resultado} />
      </>
    );
  }
  if (vista.cuentas.length === 0) {
    return aviso ? (
      <section className="mf-panel mf-descalce" aria-label="Ajuste de inversión">
        <p className="aviso" role="status">{aviso}</p>
      </section>
    ) : null;
  }

  const soloInversion = vista.cuentas.every((c) => c.concepto === 'inversión');
  if (!vista.puede_corregir) {
    return (
      <section className="mf-panel mf-descalce" aria-label="Diferencia en la inversión">
        <p className="etiqueta">/ {soloInversion ? 'Inversión' : 'Cuentas entre el negocio y Mis finanzas'} :</p>
        <h2 className="subtitulo">Hay una diferencia en tu inversión</h2>
        {vista.cuentas.map((cuenta) => (
          <div key={cuenta.rol} className="mf-descalce-cuenta">
            <p className="etiqueta">/ {cuenta.cuenta} :</p>
            <dl className="mf-descalce-datos">
              <div><dt>En Mis finanzas</dt><dd><strong>{formatearCentavos(cuenta.antes_centavos)}</strong></dd></div>
              <div><dt>Según el libro del negocio</dt><dd><strong>{formatearCentavos(cuenta.despues_centavos)}</strong></dd></div>
              <div><dt>Diferencia</dt><dd><strong>{formatearCentavos(cuenta.diferencia_centavos)}</strong></dd></div>
            </dl>
          </div>
        ))}
        {estado?.error ? (
          <div className="error" role="alert">
            <strong>No se pudo ajustar la inversión.</strong> {pegado(estado.error)} No se guardó ningún cambio.
          </div>
        ) : <p className="aviso" role="note">{pegado(vista.mensaje)}</p>}
        <div className="acciones">
          <button className="boton boton--secundario" type="button" onClick={() => setOculto(true)}>Volver sin cambios</button>
        </div>
      </section>
    );
  }

  const totalDiferencia = vista.cuentas.reduce((total, cuenta) => total + BigInt(cuenta.diferencia_centavos), 0n);
  return (
    <section className="mf-panel mf-descalce mf-panel--ajuste" aria-label="Ajuste de inversión">
      <p className="etiqueta">/ Ajuste de inversión :</p>
      <h2 className="subtitulo">{soloInversion ? 'Inversión: antes → después' : 'Cuentas entre el negocio y Mis finanzas: antes → después'}</h2>
      <p className="ayuda">{soloInversion
        ? (vista.cuentas.some((c) => c.causa === 'B')
          ? `Tu inversión figura ${formatearCentavos(totalDiferencia)} por debajo de lo que pusiste. Revisá el cambio: no se guarda nada hasta que lo confirmes vos.`
          : `Falta registrar en tu inversión la apertura del negocio: ${formatearCentavos(totalDiferencia)}. Revisá el cambio: no se guarda nada hasta que lo confirmes vos.`)
        : 'Revisá los importes y la fecha antes de confirmar. No se guarda nada hasta que lo confirmes vos.'}</p>
      {vista.cuentas.some((c) => c.causa === 'B') && (
        <div className="aviso mf-descalce-alerta" role="note">
          <h3>El capital del negocio queda negativo</h3>
          <p>El negocio arrancó con capital negativo. Podés registrar la inversión igual; el capital del negocio no cambia con esta corrección.</p>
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
        <span>{vista.cuentas.length === 1
          ? <>Confirmo que soy el titular y que quiero registrar <strong>{vista.cuentas[0].cuenta}: {formatearCentavos(vista.cuentas[0].antes_centavos)} → {formatearCentavos(vista.cuentas[0].despues_centavos)}</strong> con fecha <strong>{fechaAr(vista.cuentas[0].fecha)}</strong>.</>
          : 'Confirmo que soy el titular y que quiero registrar las cuentas mostradas con sus fechas.'}</span>
      </label>
      {aviso && <p className="aviso" role="status">{pegado(aviso)}</p>}
      {estado?.error && (
        <div className="error" role="alert">
          <strong>No se pudo ajustar la inversión.</strong> {pegado(estado.error)} No se guardó ningún cambio.
        </div>
      )}
      <form action={enviar} aria-busy={pendiente}>
        <input type="hidden" name="libro_id" value={vista.libro_id} />
        <input type="hidden" name="huella" value={vista.huella} />
        <input type="hidden" name="clave" value={clave} />
        <div className="acciones">
          <button className="boton boton--fuego" type="submit" disabled={!confirmado || pendiente}>
            {pendiente ? 'Registrando…' : 'Registrar inversión'}
          </button>
          <button className="boton boton--secundario" type="button" onClick={() => setOculto(true)}>Volver sin cambios</button>
        </div>
      </form>
    </section>
  );
}

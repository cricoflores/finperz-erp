'use client';

import type { AvisoReversaNegocio } from '@finperz/motor';
import { useActionState, useEffect, useId, useState } from 'react';
import { formatearCentavos, hoyArgentino } from '../formato-dinero';
import { revertirAsientoPersonalAccion, type EstadoAccionMisFinanzas } from './acciones';

const inicial: EstadoAccionMisFinanzas = {};
const fechaCorta = (iso: string) => iso.split('-').reverse().join('/');

export function PanelAvisosReversa({ avisos }: { avisos: AvisoReversaNegocio[] }) {
  if (avisos.length === 0) return null;
  return (
    <section className="mf-panel mf-reversa" aria-label="Cambios en el negocio para revisar">
      <p className="etiqueta">/ Para revisar :</p>
      <h2 className="subtitulo">Movimientos revertidos en el negocio</h2>
      <p className="ayuda">El negocio revirtió un movimiento que ya tenías confirmado acá. Tu lado personal no se cambió solo: podés revertirlo cuando quieras.</p>
      <ul className="mf-reversa-lista">
        {avisos.map((aviso) => <Aviso key={aviso.operacion_id} aviso={aviso} />)}
      </ul>
    </section>
  );
}

function Aviso({ aviso }: { aviso: AvisoReversaNegocio }) {
  const [abierto, setAbierto] = useState(false);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [fecha, setFecha] = useState(() => aviso.asiento_personal_fecha > hoyArgentino() ? aviso.asiento_personal_fecha : hoyArgentino());
  const [estado, enviar, enviando] = useActionState(revertirAsientoPersonalAccion, inicial);
  const id = useId();

  useEffect(() => {
    if (!estado.ok) return;
    setAbierto(false);
    setClave(crypto.randomUUID());
  }, [estado.ok]);

  return (
    <li className="mf-reversa-aviso">
      <div className="aviso mf-reversa-aviso__caja" role="status">
        <p>
          <strong>{aviso.negocio_nombre}</strong> revirtió un movimiento del{' '}
          <strong>{fechaCorta(aviso.fecha)}</strong> por <strong>{formatearCentavos(aviso.importe_centavos)}</strong>.
        </p>
        <p>Todavía sigue anotado en «Mis finanzas». No se deshizo solo.</p>
      </div>
      {!abierto ? (
        <button className="boton boton--secundario boton--chico" type="button" onClick={() => setAbierto(true)}>
          Revertir en Mis finanzas
        </button>
      ) : (
        <form className="mf-reversa-confirmar" action={enviar} aria-busy={enviando}>
          <input type="hidden" name="asiento_id" value={aviso.asiento_personal_id} />
          <input type="hidden" name="motivo" value={`Reversa por movimiento revertido en ${aviso.negocio_nombre}`.slice(0, 300)} />
          <input type="hidden" name="clave" value={clave} />
          <p className="ayuda">¿Revertir en «Mis finanzas» el movimiento del {fechaCorta(aviso.fecha)} de {aviso.negocio_nombre}?</p>
          <div className="campo">
            <label htmlFor={`${id}-fecha`}>Fecha de la reversa</label>
            <input id={`${id}-fecha`} name="fecha" type="date" value={fecha} min={aviso.asiento_personal_fecha}
              onChange={(evento) => { setFecha(evento.target.value); setClave(crypto.randomUUID()); }} required />
          </div>
          {estado.error && <p className="error" role="alert">{estado.error}</p>}
          <div className="acciones">
            <button className="boton boton--fuego boton--chico" type="submit" disabled={enviando}>{enviando ? 'Revirtiendo…' : 'Confirmar reversa'}</button>
            <button className="boton boton--secundario boton--chico" type="button" onClick={() => setAbierto(false)} disabled={enviando}>Cancelar</button>
          </div>
        </form>
      )}
    </li>
  );
}

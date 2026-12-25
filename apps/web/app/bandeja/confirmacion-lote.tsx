'use client';

import { useId, useState, type ReactNode } from 'react';
import './confirmacion-lote.css';

export type ConfirmacionLoteProps = {
  etiqueta: string;
  titulo: string;
  bajada?: string;
  volver: string;
  resumen: ReactNode;
  visibles: ReactNode;
  cantidad: number;
  fueraDeVista: number;
  textoAviso?: string;
  textoCasilla?: string;
  textoSinFuera?: string;
  textoConfirmar: string;
  claveSeleccion: string;
  enviando?: boolean;
  error?: string | null;
  onVolver: () => void;
  onConfirmar: (confirmaFueraDeVista: boolean) => void;
  resultado?: ReactNode;
};

export function ConfirmacionLote(props: ConfirmacionLoteProps) {
  const {
    etiqueta, titulo, bajada, volver, resumen, visibles, cantidad, fueraDeVista,
    textoAviso, textoCasilla, textoSinFuera, textoConfirmar, claveSeleccion, enviando, error,
    onVolver, onConfirmar, resultado,
  } = props;
  const [marcado, setMarcado] = useState({ clave: claveSeleccion, acepta: false });
  const tituloId = useId();
  const acepta = marcado.clave === claveSeleccion && marcado.acepta;
  if (resultado !== undefined && resultado !== null) return <>{resultado}</>;
  const requiere = fueraDeVista > 0;
  const bloqueado = cantidad === 0 || Boolean(enviando) || (requiere && !acepta);
  return (
    <div className="confirmacion-lote">
      <button type="button" className="enlace confirmacion-volver" onClick={onVolver} disabled={enviando}>← {volver}</button>
      <header className="confirmacion-cab">
        <p className="etiqueta">{etiqueta}</p>
        <h2 id={tituloId} className="confirmacion-titulo">{titulo}</h2>
        {bajada && <p className="bajada">{bajada}</p>}
      </header>
      <form aria-labelledby={tituloId} onSubmit={(evento) => {
        evento.preventDefault();
        if (!bloqueado) onConfirmar(requiere && acepta);
      }}>
        {resumen}
        {visibles}
        {requiere ? (
          <div className="aviso confirmacion-fuera" role="note">
            {textoAviso && <p>{textoAviso}</p>}
            <label className="casilla confirmacion-casilla">
              <input type="checkbox" checked={acepta} onChange={(evento) => setMarcado({ clave: claveSeleccion, acepta: evento.target.checked })} />
              <span>{textoCasilla}</span>
            </label>
          </div>
        ) : textoSinFuera ? <p className="ayuda">{textoSinFuera}</p> : null}
        {error && <p className="error" role="alert">{error}</p>}
        <div className="acciones confirmacion-acciones">
          <button type="button" className="boton boton--secundario" onClick={onVolver} disabled={enviando}>{volver}</button>
          <button type="submit" className="boton boton--fuego" disabled={bloqueado}>{textoConfirmar}</button>
        </div>
      </form>
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';

import { ULTIMAS_VERSIONES, VERSION_ACTUAL } from './version';

// Al pie del menú: botón con la versión vigente y panel «Qué cambió» con las últimas cuatro.
export function VersionYCambios() {
  const [abierto, setAbierto] = useState(false);
  const botonRef = useRef<HTMLButtonElement>(null);
  const dialogoRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialogo = dialogoRef.current;
    if (!abierto || !dialogo) return;
    if (!dialogo.open) dialogo.showModal();
    return () => {
      if (dialogo.open) dialogo.close();
      botonRef.current?.focus();
    };
  }, [abierto]);

  const cerrar = () => setAbierto(false);

  return (
    <>
      <div className="menu-pie-version">
        <button ref={botonRef} type="button" className="menu-version" onClick={() => setAbierto(true)}>
          Versión {VERSION_ACTUAL}
        </button>
      </div>
      {abierto && (
        <dialog
          ref={dialogoRef}
          className="cambio-dialogo"
          aria-labelledby="cambio-titulo"
          onCancel={(evento) => { evento.preventDefault(); cerrar(); }}
          onClick={(evento) => { if (evento.target === evento.currentTarget) cerrar(); }}
        >
          <div className="cambio-cabecera">
            <div>
              <p className="cambio-etiqueta">/ Versión actual {VERSION_ACTUAL} :</p>
              <h2 id="cambio-titulo">Qué cambió</h2>
              <p className="ayuda">Lo último que cambió en finperz, en palabras simples.</p>
            </div>
            <button type="button" className="cambio-cerrar" aria-label="Cerrar Qué cambió" onClick={cerrar}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              </svg>
            </button>
          </div>
          <div className="cambio-lista">
            {ULTIMAS_VERSIONES.map((version, indice) => (
              <article key={version.version} className={`cambio-version${indice === 0 ? ' cambio-version--actual' : ''}`}>
                <div className="cambio-version-cab">
                  <h3>Versión {version.version}</h3>
                  <span className="cambio-fecha">{version.fecha}</span>
                </div>
                <ul>
                  {version.cambios.map((cambio) => <li key={cambio}>{cambio}</li>)}
                </ul>
              </article>
            ))}
          </div>
          <div className="cambio-pie">
            <p className="cambio-nota">Estás viendo la versión {VERSION_ACTUAL}.</p>
            <button type="button" className="boton boton--tinta boton--chico" onClick={cerrar}>Cerrar</button>
          </div>
        </dialog>
      )}
    </>
  );
}

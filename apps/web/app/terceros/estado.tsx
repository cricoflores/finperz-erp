'use client';

import { useEffect, useRef, useState } from 'react';

import { desactivarTerceroAccion, reactivarTerceroAccion } from './acciones';
import { textos, type Rol } from './textos';

/** Desactivar (con confirmación) o reactivar la ficha. Quién lo ve lo decide la ficha; si se puede, el motor. */
export function EstadoDeTercero({ rol, libro, id, activa }: { rol: Rol; libro: string; id: string; activa: boolean }) {
  const { singular } = textos[rol];
  const [confirmando, setConfirmando] = useState(false);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const cerrojo = useRef(false);
  const boton = useRef<HTMLButtonElement>(null);
  const montado = useRef(false);

  // Al abrir, cancelar o guardar, el foco sigue en el botón que corresponde.
  useEffect(() => {
    if (montado.current) boton.current?.focus();
    montado.current = true;
  }, [confirmando, activa]);

  async function guardar() {
    if (cerrojo.current) return;
    cerrojo.current = true;
    setEnviando(true);
    setError('');
    const accion = activa ? desactivarTerceroAccion : reactivarTerceroAccion;
    const r = await accion(clave, { libro_id: libro, tercero_id: id }).catch(() => ({ error: 'No pudimos guardar el cambio. Probá de nuevo.' }));
    if (r?.error) setError(r.error);
    else { setConfirmando(false); setClave(crypto.randomUUID()); }
    cerrojo.current = false;
    setEnviando(false);
  }

  return (
    <div className="terceros-estado">
      {activa && confirmando ? (
        <div role="group" aria-label={`Confirmar: desactivar ${singular}`}>
          <p>Con movimientos no se borra: se conserva la historia y la podés reactivar cuando quieras.</p>
          <div className="terceros-botones">
            <button ref={boton} type="button" className="boton boton--tinta boton--chico" disabled={enviando} onClick={guardar}>{enviando ? 'Guardando…' : 'Sí, desactivar'}</button>
            <button type="button" className="boton boton--secundario boton--chico" disabled={enviando} onClick={() => { setConfirmando(false); setError(''); }}>Cancelar</button>
          </div>
        </div>
      ) : (
        <button ref={boton} type="button" className="boton boton--secundario boton--chico" disabled={enviando} onClick={activa ? () => setConfirmando(true) : guardar}>
          {enviando ? 'Guardando…' : `${activa ? 'Desactivar' : 'Reactivar'} ${singular}`}
        </button>
      )}
      {error && <p className="aviso aviso--alerta" role="alert">{error}</p>}
    </div>
  );
}

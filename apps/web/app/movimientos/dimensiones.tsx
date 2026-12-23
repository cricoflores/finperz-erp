'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useRef, useState } from 'react';

import { corregirDimensionMovimiento, type EstadoDimension } from './acciones';
import './estilos-dimensiones.css';

export type DimensionOpcion = { id: string; nombre: string; activa: boolean };
export type RenglonDimension = {
  id: string; codigo: string; cuenta: string; rol: string | null;
  sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean; motivo_comun: string | null;
};
const estadoInicial: EstadoDimension = { error: null };

export function CorregirDimension({ libroId, numero, motivo, renglones, sucursales, turnos }: {
  libroId: string; numero: number; motivo: string;
  renglones: RenglonDimension[]; sucursales: DimensionOpcion[]; turnos: DimensionOpcion[];
}) {
  const [abierto, setAbierto] = useState(false);
  const volverFoco = useRef(false), botonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!abierto && volverFoco.current) botonRef.current?.focus(); }, [abierto]);
  const cerrar = () => { volverFoco.current = true; setAbierto(false); };
  return (
    <>
      <button ref={botonRef} type="button" className="boton boton--secundario boton--chico"
        aria-label={`Cambiar sucursal y turno de ${motivo}`} onClick={() => { volverFoco.current = false; setAbierto(true); }}>
        Cambiar
      </button>
      {abierto && <DialogoDimension libroId={libroId} numero={numero} motivo={motivo} renglones={renglones}
        sucursales={sucursales} turnos={turnos} onCerrar={cerrar} />}
    </>
  );
}

function DialogoDimension({ libroId, numero, motivo, renglones, sucursales, turnos, onCerrar }: {
  libroId: string; numero: number; motivo: string;
  renglones: RenglonDimension[]; sucursales: DimensionOpcion[]; turnos: DimensionOpcion[]; onCerrar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (dialogo.current && !dialogo.current.open) dialogo.current.showModal(); }, []);
  return (
    <dialog ref={dialogo} className="mov-dim-dialogo" aria-labelledby={`mov-dim-titulo-${numero}`}
      onCancel={(evento) => { evento.preventDefault(); onCerrar(); }}>
      <div className="mov-dim-dialogo-cab">
        <h2 id={`mov-dim-titulo-${numero}`}>Cambiar sucursal y turno</h2>
        <p className="etiqueta">/ Asiento #{numero} · {motivo} :</p>
      </div>
      <p className="ayuda">El movimiento registrado no cambia: ni la fecha, ni la cuenta, ni el importe. Solo cambia dónde se cuenta en el resultado, y queda anotado quién lo cambió.</p>
      {renglones.map((renglon) => (
        <FormDimension key={renglon.id} libroId={libroId} renglon={renglon} sucursales={sucursales} turnos={turnos} onCerrar={onCerrar} />
      ))}
    </dialog>
  );
}

function FormDimension({ libroId, renglon, sucursales, turnos, onCerrar }: {
  libroId: string; renglon: RenglonDimension; sucursales: DimensionOpcion[]; turnos: DimensionOpcion[]; onCerrar: () => void;
}) {
  const router = useRouter();
  const [estado, enviar, enviando] = useActionState(corregirDimensionMovimiento, estadoInicial);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [sucursal, setSucursal] = useState(renglon.comun_confirmado ? '__comun' : renglon.sucursal_id ?? '');
  const [turno, setTurno] = useState(renglon.turno_id ?? '');
  const [motivoComun, setMotivoComun] = useState(renglon.motivo_comun ?? '');
  useEffect(() => { if (estado.guardado) { router.refresh(); onCerrar(); } }, [estado.guardado, router, onCerrar]);
  const cambiar = (accion: () => void) => { accion(); setClave(crypto.randomUUID()); };
  const comun = sucursal === '__comun', quitaMarca = renglon.comun_confirmado && !comun;
  return (
    <form action={enviar} className="mov-dim-form">
      <input type="hidden" name="libro_id" value={libroId} />
      <input type="hidden" name="renglon_id" value={renglon.id} />
      <input type="hidden" name="clave" value={clave} />
      <p className="mov-dim-cuenta"><strong>{renglon.cuenta}</strong> <span>{renglon.codigo}</span></p>
      <div className="mov-dim-campos">
        <div className="campo"><label htmlFor={`dim-suc-${renglon.id}`}>Sucursal</label>
          <select id={`dim-suc-${renglon.id}`} name="sucursal_id" value={sucursal} disabled={enviando}
            onChange={(e) => cambiar(() => setSucursal(e.target.value))}>
            <option value="">Total (común a todas)</option>
            {sucursales.filter((s) => s.activa || s.id === renglon.sucursal_id).map((s) => (
              <option key={s.id} value={s.id}>{s.nombre}</option>
            ))}
            {renglon.rol === 'cmv' && <option value="__comun">Común a todos los locales</option>}
          </select></div>
        <div className="campo"><label htmlFor={`dim-turno-${renglon.id}`}>Turno</label>
          <select id={`dim-turno-${renglon.id}`} name="turno_id" value={turno} disabled={enviando}
            onChange={(e) => cambiar(() => setTurno(e.target.value))}>
            <option value="">Total (todos los turnos)</option>
            {turnos.filter((t) => t.activa || t.id === renglon.turno_id).map((t) => (
              <option key={t.id} value={t.id}>{t.nombre}</option>
            ))}
          </select></div>
        {comun && (
          <div className="campo"><label htmlFor={`dim-comun-${renglon.id}`}>Por qué es común</label>
            <input id={`dim-comun-${renglon.id}`} name="motivo_comun" type="text" maxLength={300} required disabled={enviando}
              value={motivoComun} placeholder="Ej. Se compra junto para todos los locales"
              onChange={(e) => cambiar(() => setMotivoComun(e.target.value))} /></div>
        )}
      </div>
      {quitaMarca && <p className="aviso" role="note">Al guardar se quita la marca de compra común y su motivo.</p>}
      {estado.error && <p className="aviso aviso--alerta" role="alert">{estado.error}</p>}
      <div className="acciones">
        <button type="submit" className="boton boton--tinta" disabled={enviando}>{enviando ? 'Guardando…' : 'Guardar cambio'}</button>
      </div>
    </form>
  );
}

'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useCallback, useEffect, useRef, useState } from 'react';

import { formatearCentavos } from '../formato-dinero';
import { corregirDimensionMovimiento, type EstadoDimension } from './acciones';
import './estilos-dimensiones.css';

export type DimensionOpcion = { id: string; nombre: string; activa: boolean };
export type RenglonDimension = {
  id: string; codigo: string; cuenta: string; rol: string | null; renglon_resultado: string | null;
  sucursal_id: string | null; turno_id: string | null; comun_confirmado: boolean; motivo_comun: string | null; importe_centavos: string;
};
const estadoInicial: EstadoDimension = { error: null };
const esVentaResultado = (renglon: RenglonDimension) => ['ventas_salon', 'ventas_delivery', 'descuentos_apps'].includes(renglon.renglon_resultado ?? '');
const fechaCorta = (fecha: string) => { const [a, m, d] = fecha.split('-'); return `${d}/${m}/${a}`; };

export function CorregirDimension({ libroId, numero, fecha, motivo, renglones, sucursales, turnos }: {
  libroId: string; numero: number; fecha: string; motivo: string; renglones: RenglonDimension[]; sucursales: DimensionOpcion[]; turnos: DimensionOpcion[];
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
      {abierto && <DialogoDimension libroId={libroId} numero={numero} fecha={fecha} motivo={motivo} renglones={renglones}
        sucursales={sucursales} turnos={turnos} onCerrar={cerrar} />}
    </>
  );
}

function DialogoDimension({ libroId, numero, fecha, motivo, renglones, sucursales, turnos, onCerrar }: {
  libroId: string; numero: number; fecha: string; motivo: string; renglones: RenglonDimension[]; sucursales: DimensionOpcion[]; turnos: DimensionOpcion[]; onCerrar: () => void;
}) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const [guardandoIds, setGuardandoIds] = useState<string[]>([]);
  const marcarGuardando = useCallback((id: string, valor: boolean) => setGuardandoIds((actual) => (valor ? (actual.includes(id) ? actual : [...actual, id]) : actual.filter((x) => x !== id))), []);
  useEffect(() => { if (dialogo.current && !dialogo.current.open) dialogo.current.showModal(); }, []);
  const variasFilas = renglones.length > 1;
  return (
    <dialog ref={dialogo} className="mov-dim-dialogo" aria-labelledby={`mov-dim-titulo-${numero}`}
      onCancel={(evento) => { evento.preventDefault(); onCerrar(); }}>
      <div className="mov-dim-dialogo-cab">
        <h2 id={`mov-dim-titulo-${numero}`}>Cambiar sucursal y turno</h2>
        <p className="etiqueta">/ Asiento #{numero} · {fechaCorta(fecha)} · {motivo} :</p>
      </div>
      <p className="ayuda">El movimiento registrado no cambia: ni la fecha, ni la cuenta, ni el importe. Solo cambia dónde se cuenta en el resultado, y queda anotado quién lo cambió.</p>
      {renglones.map((renglon) => (
        <FormDimension key={renglon.id} libroId={libroId} renglon={renglon} variasFilas={variasFilas}
          sucursales={sucursales} turnos={turnos} onCerrar={onCerrar} onGuardando={marcarGuardando} />
      ))}
      {variasFilas && <div className="acciones mov-dim-dialogo-acciones">
        <button type="button" className="boton boton--secundario" onClick={onCerrar} disabled={guardandoIds.length > 0}>Cerrar</button>
      </div>}
    </dialog>
  );
}

function FormDimension({ libroId, renglon, variasFilas, sucursales, turnos, onCerrar, onGuardando }: {
  libroId: string; renglon: RenglonDimension; variasFilas: boolean; sucursales: DimensionOpcion[]; turnos: DimensionOpcion[]; onCerrar: () => void; onGuardando: (id: string, valor: boolean) => void;
}) {
  const router = useRouter();
  const [estado, enviar, enviando] = useActionState(corregirDimensionMovimiento, estadoInicial);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [base, setBase] = useState(() => ({ sucursal: renglon.comun_confirmado ? '__comun' : renglon.sucursal_id ?? '', turno: renglon.turno_id ?? '', motivo: renglon.motivo_comun ?? '' }));
  const [sucursal, setSucursal] = useState(base.sucursal);
  const [turno, setTurno] = useState(base.turno);
  const [motivoComun, setMotivoComun] = useState(base.motivo);
  const [guardado, setGuardado] = useState(false);
  const comun = sucursal === '__comun';
  const motivoActual = comun ? motivoComun.trim() : '';
  const hayCambios = sucursal !== base.sucursal || turno !== base.turno || motivoActual !== base.motivo;
  const quitaMarca = base.sucursal === '__comun' && !comun;
  const variasActivas = sucursales.filter((s) => s.activa).length > 1;
  const marcable = renglon.rol === 'cmv' && (variasActivas || base.sucursal === '__comun' || comun);
  const venta = esVentaResultado(renglon);
  const visto = useRef(estado);
  useEffect(() => { onGuardando(renglon.id, enviando); }, [enviando, renglon.id, onGuardando]);
  useEffect(() => {
    if (visto.current === estado) return;
    visto.current = estado;
    if (!estado.guardado) return;
    setBase({ sucursal, turno, motivo: motivoActual }); setGuardado(true); setClave(crypto.randomUUID());
    router.refresh(); if (!variasFilas) onCerrar();
  }, [estado, sucursal, turno, motivoActual, variasFilas, router, onCerrar]);
  const cambiar = (accion: () => void) => { accion(); setGuardado(false); setClave(crypto.randomUUID()); };
  return (
    <form action={enviar} className="mov-dim-form">
      <input type="hidden" name="libro_id" value={libroId} />
      <input type="hidden" name="renglon_id" value={renglon.id} />
      <input type="hidden" name="clave" value={clave} />
      <div className="mov-dim-cuenta"><p><strong>{renglon.cuenta}</strong> <span>{renglon.codigo}</span></p>
        <p className="mov-dim-importe monto">{formatearCentavos(renglon.importe_centavos)}</p></div>
      <div className="mov-dim-campos">
        <div className="campo"><label htmlFor={`dim-suc-${renglon.id}`}>Sucursal</label>
          <select id={`dim-suc-${renglon.id}`} name="sucursal_id" value={sucursal} disabled={enviando}
            onChange={(e) => cambiar(() => setSucursal(e.target.value))}>
            <option value="">{venta || renglon.rol === 'cmv' ? 'Sin asignar' : 'Total (común a todas)'}</option>
            {sucursales.filter((s) => s.activa || s.id === renglon.sucursal_id).map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            {marcable && <option value="__comun">Común a todos los locales</option>}
          </select></div>
        <div className="campo"><label htmlFor={`dim-turno-${renglon.id}`}>Turno</label>
          <select id={`dim-turno-${renglon.id}`} name="turno_id" value={turno} disabled={enviando}
            onChange={(e) => cambiar(() => setTurno(e.target.value))}>
            <option value="">{venta ? 'Sin turno' : 'Total (todos los turnos)'}</option>
            {turnos.filter((t) => t.activa || t.id === renglon.turno_id).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
          </select></div>
        {comun && <div className="campo"><label htmlFor={`dim-comun-${renglon.id}`}>Por qué es común</label>
          <input id={`dim-comun-${renglon.id}`} name="motivo_comun" type="text" maxLength={300} required disabled={enviando}
            value={motivoComun} placeholder="Ej. Se compra junto para todos los locales" onChange={(e) => cambiar(() => setMotivoComun(e.target.value))} /></div>}
      </div>
      {quitaMarca && <p className="aviso" role="note">Al guardar se quita la marca de compra común y su motivo.</p>}
      {guardado && !hayCambios && <p className="aviso mov-dim-guardado" role="status">Guardado</p>}
      {estado.error && <p className="aviso aviso--alerta" role="alert">{estado.error}</p>}
      <div className="acciones">
        {!variasFilas && <button type="button" className="boton boton--secundario" onClick={onCerrar} disabled={enviando}>Cancelar</button>}
        <button type="submit" className="boton boton--tinta" disabled={enviando || !hayCambios}>{enviando ? 'Guardando…' : 'Guardar cambio'}</button>
      </div>
    </form>
  );
}

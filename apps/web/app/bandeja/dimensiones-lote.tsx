'use client';
import './lote-dimensiones.css';

export type CuentaOpcion = { id: string; codigo: string; nombre: string; tipo: string; rol: string | null; renglon_resultado: string | null };
export type DimensionOpcion = { id: string; nombre: string; activa: boolean };
export type EstadoFila = { cuenta: string; sucursal: string; turno: string; comun: boolean; motivo: string; avisoQuita: boolean };
export type FilaDimensiones = { id: string; linea: number; motivo: string; contrapartidaId: string; sucursalId: string; turnoId: string; comunConfirmado: boolean; motivoComun: string };
export type ErrorFila = { id?: string; texto: string };
const VENTAS = new Set(['ventas_salon', 'ventas_delivery', 'descuentos_apps']);
const esVenta = (c?: CuentaOpcion) => VENTAS.has(c?.renglon_resultado ?? '');
export const esResultado = (c?: CuentaOpcion) => !!c && (c.tipo === 'ingreso' || c.tipo === 'egreso');
export const vaciaSucursal = (c?: CuentaOpcion) => !c ? 'Total' : esVenta(c) || c.rol === 'cmv' ? 'Sin asignar' : 'Total (común a todas)';
export const vaciaTurno = (c?: CuentaOpcion) => c && esVenta(c) ? 'Sin turno' : 'Total (todos los turnos)';
export const inicialFila = (f: FilaDimensiones): EstadoFila => ({ cuenta: f.contrapartidaId, sucursal: f.sucursalId, turno: f.turnoId, comun: f.comunConfirmado, motivo: f.motivoComun, avisoQuita: false });

export function calcularFila(f: FilaDimensiones, e: EstadoFila, c: CuentaOpcion | undefined, varias: boolean) {
  const noResultado = !!c && !esResultado(c), comun = !noResultado && e.comun && (!c || c.rol === 'cmv');
  return { cuenta: e.cuenta, sucursal: noResultado ? '' : e.sucursal, turno: noResultado ? '' : e.turno, comun,
    motivo: comun ? e.motivo.trim() : '', noResultado,
    avisoNoResultado: noResultado && (Boolean(e.sucursal || e.turno || e.comun || e.motivo.trim()) || Boolean(f.sucursalId || f.turnoId || f.comunConfirmado || f.motivoComun)),
    quitaMarca: e.avisoQuita,
    ofreceComun: !noResultado && (varias || f.comunConfirmado) && (c ? c.rol === 'cmv' : f.comunConfirmado),
    comunNoVale: e.comun && !!c && !noResultado && c.rol !== 'cmv' };
}

type Cambio = Partial<EstadoFila>;
export function CamposDimensiones({ fila, estado, cuenta, calc, sucursales, turnos, variasActivas, hayTurnos, puedeResolver, error, enviando, onCambio }: {
  fila: FilaDimensiones; estado: EstadoFila; cuenta?: CuentaOpcion; calc: ReturnType<typeof calcularFila>; sucursales: DimensionOpcion[];
  turnos: DimensionOpcion[]; variasActivas: boolean; hayTurnos: boolean; puedeResolver: boolean; error?: ErrorFila; enviando: boolean; onCambio: (c: Cambio) => void;
}) {
  const id = `lote-dim-${fila.id}`, nombre = (l: DimensionOpcion[], v: string, fem: boolean) => {
    const d = l.find((x) => x.id === v); return d ? `${d.nombre}${d.activa ? '' : fem ? ' (inactiva)' : ' (inactivo)'}` : '';
  };
  const avisos = [error && `${id}-error`, calc.comunNoVale && `${id}-comun`, calc.avisoNoResultado && `${id}-resultado`].filter(Boolean).join(' ') || undefined;
  if (!puedeResolver) return (
    <div className="lote-dims">
      {(variasActivas || fila.sucursalId || fila.comunConfirmado) && <div className="lote-dim-campo"><span className="lote-dim-etiqueta">Sucursal</span><span className="lote-dim-valor">{fila.comunConfirmado ? 'Común a todos los locales' : nombre(sucursales, fila.sucursalId, true) || vaciaSucursal(cuenta)}</span>{fila.comunConfirmado && fila.motivoComun && <span className="lote-dim-valor">Por qué es común: {fila.motivoComun}</span>}</div>}
      {(hayTurnos || fila.turnoId) && <div className="lote-dim-campo"><span className="lote-dim-etiqueta">Turno</span><span className="lote-dim-valor">{nombre(turnos, fila.turnoId, false) || vaciaTurno(cuenta)}</span></div>}
      {error && <p className="lote-dim-error" id={`${id}-error`}>{error.texto}</p>}
    </div>
  );
  const inputMotivo = variasActivas && estado.comun;
  return (
    <div className="lote-dims">
      {variasActivas ? <div className="lote-dim-campo lote-dim-campo--sucursal">
        <label htmlFor={`${id}-sucursal`}>Sucursal</label>
        <select id={`${id}-sucursal`} value={estado.comun && calc.ofreceComun ? '__comun' : estado.sucursal} disabled={enviando || calc.noResultado} aria-describedby={avisos}
          onChange={(ev) => { const v = ev.target.value; if (v === '__comun') onCambio({ comun: true, sucursal: '', avisoQuita: false }); else onCambio({ comun: false, sucursal: v, ...(estado.comun ? { motivo: '' } : {}), avisoQuita: fila.comunConfirmado }); }}>
          <option value="">{vaciaSucursal(cuenta)}</option>
          {sucursales.filter((s) => s.activa || s.id === estado.sucursal || s.id === fila.sucursalId).map((s) => <option key={s.id} value={s.id}>{s.nombre}{s.activa ? '' : ' (inactiva)'}</option>)}
          {calc.ofreceComun && <option value="__comun">Común a todos los locales</option>}
        </select></div>
      : (fila.sucursalId || fila.comunConfirmado || estado.comun) && <div className="lote-dim-campo"><span className="lote-dim-etiqueta">Sucursal</span><span className="lote-dim-valor">{estado.comun ? 'Común a todos los locales' : nombre(sucursales, estado.sucursal, true) || vaciaSucursal(cuenta)}</span>{estado.comun && fila.motivoComun && <span className="lote-dim-valor">Por qué es común: {fila.motivoComun}</span>}</div>}
      {hayTurnos ? <div className="lote-dim-campo lote-dim-campo--turno">
        <label htmlFor={`${id}-turno`}>Turno</label>
        <select id={`${id}-turno`} value={estado.turno} disabled={enviando || calc.noResultado} aria-describedby={avisos} onChange={(ev) => onCambio({ turno: ev.target.value })}>
          <option value="">{vaciaTurno(cuenta)}</option>
          {turnos.filter((t) => t.activa || t.id === estado.turno || t.id === fila.turnoId).map((t) => <option key={t.id} value={t.id}>{t.nombre}{t.activa ? '' : ' (inactivo)'}</option>)}
        </select></div>
      : (fila.turnoId || estado.turno) && <div className="lote-dim-campo"><span className="lote-dim-etiqueta">Turno</span><span className="lote-dim-valor">{nombre(turnos, estado.turno, false) || vaciaTurno(cuenta)}</span></div>}
      {inputMotivo && <div className="lote-dim-campo lote-dim-campo--motivo">
        <label htmlFor={`${id}-motivo`}>Por qué es común <span className="lote-dim-obligatorio">Obligatorio</span></label>
        <input id={`${id}-motivo`} type="text" maxLength={300} aria-required="true" placeholder="Ej. Se compra junto para todos los locales" value={estado.motivo} disabled={enviando || calc.noResultado || calc.comunNoVale} aria-invalid={error ? true : undefined} aria-describedby={avisos} onChange={(ev) => onCambio({ motivo: ev.target.value })} />
        {error && <p className="lote-dim-error" id={`${id}-error`}>{error.texto}</p>}
      </div>}
      {calc.quitaMarca && <p className="lote-dim-aviso">Al confirmar se quita la marca de compra común y su motivo.</p>}
      {calc.comunNoVale && <p className="lote-dim-aviso lote-dim-aviso--alerta" id={`${id}-comun`}>La compra común solo vale para mercadería (5.1.01): al confirmar se quitan la marca y su motivo.</p>}
      {calc.avisoNoResultado && <p className="lote-dim-aviso lote-dim-aviso--alerta" id={`${id}-resultado`}>Sucursal, turno y compra común solo van en cuentas de ingreso o gasto: al confirmar se quitan.</p>}
      {error && !inputMotivo && <p className="lote-dim-error" id={`${id}-error`}>{error.texto}</p>}
    </div>
  );
}

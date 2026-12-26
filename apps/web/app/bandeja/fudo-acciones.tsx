'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useId, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';

import { formatearCentavos } from '../formato-dinero';
import { confirmarDiaFudo, verDiaFudo, type DiaFudoVisto } from './acciones';
import { fechaLarga, LineasDesvio, ListaMedios, queFalta, textoVentas } from './fudo-textos';
import './ventas-fudo.css';

type Estado = { seleccion: string[]; setSeleccion: Dispatch<SetStateAction<string[]>>; setAviso: (aviso: string | null) => void };
const Contexto = createContext<Estado | null>(null);
export function useFudo() {
  const estado = useContext(Contexto);
  if (!estado) throw new Error('Falta EstadoFudo.');
  return estado;
}

/** Vive por encima de las vistas de la bandeja: conserva los días elegidos y el resultado al pasar de una a otra. */
export function EstadoFudo({ children }: { children: ReactNode }) {
  const [seleccion, setSeleccion] = useState<string[]>([]);
  const [aviso, setAviso] = useState<string | null>(null);
  return (
    <Contexto value={{ seleccion, setSeleccion, setAviso }}>
      <div role="status">{aviso && <p className="aviso fudo-hecho">{aviso}</p>}</div>
      {children}
    </Contexto>
  );
}

/** Confirma un solo día: primero muestra lo que hay ahora en el servidor y recién después pide el sí. */
export function ConfirmarDia({ libroId, fecha, texto, principal }: { libroId: string; fecha: string; texto: string; principal?: boolean }) {
  const router = useRouter();
  const { setAviso } = useFudo();
  const [visto, setVisto] = useState<DiaFudoVisto | null>(null);
  const [acepta, setAcepta] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clave = useRef('');
  const boton = useRef<HTMLButtonElement>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const abierto = visto !== null;
  useEffect(() => { if (abierto) titulo.current?.focus(); }, [abierto]);

  const mostrar = (nuevo: DiaFudoVisto | null) => { setVisto(nuevo); setAcepta(false); clave.current = crypto.randomUUID(); };
  const abrir = async () => {
    setOcupado(true); setError(null); setAviso(null);
    try {
      const r = await verDiaFudo(libroId, fecha);
      if (r.ok) mostrar(r.visto); else setError(r.error);
    } catch { setError('No pudimos leer el día. Probá de nuevo.'); } finally { setOcupado(false); }
  };
  const confirmar = async () => {
    if (!visto?.dia || ocupado) return;
    const { dia, huella } = visto;
    setOcupado(true); setError(null);
    try {
      const r = await confirmarDiaFudo({ clave: clave.current, libroId, fecha, huella,
        desvios: dia.desvios.map(({ billetera_id, diferencia_centavos }) => ({ billetera_id, diferencia_centavos })) });
      if (r.ok) {
        setAviso(`Se confirmó el ${fechaLarga(fecha).toLowerCase()}: ${textoVentas(dia.ventas)} por ${formatearCentavos(dia.total_centavos)}.${
          dia.en_revision > 0 ? ` ${dia.en_revision === 1 ? 'Quedó' : 'Quedaron'} aparte ${textoVentas(dia.en_revision)} en revisión por ${formatearCentavos(r.pendientes_centavos)}.` : ''}`);
        mostrar(null); router.refresh(); window.scrollTo({ top: 0 });
      } else {
        if (r.visto) { mostrar(r.visto); router.refresh(); }
        setError(r.error);
      }
    } catch { setError('No pudimos confirmar el día. Probá de nuevo.'); } finally { setOcupado(false); }
  };

  const dia = visto?.dia;
  const falta = dia ? queFalta(dia.motivos) : [];
  const conDesvio = Boolean(dia?.desvios.length);
  return (
    <div className="fudo-confirmar">
      <button ref={boton} type="button" className={`boton boton--${principal ? 'fuego' : 'secundario'}`} aria-expanded={abierto} disabled={ocupado && !abierto}
        onClick={() => { if (abierto) mostrar(null); else void abrir(); }}>{ocupado && !abierto ? 'Leyendo el día…' : texto}</button>
      {visto && (
        <section className="fudo-panel" aria-labelledby={id}>
          <h3 id={id} ref={titulo} tabIndex={-1}>Lo que vas a confirmar del {fechaLarga(fecha).toLowerCase()}</h3>
          {!dia || dia.ventas === 0 ? <p>No quedan ventas para confirmar en este día.</p> : (
            <>
              <p><strong>{textoVentas(dia.ventas)}</strong> por <strong>{formatearCentavos(dia.total_centavos)}</strong>. {dia.genera_asiento
                ? 'Se genera un solo asiento resumen.' : 'Las ventas y las anulaciones se compensan: no se genera asiento.'}</p>
              <ListaMedios medios={dia.medios} />
              {dia.en_revision > 0 && <p>{dia.en_revision === 1 ? 'Queda' : 'Quedan'} aparte <strong>{textoVentas(dia.en_revision)} en revisión</strong> por{' '}
                <strong>{formatearCentavos(dia.en_revision_centavos)}</strong>. Hasta resolver{dia.en_revision === 1 ? 'la' : 'las'}, el mes no se puede cerrar.</p>}
              {falta.length > 0 ? <p className="aviso">Antes hay que resolver: {falta.join(', ')}.</p> : conDesvio && (
                <>
                  {visto.desvios.map((d) => <LineasDesvio key={d.billetera_id} desvio={d} />)}
                  <label className="casilla confirmacion-casilla">
                    <input type="checkbox" checked={acepta} onChange={(e) => setAcepta(e.target.checked)} />
                    <span>Sí, confirmo este día igual aunque tenga un desvío de Mercado Pago.</span>
                  </label>
                </>
              )}
            </>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <div className="acciones">
            {dia && dia.ventas > 0 && falta.length === 0 && <button type="button" className="boton boton--fuego" disabled={ocupado || (conDesvio && !acepta)}
              onClick={confirmar}>{ocupado ? 'Confirmando…' : 'Confirmar este día'}</button>}
            <button type="button" className="boton boton--secundario" disabled={ocupado}
              onClick={() => { mostrar(null); setError(null); boton.current?.focus(); }}>Cancelar</button>
          </div>
        </section>
      )}
      {!visto && error && <p className="error" role="alert">{error}</p>}
    </div>
  );
}

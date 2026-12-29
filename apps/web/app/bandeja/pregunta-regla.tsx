'use client';

import { useRouter } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

import { formatearCentavos } from '../formato-dinero';
import { aplicarRegla, type ResultadoAplicarRegla } from './acciones';
import { fechaNum } from './fudo-textos';
import type { PendientesDeRegla } from './regla-pendientes';
import './pregunta-regla.css';

export type GrupoAplicado = { regla_id: string; contrapartida_id: string; sentido: 'entrada' | 'salida' };
type Ensenada = {
  libroId: string; pendientes: PendientesDeRegla; movimiento: string; contrapartidaId: string;
  campo: 'proveedor' | 'comentario'; texto: string; sentido: 'entrada' | 'salida'; cuenta: string;
};
type Paso =
  | { tipo: 'pregunta'; cambio: boolean }
  | { tipo: 'error'; mensaje: string | null }
  | { tipo: 'sin_respuesta' }
  | { tipo: 'hecho'; aplicadas: number }
  | { tipo: 'sin_coincidencias'; mensaje: string | null }
  | { tipo: 'no' }
  /** Lo que se confirmó desde un grupo de «Por regla», o por qué el grupo ya no está. */
  | { tipo: 'grupo'; contenido: ReactNode; alerta: boolean };

const VISIBLES = 4;
const Contexto = createContext<{
  preguntar: (ensenada: Ensenada) => void; aplicada: (GrupoAplicado & { cantidad: number }) | null; alFaltar: () => void; avisar: (contenido: ReactNode, alerta?: boolean) => void;
  limpiarAviso: () => void;
} | null>(null);
export function usePreguntaRegla() {
  const contexto = useContext(Contexto);
  if (!contexto) throw new Error('Falta PreguntaRegla.');
  return contexto;
}

const textoPendientes = (n: number) => `${n} ${n === 1 ? 'pendiente' : 'pendientes'}`;
const corregidos = (n: number) => n === 1 ? 'Quedó 1 como estaba, porque está corregido a mano.' : `Quedaron ${n} como estaban, porque están corregidos a mano.`;

/** Vive por encima de la lista: la pregunta y el resultado siguen aunque el renglón que enseñó la regla ya no esté. */
export function PreguntaRegla({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [ensenada, setEnsenada] = useState<Ensenada | null>(null);
  const [paso, setPaso] = useState<Paso | null>(null);
  const [aplicada, setAplicada] = useState<(GrupoAplicado & { cantidad: number }) | null>(null);
  const [sueltos, setSueltos] = useState(false);
  const [todos, setTodos] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const enCurso = useRef(false);
  const clave = useRef('');
  const foco = useRef<HTMLDivElement>(null);
  useEffect(() => { if (paso) foco.current?.focus(); }, [paso]);

  const mostrar = (nueva: Ensenada, cambio: string | null = null) => {
    clave.current = crypto.randomUUID();
    setEnsenada(nueva); setTodos(false); setAplicada(null);
    setPaso(nueva.pendientes.vista.cantidad > 0 ? { tipo: 'pregunta', cambio: cambio !== null } : { tipo: 'sin_coincidencias', mensaje: cambio });
  };
  const avisar = (contenido: ReactNode, alerta = false) => { setAplicada(null); setPaso({ tipo: 'grupo', contenido, alerta }); };
  const limpiarAviso = () => setPaso((actual) => (actual?.tipo === 'grupo' ? null : actual));
  const aplicar = async () => {
    if (!ensenada || enCurso.current) return;
    enCurso.current = true; setOcupado(true);
    const { regla_id, propuesta_id, vista } = ensenada.pendientes;
    const r = await aplicarRegla({ clave: clave.current, libroId: ensenada.libroId, reglaId: regla_id, propuestaId: propuesta_id,
      huella: vista.huella_pendientes }).catch((): ResultadoAplicarRegla => ({ tipo: 'sin_respuesta' }));
    if (r.tipo === 'cambio') mostrar({ ...ensenada, pendientes: r.pendientes }, r.mensaje); else setPaso(r);
    enCurso.current = false; setOcupado(false);
    if (r.tipo === 'hecho') { setSueltos(false); setAplicada({ regla_id, contrapartida_id: ensenada.contrapartidaId, sentido: ensenada.sentido, cantidad: r.aplicadas }); }
  };

  const vista = ensenada?.pendientes.vista;
  const n = vista?.cantidad ?? 0;
  const uno = n === 1;
  const omitidos = vista?.omitidas_corregidas ?? 0;
  const muestra = vista?.muestra ?? [];
  const pregunta = paso?.tipo === 'pregunta';
  const falla = paso?.tipo === 'error' || paso?.tipo === 'sin_respuesta';

  return (
    <Contexto value={{ preguntar: mostrar, aplicada, alFaltar: () => setSueltos(true), avisar, limpiarAviso }}>
      <div ref={foco} tabIndex={-1} className="regla-pregunta" role={paso ? 'region' : undefined} aria-label={paso ? 'Regla y pendientes' : undefined}>
        {paso?.tipo === 'grupo' && <div className={`aviso${paso.alerta ? ' aviso--alerta' : ' confirmacion-ok'}`} role={paso.alerta ? 'alert' : 'status'}>{paso.contenido}</div>}
        {paso && ensenada && paso.tipo !== 'grupo' && !falla && !(pregunta && paso.cambio) && (
          <div className="aviso" role="status">
            {pregunta && <p>Regla guardada y movimiento confirmado: <strong>{ensenada.movimiento}</strong>.</p>}
            {paso.tipo === 'hecho' && <>
              <p><strong>{paso.aplicadas === 1 ? 'Cambió' : 'Cambiaron'} {textoPendientes(paso.aplicadas)} a {ensenada.cuenta}.</strong> {
                paso.aplicadas === 1 ? 'Sigue sin confirmar: revisalo' : 'Siguen sin confirmar: revisalos'} acá abajo.</p>
              {omitidos > 0 && <p className="ayuda">{corregidos(omitidos)}</p>}
            </>}
            {paso.tipo === 'no' && <>
              <p><strong>{uno ? 'El pendiente quedó como estaba.' : `Los ${n} pendientes quedaron como estaban.`}</strong></p>
              <p className="ayuda">La regla se usa desde la próxima importación.</p>
            </>}
            {paso.tipo === 'hecho' && sueltos && <p className="ayuda">Los que no están en el grupo abierto quedaron en «De a uno» o en otra página.</p>}
            {paso.tipo === 'sin_coincidencias' && <>
              <p><strong>{paso.mensaje ?? 'Regla guardada y movimiento confirmado.'}</strong></p>
              <p className="ayuda">{paso.mensaje ? 'Ya no queda ninguno para cambiar.' : `No hay otros pendientes para cambiar por «${ensenada.texto}». La regla se usa desde la próxima importación.`}</p>
              {omitidos > 0 && <p className="ayuda">{corregidos(omitidos)}</p>}
            </>}
          </div>
        )}
        {pregunta && paso.cambio && (
          <div className="aviso aviso--alerta" role="alert">
            <p><strong>No se cambió ninguno.</strong> La Bandeja cambió mientras decidías.</p>
            <p className="ayuda">Esta es la lista actualizada.</p>
          </div>
        )}
        {pregunta && ensenada && (
          <section className="tarjeta" aria-labelledby="regla-pregunta">
            <div>
              <h2 id="regla-pregunta">{uno ? 'Hay 1 pendiente que coincide. ¿Lo cambio también?' : `Hay ${n} pendientes que coinciden. ¿Los cambio también?`}</h2>
              <p className="ayuda">{ensenada.campo === 'comentario' ? 'El comentario contiene' : 'El proveedor es'} «{ensenada.texto}» y {uno ? 'es' : 'son'} {
                ensenada.sentido === 'salida' ? (uno ? 'una salida' : 'salidas') : (uno ? 'una entrada' : 'entradas')} de plata. {uno ? 'Pasa' : 'Pasan'} a{' '}
                <strong>{ensenada.cuenta}</strong> y {uno ? 'sigue sin confirmar: lo revisás vos.' : 'siguen sin confirmar: los revisás vos.'}</p>
            </div>
            <table className="tabla-fudo mov-tabla regla-tabla">
              <caption className="solo-lectores">Pendientes que cambiarían de cuenta</caption>
              <thead><tr><th scope="col">Fecha</th><th scope="col">Comentario</th><th scope="col">Cuenta de hoy</th><th scope="col" className="tabla-num">Importe</th></tr></thead>
              <tbody id="regla-muestra">
                {muestra.slice(0, todos ? undefined : VISIBLES).map((m) => (
                  <tr key={m.id}>
                    <td><span className="mov-dato-etiqueta">Fecha</span><div>{fechaNum(m.fecha)}</div></td>
                    <td><span className="mov-dato-etiqueta">Coment.</span><div>{m.comentario}</div></td>
                    <td><span className="mov-dato-etiqueta">Hoy</span><div>{m.cuenta_codigo ? `${m.cuenta_codigo} ${m.cuenta_nombre}` : 'Sin cuenta'}</div></td>
                    <td className="tabla-num"><span className="mov-dato-etiqueta">Importe</span><div><span className={`monto${m.sentido === 'salida' ? ' bandeja-egreso' : ''}`}>
                      {formatearCentavos(m.sentido === 'salida' ? -BigInt(m.importe) : BigInt(m.importe), { conSigno: true })}</span></div></td>
                  </tr>
                ))}
              </tbody>
            </table>
            {muestra.length > VISIBLES && <button type="button" className="enlace" aria-expanded={todos} aria-controls="regla-muestra"
              onClick={() => setTodos(!todos)}>{todos ? 'Ver menos' : n > muestra.length ? `Ver ${muestra.length} de los ${n}` : `Ver los ${n}`}</button>}
            {n > muestra.length && <p className="ayuda">Acá se ven hasta {muestra.length} de los {n}. Si decís que sí, cambian los {n}.</p>}
            {omitidos > 0 && <p className="ayuda">{omitidos === 1 ? 'Otro también coincide, pero está corregido a mano: no se toca.'
              : `Otros ${omitidos} también coinciden, pero están corregidos a mano: no se tocan.`} Los ya confirmados tampoco.</p>}
            <div className="bandeja-botones">
              <button type="button" className="boton boton--tinta" disabled={ocupado} onClick={aplicar}>{ocupado ? 'Cambiando…' : uno ? 'Sí, cambiarlo' : `Sí, cambiar los ${n}`}</button>
              <button type="button" className="boton boton--secundario" disabled={ocupado} onClick={() => setPaso({ tipo: 'no' })}>{uno ? 'No, dejarlo como está' : 'No, dejarlos como están'}</button>
            </div>
          </section>
        )}
        {falla && (
          <section className="tarjeta" aria-label="No se pudo aplicar la regla">
            <div className="aviso aviso--alerta" role="alert">
              {paso.tipo === 'error' ? <p><strong>No se cambió ninguno.</strong> {paso.mensaje ?? (uno
                ? 'Hubo un problema al cambiar el pendiente: sigue con la cuenta que tenía.'
                : `Hubo un problema al cambiar los ${n} pendientes: siguen con la cuenta que tenían.`)}</p>
                : <p><strong>No sabemos si el cambio se hizo.</strong> Se cortó la conexión. Probá de nuevo: si ya se había hecho, no se repite.</p>}
              <p className="ayuda">La regla quedó guardada y se usa desde la próxima importación.</p>
            </div>
            <div className="bandeja-botones">
              <button type="button" className="boton boton--tinta" disabled={ocupado} onClick={aplicar}>{ocupado ? 'Cambiando…' : 'Probar de nuevo'}</button>
              {paso.tipo === 'error'
                ? <button type="button" className="boton boton--secundario" disabled={ocupado} onClick={() => setPaso({ tipo: 'no' })}>{uno ? 'Dejarlo como está' : 'Dejarlos como están'}</button>
                : <button type="button" className="boton boton--secundario" disabled={ocupado} onClick={() => { setPaso(null); router.refresh(); }}>Ver la Bandeja</button>}
            </div>
          </section>
        )}
      </div>
      {/* Mientras se decide no se puede tocar otro pendiente: la pregunta no se pierde ni se pisa. */}
      <div hidden={pregunta || falla}>{children}</div>
    </Contexto>
  );
}

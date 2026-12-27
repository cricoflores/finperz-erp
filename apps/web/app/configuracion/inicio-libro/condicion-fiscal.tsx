'use client';
import type { CondicionFiscalHistorial } from '@finperz/motor';
import { unstable_rethrow } from 'next/navigation';
import { createContext, useContext, useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import { Errores } from '../../empezar/controles';
import { formatearCuit } from '../../empezar/cuit';
import { fechaEnArgentino as enArgentino, sumarDiasAFecha } from '../../empezar/primer-dia/dinero';
import { guardarCondicionAnterior } from './acciones';
export type Tramo = CondicionFiscalHistorial;
// «fecha» y «ri» son el formulario con la fecha mal puesta o con Responsable Inscripto elegido.
export type EstadoFiscal = 'ver' | 'guardada' | 'formulario' | 'fecha' | 'ri' | 'resumen';
const ContextoSinInscripcion = createContext(false);
export function ProveedorSinInscripcion({ valor, children }: { valor: boolean; children: ReactNode }) {
  return <ContextoSinInscripcion.Provider value={valor}>{children}</ContextoSinInscripcion.Provider>;
}
const CONDICIONES: Record<string, string> = { monotributo: 'Monotributo', exento: 'Exento', responsable_inscripto: 'Responsable Inscripto' };
const FRENO_RI = 'No se puede adelantar el inicio: en alguno de los días que sumás eras Responsable Inscripto y el sistema todavía no lleva el IVA.';
const FRENO_NO_RECONOCIDA = 'No se puede adelantar el inicio: en alguno de los días que sumás hay una condición fiscal que el sistema no reconoce.';
// Mismo rango que el servidor: frena cualquier día entre la fecha nueva y el inicio actual, no solo el día nuevo.
export function frenoFiscal(historia: Tramo[], fecha: string, fechaActual: string) {
  const frenan = historia.filter((t) => !['monotributo', 'exento'].includes(t.condicion) && t.desde < fechaActual && (t.hasta === null || t.hasta > fecha));
  return !frenan.length ? null : frenan.some((t) => t.condicion === 'responsable_inscripto') ? FRENO_RI : FRENO_NO_RECONOCIDA;
}
const nombreDe = (t: { condicion: string }) => CONDICIONES[t.condicion] ?? t.condicion.charAt(0).toUpperCase() + t.condicion.slice(1);
const conPunto = (t: { condicion: string; categoria: string | null }) => nombreDe(t) + (t.categoria ? ` · Categoría ${t.categoria}` : '');
export const conParentesis = (t: { condicion: string; categoria: string | null }) => nombreDe(t) + (t.categoria ? ` (categoría ${t.categoria})` : '');
const enLista = (nombres: string[]) => new Intl.ListFormat('es-AR').format(nombres);
const cubre = (t: Tramo, fecha: string) => t.desde <= fecha && (t.hasta === null || t.hasta > fecha);
// Qué puede hacer la persona según lo que su historia dice del día NUEVO (nunca de hoy).
export function situacionFiscal(historia: Tramo[], fecha: string) {
  const primera = historia[0] as Tramo | undefined, tramo = historia.find((t) => cubre(t, fecha)) ?? null;
  const pendiente = Boolean(primera) && !tramo;
  return { primera, tramo, pendiente, referencia: historia.length > 1 ? 'primera condición registrada' : 'condición vigente', confirmable: pendiente && historia.length === 1 && ['monotributo', 'exento'].includes(primera!.condicion) };
}
export const editando = (estado: EstadoFiscal) => !['ver', 'guardada'].includes(estado);
export function bajadaFiscal(estado: EstadoFiscal, { tramo, pendiente, confirmable, referencia }: ReturnType<typeof situacionFiscal>, freno: string | null) {
  if (estado === 'formulario') return 'Cargá la condición anterior sin salir de esta página: los saldos que ya escribiste quedan como están.';
  if (estado === 'fecha') return `La fecha desde tiene que ser anterior al inicio de tu ${referencia}.`;
  if (estado === 'ri') return 'Todavía no se puede adelantar el inicio si en esos días eras Responsable Inscripto.';
  if (estado === 'resumen') return 'Revisá la condición anterior antes de guardarla.';
  if (estado === 'guardada') return tramo ? 'La condición anterior quedó guardada y tus saldos siguen igual.' : 'La condición anterior se guardó, pero todavía no cubre el día nuevo.';
  if (freno) return 'Por la condición fiscal de alguno de los días que sumás no se puede adelantar el inicio.';
  if (!pendiente) return '';
  return `Tu historia fiscal todavía no cubre ese día. ${confirmable ? 'Revisá los saldos que ya cargaste y confirmá tu condición fiscal.' : 'Cargá la condición anterior para poder seguir.'}`;
}
type Props = {
  sujetoId: string; negocio: string; cuit: string | null; otrosNegocios: string[]; historia: Tramo[]; fecha: string; fechaActual: string;
  estado: EstadoFiscal; alCambiarEstado: (estado: EstadoFiscal) => void; alLeerHistoria: (historia: Tramo[]) => void;
  confirma: boolean; alConfirmar: (confirma: boolean) => void; hayStock: boolean; saldosCargados: string; alVolverAFecha: () => void; nuevaClave: () => string;
};
export function CondicionFiscal({ sujetoId, negocio, cuit, otrosNegocios, historia, fecha, fechaActual, estado, alCambiarEstado, alLeerHistoria, confirma, alConfirmar, hayStock, saldosCargados, alVolverAFecha, nuevaClave }: Props) {
  const [condicion, setCondicion] = useState(''); const [categoria, setCategoria] = useState(''); const [desde, setDesde] = useState('');
  const [revisado, setRevisado] = useState(false); const [errores, setErrores] = useState<string[]>([]); const [guardando, empezar] = useTransition();
  const pedido = useRef({ huella: '', clave: '' }); const titulo = useRef<HTMLHeadingElement>(null); const primeraVez = useRef(true);
  const vista = estado === 'fecha' || estado === 'ri' ? 'formulario' : estado;
  useEffect(() => {
    if (primeraVez.current) { primeraVez.current = false; return; }
    titulo.current?.focus();
  }, [vista]);
  const situacion = situacionFiscal(historia, fecha), { primera, tramo: tramoReal, referencia } = situacion;
  const sinInscripcionPrevia = useContext(ContextoSinInscripcion);
  const sinPreviaPendiente = sinInscripcionPrevia && situacion.pendiente;
  const tramo = tramoReal ?? (sinPreviaPendiente ? ({} as Tramo) : null);
  const dia = enArgentino(fecha);
  const cabecera = (texto: string, detalle?: string) => <div className="medio-cabecera"><h2 ref={titulo} tabIndex={-1}>{texto}</h2>{detalle && <span className="etiqueta">/ {detalle} :</span>}</div>;
  if (!primera) return <section className="tarjeta" aria-label="Condición fiscal">{cabecera('Condición fiscal')}<p className="ayuda">Este negocio todavía no tiene una condición fiscal registrada.</p></section>;

  const inicio = enArgentino(primera.desde), hasta = enArgentino(sumarDiasAFecha(primera.desde, -1));
  const avisoNegocios = otrosNegocios.length > 0 && <p className="aviso">Esta condición vale también para: <strong>{enLista(otrosNegocios)}</strong>. No cambia lo que ya tienen cargado, pero se va a usar si cambiás su inicio o cargás su stock.</p>;
  const vigente = historia[historia.length - 1];
  const elegida = { condicion, categoria: condicion === 'monotributo' ? categoria : null };
  function abrir() { setCondicion(''); setCategoria(''); setDesde(''); setErrores([]); setRevisado(false); alCambiarEstado('formulario'); }
  function verResumen(evento: FormEvent) {
    evento.preventDefault();
    if (estado === 'ri') return;
    const fallas: string[] = [];
    if (!condicion) fallas.push('Elegí la condición.');
    if (condicion === 'monotributo' && !categoria) fallas.push('Elegí la categoría del monotributo, de la A a la K.');
    if (!desde) fallas.push('Poné la fecha desde.');
    setErrores(fallas); setRevisado(false);
    // Una condición igual a la registrada no se carga de nuevo: la base la rechaza y acá se dice cómo seguir.
    if (elegida.condicion === primera!.condicion && elegida.categoria === primera!.categoria) {
      setErrores([historia.length > 1
        ? `Es la misma condición que ya tenés registrada desde el ${inicio}. Por ahora no se puede extender hacia atrás desde acá: elegí una fecha de inicio desde ese día.`
        : 'Es la misma condición que ya tenés registrada. Cancelá y tildá la confirmación de que ya era la misma.']);
      return alCambiarEstado('formulario');
    }
    if (desde && desde >= primera!.desde) { alCambiarEstado('fecha'); document.getElementById('anterior-desde')?.focus(); return; }
    alCambiarEstado(fallas.length ? 'formulario' : 'resumen');
  }
  function guardar(evento: FormEvent) {
    evento.preventDefault();
    if (!revisado || guardando) return;
    const datos = { sujeto_id: sujetoId, ...elegida, desde, primera_desde: primera!.desde }, huella = JSON.stringify(datos);
    if (pedido.current.huella !== huella) pedido.current = { huella, clave: nuevaClave() };
    setErrores([]);
    empezar(async () => {
      try {
        const res = await guardarCondicionAnterior(datos, pedido.current.clave);
        if (res.historia) alLeerHistoria(res.historia);
        if (res.error) {
          setErrores([res.error]);
          if (!res.historia) return;
          setRevisado(false);
          // Si la historia releída ya frena, no se sigue cargando; si ahora empieza antes de lo elegido, se vuelve a la fecha.
          if (frenoFiscal(res.historia, fecha, fechaActual)) alCambiarEstado('ver');
          else if (res.historia[0] && desde >= res.historia[0].desde) alCambiarEstado('fecha');
          return;
        }
        alCambiarEstado('guardada');
      } catch (falla) {
        unstable_rethrow(falla);
        setErrores(['Se cortó la conexión: no sabemos si la condición quedó guardada. Probá de nuevo; se reintenta con el mismo pedido y no se duplica.']);
      }
    });
  }

  if (vista === 'formulario') return (
    <form className="tarjeta" aria-label="Cargar la condición anterior" noValidate onSubmit={verResumen}>
      {cabecera('Cargar la condición anterior', 'En la misma página')}
      <p className="ayuda">Cargá la condición que regía antes del {inicio}. Vale para todos los negocios {cuit ? `del CUIT ${formatearCuit(cuit)}` : 'que comparten estos datos fiscales'}; la condición que ya tenés registrada no se toca.</p>
      <div className="form-condicion">
        <div className="campo">
          <label htmlFor="anterior-condicion">Condición</label>
          <select id="anterior-condicion" value={condicion} onChange={(e) => { setCondicion(e.target.value); setErrores([]); alCambiarEstado(e.target.value === 'responsable_inscripto' ? 'ri' : 'formulario'); }}>
            <option value="" disabled>Elegí la condición</option>
            {Object.entries(CONDICIONES).map(([valor, nombre]) => <option key={valor} value={valor}>{nombre}</option>)}
          </select>
        </div>
        {condicion === 'monotributo' && <div className="campo">
          <label htmlFor="anterior-categoria">Categoría <small>(obligatoria para Monotributo)</small></label>
          <select id="anterior-categoria" value={categoria} onChange={(e) => { setCategoria(e.target.value); setErrores([]); }}>
            <option value="" disabled>Elegí la categoría</option>
            {[...'ABCDEFGHIJK'].map((letra) => <option key={letra} value={letra}>{letra}</option>)}
          </select>
        </div>}
        <div className="campo campo-desde">
          <label htmlFor="anterior-desde">Fecha desde</label>
          <input id="anterior-desde" type="date" value={desde} aria-invalid={estado === 'fecha' || undefined} aria-describedby={estado === 'fecha' ? 'error-anterior-desde ayuda-anterior-desde' : 'ayuda-anterior-desde'}
            onChange={(e) => { setDesde(e.target.value); if (estado === 'fecha') alCambiarEstado('formulario'); }} />
          <p className="ayuda" id="ayuda-anterior-desde">Poné la fecha real desde la que tuviste esa condición. Tiene que ser anterior al {inicio}.</p>
        </div>
        <div className="campo">
          <span className="leyenda">Hasta</span>
          <p className="hasta-fija" role="group" aria-label={`Hasta el ${hasta}, se calcula solo`}>{hasta}</p>
          <p className="ayuda">Se muestra solo: termina el día anterior a tu {referencia} y no se elige.</p>
        </div>
      </div>
      <Errores mensajes={errores} />
      {estado === 'fecha' && <p className="aviso aviso--alerta" role="alert" id="error-anterior-desde"><strong>Revisá la fecha.</strong> La fecha desde tiene que ser anterior al {inicio}, que es cuando empieza tu {referencia}.</p>}
      {estado === 'ri' ? <>
        <p className="aviso aviso--alerta" role="alert">{FRENO_RI}</p>
        <p className="ayuda"><strong>Si eras Responsable Inscripto en esos días, elegí una fecha de inicio desde el {inicio}.</strong></p>
        <div className="acciones inicio-acciones"><button className="boton boton--secundario" type="button" onClick={alVolverAFecha}>Volver a la fecha</button></div>
      </> : <>
        {avisoNegocios}
        <div className="acciones inicio-acciones"><button className="boton boton--secundario" type="button" onClick={() => alCambiarEstado('ver')}>Cancelar</button><button className="boton boton--fuego" type="submit">Ver resumen</button></div>
      </>}
    </form>
  );
  if (vista === 'resumen') {
    const filas: [string, ReactNode][] = [['Condición', nombreDe(elegida)], ...(elegida.categoria ? [['Categoría', elegida.categoria] as [string, ReactNode]] : []), ['Desde', enArgentino(desde)], ['Hasta', hasta],
      [cuit ? `Negocios del CUIT ${formatearCuit(cuit)}` : 'Negocios', `${enLista([negocio, ...otrosNegocios])}. La condición vigente desde el ${enArgentino(vigente.desde)} no cambia.`]];
    return (
      <form className="tarjeta" aria-label="Revisá antes de guardar" onSubmit={guardar}>
        {cabecera('Revisá antes de guardar', 'Resumen')}
        <dl className="resumen">{filas.map(([nombre, valor]) => <div key={nombre}><dt>{nombre}</dt><dd>{valor}</dd></div>)}</dl>
        {avisoNegocios}
        <p className="ayuda"><strong>Revisá bien la fecha y la categoría: una vez guardada, esta condición no se puede corregir ni borrar.</strong></p>
        {saldosCargados && <p className="ayuda">Tus saldos cargados quedan como están: {saldosCargados}.</p>}
        <label className="casilla" htmlFor="confirmo-condicion"><input id="confirmo-condicion" type="checkbox" checked={revisado} onChange={(e) => setRevisado(e.target.checked)} /><span>Confirmo que la condición anterior es correcta y quiero guardarla.</span></label>
        <Errores mensajes={errores} />
        <p className="ayuda" id="ayuda-guardar-condicion">{revisado ? '' : 'Tildá la confirmación para poder guardar.'}</p>
        <div className="acciones inicio-acciones">
          <button className="boton boton--secundario" type="button" disabled={guardando} onClick={() => { setErrores([]); alCambiarEstado('formulario'); }}>Volver al formulario</button>
          <button className="boton boton--fuego" type="submit" disabled={!revisado || guardando} aria-describedby="ayuda-guardar-condicion">{guardando ? 'Guardando…' : 'Guardar condición anterior'}</button>
        </div>
      </form>
    );
  }
  const antes = historia.find((t) => cubre(t, fechaActual));
  const freno = frenoFiscal(historia, fecha, fechaActual);
  const conIva = tramo?.condicion === 'monotributo', criterio = conIva ? 'con IVA' : 'sin IVA', cambiaCriterio = Boolean(antes) && (antes!.condicion === 'monotributo') !== conIva;
  const tramos = <ul className="historia-tramos" aria-label="Tramos de la condición fiscal">{historia.map((t, i) => (
    <li key={t.desde}><strong>{conPunto(t)}</strong><span>{t.hasta ? `${enArgentino(t.desde)} al ${enArgentino(sumarDiasAFecha(t.hasta, -1))}` : `Desde el ${enArgentino(t.desde)}`}</span>
      {t === tramo ? <span className="etiqueta">Cubre el {dia}</span> : !tramo && i === 0 ? <span className="etiqueta">No cubre el {dia}</span> : null}</li>
  ))}</ul>;
  const boton = <button className={situacion.confirmable ? 'enlace' : 'boton boton--secundario'} type="button" onClick={abrir}>Cargar la condición anterior</button>;
  return (
    <section className="tarjeta" aria-label="Condición fiscal">
      {cabecera('Condición fiscal', tramoReal ? 'Historia completa' : sinPreviaPendiente ? 'Sin inscripción previa' : 'Historia incompleta')}
      {estado === 'guardada' && (tramo
        ? <div className="aviso cierre-aviso-ok" role="status"><strong>Se guardó la condición anterior</strong><p>La historia fiscal ya cubre el {dia}: regía <strong>{conPunto(tramo)}</strong>. La condición vigente desde el {enArgentino(vigente.desde)} no cambió.</p></div>
        : <p className="aviso aviso--alerta" role="status">Se guardó, pero tu historia todavía no cubre el {dia}.{!freno && ` Cargá la condición anterior al ${inicio}.`}</p>)}
      {freno ? <>
        <p className="aviso aviso--alerta" role="alert">{freno}</p>{errores.map((texto) => <p className="ayuda" key={texto}>{texto}</p>)}{tramos}
      </> : sinInscripcionPrevia && situacion.pendiente ? <>
        <p className="ayuda">El día nuevo es el <strong>{dia}</strong> y antes del {inicio} figurabas como no inscripto: no hace falta confirmar ni cargar una condición anterior.</p>{tramos}
      </> : tramo ? <>
        <p className="ayuda">La historia fiscal cubre el <strong>{dia}</strong>. No hace falta tildar ninguna casilla: podés seguir cuando quieras.</p>{tramos}
        {(hayStock || estado === 'guardada') && <p className={hayStock && cambiaCriterio ? 'aviso' : 'ayuda'}>{hayStock && (cambiaCriterio ? `El stock al ${dia} pasa a valuarse ${criterio}. Revisá el total: no se cambia solo.` : `El stock se sigue valuando ${criterio}.`)}{estado === 'guardada' && ' Lo que ya habías escrito en los saldos quedó igual.'}</p>}
      </> : historia.length > 1 ? <>
        <p className="ayuda">La condición guardada empieza el <strong>{inicio}</strong> y todavía no cubre el <strong>{dia}</strong>. Cargá una condición anterior al {inicio} para cubrir ese día.</p>{tramos}
        <p className="ayuda">No hay casilla para tildar: el {dia} todavía no tiene condición.</p><div>{boton}</div>
      </> : <>
        <p className="ayuda">Tu condición fiscal registrada es <strong>{conParentesis(primera)}</strong> desde el {inicio}. El día nuevo es el <strong>{dia}</strong> y tu historia fiscal todavía no lo cubre.</p>
        {situacion.confirmable ? <>
          <label className="casilla" htmlFor="confirmo-fiscal"><input id="confirmo-fiscal" type="checkbox" checked={confirma} onChange={(e) => alConfirmar(e.target.checked)} /><span>Confirmo que mi condición fiscal ya era la misma el {dia}.</span></label>
          <p className="ayuda">Si el {dia} no era la misma, cargá la condición anterior: puede cambiar cómo se valúa el stock. {boton}</p>
        </> : <>
          <p className="ayuda">{primera.condicion === 'responsable_inscripto' ? `Si el ${dia} ya eras Responsable Inscripto, no se puede adelantar el inicio: el sistema todavía no lleva el IVA.` : 'No se puede confirmar que era la misma: es una condición fiscal que el sistema no reconoce.'} Si ese día tenías otra condición, cargala.</p><div>{boton}</div>
        </>}
      </>}
    </section>
  );
}

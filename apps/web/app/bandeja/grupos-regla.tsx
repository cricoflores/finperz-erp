'use client';

import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import type { DetalleGrupoRegla, GrupoRegla } from '@finperz/motor';

import { formatearCentavos } from '../formato-dinero';
import { cargarGrupoRegla, cargarPropuestaGrupo, confirmarGrupoReglaAccion, type ResultadoGrupoRegla } from './acciones';
import type { Cuenta, PersonaBandeja } from './formulario';
import { fechaNum } from './fudo-textos';
import { usePreguntaRegla, type GrupoAplicado } from './pregunta-regla';
import { TarjetaPropuesta, type Propuesta } from './tarjeta-propuesta';
import './grupos-regla.css';

type Movimiento = DetalleGrupoRegla['confirmables'][number];
type Alerta = { titulo?: string; texto: string; ayuda?: string };
const TANDA = 50;
const NINGUNO = 'No se confirmó ninguno.';
const DESCRIPCION: Record<GrupoRegla['regla_campo'], string> = {
  comentario: 'El comentario contiene', proveedor: 'El proveedor es', concepto: 'El concepto contiene',
};
const claveDe = (g: GrupoAplicado) => `${g.regla_id}:${g.contrapartida_id}:${g.sentido}`;
const contar = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const sumar = (lista: Movimiento[]) => lista.reduce((total, m) => total + BigInt(m.importe_centavos), 0n);
const conSigno = (centavos: string | bigint, sentido: GrupoRegla['sentido']) =>
  formatearCentavos(sentido === 'salida' ? -BigInt(centavos) : BigInt(centavos), { conSigno: true });

function Monto({ centavos, sentido }: { centavos: string | bigint; sentido: GrupoRegla['sentido'] }) {
  return <span className={`monto${sentido === 'salida' ? ' bandeja-egreso' : ''}`}>{conSigno(centavos, sentido)}</span>;
}

/** Los pendientes que tomaron la cuenta de una regla. Se abre un grupo por vez y se confirma solo lo que está a la vista y marcado. */
export function GruposRegla({ libroId, grupos, puedeResolver, cuentas, personas }: {
  libroId: string; grupos: GrupoRegla[]; puedeResolver: boolean; cuentas: Cuenta[]; personas: PersonaBandeja[];
}) {
  const { aplicada, alFaltar, avisar, limpiarAviso } = usePreguntaRegla();
  const [abierto, setAbierto] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<DetalleGrupoRegla | null>(null);
  const [destildados, setDestildados] = useState<ReadonlySet<string>>(new Set());
  const [nuevos, setNuevos] = useState<ReadonlySet<string>>(new Set());
  const [alerta, setAlerta] = useState<Alerta | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // El frenado o destildado que se resuelve con su tarjeta de siempre: uno por vez.
  const [aparte, setAparte] = useState<{ id: string; n: number; propuesta?: Propuesta; error?: string } | null>(null);
  // Los destildados de tandas anteriores, tal como se pidió la tanda que está a la vista: al confirmar van los mismos.
  const pospuestos = useRef<string[]>([]);
  const clave = useRef('');
  const enCurso = useRef(false);
  const secuencia = useRef(0);
  const foco = useRef<HTMLDivElement>(null);
  const focoAparte = useRef<HTMLDivElement>(null);
  const focoGrupo = useRef<HTMLDivElement>(null);
  useEffect(() => { if (alerta) foco.current?.focus(); }, [alerta]);
  useEffect(() => { if (aparte?.propuesta || aparte?.error) focoAparte.current?.focus(); }, [aparte]);

  const mostrar = (nuevo: DetalleGrupoRegla | null) => { clave.current = crypto.randomUUID(); setDetalle(nuevo); setAparte(null); };
  const cerrar = () => { secuencia.current++; setAbierto(null); mostrar(null); };
  const leer = (grupo: GrupoAplicado, posponer: string[]) => cargarGrupoRegla({ libroId, regla_id: grupo.regla_id,
    contrapartida_id: grupo.contrapartida_id, sentido: grupo.sentido, pospuestos: posponer })
    .catch(() => ({ ok: false as const, noExiste: false, error: 'No pudimos leer el grupo. Cerralo y probá de nuevo.' }));
  const cargar = async (grupo: GrupoAplicado, posponer: string[] = []) => {
    const n = ++secuencia.current;
    pospuestos.current = posponer;
    setAbierto(claveDe(grupo)); mostrar(null); setAlerta(null); setNuevos(new Set()); setDestildados(new Set(posponer));
    const r = await leer(grupo, posponer);
    if (n !== secuencia.current) return null;
    if (r.ok) mostrar(r.detalle); else setAlerta({ texto: r.error });
    return r.ok ? r.detalle : null;
  };
  // Recién aplicada una regla, su grupo se abre solo. El foco queda en el resultado, que está justo arriba.
  useEffect(() => {
    if (aplicada) void cargar(aplicada).then((d) => { if ((d?.total_cantidad ?? 0) < aplicada.cantidad) alFaltar(); });
  }, [aplicada]);

  const alternar = async (grupo: GrupoRegla, boton: HTMLButtonElement) => {
    if (enCurso.current) return;
    if (abierto === claveDe(grupo)) cerrar();
    else await cargar({ regla_id: grupo.regla_id, contrapartida_id: grupo.contrapartida_id, sentido: grupo.sentido });
    requestAnimationFrame(() => boton.closest('.grupo')?.scrollIntoView({ block: 'nearest' }));
  };
  const marcar = (ids: string[], marcado: boolean) => {
    const cambio = new Set(destildados);
    for (const id of ids) if (marcado) cambio.delete(id); else cambio.add(id);
    // Otra elección es otro pedido: no puede reusar la clave de un intento anterior.
    clave.current = crypto.randomUUID();
    setDestildados(cambio);
    if (marcado && aparte && ids.includes(aparte.id)) setAparte(null);
  };

  // Ya no está pendiente: el grupo se lee de nuevo y conserva los demás destildes y pospuestos de la tanda.
  const resuelto = async (d: DetalleGrupoRegla, id: string, n: number, ensenada = false) => {
    if (enCurso.current || n !== secuencia.current) return;
    const actual = ++secuencia.current;
    pospuestos.current = pospuestos.current.filter((p) => p !== id);
    enCurso.current = true; setOcupado(true); setAparte(null);
    const r = await leer(d, pospuestos.current);
    enCurso.current = false; setOcupado(false);
    if (actual !== secuencia.current) return;
    if (r.ok) {
      setDestildados((antes) => new Set([...antes].filter((otro) => otro !== id)));
      setNuevos(new Set()); setAlerta(null); mostrar(r.detalle);
      limpiarAviso();
      focoGrupo.current?.focus();
    } else if (r.noExiste) {
      cerrar();
      if (!ensenada) avisar(<p><strong>Ese movimiento ya está resuelto.</strong> No queda ninguno en su grupo.</p>);
    } else setAlerta({ texto: r.error });
  };
  const resolverAparte = async (d: DetalleGrupoRegla, id: string) => {
    if (enCurso.current) return;
    if (aparte?.id === id) return setAparte(null);
    const n = secuencia.current; setAparte({ id, n });
    const r = await cargarPropuestaGrupo(libroId, id).catch(() => ({ ok: false as const, error: 'No pudimos leer el movimiento. Probá de nuevo.' }));
    if (r.ok && !r.propuesta) return resuelto(d, id, n);
    setAparte((actual) => actual?.id !== id ? actual : r.ok ? { id, n, propuesta: r.propuesta! } : { id, n, error: r.error });
  };

  const confirmar = async (d: DetalleGrupoRegla, van: Movimiento[]) => {
    if (enCurso.current || !van.length) return;
    enCurso.current = true; setOcupado(true);
    const grupo: GrupoAplicado = { regla_id: d.regla_id, contrapartida_id: d.contrapartida_id, sentido: d.sentido };
    const r = await confirmarGrupoReglaAccion({ libroId, ...grupo, clave: clave.current, huella: d.huella_grupo,
      propuestas: van.map((m) => m.id), pospuestos: pospuestos.current }).catch((): ResultadoGrupoRegla => ({ tipo: 'sin_respuesta' }));
    enCurso.current = false; setOcupado(false);
    if (r.tipo === 'hecho') {
      const confirmados = new Set(van.map((m) => m.id));
      const sinMarcar = d.confirmables.filter((m) => !confirmados.has(m.id)).map((m) => m.id);
      const posponer = [...new Set([...pospuestos.current, ...sinMarcar])].filter((id) => !confirmados.has(id)).slice(-500);
      const quedan = d.confirmables_total - van.length;
      const nuevo = quedan ? await cargar(grupo, posponer) : null;
      // Los pospuestos van al final: si se ve alguno, o entran todos, lo que falta revisar es justo lo demás que se ve.
      const porVer = nuevo?.confirmables.filter((m) => !posponer.includes(m.id)).length ?? 0;
      const total = nuevo?.confirmables_total ?? quedan;
      const sinRevisar = nuevo && porVer < TANDA ? porVer : Math.max(porVer, total - posponer.length);
      avisar(<Resultado grupo={nuevo ?? d} hecho={r} destildados={total - sinRevisar} sinRevisar={sinRevisar} />);
      if (!quedan || (nuevo && !sinRevisar)) cerrar();
    } else if (r.tipo === 'cambio') {
      if (!r.detalle) {
        avisar(<p><strong>{NINGUNO}</strong> La Bandeja cambió mientras decidías. Ya no queda ninguno para confirmar en este grupo.</p>, true);
        return cerrar();
      }
      const antes = new Set(d.confirmables.map((m) => m.id));
      const entraron = r.detalle.confirmables.filter((m) => !antes.has(m.id) && !destildados.has(m.id)).map((m) => m.id);
      const total = r.detalle.confirmables_total;
      mostrar(r.detalle); setNuevos(new Set(entraron));
      setAlerta({ titulo: NINGUNO, texto: 'La Bandeja cambió mientras decidías.', ayuda: !total ? 'Ahora no se puede confirmar ninguno: abajo está el motivo.' : `${
        entraron.length ? `${entraron.length === 1 ? 'Entró 1 nuevo, ya marcado' : `Entraron ${entraron.length} nuevos, ya marcados`}. ` : ''}Ahora ${
        total === 1 ? 'es 1' : `son ${total}`}: ${entraron.length === 1 || total === 1 ? 'revisalo' : 'revisalos'} y volvé a confirmar.` });
    } else if (r.tipo === 'error') {
      if (r.detalle) setDetalle(r.detalle);
      setAlerta({ titulo: NINGUNO, texto: r.mensaje?.replace(NINGUNO, '').trim() || `Hubo un problema al confirmar: ${
        van.length === 1 ? 'el movimiento sigue pendiente' : `los ${van.length} siguen pendientes`}. Probá de nuevo.` });
    } else {
      setAlerta({ titulo: 'No sabemos si se confirmaron.', texto: 'Se cortó la conexión. Probá de nuevo: si ya se habían confirmado, no se repite.' });
    }
  };

  if (!grupos.length) return null;
  return (
    <section aria-labelledby="titulo-grupos">
      <h2 className="seccion-titulo" id="titulo-grupos">Por regla</h2>
      <div className="grupos">
        {grupos.map((resumen) => {
          const id = claveDe(resumen);
          const esAbierto = abierto === id;
          const g = esAbierto && detalle ? detalle : resumen;
          const n = g.total_cantidad;
          return (
            <section key={id} className="tarjeta grupo" aria-labelledby={`g-${id}`}>
              <div className="grupo-cab">
                <div>
                  <h3 id={`g-${id}`}>{DESCRIPCION[g.regla_campo]} «{g.regla_patron}»{g.regla_tiene_dos_sentidos && (g.sentido === 'salida' ? ' · Salidas' : ' · Entradas')}</h3>
                  <p className="ayuda">Va a <strong>{g.cuenta_codigo} {g.cuenta_nombre}</strong></p>
                </div>
                <div className="grupo-cifras">
                  <Monto centavos={g.total_centavos} sentido={g.sentido} />
                  <p className="ayuda">{g.sentido === 'salida' ? contar(n, 'salida', 'salidas') : contar(n, 'entrada', 'entradas')}</p>
                </div>
                <button className="boton boton--secundario boton--chico" type="button" aria-expanded={esAbierto} aria-describedby={`g-${id}`}
                  onClick={(e) => alternar(resumen, e.currentTarget)}>
                  {esAbierto ? 'Cerrar' : n === 1 ? 'Ver el que queda' : g.confirmables_cantidad > TANDA ? `Ver los primeros ${TANDA}` : `Ver los ${n}`}</button>
              </div>
              {esAbierto && (
                <div ref={focoGrupo} tabIndex={-1} className="grupo-detalle" role="group" aria-labelledby={`g-${id}`}>
                  {alerta && (
                    <div ref={foco} tabIndex={-1} className="aviso aviso--alerta" role="alert">
                      <p>{alerta.titulo && <strong>{alerta.titulo} </strong>}{alerta.texto}</p>
                      {alerta.ayuda && <p className="ayuda">{alerta.ayuda}</p>}
                    </div>
                  )}
                  {detalle ? <Detalle detalle={detalle} destildados={destildados} nuevos={nuevos} puedeResolver={puedeResolver} ocupado={ocupado}
                    onMarcar={marcar} onConfirmar={(van) => confirmar(detalle, van)} aparte={aparte?.id} onAparte={(m) => resolverAparte(detalle, m)}
                    tarjeta={aparte && (
                      <div ref={focoAparte} tabIndex={-1} className="grupo-tarjeta" role="group" aria-label="Resolver aparte" inert={ocupado}>
                        {aparte.propuesta ? <TarjetaPropuesta propuesta={aparte.propuesta} libro={libroId} cuentas={cuentas} personas={personas}
                          puedeResolver={puedeResolver} alResolver={(ensenada) => resuelto(detalle, aparte.id, aparte.n, ensenada)} />
                          : aparte.error ? <p className="error" role="alert">{aparte.error}</p> : <p className="ayuda" role="status">Buscando el movimiento…</p>}
                      </div>
                    )} />
                    : !alerta && <p className="ayuda" role="status">Buscando los movimientos…</p>}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </section>
  );
}

function Detalle({ detalle: d, destildados, nuevos, puedeResolver, ocupado, onMarcar, onConfirmar, aparte, onAparte, tarjeta }: {
  detalle: DetalleGrupoRegla; destildados: ReadonlySet<string>; nuevos: ReadonlySet<string>; puedeResolver: boolean; ocupado: boolean;
  onMarcar: (ids: string[], marcado: boolean) => void; onConfirmar: (van: Movimiento[]) => void;
  aparte?: string; onAparte: (id: string) => void; tarjeta: ReactNode;
}) {
  const van = d.confirmables.filter((m) => !destildados.has(m.id));
  const visibles = d.confirmables.length;
  const sin = visibles - van.length;
  const faltan = d.confirmables_total - visibles;
  const ayuda = !van.length ? 'Marcá al menos uno.' : sin === 1 ? 'El que destildaste queda pendiente.'
    : sin ? `Los ${sin} que destildaste quedan pendientes.` : 'Podés destildar los que no van.';
  const resolver = (id: string, texto: string) => puedeResolver && (
    <button className="boton boton--secundario boton--chico grupo-resolver" type="button" disabled={ocupado} aria-expanded={aparte === id}
      aria-label={`Resolver aparte: ${texto}`} onClick={() => onAparte(id)}>Resolver aparte</button>
  );
  return (
    <>
      {d.excluidos.length > 0 && (
        <section className="grupo-aparte" aria-labelledby="grupo-aparte">
          <h4 id="grupo-aparte">{contar(d.excluidos.length, 'no se puede confirmar todavía', 'no se pueden confirmar todavía')}</h4>
          <ul>
            {d.excluidos.map((m) => (
              <li key={m.id}><span>{fechaNum(m.fecha)}{m.comentario && ` · ${m.comentario}`}</span><Monto centavos={m.importe_centavos} sentido={d.sentido} />
                <span className="grupo-motivo">{m.motivo}</span>
                {resolver(m.id, `${m.comentario ?? 'movimiento'}, ${fechaNum(m.fecha)}`)}{aparte === m.id && tarjeta}</li>
            ))}
          </ul>
        </section>
      )}
      {faltan > 0 && <p className="ayuda">Se ven {visibles} de {d.confirmables_total}.{puedeResolver && ' Al confirmarlos aparecen los que siguen.'}</p>}
      {visibles > 0 && (
        <table className={`tabla-fudo grupo-tabla${puedeResolver ? '' : ' grupo-tabla--ver'}`}>
          <caption className="solo-lectores">Movimientos del grupo</caption>
          <thead>
            <tr>
              {puedeResolver && <th scope="col"><label className="grupo-tilde"><input type="checkbox" aria-label="Marcar todos" checked={!sin} disabled={ocupado}
                ref={(el) => { if (el) el.indeterminate = van.length > 0 && sin > 0; }}
                onChange={(e) => onMarcar(d.confirmables.map((m) => m.id), e.target.checked)} /></label></th>}
              <th scope="col"><span className="solo-ancho">Fecha</span><span className="solo-celular">Todos</span></th>
              <th scope="col">Comentario</th><th scope="col">Cuenta de dinero</th><th scope="col" className="tabla-num">Importe</th>
            </tr>
          </thead>
          <tbody>
            {d.confirmables.map((m) => {
              const texto = m.comentario || m.concepto;
              const nuevo = nuevos.has(m.id);
              const marcado = !destildados.has(m.id);
              return (
                <Fragment key={m.id}>
                <tr data-marcado={puedeResolver ? marcado : undefined}>
                  {puedeResolver && <td><label className="grupo-tilde"><input type="checkbox" checked={marcado} disabled={ocupado}
                    aria-label={`${nuevo ? 'Nuevo: ' : ''}${texto}, ${fechaNum(m.fecha)}, ${conSigno(m.importe_centavos, d.sentido)}`}
                    onChange={(e) => onMarcar([m.id], e.target.checked)} /></label></td>}
                  <td className="grupo-fecha">{fechaNum(m.fecha)}</td>
                  <td className="grupo-texto">{texto}{nuevo && <> <span className="grupo-nuevo">Nuevo</span></>}{!marcado && <> {resolver(m.id, `${texto}, ${fechaNum(m.fecha)}`)}</>}</td>
                  <td className="grupo-dinero">{m.cuenta_origen_nombre}</td>
                  <td className="tabla-num"><Monto centavos={m.importe_centavos} sentido={d.sentido} /></td>
                </tr>
                {!marcado && aparte === m.id && <tr className="grupo-fila-tarjeta"><td colSpan={5}>{tarjeta}</td></tr>}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
      {puedeResolver && visibles > 0 && (
        <div className={`grupo-pie${visibles > 5 ? ' grupo-pie--fijo' : ''}`}>
          <div>
            <p aria-live="polite"><strong>{van.length} de {visibles} {visibles === 1 ? 'marcado' : 'marcados'}</strong>: {van.length ? <Monto centavos={sumar(van)} sentido={d.sentido} /> : '$ 0,00'}</p>
            <p className="ayuda">{ayuda}{faltan > 0 && (faltan === 1 ? ' Después queda 1 más.' : ` Después quedan otros ${faltan}.`)}</p>
          </div>
          <button className="boton boton--tinta" type="button" disabled={ocupado || !van.length} onClick={() => onConfirmar(van)}>
            {ocupado ? 'Confirmando…' : van.length > 1 ? `Confirmar los ${van.length}${faltan && !sin ? ' visibles' : ''}` : van.length ? 'Confirmar 1' : 'Confirmar'}</button>
        </div>
      )}
    </>
  );
}

function Resultado({ grupo: g, hecho, destildados, sinRevisar }: {
  grupo: DetalleGrupoRegla; hecho: Extract<ResultadoGrupoRegla, { tipo: 'hecho' }>; destildados: number; sinRevisar: number;
}) {
  const { confirmadas: n, pendientes } = hecho;
  const quedan = destildados + sinRevisar;
  const restos = [
    destildados && `${destildados} que destildaste`,
    g.excluidos_cantidad && contar(g.excluidos_cantidad, 'que no se podía confirmar', 'que no se podían confirmar'),
    sinRevisar && `${sinRevisar} sin revisar`,
  ].filter(Boolean).join(' y ');
  return (
    <>
      <p><strong>{n === 1 ? 'Se confirmó 1 movimiento' : `Se confirmaron ${n} movimientos`}</strong> en {g.cuenta_codigo} {g.cuenta_nombre}: <Monto centavos={hecho.total_centavos} sentido={g.sentido} />.</p>
      {restos && <p>De esta regla {quedan + g.excluidos_cantidad === 1 ? 'queda' : 'quedan'} {restos}.{sinRevisar > 0 && (
        quedan === 1 ? ' Acá abajo está el último.' : ` Acá abajo están los ${quedan > TANDA ? 'próximos' : 'últimos'} ${Math.min(TANDA, quedan)}.`)}</p>}
      {pendientes && pendientes.total > 0 && <p className="ayuda">Siguen pendientes {pendientes.total}: {pendientes.total - pendientes.sueltos} por regla y {pendientes.sueltos} de a uno.</p>}
    </>
  );
}

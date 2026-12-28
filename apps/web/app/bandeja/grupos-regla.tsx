'use client';

import { useEffect, useRef, useState } from 'react';
import type { DetalleGrupoRegla, GrupoRegla } from '@finperz/motor';

import { formatearCentavos } from '../formato-dinero';
import { cargarGrupoRegla, confirmarGrupoReglaAccion, type ResultadoGrupoRegla } from './acciones';
import { fechaNum } from './fudo-textos';
import { usePreguntaRegla, type GrupoAplicado } from './pregunta-regla';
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
export function GruposRegla({ libroId, grupos, puedeResolver }: { libroId: string; grupos: GrupoRegla[]; puedeResolver: boolean }) {
  const { aplicada, avisar } = usePreguntaRegla();
  const [abierto, setAbierto] = useState<string | null>(null);
  const [detalle, setDetalle] = useState<DetalleGrupoRegla | null>(null);
  const [destildados, setDestildados] = useState<ReadonlySet<string>>(new Set());
  const [nuevos, setNuevos] = useState<ReadonlySet<string>>(new Set());
  const [alerta, setAlerta] = useState<Alerta | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // Los destildados de tandas anteriores, tal como se pidió la tanda que está a la vista: al confirmar van los mismos.
  const pospuestos = useRef<string[]>([]);
  const clave = useRef('');
  const enCurso = useRef(false);
  const secuencia = useRef(0);
  const foco = useRef<HTMLDivElement>(null);
  useEffect(() => { if (alerta) foco.current?.focus(); }, [alerta]);

  const mostrar = (nuevo: DetalleGrupoRegla | null) => { clave.current = crypto.randomUUID(); setDetalle(nuevo); };
  const cerrar = () => { secuencia.current++; setAbierto(null); mostrar(null); };
  const cargar = async (grupo: GrupoAplicado, posponer: string[] = []) => {
    const n = ++secuencia.current;
    pospuestos.current = posponer;
    setAbierto(claveDe(grupo)); mostrar(null); setAlerta(null); setNuevos(new Set()); setDestildados(new Set(posponer));
    const r = await cargarGrupoRegla({ libroId, ...grupo, pospuestos: posponer })
      .catch(() => ({ ok: false as const, error: 'No pudimos leer el grupo. Cerralo y probá de nuevo.' }));
    if (n !== secuencia.current) return;
    if (r.ok) mostrar(r.detalle); else setAlerta({ texto: r.error });
  };
  // Recién aplicada una regla, su grupo se abre solo. El foco queda en el resultado, que está justo arriba.
  useEffect(() => { if (aplicada) void cargar(aplicada); }, [aplicada]);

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
      const aparte = [...new Set([...pospuestos.current, ...sinMarcar])].filter((id) => !confirmados.has(id));
      const quedan = d.confirmables_total - van.length;
      const sinRevisar = Math.max(0, quedan - aparte.length);
      avisar(<Resultado grupo={d} hecho={r} destildados={quedan - sinRevisar} sinRevisar={sinRevisar} />);
      if (sinRevisar) await cargar(grupo, aparte.slice(-500)); else cerrar();
    } else if (r.tipo === 'cambio') {
      if (!r.detalle?.confirmables.length) {
        avisar(<p><strong>{NINGUNO}</strong> La Bandeja cambió mientras decidías. Ya no queda ninguno para confirmar en este grupo.</p>, true);
        return cerrar();
      }
      const antes = new Set(d.confirmables.map((m) => m.id));
      const entraron = r.detalle.confirmables.filter((m) => !antes.has(m.id)).map((m) => m.id);
      const total = r.detalle.confirmables_total;
      mostrar(r.detalle); setNuevos(new Set(entraron));
      setAlerta({ titulo: NINGUNO, texto: 'La Bandeja cambió mientras decidías.', ayuda: `${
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
                <div className="grupo-detalle">
                  {alerta && (
                    <div ref={foco} tabIndex={-1} className="aviso aviso--alerta" role="alert">
                      <p>{alerta.titulo && <strong>{alerta.titulo} </strong>}{alerta.texto}</p>
                      {alerta.ayuda && <p className="ayuda">{alerta.ayuda}</p>}
                    </div>
                  )}
                  {detalle ? <Detalle detalle={detalle} destildados={destildados} nuevos={nuevos} puedeResolver={puedeResolver} ocupado={ocupado}
                    onMarcar={marcar} onConfirmar={(van) => confirmar(detalle, van)} />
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

function Detalle({ detalle: d, destildados, nuevos, puedeResolver, ocupado, onMarcar, onConfirmar }: {
  detalle: DetalleGrupoRegla; destildados: ReadonlySet<string>; nuevos: ReadonlySet<string>; puedeResolver: boolean; ocupado: boolean;
  onMarcar: (ids: string[], marcado: boolean) => void; onConfirmar: (van: Movimiento[]) => void;
}) {
  const van = d.confirmables.filter((m) => !destildados.has(m.id));
  const visibles = d.confirmables.length;
  const sin = visibles - van.length;
  const faltan = d.confirmables_total - visibles;
  const ayuda = !van.length ? 'Marcá al menos uno.' : sin === 1 ? 'El que destildaste queda pendiente.'
    : sin ? `Los ${sin} que destildaste quedan pendientes.` : 'Podés destildar los que no van.';
  return (
    <>
      {d.excluidos.length > 0 && (
        <section className="grupo-aparte" aria-labelledby="grupo-aparte">
          <h4 id="grupo-aparte">{contar(d.excluidos.length, 'no se puede confirmar todavía', 'no se pueden confirmar todavía')}</h4>
          <ul>
            {d.excluidos.map((m) => (
              <li key={m.id}><span>{fechaNum(m.fecha)}{m.comentario && ` · ${m.comentario}`}</span><Monto centavos={m.importe_centavos} sentido={d.sentido} />
                <span className="grupo-motivo">{m.motivo}</span></li>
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
                <tr key={m.id} data-marcado={puedeResolver ? marcado : undefined}>
                  {puedeResolver && <td><label className="grupo-tilde"><input type="checkbox" checked={marcado} disabled={ocupado}
                    aria-label={`${nuevo ? 'Nuevo: ' : ''}${texto}, ${fechaNum(m.fecha)}, ${conSigno(m.importe_centavos, d.sentido)}`}
                    onChange={(e) => onMarcar([m.id], e.target.checked)} /></label></td>}
                  <td className="grupo-fecha">{fechaNum(m.fecha)}</td>
                  <td className="grupo-texto">{texto}{nuevo && <> <span className="grupo-nuevo">Nuevo</span></>}</td>
                  <td className="grupo-dinero">{m.cuenta_origen_nombre}</td>
                  <td className="tabla-num"><Monto centavos={m.importe_centavos} sentido={d.sentido} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {puedeResolver && visibles > 0 && (
        <div className="grupo-pie">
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
      {pendientes && <p className="ayuda">Siguen pendientes {pendientes.total}: {pendientes.total - pendientes.sueltos} por regla y {pendientes.sueltos} de a uno.</p>}
    </>
  );
}

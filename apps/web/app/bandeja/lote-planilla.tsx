'use client';

import { Fragment, useActionState, useEffect, useRef, useState } from 'react';
import { CamposActivos } from '../campos-activos';
import { descartarPropuestaPlanilla, guardarYConfirmarLote } from './acciones';
import {
  CamposDimensiones, calcularFila, inicialFila, type CuentaOpcion, type DimensionOpcion, type ErrorFila,
  type EstadoFila, type FilaDimensiones,
} from './dimensiones-lote';

export type { CuentaOpcion } from './dimensiones-lote';
export type GrupoCuentas = { etiqueta: string; cuentas: CuentaOpcion[] };
export type FilaLotePlanilla = FilaDimensiones & {
  fecha: string; importe: string; salida: boolean; cuentaOrigenId: string; cuentaOrigen: string; sugerida: boolean;
};

function DescartarFila({ libroId, propuestaId }: { libroId: string; propuestaId: string }) {
  const [confirmando, setConfirmando] = useState(false);
  const [clave, setClave] = useState('');
  const [error, accion, enviando] = useActionState(descartarPropuestaPlanilla, null);
  if (!confirmando) {
    return (
      <CamposActivos>
        <button type="button" className="boton boton--secundario boton--chico lote-descartar"
          onClick={() => { setClave(crypto.randomUUID()); setConfirmando(true); }}>
          Descartar
        </button>
      </CamposActivos>
    );
  }
  return (
    <form action={accion} className="lote-confirmar-descarte">
      <input type="hidden" name="clave" value={clave} readOnly />
      <input type="hidden" name="libro_id" value={libroId} />
      <input type="hidden" name="propuesta_id" value={propuestaId} />
      <p className="ayuda">¿Descartar esta fila?</p>
      <CamposActivos>
        <div className="bandeja-botones">
          <button type="button" className="boton boton--secundario boton--chico"
            disabled={enviando} onClick={() => setConfirmando(false)}>
            Cancelar
          </button>
          <button className="boton boton--tinta boton--chico" disabled={enviando}>Sí, descartar</button>
        </div>
      </CamposActivos>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}

export function LoteImportado({
  libroId, importacionId, nombreArchivo, importadoEn, pagina, total, conCuenta: conCuentaGlobal,
  huella, filas, grupos, puedeResolver, sucursales, turnos,
}: {
  libroId: string; importacionId: string; nombreArchivo: string; importadoEn: string; pagina: number;
  total: number; conCuenta: number; huella: string; filas: FilaLotePlanilla[]; grupos: GrupoCuentas[];
  puedeResolver: boolean; sucursales: DimensionOpcion[]; turnos: DimensionOpcion[];
}) {
  const [estados, setEstados] = useState(() => Object.fromEntries(filas.map((f) => [f.id, inicialFila(f)])));
  const [avisoAbierto, setAvisoAbierto] = useState(false);
  const [clave, setClave] = useState('');
  const [alerta, setAlerta] = useState<{ general?: string; lista?: ErrorFila[] } | null>(null);
  const [resultado, accion, enviando] = useActionState(guardarYConfirmarLote, null);
  const visto = useRef(resultado);

  useEffect(() => {
    setAvisoAbierto(false); setAlerta(null);
    setEstados(Object.fromEntries(filas.map((f) => [f.id, inicialFila(f)])));
  }, [huella]);
  useEffect(() => {
    if (visto.current === resultado) return;
    visto.current = resultado;
    if (resultado?.error) setAlerta({ general: resultado.errores?.length ? undefined : resultado.error, lista: resultado.errores });
    else if (resultado?.confirmados !== undefined) setAlerta(null);
  }, [resultado]);

  const estadoDe = (f: FilaLotePlanilla) => estados[f.id] ?? inicialFila(f);
  const cuentaPorId = new Map(grupos.flatMap((g) => g.cuentas).map((c) => [c.id, c]));
  const varias = sucursales.filter((s) => s.activa).length > 1;
  const hayTurnos = turnos.some((t) => t.activa) || filas.some((f) => Boolean(f.turnoId));
  const calcDe = (f: FilaLotePlanilla) => {
    const e = estadoDe(f);
    return calcularFila(f, e, cuentaPorId.get(e.cuenta), varias);
  };
  const usarDim = varias || hayTurnos || filas.some((f) => f.sucursalId || f.turnoId || f.comunConfirmado
    || f.motivoComun);
  const enPagina = filas.filter((f) => estadoDe(f).cuenta !== '').length;
  const fuera = Math.max(0, conCuentaGlobal - filas.filter((f) => f.contrapartidaId).length);
  const conCuenta = fuera + enPagina;
  const sinAsignar = total - conCuenta;
  const cambios = filas.flatMap((f) => {
    const e = estadoDe(f), c = calcDe(f), cc = e.cuenta !== f.contrapartidaId;
    const cd = !(c.cuenta === '' && c.comun && !c.motivo) && (c.sucursal !== f.sucursalId || c.turno !== f.turnoId || c.comun !== f.comunConfirmado
      || c.motivo !== f.motivoComun.trim());
    if (!cc && !cd) return [];
    return [{
      id: f.id, ...(cc ? { cuenta: e.cuenta || null } : {}),
      ...(cd ? { sucursal_id: c.sucursal || null, turno_id: c.turno || null, comun_confirmado: c.comun, motivo_comun: c.motivo || null } : {}),
    }];
  });
  const cambiarFila = (id: string, cambio: Partial<EstadoFila>) => {
    setEstados((actual) => ({
      ...actual, [id]: { ...(actual[id] ?? inicialFila(filas.find((f) => f.id === id)!)), ...cambio },
    }));
    setAvisoAbierto(false); setAlerta(null);
  };
  const textoConfirmar = conCuenta === 1 ? 'Confirmar 1 con cuenta' : `Confirmar los ${conCuenta} con cuenta`;
  const textoConfirmarSi = conCuenta === 1 ? 'Sí, confirmar 1 con cuenta' : `Sí, confirmar los ${conCuenta} con cuenta`;
  const nombreCuenta = (id: string) => {
    const cuenta = grupos.flatMap((g) => g.cuentas).find((c) => c.id === id);
    return cuenta ? `${cuenta.codigo} ${cuenta.nombre}` : 'Sin asignar';
  };

  return (
    <section className="tarjeta lote-importado" aria-label="Lote importado">
      <header className="lote-cab">
        <div className="lote-cab-texto">
          <span className="etiqueta etiqueta-fuego">Lote importado</span>
          <h2>{total === 1 ? '1 movimiento de una planilla.' : `${total} movimientos de una planilla.`}</h2>
          <p className="lote-archivo">{nombreArchivo}</p>
          <p className="lote-fecha">Importado el {importadoEn}</p>
        </div>
        <span className="lote-cantidad">{conCuenta} con cuenta · {sinAsignar} sin asignar</span>
      </header>

      {alerta && (alerta.lista?.length ? (
        <div className="aviso aviso--alerta lote-alerta" role="alert">
          <p><strong>No se confirmó nada. Corregí y volvé a confirmar.</strong></p>
          {alerta.lista.slice(0, 10).map((e, i) => <p key={`${e.id}-${i}`}>{e.texto}</p>)}
          {alerta.lista.length > 10 && <p>y {alerta.lista.length - 10} más</p>}
        </div>
      ) : <p className="error" role="alert">{alerta.general}</p>)}

      <div className="tabla-scroll">
        <table className={`tabla-fudo mov-tabla lote-tabla${usarDim ? ' lote-tabla--dim' : ''}`} aria-label="Movimientos del lote importado">
          <thead>
            <tr>
              <th scope="col">Fecha</th>
              <th scope="col">Motivo</th>
              <th scope="col" className="tabla-num">Importe</th>
              <th scope="col">Cuenta o medio de pago</th>
              <th scope="col">Cuenta contable</th>
            </tr>
          </thead>
          <tbody>
            {filas.map((fila) => {
              const estado = estadoDe(fila), valor = estado.cuenta, calc = calcDe(fila);
              const errorFila = alerta?.lista?.find((e) => e.id === fila.id);
              const etiquetaCuenta = fila.sugerida && valor === fila.contrapartidaId
                ? 'Sugerida por regla' : valor ? 'Elegida por vos' : 'Elegila acá';
              return (
                <Fragment key={fila.id}>
                <tr className={usarDim ? 'lote-principal' : undefined}>
                  <td data-etiqueta="Fecha"><span className="mov-dato-etiqueta">Fecha</span><div>{fila.fecha}</div></td>
                  <td data-etiqueta="Motivo"><span className="mov-dato-etiqueta">Motivo</span><div>{fila.motivo}</div></td>
                  <td data-etiqueta="Importe" className={`tabla-num monto${fila.salida ? ' bandeja-egreso' : ''}`}>
                    <span className="mov-dato-etiqueta">Importe</span><div>{fila.importe}</div>
                  </td>
                  <td data-etiqueta="Cuenta o medio de pago"><span className="mov-dato-etiqueta">Cuenta o medio de pago</span><div>{fila.cuentaOrigen}</div></td>
                  <td data-etiqueta="Cuenta contable">
                    <span className="mov-dato-etiqueta">Cuenta contable</span>
                    <div className="cuenta-contable-wrap">
                      {puedeResolver ? (
                        <>
                          <CamposActivos>
                            <select className="cuenta-contable"
                              aria-label={`Cuenta contable para ${fila.motivo} del ${fila.fecha}`}
                              value={valor} onChange={(evento) => cambiarFila(fila.id, { cuenta: evento.target.value })}>
                              {!fila.contrapartidaId && <option value="">Sin asignar</option>}
                              {grupos.map((grupo) => {
                                const cuentas = grupo.cuentas.filter((c) => c.id !== fila.cuentaOrigenId);
                                return cuentas.length > 0 && (
                                  <optgroup key={grupo.etiqueta} label={grupo.etiqueta}>
                                    {cuentas.map((c) => <option key={c.id} value={c.id}>{c.codigo} {c.nombre}</option>)}
                                  </optgroup>
                                );
                              })}
                            </select>
                          </CamposActivos>
                          <span className="cuenta-origen">{etiquetaCuenta}</span>
                          <DescartarFila libroId={libroId} propuestaId={fila.id} />
                        </>
                      ) : (
                        <>
                          <span>{valor ? nombreCuenta(valor) : 'Sin asignar'}</span>
                          {fila.sugerida && <span className="cuenta-origen">Sugerida por regla</span>}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
                {usarDim && (
                  <tr className="lote-dim-fila"><td colSpan={5}>
                    <CamposDimensiones fila={fila} estado={estado} cuenta={cuentaPorId.get(valor)} calc={calc}
                      sucursales={sucursales} turnos={turnos} variasActivas={varias} hayTurnos={hayTurnos}
                      puedeResolver={puedeResolver} error={errorFila} enviando={enviando}
                      onCambio={(cambio) => cambiarFila(fila.id, cambio)} />
                  </td></tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="ayuda">
        La cuenta o medio de pago es la cuenta de plata (dónde entró o salió). La cuenta contable es el rubro al que va:
        algunas filas ya la traen sugerida por una regla y las demás dicen «Sin asignar» hasta que la elijas.
      </p>
      {puedeResolver && varias && (
        <p className="ayuda">
          Sucursal y turno se eligen por fila. Si la cuenta contable es mercadería, podés marcar «Común a todos los locales» y escribir por qué es común.
        </p>
      )}
      <p className="ayuda">
        Si las dos puntas de un pase entre cuentas propias vinieron en la planilla, confirmá una y descartá la otra con
        «Descartar». Si confirmás las dos, el pase queda dos veces en el libro.
      </p>

      {puedeResolver && (
        <form action={accion} className="lote-confirmar" onSubmit={(evento) => {
          const errores: ErrorFila[] = filas.flatMap((fila) => {
            const calc = calcDe(fila);
            return calc.cuenta !== '' && calc.comun && !calc.motivo ? [{
              id: fila.id, texto: `Línea ${fila.linea} («${fila.motivo}»): Falta escribir por qué la compra es común a todos los locales.`,
            }] : [];
          });
          if (errores.length) {
            evento.preventDefault(); setAlerta({ lista: errores });
            document.getElementById(`lote-dim-${errores[0].id}-motivo`)?.focus();
            return;
          }
          if (fuera > 0 && !avisoAbierto) {
            evento.preventDefault();
            setAvisoAbierto(true);
            return;
          }
          setAlerta(null);
          const firmaEnvio = JSON.stringify([huella, cambios, avisoAbierto]);
          if (evento.currentTarget.dataset.huella === firmaEnvio) return;
          evento.currentTarget.dataset.huella = firmaEnvio;
          const campo = evento.currentTarget.elements.namedItem('clave') as HTMLInputElement;
          campo.value = crypto.randomUUID();
          setClave(campo.value);
        }}>
          <input type="hidden" name="clave" value={clave} readOnly />
          <input type="hidden" name="libro_id" value={libroId} />
          <input type="hidden" name="importacion_id" value={importacionId} />
          <input type="hidden" name="pagina" value={pagina} />
          <input type="hidden" name="huella" value={huella} />
          <input type="hidden" name="alcance_confirmado" value={avisoAbierto ? 'si' : ''} />
          <input type="hidden" name="asignaciones" value={JSON.stringify(cambios)} />
          <div className="lote-pie">
            <p className="ayuda">
              Se confirman de una sola vez los movimientos que ya tienen cuenta contable. Los que siguen «Sin asignar» quedan
              pendientes en la bandeja. Recién al confirmar pasan al libro diario.
            </p>
            <CamposActivos>
              {avisoAbierto && fuera > 0 ? (
                <div className="aviso lote-aviso" role="note">
                  <p>
                    En esta página hay {enPagina} filas con cuenta y en otras páginas hay {fuera}.
                    {' '}En total se van a confirmar {conCuenta}.
                  </p>
                  <div className="bandeja-botones">
                    <button type="submit" className="boton boton--fuego" disabled={enviando}>{textoConfirmarSi}</button>
                    <button type="button" className="boton boton--secundario" disabled={enviando}
                      onClick={() => setAvisoAbierto(false)}>Cancelar</button>
                  </div>
                </div>
              ) : (
                <button type="submit" className="boton boton--tinta" disabled={conCuenta === 0 || enviando}>
                  {textoConfirmar}
                </button>
              )}
            </CamposActivos>
          </div>
          {resultado?.confirmados !== undefined && (
            <p className="ayuda" role="status">
              {resultado.confirmados === 1 ? 'Se confirmó 1 movimiento.' : `Se confirmaron ${resultado.confirmados} movimientos.`}
            </p>
          )}
        </form>
      )}
    </section>
  );
}

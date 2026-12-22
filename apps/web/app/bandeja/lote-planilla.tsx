'use client';

import { useActionState, useEffect, useState } from 'react';
import { CamposActivos } from '../campos-activos';
import { descartarPropuestaPlanilla, guardarYConfirmarLote } from './acciones';

export type CuentaOpcion = { id: string; codigo: string; nombre: string };
export type GrupoCuentas = { etiqueta: string; cuentas: CuentaOpcion[] };
export type FilaLotePlanilla = {
  id: string; fecha: string; motivo: string; importe: string; salida: boolean;
  cuentaOrigenId: string; cuentaOrigen: string; contrapartidaId: string; sugerida: boolean;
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
  huella, filas, grupos, puedeResolver,
}: {
  libroId: string; importacionId: string; nombreArchivo: string; importadoEn: string; pagina: number;
  total: number; conCuenta: number; huella: string; filas: FilaLotePlanilla[]; grupos: GrupoCuentas[];
  puedeResolver: boolean;
}) {
  const [seleccion, setSeleccion] = useState<Record<string, string>>({});
  const [avisoAbierto, setAvisoAbierto] = useState(false);
  const [clave, setClave] = useState('');
  const [resultado, accion, enviando] = useActionState(guardarYConfirmarLote, null);

  useEffect(() => {
    setAvisoAbierto(false);
    setSeleccion({});
  }, [huella]);

  const enPagina = filas.filter((f) => seleccion[f.id] ?? f.contrapartidaId).length;
  const fuera = Math.max(0, conCuentaGlobal - filas.filter((f) => f.contrapartidaId).length);
  const conCuenta = fuera + enPagina;
  const sinAsignar = total - conCuenta;
  const cambios = filas.flatMap((f) => {
    const cuenta = seleccion[f.id];
    return cuenta && cuenta !== f.contrapartidaId ? [{ id: f.id, cuenta }] : [];
  });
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

      <div className="tabla-scroll">
        <table className="tabla-fudo mov-tabla lote-tabla" aria-label="Movimientos del lote importado">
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
              const valor = seleccion[fila.id] ?? fila.contrapartidaId;
              const etiquetaCuenta = fila.sugerida && valor === fila.contrapartidaId
                ? 'Sugerida por regla' : valor ? 'Elegida por vos' : 'Elegila acá';
              return (
                <tr key={fila.id}>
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
                              value={valor} onChange={(evento) => {
                                const nueva = evento.target.value;
                                setSeleccion((actual) => {
                                  const siguiente = { ...actual };
                                  if (!nueva || nueva === fila.contrapartidaId) delete siguiente[fila.id];
                                  else siguiente[fila.id] = nueva;
                                  return siguiente;
                                });
                                setAvisoAbierto(false);
                              }}>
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
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="ayuda">
        La cuenta o medio de pago es la cuenta de plata (dónde entró o salió). La cuenta contable es el rubro al que va:
        algunas filas ya la traen sugerida por una regla y las demás dicen «Sin asignar» hasta que la elijas.
      </p>
      <p className="ayuda">
        Si las dos puntas de un pase entre cuentas propias vinieron en la planilla, confirmá una y descartá la otra con
        «Descartar». Si confirmás las dos, el pase queda dos veces en el libro.
      </p>

      {puedeResolver && (
        <form action={accion} className="lote-confirmar" onSubmit={(evento) => {
          if (fuera > 0 && !avisoAbierto) {
            evento.preventDefault();
            setAvisoAbierto(true);
            return;
          }
          const firmaEnvio = JSON.stringify([huella, seleccion, avisoAbierto]);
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
          {resultado?.error && <p className="error" role="alert">{resultado.error}</p>}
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

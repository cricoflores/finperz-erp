import {
  consultarAsiento, consultarPermiso, ErrorOperacion, listarAsientosPagina, listarCuentas, listarMesesCerrados,
  listarMesesFudo, listarPersonasParaSalida, listarSucursales, listarTurnos, type AsientoLeido, type DetalleAsientoLeido,
} from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Fragment } from 'react';

import { leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { formatearTasa } from '../empezar/primer-dia/dinero';
import { etiquetasTipo } from '../etiquetas-asiento';
import { formatearCentavos, hoyArgentino } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { listarLibrosVisibles } from '../libro-actual';
import { Paginacion, RangoVisible } from '../paginacion';
import { enArgentino } from '../tablero';
import { filtrarMovimientos } from './acciones';
import { CorregirDimension } from './dimensiones';
import { FormularioMovimientoManual, FormularioReversa } from './formulario';

const etiquetasCanal: Record<string, string> = {
  app: 'App',
  api: 'API',
  mcp: 'Asistente (MCP)',
  tarea_programada: 'Proceso programado',
};

function totalDebeAsiento(asiento: AsientoLeido): bigint {
  return asiento.renglones.reduce((suma, r) => suma + BigInt(r.debe_centavos), 0n);
}

function totalHaberAsiento(asiento: AsientoLeido): bigint {
  return asiento.renglones.reduce((suma, r) => suma + BigInt(r.haber_centavos), 0n);
}

function esReversible(asiento: AsientoLeido): boolean {
  if (asiento.revertido_por) return false;
  if (asiento.es_apertura_libro) return false;
  // El ajuste de stock se corrige volviendo a contar.
  return !['reversa', 'reclasificacion', 'complemento_apertura', 'ajuste_stock'].includes(asiento.tipo);
}

const renglonesResultado = (asiento: AsientoLeido) =>
  asiento.renglones.filter((r) => r.tipo_cuenta === 'ingreso' || r.tipo_cuenta === 'egreso');
function estadoDimension(asiento: AsientoLeido, cerrado: boolean, hayDimensiones: boolean): string | null {
  if (!hayDimensiones || renglonesResultado(asiento).length === 0) return null;
  if (cerrado) return 'Cerrado';
  if (asiento.revertido_por) return 'No se cambia: está revertido';
  if (asiento.revierte_a !== null || asiento.tipo === 'reversa') return 'No se cambia: es una reversa';
  return null;
}
type ValorDimension = { texto: string; alerta?: boolean };
function textoDimensiones(asiento: AsientoLeido) {
  const renglones = renglonesResultado(asiento);
  if (renglones.length === 0) return { sucursal: [{ texto: '—' }], turno: [{ texto: '—' }], comunes: [] };
  const unicos = (items: ValorDimension[]) => items.filter((x, i) => items.findIndex((y) =>
    y.texto === x.texto && !!y.alerta === !!x.alerta) === i);
  return {
    sucursal: unicos(renglones.map((r): ValorDimension => r.comun_confirmado ? { texto: 'Común' }
      : r.falta_asignar_sucursal ? { texto: 'Falta asignar', alerta: true }
        : { texto: r.sucursal ?? 'Total' })),
    turno: unicos(renglones.map((r): ValorDimension =>
      r.venta_sin_turno ? { texto: 'Sin turno', alerta: true } : { texto: r.turno ?? 'Total' })),
    comunes: renglones.filter((r) => r.comun_confirmado),
  };
}
function ValoresDimension({ valores }: { valores: ValorDimension[] }) {
  return (
    <span className="mov-dim-valores">
      {valores.map((v, i) => (
        <Fragment key={`${v.texto}-${i}`}>
          {i > 0 ? ', ' : ''}
          <span className={v.alerta ? 'mov-dim-falta' : undefined}>{v.texto}</span>
        </Fragment>
      ))}
    </span>
  );
}

function formatoFechaHora(fecha: Date | string): string {
  const d = typeof fecha === 'string' ? new Date(fecha) : fecha;
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  }).format(d);
}

function enlaceConFiltros(libroId: string, filtros: Record<string, string>, asientoId?: string) {
  const params = new URLSearchParams({ libro: libroId });
  for (const [k, v] of Object.entries(filtros)) {
    if (v) params.set(k, v);
  }
  if (asientoId) params.set('asiento', asientoId);
  return `/movimientos?${params.toString()}`;
}

export default async function PaginaMovimientos({
  searchParams,
}: {
  searchParams: Promise<{
    libro?: string;
    desde?: string;
    hasta?: string;
    cuenta_id?: string;
    origen?: string;
    texto?: string;
    sucursal_id?: string;
    turno_id?: string;
    comun_confirmado?: string;
    asiento?: string;
    pagina?: string;
  }>;
}) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const query = await searchParams;
  const libros = await listarLibrosVisibles(persona);
  const activo = query.libro ? libros.find((l) => l.libroId === query.libro) : libros[0];
  if (!activo) redirect('/');

  const filtros: Record<string, string> = {};
  for (const clave of ['desde', 'hasta', 'cuenta_id', 'origen', 'texto', 'sucursal_id', 'turno_id', 'comun_confirmado'] as const) {
    const v = query[clave]?.trim();
    if (v) filtros[clave] = v;
  }
  const filtrosLectura = {
    ...filtros, ...(filtros.comun_confirmado ? { comun_confirmado: filtros.comun_confirmado === 'true' ? true : filtros.comun_confirmado === 'false' ? false : filtros.comun_confirmado } : {}),
  };

  const [cuentasLibro, puedeRegistrar, personasSalida, sucursales, turnos, cerrados, resultadoAsientos, asientoEncontrado, mesesFudo] = await Promise.all([
    listarCuentas(persona, activo.libroId),
    consultarPermiso(persona, activo.sujetoId, 'confirmar_propuestas').then(() => true).catch((error: unknown) => {
      if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false;
      throw error;
    }),
    listarPersonasParaSalida(persona, activo.libroId).then((r) => r.personas).catch(() => []),
    listarSucursales(persona, activo.libroId),
    listarTurnos(persona, activo.libroId),
    listarMesesCerrados(persona, activo.libroId),
    listarAsientosPagina(persona, activo.libroId, filtrosLectura, query.pagina)
      .then((lista) => ({ ...lista, error: null as string | null }))
      .catch((error: unknown) => {
        if (error instanceof ErrorOperacion) return {
          asientos: [] as AsientoLeido[], ultimo_mes: null, total: 0, pagina: 1, total_paginas: 1, error: error.message,
        };
        throw error;
      }),
    query.asiento
      ? consultarAsiento(persona, query.asiento).catch((error: unknown) => {
          if (error instanceof ErrorOperacion && (error.codigo === 'no_encontrado' || error.codigo === 'entrada')) {
            return null;
          }
          throw error;
        })
      : Promise.resolve(null),
    activo.fudoPuntoVenta ? Promise.resolve([]) : listarMesesFudo(persona, activo.libroId),
  ]);
  const hayDimensiones = sucursales.length > 0 || turnos.length > 0;
  const { asientos, error: errorFiltro, ultimo_mes: ultimoMes, ...paginado } = resultadoAsientos;
  // Abrir o cerrar un asiento conserva los filtros y la página; un filtro nuevo no lleva página y vuelve a la 1.
  const enPagina = (pagina: number): Record<string, string> => (pagina > 1 ? { ...filtros, pagina: String(pagina) } : filtros);
  const vista = enPagina(paginado.pagina);
  let asientoAbierto: DetalleAsientoLeido | null = null;
  if (asientoEncontrado && asientoEncontrado.libro_id === activo.libroId) asientoAbierto = asientoEncontrado;

  const cuentasImputables = cuentasLibro.filter((c) => c.activa && c.imputable);
  const cuentasManuales = cuentasImputables.filter((c) => activo.propinasActivadas || c.rol !== 'propinas');
  const cuentasMedioSalida = cuentasManuales.filter((c) =>
    c.moneda === activo.monedaBase && c.tipo === 'activo' && (c.rol === 'caja_admin' || /^1\.1\.01\.(01|02|03|04)(\.|$)/.test(c.codigo)));
  const hayFiltros = Object.keys(filtros).length > 0;
  const hayCerradoEnLista = puedeRegistrar && hayDimensiones
    && asientos.some((a) => estadoDimension(a, cerrados.includes(a.fecha.slice(0, 7)), true) === 'Cerrado');
  const mesActual = ultimoMes ?? hoyArgentino().slice(0, 7);

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes} mes={mesActual}>
      <VistaDeSesion>
        <p className="etiqueta">/ Movimientos (libro diario) · {activo.negocio} :</p>
        <h1 className="titulo">Movimientos del libro</h1>
        <p className="ayuda">
          Todos los asientos registrados, con su origen y sus renglones. Para corregir un asiento registrado se carga una reversa.
        </p>

        {puedeRegistrar && (
          <FormularioMovimientoManual
            libroId={activo.libroId}
            sujetoId={activo.sujetoId}
            esDueno={activo.esDueno}
            monedaBase={activo.monedaBase}
            fechaPorDefecto={hoyArgentino()}
            cuentas={cuentasManuales}
            cuentasMedio={cuentasMedioSalida}
            fudoPuntoVenta={activo.fudoPuntoVenta}
            mesesFudo={mesesFudo}
            personas={personasSalida}
            sucursales={sucursales}
            turnos={turnos}
            cerrados={cerrados}
            hayDimensiones={hayDimensiones}
          />
        )}

        <section className="tarjeta mov-bloque" aria-labelledby="titulo-filtros">
          <h2 id="titulo-filtros">Filtrar movimientos</h2>
          <form action={filtrarMovimientos} className="mov-filtros">
            <input type="hidden" name="libro" value={activo.libroId} />
            <div className="campo">
              <label htmlFor="filtro-desde">Desde</label>
              <input id="filtro-desde" name="desde" type="date" defaultValue={filtros.desde ?? ''} />
            </div>
            <div className="campo">
              <label htmlFor="filtro-hasta">Hasta</label>
              <input id="filtro-hasta" name="hasta" type="date" defaultValue={filtros.hasta ?? ''} />
            </div>
            <div className="campo">
              <label htmlFor="filtro-cuenta">Cuenta</label>
              <select id="filtro-cuenta" name="cuenta_id" defaultValue={filtros.cuenta_id ?? ''}>
                <option value="">Todas las cuentas</option>
                {cuentasImputables.map((c) => (
                  <option key={c.id} value={c.id}>{c.moneda ?? activo.monedaBase} · {c.codigo} {c.nombre}</option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="filtro-origen">Origen</label>
              <select id="filtro-origen" name="origen" defaultValue={filtros.origen ?? ''}>
                <option value="">Todos los orígenes</option>
                <option value="manual">Manual</option>
                <option value="automatico">Importado</option>
                <option value="apertura">Apertura</option>
                <option value="reversa">Reversa</option>
                <option value="reclasificacion">Reclasificación</option>
                <option value="complemento_apertura">Complemento de apertura</option>
                <option value="ajuste_stock">Ajuste de stock</option>
              </select>
            </div>
            <div className="campo">
              <label htmlFor="filtro-texto">Texto</label>
              <input id="filtro-texto" name="texto" type="text" defaultValue={filtros.texto ?? ''} placeholder="Motivo, cuenta o archivo" />
            </div>
            {hayDimensiones && sucursales.length > 0 && (
              <div className="campo"><label htmlFor="filtro-sucursal">Sucursal</label>
                <select id="filtro-sucursal" name="sucursal_id" defaultValue={filtros.sucursal_id ?? ''}>
                  <option value="">Todas</option>
                  {sucursales.map((s) => <option key={s.id} value={s.id}>{s.nombre}{s.activa ? '' : ' (inactiva)'}</option>)}
                  {(sucursales.filter((s) => s.activa).length > 1 || filtros.sucursal_id === 'sin_asignar') && <option value="sin_asignar">Falta asignar sucursal</option>}
                </select></div>
            )}
            {hayDimensiones && turnos.length > 0 && (
              <div className="campo"><label htmlFor="filtro-turno">Turno</label>
                <select id="filtro-turno" name="turno_id" defaultValue={filtros.turno_id ?? ''}>
                  <option value="">Todos</option>
                  {turnos.map((t) => <option key={t.id} value={t.id}>{t.nombre}{t.activa ? '' : ' (inactivo)'}</option>)}
                  <option value="sin_turno">Ventas sin turno</option>
                </select></div>
            )}
            {hayDimensiones && (
              <div className="campo"><label htmlFor="filtro-comunes">Compras comunes</label>
                <select id="filtro-comunes" name="comun_confirmado" defaultValue={filtros.comun_confirmado ?? ''}>
                  <option value="">Todas las compras</option>
                  <option value="true">Solo compras comunes</option>
                </select></div>
            )}
            <div className="mov-filtros-acciones">
              <button type="submit" className="boton boton--secundario">Filtrar</button>
              {hayFiltros && (
                <Link className="enlace" href={`/movimientos?libro=${encodeURIComponent(activo.libroId)}`}>Limpiar filtros</Link>
              )}
            </div>
          </form>
          {errorFiltro && <p className="aviso aviso--alerta" role="alert">{errorFiltro}</p>}
        </section>

        {asientoAbierto && (
          <section className="tarjeta mov-bloque" aria-labelledby="detalle-asiento">
            <div className="mov-cabecera-bloque">
              <div>
                <p className="etiqueta">/ Asiento #{asientoAbierto.numero} · {enArgentino(asientoAbierto.fecha)} · {etiquetasTipo[asientoAbierto.tipo] ?? asientoAbierto.tipo} :</p>
                <h2 id="detalle-asiento">{asientoAbierto.motivo}</h2>
              </div>
              <Link className="enlace" href={enlaceConFiltros(activo.libroId, vista)}>Cerrar detalle</Link>
            </div>

            {asientoAbierto.revertido_por && (
              <p className="aviso" role="note">
                Este asiento fue revertido por el{' '}
                <Link className="enlace" href={enlaceConFiltros(activo.libroId, vista, asientoAbierto.revertido_por)}>
                  asiento #{asientoAbierto.revertido_por_numero}
                </Link>.
              </p>
            )}
            {asientoAbierto.revierte_a && (
              <p className="aviso" role="note">
                Reversa del{' '}
                <Link className="enlace" href={enlaceConFiltros(activo.libroId, vista, asientoAbierto.revierte_a)}>
                  asiento #{asientoAbierto.revierte_a_numero}
                </Link>.
              </p>
            )}

            <dl className="resumen" aria-label="Origen del asiento">
              <div>
                <dt>Origen</dt>
                <dd>{etiquetasTipo[asientoAbierto.tipo] ?? asientoAbierto.tipo}</dd>
              </div>
              <div>
                <dt>Quién confirmó</dt>
                <dd>
                  <span title={asientoAbierto.confirmado_por_correo ?? undefined}>
                    {asientoAbierto.confirmado_por}
                  </span>
                  {' · '}
                  {etiquetasCanal[asientoAbierto.canal] ?? asientoAbierto.canal} · {formatoFechaHora(asientoAbierto.registrado_en)}
                </dd>
              </div>
              {asientoAbierto.origen_propuestas.length > 0 && (
                <div>
                  <dt>Archivo y renglón</dt>
                  <dd>
                    <ul className="mov-origen-lista">
                      {asientoAbierto.origen_propuestas.map((p) => (
                        <li key={p.propuesta_id}>
                          <strong>{p.nombre_archivo}</strong> · renglón {p.linea}
                          {p.hoja ? ` (${p.hoja})` : ''} — {p.concepto}
                        </li>
                      ))}
                    </ul>
                  </dd>
                </div>
              )}
            </dl>

            <div className="tabla-scroll">
              <table className="tabla-fudo mov-tabla mov-tabla-renglones" aria-label="Renglones del asiento">
                <thead>
                  <tr>
                    <th>Cuenta</th>
                    <th className="tabla-num">Debe</th>
                    <th className="tabla-num">Haber</th>
                  </tr>
                </thead>
                <tbody>
                  {asientoAbierto.renglones.map((r) => (
                    <tr key={r.orden}>
                      <td>
                        <span className="mov-dato-etiqueta">Cuenta</span>
                        <Link
                          className="enlace"
                          href={`/mayor?${new URLSearchParams({ libro: activo.libroId, cuenta: r.cuenta_id, mes: asientoAbierto.fecha.slice(0, 7) })}`}
                        >
                          <span className="cuenta-codigo">{r.codigo}</span> {r.cuenta}
                        </Link>
                        {r.moneda !== activo.monedaBase && r.importe_original_centavos && (
                          <div className="ayuda mov-renglon-moneda">
                            <span className="mayor-dato-numero">{formatearCentavos(r.importe_original_centavos, { moneda: r.moneda })}</span>
                            {r.cotizacion_millonesimas && <> · <span className="mayor-dato-numero">cotización $ {formatearTasa(r.cotizacion_millonesimas)}</span></>}
                          </div>
                        )}
                        {hayDimensiones && ['ingreso', 'egreso'].includes(r.tipo_cuenta) && (
                          <div className="mov-dim-detalle">
                            <span>Sucursal: {r.comun_confirmado ? 'Común a todos los locales' : r.sucursal ?? 'Total'}</span>
                            <span>Turno: {r.turno ?? 'Total'}</span>{r.comun_confirmado && r.motivo_comun && <span>Motivo: {r.motivo_comun}</span>}
                          </div>
                        )}
                      </td>
                      <td className="tabla-num monto">
                        <span className="mov-dato-etiqueta">Debe</span>
                        {BigInt(r.debe_centavos) > 0n
                          ? formatearCentavos(r.debe_centavos)
                          : <span className="mov-dato-vacio" aria-hidden="true">—</span>}
                      </td>
                      <td className="tabla-num monto">
                        <span className="mov-dato-etiqueta">Haber</span>
                        {BigInt(r.haber_centavos) > 0n
                          ? formatearCentavos(r.haber_centavos)
                          : <span className="mov-dato-vacio" aria-hidden="true">—</span>}
                      </td>
                    </tr>
                  ))}
                  <tr className="mov-fila-total">
                    <td>Total</td>
                    <td className="tabla-num monto">
                      <span className="mov-dato-etiqueta">Total debe</span>
                      {formatearCentavos(totalDebeAsiento(asientoAbierto))}
                    </td>
                    <td className="tabla-num monto">
                      <span className="mov-dato-etiqueta">Total haber</span>
                      {formatearCentavos(totalHaberAsiento(asientoAbierto))}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            {puedeRegistrar && esReversible(asientoAbierto) && (
              <FormularioReversa
                libroId={activo.libroId}
                asientoId={asientoAbierto.id}
                numeroAsiento={asientoAbierto.numero}
                fechaPorDefecto={asientoAbierto.fecha}
              />
            )}
          </section>
        )}

        <section className="tarjeta mov-bloque" aria-labelledby="titulo-lista-movimientos">
          <div className="mov-cabecera-bloque">
            <h2 id="titulo-lista-movimientos">Asientos ({paginado.total})</h2>
            <RangoVisible {...paginado} />
          </div>

          {hayCerradoEnLista && (
            <p className="aviso" role="note">
              Los movimientos con “Cerrado” son de un mes cerrado. Su sucursal y su turno ya no se pueden cambiar, así el resultado que miraste al cerrar queda igual.
            </p>
          )}

          {asientos.length === 0 ? (
            <p className="ayuda">
              {hayFiltros
                ? 'No hay movimientos que coincidan con esos filtros.'
                : 'Todavía no hay movimientos cargados en este libro.'}
            </p>
          ) : (
            <div className="tabla-scroll">
              <table className={`tabla-fudo mov-tabla mov-tabla-diario${hayDimensiones ? ' mov-tabla--dim' : ''}`} aria-label="Libro diario">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Fecha</th>
                    <th>Origen</th>
                    <th>Motivo</th>
                    {hayDimensiones && <><th>Sucursal</th><th>Turno</th></>}
                    <th className="tabla-num">Importe</th>
                    <th>Acción</th>
                  </tr>
                </thead>
                <tbody>
                  {asientos.map((asiento) => {
                    const dimensiones = textoDimensiones(asiento), resultado = renglonesResultado(asiento);
                    const estado = puedeRegistrar
                      ? estadoDimension(asiento, cerrados.includes(asiento.fecha.slice(0, 7)), hayDimensiones) : null;
                    const puedeCambiar = puedeRegistrar && hayDimensiones && resultado.length > 0 && !estado;
                    return (
                    <tr key={asiento.id} className={asiento.id === asientoAbierto?.id ? 'mov-fila-activa' : undefined}>
                      <td className="monto">
                        <span className="mov-dato-etiqueta">Asiento #</span>
                        {asiento.numero}
                      </td>
                      <td>
                        <span className="mov-dato-etiqueta">Fecha</span>
                        {enArgentino(asiento.fecha)}
                      </td>
                      <td>
                        <span className="mov-dato-etiqueta">Origen</span>
                        {etiquetasTipo[asiento.tipo] ?? asiento.tipo}
                      </td>
                      <td>
                        <span className="mov-dato-etiqueta">Motivo</span>
                        <div>{asiento.motivo}</div>
                        {asiento.revertido_por_numero && (
                          <div className="ayuda">Revertido por #{asiento.revertido_por_numero}</div>
                        )}
                        {asiento.revierte_a_numero && (
                          <div className="ayuda">Reversa de #{asiento.revierte_a_numero}</div>
                        )}
                        {dimensiones.comunes.map((r) => (
                          <div key={r.id} className="ayuda mov-dim-marca"><strong>Común a todos los locales</strong>{r.motivo_comun ? `: ${r.motivo_comun}` : ''}</div>
                        ))}
                      </td>
                      {hayDimensiones && (
                        <>
                          <td><span className="mov-dato-etiqueta">Sucursal</span><ValoresDimension valores={dimensiones.sucursal} /></td>
                          <td><span className="mov-dato-etiqueta">Turno</span><ValoresDimension valores={dimensiones.turno} /></td>
                        </>
                      )}
                      <td className="tabla-num monto">
                        <span className="mov-dato-etiqueta">Importe</span>
                        {formatearCentavos(totalDebeAsiento(asiento))}
                      </td>
                      <td>
                        <span className="mov-dato-etiqueta">Acción</span>
                        <Link className="enlace" href={enlaceConFiltros(activo.libroId, vista, asiento.id)}>
                          Abrir
                        </Link>
                        {puedeCambiar && <CorregirDimension libroId={activo.libroId} numero={asiento.numero} fecha={asiento.fecha}
                          motivo={asiento.motivo} sucursales={sucursales} turnos={turnos}
                          renglones={resultado.map((r) => ({
                            id: r.id, codigo: r.codigo, cuenta: r.cuenta, rol: r.rol, renglon_resultado: r.renglon_resultado,
                            sucursal_id: r.sucursal_id, turno_id: r.turno_id, comun_confirmado: r.comun_confirmado,
                            motivo_comun: r.motivo_comun,
                            importe_centavos: BigInt(r.debe_centavos) > 0n ? r.debe_centavos : r.haber_centavos,
                          }))} />}
                        {estado && <span className="mov-dim-estado">{estado}</span>}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <Paginacion {...paginado} enlace={(n) => enlaceConFiltros(activo.libroId, enPagina(n))} />
        </section>
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

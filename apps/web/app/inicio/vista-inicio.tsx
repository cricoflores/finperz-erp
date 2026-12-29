'use client';

import type {
  BloqueInicioConfig,
  DefinicionBloqueInicio,
  IdBloqueInicio,
  InicioNegocio,
} from '@finperz/motor';
import Link from 'next/link';
import { useState, useTransition, type ReactNode } from 'react';

import { formatearCentavos, nombreMes } from '../formato-dinero';
import { ResumenTerceros } from '../terceros/resumen-inicio';
import {
  elegirMesInicio,
  guardarPersonalizacionInicio,
  restablecerPersonalizacionInicio,
} from './acciones';
import { formatearDecimasPorcentaje, GraficoFranjaHoraria, GraficoVentasDia } from './graficos';
import './estilos-inicio.css';

const etiquetasEstadoCierre: Record<string, string> = {
  abierto: 'Abierto',
  listo_para_cerrar: 'Listo para aprobar',
  cerrado: 'Cerrado',
};

function esSinVentasDelMes(inicio: InicioNegocio): boolean {
  return inicio.ventas.por_canal.length === 0
    && inicio.ventas.por_medio_pago.length === 0
    && BigInt(inicio.ventas.total_mes_centavos) === 0n;
}

function motivoSinDatos(id: IdBloqueInicio, inicio: InicioNegocio, mesTexto: string): string | null {
  if (id === 'g_franja') {
    if (!inicio.ventas.tiene_horarios) {
      return `Ventas por franja horaria: las ventas de ${mesTexto} no traen la hora. Aparece sola cuando importes la columna «Creación» con hora.`;
    }
    if (!inicio.ventas.por_franja.some((f) => BigInt(f.importe_centavos) > 0n)) {
      return `Ventas por franja horaria: sin ventas con importe positivo en ${mesTexto}.`;
    }
  }
  if (id === 'g_ventas_dia' && !inicio.ventas.por_dia.some((d) => BigInt(d.importe_centavos) !== 0n)) {
    return `Ventas por día: todavía no hay ventas de Fudo cargadas para ${mesTexto}.`;
  }
  if (id === 't_canal' && inicio.ventas.por_canal.length === 0) {
    return `Ventas por canal: sin ventas de Fudo cargadas para ${mesTexto}.`;
  }
  if (id === 't_medio_pago' && inicio.ventas.por_medio_pago.length === 0) {
    return `Ventas por medio de pago: sin cobros de Fudo cargados para ${mesTexto}.`;
  }
  return null;
}

function Variacion({ decimas, etiqueta }: { decimas: number | null; etiqueta: string }) {
  if (decimas === null) {
    return <span className="inicio-compara-item">Sin datos en {etiqueta}</span>;
  }
  const negativa = decimas < 0;
  return (
    <span className="inicio-compara-item">
      Contra {etiqueta}{' '}
      <strong className={negativa ? 'bandeja-egreso' : undefined}>
        {formatearDecimasPorcentaje(decimas, true)}
      </strong>
    </span>
  );
}

function ListaReparto({
  items,
  moneda,
  vacio,
  ariaLabel,
}: {
  items: readonly { clave: string; nombre: string; importe_centavos: string; porcentaje_decimas: number }[];
  moneda: string;
  vacio: string;
  ariaLabel: string;
}) {
  if (items.length === 0) {
    return <p className="ayuda">{vacio}</p>;
  }
  const totalPositivo = items.reduce((acc, it) => {
    const v = BigInt(it.importe_centavos);
    return v > 0n ? acc + v : acc;
  }, 0n);

  return (
    <>
      {totalPositivo > 0n && (
        <div className="inicio-barra-reparto" role="img" aria-label={ariaLabel}>
          {items.map((item, idx) => {
            const peso = Math.max(1, item.porcentaje_decimas);
            return (
              <span
                key={item.clave}
                className={`inicio-barra-seg inicio-barra-seg--${(idx % 4) + 1}`}
                style={{ flexGrow: peso }}
                title={`${item.nombre}: ${formatearDecimasPorcentaje(item.porcentaje_decimas)}`}
              />
            );
          })}
        </div>
      )}
      <ul className="inicio-lista">
        {items.map((item, idx) => {
          const val = BigInt(item.importe_centavos);
          return (
            <li key={item.clave} className="inicio-lista-fila">
              <span className="inicio-lista-nombre">
                <i className={`inicio-tono inicio-tono--${(idx % 4) + 1}`} aria-hidden="true" />
                {item.nombre}
              </span>
              <span className="inicio-lista-pct monto">{formatearDecimasPorcentaje(item.porcentaje_decimas)}</span>
              <span className={`inicio-lista-monto monto${val < 0n ? ' bandeja-egreso' : ''}`}>
                {formatearCentavos(val, { moneda, conSigno: val < 0n })}
              </span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

export function InicioModular({
  inicio,
  catalogo,
  sujetoId,
  negocio,
  esDueno,
  apruebaCierre,
  propinasActivadas,
  preguntaPropinas,
}: {
  inicio: InicioNegocio;
  catalogo: readonly DefinicionBloqueInicio[];
  sujetoId: string;
  negocio: string;
  esDueno: boolean;
  apruebaCierre: boolean;
  propinasActivadas: boolean;
  preguntaPropinas?: ReactNode;
}) {
  const definicionPorId = new Map<IdBloqueInicio, DefinicionBloqueInicio>(catalogo.map((b) => [b.id, b]));
  const [bloques, setBloques] = useState<BloqueInicioConfig[]>(inicio.bloques);
  const [editando, setEditando] = useState(false);
  const [mensaje, setMensaje] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [guardando, startTransition] = useTransition();

  const moneda = inicio.moneda;
  const mesTexto = nombreMes(inicio.mes);
  const mesAnteriorTexto = nombreMes(inicio.mes_anterior);
  const sinVentasDelMes = esSinVentasDelMes(inicio);
  const sinMovimientosPropinas = BigInt(inicio.propinas.cobradas_centavos) === 0n
    && BigInt(inicio.propinas.repartidas_centavos) === 0n
    && BigInt(inicio.propinas.saldo_mes_centavos) === 0n;
  const ocultarPropinas = !propinasActivadas && sinMovimientosPropinas;
  const bloquesVista = ocultarPropinas ? bloques.filter((b) => b.id !== 'k_propinas') : bloques;
  const catalogoVista = ocultarPropinas ? catalogo.filter((b) => b.id !== 'k_propinas') : catalogo;

  const persistir = (siguientes: BloqueInicioConfig[], nota: string) => {
    const previos = bloques;
    setBloques(siguientes);
    setError(null);
    setMensaje(null);
    startTransition(async () => {
      const res = await guardarPersonalizacionInicio(inicio.libro_id, siguientes);
      if (!res.ok) {
        setBloques(previos);
        setError(res.error);
        return;
      }
      setBloques(res.bloques);
      setMensaje(nota);
    });
  };

  const mover = (id: IdBloqueInicio, direccion: -1 | 1) => {
    const visibles = bloquesVista.map((b) => b.id);
    const vecina = visibles[visibles.indexOf(id) + direccion];
    if (vecina === undefined) return;
    const desde = bloques.findIndex((b) => b.id === id);
    const hasta = bloques.findIndex((b) => b.id === vecina);
    if (desde < 0 || hasta < 0) return;
    const copia = [...bloques];
    [copia[desde], copia[hasta]] = [copia[hasta], copia[desde]];
    persistir(copia, 'Orden guardado.');
  };

  const cambiarAncho = (id: IdBloqueInicio, ancho: 1 | 2) => {
    const copia = bloques.map((b) => (b.id === id ? { ...b, ancho } : b));
    persistir(copia, 'Ancho guardado.');
  };

  const quitar = (id: IdBloqueInicio) => {
    const copia = bloques.filter((b) => b.id !== id);
    persistir(copia, 'Tarjeta quitada.');
  };

  const agregar = (def: DefinicionBloqueInicio) => {
    if (bloques.some((b) => b.id === def.id)) return;
    const copia: BloqueInicioConfig[] = [...bloques, { id: def.id, ancho: def.anchoPorDefecto }];
    persistir(copia, 'Tarjeta agregada.');
  };

  const restablecer = () => {
    setError(null);
    setMensaje(null);
    startTransition(async () => {
      const res = await restablecerPersonalizacionInicio(inicio.libro_id);
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setBloques(res.bloques);
      setMensaje('Volvimos a las métricas de siempre.');
    });
  };

  const activos = new Set(bloquesVista.map((b) => b.id));
  const disponibles = catalogoVista.filter((b) => !activos.has(b.id));

  const bloquesSinDatos: { item: BloqueInicioConfig; motivo: string }[] = [];
  if (!editando) {
    for (const item of bloquesVista) {
      if (!definicionPorId.has(item.id)) continue;
      const motivo = motivoSinDatos(item.id, inicio, mesTexto);
      if (motivo) bloquesSinDatos.push({ item, motivo });
    }
  }
  const idsSinDatos = new Set(bloquesSinDatos.map((x) => x.item.id));
  const bloquesEnGrilla = bloquesVista.filter((item) => definicionPorId.has(item.id) && (editando || !idsSinDatos.has(item.id)));
  const cierreEnVacias = bloquesVista.find((item) => item.id === 'c_cierre');
  const defCierre = definicionPorId.get('c_cierre');

  const { stock } = inicio.cierre;
  const ventasMes = BigInt(inicio.ventas.total_mes_centavos);
  const resultadoNeto = BigInt(inicio.resultado.resultado_centavos);
  const propinasCobradas = BigInt(inicio.propinas.cobradas_centavos);
  const propinasRepartidas = BigInt(inicio.propinas.repartidas_centavos);
  const ticketProm = BigInt(inicio.ventas.ticket_promedio_centavos);

  const renderContenido = (id: IdBloqueInicio) => {
    switch (id) {
      case 'k_ventas':
        return (
          <>
            <p className="etiqueta">/ Ventas de {mesTexto} :</p>
            <p className={`inicio-kpi${ventasMes < 0n ? ' bandeja-egreso' : ''}`}>
              {formatearCentavos(ventasMes, { moneda, conSigno: ventasMes < 0n })}
            </p>
            <div className="inicio-compara">
              <Variacion decimas={inicio.ventas.variacion_decimas} etiqueta={mesAnteriorTexto} />
              <span className="inicio-compara-item">Sin propinas</span>
            </div>
          </>
        );
      case 'k_resultado':
        return (
          <>
            <p className="etiqueta">/ Resultado del mes :</p>
            <p className={`inicio-kpi${resultadoNeto < 0n ? ' bandeja-egreso' : ''}`}>
              {formatearCentavos(resultadoNeto, { moneda, conSigno: true })}
            </p>
            <div className="inicio-compara">
              <span className="inicio-compara-item">
                Margen sobre ingresos netos{' '}
                <strong>
                  {inicio.resultado.margen_decimas === null
                    ? '—'
                    : formatearDecimasPorcentaje(inicio.resultado.margen_decimas)}
                </strong>
              </span>
              {inicio.resultado.propuestas_pendientes_mes > 0 && (
                <span className="inicio-compara-item">Provisorio ({inicio.resultado.propuestas_pendientes_mes} pendientes)</span>
              )}
            </div>
          </>
        );
      case 'k_propinas':
        return (
          <>
            <p className="etiqueta">/ Propinas del mes :</p>
            <p className="inicio-kpi inicio-kpi--chico">{formatearCentavos(propinasCobradas, { moneda })}</p>
            <div className="inicio-compara">
              <span className="inicio-compara-item">
                Repartidas <strong>{formatearCentavos(propinasRepartidas, { moneda })}</strong>
              </span>
              <span className="inicio-compara-item">No suman a ventas</span>
            </div>
          </>
        );
      case 'k_ticket':
        return (
          <>
            <p className="etiqueta">/ Ticket promedio :</p>
            <p className="inicio-kpi inicio-kpi--chico">{formatearCentavos(ticketProm, { moneda })}</p>
            <div className="inicio-compara">
              <span className="inicio-compara-item">
                {inicio.ventas.tickets_mes} {inicio.ventas.tickets_mes === 1 ? 'ticket' : 'tickets'}
              </span>
              <Variacion decimas={inicio.ventas.ticket_variacion_decimas} etiqueta={mesAnteriorTexto} />
            </div>
          </>
        );
      case 'g_ventas_dia':
        return (
          <>
            <div className="inicio-cab-bloque">
              <h2>Ventas por día</h2>
              <span className="etiqueta">/ {mesTexto} :</span>
            </div>
            <GraficoVentasDia
              dias={inicio.ventas.por_dia}
              promedioCentavos={inicio.ventas.promedio_diario_centavos}
              mejorDia={inicio.ventas.mejor_dia}
              moneda={moneda}
              nombreMesTexto={mesTexto}
            />
          </>
        );
      case 't_canal':
        return (
          <>
            <div className="inicio-cab-bloque">
              <h2>Ventas por canal</h2>
              <span className="etiqueta">/ {mesTexto} :</span>
            </div>
            <ListaReparto
              items={inicio.ventas.por_canal}
              moneda={moneda}
              vacio={`Sin ventas de Fudo cargadas para ${mesTexto}.`}
              ariaLabel={`Reparto de ventas por canal en ${mesTexto}`}
            />
          </>
        );
      case 't_medio_pago':
        return (
          <>
            <div className="inicio-cab-bloque">
              <h2>Ventas por medio de pago</h2>
              <span className="etiqueta">/ {mesTexto} :</span>
            </div>
            <ListaReparto
              items={inicio.ventas.por_medio_pago}
              moneda={moneda}
              vacio={`Sin cobros de Fudo cargados para ${mesTexto}.`}
              ariaLabel={`Reparto de ventas por medio de pago en ${mesTexto}`}
            />
          </>
        );
      case 'g_franja':
        return (
          <>
            <div className="inicio-cab-bloque">
              <h2>Ventas por franja horaria</h2>
              <span className="etiqueta">/ {mesTexto} :</span>
            </div>
            <GraficoFranjaHoraria
              franjas={inicio.ventas.por_franja}
              tieneHorarios={inicio.ventas.tiene_horarios}
              moneda={moneda}
              nombreMesTexto={mesTexto}
            />
          </>
        );
      case 'c_cierre':
        return (
          <>
            <div className="inicio-cab-bloque">
              <h2>Cierre de {mesTexto}</h2>
              <span className="etiqueta">/ {etiquetasEstadoCierre[inicio.cierre.estado] ?? inicio.cierre.estado} :</span>
            </div>
            <ul className="inicio-cierre-lista">
              <li>
                <strong>{inicio.cierre.propuestas_pendientes}</strong>
                <span>Propuestas pendientes</span>
              </li>
              <li>
                <strong>{inicio.cierre.medios_pendientes.length}</strong>
                <span>Medios sin asignar</span>
              </li>
              <li>
                <strong>{inicio.cierre.faltantes.length}</strong>
                <span>Controles pendientes</span>
              </li>
              {stock && (
                <li>
                  <strong>{stock.falta_contar + stock.revisar}</strong>
                  <span>Stock por contar</span>
                </li>
              )}
            </ul>
            {!!stock?.falta_contar && inicio.cierre.estado !== 'cerrado' && <p className="ayuda">Hasta que cuentes el stock, el costo de las cuentas que faltan es solo lo que compraste.</p>}
            <div className="acciones inicio-cierre-acciones">
              {stock && (
                <Link
                  className="boton boton--secundario boton--chico"
                  href={`/cierre/stock?${new URLSearchParams({ libro: inicio.libro_id, mes: inicio.mes })}`}
                >
                  {stock.falta_contar + stock.revisar > 0 ? 'Cargar stock de fin de mes' : 'Ver stock de fin de mes'}
                </Link>
              )}
              <Link
                className="boton boton--secundario boton--chico"
                href={`/bandeja?libro=${encodeURIComponent(inicio.libro_id)}&mes=${encodeURIComponent(inicio.mes)}`}
              >
                Ir a la bandeja
              </Link>
              <Link
                className="boton boton--secundario boton--chico"
                href={`/resultado?libro=${encodeURIComponent(inicio.libro_id)}&mes=${encodeURIComponent(inicio.mes)}`}
              >
                Ver resultado
              </Link>
              <Link
                className="boton boton--secundario boton--chico"
                href={`/cierre?${new URLSearchParams({ libro: inicio.libro_id, mes: inicio.mes })}`}
              >
                Ver cierre
              </Link>
            </div>
          </>
        );
    }
  };

  return (
    <div className="inicio-modular">
      <header className="inicio-encabezado">
        <div>
          <p className="etiqueta">/ Inicio · {negocio} :</p>
          <h1 className="titulo">Cómo viene {mesTexto}</h1>
        </div>
        <div className="inicio-controles">
          <form action={elegirMesInicio} className="inicio-mes-form">
            <input type="hidden" name="sujeto" value={sujetoId} />
            <label htmlFor="inicio-mes" className="inicio-mes-label">Mes</label>
            <input id="inicio-mes" name="mes" type="month" defaultValue={inicio.mes} required />
            <button type="submit" className="boton boton--secundario boton--chico">Ver</button>
          </form>
          <button
            type="button"
            className="boton boton--secundario boton--chico"
            aria-pressed={editando}
            onClick={() => {
              setEditando((v) => !v);
              setMensaje(null);
              setError(null);
            }}
          >
            {editando ? 'Listo' : 'Personalizar inicio'}
          </button>
        </div>
      </header>

      {preguntaPropinas}

      {!esDueno && (
        <p className="aviso" role="note">
          {apruebaCierre
            ? `Entraste como profesional de ${negocio}: ves todo y podés aprobar el cierre del mes con tu segundo factor.`
            : `Entraste como profesional de ${negocio}: ves todo, pero no podés aprobar el cierre del mes.`}
        </p>
      )}

      {error && <p className="aviso aviso--alerta" role="alert">{error}</p>}
      {mensaje && <p className="ayuda" role="status">{mensaje}</p>}

      <ResumenTerceros terceros={inicio.terceros} />

      {bloquesVista.length === 0 ? (
        <section className="tarjeta inicio-vacio" aria-label="Tablero vacío">
          <h2>Tu inicio quedó sin tarjetas.</h2>
          <p className="ayuda">Sumá métricas desde el catálogo o volvé a las de siempre.</p>
          <div className="acciones">
            {!editando && (
              <button type="button" className="boton boton--chico" onClick={() => setEditando(true)}>
                Agregar una métrica
              </button>
            )}
            <button type="button" className="boton boton--secundario boton--chico" disabled={guardando} onClick={restablecer}>
              Volver a las de siempre
            </button>
          </div>
        </section>
      ) : sinVentasDelMes && !editando ? (
        <div className="inicio-grid" data-editando="no">
          <section className="tarjeta inicio-bloque inicio-bloque--ancho inicio-vacia" aria-label="Sin ventas del mes">
            <h2>Todavía no hay ventas de Fudo cargadas para {mesTexto}.</h2>
            <p className="ayuda">Cuando las importes, acá aparecen las ventas, el resultado, {ocultarPropinas ? '' : 'las propinas, '}el ticket promedio y los repartos del mes.</p>
            <div className="acciones">
              <Link className="boton boton--tinta" href={`/importar/fudo?libro=${encodeURIComponent(inicio.libro_id)}&mes=${inicio.mes}`}>
                Importar ventas de Fudo
              </Link>
            </div>
          </section>
          {cierreEnVacias && defCierre && (
            <section
              className="tarjeta inicio-bloque inicio-bloque--ancho"
              data-bloque="c_cierre"
              data-ancho={cierreEnVacias.ancho}
              aria-label={defCierre.titulo}
            >
              <div className="inicio-bloque-cuerpo">{renderContenido('c_cierre')}</div>
            </section>
          )}
        </div>
      ) : (
        <>
          <div className="inicio-grid" data-editando={editando ? 'si' : 'no'}>
            {bloquesEnGrilla.map((item, indice) => {
              const def = definicionPorId.get(item.id);
              if (!def) return null;
              const claseTamano = def.tipo === 'kpi'
                ? 'inicio-bloque--kpi'
                : item.ancho === 2
                  ? 'inicio-bloque--ancho'
                  : 'inicio-bloque--angosto';
              const claseTinta = item.id === 'k_ventas' ? ' inicio-bloque--tinta' : '';
              return (
                <section
                  key={item.id}
                  className={`tarjeta inicio-bloque ${claseTamano}${claseTinta}`}
                  data-bloque={item.id}
                  data-ancho={item.ancho}
                  aria-label={def.titulo}
                >
                  {editando && (
                    <div className="inicio-herramientas" role="group" aria-label={`Acomodar ${def.titulo}`}>
                      <button
                        type="button"
                        className="boton boton--secundario boton--chico"
                        disabled={guardando || indice === 0}
                        aria-label={`Mover antes: ${def.titulo}`}
                        onClick={() => mover(item.id, -1)}
                      >
                        Antes
                      </button>
                      <button
                        type="button"
                        className="boton boton--secundario boton--chico"
                        disabled={guardando || indice === bloquesEnGrilla.length - 1}
                        aria-label={`Mover después: ${def.titulo}`}
                        onClick={() => mover(item.id, 1)}
                      >
                        Después
                      </button>
                      {def.permiteAnchoDoble && (
                        <span className="inicio-ancho-grupo" role="group" aria-label={`Ancho de ${def.titulo}`}>
                          <button
                            type="button"
                            className="boton boton--secundario boton--chico"
                            aria-pressed={item.ancho === 1}
                            disabled={guardando}
                            onClick={() => cambiarAncho(item.id, 1)}
                          >
                            Angosto
                          </button>
                          <button
                            type="button"
                            className="boton boton--secundario boton--chico"
                            aria-pressed={item.ancho === 2}
                            disabled={guardando}
                            onClick={() => cambiarAncho(item.id, 2)}
                          >
                            Ancho
                          </button>
                        </span>
                      )}
                      <button
                        type="button"
                        className="boton boton--secundario boton--chico"
                        disabled={guardando}
                        aria-label={`Quitar ${def.titulo}`}
                        onClick={() => quitar(item.id)}
                      >
                        Quitar
                      </button>
                    </div>
                  )}
                  <div className="inicio-bloque-cuerpo">{renderContenido(item.id)}</div>
                </section>
              );
            })}
          </div>
          {bloquesSinDatos.length > 0 && (
            <section className="inicio-sin-datos" aria-labelledby="inicio-sin-datos-titulo">
              <h2 id="inicio-sin-datos-titulo">Todavía sin datos</h2>
              {bloquesSinDatos.map(({ item, motivo }) => (
                <p key={item.id} className="ayuda">{motivo}</p>
              ))}
            </section>
          )}
        </>
      )}

      {editando && (
        <section className="tarjeta inicio-catalogo" aria-labelledby="titulo-catalogo-inicio">
          <div className="inicio-cab-bloque">
            <h2 id="titulo-catalogo-inicio">Agregar una métrica</h2>
            <button
              type="button"
              className="boton boton--secundario boton--chico"
              disabled={guardando}
              onClick={restablecer}
            >
              Volver a las de siempre
            </button>
          </div>
          {disponibles.length === 0 ? (
            <p className="ayuda">Ya están todas las métricas en tu inicio.</p>
          ) : (
            <div className="inicio-catalogo-grid">
              {disponibles.map((def) => (
                <button
                  key={def.id}
                  type="button"
                  className="inicio-catalogo-item"
                  disabled={guardando}
                  onClick={() => agregar(def)}
                >
                  <strong>{def.titulo}</strong>
                  <span className="ayuda">{def.descripcion}</span>
                  <span className="etiqueta">
                    / {def.tipo === 'kpi' ? 'Tarjeta' : def.tipo === 'graf' ? 'Gráfico' : def.tipo === 'cierre' ? 'Cierre' : 'Lista'} :
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

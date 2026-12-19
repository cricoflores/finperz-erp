import { consultarResultadoMes } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { Disposicion } from '../disposicion';
import { esMesValido, formatearCentavos, mesArgentinoActual, nombreMes } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { listarLibrosVisibles } from '../libro-actual';
import { elegirMesResultado } from './acciones';

export default async function PaginaResultado({
  searchParams,
}: {
  searchParams: Promise<{ libro?: string; mes?: string }>;
}) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const query = await searchParams;
  const libros = await listarLibrosVisibles(persona);
  const activo = query.libro ? libros.find((l) => l.libroId === query.libro) : libros[0];
  if (!activo) redirect('/');

  const mes = esMesValido(query.mes) ? query.mes : mesArgentinoActual();
  const resultado = await consultarResultadoMes(persona, activo.libroId, mes);
  const totalIngresos = BigInt(resultado.total_ingresos_centavos);
  const totalEgresos = BigInt(resultado.total_egresos_centavos);
  const neto = BigInt(resultado.resultado_centavos);
  const propinasCobradas = BigInt(resultado.propinas.cobradas_centavos);
  const propinasRepartidas = BigInt(resultado.propinas.repartidas_centavos);
  const propinasSaldo = BigInt(resultado.propinas.saldo_mes_centavos);
  const moneda = resultado.moneda;

  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <nav aria-label="Menú del negocio" className="acciones bandeja-menu">
          <Link className="boton boton--secundario" href={`/?sujeto=${encodeURIComponent(activo.sujetoId)}`}>Inicio</Link>
          <Link className="boton boton--secundario" href={`/movimientos?libro=${encodeURIComponent(activo.libroId)}`}>Movimientos</Link>
          <Link className="boton boton--secundario" href={`/mayor?libro=${encodeURIComponent(activo.libroId)}&mes=${encodeURIComponent(mes)}`}>Mayor</Link>
          <Link className="boton boton--secundario" href={`/resultado?libro=${encodeURIComponent(activo.libroId)}&mes=${encodeURIComponent(mes)}`} aria-current="page">Resultado</Link>
          <Link className="boton boton--secundario" href={`/bandeja?libro=${encodeURIComponent(activo.libroId)}`}>Bandeja</Link>
          <Link className="boton boton--secundario" href={`/arqueo?${new URLSearchParams({ libro: activo.libroId, mes })}`}>Arqueos de caja</Link>
        </nav>

        <p className="etiqueta">/ Resultado del mes · {activo.negocio} :</p>
        <h1 className="titulo">Lo que entró y lo que salió en {nombreMes(mes)}</h1>
        <p className="ayuda">
          Ventas menos gastos (estado de resultados) con lo que ya está registrado en el libro. Las propinas van aparte: son de los empleados, no del negocio.
        </p>

        <section className="tarjeta mov-bloque" aria-labelledby="selector-resultado">
          <form action={elegirMesResultado} className="mov-filtros">
            <input type="hidden" name="libro" value={activo.libroId} />
            <div className="campo">
              <label htmlFor="resultado-mes">Mes</label>
              <input id="resultado-mes" name="mes" type="month" defaultValue={mes} required />
            </div>
            <div className="mov-filtros-acciones">
              <button type="submit" className="boton boton--secundario">Ver resultado</button>
            </div>
          </form>
        </section>

        {resultado.propuestas_pendientes_mes > 0 && (
          <p className="aviso" role="note">
            <strong>Resultado provisorio.</strong> Todavía hay{' '}
            {resultado.propuestas_pendientes_mes === 1
              ? '1 propuesta pendiente'
              : `${resultado.propuestas_pendientes_mes} propuestas pendientes`}{' '}
            en la bandeja para {nombreMes(mes)}.{' '}
            <Link className="enlace" href={`/bandeja?libro=${encodeURIComponent(activo.libroId)}&mes=${encodeURIComponent(mes)}`}>
              Ir a la bandeja
            </Link>
          </p>
        )}

        <div className="res-dos-col">
          <section className="tarjeta" aria-labelledby="titulo-estado-resultados">
            <h2 id="titulo-estado-resultados">Estado de resultados ({nombreMes(mes)})</h2>

            <div className="tabla-scroll">
              <table className="tabla-fudo" aria-label="Ingresos del mes">
                <thead>
                  <tr>
                    <th>Ventas e ingresos</th>
                    <th className="tabla-num">{nombreMes(mes)}</th>
                  </tr>
                </thead>
                <tbody>
                  {resultado.ingresos.length === 0 ? (
                    <tr>
                      <td className="ayuda">Sin ingresos registrados en este mes.</td>
                      <td className="tabla-num monto">{formatearCentavos(0n, { moneda })}</td>
                    </tr>
                  ) : (
                    resultado.ingresos.map((linea) => {
                      const val = BigInt(linea.importe_centavos);
                      return (
                        <tr key={linea.cuenta_id}>
                          <td>
                            <Link
                              className="enlace"
                              href={`/mayor?${new URLSearchParams({ libro: activo.libroId, cuenta: linea.cuenta_id, mes })}`}
                            >
                              <span className="cuenta-codigo">{linea.codigo}</span> {linea.nombre}
                            </Link>
                          </td>
                          <td className={`tabla-num monto${val < 0n ? ' bandeja-egreso' : ''}`}>
                            {formatearCentavos(val, { moneda, conSigno: true })}
                          </td>
                        </tr>
                      );
                    })
                  )}
                  <tr className="mov-fila-total">
                    <td>Total de ingresos</td>
                    <td className={`tabla-num monto${totalIngresos < 0n ? ' bandeja-egreso' : ''}`}>
                      {formatearCentavos(totalIngresos, { moneda, conSigno: true })}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="tabla-scroll res-seccion">
              <table className="tabla-fudo" aria-label="Gastos y egresos del mes">
                <thead>
                  <tr>
                    <th>Gastos y egresos</th>
                    <th className="tabla-num">{nombreMes(mes)}</th>
                  </tr>
                </thead>
                <tbody>
                  {resultado.egresos.length === 0 ? (
                    <tr>
                      <td className="ayuda">Sin gastos registrados en este mes.</td>
                      <td className="tabla-num monto">{formatearCentavos(0n, { moneda })}</td>
                    </tr>
                  ) : (
                    resultado.egresos.map((linea) => {
                      const val = -BigInt(linea.importe_centavos);
                      return (
                        <tr key={linea.cuenta_id}>
                          <td>
                            <Link
                              className="enlace"
                              href={`/mayor?${new URLSearchParams({ libro: activo.libroId, cuenta: linea.cuenta_id, mes })}`}
                            >
                              <span className="cuenta-codigo">{linea.codigo}</span> {linea.nombre}
                            </Link>
                          </td>
                          <td className={`tabla-num monto${val < 0n ? ' bandeja-egreso' : ''}`}>
                            {formatearCentavos(val, { moneda, conSigno: true })}
                          </td>
                        </tr>
                      );
                    })
                  )}
                  <tr className="mov-fila-total">
                    <td>Total de egresos</td>
                    <td className={`tabla-num monto${totalEgresos > 0n ? ' bandeja-egreso' : ''}`}>
                      {totalEgresos === 0n ? formatearCentavos(0n, { moneda }) : formatearCentavos(-totalEgresos, { moneda })}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="res-neto">
              <span>Resultado de {nombreMes(mes)}</span>
              <strong className={`monto${neto < 0n ? ' bandeja-egreso' : ''}`}>
                {formatearCentavos(neto, { moneda, conSigno: true })}
              </strong>
            </div>
          </section>

          <aside className="res-lateral">
            <section className="bloque-tinta res-propinas" aria-labelledby="titulo-propinas">
              <p className="etiqueta">/ Propinas cobradas :</p>
              <h2 id="titulo-propinas" className="mov-kpi monto">{formatearCentavos(propinasCobradas, { moneda })}</h2>
              <p className="ayuda ayuda--tinta">
                Van a Propinas a distribuir (pasivo). No son venta: no suman a ingresos ni al resultado del mes.
              </p>
              <dl className="res-propinas-detalle">
                <div>
                  <dt>Cobradas en el mes</dt>
                  <dd className="monto">{formatearCentavos(propinasCobradas, { moneda, conSigno: true })}</dd>
                </div>
                <div>
                  <dt>Repartidas en el mes</dt>
                  <dd className="monto">
                    {propinasRepartidas > 0n ? formatearCentavos(-propinasRepartidas, { moneda }) : formatearCentavos(0n, { moneda })}
                  </dd>
                </div>
                <div>
                  <dt>Neto del mes en propinas</dt>
                  <dd className="monto">{formatearCentavos(propinasSaldo, { moneda })}</dd>
                </div>
              </dl>
            </section>
          </aside>
        </div>
      </VistaDeSesion>
    </Disposicion>
  );
}

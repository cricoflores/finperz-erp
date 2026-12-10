import { consultarMayor, ErrorOperacion, listarCuentas } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { Disposicion } from '../disposicion';
import { esMesValido, formatearCentavos, mesArgentinoActual, nombreMes } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { listarLibrosVisibles } from '../libro-actual';
import { enArgentino } from '../tablero';
import { elegirMayor } from './acciones';

const etiquetasTipoCuenta: Record<string, string> = {
  activo: 'Activo',
  pasivo: 'Pasivo',
  patrimonio: 'Patrimonio neto',
  ingreso: 'Ingreso',
  egreso: 'Egreso',
};

function saldoSegunNaturaleza(centavos: string | bigint, naturaleza: string): bigint {
  const valor = typeof centavos === 'bigint' ? centavos : BigInt(centavos);
  return naturaleza === 'acreedora' ? -valor : valor;
}

export default async function PaginaMayor({
  searchParams,
}: {
  searchParams: Promise<{ libro?: string; cuenta?: string; mes?: string }>;
}) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const query = await searchParams;
  const libros = await listarLibrosVisibles(persona);
  const activo = query.libro ? libros.find((l) => l.libroId === query.libro) : libros[0];
  if (!activo) redirect('/');

  const cuentasLibro = await listarCuentas(persona, activo.libroId);
  const cuentasImputables = cuentasLibro.filter((c) => c.imputable);
  const mes = esMesValido(query.mes) ? query.mes : mesArgentinoActual();

  const cuentaPorDefecto = cuentasImputables.find((c) => c.tipo === 'activo') ?? cuentasImputables[0];
  const cuentaElegidaId = query.cuenta && cuentasLibro.some((c) => c.id === query.cuenta)
    ? query.cuenta
    : cuentaPorDefecto?.id;

  let mayor: Awaited<ReturnType<typeof consultarMayor>> | null = null;
  let errorMayor: string | null = null;
  if (cuentaElegidaId) {
    try {
      mayor = await consultarMayor(persona, activo.libroId, cuentaElegidaId, mes);
    } catch (error) {
      if (error instanceof ErrorOperacion) {
        errorMayor = error.message;
      } else {
        throw error;
      }
    }
  }

  const esBaseRenombrada = mayor !== null
    && mayor.cuenta.es_base
    && mayor.cuenta.nombre_original !== null
    && mayor.cuenta.nombre_original !== mayor.cuenta.nombre;
  const moneda = mayor?.cuenta.moneda ?? activo.monedaBase;
  const saldoInicialVisible = mayor ? saldoSegunNaturaleza(mayor.saldo_inicial_centavos, mayor.cuenta.naturaleza) : 0n;
  const saldoFinalVisible = mayor ? saldoSegunNaturaleza(mayor.saldo_final_centavos, mayor.cuenta.naturaleza) : 0n;

  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <nav aria-label="Menú del negocio" className="acciones bandeja-menu">
          <Link className="boton boton--secundario" href={`/?sujeto=${encodeURIComponent(activo.sujetoId)}`}>Inicio</Link>
          <Link className="boton boton--secundario" href={`/movimientos?libro=${encodeURIComponent(activo.libroId)}`}>Movimientos</Link>
          <Link className="boton boton--secundario" href={`/mayor?libro=${encodeURIComponent(activo.libroId)}&mes=${encodeURIComponent(mes)}`} aria-current="page">Mayor</Link>
          <Link className="boton boton--secundario" href={`/resultado?libro=${encodeURIComponent(activo.libroId)}&mes=${encodeURIComponent(mes)}`}>Resultado</Link>
          <Link className="boton boton--secundario" href={`/bandeja?libro=${encodeURIComponent(activo.libroId)}`}>Bandeja</Link>
        </nav>

        <p className="etiqueta">/ Mayor de una cuenta · {activo.negocio} :</p>
        <h1 className="titulo">
          {mayor ? `${mayor.cuenta.nombre}, ${nombreMes(mes)}` : 'Mayor de cuenta'}
        </h1>
        <p className="ayuda">
          Lo que entró y lo que salió de la cuenta, con el saldo acumulado al cierre de cada día.
        </p>

        <section className="tarjeta mov-bloque" aria-labelledby="selector-mayor">
          <h2 id="selector-mayor">Elegir cuenta y mes</h2>
          <form action={elegirMayor} className="mov-filtros">
            <input type="hidden" name="libro" value={activo.libroId} />
            <div className="campo">
              <label htmlFor="mayor-cuenta">Cuenta</label>
              <select id="mayor-cuenta" name="cuenta" defaultValue={cuentaElegidaId ?? ''}>
                {cuentasImputables.map((c) => (
                  <option key={c.id} value={c.id}>{c.codigo} {c.nombre}</option>
                ))}
              </select>
            </div>
            <div className="campo">
              <label htmlFor="mayor-mes">Mes</label>
              <input id="mayor-mes" name="mes" type="month" defaultValue={mes} required />
            </div>
            <div className="mov-filtros-acciones">
              <button type="submit" className="boton boton--secundario">Ver mayor</button>
            </div>
          </form>
          {errorMayor && <p className="aviso aviso--alerta" role="alert">{errorMayor}</p>}
        </section>

        {mayor && (
          <>
            <section className="tarjeta mov-bloque" aria-labelledby="detalle-cuenta">
              <p className="etiqueta">/ Detalle de cuenta · {mayor.cuenta.codigo} :</p>
              <h2 id="detalle-cuenta">{mayor.cuenta.nombre}</h2>
              <dl className="resumen">
                <div>
                  <dt>Código</dt>
                  <dd className="cuenta-codigo">{mayor.cuenta.codigo}</dd>
                </div>
                <div>
                  <dt>Nombre actual</dt>
                  <dd>{mayor.cuenta.nombre}</dd>
                </div>
                {esBaseRenombrada && (
                  <div>
                    <dt>Nombre original</dt>
                    <dd>{mayor.cuenta.nombre_original}</dd>
                  </div>
                )}
                <div>
                  <dt>Tipo y moneda</dt>
                  <dd>{etiquetasTipoCuenta[mayor.cuenta.tipo] ?? mayor.cuenta.tipo} · {mayor.cuenta.moneda} · {mayor.cuenta.activa ? 'Activa' : 'Inactiva'}</dd>
                </div>
              </dl>
            </section>

            <section className="mov-kpis" aria-label="Resumen del mes">
              <div className="tarjeta">
                <p className="etiqueta">/ Saldo anterior :</p>
                <p className={`mov-kpi monto${saldoInicialVisible < 0n ? ' bandeja-egreso' : ''}`}>
                  {formatearCentavos(saldoInicialVisible, { moneda })}
                </p>
              </div>
              <div className="tarjeta">
                <p className="etiqueta">/ Entradas (debe) :</p>
                <p className="mov-kpi monto">
                  {formatearCentavos(mayor.debe_mes_centavos, { moneda, conSigno: true })}
                </p>
              </div>
              <div className="tarjeta">
                <p className="etiqueta">/ Salidas (haber) :</p>
                <p className="mov-kpi monto bandeja-egreso">
                  {BigInt(mayor.haber_mes_centavos) > 0n
                    ? formatearCentavos(-BigInt(mayor.haber_mes_centavos), { moneda })
                    : formatearCentavos(0n, { moneda })}
                </p>
              </div>
              <div className="tarjeta">
                <p className="etiqueta">/ Saldo al cierre :</p>
                <p className={`mov-kpi monto${saldoFinalVisible < 0n ? ' bandeja-egreso' : ''}`}>
                  {formatearCentavos(saldoFinalVisible, { moneda })}
                </p>
              </div>
            </section>

            <section className="tarjeta mov-bloque" aria-labelledby="titulo-mayor-dias">
              <h2 id="titulo-mayor-dias">Saldo por día ({nombreMes(mes)})</h2>
              {mayor.dias.length === 0 ? (
                <p className="ayuda">
                  Esta cuenta no tiene movimientos en {nombreMes(mes)}. Saldo arrastrado:{' '}
                  <strong className={`monto${saldoInicialVisible < 0n ? ' bandeja-egreso' : ''}`}>
                    {formatearCentavos(saldoInicialVisible, { moneda })}
                  </strong>.
                </p>
              ) : (
                <div className="tabla-scroll">
                  <table className="tabla-fudo" aria-label="Mayor por día">
                    <thead>
                      <tr>
                        <th>Día y detalle</th>
                        <th className="tabla-num">Entradas (debe)</th>
                        <th className="tabla-num">Salidas (haber)</th>
                        <th className="tabla-num">Saldo del día</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Saldo anterior</td>
                        <td className="tabla-num monto" />
                        <td className="tabla-num monto" />
                        <td className={`tabla-num monto${saldoInicialVisible < 0n ? ' bandeja-egreso' : ''}`}>
                          {formatearCentavos(saldoInicialVisible, { moneda })}
                        </td>
                      </tr>
                      {mayor.dias.map((dia) => {
                        const saldoDiaVisible = saldoSegunNaturaleza(dia.saldo_centavos, mayor.cuenta.naturaleza);
                        return (
                          <tr key={dia.fecha}>
                            <td>
                              <div className="mov-dia-fecha">{enArgentino(dia.fecha)}</div>
                              <ul className="mov-dia-detalle">
                                {dia.movimientos.map((m, idx) => (
                                  <li key={`${m.asiento_id}-${idx}`}>
                                    <Link
                                      className="enlace"
                                      href={`/movimientos?${new URLSearchParams({ libro: activo.libroId, asiento: m.asiento_id })}`}
                                    >
                                      #{m.numero}
                                    </Link>{' '}
                                    {m.motivo}
                                  </li>
                                ))}
                              </ul>
                            </td>
                            <td className="tabla-num monto">
                              {BigInt(dia.debe_centavos) > 0n ? formatearCentavos(dia.debe_centavos, { moneda, conSigno: true }) : ''}
                            </td>
                            <td className="tabla-num monto bandeja-egreso">
                              {BigInt(dia.haber_centavos) > 0n ? formatearCentavos(-BigInt(dia.haber_centavos), { moneda }) : ''}
                            </td>
                            <td className={`tabla-num monto${saldoDiaVisible < 0n ? ' bandeja-egreso' : ''}`}>
                              {formatearCentavos(saldoDiaVisible, { moneda })}
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="mov-fila-total">
                        <td>Total {nombreMes(mes)}</td>
                        <td className="tabla-num monto">{formatearCentavos(mayor.debe_mes_centavos, { moneda, conSigno: true })}</td>
                        <td className="tabla-num monto bandeja-egreso">
                          {BigInt(mayor.haber_mes_centavos) > 0n
                            ? formatearCentavos(-BigInt(mayor.haber_mes_centavos), { moneda })
                            : formatearCentavos(0n, { moneda })}
                        </td>
                        <td className={`tabla-num monto${saldoFinalVisible < 0n ? ' bandeja-egreso' : ''}`}>
                          {formatearCentavos(saldoFinalVisible, { moneda })}
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </VistaDeSesion>
    </Disposicion>
  );
}

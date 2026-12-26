import { consultarMayor, ErrorOperacion, listarCuentas, type MovimientoMayor } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { formatearTasa } from '../empezar/primer-dia/dinero';
import { esMesValido, formatearCentavos, mesArgentinoActual, nombreMes } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { listarLibrosVisibles } from '../libro-actual';
import { enArgentino } from '../tablero';
import { elegirMayor } from './acciones';
import { presentarSaldoMayor } from './saldo';

const etiquetasTipoCuenta: Record<string, string> = {
  activo: 'Activo',
  pasivo: 'Pasivo',
  patrimonio: 'Patrimonio neto',
  ingreso: 'Ingreso',
  egreso: 'Egreso',
};

function MontoMayor({ centavos, pesos, moneda, mostrarPesos, leyenda, leyendaPesos }: {
  centavos: string | bigint; pesos?: string | bigint; moneda: string; mostrarPesos: boolean;
  leyenda?: string | null; leyendaPesos?: string | null;
}) {
  const principal = <>{formatearCentavos(centavos, { moneda })}{leyenda && <> <span className="mayor-saldo-leyenda">{leyenda}</span></>}</>;
  if (!mostrarPesos || pesos === undefined) return principal;
  return (
    <span className="mayor-monto-doble">
      <span className="mayor-monto-principal">{principal}</span>
      <span className="mayor-monto-pesos">
        {formatearCentavos(pesos)}
        {leyendaPesos && <> <span className="mayor-saldo-leyenda">{leyendaPesos}</span></>}
      </span>
    </span>
  );
}

function SaldoMayor({ centavos, pesos, naturaleza, moneda, mostrarPesos = false }: {
  centavos: string; pesos?: string; naturaleza: string; moneda: string; mostrarPesos?: boolean;
}) {
  const saldo = presentarSaldoMayor(centavos, naturaleza);
  const saldoPesos = pesos !== undefined ? presentarSaldoMayor(pesos, naturaleza) : null;
  return (
    <MontoMayor centavos={saldo.centavos} pesos={saldoPesos?.centavos} moneda={moneda}
      mostrarPesos={mostrarPesos && !!saldoPesos} leyenda={saldo.leyenda} leyendaPesos={saldoPesos?.leyenda} />
  );
}

function MontoDoble({ centavos, pesos, moneda, mostrarPesos }: {
  centavos: string; pesos: string; moneda: string; mostrarPesos: boolean;
}) {
  if (BigInt(centavos) === 0n) return null;
  return <MontoMayor centavos={centavos} pesos={pesos} moneda={moneda} mostrarPesos={mostrarPesos} />;
}

function DetalleCotizacion({ mov, monedaBase }: { mov: MovimientoMayor; monedaBase: string }) {
  if (mov.moneda === monedaBase || !mov.importe_original_centavos) return null;
  const esDebe = BigInt(mov.debe_centavos) > 0n;
  return (
    <span className="mayor-detalle-cotizacion">
      {' · '}<span className="mayor-dato-numero">{formatearCentavos(mov.importe_original_centavos, { moneda: mov.moneda })}</span>
      {mov.cotizacion_millonesimas && <> · cotización <span className="mayor-dato-numero">$ {formatearTasa(mov.cotizacion_millonesimas)}</span></>}
      {' · '}equivalente{' '}
      <span className="mayor-dato-numero">{formatearCentavos(esDebe ? mov.debe_pesos_centavos : mov.haber_pesos_centavos)}</span>
    </span>
  );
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
  const mostrarPesos = !!mayor && mayor.cuenta.moneda !== activo.monedaBase;

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes} mes={mes}>
      <VistaDeSesion>
        <p className="etiqueta">/ Mayor de una cuenta · {activo.negocio} :</p>
        <h1 className="titulo">
          {mayor ? `${mayor.cuenta.nombre}, ${nombreMes(mes)}` : 'Mayor de cuenta'}
        </h1>
        <p className="ayuda">
          Los movimientos al debe y al haber de la cuenta, con el saldo al cierre de cada día.
        </p>

        <section className="tarjeta mov-bloque" aria-labelledby="selector-mayor">
          <h2 id="selector-mayor">Elegir cuenta y mes</h2>
          <form action={elegirMayor} className="mov-filtros">
            <input type="hidden" name="libro" value={activo.libroId} />
            <div className="campo">
              <label htmlFor="mayor-cuenta">Cuenta</label>
              <select id="mayor-cuenta" name="cuenta" defaultValue={cuentaElegidaId ?? ''}>
                {cuentasImputables.map((c) => (
                  <option key={c.id} value={c.id}>{c.moneda ?? activo.monedaBase} · {c.codigo} {c.nombre}</option>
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
                <p className="mov-kpi monto">
                  <SaldoMayor centavos={mayor.saldo_inicial_centavos} pesos={mayor.saldo_inicial_pesos_centavos}
                    naturaleza={mayor.cuenta.naturaleza} moneda={moneda} mostrarPesos={mostrarPesos} />
                </p>
              </div>
              <div className="tarjeta">
                <p className="etiqueta">/ Debe :</p>
                <p className="mov-kpi monto">
                  <MontoMayor centavos={mayor.debe_mes_centavos} pesos={mayor.debe_mes_pesos_centavos}
                    moneda={moneda} mostrarPesos={mostrarPesos} />
                </p>
              </div>
              <div className="tarjeta">
                <p className="etiqueta">/ Haber :</p>
                <p className="mov-kpi monto">
                  <MontoMayor centavos={mayor.haber_mes_centavos} pesos={mayor.haber_mes_pesos_centavos}
                    moneda={moneda} mostrarPesos={mostrarPesos} />
                </p>
              </div>
              <div className="tarjeta">
                <p className="etiqueta">/ Saldo al cierre :</p>
                <p className="mov-kpi monto">
                  <SaldoMayor centavos={mayor.saldo_final_centavos} pesos={mayor.saldo_final_pesos_centavos}
                    naturaleza={mayor.cuenta.naturaleza} moneda={moneda} mostrarPesos={mostrarPesos} />
                </p>
              </div>
            </section>

            <section className="tarjeta mov-bloque" aria-labelledby="titulo-mayor-dias">
              <h2 id="titulo-mayor-dias">Saldo por día ({nombreMes(mes)})</h2>
              {mayor.dias.length === 0 ? (
                <p className="ayuda">
                  Esta cuenta no tiene movimientos en {nombreMes(mes)}. Saldo arrastrado:{' '}
                  <strong className="monto">
                    <SaldoMayor centavos={mayor.saldo_inicial_centavos} pesos={mayor.saldo_inicial_pesos_centavos}
                      naturaleza={mayor.cuenta.naturaleza} moneda={moneda} mostrarPesos={mostrarPesos} />
                  </strong>.
                </p>
              ) : (
                <div className="tabla-scroll">
                  <table className="tabla-fudo mayor-tabla" aria-label="Mayor por día">
                    <thead>
                      <tr>
                        <th>Día y detalle</th>
                        <th className="tabla-num">Debe</th>
                        <th className="tabla-num">Haber</th>
                        <th className="tabla-num">Saldo del día</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Saldo anterior</td>
                        <td className="tabla-num monto" />
                        <td className="tabla-num monto" />
                        <td className="tabla-num monto">
                          <SaldoMayor centavos={mayor.saldo_inicial_centavos} pesos={mayor.saldo_inicial_pesos_centavos}
                            naturaleza={mayor.cuenta.naturaleza} moneda={moneda} mostrarPesos={mostrarPesos} />
                        </td>
                      </tr>
                      {mayor.dias.map((dia) => {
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
                                    {m.persona_nombre && <> · <strong>{m.persona_nombre}</strong></>}
                                    <DetalleCotizacion mov={m} monedaBase={activo.monedaBase} />
                                  </li>
                                ))}
                              </ul>
                            </td>
                            <td className="tabla-num monto">
                              <MontoDoble centavos={dia.debe_centavos} pesos={dia.debe_pesos_centavos} moneda={moneda} mostrarPesos={mostrarPesos} />
                            </td>
                            <td className="tabla-num monto">
                              <MontoDoble centavos={dia.haber_centavos} pesos={dia.haber_pesos_centavos} moneda={moneda} mostrarPesos={mostrarPesos} />
                            </td>
                            <td className="tabla-num monto">
                              <SaldoMayor centavos={dia.saldo_centavos} pesos={dia.saldo_pesos_centavos}
                                naturaleza={mayor.cuenta.naturaleza} moneda={moneda} mostrarPesos={mostrarPesos} />
                            </td>
                          </tr>
                        );
                      })}
                      <tr className="mov-fila-total">
                        <td>Total {nombreMes(mes)}</td>
                        <td className="tabla-num monto">
                          <MontoMayor centavos={mayor.debe_mes_centavos} pesos={mayor.debe_mes_pesos_centavos}
                            moneda={moneda} mostrarPesos={mostrarPesos} />
                        </td>
                        <td className="tabla-num monto">
                          <MontoMayor centavos={mayor.haber_mes_centavos} pesos={mayor.haber_mes_pesos_centavos}
                            moneda={moneda} mostrarPesos={mostrarPesos} />
                        </td>
                        <td className="tabla-num monto">
                          <SaldoMayor centavos={mayor.saldo_final_centavos} pesos={mayor.saldo_final_pesos_centavos}
                            naturaleza={mayor.cuenta.naturaleza} moneda={moneda} mostrarPesos={mostrarPesos} />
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
    </DisposicionLibro>
  );
}

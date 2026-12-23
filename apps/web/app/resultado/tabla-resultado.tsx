'use client';

import Link from 'next/link';
import { Fragment, useState } from 'react';

import { formatearCentavos } from '../formato-dinero';
import { Flecha } from './flecha';
import type { CeldaVista, ColumnaVista, CuentaVista, FilaVista } from './modelo';

type Datos = { libro: string; moneda: string; filtrado: boolean; columnas: ColumnaVista[]; filas: FilaVista[] };
type Parte = 'propio' | 'comun' | 'total';

export function TablaResultado({ libro, moneda, filtrado, columnas, filas }: Datos) {
  const [abiertas, setAbiertas] = useState<ReadonlySet<string>>(new Set());
  const [elegida, setElegida] = useState(0);
  const alternar = (id: string) => setAbiertas((antes) => {
    const ahora = new Set(antes);
    if (!ahora.delete(id)) ahora.add(id);
    return ahora;
  });

  const varios = columnas.length > 1;
  const abierta = filtrado && !varios;
  const importe = (centavos: string) => {
    const valor = BigInt(centavos);
    return <span className={valor < 0n ? 'er-negativo' : valor === 0n ? 'er-cero' : undefined}>{formatearCentavos(valor, { moneda, conSigno: true })}</span>;
  };
  const mayor = (cuenta: CuentaVista, mes: string) => `/mayor?${new URLSearchParams({ libro, cuenta: cuenta.id, mes })}`;
  const nombreCuenta = (cuenta: CuentaVista) => <><span className="cuenta-codigo">{cuenta.codigo}</span> {cuenta.nombre}</>;

  const celdas = (lista: CeldaVista[], parte: Parte = 'total', cuenta?: CuentaVista) => lista.map((celda, i) => {
    const { mes, titulo } = columnas[i];
    const acum = mes === null ? ' er-acum' : '';
    return (
      <Fragment key={titulo}>
        {abierta && <td className="monto">{importe(celda.propio)}</td>}
        {abierta && <td className="monto">{importe(celda.comun)}</td>}
        <td className={`monto${acum}`}>
          {cuenta && varios && mes && celda.total !== '0'
            ? <Link href={mayor(cuenta, mes)} aria-label={`Mayor de ${cuenta.nombre}, ${titulo}: ${formatearCentavos(celda.total, { moneda, conSigno: true })}`}>{importe(celda.total)}</Link>
            : importe(celda[parte])}
        </td>
        <td className={`monto er-porc${acum}`}>{parte === 'total' ? celda.porcentaje : ''}</td>
      </Fragment>
    );
  });

  const col = columnas[elegida];
  return (
    <>
      <div className="er-marco" tabIndex={0} role="region" aria-label="Estado de resultados, tabla">
        <table className={`er-tabla${abierta ? ' er-tabla--abierta' : ''}`} aria-label="Estado de resultados">
          <thead>
            <tr>
              <th scope="col">En pesos</th>
              {columnas.map(({ titulo, mes }) => (
                <Fragment key={titulo}>
                  {abierta && <><th scope="col">Propio</th><th scope="col">Parte de lo común</th></>}
                  <th scope="col" className={mes === null ? 'er-acum' : undefined}>{titulo}</th>
                  <th scope="col" className={`er-porc${mes === null ? ' er-acum' : ''}`}>%</th>
                </Fragment>
              ))}
            </tr>
          </thead>
          <tbody>
            {filas.map((fila) => {
              const abre = fila.cuentas.length > 0;
              const vista = abre && abiertas.has(fila.id);
              return (
                <Fragment key={fila.id}>
                  {fila.seccion && <tr className="er-seccion"><th scope="colgroup" colSpan={1 + columnas.length * 2 + (abierta ? 2 : 0)}><span>{fila.seccion}</span></th></tr>}
                  <tr data-fila={fila.id} className={fila.letra ? `er-sub${fila.letra === 'F' ? ' er-final' : ''}` : fila.informativa ? 'er-info' : undefined}>
                    <th scope="row">
                      {fila.letra ? <><span className="er-letra">{fila.letra}</span> {fila.nombre}{fila.ayuda && <small>{fila.ayuda}</small>}</>
                        : abre ? <button type="button" className="er-abrir" aria-expanded={vista} onClick={() => alternar(fila.id)}><Flecha /><span>{fila.nombre}</span></button>
                          : <span className="er-sin-abrir">{fila.nombre}</span>}
                    </th>
                    {celdas(fila.celdas)}
                  </tr>
                  {vista && filtrado && varios && (['propio', 'comun'] as const).map((parte) => (
                    <tr key={parte} className="er-detalle"><th scope="row">{parte === 'propio' ? 'Propio' : 'Parte de lo común'}</th>{celdas(fila.celdas, parte)}</tr>
                  ))}
                  {vista && fila.cuentas.map((cuenta) => (
                    <tr key={cuenta.id} className="er-detalle">
                      <th scope="row">{varios ? nombreCuenta(cuenta) : <Link href={mayor(cuenta, columnas[0].mes!)}>{nombreCuenta(cuenta)}</Link>}</th>
                      {celdas(cuenta.celdas, 'total', cuenta)}
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="er-telefono">
        {varios && (
          <div className="er-meses" role="group" aria-label="Mes a la vista">
            {columnas.map(({ titulo, corto }, i) => (
              <button key={titulo} type="button" aria-pressed={i === elegida} aria-label={titulo} onClick={() => setElegida(i)}>{corto}</button>
            ))}
          </div>
        )}
        <p className="er-mes-visto"><strong>{col.titulo}</strong><span>{varios ? 'Tocá un renglón para verlo mes a mes' : 'En pesos y % de ingresos netos'}</span></p>
        <ul>
          {filas.map((fila) => {
            const celda = fila.celdas[elegida];
            const cuentas = fila.cuentas.filter((c) => c.celdas[elegida].total !== '0');
            const abre = !fila.informativa && (varios || cuentas.length > 0);
            const vista = abre && abiertas.has(fila.id);
            const frente = (
              <>
                <span className="er-izq">
                  <span>{fila.letra && <span className="er-letra">{fila.letra}</span>} {fila.nombre}</span>
                  {fila.ayuda && <small>{fila.ayuda}</small>}
                  {filtrado && celda.comun !== '0' && (
                    <small>Propio {formatearCentavos(celda.propio, { moneda, conSigno: true })}<br />Común {formatearCentavos(celda.comun, { moneda, conSigno: true })}</small>
                  )}
                </span>
                <span className="er-der"><span className="monto">{importe(celda.total)}</span><span className="monto er-porc">{celda.porcentaje}</span></span>
              </>
            );
            return (
              <Fragment key={fila.id}>
                {fila.seccion && <li className="er-tel-seccion"><h3>{fila.seccion}</h3></li>}
                <li data-tel={fila.id} className={`er-tel-fila${fila.letra ? ' er-tel-sub' : ''}${fila.letra === 'F' ? ' er-final' : ''}${fila.informativa ? ' er-tel-info' : ''}`}>
                  {abre ? <button type="button" className="er-tel-abrir" aria-expanded={vista} onClick={() => alternar(fila.id)}>{frente}<Flecha /></button>
                    : <div className="er-tel-abrir">{frente}</div>}
                  {vista && (
                    <div className="er-tel-detalle">
                      {cuentas.length > 0 && <p className="etiqueta">Cuentas, {col.titulo}</p>}
                      {cuentas.length > 0 && <ul>{cuentas.map((c) => (
                        <li key={c.id}>
                          {col.mes ? <Link href={mayor(c, col.mes)}>{nombreCuenta(c)}</Link> : <span>{nombreCuenta(c)}</span>}
                          <span className="monto">{importe(c.celdas[elegida].total)}</span><span className="monto er-porc">{c.celdas[elegida].porcentaje}</span>
                        </li>
                      ))}</ul>}
                      {varios && <p className="etiqueta">Mes a mes</p>}
                      {varios && <ul>{columnas.map(({ titulo }, i) => (
                        <li key={titulo}><span className="er-mayuscula">{titulo}</span><span className="monto">{importe(fila.celdas[i].total)}</span><span className="monto er-porc">{fila.celdas[i].porcentaje}</span></li>
                      ))}</ul>}
                    </div>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ul>
      </div>
    </>
  );
}

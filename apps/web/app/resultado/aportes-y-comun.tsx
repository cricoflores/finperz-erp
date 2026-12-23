import { margenDecimas, type EstadoResultados } from '@finperz/motor';
import Link from 'next/link';
import { Fragment } from 'react';

import { formatearCentavos, nombreMes } from '../formato-dinero';
import { decimasEnTexto, ultimoDia } from './modelo';

const absoluto = (valor: string) => (BigInt(valor) < 0n ? -BigInt(valor) : BigInt(valor));

function Monto({ centavos, moneda, conSigno = true }: { centavos: string | bigint; moneda: string; conSigno?: boolean }) {
  const valor = BigInt(centavos);
  return <span className={`monto${valor < 0n ? ' er-negativo' : valor === 0n ? ' er-cero' : ''}`}>{formatearCentavos(valor, { moneda, conSigno })}</span>;
}

function nombres(estado: EstadoResultados) {
  const suc = (id: string | null) => (id === null ? 'Sin sucursal' : estado.sucursales.find((s) => s.id === id)?.nombre ?? id);
  const turno = (id: string | null) => (id === null ? 'Sin turno' : estado.turnos.find((t) => t.id === id)?.nombre ?? id);
  return { suc, turno };
}

function enlace(estado: EstadoResultados, sucursalId: string | null, turnoId: string | null) {
  const params = new URLSearchParams({
    libro: estado.libro_id,
    desde: estado.meses[0].mes,
    hasta: estado.meses[estado.meses.length - 1].mes,
  });
  if (sucursalId) params.set('sucursal', sucursalId);
  if (turnoId) params.set('turno', turnoId);
  return `/resultado?${params.toString()}`;
}

type ValorProps = {
  estado: EstadoResultados; valor: string; sucursalId: string | null; turnoId: string | null; etiqueta: string;
  filtro: { sucursal: string | null; turno: string | null }; plano?: boolean;
};
function Valor({ estado, valor, sucursalId, turnoId, etiqueta, filtro, plano }: ValorProps) {
  const monto = <Monto centavos={valor} moneda={estado.moneda} />;
  if (plano) return <span className="er-celda-plana">{monto}</span>;
  const actual = (filtro.sucursal !== null || filtro.turno !== null)
    && filtro.sucursal === sucursalId && filtro.turno === turnoId;
  return (
    <Link className="er-celda" href={enlace(estado, sucursalId, turnoId)} aria-current={actual ? 'true' : undefined}
      aria-label={`Ver ${etiqueta}: ${formatearCentavos(BigInt(valor), { moneda: estado.moneda, conSigno: true })}`}>
      {monto}
    </Link>
  );
}

export function AportesUtilidad({ estado }: { estado: EstadoResultados }) {
  const { aportes } = estado;
  const filasDim = aportes.filas;
  const colsDim = aportes.columnas;
  if (filasDim.length < 2 && colsDim.length < 2) return null;
  const sinRepartir = BigInt(aportes.sin_repartir_centavos);
  const { suc: nomSuc, turno: nomTurno } = nombres(estado);
  const filtro = { sucursal: estado.filtros.sucursal_id ?? null, turno: estado.filtros.turno_id ?? null };
  const total = BigInt(aportes.total_centavos) + sinRepartir;
  const dosDim = filasDim.length >= 2 && colsDim.length >= 2;
  const porTurno = !dosDim && colsDim.length >= 2;
  const meses = estado.meses.map((m) => m.mes);
  const periodo = meses.length > 1
    ? `Acumulado ${nombreMes(meses[0]).slice(0, 3)} a ${nombreMes(meses[meses.length - 1]).slice(0, 3)}`
    : nombreMes(meses[0]);

  const columnas = colsDim.map((c) => {
    const key = c.turno_id ?? 'sin_turno';
    return { key, label: nomTurno(c.turno_id), param: key, turnoId: c.turno_id, total: c.total_centavos };
  });
  const filas2D = filasDim.map((f) => ({
    key: f.sucursal_id ?? 'sin_sucursal', label: nomSuc(f.sucursal_id), sucursalId: f.sucursal_id,
    plano: f.sucursal_id === null, total: f.total_centavos,
    celdas: columnas.map((c) => f.celdas.find((x) => x.turno_id === c.turnoId)?.importe_centavos ?? '0'),
  }));
  const filas1D = porTurno
    ? columnas.map((c) => ({
      key: c.key, label: c.label, sucursalId: null, turnoId: c.param, total: c.total, plano: false,
    }))
    : filasDim.map((f) => ({
      key: f.sucursal_id ?? 'sin_sucursal', label: nomSuc(f.sucursal_id), sucursalId: f.sucursal_id,
      turnoId: null, total: f.total_centavos, plano: f.sucursal_id === null,
    }));

  const tabla = (
    <div className="er-matriz-marco" tabIndex={0} role="region" aria-label="Quién aporta a la utilidad neta, tabla">
      <table className="er-matriz">
        <thead>
          <tr>
            <th scope="col">{porTurno ? 'Turno' : 'Sucursal'}</th>
            {dosDim && columnas.map((c) => <th key={c.key} scope="col" className="num">{c.label}</th>)}
            <th scope="col" className="num">Total</th>
          </tr>
        </thead>
        <tbody>
          {dosDim ? filas2D.map((f) => (
            <tr key={f.key}>
              <th scope="row">{f.label}</th>
              {columnas.map((c, i) => (
                <td key={c.key} className="num">
                  <Valor estado={estado} valor={f.celdas[i]} sucursalId={f.sucursalId} turnoId={c.param}
                    etiqueta={`${f.label}, ${c.label}`} filtro={filtro} plano={f.plano} />
                </td>
              ))}
              <td className="num">
                <Valor estado={estado} valor={f.total} sucursalId={f.sucursalId} turnoId={null}
                  etiqueta={`${f.label}, Total`} filtro={filtro} plano={f.plano} />
              </td>
            </tr>
          )) : filas1D.map((f) => (
            <tr key={f.key}>
              <th scope="row">{f.label}</th>
              <td className="num">
                <Valor estado={estado} valor={f.total} sucursalId={f.sucursalId} turnoId={f.turnoId}
                  etiqueta={f.label} filtro={filtro} plano={f.plano} />
              </td>
            </tr>
          ))}
          {sinRepartir !== 0n && (
            <tr className="er-sin-repartir">
              <th scope="row">Sin repartir</th>
              {dosDim && columnas.map((c) => <td key={c.key} className="num"><span className="er-celda-plana">—</span></td>)}
              <td className="num"><span className="er-celda-plana"><Monto centavos={sinRepartir} moneda={estado.moneda} /></span></td>
            </tr>
          )}
          <tr className="er-fila-total">
            <th scope="row">Total</th>
            {dosDim && columnas.map((c) => (
              <td key={c.key} className="num">
                <Valor estado={estado} valor={c.total} sucursalId={null} turnoId={c.param} etiqueta={`Total, ${c.label}`} filtro={filtro} />
              </td>
            ))}
            <td className="num">
              <Valor estado={estado} valor={total.toString()} sucursalId={null} turnoId={null}
                etiqueta={dosDim ? 'Total, Total' : 'Total'} filtro={filtro} />
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );

  const sumaTotal = (
    <>
      {sinRepartir !== 0n && (
        <li className="er-sin-repartir"><span>Sin repartir</span><Monto centavos={sinRepartir} moneda={estado.moneda} /></li>
      )}
      <li className="er-fila-total"><span>Total</span>
        <Valor estado={estado} valor={total.toString()} sucursalId={null} turnoId={null}
          etiqueta={dosDim ? 'Total, Total' : 'Total'} filtro={filtro} />
      </li>
    </>
  );
  const telefono = (
    <div className="er-matriz-tel">
      {dosDim ? (
        <>
          {filas2D.map((f) => (
            <Fragment key={f.key}>
              <h3>{f.label}</h3>
              <ul>
                {columnas.map((c, i) => (
                  <li key={c.key}><span>{c.label}</span>
                    <Valor estado={estado} valor={f.celdas[i]} sucursalId={f.sucursalId} turnoId={c.param}
                      etiqueta={`${f.label}, ${c.label}`} filtro={filtro} plano={f.plano} />
                  </li>
                ))}
                <li className="er-fila-total"><span>Total</span>
                  <Valor estado={estado} valor={f.total} sucursalId={f.sucursalId} turnoId={null}
                    etiqueta={`${f.label}, Total`} filtro={filtro} plano={f.plano} />
                </li>
              </ul>
            </Fragment>
          ))}
          <h3>Total de las sucursales</h3>
          <ul>
            {columnas.map((c) => (
              <li key={c.key}><span>{c.label}</span>
                <Valor estado={estado} valor={c.total} sucursalId={null} turnoId={c.param}
                  etiqueta={`Total, ${c.label}`} filtro={filtro} />
              </li>
            ))}
            {sumaTotal}
          </ul>
        </>
      ) : (
        <ul>
          {filas1D.map((f) => (
            <li key={f.key}><span>{f.label}</span>
              <Valor estado={estado} valor={f.total} sucursalId={f.sucursalId} turnoId={f.turnoId}
                etiqueta={f.label} filtro={filtro} plano={f.plano} />
            </li>
          ))}
          {sumaTotal}
        </ul>
      )}
    </div>
  );

  return (
    <section className="tarjeta" aria-labelledby="titulo-aportes">
      <div className="er-tarjeta-cab">
        <h2 id="titulo-aportes">Quién aporta a la utilidad neta</h2>
        <p className="etiqueta">/ {periodo} :</p>
      </div>
      <p className="ayuda">Utilidad neta con extraordinarios. Las sucursales suman el total, y los turnos también. Tocá un importe para filtrar por esa parte.</p>
      {tabla}
      {telefono}
    </section>
  );
}

export function OrigenComun({ estado, ambito }: { estado: EstadoResultados; ambito: string }) {
  const items = (estado.detalle_comun ?? []).filter((x) => BigInt(x.importe_base_centavos) !== 0n);
  if (!ambito || estado.meses.length !== 1 || estado.acumulado || items.length === 0) return null;
  const { suc: nomSuc, turno: nomTurno } = nombres(estado);
  const hayIguales = items.some((x) => x.partes_iguales);
  const todasIguales = items.every((x) => x.partes_iguales);
  const porVentas = 'Cada importe común se reparte según las ventas del mes, ya descontados los descuentos.';
  const texto = todasIguales
    ? 'Donde se reparte no hubo ventas, así que cada importe común se dividió en partes iguales.'
    : hayIguales ? `${porVentas} Donde no hubo ventas, se dividió en partes iguales y queda marcado.` : porVentas;
  const alcance = (x: (typeof items)[number]) => (x.sucursal_id
    ? `Los turnos de ${nomSuc(x.sucursal_id)}`
    : x.turno_id ? `Las sucursales, turno ${nomTurno(x.turno_id)}` : 'Todo el negocio');
  return (
    <section className="tarjeta" aria-labelledby="titulo-comun">
      <h2 id="titulo-comun">De dónde sale la parte de lo común</h2>
      <p className="ayuda">{texto} Esto es lo que le tocó a {ambito}.</p>
      <ul className="er-lista-comun">
        {items.map((x, i) => (
          <li key={`${x.mes}-${x.cuenta_id}-${x.sucursal_id ?? ''}-${x.turno_id ?? ''}-${i}`}>
            <span className="er-comun-que">
              <span>{x.nombre}</span>
              <small>{alcance(x)}{x.partes_iguales ? ' · partes iguales' : ''}</small>
            </span>
            <span className="er-comun-cuenta monto">
              <small>{decimasEnTexto(margenDecimas(absoluto(x.parte_centavos), absoluto(x.importe_base_centavos)))} de {formatearCentavos(BigInt(x.importe_base_centavos), { moneda: estado.moneda, conSigno: true })}</small>
            </span>
            <span className="er-comun-parte"><Monto centavos={x.parte_centavos} moneda={estado.moneda} /></span>
          </li>
        ))}
        <li className="er-fila-total">
          <span>Parte de lo común en la utilidad neta</span><span />
          <span className="er-comun-parte monto" data-suma-comun>
            <Monto centavos={estado.meses[0].subtotales.F.repartido_centavos} moneda={estado.moneda} />
          </span>
        </li>
      </ul>
    </section>
  );
}

export function ComprasComunes({ estado }: { estado: EstadoResultados }) {
  const compras = estado.compras_comunes.filter((c) => c.cantidad > 0);
  if (compras.length === 0) return null;
  return (
    <p className="ayuda" data-compras-comunes>
      Compras comunes a todos los locales:{' '}
      {compras.map((c, i) => {
        const params = new URLSearchParams({
          libro: estado.libro_id, desde: `${c.mes}-01`, hasta: ultimoDia(c.mes), comun_confirmado: 'true',
        });
        return (
          <Fragment key={c.mes}>
            {i > 0 && (i === compras.length - 1 ? ' y ' : ', ')}
            <Link className="enlace" href={`/movimientos?${params.toString()}`}>{c.cantidad} en {nombreMes(c.mes)}</Link>
            {' ('}<Monto centavos={c.importe_neto_centavos} moneda={estado.moneda} conSigno={false} />{')'}
          </Fragment>
        );
      })}.
    </p>
  );
}

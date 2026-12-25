'use client';

import type { ControlesCierreFudo } from '@finperz/motor';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';

import { CamposActivos } from '../campos-activos';
import { formatearCentavos, nombreMes } from '../formato-dinero';
import { confirmarElCierre, dejarListoElCierre, verificarControl } from './acciones';

const controles = [
  ['caja', 'Caja del libro contra Fudo, día por día'],
  ['ventas', 'Ventas del libro contra Fudo, sin propinas'],
  ['bandeja', 'Bandeja de revisión vacía'],
  ['arqueos', 'Arqueos con motivo'],
] as const;

const estadoControl = { ok: 'Completo', advertencia: 'Revisar', esperando: 'Esperando' };
const fechaCorta = (fecha: string) => fecha.split('-').reverse().join('/');

function ExplicacionCaja({ caja, libro, mes, moneda }: {
  caja: ControlesCierreFudo['caja']; libro: string; mes: string; moneda: string;
}) {
  const dia = caja.primer_dia;
  if (!dia) return caja.estado === 'esperando' ? <p>Falta la cuenta de Caja.</p> : null;
  const formatear = (valor: string) => formatearCentavos(valor, { moneda, conSigno: true });

  return (
    <details>
      <summary>Primer día en que se separan: {fechaCorta(dia.fecha)}</summary>
      <p>Libro: {formatear(dia.libro_centavos)} · {dia.con_arqueo ? 'Arqueo' : 'Fudo'}: {formatear(dia.fudo_centavos)} · Diferencia: {formatear(dia.diferencia_centavos)}</p>
      <div className="tabla-scroll" role="region" aria-label="Detalle de la diferencia de caja" tabIndex={0}>
        <table className="tabla-fudo">
          <caption>Renglones del {fechaCorta(dia.fecha)}</caption>
          <thead><tr><th>Origen</th><th>Renglón</th><th className="tabla-num">Importe</th><th>Registro</th></tr></thead>
          <tbody>
            {dia.renglones_fudo.map((renglon, indice) => (
              <tr key={indice}>
                <td>{renglon.archivo}</td><td>Línea {renglon.linea} · {renglon.concepto}</td>
                <td className="tabla-num monto">{formatear(renglon.importe_centavos)}</td>
                <td>{renglon.asiento_id ? 'Registrado' : 'Sin asiento'}</td>
              </tr>
            ))}
            {dia.renglones_libro.map((renglon, indice) => (
              <tr key={indice}>
                <td>Libro · asiento {renglon.numero}</td><td>{renglon.motivo}</td>
                <td className="tabla-num monto">{formatear(renglon.importe_centavos)}</td><td>Registrado</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {caja.cuenta_id && <Link className="enlace" href={`/mayor?${new URLSearchParams({ libro, mes, cuenta: caja.cuenta_id })}`}>Ver el mayor de Caja</Link>}
    </details>
  );
}

type CierreBloqueado = { por: string | null; cuando: string | Date | null };
const horaArgentina = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires',
});

export function ControlesDelMes({ libro, mes, moneda, cerrado, pedidoInicial, puedePreparar, puedeAprobar, factor, mesAnteriorPendiente, faltaStock }: {
  libro: string; mes: string; moneda: string; cerrado: CierreBloqueado | null;
  pedidoInicial?: string; puedePreparar: boolean; puedeAprobar: boolean; factor?: string;
  mesAnteriorPendiente: string | null; faltaStock?: string;
}) {
  const [resultados, setResultados] = useState<Partial<ControlesCierreFudo>>({});
  const [corriendo, setCorriendo] = useState<keyof ControlesCierreFudo | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [pedido, setPedido] = useState(!mesAnteriorPendiente && !faltaStock ? pedidoInicial : undefined);
  const [error, setError] = useState('');
  const [aprobado, setAprobado] = useState(cerrado);
  const mesTexto = nombreMes(mes).split(' ')[0];
  const tituloMes = mesTexto[0].toUpperCase() + mesTexto.slice(1);
  const filtros = new URLSearchParams({ libro, mes });

  async function correrControles() {
    setRevisando(true);
    setResultados({});
    setPedido(undefined);
    setError('');
    let coinciden = true;
    try {
      for (const [control] of controles) {
        setCorriendo(control);
        const respuesta = await verificarControl(libro, mes, control);
        if (!respuesta.ok) {
          setError(respuesta.error);
          return;
        }
        const datos = respuesta.datos;
        setResultados((anteriores) => ({ ...anteriores, [control]: datos }));
        coinciden &&= datos.estado === 'ok';
      }
      setCorriendo(null);
      if (coinciden && puedePreparar && !aprobado && !mesAnteriorPendiente && !faltaStock) {
        const respuesta = await dejarListoElCierre(libro, mes, crypto.randomUUID());
        if (!respuesta.ok) setError(respuesta.error);
        else setPedido(String(respuesta.datos.id));
      }
    } catch {
      setError('No pudimos terminar los controles. Probá de nuevo.');
    } finally {
      setCorriendo(null);
      setRevisando(false);
    }
  }

  async function confirmar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!pedido || !factor) return;
    const formulario = evento.currentTarget;
    setEnviando(true);
    setError('');
    try {
      const codigo = String(new FormData(formulario).get('codigo') ?? '');
      const respuesta = await confirmarElCierre(pedido, crypto.randomUUID(), factor, codigo);
      if (!respuesta.ok) setError(respuesta.error);
      else {
        setAprobado({ por: respuesta.datos.nombre_aprobador, cuando: null });
        setPedido(undefined);
      }
    } catch {
      setError('No pudimos confirmar la aprobación. Volvé a consultar el mes antes de reintentar.');
    } finally {
      formulario.reset();
      setEnviando(false);
    }
  }

  const caja = resultados.caja;
  const ventas = resultados.ventas;
  const listaCompleta = controles.every(([control]) => resultados[control]);
  const faltan = controles.filter(([control]) => resultados[control]?.estado !== 'ok');
  const dinero = (importe: string) => formatearCentavos(importe, { moneda });

  return (
    <>
      {caja && caja.cuenta_id && (
        <div className="cierre-saldos" aria-label="Saldos de caja al terminar el mes">
          <div className="tarjeta"><span>Caja del libro</span><strong className="monto">{dinero(caja.libro_centavos)}</strong></div>
          <div className="tarjeta"><span>Caja según Fudo o arqueo</span><strong className="monto">{dinero(caja.fudo_centavos)}</strong></div>
          <div className="tarjeta"><span>Diferencia</span><strong className="monto">{dinero(caja.diferencia_centavos)}</strong></div>
        </div>
      )}
      <section className="bloque-tinta" aria-labelledby="cierre-estado">
        <h2 id="cierre-estado" role="status">
          {aprobado ? `${tituloMes} está bloqueado`
            : revisando ? 'Corriendo los controles'
              : pedido ? 'Listo para aprobar'
                : listaCompleta && faltan.length ? 'Todavía no cierra'
                  : listaCompleta && !error ? 'Controles completos'
                    : 'Controles del cierre'}
        </h2>
        {aprobado && <p>Aprobado por {aprobado.por}{aprobado.cuando ? ` el ${horaArgentina.format(new Date(aprobado.cuando))}` : ''}. Para corregir un asiento, registrá una reversa en un mes abierto.</p>}
        {(mesAnteriorPendiente || faltaStock) && !aprobado && (
          <ul>
            {mesAnteriorPendiente && (
              <li>Cerrá primero <Link className="enlace" href={`/cierre?${new URLSearchParams({ libro, mes: mesAnteriorPendiente })}`}>{nombreMes(mesAnteriorPendiente)}</Link>.</li>
            )}
            {faltaStock && <li>{faltaStock}</li>}
          </ul>
        )}
        <div className="acciones acciones--tinta">
          <button type="button" className="boton boton--fuego" onClick={correrControles} disabled={revisando || enviando}>
            {aprobado || !puedePreparar ? 'Revisar controles' : `Cerrar ${mesTexto}`}
          </button>
        </div>
      </section>

      {error && <p className="error" role="alert">{error}</p>}
      <ul className="cierre-controles">
        {controles.map(([control, titulo]) => (
          <li className="tarjeta" key={control}>
            <strong>{titulo}</strong>
            <span role="status">{corriendo === control ? 'En curso' : resultados[control] ? estadoControl[resultados[control].estado] : 'Por correr'}</span>
            {control === 'caja' && caja && <ExplicacionCaja caja={caja} libro={libro} mes={mes} moneda={moneda} />}
            {control === 'ventas' && ventas && (
              <>
                <p>Libro: {dinero(ventas.libro_centavos)} · Fudo: {dinero(ventas.fudo_centavos)}</p>
                {ventas.medios_pendientes.length > 0 && (
                  <p>Medios sin asignar: {ventas.medios_pendientes.join(', ')}.{' '}
                    <Link className="enlace" href={`/configuracion/fudo?${filtros}`}>Asignar en Configuración de Fudo</Link>
                  </p>
                )}
              </>
            )}
            {control === 'bandeja' && resultados.bandeja?.estado === 'esperando' && (
              <p>{resultados.bandeja.propuestas} propuestas y {resultados.bandeja.costos} costos pendientes.{' '}
                <Link className="enlace" href={`/bandeja?${filtros}`}>Ir a la bandeja</Link>
              </p>
            )}
            {control === 'arqueos' && resultados.arqueos?.estado === 'advertencia' && (
              <p>Falta el motivo del arqueo de {resultados.arqueos.fechas_sin_motivo.map(fechaCorta).join(', ')}.</p>
            )}
          </li>
        ))}
      </ul>
      {!aprobado && listaCompleta && faltan.length > 0 && (
        <section className="aviso" aria-labelledby="cierre-faltantes">
          <strong id="cierre-faltantes">Lo que falta</strong>
          <ul>{faltan.map(([control, titulo]) => <li key={control}>{titulo}</li>)}</ul>
        </section>
      )}
      {pedido && !puedeAprobar && <p className="aviso">La aprobación requiere permiso para cerrar el mes.</p>}
      {pedido && puedeAprobar && !factor && <p className="aviso">Usá un autenticador verificado para aprobar el cierre.</p>}
      {pedido && puedeAprobar && factor && (
        <form className="tarjeta cierre-aprobar" onSubmit={confirmar} aria-busy={enviando} aria-labelledby="cierre-aprobacion">
          <CamposActivos>
          <h2 id="cierre-aprobacion">Aprobá y bloqueá {mesTexto}</h2>
          <div className="campo">
            <label htmlFor="codigo-de-cierre">Código del autenticador</label>
            <input id="codigo-de-cierre" className="campo-codigo" name="codigo" inputMode="numeric" autoComplete="one-time-code"
              pattern="[0-9]{6}" maxLength={6} required />
          </div>
          <button className="boton" disabled={enviando || revisando}>{enviando ? 'Aprobando…' : `Aprobar y bloquear ${mesTexto}`}</button>
          </CamposActivos>
        </form>
      )}
    </>
  );
}

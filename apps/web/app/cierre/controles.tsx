'use client';

import type { ControlesCierreFudo, RespuestaDescarteCierre } from '@finperz/motor';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { CamposActivos } from '../campos-activos';
import { formatearCentavos, nombreMes } from '../formato-dinero';
import { confirmarElCierre, dejarListoElCierre, descartarElCierre, verificarControl, verificarStock } from './acciones';
import { claveDeDescarte, type IntentoDescarte } from './descarte';

const controles = [
  ['caja', 'Caja del libro contra Fudo, día por día'],
  ['caja_admin', 'Caja administración sin días en negativo'],
  ['ventas', 'Ventas del libro contra Fudo, sin propinas'],
  ['bandeja', 'Bandeja de revisión vacía'],
  ['arqueos', 'Arqueos con motivo'],
] as const;

const estadoControl = { ok: 'Completo', advertencia: 'Revisar', esperando: 'Esperando' };
const fechaCorta = (fecha: string) => fecha.split('-').reverse().join('/');
const diaMes = (fecha: string) => fechaCorta(fecha).slice(0, 5);
const ultimoDiaMes = (mes: string) => {
  const [anio, numero] = mes.split('-').map(Number);
  return `${mes}-${String(new Date(Date.UTC(anio, numero, 0)).getUTCDate()).padStart(2, '0')}`;
};
const nombreMesTitulo = (mes: string) => {
  const nombre = nombreMes(mes);
  return nombre[0].toUpperCase() + nombre.slice(1);
};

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

function MovimientosCajaAdmin({ admin, moneda }: { admin: ControlesCierreFudo['caja_admin']; moneda: string }) {
  if (admin.movimientos.length === 0) return null;
  return (
    <details>
      <summary>Ver los movimientos del mes</summary>
      <p>Movimientos de Caja administración en el mes</p>
      <div className="tabla-scroll" role="region" aria-label="Movimientos de Caja administración" tabIndex={0}>
        <table className="tabla-fudo" aria-label="Movimientos de Caja administración en el mes">
          <thead><tr><th scope="col" className="cl-fecha">Fecha</th><th scope="col">Movimiento</th><th scope="col" className="tabla-num">Importe</th><th scope="col" className="tabla-num">Quedaba</th></tr></thead>
          <tbody>
            {admin.movimientos.map((m, indice) => (
              <tr key={`${m.asiento_id}-${m.fecha}-${indice}`} className={BigInt(m.saldo_despues_centavos) < 0n ? 'cl-fila-mala' : undefined}>
                <td className="monto cl-fecha">{fechaCorta(m.fecha)}</td>
                <td>{m.motivo}</td>
                <td className="tabla-num monto">{formatearCentavos(m.importe_centavos, { moneda, conSigno: true })}</td>
                <td className="tabla-num monto">{formatearCentavos(m.saldo_despues_centavos, { moneda })}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function ExplicacionCajaAdmin({ admin, libro, mes, moneda, puedeCargar }: {
  admin: ControlesCierreFudo['caja_admin']; libro: string; mes: string; moneda: string; puedeCargar: boolean;
}) {
  if (admin.estado === 'ok') {
    const bajo = admin.dia_mas_bajo;
    const arranque = BigInt(admin.saldo_inicial_centavos) <= BigInt(bajo?.saldo_centavos ?? '0');
    return (
      <>
        <p>{admin.sin_movimientos || !bajo ? 'Sin movimientos en el mes.'
          : arranque ? `El día con menos plata fue al arrancar el mes, el ${diaMes(`${mes}-01`)}, con ${formatearCentavos(admin.saldo_inicial_centavos, { moneda })}. No hace falta contarla para cerrar.`
            : `El día con menos plata fue el ${diaMes(bajo.fecha)}, con ${formatearCentavos(bajo.saldo_centavos, { moneda })}. No hace falta contarla para cerrar.`}</p>
        <MovimientosCajaAdmin admin={admin} moneda={moneda} />
      </>
    );
  }
  const dia = admin.primer_dia_negativo ?? admin.dia_mas_bajo;
  const diario = `/movimientos?${new URLSearchParams({
    libro, desde: `${mes}-01`, hasta: ultimoDiaMes(mes), ...(admin.cuenta_id ? { cuenta_id: admin.cuenta_id } : {}),
  })}`;
  return (
    <>
      {dia && <p><strong>El {diaMes(dia.fecha)} quedó en {formatearCentavos(dia.saldo_centavos, { moneda })}.</strong> De una caja no puede salir más plata de la que tiene. No se puede cerrar igual explicando un motivo: primero hay que corregir el saldo.</p>}
      <ul className="cl-caminos">
        {puedeCargar && <>
          <li><span>Si falta anotar plata que vino de la caja local:</span>
            <Link className="boton boton--secundario boton--chico" href={`/financieros-varios/pase?${new URLSearchParams({ libro })}`}>Pasar plata entre cajas</Link></li>
          <li><span>Si un socio puso plata en esta caja:</span>
            <Link className="boton boton--secundario boton--chico" href={`/financieros-varios/socio?${new URLSearchParams({ libro, tipo: 'efectivo' })}`}>Un socio puso efectivo</Link></li>
        </>}
        <li><span>Si un pago tiene mal la caja, la fecha o el importe, corregilo con una reversa de la misma fecha del pago:</span>
          <Link className="boton boton--secundario boton--chico" href={diario}>Libro diario</Link></li>
      </ul>
      <p className="ayuda">Si esa plata ya la tenías cuando empezaste, cargala en el Libro diario con la fecha de inicio (si ese mes está cerrado, el primer día abierto): Caja administración contra Resultados acumulados. Si llegó después, no va ahí: anotala como lo que fue (un pase, plata de un socio, una extracción del banco o un cobro).</p>
      <MovimientosCajaAdmin admin={admin} moneda={moneda} />
    </>
  );
}

// Avisa qué cuentas quedaron sin contar o por revisar; nunca frena el cierre.
function CuentasDeStock({ stock }: { stock: ControlesCierreFudo['stock'] | 'fallo' }) {
  if (stock === 'fallo') return <p>No pudimos revisar si falta contar algo. Probá de nuevo en un rato.</p>;
  return <>
    {stock.falta_contar.length > 0 && <p>Falta contar: {stock.falta_contar.join(', ')}.</p>}
    {stock.revisar.length > 0 && <p>Para revisar: {stock.revisar.join(', ')}.</p>}
    {stock.sin_cuenta_de_compras.length > 0 && <p>Sin cuenta de compras activa: {stock.sin_cuenta_de_compras.join(', ')}.</p>}
  </>;
}

type CierreBloqueado = { por: string | null; cuando: string | Date | null };
const horaArgentina = new Intl.DateTimeFormat('es-AR', {
  dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires',
});

export function ControlesDelMes({ libro, mes, moneda, cerrado, stockInicial, pedidoInicial, esDueno, puedePreparar, puedeCargar, puedeAprobar, factor, mesAnteriorPendiente, faltaStock }: {
  libro: string; mes: string; moneda: string; cerrado: CierreBloqueado | null; stockInicial: ControlesCierreFudo['stock'] | 'fallo' | null;
  pedidoInicial?: string; esDueno: boolean; puedePreparar: boolean; puedeCargar: boolean; puedeAprobar: boolean; factor?: string;
  mesAnteriorPendiente: string | null; faltaStock?: string;
}) {
  const [resultados, setResultados] = useState<Partial<ControlesCierreFudo>>({});
  const [stock, setStock] = useState(stockInicial);
  const [corriendo, setCorriendo] = useState<keyof ControlesCierreFudo | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [pedido, setPedido] = useState(!mesAnteriorPendiente && !faltaStock ? pedidoInicial : undefined);
  const [preparadoId, setPreparadoId] = useState(pedidoInicial);
  const [confirmando, setConfirmando] = useState(false);
  const [descartando, setDescartando] = useState(false);
  const [resultado, setResultado] = useState<RespuestaDescarteCierre | null>(null);
  const [error, setError] = useState('');
  const [aprobado, setAprobado] = useState(cerrado);
  const router = useRouter();
  const dialogoDescarte = useRef<HTMLDialogElement>(null);
  const claveDescarte = useRef<IntentoDescarte | null>(null);
  const mesTexto = nombreMes(mes).split(' ')[0];
  const tituloMes = mesTexto[0].toUpperCase() + mesTexto.slice(1);
  const filtros = new URLSearchParams({ libro, mes });

  useEffect(() => {
    const dialogo = dialogoDescarte.current;
    if (confirmando && dialogo && !dialogo.open) dialogo.showModal();
  }, [confirmando]);

  useEffect(() => {
    setPreparadoId(pedidoInicial);
    setPedido(!mesAnteriorPendiente && !faltaStock ? pedidoInicial : undefined);
    claveDescarte.current = null;
  }, [pedidoInicial, mesAnteriorPendiente, faltaStock]);

  async function correrControles() {
    setRevisando(true);
    setResultados({});
    setPedido(undefined);
    setError('');
    let coinciden = true;
    try {
      // El de stock avisa y no frena, tampoco si falla.
      setStock(await verificarStock(libro, mes).catch(() => 'fallo' as const));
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
        else {
          setPedido(String(respuesta.datos.id));
          setPreparadoId(String(respuesta.datos.id));
        }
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
        setPreparadoId(undefined);
      }
    } catch {
      setError('No pudimos confirmar la aprobación. Volvé a consultar el mes antes de reintentar.');
    } finally {
      formulario.reset();
      setEnviando(false);
    }
  }

  async function confirmarDescarte() {
    if (!preparadoId) return;
    setDescartando(true);
    setError('');
    try {
      const intento = claveDeDescarte(claveDescarte.current, preparadoId, () => crypto.randomUUID());
      claveDescarte.current = intento;
      const respuesta = await descartarElCierre(libro, mes, preparadoId, intento.clave);
      if (!respuesta.ok) {
        setConfirmando(false);
        setError(respuesta.error);
        if ('pedidoCambiado' in respuesta && respuesta.pedidoCambiado) {
          claveDescarte.current = null;
          setPedido(undefined);
          setPreparadoId(undefined);
          router.refresh();
        }
        return;
      }
      claveDescarte.current = null;
      setConfirmando(false);
      setPedido(undefined);
      setPreparadoId(undefined);
      setResultado(respuesta.datos);
    } catch {
      setConfirmando(false);
      setError('No pudimos descartar el cierre preparado. Volvé a consultar el mes antes de reintentar.');
    } finally {
      setDescartando(false);
    }
  }

  const caja = resultados.caja;
  const cajaAdmin = resultados.caja_admin;
  const ventas = resultados.ventas;
  const listaCompleta = controles.every(([control]) => resultados[control]);
  const faltan = controles.filter(([control]) => resultados[control]?.estado !== 'ok');
  const avisoStock = !aprobado && (stock === 'fallo' || stock?.estado === 'advertencia') && (
    <section className="aviso" aria-label="Aviso de stock">
      <strong>{stock === 'fallo' ? `No sabemos si el stock de ${mesTexto} está completo` : `El stock de ${mesTexto} no está completo`}</strong>
      <CuentasDeStock stock={stock} />
      <p>Podés cerrar igual, pero el costo de {mesTexto} queda como está hoy.{' '}
        <Link className="enlace" href={`/cierre/stock?${filtros}`}>Revisar el stock</Link></p>
    </section>
  );
  const dinero = (importe: string) => formatearCentavos(importe, { moneda });

  if (resultado) {
    const otros = resultado.otros_preparados ?? [];
    return (
      <div className="cierre-resultado">
        <section className="aviso cierre-aviso-ok" role="status" aria-label="Cierre descartado">
          <strong>{resultado.descartado ? `Descartaste el cierre preparado de ${mesTexto}` : resultado.mensaje}</strong>
          <p>El mes sigue abierto y no se tocó ningún movimiento. Si querés volver a cerrarlo, prepará los controles otra vez.</p>
        </section>
        {otros.length > 0 ? (
          <section className="tarjeta" aria-labelledby="cierre-otros-preparados">
            <p className="etiqueta">/ Otros meses preparados :</p>
            <h2 id="cierre-otros-preparados">Todavía {otros.length === 1 ? 'queda 1 mes listo' : `quedan ${otros.length} meses listos`} para cerrar</h2>
            <p className="ayuda">El inicio del libro sigue trabado por estos meses preparados. Se descarta de a un mes.</p>
            <ul className="cierre-otros-meses">
              {otros.map((otro) => <li key={otro.mes}><strong>{nombreMesTitulo(otro.mes)}</strong><span className="etiqueta">Preparado</span></li>)}
            </ul>
            <p className="ayuda">Cuando no quede ninguno preparado, vas a poder adelantar la fecha de inicio si no hay otro bloqueo, como un mes cerrado.</p>
            <div className="acciones">
              <button type="button" className="boton boton--secundario" onClick={() => setResultado(null)}>Volver al cierre del mes</button>
              <Link className="boton boton--secundario" href={`/cierre?${new URLSearchParams({ libro, mes: otros[0].mes })}`}>Ver {nombreMes(otros[0].mes)}</Link>
            </div>
          </section>
        ) : (
          <div className="acciones">
            <button type="button" className="boton boton--secundario" onClick={() => setResultado(null)}>Volver al cierre del mes</button>
          </div>
        )}
      </div>
    );
  }

  return (
    <>
      {(caja?.cuenta_id || cajaAdmin?.cuenta_id) && (
        <div className="cierre-saldos" aria-label="Saldos de caja al terminar el mes">
          {caja?.cuenta_id && <>
            <div className="tarjeta"><span>Caja del libro</span><strong className="monto">{dinero(caja.libro_centavos)}</strong></div>
            <div className="tarjeta"><span>Caja según Fudo o arqueo</span><strong className="monto">{dinero(caja.fudo_centavos)}</strong></div>
            <div className="tarjeta"><span>Diferencia</span><strong className="monto">{dinero(caja.diferencia_centavos)}</strong></div>
          </>}
          {cajaAdmin?.cuenta_id && (
            <div className="tarjeta"><span>Caja administración al {diaMes(ultimoDiaMes(mes))}</span><strong className="monto">{dinero(cajaAdmin.saldo_final_centavos)}</strong></div>
          )}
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
          {esDueno && preparadoId && !aprobado && (
            <button type="button" className="boton boton--secundario" disabled={revisando || enviando || descartando}
              onClick={() => { setError(''); setConfirmando(true); }}>
              Descartar cierre preparado
            </button>
          )}
        </div>
      </section>

      {error && <p className="error" role="alert">{error}</p>}
      {!pedido && avisoStock}
      <ul className="cierre-controles">
        {controles.map(([control, titulo]) => (
          <li className="tarjeta" key={control}>
            <strong>{titulo}</strong>
            <span role="status">{corriendo === control ? 'En curso' : resultados[control] ? estadoControl[resultados[control].estado] : 'Por correr'}</span>
            {control === 'caja' && caja && <ExplicacionCaja caja={caja} libro={libro} mes={mes} moneda={moneda} />}
            {control === 'caja_admin' && cajaAdmin && <ExplicacionCajaAdmin admin={cajaAdmin} libro={libro} mes={mes} moneda={moneda} puedeCargar={puedeCargar} />}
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
        {stock && (
          <li className="tarjeta">
            <strong>Stock de fin de mes contado</strong>
            <span role="status">{stock === 'fallo' ? 'Sin revisar' : estadoControl[stock.estado]}</span>
            <CuentasDeStock stock={stock} />
            <p><Link className="enlace" href={`/cierre/stock?${filtros}`}>Ver el conteo de stock</Link></p>
          </li>
        )}
      </ul>
      {!aprobado && listaCompleta && faltan.length > 0 && (
        <section className="aviso" aria-labelledby="cierre-faltantes">
          <strong id="cierre-faltantes">Lo que falta</strong>
          <ul>{faltan.map(([control, titulo]) => <li key={control}>{titulo}</li>)}</ul>
        </section>
      )}
      {pedido && avisoStock}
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
      {confirmando && (
        <dialog ref={dialogoDescarte} className="cambio-dialogo cierre-dialogo" aria-labelledby="cierre-descartar-titulo"
          onCancel={(evento) => { evento.preventDefault(); if (!descartando) setConfirmando(false); }}
          onClick={(evento) => { if (evento.target === evento.currentTarget && !descartando) setConfirmando(false); }}>
          <p className="etiqueta">/ Cierre de {mesTexto} :</p>
          <h2 id="cierre-descartar-titulo">¿Descartar el cierre preparado de {mesTexto}?</h2>
          <p><strong>No se toca ningún movimiento:</strong> los asientos, saldos y stock quedan igual.</p>
          <p>El mes sigue abierto y queda como nunca preparado. Si más adelante querés cerrarlo, lo volvés a preparar y los controles se calculan de nuevo.</p>
          <p className="ayuda">Queda registrado que lo descartaste vos y cuándo. No pide código del autenticador.</p>
          <div className="cierre-dialogo-acciones">
            <button type="button" className="boton boton--secundario" disabled={descartando} onClick={() => setConfirmando(false)}>Cancelar</button>
            <button type="button" className="boton boton--fuego" disabled={descartando} onClick={confirmarDescarte}>
              {descartando ? 'Descartando…' : 'Descartar cierre preparado'}
            </button>
          </div>
        </dialog>
      )}
    </>
  );
}

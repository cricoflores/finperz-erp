'use client';

import Link from 'next/link';
import { Fragment, startTransition, useActionState, useEffect, useId, useRef, useState, useTransition, type FormEvent } from 'react';
import { CamposActivos } from '../../campos-activos';
import { formatearCentavos } from '../../formato-dinero';
import { fechaEnArgentino as enArgentino } from './dinero';
import { Errores } from '../controles';
import {
  abrirLibroDesdePrimerDia, cargarCotizacionManual, consultarCotizacionParaFecha,
  fijarFechaArranque, type EstadoApertura, type EstadoFechaArranque,
} from './acciones';
import {
  calcularTotalTarjetaCentavos,
  convertirUsdACentavosARS,
  efectoEnTotales,
  formatearInputCentavos,
  formatearTasa,
  parsearImporteArgentino,
  tarjetaTieneDatos,
  type CotizacionAperturaVista,
  type EstadoTarjetaInput,
} from './dinero';

export type FilaApertura = {
  clave: string;
  codigo: string;
  nombre: string;
  padre: string;
  carga: 'saldo' | 'fijo' | 'tarjeta';
  lado: 'debe' | 'haber';
  nueva: boolean;
  uso_mixto: boolean;
  fijo_centavos?: string;
  stock_modo?: 'detalle' | 'total' | 'despues' | null;
};

export type CuentaExtraOpcion = {
  codigo: string;
  nombre: string;
  tipo: 'activo' | 'pasivo';
  naturaleza: 'deudora' | 'acreedora';
  moneda: string;
};

type OtraLinea = {
  id: number;
  cuentaCodigo: string;
  importe: string;
};

function estadoTarjetaInicial(): EstadoTarjetaInput {
  return {
    modo: 'detalle',
    resumenSaldo: '',
    resumenPagado: false,
    consumosPosteriores: '',
    cuotas: [],
    totalDeclarado: '',
    motivo: '',
  };
}

function nuevoUuid(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : '00000000-0000-4000-8000-000000000000';
}

export function FormularioPrimerDia({
  libroId,
  sujetoId,
  cotizacionInicial,
  cotizacionDesde,
  cotizacionHasta,
  fechaInicial,
  condicionFiscalDesde,
  sinInscripcionPrevia,
  filas,
  cuentasExtra,
  pendientes,
  rutaInicio,
  rutaVolver,
  rutaStock,
  rutaMapa,
}: {
  libroId: string;
  sujetoId: string;
  cotizacionInicial: CotizacionAperturaVista | null;
  cotizacionDesde: string;
  cotizacionHasta: string;
  fechaInicial: string;
  condicionFiscalDesde: string | null;
  sinInscripcionPrevia: boolean;
  filas: FilaApertura[];
  cuentasExtra: CuentaExtraOpcion[];
  pendientes: string[];
  rutaInicio: string;
  rutaVolver: string;
  rutaStock: string;
  rutaMapa: string;
}) {
  const base = useId();
  const [estadoApertura, enviarApertura, abriendo] = useActionState<EstadoApertura, FormData>(abrirLibroDesdePrimerDia, {});
  const enviandoRef = useRef(false);
  useEffect(() => { if (!abriendo) enviandoRef.current = false; }, [abriendo]);
  const [estadoFecha, setEstadoFecha] = useState<EstadoFechaArranque>({});
  const [guardandoFecha, iniciarGuardadoFecha] = useTransition();

  const [fechaArranque, setFechaArranque] = useState(fechaInicial);
  const [confirmaCondicion, setConfirmaCondicion] = useState(false);
  const [claveApertura, setClaveApertura] = useState(nuevoUuid);
  const [claveFecha, setClaveFecha] = useState(nuevoUuid);
  const [cotizacion, setCotizacion] = useState<CotizacionAperturaVista | null>(cotizacionInicial);
  const [ventanaCotizacion, setVentanaCotizacion] = useState({ desde: cotizacionDesde, hasta: cotizacionHasta });
  const [tasaManual, setTasaManual] = useState('');
  const [erroresCotizacion, setErroresCotizacion] = useState<string[]>([]);
  const [claveCotizacion, setClaveCotizacion] = useState(nuevoUuid);
  const [consultandoCotizacion, iniciarConsultaCotizacion] = useTransition();
  const [guardandoCotizacion, iniciarCargaCotizacion] = useTransition();
  const consultaCotizacionRef = useRef(0);

  const [saldos, setSaldos] = useState<Record<string, string>>(() => {
    const mapa: Record<string, string> = {};
    for (const f of filas) {
      if (f.carga === 'saldo') mapa[f.clave] = '';
    }
    return mapa;
  });

  const [tarjetas, setTarjetas] = useState<Record<string, EstadoTarjetaInput>>(() => {
    const mapa: Record<string, EstadoTarjetaInput> = {};
    for (const f of filas) {
      if (f.carga === 'tarjeta') mapa[f.clave] = estadoTarjetaInicial();
    }
    return mapa;
  });

  const [otras, setOtras] = useState<OtraLinea[]>([]);
  const [siguienteOtraId, setSiguienteOtraId] = useState(1);

  const [separarResultados, setSepararResultados] = useState(false);
  const [capitalTexto, setCapitalTexto] = useState('');
  const [resultadosTexto, setResultadosTexto] = useState('');
  const [erroresLocales, setErroresLocales] = useState<string[]>([]);

  const necesitaConfirmarCondicion = !sinInscripcionPrevia && Boolean(
    estadoApertura.pideConfirmarCondicion
    || (condicionFiscalDesde && fechaArranque && fechaArranque < condicionFiscalDesde),
  );
  const confirmaCondicionVigente = necesitaConfirmarCondicion && confirmaCondicion;

  const filasActivos = filas.filter((f) => f.lado === 'debe');
  const filasPasivos = filas.filter((f) => f.lado === 'haber');
  const cuentasPorCodigo = new Map(cuentasExtra.map((c) => [c.codigo, c]));

  let totalActivos = 0n;
  let totalPasivos = 0n;
  const monedasExtranjeras = new Set<string>();

  for (const f of filas) {
    if (f.carga === 'fijo') {
      const v = BigInt(f.fijo_centavos ?? '0');
      if (f.lado === 'debe') totalActivos += v;
      else totalPasivos += v;
    } else if (f.carga === 'saldo') {
      const esSocio = f.clave.startsWith('socio:');
      const v = parsearImporteArgentino(saldos[f.clave] ?? '', { permitirNegativo: esSocio });
      if (v !== null) {
        if (v >= 0n) {
          if (f.lado === 'debe') totalActivos += v;
          else totalPasivos += v;
        } else if (f.lado === 'debe') {
          totalPasivos += -v;
        } else {
          totalActivos += -v;
        }
      }
    } else if (f.carga === 'tarjeta') {
      const t = tarjetas[f.clave];
      if (t && tarjetaTieneDatos(t)) {
        const v = calcularTotalTarjetaCentavos(t);
        if (v !== null) totalPasivos += v;
      }
    }
  }

  for (const linea of otras) {
    const cta = cuentasPorCodigo.get(linea.cuentaCodigo);
    if (!cta) continue;
    const v = parsearImporteArgentino(linea.importe);
    if (v === null || v === 0n) continue;
    if (cta.moneda !== 'ARS') {
      monedasExtranjeras.add(cta.moneda);
      if (!cotizacion) continue;
      const convertido = convertirUsdACentavosARS(v, cotizacion.valor_millonesimas);
      if (convertido === null) continue;
      const efectoUsd = efectoEnTotales(cta, convertido);
      totalActivos += efectoUsd.activos;
      totalPasivos += efectoUsd.pasivos;
      continue;
    }
    const efecto = efectoEnTotales(cta, v);
    totalActivos += efecto.activos;
    totalPasivos += efecto.pasivos;
  }

  const hayMonedaExtranjera = monedasExtranjeras.size > 0;
  const faltaCotizacion = hayMonedaExtranjera && !cotizacion;
  const capitalCalculado = totalActivos - totalPasivos;
  const capitalAsignado = separarResultados ? parsearImporteArgentino(capitalTexto, { permitirNegativo: true }) : capitalCalculado;
  const resultadosAsignados = separarResultados ? parsearImporteArgentino(resultadosTexto, { permitirNegativo: true }) : 0n;
  const diferenciaCuadre = separarResultados && capitalAsignado !== null && resultadosAsignados !== null && !faltaCotizacion
    ? capitalCalculado - (capitalAsignado + resultadosAsignados)
    : 0n;

  function invalidarClaves() {
    setClaveApertura(nuevoUuid());
    setErroresLocales([]);
  }

  function actualizarSaldo(clave: string, valor: string) {
    setSaldos((prev) => ({ ...prev, [clave]: valor }));
    invalidarClaves();
  }

  function formatearSaldoAlSalir(clave: string, esSocio: boolean) {
    const texto = (saldos[clave] ?? '').trim();
    if (!texto) return;
    const centavos = parsearImporteArgentino(texto, { permitirNegativo: esSocio });
    if (centavos !== null) {
      setSaldos((prev) => ({ ...prev, [clave]: formatearInputCentavos(centavos) }));
    }
  }

  function actualizarTarjeta(clave: string, cambio: Partial<EstadoTarjetaInput>) {
    setTarjetas((prev) => ({
      ...prev,
      [clave]: { ...(prev[clave] ?? estadoTarjetaInicial()), ...cambio },
    }));
    invalidarClaves();
  }

  function agregarCuota(clave: string) {
    const actual = tarjetas[clave] ?? estadoTarjetaInicial();
    actualizarTarjeta(clave, { cuotas: [...actual.cuotas, { importeCuota: '', faltan: '1' }] });
  }

  function actualizarCuota(clave: string, indice: number, campo: 'importeCuota' | 'faltan', valor: string) {
    const actual = tarjetas[clave] ?? estadoTarjetaInicial();
    const nuevas = actual.cuotas.map((c, i) => (i === indice ? { ...c, [campo]: valor } : c));
    actualizarTarjeta(clave, { cuotas: nuevas });
  }

  function quitarCuota(clave: string, indice: number) {
    const actual = tarjetas[clave] ?? estadoTarjetaInicial();
    actualizarTarjeta(clave, { cuotas: actual.cuotas.filter((_, i) => i !== indice) });
  }

  function agregarOtraCuenta() {
    if (cuentasExtra.length === 0) return;
    const usadas = new Set(otras.map((o) => o.cuentaCodigo));
    const disponible = cuentasExtra.find((c) => !usadas.has(c.codigo)) ?? cuentasExtra[0];
    setOtras((prev) => [...prev, { id: siguienteOtraId, cuentaCodigo: disponible.codigo, importe: '' }]);
    setSiguienteOtraId((n) => n + 1);
    invalidarClaves();
  }

  function guardarSoloFecha() {
    setEstadoFecha({});
    const claveActual = claveFecha;
    setClaveFecha(nuevoUuid());
    const fd = new FormData();
    fd.set('clave_idempotencia', claveActual);
    fd.set('datos', JSON.stringify({
      libro_id: libroId,
      fecha_arranque: fechaArranque,
      ...(confirmaCondicionVigente ? { confirma_condicion_desde_arranque: true } : {}),
    }));
    iniciarGuardadoFecha(async () => {
      const res = await fijarFechaArranque({}, fd);
      setEstadoFecha(res);
    });
  }

  function consultarCotizacionPara(nuevaFecha: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nuevaFecha)) return;
    const secuencia = ++consultaCotizacionRef.current;
    iniciarConsultaCotizacion(async () => {
      const res = await consultarCotizacionParaFecha(sujetoId, nuevaFecha);
      if (consultaCotizacionRef.current !== secuencia) return;
      setCotizacion(res.cotizacion);
      setVentanaCotizacion({ desde: res.desde, hasta: res.hasta });
      setErroresCotizacion(res.errores ?? []);
    });
  }

  function guardarCotizacionManual() {
    const claveActual = claveCotizacion;
    setClaveCotizacion(nuevoUuid());
    setErroresCotizacion([]);
    iniciarCargaCotizacion(async () => {
      const res = await cargarCotizacionManual(sujetoId, fechaArranque, tasaManual, claveActual);
      setErroresCotizacion(res.errores ?? []);
      if (!res.ok || !res.cotizacion) return;
      if (separarResultados && !capitalTexto && !resultadosTexto) {
        let capitalConUsd = capitalCalculado;
        for (const linea of otras) {
          const cta = cuentasPorCodigo.get(linea.cuentaCodigo);
          if (!cta || cta.moneda === 'ARS') continue;
          const v = parsearImporteArgentino(linea.importe);
          if (v === null || v === 0n) continue;
          const convertido = convertirUsdACentavosARS(v, res.cotizacion.valor_millonesimas);
          if (convertido === null) continue;
          const efecto = efectoEnTotales(cta, convertido);
          capitalConUsd += efecto.activos - efecto.pasivos;
        }
        setCapitalTexto(formatearInputCentavos(capitalConUsd));
        setResultadosTexto('0,00');
      }
      setCotizacion(res.cotizacion);
      setVentanaCotizacion({ desde: res.desde, hasta: res.hasta });
      setTasaManual('');
      invalidarClaves();
    });
  }

  function armarPayload(): { datos: Record<string, unknown> | null; errores: string[] } {
    const errores: string[] = [];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaArranque)) {
      errores.push('Elegí una fecha de arranque válida.');
    }

    const listaSaldos: { fila: string; centavos: string }[] = [];
    for (const f of filas) {
      if (f.carga !== 'saldo') continue;
      const texto = (saldos[f.clave] ?? '').trim();
      if (!texto) continue;
      const esSocio = f.clave.startsWith('socio:');
      const centavos = parsearImporteArgentino(texto, { permitirNegativo: esSocio });
      if (centavos === null) {
        errores.push(`${f.nombre}: ingresá un importe válido en formato argentino (por ejemplo 180.000,00).`);
        continue;
      }
      if (centavos !== 0n) {
        listaSaldos.push({ fila: f.clave, centavos: centavos.toString() });
      }
    }

    const listaTarjetas: Record<string, unknown>[] = [];
    for (const f of filas) {
      if (f.carga !== 'tarjeta') continue;
      const t = tarjetas[f.clave];
      if (!t || !tarjetaTieneDatos(t)) continue;
      if (t.modo === 'total') {
        const total = parsearImporteArgentino(t.totalDeclarado);
        if (total === null) {
          errores.push(`${f.nombre}: ingresá el total de deuda en formato argentino.`);
          continue;
        }
        listaTarjetas.push({
          fila: f.clave,
          total_declarado_centavos: total.toString(),
          motivo: t.motivo.trim(),
        });
      } else {
        const resumen = parsearImporteArgentino(t.resumenSaldo);
        const consumos = parsearImporteArgentino(t.consumosPosteriores);
        if (resumen === null || consumos === null) {
          errores.push(`${f.nombre}: revisá los importes de resumen y consumos posteriores.`);
          continue;
        }
        const cuotasPayload: { importe_cuota_centavos: string; faltan: number }[] = [];
        for (const c of t.cuotas) {
          if (!c.importeCuota.trim() && !c.faltan.trim()) continue;
          const imp = parsearImporteArgentino(c.importeCuota);
          if (imp === null || imp <= 0n || !/^\d{1,3}$/.test(c.faltan.trim())) {
            errores.push(`${f.nombre}: cada cuota necesita importe mayor que cero y cantidad de cuotas entre 1 y 120.`);
            continue;
          }
          cuotasPayload.push({
            importe_cuota_centavos: imp.toString(),
            faltan: parseInt(c.faltan.trim(), 10),
          });
        }
        listaTarjetas.push({
          fila: f.clave,
          resumen_saldo_centavos: resumen.toString(),
          resumen_pagado: t.resumenPagado,
          consumos_posteriores_centavos: consumos.toString(),
          cuotas: cuotasPayload,
        });
      }
    }

    const listaOtras: { cuenta_codigo: string; centavos: string }[] = [];
    for (const o of otras) {
      if (!o.importe.trim()) continue;
      const centavos = parsearImporteArgentino(o.importe);
      if (centavos === null) {
        errores.push(`Cuenta ${o.cuentaCodigo}: ingresá un importe válido.`);
        continue;
      }
      if (centavos > 0n) {
        listaOtras.push({ cuenta_codigo: o.cuentaCodigo, centavos: centavos.toString() });
      }
    }

    let resultadosAnteriores: { capital_centavos: string; resultados_centavos: string } | undefined;
    if (separarResultados && faltaCotizacion && (!capitalTexto.trim() || !resultadosTexto.trim())) {
      errores.push('Sin la cotización BNA vendedor vigente no podemos calcular el cuadre en pesos: completá Capital (3.1.01) y Resultados acumulados (3.2.01) o cargá la cotización. El motor valida el cuadre al abrir el libro.');
    }
    if (separarResultados) {
      const cap = parsearImporteArgentino(capitalTexto, { permitirNegativo: true });
      const res = parsearImporteArgentino(resultadosTexto, { permitirNegativo: true });
      if (cap === null || res === null) {
        errores.push('Capital y Resultados acumulados tienen que ser importes válidos en formato argentino.');
      } else {
        resultadosAnteriores = { capital_centavos: cap.toString(), resultados_centavos: res.toString() };
      }
    }

    if (errores.length > 0) return { datos: null, errores };

    return {
      errores: [],
      datos: {
        libro_id: libroId,
        fecha_arranque: fechaArranque,
        ...(confirmaCondicionVigente ? { confirma_condicion_desde_arranque: true } : {}),
        saldos: listaSaldos,
        tarjetas: listaTarjetas,
        otras: listaOtras,
        ...(resultadosAnteriores ? { resultados_anteriores: resultadosAnteriores } : {}),
      },
    };
  }

  function alEnviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (abriendo || enviandoRef.current) return;
    const { datos, errores } = armarPayload();
    if (errores.length > 0 || !datos) {
      setErroresLocales(errores);
      return;
    }
    setErroresLocales([]);
    const campos = new FormData(evento.currentTarget);
    campos.set('datos', JSON.stringify(datos));
    campos.set('clave_idempotencia', claveApertura);
    // Próximo intento tras un rechazo usa una nueva clave de idempotencia.
    setClaveApertura(nuevoUuid());
    enviandoRef.current = true;
    startTransition(() => enviarApertura(campos));
  }

  if (estadoApertura.abierto) {
    const fechaMostrar = estadoApertura.fechaArranque ? enArgentino(estadoApertura.fechaArranque) : enArgentino(fechaArranque);
    return (
      <section className="tarjeta" aria-label="Apertura confirmada">
        <p className="etiqueta">Libro abierto</p>
        <h2 className="subtitulo" style={{ marginTop: 0 }}>La apertura quedó cuadrada.</h2>
        <p className="ayuda">
          El libro arranca el {fechaMostrar}
          {estadoApertura.numero ? ` (asiento de apertura #${estadoApertura.numero})` : ''}.
        </p>
        {(estadoApertura.avisos ?? []).map((aviso) => (
          <p className="aviso" key={aviso}>{aviso}</p>
        ))}
        <div className="acciones">
          <Link className="boton boton--fuego" href={rutaInicio}>Ir al inicio</Link>
        </div>
      </section>
    );
  }

  return (
    <form className="formulario" onSubmit={alEnviar} aria-busy={abriendo} noValidate>
      <CamposActivos className="campo">
      <input type="hidden" name="datos" defaultValue="" />
      <input type="hidden" name="clave_idempotencia" defaultValue={claveApertura} />

      {pendientes.includes('mapa') && (
        <p className="aviso">
          Todavía falta tu mapa de cobros: podés abrir el libro igual (lo armamos por defecto) o{' '}
          <Link className="enlace" href={rutaMapa}>armar tu mapa</Link> antes.
        </p>
      )}
      {pendientes.includes('stock') && (
        <p className="aviso">
          Todavía falta tu stock inicial: podés abrir el libro con $ 0,00 o{' '}
          <Link className="enlace" href={rutaStock}>cargar tu stock</Link> antes.
        </p>
      )}

      <section className="tarjeta" aria-label="Arranque del libro">
        <div className="apertura-fecha-fila">
          <div className="campo">
            <label htmlFor={`${base}-arranque`}>Fecha de arranque</label>
            <input
              id={`${base}-arranque`}
              type="date"
              value={fechaArranque}
              onChange={(e) => {
                setFechaArranque(e.target.value);
                setClaveFecha(nuevoUuid());
                invalidarClaves();
                consultarCotizacionPara(e.target.value);
              }}
              style={{ maxWidth: '14rem' }}
            />
            <p className="ayuda">Te conviene el primer día de un mes: así el primer cierre es un mes entero.</p>
          </div>
          <div className="apertura-fecha-accion">
            <button
              type="button"
              className="boton boton--secundario boton--chico"
              disabled={guardandoFecha || !fechaArranque}
              onClick={guardarSoloFecha}
            >
              {guardandoFecha ? 'Guardando fecha…' : 'Guardar fecha'}
            </button>
          </div>
        </div>

        {necesitaConfirmarCondicion && (
          <label className="casilla">
            <input
              type="checkbox"
              checked={confirmaCondicion}
              onChange={(e) => {
                setConfirmaCondicion(e.target.checked);
                setClaveFecha(nuevoUuid());
                invalidarClaves();
              }}
            />
            <span>
              Confirmo que mi condición fiscal ya era la misma el {fechaArranque ? enArgentino(fechaArranque) : 'día de arranque'}
            </span>
          </label>
        )}

        {estadoFecha.ok && (
          <p className="aviso">
            Fecha de arranque guardada ({estadoFecha.fechaArranque ? enArgentino(estadoFecha.fechaArranque) : enArgentino(fechaArranque)}).
            {(estadoFecha.avisos ?? []).length > 0 ? ` ${(estadoFecha.avisos ?? []).join(' ')}` : ''}
          </p>
        )}
        <Errores mensajes={estadoFecha.errores} />
      </section>

      <div className="apertura-lados">
        <section className="tarjeta" aria-label="Lo que tenés">
          <h2 className="subtitulo" style={{ marginTop: 0 }}>Lo que tenés</h2>
          <div className="tabla-scroll">
            <table className="tabla-fudo">
              <thead>
                <tr>
                  <th>Cuenta</th>
                  <th className="tabla-num">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {filasActivos.map((fila) => {
                  const idCampo = `${base}-fila-${fila.clave}`;
                  const esSocio = fila.clave.startsWith('socio:');
                  return (
                    <tr key={fila.clave}>
                      <td>
                        <label htmlFor={idCampo}>{fila.nombre}</label>
                        <div className="cuenta-codigo">
                          {fila.codigo}
                          {fila.nueva ? ' · cuenta nueva' : ''}
                          {fila.uso_mixto ? ' · uso mixto' : ''}
                        </div>
                        {fila.uso_mixto && (
                          <div className="apertura-detalle">
                            Es de uso mixto: entra entera, con todo su saldo, y mes a mes lo tuyo va a tu cuenta particular.
                          </div>
                        )}
                        {fila.clave === 'stock' && (
                          <div className="apertura-detalle">
                            {fila.stock_modo === 'despues' || !fila.stock_modo
                              ? <>Queda en $ 0,00 hasta que cargues tu stock inicial. <Link className="enlace" href={rutaStock}>Cargarlo ahora</Link></>
                              : <>Viene de tu stock inicial. <Link className="enlace" href={rutaStock}>Editar stock</Link></>}
                          </div>
                        )}
                        {esSocio && (
                          <div className="apertura-detalle">
                            Si la sociedad le debe al socio, cargalo con signo menos.
                          </div>
                        )}
                      </td>
                      <td className="tabla-num">
                        {fila.carga === 'fijo' ? (
                          <span className="monto">{formatearCentavos(fila.fijo_centavos ?? '0')}</span>
                        ) : (
                          <input
                            id={idCampo}
                            type="text"
                            inputMode="decimal"
                            className="monto apertura-input-monto"
                            placeholder="0,00"
                            value={saldos[fila.clave] ?? ''}
                            onChange={(e) => actualizarSaldo(fila.clave, e.target.value)}
                            onBlur={() => formatearSaldoAlSalir(fila.clave, esSocio)}
                          />
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="mov-fila-total">
                  <td>Total</td>
                  <td className="tabla-num monto">{formatearCentavos(totalActivos)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <section className="tarjeta" aria-label="Lo que debés">
          <h2 className="subtitulo" style={{ marginTop: 0 }}>Lo que debés</h2>
          {filasPasivos.length === 0 ? (
            <p className="ayuda">No cargaste tarjetas en tu estructura. Si tenés otras deudas (sueldos o préstamos), sumalas abajo.</p>
          ) : (
            <div className="tabla-scroll">
              <table className="tabla-fudo">
                <thead>
                  <tr>
                    <th>Cuenta</th>
                    <th className="tabla-num">Saldo</th>
                  </tr>
                </thead>
                <tbody>
                  {filasPasivos.map((fila) => {
                    if (fila.carga !== 'tarjeta') {
                      const idCampo = `${base}-fila-${fila.clave}`;
                      return (
                        <tr key={fila.clave}>
                          <td>
                            <label htmlFor={idCampo}>{fila.nombre}</label>
                            <div className="cuenta-codigo">{fila.codigo}</div>
                          </td>
                          <td className="tabla-num">
                            <input
                              id={idCampo}
                              type="text"
                              inputMode="decimal"
                              className="monto apertura-input-monto"
                              placeholder="0,00"
                              value={saldos[fila.clave] ?? ''}
                              onChange={(e) => actualizarSaldo(fila.clave, e.target.value)}
                              onBlur={() => formatearSaldoAlSalir(fila.clave, false)}
                            />
                          </td>
                        </tr>
                      );
                    }
                    const estadoT = tarjetas[fila.clave] ?? estadoTarjetaInicial();
                    const totalT = tarjetaTieneDatos(estadoT) ? calcularTotalTarjetaCentavos(estadoT) : 0n;
                    return (
                      <tr key={fila.clave}>
                        <td colSpan={2}>
                          <div className="apertura-tarjeta-bloque">
                            <div className="medio-cabecera">
                              <div>
                                <strong>{fila.nombre}</strong>
                                <div className="cuenta-codigo">
                                  {fila.codigo}
                                  {fila.nueva ? ' · cuenta nueva' : ''}
                                  {fila.uso_mixto ? ' · uso mixto' : ''}
                                </div>
                              </div>
                              <span className="monto">{totalT !== null ? formatearCentavos(totalT) : '—'}</span>
                            </div>
                            <div className="apertura-detalle">
                              Va la deuda total, con las cuotas que faltan, no solo el próximo resumen.
                              {fila.uso_mixto ? ' Es de uso mixto: entra entera.' : ''}
                            </div>
                            <div className="apertura-tarjeta-modo">
                              <button
                                type="button"
                                className={estadoT.modo === 'detalle' ? 'boton boton--tinta boton--chico' : 'boton boton--secundario boton--chico'}
                                onClick={() => actualizarTarjeta(fila.clave, { modo: 'detalle' })}
                              >
                                Con detalle
                              </button>
                              <button
                                type="button"
                                className={estadoT.modo === 'total' ? 'boton boton--tinta boton--chico' : 'boton boton--secundario boton--chico'}
                                onClick={() => actualizarTarjeta(fila.clave, { modo: 'total' })}
                              >
                                Solo total con motivo
                              </button>
                            </div>
                            {estadoT.modo === 'total' ? (
                              <div className="apertura-tarjeta-campos">
                                <div className="campo">
                                  <label htmlFor={`${base}-t-tot-${fila.clave}`}>Deuda total</label>
                                  <input
                                    id={`${base}-t-tot-${fila.clave}`}
                                    type="text"
                                    inputMode="decimal"
                                    className="monto"
                                    placeholder="0,00"
                                    value={estadoT.totalDeclarado}
                                    onChange={(e) => actualizarTarjeta(fila.clave, { totalDeclarado: e.target.value })}
                                  />
                                </div>
                                <div className="campo">
                                  <label htmlFor={`${base}-t-mot-${fila.clave}`}>Motivo</label>
                                  <input
                                    id={`${base}-t-mot-${fila.clave}`}
                                    type="text"
                                    maxLength={300}
                                    placeholder="Por ejemplo: solo tengo el total del home banking"
                                    value={estadoT.motivo}
                                    onChange={(e) => actualizarTarjeta(fila.clave, { motivo: e.target.value })}
                                  />
                                </div>
                              </div>
                            ) : (
                              <div className="apertura-tarjeta-campos">
                                <div className="campo">
                                  <label htmlFor={`${base}-t-res-${fila.clave}`}>Último resumen cerrado</label>
                                  <input
                                    id={`${base}-t-res-${fila.clave}`}
                                    type="text"
                                    inputMode="decimal"
                                    className="monto"
                                    placeholder="0,00"
                                    value={estadoT.resumenSaldo}
                                    onChange={(e) => actualizarTarjeta(fila.clave, { resumenSaldo: e.target.value })}
                                  />
                                </div>
                                <label className="casilla">
                                  <input
                                    type="checkbox"
                                    checked={estadoT.resumenPagado}
                                    onChange={(e) => actualizarTarjeta(fila.clave, { resumenPagado: e.target.checked })}
                                  />
                                  <span>El último resumen ya está pagado</span>
                                </label>
                                <div className="campo">
                                  <label htmlFor={`${base}-t-cons-${fila.clave}`}>Consumos posteriores al cierre</label>
                                  <input
                                    id={`${base}-t-cons-${fila.clave}`}
                                    type="text"
                                    inputMode="decimal"
                                    className="monto"
                                    placeholder="0,00"
                                    value={estadoT.consumosPosteriores}
                                    onChange={(e) => actualizarTarjeta(fila.clave, { consumosPosteriores: e.target.value })}
                                  />
                                </div>
                                {estadoT.cuotas.map((cuota, idx) => (
                                  <div className="apertura-cuota-fila" key={idx}>
                                    <div className="campo">
                                      <label htmlFor={`${base}-t-cuo-imp-${fila.clave}-${idx}`}>Importe de cuota</label>
                                      <input
                                        id={`${base}-t-cuo-imp-${fila.clave}-${idx}`}
                                        type="text"
                                        inputMode="decimal"
                                        className="monto"
                                        placeholder="0,00"
                                        value={cuota.importeCuota}
                                        onChange={(e) => actualizarCuota(fila.clave, idx, 'importeCuota', e.target.value)}
                                      />
                                    </div>
                                    <div className="campo">
                                      <label htmlFor={`${base}-t-cuo-fal-${fila.clave}-${idx}`}>Cuotas que faltan</label>
                                      <input
                                        id={`${base}-t-cuo-fal-${fila.clave}-${idx}`}
                                        type="text"
                                        inputMode="numeric"
                                        className="monto"
                                        value={cuota.faltan}
                                        onChange={(e) => actualizarCuota(fila.clave, idx, 'faltan', e.target.value)}
                                      />
                                    </div>
                                    <button
                                      type="button"
                                      className="boton boton--secundario boton--chico"
                                      onClick={() => quitarCuota(fila.clave, idx)}
                                    >
                                      Quitar
                                    </button>
                                  </div>
                                ))}
                                <div>
                                  <button
                                    type="button"
                                    className="boton boton--secundario boton--chico"
                                    onClick={() => agregarCuota(fila.clave)}
                                  >
                                    Sumar compra en cuotas
                                  </button>
                                </div>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="mov-fila-total">
                    <td>Total</td>
                    <td className="tabla-num monto">{formatearCentavos(totalPasivos)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </section>
      </div>

      {cuentasExtra.length > 0 && (
        <section className="tarjeta" aria-label="Otras cuentas">
          <div className="medio-cabecera">
            <div>
              <h2 className="subtitulo" style={{ marginTop: 0 }}>Otras cuentas (opcional)</h2>
              <p className="ayuda">Sumá sueldos a pagar, préstamos (incluidos en USD) u otros saldos iniciales de tu plan.</p>
            </div>
            <button type="button" className="boton boton--secundario boton--chico" onClick={agregarOtraCuenta}>
              Sumar otra cuenta
            </button>
          </div>
          {otras.length > 0 && (
            <div className="lista-filas">
              {otras.map((linea) => {
                const cta = cuentasPorCodigo.get(linea.cuentaCodigo);
                const centavosOtra = parsearImporteArgentino(linea.importe);
                const convertidoOtra = cta && cta.moneda !== 'ARS' && cotizacion && centavosOtra !== null && centavosOtra > 0n
                  ? convertirUsdACentavosARS(centavosOtra, cotizacion.valor_millonesimas)
                  : null;
                return (
                  <Fragment key={linea.id}>
                  <div className="apertura-otra-fila">
                    <div className="campo">
                      <label htmlFor={`${base}-otra-cta-${linea.id}`}>Cuenta</label>
                      <select
                        id={`${base}-otra-cta-${linea.id}`}
                        value={linea.cuentaCodigo}
                        onChange={(e) => {
                          setOtras((prev) => prev.map((x) => (x.id === linea.id ? { ...x, cuentaCodigo: e.target.value } : x)));
                          invalidarClaves();
                        }}
                      >
                        {cuentasExtra.map((c) => (
                          <option key={c.codigo} value={c.codigo}>
                            {c.codigo} · {c.nombre} ({c.moneda})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="campo">
                      <label htmlFor={`${base}-otra-imp-${linea.id}`}>
                        Saldo {cta ? `(${cta.moneda})` : ''}
                      </label>
                      <input
                        id={`${base}-otra-imp-${linea.id}`}
                        type="text"
                        inputMode="decimal"
                        className="monto"
                        placeholder="0,00"
                        value={linea.importe}
                        onChange={(e) => {
                          setOtras((prev) => prev.map((x) => (x.id === linea.id ? { ...x, importe: e.target.value } : x)));
                          invalidarClaves();
                        }}
                      />
                    </div>
                    <div className="mov-quitar">
                      <button
                        type="button"
                        className="boton boton--secundario boton--chico"
                        onClick={() => {
                          setOtras((prev) => prev.filter((x) => x.id !== linea.id));
                          invalidarClaves();
                        }}
                      >
                        Quitar
                      </button>
                    </div>
                  </div>
                  {cta && cotizacion && convertidoOtra !== null && centavosOtra !== null && (
                    <p className="apertura-detalle">
                      {formatearCentavos(centavosOtra, { moneda: cta.moneda })} × ${' '}
                      {formatearTasa(cotizacion.valor_millonesimas)} ({cotizacion.tipo} del {enArgentino(cotizacion.fecha)},{' '}
                      {cotizacion.origen === 'manual' ? 'manual' : cotizacion.fuente}) = {formatearCentavos(convertidoOtra)}
                    </p>
                  )}
                  </Fragment>
                );
              })}
            </div>
          )}
        </section>
      )}

      <section className="bloque-tinta" aria-label="Resumen de cuadre">
        <div className="apertura-cuadre">
          <div>
            <div className="etiqueta" style={{ color: 'inherit', opacity: 0.75 }}>/ Lo que tenés :</div>
            <div className="apertura-kpi monto">{formatearCentavos(totalActivos)}</div>
          </div>
          <div>
            <div className="etiqueta" style={{ color: 'inherit', opacity: 0.75 }}>/ Lo que debés :</div>
            <div className="apertura-kpi monto">{formatearCentavos(totalPasivos)}</div>
          </div>
          <div>
            <div className="etiqueta" style={{ color: 'inherit', opacity: 0.75 }}>/ Capital (lo que es tuyo) :</div>
            <div className="apertura-kpi monto">{formatearCentavos(capitalCalculado)}</div>
          </div>
        </div>
      </section>

      <section className="tarjeta" aria-label="A dónde va la diferencia">
        <h3 style={{ margin: 0, fontSize: '1.125rem', fontWeight: 500 }}>A dónde va la diferencia</h3>
        <p className="ayuda">
          La diferencia entre lo que tenés y lo que debés va a Capital (3.1.01). Si querés, separá una parte como resultados de años anteriores.
        </p>
        <div className="apertura-separar">
          <label className="casilla">
            <input
              type="checkbox"
              checked={separarResultados}
              onChange={(e) => {
                const marcado = e.target.checked;
                setSepararResultados(marcado);
                if (marcado && !faltaCotizacion && !capitalTexto && !resultadosTexto) {
                  setCapitalTexto(formatearInputCentavos(capitalCalculado));
                  setResultadosTexto('0,00');
                }
                invalidarClaves();
              }}
            />
            <span>Separar resultados de años anteriores (3.2.01)</span>
          </label>

          {separarResultados && (
            <div className="apertura-separar-campos">
              <div className="campo">
                <label htmlFor={`${base}-cap`}>Capital (3.1.01)</label>
                <input
                  id={`${base}-cap`}
                  type="text"
                  inputMode="decimal"
                  className="monto"
                  placeholder="0,00"
                  value={capitalTexto}
                  onChange={(e) => {
                    setCapitalTexto(e.target.value);
                    invalidarClaves();
                  }}
                />
              </div>
              <div className="campo">
                <label htmlFor={`${base}-res`}>Resultados acumulados (3.2.01)</label>
                <input
                  id={`${base}-res`}
                  type="text"
                  inputMode="decimal"
                  className="monto"
                  placeholder="0,00"
                  value={resultadosTexto}
                  onChange={(e) => {
                    setResultadosTexto(e.target.value);
                    invalidarClaves();
                  }}
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {faltaCotizacion ? (
        <div className="aviso aviso--alerta" role="status">
          <strong>Falta la cotización BNA vendedor</strong> entre el {enArgentino(ventanaCotizacion.desde)} y el{' '}
          {enArgentino(ventanaCotizacion.hasta)}: sin ella no se puede cuadrar ni abrir el libro.
          <div className="apertura-cotizacion-manual">
            <div className="campo">
              <label htmlFor={`${base}-cotizacion-manual`}>
                Cotización manual del {enArgentino(ventanaCotizacion.hasta)}
              </label>
              <input
                id={`${base}-cotizacion-manual`}
                type="text"
                inputMode="decimal"
                className="monto"
                placeholder="1200,00"
                value={tasaManual}
                onChange={(e) => {
                  setTasaManual(e.target.value);
                  setErroresCotizacion([]);
                  invalidarClaves();
                }}
              />
              <p className="ayuda">BNA vendedor, con coma decimal y hasta seis decimales.</p>
            </div>
            <button
              type="button"
              className="boton boton--secundario boton--chico"
              disabled={guardandoCotizacion || consultandoCotizacion || !tasaManual.trim()}
              onClick={guardarCotizacionManual}
            >
              {guardandoCotizacion ? 'Guardando cotización…' : 'Guardar cotización'}
            </button>
          </div>
          <Errores mensajes={erroresCotizacion} />
        </div>
      ) : separarResultados && diferenciaCuadre !== 0n ? (
        <div className="aviso aviso--alerta" role="status">
          <strong>La apertura no cuadra por {formatearCentavos(diferenciaCuadre < 0n ? -diferenciaCuadre : diferenciaCuadre)}.</strong>{' '}
          {diferenciaCuadre > 0n
            ? `Al haber le falta: sumá ${formatearCentavos(diferenciaCuadre)} entre Capital y Resultados.`
            : `Al haber le sobra: restá ${formatearCentavos(-diferenciaCuadre)} entre Capital y Resultados.`}
        </div>
      ) : (
        <div className="aviso">
          La apertura cuadra: lo que tenés es igual a lo que debés más tu capital.
        </div>
      )}

      <Errores mensajes={erroresLocales} />
      <Errores mensajes={estadoApertura.errores} />

      <div className="acciones">
        <Link className="boton boton--secundario" href={rutaVolver}>Volver</Link>
        <button type="submit" className="boton boton--fuego" disabled={abriendo}>
          {abriendo ? 'Abriendo el libro…' : 'Abrir el libro'}
        </button>
      </div>
      </CamposActivos>
    </form>
  );
}

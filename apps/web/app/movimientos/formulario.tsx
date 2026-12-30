'use client';

import { useRouter } from 'next/navigation';
import { useActionState, useEffect, useRef, useState } from 'react';

import { convertirUsdACentavosARS, formatearTasa } from '../empezar/primer-dia/dinero';
import { formatearCentavos, nombreMes } from '../formato-dinero';
import {
  consultarCotizacionDeFecha, guardarCotizacionDeFecha, registrarMovimientoManual, registrarSalidaPersona,
  revertirMovimiento, type CotizacionDia, type EstadoAccion,
} from './acciones';
import type { DimensionOpcion } from './dimensiones';

export type CuentaOpcion = {
  id: string;
  codigo: string;
  nombre: string;
  moneda: string | null;
  tipo: string;
  rol: string | null;
  renglon_resultado: string | null;
  bloquea_salida_dolares?: boolean;
};

export type PersonaSalidaOpcion = {
  clave: string;
  tipo: 'socio' | 'beneficiario';
  id: string;
  nombre: string;
  es_titular: boolean;
  opciones: { valor: string; etiqueta: string }[];
};

type FilaManual = {
  id: number;
  cuentaId: string;
  debe: string;
  haber: string;
  sucursalId: string;
  turnoId: string;
  motivoComun: string;
};

const filaVacia = (id: number): FilaManual => ({ id, cuentaId: '', debe: '', haber: '', sucursalId: '', turnoId: '', motivoComun: '' });
const esCuentaResultado = (cuenta?: CuentaOpcion) => cuenta?.tipo === 'ingreso' || cuenta?.tipo === 'egreso';
const esVenta = (cuenta?: CuentaOpcion) =>
  ['ventas_salon', 'ventas_delivery', 'descuentos_apps'].includes(cuenta?.renglon_resultado ?? '');
const mesCapital = (mes: string) => { const n = nombreMes(mes); return n.charAt(0).toUpperCase() + n.slice(1); };

function parsearCentavosSeguro(texto: string): bigint | null {
  const limpio = texto.trim();
  if (!limpio) return 0n;
  const partes = /^(\d{1,15})(?:,(\d{1,2}))?$/.exec(limpio);
  if (!partes) return null;
  return BigInt(partes[1]) * 100n + BigInt((partes[2] ?? '').padEnd(2, '0'));
}

function tasaEditable(valor: string): string {
  const tasa = BigInt(valor);
  let dec = (tasa % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  if (dec.length < 2) dec = dec.padEnd(2, '0');
  return `${tasa / 1_000_000n},${dec}`;
}

const estadoInicial: EstadoAccion = { error: null };

export function FormularioMovimientoManual({
  libroId,
  sujetoId,
  esDueno,
  monedaBase = 'ARS',
  fechaPorDefecto,
  cuentas,
  cuentasMedio = cuentas,
  personas = [],
  sucursales = [],
  turnos = [],
  cerrados = [],
  hayDimensiones = false,
  fudoPuntoVenta = false,
  mesesFudo = [],
}: {
  libroId: string;
  sujetoId: string;
  esDueno: boolean;
  monedaBase?: string;
  fechaPorDefecto: string;
  cuentas: CuentaOpcion[];
  cuentasMedio?: CuentaOpcion[];
  personas?: PersonaSalidaOpcion[];
  sucursales?: DimensionOpcion[];
  turnos?: DimensionOpcion[];
  cerrados?: string[];
  hayDimensiones?: boolean;
  fudoPuntoVenta?: boolean;
  mesesFudo?: string[];
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [modo, setModo] = useState<'cuentas' | 'persona'>('cuentas');
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [clavePersona, setClavePersona] = useState(() => crypto.randomUUID());
  const [personaClave, setPersonaClave] = useState('');
  const [medioSalida, setMedioSalida] = useState('');
  const [clasificacion, setClasificacion] = useState('');
  const [fecha, setFecha] = useState(fechaPorDefecto);
  const [fechaSalida, setFechaSalida] = useState(fechaPorDefecto);
  const [motivoGeneral, setMotivoGeneral] = useState('');
  const [filas, setFilas] = useState<FilaManual[]>(() => [filaVacia(1), filaVacia(2)]);
  const [estado, enviar, enviando] = useActionState(registrarMovimientoManual, estadoInicial);
  const [estadoPersona, enviarPersona, enviandoPersona] = useActionState(registrarSalidaPersona, estadoInicial);
  const [cotizacion, setCotizacion] = useState<CotizacionDia | null>(null);
  const [cotizando, setCotizando] = useState(false);
  const [errorCotizacion, setErrorCotizacion] = useState<string | null>(null);
  const [tasaManual, setTasaManual] = useState('');
  const [claveCotizacion, setClaveCotizacion] = useState(() => crypto.randomUUID());
  const [guardandoCotizacion, setGuardandoCotizacion] = useState(false);
  const [cambiandoCotizacion, setCambiandoCotizacion] = useState(false);
  const consultaCotizacionRef = useRef(0);

  const personaElegida = personas.find((p) => p.clave === personaClave) ?? null;
  const cuentasPorId = new Map(cuentas.map((c) => [c.id, c]));
  const monedaDe = (c?: CuentaOpcion) => c?.moneda ?? monedaBase;
  const esExtranjera = (c?: CuentaOpcion) => !!c && monedaDe(c) !== monedaBase;
  const etiquetaMoneda = (c?: CuentaOpcion) => (esExtranjera(c) ? monedaDe(c) : '$');
  const fechaCorta = (f: string) => f.split('-').reverse().join('/');
  const hayUsd = filas.some((f) => esExtranjera(cuentasPorId.get(f.cuentaId)));
  const mesFecha = fecha.slice(0, 7), mesSalida = fechaSalida.slice(0, 7);
  const ocultaCajaLocal = (mes: string) => fudoPuntoVenta || mesesFudo.includes(mes);
  const sinCajaLocalCuentas = ocultaCajaLocal(mesFecha), sinCajaLocalSalida = ocultaCajaLocal(mesSalida);
  const cuentasDelMes = cuentas.filter((c) => !(sinCajaLocalCuentas && c.rol === 'caja'));
  const mediosDelMes = cuentasMedio.filter((c) => !(sinCajaLocalSalida && c.rol === 'caja'));
  const mesCerrado = cerrados.includes(mesFecha), mesCerradoSalida = cerrados.includes(mesSalida);
  const varias = sucursales.filter((s) => s.activa).length > 1;

  useEffect(() => {
    setTasaManual('');
    setErrorCotizacion(null);
    setClaveCotizacion(crypto.randomUUID());
    setCambiandoCotizacion(false);
  }, [fecha]);

  useEffect(() => {
    if (!abierto || !hayUsd || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return;
    const consulta = ++consultaCotizacionRef.current;
    setCotizando(true);
    setCotizacion(null);
    consultarCotizacionDeFecha(sujetoId, fecha).then((r) => {
      if (consultaCotizacionRef.current !== consulta) return;
      setCotizacion(r.cotizacion);
      setErrorCotizacion(r.error ?? null);
      setCotizando(false);
    }).catch(() => {
      if (consultaCotizacionRef.current !== consulta) return;
      setCotizacion(null);
      setErrorCotizacion('No pudimos consultar la cotización. Probá de nuevo.');
      setCotizando(false);
    });
    return () => { consultaCotizacionRef.current++; };
  }, [abierto, hayUsd, fecha, sujetoId]);

  useEffect(() => {
    if (estado.asientoId) {
      setAbierto(false);
      setClave(crypto.randomUUID());
      setFecha(fechaPorDefecto);
      setMotivoGeneral('');
      setFilas([filaVacia(1), filaVacia(2)]);
      router.push(`/movimientos?${new URLSearchParams({ libro: libroId, asiento: estado.asientoId })}`);
    }
  }, [estado.asientoId, fechaPorDefecto, libroId, router]);

  useEffect(() => {
    if (estadoPersona.asientoId) {
      setAbierto(false);
      setClavePersona(crypto.randomUUID());
      setPersonaClave('');
      setMedioSalida('');
      setClasificacion('');
      setFechaSalida(fechaPorDefecto);
      router.push(`/movimientos?${new URLSearchParams({ libro: libroId, asiento: estadoPersona.asientoId })}`);
    }
  }, [estadoPersona.asientoId, libroId, router]);

  const cotizacionDelDia = cotizacion && cotizacion.fecha === fecha ? cotizacion : null;
  let totalDebe = 0n;
  let totalHaber = 0n;
  let hayInvalido = false;
  let haySalidaBloqueada = false;
  for (const fila of filas) {
    const cuenta = cuentasPorId.get(fila.cuentaId);
    const extranjera = esExtranjera(cuenta);
    const d = parsearCentavosSeguro(fila.debe);
    const h = parsearCentavosSeguro(fila.haber);
    if (d === null || h === null) {
      hayInvalido = true;
      continue;
    }
    if (extranjera && cuenta?.bloquea_salida_dolares && h > 0n) haySalidaBloqueada = true;
    if (extranjera) {
      if (!cotizacionDelDia) continue;
      const dPesos = convertirUsdACentavosARS(d, cotizacionDelDia.valor_millonesimas);
      const hPesos = convertirUsdACentavosARS(h, cotizacionDelDia.valor_millonesimas);
      if (dPesos === null || hPesos === null) {
        hayInvalido = true;
        continue;
      }
      totalDebe += dPesos;
      totalHaber += hPesos;
    } else {
      totalDebe += d;
      totalHaber += h;
    }
  }
  const sinCotizacion = hayUsd && (!cotizacionDelDia || cotizando);
  const totalesEnRaya = haySalidaBloqueada || sinCotizacion;
  const diferencia = totalDebe - totalHaber;
  const guardarDeshabilitado = enviando || mesCerrado || haySalidaBloqueada || sinCotizacion
    || cambiandoCotizacion || guardandoCotizacion;

  useEffect(() => {
    if (cambiandoCotizacion && (!hayUsd || haySalidaBloqueada)) {
      setCambiandoCotizacion(false);
      setTasaManual('');
      setErrorCotizacion(null);
    }
  }, [cambiandoCotizacion, hayUsd, haySalidaBloqueada]);

  async function guardarCotizacion() {
    if (guardandoCotizacion) return;
    setGuardandoCotizacion(true);
    setErrorCotizacion(null);
    try {
      const r = await guardarCotizacionDeFecha(sujetoId, fecha, tasaManual, claveCotizacion);
      if (r.cotizacion) {
        setCotizacion(r.cotizacion);
        setTasaManual('');
        setClaveCotizacion(crypto.randomUUID());
        setCambiandoCotizacion(false);
      } else {
        setErrorCotizacion(r.error ?? 'No pudimos guardar la cotización. Probá de nuevo.');
      }
    } catch {
      setErrorCotizacion('No pudimos guardar la cotización. Probá de nuevo.');
    } finally {
      setGuardandoCotizacion(false);
    }
  }

  function actualizar(id: number, campo: 'cuentaId' | 'debe' | 'haber', valor: string) {
    setFilas((actual) => actual.map((f) => (f.id === id ? { ...f, [campo]: valor } : f)));
  }

  function elegirCuenta(id: number, valor: string) {
    const cuenta = cuentasPorId.get(valor);
    setFilas((actual) => actual.map((f) => (f.id !== id ? f : {
      ...f, cuentaId: valor,
      ...(esCuentaResultado(cuenta) ? {} : { sucursalId: '', turnoId: '', motivoComun: '' }),
      ...(f.sucursalId === '__comun' && cuenta?.rol !== 'cmv' ? { sucursalId: '' } : {}),
    })));
  }
  function cambiarDimension(id: number, campo: 'sucursalId' | 'turnoId' | 'motivoComun', valor: string) {
    setFilas((actual) => actual.map((f) => (f.id === id ? { ...f, [campo]: valor } : f)));
  }

  function cambiarFechaCuentas(nueva: string) {
    setFecha(nueva);
    if (!ocultaCajaLocal(nueva.slice(0, 7))) return;
    setFilas((actual) => actual.map((f) => cuentas.some((c) => c.id === f.cuentaId && c.rol === 'caja')
      ? { ...f, cuentaId: '' } : f));
  }

  function cambiarFechaSalida(nueva: string) {
    setFechaSalida(nueva);
    if (!ocultaCajaLocal(nueva.slice(0, 7)) || !cuentasMedio.some((c) => c.id === medioSalida && c.rol === 'caja')) return;
    setMedioSalida('');
  }

  function agregarFila() {
    setFilas((actual) => [...actual, filaVacia((actual.at(-1)?.id ?? 0) + 1)]);
  }

  function quitarFila(id: number) {
    setFilas((actual) => (actual.length > 2 ? actual.filter((f) => f.id !== id) : actual));
  }

  function abrirCambioCotizacion() {
    if (!cotizacionDelDia) return;
    setTasaManual(tasaEditable(cotizacionDelDia.valor_millonesimas));
    setErrorCotizacion(null);
    setClaveCotizacion(crypto.randomUUID());
    setCambiandoCotizacion(true);
  }

  function cerrarCambioCotizacion() {
    const teniaError = !!errorCotizacion;
    setCambiandoCotizacion(false);
    setTasaManual('');
    setErrorCotizacion(null);
    if (!teniaError) return;
    const consulta = ++consultaCotizacionRef.current;
    setCotizando(true);
    consultarCotizacionDeFecha(sujetoId, fecha).then((r) => {
      if (consultaCotizacionRef.current !== consulta) return;
      setCotizacion(r.cotizacion);
      setErrorCotizacion(r.error ?? null);
      setCotizando(false);
    }).catch(() => {
      if (consultaCotizacionRef.current !== consulta) return;
      setErrorCotizacion('No pudimos consultar la cotización. Probá de nuevo.');
      setCotizando(false);
    });
  }

  const formularioCotizacionManual = (
    <div className="mov-cotizacion-manual">
      <div className="campo">
        <label htmlFor="cotizacion-manual-fecha">Cotización manual del {fechaCorta(fecha)}</label>
        <input id="cotizacion-manual-fecha" type="text" inputMode="decimal" placeholder="1200,00" value={tasaManual}
          disabled={guardandoCotizacion}
          onChange={(e) => {
            setTasaManual(e.target.value);
            if (errorCotizacion) { setErrorCotizacion(null); setClaveCotizacion(crypto.randomUUID()); }
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (tasaManual.trim()) void guardarCotizacion(); } }} />
        <p className="ayuda">BNA vendedor, con coma decimal y hasta seis decimales.</p>
      </div>
      <button type="button" className="boton boton--secundario boton--chico"
        disabled={guardandoCotizacion || !tasaManual.trim()} onClick={guardarCotizacion}>
        {guardandoCotizacion ? 'Guardando cotización…' : 'Guardar cotización'}
      </button>
    </div>
  );

  return (
    <section className="tarjeta" aria-labelledby="titulo-carga-manual">
      <div className="mov-cabecera-bloque">
        <div>
          <p className="etiqueta">/ Carga manual :</p>
          <h2 id="titulo-carga-manual">Cargar movimiento a mano</h2>
        </div>
        <button
          type="button"
          className="boton boton--secundario boton--chico"
          onClick={() => setAbierto((v) => !v)}
          aria-expanded={abierto}
        >
          {abierto ? 'Cerrar formulario' : 'Nuevo movimiento manual'}
        </button>
      </div>

      {abierto && (
        <>
          {personas.length > 0 && (
            <div className="bandeja-botones" role="tablist" aria-label="Tipo de carga manual">
              <button
                type="button"
                role="tab"
                aria-selected={modo === 'cuentas'}
                className={`boton boton--chico ${modo === 'cuentas' ? '' : 'boton--secundario'}`}
                onClick={() => setModo('cuentas')}
              >
                Movimiento entre cuentas
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={modo === 'persona'}
                className={`boton boton--chico ${modo === 'persona' ? '' : 'boton--secundario'}`}
                onClick={() => setModo('persona')}
              >
                Salida a una persona
              </button>
            </div>
          )}

          {modo === 'persona' && personas.length > 0 ? (
            <form action={enviarPersona} className="mov-form-manual">
              <input type="hidden" name="libro_id" value={libroId} />
              <input type="hidden" name="clave" value={clavePersona} />

              <div className="mov-campos-cabecera">
                <div className="campo">
                  <label htmlFor="salida-fecha">Fecha</label>
                  <input id="salida-fecha" name="fecha" type="date" value={fechaSalida} onChange={(e) => cambiarFechaSalida(e.target.value)} required />
                </div>
                <div className="campo">
                  <label htmlFor="salida-persona">Persona</label>
                  <select
                    id="salida-persona"
                    name="persona"
                    value={personaClave}
                    onChange={(e) => {
                      setPersonaClave(e.target.value);
                      setClasificacion('');
                    }}
                    required
                  >
                    <option value="">Elegí una persona</option>
                    {personas.map((p) => (
                      <option key={p.clave} value={p.clave}>
                        {p.es_titular ? `${p.nombre} (titular)` : p.nombre}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {personaElegida && personaElegida.opciones.length > 0 && (
                <fieldset className="campo">
                  <legend>¿Qué es esto para {personaElegida.nombre}?</legend>
                  <div className="bandeja-botones">
                    {personaElegida.opciones.map((op) => (
                      <label key={op.valor}>
                        <input
                          type="radio"
                          name="clasificacion"
                          value={op.valor}
                          checked={clasificacion === op.valor}
                          onChange={(e) => setClasificacion(e.target.value)}
                          required
                        />{' '}
                        {op.etiqueta}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <div className="mov-campos-cabecera">
                <div className="campo">
                  <label htmlFor="salida-medio">Sale de (Caja o Banco)</label>
                  <select id="salida-medio" name="cuenta_medio_id" value={medioSalida}
                    onChange={(e) => setMedioSalida(e.target.value)} required>
                    <option value="">Elegí una cuenta</option>
                    {mediosDelMes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.moneda ?? monedaBase} · {c.codigo} {c.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor="salida-importe">Importe ($)</label>
                  <input id="salida-importe" name="importe" type="text" inputMode="decimal" placeholder="0,00" required />
                </div>
              </div>
              {cuentas.some((c) => esExtranjera(c)) && (
                <p className="ayuda">Las cuentas en dólares no se ofrecen acá: la salida a una persona va en pesos.</p>
              )}
              {sinCajaLocalSalida && (
                <p className="ayuda">Para salidas desde la caja local, cargalas en Fudo y asignalas en la Bandeja.</p>
              )}

              <div className="campo">
                <label htmlFor="salida-motivo">Motivo (opcional)</label>
                <input id="salida-motivo" name="motivo" type="text" maxLength={300} placeholder="Ej. Retiro en efectivo" />
              </div>

              {mesCerradoSalida && <p className="aviso aviso--alerta" role="alert">{mesCapital(mesSalida)} está cerrado: no acepta movimientos ni cambios de sucursal o turno. Elegí una fecha de un mes abierto.</p>}
              {estadoPersona.error && <p className="aviso aviso--alerta" role="alert">{estadoPersona.error}</p>}

              <div className="acciones">
                <button type="submit" className="boton boton--tinta" disabled={enviandoPersona || mesCerradoSalida}>
                  {enviandoPersona ? 'Guardando…' : 'Guardar salida'}
                </button>
              </div>
            </form>
          ) : (
        <form action={enviar} className="mov-form-manual"
          onKeyDown={(e) => {
            if (e.key === 'Enter' && guardarDeshabilitado && e.target instanceof HTMLInputElement) e.preventDefault();
          }}>
          <input type="hidden" name="libro_id" value={libroId} />
          <input type="hidden" name="clave" value={clave} />

          <div className="mov-campos-cabecera">
            <div className="campo">
              <label htmlFor="manual-fecha">Fecha</label>
              <input id="manual-fecha" name="fecha" type="date" value={fecha} onChange={(e) => cambiarFechaCuentas(e.target.value)} required />
            </div>
            <div className="campo">
              <label htmlFor="manual-motivo">Motivo</label>
              <input id="manual-motivo" name="motivo" type="text" maxLength={300} value={motivoGeneral}
                onChange={(e) => setMotivoGeneral(e.target.value)} placeholder="Ej. Pago de mantenimiento en efectivo" required />
            </div>
          </div>

          {mesCerrado && <p className="aviso aviso--alerta" role="alert">{mesCapital(mesFecha)} está cerrado: no acepta movimientos ni cambios de sucursal o turno. Elegí una fecha de un mes abierto.</p>}
          {sinCajaLocalCuentas && <p className="ayuda">La caja local solo se mueve desde Fudo y la Bandeja, o por arqueo.</p>}

          {haySalidaBloqueada && (
            <div className="aviso aviso--alerta" role="alert" aria-label="Salida de dólares no disponible">
              <strong>Todavía no se puede registrar la salida de dólares</strong>
              <p>
                Vender o pagar con dólares todavía no está disponible. No lo cargues como si fueran pesos. Tampoco podés
                pasarlos a otra caja ni depositarlos por ahora. Si cargaste mal una entrada, anulala y cargala de nuevo.
              </p>
            </div>
          )}

          <div className="mov-renglones">
            {filas.map((fila, indice) => {
              const cuenta = cuentasPorId.get(fila.cuentaId), resultado = esCuentaResultado(cuenta), comun = fila.sucursalId === '__comun';
              const extranjera = esExtranjera(cuenta), etiqueta = etiquetaMoneda(cuenta);
              return (
              <div key={fila.id} className="mov-renglon-grid">
                <input type="hidden" name="cotizacion_id" value={extranjera ? cotizacionDelDia?.id ?? '' : ''} />
                <div className="campo">
                  <label htmlFor={`cuenta-${fila.id}`}>Cuenta (renglón {indice + 1})</label>
                  <select
                    id={`cuenta-${fila.id}`}
                    name="cuenta_id"
                    value={fila.cuentaId}
                    onChange={(e) => elegirCuenta(fila.id, e.target.value)}
                    required
                  >
                    <option value="">Elegí una cuenta</option>
                    {cuentasDelMes.map((c) => (
                      <option key={c.id} value={c.id}>
                        {monedaDe(c)} · {c.codigo} {c.nombre}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="campo">
                  <label htmlFor={`debe-${fila.id}`}>Debe ({etiqueta})</label>
                  <input
                    id={`debe-${fila.id}`}
                    name="debe"
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={fila.debe}
                    onChange={(e) => actualizar(fila.id, 'debe', e.target.value)}
                  />
                </div>
                <div className="campo">
                  <label htmlFor={`haber-${fila.id}`}>Haber ({etiqueta})</label>
                  <input
                    id={`haber-${fila.id}`}
                    name="haber"
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={fila.haber}
                    onChange={(e) => actualizar(fila.id, 'haber', e.target.value)}
                  />
                </div>
                <div className="mov-quitar">
                  {filas.length > 2 && (
                    <button
                      type="button"
                      className="boton boton--secundario boton--chico"
                      onClick={() => quitarFila(fila.id)}
                    >
                      Quitar
                    </button>
                  )}
                </div>
                {hayDimensiones && resultado ? (
                  <div className="mov-dim-fila">
                    <div className="campo"><label htmlFor={`sucursal-${fila.id}`}>Sucursal</label>
                      <select id={`sucursal-${fila.id}`} name="sucursal_id" value={fila.sucursalId} onChange={(e) => cambiarDimension(fila.id, 'sucursalId', e.target.value)}>
                        <option value="">{esVenta(cuenta) || cuenta?.rol === 'cmv' ? 'Sin asignar' : 'Total (común a todas)'}</option>
                        {sucursales.filter((s) => s.activa || s.id === fila.sucursalId).map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                        {cuenta?.rol === 'cmv' && (varias || comun) && <option value="__comun">Común a todos los locales</option>}
                      </select></div>
                    <div className="campo"><label htmlFor={`turno-${fila.id}`}>Turno</label>
                      <select id={`turno-${fila.id}`} name="turno_id" value={fila.turnoId} onChange={(e) => cambiarDimension(fila.id, 'turnoId', e.target.value)}>
                        <option value="">{esVenta(cuenta) ? 'Sin turno' : 'Total (todos los turnos)'}</option>
                        {turnos.filter((t) => t.activa || t.id === fila.turnoId).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
                      </select></div>
                    {comun ? (
                      <div className="campo"><label htmlFor={`motivo-comun-${fila.id}`}>Por qué es común</label>
                        <input id={`motivo-comun-${fila.id}`} name="motivo_comun" type="text" maxLength={300} required value={fila.motivoComun}
                          onChange={(e) => cambiarDimension(fila.id, 'motivoComun', e.target.value)} placeholder="Ej. Se compra junto para todos los locales" />
                        <p className="ayuda">Obligatorio. Se reparte según las ventas del mes y no da aviso.</p></div>
                    ) : <input type="hidden" name="motivo_comun" value="" />}
                    <p className="ayuda mov-dim-ayuda">{cuenta?.rol === 'cmv' && (varias || comun)
                      ? 'Si la compra es de un solo local, elegí esa sucursal. Si es de todos, marcala como común.'
                      : 'Con «Total», el importe se reparte según las ventas del mes. Si es de un solo local, como el alquiler, elegí esa sucursal.'}</p>
                  </div>
                ) : hayDimensiones ? ['sucursal_id', 'turno_id', 'motivo_comun'].map((campo) => (
                  <input key={campo} type="hidden" name={campo} value="" />
                )) : null}
              </div>
              );
            })}

            {hayUsd && !haySalidaBloqueada && (
              <div className="mov-cotizacion" aria-label="Cotización aplicada">
                <div className="mov-cotizacion-cab">
                  <p className="etiqueta">/ Cotización :</p>
                  {esDueno && !cotizando && cotizacionDelDia && !cambiandoCotizacion && (
                    <button type="button" className="enlace" onClick={abrirCambioCotizacion}>Cambiar cotización</button>
                  )}
                </div>
                {cotizando ? (
                  <p className="ayuda">Consultando la cotización del {fechaCorta(fecha)}…</p>
                ) : cotizacionDelDia ? (
                  <>
                    <div className="mov-cotizacion-linea">
                      <strong>{cotizacionDelDia.tipo}</strong>
                      <span>Fecha: {fechaCorta(cotizacionDelDia.fecha)}</span>
                      <span>Origen: {cotizacionDelDia.origen === 'manual' ? 'carga manual' : cotizacionDelDia.fuente}</span>
                    </div>
                    {filas.map((fila) => {
                      const cuenta = cuentasPorId.get(fila.cuentaId);
                      if (!esExtranjera(cuenta)) return null;
                      const d = parsearCentavosSeguro(fila.debe) ?? 0n, h = parsearCentavosSeguro(fila.haber) ?? 0n;
                      const monto = d > 0n ? d : h;
                      if (monto <= 0n) return null;
                      const equivalente = convertirUsdACentavosARS(monto, cotizacionDelDia.valor_millonesimas);
                      return (
                        <p key={fila.id} className="mov-cotizacion-equivalente">
                          <span>{formatearCentavos(monto, { moneda: monedaDe(cuenta) })} × $ {formatearTasa(cotizacionDelDia.valor_millonesimas)}</span>{' '}
                          <strong>= {equivalente !== null ? formatearCentavos(equivalente) : '—'}</strong>
                        </p>
                      );
                    })}
                    <p className="ayuda">
                      El equivalente en pesos se muestra antes de guardar y se vuelve a calcular al registrar. El asiento
                      cuadra en pesos y guarda el importe en USD, la cotización usada y su equivalente.
                    </p>
                    {esDueno && cambiandoCotizacion && (
                      <div className="mov-cotizacion-cambio" aria-label="Cambiar cotización del día">
                        {errorCotizacion && <p className="ayuda" role="alert">{errorCotizacion}</p>}
                        {formularioCotizacionManual}
                        <button type="button" className="enlace" onClick={cerrarCambioCotizacion} disabled={guardandoCotizacion}>Cancelar</button>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <p className="aviso aviso--alerta" role="alert">
                      <strong>No hay cotización para el {fechaCorta(fecha)}.</strong> Cargá la cotización de ese día. Sin cotización no se registra el movimiento.
                    </p>
                    {errorCotizacion && <p className="ayuda" role="alert">{errorCotizacion}</p>}
                    <p className="ayuda">No se completa con el número en dólares ni con una cotización de otro día.</p>
                    {esDueno ? formularioCotizacionManual : (
                      <p className="ayuda">La cotización de este día la carga la persona dueña.</p>
                    )}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="mov-pie-manual">
            <button type="button" className="boton boton--secundario boton--chico" onClick={agregarFila}>
              Agregar renglón
            </button>
            <div className="mov-totales-vivos" aria-live="polite">
              <span>Debe: <strong className="monto">{hayInvalido || totalesEnRaya ? '—' : formatearCentavos(totalDebe)}</strong></span>
              <span>Haber: <strong className="monto">{hayInvalido || totalesEnRaya ? '—' : formatearCentavos(totalHaber)}</strong></span>
              <span>
                Diferencia:{' '}
                <strong className={`monto${!hayInvalido && !totalesEnRaya && diferencia !== 0n ? ' bandeja-egreso' : ''}`}>
                  {totalesEnRaya ? '—' : hayInvalido ? 'Revisá el formato (coma decimal)' : formatearCentavos(diferencia)}
                </strong>
              </span>
            </div>
          </div>

          {estado.error && <p className="aviso aviso--alerta" role="alert">{estado.error}</p>}

          <div className="acciones">
            <button type="submit" className="boton boton--tinta" disabled={guardarDeshabilitado}>
              {enviando ? 'Guardando…' : 'Guardar movimiento'}
            </button>
            {haySalidaBloqueada && <span className="ayuda">Se habilita cuando vender o pagar con dólares esté disponible.</span>}
            {sinCotizacion && !haySalidaBloqueada && <span className="ayuda">Se habilita cuando haya una cotización para la fecha.</span>}
          </div>
        </form>
          )}
        </>
      )}
    </section>
  );
}

export function FormularioReversa({
  libroId,
  asientoId,
  numeroAsiento,
  fechaPorDefecto,
}: {
  libroId: string;
  asientoId: string;
  numeroAsiento: number;
  fechaPorDefecto: string;
}) {
  const router = useRouter();
  const [abierto, setAbierto] = useState(false);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [estado, enviar, enviando] = useActionState(revertirMovimiento, estadoInicial);

  useEffect(() => {
    if (estado.asientoId) {
      setAbierto(false);
      setClave(crypto.randomUUID());
      router.push(`/movimientos?${new URLSearchParams({ libro: libroId, asiento: estado.asientoId })}`);
    }
  }, [estado.asientoId, libroId, router]);

  return (
    <div className="mov-reversa">
      <p className="ayuda">
        Un asiento registrado no se edita ni se borra (G1). Para corregir el asiento #{numeroAsiento}, registrá su reversa.
      </p>
      {!abierto ? (
        <button
          type="button"
          className="boton boton--secundario"
          onClick={() => setAbierto(true)}
        >
          Corregir con reversa
        </button>
      ) : (
        <form action={enviar} className="mov-form-reversa">
          <input type="hidden" name="asiento_id" value={asientoId} />
          <input type="hidden" name="clave" value={clave} />
          <div className="mov-campos-cabecera">
            <div className="campo">
              <label htmlFor="reversa-fecha">Fecha de la reversa</label>
              <input id="reversa-fecha" name="fecha" type="date" defaultValue={fechaPorDefecto} required />
            </div>
            <div className="campo">
              <label htmlFor="reversa-motivo">Motivo de la reversa</label>
              <input
                id="reversa-motivo"
                name="motivo"
                type="text"
                maxLength={300}
                defaultValue={`Reversa del asiento #${numeroAsiento}`}
                required
              />
            </div>
          </div>
          {estado.error && <p className="aviso aviso--alerta" role="alert">{estado.error}</p>}
          <div className="bandeja-botones">
            <button type="submit" className="boton boton--tinta" disabled={enviando}>
              {enviando ? 'Registrando reversa…' : 'Confirmar reversa'}
            </button>
            <button
              type="button"
              className="boton boton--secundario"
              onClick={() => setAbierto(false)}
              disabled={enviando}
            >
              Cancelar
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

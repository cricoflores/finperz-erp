'use client';
import type { VistaPreviaInicio } from '@finperz/motor';
import Link from 'next/link';
import { useState } from 'react';
import { Errores, Opciones } from '../../empezar/controles';
import { cargarCotizacionManual, consultarCotizacionParaFecha } from '../../empezar/primer-dia/acciones';
import { convertirUsdACentavosARS, fechaEnArgentino as enArgentino, formatearTasa, parsearImporteArgentino, sumarDiasAFecha, type CotizacionAperturaVista } from '../../empezar/primer-dia/dinero';
import { formatearCentavos } from '../../formato-dinero';
import { confirmarCambioInicio, previsualizarInicio } from './acciones';
import './estilos-inicio-libro.css';
export type FilaInicio = { clave: string; codigo: string; nombre: string; padre: string; carga: 'saldo' | 'fijo' | 'tarjeta'; lado: 'debe' | 'haber'; nueva: boolean; uso_mixto: boolean; fijo_centavos?: string; stock_modo?: string | null };
export type CuentaExtra = { codigo: string; nombre: string; moneda: string };
type Bloqueo = { codigo: string; mensaje: string };
type Paso = 'entrada' | 'fecha' | 'saldos' | 'bloqueo' | 'preview' | 'confirmar' | 'listo';
const BLOQUEOS_MES = ['meses_cerrados', 'libro_sin_abrir'];
const BLOQUEOS_SALDOS = ['solo_otro_titular', 'espejo_descalzado', 'cambio_inicio_deja_negativo', 'espejo_negativo', 'espejo_sin_cuenta', 'espejo_no_ajustado'];
const nuevoUuid = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : '00000000-0000-4000-8000-000000000000');
const importe = (texto: string, negativo = false) => (texto.trim() === '' ? null : parsearImporteArgentino(texto, { permitirNegativo: negativo }));
const capitalizar = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
function PasosCambio({ actual }: { actual: 1 | 2 | 3 }) {
  return (
    <ol className="pasos inicio-pasos" aria-label="Pasos del cambio de fecha">
      {['1 · Fecha', '2 · Saldos', '3 · Vista previa'].map((nombre, i) => (
        <li key={nombre} className={i + 1 < actual ? 'hecho' : i + 1 === actual ? 'actual' : undefined} aria-current={i + 1 === actual ? 'step' : undefined}>
          <span className="segmento" aria-hidden="true" /><span className="nombre-del-paso">{nombre}</span>
        </li>
      ))}
    </ol>
  );
}
function TextoUsd({ texto, cotizacion }: { texto: string; cotizacion: CotizacionAperturaVista | null }) {
  const centavos = importe(texto);
  if (!cotizacion || centavos === null || centavos <= 0n) return null;
  const pesos = convertirUsdACentavosARS(centavos, cotizacion.valor_millonesimas);
  if (pesos === null) return null;
  return <p className="ayuda">{formatearCentavos(centavos, { moneda: 'USD' })} × $ {formatearTasa(cotizacion.valor_millonesimas)} ({cotizacion.tipo} del {enArgentino(cotizacion.fecha)}, {cotizacion.origen === 'manual' ? 'manual' : cotizacion.fuente}) = {formatearCentavos(pesos)}</p>;
}
type Props = {
  libroId: string; sujetoId: string; negocio: string; fechaActual: string; filas: FilaInicio[];
  cuentas: VistaPreviaInicio['cuentas']; cuentasExtra: CuentaExtra[]; bloqueosIniciales: Bloqueo[];
  condicionFiscal: { condicion?: string; desde?: string } | null; stockInicial: boolean;
};
export function VistaInicioLibro({ libroId, sujetoId, negocio, fechaActual, filas, cuentas, cuentasExtra, bloqueosIniciales, condicionFiscal, stockInicial }: Props) {
  const [paso, setPaso] = useState<Paso>(() => (bloqueosIniciales.length ? 'bloqueo' : 'entrada'));
  const [bloqueos, setBloqueos] = useState<Bloqueo[]>(bloqueosIniciales);
  const [error, setError] = useState<string | null>(null); const [errores, setErrores] = useState<string[]>([]);
  const [enviando, setEnviando] = useState(false); const [confirmaFinal, setConfirmaFinal] = useState(false);
  const [fechaNueva, setFechaNueva] = useState(''); const [fechaAplicada, setFechaAplicada] = useState('');
  const [saldos, setSaldos] = useState<Record<string, string>>({}); const [extrasFijos, setExtrasFijos] = useState<Record<string, string>>({});
  const [tarjetas, setTarjetas] = useState<Record<string, { total: string; motivo: string }>>({});
  const [extras, setExtras] = useState<{ codigo: string; importe: string }[]>([]);
  const [stockModo, setStockModo] = useState<'recontar' | 'despues'>(stockInicial ? 'despues' : 'recontar');
  const [stockTexto, setStockTexto] = useState(''); const [capitalTexto, setCapitalTexto] = useState(''); const [resultadosTexto, setResultadosTexto] = useState('');
  const [confirmaCondicion, setConfirmaCondicion] = useState(false);
  const [cotizacion, setCotizacion] = useState<CotizacionAperturaVista | null>(null); const [ventana, setVentana] = useState<{ desde: string; hasta: string } | null>(null);
  const [tasaManual, setTasaManual] = useState(''); const [erroresCotizacion, setErroresCotizacion] = useState<string[]>([]); const [cotizando, setCotizando] = useState(false);
  const [vistaPrevia, setVistaPrevia] = useState<VistaPreviaInicio | null>(null); const [datosAprobados, setDatosAprobados] = useState<Record<string, unknown> | null>(null);
  const [clave, setClave] = useState(nuevoUuid); const [resultado, setResultado] = useState<Record<string, unknown> | null>(null);
  const maxFecha = sumarDiasAFecha(fechaActual, -1);
  const filasSaldo = filas.filter((f) => f.carga === 'saldo'), filasTarjeta = filas.filter((f) => f.carga === 'tarjeta');
  const filaStock = filas.find((f) => f.carga === 'fijo' && f.clave === 'stock') ?? filas.find((f) => f.carga === 'fijo');
  const codigosFilas = new Set(filas.map((f) => f.codigo));
  const cuentasViejas = cuentas.filter((c) => !codigosFilas.has(c.codigo) && !['3.1.01', '3.2.01'].includes(c.codigo));
  const tieneResultados = cuentas.some((c) => c.codigo === '3.2.01');
  const porCodigo = new Map(cuentas.map((c) => [c.codigo, c]));
  const monedaDe = (codigo: string) => porCodigo.get(codigo)?.moneda ?? cuentasExtra.find((c) => c.codigo === codigo)?.moneda ?? 'ARS';
  const nombreDe = (codigo: string) => porCodigo.get(codigo)?.nombre ?? cuentasExtra.find((c) => c.codigo === codigo)?.nombre ?? codigo;
  const antesDe = (codigo: string) => porCodigo.get(codigo)?.antes_centavos ?? '0';
  const hayUsd = cuentasViejas.some((c) => c.moneda !== 'ARS' && (importe(extrasFijos[c.codigo] ?? '') ?? 0n) > 0n) || extras.some((l) => monedaDe(l.codigo) !== 'ARS' && (importe(l.importe) ?? 0n) > 0n);
  const faltaCotizacion = hayUsd && !cotizacion;
  const nombreCondicion = condicionFiscal?.condicion ? capitalizar(condicionFiscal.condicion) : 'tu condición fiscal';
  function irA(destino: Paso) { setError(null); setErrores([]); setPaso(destino); window.scrollTo(0, 0); }
  function bloquear(lista: Bloqueo[]) { setBloqueos(lista); setPaso('bloqueo'); window.scrollTo(0, 0); }
  async function consultarCotizacion(fecha: string) {
    setCotizando(true); setErroresCotizacion([]);
    const res = await consultarCotizacionParaFecha(sujetoId, fecha);
    setCotizando(false); setCotizacion(res.cotizacion); setVentana({ desde: res.desde, hasta: res.hasta }); setErroresCotizacion(res.errores ?? []);
  }
  async function guardarCotizacion() {
    if (!ventana || !tasaManual.trim() || cotizando) return;
    setCotizando(true);
    const res = await cargarCotizacionManual(sujetoId, fechaAplicada, tasaManual, nuevoUuid());
    setCotizando(false); setErroresCotizacion(res.errores ?? []);
    if (res.ok && res.cotizacion) { setCotizacion(res.cotizacion); setVentana({ desde: res.desde, hasta: res.hasta }); setTasaManual(''); }
  }
  async function continuarFecha() {
    setError(null); setErrores([]);
    if (!fechaNueva) return setError('Elegí la nueva fecha de inicio.');
    if (fechaNueva >= fechaActual) return setError(`La nueva fecha de inicio tiene que ser anterior al inicio actual (${enArgentino(fechaActual)}).`);
    setEnviando(true);
    const res = await previsualizarInicio({ libro_id: libroId, fecha_arranque: fechaNueva });
    setEnviando(false);
    if (res.error || !res.vista) return setError(res.error ?? 'No pudimos revisar la fecha.');
    if (res.vista.bloqueos.length) return bloquear(res.vista.bloqueos);
    if (fechaAplicada !== fechaNueva) {
      setSaldos({}); setTarjetas({}); setExtrasFijos({}); setExtras([]); setStockTexto(''); setCapitalTexto(''); setResultadosTexto('');
      setConfirmaCondicion(false); setStockModo(stockInicial ? 'despues' : 'recontar');
    }
    setFechaAplicada(fechaNueva); setVistaPrevia(null); setDatosAprobados(null); irA('saldos'); void consultarCotizacion(fechaNueva);
  }
  function armarDatos(): { datos: Record<string, unknown> | null; errores: string[] } {
    const fallas: string[] = [], listaSaldos: { fila: string; centavos: string }[] = [], listaTarjetas: Record<string, unknown>[] = [], listaOtras: { cuenta_codigo: string; centavos: string }[] = [];
    for (const f of filasSaldo) {
      const texto = (saldos[f.clave] ?? '').trim(), valor = importe(texto, f.clave.startsWith('socio:'));
      if (!texto) fallas.push(`${f.nombre}: completá el saldo. Si no había nada, escribí 0.`);
      else if (valor === null) fallas.push(`${f.nombre}: ingresá un importe válido (por ejemplo 30.000,00).`);
      else listaSaldos.push({ fila: f.clave, centavos: valor.toString() });
    }
    for (const f of filasTarjeta) {
      const t = tarjetas[f.clave] ?? { total: '', motivo: '' }, valor = importe(t.total);
      if (valor === null) fallas.push(`${f.nombre}: completá la deuda total. Si no había nada, escribí 0.`);
      else if (valor === 0n) listaTarjetas.push({ fila: f.clave, resumen_saldo_centavos: '0', resumen_pagado: true, consumos_posteriores_centavos: '0', cuotas: [] });
      else if (!t.motivo.trim()) fallas.push(`${f.nombre}: si cargás solo el total, contá por qué (hasta 300 caracteres).`);
      else listaTarjetas.push({ fila: f.clave, total_declarado_centavos: valor.toString(), motivo: t.motivo.trim() });
    }
    for (const c of cuentasViejas) {
      const texto = (extrasFijos[c.codigo] ?? '').trim(), valor = importe(texto);
      if (!texto) fallas.push(`${c.nombre}: completá el saldo en ${c.moneda}. Si no había nada, escribí 0.`);
      else if (valor === null) fallas.push(`${c.nombre}: ingresá un importe válido.`);
      else listaOtras.push({ cuenta_codigo: c.codigo, centavos: valor.toString() });
    }
    for (const l of extras) {
      if (!l.importe.trim()) continue;
      const valor = importe(l.importe);
      if (valor === null) fallas.push(`${nombreDe(l.codigo)}: ingresá un importe válido.`);
      else if (valor > 0n) listaOtras.push({ cuenta_codigo: l.codigo, centavos: valor.toString() });
    }
    let stock: Record<string, unknown> | undefined;
    if (filaStock) {
      if (stockModo === 'despues') stock = { modo: 'despues' };
      else { const valor = importe(stockTexto); if (valor === null) fallas.push('Mercaderías e insumos: completá el stock recontado o elegí «Cargar después».'); else stock = { modo: 'total', total_centavos: valor.toString() }; }
    }
    let resultadosAnteriores: { capital_centavos: string; resultados_centavos: string } | undefined;
    if (tieneResultados) {
      const cap = importe(capitalTexto, true), res = importe(resultadosTexto, true);
      if (cap === null || res === null) fallas.push('Capital y Resultados acumulados: completá los dos importes.');
      else resultadosAnteriores = { capital_centavos: cap.toString(), resultados_centavos: res.toString() };
    }
    if (fallas.length) return { datos: null, errores: fallas };
    return { errores: [], datos: { libro_id: libroId, fecha_arranque: fechaAplicada, confirma_condicion_desde_arranque: confirmaCondicion, saldos: listaSaldos, tarjetas: listaTarjetas, otras: listaOtras, ...(stock ? { stock } : {}), ...(resultadosAnteriores ? { resultados_anteriores: resultadosAnteriores } : {}) } };
  }
  async function verPreview() {
    if (!confirmaCondicion || enviando) return;
    setError(null); setErrores([]);
    const { datos, errores: fallas } = armarDatos();
    if (!datos) return setErrores(fallas);
    setEnviando(true);
    const res = await previsualizarInicio(datos);
    setEnviando(false);
    if (res.error || !res.vista) return setError(res.error ?? 'No pudimos calcular la vista previa.');
    const lista = res.vista.bloqueos;
    if (lista.length) return lista.some((b) => BLOQUEOS_MES.includes(b.codigo) || BLOQUEOS_SALDOS.includes(b.codigo)) ? bloquear(lista) : setError(lista.map((b) => b.mensaje).join(' '));
    if (res.vista.faltantes.length) return setError('Falta declarar: ' + res.vista.faltantes.map((f) => f.nombre).join(', ') + '. Si no había nada, cargá 0.');
    if (!res.vista.puede_confirmar) return setError('No se puede confirmar el cambio con estos datos. Revisalos y probá de nuevo.');
    setVistaPrevia(res.vista); setDatosAprobados(datos); irA('preview');
  }
  async function confirmar() {
    if (!confirmaFinal || !datosAprobados || enviando) return;
    setError(null); setErrores([]); setEnviando(true);
    const res = await confirmarCambioInicio(datosAprobados, clave);
    setEnviando(false);
    if (res.error || !res.respuesta) return setError(res.error ?? 'No se pudo confirmar el cambio.');
    setResultado(res.respuesta); irA('listo');
  }
  function agregarExtra() {
    const usadas = new Set(extras.map((l) => l.codigo)), libre = cuentasExtra.find((c) => !usadas.has(c.codigo));
    if (libre) setExtras((prev) => [...prev, { codigo: libre.codigo, importe: '' }]);
  }
  if (paso === 'bloqueo') {
    const esMes = bloqueos.some((b) => BLOQUEOS_MES.includes(b.codigo)), soloCerrado = bloqueos.some((b) => b.codigo === 'meses_cerrados');
    return (
      <div className="inicio-libro">
        <p className="etiqueta">/ Configuración · Inicio del libro :</p>
        <h1 className="titulo">{esMes ? 'No se puede cambiar la fecha de inicio' : 'No se puede cambiar la fecha con estos saldos'}</h1>
        <p className="bajada">{esMes ? 'El cambio se frena si el negocio tiene un mes cerrado o listo para cerrar.' : 'El cambio no se absorbe ni se fuerza: primero hay que corregir la diferencia.'}</p>
        <section className="tarjeta" aria-label="Bloqueo">
          <p className="etiqueta">/ Bloqueado :</p>
          {bloqueos.map((b) => <div key={b.codigo} className="aviso aviso--alerta" role="alert"><strong>{esMes ? 'No se puede cambiar la fecha de inicio' : 'No se puede cambiar con estos saldos'}</strong><p>{b.mensaje}</p></div>)}
          <p className="ayuda">{esMes ? `Un error de un mes cerrado se corrige con una reversa en un mes abierto. Fecha de inicio actual: ${enArgentino(fechaActual)}.` : 'Qué hacer: revisá los saldos iniciales del negocio o lo ya cargado en «Mis finanzas» y volvé a intentar. El cambio no absorbe diferencias anteriores ni deja la inversión negativa.'}</p>
        </section>
        <div className="acciones">
          {esMes ? <>{soloCerrado && <Link className="boton boton--secundario" href={`/cierre?libro=${libroId}`}>Ir a Cierre del mes</Link>}{!soloCerrado && bloqueos.some((b) => b.codigo === 'libro_sin_abrir') && <Link className="boton boton--secundario" href={`/empezar/primer-dia?sujeto=${encodeURIComponent(sujetoId)}`}>Ir a Primer día</Link>}</> : fechaAplicada ? <button className="boton boton--secundario" type="button" onClick={() => irA('saldos')}>Volver a saldos</button> : null}
          <Link className="boton boton--secundario" href={`/configuracion/inicio-libro?libro=${libroId}`}>Volver a Inicio del libro</Link>
        </div>
      </div>
    );
  }
  if (paso === 'entrada') return (
    <div className="inicio-libro">
      <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo">Inicio del libro</h1>
      <p className="bajada">{negocio} ya está abierto. El libro arranca el {enArgentino(fechaActual)}.</p>
      <section className="tarjeta" aria-label="Fecha de inicio actual">
        <div className="inicio-fecha-actual"><div><p className="etiqueta">/ Fecha de inicio actual :</p><p className="inicio-fecha-grande monto">{enArgentino(fechaActual)}</p></div><button className="boton boton--tinta" type="button" onClick={() => irA('fecha')}>Cambiar fecha de inicio</button></div>
        <p className="ayuda">Cambiar la fecha sirve para mover el inicio a un día anterior y poder cargar los días que quedaron antes. Solo se puede mover hacia atrás: una fecha posterior no se ofrece.</p>
        <p className="ayuda">Al cambiarla, se vuelven a declarar los saldos al comienzo del día nuevo y se corrige la inversión en Mis finanzas. Si el libro tiene un mes cerrado o listo para cerrar, el cambio no se puede hacer.</p>
      </section>
      <p className="aviso">Tu libro ya está abierto: el cambio no crea un libro nuevo ni borra lo que ya cargaste.</p>
    </div>
  );
  if (paso === 'fecha') return (
    <div className="inicio-libro">
      <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo">Paso 1 · Elegí la nueva fecha</h1>
      <p className="bajada">Podés mover el inicio solo a una fecha anterior. Vas a volver a declarar los saldos al comienzo del día nuevo para no contar dos veces lo que pasó en el medio.</p>
      <PasosCambio actual={1} />
      <section className="tarjeta" aria-label="Elegir fecha de inicio">
        <div className="campo">
          <label htmlFor="nueva-fecha">Nueva fecha de inicio</label>
          <input id="nueva-fecha" type="date" value={fechaNueva} max={maxFecha} onChange={(e) => { setFechaNueva(e.target.value); setError(null); }} />
          <p className="ayuda">Fecha actual de inicio: {enArgentino(fechaActual)}. Solo se pueden elegir fechas anteriores al {enArgentino(maxFecha)}.</p>
        </div>
        {fechaNueva && fechaNueva < fechaActual && <p className="ayuda">La nueva fecha es el <strong>{enArgentino(fechaNueva)}</strong> y se suman los días {enArgentino(fechaNueva)} al {enArgentino(maxFecha)}.</p>}
      </section>
      <Errores mensajes={errores} />{error && <div className="error" role="alert"><p>{error}</p></div>}
      <div className="acciones inicio-acciones">
        <button className="boton boton--secundario" type="button" onClick={() => irA('entrada')}>Volver</button>
        <button className="boton boton--fuego" type="button" disabled={enviando || !fechaNueva} onClick={() => void continuarFecha()}>{enviando ? 'Revisando…' : 'Seguir: saldos'}</button>
      </div>
    </div>
  );
  if (paso === 'saldos') return (
    <div className="inicio-libro">
      <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo">Paso 2 · Saldos al comienzo del día nuevo</h1>
      <p className="bajada">Nueva fecha: <strong>{enArgentino(fechaAplicada)}</strong> · Antes: {enArgentino(fechaActual)}. Cargá lo que tenías y debías al terminar el {enArgentino(sumarDiasAFecha(fechaAplicada, -1))}.</p>
      <PasosCambio actual={2} />
      <section className="tarjeta" aria-label="Cotización para dólares">
        <p className="ayuda"><strong>Dólares:</strong> se usan con la última cotización BNA vendedor anterior al día nuevo. {cotizando ? 'Consultando la cotización…' : cotizacion ? `Cotización disponible: $ ${formatearTasa(cotizacion.valor_millonesimas)} del ${enArgentino(cotizacion.fecha)} (${cotizacion.origen === 'manual' ? 'manual' : cotizacion.fuente}).` : 'No hay cotización para esa fecha.'}</p>
        {faltaCotizacion && ventana && (
          <div className="aviso aviso--alerta" role="alert">
            <strong>Falta la cotización BNA vendedor</strong> entre el {enArgentino(ventana.desde)} y el {enArgentino(ventana.hasta)}: sin ella no se puede confirmar.
            <div className="apertura-cotizacion-manual">
              <div className="campo"><label htmlFor="cotizacion-manual-inicio">Cotización manual del {enArgentino(ventana.hasta)}</label><input id="cotizacion-manual-inicio" type="text" inputMode="decimal" className="monto" placeholder="1200,00" value={tasaManual} onChange={(e) => setTasaManual(e.target.value)} /><p className="ayuda">BNA vendedor, con coma decimal y hasta seis decimales.</p></div>
              <button className="boton boton--secundario boton--chico" type="button" disabled={cotizando || !tasaManual.trim()} onClick={() => void guardarCotizacion()}>{cotizando ? 'Guardando cotización…' : 'Guardar cotización'}</button>
            </div>
          </div>
        )}
        <Errores mensajes={erroresCotizacion} />
      </section>
      {filaStock && (
        <section className="tarjeta" aria-label="Stock al día nuevo">
          <h2>Stock al {enArgentino(fechaAplicada)}</h2>
          <p className="ayuda">El stock anterior era <strong>{formatearCentavos(antesDe(filaStock.codigo))}</strong>. Si lo recontás al {enArgentino(fechaAplicada)}, se suma al activo y al capital; si lo dejás para después, queda en <strong>$ 0,00</strong> hasta que lo cargues.</p>
          <Opciones leyenda="Stock" nombre="stock-modo" valor={stockModo} alElegir={(valor) => setStockModo(valor)} opciones={[
            { valor: 'recontar', titulo: `Recontar stock al ${enArgentino(fechaAplicada)}`, detalle: 'El stock recontado se suma al activo y al capital.' },
            { valor: 'despues', titulo: 'Cargar después', detalle: 'El stock queda en $ 0,00 hasta que lo cargues; el cierre del primer mes no se puede aprobar hasta cargarlo.' },
          ]} />
          {stockModo === 'despues' ? <p className="ayuda">Elegiste <strong>Cargar después</strong>: la apertura nueva no incluye stock.</p> : <div className="campo"><label htmlFor="stock-recontado">Mercaderías e insumos (stock recontado)</label><input id="stock-recontado" type="text" inputMode="decimal" className="monto" placeholder="0,00" value={stockTexto} onChange={(e) => setStockTexto(e.target.value)} /></div>}
        </section>
      )}
      <section className="tarjeta" aria-label="Saldos por cuenta">
        <h2>Saldos por cuenta</h2>
        <div className="tabla-scroll">
          <table className="tabla-fudo inicio-tabla">
            <thead><tr><th>Cuenta</th><th className="tabla-num">Antes · {enArgentino(fechaActual)}</th><th className="tabla-num">Ahora · {enArgentino(fechaAplicada)}</th></tr></thead>
            <tbody>
              {filasSaldo.map((f) => (
                <tr key={f.clave}>
                  <td><label htmlFor={`saldo-${f.clave}`}>{f.nombre}</label><div className="cuenta-codigo">{f.codigo}{f.nueva ? ' · cuenta nueva' : ''}{f.uso_mixto ? ' · uso mixto' : ''}</div></td>
                  <td className="tabla-num monto">{formatearCentavos(antesDe(f.codigo))}</td>
                  <td className="tabla-num"><input id={`saldo-${f.clave}`} className="inicio-input" type="text" inputMode="decimal" placeholder="0,00" value={saldos[f.clave] ?? ''} onChange={(e) => setSaldos((prev) => ({ ...prev, [f.clave]: e.target.value }))} /></td>
                </tr>
              ))}
              {filasTarjeta.map((f) => {
                const t = tarjetas[f.clave] ?? { total: '', motivo: '' };
                return (
                  <tr key={f.clave}>
                    <td><label htmlFor={`tarjeta-${f.clave}`}>{f.nombre}</label><div className="cuenta-codigo">{f.codigo}</div></td>
                    <td className="tabla-num monto">{formatearCentavos(antesDe(f.codigo))}</td>
                    <td className="tabla-num inicio-celda-tarjeta">
                      <input id={`tarjeta-${f.clave}`} className="inicio-input" aria-label={`${f.nombre}: deuda total`} type="text" inputMode="decimal" placeholder="0,00" value={t.total} onChange={(e) => setTarjetas((prev) => ({ ...prev, [f.clave]: { ...t, total: e.target.value } }))} />
                      <input className="inicio-input" aria-label={`${f.nombre}: motivo del total`} type="text" maxLength={300} placeholder="Motivo si cargás solo el total" value={t.motivo} onChange={(e) => setTarjetas((prev) => ({ ...prev, [f.clave]: { ...t, motivo: e.target.value } }))} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="ayuda">En dólares va la cantidad en USD y se convierte con BNA vendedor. Un campo vacío no es cero: si una cuenta ya estaba declarada, escribí su saldo aunque sea 0.</p>
      </section>
      {cuentasViejas.length > 0 && (
        <section className="tarjeta" aria-label="Otras cuentas de la apertura anterior">
          <h2>Otras cuentas de la apertura anterior</h2>
          <div className="tabla-scroll">
            <table className="tabla-fudo inicio-tabla">
              <thead><tr><th>Cuenta</th><th className="tabla-num">Antes · {enArgentino(fechaActual)}</th><th className="tabla-num">Ahora · {enArgentino(fechaAplicada)}</th></tr></thead>
              <tbody>
                {cuentasViejas.map((c) => (
                  <tr key={c.codigo}>
                    <td><label htmlFor={`otra-${c.codigo}`}>{c.nombre}</label><div className="cuenta-codigo">{c.codigo} · {c.moneda}</div>{c.moneda !== 'ARS' && c.antes_original_centavos && <div className="apertura-detalle">{formatearCentavos(c.antes_original_centavos, { moneda: c.moneda })}</div>}</td>
                    <td className="tabla-num monto">{formatearCentavos(c.antes_centavos)}</td>
                    <td className="tabla-num"><input id={`otra-${c.codigo}`} className="inicio-input" type="text" inputMode="decimal" placeholder="0,00" value={extrasFijos[c.codigo] ?? ''} onChange={(e) => setExtrasFijos((prev) => ({ ...prev, [c.codigo]: e.target.value }))} />{c.moneda !== 'ARS' && <TextoUsd texto={extrasFijos[c.codigo] ?? ''} cotizacion={cotizacion} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {cuentasExtra.length > 0 && (
        <section className="tarjeta" aria-label="Otras cuentas (opcional)">
          <div className="medio-cabecera">
            <div><h2>Otras cuentas (opcional)</h2><p className="ayuda">Sumá proveedores, préstamos u otras cuentas del plan que tenías o debías al día nuevo.</p></div>
            <button className="boton boton--secundario boton--chico" type="button" onClick={agregarExtra} disabled={extras.length >= cuentasExtra.length}>Sumar otra cuenta</button>
          </div>
          {extras.map((l, i) => (
            <div className="inicio-otra-fila" key={i}>
              <div className="campo"><label htmlFor={`extra-cta-${i}`}>Cuenta</label><select id={`extra-cta-${i}`} value={l.codigo} onChange={(e) => setExtras((prev) => prev.map((x, j) => (j === i ? { ...x, codigo: e.target.value } : x)))}>{cuentasExtra.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.nombre} ({c.moneda})</option>)}</select></div>
              <div className="campo"><label htmlFor={`extra-imp-${i}`}>Importe ({monedaDe(l.codigo)})</label><input id={`extra-imp-${i}`} className="inicio-input" type="text" inputMode="decimal" placeholder="0,00" value={l.importe} onChange={(e) => setExtras((prev) => prev.map((x, j) => (j === i ? { ...x, importe: e.target.value } : x)))} />{monedaDe(l.codigo) !== 'ARS' && <TextoUsd texto={l.importe} cotizacion={cotizacion} />}</div>
              <button className="boton boton--secundario boton--chico" type="button" onClick={() => setExtras((prev) => prev.filter((_, j) => j !== i))}>Quitar</button>
            </div>
          ))}
        </section>
      )}
      {tieneResultados && (
        <section className="tarjeta" aria-label="Reparto entre Capital y Resultados">
          <h2>Reparto entre Capital y Resultados</h2>
          <div className="apertura-separar-campos">
            <div className="campo"><label htmlFor="capital-inicio">Capital (3.1.01)</label><input id="capital-inicio" className="monto" type="text" inputMode="decimal" placeholder="0,00" value={capitalTexto} onChange={(e) => setCapitalTexto(e.target.value)} /></div>
            <div className="campo"><label htmlFor="resultados-inicio">Resultados acumulados (3.2.01)</label><input id="resultados-inicio" className="monto" type="text" inputMode="decimal" placeholder="0,00" value={resultadosTexto} onChange={(e) => setResultadosTexto(e.target.value)} /></div>
          </div>
        </section>
      )}
      <section className="tarjeta" aria-label="Condición fiscal">
        <h2>Condición fiscal</h2>
        <p className="ayuda">Tu condición fiscal registrada es <strong>{nombreCondicion}</strong>{condicionFiscal?.desde ? ` desde el ${enArgentino(condicionFiscal.desde)}` : ''}. Si confirmás que ya era la misma el <strong>{enArgentino(fechaAplicada)}</strong>, {nombreCondicion} pasa a regir desde el {enArgentino(fechaAplicada)}.</p>
        <label className="casilla" htmlFor="confirmo-fiscal"><input id="confirmo-fiscal" type="checkbox" checked={confirmaCondicion} onChange={(e) => { setConfirmaCondicion(e.target.checked); setError(null); }} /><span>Confirmo que mi condición fiscal ya era la misma el {enArgentino(fechaAplicada)}.</span></label>
      </section>
      <Errores mensajes={errores} />{error && <div className="error" role="alert"><p>{error}</p></div>}
      <p className="ayuda" id="ayuda-seguir-inicio">{faltaCotizacion ? 'Cargá la cotización BNA vendedor para poder seguir.' : !confirmaCondicion ? 'Tildá la confirmación de la condición fiscal para poder seguir.' : ''}</p>
      <div className="acciones inicio-acciones">
        <button className="boton boton--secundario" type="button" onClick={() => irA('fecha')} disabled={enviando}>Volver a la fecha</button>
        <button className="boton boton--fuego" type="button" disabled={enviando || !confirmaCondicion || faltaCotizacion} aria-describedby="ayuda-seguir-inicio" onClick={() => void verPreview()}>{enviando ? 'Revisando…' : 'Seguir: vista previa'}</button>
      </div>
    </div>
  );
  if (paso === 'preview' && vistaPrevia) {
    const mis = vistaPrevia.mis_finanzas ?? [];
    return (
      <div className="inicio-libro">
        <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo">Paso 3 · Vista previa</h1>
        <p className="bajada">Nada se guarda hasta que confirmes. Revisá el resumen del negocio y el ajuste de Mis finanzas.</p>
        <PasosCambio actual={3} />
        {vistaPrevia.avisos.map((aviso) => <p className="aviso" key={aviso}>{aviso}</p>)}
        {vistaPrevia.diferencias_apertura_anterior.length > 0 && (
          <section className="aviso aviso--alerta" role="status" aria-label="Diferencias con la apertura anterior">
            <strong>Diferencias con la apertura anterior (solo se avisan)</strong>
            <ul>{vistaPrevia.diferencias_apertura_anterior.map((d) => <li key={d.codigo}>{d.nombre}: calculado {formatearCentavos(d.calculado_centavos)} contra apertura anterior {formatearCentavos(d.apertura_anterior_centavos)} (diferencia {formatearCentavos(d.diferencia_centavos)}).</li>)}</ul>
          </section>
        )}
        <section className="tarjeta" aria-label="Resumen del negocio">
          <h2>{negocio}</h2>
          <div className="tabla-scroll">
            <table className="tabla-fudo inicio-tabla">
              <thead><tr><th>Cuenta</th><th className="tabla-num">Antes · {enArgentino(fechaActual)}</th><th className="tabla-num">Ahora · {enArgentino(fechaNueva)}</th></tr></thead>
              <tbody>
                {vistaPrevia.cuentas.map((c) => (
                  <tr key={c.codigo}>
                    <td><strong>{c.nombre}</strong><div className="cuenta-codigo">{c.codigo}{c.moneda !== 'ARS' ? ` · ${c.moneda}` : ''}</div>{c.moneda !== 'ARS' && c.antes_original_centavos && c.ahora_original_centavos && <div className="apertura-detalle">{formatearCentavos(c.antes_original_centavos, { moneda: c.moneda })} → {formatearCentavos(c.ahora_original_centavos, { moneda: c.moneda })}</div>}</td>
                    <td className="tabla-num monto">{formatearCentavos(c.antes_centavos)}</td>
                    <td className="tabla-num monto"><strong>{c.ahora_centavos ? formatearCentavos(c.ahora_centavos) : '—'}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        {filaStock && stockModo === 'despues' && <p className="ayuda">El stock quedó pendiente en $ 0,00. Hasta cargarlo no se puede aprobar el cierre del primer mes.</p>}
        <section className="tarjeta" aria-label="Mis finanzas">
          <h2>Mis finanzas</h2>
          {mis.length === 0 ? <p className="ayuda">Este negocio no está vinculado a «Mis finanzas»: no hay ajustes en tu libro personal.</p> : mis.map((m) => (
            <div key={m.concepto} className="inicio-finanzas">
              <p className="etiqueta">/ {m.cuenta} :</p>
              <h3>{m.concepto === 'inversión' ? 'Inversión: antes → después' : `${capitalizar(m.concepto)}: antes → después`}</h3>
              <p className="inicio-inversion monto"><strong>{formatearCentavos(m.antes_centavos)} → {formatearCentavos(m.despues_centavos)}</strong></p>
              {m.fecha ? <p className="ayuda">Fecha del ajuste: <strong>{enArgentino(m.fecha)}</strong>. Es la fecha de «Inversión inicial»; si ese mes está cerrado, cae el primer día abierto. Efectivo y banco personales no cambian.</p> : <p className="ayuda">No hace falta ajuste: queda igual.</p>}
            </div>
          ))}
        </section>
        <Errores mensajes={errores} />{error && <div className="error" role="alert"><p>{error}</p></div>}
        <div className="acciones inicio-acciones">
          <button className="boton boton--secundario" type="button" onClick={() => irA('saldos')}>Volver a saldos</button>
          <button className="boton boton--fuego" type="button" onClick={() => { setConfirmaFinal(false); setClave(nuevoUuid()); irA('confirmar'); }}>Seguir: confirmar</button>
        </div>
      </div>
    );
  }
  if (paso === 'confirmar' && vistaPrevia) {
    const capital = vistaPrevia.cuentas.find((c) => c.codigo === '3.1.01'), mis = vistaPrevia.mis_finanzas ?? [];
    return (
      <div className="inicio-libro">
        <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo">Antes de confirmar</h1>
        <p className="bajada">Revisá estos dos avisos antes de registrar el cambio.</p>
        <PasosCambio actual={3} />
        <div className="aviso"><strong>Los retiros ya registrados quedan como están.</strong> Conservan su reparto entre ganancia y devolución de inversión, aunque con los días sumados habría más ganancia. No se cambian ni se vuelven a repartir.</div>
        <div className="aviso"><strong>Si ya anotaste a mano la plata de un aporte o retiro de esos días, revertí ese movimiento antes de cargarlo como aporte o retiro. Tus otros gastos no se tocan.</strong></div>
        <section className="tarjeta" aria-label="Lo que se va a registrar">
          <h2>Lo que se va a registrar</h2>
          <p className="ayuda">Se reversa la apertura del {enArgentino(fechaActual)} (y el ajuste de stock, si lo había) y se registra la nueva al {enArgentino(fechaNueva)} con los saldos declarados.{capital ? ` El capital pasa de ${formatearCentavos(capital.antes_centavos)} a ${formatearCentavos(capital.ahora_centavos ?? '0')}.` : ''}</p>
          {stockModo === 'despues' && <p className="ayuda">El stock queda pendiente en $ 0,00. Hasta cargarlo no se puede aprobar el cierre del primer mes.</p>}
          {mis.filter((m) => m.fecha).map((m) => <p className="ayuda" key={m.concepto}>En Mis finanzas, {m.cuenta} pasa de <strong>{formatearCentavos(m.antes_centavos)}</strong> a <strong>{formatearCentavos(m.despues_centavos)}</strong>, con fecha de ajuste <strong>{enArgentino(m.fecha!)}</strong>. Efectivo y banco personales no cambian.</p>)}
          <label className="casilla" htmlFor="confirmo-cambio"><input id="confirmo-cambio" type="checkbox" checked={confirmaFinal} onChange={(e) => setConfirmaFinal(e.target.checked)} /><span>Entiendo los avisos y quiero confirmar el cambio.</span></label>
        </section>
        <Errores mensajes={errores} />{error && <div className="error" role="alert"><p>{error}</p></div>}
        <div className="acciones inicio-acciones">
          <button className="boton boton--secundario" type="button" disabled={enviando} onClick={() => irA('preview')}>Volver a la vista previa</button>
          <button className="boton boton--fuego" type="button" disabled={enviando || !confirmaFinal} data-clave={clave} data-datos={JSON.stringify(datosAprobados)} onClick={() => void confirmar()}>{enviando ? 'Confirmando…' : 'Confirmar cambio'}</button>
        </div>
      </div>
    );
  }
  const nueva = String(resultado?.fecha_arranque ?? fechaNueva), vieja = String(resultado?.fecha_anterior ?? fechaActual), hasta = sumarDiasAFecha(vieja, -1);
  const capital = vistaPrevia?.cuentas.find((c) => c.codigo === '3.1.01'), mis = vistaPrevia?.mis_finanzas ?? [];
  return (
    <div className="inicio-libro">
      <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo">Listo: la fecha de inicio cambió</h1>
      <p className="bajada">{negocio} ahora arranca el <strong>{enArgentino(nueva)}</strong>.</p>
      <section className="tarjeta" aria-label="Qué quedó registrado">
        <h2>Qué quedó registrado</h2>
        <ul className="hecho-lista">
          <li>Se reversó la apertura anterior del {enArgentino(vieja)} y se registró la nueva al {enArgentino(nueva)} con los saldos recién declarados.</li>
          {capital && <li>El capital del negocio pasó de {formatearCentavos(capital.antes_centavos)} a {formatearCentavos(capital.ahora_centavos ?? '0')}{stockModo === 'despues' ? ', con el stock pendiente en $ 0,00' : ''}.</li>}
          {mis.filter((m) => m.fecha).map((m) => <li key={m.concepto}>En Mis finanzas, {m.cuenta} pasó de {formatearCentavos(m.antes_centavos)} a {formatearCentavos(m.despues_centavos)}, con fecha de ajuste {enArgentino(m.fecha!)}. Efectivo y banco personales no cambiaron.</li>)}
        </ul>
      </section>
      <section className="tarjeta" aria-label="Próximos pasos">
        <h2>Próximos pasos, en orden</h2>
        <ol className="inicio-pasos-lista">
          <li><strong>Cargá las ventas y los gastos del {enArgentino(nueva)} al {enArgentino(hasta)}.</strong><p>Volvé a subir el mismo archivo de Fudo que ya usaste: ahora entran los días que antes se habían salteado. Los días que ya estaban cargados no se duplican.</p></li>
          <li><strong>Después cargá los aportes y retiros de esos días.</strong><p>Cargalos con su fecha real. Si ya anotaste a mano la plata de un aporte o retiro de esos días, revertí ese movimiento antes de cargarlo como aporte o retiro. Tus otros gastos no se tocan.</p></li>
          {stockModo === 'despues' && <li><strong>Cargá el stock pendiente antes de cerrar el primer mes.</strong><p>El stock quedó en $ 0,00. Hasta cargarlo no se puede aprobar el cierre del primer mes.</p></li>}
        </ol>
      </section>
      <div className="acciones inicio-acciones">
        <Link className="boton boton--fuego" href={`/importar/fudo?libro=${libroId}`}>Ir a Importar Fudo</Link>
        <Link className="boton boton--secundario" href={`/configuracion/inicio-libro?libro=${libroId}`}>Volver a Inicio del libro</Link>
      </div>
    </div>
  );
}

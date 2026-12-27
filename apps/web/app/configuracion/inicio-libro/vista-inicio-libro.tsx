'use client';
import type { VistaPreviaInicio } from '@finperz/motor';
import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Errores, Opciones } from '../../empezar/controles';
import { cargarCotizacionManual, consultarCotizacionParaFecha } from '../../empezar/primer-dia/acciones';
import { convertirUsdACentavosARS, efectoEnTotales, fechaEnArgentino as enArgentino, formatearTasa, parsearImporteArgentino, sumarDiasAFecha, type CotizacionAperturaVista } from '../../empezar/primer-dia/dinero';
import { formatearCentavos } from '../../formato-dinero';
import { confirmarCambioInicio, previsualizarInicio } from './acciones';
import { bajadaFiscal, CondicionFiscal, conParentesis, editando, frenoFiscal, ProveedorSinInscripcion, situacionFiscal, type EstadoFiscal, type Tramo } from './condicion-fiscal';
import { centavosFijo } from './importes';
import './estilos-inicio-libro.css';
export type FilaInicio = { clave: string; codigo: string; nombre: string; padre: string; carga: 'saldo' | 'fijo' | 'tarjeta'; lado: 'debe' | 'haber'; nueva: boolean; uso_mixto: boolean; fijo_centavos?: string; stock_modo?: string | null; tipo: 'activo' | 'pasivo'; naturaleza: 'deudora' | 'acreedora'; moneda: string };
export type CuentaExtra = { codigo: string; nombre: string; moneda: string; tipo: 'activo' | 'pasivo'; naturaleza: 'deudora' | 'acreedora' };
type CuentaProp = VistaPreviaInicio['cuentas'][number] & { tipo: 'activo' | 'pasivo'; naturaleza: 'deudora' | 'acreedora' };
type Bloqueo = { codigo: string; mensaje: string };
type Paso = 'entrada' | 'fecha' | 'saldos' | 'bloqueo' | 'preview' | 'confirmar' | 'listo';
type LineaApertura = { fila?: string; codigo?: string; nombre?: string; debe_centavos?: string; haber_centavos?: string; moneda?: string; importe_original_centavos?: string };
type AjusteRespuesta = { concepto: string; cuenta: string; antes_centavos: string; despues_centavos: string; fecha: string | null };
const pesos = (c: string | bigint) => formatearCentavos(c).replace(' ', '\u00a0');
const PESO = '$\u00a0';
const CERO_PESOS = `${PESO}0,00`;
const BLOQUEOS_MES = ['meses_cerrados', 'libro_sin_abrir'];
const BLOQUEOS_FISCALES = ['inicio_responsable_inscripto', 'condicion_fiscal_no_reconocida'];
const BLOQUEOS_SALDOS = ['solo_otro_titular', 'espejo_descalzado', 'espejo_pendiente_confirmar', 'cambio_inicio_deja_negativo', 'espejo_negativo', 'espejo_sin_cuenta', 'espejo_no_ajustado'];
function nuevoUuid() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40; bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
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
  const pesosArs = convertirUsdACentavosARS(centavos, cotizacion.valor_millonesimas);
  if (pesosArs === null) return null;
  return <p className="ayuda">{formatearCentavos(centavos, { moneda: 'USD' })} × {PESO}{formatearTasa(cotizacion.valor_millonesimas)} ({cotizacion.tipo} del {enArgentino(cotizacion.fecha)}, {cotizacion.origen === 'manual' ? 'manual' : cotizacion.fuente}) = {pesos(pesosArs)}</p>;
}
type Props = {
  libroId: string; sujetoId: string; negocio: string; fechaActual: string; filas: FilaInicio[];
  cuentas: CuentaProp[]; cuentasExtra: CuentaExtra[]; bloqueosIniciales: Bloqueo[];
  historiaInicial: Tramo[]; cuit: string | null; otrosNegocios: string[]; stockInicial: boolean; vinculadoMisFinanzas: boolean;
  codigoCapital: string | null; codigoResultados: string | null; sinInscripcionPrevia: boolean;
};
export function VistaInicioLibro({ libroId, sujetoId, negocio, fechaActual, filas, cuentas, cuentasExtra, bloqueosIniciales, historiaInicial, cuit, otrosNegocios, stockInicial, vinculadoMisFinanzas, codigoCapital, codigoResultados, sinInscripcionPrevia }: Props) {
  const [paso, setPaso] = useState<Paso>(() => (bloqueosIniciales.length ? 'bloqueo' : 'entrada'));
  const [bloqueos, setBloqueos] = useState<Bloqueo[]>(bloqueosIniciales);
  const [error, setError] = useState<string | null>(null); const [errores, setErrores] = useState<string[]>([]);
  const [enviando, setEnviando] = useState(false); const [confirmaFinal, setConfirmaFinal] = useState(false); const [vinculado, setVinculado] = useState(vinculadoMisFinanzas);
  const [fechaNueva, setFechaNueva] = useState(''); const [fechaAplicada, setFechaAplicada] = useState('');
  const [saldos, setSaldos] = useState<Record<string, string>>({}); const [extrasFijos, setExtrasFijos] = useState<Record<string, string>>({});
  const [tarjetas, setTarjetas] = useState<Record<string, { total: string; motivo: string }>>({});
  const [extras, setExtras] = useState<{ codigo: string; importe: string }[]>([]);
  const [stockModo, setStockModo] = useState<'recontar' | 'despues'>(stockInicial ? 'despues' : 'recontar');
  const [stockTexto, setStockTexto] = useState(''); const [capitalTexto, setCapitalTexto] = useState(''); const [resultadosTexto, setResultadosTexto] = useState('');
  const [confirmaCondicion, setConfirmaCondicion] = useState(false); const [historia, setHistoria] = useState(historiaInicial); const [estadoFiscal, setEstadoFiscal] = useState<EstadoFiscal>('ver');
  const [cotizacion, setCotizacion] = useState<CotizacionAperturaVista | null>(null); const [ventana, setVentana] = useState<{ desde: string; hasta: string } | null>(null);
  const [tasaManual, setTasaManual] = useState(''); const [erroresCotizacion, setErroresCotizacion] = useState<string[]>([]); const [cotizando, setCotizando] = useState(false);
  const [vistaPrevia, setVistaPrevia] = useState<VistaPreviaInicio | null>(null); const [datosAprobados, setDatosAprobados] = useState<Record<string, unknown> | null>(null);
  const [clave, setClave] = useState(nuevoUuid); const [resultado, setResultado] = useState<Record<string, unknown> | null>(null);
  const tituloRef = useRef<HTMLHeadingElement>(null); const primerPaso = useRef(true); const datosClave = useRef<string | null>(null);
  useEffect(() => {
    if (primerPaso.current) { primerPaso.current = false; return; }
    tituloRef.current?.focus({ preventScroll: true });
  }, [paso]);
  const maxFecha = sumarDiasAFecha(fechaActual, -1);
  const filasSaldo = filas.filter((f) => f.carga === 'saldo'), filasTarjeta = filas.filter((f) => f.carga === 'tarjeta');
  const filaStock = filas.find((f) => f.carga === 'fijo' && f.clave === 'stock') ?? filas.find((f) => f.carga === 'fijo');
  const codigosFilas = new Set(filas.map((f) => f.codigo));
  const cuentasViejas = cuentas.filter((c) => !codigosFilas.has(c.codigo) && c.codigo !== codigoCapital && c.codigo !== codigoResultados);
  const tieneResultados = codigoResultados !== null && cuentas.some((c) => c.codigo === codigoResultados);
  const porCodigo = new Map(cuentas.map((c) => [c.codigo, c]));
  const monedaDe = (codigo: string) => porCodigo.get(codigo)?.moneda ?? cuentasExtra.find((c) => c.codigo === codigo)?.moneda ?? 'ARS';
  const nombreDe = (codigo: string) => porCodigo.get(codigo)?.nombre ?? cuentasExtra.find((c) => c.codigo === codigo)?.nombre ?? codigo;
  const antesDe = (codigo: string) => porCodigo.get(codigo)?.antes_centavos ?? '0';
  const hayUsd = cuentasViejas.some((c) => c.moneda !== 'ARS' && (importe(extrasFijos[c.codigo] ?? '') ?? 0n) > 0n)
    || extras.some((l) => monedaDe(l.codigo) !== 'ARS' && (importe(l.importe) ?? 0n) > 0n)
    || filas.some((f) => f.carga === 'fijo' && f.moneda !== 'ARS' && ((f === filaStock ? (stockModo === 'recontar' ? importe(stockTexto) : 0n) : centavosFijo(f.fijo_centavos)) ?? 0n) > 0n);
  const faltaCotizacion = hayUsd && !cotizacion;
  const fiscal = situacionFiscal(historia, fechaAplicada), frenaFiscal = frenoFiscal(historia, fechaAplicada, fechaActual), faltaFiscal = Boolean(frenaFiscal) || (!sinInscripcionPrevia && fiscal.pendiente && !(fiscal.confirmable && confirmaCondicion));
  const textoStockCarga = (conFinanzas: boolean) => `Al cargarlo después, ${conFinanzas ? 'el capital y la Inversión vuelven a subir' : 'el capital vuelve a subir'} por ese importe.`;
  function irA(destino: Paso) { setError(null); setErrores([]); setPaso(destino); window.scrollTo(0, 0); }
  function bloquear(lista: Bloqueo[]) { setBloqueos(lista); setPaso('bloqueo'); window.scrollTo(0, 0); }
  async function consultarCotizacion(fecha: string) {
    setCotizando(true); setErroresCotizacion([]);
    try {
      const res = await consultarCotizacionParaFecha(sujetoId, fecha);
      setCotizacion(res.cotizacion); setVentana({ desde: res.desde, hasta: res.hasta }); setErroresCotizacion(res.errores ?? []);
    } catch (falla) { unstable_rethrow(falla); setErroresCotizacion(['Se cortó la conexión al consultar la cotización. Probá de nuevo.']); }
    finally { setCotizando(false); }
  }
  async function guardarCotizacion() {
    if (!ventana || !tasaManual.trim() || cotizando) return;
    setCotizando(true);
    try {
      const res = await cargarCotizacionManual(sujetoId, fechaAplicada, tasaManual, nuevoUuid());
      setErroresCotizacion(res.errores ?? []);
      if (res.ok && res.cotizacion) { setCotizacion(res.cotizacion); setVentana({ desde: res.desde, hasta: res.hasta }); setTasaManual(''); }
    } catch (falla) { unstable_rethrow(falla); setErroresCotizacion(['Se cortó la conexión al guardar la cotización. Probá de nuevo.']); }
    finally { setCotizando(false); }
  }
  async function continuarFecha() {
    setError(null); setErrores([]);
    if (!fechaNueva) return setError('Elegí la nueva fecha de inicio.');
    if (fechaNueva >= fechaActual) return setError(`La nueva fecha de inicio tiene que ser anterior al inicio actual (${enArgentino(fechaActual)}).`);
    setEnviando(true);
    try {
      const res = await previsualizarInicio({ libro_id: libroId, fecha_arranque: fechaNueva });
      if (res.error || !res.vista) return setError(res.error ?? 'No pudimos revisar la fecha.');
      if (res.vista.bloqueos.length) return bloquear(res.vista.bloqueos);
      if (fechaAplicada !== fechaNueva) {
        setSaldos({}); setTarjetas({}); setExtrasFijos({}); setExtras([]); setStockTexto(''); setCapitalTexto(''); setResultadosTexto('');
        setConfirmaCondicion(false); setStockModo(stockInicial ? 'despues' : 'recontar');
      }
      setEstadoFiscal('ver'); setFechaAplicada(fechaNueva); setVistaPrevia(null); setDatosAprobados(null); irA('saldos'); void consultarCotizacion(fechaNueva);
    } catch (falla) { unstable_rethrow(falla); setError('Se cortó la conexión al revisar la fecha. Probá de nuevo.'); }
    finally { setEnviando(false); }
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
    return { errores: [], datos: { libro_id: libroId, fecha_arranque: fechaAplicada, confirma_condicion_desde_arranque: !sinInscripcionPrevia && fiscal.confirmable && confirmaCondicion, saldos: listaSaldos, tarjetas: listaTarjetas, otras: listaOtras, ...(stock ? { stock } : {}), ...(resultadosAnteriores ? { resultados_anteriores: resultadosAnteriores } : {}) } };
  }
  async function verPreview() {
    if (faltaFiscal || enviando) return;
    setError(null); setErrores([]);
    const { datos, errores: fallas } = armarDatos();
    if (!datos) return setErrores(fallas);
    setEnviando(true);
    try {
      const res = await previsualizarInicio(datos);
      if (res.error || !res.vista) return setError(res.error ?? 'No pudimos calcular la vista previa.');
      const lista = res.vista.bloqueos;
      if (lista.length) return lista.some((b) => BLOQUEOS_MES.includes(b.codigo) || BLOQUEOS_FISCALES.includes(b.codigo) || BLOQUEOS_SALDOS.includes(b.codigo)) ? bloquear(lista) : setError(lista.map((b) => b.mensaje).join(' '));
      if (res.vista.faltantes.length) return setError('Falta declarar: ' + res.vista.faltantes.map((f) => f.nombre).join(', ') + '. Si no había nada, cargá 0.');
      if (!res.vista.puede_confirmar) return setError('No se puede confirmar el cambio con estos datos. Revisalos y probá de nuevo.');
      setVinculado((res.vista.mis_finanzas ?? []).length > 0);
      setVistaPrevia(res.vista); setDatosAprobados(datos); irA('preview');
    } catch (falla) { unstable_rethrow(falla); setError('Se cortó la conexión al calcular la vista previa. Probá de nuevo.'); }
    finally { setEnviando(false); }
  }
  async function confirmar() {
    if (!confirmaFinal || !datosAprobados || enviando) return;
    setError(null); setErrores([]); setEnviando(true);
    try {
      const res = await confirmarCambioInicio(datosAprobados, clave);
      if (res.error || !res.respuesta) return setError(res.error ?? 'No se pudo confirmar el cambio.');
      setResultado(res.respuesta); irA('listo');
    } catch (falla) {
      unstable_rethrow(falla);
      setError('Se cortó la conexión al confirmar: no sabemos si el cambio quedó guardado. Probá de nuevo; se reintenta con el mismo pedido y no se duplica.');
    } finally {
      setEnviando(false);
    }
  }
  function calcularTotales(): { completo: boolean; activos: bigint; pasivos: bigint } {
    let activos = 0n, pasivos = 0n, completo = true;
    const aplicar = (c: { tipo: 'activo' | 'pasivo'; naturaleza: 'deudora' | 'acreedora'; moneda: string }, valor: bigint) => {
      let v = valor;
      if (c.moneda !== 'ARS') {
        if (!cotizacion) { completo = false; return; }
        const convertido = convertirUsdACentavosARS(valor, cotizacion.valor_millonesimas);
        if (convertido === null) { completo = false; return; }
        v = convertido;
      }
      const efecto = efectoEnTotales(c, v); activos += efecto.activos; pasivos += efecto.pasivos;
    };
    for (const f of filas) {
      if (f.carga === 'fijo') {
        const valor = f === filaStock ? importe(stockModo === 'despues' ? '0' : stockTexto) : centavosFijo(f.fijo_centavos);
        if (valor === null) { completo = false; continue; }
        aplicar(f, valor);
      } else if (f.carga === 'saldo') {
        const texto = (saldos[f.clave] ?? '').trim(), valor = texto ? importe(texto, f.clave.startsWith('socio:')) : null;
        if (valor === null) { completo = false; continue; }
        aplicar(f, valor);
      } else {
        const valor = importe(tarjetas[f.clave]?.total ?? '');
        if (valor === null) { completo = false; continue; }
        aplicar(f, valor);
      }
    }
    for (const c of cuentasViejas) {
      const valor = importe(extrasFijos[c.codigo] ?? '');
      if (valor === null) { completo = false; continue; }
      aplicar(c, valor);
    }
    for (const l of extras) {
      if (!l.importe.trim()) continue;
      const cta = cuentasExtra.find((c) => c.codigo === l.codigo);
      if (!cta) { completo = false; continue; }
      const valor = importe(l.importe);
      if (valor === null) { completo = false; continue; }
      aplicar(cta, valor);
    }
    return { completo, activos, pasivos };
  }
  function agregarExtra() {
    const usadas = new Set(extras.map((l) => l.codigo)), libre = cuentasExtra.find((c) => !usadas.has(c.codigo));
    if (libre) setExtras((prev) => [...prev, { codigo: libre.codigo, importe: '' }]);
  }
  const cambiarExtraCuenta = (i: number, codigo: string) => setExtras((prev) => prev.map((x, j) => (j === i ? { ...x, codigo } : x)));
  const totales = calcularTotales();
  const saldosCargados = ([...filasSaldo.map((f) => [f.nombre, saldos[f.clave], f.moneda]), ...filasTarjeta.map((f) => [f.nombre, tarjetas[f.clave]?.total, f.moneda]),
    ...cuentasViejas.map((c) => [c.nombre, extrasFijos[c.codigo], c.moneda]), ...extras.map((l) => [nombreDe(l.codigo), l.importe, monedaDe(l.codigo)]),
    ...(filaStock && stockModo === 'recontar' ? [[filaStock.nombre, stockTexto, 'ARS']] : [])] as [string, string | undefined, string][])
    .flatMap(([nombre, texto, moneda]) => { const valor = importe(texto ?? '', true); return valor === null ? [] : [`${nombre} ${formatearCentavos(valor, { moneda })}`]; }).join(' · ');
  if (paso === 'bloqueo') {
    const esMes = bloqueos.some((b) => BLOQUEOS_MES.includes(b.codigo)), esFiscal = !esMes && bloqueos.some((b) => BLOQUEOS_FISCALES.includes(b.codigo)), soloCerrado = bloqueos.some((b) => b.codigo === 'meses_cerrados'), soloOtro = bloqueos.some((b) => b.codigo === 'solo_otro_titular'), porConfirmar = !esMes && bloqueos.some((b) => b.codigo === 'espejo_pendiente_confirmar');
    return (
      <div className="inicio-libro">
        <p className="etiqueta">/ Configuración · Inicio del libro :</p>
        <h1 className="titulo" ref={tituloRef} tabIndex={-1}>{esMes || esFiscal ? 'No se puede cambiar la fecha de inicio' : porConfirmar ? 'Falta confirmar en Mis finanzas' : 'No se puede cambiar la fecha con estos saldos'}</h1>
        <p className="bajada">{esMes ? 'El cambio se frena si el negocio tiene un mes cerrado o listo para cerrar.' : esFiscal ? 'El cambio se frena por la condición fiscal que tenías en los días que se suman.' : porConfirmar ? 'Hay algo de este negocio que todavía no está anotado en tus finanzas. Primero lo revisás y lo confirmás.' : 'El cambio no se absorbe ni se fuerza: primero hay que corregir la diferencia.'}</p>
        <section className="tarjeta" aria-label="Bloqueo">
          <p className="etiqueta">/ Bloqueado :</p>
          {bloqueos.map((b) => <div key={b.codigo} className="aviso aviso--alerta" role="alert"><strong>{esMes || BLOQUEOS_FISCALES.includes(b.codigo) ? 'No se puede cambiar la fecha de inicio' : porConfirmar ? 'Falta un paso' : 'No se puede cambiar con estos saldos'}</strong><p>{b.mensaje}</p></div>)}
          <p className="ayuda">{esMes ? `Un error de un mes cerrado se corrige con una reversa en un mes abierto. Fecha de inicio actual: ${enArgentino(fechaActual)}.` : esFiscal ? `Qué hacer: elegí una fecha de inicio que no sume esos días. Fecha de inicio actual: ${enArgentino(fechaActual)}.` : soloOtro ? 'Qué hacer: este cambio lo tiene que hacer la otra persona titular del negocio desde su usuario. No hace falta corregir los saldos.' : porConfirmar ? 'Qué hacer: en Mis finanzas vas a ver el importe de antes y el de después. Cuando lo confirmes, volvé acá y cambiá la fecha.' : 'Qué hacer: revisá los saldos iniciales del negocio o lo ya cargado en «Mis finanzas» y volvé a intentar. El cambio no absorbe diferencias anteriores ni deja la inversión negativa.'}</p>
        </section>
        <div className="acciones">
          {esMes ? <>{soloCerrado && <Link className="boton boton--secundario" href={`/cierre?libro=${libroId}`}>Ir a Cierre del mes</Link>}{!soloCerrado && bloqueos.some((b) => b.codigo === 'libro_sin_abrir') && <Link className="boton boton--secundario" href={`/empezar/primer-dia?sujeto=${encodeURIComponent(sujetoId)}`}>Ir a Primer día</Link>}</> : esFiscal ? <button className="boton boton--secundario" type="button" onClick={() => irA('fecha')}>Volver a la fecha</button> : fechaAplicada ? <button className="boton boton--secundario" type="button" onClick={() => irA('saldos')}>Volver a saldos</button> : null}
          {porConfirmar && <Link className="boton boton--tinta" href="/mis-finanzas">Ir a Mis finanzas</Link>}
          <a className="boton boton--secundario" href={`/configuracion/inicio-libro?libro=${libroId}`}>Volver a Inicio del libro</a>
        </div>
      </div>
    );
  }
  if (paso === 'entrada') return (
    <div className="inicio-libro">
      <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo" ref={tituloRef} tabIndex={-1}>Inicio del libro</h1>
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
      <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo" ref={tituloRef} tabIndex={-1}>Paso 1 · Elegí la nueva fecha</h1>
      <p className="bajada">Podés mover el inicio solo a una fecha anterior. Vas a volver a declarar los saldos al comienzo del día nuevo para no contar dos veces lo que pasó en el medio.</p>
      <PasosCambio actual={1} />
      <section className="tarjeta" aria-label="Elegir fecha de inicio">
        <div className="campo">
          <label htmlFor="nueva-fecha">Nueva fecha de inicio</label>
          <input id="nueva-fecha" type="date" value={fechaNueva} max={maxFecha} onChange={(e) => { setFechaNueva(e.target.value); setError(null); }} />
          <p className="ayuda">Fecha actual de inicio: {enArgentino(fechaActual)}. Podés elegir hasta el {enArgentino(maxFecha)}.</p>
        </div>
        {fechaNueva && fechaNueva < fechaActual && <p className="ayuda">La nueva fecha es el <strong>{enArgentino(fechaNueva)}</strong> y se suman los días del {enArgentino(fechaNueva)} al {enArgentino(maxFecha)}.</p>}
        <p className="ayuda">Te conviene el primer día de un mes: así el primer cierre es un mes entero.</p>
      </section>
      <Errores mensajes={errores} />{error && <div className="error" role="alert"><p>{error}</p></div>}
      <div className="acciones inicio-acciones">
        <button className="boton boton--secundario" type="button" onClick={() => irA('entrada')}>Volver</button>
        <button className="boton boton--fuego" type="button" disabled={enviando || !fechaNueva} onClick={() => void continuarFecha()}>{enviando ? 'Revisando…' : 'Seguir: saldos'}</button>
      </div>
    </div>
  );
  if (paso === 'saldos') return (
    <ProveedorSinInscripcion valor={sinInscripcionPrevia}>
    <div className="inicio-libro">
      <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo" ref={tituloRef} tabIndex={-1}>Paso 2 · Saldos y condición fiscal</h1>
      <p className="bajada">Nueva fecha: <strong>{enArgentino(fechaAplicada)}</strong> · Antes: {enArgentino(fechaActual)}. Cargá lo que tenías y debías al terminar el {enArgentino(sumarDiasAFecha(fechaAplicada, -1))}. {sinInscripcionPrevia && !frenaFiscal && fiscal.pendiente && !editando(estadoFiscal) ? 'Los días anteriores a tu condición figuraban como no inscripto: podés seguir sin cargar una condición anterior.' : bajadaFiscal(estadoFiscal, fiscal, frenaFiscal)}</p>
      <PasosCambio actual={2} />
      <section className="tarjeta" aria-label="Cotización para dólares">
        <p className="ayuda"><strong>Dólares:</strong> se usan con la última cotización BNA vendedor anterior al día nuevo. {cotizando ? 'Consultando la cotización…' : cotizacion ? `Cotización disponible: ${PESO}${formatearTasa(cotizacion.valor_millonesimas)} del ${enArgentino(cotizacion.fecha)} (${cotizacion.origen === 'manual' ? 'manual' : cotizacion.fuente}).` : 'No hay cotización para esa fecha.'}</p>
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
          <p className="ayuda">El stock anterior era <strong>{pesos(antesDe(filaStock.codigo))}</strong>. Si lo recontás al {enArgentino(fechaAplicada)}, se suma al activo y al capital; si lo dejás para después, queda en <strong>{CERO_PESOS}</strong> hasta que lo cargues.</p>
          <Opciones leyenda="Stock" nombre="stock-modo" valor={stockModo} alElegir={(valor) => setStockModo(valor)} opciones={[
            { valor: 'recontar', titulo: `Recontar stock al ${enArgentino(fechaAplicada)}`, detalle: 'El stock recontado se suma al activo y al capital.' },
            { valor: 'despues', titulo: 'Cargar después', detalle: `El stock queda en ${CERO_PESOS} hasta que lo cargues; el cierre del primer mes no se puede aprobar hasta cargarlo. ${textoStockCarga(vinculado)}` },
          ]} />
          {stockModo === 'despues' ? <p className="ayuda">Elegiste <strong>Cargar después</strong>: la apertura nueva no incluye stock. {textoStockCarga(vinculado)}</p> : <div className="campo"><label htmlFor="stock-recontado">Mercaderías e insumos (stock recontado)</label><input id="stock-recontado" type="text" inputMode="decimal" className="monto" placeholder="0,00" value={stockTexto} onChange={(e) => setStockTexto(e.target.value)} /></div>}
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
                  <td className="tabla-num monto">{pesos(antesDe(f.codigo))}</td>
                  <td className="tabla-num"><input id={`saldo-${f.clave}`} className="inicio-input" type="text" inputMode="decimal" placeholder="0,00" value={saldos[f.clave] ?? ''} onChange={(e) => setSaldos((prev) => ({ ...prev, [f.clave]: e.target.value }))} /></td>
                </tr>
              ))}
              {filasTarjeta.map((f) => {
                const t = tarjetas[f.clave] ?? { total: '', motivo: '' };
                return (
                  <tr key={f.clave}>
                    <td><label htmlFor={`tarjeta-${f.clave}`}>{f.nombre}</label><div className="cuenta-codigo">{f.codigo}</div></td>
                    <td className="tabla-num monto">{pesos(antesDe(f.codigo))}</td>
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
                    <td className="tabla-num monto">{pesos(c.antes_centavos)}</td>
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
              <div className="campo"><label htmlFor={`extra-cta-${i}`}>Cuenta</label><select id={`extra-cta-${i}`} value={l.codigo} onChange={(e) => cambiarExtraCuenta(i, e.target.value)}>{cuentasExtra.filter((c) => c.codigo === l.codigo || !extras.some((x, j) => j !== i && x.codigo === c.codigo)).map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.nombre} ({c.moneda})</option>)}</select></div>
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
            <div className="campo"><label htmlFor="capital-inicio">Capital{codigoCapital ? ` (${codigoCapital})` : ''}</label><input id="capital-inicio" className="monto" type="text" inputMode="decimal" placeholder="0,00" value={capitalTexto} onChange={(e) => setCapitalTexto(e.target.value)} /></div>
            <div className="campo"><label htmlFor="resultados-inicio">Resultados acumulados{codigoResultados ? ` (${codigoResultados})` : ''}</label><input id="resultados-inicio" className="monto" type="text" inputMode="decimal" placeholder="0,00" value={resultadosTexto} onChange={(e) => setResultadosTexto(e.target.value)} /></div>
          </div>
        </section>
      )}
      <section className="inicio-totales" aria-label="Totales estimados">
        <p className="etiqueta">/ Estimación con los saldos cargados :</p>
        {totales.completo ? <>
          <div className="apertura-cuadre">
            <div><div className="etiqueta">/ Lo que tenés :</div><p className="inicio-total monto">{pesos(totales.activos)}</p></div>
            <div><div className="etiqueta">/ Lo que debés :</div><p className="inicio-total monto">{pesos(totales.pasivos)}</p></div>
            <div><div className="etiqueta">/ {tieneResultados ? 'Capital más resultados' : 'Capital resultante'} :</div><p className="inicio-total monto">{pesos(totales.activos - totales.pasivos)}</p></div>
          </div>
          <p className="ayuda">Es una estimación con los saldos y la cotización cargados; los importes que se confirman son los que calcula el servidor.</p>
        </> : <p className="ayuda">Completá todos los saldos (y la cotización, si hay dólares) para ver la estimación.</p>}
      </section>
      <p className="ayuda">Lo que escribas acá se conserva si abrís, guardás o cancelás la condición anterior.</p>
      <CondicionFiscal sujetoId={sujetoId} negocio={negocio} cuit={cuit} otrosNegocios={otrosNegocios} historia={historia} fecha={fechaAplicada} fechaActual={fechaActual}
        estado={estadoFiscal} alCambiarEstado={(nuevo) => { setEstadoFiscal(nuevo); setError(null); }} alLeerHistoria={(nueva) => { setHistoria(nueva); setConfirmaCondicion(false); }}
        confirma={confirmaCondicion} alConfirmar={(si) => { setConfirmaCondicion(si); setError(null); }} hayStock={Boolean(filaStock) && stockModo === 'recontar'} saldosCargados={saldosCargados}
        alVolverAFecha={() => { setEstadoFiscal('ver'); irA('fecha'); }} nuevaClave={nuevoUuid} />
      {!editando(estadoFiscal) && <>
        <Errores mensajes={errores} />{error && <div className="error" role="alert"><p>{error}</p></div>}
        <p className="ayuda" id="ayuda-seguir-inicio">{faltaCotizacion ? 'Cargá la cotización BNA vendedor para poder seguir.' : !faltaFiscal ? '' : frenaFiscal ? 'Seguir está deshabilitado: volvé a la fecha y elegí un inicio que no sume esos días.' : fiscal.confirmable ? 'Tildá la confirmación de la condición fiscal para poder seguir.' : `Seguir está deshabilitado hasta que la historia cubra el ${enArgentino(fechaAplicada)}.`}</p>
        <div className="acciones inicio-acciones">
          <button className="boton boton--secundario" type="button" onClick={() => irA('fecha')} disabled={enviando}>Volver a la fecha</button>
          <button className="boton boton--fuego" type="button" disabled={enviando || faltaFiscal || faltaCotizacion} aria-describedby="ayuda-seguir-inicio" onClick={() => void verPreview()}>{enviando ? 'Revisando…' : 'Seguir: vista previa'}</button>
        </div>
      </>}
    </div>
    </ProveedorSinInscripcion>
  );
  if (paso === 'preview' && vistaPrevia) {
    const mis = vistaPrevia.mis_finanzas ?? [];
    return (
      <div className="inicio-libro">
        <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo" ref={tituloRef} tabIndex={-1}>Paso 3 · Vista previa</h1>
        <p className="bajada">Nada se guarda hasta que confirmes. Revisá el resumen del negocio y el ajuste de Mis finanzas.</p>
        <PasosCambio actual={3} />
        {vistaPrevia.avisos.map((aviso) => <p className="aviso" key={aviso}>{aviso}</p>)}
        {vistaPrevia.diferencias_apertura_anterior.length > 0 && (
          <section className="aviso aviso--alerta" role="status" aria-label="Diferencias con la apertura anterior">
            <strong>Diferencias con la apertura anterior (solo se avisan)</strong>
            <ul>{vistaPrevia.diferencias_apertura_anterior.map((d) => <li key={d.codigo}>{d.nombre}: calculado {pesos(d.calculado_centavos)} contra apertura anterior {pesos(d.apertura_anterior_centavos)} (diferencia {pesos(d.diferencia_centavos)}).</li>)}</ul>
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
                    <td className="tabla-num monto">{pesos(c.antes_centavos)}</td>
                    <td className="tabla-num monto"><strong>{c.ahora_centavos ? pesos(c.ahora_centavos) : '—'}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        {filaStock && stockModo === 'despues' && <p className="ayuda">El stock queda pendiente en {CERO_PESOS}. Hasta cargarlo no se puede aprobar el cierre del primer mes. {textoStockCarga(mis.length > 0)}</p>}
        <section className="tarjeta" aria-label="Mis finanzas">
          <h2>Mis finanzas</h2>
          {mis.length === 0 ? <p className="ayuda">Este negocio no está vinculado a «Mis finanzas»: no hay ajustes en tu libro personal.</p> : mis.map((m) => (
            <div key={m.concepto} className="inicio-finanzas">
              <p className="etiqueta">/ {m.cuenta} :</p>
              <h3>{m.concepto === 'inversión' ? 'Inversión: antes → después' : `${capitalizar(m.concepto)}: antes → después`}</h3>
              <p className="inicio-inversion monto"><strong>{pesos(m.antes_centavos)} → {pesos(m.despues_centavos)}</strong></p>
              {m.fecha ? <p className="ayuda">El ajuste se registra el <strong>{enArgentino(m.fecha)}</strong>. Efectivo y banco personales no cambian.</p> : <p className="ayuda">No hace falta ajuste: queda igual.</p>}
            </div>
          ))}
        </section>
        <Errores mensajes={errores} />{error && <div className="error" role="alert"><p>{error}</p></div>}
        <div className="acciones inicio-acciones">
          <button className="boton boton--secundario" type="button" onClick={() => irA('saldos')}>Volver a saldos</button>
          <button className="boton boton--fuego" type="button" onClick={() => {
            const huella = JSON.stringify(datosAprobados);
            if (datosClave.current !== huella) { datosClave.current = huella; setClave(nuevoUuid()); }
            setConfirmaFinal(false); irA('confirmar');
          }}>Seguir: confirmar</button>
        </div>
      </div>
    );
  }
  if (paso === 'confirmar' && vistaPrevia) {
    const capital = codigoCapital ? vistaPrevia.cuentas.find((c) => c.codigo === codigoCapital) : undefined, mis = vistaPrevia.mis_finanzas ?? [];
    return (
      <div className="inicio-libro">
        <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo" ref={tituloRef} tabIndex={-1}>Antes de confirmar</h1>
        <p className="bajada">Revisá estos avisos antes de registrar el cambio.</p>
        <PasosCambio actual={3} />
        {vistaPrevia.avisos.filter((a) => a.startsWith('Mis finanzas tiene cerrado') || a.startsWith('No pudimos revisar si Mis finanzas')).map((a) => <p className="aviso" role="status" key={a}>{a}</p>)}
        <div className="aviso"><strong>Los retiros ya registrados quedan como están.</strong> Conservan su reparto entre ganancia y devolución de inversión, aunque con los días sumados podría haber más ganancia. No se cambian ni se vuelven a repartir.</div>
        <div className="aviso"><strong>Si ya anotaste a mano la plata de un aporte o retiro de esos días, revertí ese movimiento antes de cargarlo como aporte o retiro. Tus otros gastos no se tocan.</strong></div>
        <section className="tarjeta" aria-label="Lo que se va a registrar">
          <h2>Lo que se va a registrar</h2>
          <p className="ayuda">Se reversa la apertura del {enArgentino(fechaActual)} (y el ajuste de stock, si lo había) y se registra la nueva al {enArgentino(fechaNueva)} con los saldos declarados.{capital ? ` El capital pasa de ${pesos(capital.antes_centavos)} a ${pesos(capital.ahora_centavos ?? '0')}.` : ''}</p>
          {stockModo === 'despues' && <p className="ayuda">El stock quedará pendiente en {CERO_PESOS}. Hasta cargarlo no se puede aprobar el cierre del primer mes. {textoStockCarga(mis.length > 0)}</p>}
          {mis.filter((m) => m.fecha).map((m) => <p className="ayuda" key={m.concepto}>En Mis finanzas, {m.cuenta} pasa de <strong>{pesos(m.antes_centavos)}</strong> a <strong>{pesos(m.despues_centavos)}</strong>, con fecha de ajuste <strong>{enArgentino(m.fecha!)}</strong>. Efectivo y banco personales no cambian.</p>)}
          {!sinInscripcionPrevia && fiscal.confirmable && <p className="ayuda">{conParentesis(fiscal.primera!)} pasa a regir desde el {enArgentino(fechaNueva)}, como confirmaste.</p>}
          <label className="casilla" htmlFor="confirmo-cambio"><input id="confirmo-cambio" type="checkbox" checked={confirmaFinal} onChange={(e) => setConfirmaFinal(e.target.checked)} /><span>Entiendo los avisos y quiero confirmar el cambio.</span></label>
        </section>
        <Errores mensajes={errores} />{error && <div className="error" role="alert"><p>{error}</p></div>}
        <div className="acciones inicio-acciones">
          <button className="boton boton--secundario" type="button" disabled={enviando} onClick={() => irA('preview')}>Volver a la vista previa</button>
          <button className="boton boton--fuego" type="button" disabled={enviando || !confirmaFinal} onClick={() => void confirmar()}>{enviando ? 'Confirmando…' : 'Confirmar cambio'}</button>
        </div>
      </div>
    );
  }
  const nueva = String(resultado?.fecha_arranque ?? fechaNueva), vieja = String(resultado?.fecha_anterior ?? fechaActual), hasta = sumarDiasAFecha(vieja, -1);
  const lineas = (resultado?.lineas as LineaApertura[] | undefined) ?? [], mis = (resultado?.mis_finanzas as AjusteRespuesta[] | undefined) ?? [];
  return (
    <div className="inicio-libro">
      <p className="etiqueta">/ Configuración · Inicio del libro :</p><h1 className="titulo" ref={tituloRef} tabIndex={-1}>Listo: la fecha de inicio cambió</h1>
      <p className="bajada">{negocio} ahora arranca el <strong>{enArgentino(nueva)}</strong>.</p>
      <section className="tarjeta" aria-label="Qué quedó registrado">
        <h2>Qué quedó registrado</h2>
        <ul className="hecho-lista">
          <li>Se reversó la apertura anterior del {enArgentino(vieja)} y se registró la nueva al {enArgentino(nueva)} con estas cuentas:</li>
          {lineas.map((l, i) => {
            const monto = l.debe_centavos && l.debe_centavos !== '0' ? l.debe_centavos : (l.haber_centavos ?? '0');
            return <li key={`${l.codigo ?? l.fila ?? 'linea'}-${i}`}>{l.fila === 'capital' ? 'Capital' : l.nombre} ({l.codigo}): {pesos(monto)}{l.moneda && l.moneda !== 'ARS' && l.importe_original_centavos ? ` · ${formatearCentavos(l.importe_original_centavos, { moneda: l.moneda })}` : ''}</li>;
          })}
          {stockModo === 'despues' && <li>El stock queda pendiente en {CERO_PESOS}.</li>}
          {mis.filter((m) => m.fecha).map((m) => <li key={m.concepto}>En Mis finanzas, {m.cuenta} pasó de {pesos(m.antes_centavos)} a {pesos(m.despues_centavos)}, con fecha de ajuste {enArgentino(m.fecha!)}. Efectivo y banco personales no cambiaron.</li>)}
        </ul>
      </section>
      <section className="tarjeta" aria-label="Próximos pasos">
        <h2>Próximos pasos, en orden</h2>
        <ol className="inicio-pasos-lista">
          <li><strong>Cargá las ventas y los gastos del {enArgentino(nueva)} al {enArgentino(hasta)}.</strong><p>Volvé a subir el mismo archivo de Fudo que ya usaste: ahora entran los días que antes se habían salteado. Los días que ya estaban cargados no se duplican.</p></li>
          <li><strong>Después cargá los aportes y retiros de esos días.</strong><p>Cargalos con su fecha real. Si ya anotaste a mano la plata de un aporte o retiro de esos días, revertí ese movimiento antes de cargarlo como aporte o retiro. Tus otros gastos no se tocan.</p></li>
          {stockModo === 'despues' && <li><strong>Cargá el stock pendiente antes de cerrar el primer mes.</strong><p>El stock quedó en {CERO_PESOS}. Hasta cargarlo no se puede aprobar el cierre del primer mes.</p></li>}
        </ol>
      </section>
      <div className="acciones inicio-acciones">
        <Link className="boton boton--fuego" href={`/importar/fudo?libro=${libroId}`}>Ir a Importar Fudo</Link>
        <a className="boton boton--secundario" href={`/configuracion/inicio-libro?libro=${libroId}`}>Volver a Inicio del libro</a>
      </div>
    </div>
  );
}

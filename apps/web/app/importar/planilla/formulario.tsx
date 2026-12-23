'use client';

import Link from 'next/link';
import { unstable_rethrow } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type FormEvent } from 'react';
import { CamposActivos } from '../../campos-activos';
import { formatearCentavos } from '../../formato-dinero';
import { importar, previsualizar, type PedidoPlanilla, type ResultadoPlanilla, type VistaPlanilla } from './acciones';
import type { CuentaAceptada } from './aceptadas';
import './planilla.css';

const PASOS = [
  ['Subir archivo', 'Importá muchos movimientos de una vez.', 'Subí una planilla con los movimientos que ya tenés anotados. Antes de guardar nada te mostramos qué leímos; lo que esté bien va a la bandeja para revisar y confirmar.'],
  ['Asociar columnas', 'Decinos qué hay en cada columna de tu planilla.', 'Tu planilla puede nombrar las columnas como quiera. Elegí qué columna de tu archivo tiene cada dato que necesitamos.'],
  ['Vista previa', 'Mirá qué leímos de tu planilla.', 'Todavía no guardamos nada. Las filas con un problema quedan afuera para que las corrijas; las demás van a la bandeja como pendientes, y ahí completás la cuenta contable.'],
  ['Resultado', 'Resultado', 'Esto es lo que entró a la bandeja y lo que quedó afuera de tu planilla.'],
] as const;
const DATOS = [
  ['fecha', 'Fecha', 'Cuándo entró o salió la plata. Por ejemplo: 05/11/2026.'],
  ['motivo', 'Motivo', 'Una descripción corta para reconocerlo. Por ejemplo: «Compra de café y leche».'],
  ['importe', 'Importe', 'Cuánto fue, en pesos. Si salió de ese medio, con signo menos. Por ejemplo: -12.850,00.'],
  ['cuenta', 'Cuenta o medio de pago', 'De dónde salió o dónde entró. Tiene que existir en tu libro.'],
] as const;
const OPCIONALES = [
  ['sucursal', 'Sucursal', 'Dejá la celda vacía o escribí «Total» si es de todos.', 'Sucursal'],
  ['turno', 'Turno', 'Dejá la celda vacía o escribí «Total» si es de todos.', 'Turno'],
  ['comun', '¿Es compra común?', '«Sí» o «No» (o vacío); vale solo para mercadería.', 'Común'],
  ['motivo_comun', 'Por qué es común', 'Si es común, tiene que traer su motivo.', 'Motivo común'],
] as const;
const TEXTO_YA = 'Ya estaba cargada: queda como está, sin la sucursal, el turno ni la marca de este archivo. Cambialos en la Bandeja (si sigue pendiente) o en el Libro diario («Cambiar»).';
const TEXTO_YA_INCLUIDA = 'Se carga como un movimiento nuevo, con la sucursal, el turno y la marca de este archivo.';
const FRENOS = [
  ['Fecha vacía, ilegible o inexistente', 'Escribila como día/mes/año con una fecha real: el 31/11/2026, por ejemplo, no existe.'],
  ['Fecha anterior al inicio del libro', 'Esa plata queda cubierta por los saldos de apertura.'],
  ['Fecha en un mes cerrado', 'La corrección va como reversa en un mes abierto.'],
  ['Importe vacío, cero o no numérico', 'Poné un número distinto de cero, en pesos.'],
  ['Cuenta o medio de pago que no existe en el libro', 'Escribí el nombre como figura en tu libro. No elegimos una cuenta parecida por vos.'],
] as const;

type Mapeo = Partial<NonNullable<PedidoPlanilla['mapeo']>>;
type Detalle = ResultadoPlanilla['detalle'];
type Fila = Detalle['listas'][number];

const enOrden = (filas: Fila[]) => filas.sort((a, b) => a.linea - b.linea);
const fechaVisible = (fecha: string) => (/^\d{4}-\d\d-\d\d$/.test(fecha) ? fecha.split('-').reverse().join('/') : fecha);
const contar = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;
const textoDimension = (valor?: string) => { const texto = valor?.trim(); return !texto || texto.toLowerCase() === 'total' ? 'Total' : texto; };

function Requisitos({ items }: { items: readonly (readonly [string, string])[] }) {
  return <dl className="planilla-requisitos">{items.map(([que, como]) => <div key={que}><dt>{que}</dt><dd>{como}</dd></div>)}</dl>;
}

function NombresAceptados({ aceptadas, filas }: { aceptadas: CuentaAceptada[]; filas?: Fila[] }) {
  // «Se importa en» es el motivo de una cuenta en otra moneda, el único que no dice «cuenta».
  if (filas && !filas.some(({ estado, motivo }) => estado === 'con_problema' && /cuenta|se importa en/i.test(motivo ?? ''))) return null;
  return (
    <p className="ayuda">
      <strong>Nombres que acepta este libro:</strong>{' '}
      {aceptadas.map(({ escribir, aclaracion }) => (aclaracion ? `${escribir} (${aclaracion})` : escribir)).join(' · ')}.
    </p>
  );
}

function Totales({ titulo, totales }: { titulo: string; totales: Detalle['totales']['entran'] }) {
  return (
    <section aria-label={titulo}>
      <h3 className="etiqueta">/ {titulo} :</h3>
      <dl className="resumen planilla-totales">
        {[['Entradas', totales.entradas], ['Salidas', -BigInt(totales.salidas)], ['Neto', totales.neto]].map(([nombre, centavos]) => (
          <div key={String(nombre)}><dt>{nombre}</dt><dd className="monto">{formatearCentavos(centavos, { conSigno: true })}</dd></div>
        ))}
      </dl>
    </section>
  );
}

export function ImportarPlanilla({ libroId, aceptadas, sucursales, turnos }: { libroId: string; aceptadas: CuentaAceptada[]; sucursales: string[]; turnos: string[] }) {
  const [paso, setPaso] = useState(1);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [estructura, setEstructura] = useState<VistaPlanilla['estructura'] | null>(null);
  const [sinTitulos, setSinTitulos] = useState(false);
  const [mapeo, setMapeo] = useState<Mapeo>({});
  const [detalle, setDetalle] = useState<Detalle | null>(null);
  const [incluir, setIncluir] = useState<number[]>([]);
  const [resultado, setResultado] = useState<ResultadoPlanilla | null>(null);
  const [error, setError] = useState('');
  const [ocupado, empezar] = useTransition();
  const intento = useRef({ pedido: '', clave: '' });
  const titulo = useRef<HTMLHeadingElement>(null);
  const pasoVisto = useRef(paso);
  const opciones = OPCIONALES.filter(([dato]) => (dato === 'turno' ? turnos.length > 0 : sucursales.length > 1));

  // Al cambiar de paso, el foco va al título nuevo para que también lo anuncie el lector de pantalla.
  useEffect(() => {
    if (pasoVisto.current !== paso) titulo.current?.focus();
    pasoVisto.current = paso;
  }, [paso]);

  function pedir<T extends object>(llamar: () => Promise<T | { error: string }>, seguir: (respuesta: T) => void) {
    setError('');
    empezar(async () => {
      try {
        const respuesta = await llamar();
        if ('error' in respuesta) setError(respuesta.error); else seguir(respuesta);
      } catch (falla) {
        unstable_rethrow(falla);
        setError('Se cortó la conexión o cambió el archivo. Probá de nuevo; si sigue, volvé a elegir el archivo.');
      }
    });
  }

  function elegir(elegido: File | undefined) {
    const motivo = !elegido ? '' : !/\.(csv|xlsx)$/i.test(elegido.name) ? 'Elegí un archivo CSV (.csv) o Excel (.xlsx).'
      : elegido.size > 5_000_000 ? 'El archivo supera el límite de 5 MB.' : elegido.size === 0 ? 'El archivo está vacío.' : '';
    setError(motivo);
    setArchivo(motivo ? null : elegido ?? null);
    intento.current = { pedido: '', clave: '' };
  }

  function leerEstructura(primera: boolean, hoja: string | undefined, asociadas: Mapeo) {
    pedir(() => previsualizar(archivo!, { libro_id: libroId, hoja, primera_fila_son_datos: primera }), (vista) => {
      setEstructura(vista.estructura);
      setSinTitulos(primera);
      setMapeo(asociadas);
      setPaso(2);
    });
  }

  function elegirColumna(dato: keyof Mapeo, indice: number | undefined) {
    setError('');
    setMapeo((previo) => {
      const siguiente = { ...previo };
      if (indice === undefined) delete siguiente[dato]; else siguiente[dato] = indice;
      return siguiente;
    });
  }

  const pedido = (): PedidoPlanilla => {
    const elegido: Record<string, number> = {};
    for (const [dato] of [...DATOS, ...opciones]) { const indice = mapeo[dato]; if (indice !== undefined) elegido[dato] = indice; }
    return {
      libro_id: libroId, primera_fila_son_datos: sinTitulos, mapeo: elegido as NonNullable<PedidoPlanilla['mapeo']>,
      hoja: estructura?.tipo === 'xlsx' ? estructura.hoja ?? undefined : undefined,
    };
  };

  function verPrevia(evento: FormEvent) {
    evento.preventDefault();
    const usadas = [...DATOS, ...opciones].map(([dato]) => mapeo[dato]).filter((indice): indice is number => indice !== undefined);
    if (DATOS.some(([dato]) => mapeo[dato] === undefined)) return setError('Elegí una columna para cada dato.');
    if (new Set(usadas).size < usadas.length) return setError('Cada columna se usa una sola vez. Revisá que no hayas elegido la misma en dos datos.');
    pedir(() => previsualizar(archivo!, pedido()), (vista) => { setDetalle(vista.detalle); setIncluir([]); setPaso(3); });
  }

  function confirmar(evento: FormEvent) {
    evento.preventDefault();
    const completo = { ...pedido(), incluir_lineas: incluir };
    // La misma clave mientras no cambie nada: reintentar después de un corte no importa dos veces.
    const firma = JSON.stringify(completo);
    if (intento.current.pedido !== firma) intento.current = { pedido: firma, clave: crypto.randomUUID() };
    pedir(() => importar(archivo!, completo, intento.current.clave), (respuesta) => { setResultado(respuesta); setPaso(4); });
  }

  function empezarDeNuevo() { elegir(undefined); setPaso(1); }

  const aviso = error && <p className="aviso aviso--alerta" role="alert">{error}</p>;
  const deCadaColumna = (indice: number) => [
    ...DATOS.filter(([dato]) => mapeo[dato] === indice).map(([, nombre]) => nombre), ...OPCIONALES.filter(([dato]) => mapeo[dato] === indice).map(([, , , chip]) => chip),
  ].join(' y ');
  const conSucursal = mapeo.sucursal !== undefined;
  const conTurno = mapeo.turno !== undefined;
  const conComun = mapeo.comun !== undefined || mapeo.motivo_comun !== undefined;
  const conDimensiones = conSucursal || conTurno || conComun;
  const columnas = 5 + Number(conSucursal) + Number(conTurno) + Number(conComun);
  const campoMapeo = (dato: keyof Mapeo, nombre: string, ayuda: string, opcional: boolean) => (
    <div className="campo" key={dato}>
      <label htmlFor={`planilla-${dato}`}>{nombre}{opcional && <> <span className="planilla-opcional">(opcional)</span></>}</label>
      <select id={`planilla-${dato}`} aria-describedby={`planilla-${dato}-ayuda`} value={mapeo[dato] ?? ''}
        onChange={({ target }) => elegirColumna(dato, estructura?.columnas[target.selectedIndex - 1]?.indice)}>
        <option value="">{opcional ? 'No usar' : 'Elegí una columna…'}</option>
        {(estructura?.columnas ?? []).map(({ indice, titulo: columna }) => <option key={indice} value={indice}>{columna}</option>)}
      </select>
      <p className="ayuda" id={`planilla-${dato}-ayuda`}>{ayuda}</p>
    </div>
  );
  const camposObligatorios = DATOS.map(([dato, nombre, ayuda]) => campoMapeo(dato, nombre, ayuda, false));
  const aImportar = detalle ? detalle.listas.length + incluir.length : 0;
  const enArchivo = detalle ? detalle.repetidas.filter(({ estado }) => estado === 'repetida_en_archivo').length : 0;
  const afuera = resultado ? enOrden([...resultado.detalle.repetidas, ...resultado.detalle.con_problemas].filter(({ entra }) => !entra)) : [];
  const sinImporte = afuera.filter((fila) => fila.importe_centavos === null).map(({ linea }) => `fila ${linea}`);
  const yaImportadas = afuera.filter(({ estado }) => estado === 'ya_importada').length;
  const repetidasEnArchivo = afuera.filter(({ estado }) => estado === 'repetida_en_archivo').length;
  const conProblemas = resultado?.detalle.con_problemas.length ?? 0;
  const filasVista = detalle ? enOrden([...detalle.listas, ...detalle.repetidas, ...detalle.con_problemas]).map((fila) => {
    const incluida = incluir.includes(fila.linea);
    const esYa = fila.estado === 'ya_importada';
    const ocultarYa = esYa && !incluida;
    const conProblema = fila.estado === 'con_problema';
    const motivo = fila.motivo ?? ''; const sinCitas = motivo.replace(/«[^»]*»/g, '«»');
    const problemaDelLibro = /No existe una cuenta de dinero|Hay más de una cuenta que coincide|está desactivada\. Reactivala|y la planilla se importa en |La fecha es anterior al inicio del libro|Ese mes ya está cerrado|Sucursales aceptadas:|Turnos aceptados:|Una compra común no puede tener sucursal|La compra común necesita un motivo|Indicá que la compra es común|agrupa varias cuentas|no es una cuenta de dinero ni una tarjeta/.test(sinCitas);
    const problemaLectura = conProblema && (!problemaDelLibro || /No se puede leer |Falta |No se entiende |El motivo es muy largo|es muy larga|tiene más de dos decimales|El importe es cero|tiene el año con dos cifras|parece estar como mes\/día\/año|no existe\. Revisá el día|es anterior a 1900|es una fórmula|es demasiado grande/.test(sinCitas));
    const comunNoEntendida = conProblema && !fila.comun_confirmado && /No se entiende si es compra común|No se puede leer la compra común/.test(sinCitas);
    const sucursalMala = conProblema && (sinCitas.includes('Una compra común no puede tener sucursal') || (sinCitas.includes('La sucursal «') && sinCitas.includes('no existe o está desactivada')));
    const turnoMalo = conProblema && sinCitas.includes('El turno «') && sinCitas.includes('no existe o está desactivado');
    const sucursal = ocultarYa || (conProblema && (sinCitas.includes('No se puede leer la sucursal') || fila.sucursal === undefined)) ? '—' : textoDimension(fila.sucursal);
    const turno = ocultarYa || (conProblema && (sinCitas.includes('No se puede leer el turno') || fila.turno === undefined)) ? '—' : textoDimension(fila.turno);
    const comun = ocultarYa ? '—' : fila.comun_confirmado ? null : comunNoEntendida ? 'No se entiende' : conProblema && problemaLectura ? '—' : 'No';
    const motivoComunMalo = conProblema && sinCitas.includes('La compra común necesita un motivo');
    const celdas = (
      <>
        <td data-etiqueta="Fila" className="monto">{fila.linea}</td><td data-etiqueta="Fecha" className="monto">{fechaVisible(fila.fecha) || '—'}</td>
        <td data-etiqueta="Motivo">{fila.concepto || '—'}</td>
        <td data-etiqueta="Importe" className="tabla-num monto">
          {fila.importe_centavos === null ? 'Sin importe válido' : formatearCentavos(fila.importe_centavos, { conSigno: true })}
        </td>
        <td data-etiqueta="Cuenta o medio de pago">{fila.cuenta || '—'}</td>
        {conSucursal && <td data-etiqueta="Sucursal">{sucursalMala ? <span className="planilla-mala">{sucursal}</span> : sucursal}</td>}
        {conTurno && <td data-etiqueta="Turno">{turnoMalo ? <span className="planilla-mala">{turno}</span> : turno}</td>}
        {conComun && (
          <td data-etiqueta="Compra común">
            {comunNoEntendida ? <span className="planilla-mala">No se entiende</span> : comun !== null ? comun : (
              <span className="planilla-comun">
                <strong>Común a todos los locales</strong>
                {fila.motivo_comun && <small className={motivoComunMalo ? 'planilla-mala' : undefined}>{fila.motivo_comun}</small>}
              </span>
            )}
          </td>
        )}
      </>
    );
    const estado = (
      <>
        {fila.estado === 'lista' ? 'Lista' : conProblema ? (
          <span><strong>Línea {fila.linea} («{fila.concepto || '—'}»):</strong> {fila.motivo}</span>
        ) : esYa && conDimensiones ? (
          <><span className="planilla-repetida">Ya importada</span> <span>{incluida ? TEXTO_YA_INCLUIDA : TEXTO_YA}</span></>
        ) : fila.motivo}
        {fila.estado !== 'lista' && !conProblema && (
          <button type="button" className="enlace planilla-incluir" aria-pressed={incluida} aria-label={`Incluir igual la fila ${fila.linea}`}
            onClick={() => setIncluir(incluida ? incluir.filter((linea) => linea !== fila.linea) : [...incluir, fila.linea])}>
            {incluida ? 'Se incluye igual ✓' : 'Incluir igual'}
          </button>
        )}
      </>
    );
    const clase = conProblema ? 'fila fila-problema' : esYa ? `fila fila-repetida${incluida ? ' fila-incluida' : ''}` : incluida ? 'fila fila-incluida' : 'fila';
    return { fila, incluida, celdas, estado, clase, sucursal, turno };
  }) : [];
  const hayValorDimension = (conSucursal && filasVista.some(({ sucursal }) => sucursal !== '—')) || (conTurno && filasVista.some(({ turno }) => turno !== '—'));

  return (
    <CamposActivos disabled={ocupado}>
      <h1 className="titulo" ref={titulo} tabIndex={-1}>{PASOS[paso - 1][1]}</h1>
      <p className="bajada">{PASOS[paso - 1][2]}</p>
      <ol className="pasos planilla-pasos" aria-label="Pasos de la importación">
        {PASOS.map(([nombre], i) => (
          <li key={nombre} className={i + 1 < paso ? 'hecho' : i + 1 === paso ? 'actual' : undefined} aria-current={i + 1 === paso ? 'step' : undefined}>
            <span className="segmento" /><span className="nombre-del-paso">{nombre}</span>
          </li>
        ))}
      </ol>

      {paso === 1 && (
        <div className="planilla-bloques">
          <div className="planilla-dos">
            <form className="tarjeta" onSubmit={(evento) => { evento.preventDefault(); leerEstructura(false, undefined, {}); }}>
              <h2 className="planilla-subtitulo">Subí tu planilla.</h2>
              <label className="planilla-zona">
                <strong>Arrastrá tu archivo acá o elegilo desde tu compu.</strong>
                <span className="ayuda">CSV (.csv) o Excel (.xlsx), hasta 5 MB.</span>
                <span className={`boton ${archivo ? 'boton--secundario' : 'boton--fuego'}`}>{archivo ? 'Cambiar archivo' : 'Elegir archivo'}</span>
                <input type="file" aria-label="Archivo de movimientos" onChange={(evento) => elegir(evento.target.files?.[0])}
                  accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" />
              </label>
              {aviso}
              {archivo && (
                <>
                  <p className="monto planilla-archivo" role="status">{archivo.name}</p>
                  <button className="boton boton--fuego">{ocupado ? 'Leyendo…' : 'Seguir: asociar columnas'}</button>
                </>
              )}
              <p className="ayuda">Nada se anota en el libro diario hasta que confirmes los movimientos en la bandeja.</p>
            </form>
            <section className="tarjeta">
              <h2 className="planilla-subtitulo">Lo mínimo que necesita: cuatro datos por movimiento.</h2>
              <Requisitos items={DATOS.map(([, nombre, ayuda]) => [nombre, ayuda])} />
              <p className="ayuda">Importes con punto para los miles y coma para los centavos: 12.850,50. Un 12.50 escrito como texto no se acepta. En un Excel, las celdas numéricas se leen tal como están.</p>
              <NombresAceptados aceptadas={aceptadas} />
              <a className="boton boton--secundario" href={`/importar/planilla/plantilla?libro=${encodeURIComponent(libroId)}`} download>Descargar una plantilla (CSV)</a>
            </section>
          </div>
          <div className="planilla-dos">
            <section className="tarjeta">
              <h2 className="planilla-subtitulo">Qué frena una fila</h2>
              <Requisitos items={FRENOS} />
              <p className="ayuda">Si una fila queda afuera, las demás que estén bien igual entran a la bandeja.</p>
            </section>
            <section className="tarjeta">
              <h2 className="planilla-subtitulo">Para tener en cuenta</h2>
              <Requisitos items={[
                ['Tarjetas de crédito', 'Un importe positivo baja la deuda (un pago) y uno negativo la sube (un consumo).'],
                ['Pases entre cuentas propias', 'Se confirman por una sola punta. Si la planilla trae las dos, descartá la otra en la bandeja.'],
                ['Filas descartadas', 'Si descartás una fila en la bandeja y volvés a subir la planilla, aparece otra vez como lista.'],
              ]} />
            </section>
          </div>
        </div>
      )}

      {paso === 2 && estructura && archivo && (
        <form className="planilla-bloques" onSubmit={verPrevia}>
          <p className="aviso planilla-archivo"><strong>{archivo.name}</strong> · {contar(estructura.totalFilas, 'fila de movimientos', 'filas de movimientos')}</p>
          <section className="tarjeta">
            <h2 className="planilla-subtitulo">¿Qué es cada columna?</h2>
            {estructura.hojas.length > 1 && (
              <div className="campo">
                <label htmlFor="planilla-hoja">Hoja del Excel</label>
                <select id="planilla-hoja" value={estructura.hoja ?? ''} onChange={(evento) => leerEstructura(sinTitulos, evento.target.value, {})}>
                  {estructura.hojas.map((hoja) => <option key={hoja}>{hoja}</option>)}
                </select>
              </div>
            )}
            <label className="casilla">
              <input type="checkbox" checked={sinTitulos} onChange={(evento) => leerEstructura(evento.target.checked, pedido().hoja, mapeo)} />
              La primera fila son datos
            </label>
            {opciones.length > 0 ? (
              <div className="planilla-grupo" role="group" aria-labelledby="planilla-obligatorios">
                <h3 className="planilla-grupo-titulo" id="planilla-obligatorios">Datos obligatorios</h3>
                <div className="planilla-dos">{camposObligatorios}</div>
              </div>
            ) : <div className="planilla-dos">{camposObligatorios}</div>}
            {opciones.length > 0 && (
              <div className="planilla-grupo planilla-grupo--opcionales" role="group" aria-labelledby="planilla-opcionales">
                <h3 className="planilla-grupo-titulo" id="planilla-opcionales">Columnas opcionales</h3>
                <div className="planilla-dos">
                  {opciones.map(([dato, nombre, ayuda]) => campoMapeo(dato, nombre, ayuda, true))}
                </div>
              </div>
            )}
          </section>
          <section className="tarjeta">
            <h2 className="planilla-subtitulo">Así vienen las primeras filas</h2>
            <div className="tabla-scroll">
              <table className="tabla-fudo planilla-tabla planilla-tabla--muestra" aria-label="Primeras filas de tu planilla">
                <thead><tr>{estructura.columnas.map(({ indice, titulo: columna }) => (
                  <th key={indice} scope="col">{columna} {deCadaColumna(indice) && <span className="planilla-marca">{deCadaColumna(indice)}</span>}</th>
                ))}</tr></thead>
                <tbody>{estructura.muestra.map(({ linea, celdas }) => (
                  <tr key={linea}>{estructura.columnas.map(({ indice, titulo: columna }, i) => (
                    <td key={indice} data-etiqueta={[columna, deCadaColumna(indice)].filter(Boolean).join(' → ')}>{celdas[i] || '—'}</td>
                  ))}</tr>
                ))}</tbody>
              </table>
            </div>
            <p className="ayuda">Las columnas que no elijas no se usan. En la vista previa vas a ver todas las filas.</p>
          </section>
          {aviso}
          <div className="acciones planilla-acciones">
            <button type="button" className="boton boton--secundario" onClick={empezarDeNuevo}>Volver y cambiar el archivo</button>
            <button className="boton boton--fuego">{ocupado ? 'Leyendo…' : 'Ver la vista previa'}</button>
          </div>
        </form>
      )}

      {paso === 3 && detalle && (
        <form className="planilla-bloques" onSubmit={confirmar}>
          <p className="planilla-resumen" role="status">
            {[contar(detalle.listas.length, 'lista', 'listas'), contar(detalle.repetidas.length - enArchivo, 'ya importada', 'ya importadas'),
              ...(enArchivo ? [contar(enArchivo, 'repetida en el archivo', 'repetidas en el archivo')] : []),
              contar(detalle.con_problemas.length, 'con problema', 'con problemas')].join(' · ')}
          </p>
          <section className="tarjeta">
            <h2 className="planilla-subtitulo">Fila por fila</h2>
            <div className="tabla-scroll">
            <table className={`tabla-fudo planilla-tabla${conDimensiones ? ' planilla-tabla--dimensiones' : ''}`} aria-label="Filas de tu planilla">
              {conDimensiones && (
                <colgroup>
                  <col className="planilla-col-fila" /><col className="planilla-col-fecha" /><col /><col className="planilla-col-importe" /><col className="planilla-col-medio" />
                  {conSucursal && <col className="planilla-col-sucursal" />}{conTurno && <col className="planilla-col-turno" />}{conComun && <col className="planilla-col-comun" />}
                </colgroup>
              )}
              <thead><tr>
                <th scope="col">Fila</th><th scope="col">Fecha</th><th scope="col">Motivo</th><th scope="col" className="tabla-num">Importe</th>
                <th scope="col">Cuenta o medio de pago</th>
                {conSucursal && <th scope="col">Sucursal</th>}{conTurno && <th scope="col">Turno</th>}{conComun && <th scope="col">Compra común</th>}
                {!conDimensiones && <th scope="col">Qué encontramos</th>}
              </tr></thead>
              {conDimensiones ? filasVista.map(({ fila, celdas, estado, clase }) => (
                <tbody key={fila.linea} className={clase}>
                  <tr className="fila-datos">{celdas}</tr>
                  <tr className="fila-estado">
                    <td data-etiqueta="Qué encontramos" colSpan={columnas}>
                      <div className="planilla-estado-contenido"><span className="planilla-estado-etiqueta">Qué encontramos</span><div className="planilla-estado">{estado}</div></div>
                    </td>
                  </tr>
                </tbody>
              )) : (
                <tbody>{filasVista.map(({ fila, incluida, celdas, estado }) => (
                  <tr key={fila.linea} className={fila.estado === 'con_problema' ? 'planilla-problema' : incluida ? 'planilla-incluida' : undefined}>
                    {celdas}
                    <td data-etiqueta="Qué encontramos"><div className="planilla-estado">{estado}</div></td>
                  </tr>
                ))}</tbody>
              )}
            </table>
            </div>
            {hayValorDimension && <p className="ayuda">En Sucursal y Turno, una celda vacía o «Total» se muestra «Total».</p>}
            {conDimensiones && detalle.repetidas.some(({ estado, linea }) => estado === 'ya_importada' && !incluir.includes(linea)) && (
              <p className="ayuda">Las celdas «—» son datos del archivo que no se aplican a una fila ya cargada.</p>
            )}
            <NombresAceptados aceptadas={aceptadas} filas={detalle.con_problemas} />
            {detalle.repetidas.length > 0 && <p className="ayuda">Si una fila repetida es otra compra o venta de verdad, tocá «Incluir igual».</p>}
          </section>
          {aviso}
          {aImportar === 0 && <p className="aviso" id="planilla-nada">No hay filas para importar. Corregí las que tienen un problema o tocá «Incluir igual» en una repetida.</p>}
          <div className="acciones planilla-acciones">
            <button type="button" className="boton boton--secundario" onClick={() => { setError(''); setPaso(2); }}>Volver a asociar columnas</button>
            <button className="boton boton--fuego" disabled={aImportar === 0} aria-describedby={aImportar === 0 ? 'planilla-nada' : undefined}>
              {ocupado ? 'Importando…' : `Importar ${contar(aImportar, 'movimiento', 'movimientos')} a la bandeja`}
            </button>
          </div>
        </form>
      )}

      {paso === 4 && resultado && (
        <div className="planilla-bloques">
          <section className="bloque-tinta planilla-resultado">
            <h2 className="planilla-subtitulo">{contar(resultado.importadas, 'movimiento entró', 'movimientos entraron')} a la bandeja.</h2>
            <p>{contar(conProblemas, 'fila quedó', 'filas quedaron')} afuera con problemas · {contar(afuera.length - conProblemas, 'repetida omitida', 'repetidas omitidas')}</p>
            <p>Lo que entró está pendiente de revisar. Todavía no está en el libro diario: recién cuando lo confirmes.</p>
            <p className="monto planilla-archivo">{archivo?.name} · importado el {resultado.cuando}</p>
            <div className="acciones acciones--tinta">
              <Link className="boton boton--fuego" href={`/bandeja?libro=${encodeURIComponent(libroId)}`}>Ir a la bandeja</Link>
              <button type="button" className="boton boton--secundario" onClick={empezarDeNuevo}>Importar otro archivo</button>
            </div>
          </section>
          <section className="tarjeta">
            <h2 className="planilla-subtitulo">Totales en pesos</h2>
            <div className="planilla-dos">
              <Totales titulo="Entraron a la bandeja" totales={resultado.detalle.totales.entran} />
              <Totales titulo="Quedaron afuera" totales={resultado.detalle.totales.quedan_afuera} />
            </div>
            {yaImportadas + repetidasEnArchivo > 0 && (
              <p className="ayuda">
                «Quedaron afuera» incluye {[yaImportadas && `${contar(yaImportadas, 'ya importada', 'ya importadas')}, que no hace falta cargar de nuevo`,
                  repetidasEnArchivo && contar(repetidasEnArchivo, 'repetida en el archivo', 'repetidas en el archivo')].filter(Boolean).join(', y ')}.
              </p>
            )}
            {sinImporte.length > 0 && <p className="ayuda">Sin un importe válido, no suman en el total: {sinImporte.join(', ')}.</p>}
          </section>
          {afuera.length > 0 && (
            <section className="tarjeta">
              <h2 className="planilla-subtitulo">{contar(afuera.length, 'fila no se importó', 'filas no se importaron')}.</h2>
              <ul className="planilla-afuera" aria-label="Filas que quedaron afuera">
                {afuera.map(({ linea, concepto, motivo }) => <li key={linea}><strong className="monto">Fila {linea}</strong><span>{concepto && `${concepto}. `}{motivo}</span></li>)}
              </ul>
              <NombresAceptados aceptadas={aceptadas} filas={afuera} />
              <p className="ayuda">Corregí tu planilla y volvé a subirla: lo que ya entró se reconoce y no se carga de nuevo.</p>
            </section>
          )}
        </div>
      )}
    </CamposActivos>
  );
}

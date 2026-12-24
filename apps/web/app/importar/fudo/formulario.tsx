'use client';

import { unstable_rethrow } from 'next/navigation';
import { useEffect, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import { CamposActivos } from '../../campos-activos';
import { importarArchivoFudo, type FormatoFudo } from './acciones';
import { PASOS, avisosDeSalteo, bajadaDeSubida, estadoDe, mesesDeReferencia, type AvancePaso, type Paso, type YaImportado } from './pasos';
import { AvisosDeSalteo } from './piezas';
import { ResultadoFudo } from './resultado';
import { ResumenFudo } from './resumen';
import './fudo.css';

type Vista =
  | { tipo: 'subir' | 'resultado'; paso: Paso }
  | { tipo: 'equivocado'; paso: Paso; archivo: string; mensaje: string; sugerido: FormatoFudo | null }
  | { tipo: 'resumen' };

const NADA_SE_ANOTA = 'Nada se anota en el libro diario hasta confirmarlo en la bandeja.';
const NO_SE_GUARDA = 'El avance de los pasos no se guarda: si salís, lo importado queda en la bandeja y el recorrido empieza de nuevo.';
const MARCAS = { pendiente: '', hecho: 'Hecho', salteado: 'Salteado', cerrado: 'No entró', anterior: 'No entró' } as const;
const vacio: AvancePaso = { cargas: [], salteado: false };

function BarraDePasos({ avance, actual }: { avance: AvancePaso[]; actual: Paso | null }) {
  return (
    <ol className="pasos fudo-pasos" aria-label="Pasos de la importación de Fudo">
      {PASOS.map(({ nombre }, i) => {
        const ahora = i === actual;
        const estado = estadoDe(avance[i]);
        const marca = ahora ? 'Ahora' : MARCAS[estado];
        return (
          <li key={nombre} className={ahora ? 'actual' : estado} aria-current={ahora ? 'step' : undefined}>
            <span className="segmento" />
            <span className="nombre-del-paso">{nombre}{marca && <> <span className="fudo-marca">{marca}</span></>}</span>
          </li>
        );
      })}
    </ol>
  );
}

export function ImportarFudoPorPasos({ libroId, sujetoId, mesPedido, yaImportado }: {
  libroId: string; sujetoId: string; mesPedido: string; yaImportado: YaImportado;
}) {
  const [vista, setVista] = useState<Vista>({ tipo: 'subir', paso: 0 });
  const [avance, setAvance] = useState<AvancePaso[]>([vacio, vacio, vacio]);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [error, setError] = useState('');
  const [ocupado, empezar] = useTransition();
  const intento = useRef({ firma: '', clave: '' });
  const titulo = useRef<HTMLHeadingElement>(null);
  const vista0 = useRef(vista);

  // Al cambiar de vista, el foco va al título nuevo para que también lo anuncie el lector de pantalla.
  useEffect(() => {
    if (vista0.current !== vista) titulo.current?.focus();
    vista0.current = vista;
  }, [vista]);

  function ir(destino: Vista) {
    setError('');
    setArchivo(null);
    setVista(destino);
  }
  const cambiarPaso = (paso: Paso, cambio: (previo: AvancePaso) => AvancePaso) =>
    setAvance((previo) => previo.map((dato, i) => (i === paso ? cambio(dato) : dato)));
  const seguir = (paso: Paso) => ir(paso === 2 ? { tipo: 'resumen' } : { tipo: 'subir', paso: (paso + 1) as Paso });
  const volverA = (paso: Paso) => ir({ tipo: avance[paso].cargas.length > 0 ? 'resultado' : 'subir', paso });
  function saltear(paso: Paso) {
    cambiarPaso(paso, (previo) => ({ ...previo, salteado: true }));
    seguir(paso);
  }

  function elegir(elegido: File | undefined) {
    const motivo = !elegido ? '' : !/\.xlsx$/i.test(elegido.name) ? 'Elegí un archivo Excel (.xlsx) exportado de Fudo.'
      : elegido.size > 5_000_000 ? 'El archivo supera el límite de 5 MB.' : elegido.size === 0 ? 'El archivo está vacío.' : '';
    setError(motivo);
    setArchivo(motivo ? null : elegido ?? null);
  }

  function importar(evento: FormEvent, paso: Paso) {
    evento.preventDefault();
    if (!archivo) return setError('Elegí un archivo Excel (.xlsx) exportado de Fudo.');
    const { formato } = PASOS[paso];
    // G4: el mismo archivo en el mismo paso y negocio reintenta con la misma clave; otro archivo la renueva.
    const firma = [libroId, formato, archivo.name, archivo.size, archivo.lastModified].join('|');
    if (intento.current.firma !== firma) intento.current = { firma, clave: crypto.randomUUID() };
    setError('');
    empezar(async () => {
      try {
        const respuesta = await importarArchivoFudo(archivo, { libro_id: libroId, formato }, intento.current.clave);
        if ('resultado' in respuesta) {
          intento.current = { firma: '', clave: '' };
          cambiarPaso(paso, ({ cargas }) => ({ salteado: false, cargas: [...cargas, { ...respuesta, archivo: archivo.name }] }));
          ir({ tipo: 'resultado', paso });
        } else if (respuesta.equivocado) {
          ir({ tipo: 'equivocado', paso, archivo: archivo.name, mensaje: respuesta.error, sugerido: respuesta.equivocado.sugerido });
        } else setError(respuesta.error);
      } catch (falla) {
        unstable_rethrow(falla);
        setError('Se cortó la conexión o cambió el archivo. Probá de nuevo; si sigue, volvé a elegir el archivo.');
      }
    });
  }

  const encabezado = (texto: string, bajada?: string) => (
    <header className="fudo-encabezado">
      <h1 className="titulo" ref={titulo} tabIndex={-1}>{texto}</h1>
      {bajada && <p className="bajada">{bajada}</p>}
    </header>
  );
  const meses = mesesDeReferencia(avance, mesPedido);
  const salteos = (hasta: number) => avisosDeSalteo(avance, hasta, meses, yaImportado);
  const ayuda = <p className="ayuda">{NADA_SE_ANOTA}</p>;

  if (vista.tipo === 'resumen') {
    const conArchivos = avance.some(({ cargas }) => cargas.length > 0);
    return (
      <ResumenFudo avance={avance} salteos={salteos(3)} yaImportado={yaImportado} encabezado={encabezado} volverA={volverA}
        ayuda={<p className="ayuda">{NO_SE_GUARDA}</p>} libroId={libroId} inicio={`/?sujeto=${encodeURIComponent(sujetoId)}`}
        bandeja={`/bandeja?libro=${encodeURIComponent(libroId)}${conArchivos ? `&mes=${meses[meses.length - 1]}` : ''}`} />
    );
  }

  const { paso } = vista;
  const { nombre, corto, hojas } = PASOS[paso];
  if (vista.tipo === 'resultado') {
    return (
      <ResultadoFudo paso={paso} carga={avance[paso].cargas[avance[paso].cargas.length - 1]} salteos={salteos(paso)} encabezado={encabezado} ayuda={ayuda}
        barra={(ahora) => <BarraDePasos avance={avance} actual={ahora ? paso : null} />}
        libroId={libroId} seguir={() => seguir(paso)} otroArchivo={() => ir({ tipo: 'subir', paso })} />
    );
  }

  const listaDeHojas = (
    <ul className="fudo-hojas" aria-label={`Hojas del archivo de ${nombre}`}>
      <li className="fudo-hojas-titulo">{hojas.length === 1 ? 'Hoja' : 'Hojas'}</li>
      {hojas.map((hoja) => <li key={hoja}>{hoja}{hoja === 'Propinas' && <em> opcional</em>}</li>)}
    </ul>
  );
  const sinArchivo = <button type="button" className="boton boton--secundario" onClick={() => saltear(paso)}>No tengo este archivo</button>;
  const tarjeta = (subtitulo: string, contenido: ReactNode) => (
    <section className="tarjeta fudo-tarjeta" aria-labelledby="fudo-subtitulo">
      <p className="etiqueta">/ Paso {paso + 1} · {nombre} :</p>
      <h2 className="fudo-subtitulo" id="fudo-subtitulo">{subtitulo}</h2>
      {contenido}
      <p className="ayuda">{paso === 0 && vista.tipo === 'subir' ? `${NO_SE_GUARDA} ${NADA_SE_ANOTA}` : NADA_SE_ANOTA}</p>
    </section>
  );

  return (
    <div className="fudo-vista">
      {encabezado(`Paso ${paso + 1} · ${nombre}`, vista.tipo === 'subir' ? bajadaDeSubida(paso, avance) : undefined)}
      <BarraDePasos avance={avance} actual={paso} />
      <AvisosDeSalteo lineas={salteos(paso)} />
      {vista.tipo === 'equivocado' ? tarjeta(`Este archivo no es el de ${nombre}.`, (
        <>
          <p className="fudo-chip"><strong>{vista.archivo}</strong><small>Elegido en el paso {paso + 1} · {nombre}</small></p>
          <p className="aviso aviso--alerta" role="alert">
            {vista.mensaje}
            {PASOS.map(({ formato, nombre: otro }, i) => formato === vista.sugerido && <small key={formato}> El de {otro} va en el paso {i + 1}.</small>)}
          </p>
          {listaDeHojas}
          <div className="fudo-acciones">
            <button type="button" className="boton boton--fuego" onClick={() => ir({ tipo: 'subir', paso })}>Elegir otro archivo</button>
            {sinArchivo}
          </div>
        </>
      )) : (
        <form onSubmit={(evento) => importar(evento, paso)} aria-busy={ocupado}>
          <CamposActivos disabled={ocupado}>
            {tarjeta(`Subí tu exportación de ${nombre}.`, (
              <>
                <div className="fudo-zona">
                  <strong className="fudo-escritorio">Arrastrá tu archivo acá o elegilo desde tu compu.</strong>
                  <strong className="fudo-movil">Elegí tu archivo.</strong>
                  <span className="ayuda">Excel de Fudo (.xlsx), hasta 5 MB.</span>
                  <span className="boton boton--fuego" aria-hidden="true">Elegir archivo</span>
                  <input key={paso} type="file" aria-label={`Archivo de ${nombre} de Fudo`}
                    accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    onChange={({ target }) => elegir(target.files?.[0])} />
                </div>
                <p className="fudo-elegido" role="status">{archivo && `Elegiste ${archivo.name}`}</p>
                {error && <p className="aviso aviso--alerta" role="alert">{error}</p>}
                {listaDeHojas}
                <div className="fudo-acciones">
                  <button type="submit" className="boton boton--tinta">{ocupado ? 'Importando…' : `Importar ${corto}`}</button>
                  {sinArchivo}
                  {paso > 0 && (
                    <button type="button" className="boton boton--secundario" onClick={() => volverA((paso - 1) as Paso)}>Volver a {PASOS[paso - 1].corto}</button>
                  )}
                </div>
              </>
            ))}
          </CamposActivos>
        </form>
      )}
    </div>
  );
}

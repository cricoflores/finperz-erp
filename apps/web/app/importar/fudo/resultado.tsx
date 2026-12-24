import type { ReactNode } from 'react';
import { formatearCentavos } from '../../formato-dinero';
import type { DiaAnterior, PagoNoCoincide } from './acciones';
import {
  PASOS, contar, esCargaAnterior, esCargaCerrada, fechaCompleta, importesAnteriores, propinasDe, textoAnteriores, textoMesCerrado, type Carga, type Paso,
} from './pasos';
import { AvisosDeSalteo, EnlaceMedios } from './piezas';

const TIPOS: Record<string, string> = { gasto: 'Gasto', movimiento_caja: 'Movimiento', anulacion: 'Anulación' };

function PagosQueNoCoinciden({ pagos }: { pagos: PagoNoCoincide[] }) {
  return pagos.length > 0 && (
    <div className="aviso" role="status">
      <p>
        {contar(pagos.length, '1 pago no coincide con lo que ya estaba cargado. No se cargó ni se tocó nada: revisalo en Fudo.',
          `${pagos.length} pagos no coinciden con lo que ya estaba cargado. No se cargaron ni se tocó nada: revisalos en Fudo.`)}
      </p>
      <ul>
        {pagos.map((pago, i) => (
          <li key={i}>
            {pago.cancelado ? 'Cancelado en Fudo: ' : ''}{TIPOS[pago.tipo ?? ''] ?? 'Venta'} {pago.id ? `#${pago.id}` : 'sin Id.'}
            {pago.pago_id ? ` · Pago #${pago.pago_id}` : ''} · {fechaCompleta(pago.fecha)} · {pago.medio_pago ?? 'Sin medio de pago'} · {pago.importe_ilegible ? 'importe negativo o ilegible' : <span className="fudo-monto">{formatearCentavos(pago.importe_centavos)}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function DiasAnteriores({ paso, filas, ilegibles, dias }: { paso: Paso; filas: number; ilegibles: number; dias: DiaAnterior[] }) {
  const total = importesAnteriores(paso, dias);
  return dias.length > 0 && (
    <section className="tarjeta fudo-tarjeta" role="status" aria-labelledby="fudo-anteriores">
      <p className="etiqueta">/ Anteriores al inicio :</p>
      <h2 className="fudo-subtitulo" id="fudo-anteriores">
        No importamos {filas} {contar(filas, 'fila', 'filas')} de {contar(dias.length, '1 día anterior', `${dias.length} días anteriores`)} al inicio del libro.
      </h2>
      <p>
        {contar(filas, 'Queda cubierta', 'Quedan cubiertas')} por los saldos de apertura.{' '}
        {total.map(([dato, centavos]) => <span key={dato}>{dato === 'Importe' ? 'Total' : dato}: <strong className="fudo-monto">{formatearCentavos(centavos)}</strong>. </span>)}
      </p>
      {ilegibles > 0 && <p><strong>{ilegibles} {contar(ilegibles, 'fila tiene', 'filas tienen')} un importe negativo o ilegible y no {contar(ilegibles, 'está incluida', 'están incluidas')} en el total.</strong></p>}
      <table className="tabla-fudo fudo-dias">
        <thead>
          <tr>
            <th scope="col">Fecha</th><th scope="col" className="tabla-num">Renglones</th>
            {total.map(([dato]) => <th key={dato} scope="col" className="tabla-num">{dato}</th>)}<th scope="col">Motivo</th>
          </tr>
        </thead>
        <tbody>
          {dias.map((dia) => (
            <tr key={dia.fecha}>
              <td data-etiqueta="Fecha" className="monto">{fechaCompleta(dia.fecha)}</td>
              <td data-etiqueta="Renglones" className="tabla-num monto">{dia.renglones}</td>
              {importesAnteriores(paso, [dia]).map(([dato, centavos]) => <td key={dato} data-etiqueta={dato} className="tabla-num monto">{formatearCentavos(centavos)}</td>)}
              <td data-etiqueta="Motivo">{dia.motivo}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function ResultadoFudo({ paso, carga, salteos, encabezado, barra, ayuda, libroId, seguir, otroArchivo }: {
  paso: Paso; carga: Carga; salteos: string[]; encabezado: (texto: string) => ReactNode; barra: (ahora: boolean) => ReactNode;
  ayuda: ReactNode; libroId: string; seguir: () => void; otroArchivo: () => void;
}) {
  const { resultado: res, cuando, archivo } = carga;
  const { nombre, corto, quedaron, yaEstaban } = PASOS[paso];
  const noEntro = esCargaCerrada(res) || esCargaAnterior(res);
  const entraron = res.propuestas > 0;
  const dias = res.dias_rechazados;
  const previos = res.dias_anteriores_inicio;
  const propinas = propinasDe(res);
  const anteriores = contar(res.ya_importadas, '1 ya estaba y no se volvió a cargar.', `${res.ya_importadas} ya estaban y no se volvieron a cargar.`);
  const textoYaEstaban = res.repetida || res.ya_importadas === 0 || (!entraron && dias.length > 0) ? ''
    : entraron ? `${contar(res.propuestas, 'Entró 1 propuesta nueva.', `Entraron ${res.propuestas} propuestas nuevas.`)} ${anteriores}`
      : res.pagos_no_coinciden.length > 0 || previos.length > 0 ? `No entraron propuestas nuevas. ${anteriores}` : yaEstaban;
  const textos = [
    res.aviso, textoYaEstaban, !res.repetida && dias.length > 0 && textoMesCerrado(dias),
    !res.repetida && previos.length > 0 && !(esCargaAnterior(res) && res.aviso) && textoAnteriores(res.filas_anteriores_inicio, previos),
  ].filter(Boolean);
  const cifras = [
    [contar(res.propuestas, 'propuesta creada', 'propuestas creadas'), res.propuestas],
    !res.repetida && res.ya_importadas > 0 && ['Ya estaban', res.ya_importadas],
    res.repetida && typeof res.propuestas_anteriores === 'number' && ['Importación anterior', res.propuestas_anteriores],
    propinas > 0n && ['propinas detectadas', formatearCentavos(propinas)],
  ].filter((cifra) => !!cifra) as [string, string | number][];
  const detalle = ([
    ['Pagos divididos', res.pagos_divididos], ['Canceladas omitidas', res.ventas_canceladas_omitidas], ['Cortesías omitidas', res.cortesias_omitidas],
    ['Gastos «A pagar»', res.gastos_pendientes_pago ?? 0],
  ] as const).filter(([, cantidad]) => cantidad > 0);

  return (
    <div className="fudo-vista" data-resultado-fudo="true">
      {encabezado(entraron ? `${nombre}: quedaron en la bandeja` : `Paso ${paso + 1} · ${nombre}`)}
      {barra(noEntro)}
      <section className="bloque-tinta fudo-resultado" aria-labelledby="fudo-subtitulo">
        <span className="fudo-acento" aria-hidden="true" />
        <p className="etiqueta">/ Resultado del paso {paso + 1} :</p>
        <h2 id="fudo-subtitulo">{res.repetida ? 'Este archivo ya se importó.' : entraron ? quedaron : '0 propuestas creadas en la bandeja.'}</h2>
        {textos.map((texto) => <p key={String(texto)} role="status"><strong>{texto}</strong></p>)}
        <dl className="fudo-cifras">
          {cifras.map(([dato, valor]) => <div key={dato}><dt>{dato}</dt><dd>{valor}</dd></div>)}
        </dl>
        <p className="fudo-archivo">{archivo} · {noEntro ? 'intentado' : res.repetida ? 'repetido' : 'importado'} el {cuando}</p>
        <div className="acciones acciones--tinta">
          <button type="button" className="boton boton--fuego" onClick={seguir}>{paso === 2 ? 'Ver resumen final' : `Seguir: ${PASOS[paso + 1].corto}`}</button>
          <button type="button" className="boton boton--secundario" onClick={otroArchivo}>{entraron ? `Volver a ${corto}` : 'Elegir otro archivo'}</button>
        </div>
      </section>
      {!noEntro && <AvisosDeSalteo lineas={salteos} />}
      <PagosQueNoCoinciden pagos={res.pagos_no_coinciden} />
      {dias.length > 0 && (
        <section className="tarjeta fudo-tarjeta" role="alert" aria-labelledby="fudo-dias">
          <p className="etiqueta">/ Días rechazados :</p>
          <h2 className="fudo-subtitulo" id="fudo-dias">Rechazamos {contar(dias.length, '1 día', `${dias.length} días`)} de períodos cerrados.</h2>
          <table className="tabla-fudo fudo-dias">
            <thead><tr><th scope="col">Fecha</th><th scope="col" className="tabla-num">Renglones</th><th scope="col">Motivo</th></tr></thead>
            <tbody>
              {dias.map((dia) => (
                <tr key={dia.fecha}>
                  <td data-etiqueta="Fecha" className="monto">{fechaCompleta(dia.fecha)}</td>
                  <td data-etiqueta="Renglones" className="tabla-num monto">{dia.renglones}</td>
                  <td data-etiqueta="Motivo">{dia.motivo}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <DiasAnteriores paso={paso} filas={res.filas_anteriores_inicio} ilegibles={res.filas_sin_importe_legible} dias={previos} />
      {res.medios_pendientes.length > 0 && (
        <p className="aviso" role="status">
          <strong>Faltan asignar medios de pago: {res.medios_pendientes.join(', ')}.</strong>{' '}
          {paso === 1 ? 'Los gastos pagados con esos medios no se pueden confirmar en la bandeja hasta asignarlos.'
            : 'Esas ventas no se pueden confirmar en la bandeja y el control del cierre queda en Esperando hasta asignarlos.'}{' '}
          <EnlaceMedios libroId={libroId} />
        </p>
      )}
      {detalle.length > 0 && (
        <section className="tarjeta fudo-tarjeta" aria-label="Detalle del archivo">
          <p className="etiqueta">/ Detalle del archivo :</p>
          <dl className="resumen fudo-detalle">
            {detalle.map(([dato, cantidad]) => (
              <div key={dato}><dt>{dato}</dt><dd><span className="monto">{cantidad}</span>{dato.startsWith('Gastos') && ' · No entran: se importan cuando se pagan.'}</dd></div>
            ))}
          </dl>
        </section>
      )}
      {ayuda}
    </div>
  );
}

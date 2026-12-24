import Link from 'next/link';
import type { ReactNode } from 'react';
import { formatearCentavos } from '../../formato-dinero';
import {
  PASOS, contar, diasDe, estadoDe, fechasCortas, lineasFuera, pasoParaVolver, propinasDe, propuestasDe, textoMesCerrado,
  type AvancePaso, type Paso, type YaImportado,
} from './pasos';
import { AvisosDeSalteo, EnlaceMedios } from './piezas';

const ESTADOS = { hecho: 'Hecho', salteado: 'Salteado', cerrado: 'No entró por mes cerrado', anterior: 'Anterior al inicio', pendiente: 'Pendiente' } as const;

export function ResumenFudo({ avance, salteos, yaImportado, encabezado, ayuda, volverA, libroId, inicio, bandeja }: {
  avance: AvancePaso[]; salteos: string[]; yaImportado: YaImportado; encabezado: (texto: string, bajada: string) => ReactNode;
  ayuda: ReactNode; volverA: (paso: Paso) => void; libroId: string; inicio: string; bandeja: string;
}) {
  const cargas = avance.flatMap((paso) => paso.cargas);
  const total = avance.reduce((suma, paso) => suma + propuestasDe(paso), 0);
  const propinas = cargas.reduce((suma, { resultado }) => suma + propinasDe(resultado), 0n);
  const noCoinciden = cargas.reduce((suma, { resultado }) => suma + resultado.pagos_no_coinciden.length, 0);
  const fuera = avance.map((paso) => diasDe(paso.cargas, 'dias_rechazados'));
  const previos = avance.map((paso) => diasDe(paso.cargas, 'dias_anteriores_inicio'));
  const hayFuera = fuera.some((dias) => dias.length > 0);
  const nadaEntro = total === 0 && avance.some((paso) => ['cerrado', 'anterior'].includes(estadoDe(paso))) && !avance.some((paso) => estadoDe(paso) === 'hecho');
  // Lo pendiente real del libro: un archivo repetido no lo informa, y acá se nombra una sola vez.
  const medios = cargas.length === 0 ? [] : yaImportado?.medios_pendientes ?? [...new Set(cargas.flatMap(({ resultado }) => resultado.medios_pendientes))];
  const volver = pasoParaVolver(avance);

  const falta: ReactNode[] = [];
  if (medios.length > 0) falta.push(<>Medios de pago sin asignar: <strong>{medios.join(', ')}</strong>. Hasta asignarlos, no se pueden confirmar las propuestas que los usan y, si son ventas, el control del cierre queda en Esperando. <EnlaceMedios libroId={libroId} /></>);
  if (propinas > 0n) falta.push(<>Propinas por confirmar: <strong>{formatearCentavos(propinas)}</strong> (no se asientan).</>);
  if (noCoinciden > 0) falta.push(<>Pagos que no coinciden con lo que ya estaba cargado: <strong>{noCoinciden}</strong>. Revisalos en Fudo.</>);
  fuera.forEach((dias, i) => falta.push(...lineasFuera(i as Paso, dias)));
  if (total > 0) falta.push(`Revisá y confirmá ${falta.length > 0 ? 'el resto' : 'las propuestas'} en la bandeja.`);
  else if (avance.some((paso) => estadoDe(paso) === 'hecho')) falta.push('Lo de esos archivos ya estaba cargado: revisá en la bandeja si queda algo sin confirmar.');
  else if (falta.length === 0) falta.push('No hay propuestas para confirmar.');

  return (
    <div className="fudo-vista">
      {encabezado('Resumen final', total > 0 ? 'Nada se anotó en el libro diario: todo está en la bandeja para revisar y confirmar.'
        : nadaEntro ? 'No se anotó nada de este archivo.' : 'Nada se anotó en el libro diario.')}
      <section className="tarjeta fudo-tarjeta" aria-label="Lo que entró en cada paso">
        <ul className="fudo-filas">
          {PASOS.map(({ nombre }, i) => {
            const estado = estadoDe(avance[i]);
            const cantidad = propuestasDe(avance[i]);
            return (
              <li key={nombre}>
                <span className="fudo-fila-nombre">Paso {i + 1} · {nombre}</span>
                <span className={`fudo-marca fudo-marca--${estado}`}>{ESTADOS[estado]}</span>
                <span className="fudo-cantidad"><strong>{cantidad}</strong> {contar(cantidad, 'propuesta', 'propuestas')}</span>
                {estado === 'hecho' && fuera[i].length > 0 && <small>Quedó afuera por mes cerrado: {fechasCortas(fuera[i])}.</small>}
                {previos[i].length > 0 && <small>Quedó afuera por ser anterior al inicio: {fechasCortas(previos[i])}.</small>}
              </li>
            );
          })}
        </ul>
      </section>
      <AvisosDeSalteo lineas={[...(hayFuera ? [textoMesCerrado(fuera.flat())] : []),
        ...(previos.some((dias) => dias.length > 0) ? ['Las filas anteriores al inicio del libro no se importaron: quedan cubiertas por los saldos de apertura.'] : []), ...(nadaEntro ? [] : salteos)]} />
      <section className="tarjeta fudo-tarjeta fudo-total" aria-label="Total">
        <div>
          <p className="etiqueta">/ Total de esta carga :</p>
          <p className="fudo-total-cifra"><strong>{total}</strong> <span>{contar(total, 'propuesta nueva', 'propuestas nuevas')}{total > 0 && ' por confirmar'}</span></p>
        </div>
        <div className="fudo-acciones">
          {total === 0 && <Link className="boton boton--fuego" href={inicio}>Volver al inicio</Link>}
          <Link className={total > 0 ? 'boton boton--fuego' : 'boton boton--secundario'} href={bandeja}>Ir a la bandeja</Link>
          {total > 0 && <button type="button" className="boton boton--secundario" onClick={() => volverA(volver)}>Volver a {PASOS[volver].corto}</button>}
        </div>
      </section>
      <section className="tarjeta fudo-tarjeta" aria-labelledby="fudo-falta">
        <h2 className="etiqueta" id="fudo-falta">/ Qué falta resolver :</h2>
        {total === 0 && falta.length === 1 ? <p className="ayuda">{falta[0]}</p> : <ol className="fudo-falta">{falta.map((item, i) => <li key={i}>{item}</li>)}</ol>}
      </section>
      {!nadaEntro && ayuda}
    </div>
  );
}

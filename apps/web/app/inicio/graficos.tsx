import type { VentaPorDia, VentaPorFranja } from '@finperz/motor';

import { formatearCentavos } from '../formato-dinero';

// Proporción entera 0..1000 en bigint (G6: sin float ni Number sobre importes).
function proporcionMil(valor: bigint, maximo: bigint): number {
  if (maximo <= 0n || valor <= 0n) return 0;
  const mil = (valor * 1000n) / maximo;
  return parseInt((mil > 1000n ? 1000n : mil).toString(), 10);
}

export function formatearDecimasPorcentaje(decimas: number | null, conSigno = false): string {
  if (decimas === null) return 'Sin comparación';
  const signo = decimas < 0 ? '−' : conSigno && decimas > 0 ? '+' : '';
  const abs = Math.abs(decimas);
  const entero = Math.floor(abs / 10);
  const decimal = abs % 10;
  return `${signo}${entero},${decimal} %`;
}

export function GraficoVentasDia({
  dias,
  promedioCentavos,
  mejorDia,
  moneda,
  nombreMesTexto,
}: {
  dias: readonly VentaPorDia[];
  promedioCentavos: string;
  mejorDia: VentaPorDia | null;
  moneda: string;
  nombreMesTexto: string;
}) {
  const valores = dias.map((d) => BigInt(d.importe_centavos));
  let maximo = 0n;
  for (const v of valores) {
    if (v > maximo) maximo = v;
  }

  if (maximo === 0n) {
    return (
      <p className="ayuda">
        Todavía no hay ventas de Fudo cargadas para {nombreMesTexto}.
      </p>
    );
  }

  const promedio = BigInt(promedioCentavos);
  const ancho = 600;
  const alto = 156;
  const margenArriba = 20;
  const margenAbajo = 8;
  const altoUtil = alto - margenArriba - margenAbajo;
  const paso = ancho / dias.length;
  const anchoBarra = Math.max(4, paso * 0.68);
  const yProm = margenArriba + altoUtil - (proporcionMil(promedio, maximo) * altoUtil) / 1000;
  const diasConEtiqueta = new Set([1, 5, 10, 15, 20, 25, dias.length]);
  const etiquetas = dias.filter((item) => diasConEtiqueta.has(item.dia));

  return (
    <>
      <div className="inicio-grafico">
        <svg
          className="inicio-svg"
          viewBox={`0 0 ${ancho} ${alto}`}
          role="img"
          aria-label={`Ventas por día de ${nombreMesTexto}. Promedio diario ${formatearCentavos(promedio, { moneda })}.${mejorDia ? ` Mejor día: ${mejorDia.dia}, con ${formatearCentavos(BigInt(mejorDia.importe_centavos), { moneda })}.` : ''}`}
        >
          <line x1={0} x2={ancho} y1={margenArriba + altoUtil} y2={margenArriba + altoUtil} className="inicio-svg-base" />
          {dias.map((item, idx) => {
            const val = valores[idx];
            const h = (proporcionMil(val, maximo) * altoUtil) / 1000;
            const x = idx * paso + (paso - anchoBarra) / 2;
            const y = margenArriba + altoUtil - h;
            const esMejor = mejorDia !== null && mejorDia.dia === item.dia;
            return (
              <g key={item.fecha}>
                {val > 0n && (
                  <rect
                    x={x}
                    y={y}
                    width={anchoBarra}
                    height={Math.max(2, h)}
                    rx={2}
                    className={esMejor ? 'inicio-barra inicio-barra--fuego' : 'inicio-barra'}
                  >
                    <title>{`Día ${item.dia}: ${formatearCentavos(val, { moneda })}`}</title>
                  </rect>
                )}
              </g>
            );
          })}
          {promedio > 0n && (
            <line x1={0} x2={ancho} y1={yProm} y2={yProm} className="inicio-svg-promedio" />
          )}
        </svg>
      </div>
      <div className="inicio-eje-dias" aria-hidden="true">
        {etiquetas.map((item) => {
          const esUltimo = item.dia === dias.length;
          const esMejor = mejorDia !== null && mejorDia.dia === item.dia;
          const clase = [
            'inicio-eje-dia',
            esUltimo ? 'inicio-eje-dia--ultimo' : '',
            esMejor ? 'inicio-eje-dia--fuego' : '',
          ].filter(Boolean).join(' ');
          return (
            <span
              key={item.fecha}
              className={clase}
              style={esUltimo ? undefined : { left: `${((item.dia - 0.5) / dias.length) * 100}%` }}
            >
              {item.dia}
            </span>
          );
        })}
      </div>
      <p className="ayuda inicio-pie">
        Promedio diario: <strong className="monto">{formatearCentavos(promedio, { moneda })}</strong> (línea punteada).
        {mejorDia && (
          <>
            {' '}Mejor día: <strong>{mejorDia.dia} de {nombreMesTexto}</strong> con{' '}
            <strong className="monto">{formatearCentavos(BigInt(mejorDia.importe_centavos), { moneda })}</strong>.
          </>
        )}
      </p>
    </>
  );
}

export function GraficoFranjaHoraria({
  franjas,
  tieneHorarios,
  moneda,
  nombreMesTexto,
}: {
  franjas: readonly VentaPorFranja[];
  tieneHorarios: boolean;
  moneda: string;
  nombreMesTexto: string;
}) {
  if (!tieneHorarios) {
    return (
      <p className="ayuda">
        Las ventas cargadas de {nombreMesTexto} no traen horario de creación en Fudo. Cuando importes la columna «Creación» con hora, acá se ve el reparto por franja.
      </p>
    );
  }

  const valores = franjas.map((f) => BigInt(f.importe_centavos));
  let maximo = 0n;
  let indiceMayor = -1;
  valores.forEach((v, i) => {
    if (v > maximo) {
      maximo = v;
      indiceMayor = i;
    }
  });

  if (maximo === 0n) {
    return <p className="ayuda">Sin ventas con importe positivo en {nombreMesTexto}.</p>;
  }

  const ancho = 480;
  const alto = 150;
  const margenArriba = 20;
  const margenAbajo = 8;
  const altoUtil = alto - margenArriba - margenAbajo;
  const paso = ancho / franjas.length;
  const anchoBarra = Math.min(64, paso * 0.52);
  const mayor = indiceMayor >= 0 ? franjas[indiceMayor] : null;

  return (
    <>
      <div className="inicio-grafico">
        <svg
          className="inicio-svg"
          viewBox={`0 0 ${ancho} ${alto}`}
          role="img"
          aria-label={`Ventas por franja horaria en ${nombreMesTexto}: ${franjas.map((f) => `${f.etiqueta} (${f.rango}): ${formatearCentavos(BigInt(f.importe_centavos), { moneda })} · ${formatearDecimasPorcentaje(f.porcentaje_decimas)} · ${f.tickets} ${f.tickets === 1 ? 'ticket' : 'tickets'}`).join(', ')}.`}
        >
          <line x1={0} x2={ancho} y1={margenArriba + altoUtil} y2={margenArriba + altoUtil} className="inicio-svg-base" />
          {franjas.map((item, idx) => {
            const val = valores[idx];
            const h = (proporcionMil(val, maximo) * altoUtil) / 1000;
            const cx = idx * paso + paso / 2;
            const x = cx - anchoBarra / 2;
            const y = margenArriba + altoUtil - h;
            const esMayor = idx === indiceMayor;
            return (
              <g key={item.clave}>
                {val > 0n && (
                  <rect
                    x={x}
                    y={y}
                    width={anchoBarra}
                    height={Math.max(2, h)}
                    rx={2}
                    className={esMayor ? 'inicio-barra inicio-barra--ink' : 'inicio-barra'}
                  >
                    <title>{`${item.etiqueta} (${item.rango}): ${formatearCentavos(val, { moneda })} · ${item.tickets} tickets`}</title>
                  </rect>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <div
        className="inicio-franja-rotulos"
        style={{ gridTemplateColumns: `repeat(${franjas.length}, minmax(0, 1fr))` }}
        aria-hidden="true"
      >
        {franjas.map((item) => (
          <div key={item.clave} className="inicio-franja-rotulo">
            <span className="inicio-franja-nombre">{item.etiqueta}</span>
            <span className="inicio-franja-rango inicio-franja-rango--largo">{item.rango}</span>
            <span className="inicio-franja-rango inicio-franja-rango--corto">{item.rango.replace(' a ', '–')}</span>
            <span className="inicio-franja-pct">{formatearDecimasPorcentaje(item.porcentaje_decimas)}</span>
          </div>
        ))}
      </div>
      {mayor && (
        <p className="ayuda inicio-pie">
          Franja más fuerte: <strong>{mayor.etiqueta.toLowerCase()}</strong> ({mayor.rango}) con{' '}
          <strong className="monto">{formatearCentavos(BigInt(mayor.importe_centavos), { moneda })}</strong> en {mayor.tickets}{' '}
          {mayor.tickets === 1 ? 'ticket' : 'tickets'}.
        </p>
      )}
    </>
  );
}

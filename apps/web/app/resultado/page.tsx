import { consultarEstadoResultados, listarCatalogosDimensiones, type EstadoResultados } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { DisposicionLibro } from '../disposicion-libro';
import { formatearCentavos, mesArgentinoActual, nombreMes } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { resolverLibroActivo } from '../libro-actual';
import { AportesUtilidad, ComprasComunes, OrigenComun } from './aportes-y-comun';
import { AvisosResultado } from './avisos';
import { armarFilas, columnasDe, leerPeriodo, mayuscula } from './modelo';
import { TablaResultado } from './tabla-resultado';
import './estilos-resultado.css';

const importeDe = (centavos: string | bigint, moneda: string) => (
  <span className={`monto${BigInt(centavos) < 0n ? ' er-negativo' : ''}`}>{formatearCentavos(centavos, { moneda, conSigno: true })}</span>
);

export default async function PaginaResultado({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');

  const query = await searchParams;
  const leer = (clave: string) => { const valor = query[clave]; return (Array.isArray(valor) ? valor[0] : valor) || undefined; };
  const activo = await resolverLibroActivo(persona, leer('libro'));
  if (!activo) redirect('/');

  const { sucursales, turnos } = await listarCatalogosDimensiones(persona, activo.libroId);
  const periodo = leerPeriodo({ desde: leer('desde'), hasta: leer('hasta'), mes: leer('mes') });
  const [sucursalId, turnoId] = [leer('sucursal'), leer('turno')];
  const sucursal = sucursales.find((s) => s.id === sucursalId);
  const sinTurno = turnoId === 'sin_turno' && turnos.length > 0;
  const turno = turnos.find((t) => t.id === turnoId);
  const ajeno = (sucursalId && !sucursal) || (turnoId && !turno && !sinTurno);
  const error = periodo.error ?? (ajeno ? 'No encontramos esa sucursal o ese turno en este negocio. Elegí otro y tocá «Ver».' : null);
  const estado = error ? null : await consultarEstadoResultados(persona, activo.libroId, {
    meses: periodo.meses, sucursal_id: sucursal?.id, turno_id: sinTurno ? 'sin_turno' : turno?.id,
  });

  const ambito = [sucursal?.nombre, sinTurno ? 'Sin turno' : turno?.nombre].filter(Boolean).join(', ');
  const varios = periodo.meses.length > 1;
  const nombrePeriodo = varios ? `${nombreMes(periodo.desde)} a ${nombreMes(periodo.hasta)}` : nombreMes(periodo.hasta);
  const opciones = (lista: typeof sucursales, inactiva: string) => lista.map((d) => <option key={d.id} value={d.id}>{d.nombre}{d.activa ? '' : ` (${inactiva})`}</option>);

  return (
    <DisposicionLibro libroId={activo.libroId} sujetoId={activo.sujetoId} esDueno={activo.esDueno} pendientes={activo.pendientes} mes={error ? mesArgentinoActual() : periodo.hasta}>
      <VistaDeSesion>
        <div className="er-vista">
          <header>
            <p className="etiqueta">/ Resultado · {activo.negocio} :</p>
            <h1 className="titulo">{ambito ? `Resultado de ${ambito}` : 'Resultado del negocio'}</h1>
            {!error && <p className="bajada">Estado de resultados, {nombrePeriodo}.</p>}
          </header>
          <form action="/resultado" className="er-filtros" key={`${periodo.desde}|${periodo.hasta}|${sucursalId}|${turnoId}`}>
            <input type="hidden" name="libro" value={activo.libroId} />
            <div className="campo"><label htmlFor="er-desde">Desde</label><input id="er-desde" name="desde" type="month" defaultValue={periodo.desde} required /></div>
            <div className="campo"><label htmlFor="er-hasta">Hasta</label><input id="er-hasta" name="hasta" type="month" defaultValue={periodo.hasta} required /></div>
            {sucursales.length > 0 && (
              <div className="campo"><label htmlFor="er-sucursal">Sucursal</label>
                <select id="er-sucursal" name="sucursal" defaultValue={sucursal?.id ?? ''}><option value="">Total</option>{opciones(sucursales, 'inactiva')}</select></div>
            )}
            {turnos.length > 0 && (
              <div className="campo"><label htmlFor="er-turno">Turno</label>
                <select id="er-turno" name="turno" defaultValue={sinTurno ? 'sin_turno' : turno?.id ?? ''}><option value="">Total</option>{opciones(turnos, 'inactivo')}<option value="sin_turno">Sin turno</option></select></div>
            )}
            <button type="submit" className="boton boton--secundario boton--chico">Ver</button>
          </form>
          {error && <p className="aviso aviso--alerta" role="alert">{error}</p>}
          {estado && <Informe estado={estado} ambito={ambito} nombrePeriodo={nombrePeriodo} propinasActivadas={activo.propinasActivadas}
            verTodo={`/resultado?${new URLSearchParams({ libro: activo.libroId, desde: periodo.desde, hasta: periodo.hasta })}`} />}
        </div>
      </VistaDeSesion>
    </DisposicionLibro>
  );
}

function Informe({ estado, ambito, nombrePeriodo, verTodo, propinasActivadas }: {
  estado: EstadoResultados; ambito: string; nombrePeriodo: string; verTodo: string; propinasActivadas: boolean;
}) {
  const { moneda, acumulado } = estado;
  const columnas = columnasDe(estado);
  const { propinas } = columnas[columnas.length - 1];
  const ocultarPropinas = !propinasActivadas && [propinas.saldo_anterior_centavos, propinas.cobradas_centavos,
    propinas.repartidas_centavos, propinas.saldo_final_centavos].every((valor) => BigInt(valor) === 0n);
  const en = acumulado ? 'en el período' : 'en el mes';
  // Sin sucursales ni turnos no hay nada que repartir: todo es del negocio.
  const sinRepartir = estado.sucursales.length + estado.turnos.length > 0
    ? columnas.filter((c) => c.renglones.some((r) => r.sin_repartir_centavos !== '0')) : [];
  return (
    <>
      <AvisosResultado estado={estado} />
      {ambito && (
        <div className="er-incluye">
          <p><strong>{ambito}</strong> suma lo propio más su parte de lo común (lo que se cargó como «Total»).{acumulado && <span className="er-solo-ancho"> Abrí un renglón para ver cada parte.</span>}</p>
          <Link className="boton boton--secundario boton--chico" href={verTodo}>Ver todo el negocio</Link>
        </div>
      )}
      <section className="er-bloque" aria-label="Estado de resultados">
        <TablaResultado key={verTodo + ambito} libro={estado.libro_id} moneda={moneda} filtrado={ambito !== ''} {...armarFilas(estado)} />
        <p className="ayuda">Los porcentajes son sobre los ingresos netos (A) de cada columna. «Ingresos antes de deducciones» es informativo: va antes de descuentos, comisiones e impuestos, y por eso puede pasar el 100 %.</p>
        <ComprasComunes estado={estado} />
      </section>
      <AportesUtilidad estado={estado} />
      {ambito && <OrigenComun estado={estado} ambito={ambito} />}
      {sinRepartir.length > 0 && (
        <section className="tarjeta" aria-labelledby="titulo-sin-repartir">
          <h2 id="titulo-sin-repartir">Sin repartir</h2>
          <p className="ayuda">{ambito
            ? `No se pudo asignar a ninguna sucursal ni turno. No está sumado en ${ambito}; sí en el total del negocio.`
            : 'No se pudo asignar a ninguna sucursal ni turno. Ya está sumado en el total del negocio.'}</p>
          <ul className="er-lista">{sinRepartir.map((c) => (
            <li key={c.mes}><span>{c === acumulado ? 'Acumulado' : mayuscula(nombreMes(c.mes))}</span>{importeDe(c.sin_repartir_centavos, moneda)}</li>
          ))}</ul>
        </section>
      )}
      {!ocultarPropinas && (
        <section className="tarjeta" aria-labelledby="titulo-propinas">
          <div className="er-tarjeta-cab"><h2 id="titulo-propinas">Propinas {acumulado ? 'del período' : 'del mes'}</h2><p className="etiqueta">/ {nombrePeriodo} :</p></div>
          <p className="ayuda">Van a Propinas a distribuir (pasivo). No son venta: no suman a los ingresos ni al resultado.{ambito && ' Son de todo el negocio: no están abiertas por sucursal ni turno.'}</p>
          <ul className="er-lista">
            <li><span>Quedaba de antes</span>{importeDe(propinas.saldo_anterior_centavos, moneda)}</li>
            <li><span>Cobradas {en}</span>{importeDe(propinas.cobradas_centavos, moneda)}</li>
            <li><span>Repartidas {en}</span>{importeDe(-BigInt(propinas.repartidas_centavos), moneda)}</li>
            <li><span>Pendiente de repartir</span>{importeDe(propinas.saldo_final_centavos, moneda)}</li>
          </ul>
        </section>
      )}
    </>
  );
}

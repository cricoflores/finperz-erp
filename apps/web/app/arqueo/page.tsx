import { consultarPermiso, ErrorOperacion, listarArqueosCaja } from '@finperz/motor';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { leerPersona } from '../../auth/sesion';
import { Disposicion } from '../disposicion';
import { esMesValido, formatearCentavos, hoyArgentino, mesArgentinoActual, nombreMes } from '../formato-dinero';
import { VistaDeSesion } from '../historial';
import { resolverLibroActivo } from '../libro-actual';
import { FormularioArqueo } from './formulario';

function fechaPorDefecto(mes: string) {
  const hoy = hoyArgentino();
  if (hoy.slice(0, 7) === mes) return hoy;
  return new Date(Date.UTC(parseInt(mes.slice(0, 4), 10), parseInt(mes.slice(5, 7), 10), 0)).toISOString().slice(0, 10);
}

const fechaCorta = (fecha: string) => fecha.split('-').reverse().join('/');

export default async function PaginaArqueo({ searchParams }: {
  searchParams: Promise<{ libro?: string; mes?: string }>;
}) {
  const persona = await leerPersona();
  if (!persona) redirect('/entrar');
  const query = await searchParams;
  const activo = await resolverLibroActivo(persona, query.libro);
  if (!activo) redirect('/');
  const { libroId, monedaBase, negocio, sujetoId } = activo;
  const mes = esMesValido(query.mes) ? query.mes : mesArgentinoActual();
  const puedeRegistrar = await consultarPermiso(persona, sujetoId, 'confirmar_propuestas')
    .then(() => true)
    .catch((error: unknown) => {
      if (error instanceof ErrorOperacion && error.codigo === 'prohibido') return false;
      throw error;
    });
  const fechaPreferida = fechaPorDefecto(mes);
  let datos = await listarArqueosCaja(persona, libroId, mes, fechaPreferida);
  const fechaInicial = fechaPreferida < datos.fecha_arranque ? datos.fecha_arranque : fechaPreferida;
  if (fechaInicial !== fechaPreferida) datos = await listarArqueosCaja(persona, libroId, mes, fechaInicial);
  const filtros = new URLSearchParams({ libro: libroId, mes });
  const dinero = (valor: string, conSigno = false) => formatearCentavos(valor, { moneda: monedaBase, conSigno });

  return (
    <Disposicion vista="recorrido">
      <VistaDeSesion>
        <nav aria-label="Menú del negocio" className="acciones bandeja-menu">
          <Link className="boton boton--secundario" href={`/?${new URLSearchParams({ sujeto: sujetoId, mes })}`}>Inicio</Link>
          <Link className="boton boton--secundario" href={`/movimientos?${new URLSearchParams({ libro: libroId })}`}>Movimientos</Link>
          <Link className="boton boton--secundario" href={`/mayor?${filtros}`}>Mayor</Link>
          <Link className="boton boton--secundario" href={`/resultado?${filtros}`}>Resultado</Link>
          <Link className="boton boton--secundario" href={`/bandeja?${filtros}`}>Bandeja</Link>
          <Link className="boton boton--secundario" href={`/cierre?${filtros}`}>Cierre del mes</Link>
          <Link className="boton boton--secundario" href={`/arqueo?${filtros}`} aria-current="page">Arqueos de caja</Link>
        </nav>
        <p className="etiqueta">/ Arqueos de caja · {negocio} :</p>
        <h1 className="titulo">Arqueos de {nombreMes(mes)}</h1>
        <p className="ayuda">
          Contá el efectivo de Caja y compará contra el saldo del libro a esa fecha. Si hay diferencia, cargá el motivo:
          queda asentada en 5.6.01 Diferencias de caja contra 1.1.01.01 Caja.
        </p>
        {!puedeRegistrar && (
          <p className="aviso" role="note">Solo lectura: podés consultar los arqueos registrados, pero no cargar arqueos nuevos.</p>
        )}
        {puedeRegistrar && (
          <FormularioArqueo key={`${libroId}/${mes}`} libroId={libroId} mes={mes} moneda={monedaBase}
            fechaInicial={fechaInicial} fechaArranque={datos.fecha_arranque} saldoInicial={datos.saldo_caja_centavos}
            cuentaCaja={datos.cuenta_caja} />
        )}
        <section className="tarjeta mov-bloque" aria-labelledby="titulo-lista-arqueos">
          <div className="mov-cabecera-bloque">
            <h2 id="titulo-lista-arqueos">Arqueos registrados ({datos.arqueos.length})</h2>
          </div>
          {datos.arqueos.length === 0 ? (
            <>
              <p className="ayuda">Todavía no hay arqueos de caja en {nombreMes(mes)}. Cargá el primero con el formulario de arriba.</p>
              <p className="ayuda">Un arqueo que cuadra no genera asiento; si falta o sobra efectivo, indicá el motivo.</p>
            </>
          ) : (
            <div className="tabla-scroll" role="region" aria-label="Listado de arqueos de caja" tabIndex={0}>
              <table className="tabla-fudo arqueo-tabla" aria-label="Arqueos de caja del mes">
                <thead>
                  <tr>
                    <th>Fecha</th><th className="tabla-num">Saldo del libro</th><th className="tabla-num">Efectivo contado</th>
                    <th className="tabla-num">Diferencia</th><th>Motivo</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.arqueos.map((arqueo) => {
                    const diferencia = BigInt(arqueo.diferencia_centavos);
                    return (
                      <tr key={arqueo.id}>
                        <td>{fechaCorta(arqueo.fecha)}</td>
                        <td className="tabla-num monto">{dinero(arqueo.saldo_libro_centavos)}</td>
                        <td className="tabla-num monto">{dinero(arqueo.saldo_contado_centavos)}</td>
                        <td className={`tabla-num monto${diferencia < 0n ? ' bandeja-egreso' : ''}`}>
                          {dinero(arqueo.diferencia_centavos, true)}
                        </td>
                        <td>{arqueo.motivo ?? 'Sin motivo'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </VistaDeSesion>
    </Disposicion>
  );
}
